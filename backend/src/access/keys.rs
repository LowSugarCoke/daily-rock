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

/// Do not download the keys more than once in this many seconds. Without it,
/// anyone could make the Worker download on every request by sending tokens
/// with made-up `kid`s.
pub const REFRESH_COOLDOWN_SECS: u64 = 30;

/// The keys we hold and when we last downloaded them.
#[derive(Default)]
pub struct KeyCache {
    keys: HashMap<String, DecodingKey>,
    refreshed_at: Option<u64>,
}

impl KeyCache {
    pub fn get(&self, kid: &str) -> Option<DecodingKey> {
        self.keys.get(kid).cloned()
    }

    /// True when nothing was downloaded yet, or the last download is older than the cooldown.
    pub fn refresh_due(&self, now: u64) -> bool {
        match self.refreshed_at {
            None => true,
            // A clock that moved backwards must not block downloads.
            Some(at) => now < at || now - at >= REFRESH_COOLDOWN_SECS,
        }
    }

    /// Replaces all keys (so a key Cloudflare retired stops working).
    pub fn replace(&mut self, keys: HashMap<String, DecodingKey>, now: u64) {
        self.keys = keys;
        self.refreshed_at = Some(now);
    }
}

thread_local! {
    // A Workers isolate runs on one thread and serves many requests, so this
    // cache lives as long as the isolate. It is never borrowed across an `.await`.
    // It assumes one team domain per Worker, which is how Daily Rock is deployed.
    static CACHE: RefCell<KeyCache> = RefCell::new(KeyCache::default());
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

    async fn download(&self) -> Result<(), KeyFetchError> {
        let now = get_current_timestamp();
        if !CACHE.with(|cache| cache.borrow().refresh_due(now)) {
            return Ok(());
        }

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

        let keys = parse_jwks(&body)?;
        CACHE.with(|cache| cache.borrow_mut().replace(keys, now));
        Ok(())
    }
}

impl AccessKeySource for WorkersKeySource {
    fn key_for(&self, kid: &str) -> Option<DecodingKey> {
        CACHE.with(|cache| cache.borrow().get(kid))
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

    #[test]
    fn cache_starts_empty_and_is_due_for_a_download() {
        let cache = KeyCache::default();
        assert!(cache.get("kid-a").is_none());
        assert!(cache.refresh_due(0));
    }

    #[test]
    fn cache_replace_swaps_all_keys_and_starts_the_cooldown() {
        let mut cache = KeyCache::default();
        cache.replace(parse_jwks(&certs_body(&[jwk("old")])).unwrap(), 1_000);
        assert!(cache.get("old").is_some());

        cache.replace(parse_jwks(&certs_body(&[jwk("new")])).unwrap(), 2_000);
        assert!(
            cache.get("old").is_none(),
            "a retired key must stop working"
        );
        assert!(cache.get("new").is_some());
    }

    #[test]
    fn cache_refresh_waits_for_the_cooldown() {
        let mut cache = KeyCache::default();
        cache.replace(parse_jwks(&certs_body(&[jwk("a")])).unwrap(), 1_000);

        assert!(!cache.refresh_due(1_000));
        assert!(!cache.refresh_due(1_000 + REFRESH_COOLDOWN_SECS - 1));
        assert!(cache.refresh_due(1_000 + REFRESH_COOLDOWN_SECS));
        assert!(cache.refresh_due(500), "clock moved backwards");
    }
}
