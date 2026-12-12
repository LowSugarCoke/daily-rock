import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";
import { useCoverTheme } from "./use-cover-theme";

const root = document.documentElement;
const cover = () => root.style.getPropertyValue("--cover");
const accent = () => root.style.getPropertyValue("--accent");

describe("useCoverTheme", () => {
  afterEach(() => {
    root.style.removeProperty("--cover");
    root.style.removeProperty("--accent");
  });

  test("sets the tint and accent for a colourful cover", () => {
    renderHook(() => useCoverTheme("#eda273"));

    expect(cover()).toBe("#eda273");
    expect(accent()).toMatch(/^#[0-9a-f]{6}$/);
  });

  test("updates both when the cover colour changes", () => {
    const { rerender } = renderHook(
      ({ color }: { color: string }) => useCoverTheme(color),
      { initialProps: { color: "#eda273" } }
    );
    const firstAccent = accent();

    rerender({ color: "#b28470" });

    expect(cover()).toBe("#b28470");
    expect(accent()).toMatch(/^#[0-9a-f]{6}$/);
    expect(accent()).not.toBe(firstAccent);
  });

  test("removes both when the component unmounts", () => {
    const { unmount } = renderHook(() => useCoverTheme("#eda273"));
    expect(cover()).not.toBe("");

    unmount();

    expect(cover()).toBe("");
    expect(accent()).toBe("");
  });

  test.each([
    ["undefined", undefined],
    ["grey", "#808080"],
    ["near-black", "#050010"],
    ["near-white", "#fff5fa"],
    ["not a hex colour", "orange"],
    ["a malformed hex colour", "#12345"],
  ])("leaves the defaults alone for %s", (_name, color) => {
    renderHook(() => useCoverTheme(color));

    expect(cover()).toBe("");
    expect(accent()).toBe("");
  });
});
