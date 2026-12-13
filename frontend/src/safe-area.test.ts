import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// The safe-area insets (iPhone notch / Dynamic Island / home indicator) are read
// once in globals.css into --safe-* custom properties, and every layout rule uses
// those. Each resolves to 0px where the device has no inset, so desktop and
// Android look exactly as before. See issue #59.
const root = join(import.meta.dirname);
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Every rule that sets the page gutters, found by file so a new page is noticed.
const pageCss = [
  "app/page.module.css",
  "app/history/page.module.css",
  "app/history/entry/page.module.css",
  "app/not-found.module.css",
];

describe("safe-area insets", () => {
  test("globals.css exposes each inset with a 0px fallback", () => {
    const css = read("app/globals.css");
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(css).toMatch(
        new RegExp(
          `--safe-${side}:\\s*env\\(safe-area-inset-${side},\\s*0px\\)`
        )
      );
    }
  });

  test("the header is pushed below the Dynamic Island and grows by the inset", () => {
    const css = read("components/AppShell.module.css");
    const bars = css.match(/\.bar\s*\{[^}]*\}/g) ?? [];
    expect(bars).toHaveLength(2); // base + the max-width: 640px override
    for (const bar of bars) {
      expect(bar).toMatch(/padding-top:\s*var\(--safe-top\)/);
      expect(bar).toMatch(/height:\s*calc\(\d+px \+ var\(--safe-top\)\)/);
      expect(bar).toMatch(/padding-left:\s*max\(\d+px,\s*var\(--safe-left\)\)/);
      expect(bar).toMatch(
        /padding-right:\s*max\(\d+px,\s*var\(--safe-right\)\)/
      );
    }
  });

  test("tabs keep their 44px tap target", () => {
    expect(read("components/AppShell.module.css")).toMatch(
      /\.tab\s*\{[^}]*min-height:\s*44px/
    );
  });

  test.each(pageCss)(
    "%s keeps content clear of the sides and home indicator",
    (file) => {
      const css = read(file);
      const pages = css.match(/\.page\s*\{[^}]*\}/g) ?? [];
      expect(pages.length).toBeGreaterThanOrEqual(2); // base + narrow override
      for (const page of pages) {
        expect(page).toMatch(
          /padding-left:\s*max\(\d+px,\s*var\(--safe-left\)\)/
        );
        expect(page).toMatch(
          /padding-right:\s*max\(\d+px,\s*var\(--safe-right\)\)/
        );
        expect(page).toMatch(
          /padding-bottom:\s*calc\(\d+px \+ var\(--safe-bottom\)\)/
        );
      }
    }
  );

  test("env() is only read in globals.css", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (
          e.name.endsWith(".css") &&
          rel !== join("app", "globals.css")
        ) {
          if (read(rel).includes("env(")) offenders.push(rel);
        }
      }
    };
    walk(".");
    expect(offenders).toEqual([]);
  });
});
