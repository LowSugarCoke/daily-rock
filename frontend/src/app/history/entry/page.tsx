"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import styles from "./page.module.css";
import type { HistoryItem } from "@/lib/types";
import { useHistory, useRefreshOnMount } from "@/lib/history-context";
import { formatDayMonth } from "@/lib/history-stats";
import { useCoverTheme } from "@/lib/use-cover-theme";
import SongSpread from "@/components/SongSpread";
import { HandwrittenText, NoteCard, RatingScale } from "@/components/Diary";

// One past entry from the listening history: the song to play again, plus
// the rating and note you left that day.
export default function HistoryEntryPage() {
  const { ratingId } = useParams<{ ratingId: string }>();
  const { items, loading, error } = useHistory();
  useRefreshOnMount();

  const item = items.find((i) => i.rating_id === ratingId) ?? null;
  const missing = !loading && !error && !item;
  useCoverTheme(item?.cover_color);

  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <Link href="/history" className={styles.back}>
          &larr; Back to History
        </Link>

        {loading && <p className={styles.status}>Loading this entry...</p>}
        {error && (
          <p className={styles.status} role="alert">
            Failed to load this entry: {error}
          </p>
        )}
        {missing && (
          <p className={styles.missing}>
            This song isn&apos;t in your history.
          </p>
        )}

        {item && (
          <SongSpread song={item} stamp={stampFor(item)}>
            <section className={styles.entry}>
              <h3 className={styles.label}>Your rating</h3>
              <RatingScale value={item.rating} />

              <h3 className={styles.label}>Your notes</h3>
              <NoteCard>
                <HandwrittenText empty={!item.note}>
                  {item.note ?? "No notes that day."}
                </HandwrittenText>
              </NoteCard>
            </section>
          </SongSpread>
        )}
      </main>
    </div>
  );
}

function stampFor(item: HistoryItem): string {
  const { day, month } = formatDayMonth(item.timestamp);
  return `${month} ${Number(day)} · Day ${Number(item.song_id)}`;
}
