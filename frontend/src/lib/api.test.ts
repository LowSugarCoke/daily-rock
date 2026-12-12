import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError, apiFetch } from "./api";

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
    const failing = (response: object) =>
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        status: 400,
        ...response,
      } as unknown as Response);

    test("uses a plain-string JSON body", async () => {
      failing({ json: async () => "Note must be 1024 characters or less" });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Note must be 1024 characters or less");
    });

    test("uses the JSON of an object body", async () => {
      failing({ json: async () => ({ error: "bad" }) });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow('{"error":"bad"}');
    });

    test("falls back to the response text when the body is not JSON", async () => {
      failing({
        status: 502,
        json: async () => {
          throw new SyntaxError("not json");
        },
        text: async () => "Bad gateway",
      });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Bad gateway");
    });

    test("falls back to the status text when there is no body", async () => {
      failing({
        status: 500,
        statusText: "Internal Server Error",
        json: async () => {
          throw new SyntaxError("empty");
        },
        text: async () => "",
      });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("Internal Server Error");
    });

    test("falls back to the HTTP status when there is no body or status text", async () => {
      failing({
        status: 500,
        statusText: "",
        json: async () => null,
        text: async () => "",
      });

      await expect(
        apiFetch("/api/x", undefined, { serverMessage: true })
      ).rejects.toThrow("HTTP error! status: 500");
    });
  });
});
