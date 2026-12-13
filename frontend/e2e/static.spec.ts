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
    await expect(page.getByText("This page could not be found.")).toBeVisible();
  });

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
