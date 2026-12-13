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

  test("successfully submits rating and note, and re-fetches to load the next song", async () => {
    let callCount = 0;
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
        callCount++;
        const returnedSong = callCount === 1 ? mockSong : mockNextSong;
        return {
          ok: true,
          status: 200,
          json: async () => returnedSong,
        } as Response;
      }
      return { ok: false, status: 404 } as Response;
    });

    render(<Home />);

    // 1. Initial song loading
    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();

    // 2. Click 5 stars
    const star5 = screen.getByLabelText("Rate 5 stars");
    fireEvent.click(star5);

    // 3. Type note
    const noteTextarea = screen.getByPlaceholderText(
      "Add private notes about this song (optional)..."
    );
    fireEvent.change(noteTextarea, {
      target: { value: "Incredible guitar solo!" },
    });

    // 4. Submit
    const submitBtn = screen.getByRole("button", { name: /Save to diary/i });
    fireEvent.click(submitBtn);

    // 5. Verification of success message and transition to next song
    await waitFor(() => {
      expect(
        screen.getByText("Success! Loading next selection...")
      ).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText("Whole Lotta Love")).toBeInTheDocument();
    });
    // The header streak is told to refresh once the rating is saved.
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Led Zeppelin")).toBeInTheDocument();
    expect(screen.getByText("1960s")).toBeInTheDocument();
    expect(screen.getByText("Hard Rock")).toBeInTheDocument();
    expect(screen.getByText("Classic Rock")).toBeInTheDocument();
    expect(screen.queryByText("Johnny B. Goode")).not.toBeInTheDocument();

    // The player switched to the next song and the old one is gone
    const nextPlayer = screen.getByTitle("Whole Lotta Love - Led Zeppelin");
    expect(nextPlayer.tagName).toBe("IFRAME");
    expect(nextPlayer).toHaveAttribute(
      "src",
      `https://www.youtube-nocookie.com/embed/${mockNextSong.youtube_id}`
    );
    expect(
      screen.queryByTitle("Johnny B. Goode - Chuck Berry")
    ).not.toBeInTheDocument();
    expect(document.querySelectorAll("iframe")).toHaveLength(1);

    // The rating form and note field should be cleared on the newly mounted element
    const noteTextareaAfter = screen.getByPlaceholderText(
      "Add private notes about this song (optional)..."
    );
    expect(noteTextareaAfter).toHaveValue("");
  });

  test("saving the last song refreshes the history and ends on all caught up", async () => {
    let callCount = 0;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const urlStr = typeof url === "string" ? url : (url as Request).url || "";
      if (urlStr.includes("/api/ratings") && init?.method === "POST") {
        return {
          ok: true,
          status: 201,
          json: async () => "Rating saved",
        } as Response;
      }
      if (urlStr.includes("/api/daily_selection")) {
        callCount++;
        if (callCount === 1) {
          return {
            ok: true,
            status: 200,
            json: async () => mockSong,
          } as Response;
        } else {
          return {
            ok: false,
            status: 404,
            json: async () => "No song found",
          } as Response;
        }
      }
      return { ok: false, status: 404 } as Response;
    });

    render(<Home />);

    // 1. Initial song loading
    await waitFor(() => {
      expect(
        screen.queryByText("Loading today's selection...")
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText("Johnny B. Goode")).toBeInTheDocument();

    // 2. Click 5 stars and submit
    const star5 = screen.getByLabelText("Rate 5 stars");
    fireEvent.click(star5);

    const submitBtn = screen.getByRole("button", { name: /Save to diary/i });
    fireEvent.click(submitBtn);

    // 3. Verification of "no song" view after success
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 2, name: "All caught up" })
      ).toBeInTheDocument();
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Johnny B. Goode")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Success! Loading next selection...")
    ).not.toBeInTheDocument();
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
