//! Cloudflare's public signing keys: where they come from and how they are kept.
//!
//! Cloudflare Access signs every token with a private key and publishes the
//! matching public keys at `https://<team domain>/cdn-cgi/access/certs`. Each key
//! has an id (`kid`) and each token names the key that signed it. The Worker
//! downloads the keys the first time it needs them, keeps them in memory, and
//! downloads them again when a token names a key it has not seen.
//!
//! `AccessKeySource` is the seam: the Worker uses `WorkersKeySource`, tests use
//! an in-memory source. (C++ analogy: an abstract class with a real and a fake
//! implementation.)

use jsonwebtoken::jwk::{AlgorithmParameters, Jwk};
use jsonwebtoken::{get_current_timestamp, DecodingKey};
use serde::Deserialize;
use std::cell::RefCell;
use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::pin::Pin;
use worker::send::SendFuture;
use worker::Fetch;

/// A boxed future that can be sent between threads, like the store traits use.
pub type KeyFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Why the keys could not be downloaded. The text is only for the server log.
#[derive(Debug, PartialEq, Eq)]
pub struct KeyFetchError(pub String);

impl fmt::Display for KeyFetchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for KeyFetchError {}

/// Where the public keys come from.
pub trait AccessKeySource: Send + Sync {
    /// The cached key with this `kid`. Never downloads anything.
    fn key_for(&self, kid: &str) -> Option<DecodingKey>;

    /// Downloads the keys again and replaces the cache. A source may skip the
    /// download (and return `Ok`) when it just refreshed.
    fn refresh(&self) -> KeyFuture<'_, Result<(), KeyFetchError>>;
}

/// Turns a certs response body into keys by `kid`.
///
/// Cloudflare's body looks like `{"keys": [...], "public_cert": ..., ...}`.
/// Only RSA keys with a `kid` are kept (tokens are RS256), and a key that
/// cannot be read is skipped instead of failing the whole download.
pub fn parse_jwks(body: &str) -> Result<HashMap<String, DecodingKey>, KeyFetchError> {
    #[derive(Deserialize)]
    struct RawJwks {
        keys: Vec<serde_json::Value>,
    }

    let raw: RawJwks = serde_json::from_str(body)
        .map_err(|error| KeyFetchError(format!("certs response is not a JWKS: {error}")))?;

    let keys: HashMap<String, DecodingKey> = raw
        .keys
        .into_iter()
        .filter_map(|value| serde_json::from_value::<Jwk>(value).ok())
        .filter(|jwk| matches!(jwk.algorithm, AlgorithmParameters::RSA(_)))
        .filter_map(|jwk| {
            let kid = jwk.common.key_id.clone()?;
            let key = DecodingKey::from_jwk(&jwk).ok()?;
            Some((kid, key))
        })
        .collect();

    if keys.is_empty() {
        return Err(KeyFetchError(
            "certs response has no usable RSA keys".to_string(),
        ));
    }
    Ok(keys)
}

/// After a successful download, do not download again for this many seconds.
/// Without a cooldown, anyone could make the Worker download on every request
/// by sending tokens with made-up `kid`s.
pub const REFRESH_COOLDOWN_SECS: u64 = 30;

/// After a failed (or still running) download, wait this long before trying again.
/// Shorter than the success cooldown so the Worker recovers quickly, but long
/// enough that a broken certs endpoint is not hit by every request.
pub const FAILED_REFRESH_COOLDOWN_SECS: u64 = 10;

const _: () = assert!(FAILED_REFRESH_COOLDOWN_SECS < REFRESH_COOLDOWN_SECS);

/// How the last download attempt went.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Attempt {
    /// Started and not finished (or never reported back).
    Running,
    Succeeded,
    Failed,
}

/// The keys we hold and when we last tried to download them.
#[derive(Default)]
pub struct KeyCache {
    keys: HashMap<String, DecodingKey>,
    last_attempt: Option<(u64, Attempt)>,
}

impl KeyCache {
    pub fn get(&self, kid: &str) -> Option<DecodingKey> {
        self.keys.get(kid).cloned()
    }

    pub fn has_keys(&self) -> bool {
        !self.keys.is_empty()
    }

    /// True when no download was attempted yet, or the last attempt is older than its cooldown.
    pub fn refresh_due(&self, now: u64) -> bool {
        match self.last_attempt {
            None => true,
            Some((at, attempt)) => {
                let cooldown = match attempt {
                    Attempt::Succeeded => REFRESH_COOLDOWN_SECS,
                    Attempt::Running | Attempt::Failed => FAILED_REFRESH_COOLDOWN_SECS,
                };
                // A clock that moved backwards must not block downloads.
                now < at || now - at >= cooldown
            }
        }
    }

    /// Call this BEFORE downloading. Returns true when the caller should download;
    /// the attempt is marked right away, so a request that arrives while the
    /// download is still running (or a made-up `kid` after it failed) does not start another.
    pub fn begin_refresh(&mut self, now: u64) -> bool {
        if !self.refresh_due(now) {
            return false;
        }
        self.last_attempt = Some((now, Attempt::Running));
        true
    }

    /// Replaces all keys (so a key Cloudflare retired stops working).
    pub fn record_success(&mut self, keys: HashMap<String, DecodingKey>, now: u64) {
        self.keys = keys;
        self.last_attempt = Some((now, Attempt::Succeeded));
    }

    /// Keeps the keys we hold and starts the short cooldown.
    pub fn record_failure(&mut self, now: u64) {
        self.last_attempt = Some((now, Attempt::Failed));
    }
}

/// A `KeyCache` together with the team domain its keys came from.
#[derive(Default)]
pub struct DomainCache {
    team_domain: String,
    cache: KeyCache,
}

impl DomainCache {
    /// The cache for `team_domain`. Keys held for a different domain are dropped:
    /// they must never verify tokens for this one.
    pub fn for_domain(&mut self, team_domain: &str) -> &mut KeyCache {
        if self.team_domain != team_domain {
            self.team_domain = team_domain.to_string();
            self.cache = KeyCache::default();
        }
        &mut self.cache
    }
}

thread_local! {
    // A Workers isolate runs on one thread and serves many requests, so this
    // cache lives as long as the isolate. It is never borrowed across an `.await`.
    static CACHE: RefCell<DomainCache> = RefCell::new(DomainCache::default());
}

/// Downloads the keys from Cloudflare with the Workers `fetch`, and caches them in memory.
pub struct WorkersKeySource {
    team_domain: String,
}

impl WorkersKeySource {
    pub fn new(team_domain: impl Into<String>) -> Self {
        Self {
            team_domain: team_domain.into(),
        }
    }

    fn with_cache<T>(&self, f: impl FnOnce(&mut KeyCache) -> T) -> T {
        CACHE.with(|cache| f(cache.borrow_mut().for_domain(&self.team_domain)))
    }

    async fn download(&self) -> Result<(), KeyFetchError> {
        // Mark the attempt before the first `.await`, so concurrent requests and
        // repeated failures do not each start their own download.
        if !self.with_cache(|cache| cache.begin_refresh(get_current_timestamp())) {
            // Skipped. With no keys at all the request cannot be checked: report that (503).
            return if self.with_cache(|cache| cache.has_keys()) {
                Ok(())
            } else {
                Err(KeyFetchError(
                    "no signing keys yet; the last certs download failed or is still running"
                        .to_string(),
                ))
            };
        }

        match self.fetch_keys().await {
            Ok(keys) => {
                self.with_cache(|cache| cache.record_success(keys, get_current_timestamp()));
                Ok(())
            }
            Err(error) => {
                self.with_cache(|cache| cache.record_failure(get_current_timestamp()));
                Err(error)
            }
        }
    }

    async fn fetch_keys(&self) -> Result<HashMap<String, DecodingKey>, KeyFetchError> {
        let url = format!("https://{}/cdn-cgi/access/certs", self.team_domain);
        let url = worker::Url::parse(&url)
            .map_err(|error| KeyFetchError(format!("bad certs URL {url}: {error}")))?;
        let mut response = Fetch::Url(url)
            .send()
            .await
            .map_err(|error| KeyFetchError(format!("certs request failed: {error}")))?;
        if response.status_code() != 200 {
            return Err(KeyFetchError(format!(
                "certs request answered status {}",
                response.status_code()
            )));
        }
        let body = response
            .text()
            .await
            .map_err(|error| KeyFetchError(format!("certs response unreadable: {error}")))?;

        parse_jwks(&body)
    }
}
impl AccessKeySource for WorkersKeySource {
    fn key_for(&self, kid: &str) -> Option<DecodingKey> {
        self.with_cache(|cache| cache.get(kid))
    }

    fn refresh(&self) -> KeyFuture<'_, Result<(), KeyFetchError>> {
        // `fetch` returns JavaScript values that are not `Send`; Workers run on
        // one thread, so wrapping the future is safe (same as the D1 store).
        Box::pin(SendFuture::new(self.download()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{Algorithm, EncodingKey};
    use serde_json::json;

    const ACCESS_PRIVATE: &str = include_str!("../../test-keys/access.pem");

    /// The public half of the test key as a JWK, with the given `kid`.
    fn jwk(kid: &str) -> Jwk {
        let key = EncodingKey::from_rsa_pem(ACCESS_PRIVATE.as_bytes()).unwrap();
        let mut jwk = Jwk::from_encoding_key(&key, Algorithm::RS256).unwrap();
        jwk.common.key_id = Some(kid.to_string());
        jwk
    }

    /// A body shaped like Cloudflare's: `keys` plus the extra fields it adds.
    fn certs_body(jwks: &[Jwk]) -> String {
        json!({
            "keys": jwks,
            "public_cert": { "kid": "ignored", "cert": "-----BEGIN CERTIFICATE-----" },
            "public_certs": [],
        })
        .to_string()
    }

    #[test]
    fn parse_jwks_keeps_rsa_keys_by_kid() {
        let keys = parse_jwks(&certs_body(&[jwk("kid-a"), jwk("kid-b")])).unwrap();
        let mut kids: Vec<_> = keys.keys().cloned().collect();
        kids.sort();
        assert_eq!(kids, vec!["kid-a", "kid-b"]);
    }

    #[test]
    fn parse_jwks_skips_unreadable_and_kidless_keys() {
        let mut kidless = jwk("x");
        kidless.common.key_id = None;
        let mut body: serde_json::Value =
            serde_json::from_str(&certs_body(&[jwk("good")])).unwrap();
        let keys = body["keys"].as_array_mut().unwrap();
        keys.push(json!({ "kty": "oct", "kid": "secret-key", "k": "c2VjcmV0" }));
        keys.push(json!({ "kty": "nonsense" }));
        keys.push(serde_json::to_value(&kidless).unwrap());

        let parsed = parse_jwks(&body.to_string()).unwrap();
        assert_eq!(parsed.keys().collect::<Vec<_>>(), vec!["good"]);
    }

    #[test]
    fn parse_jwks_without_usable_keys_is_an_error() {
        assert!(parse_jwks(r#"{"keys": []}"#).is_err());
        assert!(parse_jwks(r#"{"keys": [{"kty": "oct", "kid": "a", "k": "c2VjcmV0"}]}"#).is_err());
    }

    #[test]
    fn parse_jwks_rejects_non_jwks_bodies() {
        assert!(parse_jwks("<html>Cloudflare error</html>").is_err());
        assert!(parse_jwks(r#"{"error": "nope"}"#).is_err());
    }

    #[test]
    fn parsed_key_verifies_a_token_signed_by_the_matching_private_key() {
        use jsonwebtoken::{decode, encode, get_current_timestamp, Header, Validation};
        let keys = parse_jwks(&certs_body(&[jwk("kid-a")])).unwrap();
        let claims = json!({ "exp": get_current_timestamp() + 60 });
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some("kid-a".to_string());
        let token = encode(
            &header,
            &claims,
            &EncodingKey::from_rsa_pem(ACCESS_PRIVATE.as_bytes()).unwrap(),
        )
        .unwrap();

        let mut validation = Validation::new(Algorithm::RS256);
        validation.required_spec_claims.clear();
        let result = decode::<serde_json::Value>(&token, &keys["kid-a"], &validation);
        assert!(result.is_ok());
    }

    fn keys_of(kid: &str) -> HashMap<String, DecodingKey> {
        parse_jwks(&certs_body(&[jwk(kid)])).unwrap()
    }

    #[test]
    fn cache_starts_empty_and_is_due_for_a_download() {
        let cache = KeyCache::default();
        assert!(cache.get("kid-a").is_none());
        assert!(!cache.has_keys());
        assert!(cache.refresh_due(0));
    }

    #[test]
    fn cache_replace_swaps_all_keys() {
        let mut cache = KeyCache::default();
        cache.record_success(keys_of("old"), 1_000);
        assert!(cache.get("old").is_some());

        cache.record_success(keys_of("new"), 2_000);
        assert!(
            cache.get("old").is_none(),
            "a retired key must stop working"
        );
        assert!(cache.get("new").is_some());
    }

    #[test]
    fn refresh_after_a_success_waits_for_the_long_cooldown() {
        let mut cache = KeyCache::default();
        cache.record_success(keys_of("a"), 1_000);

        assert!(!cache.refresh_due(1_000));
        assert!(!cache.refresh_due(1_000 + REFRESH_COOLDOWN_SECS - 1));
        assert!(cache.refresh_due(1_000 + REFRESH_COOLDOWN_SECS));
        assert!(cache.refresh_due(500), "clock moved backwards");
    }

    #[test]
    fn refresh_after_a_failure_waits_for_the_short_cooldown() {
        let mut cache = KeyCache::default();
        assert!(cache.begin_refresh(1_000));
        cache.record_failure(1_000);

        assert!(!cache.refresh_due(1_000));
        assert!(!cache.refresh_due(1_000 + FAILED_REFRESH_COOLDOWN_SECS - 1));
        assert!(cache.refresh_due(1_000 + FAILED_REFRESH_COOLDOWN_SECS));
    }

    #[test]
    fn a_failed_download_keeps_the_keys_we_already_hold() {
        let mut cache = KeyCache::default();
        cache.record_success(keys_of("a"), 1_000);
        cache.record_failure(2_000);

        assert!(cache.get("a").is_some());
        assert!(cache.has_keys());
    }

    #[test]
    fn begin_refresh_marks_the_attempt_so_a_second_one_is_skipped() {
        let mut cache = KeyCache::default();

        assert!(cache.begin_refresh(1_000), "first request downloads");
        // The download has not finished yet: a concurrent request must not start another.
        assert!(!cache.begin_refresh(1_000));
        assert!(!cache.begin_refresh(1_000 + FAILED_REFRESH_COOLDOWN_SECS - 1));
    }

    #[test]
    fn an_attempt_that_never_finished_does_not_block_downloads_forever() {
        let mut cache = KeyCache::default();
        assert!(cache.begin_refresh(1_000));

        assert!(cache.begin_refresh(1_000 + FAILED_REFRESH_COOLDOWN_SECS));
    }

    #[test]
    fn cache_for_another_team_domain_starts_empty() {
        let mut store = DomainCache::default();
        store
            .for_domain("a.cloudflareaccess.com")
            .record_success(keys_of("kid-a"), 1_000);
        assert!(store.for_domain("a.cloudflareaccess.com").has_keys());

        let other = store.for_domain("b.cloudflareaccess.com");
        assert!(other.get("kid-a").is_none());
        assert!(!other.has_keys());
        assert!(other.refresh_due(1_001), "no cooldown carried over");
    }

    const TEAM: &str = "team-a.cloudflareaccess.com";
    const OTHER_TEAM: &str = "team-b.cloudflareaccess.com";

    /// Empties the process-wide key cache so a test starts from a known state.
    fn reset_cache() {
        CACHE.with(|cache| *cache.borrow_mut() = DomainCache::default());
    }

    /// Puts `team`'s cache in the state `setup` describes, then returns a source for it.
    /// Every setup marks an attempt "just now", so `download` takes the skip branch
    /// and never calls `worker::Fetch` (which needs the Workers runtime).
    fn source_with(team: &str, setup: impl FnOnce(&mut KeyCache, u64)) -> WorkersKeySource {
        let source = WorkersKeySource::new(team);
        source.with_cache(|cache| setup(cache, get_current_timestamp()));
        source
    }

    #[tokio::test]
    async fn refresh_while_a_download_is_running_and_no_keys_is_an_error() {
        reset_cache();
        let source = source_with(TEAM, |cache, now| assert!(cache.begin_refresh(now)));

        let result = source.refresh().await;

        assert!(
            result.is_err(),
            "no keys and no download allowed must report 503"
        );
        assert!(source.key_for("kid-a").is_none());
    }

    #[tokio::test]
    async fn refresh_after_a_failed_download_and_no_keys_is_an_error() {
        reset_cache();
        let source = source_with(TEAM, |cache, now| {
            assert!(cache.begin_refresh(now));
            cache.record_failure(now);
        });

        assert!(source.refresh().await.is_err());
    }

    #[tokio::test]
    async fn refresh_skips_the_download_and_keeps_keys_after_a_recent_success() {
        reset_cache();
        let source = source_with(TEAM, |cache, now| {
            cache.record_success(keys_of("kid-a"), now);
            // Still inside the success cooldown, so another download is not started.
            assert!(!cache.begin_refresh(now), "success cooldown still applies");
        });

        assert_eq!(source.refresh().await, Ok(()));
        assert!(source.key_for("kid-a").is_some());
    }

    #[tokio::test]
    async fn refresh_keeps_keys_while_a_new_download_is_running() {
        reset_cache();
        let source = source_with(TEAM, |cache, now| {
            // Keys from long ago, so the next attempt is due; it is marked Running.
            cache.record_success(keys_of("kid-a"), now - REFRESH_COOLDOWN_SECS - 1);
            assert!(cache.begin_refresh(now));
        });

        assert_eq!(source.refresh().await, Ok(()));
        assert!(source.key_for("kid-a").is_some());
    }

    #[tokio::test]
    async fn a_source_for_another_team_domain_does_not_see_the_first_domains_keys() {
        reset_cache();
        let first = source_with(TEAM, |cache, now| {
            cache.record_success(keys_of("kid-a"), now)
        });
        assert!(first.key_for("kid-a").is_some());

        // Same process-wide cache, different domain: the keys must not carry over.
        let second = source_with(OTHER_TEAM, |cache, now| {
            assert!(!cache.has_keys());
            assert!(cache.begin_refresh(now), "no cooldown carried over");
        });
        assert!(second.key_for("kid-a").is_none());
        assert!(
            second.refresh().await.is_err(),
            "the other domain has no keys of its own"
        );
    }
}
