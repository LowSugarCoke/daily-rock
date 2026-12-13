import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import HistoryEntryPage from "./page";
import { mockHistory } from "@/test/history-fixture";
import { HistoryProvider } from "@/lib/history-context";

function renderPage() {
  return render(
    <HistoryProvider>
      <HistoryEntryPage />
    </HistoryProvider>
  );
}

// The entry is addressed as /history/entry?id=<ratingId> (a static export has no
// dynamic route segments), so the id comes from the query string.
let mockRatingId: string | null = "r3";
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(mockRatingId === null ? "" : { id: mockRatingId }),
}));

describe("HistoryEntryPage", () => {
  beforeEach(() => {
    mockRatingId = "r3";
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
    vi.unstubAllGlobals();
  });

  test("shows the song, when you heard it, and its credits", async () => {
    renderPage();

    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(screen.getByText("Led Zeppelin")).toBeInTheDocument();
    expect(screen.getByText("Led Zeppelin II, 1969")).toBeInTheDocument();
    expect(screen.getByText("Aug 15 · Day 3")).toBeInTheDocument();
    expect(screen.getByAltText("Led Zeppelin II cover")).toBeInTheDocument();
  });

  test("lets you listen to the song again", async () => {
    renderPage();

    const player = await screen.findByTitle("Whole Lotta Love - Led Zeppelin");
    expect(player).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/HQmmM_vIi4I"
    );
  });

  test("shows your rating and note", async () => {
    renderPage();

    expect(
      await screen.findByLabelText("Your rating: 5 out of 5")
    ).toBeInTheDocument();
    expect(screen.getByText("That riff never gets old")).toBeInTheDocument();
  });

  test("links back to the history list", async () => {
    renderPage();

    await screen.findByText("Whole Lotta Love");
    expect(screen.getByRole("link", { name: /history/i })).toHaveAttribute(
      "href",
      "/history"
    );
  });

  test("says so when the entry is not in your history", async () => {
    mockRatingId = "missing";
    renderPage();

    expect(
      await screen.findByText("This song isn't in your history.")
    ).toBeInTheDocument();
  });

  test("says so when the link has no id", async () => {
    mockRatingId = null;
    renderPage();

    expect(
      await screen.findByText("This song isn't in your history.")
    ).toBeInTheDocument();
  });

  test("says so when the link has an empty id", async () => {
    mockRatingId = "";
    renderPage();

    expect(
      await screen.findByText("This song isn't in your history.")
    ).toBeInTheDocument();
  });

  test("fetches the history only once", async () => {
    renderPage();

    await screen.findByText("Whole Lotta Love");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("shows the load error, not 'not in your history', when the request fails", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    } as Response);
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to load this entry: HTTP error! status: 500"
    );
    expect(
      screen.queryByText("This song isn't in your history.")
    ).not.toBeInTheDocument();
  });

  test("shows 'No notes that day.' when the entry has no note", async () => {
    mockRatingId = "r2";
    renderPage();

    expect(await screen.findByText("Paranoid")).toBeInTheDocument();
    expect(screen.getByText("No notes that day.")).toBeInTheDocument();
  });

  test("fetches the history once when opened directly", async () => {
    renderPage();

    await screen.findByText("Whole Lotta Love");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("refreshes a stale history when opened after the app loaded", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [],
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => mockHistory,
      } as Response);

    const { rerender } = render(
      <HistoryProvider>
        <p>Today</p>
      </HistoryProvider>
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => {});

    rerender(
      <HistoryProvider>
        <HistoryEntryPage />
      </HistoryProvider>
    );

    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
