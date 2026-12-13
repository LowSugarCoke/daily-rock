import { renderHook, act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SESSION_EXPIRED_MESSAGE } from "./api";
import {
  MAX_TIMEOUT_MS,
  UNLOCK_GRACE_MS,
  UNLOCK_RETRY_MS,
  unlockDelayMs,
  useDailySelection,
} from "./use-daily-selection";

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
function rated(
  rating: number,
  note: string | null,
  hasNext = true,
  unlocksAt: string | null = null
): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      ...song,
      rated_today: true,
      rating,
      note,
      has_next_song: hasNext,
      unlocks_at: unlocksAt,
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

describe("unlockDelayMs", () => {
  const now = Date.parse("2026-12-12T20:00:00Z");

  test("is the time to the unlock moment plus the grace", () => {
    expect(unlockDelayMs("2026-12-13T05:00:00Z", now)).toBe(
      9 * 60 * 60 * 1000 + UNLOCK_GRACE_MS
    );
  });

  test("is the retry delay once the unlock moment is past", () => {
    expect(unlockDelayMs("2026-12-12T05:00:00Z", now)).toBe(UNLOCK_RETRY_MS);
    // Inside the grace, the server may not be past midnight yet.
    expect(unlockDelayMs("2026-12-12T19:59:58Z", now)).toBe(
      UNLOCK_GRACE_MS - 2000
    );
  });

  test("is null without a usable unlock time", () => {
    expect(unlockDelayMs(null, now)).toBeNull();
    expect(unlockDelayMs("tomorrow", now)).toBeNull();
  });
});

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
      unlocksAt: null,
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

  test("holds when the next song unlocks", async () => {
    vi.mocked(fetch).mockResolvedValue(
      rated(4, null, true, "2026-12-13T05:00:00Z")
    );

    const { result } = renderHook(() => useDailySelection());

    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(result.current.state.ratedToday?.unlocksAt).toBe(
      "2026-12-13T05:00:00Z"
    );
  });

  test("markRated() shows the rating without loading again", async () => {
    vi.mocked(fetch).mockResolvedValue(unrated());
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.markRated(5, "so good"));

    expect(result.current.state.status).toBe("ready");
    expect(result.current.state.song).toEqual(song);
    // Whether a song waits for tomorrow, and when it unlocks, is not known yet.
    expect(result.current.state.ratedToday).toEqual({
      rating: 5,
      note: "so good",
      hasNextSong: null,
      unlocksAt: null,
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
        unlocksAt: null,
      })
    );
  });

  test("refresh() shows an expired sign-in the way the first load does", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(rated(4, null))
      // The refresh fails like a dead network, and the probe shows a login redirect.
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ type: "opaqueredirect" } as Response);
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.refresh());

    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state.error).toBe(SESSION_EXPIRED_MESSAGE);
    expect(fetch).toHaveBeenLastCalledWith("/api/health", {
      redirect: "manual",
    });
  });

  test("the first load shows an expired sign-in too", async () => {
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ type: "opaqueredirect" } as Response);

    const { result } = renderHook(() => useDailySelection());

    await waitFor(() => expect(result.current.state.status).toBe("error"));
    expect(result.current.state.error).toBe(SESSION_EXPIRED_MESSAGE);
  });

  test("a refresh that was overtaken by a newer one does not change the state", async () => {
    let resolveOld: (value: Response) => void = () => {};
    vi.mocked(fetch)
      .mockResolvedValueOnce(unrated())
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveOld = resolve;
        })
      )
      .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
    const { result } = renderHook(() => useDailySelection());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.refresh());
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
    await act(async () => resolveOld(rated(5, null)));

    expect(result.current.state.song?.id).toBe("2");
    expect(result.current.state.ratedToday).toBeNull();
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

    test("asks again every few minutes when the API sends no unlock time", async () => {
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

    test("asks once, just after the unlock moment, instead of polling", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-12T20:00:00Z"));
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null, true, "2026-12-13T05:00:00Z"))
        .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

      // Nothing for hours: the old five-minute poll is gone.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8 * 60 * 60 * 1000);
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      // 05:00 UTC is 9 hours after 20:00; the page waits a few seconds more.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(
          60 * 60 * 1000 + UNLOCK_GRACE_MS - 1000
        );
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
      expect(fetch).toHaveBeenCalledTimes(2);
      // The new song is unrated, so no timer is left.
      expect(vi.getTimerCount()).toBe(0);
    });

    test("takes a wait longer than a timeout can hold in parts, without asking early", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-12T20:00:00Z"));
      vi.mocked(fetch).mockResolvedValue(
        rated(4, null, true, "2027-02-12T05:00:00Z")
      );
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

      // A 62-day wait does not fire at once (a delay above 2^31 - 1 ms would).
      expect(vi.getTimerCount()).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      // The first part ends without a request, and the wait goes on.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MAX_TIMEOUT_MS);
      });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);
    });

    test("tries again soon when the unlock moment has passed but the API still says rated", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-13T06:00:00Z"));
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null, true, "2026-12-13T05:00:00Z"))
        .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(UNLOCK_RETRY_MS);
      });

      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
    });

    test("a timer that fires while the tab is hidden asks nothing, and the tab coming back does", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-12T20:00:00Z"));
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null, true, "2026-12-12T20:01:00Z"))
        .mockResolvedValueOnce(unrated({ id: "2", title: "Next" }));
      const { result } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");

      // Past the unlock moment, with the tab in the background: no request.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60 * 1000 + UNLOCK_GRACE_MS + 1000);
      });
      expect(fetch).toHaveBeenCalledTimes(1);

      // Back in view: the new day's song is fetched.
      visibility.mockReturnValue("visible");
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(result.current.state.song?.id).toBe("2"));
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("leaves no timer or listener behind once unmounted", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date("2026-12-12T20:00:00Z"));
      vi.mocked(fetch).mockResolvedValue(
        rated(4, null, true, "2026-12-13T05:00:00Z")
      );
      const added = vi.spyOn(document, "addEventListener");
      const removed = vi.spyOn(document, "removeEventListener");
      const { result, unmount } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      expect(vi.getTimerCount()).toBe(1);
      const listener = added.mock.calls.find(
        ([type]) => type === "visibilitychange"
      )?.[1];
      expect(listener).toBeDefined();

      unmount();

      expect(vi.getTimerCount()).toBe(0);
      expect(removed).toHaveBeenCalledWith("visibilitychange", listener);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
      });
      document.dispatchEvent(new Event("visibilitychange"));
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("a refresh still in flight when the page unmounts changes and warns about nothing", async () => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      let resolveRefresh: (value: Response) => void = () => {};
      vi.mocked(fetch)
        .mockResolvedValueOnce(rated(4, null))
        .mockReturnValueOnce(
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve;
          })
        );
      const { result, unmount } = renderHook(() => useDailySelection());
      await waitFor(() =>
        expect(result.current.state.ratedToday).not.toBeNull()
      );
      const before = result.current.state;
      act(() => result.current.refresh());

      unmount();
      await act(async () =>
        resolveRefresh(unrated({ id: "2", title: "Next" }))
      );

      expect(result.current.state).toBe(before);
      expect(errors).not.toHaveBeenCalled();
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
