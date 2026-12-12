import { render } from "@testing-library/react";
import { waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import ServiceWorkerRegister from "./ServiceWorkerRegister";

describe("ServiceWorkerRegister", () => {
  const register = vi.fn().mockResolvedValue({});

  beforeEach(() => {
    register.mockClear();
    Object.defineProperty(navigator, "serviceWorker", {
      value: { register },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    // @ts-expect-error cleanup of the test double
    delete navigator.serviceWorker;
  });

  test("registers /sw.js in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    render(<ServiceWorkerRegister />);
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  test("does not register outside production (keeps next dev / HMR clean)", () => {
    vi.stubEnv("NODE_ENV", "development");
    render(<ServiceWorkerRegister />);
    expect(register).not.toHaveBeenCalled();
  });

  describe("outside production: cleans up a worker left by `next start`", () => {
    const unregisterA = vi.fn().mockResolvedValue(true);
    const unregisterB = vi.fn().mockResolvedValue(true);
    const getRegistrations = vi.fn();
    const cacheKeys = vi.fn();
    const cacheDelete = vi.fn();

    beforeEach(() => {
      unregisterA.mockClear();
      unregisterB.mockClear();
      cacheDelete.mockReset().mockResolvedValue(true);
      getRegistrations
        .mockReset()
        .mockResolvedValue([
          { unregister: unregisterA },
          { unregister: unregisterB },
        ]);
      cacheKeys
        .mockReset()
        .mockResolvedValue(["daily-rock-v1", "daily-rock-old", "other-app"]);
      Object.defineProperty(navigator, "serviceWorker", {
        value: { register, getRegistrations },
        configurable: true,
      });
      vi.stubGlobal("caches", { keys: cacheKeys, delete: cacheDelete });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    test("unregisters every registration and deletes only daily-rock-* caches", async () => {
      vi.stubEnv("NODE_ENV", "development");
      render(<ServiceWorkerRegister />);
      await waitFor(() => {
        expect(unregisterA).toHaveBeenCalled();
        expect(unregisterB).toHaveBeenCalled();
        expect(cacheDelete).toHaveBeenCalledTimes(2);
      });
      expect(cacheDelete).toHaveBeenCalledWith("daily-rock-v1");
      expect(cacheDelete).toHaveBeenCalledWith("daily-rock-old");
      expect(cacheDelete).not.toHaveBeenCalledWith("other-app");
      expect(register).not.toHaveBeenCalled();
    });

    test("still deletes caches when listing registrations fails, and never throws", async () => {
      vi.stubEnv("NODE_ENV", "development");
      getRegistrations.mockRejectedValueOnce(new Error("denied"));
      expect(() => render(<ServiceWorkerRegister />)).not.toThrow();
      await waitFor(() => expect(cacheDelete).toHaveBeenCalledTimes(2));
    });

    test("works when the Cache API is unavailable", async () => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubGlobal("caches", undefined);
      render(<ServiceWorkerRegister />);
      await waitFor(() => expect(unregisterA).toHaveBeenCalled());
    });

    test("does not touch registrations or caches in production", async () => {
      vi.stubEnv("NODE_ENV", "production");
      render(<ServiceWorkerRegister />);
      await Promise.resolve();
      expect(getRegistrations).not.toHaveBeenCalled();
      expect(cacheKeys).not.toHaveBeenCalled();
    });
  });

  test("does nothing when the browser has no service worker support", () => {
    vi.stubEnv("NODE_ENV", "production");
    // @ts-expect-error simulate an unsupported browser
    delete navigator.serviceWorker;
    expect(() => render(<ServiceWorkerRegister />)).not.toThrow();
  });

  test("swallows registration failures", async () => {
    vi.stubEnv("NODE_ENV", "production");
    register.mockRejectedValueOnce(new Error("blocked"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<ServiceWorkerRegister />);
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  test("renders nothing", () => {
    vi.stubEnv("NODE_ENV", "production");
    const { container } = render(<ServiceWorkerRegister />);
    expect(container).toBeEmptyDOMElement();
  });
});
