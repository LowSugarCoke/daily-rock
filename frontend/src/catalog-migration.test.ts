// @vitest-environment node
/**
 * Runs the real D1 migrations 0001 to 0005 on an in-memory SQLite database (Node's built-in
 * `node:sqlite`, D1 is SQLite) and checks that migration 0005, which renumbers the catalog,
 * keeps every existing rating attached to the same song.
 *
 * The Rust test `backend/tests/catalog_migrations.rs` only reads the SQL as text. This one
 * executes it, which is the only way to catch a rating that ends up on the wrong song.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = resolve(import.meta.dirname, "../../backend/migrations");
const MIGRATIONS = [
  "0001_create_songs_table.sql",
  "0002_create_ratings_table.sql",
  "0003_expand_song_catalog.sql",
  "0004_add_album_credits.sql",
  "0005_vh1_top_100_catalog.sql",
];

/**
 * The query the app uses to pick today's song (`fetch_daily_selection` in
 * backend/src/store/d1.rs, without the column list): the first song nobody has rated yet,
 * by numeric id.
 */
const DAILY_SELECTION_SQL = `SELECT s.id, s.title, s.artist
  FROM songs s
  LEFT JOIN ratings r ON s.id = r.daily_selection_id
  WHERE r.id IS NULL
  ORDER BY CAST(s.id AS INTEGER) ASC LIMIT 1`;

/**
 * The only old songs whose title or artist is written differently on the VH1 list (the list
 * prints "(I Can't Get No) Satisfaction" and "Jimi Hendrix"). Keys and values are
 * "title | artist". Any other remapped song must match exactly.
 */
const RENAMED: Record<string, string> = {
  "Satisfaction | The Rolling Stones":
    "(I Can't Get No) Satisfaction | The Rolling Stones",
  "Purple Haze | The Jimi Hendrix Experience": "Purple Haze | Jimi Hendrix",
};

interface SongRow {
  id: string;
  title: string;
  artist: string;
}

interface RatingRow {
  id: string;
  daily_selection_id: string;
  rating: number;
  note: string | null;
  timestamp: string;
}

/** A database with the given migrations applied, in order. */
function migrate(files: string[]): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const file of files) {
    db.exec(readFileSync(resolve(MIGRATIONS_DIR, file), "utf8"));
  }
  return db;
}

function allSongs(db: DatabaseSync): SongRow[] {
  return db
    .prepare("SELECT id, title, artist FROM songs ORDER BY CAST(id AS INTEGER)")
    .all() as unknown as SongRow[];
}

function allRatings(db: DatabaseSync): RatingRow[] {
  return db
    .prepare(
      "SELECT id, daily_selection_id, rating, note, timestamp FROM ratings ORDER BY id"
    )
    .all() as unknown as RatingRow[];
}

function dailySelection(db: DatabaseSync): SongRow | undefined {
  return db.prepare(DAILY_SELECTION_SQL).get() as unknown as
    SongRow | undefined;
}

/** The note a test rating gets: NULL, plain, with quotes, and with Unicode. */
function noteFor(n: number): string | null {
  switch (n % 4) {
    case 0:
      return null;
    case 1:
      return `Note ${n}`;
    case 2:
      return `He said "it's ${n}" -- ''quoted'' \\ backslash; DROP TABLE songs;`;
    default:
      return `搖滾 ${n} \u00e9\u00e8 \u{1f3b8} \u2014 \u00fcber`;
  }
}

function timestampFor(n: number): string {
  return `2026-02-${String(1 + (n % 28)).padStart(2, "0")} ${String(n % 24).padStart(2, "0")}:${String(
    (n * 7) % 60
  ).padStart(2, "0")}:${String((n * 13) % 60).padStart(2, "0")}`;
}

describe("catalog migrations 0001 to 0005 on SQLite", () => {
  it("a fresh database ends with the 100 VH1 songs, ids 1 to 100, starting at Rock Around the Clock", () => {
    const db = migrate(MIGRATIONS);

    const songs = allSongs(db);
    expect(songs).toHaveLength(100);
    expect(songs.map((s) => s.id)).toEqual(
      Array.from({ length: 100 }, (_, i) => String(i + 1))
    );
    expect(allRatings(db)).toEqual([]);

    expect(dailySelection(db)).toEqual({
      id: "1",
      title: "Rock Around the Clock",
      artist: "Bill Haley & His Comets",
    });
    db.close();
  });

  describe("with ratings made on the old 87-song catalog", () => {
    function setUpOldCatalog(): { db: DatabaseSync; oldSongs: SongRow[] } {
      const db = migrate(MIGRATIONS.slice(0, 4));
      const oldSongs = allSongs(db);
      expect(oldSongs.map((s) => s.id)).toEqual(
        Array.from({ length: 87 }, (_, i) => String(i + 1))
      );
      return { db, oldSongs };
    }

    function insertRating(
      db: DatabaseSync,
      id: string,
      songId: string,
      rating: number,
      note: string | null,
      timestamp: string
    ) {
      db.prepare(
        "INSERT INTO ratings (id, daily_selection_id, rating, note, timestamp) VALUES (?, ?, ?, ?, ?)"
      ).run(id, songId, rating, note, timestamp);
    }

    it("keeps every rating on the same song, with the same rating, note and timestamp", () => {
      const { db, oldSongs } = setUpOldCatalog();
      const oldById = new Map(oldSongs.map((s) => [s.id, s]));
      for (let n = 1; n <= 87; n++) {
        insertRating(
          db,
          `rating-${n}`,
          String(n),
          (n % 5) + 1,
          noteFor(n),
          timestampFor(n)
        );
      }
      const before = new Map(allRatings(db).map((r) => [r.id, r]));
      expect(before.size).toBe(87);

      db.exec(readFileSync(resolve(MIGRATIONS_DIR, MIGRATIONS[4]), "utf8"));

      const after = allRatings(db);
      expect(after).toHaveLength(87);
      const songById = new Map(allSongs(db).map((s) => [s.id, s]));
      const parkedIds: string[] = [];
      let onList = 0;
      for (const r of after) {
        const old = before.get(r.id)!;
        const oldSong = oldById.get(old.daily_selection_id)!;

        // Nothing is left half-moved by the two-step remap.
        expect(r.daily_selection_id).not.toMatch(/^old:/);

        // Same rating, note and timestamp.
        expect(r.rating).toBe(old.rating);
        expect(r.note).toBe(old.note);
        expect(r.timestamp).toBe(old.timestamp);

        // Same song: it exists, and has the same title and artist (except the two renamed
        // entries above).
        const song = songById.get(r.daily_selection_id);
        expect(song, `rating ${r.id} points at a missing song`).toBeDefined();
        const oldName = `${oldSong.title} | ${oldSong.artist}`;
        expect(`${song!.title} | ${song!.artist}`).toBe(
          RENAMED[oldName] ?? oldName
        );

        if (Number(r.daily_selection_id) <= 100) {
          onList++;
        } else {
          // Rated songs that are not on the list are parked after id 100.
          expect(r.daily_selection_id).toBe(
            String(1000 + Number(old.daily_selection_id))
          );
          parkedIds.push(r.daily_selection_id);
        }
      }

      // 27 of the old songs are on the VH1 list; the other 60 are parked.
      expect(onList).toBe(27);
      expect(parkedIds).toHaveLength(60);
      expect(new Set(parkedIds).size).toBe(parkedIds.length);
      // Every rating still points at its own song.
      expect(new Set(after.map((r) => r.daily_selection_id)).size).toBe(87);

      // The catalog is the 100 VH1 songs plus the parked ones, and nothing else.
      const songs = allSongs(db);
      expect(songs).toHaveLength(100 + 60);
      expect(songs.slice(0, 100).map((s) => s.id)).toEqual(
        Array.from({ length: 100 }, (_, i) => String(i + 1))
      );
      expect(songs.slice(100).map((s) => s.id)).toEqual(
        [...parkedIds].sort((a, b) => Number(a) - Number(b))
      );

      // Today's song is the first VH1 song nobody has rated, never a parked one.
      const rated = new Set(after.map((r) => r.daily_selection_id));
      const firstUnrated = Array.from({ length: 100 }, (_, i) =>
        String(i + 1)
      ).find((id) => !rated.has(id));
      expect(dailySelection(db)?.id).toBe(firstUnrated);
      expect(Number(dailySelection(db)?.id)).toBeLessThanOrEqual(100);
      db.close();
    });

    it("moves a rating to the new id even when its new id is another old song's id", () => {
      // Old id '1' (Johnny B. Goode) becomes '10' and old id '10' becomes another song: a
      // one-step move could briefly give two ratings the same id or move one twice.
      const { db, oldSongs } = setUpOldCatalog();
      const old1 = oldSongs[0];
      const old10 = oldSongs[9];
      insertRating(db, "a", "1", 5, "first", "2026-03-01 10:00:00");
      insertRating(db, "b", "10", 2, null, "2026-03-02 11:00:00");

      db.exec(readFileSync(resolve(MIGRATIONS_DIR, MIGRATIONS[4]), "utf8"));

      const byId = new Map(allRatings(db).map((r) => [r.id, r]));
      const songById = new Map(allSongs(db).map((s) => [s.id, s]));
      expect(songById.get(byId.get("a")!.daily_selection_id)?.title).toBe(
        old1.title
      );
      expect(songById.get(byId.get("b")!.daily_selection_id)?.title).toBe(
        old10.title
      );
      expect(byId.get("a")!.daily_selection_id).not.toBe(
        byId.get("b")!.daily_selection_id
      );
      db.close();
    });

    it("leaves a rating whose song does not exist (an orphan) unchanged", () => {
      const { db, oldSongs } = setUpOldCatalog();
      const oldById = new Map(oldSongs.map((s) => [s.id, s]));
      insertRating(
        db,
        "orphan-numeric",
        "9999",
        4,
        "no such song",
        "2026-04-01 08:00:00"
      );
      insertRating(db, "orphan-text", "ghost", 1, null, "2026-04-02 09:00:00");
      insertRating(db, "real", "4", 3, noteFor(2), "2026-04-03 10:00:00");

      db.exec(readFileSync(resolve(MIGRATIONS_DIR, MIGRATIONS[4]), "utf8"));

      const byId = new Map(allRatings(db).map((r) => [r.id, r]));
      expect(byId.get("orphan-numeric")).toEqual({
        id: "orphan-numeric",
        daily_selection_id: "9999",
        rating: 4,
        note: "no such song",
        timestamp: "2026-04-01 08:00:00",
      });
      expect(byId.get("orphan-text")).toEqual({
        id: "orphan-text",
        daily_selection_id: "ghost",
        rating: 1,
        note: null,
        timestamp: "2026-04-02 09:00:00",
      });
      // The real rating around them is still remapped.
      const real = byId.get("real")!;
      const song = allSongs(db).find((s) => s.id === real.daily_selection_id);
      expect(song?.title).toBe(oldById.get("4")!.title);
      expect(
        allRatings(db).some((r) => r.daily_selection_id.startsWith("old:"))
      ).toBe(false);
      db.close();
    });
  });
});
