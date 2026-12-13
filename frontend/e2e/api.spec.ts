import { test, expect, type APIRequestContext } from "@playwright/test";

/**
 * API tests against the real backend (wrangler dev + local D1), through the
 * same /api/* proxy the app uses. They exercise the D1 SQL paths that the
 * Rust unit tests (in-memory store) cannot reach.
 *
 * Only the current daily selection can be rated, and only one new song per
 * Toronto calendar day. The tests therefore rate the selection that is current
 * when the first test runs (that song stays today's selection, and open for
 * re-rating, for the rest of the day, so the rest of the file keeps using it)
 * and the file adds exactly one rating to the local database. A rating cannot
 * be deleted through the API; remove the new row from the local D1 after a run.
 * The next Toronto midnight cannot be reached from here; the router tests in
 * backend/tests/daily_unlock.rs move a clock across it.
 *
 * home.spec.ts reads the current daily selection from the API instead of
 * hard-coding a song, so the two files do not depend on each other. The config
 * runs them one after the other (workers: 1).
 */
const ORIGINAL_NOTE = "api.spec original note";
const ALREADY_RATED_TODAY =
  "Today's song is already rated. The next song unlocks tomorrow.";

type DailySelection = {
  id: string;
  title: string;
  genre_tags: string[];
  rated_today: boolean;
  rating: number | null;
  note: string | null;
  has_next_song: boolean;
  unlocks_at: string | null;
};

type HistoryItem = {
  rating_id: string;
  timestamp: string;
  song_id: string;
  artist: string;
  era: string;
  genre_tags: string[];
  rating: number;
  note: string | null;
};

/** The song rated by this file: the daily selection when the first test ran. */
let ratedSongId: string | undefined;

async function getHistory(
  request: APIRequestContext,
  params: Record<string, string> = {}
): Promise<HistoryItem[]> {
  const response = await request.get("/api/history", { params });
  expect(response.status()).toBe(200);
  return response.json();
}

async function getDailySelection(
  request: APIRequestContext
): Promise<DailySelection> {
  const response = await request.get("/api/daily_selection");
  expect(response.status()).toBe(200);
  return response.json();
}

/** Saves a fresh 3-star rating with a note and returns the stored history item. */
async function rateSong(request: APIRequestContext): Promise<HistoryItem> {
  ratedSongId ??= (await getDailySelection(request)).id;
  const songId = ratedSongId;

  const response = await request.post("/api/ratings", {
    data: { daily_selection_id: songId, rating: 3, note: ORIGINAL_NOTE },
  });
  expect(response.status()).toBe(201);

  const item = (await getHistory(request)).find((i) => i.song_id === songId);
  expect(item, "the new rating is in the history").toBeDefined();
  return item as HistoryItem;
}

test.describe.configure({ mode: "serial" });

test.describe("Ratings API (D1)", () => {
  test("daily selection returns a song with its genres", async ({
    request,
  }) => {
    const song = await getDailySelection(request);
    expect(song.id).toBeTruthy();
    expect(song.title).toBeTruthy();
    expect(Array.isArray(song.genre_tags)).toBe(true);
    expect(typeof song.rated_today).toBe("boolean");
    // Unrated songs have no unlock time yet; rated ones carry the next Toronto midnight.
    if (!song.rated_today) expect(song.unlocks_at).toBeNull();
  });

  test("POST /api/ratings saves a rating for the current daily selection", async ({
    request,
  }) => {
    const current = await getDailySelection(request);
    const item = await rateSong(request);

    expect(item.song_id).toBe(current.id);
    expect(item.rating).toBe(3);
    expect(item.note).toBe(ORIGINAL_NOTE);
    expect(item.rating_id).toBeTruthy();

    // One song a day: the rated song stays today's selection, marked as rated
    // with its rating and note. The next song waits for the next day.
    const after = await getDailySelection(request);
    expect(after.id).toBe(current.id);
    expect(after.rated_today).toBe(true);
    expect(after.rating).toBe(3);
    expect(after.note).toBe(ORIGINAL_NOTE);
    // The next song unlocks at a Toronto midnight: an ISO UTC instant in the next 25 hours.
    expect(after.unlocks_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/);
    const untilUnlock = Date.parse(after.unlocks_at as string) - Date.now();
    expect(untilUnlock).toBeGreaterThan(0);
    expect(untilUnlock).toBeLessThanOrEqual(25 * 60 * 60 * 1000);
    // The response still carries the song's own fields.
    expect(after.title).toBe(current.title);
  });

  test("POST /api/ratings for another new song is rejected after today's rating", async ({
    request,
  }) => {
    await rateSong(request);
    const rated = new Set((await getHistory(request)).map((i) => i.song_id));
    const nextId = [1, 2, 3, 4, 5]
      .map((n) => String(Number(ratedSongId) + n))
      .find((id) => Number(id) <= 100 && !rated.has(id));
    test.skip(!nextId, "no unrated song after today's");

    const response = await request.post("/api/ratings", {
      data: { daily_selection_id: nextId, rating: 5 },
    });
    expect(response.status()).toBe(400);
    expect(await response.json()).toBe(ALREADY_RATED_TODAY);
    // The page tells this refusal from the others by its code.
    expect(response.headers()["x-error-code"]).toBe("already-rated-today");
    expect((await getHistory(request)).map((i) => i.song_id)).not.toContain(
      nextId
    );
  });

  test("POST /api/ratings again for a rated song updates its rating", async ({
    request,
  }) => {
    const first = await rateSong(request);
    // Timestamps have one-second resolution; wait so a moved timestamp shows.
    await new Promise((resolve) => setTimeout(resolve, 1100));

    const response = await request.post("/api/ratings", {
      data: {
        daily_selection_id: first.song_id,
        rating: 2,
        note: "api.spec re-rating",
      },
    });
    expect(response.status()).toBe(201);

    const again = (await getHistory(request)).filter(
      (i) => i.song_id === first.song_id
    );
    expect(again).toHaveLength(1);
    expect(again[0].rating).toBe(2);
    expect(again[0].note).toBe("api.spec re-rating");
    // Re-rating changes the rating and note only; the listening day stays.
    expect(again[0].timestamp).toBe(first.timestamp);
  });

  test("POST /api/ratings without a note saves the rating with no note", async ({
    request,
  }) => {
    const { song_id } = await rateSong(request);

    // The app sends `note: null` when the notes box is empty; omitting it works too.
    for (const body of [{}, { note: null }]) {
      const response = await request.post("/api/ratings", {
        data: { daily_selection_id: song_id, rating: 4, ...body },
      });
      expect(response.status()).toBe(201);

      const stored = (await getHistory(request)).find(
        (i) => i.song_id === song_id
      );
      expect(stored?.rating).toBe(4);
      expect(stored?.note).toBeNull();
    }
  });

  test("POST /api/ratings for a future song is rejected with 400", async ({
    request,
  }) => {
    await rateSong(request);
    const current = await getDailySelection(request);
    const rated = new Set((await getHistory(request)).map((i) => i.song_id));
    // The last songs of the catalog are far in the future of a local database.
    const futureId = ["100", "99", "98", "97"].find(
      (id) => id !== current.id && !rated.has(id)
    );
    test.skip(!futureId, "no unrated future song to try");

    const response = await request.post("/api/ratings", {
      data: { daily_selection_id: futureId, rating: 5 },
    });
    expect(response.status()).toBe(400);
    // Today's song is rated, so any new song waits for tomorrow.
    expect(await response.json()).toBe(ALREADY_RATED_TODAY);

    const after = await getHistory(request);
    expect(after.map((i) => i.song_id)).not.toContain(futureId);
    expect((await getDailySelection(request)).id).toBe(current.id);
  });

  test("POST /api/ratings for an unknown song is rejected with 400", async ({
    request,
  }) => {
    const response = await request.post("/api/ratings", {
      data: { daily_selection_id: "no-such-song", rating: 5 },
    });
    expect(response.status()).toBe(400);
    expect(typeof (await response.json())).toBe("string");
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

    // D1 matches genre tags with LIKE, which ignores ASCII case.
    const byUpperGenre = await getHistory(request, {
      genre: genre_tags[0].toUpperCase(),
    });
    expect(byUpperGenre.map((i) => i.rating_id)).toContain(rating_id);

    const byArtist = await getHistory(request, {
      artist: artist.toLowerCase(),
    });
    expect(byArtist.map((i) => i.rating_id)).toContain(rating_id);

    const noMatch = await getHistory(request, { genre: "No Such Genre" });
    expect(noMatch.map((i) => i.rating_id)).not.toContain(rating_id);
  });

  test("GET /api/history matches the era exactly (case-sensitive)", async ({
    request,
  }) => {
    const { rating_id, era } = await rateSong(request);
    // Eras look like "1970s", so upper-casing is the case variant to try.
    expect(era.toUpperCase()).not.toBe(era);

    const exact = await getHistory(request, { era });
    expect(exact.map((i) => i.rating_id)).toContain(rating_id);

    const upper = await getHistory(request, { era: era.toUpperCase() });
    expect(upper.map((i) => i.rating_id)).not.toContain(rating_id);
  });
});
