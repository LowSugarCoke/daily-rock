"use client";

import { useEffect } from "react";

const CACHE_PREFIX = "daily-rock-";

/**
 * A worker left behind by `next start` on the same origin (e.g. localhost:3000)
 * would keep serving stale build chunks to `next dev`, so outside production we
 * remove any registration and our own caches instead of registering.
 * Best-effort: failures are ignored.
 */
async function removeLeftoverWorker(): Promise<void> {
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((r) => r.unregister()));
  } catch {
    // ignore: still try to clear caches below
  }
  try {
    if (typeof caches === "undefined") return;
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((name) => name.startsWith(CACHE_PREFIX))
        .map((name) => caches.delete(name))
    );
  } catch {
    // ignore
  }
}

/**
 * Registers the service worker (public/sw.js) in production builds only, so
 * `next dev` and HMR never get a worker in the way.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    if (process.env.NODE_ENV !== "production") {
      void removeLeftoverWorker();
      return;
    }
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .catch((error: unknown) => {
        console.warn("Service worker registration failed", error);
      });
  }, []);

  return null;
}
