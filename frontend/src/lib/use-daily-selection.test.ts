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
  });

  test("reports caught up on 404", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
    } as Response);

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
});
