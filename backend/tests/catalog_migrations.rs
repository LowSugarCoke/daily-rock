//! Data integrity checks for the song catalog seeded by the SQL migrations.
//!
//! The migrations are plain SQL that no compiler checks, so a typo in an id, year, cover
//! URL or colour would only show up as a broken page. These tests read the migration
//! files at compile time and check the seed data row by row. Migration 0005 replaces the\n//! catalog with VH1's 100 greatest songs; its tests are at the end of the file.

use std::collections::{BTreeMap, BTreeSet};

const SONG_MIGRATIONS: [(&str, &str); 2] = [
    (
        "0001_create_songs_table.sql",
        include_str!("../migrations/0001_create_songs_table.sql"),
    ),
    (
        "0003_expand_song_catalog.sql",
        include_str!("../migrations/0003_expand_song_catalog.sql"),
    ),
];
const CREDITS_MIGRATION: &str = include_str!("../migrations/0004_add_album_credits.sql");

const FIRST_YEAR: u16 = 1950;
const LAST_YEAR: u16 = 2015;

/// The album credits one `UPDATE` in 0004 gives a song.
#[derive(Debug)]
struct Credits {
    album: String,
    year: u16,
    cover_url: String,
    cover_color: String,
}

/// Reads one `'...'` SQL string literal from the start of `input`, where `''` stands for a
/// quote. Returns the text and the rest of `input` after the closing quote.
fn read_literal(input: &str) -> Result<(String, &str), String> {
    let body = input
        .strip_prefix('\'')
        .ok_or_else(|| format!("expected a quoted string at `{}`", preview(input)))?;
    let mut text = String::new();
    let mut chars = body.char_indices().peekable();
    while let Some((index, c)) = chars.next() {
        if c != '\'' {
            text.push(c);
        } else if matches!(chars.peek(), Some((_, '\''))) {
            text.push('\'');
            chars.next();
        } else {
            return Ok((text, &body[index + 1..]));
        }
    }
    Err(format!("unterminated string at `{}`", preview(input)))
}

fn preview(input: &str) -> String {
    input.chars().take(40).collect()
}

/// Removes `prefix` from the start of `input`, or explains what was expected.
fn expect<'a>(input: &'a str, prefix: &str) -> Result<&'a str, String> {
    input
        .strip_prefix(prefix)
        .ok_or_else(|| format!("expected `{prefix}` at `{}`", preview(input)))
}

/// The ids of the songs a migration inserts: the first value of each `('id', ...` row.
fn inserted_song_ids(sql: &str) -> Result<Vec<String>, String> {
    let mut ids = Vec::new();
    for line in sql.lines().filter(|line| line.starts_with("('")) {
        let (id, _) = read_literal(&line[1..])?;
        ids.push(id);
    }
    Ok(ids)
}

/// Parses every `UPDATE songs SET album = ..., year = ..., cover_url = ..., cover_color = ...
/// WHERE id = ...;` line of the credits migration into `(song id, credits)` pairs, in file order.
/// A line of any other shape is an error, so a malformed `UPDATE` cannot slip past the checks.
fn credit_updates(sql: &str) -> Result<Vec<(String, Credits)>, String> {
    let mut updates = Vec::new();
    for line in sql.lines().filter(|line| line.starts_with("UPDATE")) {
        let rest = expect(line, "UPDATE songs SET album = ")?;
        let (album, rest) = read_literal(rest)?;
        let rest = expect(rest, ", year = ")?;
        let year_len = rest.find(',').ok_or("missing `,` after year")?;
        let year = rest[..year_len]
            .parse::<u16>()
            .map_err(|_| format!("year `{}` is not a number", &rest[..year_len]))?;
        let rest = expect(&rest[year_len..], ", cover_url = ")?;
        let (cover_url, rest) = read_literal(rest)?;
        let rest = expect(rest, ", cover_color = ")?;
        let (cover_color, rest) = read_literal(rest)?;
        let rest = expect(rest, " WHERE id = ")?;
        let (id, rest) = read_literal(rest)?;
        expect(rest, ";")?;
        updates.push((
            id,
            Credits {
                album,
                year,
                cover_url,
                cover_color,
            },
        ));
    }
    Ok(updates)
}

/// Whether `url` is an `https://` URL on `mzstatic.com` (the iTunes cover art host).
fn is_mzstatic_https_url(url: &str) -> bool {
    url.strip_prefix("https://")
        .and_then(|rest| rest.split('/').next())
        .is_some_and(|host| host.ends_with(".mzstatic.com"))
}

/// Whether `color` is `#` followed by exactly six hex digits.
fn is_hex_color(color: &str) -> bool {
    color
        .strip_prefix('#')
        .is_some_and(|digits| digits.len() == 6 && digits.chars().all(|c| c.is_ascii_hexdigit()))
}

fn all_song_ids() -> Vec<String> {
    let mut ids = Vec::new();
    for (name, sql) in SONG_MIGRATIONS {
        let inserted = inserted_song_ids(sql).unwrap_or_else(|e| panic!("{name}: {e}"));
        assert!(!inserted.is_empty(), "{name} inserts no songs");
        ids.extend(inserted);
    }
    ids
}

#[test]
fn test_song_ids_are_unique_across_the_seed_migrations() {
    let mut seen = BTreeSet::new();
    for id in all_song_ids() {
        assert!(
            seen.insert(id.clone()),
            "song id '{id}' is inserted more than once in migrations 0001 and 0003"
        );
    }
}

#[test]
fn test_every_song_has_exactly_one_credits_update() {
    let song_ids: BTreeSet<String> = all_song_ids().into_iter().collect();
    let updates = credit_updates(CREDITS_MIGRATION).unwrap_or_else(|e| panic!("0004: {e}"));

    let mut counts: BTreeMap<&str, usize> = BTreeMap::new();
    for (id, _) in &updates {
        *counts.entry(id.as_str()).or_default() += 1;
    }

    for (id, count) in &counts {
        assert!(
            song_ids.contains(*id),
            "0004 updates song id '{id}', which no migration inserts"
        );
        assert_eq!(*count, 1, "0004 has {count} UPDATEs for song id '{id}'");
    }
    for id in &song_ids {
        assert!(
            counts.contains_key(id.as_str()),
            "0004 has no UPDATE for song id '{id}'"
        );
    }
}

#[test]
fn test_every_credits_update_has_valid_values() {
    let updates = credit_updates(CREDITS_MIGRATION).unwrap_or_else(|e| panic!("0004: {e}"));
    assert!(!updates.is_empty(), "0004 has no UPDATE statements");

    for (id, credits) in &updates {
        assert!(
            !credits.album.trim().is_empty(),
            "song id '{id}' has an empty album"
        );
        assert!(
            (FIRST_YEAR..=LAST_YEAR).contains(&credits.year),
            "song id '{id}' has year {}, expected {FIRST_YEAR} to {LAST_YEAR}",
            credits.year
        );
        assert!(
            is_mzstatic_https_url(&credits.cover_url),
            "song id '{id}' has cover_url '{}', expected an https:// URL on *.mzstatic.com",
            credits.cover_url
        );
        assert!(
            is_hex_color(&credits.cover_color),
            "song id '{id}' has cover_color '{}', expected # and six hex digits",
            credits.cover_color
        );
    }
}

#[test]
fn test_every_statement_in_the_credits_migration_is_understood() {
    // Each non-comment statement is a column added by ALTER or a parsed UPDATE, so no row
    // can sit outside the checks above.
    let statements = CREDITS_MIGRATION
        .lines()
        .filter(|line| !line.trim().is_empty() && !line.starts_with("--"))
        .count();
    let alters = CREDITS_MIGRATION
        .lines()
        .filter(|line| line.starts_with("ALTER TABLE songs ADD COLUMN "))
        .count();
    let updates = credit_updates(CREDITS_MIGRATION).unwrap().len();
    assert_eq!(
        statements,
        alters + updates,
        "0004 has a line that is neither a comment, an ALTER nor a credits UPDATE"
    );
}

#[test]
fn test_literal_reader_handles_escaped_quotes() {
    let (text, rest) = read_literal("'That''s What I''m Not', year = 1").unwrap();
    assert_eq!(text, "That's What I'm Not");
    assert_eq!(rest, ", year = 1");
}

#[test]
fn test_validators_reject_bad_values() {
    assert!(is_mzstatic_https_url(
        "https://is1-ssl.mzstatic.com/image/a.jpg"
    ));
    assert!(!is_mzstatic_https_url(
        "http://is1-ssl.mzstatic.com/image/a.jpg"
    ));
    assert!(!is_mzstatic_https_url("https://example.com/a.jpg"));
    assert!(!is_mzstatic_https_url(
        "https://evil.com/.mzstatic.com/a.jpg"
    ));
    assert!(is_hex_color("#eDa273"));
    assert!(!is_hex_color("#eda27"));
    assert!(!is_hex_color("eda273"));
    assert!(!is_hex_color("#eda27g"));
}

// ---------------------------------------------------------------------------------------
// Migration 0005: the catalog is VH1's "100 Greatest Rock & Roll Songs" (2000), in
// chronological order (docs/adr/0008-vh1-100-greatest-catalog.md). After 0005 the catalog is
// exactly the rows it inserts, so these tests are about the final catalog.
// ---------------------------------------------------------------------------------------

const VH1_MIGRATION: &str = include_str!("../migrations/0005_vh1_top_100_catalog.sql");
const VH1_LIST: &str = include_str!("../../docs/catalog/vh1-100.md");

const VH1_LAST_YEAR: u16 = 2000;

/// One song row of the `INSERT INTO songs` statement in 0005.
#[derive(Debug)]
struct Vh1Song {
    id: String,
    title: String,
    artist: String,
    era: String,
    genre_tags: String,
    youtube_id: String,
    album: String,
    year: u16,
    cover_url: String,
    cover_color: String,
}

/// Parses every `('id', 'title', 'artist', 'era', 'tags', 'youtube_id', 'album', year,
/// 'cover_url', '#colour')` row that starts at the beginning of a line (the indented rows of the
/// `song_remap` insert are not songs). A malformed row is an error.
fn vh1_songs(sql: &str) -> Result<Vec<Vh1Song>, String> {
    let mut songs = Vec::new();
    for line in sql.lines().filter(|line| line.starts_with("('")) {
        let (id, rest) = read_literal(&line[1..])?;
        let (title, rest) = read_literal(expect(rest, ", ")?)?;
        let (artist, rest) = read_literal(expect(rest, ", ")?)?;
        let (era, rest) = read_literal(expect(rest, ", ")?)?;
        let (genre_tags, rest) = read_literal(expect(rest, ", ")?)?;
        let (youtube_id, rest) = read_literal(expect(rest, ", ")?)?;
        let (album, rest) = read_literal(expect(rest, ", ")?)?;
        let rest = expect(rest, ", ")?;
        let year_len = rest.find(',').ok_or("missing `,` after year")?;
        let year = rest[..year_len]
            .parse::<u16>()
            .map_err(|_| format!("year `{}` is not a number", &rest[..year_len]))?;
        let (cover_url, rest) = read_literal(expect(&rest[year_len..], ", ")?)?;
        let (cover_color, rest) = read_literal(expect(rest, ", ")?)?;
        let rest = expect(rest, ")")?;
        if rest != "," && rest != ";" {
            return Err(format!("unexpected `{rest}` after the row of song '{id}'"));
        }
        songs.push(Vh1Song {
            id,
            title,
            artist,
            era,
            genre_tags,
            youtube_id,
            album,
            year,
            cover_url,
            cover_color,
        });
    }
    Ok(songs)
}

/// The `(old id, new id)` pairs of the `song_remap` insert in 0005.
fn vh1_remap(sql: &str) -> Result<Vec<(String, String)>, String> {
    let mut pairs = Vec::new();
    for line in sql.lines().filter(|line| line.starts_with("  ('")) {
        let (old, rest) = read_literal(&line.trim_start()[1..])?;
        let (new, rest) = read_literal(expect(rest, ", ")?)?;
        let rest = expect(rest, ")")?;
        if rest != "," && rest != ";" {
            return Err(format!("unexpected `{rest}` after the remap of '{old}'"));
        }
        pairs.push((old, new));
    }
    Ok(pairs)
}

/// One `| rank | title | artist |` row of docs/catalog/vh1-100.md. Cells may be padded (the
/// formatter aligns tables); the header and separator rows have no numeric rank and are skipped.
fn vh1_list(markdown: &str) -> Result<Vec<(u16, String, String)>, String> {
    let mut rows = Vec::new();
    for line in markdown.lines() {
        let Some(inner) = line
            .trim()
            .strip_prefix('|')
            .and_then(|rest| rest.strip_suffix('|'))
        else {
            continue;
        };
        let cells: Vec<&str> = inner.split('|').map(str::trim).collect();
        let Some(rank) = cells.first().and_then(|cell| cell.parse::<u16>().ok()) else {
            continue;
        };
        let [_, title, artist] = cells[..] else {
            return Err(format!("expected 3 cells in `{line}`"));
        };
        rows.push((rank, title.to_string(), artist.to_string()));
    }
    Ok(rows)
}

/// A title or artist as compared when matching old and new songs: letters and digits only,
/// lower case, without `(...)` parts and a leading "the".
fn normalized(text: &str) -> String {
    let mut depth = 0;
    let mut kept = String::new();
    for c in text.chars() {
        match c {
            '(' => depth += 1,
            ')' if depth > 0 => depth -= 1,
            c if depth == 0 && c.is_alphanumeric() => kept.extend(c.to_lowercase()),
            _ => {}
        }
    }
    kept.strip_prefix("the").map(str::to_string).unwrap_or(kept)
}

/// Whether two title and artist pairs are the same song: the same normalized title, and one
/// normalized artist contains the other ("The Jimi Hendrix Experience" is "Jimi Hendrix").
fn same_song(title_a: &str, artist_a: &str, title_b: &str, artist_b: &str) -> bool {
    let (artist_a, artist_b) = (normalized(artist_a), normalized(artist_b));
    normalized(title_a) == normalized(title_b)
        && (artist_a.contains(&artist_b) || artist_b.contains(&artist_a))
}

/// `(id, title, artist)` of the songs the old catalog (0001 and 0003) inserted.
fn old_songs() -> Vec<(String, String, String)> {
    let mut songs = Vec::new();
    for (name, sql) in SONG_MIGRATIONS {
        for line in sql.lines().filter(|line| line.starts_with("('")) {
            let parsed = (|| -> Result<_, String> {
                let (id, rest) = read_literal(&line[1..])?;
                let (title, rest) = read_literal(expect(rest, ", ")?)?;
                let (artist, _) = read_literal(expect(rest, ", ")?)?;
                Ok((id, title, artist))
            })();
            songs.push(parsed.unwrap_or_else(|e| panic!("{name}: {e}")));
        }
    }
    songs
}

fn catalog() -> Vec<Vh1Song> {
    vh1_songs(VH1_MIGRATION).unwrap_or_else(|e| panic!("0005: {e}"))
}

fn list() -> Vec<(u16, String, String)> {
    vh1_list(VH1_LIST).unwrap_or_else(|e| panic!("vh1-100.md: {e}"))
}

#[test]
fn test_vh1_catalog_has_exactly_100_songs_with_ids_1_to_100_in_order() {
    let ids: Vec<String> = catalog().into_iter().map(|song| song.id).collect();
    let expected: Vec<String> = (1..=100).map(|n| n.to_string()).collect();
    assert_eq!(ids, expected, "0005 must insert ids '1' to '100', in order");
}

#[test]
fn test_vh1_catalog_matches_the_documented_vh1_list() {
    let list = list();
    let ranks: Vec<u16> = list.iter().map(|(rank, _, _)| *rank).collect();
    assert_eq!(
        ranks,
        (1..=100).collect::<Vec<u16>>(),
        "the list must have ranks 1 to 100"
    );

    let from_list: BTreeSet<(String, String)> = list
        .iter()
        .map(|(_, title, artist)| (title.clone(), artist.clone()))
        .collect();
    assert_eq!(from_list.len(), 100, "the list repeats a title and artist");

    let from_migration: BTreeSet<(String, String)> = catalog()
        .into_iter()
        .map(|song| (song.title, song.artist))
        .collect();
    assert_eq!(from_migration.len(), 100, "0005 repeats a title and artist");
    for (title, artist) in &from_list {
        assert!(
            from_migration.contains(&(title.clone(), artist.clone())),
            "VH1 list song '{title}' by {artist} is missing from 0005"
        );
    }
    for (title, artist) in &from_migration {
        assert!(
            from_list.contains(&(title.clone(), artist.clone())),
            "0005 song '{title}' by {artist} is not on the VH1 list"
        );
    }
}

#[test]
fn test_vh1_catalog_is_chronological_with_ties_in_vh1_rank_order() {
    let rank_of: BTreeMap<(String, String), u16> = list()
        .into_iter()
        .map(|(rank, title, artist)| ((title, artist), rank))
        .collect();
    let songs = catalog();
    for pair in songs.windows(2) {
        let (before, after) = (&pair[0], &pair[1]);
        assert!(
            before.year <= after.year,
            "song id '{}' ({}, {}) comes before id '{}' ({}, {}): years must not decrease",
            before.id,
            before.title,
            before.year,
            after.id,
            after.title,
            after.year
        );
        if before.year == after.year {
            let rank_before = rank_of[&(before.title.clone(), before.artist.clone())];
            let rank_after = rank_of[&(after.title.clone(), after.artist.clone())];
            assert!(
                rank_before < rank_after,
                "'{}' (VH1 #{rank_before}) and '{}' (VH1 #{rank_after}) are both from {}: \
                 ties go in VH1 rank order",
                before.title,
                after.title,
                before.year
            );
        }
    }
}

#[test]
fn test_vh1_songs_have_valid_values() {
    let mut youtube_ids = BTreeSet::new();
    for song in catalog() {
        let id = &song.id;
        assert!(
            !song.title.trim().is_empty() && !song.artist.trim().is_empty(),
            "song id '{id}' has an empty title or artist"
        );
        assert!(
            !song.album.trim().is_empty(),
            "song id '{id}' has an empty album"
        );
        assert!(
            (FIRST_YEAR..=VH1_LAST_YEAR).contains(&song.year),
            "song id '{id}' has year {}, expected {FIRST_YEAR} to {VH1_LAST_YEAR}",
            song.year
        );
        assert_eq!(
            song.era,
            format!("{}s", song.year / 10 * 10),
            "song id '{id}' has era '{}' but year {}",
            song.era,
            song.year
        );
        assert!(
            is_mzstatic_https_url(&song.cover_url),
            "song id '{id}' has cover_url '{}', expected an https:// URL on *.mzstatic.com",
            song.cover_url
        );
        assert!(
            is_hex_color(&song.cover_color),
            "song id '{id}' has cover_color '{}', expected # and six hex digits",
            song.cover_color
        );
        assert!(
            song.youtube_id.len() == 11
                && song
                    .youtube_id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
            "song id '{id}' has youtube_id '{}', expected 11 characters of [A-Za-z0-9_-]",
            song.youtube_id
        );
        assert!(
            youtube_ids.insert(song.youtube_id.clone()),
            "song id '{id}' reuses youtube_id '{}'",
            song.youtube_id
        );
        let tags = song
            .genre_tags
            .strip_prefix("[\"")
            .and_then(|tags| tags.strip_suffix("\"]"))
            .unwrap_or_else(|| panic!("song id '{id}' has genre_tags '{}'", song.genre_tags));
        let tag_count = tags.split("\", \"").count();
        assert!(
            (1..=3).contains(&tag_count) && !tags.contains("\"\""),
            "song id '{id}' has {tag_count} genre tags, expected 1 to 3"
        );
    }
}

#[test]
fn test_vh1_remap_keeps_ratings_on_the_same_song() {
    let new_songs = catalog();
    let new_by_id: BTreeMap<&str, &Vh1Song> = new_songs
        .iter()
        .map(|song| (song.id.as_str(), song))
        .collect();
    let old = old_songs();
    let remap = vh1_remap(VH1_MIGRATION).unwrap_or_else(|e| panic!("0005: {e}"));

    let mut old_ids = BTreeSet::new();
    let mut new_ids = BTreeSet::new();
    for (old_id, new_id) in &remap {
        assert!(
            old_ids.insert(old_id),
            "old id '{old_id}' is remapped twice"
        );
        assert!(
            new_ids.insert(new_id),
            "new id '{new_id}' is remapped twice"
        );
        let (_, old_title, old_artist) = old
            .iter()
            .find(|(id, _, _)| id == old_id)
            .unwrap_or_else(|| panic!("remap old id '{old_id}' is not an old song"));
        let new = new_by_id
            .get(new_id.as_str())
            .unwrap_or_else(|| panic!("remap new id '{new_id}' is not a new song"));
        assert!(
            same_song(old_title, old_artist, &new.title, &new.artist),
            "old song '{old_id}' ({old_title}) is remapped to a different song: \
             '{new_id}' ({})",
            new.title
        );
    }

    // No match is missed: every old song that is also on the VH1 list is in the remap.
    for (old_id, old_title, old_artist) in &old {
        let on_the_list = new_songs
            .iter()
            .any(|new| same_song(old_title, old_artist, &new.title, &new.artist));
        assert_eq!(
            on_the_list,
            old_ids.contains(old_id),
            "old song '{old_id}' ({old_title}): on the VH1 list = {on_the_list}, remapped = {}",
            old_ids.contains(old_id)
        );
    }
    assert!(!remap.is_empty(), "0005 remaps no songs");
}

#[test]
fn test_vh1_migration_moves_ratings_in_two_steps() {
    // `ratings.daily_selection_id` is UNIQUE: moving ratings straight to their new ids could
    // briefly collide, so 0005 parks them behind a prefix first.
    let prefix = VH1_MIGRATION
        .find("UPDATE ratings SET daily_selection_id = 'old:' || daily_selection_id;")
        .expect("0005 does not prefix the rating ids first");
    let finish = VH1_MIGRATION
        .find("SET daily_selection_id = (SELECT new_id FROM song_remap")
        .expect("0005 does not move the ratings to their new ids");
    assert!(
        prefix < finish,
        "0005 must prefix the rating ids before moving them"
    );
    assert!(
        VH1_MIGRATION.contains("DROP TABLE song_remap;"),
        "0005 must drop its temporary song_remap table"
    );
}
