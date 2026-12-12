import type { Song } from "./types";
import { ApiError, apiFetch } from "./api";

// GET /api/daily_selection: the next unrated song. The API answers 404 once
// every song in the catalog has been rated; that is "all caught up", not an
// error, so it resolves to null.
export async function fetchDailySelection(): Promise<Song | null> {
  try {
    const res = await apiFetch("/api/daily_selection");
    return res.json();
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
