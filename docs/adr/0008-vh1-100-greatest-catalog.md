# 0008: The Catalog Is VH1's "100 Greatest Rock & Roll Songs" (2000), in Chronological Order

## Status

Accepted (2026-12-12). Chosen by the owner.

## Context

The catalog was an 87-song list written by hand (migrations 0001 and 0003): classic rock first, then punk, alternative and the 2000s, in an order picked by the author. It had no outside source to point at, and the owner wanted a listening plan with a clear provenance: "systematically listening to rock music, one song a day" (CONTEXT.md).

## Decision

- **The catalog is VH1's "100 Greatest Rock & Roll Songs"** (700-voter poll, aired January 2000). The ranking, its source and the one spelling we normalised are in `docs/catalog/vh1-100.md`; `backend/tests/catalog_migrations.rs` checks the migration against that file.
- **It is played in chronological order of release**, oldest recording first (1954 Rock Around the Clock) to newest (1991 Smells Like Teen Spirit). Ties within a year go in VH1 rank order. This is a listening history of how rock and roll developed, not a countdown from number 100 or from number 1. Migration 0005 gives the songs ids `'1'` to `'100'` in that order; the daily selection is still "the first unrated song by `CAST(id AS INTEGER)`", so no query changed.
- **The list is taken as voted, including soul, R&B, pop and folk entries** (Aretha Franklin, Marvin Gaye, Stevie Wonder, Otis Redding, James Brown, Ben E. King, the Temptations, Al Green, Patsy Cline, Carpenters, Michael Jackson, Bob Marley and others). We do not filter it down to guitar rock; the owner chose the list, not a genre.
- **A song's year is the first release of the recording** (single or album, whichever came first), so the order matches when listeners could first hear it. Where the VH1 entry is a famous cover or a re-recording, the entry's own recording is used: the Beatles' "Twist and Shout" (1963), James Brown's May 1965 "I Got You (I Feel Good)", Jimi Hendrix's "All Along the Watchtower" (1968).
- **Existing ratings are kept.** Migration 0005 moves each rating to the new id of the same song, matched by title and artist, in two steps through a prefix because `ratings.daily_selection_id` is `UNIQUE`. There are no foreign keys. A rated song that is not on the VH1 list is kept at id `1000 + its old id`, after the 100, so it stays in History and is never picked as unrated. Unrated songs that are not on the list are dropped. Production had no ratings when this was decided.

## Alternatives considered

- **Keep the hand-made list and add the VH1 songs to it:** a catalog of about 150 songs, mixed order and no single provenance. Rejected: the point is a list the owner can name.
- **VH1 rank order (1 to 100 or 100 to 1):** puts 1965 next to 1991 next to 1957. Rejected for the chronological story.
- **Filter the list to "rock" only:** would need a judgment call on every soul entry and would leave a catalog that is no longer VH1's list. Rejected.

## Consequences

- Day 1 is "Rock Around the Clock" and day 100 is "Smells Like Teen Spirit". After day 100 Today shows "All caught up" (the catalog can still grow: add new songs with ids above the parked ones, or renumber in a new migration).
- **Parked songs stay in the catalog after id 100.** A rated song that is not on the list is kept at id `1000 + its old id`, so `/api/catalog` and `/api/progress` still count it (in its era's total) even though it is never picked as the day's song. In practice there are none: production had 0 ratings when migration 0005 was written, and the two ratings in the local database are both on the list. The behaviour only matters for a database that already holds ratings of off-list songs.
- The old catalog's songs that were not on the list (for example Black Sabbath, Radiohead, the Ramones and every 2000s song) are gone from the catalog.
- Genre tags now include soul and R&B vocabulary (`Soul`, `R&B`, `Funk`, `Folk`, `Country`, `Pop`, `Disco`, `Reggae`, `Baroque Pop`, `Surf Rock`, `Latin Rock`, `Reggae Rock`) next to the rock tags.
- Several entries use a compilation or a later album for their cover because the original single was never on an album the Apple Music catalog lists (for example the Beatles' "Hey Jude" and "She Loves You" on _Past Masters_). Year always follows the recording, not the cover's album.
