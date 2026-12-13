// @vitest-environment node
/**
 * Runs the one-song-a-day SQL on an in-memory SQLite database (Node's built-in
 * `node:sqlite`, D1 is SQLite) after the real migrations 0001 to 0005.
 *
 * The statements are read out of `backend/src/store/d1.rs`, so this test runs the SQL the
 * Worker runs, not a copy of it. The Toronto day boundary itself is computed in Rust (see
 * `backend/src/local_day.rs`); the SQL only has to compare `YYYY-MM-DD HH:MM:SS` UTC text
 * with a `[from, to)` window and pick the right rating inside it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const BACKEND = resolve(import.meta.dirname, "../../backend");
const MIGRATIONS = [
  "0001_create_songs_table.sql",
  "0002_create_ratings_table.sql",
  "0003_expand_song_catalog.sql",
  "0004_add_album_credits.sql",
  "0005_vh1_top_100_catalog.sql",
];

const D1_RS = readFileSync(resolve(BACKEND, "src/store/d1.rs"), "utf8").replace(
  /\r\n/g,
  "\n"
);

/** Turns the pieces of a Rust string literal into text: `\"` and a `\`-newline continuation. */
function unescapeRust(literal: string): string {
  return literal
    .replace(/\\\n\s*/g, "")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

/**
 * The SQL of `const <name>: &str = ...;` in d1.rs, whether it is one string literal or a
 * `concat!` of literals and `song_detail_columns!()`.
 */
function rustSql(name: string): string {
  const start = D1_RS.indexOf(`const ${name}: &str =`);
  expect(start, `${name} is in d1.rs`).toBeGreaterThanOrEqual(0);
  const end = D1_RS.indexOf(";\n", start);
  const body = D1_RS.slice(start, end);
  const macro =
    /macro_rules! song_detail_columns \{\s*\(\) => \{\s*"([^"]*)"/.exec(D1_RS);
  expect(macro, "song_detail_columns! is in d1.rs").not.toBeNull();

  let sql = "";
  for (const token of body.matchAll(
    /song_detail_columns!\(\)|"((?:[^"\\]|\\[\s\S])*)"/g
  )) {
    sql += token[1] === undefined ? macro![1] : unescapeRust(token[1]);
  }
  return sql;
}

const LATEST_RATING_BETWEEN = rustSql("LATEST_RATING_BETWEEN_SQL");
const SAVE_RATING = rustSql("SAVE_RATING_SQL");

interface HistoryRow {
  rating_id: string;
  song_id: string;
  title: string;
  rating: number;
  note: string | null;
  timestamp: string;
}

function migrate(files: string[]): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const file of files) {
    db.exec(readFileSync(resolve(BACKEND, "migrations", file), "utf8"));
  }
  return db;
}

/** `save_rating` in d1.rs: the rating's id, song, stars, note and timestamp (null = now). */
function save(
  db: DatabaseSync,
  id: string,
  songId: string,
  rating: number,
  note: string | null,
  timestamp: string | null
) {
  db.prepare(SAVE_RATING).run(id, songId, rating, note, timestamp);
}

/** `get_latest_rating_between` in d1.rs. */
function latest(db: DatabaseSync, from: string, to: string) {
  return db.prepare(LATEST_RATING_BETWEEN).get(from, to) as unknown as
    HistoryRow | undefined;
}

// Toronto's 12 December 2026 is 05:00 UTC to 05:00 UTC the next day (EST).
const DEC_12 = ["2026-12-12 05:00:00", "2026-12-13 05:00:00"] as const;

describe("one song a day SQL on SQLite", () => {
  it("reads the statements out of d1.rs", () => {
    expect(LATEST_RATING_BETWEEN).toContain(
      "WHERE r.timestamp >= ?1 AND r.timestamp < ?2"
    );
    expect(LATEST_RATING_BETWEEN).toContain("LIMIT 1");
    expect(SAVE_RATING).toContain("COALESCE(?5, CURRENT_TIMESTAMP)");
    expect(SAVE_RATING).toContain(
      "ON CONFLICT(daily_selection_id) DO UPDATE SET rating=?3, note=?4"
    );
  });

  describe("on a fresh database (migrations 0001 to 0005)", () => {
    it("finds nothing on an empty database", () => {
      const db = migrate(MIGRATIONS);
      expect(latest(db, ...DEC_12)).toBeUndefined();
      db.close();
    });

    it("finds the rating made inside the window, with its song", () => {
      const db = migrate(MIGRATIONS);
      save(db, "r1", "1", 4, "first", "2026-12-12 15:00:00");

      const row = latest(db, ...DEC_12)!;
      expect(row.rating_id).toBe("r1");
      expect(row.song_id).toBe("1");
      expect(row.title).toBe("Rock Around the Clock");
      expect(row.rating).toBe(4);
      expect(row.note).toBe("first");
      expect(row.timestamp).toBe("2026-12-12 15:00:00");
      db.close();
    });

    it("includes the first second of the window and excludes the end", () => {
      const db = migrate(MIGRATIONS);
      save(db, "start", "1", 4, null, "2026-12-12 05:00:00");
      save(db, "end", "2", 4, null, "2026-12-13 05:00:00");

      expect(latest(db, ...DEC_12)!.rating_id).toBe("start");
      expect(
        latest(db, "2026-12-13 05:00:00", "2026-12-14 05:00:00")!.rating_id
      ).toBe("end");
      expect(
        latest(db, "2026-12-12 05:00:01", "2026-12-13 04:59:59")
      ).toBeUndefined();
      db.close();
    });

    it("counts 23:30 Toronto, already tomorrow in UTC, as the same day", () => {
      const db = migrate(MIGRATIONS);
      save(db, "late", "1", 4, null, "2026-12-13 04:30:00");

      expect(latest(db, ...DEC_12)!.rating_id).toBe("late");
      expect(
        latest(db, "2026-12-13 05:00:00", "2026-12-14 05:00:00")
      ).toBeUndefined();
      db.close();
    });

    it("takes the newest rating, and the higher song number among equal times", () => {
      const db = migrate(MIGRATIONS);
      save(db, "a", "2", 3, null, "2026-12-12 10:00:00");
      save(db, "b", "9", 3, null, "2026-12-12 10:00:00");
      save(db, "c", "10", 3, null, "2026-12-12 10:00:00");
      save(db, "old", "1", 3, null, "2026-12-11 23:00:00");

      // "10" beats "9" by number, though "9" sorts after "10" as text.
      expect(latest(db, ...DEC_12)!.song_id).toBe("10");
      save(db, "newer", "3", 3, null, "2026-12-12 10:00:01");
      expect(latest(db, ...DEC_12)!.song_id).toBe("3");
      db.close();
    });

    it("skips a rating whose song is not in the catalog", () => {
      const db = migrate(MIGRATIONS);
      save(db, "orphan", "ghost", 5, null, "2026-12-12 20:00:00");
      save(db, "real", "1", 4, null, "2026-12-12 10:00:00");

      expect(latest(db, ...DEC_12)!.rating_id).toBe("real");
      db.close();
    });

    it("stamps a rating saved without a time with the database clock, in the same format", () => {
      const db = migrate(MIGRATIONS);
      save(db, "now", "1", 4, null, null);

      const stored = db
        .prepare("SELECT timestamp FROM ratings WHERE id = 'now'")
        .get() as unknown as { timestamp: string };
      expect(stored.timestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      const day = stored.timestamp.slice(0, 10);
      expect(latest(db, `${day} 00:00:00`, `${day} 23:59:59`)!.rating_id).toBe(
        "now"
      );
      db.close();
    });

    it("keeps the first time and id when a song is rated again, so it stays the day it was heard", () => {
      const db = migrate(MIGRATIONS);
      save(db, "first", "1", 4, "first listen", "2026-12-12 15:00:00");

      // Later rating of the same song, a day on: rating and note change, nothing else.
      save(db, "second", "1", 2, null, "2026-12-13 20:00:00");

      const rows = db.prepare("SELECT * FROM ratings").all() as unknown as {
        id: string;
        rating: number;
        note: string | null;
        timestamp: string;
      }[];
      expect(rows).toEqual([
        {
          id: "first",
          daily_selection_id: "1",
          rating: 2,
          note: null,
          timestamp: "2026-12-12 15:00:00",
        },
      ]);
      expect(latest(db, ...DEC_12)!.rating).toBe(2);
      // It is not found on the day it was re-rated.
      expect(
        latest(db, "2026-12-13 05:00:00", "2026-12-14 05:00:00")
      ).toBeUndefined();
      db.close();
    });

    it("does not let a re-rating of an old song hide the song first heard today", () => {
      const db = migrate(MIGRATIONS);
      save(db, "r1", "1", 4, null, "2026-12-11 15:00:00");
      save(db, "r2", "2", 5, null, "2026-12-12 15:00:00");
      // Today, song 1 is rated again, later than song 2 was first rated.
      save(db, "r1b", "1", 1, "changed my mind", "2026-12-12 21:00:00");

      expect(latest(db, ...DEC_12)!.song_id).toBe("2");
      db.close();
    });
  });

  describe("on a database already at migration 0005 with ratings", () => {
    it("finds a rating made before this feature on the day it was made", () => {
      // Ratings made on the 87-song catalog, with the database's own timestamps, then
      // carried over by 0005 (no new migration is needed for the window query).
      const db = migrate(MIGRATIONS.slice(0, 4));
      const insert = db.prepare(
        "INSERT INTO ratings (id, daily_selection_id, rating, note, timestamp) VALUES (?, ?, ?, ?, ?)"
      );
      insert.run(
        "old-a",
        "6",
        5,
        "Rock Around the Clock",
        "2026-12-10 14:00:00"
      );
      insert.run("old-b", "4", 4, null, "2026-12-12 15:30:00");
      db.exec(
        readFileSync(resolve(BACKEND, "migrations", MIGRATIONS[4]), "utf8")
      );

      const today = latest(db, ...DEC_12)!;
      expect(today.rating_id).toBe("old-b");
      expect(today.timestamp).toBe("2026-12-12 15:30:00");
      expect(today.song_id).toBe("3");

      // Another day's rating is found in its own window only.
      expect(
        latest(db, "2026-12-10 05:00:00", "2026-12-11 05:00:00")!.rating_id
      ).toBe("old-a");

      // A new rating for the first unrated song can still be saved, with the same SQL.
      save(db, "new", "2", 3, null, "2026-12-13 15:00:00");
      expect(
        latest(db, "2026-12-13 05:00:00", "2026-12-14 05:00:00")!.rating_id
      ).toBe("new");
      db.close();
    });

    it("finds a rated song that 0005 parked after id 100", () => {
      const db = migrate(MIGRATIONS.slice(0, 4));
      db.prepare(
        "INSERT INTO ratings (id, daily_selection_id, rating, timestamp) VALUES ('p', '40', 3, '2026-12-12 12:00:00')"
      ).run();
      db.exec(
        readFileSync(resolve(BACKEND, "migrations", MIGRATIONS[4]), "utf8")
      );

      const row = latest(db, ...DEC_12)!;
      expect(row.rating_id).toBe("p");
      expect(Number(row.song_id)).toBeGreaterThan(100);
      db.close();
    });
  });
});
