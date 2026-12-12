import type { HistoryItem } from "./types";
import { apiFetch } from "./api";

// GET /api/history: every rated song, newest first.
export async function fetchHistory(): Promise<HistoryItem[]> {
  const res = await apiFetch("/api/history");
  return res.json();
}
