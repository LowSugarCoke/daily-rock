import { useCallback, useEffect, useRef, useState } from "react";
import { SessionExpiredError } from "./api";
import { fetchDailySelection } from "./daily-client";
import type { DailySelection as DailySelectionData, Song } from "./types";

// How today's listen stands once the song is rated: the rating and note left
// on it, and when the next song unlocks.
export interface RatedToday {
  rating: number;
  note: string | null;
  // Whether another song waits to unlock tomorrow. null until the API has said
  // so: right after saving, the page only knows the rating it just sent.
  hasNextSong: boolean | null;
  // The next Toronto midnight as an ISO 8601 UTC instant; null while unknown
  // (right after saving, or from an API that does not send it).
  unlocksAt: string | null;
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
  // on screen if that fails (an expired sign-in is still shown, as on load).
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

// The page asks again this long after the unlock moment, so the server is
// surely past midnight when it does.
export const UNLOCK_GRACE_MS = 5 * 1000;
// A timeout that is already due, or whose answer did not move the day on (a
// clock that disagrees with the server's), is tried again this often.
export const UNLOCK_RETRY_MS = 30 * 1000;
// setTimeout keeps its delay in a signed 32-bit number: longer delays fire at
// once. The longest wait is about a day, but the cap keeps a bad value safe.
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;
// Without an unlock time (an API that does not send it), the page checks again
// this often while the song is rated.
const FALLBACK_RECHECK_MS = 5 * 60 * 1000;

// How long to wait before asking again for the song `unlocksAt` makes available,
// or null when there is no usable unlock time. The result is not capped.
export function unlockDelayMs(
  unlocksAt: string | null,
  now: number
): number | null {
  if (unlocksAt === null) return null;
  const unlocksAtMs = Date.parse(unlocksAt);
  if (Number.isNaN(unlocksAtMs)) return null;
  const remaining = unlocksAtMs + UNLOCK_GRACE_MS - now;
  return remaining > 0 ? remaining : UNLOCK_RETRY_MS;
}

function toState(selection: DailySelectionData | null): DailyState {
  if (!selection) {
    return { status: "caught-up", song: null, ratedToday: null, error: null };
  }
  const { rated_today, rating, note, has_next_song, unlocks_at, ...song } =
    selection;
  return {
    status: "ready",
    song,
    ratedToday:
      rated_today && rating !== null
        ? {
            rating,
            note,
            hasNextSong: has_next_song,
            unlocksAt: unlocks_at,
          }
        : null,
    error: null,
  };
}

function toErrorState(err: unknown): DailyState {
  return {
    status: "error",
    song: null,
    ratedToday: null,
    error: err instanceof Error ? err.message : String(err),
  };
}

// Loads today's song on mount. Today's song stays the same, rated or not,
// until the next Toronto midnight, so there is no "next song" to load after
// saving: markRated() shows the rating, and the page asks again at midnight.
export function useDailySelection(): DailySelection {
  const [state, setState] = useState<DailyState>(LOADING);
  const alive = useRef(false);
  // Only the newest request may change the state.
  const latest = useRef(0);

  // Asks the API for today's selection. A silent load keeps what is on screen
  // when it fails, except for an expired sign-in, which is shown like on load.
  const load = useCallback(({ silent }: { silent: boolean }) => {
    const request = ++latest.current;
    fetchDailySelection()
      .then((selection) => {
        if (!alive.current || request !== latest.current) return;
        setState(toState(selection));
      })
      .catch((err) => {
        if (!alive.current || request !== latest.current) return;
        if (silent && !(err instanceof SessionExpiredError)) return;
        setState(toErrorState(err));
      });
  }, []);

  useEffect(() => {
    alive.current = true;
    load({ silent: false });
    return () => {
      alive.current = false;
    };
  }, [load]);

  const reload = useCallback(() => {
    setState(LOADING);
    load({ silent: false });
  }, [load]);

  const refresh = useCallback(() => load({ silent: true }), [load]);

  const markRated = useCallback((rating: number, note: string | null) => {
    setState((current) =>
      current.status === "ready"
        ? {
            ...current,
            // Whether a song waits for tomorrow is the API's to say.
            ratedToday: {
              rating,
              note,
              hasNextSong: null,
              unlocksAt: null,
            },
          }
        : current
    );
  }, []);

  // While today's song is rated, ask again once at the moment the next song
  // unlocks, and whenever the tab comes back (a sleeping computer misses timers).
  const rated = state.ratedToday !== null;
  const unlocksAt = state.ratedToday?.unlocksAt ?? null;
  useEffect(() => {
    if (!rated) return;
    const recheck = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", recheck);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    if (unlockDelayMs(unlocksAt, Date.now()) === null) {
      interval = setInterval(recheck, FALLBACK_RECHECK_MS);
    } else {
      const arm = () => {
        const delay = unlockDelayMs(unlocksAt, Date.now()) ?? UNLOCK_RETRY_MS;
        timer = setTimeout(
          () => {
            // A wait longer than a timeout can hold is taken in parts. Otherwise
            // ask now, and arm again: if the server still says rated, the next
            // try is UNLOCK_RETRY_MS away, and a new day's song clears the timer.
            if (delay <= MAX_TIMEOUT_MS) recheck();
            arm();
          },
          Math.min(delay, MAX_TIMEOUT_MS)
        );
      };
      arm();
    }
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [rated, unlocksAt, refresh]);

  return { state, reload, refresh, markRated };
}
