use crate::local_day::LocalDay;
use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;

pub mod d1;
pub mod in_memory;
pub mod models;
#[cfg(any(test, feature = "test-support"))]
pub mod test_support;
pub mod timestamp;

pub use d1::*;
pub use in_memory::*;
pub use models::*;
#[cfg(any(test, feature = "test-support"))]
pub use test_support::*;
pub use timestamp::*;

pub trait SongStore {
    /// The first song without a rating, or `None` when every song has been rated.
    /// A store failure is an `Err`, so callers can tell it apart from an empty catalog.
    fn get_daily_selection(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Song>>> + Send + '_>>;

    fn save_rating(
        &self,
        rating: Rating,
    ) -> Pin<Box<dyn Future<Output = worker::Result<()>> + Send + '_>>;

    fn get_history(
        &self,
        query: HistoryQuery,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<HistoryItem>>> + Send + '_>>;

    /// The latest rating made during `day` (`[day.start, day.end)`), with its song; `None`
    /// when nothing was rated then. The stores turn the day's bounds into `YYYY-MM-DD HH:MM:SS`
    /// UTC text, the form of a rating's timestamp, and compare it as text. A rating keeps the
    /// timestamp of its first save through re-rating, so this finds the song first heard that
    /// day. Ties go to the higher song id.
    fn get_latest_rating_between(
        &self,
        day: LocalDay,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<HistoryItem>>> + Send + '_>>;

    /// Every song in the catalog, in catalog order.
    fn get_catalog(&self) -> Pin<Box<dyn Future<Output = worker::Result<Vec<Song>>> + Send + '_>>;

    /// The ids of every song that has a rating, i.e. the songs already heard.
    fn get_rated_ids(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<HashSet<String>>> + Send + '_>>;

    /// Whether the song with this id already has a rating.
    fn has_rating(
        &self,
        song_id: String,
    ) -> Pin<Box<dyn Future<Output = worker::Result<bool>> + Send + '_>>;

    /// Changes the rating and/or note of an existing rating, keeping its listen date.
    /// `None` leaves a field as it is; an empty note removes the note.
    /// Returns the updated rating, or `None` when no rating has this id.
    fn update_rating(
        &self,
        id: String,
        rating: Option<u8>,
        note: Option<String>,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Rating>>> + Send + '_>>;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_day::toronto_time;

    #[tokio::test]
    async fn test_in_memory_song_store_returns_first_song() {
        let store = InMemorySongStore::new();
        let current = store.get_daily_selection().await.unwrap();
        assert!(current.is_some());
        let song = current.unwrap();
        assert_eq!(song.id, "1");
        assert_eq!(song.title, "Johnny B. Goode");
    }

    #[tokio::test]
    async fn test_in_memory_song_store_gating_progression() {
        let store = InMemorySongStore::new();

        // Initially, first song is "1"
        let song1 = store.get_daily_selection().await.unwrap().unwrap();
        assert_eq!(song1.id, "1");

        // Rate song 1
        let rating1 = Rating {
            id: "r1".to_string(),
            daily_selection_id: "1".to_string(),
            rating: 5,
            note: Some("Awesome track".to_string()),
            timestamp: None,
        };
        store.save_rating(rating1).await.unwrap();

        // Now, first song should be "2"
        let song2 = store.get_daily_selection().await.unwrap().unwrap();
        assert_eq!(song2.id, "2");
        assert_eq!(song2.title, "Whole Lotta Love");

        // Rate song 2
        let rating2 = Rating {
            id: "r2".to_string(),
            daily_selection_id: "2".to_string(),
            rating: 4,
            note: None,
            timestamp: None,
        };
        store.save_rating(rating2).await.unwrap();

        // Now, first song should be "3"
        let song3 = store.get_daily_selection().await.unwrap().unwrap();
        assert_eq!(song3.id, "3");
    }

    #[tokio::test]
    async fn test_in_memory_song_store_has_rating() {
        let store = InMemorySongStore::new();
        assert!(!store.has_rating("1".to_string()).await.unwrap());

        store
            .save_rating(Rating {
                id: "r1".to_string(),
                daily_selection_id: "1".to_string(),
                rating: 4,
                note: None,
                timestamp: None,
            })
            .await
            .unwrap();

        assert!(store.has_rating("1".to_string()).await.unwrap());
        assert!(!store.has_rating("2".to_string()).await.unwrap());
    }

    #[tokio::test]
    async fn test_in_memory_song_store_re_rating_keeps_the_listening_day() {
        let store = InMemorySongStore::new();
        store
            .save_rating(Rating {
                id: "r1".to_string(),
                daily_selection_id: "1".to_string(),
                rating: 3,
                note: Some("First listen".to_string()),
                timestamp: Some("2026-08-01 10:00:00".to_string()),
            })
            .await
            .unwrap();

        store
            .save_rating(Rating {
                id: "r2".to_string(),
                daily_selection_id: "1".to_string(),
                rating: 5,
                note: None,
                timestamp: Some("2026-08-20 18:30:00".to_string()),
            })
            .await
            .unwrap();

        let history = store.get_history(HistoryQuery::default()).await.unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].rating_id, "r1");
        assert_eq!(history[0].rating, 5);
        assert_eq!(history[0].note, None);
        assert_eq!(history[0].timestamp, "2026-08-01 10:00:00");
    }

    fn rating_at(id: &str, song_id: &str, timestamp: Option<&str>) -> Rating {
        Rating {
            id: id.to_string(),
            daily_selection_id: song_id.to_string(),
            rating: 4,
            note: None,
            timestamp: timestamp.map(str::to_string),
        }
    }

    /// 12 December 2026 in Toronto: 05:00 UTC to 05:00 UTC the next day.
    fn december_12() -> LocalDay {
        LocalDay::containing(toronto_time(2026, 12, 12, 12, 0, 0))
    }

    async fn latest_in(store: &InMemorySongStore, day: LocalDay) -> Option<String> {
        store
            .get_latest_rating_between(day)
            .await
            .unwrap()
            .map(|item| item.song_id)
    }

    #[tokio::test]
    async fn test_in_memory_latest_rating_between_includes_the_start_and_excludes_the_end() {
        let store = InMemorySongStore::new();
        store
            .save_rating(rating_at("r1", "1", Some("2026-12-12 05:00:00")))
            .await
            .unwrap();
        store
            .save_rating(rating_at("r2", "2", Some("2026-12-13 05:00:00")))
            .await
            .unwrap();
        let day = december_12();
        let next_day = LocalDay::containing(day.end);

        assert_eq!(latest_in(&store, day).await.as_deref(), Some("1"));
        assert_eq!(latest_in(&store, next_day).await.as_deref(), Some("2"));
        // Narrowing the day by one second at each end leaves both ratings outside it.
        let inside = LocalDay {
            start: day.start + 1,
            end: day.end - 1,
        };
        assert_eq!(latest_in(&store, inside).await, None);
    }

    #[tokio::test]
    async fn test_in_memory_latest_rating_between_picks_the_newest_then_the_higher_song() {
        let store = InMemorySongStore::new();
        for (id, song, ts) in [
            ("r1", "1", "2026-12-12 15:00:00"),
            ("r2", "2", "2026-12-12 16:00:00"),
            ("r3", "3", "2026-12-12 16:00:00"),
        ] {
            store
                .save_rating(rating_at(id, song, Some(ts)))
                .await
                .unwrap();
        }

        // Songs 2 and 3 share the newest time: the higher song number wins.
        assert_eq!(latest_in(&store, december_12()).await.as_deref(), Some("3"));
        let item = store
            .get_latest_rating_between(december_12())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(item.rating_id, "r3");
        assert_eq!(item.timestamp, "2026-12-12 16:00:00");
        assert_eq!(item.title, "Bohemian Rhapsody");
    }

    #[tokio::test]
    async fn test_in_memory_latest_rating_between_ignores_unstamped_and_orphan_ratings() {
        let store = InMemorySongStore::new();
        store.save_rating(rating_at("r1", "1", None)).await.unwrap();
        store
            .save_rating(rating_at("r2", "no-such-song", Some("2026-12-12 15:00:00")))
            .await
            .unwrap();

        assert_eq!(latest_in(&store, december_12()).await, None);
    }
    #[tokio::test]
    async fn test_in_memory_song_store_without_songs_has_no_daily_selection() {
        let store = InMemorySongStore {
            songs: vec![],
            ratings: std::sync::Mutex::new(Vec::new()),
        };
        assert_eq!(store.get_daily_selection().await.unwrap(), None);
    }

    #[tokio::test]
    async fn test_in_memory_song_store_concurrency() {
        use std::sync::Arc;
        let store = Arc::new(InMemorySongStore::new());
        let mut handles = vec![];

        for i in 1..=10 {
            let store_clone = Arc::clone(&store);
            let handle = tokio::spawn(async move {
                let rating = Rating {
                    id: format!("r_{}", i),
                    daily_selection_id: "1".to_string(),
                    rating: ((i % 5) + 1) as u8,
                    note: Some(format!("Concurrency note {}", i)),
                    timestamp: None,
                };
                store_clone.save_rating(rating).await.unwrap();
            });
            handles.push(handle);
        }

        for handle in handles {
            handle.await.unwrap();
        }

        let ratings = store.ratings.lock().unwrap();
        assert_eq!(ratings.len(), 1);
        assert_eq!(ratings[0].daily_selection_id, "1");
    }
}
