import type { HistoryItem } from "./types";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Timestamps come from D1's CURRENT_TIMESTAMP: "YYYY-MM-DD HH:MM:SS" in UTC with
// no zone. Everything here reads them as UTC and converts to the viewer's
// local calendar day, so a Toronto evening listen isn't stamped as tomorrow.
// `timeZone` is an IANA name; it defaults to the browser's own zone.
const ZONE_SUFFIX = /(Z|[+-]\d{2}:?\d{2})$/i;

function parseTimestamp(timestamp: string): Date {
  const iso = timestamp.trim().replace(" ", "T");
  return new Date(ZONE_SUFFIX.test(iso) ? iso : `${iso}Z`);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const cacheKey = timeZone ?? "";
  let formatter = formatters.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(cacheKey, formatter);
  }
  return formatter;
}

// The local calendar day of an instant, as "YYYY-MM-DD".
function localDateKey(date: Date, timeZone?: string): string {
  const parts = formatterFor(timeZone).formatToParts(date);
  const part = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function dateKey(timestamp: string, timeZone?: string): string {
  const date = parseTimestamp(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp.slice(0, 10);
  return localDateKey(date, timeZone);
}

export function formatDayMonth(
  timestamp: string,
  timeZone?: string
): {
  day: string;
  month: string;
} {
  const [, monthStr, dayStr] = dateKey(timestamp, timeZone).split("-");
  const monthIndex = Number(monthStr) - 1;
  return {
    day: dayStr,
    month: MONTH_ABBREVIATIONS[monthIndex] ?? monthStr,
  };
}
export function computeAverageRating(items: HistoryItem[]): number {
  if (items.length === 0) return 0;
  const sum = items.reduce((total, item) => total + item.rating, 0);
  return Math.round((sum / items.length) * 10) / 10;
}

// Consecutive local days with a listen, counted back from today (or yesterday,
// so the streak stays alive until the end of today).
export function computeCurrentStreak(
  items: HistoryItem[],
  now: Date = new Date(),
  timeZone?: string
): number {
  if (items.length === 0) return 0;

  const dayNumber = (key: string) => new Date(`${key}T00:00:00Z`).getTime();

  const uniqueDays = Array.from(
    new Set(items.map((item) => dateKey(item.timestamp, timeZone)))
  ).sort((a, b) => (a < b ? 1 : -1));

  const today = dayNumber(localDateKey(now, timeZone));
  if (Math.round((today - dayNumber(uniqueDays[0])) / MS_PER_DAY) > 1) {
    return 0;
  }

  let streak = 1;
  for (let i = 1; i < uniqueDays.length; i++) {
    const dayGap = Math.round(
      (dayNumber(uniqueDays[i - 1]) - dayNumber(uniqueDays[i])) / MS_PER_DAY
    );
    if (dayGap === 1) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}
