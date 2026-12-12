//! Cloudflare Access check: confirms a request comes from you.
//!
//! Cloudflare Access sits in front of the app. After you sign in, it adds a
//! signed token (a JWT) to every request in the `Cf-Access-Jwt-Assertion`
//! header. The backend checks that token before trusting the request.
//!
//! - this file checks one token against one key (`verify_access`);
//! - `keys` finds and caches Cloudflare's public keys;
//! - `mode` chooses, from the Worker's variables, whether the check runs;
//! - `middleware` runs the check on every API request.

pub mod keys;
pub mod middleware;
pub mod mode;

#[cfg(test)]
pub mod test_support;

use axum::http::HeaderMap;
use jsonwebtoken::{decode, errors::ErrorKind, Algorithm, DecodingKey, Validation};
use serde::Deserialize;

/// Which Cloudflare Access application the token must come from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessConfig {
    /// The team domain, for example `dailyrock.cloudflareaccess.com`.
    pub team_domain: String,
    /// The application's audience (AUD) tag.
    pub audience: String,
}

/// Why a request was not let in.
#[derive(Debug, PartialEq, Eq)]
pub enum AccessError {
    /// The request has no Access token.
    MissingToken,
    /// The token is malformed, signed by another key, or for another app.
    InvalidToken,
    /// The token was valid once, but its time is up.
    Expired,
}

/// The token's claims this check reads; `decode` checks the rest.
#[derive(Deserialize)]
struct AccessClaims {
    email: String,
}

/// The raw Access token in `headers`, or `MissingToken` when there is none.
pub fn access_token(headers: &HeaderMap) -> Result<&str, AccessError> {
    headers
        .get("cf-access-jwt-assertion")
        .and_then(|value| value.to_str().ok())
        .ok_or(AccessError::MissingToken)
}

/// Checks the Access token in `headers` against `key` and `config`, and
/// returns the signed-in email.
pub fn verify_access(
    headers: &HeaderMap,
    key: &DecodingKey,
    config: &AccessConfig,
) -> Result<String, AccessError> {
    let token = access_token(headers)?;

    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_audience(&[&config.audience]);
    validation.set_issuer(&[format!("https://{}", config.team_domain)]);
    // A token without these claims must not pass just because the check skipped them.
    validation.set_required_spec_claims(&["exp", "iss", "aud"]);

    let data =
        decode::<AccessClaims>(token, key, &validation).map_err(|error| match error.kind() {
            ErrorKind::ExpiredSignature => AccessError::Expired,
            _ => AccessError::InvalidToken,
        })?;
    Ok(data.claims.email)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;
    use jsonwebtoken::{encode, get_current_timestamp, Algorithm, EncodingKey, Header};
    use serde_json::{json, Value};

    // Test-only RSA keys. `access` stands in for Cloudflare's signing key;
    // `other` is a key Cloudflare never used.
    const ACCESS_PRIVATE: &str = include_str!("../test-keys/access.pem");
    const ACCESS_PUBLIC: &str = include_str!("../test-keys/access.pub.pem");
    const OTHER_PRIVATE: &str = include_str!("../test-keys/other.pem");

    /// Cloudflare's public key for the test tokens.
    fn access_key() -> DecodingKey {
        DecodingKey::from_rsa_pem(ACCESS_PUBLIC.as_bytes()).unwrap()
    }

    /// Claims like the ones Cloudflare Access puts in a fresh token for the
    /// team `dailyrock.cloudflareaccess.com` and the app `daily-rock-aud`.
    /// Change a field (for example `claims["exp"] = json!(...)`) to break one rule.
    fn claims() -> Value {
        let now = get_current_timestamp();
        json!({
            "aud": ["daily-rock-aud"],
            "email": "you@example.com",
            "iss": "https://dailyrock.cloudflareaccess.com",
            "iat": now,
            "exp": now + 3600,
        })
    }

    /// Signs `claims` with RS256 using the given private key, giving a token.
    fn sign(private_pem: &str, claims: &Value) -> String {
        let key = EncodingKey::from_rsa_pem(private_pem.as_bytes()).unwrap();
        encode(&Header::new(Algorithm::RS256), claims, &key).unwrap()
    }

    /// Request headers carrying `token` in the Access header.
    fn headers_with(token: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            "cf-access-jwt-assertion",
            HeaderValue::from_str(token).unwrap(),
        );
        headers
    }

    fn config() -> AccessConfig {
        AccessConfig {
            team_domain: "dailyrock.cloudflareaccess.com".to_string(),
            audience: "daily-rock-aud".to_string(),
        }
    }

    /// Runs the check on a request carrying `token`.
    fn check(token: &str) -> Result<String, AccessError> {
        verify_access(&headers_with(token), &access_key(), &config())
    }

    #[test]
    fn valid_token_returns_email() {
        let token = sign(ACCESS_PRIVATE, &claims());
        assert_eq!(check(&token), Ok("you@example.com".to_string()));
    }

    #[test]
    fn missing_header_is_rejected() {
        let result = verify_access(&HeaderMap::new(), &access_key(), &config());
        assert_eq!(result, Err(AccessError::MissingToken));
    }

    #[test]
    fn garbage_token_is_invalid() {
        assert_eq!(check("not-a-jwt"), Err(AccessError::InvalidToken));
    }

    #[test]
    fn token_signed_by_another_key_is_invalid() {
        let token = sign(OTHER_PRIVATE, &claims());
        assert_eq!(check(&token), Err(AccessError::InvalidToken));
    }

    #[test]
    fn token_for_another_app_is_invalid() {
        let mut claims = claims();
        claims["aud"] = json!(["someone-elses-app"]);
        let token = sign(ACCESS_PRIVATE, &claims);
        assert_eq!(check(&token), Err(AccessError::InvalidToken));
    }

    #[test]
    fn token_from_another_team_is_invalid() {
        let mut claims = claims();
        claims["iss"] = json!("https://evil.cloudflareaccess.com");
        let token = sign(ACCESS_PRIVATE, &claims);
        assert_eq!(check(&token), Err(AccessError::InvalidToken));
    }

    /// Base64url (no padding) of `bytes`, as JWT segments are written.
    fn base64url(bytes: &[u8]) -> String {
        const ALPHABET: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |acc, (i, b)| acc | (u32::from(*b) << (16 - 8 * i)));
            for i in 0..=chunk.len() {
                out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
            }
        }
        out
    }

    #[test]
    fn hs256_token_signed_with_the_public_key_is_invalid() {
        // Algorithm confusion: the attacker uses the public key bytes as an HMAC secret.
        let key = EncodingKey::from_secret(ACCESS_PUBLIC.as_bytes());
        let token = encode(&Header::new(Algorithm::HS256), &claims(), &key).unwrap();
        assert_eq!(check(&token), Err(AccessError::InvalidToken));
    }

    #[test]
    fn unsigned_alg_none_token_is_invalid() {
        let header = base64url(br#"{"alg":"none","typ":"JWT"}"#);
        let payload = base64url(claims().to_string().as_bytes());
        assert_eq!(
            check(&format!("{header}.{payload}.")),
            Err(AccessError::InvalidToken)
        );
        assert_eq!(
            check(&format!("{header}.{payload}")),
            Err(AccessError::InvalidToken)
        );
    }

    #[test]
    fn token_missing_a_required_claim_is_invalid() {
        for claim in ["iss", "aud", "email", "exp"] {
            let mut claims = claims();
            claims.as_object_mut().unwrap().remove(claim);
            let token = sign(ACCESS_PRIVATE, &claims);
            assert_eq!(
                check(&token),
                Err(AccessError::InvalidToken),
                "token without `{claim}` must be rejected"
            );
        }
    }

    #[test]
    fn expired_token_is_rejected() {
        let mut claims = claims();
        claims["exp"] = json!(get_current_timestamp() - 3600);
        let token = sign(ACCESS_PRIVATE, &claims);
        assert_eq!(check(&token), Err(AccessError::Expired));
    }
}
