"use client";

import { useEffect } from "react";

/**
 * Registers the service worker (public/sw.js) in production builds only, so
 * `next dev` and HMR never get a worker in the way.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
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
