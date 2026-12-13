use super::models::{HistoryItem, HistoryQuery, Rating, Song};
use super::timestamp::format_timestamp;
use super::SongStore;
use crate::local_day::LocalDay;
use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;
use worker::send::SendFuture;

pub struct InMemorySongStore {
    pub songs: Vec<Song>,
    /// Ratings saved so far; the mutex lets the `&self` store methods change them.
    pub ratings: std::sync::Mutex<Vec<Rating>>,
}

impl InMemorySongStore {
    pub fn new() -> Self {
        Self {
            songs: vec![
                Song {
                    id: "1".to_string(),
                    title: "Johnny B. Goode".to_string(),
                    artist: "Chuck Berry".to_string(),
                    era: "1950s".to_string(),
                    genre_tags: vec!["Rock 'n' Roll".to_string()],
                    youtube_id: "T38v3-SSGcM".to_string(),
                    album: "Berry Is On Top".to_string(),
                    year: 1958,
                    cover_url:
                        "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/berry/600x600bb.jpg"
                            .to_string(),
                    cover_color: "#eda273".to_string(),
                },
                Song {
                    id: "2".to_string(),
                    title: "Whole Lotta Love".to_string(),
                    artist: "Led Zeppelin".to_string(),
                    era: "1960s".to_string(),
                    genre_tags: vec!["Hard Rock".to_string(), "Classic Rock".to_string()],
                    youtube_id: "HQmmM_vIi4I".to_string(),
                    album: "Led Zeppelin II".to_string(),
                    year: 1969,
                    cover_url:
                        "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/zep2/600x600bb.jpg"
                            .to_string(),
                    cover_color: "#b28470".to_string(),
                },
                Song {
                    id: "3".to_string(),
                    title: "Bohemian Rhapsody".to_string(),
                    artist: "Queen".to_string(),
                    era: "1970s".to_string(),
                    genre_tags: vec!["Progressive Rock".to_string(), "Glam Rock".to_string()],
                    youtube_id: "fJ9rUzIMcZQ".to_string(),
                    album: "A Night At the Opera".to_string(),
                    year: 1975,
                    cover_url:
                        "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/queen/600x600bb.jpg"
                            .to_string(),
                    cover_color: "#a77266".to_string(),
                },
            ],
            ratings: std::sync::Mutex::new(Vec::new()),
        }
    }
}

impl Default for InMemorySongStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SongStore for InMemorySongStore {
    fn get_daily_selection(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Song>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let rated_ids: std::collections::HashSet<String> = self
                .ratings
                .lock()
                .unwrap()
                .iter()
                .map(|r| r.daily_selection_id.clone())
                .collect();
            Ok(self
                .songs
                .iter()
                .find(|s| !rated_ids.contains(&s.id))
                .cloned())
        }))
    }

    fn save_rating(
        &self,
        rating: Rating,
    ) -> Pin<Box<dyn Future<Output = worker::Result<()>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let mut ratings = self.ratings.lock().unwrap();
            // Re-rating a song changes its rating and note only, like the D1 upsert:
            // the id and the listening day stay as they were.
            match ratings
                .iter_mut()
                .find(|r| r.daily_selection_id == rating.daily_selection_id)
            {
                Some(existing) => {
                    existing.rating = rating.rating;
                    existing.note = rating.note;
                }
                None => ratings.push(rating),
            }
            Ok(())
        }))
    }

    fn get_history(
        &self,
        query: HistoryQuery,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<HistoryItem>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let ratings = self.ratings.lock().unwrap();
            let mut items = Vec::new();
            for r in ratings.iter() {
                if let Some(song) = self.songs.iter().find(|s| s.id == r.daily_selection_id) {
                    if let Some(ref era_filter) = query.era {
                        if song.era != *era_filter {
                            continue;
                        }
                    }
                    if let Some(ref artist_filter) = query.artist {
                        if !song.artist.eq_ignore_ascii_case(artist_filter) {
                            continue;
                        }
                    }
                    if let Some(ref genre_filter) = query.genre {
                        if !song
                            .genre_tags
                            .iter()
                            .any(|g| g.eq_ignore_ascii_case(genre_filter))
                        {
                            continue;
                        }
                    }

                    items.push(HistoryItem {
                        rating_id: r.id.clone(),
                        song_id: song.id.clone(),
                        title: song.title.clone(),
                        artist: song.artist.clone(),
                        era: song.era.clone(),
                        genre_tags: song.genre_tags.clone(),
                        youtube_id: song.youtube_id.clone(),
                        album: song.album.clone(),
                        year: song.year,
                        cover_url: song.cover_url.clone(),
                        cover_color: song.cover_color.clone(),
                        rating: r.rating,
                        note: r.note.clone(),
                        timestamp: r
                            .timestamp
                            .clone()
                            .unwrap_or_else(|| "2026-08-15 00:00:00".to_string()),
                    });
                }
            }
            items.sort_by(|a, b| b.rating_id.cmp(&a.rating_id));
            Ok(items)
        }))
    }

    fn get_latest_rating_between(
        &self,
        day: LocalDay,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<HistoryItem>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let (from, to) = (format_timestamp(day.start), format_timestamp(day.end));
            let ratings = self.ratings.lock().unwrap();
            // Like the D1 query: an inner join with the songs, newest timestamp first, and
            // the higher song number first among equal timestamps.
            let latest = ratings
                .iter()
                .filter_map(|r| {
                    let timestamp = r.timestamp.as_deref()?;
                    if timestamp < from.as_str() || timestamp >= to.as_str() {
                        return None;
                    }
                    let song = self.songs.iter().find(|s| s.id == r.daily_selection_id)?;
                    Some((timestamp, song.id.parse::<i64>().unwrap_or(0), r, song))
                })
                .max_by(|a, b| (a.0, a.1).cmp(&(b.0, b.1)));
            Ok(latest.map(|(timestamp, _, r, song)| HistoryItem {
                rating_id: r.id.clone(),
                song_id: song.id.clone(),
                title: song.title.clone(),
                artist: song.artist.clone(),
                era: song.era.clone(),
                genre_tags: song.genre_tags.clone(),
                youtube_id: song.youtube_id.clone(),
                album: song.album.clone(),
                year: song.year,
                cover_url: song.cover_url.clone(),
                cover_color: song.cover_color.clone(),
                rating: r.rating,
                note: r.note.clone(),
                timestamp: timestamp.to_string(),
            }))
        }))
    }

    fn get_catalog(&self) -> Pin<Box<dyn Future<Output = worker::Result<Vec<Song>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move { Ok(self.songs.clone()) }))
    }

    fn get_rated_ids(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<HashSet<String>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            Ok(self
                .ratings
                .lock()
                .unwrap()
                .iter()
                .map(|r| r.daily_selection_id.clone())
                .collect())
        }))
    }

    fn has_rating(
        &self,
        song_id: String,
    ) -> Pin<Box<dyn Future<Output = worker::Result<bool>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            Ok(self
                .ratings
                .lock()
                .unwrap()
                .iter()
                .any(|r| r.daily_selection_id == song_id))
        }))
    }

    fn update_rating(
        &self,
        id: String,
        rating: Option<u8>,
        note: Option<String>,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Rating>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let mut ratings = self.ratings.lock().unwrap();
            let Some(existing) = ratings.iter_mut().find(|r| r.id == id) else {
                return Ok(None);
            };
            if let Some(rating) = rating {
                existing.rating = rating;
            }
            if let Some(note) = note {
                existing.note = if note.is_empty() { None } else { Some(note) };
            }
            Ok(Some(existing.clone()))
        }))
    }
}
