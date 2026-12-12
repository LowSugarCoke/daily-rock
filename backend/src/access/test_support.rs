//! Test helpers shared by the access tests: a key source that never touches the network.

use super::keys::{AccessKeySource, KeyFetchError, KeyFuture};
use jsonwebtoken::DecodingKey;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

pub const ACCESS_PUBLIC: &str = include_str!("../../test-keys/access.pub.pem");

pub const TEAM: &str = "dailyrock.cloudflareaccess.com";
pub const AUD: &str = "daily-rock-aud";

/// A key source for tests. `published` is what the "download" returns;
/// `cached` is what the Worker holds in memory.
pub struct InMemoryKeySource {
    cached: Mutex<HashMap<String, DecodingKey>>,
    published: Mutex<HashMap<String, DecodingKey>>,
    refreshes: AtomicUsize,
    pub download_fails: AtomicBool,
}

impl InMemoryKeySource {
    /// Cloudflare publishes the `access` key under `kid`; nothing is cached yet.
    pub fn publishing(kid: &str) -> Arc<Self> {
        let source = Arc::new(Self {
            cached: Mutex::new(HashMap::new()),
            published: Mutex::new(HashMap::new()),
            refreshes: AtomicUsize::new(0),
            download_fails: AtomicBool::new(false),
        });
        source.publish(kid);
        source
    }

    /// Cloudflare starts publishing the `access` key under one more `kid` (a key rotation).
    pub fn publish(&self, kid: &str) {
        let key = DecodingKey::from_rsa_pem(ACCESS_PUBLIC.as_bytes()).unwrap();
        self.published.lock().unwrap().insert(kid.to_string(), key);
    }

    /// Pretends an earlier download already cached the published keys.
    pub fn already_downloaded(self: Arc<Self>) -> Arc<Self> {
        *self.cached.lock().unwrap() = self.published.lock().unwrap().clone();
        self
    }

    /// How many times `refresh` was called.
    pub fn refreshes(&self) -> usize {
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
