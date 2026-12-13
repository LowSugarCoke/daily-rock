import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  HistoryProvider,
  useHistory,
  useRefreshOnMount,
} from "./history-context";
import { mockHistory } from "@/test/history-fixture";
import { SESSION_EXPIRED_MESSAGE, SessionExpiredError } from "./api";

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <HistoryProvider>{children}</HistoryProvider>
);

function respondWith(body: unknown, status = 200) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
  } as Response;
}

describe("HistoryProvider", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("starts loading, then holds the items", async () => {
    vi.mocked(fetch).mockResolvedValue(respondWith(mockHistory));

    const { result } = renderHook(() => useHistory(), { wrapper });
    expect(result.current).toMatchObject({
      items: [],
      loading: true,
      error: null,
    });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.items).toEqual(mockHistory);
    expect(result.current.error).toBeNull();
  });

  test("fetches once however many components read it", async () => {
    vi.mocked(fetch).mockResolvedValue(respondWith(mockHistory));

    const { result } = renderHook(() => [useHistory(), useHistory()] as const, {
      wrapper,
    });

    await waitFor(() => expect(result.current[0].loading).toBe(false));
    expect(result.current[1].items).toEqual(mockHistory);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test("reports the error message when the request fails", async () => {
    vi.mocked(fetch).mockResolvedValue(respondWith({}, 503));

    const { result } = renderHook(() => useHistory(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("HTTP error! status: 503");
    expect(result.current.items).toEqual([]);
  });

  test("reports a network failure", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));

    const { result } = renderHook(() => useHistory(), { wrapper });

    await waitFor(() => expect(result.current.error).toBe("offline"));
  });

  test("refresh() fetches again without going back to loading", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(respondWith(mockHistory.slice(1)))
      .mockResolvedValueOnce(respondWith(mockHistory));

    const { result } = renderHook(() => useHistory(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(2));

    let pending: Promise<void> = Promise.resolve();
    act(() => {
      pending = result.current.refresh();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.items).toHaveLength(2);

    await act(async () => {
      await pending;
    });
    expect(result.current.items).toEqual(mockHistory);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  test("a failed refresh keeps the history already loaded", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(respondWith(mockHistory))
      .mockResolvedValueOnce(respondWith({}, 500));

    const { result } = renderHook(() => useHistory(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(3));

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.items).toHaveLength(3);
    expect(result.current.error).toBeNull();
  });

  test("a refresh that finds the sign-in expired shows it instead of hiding it", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(respondWith(mockHistory));
    const { result } = renderHook(() => useHistory(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(3));

    vi.mocked(fetch).mockRejectedValueOnce(new SessionExpiredError());
    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.error).toBe(SESSION_EXPIRED_MESSAGE);
    expect(result.current.items).toHaveLength(3);
  });

  test("a later successful refresh clears the expired-sign-in error", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(respondWith(mockHistory));
    const { result } = renderHook(() => useHistory(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(3));
    vi.mocked(fetch).mockRejectedValueOnce(new SessionExpiredError());
    await act(async () => {
      await result.current.refresh();
    });

    vi.mocked(fetch).mockResolvedValueOnce(respondWith(mockHistory));
    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.error).toBeNull();
  });
  test("an older response never overwrites a newer one", async () => {
    let resolveFirst: (r: Response) => void = () => {};
    vi.mocked(fetch)
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        })
      )
      .mockResolvedValueOnce(respondWith(mockHistory));

    const { result } = renderHook(() => useHistory(), { wrapper });
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.items).toEqual(mockHistory);

    await act(async () => {
      resolveFirst(respondWith([]));
    });
    expect(result.current.items).toEqual(mockHistory);
  });

  test("a failed first load recovers on refresh()", async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(respondWith({}, 503))
      .mockResolvedValueOnce(respondWith(mockHistory));

    const { result } = renderHook(() => useHistory(), { wrapper });
    await waitFor(() => expect(result.current.error).not.toBeNull());

    await act(async () => {
      await result.current.refresh();
    });

    expect(result.current.items).toEqual(mockHistory);
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  describe("when the tab becomes visible", () => {
    function setVisibility(state: DocumentVisibilityState) {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test("fetches the history again", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(respondWith(mockHistory.slice(1)))
        .mockResolvedValueOnce(respondWith(mockHistory));

      const { result } = renderHook(() => useHistory(), { wrapper });
      await waitFor(() => expect(result.current.items).toHaveLength(2));

      await act(async () => {
        setVisibility("visible");
      });

      await waitFor(() => expect(result.current.items).toHaveLength(3));
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("does nothing while the tab is hidden", async () => {
      vi.mocked(fetch).mockResolvedValue(respondWith(mockHistory));

      const { result } = renderHook(() => useHistory(), { wrapper });
      await waitFor(() => expect(result.current.loading).toBe(false));

      await act(async () => {
        setVisibility("hidden");
      });

      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("stops listening once the provider unmounts", async () => {
      vi.mocked(fetch).mockResolvedValue(respondWith(mockHistory));

      const { result, unmount } = renderHook(() => useHistory(), { wrapper });
      await waitFor(() => expect(result.current.loading).toBe(false));
      unmount();

      setVisibility("visible");

      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe("useRefreshOnMount", () => {
    function Page() {
      useRefreshOnMount();
      const { items, error } = useHistory();
      return <p>{error ?? `${items.length} songs`}</p>;
    }

    function App({ open }: { open: boolean }) {
      return <HistoryProvider>{open && <Page />}</HistoryProvider>;
    }

    test("does not repeat the first fetch when the page opens during it", async () => {
      vi.mocked(fetch).mockResolvedValue(respondWith(mockHistory));

      render(<App open />);

      expect(await screen.findByText("3 songs")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    test("fetches again when the page opens after the history loaded", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(respondWith(mockHistory.slice(1)))
        .mockResolvedValueOnce(respondWith(mockHistory));

      const { rerender } = render(<App open={false} />);
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

      rerender(<App open />);

      expect(await screen.findByText("3 songs")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    test("recovers from a failed first load when the page opens", async () => {
      vi.mocked(fetch)
        .mockResolvedValueOnce(respondWith({}, 503))
        .mockResolvedValueOnce(respondWith(mockHistory));

      const { rerender } = render(<App open={false} />);
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      // Let the failure land before the page opens.
      await act(async () => {});

      rerender(<App open />);

      expect(await screen.findByText("3 songs")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });
  test("useHistory outside the provider says what is missing", () => {
    expect(() => renderHook(() => useHistory())).toThrow(
      "useHistory must be used inside a HistoryProvider"
    );
  });
});
