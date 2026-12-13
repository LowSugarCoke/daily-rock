import { useCallback, useEffect, useRef, useState } from "react";
import { fetchDailySelection } from "./daily-client";
import type { DailySelection as DailySelectionData, Song } from "./types";

// How today's listen stands once the song is rated: the rating and note left
// on it, and whether another song waits to unlock tomorrow.
export interface RatedToday {
  rating: number;
  note: string | null;
  hasNextSong: boolean;
}

export type DailyState =
  | { status: "loading"; song: null; ratedToday: null; error: null }
  | {
      status: "ready";
      song: Song;
      // null while the song waits for its rating.
      ratedToday: RatedToday | null;
      error: null;
    }
  | { status: "caught-up"; song: null; ratedToday: null; error: null }
  | { status: "error"; song: null; ratedToday: null; error: string };

export interface DailySelection {
  state: DailyState;
  // Shows the loading state and fetches today's selection again.
  reload: () => void;
  // Fetches today's selection again without a loading state, and keeps what is
  // on screen if that fails.
  refresh: () => void;
  // Shows today's song as rated right away, once the API accepted the rating.
  markRated: (rating: number, note: string | null) => void;
}

const LOADING: DailyState = {
  status: "loading",
  song: null,
  ratedToday: null,
  error: null,
};

// While today's song is rated, the page checks again this often (and whenever
// the tab comes back) so the next song shows up after midnight.
const RATED_RECHECK_MS = 5 * 60 * 1000;

function toState(selection: DailySelectionData | null): DailyState {
  if (!selection) {
    return { status: "caught-up", song: null, ratedToday: null, error: null };
  }
  const { rated_today, rating, note, has_next_song, ...song } = selection;
  return {
    status: "ready",
    song,
    ratedToday:
      rated_today && rating !== null
        ? { rating, note, hasNextSong: has_next_song }
        : null,
    error: null,
  };
}

// Loads today's song on mount. Today's song stays the same, rated or not,
// until the next Toronto midnight, so there is no "next song" to load after
// saving: markRated() shows the rating, and the page asks again later.
export function useDailySelection(): DailySelection {
  const [state, setState] = useState<DailyState>(LOADING);
  const [fetchTrigger, setFetchTrigger] = useState<number>(0);
  const alive = useRef(false);
  // Only the newest request may change the state.
  const latest = useRef(0);

  useEffect(() => {
    alive.current = true;
    const request = ++latest.current;
    fetchDailySelection()
      .then((selection) => {
        if (!alive.current || request !== latest.current) return;
        setState(toState(selection));
      })
      .catch((err) => {
        if (!alive.current || request !== latest.current) return;
        setState({
          status: "error",
          song: null,
          ratedToday: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      alive.current = false;
    };
  }, [fetchTrigger]);

  const reload = useCallback(() => {
    setState(LOADING);
    setFetchTrigger((n) => n + 1);
  }, []);

  // Asks again without a loading state. A failure keeps what is on screen.
  const refresh = useCallback(() => {
    const request = ++latest.current;
    fetchDailySelection()
      .then((selection) => {
        if (!alive.current || request !== latest.current) return;
        setState(toState(selection));
      })
      .catch(() => {});
  }, []);
  const markRated = useCallback((rating: number, note: string | null) => {
    setState((current) =>
      current.status === "ready"
        ? {
            ...current,
            ratedToday: { rating, note, hasNextSong: true },
          }
        : current
    );
  }, []);

  const rated = state.ratedToday !== null;
  useEffect(() => {
    if (!rated) return;
    const recheck = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", recheck);
    const timer = setInterval(recheck, RATED_RECHECK_MS);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      clearInterval(timer);
    };
  }, [rated, refresh]);

  return { state, reload, refresh, markRated };
}
