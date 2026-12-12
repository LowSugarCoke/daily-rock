import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { fetchHistory } from "./history-client";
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
});
