import { describe, expect, test, vi } from "vitest";

// next/font/google fetches the font at build time; stub it for the unit test.
vi.mock("next/font/google", () => ({
  Caveat: () => ({ variable: "--font-caveat" }),
}));

import { viewport } from "./layout";

describe("root layout viewport", () => {
  test("extends the page under the notch so env(safe-area-inset-*) is set", () => {
    expect(viewport.viewportFit).toBe("cover");
  });

  test("keeps the theme colour", () => {
    expect(viewport.themeColor).toBe("#f7f3ec");
  });
});
