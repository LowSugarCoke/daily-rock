import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import AppShell from "./AppShell";
import { useHistory } from "@/lib/history-context";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

let mockPathname = "/";

const mockHistory = [
  { timestamp: "2026-08-15 09:00:00" },
  { timestamp: "2026-08-14 09:00:00" },
  { timestamp: "2026-08-13 09:00:00" },
].map((t, i) => ({
  rating_id: `r${i}`,
  song_id: `${i}`,
  title: "Song",
  artist: "Artist",
  era: "1970s",
  genre_tags: [],
  youtube_id: "abc",
  rating: 5,
  note: null,
  ...t,
}));

describe("AppShell", () => {
  beforeEach(() => {
    // Fixture ratings end on Aug 15, so the streak is live on that day.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
    mockPathname = "/";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockHistory,
      })
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("renders the brand and both nav tabs", async () => {
    render(<AppShell>content</AppShell>);
    expect(screen.getByText("Daily Rock")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Today" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "History" })).toBeInTheDocument();
    await screen.findByText(/day streak/i);
  });

  test("marks the Today tab active when on the home route", async () => {
    mockPathname = "/";
    render(<AppShell>content</AppShell>);
    expect(screen.getByRole("link", { name: "Today" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "History" })).not.toHaveAttribute(
      "aria-current"
    );
    await screen.findByText(/day streak/i);
  });

  test("marks the History tab active when on the history route", async () => {
    mockPathname = "/history";
    render(<AppShell>content</AppShell>);
    expect(screen.getByRole("link", { name: "History" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await screen.findByText(/day streak/i);
  });

  test("renders the current streak computed from listening history", async () => {
    render(<AppShell>content</AppShell>);
    await waitFor(() => {
      expect(screen.getByText("3")).toBeInTheDocument();
    });
    expect(screen.getByText(/day streak/i)).toBeInTheDocument();
  });

  test("fetches the history once, however many pages read it", async () => {
    function Reader() {
      useHistory();
      return null;
    }
    render(
      <AppShell>
        <Reader />
        <Reader />
      </AppShell>
    );

    await screen.findByText(/day streak/i);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("updates the streak when a page calls refresh()", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => mockHistory.slice(1),
    } as Response);
    let refresh: () => Promise<void> = async () => {};
    function Reader() {
      refresh = useHistory().refresh;
      return null;
    }
    render(
      <AppShell>
        <Reader />
      </AppShell>
    );
    expect(await screen.findByText("2")).toBeInTheDocument();

    // Saving a rating on Today adds a third day to the history.
    await act(async () => {
      await refresh();
    });

    expect(screen.getByText("3")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("renders children content", async () => {
    render(<AppShell>page body</AppShell>);
    expect(screen.getByText("page body")).toBeInTheDocument();
    await screen.findByText(/day streak/i);
  });
});
