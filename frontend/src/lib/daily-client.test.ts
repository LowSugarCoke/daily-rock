import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  fetchDailySelection,
  isAlreadyRatedToday,
  submitRating,
} from "./daily-client";
import { ApiError } from "./api";

const song = {
  id: "1",
  title: "Johnny B. Goode",
  artist: "Chuck Berry",
  era: "1950s",
  genre_tags: ["Rock 'n' Roll"],
  youtube_id: "T38v3-SSGcM",
  album: "Berry Is On Top",
  year: 1958,
  cover_url: "https://example.com/cover.jpg",
  cover_color: "#eda273",
};

const input = { songId: "1", rating: 4, note: "  great riff  " };

describe("daily client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("fetchDailySelection", () => {
    test("returns the song from /api/daily_selection, not yet rated", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ...song,
          rated_today: false,
          rating: null,
          note: null,
          has_next_song: true,
          unlocks_at: null,
        }),
      } as Response);

      await expect(fetchDailySelection()).resolves.toEqual({
        ...song,
        rated_today: false,
        rating: null,
        note: null,
        has_next_song: true,
        unlocks_at: null,
      });
      expect(fetch).toHaveBeenCalledWith("/api/daily_selection");
    });

    test("returns the rating of a song rated today", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          ...song,
          rated_today: true,
          rating: 4,
          note: "great riff",
          has_next_song: false,
          unlocks_at: "2026-12-13T05:00:00Z",
        }),
      } as Response);

      await expect(fetchDailySelection()).resolves.toEqual({
        ...song,
        rated_today: true,
        rating: 4,
        note: "great riff",
        has_next_song: false,
        unlocks_at: "2026-12-13T05:00:00Z",
      });
    });

    test("reads a plain song, from an API without the rating fields, as not yet rated", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => song,
      } as Response);

      await expect(fetchDailySelection()).resolves.toEqual({
        ...song,
        rated_today: false,
        rating: null,
        note: null,
        has_next_song: true,
        unlocks_at: null,
      });
    });

    test("returns null on 404, meaning every song has been rated", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => "No song found",
      } as Response);

      await expect(fetchDailySelection()).resolves.toBeNull();
    });

    test("rejects with the HTTP status for other failures", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 500,
      } as Response);

      await expect(fetchDailySelection()).rejects.toThrow(
        "HTTP error! status: 500"
      );
    });
  });

  describe("isAlreadyRatedToday", () => {
    test("is true for the API's already-rated-today refusal", () => {
      expect(
        isAlreadyRatedToday(
          new ApiError("Come back tomorrow", 400, "already-rated-today")
        )
      ).toBe(true);
    });

    test("is false for other errors", () => {
      expect(isAlreadyRatedToday(new ApiError("Nope", 400))).toBe(false);
      expect(
        isAlreadyRatedToday(new ApiError("Nope", 400, "something-else"))
      ).toBe(false);
      expect(
        isAlreadyRatedToday(new ApiError("Boom", 500, "already-rated-today"))
      ).toBe(false);
      expect(isAlreadyRatedToday(new Error("already-rated-today"))).toBe(false);
      expect(isAlreadyRatedToday(null)).toBe(false);
    });
  });

  describe("submitRating", () => {
    test("rejects with the API's error code from the response header", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response('"Come back tomorrow"', {
          status: 400,
          headers: { "x-error-code": "already-rated-today" },
        })
      );

      const error = await submitRating(input).catch((err) => err);

      expect(error).toBeInstanceOf(ApiError);
      expect(error.message).toBe("Come back tomorrow");
      expect(error.code).toBe("already-rated-today");
      expect(isAlreadyRatedToday(error)).toBe(true);
    });

    test("has no error code when the API sent none", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response('"Nope"', { status: 400 })
      );

      const error = await submitRating(input).catch((err) => err);

      expect(error.code).toBeNull();
      expect(isAlreadyRatedToday(error)).toBe(false);
    });

    test("posts the rating with a trimmed note", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 201,
      } as Response);

      await expect(submitRating(input)).resolves.toBeUndefined();

      expect(fetch).toHaveBeenCalledWith("/api/ratings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          daily_selection_id: "1",
          rating: 4,
          note: "great riff",
        }),
      });
    });

    test("sends a blank note as null", async () => {
      vi.mocked(fetch).mockResolvedValue({ ok: true, status: 201 } as Response);

      await submitRating({ ...input, note: "   " });

      const body = JSON.parse(
        vi.mocked(fetch).mock.calls[0][1]!.body as string
      );
      expect(body.note).toBeNull();
    });

    test("rejects with a plain-string error body", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response('"Note must be 1024 characters or less"', { status: 400 })
      );

      await expect(submitRating(input)).rejects.toThrow(
        "Note must be 1024 characters or less"
      );
    });

    test("rejects with the JSON of an object error body", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response('{"error":"bad"}', { status: 400 })
      );

      await expect(submitRating(input)).rejects.toThrow('{"error":"bad"}');
    });

    test("falls back to the response text when the body is not JSON", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response("Bad gateway", { status: 502 })
      );

      await expect(submitRating(input)).rejects.toThrow("Bad gateway");
    });

    test("falls back to the status text when there is no body", async () => {
      vi.mocked(fetch).mockResolvedValue(
        new Response("", { status: 500, statusText: "Internal Server Error" })
      );

      await expect(submitRating(input)).rejects.toThrow(
        "Internal Server Error"
      );
    });
  });
});
