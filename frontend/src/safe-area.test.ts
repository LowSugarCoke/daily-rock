import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// The safe-area insets (iPhone notch / Dynamic Island / home indicator) are read
// once in globals.css into --safe-* custom properties, and every layout rule uses
// those. Each resolves to 0px where the device has no inset, so desktop and
// Android look exactly as before. See issue #59.
const root = join(import.meta.dirname);
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Every page stylesheet is discovered by walking src/app, so a new page.module.css
// (or a not-found.module.css) is checked automatically instead of being forgotten.
const walkCss = (dir: string, out: string[] = []): string[] => {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = join(dir, e.name);
    if (e.isDirectory()) walkCss(rel, out);
    else if (e.name === "page.module.css" || e.name === "not-found.module.css")
      out.push(rel);
  }
  return out.sort();
};
const pageCss = walkCss("app");

// Split a stylesheet into the rules before the first @media and the @media block.
const splitAtMedia = (css: string) => {
  const i = css.indexOf("@media");
  return { base: css.slice(0, i), media: css.slice(i) };
};
const ruleOf = (css: string, selector: string) =>
  css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`, "g")) ?? [];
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
    const { base, media } = splitAtMedia(css);
    expect(media).toMatch(/@media \(max-width: 640px\)/);
    const cases = [
      { name: "base", bar: ruleOf(base, "\\.bar"), height: 64, gutter: 32 },
      { name: "640px", bar: ruleOf(media, "\\.bar"), height: 56, gutter: 16 },
    ];
    for (const { name, bar, height, gutter } of cases) {
      expect(bar, name).toHaveLength(1);
      expect(bar[0], name).toMatch(/padding-top:\s*var\(--safe-top\)/);
      expect(bar[0], name).toContain(
        `height: calc(${height}px + var(--safe-top))`
      );
      expect(bar[0], name).toContain(
        `padding-left: max(${gutter}px, var(--safe-left))`
      );
      expect(bar[0], name).toContain(
        `padding-right: max(${gutter}px, var(--safe-right))`
      );
    }
  });

  test("tabs keep their 44px tap target", () => {
    expect(read("components/AppShell.module.css")).toMatch(
      /\.tab\s*\{[^}]*min-height:\s*44px/
    );
  });

  test("page stylesheets are discovered (guards the walk itself)", () => {
    expect(pageCss).toEqual(
      expect.arrayContaining([
        join("app", "page.module.css"),
        join("app", "history", "page.module.css"),
        join("app", "history", "entry", "page.module.css"),
        join("app", "not-found.module.css"),
      ])
    );
  });

  test.each(pageCss)(
    "%s keeps content clear of the sides and home indicator",
    (file) => {
      const { base, media } = splitAtMedia(read(file));
      expect(media).toMatch(/@media \(max-width: 680px\)/);
      const cases = [
        {
          name: "desktop",
          rules: ruleOf(base, "\\.page"),
          gutter: 32,
          bottom: 64,
        },
        {
          name: "680px",
          rules: ruleOf(media, "\\.page"),
          gutter: 16,
          bottom: 48,
        },
      ];
      for (const { name, rules, gutter, bottom } of cases) {
        expect(rules, name).toHaveLength(1);
        expect(rules[0], name).toContain(
          `padding-left: max(${gutter}px, var(--safe-left))`
        );
        expect(rules[0], name).toContain(
          `padding-right: max(${gutter}px, var(--safe-right))`
        );
        expect(rules[0], name).toContain(
          `padding-bottom: calc(${bottom}px + var(--safe-bottom))`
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
