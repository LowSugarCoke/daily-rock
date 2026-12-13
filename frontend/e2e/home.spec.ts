import { test, expect } from "@playwright/test";

test.describe("Daily Rock Home Page", () => {
  test("successfully loads and renders the daily selection from the real backend integration", async ({
    page,
    request,
  }) => {
    // Which song is today's depends on what the database has already rated, so
    // ask the API instead of hard-coding one.
    const apiResponse = await request.get("/api/daily_selection");
    expect(apiResponse.status()).toBe(200);
    const expected: {
      title: string;
      artist: string;
      era: string;
      genre_tags: string[];
    } = await apiResponse.json();

    // Navigate directly to the home page (No mocking! Real E2E integration with seeded backend SQLite)
    await page.goto("/");

    // Verify page title and header
    await expect(page).toHaveTitle("Daily Rock");
    await expect(page.locator("h1")).toHaveText("Daily Rock");

    // Verify the daily selection song details are rendered
    const songCard = page.locator("[class*='songCard']");
    await expect(songCard).toBeVisible();

    await expect(songCard.locator("h2")).toHaveText(expected.title);
    await expect(songCard.locator("[class*='songArtist']")).toHaveText(
      expected.artist
    );
    await expect(songCard.locator("[class*='eraTag']")).toHaveText(
      expected.era
    );
    await expect(songCard.locator("span[class*='genreTag']")).toHaveText(
      expected.genre_tags
    );

    // Verify rating form is visible
    await expect(page.locator("text=Rate this Song")).toBeVisible();
    await expect(
      page.locator("button[aria-label='Rate 5 stars']")
    ).toBeVisible();
    await expect(
      page.locator("textarea[placeholder*='Add private notes']")
    ).toBeVisible();
  });

  test("renders loading state while API fetch is in flight", async ({
    page,
  }) => {
    let resolveRoute: () => void = () => {};
    const delayPromise = new Promise<void>((resolve) => {
      resolveRoute = resolve;
    });

    // Intercept API call with an artificial delay
    await page.route("**/api/daily_selection", async (route) => {
      await delayPromise;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "1",
          title: "Rock Around the Clock",
          artist: "Bill Haley & His Comets",
          era: "1950s",
          genre_tags: ["Rock 'n' Roll"],
          youtube_id: "VsAlSuEG26A",
        }),
      });
    });

    // Navigate to homepage without waiting for full load completion
    await page.goto("/", { waitUntil: "commit" });

    // Assert that the loading spinner/indicator is visible on screen
    const loadingBox = page.locator("[class*='statusBox']", {
      hasText: "Loading today",
    });
    await expect(loadingBox).toBeVisible();

    // Resolve the delayed API call
    resolveRoute();

    // Verify loading state disappears and song card completes loading
    await expect(loadingBox).not.toBeVisible();
    await expect(page.locator("[class*='songCard']")).toBeVisible();
  });

  test("renders 'All caught up' when API returns 404", async ({ page }) => {
    // Intercept API call and mock a 404 Not Found response (every song rated)
    await page.route("**/api/daily_selection", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify("No song found"),
      });
    });

    await page.goto("/");

    // Verify the caught-up UI state is correctly displayed
    const caughtUp = page.locator("[class*='caughtUp']").first();
    await expect(caughtUp).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "All caught up" })
    ).toBeVisible();
    await expect(
      page.getByText("You've rated every song so far.")
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /history/i }).first()
    ).toBeVisible();
  });

  test("renders 'Failed to load today's selection' when API returns 500", async ({
    page,
  }) => {
    // Intercept API call and mock a 500 Internal Server Error response
    await page.route("**/api/daily_selection", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify("Internal Server Error"),
      });
    });

    await page.goto("/");

    // Verify error UI state is correctly displayed
    const errorBox = page.locator("[class*='statusBox'][class*='error']");
    await expect(errorBox).toBeVisible();
    await expect(errorBox.locator("h2")).toHaveText(
      "Failed to load today's selection"
    );
    await expect(errorBox.locator("p")).toHaveText("HTTP error! status: 500");
  });
});
