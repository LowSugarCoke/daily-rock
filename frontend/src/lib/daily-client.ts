import type { DailySelection } from "./types";
import { ApiError, apiFetch } from "./api";

// The API's code for a new rating refused because a song was already rated today.
export const ALREADY_RATED_TODAY_CODE = "already-rated-today";

// True when POST /api/ratings refused because today's song is already rated:
// the page is out of date (another tab, or another device, rated it).
export function isAlreadyRatedToday(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 400 &&
    err.code === ALREADY_RATED_TODAY_CODE
  );
}

// GET /api/daily_selection: today's song. Before it is rated, `rated_today` is
// false and the page shows the rating form. After it is rated, the same song
// keeps coming back, with its rating, until the next Toronto midnight. The API
// answers 404 once every song in the catalog was rated on an earlier day; that
// is "all caught up", not an error, so it resolves to null.
//
// A response without the rating fields (an older API) reads as a song that
// still waits for its rating.
export async function fetchDailySelection(): Promise<DailySelection | null> {
  try {
    const res = await apiFetch("/api/daily_selection");
    const body = await res.json();
    return {
      ...body,
      rated_today: body.rated_today === true,
      rating: typeof body.rating === "number" ? body.rating : null,
      note: typeof body.note === "string" ? body.note : null,
      has_next_song: body.has_next_song !== false,
      unlocks_at: typeof body.unlocks_at === "string" ? body.unlocks_at : null,
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

// POST /api/ratings. Rejects with the API's own message when it refuses.
export async function submitRating(input: {
  songId: string;
  rating: number;
  note: string;
}): Promise<void> {
  await apiFetch(
    "/api/ratings",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        daily_selection_id: input.songId,
        rating: input.rating,
        note: input.note.trim() || null,
      }),
    },
    { serverMessage: true }
  );
}
