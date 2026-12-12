import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fetchHistory, useHistory } from "./history-client";
import { mockHistory } from "@/test/history-fixture";

describe("history client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("fetchHistory returns the rows from /api/history", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockHistory,
    } as Response);

    await expect(fetchHistory()).resolves.toEqual(mockHistory);
    expect(fetch).toHaveBeenCalledWith("/api/history");
  });

  test("fetchHistory rejects with the HTTP status when the request fails", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);

    await expect(fetchHistory()).rejects.toThrow("HTTP error! status: 500");
  });

  test("useHistory starts loading, then holds the items", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockHistory,
    } as Response);

    const { result } = renderHook(() => useHistory());
    expect(result.current).toEqual({ items: [], loading: true, error: null });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual(mockHistory);
    expect(result.current.error).toBeNull();
  });

  test("useHistory reports the error message when the request fails", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({}),
    } as Response);

    const { result } = renderHook(() => useHistory());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("HTTP error! status: 503");
    expect(result.current.items).toEqual([]);
  });

  test("useHistory reports a network failure", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useHistory());

    await waitFor(() => expect(result.current.error).toBe("offline"));
  });
});
