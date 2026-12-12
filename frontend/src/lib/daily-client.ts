import { useCallback, useEffect, useState } from "react";
import type { Song } from "./types";

// GET /api/daily_selection: the next unrated song. The API answers 404 once
// every song in the catalog has been rated; that is "all caught up", not an
// error, so it resolves to null.
export async function fetchDailySelection(): Promise<Song | null> {
  const res = await fetch("/api/daily_selection");
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HTTP error! status: ${res.status}`);
  }
  return res.json();
}

// The API's error body is JSON (usually a plain string) or text.
async function errorMessage(response: Response): Promise<string> {
  const source =
    typeof response.clone === "function" ? response.clone() : response;
  const body =
    (await source.json().catch(() => null)) ||
    (await response.text().catch(() => null));
  if (typeof body === "string") return body || response.statusText;
  return body ? JSON.stringify(body) : response.statusText;
}

// POST /api/ratings. Rejects with the API's own message when it refuses.
export async function submitRating(input: {
  songId: string;
  rating: number;
  note: string;
}): Promise<void> {
  const response = await fetch("/api/ratings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      daily_selection_id: input.songId,
      rating: input.rating,
      note: input.note.trim() || null,
    }),
  });
  if (!response.ok) {
    throw new Error(await errorMessage(response));
  }
}

export type DailyState =
  | { status: "loading"; song: null; error: null }
  | { status: "ready"; song: Song; error: null }
  | { status: "caught-up"; song: null; error: null }
  | { status: "error"; song: null; error: string };

export interface DailySelection {
  state: DailyState;
  // Shows the loading state and fetches the next song.
  reload: () => void;
}

const LOADING: DailyState = { status: "loading", song: null, error: null };

// Loads today's song on mount, and the next one whenever reload() is called.
export function useDailySelection(): DailySelection {
  const [state, setState] = useState<DailyState>(LOADING);
  const [fetchTrigger, setFetchTrigger] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    fetchDailySelection()
      .then((song) => {
        if (cancelled) return;
        setState(
          song
            ? { status: "ready", song, error: null }
            : { status: "caught-up", song: null, error: null }
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setState({
          status: "error",
          song: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [fetchTrigger]);

  const reload = useCallback(() => {
    setState(LOADING);
    setFetchTrigger((n) => n + 1);
  }, []);

  return { state, reload };
}
