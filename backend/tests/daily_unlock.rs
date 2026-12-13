//! One song unlocks per Toronto calendar day, checked through the router with a clock the
//! tests move (docs/adr/0009-one-song-per-calendar-day.md).

use axum_test::{TestResponse, TestServer};
use backend::access::mode::AccessMode;
use backend::app_with_store_and_clock;
use backend::clock::TestClock;
use backend::daily::DailySelection;
use backend::errors::{ALREADY_RATED_TODAY_CODE, ERROR_CODE_HEADER};
use backend::handlers::{ALREADY_RATED_TODAY, ONLY_TODAYS_SONG};
use backend::local_day::toronto_time;
use backend::store::{format_timestamp, HistoryItem, InMemorySongStore, Rating};
use http::StatusCode;
use serde_json::json;
use std::sync::Arc;

/// An in-memory app with the three-song catalog, and the clock that drives it.
fn app_at(year: i64, month: i64, day: i64, hour: i64, minute: i64) -> (TestServer, Arc<TestClock>) {
    let clock = Arc::new(TestClock::at_toronto(year, month, day, hour, minute));
    let app = app_with_store_and_clock(
        Arc::new(InMemorySongStore::new()),
        AccessMode::Disabled,
        clock.clone(),
    );
    (TestServer::new(app), clock)
}

async fn rate(server: &TestServer, song_id: &str, rating: u8) -> TestResponse {
    server
        .post("/api/ratings")
        .json(&json!({
            "daily_selection_id": song_id,
            "rating": rating,
            "note": format!("note {song_id}/{rating}"),
        }))
        .await
}

async fn today(server: &TestServer) -> DailySelection {
    let response = server.get("/api/daily_selection").await;
    response.assert_status_ok();
    response.json()
}

async fn history(server: &TestServer) -> Vec<HistoryItem> {
    server.get("/api/history").await.json()
}

#[tokio::test]
async fn an_unrated_song_is_todays_selection_and_open_for_rating() {
    let (server, _clock) = app_at(2026, 12, 12, 9, 0);

    let selection = today(&server).await;

    assert_eq!(selection.song.id, "1");
    assert!(!selection.rated_today);
    assert_eq!(selection.rating, None);
    assert_eq!(selection.note, None);
    assert!(selection.has_next_song);
    // Nothing to count down to until the song is rated.
    assert_eq!(selection.unlocks_at, None);
}

#[tokio::test]
async fn the_response_keeps_the_plain_song_fields_and_is_never_cached() {
    let (server, _clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 5)
        .await
        .assert_status(StatusCode::CREATED);

    let response = server.get("/api/daily_selection").await;

    assert_eq!(response.header("cache-control"), "no-store");
    let body: serde_json::Value = response.json();
    // The song's own fields sit at the top level, as before.
    assert_eq!(body["id"], "1");
    assert_eq!(body["title"], "Johnny B. Goode");
    assert_eq!(body["youtube_id"], "T38v3-SSGcM");
    assert_eq!(body["cover_color"], "#eda273");
    // Next to the new fields.
    assert_eq!(body["rated_today"], true);
    assert_eq!(body["rating"], 5);
    assert_eq!(body["note"], "note 1/5");
    assert_eq!(body["has_next_song"], true);
    // The next Toronto midnight (00:00 EST on the 13th is 05:00 UTC), as an ISO UTC instant.
    assert_eq!(body["unlocks_at"], "2026-12-13T05:00:00Z");
}

#[tokio::test]
async fn after_rating_the_same_song_stays_todays_selection_for_the_rest_of_the_day() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    for (hour, minute) in [(9, 0), (12, 0), (18, 30), (23, 59)] {
        clock.set_toronto(2026, 12, 12, hour, minute);
        let selection = today(&server).await;
        assert_eq!(selection.song.id, "1", "at {hour}:{minute}");
        assert!(selection.rated_today);
        assert_eq!(selection.rating, Some(4));
        assert_eq!(selection.note.as_deref(), Some("note 1/4"));
    }
}

#[tokio::test]
async fn a_second_new_song_cannot_be_rated_on_the_same_day() {
    let (server, _clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // The next song in line and a later one are both refused, with the "come back
    // tomorrow" message.
    for song_id in ["2", "3"] {
        let response = rate(&server, song_id, 5).await;
        response.assert_status(StatusCode::BAD_REQUEST);
        assert_eq!(response.json::<String>(), ALREADY_RATED_TODAY);
        // The page reacts to this code, not to the wording of the message.
        assert_eq!(
            response.headers()[ERROR_CODE_HEADER],
            ALREADY_RATED_TODAY_CODE
        );
    }
    assert_eq!(history(&server).await.len(), 1);
}

#[tokio::test]
async fn a_new_toronto_day_unlocks_the_next_song() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    clock.set_toronto(2026, 12, 13, 0, 0);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(!selection.rated_today);
    assert_eq!(selection.rating, None);

    rate(&server, "2", 3)
        .await
        .assert_status(StatusCode::CREATED);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(selection.rated_today);
}

#[tokio::test]
async fn half_past_eleven_in_toronto_is_still_the_same_day_although_utc_is_already_tomorrow() {
    // 23:30 EST on 12 December is 04:30 UTC on 13 December.
    let (server, clock) = app_at(2026, 12, 12, 23, 30);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(history(&server).await[0].timestamp, "2026-12-13 04:30:00");

    // The same Toronto evening, a few minutes later: still the Daily Selection.
    clock.set_toronto(2026, 12, 12, 23, 59);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "1");
    assert!(selection.rated_today);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);

    // Past Toronto midnight (05:00 UTC) the next song is open.
    clock.set_toronto(2026, 12, 13, 0, 1);
    assert_eq!(today(&server).await.song.id, "2");
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
}

#[tokio::test]
async fn a_rating_just_after_toronto_midnight_belongs_to_the_new_day() {
    let (server, clock) = app_at(2026, 12, 12, 21, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // 00:00:30 in Toronto is the next day, so song 2 is rated then and song 3 waits.
    clock.set_toronto(2026, 12, 13, 0, 0);
    clock.advance(30);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(today(&server).await.song.id, "2");
    rate(&server, "3", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn a_gap_of_several_days_unlocks_only_one_song() {
    let (server, clock) = app_at(2026, 12, 1, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // Nothing is rated for nine days.
    clock.set_toronto(2026, 12, 10, 9, 0);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(!selection.rated_today);

    // Missed days are not banked: song 3 is not open, and neither is a second song today.
    rate(&server, "3", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
    let response = rate(&server, "3", 4).await;
    response.assert_status(StatusCode::BAD_REQUEST);
    assert_eq!(response.json::<String>(), ALREADY_RATED_TODAY);
    assert_eq!(history(&server).await.len(), 2);
}

#[tokio::test]
async fn rating_the_same_song_again_today_updates_it_without_unlocking_anything() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    let first = history(&server).await.remove(0);

    clock.set_toronto(2026, 12, 12, 20, 0);
    rate(&server, "1", 2)
        .await
        .assert_status(StatusCode::CREATED);

    let items = history(&server).await;
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].rating, 2);
    // The song keeps the time it was first rated.
    assert_eq!(items[0].timestamp, first.timestamp);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "1");
    assert_eq!(selection.rating, Some(2));
    assert_eq!(selection.note.as_deref(), Some("note 1/2"));
    assert!(selection.rated_today);
}

#[tokio::test]
async fn re_rating_an_old_song_today_does_not_use_up_todays_new_song() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2026, 12, 13, 8, 0);

    // Song 1 was heard yesterday; changing its rating today does not make it today's Daily Selection.
    rate(&server, "1", 1)
        .await
        .assert_status(StatusCode::CREATED);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(!selection.rated_today);

    // Song 2 can still be rated today, and after that song 1 is still open to re-rating.
    rate(&server, "2", 5)
        .await
        .assert_status(StatusCode::CREATED);
    rate(&server, "1", 3)
        .await
        .assert_status(StatusCode::CREATED);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(selection.rated_today);
    assert_eq!(selection.rating, Some(5));
}

#[tokio::test]
async fn re_rating_an_old_song_after_todays_song_does_not_replace_todays_song() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2026, 12, 13, 8, 0);
    rate(&server, "2", 5)
        .await
        .assert_status(StatusCode::CREATED);

    clock.set_toronto(2026, 12, 13, 21, 0);
    rate(&server, "1", 1)
        .await
        .assert_status(StatusCode::CREATED);

    // Song 1's rating was edited later than song 2 was first rated, but today's Daily
    // Selection is the one first heard today.
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert_eq!(selection.rating, Some(5));
}

#[tokio::test]
async fn a_future_song_is_rejected_before_and_after_todays_rating() {
    let (server, _clock) = app_at(2026, 12, 12, 9, 0);

    let response = rate(&server, "3", 5).await;
    response.assert_status(StatusCode::BAD_REQUEST);
    assert_eq!(response.json::<String>(), ONLY_TODAYS_SONG);
    // Not the already-rated refusal, so the page keeps its form and shows the message.
    assert!(response.headers().get(ERROR_CODE_HEADER).is_none());
    assert!(history(&server).await.is_empty());
    assert_eq!(today(&server).await.song.id, "1");

    rate(&server, "1", 5)
        .await
        .assert_status(StatusCode::CREATED);
    rate(&server, "3", 5)
        .await
        .assert_status(StatusCode::BAD_REQUEST);
    let response = rate(&server, "no-such-song", 5).await;
    response.assert_status(StatusCode::BAD_REQUEST);
    assert_eq!(history(&server).await.len(), 1);
}

#[tokio::test]
async fn the_last_song_stays_on_the_page_and_the_catalog_then_ends() {
    let (server, clock) = app_at(2026, 12, 12, 9, 0);
    for (day, id) in [(12, "1"), (13, "2"), (14, "3")] {
        clock.set_toronto(2026, 12, day, 9, 0);
        rate(&server, id, 4)
            .await
            .assert_status(StatusCode::CREATED);
    }

    // The day the last song is rated: shown as done, with nothing to unlock tomorrow.
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "3");
    assert!(selection.rated_today);
    assert!(!selection.has_next_song);

    // The next day there is nothing left, as before.
    clock.set_toronto(2026, 12, 15, 9, 0);
    server
        .get("/api/daily_selection")
        .await
        .assert_status(StatusCode::NOT_FOUND);
    rate(&server, "4", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);
    rate(&server, "2", 1)
        .await
        .assert_status(StatusCode::CREATED);
}

#[tokio::test]
async fn spring_forward_day_unlocks_at_midnight_edt_not_an_hour_later() {
    // 8 March 2026: 02:00 EST jumps to 03:00 EDT.
    let (server, clock) = app_at(2026, 3, 7, 23, 30);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // 00:00 EST on 8 March (05:00 UTC) is a new day.
    clock.set_toronto(2026, 3, 8, 0, 0);
    assert_eq!(today(&server).await.song.id, "2");
    clock.set_toronto(2026, 3, 8, 1, 59);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // 03:00 EDT, one minute of real time later, is still 8 March.
    clock.advance(60);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(selection.rated_today);
    rate(&server, "3", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);

    // 23:59 EDT is still the 8th, though 03:59 UTC on the 9th.
    clock.set_toronto(2026, 3, 8, 23, 59);
    assert!(today(&server).await.rated_today);
    // 00:30 EDT on the 9th is 04:30 UTC, which a fixed UTC-5 boundary would call the 8th.
    clock.set_toronto(2026, 3, 9, 0, 30);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "3");
    assert!(!selection.rated_today);
}

#[tokio::test]
async fn fall_back_day_lasts_25_hours_and_unlocks_at_midnight_est() {
    // 1 November 2026: 02:00 EDT falls back to 01:00 EST.
    let (server, clock) = app_at(2026, 10, 31, 22, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    clock.set_toronto(2026, 11, 1, 0, 30);
    assert_eq!(today(&server).await.song.id, "2");
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);

    // 23:30 EST is 04:30 UTC on the 2nd, past where a fixed UTC-4 boundary would end the 1st.
    clock.set_toronto(2026, 11, 1, 23, 30);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "2");
    assert!(selection.rated_today);
    rate(&server, "3", 4)
        .await
        .assert_status(StatusCode::BAD_REQUEST);

    clock.set_toronto(2026, 11, 2, 0, 0);
    assert_eq!(today(&server).await.song.id, "3");
}

#[tokio::test]
async fn the_2027_changes_follow_the_same_rules() {
    // Second Sunday of March 2027 is the 14th; first Sunday of November is the 7th.
    let (server, clock) = app_at(2027, 3, 13, 20, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2027, 3, 14, 0, 30);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2027, 3, 14, 23, 59);
    assert!(today(&server).await.rated_today);
    clock.set_toronto(2027, 3, 15, 0, 30);
    assert_eq!(today(&server).await.song.id, "3");

    let (server, clock) = app_at(2027, 11, 6, 20, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2027, 11, 7, 0, 30);
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
    clock.set_toronto(2027, 11, 7, 23, 59);
    assert!(today(&server).await.rated_today);
    clock.set_toronto(2027, 11, 8, 0, 30);
    assert_eq!(today(&server).await.song.id, "3");
}

/// A Toronto wall-clock time: year, month, day, hour, minute.
type At = (i64, i64, i64, i64, i64);

/// An app whose store already holds `ratings` (song id and the Toronto time it was rated),
/// as a database that was filled before this rule existed, with `extra_songs` more songs
/// after the three in the catalog.
fn app_with_ratings(
    ratings: &[(&str, At)],
    extra_songs: usize,
    now: At,
) -> (TestServer, Arc<TestClock>) {
    let mut store = InMemorySongStore::new();
    for n in 0..extra_songs {
        let mut song = store.songs[2].clone();
        song.id = (4 + n).to_string();
        song.details.title = format!("Extra song {}", 4 + n);
        store.songs.push(song);
    }
    for (song_id, (year, month, day, hour, minute)) in ratings {
        let timestamp = format_timestamp(toronto_time(*year, *month, *day, *hour, *minute, 0));
        store.ratings.lock().unwrap().push(Rating {
            id: format!("seed-{song_id}"),
            daily_selection_id: song_id.to_string(),
            rating: 4,
            note: None,
            timestamp: Some(timestamp),
        });
    }
    let clock = Arc::new(TestClock::at_toronto(now.0, now.1, now.2, now.3, now.4));
    let app = app_with_store_and_clock(Arc::new(store), AccessMode::Disabled, clock.clone());
    (TestServer::new(app), clock)
}

#[tokio::test]
async fn a_song_that_is_not_the_first_unrated_one_can_be_todays_rated_selection() {
    // The deploy-day case: song 3 was rated this evening under the old rule, and songs
    // 1 and 2 were never rated.
    let (server, clock) =
        app_with_ratings(&[("3", (2026, 12, 12, 19, 59))], 0, (2026, 12, 12, 21, 0));

    let selection = today(&server).await;
    assert_eq!(selection.song.id, "3");
    assert!(selection.rated_today);
    assert_eq!(selection.rating, Some(4));
    assert!(selection.has_next_song, "songs 1 and 2 are still unheard");
    assert_eq!(
        selection.unlocks_at.as_deref(),
        Some("2026-12-13T05:00:00Z")
    );

    // Today's slot is used, so song 1 (the first unrated) is refused with the come-back message.
    let response = rate(&server, "1", 5).await;
    response.assert_status(StatusCode::BAD_REQUEST);
    assert_eq!(response.json::<String>(), ALREADY_RATED_TODAY);
    assert_eq!(history(&server).await.len(), 1);

    // Tomorrow the first unrated song unlocks.
    clock.set_toronto(2026, 12, 13, 0, 1);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "1");
    assert!(!selection.rated_today);
}

#[tokio::test]
async fn a_song_rated_out_of_order_is_skipped_when_its_turn_comes() {
    // Song 3 was rated on the 12th (outside the one-a-day flow), with a fourth song waiting.
    let (server, clock) =
        app_with_ratings(&[("3", (2026, 12, 12, 19, 59))], 1, (2026, 12, 13, 9, 0));

    assert_eq!(today(&server).await.song.id, "1");
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);

    clock.set_toronto(2026, 12, 14, 9, 0);
    assert_eq!(today(&server).await.song.id, "2");
    rate(&server, "2", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert!(today(&server).await.has_next_song);

    // Song 3 has its rating already, so the next song is 4, not 3.
    clock.set_toronto(2026, 12, 15, 9, 0);
    let selection = today(&server).await;
    assert_eq!(selection.song.id, "4");
    assert!(!selection.rated_today);
    // Song 3 can still be re-rated (it has a rating), and that does not use up the day.
    rate(&server, "3", 5)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(today(&server).await.song.id, "4");
    rate(&server, "4", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert!(!today(&server).await.has_next_song);
}

#[tokio::test]
async fn the_last_song_rated_today_has_no_next_song_even_after_out_of_order_ratings() {
    // Songs 1 and 2 were heard earlier; song 3, the last, is today's.
    let (server, _clock) = app_with_ratings(
        &[
            ("1", (2026, 12, 10, 9, 0)),
            ("2", (2026, 12, 11, 9, 0)),
            ("3", (2026, 12, 12, 9, 0)),
        ],
        0,
        (2026, 12, 12, 21, 0),
    );

    let selection = today(&server).await;
    assert_eq!(selection.song.id, "3");
    assert!(selection.rated_today);
    assert!(!selection.has_next_song);
}

#[tokio::test]
async fn unlocks_at_is_the_next_toronto_midnight_in_summer_and_on_dst_days() {
    // Summer: 00:00 EDT on 2 July is 04:00 UTC.
    let (server, _clock) = app_at(2026, 7, 1, 9, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(
        today(&server).await.unlocks_at.as_deref(),
        Some("2026-07-02T04:00:00Z")
    );

    // The 23-hour spring-forward day ends at 00:00 EDT on the 9th (04:00 UTC).
    let (server, _clock) = app_at(2026, 3, 8, 12, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(
        today(&server).await.unlocks_at.as_deref(),
        Some("2026-03-09T04:00:00Z")
    );

    // The 25-hour fall-back day ends at 00:00 EST on the 2nd (05:00 UTC).
    let (server, _clock) = app_at(2026, 11, 1, 12, 0);
    rate(&server, "1", 4)
        .await
        .assert_status(StatusCode::CREATED);
    assert_eq!(
        today(&server).await.unlocks_at.as_deref(),
        Some("2026-11-02T05:00:00Z")
    );
}
