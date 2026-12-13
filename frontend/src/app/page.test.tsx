import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, expect, test, vi, beforeEach, afterEach } from "vitest";
import Home from "./page";

const mockRefresh = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/history-context", () => ({
  useHistory: () => ({
    items: [],
    loading: false,
    error: null,
    refresh: mockRefresh,
  }),
}));

const mockSong = {
  id: "1",
  title: "Johnny B. Goode",
  artist: "Chuck Berry",
  era: "1950s",
  genre_tags: ["Rock 'n' Roll"],
  youtube_id: "T38v3-SSGcM",
  album: "Berry Is On Top",
  year: 1958,
  cover_url:
    "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/x/600x600bb.jpg",
  cover_color: "#eda273",
};

const mockNextSong = {
  id: "2",
  title: "Whole Lotta Love",
  artist: "Led Zeppelin",
  era: "1960s",
  genre_tags: ["Hard Rock", "Classic Rock"],
  youtube_id: "HQmmM_vIi4I",
  album: "Led Zeppelin II",
  year: 1969,
  cover_url:
    "https://is1-ssl.mzstatic.com/image/thumb/Music/v4/x/600x600bb.jpg",
  cover_color: "#b28470",
};

describe("Home Component", () => {
  beforeEach(() => {
    mockRefresh.mockClear();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("renders initial loading state and today's eyebrow", () => {
    // Mock fetch to return a pending promise to stay in loading state
    vi.mocked(fetch).mockReturnValue(new Promise(() => {}));

    render(<Home />);

    expect(screen.getByText("Today's Selection")).toBeInTheDocument();
    expect(
      screen.getByText("Loading today's selection...")
    ).toBeInTheDocument();
  });

  test("renders success state with the current song details", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    // Wait for the loading state to disappear
    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    // Assert song details are rendered beautifully
    expect(screen.getByText("Today's Selection")).toBeInTheDocument();
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.getByText("Chuck Berry")).toBeInTheDocument();
    expect(screen.getByText("1950s")).toBeInTheDocument();
    expect(screen.getByText("Rock 'n' Roll")).toBeInTheDocument();
  });

  test("shows the album credits and cover", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    expect(
      await screen.findByText("Berry Is On Top, 1958")
    ).toBeInTheDocument();
    expect(screen.getByAltText("Berry Is On Top cover")).toBeInTheDocument();
  });

  test("stamps the date and which day of the journey this song is", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    expect(
      await screen.findByText(/^[A-Z][a-z]{2} \d{1,2} · Day 1$/)
    ).toBeInTheDocument();
  });

  test("tints the page with the cover colour", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    await screen.findByText("Johnny B. Goode");
    expect(document.documentElement.style.getPropertyValue("--cover")).toBe(
      "#eda273"
    );
    expect(document.documentElement.style.getPropertyValue("--accent")).toMatch(
      /^#[0-9a-f]{6}$/
    );
  });

  test("embeds a YouTube player for the current song", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    const player = await screen.findByTitle("Johnny B. Goode - Chuck Berry");
    expect(player.tagName).toBe("IFRAME");
    expect(player).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/T38v3-SSGcM"
    );
    expect(player).toHaveAttribute("allowfullscreen");
  });

  test("says all caught up when backend returns 404", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => "No song found",
    } as Response);

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    expect(
      screen.getByRole("heading", { level: 2, name: "All caught up" })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "You've rated every song so far. New songs will show up here when they're added."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /look back through your history/i })
    ).toHaveAttribute("href", "/history");
    expect(
      screen.queryByText("No daily selection available")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Failed to load/)).not.toBeInTheDocument();
  });

  test("renders error state when backend fetch fails", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 500,
    } as Response);

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    expect(
      screen.getByText(/Failed to load today's selection/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 2,
        name: "Failed to load today's selection",
      })
    ).toBeInTheDocument();
    expect(screen.getByText(/HTTP error! status: 500/i)).toBeInTheDocument();
  });

  test("tells you to reload when the Access sign-in has expired", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ type: "opaqueredirect", status: 0 } as Response);

    render(<Home />);

    expect(
      await screen.findByText(/sign-in has expired.*reload the page/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });
  test("renders rating form when a song is successfully loaded", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    expect(screen.getByText("Rate this Song")).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "Add private notes about this song (optional)..."
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Save to diary/i })
    ).toBeInTheDocument();

    // Check for 5 star buttons
    for (let i = 1; i <= 5; i++) {
      expect(
        screen.getByLabelText(`Rate ${i} star${i > 1 ? "s" : ""}`)
      ).toBeInTheDocument();
    }
  });

  test("validation displays error when submitting without a rating", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockSong,
    } as Response);

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    const submitBtn = screen.getByRole("button", { name: /Save to diary/i });
    fireEvent.click(submitBtn);

    expect(
      screen.getByText("Please select a rating of 1 to 5 stars.")
    ).toBeInTheDocument();
  });

  test("displays backend error message on failed submission", async () => {
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return new Response('"Note must be 1024 characters or less"', {
          status: 400,
        });
      }
      if (urlStr.includes("/api/daily_selection")) {
        return {
          ok: true,
          status: 200,
          json: async () => mockSong,
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    // Select 4 stars and submit
    const star4 = screen.getByLabelText("Rate 4 stars");
    fireEvent.click(star4);

    const submitBtn = screen.getByRole("button", { name: /Save to diary/i });
    fireEvent.click(submitBtn);

    // Verify error is displayed on screen
    await waitFor(() => {
      expect(
        screen.getByText("Note must be 1024 characters or less")
      ).toBeInTheDocument();
    });
  });

  test("disables form elements and shows submitting status on submission", async () => {
    let resolvePost: (
      value: Response | PromiseLike<Response>
    ) => void = () => {};
    const postPromise = new Promise<Response>((resolve) => {
      resolvePost = resolve;
    });

    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return postPromise;
      }
      if (urlStr.includes("/api/daily_selection")) {
        return {
          ok: true,
          status: 200,
          json: async () => mockSong,
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    render(<Home />);

    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });

    // Select 4 stars and submit
    const star4 = screen.getByLabelText("Rate 4 stars");
    fireEvent.click(star4);

    const submitBtn = screen.getByRole("button", { name: /Save to diary/i });
    fireEvent.click(submitBtn);

    // Assert submitting state - elements should be disabled and button text should change
    expect(submitBtn).toBeDisabled();
    expect(submitBtn).toHaveTextContent("Saving...");
    expect(
      screen.getByPlaceholderText(
        "Add private notes about this song (optional)..."
      )
    ).toBeDisabled();

    for (let i = 1; i <= 5; i++) {
      expect(
        screen.getByLabelText(`Rate ${i} star${i > 1 ? "s" : ""}`)
      ).toBeDisabled();
    }

    // Resolve POST request to finish submission
    resolvePost({
      ok: true,
      status: 201,
      json: async () => "Rating saved",
    } as Response);

    // Wait until it is no longer submitting
    await waitFor(() => {
      const submitBtnAfter = screen.getByRole("button", {
        name: /Save to diary/i,
      });
      expect(submitBtnAfter).not.toHaveTextContent("Saving...");
    });
  });

  test("submitting keeps today's song on the page, rated, with the next song unlocking tomorrow", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        const body = JSON.parse(init.body as string);
        expect(body.daily_selection_id).toBe("1");
        expect(body.rating).toBe(5);
        expect(body.note).toBe("Incredible guitar solo!");
        return {
          ok: true,
          status: 201,
          json: async () => "Rating saved",
        } as Response;
      }
      if (urlStr.includes("/api/daily_selection")) {
        selectionCalls++;
        // The API keeps answering with the same song, now rated, for the rest of the day.
        const payload =
          selectionCalls === 1
            ? mockSong
            : {
                ...mockSong,
                rated_today: true,
                rating: 5,
                note: "Incredible guitar solo!",
                has_next_song: true,
              };
        return { ok: true, status: 200, json: async () => payload } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    render(<Home />);

    // 1. Today's song, not rated yet
    expect(await screen.findByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.getByText("Rate this Song")).toBeInTheDocument();

    // 2. Rate it and write a note
    fireEvent.click(screen.getByLabelText("Rate 5 stars"));
    fireEvent.change(
      screen.getByPlaceholderText(
        "Add private notes about this song (optional)..."
      ),
      { target: { value: "Incredible guitar solo!" } }
    );
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    // 3. The form is replaced by the rating, and nothing new is loaded
    expect(
      await screen.findByText("Next song unlocks tomorrow.")
    ).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Your rating: 5 out of 5" })
    ).toBeVisible();
    expect(screen.getByText("Incredible guitar solo!")).toBeVisible();
    expect(screen.queryByText("Rate this Song")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Save to diary/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Success! Loading next selection...")
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Whole Lotta Love")).not.toBeInTheDocument();

    // Same song, same player, and the header streak is told to refresh.
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.getByTitle("Johnny B. Goode - Chuck Berry")).toHaveAttribute(
      "src",
      "https://www.youtube-nocookie.com/embed/T38v3-SSGcM"
    );
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    // The API's own answer confirms it, without a loading flash in between.
    await waitFor(() => expect(selectionCalls).toBe(2));
    expect(screen.getByText("Next song unlocks tomorrow.")).toBeVisible();
    expect(
      screen.queryByText("Loading today's selection...")
    ).not.toBeInTheDocument();
  });

  test("shows the rating at once, but not the unlock message until the API says whether a song is waiting", async () => {
    let resolveConfirm: (value: Response) => void = () => {};
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return { ok: true, status: 201, json: async () => "ok" } as Response;
      }
      selectionCalls++;
      if (selectionCalls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => mockSong,
        } as Response;
      }
      return new Promise<Response>((resolve) => {
        resolveConfirm = resolve;
      });
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 3 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    // The rating shows at once; whether another song waits is still unknown.
    expect(
      await screen.findByRole("img", { name: "Your rating: 3 out of 5" })
    ).toBeVisible();
    await waitFor(() => expect(selectionCalls).toBe(2));
    expect(screen.getByText("No notes today.")).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    // The API answers: the last song of the catalog, so there is nothing to unlock.
    resolveConfirm({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockSong,
        rated_today: true,
        rating: 3,
        note: null,
        has_next_song: false,
      }),
    } as Response);
    expect(await screen.findByText(/That was the last song/)).toBeVisible();
    expect(
      screen.queryByText("Next song unlocks tomorrow.")
    ).not.toBeInTheDocument();
  });

  test("shows the rating at once even when the confirming request fails", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return { ok: true, status: 201, json: async () => "ok" } as Response;
      }
      selectionCalls++;
      if (selectionCalls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => mockSong,
        } as Response;
      }
      throw new Error("offline");
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 3 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    expect(await screen.findByText("No notes today.")).toBeVisible();
    await waitFor(() => expect(selectionCalls).toBe(2));
    // The failed confirmation keeps the rated song on screen, without a guess
    // about tomorrow.
    expect(
      screen.getByRole("img", { name: "Your rating: 3 out of 5" })
    ).toBeVisible();
    expect(
      screen.queryByText("Next song unlocks tomorrow.")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Failed to load/)).not.toBeInTheDocument();
  });

  test("a song rated earlier today opens as done, with no form", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockSong,
        rated_today: true,
        rating: 4,
        note: "Heard it on the way to work",
        has_next_song: true,
      }),
    } as Response);

    render(<Home />);

    expect(await screen.findByText("Johnny B. Goode")).toBeInTheDocument();
    expect(screen.getByText("Today's Selection")).toBeInTheDocument();
    expect(screen.getByText("Next song unlocks tomorrow.")).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Your rating: 4 out of 5" })
    ).toBeVisible();
    expect(screen.getByText("Heard it on the way to work")).toBeVisible();
    expect(screen.queryByText("Rate this Song")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Rate 4 stars")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Save to diary/i })
    ).not.toBeInTheDocument();
    // The song can still be played again.
    expect(
      screen.getByTitle("Johnny B. Goode - Chuck Berry")
    ).toBeInTheDocument();
    // The "Day N" label still shows the song number.
    expect(
      screen.getByText(/^[A-Z][a-z]{2} \d{1,2} · Day 1$/)
    ).toBeInTheDocument();
  });

  test("a rated song without a note says so", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockSong,
        rated_today: true,
        rating: 2,
        note: null,
        has_next_song: true,
      }),
    } as Response);

    render(<Home />);

    expect(await screen.findByText("No notes today.")).toBeVisible();
    expect(
      screen.getByRole("img", { name: "Your rating: 2 out of 5" })
    ).toBeVisible();
  });

  test("the last song of the catalog, once rated, says there is no next song", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ...mockSong,
        rated_today: true,
        rating: 5,
        note: null,
        has_next_song: false,
      }),
    } as Response);

    render(<Home />);

    expect(await screen.findByText(/That was the last song/)).toBeVisible();
    expect(
      screen.queryByText("Next song unlocks tomorrow.")
    ).not.toBeInTheDocument();
  });

  test("shows the next song when the tab comes back after midnight", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async () => {
      selectionCalls++;
      const payload =
        selectionCalls === 1
          ? {
              ...mockSong,
              rated_today: true,
              rating: 4,
              note: null,
              has_next_song: true,
            }
          : { ...mockNextSong, rated_today: false, rating: null, note: null };
      return { ok: true, status: 200, json: async () => payload } as Response;
    });

    render(<Home />);
    expect(
      await screen.findByText("Next song unlocks tomorrow.")
    ).toBeVisible();

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));

    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(screen.getByText("Rate this Song")).toBeInTheDocument();
    expect(
      screen.queryByText("Next song unlocks tomorrow.")
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Johnny B. Goode")).not.toBeInTheDocument();
    vi.restoreAllMocks();
  });

  test("switches to the rated song when the API says today's song was already rated elsewhere", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return new Response(
          '"Today\'s song is already rated. The next song unlocks tomorrow."',
          { status: 400, headers: { "x-error-code": "already-rated-today" } }
        );
      }
      selectionCalls++;
      // Another tab rated a different song since this page loaded.
      const payload =
        selectionCalls === 1
          ? mockSong
          : {
              ...mockNextSong,
              rated_today: true,
              rating: 4,
              note: "From the other tab",
              has_next_song: true,
              unlocks_at: "2026-12-13T05:00:00Z",
            };
      return { ok: true, status: 200, json: async () => payload } as Response;
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 4 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(screen.getByText("From the other tab")).toBeVisible();
    expect(screen.getByText("Next song unlocks tomorrow.")).toBeVisible();
    expect(screen.queryByText("Rate this Song")).not.toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test("keeps the form and shows the message for a 400 that is not the already-rated refusal", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return new Response('"Only today\'s song can be rated"', {
          status: 400,
        });
      }
      selectionCalls++;
      return { ok: true, status: 200, json: async () => mockSong } as Response;
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 4 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    expect(
      await screen.findByText("Only today's song can be rated")
    ).toBeInTheDocument();
    expect(screen.getByText("Rate this Song")).toBeInTheDocument();
    // No second load of the selection.
    expect(selectionCalls).toBe(1);
  });
  test("keeps the same player and cover mounted through saving and the follow-up refresh", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return { ok: true, status: 201, json: async () => "ok" } as Response;
      }
      selectionCalls++;
      const payload =
        selectionCalls === 1
          ? mockSong
          : {
              ...mockSong,
              rated_today: true,
              rating: 5,
              note: null,
              has_next_song: true,
              unlocks_at: "2026-12-13T05:00:00Z",
            };
      return { ok: true, status: 200, json: async () => payload } as Response;
    });

    render(<Home />);
    const player = await screen.findByTitle("Johnny B. Goode - Chuck Berry");
    const cover = screen.getByAltText("Berry Is On Top cover");
    const playerSrc = player.getAttribute("src");

    fireEvent.click(screen.getByLabelText("Rate 5 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    // Rated at once: the music being listened to must not restart.
    expect(
      await screen.findByRole("img", { name: "Your rating: 5 out of 5" })
    ).toBeVisible();
    expect(screen.getByTitle("Johnny B. Goode - Chuck Berry")).toBe(player);
    expect(screen.getByAltText("Berry Is On Top cover")).toBe(cover);

    // And again once the API's own answer has landed.
    await waitFor(() => expect(selectionCalls).toBe(2));
    expect(
      await screen.findByText("Next song unlocks tomorrow.")
    ).toBeVisible();
    expect(screen.getByTitle("Johnny B. Goode - Chuck Berry")).toBe(player);
    expect(screen.getByAltText("Berry Is On Top cover")).toBe(cover);
    expect(player.isConnected).toBe(true);
    expect(cover.isConnected).toBe(true);
    expect(player.getAttribute("src")).toBe(playerSrc);
    expect(document.querySelectorAll("iframe")).toHaveLength(1);
  });

  test("an already-rated refusal leaves no stale form behind once the next day's song comes", async () => {
    let selectionCalls = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return new Response('"Today\'s song is already rated."', {
          status: 400,
          headers: { "x-error-code": "already-rated-today" },
        });
      }
      selectionCalls++;
      const payload =
        selectionCalls === 1
          ? mockSong
          : selectionCalls === 2
            ? {
                ...mockSong,
                rated_today: true,
                rating: 2,
                note: "From the other tab",
                has_next_song: true,
                unlocks_at: "2026-12-13T05:00:00Z",
              }
            : { ...mockNextSong, rated_today: false, rating: null, note: null };
      return { ok: true, status: 200, json: async () => payload } as Response;
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 4 stars"));
    fireEvent.change(
      screen.getByPlaceholderText(
        "Add private notes about this song (optional)..."
      ),
      { target: { value: "Typed before the refusal" } }
    );
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    // The page switches to what the other tab rated, with no error on show.
    expect(await screen.findByText("From the other tab")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    // Next day: a new song with a clean form.
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByText("Whole Lotta Love")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByPlaceholderText(
        "Add private notes about this song (optional)..."
      )
    ).toHaveValue("");
    for (let i = 1; i <= 5; i++) {
      expect(
        screen.getByLabelText(`Rate ${i} star${i > 1 ? "s" : ""}`)
      ).toHaveAttribute("aria-pressed", "false");
    }
    vi.restoreAllMocks();
  });

  test("does not refresh the history when saving fails", async () => {
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return new Response('"Nope"', { status: 400 });
      }
      return { ok: true, status: 200, json: async () => mockSong } as Response;
    });

    render(<Home />);
    await screen.findByText("Johnny B. Goode");
    fireEvent.click(screen.getByLabelText("Rate 4 stars"));
    fireEvent.click(screen.getByRole("button", { name: /Save to diary/i }));

    expect(await screen.findByText("Nope")).toBeInTheDocument();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();
  });
});
