import { test, expect, type Page } from "@playwright/test";

// iOS 26 blurs the top of an installed Home Screen web app unless WebKit finds a
// qualifying fixed/sticky element at the top-centre hit point (4px down): at
// least 90% of the viewport wide, visible, with an opaque background-color
// (alpha >= 0.75) and no backdrop-filter. The header is that element (issue #64,
// rules from https://github.com/rexdotsh/ios-pwa-top-blur). Chromium cannot show
// the blur itself, so this asserts the same conditions WebKit looks for, at
// scroll 0 and after scrolling, when a sticky header could otherwise drift away.

const PAGES = ["/", "/history", "/history/entry?id=none", "/does-not-exist"];
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
  { name: "phone landscape", width: 844, height: 390 },
];

type TopEdge = {
  tag: string;
  position: string;
  top: number;
  width: number;
  viewport: number;
  alpha: number;
  backdropFilter: string;
  hitInsideHeader: boolean;
  hitTag: string;
  ancestorBackdrop: string[];
};

const measure = (page: Page): Promise<TopEdge> =>
  page.evaluate(() => {
    const header = document.querySelector("header")!;
    const cs = getComputedStyle(header);
    const m = cs.backgroundColor.match(/[\d.]+/g)!.map(Number);
    const hit = document.elementFromPoint(window.innerWidth / 2, 4);
    const ancestorBackdrop: string[] = [];
    for (let el = hit; el; el = el.parentElement) {
      const v = getComputedStyle(el).backdropFilter;
      if (v && v !== "none") ancestorBackdrop.push(el.tagName);
    }
    return {
      tag: header.tagName,
      position: cs.position,
      top: header.getBoundingClientRect().top,
      width: header.getBoundingClientRect().width,
      // html.clientWidth excludes a classic scrollbar, like WebKit's fixed layout rect.
      viewport: document.documentElement.clientWidth,
      alpha: m.length > 3 ? m[3] : 1,
      backdropFilter: cs.backdropFilter,
      hitInsideHeader: !!hit && header.contains(hit),
      hitTag: hit?.tagName ?? "none",
      ancestorBackdrop,
    };
  });

// Give every page enough height to scroll, even the short 404 page. A style rule
// (not an appended element) so React hydration can't remove it: the spacer lives
// inside the shell because a sticky header only sticks within its own parent.
const makeScrollable = (page: Page) =>
  page.addStyleTag({
    content:
      'header + div::after{content:"";display:block;flex:none;height:3000px}',
  });

const expectTopEdge = (edge: TopEdge, label: string) => {
  expect(["sticky", "fixed"], label).toContain(edge.position);
  expect(edge.top, `${label}: header at the top`).toBe(0);
  // WebKit: at least 90% of the viewport width minus the 4px margins.
  expect(edge.width, `${label}: width`).toBeGreaterThanOrEqual(
    0.9 * (edge.viewport - 8)
  );
  expect(edge.alpha, `${label}: opaque`).toBeGreaterThanOrEqual(0.75);
  expect(edge.backdropFilter, `${label}: backdrop-filter`).toBe("none");
  expect(
    edge.ancestorBackdrop,
    `${label}: backdrop-filter up the tree`
  ).toEqual([]);
  expect(
    edge.hitInsideHeader,
    `${label}: top-centre hit is ${edge.hitTag}`
  ).toBe(true);
};

for (const vp of VIEWPORTS) {
  test.describe(`iOS top edge, ${vp.name} ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    for (const path of PAGES) {
      test(`${path}: the header is an opaque sticky bar at the top`, async ({
        page,
      }) => {
        await page.goto(path);
        await expect(page.locator("header")).toBeVisible();
        await makeScrollable(page);

        expectTopEdge(await measure(page), `${path} at scroll 0`);

        await page.evaluate(() => window.scrollTo(0, 600));
        await expect
          .poll(() => page.evaluate(() => window.scrollY))
          .toBeGreaterThan(0);
        expectTopEdge(await measure(page), `${path} after scrolling`);
      });
    }
  });
}

test.describe("iOS top edge, safe areas and layout", () => {
  test("a top inset and side insets stay inside the full-width header", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await page.addStyleTag({
      content:
        ":root { --safe-top: 59px; --safe-left: 59px; --safe-right: 47px; }",
    });
    await makeScrollable(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const edge = await measure(page);
    expectTopEdge(edge, "landscape with insets");
    // The inner bar keeps the inset padding; the sticky header itself is the full width.
    const bar = page.locator("header > div");
    await expect(bar).toHaveCSS("padding-top", "59px");
    await expect(bar).toHaveCSS("padding-left", "59px");
    await expect(bar).toHaveCSS("padding-right", "47px");
    await expect(bar).toHaveCSS("height", "123px"); // 64 + 59 (844px is wider than 640px)
  });

  test("content scrolls under the header, which keeps covering the top", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/history");
    await makeScrollable(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const hit = await page.evaluate(() => {
      const header = document.querySelector("header")!;
      const r = header.getBoundingClientRect();
      // Points across the whole header must hit the header, never page content.
      return [4, 20, r.height - 2].map((y) =>
        [20, window.innerWidth / 2, window.innerWidth - 20].every((x) =>
          header.contains(document.elementFromPoint(x, y))
        )
      );
    });
    expect(hit).toEqual([true, true, true]);
  });

  test("the header box is the same at scroll 0 as the unsticky layout", async ({
    page,
  }) => {
    for (const [width, height, barHeight] of [
      [1280, 800, 64],
      [390, 844, 56],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      const box = (await page.locator("header").boundingBox())!;
      expect(box).toMatchObject({ x: 0, y: 0, width, height: barHeight });
      // The content column is still centred at 1120px.
      const bar = (await page.locator("header > div").boundingBox())!;
      expect(bar.width).toBe(Math.min(1120, width));
      expect(bar.x).toBe((width - bar.width) / 2);
    }
  });
});
