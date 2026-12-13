import { test, expect } from "@playwright/test";

// What the Worker adds around the static export (backend/wrangler.toml `env.web`
// and frontend/public/_headers). Under `next dev` none of this exists, so these
// run against the shipped build (CI) only.
test.describe("Static export on the Worker", () => {
  test.skip(
    !process.env.CI,
    "Needs the static export served by the Worker (CI)"
  );

  test("an unknown page answers 404 with the app's own not-found page", async ({
    page,
  }) => {
    const response = await page.goto("/nope");

    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Daily Rock", level: 1 })
    ).toBeVisible();
    await expect(page.getByText("This page isn't in the diary.")).toBeVisible();
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`the 404 page keeps the paper background in ${scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/nope");

      // #f7f3ec, the app's paper colour, not the browser's white or black.
      // --bg is a color-mix(), which computes to oklab(), so read the pixel.
      const rgb = await page.evaluate(() => {
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
      });
      expect(rgb).toEqual([247, 243, 236]);
      await expect(
        page.getByRole("link", { name: /Back to Today/ })
      ).toBeVisible();
    });
  }

  test("an unknown /api path still reaches the API, not the 404 page", async ({
    request,
  }) => {
    const res = await request.get("/api/nope");

    expect(res.status()).toBe(404);
    expect(res.headers()["content-type"] ?? "").not.toContain("text/html");
    expect(await res.text()).not.toContain("<html");
  });

  test("known pages are still served", async ({ page }) => {
    for (const [path, heading] of [
      ["/", "Daily Rock"],
      ["/history", "Listening History"],
    ] as const) {
      const response = await page.goto(path);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { name: heading }).first()
      ).toBeVisible();
    }
  });

  test("fingerprinted build files are cached for a year, immutable", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const script = await page
      .locator("script[src*='/_next/static/']")
      .first()
      .getAttribute("src");
    expect(script).toBeTruthy();

    const res = await request.get(script!);
    expect(res.headers()["cache-control"]).toBe(
      "public, max-age=31536000, immutable"
    );
  });

  test("links exactly one manifest, fetched with credentials for Access", async ({
    page,
  }) => {
    await page.goto("/");

    const links = page.locator("link[rel='manifest']");
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute("crossorigin", "use-credentials");
    await expect(links).toHaveAttribute("href", "/manifest.webmanifest");
  });
});
