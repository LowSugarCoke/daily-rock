//! Runs the Cloudflare Access check on API requests.
//!
//! The router puts `require_access` in front of every `/api/*` route except
//! `GET /api/health`. What it does depends on the `AccessMode`, which is chosen
//! once per request from the Worker's variables:
//!
//! - `Enforced`: `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set. The token is checked.
//! - `Disabled`: `ACCESS_DISABLED` is exactly `true` (local development and CI).
//! - `Misconfigured`: neither. Every API request fails with 500, so a deploy that
//!   forgot the variables is closed instead of open.

use super::keys::AccessKeySource;
use super::{access_token, verify_access, AccessConfig};
use crate::errors::AppError;
use axum::{
    extract::{Request, State},
    http::HeaderMap,
    middleware::Next,
    response::{IntoResponse, Response},
};
use jsonwebtoken::decode_header;
use std::sync::Arc;

/// How API requests are checked.
#[derive(Clone)]
pub enum AccessMode {
    /// Check the token against Cloudflare's public keys.
    Enforced {
        config: Arc<AccessConfig>,
        keys: Arc<dyn AccessKeySource>,
    },
    /// Let every request through (`ACCESS_DISABLED=true`).
    Disabled,
    /// The variables are missing or wrong; the text says what is wrong (for the log only).
    Misconfigured(String),
}

impl AccessMode {
    /// Chooses the mode from the Worker's variables.
    ///
    /// `make_keys` builds the key source for a team domain; it is only called
    /// when the mode is `Enforced`.
    pub fn from_vars(
        team_domain: Option<&str>,
        audience: Option<&str>,
        disabled: Option<&str>,
        make_keys: impl FnOnce(&str) -> Arc<dyn AccessKeySource>,
    ) -> Self {
        if disabled == Some("true") {
            return Self::Disabled;
        }

        let team_domain = team_domain
            .map(normalize_team_domain)
            .filter(|d| !d.is_empty());
        let audience = audience.map(str::trim).filter(|a| !a.is_empty());

        let (Some(team_domain), Some(audience)) = (team_domain, audience) else {
            return Self::Misconfigured(
                "ACCESS_TEAM_DOMAIN and ACCESS_AUD must both be set \
                 (or ACCESS_DISABLED=true for local development)"
                    .to_string(),
            );
        };
        if !is_bare_domain(&team_domain) {
            return Self::Misconfigured(
                "ACCESS_TEAM_DOMAIN must be a domain such as dailyrock.cloudflareaccess.com"
                    .to_string(),
            );
        }

        let keys = make_keys(&team_domain);
        Self::Enforced {
            config: Arc::new(AccessConfig {
                team_domain,
                audience: audience.to_string(),
            }),
            keys,
        }
    }
}

/// Accepts `https://team.cloudflareaccess.com/` as well as the bare domain.
fn normalize_team_domain(raw: &str) -> String {
    let domain = raw.trim();
    let domain = domain.strip_prefix("https://").unwrap_or(domain);
    domain.trim_end_matches('/').to_string()
}

/// Only letters, digits, dots and dashes: no path, port, or credentials in the URL we download from.
fn is_bare_domain(domain: &str) -> bool {
    domain
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
}

/// The middleware: lets the request on to the handler, or answers with the error.
pub async fn require_access(
    State(mode): State<AccessMode>,
    request: Request,
    next: Next,
) -> Response {
    match authorize(&mode, request.headers()).await {
        Ok(()) => next.run(request).await,
        Err(error) => error.into_response(),
    }
}

/// Decides whether this request may continue.
async fn authorize(mode: &AccessMode, headers: &HeaderMap) -> Result<(), AppError> {
    match mode {
        AccessMode::Disabled => Ok(()),
        AccessMode::Misconfigured(reason) => Err(AppError::Internal(worker::Error::RustError(
            format!("Cloudflare Access is not configured: {reason}"),
        ))),
        AccessMode::Enforced { config, keys } => {
            let token = access_token(headers).map_err(|_| AppError::Unauthorized)?;
            let kid = decode_header(token)
                .ok()
                .and_then(|header| header.kid)
                .ok_or(AppError::Unauthorized)?;

            // Keys are downloaded on first use, and again when a token names a key we
            // have not seen (Cloudflare rotates its keys). Asking twice never happens.
            let key = match keys.key_for(&kid) {
                Some(key) => key,
                None => {
                    keys.refresh()
                        .await
                        .map_err(|error| AppError::Unavailable(error.to_string()))?;
                    keys.key_for(&kid).ok_or(AppError::Unauthorized)?
                }
            };

            verify_access(headers, &key, config)
                .map(|_email| ())
                .map_err(|_| AppError::Unauthorized)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::access::keys::{KeyFetchError, KeyFuture};
    use crate::{app_with_store, store};
    use axum::http::StatusCode;
    use axum_test::TestServer;
    use jsonwebtoken::{
        encode, get_current_timestamp, Algorithm, DecodingKey, EncodingKey, Header,
    };
    use serde_json::{json, Value};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Mutex;

    const ACCESS_PRIVATE: &str = include_str!("../../test-keys/access.pem");
    const ACCESS_PUBLIC: &str = include_str!("../../test-keys/access.pub.pem");
    const OTHER_PRIVATE: &str = include_str!("../../test-keys/other.pem");

    const TEAM: &str = "dailyrock.cloudflareaccess.com";
    const AUD: &str = "daily-rock-aud";

    /// A key source that never touches the network. `published` is what the
    /// "download" returns; `cached` is what the Worker holds in memory.
    struct InMemoryKeySource {
        cached: Mutex<HashMap<String, DecodingKey>>,
        published: Mutex<HashMap<String, DecodingKey>>,
        refreshes: AtomicUsize,
        download_fails: AtomicBool,
    }

    impl InMemoryKeySource {
        /// Cloudflare publishes the `access` key under `kid`; nothing is cached yet.
        fn publishing(kid: &str) -> Arc<Self> {
            let key = DecodingKey::from_rsa_pem(ACCESS_PUBLIC.as_bytes()).unwrap();
            Arc::new(Self {
                cached: Mutex::new(HashMap::new()),
                published: Mutex::new(HashMap::from([(kid.to_string(), key)])),
                refreshes: AtomicUsize::new(0),
                download_fails: AtomicBool::new(false),
            })
        }

        /// Pretends an earlier download already cached the published keys.
        fn already_downloaded(self: Arc<Self>) -> Arc<Self> {
            *self.cached.lock().unwrap() = self.published.lock().unwrap().clone();
            self
        }

        fn refreshes(&self) -> usize {
            self.refreshes.load(Ordering::SeqCst)
        }
    }

    impl AccessKeySource for InMemoryKeySource {
        fn key_for(&self, kid: &str) -> Option<DecodingKey> {
            self.cached.lock().unwrap().get(kid).cloned()
        }

        fn refresh(&self) -> KeyFuture<'_, Result<(), KeyFetchError>> {
            Box::pin(async move {
                self.refreshes.fetch_add(1, Ordering::SeqCst);
                if self.download_fails.load(Ordering::SeqCst) {
                    return Err(KeyFetchError(
                        "certs request answered status 502".to_string(),
                    ));
                }
                *self.cached.lock().unwrap() = self.published.lock().unwrap().clone();
                Ok(())
            })
        }
    }

    fn enforced(keys: &Arc<InMemoryKeySource>) -> AccessMode {
        AccessMode::Enforced {
            config: Arc::new(AccessConfig {
                team_domain: TEAM.to_string(),
                audience: AUD.to_string(),
            }),
            keys: keys.clone(),
        }
    }

    fn server(mode: AccessMode) -> TestServer {
        TestServer::new(app_with_store(
            Arc::new(store::InMemorySongStore::new()),
            mode,
        ))
    }

    fn claims() -> Value {
        let now = get_current_timestamp();
        json!({
            "aud": [AUD],
            "email": "you@example.com",
            "iss": format!("https://{TEAM}"),
            "iat": now,
            "exp": now + 3600,
        })
    }

    /// Signs `claims` with the given private key; `kid` goes in the token header.
    fn token(private_pem: &str, kid: Option<&str>, claims: &Value) -> String {
        let mut header = Header::new(Algorithm::RS256);
        header.kid = kid.map(str::to_string);
        let key = EncodingKey::from_rsa_pem(private_pem.as_bytes()).unwrap();
        encode(&header, claims, &key).unwrap()
    }

    fn valid_token(kid: &str) -> String {
        token(ACCESS_PRIVATE, Some(kid), &claims())
    }

    async fn assert_unauthorized(response: axum_test::TestResponse) {
        response.assert_status(StatusCode::UNAUTHORIZED);
        assert_eq!(response.text(), "\"Unauthorized\"");
    }

    // ---- Enforced mode: the token decides ----

    #[tokio::test]
    async fn valid_token_reaches_the_handler() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
            .await;

        response.assert_status_ok();
        let history: Vec<store::HistoryItem> = response.json();
        assert!(history.is_empty());
    }

    #[tokio::test]
    async fn valid_token_also_protects_writes() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        let response = server
            .post("/api/ratings")
            .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
            .json(&json!({ "daily_selection_id": "1", "rating": 5 }))
            .await;

        response.assert_status(StatusCode::CREATED);
    }

    #[tokio::test]
    async fn missing_header_is_unauthorized_without_downloading_keys() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        assert_unauthorized(server.get("/api/history").await).await;
        assert_eq!(keys.refreshes(), 0);
    }

    #[tokio::test]
    async fn garbage_token_is_unauthorized_without_downloading_keys() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", "not-a-jwt")
            .await;

        assert_unauthorized(response).await;
        assert_eq!(keys.refreshes(), 0);
    }

    #[tokio::test]
    async fn token_without_kid_is_unauthorized_without_downloading_keys() {
        let keys = InMemoryKeySource::publishing("kid-1").already_downloaded();
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header(
                "cf-access-jwt-assertion",
                token(ACCESS_PRIVATE, None, &claims()),
            )
            .await;

        assert_unauthorized(response).await;
        assert_eq!(keys.refreshes(), 0);
    }

    #[tokio::test]
    async fn expired_token_is_unauthorized() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));
        let mut expired = claims();
        expired["exp"] = json!(get_current_timestamp() - 3600);

        let response = server
            .get("/api/history")
            .add_header(
                "cf-access-jwt-assertion",
                token(ACCESS_PRIVATE, Some("kid-1"), &expired),
            )
            .await;

        assert_unauthorized(response).await;
    }

    #[tokio::test]
    async fn token_signed_by_another_key_is_unauthorized() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header(
                "cf-access-jwt-assertion",
                token(OTHER_PRIVATE, Some("kid-1"), &claims()),
            )
            .await;

        assert_unauthorized(response).await;
    }

    #[tokio::test]
    async fn token_for_another_app_is_unauthorized() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));
        let mut other_app = claims();
        other_app["aud"] = json!(["someone-elses-app"]);

        let response = server
            .get("/api/history")
            .add_header(
                "cf-access-jwt-assertion",
                token(ACCESS_PRIVATE, Some("kid-1"), &other_app),
            )
            .await;

        assert_unauthorized(response).await;
    }

    #[tokio::test]
    async fn unauthorized_response_does_not_reveal_why() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));
        let mut expired = claims();
        expired["exp"] = json!(get_current_timestamp() - 3600);
        let bad_token = token(ACCESS_PRIVATE, Some("kid-1"), &expired);

        let response = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", bad_token.clone())
            .await;

        let text = response.text();
        assert!(!text.to_lowercase().contains("expire"));
        assert!(!text.contains(&bad_token));
        assert!(response.maybe_header("www-authenticate").is_none());
    }

    // ---- Enforced mode: the keys ----

    #[tokio::test]
    async fn first_request_downloads_the_keys_once_and_later_requests_reuse_them() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));
        assert_eq!(keys.refreshes(), 0);

        for _ in 0..3 {
            server
                .get("/api/history")
                .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
                .await
                .assert_status_ok();
        }

        assert_eq!(keys.refreshes(), 1);
    }

    #[tokio::test]
    async fn unknown_kid_triggers_exactly_one_refetch_and_then_passes() {
        let keys = InMemoryKeySource::publishing("kid-1").already_downloaded();
        // Cloudflare rotates: a new key appears next to the old one.
        let new_key = DecodingKey::from_rsa_pem(ACCESS_PUBLIC.as_bytes()).unwrap();
        keys.published
            .lock()
            .unwrap()
            .insert("kid-2".to_string(), new_key);
        let server = server(enforced(&keys));

        server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
            .await
            .assert_status_ok();
        assert_eq!(keys.refreshes(), 0, "a cached kid must not download");

        server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-2"))
            .await
            .assert_status_ok();
        assert_eq!(keys.refreshes(), 1);

        server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-2"))
            .await
            .assert_status_ok();
        assert_eq!(keys.refreshes(), 1, "the new key is cached now");
    }

    #[tokio::test]
    async fn kid_that_is_still_unknown_after_the_refetch_is_unauthorized() {
        let keys = InMemoryKeySource::publishing("kid-1").already_downloaded();
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("made-up-kid"))
            .await;

        assert_unauthorized(response).await;
        assert_eq!(keys.refreshes(), 1, "one refetch per request, not a loop");
    }

    #[tokio::test]
    async fn failed_key_download_answers_503_and_hides_the_cause() {
        let keys = InMemoryKeySource::publishing("kid-1");
        keys.download_fails.store(true, Ordering::SeqCst);
        let server = server(enforced(&keys));

        let response = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
            .await;

        response.assert_status(StatusCode::SERVICE_UNAVAILABLE);
        let text = response.text();
        assert!(!text.contains("502"), "the cause is only logged: {text}");
        assert!(!text.contains("certs"), "the cause is only logged: {text}");
    }

    #[tokio::test]
    async fn requests_work_again_once_the_download_recovers() {
        let keys = InMemoryKeySource::publishing("kid-1");
        keys.download_fails.store(true, Ordering::SeqCst);
        let server = server(enforced(&keys));
        let header = || valid_token("kid-1");

        server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", header())
            .await
            .assert_status(StatusCode::SERVICE_UNAVAILABLE);

        keys.download_fails.store(false, Ordering::SeqCst);
        server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", header())
            .await
            .assert_status_ok();
    }

    // ---- Which routes are protected ----

    #[tokio::test]
    async fn health_stays_open_without_a_token_and_without_downloading_keys() {
        let keys = InMemoryKeySource::publishing("kid-1");
        keys.download_fails.store(true, Ordering::SeqCst);
        let server = server(enforced(&keys));

        let response = server.get("/api/health").await;

        response.assert_status_ok();
        let body: Value = response.json();
        assert_eq!(body["status"], "ok");
        assert_eq!(keys.refreshes(), 0);
    }

    #[tokio::test]
    async fn every_other_api_route_needs_a_token() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));
        let body = json!({ "daily_selection_id": "1", "rating": 5 });

        assert_unauthorized(server.get("/api/greet").await).await;
        assert_unauthorized(server.get("/api/daily_selection").await).await;
        assert_unauthorized(server.get("/api/history").await).await;
        assert_unauthorized(server.get("/api/progress").await).await;
        assert_unauthorized(server.post("/api/ratings").json(&body).await).await;
        assert_unauthorized(server.put("/api/ratings/r_1").json(&body).await).await;
    }

    #[tokio::test]
    async fn rejected_write_does_not_change_anything() {
        let keys = InMemoryKeySource::publishing("kid-1");
        let server = server(enforced(&keys));

        assert_unauthorized(
            server
                .post("/api/ratings")
                .json(&json!({ "daily_selection_id": "1", "rating": 5 }))
                .await,
        )
        .await;

        let history: Vec<store::HistoryItem> = server
            .get("/api/history")
            .add_header("cf-access-jwt-assertion", valid_token("kid-1"))
            .await
            .json();
        assert!(history.is_empty());
    }

    // ---- Disabled and misconfigured ----

    #[tokio::test]
    async fn disabled_mode_lets_requests_through_without_a_token() {
        let server = server(AccessMode::Disabled);

        server.get("/api/history").await.assert_status_ok();
        server.get("/api/health").await.assert_status_ok();
    }

    #[tokio::test]
    async fn misconfigured_mode_fails_closed_with_500_and_a_fixed_message() {
        let server = server(AccessMode::Misconfigured(
            "ACCESS_AUD is missing (private detail)".to_string(),
        ));

        let response = server.get("/api/history").await;

        response.assert_status(StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(
            response.text(),
            "\"Something went wrong. Please try again.\""
        );
        let post = server
            .post("/api/ratings")
            .json(&json!({ "daily_selection_id": "1", "rating": 5 }))
            .await;
        post.assert_status(StatusCode::INTERNAL_SERVER_ERROR);
        server.get("/api/health").await.assert_status_ok();
    }

    // ---- Choosing the mode from the Worker's variables ----

    fn mode_from(team: Option<&str>, aud: Option<&str>, disabled: Option<&str>) -> AccessMode {
        AccessMode::from_vars(team, aud, disabled, |_domain| {
            InMemoryKeySource::publishing("kid-1")
        })
    }

    fn assert_misconfigured(mode: AccessMode) {
        assert!(
            matches!(mode, AccessMode::Misconfigured(_)),
            "expected Misconfigured"
        );
    }

    #[test]
    fn mode_is_enforced_when_both_vars_are_set() {
        match mode_from(Some(TEAM), Some(AUD), None) {
            AccessMode::Enforced { config, .. } => {
                assert_eq!(config.team_domain, TEAM);
                assert_eq!(config.audience, AUD);
            }
            _ => panic!("expected Enforced"),
        }
    }

    #[test]
    fn mode_cleans_up_a_pasted_team_domain() {
        for raw in [
            "https://dailyrock.cloudflareaccess.com/",
            " dailyrock.cloudflareaccess.com ",
            "https://dailyrock.cloudflareaccess.com",
        ] {
            match mode_from(Some(raw), Some(" daily-rock-aud "), None) {
                AccessMode::Enforced { config, .. } => {
                    assert_eq!(config.team_domain, TEAM, "{raw}");
                    assert_eq!(config.audience, AUD);
                }
                _ => panic!("expected Enforced for {raw}"),
            }
        }
    }

    #[test]
    fn mode_hands_the_cleaned_domain_to_the_key_source() {
        let seen = Mutex::new(String::new());
        AccessMode::from_vars(Some("https://a.example.com/"), Some(AUD), None, |domain| {
            *seen.lock().unwrap() = domain.to_string();
            InMemoryKeySource::publishing("kid-1")
        });
        assert_eq!(*seen.lock().unwrap(), "a.example.com");
    }

    #[test]
    fn mode_is_misconfigured_when_a_var_is_missing_or_blank() {
        assert_misconfigured(mode_from(None, None, None));
        assert_misconfigured(mode_from(Some(TEAM), None, None));
        assert_misconfigured(mode_from(None, Some(AUD), None));
        assert_misconfigured(mode_from(Some("  "), Some(AUD), None));
        assert_misconfigured(mode_from(Some(TEAM), Some(""), None));
    }

    #[test]
    fn mode_is_misconfigured_when_the_team_domain_is_not_a_bare_domain() {
        for raw in [
            "evil.com/path",
            "user@evil.com",
            "evil.com:8443",
            "a.com?x=1",
            "http://dailyrock.cloudflareaccess.com",
        ] {
            assert_misconfigured(mode_from(Some(raw), Some(AUD), None));
        }
    }

    #[test]
    fn mode_is_disabled_only_for_the_exact_value_true() {
        assert!(matches!(
            mode_from(None, None, Some("true")),
            AccessMode::Disabled
        ));
        for value in ["True", "TRUE", "1", "yes", "false", "", " true"] {
            assert_misconfigured(mode_from(None, None, Some(value)));
        }
    }

    #[test]
    fn disabled_flag_wins_over_configured_vars() {
        assert!(matches!(
            mode_from(Some(TEAM), Some(AUD), Some("true")),
            AccessMode::Disabled
        ));
    }

    #[test]
    fn a_wrong_disabled_flag_does_not_turn_off_a_configured_check() {
        assert!(matches!(
            mode_from(Some(TEAM), Some(AUD), Some("false")),
            AccessMode::Enforced { .. }
        ));
    }
}
