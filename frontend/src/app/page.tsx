"use client";

import { useState } from "react";
import Link from "next/link";
import styles from "./page.module.css";
import { submitRating } from "@/lib/daily-client";
import { useDailySelection } from "@/lib/use-daily-selection";
import { useHistory } from "@/lib/history-context";
import { useCoverTheme } from "@/lib/use-cover-theme";
import SongSpread from "@/components/SongSpread";
import { NoteCard, NoteInput, RatingScale } from "@/components/Diary";

export default function Home() {
  const { state, reload } = useDailySelection();
  const { refresh: refreshHistory } = useHistory();
  const { song, error } = state;
  const loading = state.status === "loading";

  // Rating and progression states
  const [rating, setRating] = useState<number | null>(null);
  const [note, setNote] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [saved, setSaved] = useState<boolean>(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useCoverTheme(song?.cover_color);

  const handleSubmitRating = async () => {
    if (!song) return;

    if (rating === null || rating < 1 || rating > 5) {
      setValidationError("Please select a rating of 1 to 5 stars.");
      return;
    }

    setSubmitting(true);
    setValidationError(null);

    try {
      await submitRating({ songId: song.id, rating, note });
      setSaved(true);
      setRating(null);
      setNote("");
      // Today's song is gone, so load the next one, and update the header streak.
      reload();
      void refreshHistory();
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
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

        {loading && !saved && (
          <div className={styles.statusBox}>
            <span className={styles.spinner} aria-hidden="true"></span>
            {"Loading today's selection..."}
          </div>
        )}

        {loading && saved && (
          <div className={`${styles.statusBox} ${styles.success}`}>
            <span>Success! Loading next selection...</span>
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

        {song && (
          <SongSpread
            song={song}
            stamp={`${stampDate} · Day ${Number(song.id)}`}
          >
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
          </SongSpread>
        )}
      </main>
    </div>
  );
}
