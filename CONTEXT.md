# Daily Rock

Systematically listening to rock music, one song a day. Tracking history, ratings, and classic rock evolution.

## Language

**Song**:
A specific musical track of the rock genre, characterized by its title, artist, album, release year, and genre details.
_Avoid_: Track, record, music piece

**Catalog**:
The fixed list of 100 songs the app plays through: VH1's "100 Greatest Rock & Roll Songs" (2000), in chronological order of release (ties in VH1 rank order). It includes soul and R&B entries as voted. See `docs/catalog/vh1-100.md` and ADR 0008.
_Avoid_: Playlist, song list, library

**Daily Selection**:
The one song assigned to the current calendar day (America/Toronto, midnight to midnight) for listening and rating. It is the first song in the Catalog that has not been rated yet, until it is rated; then it stays the day's selection, shown as rated, until the next Toronto midnight, when the next unrated song unlocks. A missed day is not made up: after a gap there is still just one new song. See ADR 0009.
_Avoid_: Today's song, featured song, daily pick

**Rating**:
An evaluation score and optional text review submitted by a user for a daily selection.
_Avoid_: Score, evaluation, review

**Listening History**:
The chronological list of past daily selections and their associated ratings.
_Avoid_: History list, tracking log, timeline
