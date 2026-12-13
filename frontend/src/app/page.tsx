"use client";

import { useState } from "react";
import Link from "next/link";
import styles from "./page.module.css";
import { isAlreadyRatedToday, submitRating } from "@/lib/daily-client";
import { useDailySelection, type RatedToday } from "@/lib/use-daily-selection";
import { useHistory } from "@/lib/history-context";
import type { Song } from "@/lib/types";
import { useCoverTheme } from "@/lib/use-cover-theme";
import SongSpread from "@/components/SongSpread";
import {
  HandwrittenText,
  NoteCard,
  NoteInput,
  RatingScale,
} from "@/components/Diary";

// Today's song, rated: the rating and note left on it, and whether a song waits
// for tomorrow (said only once the API has told).
function RatedSection({ ratedToday }: { ratedToday: RatedToday }) {
  return (
    <section className={styles.doneSection}>
      <h3 className={styles.ratingTitle}>Your rating</h3>
      <RatingScale value={ratedToday.rating} />

      <h3 className={styles.ratingTitle}>Your notes</h3>
      <div className={styles.doneNote}>
        <NoteCard>
          <HandwrittenText empty={!ratedToday.note}>
            {ratedToday.note ?? "No notes today."}
          </HandwrittenText>
        </NoteCard>
      </div>

      {ratedToday.hasNextSong === true && (
        <p className={styles.unlockNote} role="status">
          Next song unlocks tomorrow.
        </p>
      )}
      {ratedToday.hasNextSong === false && (
        <p className={styles.unlockNote} role="status">
          {
            "That was the last song. New songs will show up here when they're added."
          }
        </p>
      )}
    </section>
  );
}

// The rating form for a song still waiting for its rating. It owns what is being
// typed, so a new song (the caller keys it by song id) always starts empty.
function RatingForm({
  song,
  onSaved,
  onAlreadyRated,
}: {
  song: Song;
  // The API accepted the rating.
  onSaved: (rating: number, note: string | null) => void;
  // The API said today's song was already rated (in another tab or on another
  // device), so this page is out of date.
  onAlreadyRated: () => void;
}) {
  const [rating, setRating] = useState<number | null>(null);
  const [note, setNote] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmitRating = async () => {
    if (rating === null || rating < 1 || rating > 5) {
      setValidationError("Please select a rating of 1 to 5 stars.");
      return;
    }

    setSubmitting(true);
    setValidationError(null);

    try {
      await submitRating({ songId: song.id, rating, note });
      setRating(null);
      setNote("");
      onSaved(rating, note.trim() || null);
    } catch (err) {
      if (isAlreadyRatedToday(err)) {
        // Nothing to show or keep: the page is about to switch to the rating
        // made elsewhere, so drop what was typed and say nothing.
        setRating(null);
        setNote("");
        setValidationError(null);
        onAlreadyRated();
      } else {
        setValidationError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.ratingSection}>
      <h3 className={styles.ratingTitle}>Rate this Song</h3>
      <RatingScale
        value={rating}
        onChange={(value) => {
          setRating(value);
          setValidationError(null);
        }}
        disabled={submitting}
      />

      <label className={styles.noteLabel} htmlFor="song-note">
        Notes
      </label>
      <NoteCard>
        <NoteInput
          id="song-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Add private notes about this song (optional)..."
          rows={4}
          disabled={submitting}
          maxLength={1024}
        />
        <span className={styles.noteCount}>{note.length} / 1024</span>
      </NoteCard>

      {validationError && (
        <p className={styles.validationError} role="alert">
          {validationError}
        </p>
      )}

      <button
        type="button"
        className={styles.submitButton}
        onClick={handleSubmitRating}
        disabled={submitting}
      >
        {submitting ? "Saving..." : "Save to diary →"}
      </button>
    </section>
  );
}

export default function Home() {
  const { state, refresh, markRated } = useDailySelection();
  const { refresh: refreshHistory } = useHistory();
  const { song, ratedToday, error } = state;
  const loading = state.status === "loading";

  useCoverTheme(song?.cover_color);

  // One song unlocks per day, so the song stays on the page, now rated, until
  // tomorrow. Show that at once, let the API confirm it (and say whether a
  // song waits for tomorrow), and update the header streak.
  const handleSaved = (rating: number, note: string | null) => {
    markRated(rating, note);
    refresh();
    void refreshHistory();
  };

  const stampDate = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <p className={styles.heroRow}>
          <span className={styles.eyebrow}>Today&apos;s Selection</span>
        </p>

        {loading && (
          <div className={styles.statusBox}>
            <span className={styles.spinner} aria-hidden="true"></span>
            {"Loading today's selection..."}
          </div>
        )}

        {error && (
          <div className={`${styles.statusBox} ${styles.error}`}>
            <div className={styles.errorContent}>
              <h2 className={styles.errorTitle}>
                {"Failed to load today's selection"}
              </h2>
              <p className={styles.errorMessage}>{error}</p>
            </div>
          </div>
        )}

        {state.status === "caught-up" && (
          <div className={styles.caughtUp}>
            <h2 className={styles.caughtUpTitle}>All caught up</h2>
            <p className={styles.caughtUpMessage}>
              {
                "You've rated every song so far. New songs will show up here when they're added."
              }
            </p>
            <Link href="/history" className={styles.caughtUpLink}>
              Look back through your history &rarr;
            </Link>
          </div>
        )}

        {/* One spread for the song, rated or not: saving a rating swaps only its
            children, so the player keeps playing and the cover stays put. */}
        {song && (
          <SongSpread
            song={song}
            stamp={`${stampDate} · Day ${Number(song.id)}`}
          >
            {ratedToday ? (
              <RatedSection ratedToday={ratedToday} />
            ) : (
              <RatingForm
                key={song.id}
                song={song}
                onSaved={handleSaved}
                onAlreadyRated={refresh}
              />
            )}
          </SongSpread>
        )}
      </main>
    </div>
  );
}
