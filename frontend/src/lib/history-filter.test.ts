import { describe, expect, test } from "vitest";
import {
  eraOptions,
  filterHistory,
  genresByCount,
  matchesSearch,
} from "./history-filter";
import { mockHistory } from "@/test/history-fixture";

const [whole, paranoid, johnny] = mockHistory;
const none = { search: "", era: "", genre: "" };

describe("eraOptions", () => {
  test("lists each era once, sorted", () => {
    expect(eraOptions(mockHistory)).toEqual(["1950s", "1970s"]);
    expect(eraOptions([])).toEqual([]);
  });
});

describe("genresByCount", () => {
  test("orders by how often each genre was heard, then by name", () => {
    const items = [
      { ...whole, genre_tags: ["Rock", "Blues"] },
      { ...paranoid, genre_tags: ["Rock", "Metal"] },
      { ...johnny, genre_tags: ["Rock", "Folk"] },
    ];

    expect(genresByCount(items)).toEqual([
      { name: "Rock", count: 3 },
      { name: "Blues", count: 1 },
      { name: "Folk", count: 1 },
      { name: "Metal", count: 1 },
    ]);
  });

  test("is empty without history", () => {
    expect(genresByCount([])).toEqual([]);
  });
});

describe("matchesSearch", () => {
  test("looks at title, artist, album and genre tags, ignoring case", () => {
    expect(matchesSearch(whole, "whole lotta")).toBe(true);
    expect(matchesSearch(whole, "led zep")).toBe(true);
    expect(matchesSearch(whole, "zeppelin ii")).toBe(true);
    expect(matchesSearch(whole, "classic rock")).toBe(true);
  });

  test("does not look at the note", () => {
    expect(matchesSearch(whole, "never gets old")).toBe(false);
  });
});

describe("filterHistory", () => {
  test("keeps everything when no filter is set", () => {
    expect(filterHistory(mockHistory, none)).toEqual(mockHistory);
  });

  test("filters by era", () => {
    expect(filterHistory(mockHistory, { ...none, era: "1950s" })).toEqual([
      johnny,
    ]);
  });

  test("filters by genre tag", () => {
    expect(
      filterHistory(mockHistory, { ...none, genre: "Heavy Metal" })
    ).toEqual([paranoid]);
  });

  test("trims and lower-cases the search text", () => {
    expect(
      filterHistory(mockHistory, { ...none, search: "  BLACK  " })
    ).toEqual([paranoid]);
  });

  test("a blank search leaves the list alone", () => {
    expect(filterHistory(mockHistory, { ...none, search: "   " })).toEqual(
      mockHistory
    );
  });

  test("combines all three filters", () => {
    expect(
      filterHistory(mockHistory, {
        search: "love",
        era: "1970s",
        genre: "Hard Rock",
      })
    ).toEqual([whole]);
    expect(
      filterHistory(mockHistory, { search: "love", era: "1950s", genre: "" })
    ).toEqual([]);
  });
});
