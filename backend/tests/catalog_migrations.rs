//! Data integrity checks for the song catalog seeded by the SQL migrations.
//!
//! The migrations are plain SQL that no compiler checks, so a typo in an id, year, cover
//! URL or colour would only show up as a broken page. These tests read the migration
//! files at compile time and check the seed data row by row.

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
