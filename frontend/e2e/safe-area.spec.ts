import { test, expect, type Page } from "@playwright/test";

// iPhone notch / Dynamic Island support (issue #59). The real inset only exists
// on a device, so the layout reads env(safe-area-inset-*) through --safe-*
// custom properties (globals.css) and these tests override those to simulate one.

const simulate = (page: Page, css: string) =>
  page.addStyleTag({ content: css });

test.describe("safe-area insets", () => {
  test("the page opts in with viewport-fit=cover", async ({ page }) => {
    await page.goto("/");
    const content = await page
      .locator("meta[name='viewport']")
      .getAttribute("content");
    expect(content).toContain("viewport-fit=cover");
    expect(content).toContain("width=device-width");
  });

  test("the stylesheet reads each env(safe-area-inset-*)", async ({ page }) => {
    await page.goto("/");
    const css = await page.evaluate(() =>
      [...document.styleSheets]
        .flatMap((s) => [...s.cssRules].map((r) => r.cssText))
        .join("\n")
    );
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toContain(`env(safe-area-inset-${side}`);
    }
  });

  test("without insets the header is unchanged", async ({ page }) => {
    await page.goto("/");
    const header = page.locator("header > div");
    await expect(header).toHaveCSS("padding-top", "0px");
    await expect(header).toHaveCSS("height", "64px");
    const tab = page.getByRole("link", { name: "Today" });
    expect((await tab.boundingBox())!.y).toBe(10);
  });

  test("a top inset pushes the header down and the header grows by it", async ({
    page,
  }) => {
    await page.goto("/");
    await simulate(page, ":root { --safe-top: 59px; }");
    const header = page.locator("header > div");
    await expect(header).toHaveCSS("padding-top", "59px");
    await expect(header).toHaveCSS("height", "123px"); // 64 + 59
    for (const name of ["Today", "History"]) {
      const box = (await page.getByRole("link", { name }).boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(59);
      expect(box.height).toBe(44);
    }
    // The page body starts right under the taller header, nothing overlaps it.
    const bodyTop = await page.evaluate(
      () =>
        document
          .querySelector("header")!
          .nextElementSibling!.getBoundingClientRect().top
    );
    expect(bodyTop).toBe(123);
  });

  test("the top inset applies on the 640px-and-narrower layout too", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await simulate(page, ":root { --safe-top: 59px; }");
    await expect(page.locator("header")).toHaveCSS("height", "115px"); // 56 + 59
    const box = (await page
      .getByRole("link", { name: "Today" })
      .boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(59);
  });

  test("landscape side insets win over the normal gutters", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await simulate(page, ":root { --safe-left: 59px; --safe-right: 47px; }");
    const header = page.locator("header > div");
    await expect(header).toHaveCSS("padding-left", "59px");
    await expect(header).toHaveCSS("padding-right", "47px");
    const main = page.locator("header + div > div").first();
    await expect(main).toHaveCSS("padding-left", "59px");
    await expect(main).toHaveCSS("padding-right", "47px");
  });

  test("without insets the desktop gutters are 32px", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const path of ["/", "/history", "/does-not-exist"]) {
      await page.goto(path);
      const main = page.locator("header + div > div").first();
      await expect(main).toHaveCSS("padding-left", "32px");
      await expect(main).toHaveCSS("padding-right", "32px");
      await expect(page.locator("header > div")).toHaveCSS(
        "padding-left",
        "32px"
      );
      await expect(page.locator("header > div")).toHaveCSS(
        "padding-right",
        "32px"
      );
    }
  });

  test("without insets the narrow gutters are 16px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/history", "/does-not-exist"]) {
      await page.goto(path);
      const main = page.locator("header + div > div").first();
      await expect(main).toHaveCSS("padding-left", "16px");
      await expect(main).toHaveCSS("padding-right", "16px");
      await expect(page.locator("header > div")).toHaveCSS(
        "padding-left",
        "16px"
      );
      await expect(page.locator("header > div")).toHaveCSS(
        "padding-right",
        "16px"
      );
    }
  });
  test("a small side inset never shrinks the existing gutter", async ({
    page,
  }) => {
    await page.goto("/");
    await simulate(page, ":root { --safe-left: 10px; --safe-right: 10px; }");
    await expect(page.locator("header > div")).toHaveCSS(
      "padding-left",
      "32px"
    );
  });

  test("a bottom inset adds room under the content for the home indicator", async ({
    page,
  }) => {
    await page.goto("/");
    const main = page.locator("header + div > div").first();
    await expect(main).toHaveCSS("padding-bottom", "64px");
    await simulate(page, ":root { --safe-bottom: 34px; }");
    await expect(main).toHaveCSS("padding-bottom", "98px");
  });

  test("History and the 404 page honour the insets too", async ({ page }) => {
    for (const path of ["/history", "/does-not-exist"]) {
      await page.goto(path);
      await simulate(page, ":root { --safe-top: 59px; --safe-bottom: 34px; }");
      await expect(page.locator("header")).toHaveCSS("height", "123px");
      await expect(page.locator("header + div > div").first()).toHaveCSS(
        "padding-bottom",
        "98px"
      );
    }
  });
});
