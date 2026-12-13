//! A configurable test double for [`SongStore`], shared by unit and integration tests.
//! Compiled for unit tests and for the `test-support` feature, never for the Worker.

use super::models::{HistoryItem, HistoryQuery, Rating, Song};
use super::{InMemorySongStore, SongStore};
use crate::local_day::LocalDay;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;

/// A `SongStore` operation that [`FailingStore`] can be told to fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum StoreOp {
    GetDailySelection,
    SaveRating,
    GetHistory,
    GetLatestRatingBetween,
    GetCatalog,
    GetRatedIds,
    HasRating,
    UpdateRating,
}

impl StoreOp {
    const ALL: [StoreOp; 8] = [
        StoreOp::GetDailySelection,
        StoreOp::SaveRating,
        StoreOp::GetHistory,
        StoreOp::GetLatestRatingBetween,
        StoreOp::GetCatalog,
        StoreOp::GetRatedIds,
        StoreOp::HasRating,
        StoreOp::UpdateRating,
    ];
}

/// An `InMemorySongStore` whose selected operations fail with a chosen error message,
/// as a database outage would. Every other operation behaves like the in-memory store.
pub struct FailingStore {
    inner: InMemorySongStore,
    failures: HashMap<StoreOp, String>,
}

impl FailingStore {
    /// A store where nothing fails yet; add failures with [`FailingStore::failing`].
    pub fn new() -> Self {
        Self {
            inner: InMemorySongStore::new(),
            failures: HashMap::new(),
        }
    }

    /// A store where every operation fails with `message`.
    pub fn failing_all(message: &str) -> Self {
        StoreOp::ALL
            .into_iter()
            .fold(Self::new(), |store, op| store.failing(op, message))
    }

    /// Makes `op` fail with `message`.
    pub fn failing(mut self, op: StoreOp, message: &str) -> Self {
        self.failures.insert(op, message.to_string());
        self
    }

    fn failure(&self, op: StoreOp) -> Option<String> {
        self.failures.get(&op).cloned()
    }
}

impl Default for FailingStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SongStore for FailingStore {
    fn get_daily_selection(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Song>>> + Send + '_>> {
        match self.failure(StoreOp::GetDailySelection) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.get_daily_selection(),
        }
    }

    fn save_rating(
        &self,
        rating: Rating,
    ) -> Pin<Box<dyn Future<Output = worker::Result<()>> + Send + '_>> {
        match self.failure(StoreOp::SaveRating) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.save_rating(rating),
        }
    }

    fn get_history(
        &self,
        query: HistoryQuery,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<HistoryItem>>> + Send + '_>> {
        match self.failure(StoreOp::GetHistory) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.get_history(query),
        }
    }

    fn get_latest_rating_between(
        &self,
        day: LocalDay,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<HistoryItem>>> + Send + '_>> {
        match self.failure(StoreOp::GetLatestRatingBetween) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.get_latest_rating_between(day),
        }
    }

    fn get_catalog(&self) -> Pin<Box<dyn Future<Output = worker::Result<Vec<Song>>> + Send + '_>> {
        match self.failure(StoreOp::GetCatalog) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.get_catalog(),
        }
    }

    fn get_rated_ids(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<HashSet<String>>> + Send + '_>> {
        match self.failure(StoreOp::GetRatedIds) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.get_rated_ids(),
        }
    }

    fn has_rating(
        &self,
        song_id: String,
    ) -> Pin<Box<dyn Future<Output = worker::Result<bool>> + Send + '_>> {
        match self.failure(StoreOp::HasRating) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.has_rating(song_id),
        }
    }

    fn update_rating(
        &self,
        id: String,
        rating: Option<u8>,
        note: Option<String>,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Rating>>> + Send + '_>> {
        match self.failure(StoreOp::UpdateRating) {
            Some(message) => Box::pin(async move { Err(worker::Error::RustError(message)) }),
            None => self.inner.update_rating(id, rating, note),
        }
    }
}
