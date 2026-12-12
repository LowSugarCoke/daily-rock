export interface Song {
  id: string;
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

// One rated song from /api/history: the song's fields (keyed by `song_id`
// instead of `id`) plus the rating and note left on it.
export interface HistoryItem extends Omit<Song, "id"> {
  rating_id: string;
  song_id: string;
  rating: number;
  note: string | null;
  timestamp: string;
}
