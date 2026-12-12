import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  fetchDailySelection,
  submitRating,
  useDailySelection,
} from "./daily-client";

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
    test("returns the song from /api/daily_selection", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => song,
      } as Response);

      await expect(fetchDailySelection()).resolves.toEqual(song);
      expect(fetch).toHaveBeenCalledWith("/api/daily_selection");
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

  describe("submitRating", () => {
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
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => "Note must be 1024 characters or less",
      } as Response);

      await expect(submitRating(input)).rejects.toThrow(
        "Note must be 1024 characters or less"
      );
    });

    test("rejects with the JSON of an object error body", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 400,
        json: async () => ({ error: "bad" }),
      } as Response);

      await expect(submitRating(input)).rejects.toThrow('{"error":"bad"}');
    });

    test("falls back to the response text when the body is not JSON", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new SyntaxError("not json");
        },
        text: async () => "Bad gateway",
      } as unknown as Response);

      await expect(submitRating(input)).rejects.toThrow("Bad gateway");
    });

    test("falls back to the status text when there is no body", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: async () => {
          throw new SyntaxError("empty");
        },
        text: async () => "",
      } as unknown as Response);

      await expect(submitRating(input)).rejects.toThrow(
        "Internal Server Error"
      );
    });
  });

  describe("useDailySelection", () => {
    test("starts loading, then holds the song", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => song,
      } as Response);

      const { result } = renderHook(() => useDailySelection());
      expect(result.current.state.status).toBe("loading");

      await waitFor(() => expect(result.current.state.status).toBe("ready"));
      expect(result.current.state.song).toEqual(song);
    });

    test("reports caught up on 404", async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 404,
      } as Response);

      const { result } = renderHook(() => useDailySelection());

      await waitFor(() =>
        expect(result.current.state.status).toBe("caught-up")
      );
      expect(result.current.state.song).toBeNull();
    });

    test("reports the error message when the request fails", async () => {
      vi.mocked(fetch).mockRejectedValue(new Error("offline"));

      const { result } = renderHook(() => useDailySelection());

      await waitFor(() => expect(result.current.state.status).toBe("error"));
      expect(result.current.state.error).toBe("offline");
    });

    test("reload() goes back to loading and fetches the next song", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => song,
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ ...song, id: "2", title: "Next" }),
        } as Response);

      const { result } = renderHook(() => useDailySelection());
      await waitFor(() => expect(result.current.state.status).toBe("ready"));

      act(() => result.current.reload());
      expect(result.current.state.status).toBe("loading");

      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });
});
