import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
  within,
} from "@testing-library/react";
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import HistoryPage from "./page";
import { mockHistory } from "@/test/history-fixture";
import { HistoryProvider } from "@/lib/history-context";

const okResponse = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

function renderPage() {
  return render(
    <HistoryProvider>
      <HistoryPage />
    </HistoryProvider>
  );
}

describe("HistoryPage", () => {
  beforeEach(() => {
    // Fixture ratings end on Aug 15, so the streak is live on that day.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-15T12:00:00Z"));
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

  test("fetches and renders every history row", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });
    expect(screen.getByText("Paranoid")).toBeInTheDocument();
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
  });

  test("fetches the history only once", async () => {
    renderPage();

    await screen.findByText("Whole Lotta Love");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/history");
  });

  test("opening History after a failed load fetches again and shows the list", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce(okResponse(mockHistory));

    const { rerender } = render(
      <HistoryProvider>
        <p>Today</p>
      </HistoryProvider>
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => {});

    rerender(
      <HistoryProvider>
        <HistoryPage />
      </HistoryProvider>
    );

    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      screen.queryByText(/Failed to load history/)
    ).not.toBeInTheDocument();
  });

  test("opening History after the app loaded refreshes without a loading flash", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(okResponse(mockHistory.slice(1)))
      .mockResolvedValueOnce(okResponse(mockHistory));

    const { rerender } = render(
      <HistoryProvider>
        <p>Today</p>
      </HistoryProvider>
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await act(async () => {});

    rerender(
      <HistoryProvider>
        <HistoryPage />
      </HistoryProvider>
    );

    expect(
      screen.queryByText("Loading your history...")
    ).not.toBeInTheDocument();
    expect(screen.getByText("Paranoid")).toBeInTheDocument();
    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
  });

  test("summarises the stats in one line", async () => {
    renderPage();

    // (5 + 4 + 3) / 3 = 4, and the fixture has three days in a row.
    expect(
      await screen.findByText("3 songs · avg 4 / 5 · 3-day streak")
    ).toBeInTheDocument();
  });

  test("keeps era and genre behind the Filter toggle", async () => {
    renderPage();

    const toggle = await screen.findByRole("button", { name: /filter/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "1950s" })
    ).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "1950s" })).toBeInTheDocument();
  });

  test("filters the list by search text", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "paranoid" },
    });

    expect(screen.getByText("Paranoid")).toBeInTheDocument();
    expect(screen.queryByText("Whole Lotta Love")).not.toBeInTheDocument();
    expect(screen.queryByText("Johnny B. Goode")).not.toBeInTheDocument();
  });

  test("filters the list by era", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /filter/i }));
    const eraButton = screen.getByRole("button", { name: "1950s" });
    fireEvent.click(eraButton);

    expect(eraButton).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.queryByText("Whole Lotta Love")).not.toBeInTheDocument();
    expect(screen.queryByText("Paranoid")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "All eras" }));
    expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
  });

  test("filters the list by genre, and a second tap clears it", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /filter/i }));
    const genre = screen.getByRole("button", { name: "Heavy Metal" });
    fireEvent.click(genre);

    expect(screen.getByText("Paranoid")).toBeInTheDocument();
    expect(screen.queryByText("Whole Lotta Love")).not.toBeInTheDocument();

    fireEvent.click(genre);
    expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
  });

  test("search also matches album and genre", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "led zeppelin ii" },
    });
    expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    expect(screen.queryByText("Paranoid")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "rock 'n' roll" },
    });
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.queryByText("Whole Lotta Love")).not.toBeInTheDocument();
  });

  test("shows an empty state when filters match nothing", async () => {
    renderPage();

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "no such song" },
    });

    expect(screen.getByText(/no results/i)).toBeInTheDocument();
  });
  test("shows each row's album, year, cover and rating in words", async () => {
    renderPage();

    const row = (await screen.findByText("Whole Lotta Love")).closest("li")!;
    expect(within(row).getByText("Led Zeppelin II, 1969")).toBeInTheDocument();
    expect(
      within(row).getByAltText("Led Zeppelin II cover")
    ).toBeInTheDocument();
    expect(within(row).getByText("Classic")).toBeInTheDocument();
    expect(
      within(row).getByText("Hard Rock, Classic Rock")
    ).toBeInTheDocument();
  });
  describe("genre labels", () => {
    // G14 is heard twice, so it leads; G01..G13 are heard once and sort by name.
    const manyGenres = [
      {
        ...mockHistory[0],
        rating_id: "m1",
        genre_tags: Array.from(
          { length: 14 },
          (_, i) => `G${String(i + 1).padStart(2, "0")}`
        ),
      },
      { ...mockHistory[1], rating_id: "m2", genre_tags: ["G14"] },
    ];

    function genreLabels() {
      const group = screen.getByRole("group", { name: "Genre" });
      return within(group)
        .getAllByRole("button", { pressed: false })
        .map((b) => b.getAttribute("aria-label"));
    }

    async function openGenres() {
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => manyGenres,
      } as Response);
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /filter/i }));
    }

    test("shows every genre when there are 12 or fewer, with no more link", async () => {
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: /filter/i }));

      expect(genreLabels()).toEqual([
        "Classic Rock",
        "Hard Rock",
        "Heavy Metal",
        "Rock 'n' Roll",
      ]);
      expect(screen.queryByText(/more$/)).not.toBeInTheDocument();
    });

    test("shows the top 12 by frequency, then a +N more link", async () => {
      await openGenres();

      expect(genreLabels()).toEqual([
        "G14",
        ...Array.from(
          { length: 11 },
          (_, i) => `G${String(i + 1).padStart(2, "0")}`
        ),
      ]);
      expect(
        screen.getByRole("button", { name: "+2 more" })
      ).toBeInTheDocument();
    });

    test("+N more reveals the rest, and Show fewer hides them again", async () => {
      await openGenres();

      fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
      expect(genreLabels()).toHaveLength(14);
      expect(genreLabels()).toContain("G13");
      expect(
        screen.queryByRole("button", { name: "+2 more" })
      ).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
      expect(genreLabels()).toHaveLength(12);
      expect(
        screen.getByRole("button", { name: "+2 more" })
      ).toBeInTheDocument();
    });

    test("a selected genre beyond the top 12 stays visible", async () => {
      await openGenres();
      fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
      fireEvent.click(screen.getByRole("button", { name: "G13" }));
      fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));

      const group = screen.getByRole("group", { name: "Genre" });
      expect(
        within(group).getByRole("button", { name: "G13", pressed: true })
      ).toBeInTheDocument();
      expect(
        within(group).queryByRole("button", { name: "G12" })
      ).not.toBeInTheDocument();
      expect(
        within(group).getByRole("button", { name: "+1 more" })
      ).toBeInTheDocument();
    });
  });

  test("links each entry to its own page", async () => {
    renderPage();

    const row = (await screen.findByText("Whole Lotta Love")).closest("li")!;
    expect(within(row).getByRole("link")).toHaveAttribute(
      "href",
      "/history/entry?id=r3"
    );
  });

  test("encodes special characters in the entry id", async () => {
    vi.mocked(fetch).mockResolvedValue(
      okResponse([{ ...mockHistory[0], rating_id: "a&b c" }])
    );
    renderPage();

    const row = (await screen.findByText("Whole Lotta Love")).closest("li")!;
    expect(within(row).getByRole("link")).toHaveAttribute(
      "href",
      "/history/entry?id=a%26b%20c"
    );
  });
});
