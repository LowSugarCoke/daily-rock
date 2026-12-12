//! Chooses how API requests are checked, from the Worker's variables.
//!
//! The mode is chosen once per request:
//!
//! - `Enforced`: `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` are set. The token is checked.
//! - `Disabled`: `ACCESS_DISABLED` is exactly `true` (local development and CI).
//! - `Misconfigured`: neither. Every API request fails with 500, so a deploy that
//!   forgot the variables is closed instead of open.

use super::keys::AccessKeySource;
use super::AccessConfig;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::access::test_support::{InMemoryKeySource, AUD, TEAM};
    use std::sync::Mutex;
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
