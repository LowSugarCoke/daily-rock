import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// iOS 26 blurs the top of an installed Home Screen web app unless WebKit finds a
// qualifying fixed/sticky element at the top centre: at least 90% of the viewport
// wide, an opaque background-color (alpha >= 0.75) and no backdrop-filter. The
// header is that element (issue #64). The real behaviour is checked in
// e2e/ios-top-edge.spec.ts; these tests pin the CSS it depends on.
const root = join(import.meta.dirname);
const read = (p: string) =>
  readFileSync(join(root, p), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""); // sans comments
const ruleOf = (css: string, selector: string) =>
  css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`, "g")) ?? [];

const shell = read("components/AppShell.module.css");
const header = ruleOf(shell, "\\.header");

describe("iOS top-edge header", () => {
  test("the header is sticky to the top, above the page content", () => {
    expect(header).toHaveLength(1);
    expect(header[0]).toMatch(/position:\s*sticky/);
    expect(header[0]).toMatch(/top:\s*0/);
    expect(header[0]).toMatch(/z-index:\s*[1-9]\d*/);
  });

  test("it spans the whole viewport width (not the 1120px content column)", () => {
    expect(header[0]).toMatch(/width:\s*100%/);
    expect(header[0]).not.toMatch(/max-width/);
  });

  test("its background is the opaque page background and changes with it", () => {
    expect(header[0]).toMatch(/background-color:\s*var\(--bg\)/);
    // The visible page background is body's (it covers html's), and body has no
    // transition, so the header must not have one either or it would lag behind
    // body when the cover tint changes. (html's transition is hidden under body.)
    const globals = read("app/globals.css");
    const bodyRules = globals.match(/(^|\})\s*body\s*\{[^}]*\}/g) ?? [];
    expect(bodyRules.length).toBeGreaterThan(0);
    expect(bodyRules.join("\n")).not.toMatch(/transition/);
    expect(header[0]).not.toMatch(/transition/);
  });

  test("--bg itself is opaque", () => {
    const globals = read("app/globals.css");
    const bg = globals.match(/--bg:\s*([^;]+);/)![1];
    expect(bg).toMatch(/^color-mix\(in oklab, var\(--cover\) 16%, #f7f3ec\)$/);
    expect(bg).not.toMatch(/transparent|rgba|alpha/);
  });

  test("no stylesheet puts a backdrop-filter on the header or its ancestors", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (e.name.endsWith(".css") && /backdrop-filter/.test(read(rel)))
          offenders.push(rel);
      }
    };
    walk(".");
    expect(offenders).toEqual([]);
  });

  test("body is not a scroll container, so the header sticks to the viewport", () => {
    // overflow-x: hidden on body would compute overflow-y to auto and make body
    // the sticky header's scrollport; it never scrolls, so the header would not
    // stick. `clip` clips without creating a scroll container.
    const globals = read("app/globals.css");
    const rules = globals.match(/[^{}]+\{[^}]*\}/g) ?? [];
    const bodyRules = rules.filter((r) =>
      /(^|[\s,])body\s*(,|\{)/.test(`${r.split("{")[0]}{`)
    );
    expect(bodyRules.length).toBeGreaterThan(0);
    for (const r of bodyRules)
      expect(r).not.toMatch(/overflow(-x|-y)?:\s*(hidden|auto|scroll)/);
    expect(bodyRules.join("\n")).toMatch(/overflow-x:\s*clip/);
  });

  test("no page or component stylesheet adds another fixed/sticky box", () => {
    // Only the .header rule in AppShell.module.css may be fixed/sticky; any other
    // rule (a modal overlay, a toast, .bar...) could win WebKit's hit test.
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
        const rel = join(dir, e.name);
        if (e.isDirectory()) walk(rel);
        else if (e.name.endsWith(".css")) {
          for (const m of read(rel).matchAll(/([^{}]+)\{([^{}]*)\}/g))
            if (/position:\s*(fixed|sticky)/.test(m[2]))
              hits.push(`${rel.replaceAll("\\", "/")}: ${m[1].trim()}`);
        }
      }
    };
    walk(".");
    expect(hits).toEqual(["components/AppShell.module.css: .header"]);
  });
});
