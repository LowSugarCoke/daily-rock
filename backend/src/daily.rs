//! Today's song: one song unlocks per calendar day (see `local_day` for what a day is).
//!
//! The song heard today is the one most recently rated for the first time during today's
//! Toronto day. While there is one, that song stays "today's selection", already rated,
//! until the next Toronto midnight. Otherwise, today's selection is the first song nobody
//! has rated yet, as it was before. A missed day does not pile up: after a gap there is
//! still just the one next song.

use crate::clock::Clock;
use crate::local_day::LocalDay;
use crate::store::{HistoryItem, Song, SongStore};
use serde::{Deserialize, Serialize};

/// The body of `GET /api/daily_selection`: the song's own fields, so clients written for
/// the plain song keep working, plus where today's listen stands.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct DailySelection {
    #[serde(flatten)]
    pub song: Song,
    /// Whether this song was already rated today. A new rating is refused until the next day.
    pub rated_today: bool,
    /// The star rating left on this song today; `null` while it is waiting to be rated.
    pub rating: Option<u8>,
    /// The note left with that rating, if any.
    pub note: Option<String>,
    /// Whether a song is waiting to unlock tomorrow. `false` after the last song in the
    /// catalog: nothing more will arrive until songs are added.
    pub has_next_song: bool,
}

/// The song first rated during the Toronto day that contains `clock`'s now, if any.
pub async fn rated_today(
    store: &(dyn SongStore + Send + Sync),
    clock: &dyn Clock,
) -> worker::Result<Option<HistoryItem>> {
    let today = LocalDay::containing(clock.now_unix());
    store
        .get_latest_rating_between(today.start_timestamp(), today.end_timestamp())
        .await
}

/// Today's selection, or `None` when every song has been rated on an earlier day.
/// A store error is returned to the caller unchanged.
pub async fn current(
    store: &(dyn SongStore + Send + Sync),
    clock: &dyn Clock,
) -> worker::Result<Option<DailySelection>> {
    if let Some(item) = rated_today(store, clock).await? {
        let has_next_song = store.get_daily_selection().await?.is_some();
        return Ok(Some(DailySelection {
            song: Song {
                id: item.song_id,
                title: item.title,
                artist: item.artist,
                era: item.era,
                genre_tags: item.genre_tags,
                youtube_id: item.youtube_id,
                album: item.album,
                year: item.year,
                cover_url: item.cover_url,
                cover_color: item.cover_color,
            },
            rated_today: true,
            rating: Some(item.rating),
            note: item.note,
            has_next_song,
        }));
    }
    Ok(store
        .get_daily_selection()
        .await?
        .map(|song| DailySelection {
            song,
            rated_today: false,
            rating: None,
            note: None,
            has_next_song: true,
        }))
}
