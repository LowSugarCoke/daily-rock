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

// Warmed on install (best-effort) so the first offline launch has a shell.
var PRECACHE_URLS = [
  "/",
  "/history",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
  "/favicon.ico",
];

var PAGE_PATHS = ["/", "/history"];
var ASSET_PATHS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-icon.png",
  "/favicon.ico",
];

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

  if (ASSET_PATHS.indexOf(path) !== -1) return "stale-while-revalidate";

  // Only full-page navigations. RSC payload fetches (?_rsc=...) for client-side
  // transitions stay on the network so they can't collide with cached HTML.
  if (input.mode === "navigate") {
    var normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
    if (PAGE_PATHS.indexOf(normalized) !== -1) return "network-first";
    // /history/<ratingId>: ids are unknown ahead of time, so these are never
    // precached; a page is only kept after it has been opened once.
    if (/^\/history\/[^/]+$/.test(normalized)) return "network-first";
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

function putInCache(request, response) {
  if (!isCacheable(response)) return Promise.resolve();
  var copy = response.clone();
  return caches.open(CACHE_VERSION).then(function (cache) {
    return cache.put(request, copy).then(function () {
      return trimStaticAssets(cache);
    });
  });
}

function cacheFirst(request) {
  return caches.open(CACHE_VERSION).then(function (cache) {
    return cache.match(request).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (response) {
        return putInCache(request, response).then(function () {
          return response;
        });
      });
    });
  });
}

function networkFirst(request) {
  return fetch(request)
    .then(function (response) {
      return putInCache(request, response).then(function () {
        return response;
      });
    })
    .catch(function (error) {
      return caches.open(CACHE_VERSION).then(function (cache) {
        return cache.match(request).then(function (hit) {
          if (hit) return hit;
          throw error;
        });
      });
    });
}

function staleWhileRevalidate(request) {
  return caches.open(CACHE_VERSION).then(function (cache) {
    return cache.match(request).then(function (hit) {
      var refresh = fetch(request)
        .then(function (response) {
          return putInCache(request, response).then(function () {
            return response;
          });
        })
        .catch(function (error) {
          if (hit) return hit;
          throw error;
        });
      return hit || refresh;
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
    event.respondWith(cacheFirst(request));
  } else if (strategy === "network-first") {
    event.respondWith(networkFirst(request));
  } else if (strategy === "stale-while-revalidate") {
    event.respondWith(staleWhileRevalidate(request));
  }
  // "network-only": don't call respondWith, the browser handles it normally.
});

// Lets unit tests load this file in Node; ignored by browsers.
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    CACHE_PREFIX: CACHE_PREFIX,
    CACHE_VERSION: CACHE_VERSION,
    PRECACHE_URLS: PRECACHE_URLS,
    MAX_STATIC_ENTRIES: MAX_STATIC_ENTRIES,
    getStrategy: getStrategy,
  };
}
