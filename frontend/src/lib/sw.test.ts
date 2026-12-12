import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";

type Strategy =
  "cache-first" | "network-first" | "stale-while-revalidate" | "network-only";

interface SwExports {
  CACHE_VERSION: string;
  CACHE_PREFIX: string;
  SHELL_PAGES: string[];
  SHELL_ASSETS: string[];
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
const fakeResponse = (
  body: string,
  o: Partial<{ status: number; type: string; redirected: boolean }> = {}
) => {
  const r = new Response(body, { status: 200 });
  Object.defineProperty(r, "status", { value: o.status ?? 200 });
  Object.defineProperty(r, "type", { value: o.type ?? "basic" });
  Object.defineProperty(r, "redirected", { value: o.redirected ?? false });
  return r;
};

// Dispatches a fetch event like the browser does and records what the worker
// handed to respondWith / waitUntil.
function dispatchFetch(
  listeners: Record<string, Listener>,
  request: { url: string; method: string; mode: string }
) {
  const waits: Promise<unknown>[] = [];
  let responded: Promise<Response> | undefined;
  listeners.fetch({
    request,
    respondWith: (p: Promise<Response>) => {
      responded = p;
    },
    waitUntil: (p: Promise<unknown>) => {
      waits.push(p);
    },
  });
  return {
    responded: responded as Promise<Response> | undefined,
    waits,
    // waitUntil is called while the response is being produced, so wait for it first.
    settled: async () => {
      await responded?.catch(() => {});
      return Promise.all(waits);
    },
  };
}

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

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
    expect(
      sw.getStrategy(req("/history/entry?id=abc-123", { mode: "navigate" }))
    ).toBe("network-first");
    expect(
      sw.getStrategy(req("/history/entry/?id=abc-123", { mode: "navigate" }))
    ).toBe("network-first");
    // Opened without an id (or with any other query): the same static page.
    expect(sw.getStrategy(req("/history/entry", { mode: "navigate" }))).toBe(
      "network-first"
    );
  });

  test("other navigations and RSC / non-navigation fetches of pages are network-only", () => {
    expect(sw.getStrategy(req("/history/a/b", { mode: "navigate" }))).toBe(
      "network-only"
    );
    // The old /history/<ratingId> route no longer exists.
    expect(sw.getStrategy(req("/history/abc-123", { mode: "navigate" }))).toBe(
      "network-only"
    );
    expect(
      sw.getStrategy(req("/history/entry/extra", { mode: "navigate" }))
    ).toBe("network-only");
    expect(sw.getStrategy(req("/about", { mode: "navigate" }))).toBe(
      "network-only"
    );
    expect(sw.getStrategy(req("/history/entry?id=abc"))).toBe("network-only");
    expect(sw.getStrategy(req("/history/entry?id=abc&_rsc=1x2y"))).toBe(
      "network-only"
    );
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

  test("precache list and routing both derive from one shell definition", () => {
    expect(sw.PRECACHE_URLS).toEqual([...sw.SHELL_PAGES, ...sw.SHELL_ASSETS]);
    for (const page of sw.SHELL_PAGES) {
      expect(sw.getStrategy(req(page, { mode: "navigate" }))).toBe(
        "network-first"
      );
    }
    for (const asset of sw.SHELL_ASSETS) {
      expect(sw.getStrategy(req(asset))).toBe("stale-while-revalidate");
    }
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
  let putHook: (() => Promise<void>) | undefined;
  let fakeCaches: {
    keys: () => Promise<string[]>;
    delete: (name: string) => Promise<boolean>;
    open: (name: string) => Promise<unknown>;
    match: (r: unknown) => Promise<Response | undefined>;
  };

  beforeEach(() => {
    store = new Map();
    putHook = undefined;
    const cacheFor = (name: string) => {
      if (!store.has(name)) store.set(name, new Map());
      const m = store.get(name)!;
      const keyOf = (r: unknown) =>
        typeof r === "string" ? r : (r as { url: string }).url;
      return {
        match: async (r: unknown) => m.get(keyOf(r)),
        put: async (r: unknown, res: Response) => {
          await putHook?.();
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
    const skipWaiting = vi.fn();
    const { sw, listeners } = loadSw(fakeCaches, { skipWaiting });
    let pending: Promise<unknown> = Promise.resolve();
    listeners.install({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    await pending;
    expect(skipWaiting).toHaveBeenCalledTimes(1);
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
      url: `${ORIGIN}/history/entry?id=abc-123`,
      method: "GET",
      mode: "navigate",
    };
    const fetchMock = vi.fn().mockResolvedValueOnce(basic("entry"));
    vi.stubGlobal("fetch", fetchMock);
    const online = dispatchFetch(listeners, request);
    expect(await (await online.responded!).text()).toBe("entry");
    await online.settled();

    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const offline = dispatchFetch(listeners, request);
    expect(await (await offline.responded!).text()).toBe("entry");

    // Entries are cached per id: another one that was never opened is not served.
    const otherError = new TypeError("offline");
    fetchMock.mockRejectedValueOnce(otherError);
    const other = dispatchFetch(listeners, {
      ...request,
      url: `${ORIGIN}/history/entry?id=never-opened`,
    });
    await expect(other.responded).rejects.toBe(otherError);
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
    const online = dispatchFetch(listeners, request);
    expect(await (await online.responded!).text()).toBe("fresh");
    await online.settled();
    expect(store.get(sw.CACHE_VERSION)!.size).toBe(1);

    // offline: falls back to the cache
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const offline = dispatchFetch(listeners, request);
    expect(await (await offline.responded!).text()).toBe("fresh");
    vi.unstubAllGlobals();
  });

  test("network-first rejects with the network error when offline and nothing is cached", async () => {
    const { listeners } = loadSw(fakeCaches);
    const offline = new TypeError("offline");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(offline));
    const { responded } = dispatchFetch(listeners, {
      url: `${ORIGIN}/history`,
      method: "GET",
      mode: "navigate",
    });
    await expect(responded).rejects.toBe(offline);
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
    const { settled } = dispatchFetch(listeners, {
      url: `${ORIGIN}/_next/static/chunks/new.js`,
      method: "GET",
      mode: "no-cors",
    });
    await settled();
    const urls = [...cache.keys()];
    expect(urls).toContain(`${ORIGIN}/history`);
    expect(urls).toContain(`${ORIGIN}/_next/static/chunks/new.js`);
    expect(urls).not.toContain(`${ORIGIN}/_next/static/chunks/old-0.js`);
    expect(urls.filter((u) => u.includes("/_next/static/"))).toHaveLength(
      sw.MAX_STATIC_ENTRIES
    );
    vi.unstubAllGlobals();
  });

  test("only trims after a /_next/static/ entry is added, not after a page", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    const cache = store.set(sw.CACHE_VERSION, new Map()).get(sw.CACHE_VERSION)!;
    const extra = 5;
    for (let i = 0; i < sw.MAX_STATIC_ENTRIES + extra; i++) {
      cache.set(`${ORIGIN}/_next/static/chunks/old-${i}.js`, new Response("x"));
    }
    const staticCount = () =>
      [...cache.keys()].filter((u) => u.includes("/_next/static/")).length;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("page")));

    const page = dispatchFetch(listeners, {
      url: `${ORIGIN}/history`,
      method: "GET",
      mode: "navigate",
    });
    await page.settled();
    expect(cache.has(`${ORIGIN}/history`)).toBe(true);
    expect(staticCount()).toBe(sw.MAX_STATIC_ENTRIES + extra);

    const asset = dispatchFetch(listeners, {
      url: `${ORIGIN}/_next/static/chunks/new.js`,
      method: "GET",
      mode: "no-cors",
    });
    await asset.settled();
    expect(staticCount()).toBe(sw.MAX_STATIC_ENTRIES);
    vi.unstubAllGlobals();
  });

  test("does not cache error responses", async () => {
    const { sw, listeners } = loadSw(fakeCaches);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("nope", 500)));
    const { responded, settled } = dispatchFetch(listeners, {
      url: `${ORIGIN}/`,
      method: "GET",
      mode: "navigate",
    });
    await responded;
    await settled();
    expect(store.get(sw.CACHE_VERSION)?.size ?? 0).toBe(0);
    vi.unstubAllGlobals();
  });

  describe("only caches clean 200 same-origin responses", () => {
    const uncacheable: [string, () => Response][] = [
      ["opaque", () => fakeResponse("o", { type: "opaque", status: 0 })],
      ["redirected", () => fakeResponse("r", { redirected: true })],
      ["404", () => fakeResponse("nf", { status: 404 })],
      ["206 partial", () => fakeResponse("p", { status: 206 })],
    ];
    const strategies: [string, { url: string; mode: string }][] = [
      ["network-first", { url: `${ORIGIN}/history`, mode: "navigate" }],
      ["cache-first", { url: `${ORIGIN}/_next/static/a.js`, mode: "no-cors" }],
      [
        "stale-while-revalidate",
        { url: `${ORIGIN}/icon-192.png`, mode: "no-cors" },
      ],
    ];

    for (const [strategy, target] of strategies) {
      test.each(uncacheable)(
        `${strategy}: %s response is returned but never stored`,
        async (_label, make) => {
          const { sw, listeners } = loadSw(fakeCaches);
          const network = make();
          vi.stubGlobal("fetch", vi.fn().mockResolvedValue(network));
          const { responded, settled } = dispatchFetch(listeners, {
            ...target,
            method: "GET",
          });
          expect(await responded).toBe(network);
          await settled();
          expect(store.get(sw.CACHE_VERSION)?.size ?? 0).toBe(0);
          vi.unstubAllGlobals();
        }
      );
    }
  });

  describe("cache writes are best-effort and off the critical path", () => {
    const pageRequest = {
      url: `${ORIGIN}/history`,
      method: "GET",
      mode: "navigate",
    };
    const assetRequest = {
      url: `${ORIGIN}/_next/static/chunks/a.js`,
      method: "GET",
      mode: "no-cors",
    };

    test("network-first still returns the network response when cache.put rejects", async () => {
      putHook = async () => {
        throw new DOMException("quota", "QuotaExceededError");
      };
      const { listeners } = loadSw(fakeCaches);
      const fetchMock = vi.fn().mockResolvedValue(basic("fresh"));
      vi.stubGlobal("fetch", fetchMock);
      const { responded, settled } = dispatchFetch(listeners, pageRequest);
      expect(await (await responded!).text()).toBe("fresh");
      await expect(settled()).resolves.toBeDefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    test("cache-first still returns the network response when cache.put rejects", async () => {
      putHook = async () => {
        throw new DOMException("quota", "QuotaExceededError");
      };
      const { listeners } = loadSw(fakeCaches);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("chunk")));
      const { responded, settled } = dispatchFetch(listeners, assetRequest);
      expect(await (await responded!).text()).toBe("chunk");
      await expect(settled()).resolves.toBeDefined();
      vi.unstubAllGlobals();
    });

    test("cache-first treats an unusable cache as a miss and still fetches", async () => {
      const broken = {
        ...fakeCaches,
        open: async () => {
          throw new Error("storage disabled");
        },
      };
      const { listeners } = loadSw(broken);
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("chunk")));
      const { responded, settled } = dispatchFetch(listeners, assetRequest);
      expect(await (await responded!).text()).toBe("chunk");
      await expect(settled()).resolves.toBeDefined();
      vi.unstubAllGlobals();
    });

    for (const [name, target] of [
      ["network-first", pageRequest],
      ["cache-first", assetRequest],
    ] as const) {
      test(`${name}: respondWith resolves before the cache write finishes`, async () => {
        const gate = deferred();
        putHook = () => gate.promise;
        const { sw, listeners } = loadSw(fakeCaches);
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(basic("body")));
        const { responded, settled } = dispatchFetch(listeners, target);

        // The page gets its response while cache.put is still blocked.
        expect(await (await responded!).text()).toBe("body");
        expect(store.get(sw.CACHE_VERSION)?.size ?? 0).toBe(0);

        gate.resolve();
        await settled();
        expect(store.get(sw.CACHE_VERSION)!.size).toBe(1);
        vi.unstubAllGlobals();
      });
    }
  });

  describe("cache-first", () => {
    test("a hit never calls fetch and returns the cached response", async () => {
      const { sw, listeners } = loadSw(fakeCaches);
      const cached = basic("cached chunk");
      const url = `${ORIGIN}/_next/static/chunks/a.js`;
      store.set(sw.CACHE_VERSION, new Map([[url, cached]]));
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { responded, settled } = dispatchFetch(listeners, {
        url,
        method: "GET",
        mode: "no-cors",
      });
      expect(await responded).toBe(cached);
      await settled();
      expect(fetchMock).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });
  });

  describe("stale-while-revalidate", () => {
    const url = `${ORIGIN}/icon-192.png`;
    const request = { url, method: "GET", mode: "no-cors" };

    test("a hit returns the old response immediately and refreshes the cache in the background", async () => {
      const { sw, listeners } = loadSw(fakeCaches);
      const old = basic("old icon");
      store.set(sw.CACHE_VERSION, new Map([[url, old]]));
      const gate = deferred();
      vi.stubGlobal(
        "fetch",
        vi.fn().mockImplementation(async () => {
          await gate.promise;
          return basic("new icon");
        })
      );
      const { responded, settled } = dispatchFetch(listeners, request);

      // Answered from the cache while the refresh is still in flight.
      expect(await responded).toBe(old);
      expect(store.get(sw.CACHE_VERSION)!.get(url)).toBe(old);

      gate.resolve();
      await settled();
      expect(await store.get(sw.CACHE_VERSION)!.get(url)!.text()).toBe(
        "new icon"
      );
      vi.unstubAllGlobals();
    });

    test("a hit survives a failing background refresh", async () => {
      const { sw, listeners } = loadSw(fakeCaches);
      const old = basic("old icon");
      store.set(sw.CACHE_VERSION, new Map([[url, old]]));
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new TypeError("offline"))
      );
      const { responded, settled } = dispatchFetch(listeners, request);
      expect(await responded).toBe(old);
      await expect(settled()).resolves.toBeDefined();
      expect(store.get(sw.CACHE_VERSION)!.get(url)).toBe(old);
      vi.unstubAllGlobals();
    });

    test("an empty cache with a failing fetch rejects", async () => {
      const { listeners } = loadSw(fakeCaches);
      const offline = new TypeError("offline");
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(offline));
      const { responded } = dispatchFetch(listeners, request);
      await expect(responded).rejects.toBe(offline);
      vi.unstubAllGlobals();
    });
  });
});
