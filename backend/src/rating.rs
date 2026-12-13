use crate::clock::Clock;
use crate::store::SongStore;

/// What `can_rate` decided about a rating request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RateCheck {
    /// The rating may be saved.
    Allowed,
    /// A different song was already rated today, so the next one waits for tomorrow.
    AlreadyRatedToday,
    /// The song is not the one to rate: a future song, or an id that is not in the catalog.
    NotTodaysSong,
}

impl RateCheck {
    pub fn is_allowed(self) -> bool {
        self == RateCheck::Allowed
    }
}

/// Whether the song with `song_id` may be rated right now.
///
/// A song that already has a rating stays open for re-rating, which updates the existing
/// rating but never moves the day it was first heard. A song without a rating can be
/// rated only when it is today's selection and no song was rated yet today (Toronto day):
/// one new song a day. Any other song, such as a future one or an unknown id, cannot be
/// rated. A store error is returned to the caller unchanged.
pub async fn can_rate(
    store: &(dyn SongStore + Send + Sync),
    clock: &dyn Clock,
    song_id: &str,
) -> worker::Result<RateCheck> {
    if store.has_rating(song_id.to_string()).await? {
        return Ok(RateCheck::Allowed);
    }
    if crate::daily::rated_today(store, clock).await?.is_some() {
        return Ok(RateCheck::AlreadyRatedToday);
    }
    let is_current = store
        .get_daily_selection()
        .await?
        .is_some_and(|song| song.id == song_id);
    Ok(if is_current {
        RateCheck::Allowed
    } else {
        RateCheck::NotTodaysSong
    })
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
    use crate::clock::TestClock;
    use crate::local_day::toronto_time;
    use crate::store::format_timestamp;
    use crate::store::{FailingStore, InMemorySongStore, Rating, StoreOp};

    /// A rating of `song_id` made at the Toronto time given.
    fn rating_at(song_id: &str, day: i64, hour: i64) -> Rating {
        Rating {
            id: format!("r{song_id}"),
            daily_selection_id: song_id.to_string(),
            rating: 4,
            note: None,
            timestamp: Some(format_timestamp(toronto_time(2026, 12, day, hour, 0, 0))),
        }
    }

    fn december_12() -> TestClock {
        TestClock::at_toronto(2026, 12, 12, 20, 0)
    }

    #[tokio::test]
    async fn test_can_rate_the_current_daily_selection() {
        let store = InMemorySongStore::new();

        let check = can_rate(&store, &december_12(), "1").await.unwrap();

        assert_eq!(check, RateCheck::Allowed);
        assert!(check.is_allowed());
    }

    #[tokio::test]
    async fn test_cannot_rate_a_future_song() {
        let store = InMemorySongStore::new();

        let check = can_rate(&store, &december_12(), "3").await.unwrap();

        assert_eq!(check, RateCheck::NotTodaysSong);
        assert!(!check.is_allowed());
    }

    #[tokio::test]
    async fn test_cannot_rate_an_unknown_song() {
        let store = InMemorySongStore::new();

        let check = can_rate(&store, &december_12(), "no-such-song")
            .await
            .unwrap();

        assert_eq!(check, RateCheck::NotTodaysSong);
    }

    #[tokio::test]
    async fn test_cannot_rate_a_new_song_after_one_was_rated_today() {
        let store = InMemorySongStore::new();
        store.save_rating(rating_at("1", 12, 9)).await.unwrap();
        let clock = december_12();

        // Song 2 is next in line, but song 1 was rated earlier today.
        assert_eq!(
            can_rate(&store, &clock, "2").await.unwrap(),
            RateCheck::AlreadyRatedToday
        );
        assert_eq!(
            can_rate(&store, &clock, "3").await.unwrap(),
            RateCheck::AlreadyRatedToday
        );
        // Song 1 can still be re-rated.
        assert_eq!(
            can_rate(&store, &clock, "1").await.unwrap(),
            RateCheck::Allowed
        );
    }

    #[tokio::test]
    async fn test_can_rate_the_next_song_on_the_next_day() {
        let store = InMemorySongStore::new();
        store.save_rating(rating_at("1", 12, 9)).await.unwrap();
        let clock = december_12();
        clock.set_toronto(2026, 12, 13, 0, 0);

        assert_eq!(
            can_rate(&store, &clock, "2").await.unwrap(),
            RateCheck::Allowed
        );
        assert_eq!(
            can_rate(&store, &clock, "3").await.unwrap(),
            RateCheck::NotTodaysSong
        );
    }

    #[tokio::test]
    async fn test_can_rate_again_a_song_rated_on_an_earlier_day() {
        let store = InMemorySongStore::new();
        store.save_rating(rating_at("1", 10, 9)).await.unwrap();
        store.save_rating(rating_at("2", 11, 9)).await.unwrap();
        let clock = december_12();

        assert!(can_rate(&store, &clock, "1").await.unwrap().is_allowed());
        assert!(can_rate(&store, &clock, "2").await.unwrap().is_allowed());
        assert!(can_rate(&store, &clock, "3").await.unwrap().is_allowed());
    }

    #[tokio::test]
    async fn test_cannot_rate_a_new_song_once_every_song_is_rated() {
        let store = InMemorySongStore::new();
        for (id, day) in [("1", 8), ("2", 9), ("3", 10)] {
            store.save_rating(rating_at(id, day, 9)).await.unwrap();
        }
        let clock = december_12();

        assert_eq!(
            can_rate(&store, &clock, "4").await.unwrap(),
            RateCheck::NotTodaysSong
        );
        assert!(can_rate(&store, &clock, "2").await.unwrap().is_allowed());
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_selection_error() {
        let store =
            FailingStore::new().failing(StoreOp::GetDailySelection, "selection query failed");

        let error = can_rate(&store, &december_12(), "1").await.unwrap_err();

        assert_eq!(error.to_string(), "selection query failed");
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_rating_lookup_error() {
        let store = FailingStore::new().failing(StoreOp::HasRating, "rating query failed");

        let error = can_rate(&store, &december_12(), "2").await.unwrap_err();

        assert_eq!(error.to_string(), "rating query failed");
    }

    #[tokio::test]
    async fn test_can_rate_returns_the_todays_rating_error() {
        let store =
            FailingStore::new().failing(StoreOp::GetLatestRatingBetween, "window query failed");

        let error = can_rate(&store, &december_12(), "1").await.unwrap_err();

        assert_eq!(error.to_string(), "window query failed");
    }
    #[test]
    fn test_new_rating_id_is_r_followed_by_a_timestamp() {
        let id = new_rating_id();

        let digits = id.strip_prefix("r_").expect("id starts with r_");
        assert!(!digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()));
    }
}
