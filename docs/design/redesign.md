# Design: the album leads

The design gets its character from real content, not from style choices. Two earlier attempts were rejected as AI-looking: a dark theme with one accent color, and a paper "record sleeve" with monospace type. Both got their look from font and color picks that AI tools default to.

## Rules
- Each song's real album cover is the main visual. The page background is a soft tint of the cover's color (`--cover` and `--accent`, set by `useCoverTheme` in `lib/use-cover-theme.ts`, shared by Today and the History entry page). Near-black, near-white and grey covers keep the neutral background (`lib/cover-tint.ts`).
- The credits are real: album and year from the iTunes catalog, matched by hand to each song's original album (migration 0004).
- Type: the system font stack only, in normal case with normal tracking. No uppercase eyebrow labels, pill tags or icon set.
- Desktop: two columns (cover and player | title, credits, rating, notes). Phone: cover thumbnail beside the title, then a full-width player.
- Rating: plain numbers 1 2 3 4 5, no words and no stars (chosen 2026-12-13: the old words Skip / Meh / Good / Great / Classic were confusing). The chosen number is circled in pen. History cards show N / 5. The read-only scale is labelled Your rating: N out of 5.

## Listening diary (chosen 2026-09-30)
The first cover-led version looked too tidy, so you picked the "listening diary" direction from three mockups (`.lavish/less-tidy-directions.html`). It breaks the grid on purpose:
- The cover is taped to the page at an angle. The player and the notes card are tilted too.
- The date is a rubber stamp, and "Day N" is the song's place in the journey (its id).
- The chosen rating is circled in pen, in the cover's accent colour.
- Notes are handwritten (Caveat, the only extra font) on a ruled index card.
- History is a scrapbook wall of taped covers. Each entry opens `/history/entry?id=<ratingId>` (one static page that reads the id from the query string, because the app is a static export with no dynamic routes; see [ADR 0007](../adr/0007-single-worker-static-export.md)), laid out like Today: play the song again, with your rating circled and your note on the card.
- Today's save button is a strip of torn masking tape with "Save to diary" handwritten in the cover's colour (picked from `.lavish/submit-button-options.html`).
- History puts the covers first (layout H1 from the same page): title, one-line stats, search and a Filter toggle share the header; era and genre open under it.
- History filters: one underlined search line (matches title, artist, album and genre), eras circled in pen like the rating, and genres as masking-tape labels ordered by how often you've heard them (top 12, then "+N more"). Each card lists its genres.
- Every page sits on the same warm paper (#f7f3ec); song pages add the cover tint on top. Loading and error messages are plain text; empty and not-found messages are handwritten.
- Dates are the viewer's local day. The API stamps ratings in UTC (D1 `CURRENT_TIMESTAMP`, no zone), so `lib/history-stats.ts` reads them as UTC and converts once; History and entry stamps, and the header streak, all use that conversion, and Today's stamp is the local date too.
- When every song in the catalog has been rated, `/api/daily_selection` returns 404 and Today shows a handwritten "All caught up" note with a link to History (the catalog is meant to grow, so it is not an error).
- History is held once for the whole app (`HistoryProvider` in `AppShell`); the History pages and the header streak read it. It is fetched on load, again when the tab becomes visible, again when the History list or an entry page opens (`useRefreshOnMount`, skipped while the first fetch is still in flight), and after Today saves a rating, so a stale or failed first load heals. Layers: `lib/api.ts` (`apiFetch`, turns non-OK responses into errors) -> `lib/daily-client.ts` / `lib/history-client.ts` (requests) -> `lib/use-daily-selection.ts` / `lib/history-context.tsx` (state) -> pages. Search and era/genre filtering are pure functions in `lib/history-filter.ts`.
- Accessibility: the "All caught up" and "Failed to load today's selection" titles are `h2` (the page has no other section heading above them), and the notes placeholder is `--pen` mixed 70% into `--card` (about 4.7:1 contrast, still faint ink).
- Shared pieces: `SongSpread` (cover, player, stamp, credits), `RatingScale` and `NoteCard` in `components/Diary.tsx`, and `useCoverTheme` for the tint and accent.

## Must keep (tests)
Class names `songCard`, `songArtist`, `eraTag`, `genreTag` (span), and `statusBox` (+ `error`). One `h1` "Daily Rock" (in `AppShell`) and an `h2` song title. On Today: "All caught up" (an `h2`, with a link to History) when nothing is left to rate, "Rate this Song", the rating buttons with `aria-label` "Rate N star(s)", the notes textarea (label "Notes", id `song-note`, placeholder "Add private notes about this song (optional)..."), the "Save to diary" button, and the YouTube iframe titled "<title> - <artist>" with src `https://www.youtube-nocookie.com/embed/<youtube_id>`. On History: the search box (role `searchbox`, placeholder "Search title, artist, genre"), the "Filter" toggle (`aria-expanded`), era buttons ("All eras", "1950s", ...), genre buttons (`aria-label` is the genre name, "+N more" and "Show fewer" past the top 12) and the one-line stats summary "N songs · avg X / 5 · N-day streak" (the old "Songs Logged" / "Average Rating" / "Current Streak" labels are gone). On a history entry: "Your rating", "Your notes", "No notes that day.", "Back to History", and the stamp "Aug 15 · Day 3".

