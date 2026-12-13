import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// The manifest is a plain file in public/ (not app/manifest.ts) so that
// layout.tsx can link it with crossOrigin="use-credentials": browsers fetch
// manifests without credentials by default, which Cloudflare Access would
// redirect to its login page.
const manifestPath = join(process.cwd(), "public", "manifest.webmanifest");

interface Icon {
  src: string;
  sizes: string;
  purpose?: string;
}

function loadManifest() {
  return JSON.parse(readFileSync(manifestPath, "utf8")) as {
    name: string;
    short_name: string;
    start_url: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: Icon[];
  };
}

describe("web app manifest", () => {
  test("makes the app installable to the home screen", () => {
    const m = loadManifest();

    expect(m.name).toBe("Daily Rock");
    expect(m.short_name).toBe("Daily Rock");
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBeTruthy();
    expect(m.background_color).toBeTruthy();
  });

  test("provides 192px and 512px icons, maskable included", () => {
    const icons = loadManifest().icons;

    expect(icons.map((icon) => icon.sizes)).toEqual(
      expect.arrayContaining(["192x192", "512x512"])
    );
    expect(icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });

  test("every icon exists in public/", () => {
    for (const icon of loadManifest().icons) {
      expect(() =>
        readFileSync(join(process.cwd(), "public", icon.src))
      ).not.toThrow();
    }
  });
});
