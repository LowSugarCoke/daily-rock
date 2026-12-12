import { render } from "@testing-library/react";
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
