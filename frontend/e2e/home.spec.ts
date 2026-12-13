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
      rated_today: boolean;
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

    // Today's song is either waiting for its rating (the form) or already
    // rated today (shown as done). Which one depends on what the database holds.
    if (expected.rated_today) {
      await expect(page.getByText("Next song unlocks tomorrow.")).toBeVisible();
      await expect(page.locator("text=Rate this Song")).toHaveCount(0);
    } else {
      await expect(page.locator("text=Rate this Song")).toBeVisible();
      await expect(
        page.locator("button[aria-label='Rate 5 stars']")
      ).toBeVisible();
      await expect(
        page.locator("textarea[placeholder*='Add private notes']")
      ).toBeVisible();
    }
  });

  test("shows today's song as done, with no rating form, once it is rated", async ({
    page,
    request,
  }) => {
    // Rate today's song (or re-rate it when it already was) through the real API.
    const today: { id: string; title: string } = await (
      await request.get("/api/daily_selection")
    ).json();
    const rated = await request.post("/api/ratings", {
      data: { daily_selection_id: today.id, rating: 4, note: "home.spec" },
    });
    expect(rated.status()).toBe(201);

    await page.goto("/");

    const songCard = page.locator("[class*='songCard']");
    await expect(songCard.locator("h2")).toHaveText(today.title);
    await expect(page.getByText("Next song unlocks tomorrow.")).toBeVisible();
    await expect(
      page.getByRole("img", { name: "Your rating: 4 out of 5" })
    ).toBeVisible();
    await expect(page.getByText("home.spec")).toBeVisible();
    await expect(page.locator("text=Rate this Song")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Save to diary/ })
    ).toHaveCount(0);

    // Reloading the page (a new session) shows the same: the song stays today's.
    await page.reload();
    await expect(songCard.locator("h2")).toHaveText(today.title);
    await expect(page.getByText("Next song unlocks tomorrow.")).toBeVisible();
  });

  test("saving a rating keeps the song on the page and unlocks nothing until tomorrow", async ({
    page,
  }) => {
    // The API is mocked so the unrated state does not depend on the database.
    const song = {
      id: "1",
      title: "Rock Around the Clock",
      artist: "Bill Haley & His Comets",
      era: "1950s",
      genre_tags: ["Rock 'n' Roll"],
      youtube_id: "VsAlSuEG26A",
      album: "Rock Around the Clock",
      year: 1954,
      cover_url: "https://example.com/cover.jpg",
      cover_color: "#eda273",
    };
    let saved = false;
    await page.route("**/api/daily_selection", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          saved
            ? {
                ...song,
                rated_today: true,
                rating: 5,
                note: "Where it all began",
                has_next_song: true,
              }
            : {
                ...song,
                rated_today: false,
                rating: null,
                note: null,
                has_next_song: true,
              }
        ),
      });
    });
    await page.route("**/api/ratings", async (route) => {
      saved = true;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify("Rating saved"),
      });
    });
    await page.route("**/api/history", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "[]",
      });
    });

    await page.goto("/");
    await page.getByRole("button", { name: "Rate 5 stars" }).click();
    await page.getByPlaceholder(/Add private notes/).fill("Where it all began");
    await page.getByRole("button", { name: /Save to diary/ }).click();

    await expect(page.getByText("Next song unlocks tomorrow.")).toBeVisible();
    await expect(page.getByText("Where it all began")).toBeVisible();
    await expect(page.locator("[class*='songCard'] h2")).toHaveText(song.title);
    await expect(
      page.getByText("Success! Loading next selection...")
    ).toHaveCount(0);
    await expect(page.locator("text=Rate this Song")).toHaveCount(0);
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
