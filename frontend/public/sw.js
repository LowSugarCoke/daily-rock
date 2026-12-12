/* Daily Rock service worker.
 *
 * Goals: fast startup (cache hashed build assets) and a usable offline shell.
 * Non-goals: offline writes and offline data. Only same-origin GET requests are
 * ever handled; /api/* (history, ratings, daily selection) and every non-GET
 * request always goes straight to the network, so the app's own refresh on
 * visibilitychange can never be answered from a stale cache.
 *
 * Bump CACHE_VERSION to invalidate everything; old caches are removed on activate.
 */
"use strict";

var CACHE_PREFIX = "daily-rock-";
var CACHE_VERSION = CACHE_PREFIX + "v1";

// Hashed assets from older deploys are never requested again, so without a cap
// they would pile up under the same CACHE_VERSION. Oldest are dropped first.
var MAX_STATIC_ENTRIES = 120;

// Single source of truth for the app shell. Pages are served network-first on
// navigation; assets are stale-while-revalidate. Both are precached on install.
var SHELL_PAGES = ["/", "/history"];
var SHELL_ASSETS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
  "/favicon.ico",
];

// A single History entry, /history/entry?id=<ratingId>: one static page whose
// content depends on the query string. Ids are unknown ahead of time, so
// these are never precached; each entry (cached per full URL, query included)
// is only kept after it has been opened.
var HISTORY_ENTRY_PATH = "/history/entry";

// Warmed on install (best-effort) so the first offline launch has a shell.
var PRECACHE_URLS = SHELL_PAGES.concat(SHELL_ASSETS);

/**
 * Pure routing decision. Returns one of:
 * "cache-first" | "network-first" | "stale-while-revalidate" | "network-only"
 * ("network-only" means: do not intercept at all).
 */
function getStrategy(input) {
  if (input.method !== "GET") return "network-only";

  var url = new URL(input.url);
  if (url.origin !== input.origin) return "network-only";

  var path = url.pathname;
  if (path === "/api" || path.indexOf("/api/") === 0) return "network-only";

  // Content-hashed by Next, so a cached copy can never be stale.
  if (path.indexOf("/_next/static/") === 0) return "cache-first";

  if (SHELL_ASSETS.indexOf(path) !== -1) return "stale-while-revalidate";

  // Only full-page navigations. RSC payload fetches (?_rsc=...) for client-side
  // transitions stay on the network so they can't collide with cached HTML.
  if (input.mode === "navigate") {
    var normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
    if (SHELL_PAGES.indexOf(normalized) !== -1) return "network-first";
    if (normalized === HISTORY_ENTRY_PATH) return "network-first";
  }

  return "network-only";
}

function isCacheable(response) {
  return (
    response &&
    response.status === 200 &&
    response.type === "basic" &&
    !response.redirected
  );
}

// Keeps at most MAX_STATIC_ENTRIES /_next/static/ entries (cache.keys() is in
// insertion order). Pages and icons are never evicted here.
function trimStaticAssets(cache) {
  return cache.keys().then(function (requests) {
    var statics = requests.filter(function (r) {
      return new URL(r.url).pathname.indexOf("/_next/static/") === 0;
    });
    return Promise.all(
      statics
        .slice(0, Math.max(0, statics.length - MAX_STATIC_ENTRIES))
        .map(function (r) {
          return cache.delete(r);
        })
    );
  });
}

function isStaticAsset(request) {
  return new URL(request.url).pathname.indexOf("/_next/static/") === 0;
}

// Resolves once the entry is stored; rejects if the cache write fails, so
// callers must treat it as best-effort (see store). clone() has to run
// synchronously, before the caller hands the original body to the page.
function putInCache(request, response) {
  if (!isCacheable(response)) return Promise.resolve();
  var copy;
  try {
    copy = response.clone();
  } catch {
    return Promise.resolve();
  }
  return caches.open(CACHE_VERSION).then(function (cache) {
    return cache.put(request, copy).then(function () {
      // Only a new hashed asset can push the cache over the cap.
      return isStaticAsset(request) ? trimStaticAssets(cache) : undefined;
    });
  });
}

// Best-effort and off the critical path: the caller returns the network
// response immediately, and a failed write (QuotaExceeded, ...) is swallowed.
function store(event, request, response) {
  event.waitUntil(putInCache(request, response).catch(function () {}));
}

// Cache lookups must never break a request, so a cache error counts as a miss.
function lookup(request) {
  return caches
    .open(CACHE_VERSION)
    .then(function (cache) {
      return cache.match(request);
    })
    .catch(function () {
      return undefined;
    });
}

function cacheFirst(event, request) {
  return lookup(request).then(function (hit) {
    if (hit) return hit;
    return fetch(request).then(function (response) {
      store(event, request, response);
      return response;
    });
  });
}

function networkFirst(event, request) {
  // Fall back to the cache only when the network itself fails, never because
  // of a cache-write problem.
  return fetch(request).then(
    function (response) {
      store(event, request, response);
      return response;
    },
    function (error) {
      return lookup(request).then(function (hit) {
        if (hit) return hit;
        throw error;
      });
    }
  );
}

function staleWhileRevalidate(event, request) {
  return lookup(request).then(function (hit) {
    if (hit) {
      // Answer from the cache now; refresh it in the background.
      event.waitUntil(
        fetch(request)
          .then(function (response) {
            return putInCache(request, response);
          })
          .catch(function () {})
      );
      return hit;
    }
    return fetch(request).then(function (response) {
      store(event, request, response);
      return response;
    });
  });
}

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(function (cache) {
      // One missing entry (e.g. offline during install) must not abort install.
      return Promise.all(
        PRECACHE_URLS.map(function (url) {
          return Promise.resolve()
            .then(function () {
              return cache.add(url);
            })
            .catch(function () {});
        })
      );
    })
  );
  // Nothing here depends on the previous worker's state, so activate right away.
  self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (names) {
        return Promise.all(
          names
            .filter(function (name) {
              return name.indexOf(CACHE_PREFIX) === 0 && name !== CACHE_VERSION;
            })
            .map(function (name) {
              return caches.delete(name);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener("fetch", function (event) {
  var request = event.request;
  var strategy = getStrategy({
    url: request.url,
    method: request.method,
    mode: request.mode,
    origin: self.location.origin,
  });

  if (strategy === "cache-first") {
    event.respondWith(cacheFirst(event, request));
  } else if (strategy === "network-first") {
    event.respondWith(networkFirst(event, request));
  } else if (strategy === "stale-while-revalidate") {
    event.respondWith(staleWhileRevalidate(event, request));
  }
  // "network-only": don't call respondWith, the browser handles it normally.
});

// Lets unit tests load this file in Node; ignored by browsers.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CACHE_PREFIX: CACHE_PREFIX,
    CACHE_VERSION: CACHE_VERSION,
    SHELL_PAGES: SHELL_PAGES,
    SHELL_ASSETS: SHELL_ASSETS,
    PRECACHE_URLS: PRECACHE_URLS,
    MAX_STATIC_ENTRIES: MAX_STATIC_ENTRIES,
    getStrategy: getStrategy,
  };
}
