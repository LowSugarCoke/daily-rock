import type { HistoryItem } from "./types";

export interface GenreCount {
  name: string;
  count: number;
}

export interface HistoryFilter {
  search: string;
  era: string;
  genre: string;
}

// Distinct eras, sorted.
export function eraOptions(items: HistoryItem[]): string[] {
  return Array.from(new Set(items.map((i) => i.era))).sort();
}

// Genres ordered by how often you've heard them, so the ones you know best
// come first; ties sort by name.
export function genresByCount(items: HistoryItem[]): GenreCount[] {
  const counts = new Map<string, number>();
  for (const tag of items.flatMap((i) => i.genre_tags)) {
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ name, count })).sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name)
  );
}

// `query` must already be trimmed and lower-case.
export function matchesSearch(item: HistoryItem, query: string): boolean {
  return [item.title, item.artist, item.album, ...item.genre_tags].some(
    (field) => field.toLowerCase().includes(query)
  );
}

// Items matching the era, the genre and the search text; an empty value
// leaves that filter off.
export function filterHistory(
  items: HistoryItem[],
  { search, era, genre }: HistoryFilter
): HistoryItem[] {
  const query = search.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!era || item.era === era) &&
      (!genre || item.genre_tags.includes(genre)) &&
      (!query || matchesSearch(item, query))
  );
}
