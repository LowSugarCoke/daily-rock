use crate::store::SongStore;

/// Whether the song with `song_id` may be rated right now.
///
/// Only the current daily selection can get a new rating. A song that already has a
/// rating stays open for re-rating, which updates the existing rating. Any other song,
/// such as a future one or an unknown id, cannot be rated. A store error is returned
/// to the caller unchanged.
pub async fn can_rate(
    store: &(dyn SongStore + Send + Sync),
    song_id: &str,
) -> worker::Result<bool> {
    let is_current = store
        .get_daily_selection()
        .await?
        .is_some_and(|song| song.id == song_id);
    if is_current {
        return Ok(true);
    }
    store.has_rating(song_id.to_string()).await
}

/// A new rating id of the form `r_<timestamp>`: the current time in milliseconds on
/// Workers, where `std::time` is unavailable, and in nanoseconds elsewhere.
pub fn new_rating_id() -> String {
    #[cfg(target_arch = "wasm32")]
    {
        format!("r_{}", worker::js_sys::Date::now() as u64)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        format!(
            "r_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{HistoryItem, HistoryQuery, InMemorySongStore, Rating, Song};
    use std::collections::HashSet;
    use std::future::Future;
    use std::pin::Pin;

    fn rating_for(song_id: &str) -> Rating {
        Rating {
            id: format!("r{song_id}"),
            daily_selection_id: song_id.to_string(),
            rating: 4,
            note: None,
            timestamp: None,
        }
    }

    #[tokio::test]
    async fn test_can_rate_the_current_daily_selection() {
        let store = InMemorySongStore::new();

        assert!(can_rate(&store, "1").await.unwrap());
    }

    #[tokio::test]
    async fn test_cannot_rate_a_future_song() {
        let store = InMemorySongStore::new();

        assert!(!can_rate(&store, "3").await.unwrap());
    }

    #[tokio::test]
    async fn test_cannot_rate_an_unknown_song() {
        let store = InMemorySongStore::new();

        assert!(!can_rate(&store, "no-such-song").await.unwrap());
    }

    #[tokio::test]
    async fn test_can_rate_again_a_song_that_already_has_a_rating() {
        let store = InMemorySongStore::new();
        store.save_rating(rating_for("1")).await.unwrap();

        // Song 2 is the daily selection now, but song 1 keeps its rating.
        assert!(can_rate(&store, "1").await.unwrap());
        assert!(can_rate(&store, "2").await.unwrap());
        assert!(!can_rate(&store, "3").await.unwrap());
    }

    #[tokio::test]
    async fn test_cannot_rate_a_new_song_once_every_song_is_rated() {
        let store = InMemorySongStore::new();
        for id in ["1", "2", "3"] {
            store.save_rating(rating_for(id)).await.unwrap();
        }

        assert!(!can_rate(&store, "4").await.unwrap());
        assert!(can_rate(&store, "2").await.unwrap());
    }

    /// A store whose daily selection or rating lookup fails, like D1 being down.
    struct FailingStore {
        selection_fails: bool,
    }

    impl SongStore for FailingStore {
        fn get_daily_selection(
            &self,
        ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Song>>> + Send + '_>> {
            let fails = self.selection_fails;
            Box::pin(async move {
                if fails {
                    Err(worker::Error::RustError(
                        "selection query failed".to_string(),
                    ))
                } else {
                    Ok(None)
                }
            })
        }

        fn save_rating(
            &self,
            _rating: Rating,
        ) -> Pin<Box<dyn Future<Output = worker::Result<()>> + Send + '_>> {
            Box::pin(async { Ok(()) })
        }

        fn get_history(
            &self,
            _query: HistoryQuery,
        ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<HistoryItem>>> + Send + '_>> {
            Box::pin(async { Ok(vec![]) })
        }

        fn get_catalog(
            &self,
        ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<Song>>> + Send + '_>> {
            Box::pin(async { Ok(vec![]) })
        }

        fn get_rated_ids(
            &self,
        ) -> Pin<Box<dyn Future<Output = worker::Result<HashSet<String>>> + Send + '_>> {
            Box::pin(async { Ok(HashSet::new()) })
        }

        fn has_rating(
            &self,
            _song_id: String,
        ) -> Pin<Box<dyn Future<Output = worker::Result<bool>> + Send + '_>> {
            Box::pin(async { Err(worker::Error::RustError("rating query failed".to_string())) })
        }

        fn update_rating(
            &self,
            _id: String,
            _rating: Option<u8>,
            _note: Option<String>,
        ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Rating>>> + Send + '_>> {
            Box::pin(async { Ok(None) })
        }
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_selection_error() {
        let store = FailingStore {
            selection_fails: true,
        };

        let error = can_rate(&store, "1").await.unwrap_err();

        assert_eq!(error.to_string(), "selection query failed");
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_rating_lookup_error() {
        let store = FailingStore {
            selection_fails: false,
        };

        let error = can_rate(&store, "1").await.unwrap_err();

        assert_eq!(error.to_string(), "rating query failed");
    }

    #[test]
    fn test_new_rating_id_is_r_followed_by_a_timestamp() {
        let id = new_rating_id();

        let digits = id.strip_prefix("r_").expect("id starts with r_");
        assert!(!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()));
    }
}
