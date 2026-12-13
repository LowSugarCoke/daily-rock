import { test, expect } from "@playwright/test";

type HistoryItem = { rating_id: string; title: string; artist: string };

/**
 * The History list and a single entry, against the real backend. An entry is a
 * static page at /history/entry?id=<ratingId> (a static export cannot have a
 * dynamic route), so these also prove that the exported page reads the id from
 * the query string.
 */
test.describe("History", () => {
  // Needs at least one rating; rates the current daily selection if the
  // database has none yet (api.spec normally has, but specs must not depend on it).
  test.beforeAll(async ({ request }) => {
    const history = await request.get("/api/history");
    expect(history.status()).toBe(200);
    if ((await history.json()).length > 0) return;
    const today = await (await request.get("/api/daily_selection")).json();
    const rated = await request.post("/api/ratings", {
      data: { daily_selection_id: today.id, rating: 4, note: "history.spec" },
    });
    expect(rated.status()).toBe(201);
  });

  test("opens an entry from the list and links back", async ({
    page,
    request,
  }) => {
    const [first]: HistoryItem[] = await (
      await request.get("/api/history")
    ).json();

    await page.goto("/history");
    await expect(
      page.getByRole("heading", { name: "Listening History" })
    ).toBeVisible();

    const link = page
      .locator(`a[href='/history/entry?id=${first.rating_id}']`)
      .first();
    await link.click();

    await expect(page).toHaveURL(
      new RegExp(`/history/entry\\?id=${first.rating_id}$`)
    );
    await expect(page.getByText("Your rating")).toBeVisible();
    await expect(page.getByText("Your notes")).toBeVisible();

    await page.getByRole("link", { name: /Back to History/ }).click();
    await expect(page).toHaveURL(/\/history$/);
  });

  test("an entry opened directly by URL loads (hard navigation)", async ({
    page,
    request,
  }) => {
    const [first]: HistoryItem[] = await (
      await request.get("/api/history")
    ).json();

    const response = await page.goto(`/history/entry?id=${first.rating_id}`);
    expect(response?.status()).toBe(200);
    await expect(page.getByText("Your rating")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: first.title, exact: true })
    ).toBeVisible();
  });

  test("an unknown id says the song is not in your history", async ({
    page,
  }) => {
    await page.goto("/history/entry?id=r_does_not_exist");
    await expect(
      page.getByText("This song isn't in your history.")
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Back to History/ })
    ).toBeVisible();
  });

  test("an entry link without an id says the song is not in your history", async ({
    page,
  }) => {
    await page.goto("/history/entry");
    await expect(
      page.getByText("This song isn't in your history.")
    ).toBeVisible();
  });
});
