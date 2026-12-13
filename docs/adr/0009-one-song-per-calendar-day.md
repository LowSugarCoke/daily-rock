# 0009: One Song Unlocks per Toronto Calendar Day

## Status

Accepted (2026-12-12). Chosen by the owner (issue #58). Reverses the progress-gated rule of the MVP spec (#1: "progress-gated, not date-gated ... no cron-like daily unlock logic").

## Context

Until now the next song unlocked the moment the current one was rated: `GET /api/daily_selection` returned the first unrated song, so rating song 1 showed song 2 at once. That is a listening queue, not "one song a day" (CONTEXT.md). The owner wants a song a day: the next one unlocks only after the current one is rated and a new local day has started.

## Decision

- **A day is a calendar day in `America/Toronto`**, from one local midnight to the next. Not the device's zone, not UTC. A 23:30 listen in Toronto is still that day, although it is already tomorrow in UTC. The zone is named once, in `backend/src/local_day.rs` (`DAY_TIME_ZONE`), and all day arithmetic lives in that file.
- **No catch-up.** A missed day is skipped, not banked: after a gap of any length, only one new song is available.
- **Today's song** is the song most recently _first_ rated during today's Toronto day. While there is one, `GET /api/daily_selection` keeps returning it, marked as rated, until the next Toronto midnight. If nothing was rated today, it returns the first unrated song, exactly as before (and answers 404 once every song was rated on an earlier day, the "All caught up" state).
- **`can_rate`** (`backend/src/rating.rs`) refuses a rating for an unrated song while a song was already rated today (`400`, "Today's song is already rated. The next song unlocks tomorrow."). A future or unknown song is still `400` "Only today's song can be rated". Re-rating a song that already has a rating always works.
- **"Now" is injectable.** A `Clock` trait (`backend/src/clock.rs`) sits in the router state; the Worker uses `SystemClock` (`Date.now()`), tests use a `TestClock` they move across midnight, DST changes and multi-day gaps (`backend/tests/daily_unlock.rs`).
- **"Day N" keeps showing the song number**, which now equals the number of listening days (apart from missed days).

### API

`GET /api/daily_selection` keeps every song field at the top level, so a client written for the plain song still works, and adds:

| field           | meaning                                                                             |
| --------------- | ----------------------------------------------------------------------------------- |
| `rated_today`   | `true` when this song was rated today; the home page then shows it as done          |
| `rating`        | the stars left on it today, or `null`                                               |
| `note`          | the note left with that rating, or `null`                                           |
| `has_next_song` | `false` only when this is the last song of the catalog, so nothing unlocks tomorrow |

The response carries `Cache-Control: no-store`. The service worker already sends `/api/*` straight to the network (`getStrategy` returns `network-only`), so neither the browser nor the service worker can show yesterday's answer.

### Time zone without a time zone database

The Worker is wasm32 and has no system tz database, and bundling `chrono-tz` would ship a time zone database for one zone, so the rules are written out in a few dozen lines and tested instead: since 2007 Toronto is on EDT (UTC-4) from 02:00 on the second Sunday of March to 02:00 on the first Sunday of November, and on EST (UTC-5) otherwise. The tests pin the 2026 and 2027 changes (8 March / 1 November 2026, 14 March / 7 November 2027), the 23-hour and 25-hour days, and that days tile the calendar without gaps for two years. The rules are not valid before 2007 or if Canada changes its DST law; then `local_day.rs` is the one file to touch. Wasm size: 1,362,908 bytes before, 1,374,027 bytes after (`worker-build --release`, +11 KB, +0.8%).

### Which timestamp decides "today"

A rating's `timestamp` (UTC `YYYY-MM-DD HH:MM:SS`) is written when the song is _first_ rated and never again: the D1 upsert (`ON CONFLICT(daily_selection_id) DO UPDATE SET rating=?3, note=?4`) and `update_rating` change the rating and note only, and the in-memory store behaves the same. So the timestamp already is "when the song was first heard" and **no migration is needed**. This matters: re-rating an old song today does not make it today's song, and does not use up today's new song. If the upsert ever starts to touch the timestamp, add a `first_rated_at` column then.

The Toronto day is turned into a `[start, end)` pair of UTC `YYYY-MM-DD HH:MM:SS` strings in Rust, and SQL only compares text (`timestamp >= ?1 AND timestamp < ?2`, newest first, higher song number among equal times). That keeps the DST logic out of SQL (SQLite in D1 has no named zones) and makes the in-memory store and D1 share the same rule. `frontend/src/daily-unlock.test.ts` runs the statements, read out of `d1.rs`, on SQLite after migrations 0001 to 0005.

New ratings are now stamped by the Worker's clock (`Date.now()`, written as the same text format) instead of D1's `CURRENT_TIMESTAMP`, so the moment a rating is stored and the moment the day is checked come from one clock and tests can move it. `COALESCE(?5, CURRENT_TIMESTAMP)` keeps the database clock as a fallback.

### Frontend

After saving, the home page does not load another song. It shows today's song as rated (rating, note, "Next song unlocks tomorrow.") and keeps the player. After the last song of the catalog it says so instead. While a rated song is on screen the page asks the API again when the tab becomes visible and every five minutes, so the next song appears after midnight without a manual reload.

## Alternatives considered

- **`chrono-tz`:** correct and maintained, but a zone database for one constant. A feature-trimmed build was not worth the dependency and build risk for a few dozen testable lines.
- **The device's time zone:** the browser would decide, so two devices (or a trip) could disagree, and the server could not enforce the rule. Rejected by the issue.
- **Computing the day in SQL** (`date(timestamp, '-5 hours')`): wrong for half the year. D1 has no zone database either.
- **A `first_rated_at` column (migration 0006):** not needed while the timestamp is never rewritten; see above.
- **Banking missed days (catch-up):** rejected by the owner.
- **A Worker variable for the zone:** the rules are written for Toronto, so a variable would only pretend to make the zone configurable.

## Consequences

- A rating made now cannot be followed by a new song until Toronto midnight, even on a travelling device. Re-rating and editing past ratings are unaffected.
- A database that already holds several ratings from one day (made under the old rule) shows the latest of them as today's song and blocks a new one until midnight. Production had none.
- A rated song that migration 0005 parked after id 100 can be "today's song" if it was rated today, since the lookup does not care about the song's number. A rating whose song row is gone is ignored.
- The check and the insert are two statements, not one transaction. For a single-user app a double submit within the same moment could save two new songs on one day; the second `POST` would normally already see the first. Make the insert conditional (`INSERT ... SELECT ... WHERE NOT EXISTS`) if that ever matters.
- The header streak (`history-stats.ts`) still counts days in the viewer's own time zone, not Toronto's. They agree for a viewer in Toronto.
- `CONTEXT.md`'s Daily Selection entry is updated to match.
