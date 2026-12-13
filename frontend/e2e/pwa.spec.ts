import { test, expect } from "@playwright/test";

// The service worker is only registered in production builds, which is what CI
// serves (the static export, from the Worker). Local runs use `next dev`, where
// it is intentionally absent.
test.describe("PWA", () => {
  test.skip(
    !process.env.CI,
    "Service worker is only registered in production builds (CI)"
  );

  test("links the web app manifest with installable fields", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const href = await page
      .locator("link[rel='manifest']")
      .getAttribute("href");
    expect(href).toBeTruthy();

    const res = await request.get(href!);
    expect(res.ok()).toBe(true);
    const manifest = await res.json();
    expect(manifest.name).toBe("Daily Rock");
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.theme_color).toBeTruthy();
    expect(manifest.background_color).toBeTruthy();
    const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  });

  test("serves sw.js revalidated on every load", async ({ request }) => {
    const res = await request.get("/sw.js");
    expect(res.ok()).toBe(true);
    expect(res.headers()["cache-control"]).toContain("no-cache");
    expect(res.headers()["content-type"]).toContain("javascript");
  });

  test("registers a service worker that becomes active and caches the app shell", async ({
    page,
  }) => {
    await page.goto("/");

    // `ready` resolves once there is an active worker, which can still be
    // "activating" at that moment, so wait for the state to settle.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.ready;
          return reg.active?.state ?? null;
        })
      )
      .toBe("activated");

    await expect
      .poll(async () =>
        page.evaluate(async () => {
          const names = await caches.keys();
          return names.some((n) => n.startsWith("daily-rock-"));
        })
      )
      .toBe(true);
  });

  test("never caches /api/* responses and still loads History", async ({
    page,
  }) => {
    await page.goto("/");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // Reload so this page is controlled by the worker and its requests pass through it.
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true);

    const status = await page.evaluate(async () => {
      const res = await fetch("/api/history");
      return res.status;
    });
    expect(status).toBe(200);

    await page.goto("/history");
    await expect(
      page.getByRole("heading", { name: "Listening History" })
    ).toBeVisible();

    const cachedUrls = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) urls.push(req.url);
      }
      return urls;
    });
    expect(cachedUrls.length).toBeGreaterThan(0);
    expect(
      cachedUrls.filter((u) => new URL(u).pathname.startsWith("/api"))
    ).toEqual([]);
  });

  test("keeps a history entry page once it has been opened", async ({
    page,
    context,
  }) => {
    // The entry is one static page; its URL (query included) is the cache key.
    const entry = "/history/entry?id=r_pwa_spec";

    await page.goto("/");
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true);

    // Opened while online: the worker answers (network-first) and stores it.
    await page.goto(entry);
    await expect(
      page.getByRole("link", { name: /Back to History/ })
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const paths: string[] = [];
          for (const name of await caches.keys()) {
            for (const r of await (await caches.open(name)).keys()) {
              const url = new URL(r.url);
              paths.push(url.pathname + url.search);
            }
          }
          return paths;
        })
      )
      .toContain(entry);

    // Offline: the page shell still opens from the cache.
    await context.setOffline(true);
    await page.goto(entry);
    await expect(
      page.getByRole("link", { name: /Back to History/ })
    ).toBeVisible();
    await context.setOffline(false);
  });
});
