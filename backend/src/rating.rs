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
    use crate::store::{FailingStore, InMemorySongStore, Rating, StoreOp};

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

    #[tokio::test]
    async fn test_can_rate_returns_the_selection_error() {
        let store =
            FailingStore::new().failing(StoreOp::GetDailySelection, "selection query failed");

        let error = can_rate(&store, "1").await.unwrap_err();

        assert_eq!(error.to_string(), "selection query failed");
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_rating_lookup_error() {
        let store = FailingStore::new().failing(StoreOp::HasRating, "rating query failed");

        // Song 1 is the daily selection, so the lookup only runs for another song.
        let error = can_rate(&store, "2").await.unwrap_err();

        assert_eq!(error.to_string(), "rating query failed");
    }

    #[test]
    fn test_new_rating_id_is_r_followed_by_a_timestamp() {
        let id = new_rating_id();

        let digits = id.strip_prefix("r_").expect("id starts with r_");
        assert!(!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()));
    }
}
