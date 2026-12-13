"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { SessionExpiredError } from "./api";
import { fetchHistory } from "./history-client";
import type { HistoryItem } from "./types";

export interface HistoryState {
  items: HistoryItem[];
  loading: boolean;
  error: string | null;
}

export interface HistoryContextValue extends HistoryState {
  // Fetches the history again without going back to the loading state.
  refresh: () => Promise<void>;
}

const HistoryContext = createContext<HistoryContextValue | null>(null);

// Holds the listening history for the whole app: fetched on mount, again on
// refresh(), and again whenever the tab becomes visible, so every page and the
// header streak share one copy that does not go stale or stay failed.
export function HistoryProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<HistoryState>({
    items: [],
    loading: true,
    error: null,
  });
  const mounted = useRef(true);
  const latestRequest = useRef(0);
  const hasLoaded = useRef(false);

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const items = await fetchHistory();
      if (!mounted.current || request !== latestRequest.current) return;
      hasLoaded.current = true;
      setState({ items, loading: false, error: null });
    } catch (err) {
      if (!mounted.current || request !== latestRequest.current) return;
      const error = err instanceof Error ? err.message : String(err);
      if (hasLoaded.current) {
        // A failed refresh keeps the history we already have, but an expired
        // sign-in does not go away by itself, so say so.
        if (err instanceof SessionExpiredError) {
          setState((state) => ({ ...state, error }));
        }
        return;
      }
      setState({ items: [], loading: false, error });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    // State is only set after the fetch resolves, never synchronously here.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [refresh]);

  const value = useMemo(() => ({ ...state, refresh }), [state, refresh]);

  return (
    <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>
  );
}

export function useHistory(): HistoryContextValue {
  const value = useContext(HistoryContext);
  if (!value) {
    throw new Error("useHistory must be used inside a HistoryProvider");
  }
  return value;
}

// For pages that show the history: fetch it again when the page opens, so a
// stale copy or an earlier failure heals. Skipped when the page opens while
// the provider's first fetch is still in flight, which would only repeat it.
export function useRefreshOnMount(): void {
  const { loading, refresh } = useHistory();
  const loadingOnMount = useRef(loading);

  useEffect(() => {
    if (!loadingOnMount.current) void refresh();
  }, [refresh]);
}
