import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants";
import type { NextConfig } from "next";

// next.config.ts exports a function of the phase: `next dev` proxies /api to
// the backend, a production build is a static export served by the Worker.
async function loadConfig(phase: string): Promise<NextConfig> {
  // Dynamically import to pick up the stubbed environment variable on load
  const config = (await import("./next.config")).default;
  return config(phase);
}

async function getRewrites(): Promise<
  { source: string; destination: string }[]
> {
  const config = await loadConfig(PHASE_DEVELOPMENT_SERVER);
  return (await (typeof config.rewrites === "function"
    ? config.rewrites()
    : [])) as unknown as { source: string; destination: string }[];
}

describe("Next.js Rewrites Config (dev server)", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("uses localhost fallback when BACKEND_URL is not set", async () => {
    vi.stubEnv("BACKEND_URL", "");
    const rewrites = await getRewrites();

    expect(rewrites).toEqual([
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:8787/api/:path*",
      },
    ]);
  });

  test("uses custom BACKEND_URL when set", async () => {
    vi.stubEnv("BACKEND_URL", "https://api.rock-rock.com");
    const rewrites = await getRewrites();

    expect(rewrites).toEqual([
      {
        source: "/api/:path*",
        destination: "https://api.rock-rock.com/api/:path*",
      },
    ]);
  });

  test("removes trailing slash from BACKEND_URL defensively", async () => {
    vi.stubEnv("BACKEND_URL", "https://api.rock-rock.com/");
    const rewrites = await getRewrites();

    expect(rewrites).toEqual([
      {
        source: "/api/:path*",
        destination: "https://api.rock-rock.com/api/:path*",
      },
    ]);
  });
});

describe("Next.js Images Config", () => {
  test.each([PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD])(
    "allows album covers from Apple's image CDN (%s)",
    async (phase) => {
      const config = await loadConfig(phase);
      expect(config.images?.remotePatterns).toContainEqual({
        protocol: "https",
        hostname: "*.mzstatic.com",
        pathname: "/image/thumb/**",
      });
    }
  );

  test("production builds skip the image optimizer, which a static export has no server for", async () => {
    const config = await loadConfig(PHASE_PRODUCTION_BUILD);
    expect(config.images?.unoptimized).toBe(true);
  });
});

describe("Next.js Headers Config (dev server)", () => {
  test("serves sw.js revalidated on every load so updates roll out", async () => {
    const config = await loadConfig(PHASE_DEVELOPMENT_SERVER);
    const headers = await config.headers!();
    const sw = headers.find((h) => h.source === "/sw.js");
    expect(sw).toBeDefined();
    expect(sw!.headers).toContainEqual({
      key: "Cache-Control",
      value: "no-cache, no-store, must-revalidate",
    });
    expect(sw!.headers).toContainEqual({
      key: "Content-Type",
      value: "application/javascript; charset=utf-8",
    });
  });
});

describe("Next.js static export (production build)", () => {
  test("exports static files for the Worker to serve", async () => {
    const config = await loadConfig(PHASE_PRODUCTION_BUILD);
    expect(config.output).toBe("export");
  });

  test("defines no rewrites or headers, which do not work with a static export", async () => {
    const config = await loadConfig(PHASE_PRODUCTION_BUILD);
    expect(config.rewrites).toBeUndefined();
    expect(config.headers).toBeUndefined();
  });

  test("the dev server does not export", async () => {
    const config = await loadConfig(PHASE_DEVELOPMENT_SERVER);
    expect(config.output).toBeUndefined();
  });
});
