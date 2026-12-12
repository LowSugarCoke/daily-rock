import { test, expect, type APIRequestContext } from "@playwright/test";

/**
 * API tests against the real backend (wrangler dev + local D1), through the
 * same /api/* proxy the app uses. They exercise the D1 SQL paths that the
 * Rust unit tests (in-memory store) cannot reach.
 *
 * The tests rate the LAST catalog song, not the current daily selection:
 * home.spec.ts expects the first unrated song to still be today's pick, and a
 * rating cannot be deleted through the API. Re-rating a song updates the same
 * row, so reruns against a persistent local database stay safe.
 */
const SONG_ID = "84";
const ORIGINAL_NOTE = "api.spec original note";

type HistoryItem = {
  rating_id: string;
  song_id: string;
  artist: string;
  genre_tags: string[];
  rating: number;
  note: string | null;
};

async function getHistory(
  request: APIRequestContext,
  params: Record<string, string> = {}
): Promise<HistoryItem[]> {
  const response = await request.get("/api/history", { params });
  expect(response.status()).toBe(200);
  return response.json();
}

/** Saves a fresh 3-star rating with a note and returns the stored history item. */
async function rateSong(request: APIRequestContext): Promise<HistoryItem> {
  const response = await request.post("/api/ratings", {
    data: { daily_selection_id: SONG_ID, rating: 3, note: ORIGINAL_NOTE },
  });
  expect(response.status()).toBe(201);

  const item = (await getHistory(request)).find((i) => i.song_id === SONG_ID);
  expect(item, "the new rating is in the history").toBeDefined();
  return item as HistoryItem;
}

test.describe.configure({ mode: "serial" });

test.describe("Ratings API (D1)", () => {
  test("daily selection returns a song with its genres", async ({
    request,
  }) => {
    const response = await request.get("/api/daily_selection");
    expect(response.status()).toBe(200);
    const song = await response.json();
    expect(song.id).toBeTruthy();
    expect(song.title).toBeTruthy();
    expect(Array.isArray(song.genre_tags)).toBe(true);
  });

  test("POST /api/ratings saves a rating that shows up in the history", async ({
    request,
  }) => {
    const item = await rateSong(request);

    expect(item.rating).toBe(3);
    expect(item.note).toBe(ORIGINAL_NOTE);
    expect(item.rating_id).toBeTruthy();
  });

  test("PUT /api/ratings/{id} with only a rating keeps the note", async ({
    request,
  }) => {
    const { rating_id } = await rateSong(request);

    const response = await request.put(`/api/ratings/${rating_id}`, {
      data: { rating: 5 },
    });
    expect(response.status()).toBe(200);
    const updated = await response.json();
    expect(updated.id).toBe(rating_id);
    expect(updated.rating).toBe(5);
    expect(updated.note).toBe(ORIGINAL_NOTE);

    const stored = (await getHistory(request)).find(
      (i) => i.rating_id === rating_id
    );
    expect(stored?.rating).toBe(5);
    expect(stored?.note).toBe(ORIGINAL_NOTE);
  });

  test("PUT /api/ratings/{id} with an empty note clears the note", async ({
    request,
  }) => {
    const { rating_id } = await rateSong(request);

    const response = await request.put(`/api/ratings/${rating_id}`, {
      data: { note: "" },
    });
    expect(response.status()).toBe(200);
    const updated = await response.json();
    expect(updated.rating).toBe(3);
    expect(updated.note).toBeNull();

    const stored = (await getHistory(request)).find(
      (i) => i.rating_id === rating_id
    );
    expect(stored?.rating).toBe(3);
    expect(stored?.note).toBeNull();
  });

  test("PUT /api/ratings/{id} for an unknown id returns 404", async ({
    request,
  }) => {
    const response = await request.put("/api/ratings/r_does_not_exist", {
      data: { rating: 4 },
    });
    expect(response.status()).toBe(404);
    expect(await response.json()).toBe("Rating not found");
  });

  test("GET /api/history filters by genre and by artist (case-insensitive)", async ({
    request,
  }) => {
    const { rating_id, genre_tags, artist } = await rateSong(request);
    expect(genre_tags.length).toBeGreaterThan(0);

    const byGenre = await getHistory(request, { genre: genre_tags[0] });
    expect(byGenre.map((i) => i.rating_id)).toContain(rating_id);
    for (const item of byGenre) {
      expect(item.genre_tags).toContain(genre_tags[0]);
    }

    const byArtist = await getHistory(request, {
      artist: artist.toLowerCase(),
    });
    expect(byArtist.map((i) => i.rating_id)).toContain(rating_id);

    const noMatch = await getHistory(request, { genre: "No Such Genre" });
    expect(noMatch.map((i) => i.rating_id)).not.toContain(rating_id);
  });
});
