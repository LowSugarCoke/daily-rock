import { useEffect, useState } from "react";
import type { HistoryItem } from "./types";

// GET /api/history: every rated song, newest first.
export async function fetchHistory(): Promise<HistoryItem[]> {
  const res = await fetch("/api/history");
  if (!res.ok) {
    throw new Error(`HTTP error! status: ${res.status}`);
  }
  return res.json();
}

export interface HistoryState {
  items: HistoryItem[];
  loading: boolean;
  error: string | null;
}

// Loads the listening history once when the component mounts.
export function useHistory(): HistoryState {
  const [state, setState] = useState<HistoryState>({
    items: [],
    loading: true,
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    fetchHistory()
      .then((items) => {
        if (!cancelled) setState({ items, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            items: [],
            loading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}
