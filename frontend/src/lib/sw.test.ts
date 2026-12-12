import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

type Strategy =
  "cache-first" | "network-first" | "stale-while-revalidate" | "network-only";

interface SwExports {
  CACHE_VERSION: string;
  CACHE_PREFIX: string;
  PRECACHE_URLS: string[];
  MAX_STATIC_ENTRIES: number;
  getStrategy: (input: {
    url: string;
    method: string;
    mode: string;
    origin: string;
  }) => Strategy;
}

type Listener = (event: unknown) => void;

function loadSw(
  fakeCaches: unknown = {},
  fakeSelf: Record<string, unknown> = {}
): { sw: SwExports; listeners: Record<string, Listener> } {
  const source = readFileSync(resolve(__dirname, "../../public/sw.js"), "utf8");
  const listeners: Record<string, Listener> = {};
  const self = {
    location: { origin: "https://app.test" },
    addEventListener: (type: string, fn: Listener) => {
      listeners[type] = fn;
    },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn() },
    ...fakeSelf,
  };
  const mod = { exports: {} as unknown };
  new Function("self", "caches", "module", source)(self, fakeCaches, mod);
  return { sw: mod.exports as SwExports, listeners };
}

const ORIGIN = "https://app.test";

// Node's Response reports type "default"; real same-origin network responses are "basic".
const basic = (body: string, status = 200) =>
  Object.defineProperty(new Response(body, { status }), "type", {
    value: "basic",
  });
const req = (
  path: string,
  extra: Partial<{ method: string; mode: string }> = {}
) => ({
  url: `${ORIGIN}${path}`,
  method: "GET",
  mode: "same-origin",
  origin: ORIGIN,
  ...extra,
});

describe("sw.js getStrategy", () => {
  const { sw } = loadSw();

  test("hashed Next build assets are cache-first", () => {
    expect(sw.getStrategy(req("/_next/static/chunks/app-abc123.js"))).toBe(
      "cache-first"
    );
    expect(sw.getStrategy(req("/_next/static/css/xyz.css"))).toBe(
      "cache-first"
    );
  });

  test("navigations to / and /history are network-first", () => {
    expect(sw.getStrategy(req("/", { mode: "navigate" }))).toBe(
      "network-first"
    );
    expect(sw.getStrategy(req("/history", { mode: "navigate" }))).toBe(
      "network-first"
    );
    expect(sw.getStrategy(req("/history/", { mode: "navigate" }))).toBe(
      "network-first"
    );
  });

  test("navigations to a single history entry are network-first", () => {
    expect(sw.getStrategy(req("/history/abc-123", { mode: "navigate" }))).toBe(
      "network-first"
    );
    expect(sw.getStrategy(req("/history/abc-123/", { mode: "navigate" }))).toBe(
      "network-first"
    );
  });

  test("other navigations and RSC / non-navigation fetches of pages are network-only", () => {
    expect(sw.getStrategy(req("/history/a/b", { mode: "navigate" }))).toBe(
      "network-only"
    );
    expect(sw.getStrategy(req("/about", { mode: "navigate" }))).toBe(
      "network-only"
    );
    expect(sw.getStrategy(req("/history/abc"))).toBe("network-only");
    expect(sw.getStrategy(req("/history/abc?_rsc=1x2y"))).toBe("network-only");
    expect(sw.getStrategy(req("/history?_rsc=1x2y"))).toBe("network-only");
    expect(sw.getStrategy(req("/?_rsc=1x2y"))).toBe("network-only");
  });

  test("icons and manifest use stale-while-revalidate", () => {
    for (const p of [
      "/manifest.webmanifest",
      "/icon-192.png",
      "/icon-512.png",
      "/apple-icon.png",
      "/favicon.ico",
    ]) {
      expect(sw.getStrategy(req(p))).toBe("stale-while-revalidate");
    }
  });

  test("never handles /api/* (any mode), even for navigations", () => {
    expect(sw.getStrategy(req("/api/today"))).toBe("network-only");
    expect(sw.getStrategy(req("/api/history?x=1", { mode: "navigate" }))).toBe(
      "network-only"
    );
  });

  test("never handles the API calls the app makes, in any request mode", () => {
    for (const mode of ["cors", "same-origin", "no-cors", "navigate"]) {
      for (const path of [
        "/api/history",
        "/api/history?refresh=1",
        "/api/daily_selection",
        "/api/ratings",
        "/api/ratings/abc",
        "/api",
      ]) {
        expect(sw.getStrategy(req(path, { mode }))).toBe("network-only");
      }
    }
  });

  test("never handles non-GET requests", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(sw.getStrategy(req("/_next/static/a.js", { method }))).toBe(
        "network-only"
      );
      expect(sw.getStrategy(req("/", { method, mode: "navigate" }))).toBe(
        "network-only"
      );
    }
  });

  test("never handles cross-origin requests", () => {
    expect(
      sw.getStrategy({
        url: "https://is1-ssl.mzstatic.com/image/thumb/a.jpg",
        method: "GET",
        mode: "no-cors",
        origin: ORIGIN,
      })
    ).toBe("network-only");
    expect(
      sw.getStrategy({
        url: "https://www.youtube.com/embed/abc",
        method: "GET",
        mode: "navigate",
        origin: ORIGIN,
      })
    ).toBe("network-only");
  });

  test("unknown same-origin assets are network-only", () => {
    expect(sw.getStrategy(req("/_next/image?url=x&w=64&q=75"))).toBe(
      "network-only"
    );
  });

  test("has a versioned cache name and precaches the app shell", () => {
    expect(sw.CACHE_VERSION).toMatch(/^daily-rock-v\d+$/);
    expect(sw.PRECACHE_URLS).toEqual(
      expect.arrayContaining([
        "/",
        "/history",
        "/icon-192.png",
        "/icon-512.png",
      ])
    );
    expect(sw.PRECACHE_URLS.some((u) => u.startsWith("/api"))).toBe(false);
  });
});

describe("sw.js lifecycle", () => {
  let store: Map<string, Map<string, Response>>;
  let fakeCaches: {
    keys: () => Promise<string[]>;
    delete: (name: string) => Promise<boolean>;
    open: (name: string) => Promise<unknown>;
    match: (r: unknown) => Promise<Response | undefined>;
  };

  beforeEach(() => {
    store = new Map();
    const cacheFor = (name: string) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name)!;
      const keyOf = (r: unknown) =>
        typeof r === "string" ? r : (r as { url: string }).url;
      return {
        match: async (r: unknown) => m.get(keyOf(r)),
        put: async (r: unknown, res: Response) => {
          m.set(keyOf(r), res);
        },
        keys: async () => [...m.keys()].map((url) => ({ url })),
        delete: async (r: unknown) => m.delete(keyOf(r)),
        add: async (r: unknown) => {
          m.set(keyOf(r), new Response("precached"));
        },
      };
    };
    fakeCaches = {
      keys: async () => [...store.keys()],
      delete: async (n) => store.delete(n),
      open: async (n) => cacheFor(n),
      match: async () => undefined,
    };
  });

  test("install precaches best-effort and skips waiting", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    let pending: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
    const cache = store.get(sw.CACHE_VERSION)!;
    expect([...cache.keys()].map((u) => new URL(u, ORIGIN).pathname)).toEqual(
      expect.arrayContaining(["/", "/history"])
    );
  });

  test("install does not fail when a precache entry is unavailable", async () => {
    const failing = {
      ...fakeCaches,
      open: async () => ({
        add: async () => {
          throw new Error("offline");
        },
      }),
    };
    const { listeners } = loadSw(failing);
    let pending: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await expect(pending).resolves.toBeDefined();
  });

  test("activate deletes only old Daily Rock caches and claims clients", async () => {
    const claim = vi.fn().mockResolvedValue(undefined);
    const { sw, listeners } = loadSw(fakeCaches, { clients: { claim } });
    store.set(`${sw.CACHE_PREFIX}old`, new Map());
    store.set("daily-rock-v0", new Map());
    store.set(sw.CACHE_VERSION, new Map());
    store.set("someone-elses-cache", new Map());
    let pending: Promise<unknown> = Promise.resolve();
    listeners.activate({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
    expect([...store.keys()].sort()).toEqual(
      [sw.CACHE_VERSION, "someone-elses-cache"].sort()
    );
    expect(claim).toHaveBeenCalled();
  });

  test("fetch handler leaves /api/history to the network", () => {
    const { listeners } = loadSw(fakeCaches);
    const respondWith = vi.fn();
    listeners.fetch({
      request: { url: `${ORIGIN}/api/history`, method: "GET", mode: "cors" },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });

  test("history entries are not precached but are kept once opened", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    expect(sw.PRECACHE_URLS.some((u) => u.startsWith("/history/"))).toBe(false);

    const request = {
      url: `${ORIGIN}/history/abc-123`,
      method: "GET",
      mode: "navigate",
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(basic("entry"));
    vi.stubGlobal("fetch", fetchMock);
    let responded: Promise<Response> | undefined;
    listeners.fetch({
      request,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    expect(await (await responded!).text()).toBe("entry");

    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    listeners.fetch({
      request,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    expect(await (await responded!).text()).toBe("entry");
    vi.unstubAllGlobals();
  });

  test("fetch handler ignores requests it must not touch", () => {
    const { listeners } = loadSw(fakeCaches);
    const respondWith = vi.fn();
    listeners.fetch({
      request: {
        url: `${ORIGIN}/api/rate`,
        method: "POST",
        mode: "cors",
      },
      respondWith,
    });
    expect(respondWith).not.toHaveBeenCalled();
  });

  test("network-first serves the cached page when offline and caches fresh pages", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    const request = {
      url: `${ORIGIN}/history`,
      method: "GET",
      mode: "navigate",
    };

    // online: response is returned and stored
    const fetchMock = vi.fn().mockResolvedValueOnce(basic("fresh"));
    vi.stubGlobal("fetch", fetchMock);
    let responded: Promise<Response> | undefined;
    listeners.fetch({
      request,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    expect(await (await responded!).text()).toBe("fresh");
    expect(store.get(sw.CACHE_VERSION)!.size).toBe(1);

    // offline: falls back to the cache
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    listeners.fetch({
      request,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    expect(await (await responded!).text()).toBe("fresh");
    vi.unstubAllGlobals();
  });

  test("keeps only the newest hashed assets and never evicts pages", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    const cache = store.set(sw.CACHE_VERSION, new Map()).get(sw.CACHE_VERSION)!;
    cache.set(`${ORIGIN}/history`, new Response("page"));
    for (let i = 0; i < sw.MAX_STATIC_ENTRIES; i++) {
      cache.set(`${ORIGIN}/_next/static/chunks/old-${i}.js`, new Response("x"));
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("new")));
    let responded: Promise<Response> | undefined;
    listeners.fetch({
      request: {
        url: `${ORIGIN}/_next/static/chunks/new.js`,
        method: "GET",
        mode: "no-cors",
      },
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    await responded;
    const urls = [...cache.keys()];
    expect(urls).toContain(`${ORIGIN}/history`);
    expect(urls).toContain(`${ORIGIN}/_next/static/chunks/new.js`);
    expect(urls).not.toContain(`${ORIGIN}/_next/static/chunks/old-0.js`);
    expect(urls.filter((u) => u.includes("/_next/static/"))).toHaveLength(
      sw.MAX_STATIC_ENTRIES
    );
    vi.unstubAllGlobals();
  });

  test("does not cache error responses", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("nope", 500)));
    let responded: Promise<Response> | undefined;
    listeners.fetch({
      request: { url: `${ORIGIN}/`, method: "GET", mode: "navigate" },
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    await responded;
    expect(store.get(sw.CACHE_VERSION)?.size ?? 0).toBe(0);
    vi.unstubAllGlobals();
  });
});
