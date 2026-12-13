use serde::{Deserialize, Serialize};
use std::ops::{Deref, DerefMut};

/// Everything about a song except its id. `Song` and `HistoryItem` both carry these
/// fields (flattened, so the JSON stays flat), which makes this the one place to add a
/// song field. A history item names its song `song_id`, so it can not simply embed `Song`.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct SongDetails {
    pub title: String,
    pub artist: String,
    pub era: String,
    pub genre_tags: Vec<String>,
    pub youtube_id: String,
    pub album: String,
    pub year: u16,
    pub cover_url: String,
    pub cover_color: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct Song {
    pub id: String,
    #[serde(flatten)]
    pub details: SongDetails,
}

/// A rating from 1 to 5 stars, with an optional note, for one daily selection.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct Rating {
    pub id: String,
    pub daily_selection_id: String,
    pub rating: u8,
    pub note: Option<String>,
    pub timestamp: Option<String>,
}

/// One rated song: the song's fields (its id is `song_id`) plus the rating and note left on it.
#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
pub struct HistoryItem {
    pub rating_id: String,
    pub song_id: String,
    #[serde(flatten)]
    pub details: SongDetails,
    pub rating: u8,
    pub note: Option<String>,
    pub timestamp: String,
}

// `song.title` and `item.title` read (and write) the song fields directly, as they did
// when each struct spelled them out.
macro_rules! deref_to_song_details {
    ($($type:ty),*) => {$(
        impl Deref for $type {
            type Target = SongDetails;
            fn deref(&self) -> &SongDetails {
                &self.details
            }
        }

        impl DerefMut for $type {
            fn deref_mut(&mut self) -> &mut SongDetails {
                &mut self.details
            }
        }
    )*};
}

deref_to_song_details!(Song, HistoryItem);

#[derive(Debug, Deserialize, Serialize, Clone, Default)]
pub struct HistoryQuery {
    pub era: Option<String>,
    pub artist: Option<String>,
    pub genre: Option<String>,
}
