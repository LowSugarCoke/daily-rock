use super::models::{HistoryItem, HistoryQuery, Rating, Song, SongDetails};
use super::timestamp::format_timestamp;
use super::SongStore;
use crate::local_day::LocalDay;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;
use worker::send::SendFuture;

/// The song columns of a D1 row, as `SongDetails` but with the genre tags still the JSON
/// text stored in the column. `D1Song` and `D1HistoryItem` both flatten it, so a D1 row
/// has the same flat shape as before: `serde_wasm_bindgen` reads the row as a map.
#[derive(Debug, Serialize, Deserialize)]
pub struct D1SongDetails {
    pub title: String,
    pub artist: String,
    pub era: String,
    pub genre_tags: String, // Stored as a JSON-serialized array in SQLite/D1
    pub youtube_id: String,
    pub album: String,
    pub year: u16,
    pub cover_url: String,
    pub cover_color: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct D1Song {
    pub id: String,
    #[serde(flatten)]
    pub details: D1SongDetails,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct D1HistoryItem {
    pub rating_id: String,
    pub song_id: String,
    #[serde(flatten)]
    pub details: D1SongDetails,
    pub rating: u8,
    pub note: Option<String>,
    pub timestamp: String,
}

/// The song columns shared by every query that returns a song, after `s.id`. D1 rows
/// deserialize into `D1Song` and `D1HistoryItem`, so these names must match the fields of
/// `D1SongDetails` (checked by a test below).
macro_rules! song_detail_columns {
    () => {
        "s.title, s.artist, s.era, s.genre_tags, s.youtube_id, s.album, s.year, s.cover_url, s.cover_color"
    };
}

/// Column list for a `songs s` row, in `D1Song` field order.
const SONG_COLUMNS: &str = concat!("s.id, ", song_detail_columns!());

/// The newest rating made in `[?1, ?2)` (UTC text, like `CURRENT_TIMESTAMP`), with its
/// song. The inner join skips a rating whose song is gone. Equal timestamps go to the
/// higher song number. It lives in a `.sql` file so `frontend/src/daily-unlock.test.ts`
/// runs the very same text on SQLite; the song columns match `song_detail_columns!`
/// (checked by a test below).
const LATEST_RATING_BETWEEN_SQL: &str = include_str!("sql/latest_rating_between.sql");

/// Saves a rating, stamped with `?5` (or the database clock when that is NULL). Saving
/// again for the same song changes the rating and note only, so a song keeps the time it
/// was first rated: that time is the day it counts as heard. Also run by the SQLite test.
const SAVE_RATING_SQL: &str = include_str!("sql/save_rating.sql");
#[derive(Debug, Deserialize)]
struct D1RatedId {
    daily_selection_id: String,
}

/// Reads the JSON array of genre tags stored in a `genre_tags` column.
/// A malformed value reads as no tags rather than failing the whole query.
fn parse_genre_tags(genre_tags: &str) -> Vec<String> {
    serde_json::from_str(genre_tags).unwrap_or_default()
}

impl From<D1SongDetails> for SongDetails {
    fn from(details: D1SongDetails) -> Self {
        Self {
            title: details.title,
            artist: details.artist,
            era: details.era,
            genre_tags: parse_genre_tags(&details.genre_tags),
            youtube_id: details.youtube_id,
            album: details.album,
            year: details.year,
            cover_url: details.cover_url,
            cover_color: details.cover_color,
        }
    }
}

impl From<D1Song> for Song {
    fn from(song: D1Song) -> Self {
        Self {
            id: song.id,
            details: song.details.into(),
        }
    }
}

impl From<D1HistoryItem> for HistoryItem {
    fn from(item: D1HistoryItem) -> Self {
        Self {
            rating_id: item.rating_id,
            song_id: item.song_id,
            details: item.details.into(),
            rating: item.rating,
            note: item.note,
            timestamp: item.timestamp,
        }
    }
}

pub struct D1SongStore {
    pub db: worker::d1::D1Database,
}

impl D1SongStore {
    pub fn new(db: worker::d1::D1Database) -> Self {
        Self { db }
    }

    // A helper method that performs the D1 database query and deserializes the fields.
    // A query failure is an `Err`; `Ok(None)` means every song has been rated.
    async fn fetch_daily_selection(&self) -> worker::Result<Option<Song>> {
        let statement = self.db.prepare(format!(
            "SELECT {SONG_COLUMNS} \
             FROM songs s \
             LEFT JOIN ratings r ON s.id = r.daily_selection_id \
             WHERE r.id IS NULL \
             ORDER BY CAST(s.id AS INTEGER) ASC LIMIT 1",
        ));
        Ok(statement.first::<D1Song>(None).await?.map(Song::from))
    }
}

impl SongStore for D1SongStore {
    fn get_daily_selection(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Song>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            self.fetch_daily_selection().await
        }))
    }

    fn save_rating(
        &self,
        rating: Rating,
    ) -> Pin<Box<dyn Future<Output = worker::Result<()>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let statement = self.db.prepare(SAVE_RATING_SQL);

            // A missing note must bind as NULL: `Option::None` converts to JS
            // `undefined`, which D1 rejects (D1_TYPE_ERROR, a 500 for the app's
            // `note: null`).
            let null = worker::wasm_bindgen::JsValue::NULL;
            let statement = statement.bind(&[
                rating.id.into(),
                rating.daily_selection_id.into(),
                rating.rating.into(),
                rating.note.map_or(null.clone(), Into::into),
                rating.timestamp.map_or(null, Into::into),
            ])?;
            statement.run().await?;
            Ok(())
        }))
    }

    fn get_history(
        &self,
        query: HistoryQuery,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Vec<HistoryItem>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let mut sql = concat!(
                "SELECT r.id AS rating_id, r.daily_selection_id AS song_id, ",
                song_detail_columns!(),
                ", r.rating, r.note, r.timestamp \
                 FROM ratings r \
                 JOIN songs s ON r.daily_selection_id = s.id"
            )
            .to_string();

            let mut conditions = Vec::new();
            let mut binds: Vec<worker::wasm_bindgen::JsValue> = Vec::new();

            if let Some(ref era) = query.era {
                conditions.push("s.era = ?".to_string());
                binds.push(worker::wasm_bindgen::JsValue::from(era.clone()));
            }
            if let Some(ref artist) = query.artist {
                // NOCASE (ASCII only) matches the in-memory store; `LIKE` below is ASCII case-insensitive too.
                conditions.push("s.artist = ? COLLATE NOCASE".to_string());
                binds.push(worker::wasm_bindgen::JsValue::from(artist.clone()));
            }
            if let Some(ref genre) = query.genre {
                conditions.push("s.genre_tags LIKE ?".to_string());
                binds.push(worker::wasm_bindgen::JsValue::from(format!(
                    "%\"{}\"%",
                    genre
                )));
            }

            if !conditions.is_empty() {
                sql.push_str(" WHERE ");
                sql.push_str(&conditions.join(" AND "));
            }

            sql.push_str(" ORDER BY r.timestamp DESC, r.id DESC");

            let statement = self.db.prepare(&sql);
            let statement = if !binds.is_empty() {
                statement.bind(&binds)?
            } else {
                statement
            };

            let d1_result = statement.all().await?;
            let d1_items: Vec<D1HistoryItem> = d1_result.results()?;

            Ok(d1_items.into_iter().map(HistoryItem::from).collect())
        }))
    }

    fn get_latest_rating_between(
        &self,
        day: LocalDay,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<HistoryItem>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let statement = self.db.prepare(LATEST_RATING_BETWEEN_SQL);
            let statement = statement.bind(&[
                format_timestamp(day.start).into(),
                format_timestamp(day.end).into(),
            ])?;
            Ok(statement
                .first::<D1HistoryItem>(None)
                .await?
                .map(HistoryItem::from))
        }))
    }

    fn get_catalog(&self) -> Pin<Box<dyn Future<Output = worker::Result<Vec<Song>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let statement = self.db.prepare(format!(
                "SELECT {SONG_COLUMNS} FROM songs s ORDER BY CAST(s.id AS INTEGER) ASC"
            ));
            let d1_songs: Vec<D1Song> = statement.all().await?.results()?;
            Ok(d1_songs.into_iter().map(Song::from).collect())
        }))
    }

    fn get_rated_ids(
        &self,
    ) -> Pin<Box<dyn Future<Output = worker::Result<HashSet<String>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let statement = self.db.prepare("SELECT daily_selection_id FROM ratings");
            let rows: Vec<D1RatedId> = statement.all().await?.results()?;
            Ok(rows.into_iter().map(|r| r.daily_selection_id).collect())
        }))
    }

    fn has_rating(
        &self,
        song_id: String,
    ) -> Pin<Box<dyn Future<Output = worker::Result<bool>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            let statement = self.db.prepare(
                "SELECT daily_selection_id FROM ratings WHERE daily_selection_id = ?1 LIMIT 1",
            );
            let statement = statement.bind(&[song_id.into()])?;
            Ok(statement.first::<D1RatedId>(None).await?.is_some())
        }))
    }

    fn update_rating(
        &self,
        id: String,
        rating: Option<u8>,
        note: Option<String>,
    ) -> Pin<Box<dyn Future<Output = worker::Result<Option<Rating>>> + Send + '_>> {
        Box::pin(SendFuture::new(async move {
            // NULL keeps the column and an empty note becomes NULL. The timestamp stays,
            // so editing a rating does not move the day the song was heard.
            let statement = self.db.prepare(
                "UPDATE ratings \
                 SET rating = COALESCE(?2, rating), \
                     note = CASE WHEN ?3 IS NULL THEN note ELSE NULLIF(?3, '') END \
                 WHERE id = ?1 \
                 RETURNING id, daily_selection_id, rating, note, timestamp",
            );
            let null = worker::wasm_bindgen::JsValue::NULL;
            let statement = statement.bind(&[
                id.into(),
                rating.map_or(null.clone(), Into::into),
                note.map_or(null, Into::into),
            ])?;
            statement.first::<Rating>(None).await
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d1_song(genre_tags: &str) -> D1Song {
        D1Song {
            id: "7".to_string(),
            details: d1_song_details(genre_tags),
        }
    }

    fn d1_song_details(genre_tags: &str) -> D1SongDetails {
        D1SongDetails {
            title: "Title".to_string(),
            artist: "Artist".to_string(),
            era: "1970s".to_string(),
            genre_tags: genre_tags.to_string(),
            youtube_id: "yt".to_string(),
            album: "Album".to_string(),
            year: 1975,
            cover_url: "https://example.com/c.jpg".to_string(),
            cover_color: "#000000".to_string(),
        }
    }

    /// The JSON keys of a serialized struct, in field order.
    fn field_names<T: Serialize>(value: &T) -> Vec<String> {
        serde_json::to_value(value)
            .unwrap()
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect()
    }

    #[test]
    fn d1_song_details_has_the_fields_of_song_details() {
        // `From<D1SongDetails>` fails to compile on a missing field; this also catches a
        // renamed one, which would only fail when a D1 row is read.
        let song = Song::from(d1_song("[]"));
        let mut d1_fields = field_names(&d1_song_details("[]"));
        let mut song_fields = field_names(&song.details);
        d1_fields.sort();
        song_fields.sort();
        assert_eq!(d1_fields, song_fields);
    }

    #[test]
    fn song_detail_columns_are_the_fields_of_d1_song_details() {
        let mut columns: Vec<String> = song_detail_columns!()
            .split(", ")
            .map(|column| {
                column
                    .strip_prefix("s.")
                    .expect("a songs column")
                    .to_string()
            })
            .collect();
        columns.sort();
        let mut fields = field_names(&d1_song_details("[]"));
        fields.sort();
        assert_eq!(columns, fields);
    }

    #[test]
    fn latest_rating_between_sql_selects_the_shared_song_columns() {
        // The macro can not take a file, so the .sql file spells the columns out. Whitespace
        // aside, they must be the ones every other song query uses.
        let sql = LATEST_RATING_BETWEEN_SQL
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        assert!(sql.contains(song_detail_columns!()), "{sql}");
    }

    #[test]
    fn parse_genre_tags_reads_a_json_array() {
        assert_eq!(
            parse_genre_tags(r#"["Hard Rock","Rock 'n' Roll"]"#),
            vec!["Hard Rock".to_string(), "Rock 'n' Roll".to_string()]
        );
    }

    #[test]
    fn parse_genre_tags_reads_malformed_json_as_no_tags() {
        assert!(parse_genre_tags("not json").is_empty());
        assert!(parse_genre_tags("").is_empty());
    }

    #[test]
    fn d1_song_converts_to_song_with_parsed_genres() {
        let song = Song::from(d1_song(r#"["Glam Rock"]"#));
        assert_eq!(song.id, "7");
        assert_eq!(song.title, "Title");
        assert_eq!(song.genre_tags, vec!["Glam Rock".to_string()]);
        assert_eq!(song.year, 1975);
        assert_eq!(song.cover_color, "#000000");
    }

    #[test]
    fn d1_history_item_converts_to_history_item_with_parsed_genres() {
        let item = HistoryItem::from(D1HistoryItem {
            rating_id: "r1".to_string(),
            song_id: "7".to_string(),
            details: d1_song_details(r#"["Glam Rock","Pop"]"#),
            rating: 4,
            note: Some("Nice".to_string()),
            timestamp: "2026-12-12 00:00:00".to_string(),
        });
        assert_eq!(item.rating_id, "r1");
        assert_eq!(item.song_id, "7");
        assert_eq!(
            item.genre_tags,
            vec!["Glam Rock".to_string(), "Pop".to_string()]
        );
        assert_eq!(item.rating, 4);
        assert_eq!(item.note.as_deref(), Some("Nice"));
        assert_eq!(item.timestamp, "2026-12-12 00:00:00");
    }

    #[test]
    fn flat_d1_song_row_deserializes_and_converts() {
        let row = serde_json::json!({
            "id": "7",
            "title": "Title",
            "artist": "Artist",
            "era": "1970s",
            "genre_tags": r#"["Glam Rock","Pop"]"#,
            "youtube_id": "yt",
            "album": "Album",
            "year": 1975,
            "cover_url": "https://example.com/c.jpg",
            "cover_color": "#000000"
        });
        let song = Song::from(serde_json::from_value::<D1Song>(row).unwrap());
        assert_eq!(song.id, "7");
        assert_eq!(song.title, "Title");
        assert_eq!(
            song.genre_tags,
            vec!["Glam Rock".to_string(), "Pop".to_string()]
        );
        assert_eq!(song.year, 1975u16);
        assert_eq!(song.album, "Album");
    }

    #[test]
    fn flat_d1_history_rows_deserialize_and_convert() {
        let row = |note: serde_json::Value| {
            serde_json::json!({
                "rating_id": "r1",
                "song_id": "7",
                "title": "Title",
                "artist": "Artist",
                "era": "1970s",
                "genre_tags": r#"["Glam Rock"]"#,
                "youtube_id": "yt",
                "album": "Album",
                "year": 1975,
                "cover_url": "https://example.com/c.jpg",
                "cover_color": "#000000",
                "rating": 4,
                "note": note,
                "timestamp": "2026-12-12 00:00:00"
            })
        };

        let without_note = HistoryItem::from(
            serde_json::from_value::<D1HistoryItem>(row(serde_json::Value::Null)).unwrap(),
        );
        assert_eq!(without_note.rating_id, "r1");
        assert_eq!(without_note.song_id, "7");
        assert_eq!(without_note.genre_tags, vec!["Glam Rock".to_string()]);
        assert_eq!(without_note.year, 1975u16);
        assert_eq!(without_note.rating, 4u8);
        assert_eq!(without_note.note, None);
        assert_eq!(without_note.timestamp, "2026-12-12 00:00:00");

        let with_note = HistoryItem::from(
            serde_json::from_value::<D1HistoryItem>(row(serde_json::json!("Nice"))).unwrap(),
        );
        assert_eq!(with_note.note.as_deref(), Some("Nice"));
    }
}
