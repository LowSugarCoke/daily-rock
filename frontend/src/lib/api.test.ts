import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  ApiError,
  SESSION_EXPIRED_MESSAGE,
  SessionExpiredError,
  apiFetch,
} from "./api";

describe("apiFetch", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("returns the response and passes only the url when there is no init", async () => {
    const response = { ok: true, status: 200 } as Response;
    vi.mocked(fetch).mockResolvedValue(response);

    await expect(apiFetch("/api/x")).resolves.toBe(response);
    expect(fetch).toHaveBeenCalledWith("/api/x");
  });

  test("passes the init through", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 201 } as Response);

    await apiFetch("/api/x", { method: "POST" });
    expect(fetch).toHaveBeenCalledWith("/api/x", { method: "POST" });
  });

  test("rejects with the HTTP status, ignoring the body, by default", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      json: async () => "Internal Server Error",
    } as Response);

    const error = await apiFetch("/api/x").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      message: "HTTP error! status: 500",
      status: 500,
    });
  });

  describe("with serverMessage", () => {
    const failing = (body: BodyInit | null, init: ResponseInit = {}) =>
      vi
        .mocked(fetch)
        .mockResolvedValue(new Response(body, { status: 400, ...init }));

    test("uses a plain-string JSON body", async () => {
      failing('"Note must be 1024 characters or less"');

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Note must be 1024 characters or less");
    });

    test("uses a short plain-string JSON body", async () => {
      failing('"Note too long"');

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Note too long");
    });

    test("uses the JSON of an object body", async () => {
      failing('{"error":"bad"}');

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow('{"error":"bad"}');
    });

    test("falls back to the response text when the body is not JSON", async () => {
      failing("Bad gateway", { status: 502, statusText: "Bad Gateway" });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Bad gateway");
    });

    test("falls back to the status text when there is no body", async () => {
      failing("", { status: 500, statusText: "Internal Server Error" });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Internal Server Error");
    });

    test("falls back to the HTTP status when there is no body or status text", async () => {
      failing(null, { status: 500 });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("HTTP error! status: 500");
    });
  });

  describe("when fetch itself fails", () => {
    const setOnline = (online: boolean) =>
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test("an Access redirect (expired sign-in) says to reload the page", async () => {
      setOnline(true);
      vi.mocked(fetch)
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockResolvedValueOnce({
          type: "opaqueredirect",
          ok: false,
          status: 0,
        } as Response);

      const error = await apiFetch("/api/history").catch((e) => e);

      expect(error).toBeInstanceOf(SessionExpiredError);
      expect(error.message).toBe(SESSION_EXPIRED_MESSAGE);
      expect(SESSION_EXPIRED_MESSAGE).toMatch(/sign-in.*expired.*reload/i);
      expect(fetch).toHaveBeenLastCalledWith("/api/health", {
        redirect: "manual",
      });
    });

    test("keeps the original error when the probe shows the app is reachable", async () => {
      setOnline(true);
      const failure = new TypeError("Failed to fetch");
      vi.mocked(fetch)
        .mockRejectedValueOnce(failure)
        .mockResolvedValueOnce({
          type: "basic",
          ok: true,
          status: 200,
        } as Response);

      await expect(apiFetch("/api/history")).rejects.toBe(failure);
    });

    test("keeps the original error when the probe fails too", async () => {
      setOnline(true);
      const failure = new TypeError("Failed to fetch");
      vi.mocked(fetch)
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(new TypeError("Failed to fetch"));

      await expect(apiFetch("/api/history")).rejects.toBe(failure);
    });

    test("offline keeps the original error without probing", async () => {
      setOnline(false);
      const failure = new TypeError("Failed to fetch");
      vi.mocked(fetch).mockRejectedValueOnce(failure);

      await expect(apiFetch("/api/history")).rejects.toBe(failure);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("only a network TypeError is probed", async () => {
      setOnline(true);
      const failure = new Error("boom");
      vi.mocked(fetch).mockRejectedValueOnce(failure);

      await expect(apiFetch("/api/history")).rejects.toBe(failure);
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });
});
