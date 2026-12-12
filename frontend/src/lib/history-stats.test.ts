import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  computeAverageRating,
  computeCurrentStreak,
  dateKey,
  formatDayMonth,
} from "./history-stats";
import type { HistoryItem } from "./types";

function item(overrides: Partial<HistoryItem>): HistoryItem {
  return {
    rating_id: "r1",
    song_id: "1",
    title: "Johnny B. Goode",
    artist: "Chuck Berry",
    era: "1950s",
    genre_tags: ["Rock 'n' Roll"],
    youtube_id: "T38v3-SSGcM",
    album: "Berry Is On Top",
    year: 1958,
    cover_url:
      "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/x/600x600bb.jpg",
    cover_color: "#eda273",
    rating: 5,
    note: null,
    timestamp: "2026-08-15 12:00:00",
    ...overrides,
  };
}

const TORONTO = "America/Toronto";
const TOKYO = "Asia/Tokyo";

describe("dateKey", () => {
  test("is the UTC calendar date of a D1-style timestamp in UTC", () => {
    expect(dateKey("2026-08-15 12:34:56", "UTC")).toBe("2026-08-15");
  });

  test("moves a late-evening UTC listen back to the previous local day", () => {
    // 01:30 UTC on Aug 16 is 21:30 on Aug 15 in Toronto (EDT, UTC-4).
    expect(dateKey("2026-08-16 01:30:00", TORONTO)).toBe("2026-08-15");
  });

  test("moves an evening UTC listen forward in zones east of UTC", () => {
    // 20:00 UTC on Aug 15 is 05:00 on Aug 16 in Tokyo (UTC+9).
    expect(dateKey("2026-08-15 20:00:00", TOKYO)).toBe("2026-08-16");
  });

  test("handles winter time and crosses a month boundary", () => {
    // 03:00 UTC on Dec 1 is 22:00 on Nov 30 in Toronto (EST, UTC-5).
    expect(dateKey("2026-12-01 03:00:00", TORONTO)).toBe("2026-11-30");
  });

  test("defaults to the zone the browser runs in", () => {
    const local = new Date(Date.UTC(2026, 7, 16, 1, 30));
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(dateKey("2026-08-16 01:30:00")).toBe(
      `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`
    );
  });

  test("respects a timestamp that already carries a zone", () => {
    expect(dateKey("2026-08-16T01:30:00Z", TORONTO)).toBe("2026-08-15");
    expect(dateKey("2026-08-16T01:30:00-04:00", TOKYO)).toBe("2026-08-16");
  });

  test("falls back to the leading date for an unparseable timestamp", () => {
    expect(dateKey("2026-08-15 nonsense")).toBe("2026-08-15");
  });
});

describe("formatDayMonth", () => {
  test("formats a timestamp into a short day/month pair", () => {
    expect(formatDayMonth("2026-08-15 12:00:00", "UTC")).toEqual({
      day: "15",
      month: "Aug",
    });
  });

  test("uses the local day, so an evening Toronto listen is not tomorrow", () => {
    expect(formatDayMonth("2026-09-01 02:00:00", TORONTO)).toEqual({
      day: "31",
      month: "Aug",
    });
  });
});

describe("computeAverageRating", () => {
  test("returns 0 for an empty list", () => {
    expect(computeAverageRating([])).toBe(0);
  });

  test("rounds the average to one decimal place", () => {
    const items = [
      item({ rating: 5 }),
      item({ rating: 4 }),
      item({ rating: 4 }),
    ];
    expect(computeAverageRating(items)).toBe(4.3);
  });
});

describe("computeCurrentStreak", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("returns 0 for an empty list", () => {
    expect(computeCurrentStreak([])).toBe(0);
  });

  test("returns 1 when there is a single day logged", () => {
    expect(
      computeCurrentStreak(
        [item({ timestamp: "2026-08-15 09:00:00" })],
        new Date(),
        "UTC"
      )
    ).toBe(1);
  });

  test("counts consecutive calendar days as a streak", () => {
    const items = [
      item({ rating_id: "r3", timestamp: "2026-08-15 09:00:00" }),
      item({ rating_id: "r2", timestamp: "2026-08-14 09:00:00" }),
      item({ rating_id: "r1", timestamp: "2026-08-13 09:00:00" }),
    ];
    expect(computeCurrentStreak(items, new Date(), "UTC")).toBe(3);
  });

  test("multiple ratings on the same day only count once", () => {
    const items = [
      item({ rating_id: "r2", timestamp: "2026-08-15 20:00:00" }),
      item({ rating_id: "r1", timestamp: "2026-08-15 09:00:00" }),
    ];
    expect(computeCurrentStreak(items, new Date(), "UTC")).toBe(1);
  });

  test("is 0 once a full day has passed without listening", () => {
    const items = [item({ timestamp: "2026-08-15 09:00:00" })];
    expect(
      computeCurrentStreak(items, new Date("2026-08-17T12:00:00Z"), "UTC")
    ).toBe(0);
  });

  test("stays alive until the end of the day after the last listen", () => {
    const items = [item({ timestamp: "2026-08-15 09:00:00" })];
    expect(
      computeCurrentStreak(items, new Date("2026-08-16T23:00:00Z"), "UTC")
    ).toBe(1);
  });

  test("stops counting at the first gap in days", () => {
    const items = [
      item({ rating_id: "r3", timestamp: "2026-08-15 09:00:00" }),
      item({ rating_id: "r2", timestamp: "2026-08-14 09:00:00" }),
      item({ rating_id: "r1", timestamp: "2026-08-10 09:00:00" }),
    ];
    expect(computeCurrentStreak(items, new Date(), "UTC")).toBe(2);
  });

  test("counts local days: evening listens across UTC midnight stay on their own day", () => {
    // In Toronto these are Aug 13, 14 and 15 at 21:00-22:00, but in UTC they
    // fall on Aug 14, 15 and 16.
    const items = [
      item({ rating_id: "r3", timestamp: "2026-08-16 01:00:00" }),
      item({ rating_id: "r2", timestamp: "2026-08-15 02:00:00" }),
      item({ rating_id: "r1", timestamp: "2026-08-14 01:30:00" }),
    ];
    // 23:00 Toronto on Aug 15 is 03:00 UTC on Aug 16.
    const now = new Date("2026-08-16T03:00:00Z");
    expect(computeCurrentStreak(items, now, TORONTO)).toBe(3);
  });

  test("today is the local day: a streak survives past UTC midnight", () => {
    const items = [item({ timestamp: "2026-08-16 01:00:00" })];
    // Local Aug 15 listen; it is now local Aug 16 evening (UTC Aug 17 01:00),
    // so the streak is still alive (listened yesterday).
    expect(
      computeCurrentStreak(items, new Date("2026-08-17T01:00:00Z"), TORONTO)
    ).toBe(1);
    // A full local day later it is over.
    expect(
      computeCurrentStreak(items, new Date("2026-08-18T05:00:00Z"), TORONTO)
    ).toBe(0);
  });

  test("two listens on one local day count once even if UTC days differ", () => {
    const items = [
      item({ rating_id: "r2", timestamp: "2026-08-16 02:00:00" }), // Aug 15 22:00 Toronto
      item({ rating_id: "r1", timestamp: "2026-08-15 18:00:00" }), // Aug 15 14:00 Toronto
    ];
    expect(
      computeCurrentStreak(items, new Date("2026-08-16T03:00:00Z"), TORONTO)
    ).toBe(1);
  });
});
