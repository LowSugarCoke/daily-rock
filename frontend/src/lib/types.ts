// Everything about a song except its id: the one list of song fields. `Song`
// adds `id`, and `HistoryItem` adds `song_id` (the backend's `SongDetails`).
export interface SongDetails {
  title: string;
  artist: string;
  era: string;
  genre_tags: string[];
  youtube_id: string;
  album: string;
  year: number;
  cover_url: string;
  cover_color: string;
}

export interface Song extends SongDetails {
  id: string;
}

// GET /api/daily_selection: today's song plus where today's listen stands. One
// song unlocks per Toronto calendar day, so once it is rated it stays here,
// marked as done, until the next midnight.
export interface DailySelection extends Song {
  rated_today: boolean;
  // The rating and note left on the song today; null until it is rated.
  rating: number | null;
  note: string | null;
  // False after the last song of the catalog: nothing unlocks tomorrow.
  has_next_song: boolean;
  // When the next song unlocks: the next Toronto midnight, as an ISO 8601 UTC
  // instant. null until the song is rated.
  unlocks_at: string | null;
}

// One rated song from /api/history: the song's fields (keyed by `song_id`
// instead of `id`) plus the rating and note left on it.
export interface HistoryItem extends SongDetails {
  rating_id: string;
  song_id: string;
  rating: number;
  note: string | null;
  timestamp: string;
}
