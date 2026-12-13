import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// A deploy that drops `--env web` removes the frontend from the live Worker
// (README, "Later deploys"), and an `env.web` that drifts from the top level
// would point the deployed Worker at another database or name. Guard both.

const root = resolve(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

describe("npm run deploy", () => {
  const { scripts } = JSON.parse(read("frontend/package.json")) as {
    scripts: Record<string, string>;
  };

  test("deploys the web environment of the backend's wrangler.toml", () => {
    expect(scripts.deploy).toContain("--env web");
    expect(scripts.deploy).toContain("--cwd ../backend");
  });
});

// wrangler.toml is read with focused matching, not a TOML parser: no TOML
// library is a dependency of this project.
function section(toml: string, header: string): string {
  const lines = toml.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === header);
  if (start === -1) throw new Error(`wrangler.toml has no ${header}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^\s*\[/.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

function value(block: string, key: string): string {
  const match = block.match(new RegExp(`^${key}\\s*=\\s*(.+?)\\s*$`, "m"));
  if (!match) throw new Error(`no ${key} in:\n${block}`);
  return match[1];
}

describe("backend/wrangler.toml env.web", () => {
  const toml = read("backend/wrangler.toml");
  // Everything before the first table is the top level.
  const topLevel = toml.split(/^\s*\[/m)[0];
  const d1 = section(toml, "[[d1_databases]]");
  const webD1 = section(toml, "[[env.web.d1_databases]]");
  const web = section(toml, "[env.web]");

  test.each(["binding", "database_name", "database_id", "migrations_dir"])(
    "repeats the top-level D1 %s",
    (key) => {
      expect(value(webD1, key)).toBe(value(d1, key));
    }
  );

  test("keeps the same Worker name as the top level", () => {
    expect(value(web, "name")).toBe(value(topLevel, "name"));
  });

  test("keeps preview URLs off at the top level", () => {
    expect(value(topLevel, "preview_urls")).toBe("false");
  });

  test("has no env.web preview_urls override that turns them on", () => {
    expect(web).not.toMatch(/^preview_urls\s*=\s*true/m);
  });
});
