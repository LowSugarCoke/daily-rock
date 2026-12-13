import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useDailySelection } from "./use-daily-selection";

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
function rated(rating: number, note: string | null, hasNext = true): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ...song,
      rated_today: true,
      rating,
      note,
      has_next_song: hasNext,
    }),
  } as Response;
}

function unrated(overrides: Record<string, unknown> = {}): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ...song,
      rated_today: false,
      rating: null,
      note: null,
      has_next_song: true,
      ...overrides,
    }),
  } as Response;
}

describe("useDailySelection", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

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
    expect(result.current.state.ratedToday).toBeNull();
  });

  test("holds the rating of a song already rated today, without the rating fields in the song", async () => {
    vi.mocked(fetch).mockResolvedValue(rated(4, "good one"));

    const { result } = renderHook(() => useDailySelection());

    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(result.current.state.song).toEqual(song);
    expect(result.current.state.ratedToday).toEqual({
      rating: 4,
      note: "good one",
      hasNextSong: true,
    });
  });

  test("reports caught up on 404", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }));

    const { result } = renderHook(() => useDailySelection());

    await waitFor(() => expect(result.current.state.status).toBe("caught-up"));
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

  test("markRated() shows the rating without loading again", async () => {
    vi.mocked(fetch).mockResolvedValue(unrated());
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.markRated(5, "so good"));

    expect(result.current.state.status).toBe("ready");
    expect(result.current.state.song).toEqual(song);
    expect(result.current.state.ratedToday).toEqual({
      rating: 5,
      note: "so good",
      hasNextSong: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("refresh() replaces the state without going through loading", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(unrated())
      .mockResolvedValueOnce(rated(3, null, false));
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.refresh());
    expect(result.current.state.status).toBe("ready");

    await waitFor(() =>
      expect(result.current.state.ratedToday).toEqual({
        rating: 3,
        note: null,
        hasNextSong: false,
      })
    );
  });

  test("refresh() keeps what is on screen when the request fails", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(rated(4, null))
      .mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.refresh());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

    expect(result.current.state.status).toBe("ready");
    expect(result.current.state.ratedToday?.rating).toBe(4);
  });

  test("markRated() before the song has loaded changes nothing, and the load still lands", async () => {
    let resolveFirst: (value: Response) => void = () => {};
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      })
    );
    const { result } = renderHook(() => useDailySelection());
    act(() => result.current.markRated(5, null));
    expect(result.current.state.status).toBe("loading");

    await act(async () => resolveFirst(unrated()));
    expect(result.current.state.status).toBe("ready");
    expect(result.current.state.ratedToday).toBeNull();
  });

  describe("while today's song is rated", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    test("asks again when the tab becomes visible, and shows a new day's song", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null))
        .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );

      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
      expect(result.current.state.ratedToday).toBeNull();
    });

    test("asks again every few minutes, so a page left open sees the new day", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null))
        .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      });

      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
    });

    test("does not poll while the song still waits for its rating", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(fetch).mockResolvedValue(unrated());
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() => expect(result.current.state.status).toBe("ready"));
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
});
