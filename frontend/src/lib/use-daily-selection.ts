import { useCallback, useEffect, useState } from "react";
import { fetchDailySelection } from "./daily-client";
import type { Song } from "./types";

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
