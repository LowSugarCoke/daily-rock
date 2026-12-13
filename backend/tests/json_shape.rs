//! The exact JSON of `GET /api/history` and `GET /api/daily_selection`, key order included.
//! `Song` and `HistoryItem` share their song fields (`SongDetails`, flattened); these
//! goldens fail if that refactor, or a later one, changes what the frontend receives.

use axum_test::TestServer;
use backend::access::mode::AccessMode;
use backend::app_with_store_and_clock;
use backend::clock::TestClock;
use backend::local_day::toronto_time;
use backend::store::{format_timestamp, InMemorySongStore, Rating};
use std::sync::Arc;

const SONG_3: &str = r##""title":"Bohemian Rhapsody","artist":"Queen","era":"1970s","genre_tags":["Progressive Rock","Glam Rock"],"youtube_id":"fJ9rUzIMcZQ","album":"A Night At the Opera","year":1975,"cover_url":"https://is1-ssl.mzstatic.com/image/thumb/Music/v4/queen/600x600bb.jpg","cover_color":"#a77266""##;

/// An app on 12 December 2026, 15:00 Toronto, with song 3 rated at 09:00 that day
/// (when `rated` is true).
fn app(rated: bool) -> TestServer {
    let store = InMemorySongStore::new();
    if rated {
        store.ratings.lock().unwrap().push(Rating {
            id: "r-3".to_string(),
            daily_selection_id: "3".to_string(),
            rating: 4,
            note: Some("Nice".to_string()),
            timestamp: Some(format_timestamp(toronto_time(2026, 12, 12, 9, 0, 0))),
        });
    }
    let clock = Arc::new(TestClock::at_toronto(2026, 12, 12, 15, 0));
    TestServer::new(app_with_store_and_clock(
        Arc::new(store),
        AccessMode::Disabled,
        clock,
    ))
}

#[tokio::test]
async fn history_json_is_flat_and_names_the_song_song_id() {
    let response = app(true).get("/api/history").await;
    response.assert_status_ok();
    assert_eq!(
        response.text(),
        format!(
            r#"[{{"rating_id":"r-3","song_id":"3",{SONG_3},"rating":4,"note":"Nice","timestamp":"2026-12-12 14:00:00"}}]"#
        )
    );
}

#[tokio::test]
async fn daily_selection_json_is_the_flat_song_then_the_day_state_when_rated() {
    let response = app(true).get("/api/daily_selection").await;
    response.assert_status_ok();
    assert_eq!(
        response.text(),
        format!(
            r#"{{"id":"3",{SONG_3},"rated_today":true,"rating":4,"note":"Nice","has_next_song":true,"unlocks_at":"2026-12-13T05:00:00Z"}}"#
        )
    );
}

#[tokio::test]
async fn daily_selection_json_is_the_flat_song_then_the_day_state_when_unrated() {
    let response = app(false).get("/api/daily_selection").await;
    response.assert_status_ok();
    assert_eq!(
        response.text(),
        r##"{"id":"1","title":"Johnny B. Goode","artist":"Chuck Berry","era":"1950s","genre_tags":["Rock 'n' Roll"],"youtube_id":"T38v3-SSGcM","album":"Berry Is On Top","year":1958,"cover_url":"https://is1-ssl.mzstatic.com/image/thumb/Music/v4/berry/600x600bb.jpg","cover_color":"#eda273","rated_today":false,"rating":null,"note":null,"has_next_song":true,"unlocks_at":null}"##
    );
}
