import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { FirebaseError } from "firebase/app";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Activity } from "@shared/types";
import { loadActivityDiscovery, type DiscoveryActivity } from "../../../services/activityDiscovery";
import { track } from "../../../services/analytics";
import { logClientError } from "../../../services/errorLogger";
import { RetainedPageContext } from "../../../contexts/RetainedPageContext";
import { TrainingLogSearchField, TrainingLogSearchResults } from "./TrainingLogSearch";
import { useTrainingLogSearch } from "./useTrainingLogSearch";

const auth = vi.hoisted(() => ({ user: { uid: "owner" } }));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../../services/activityDiscovery", () => ({ loadActivityDiscovery: vi.fn() }));
vi.mock("../../../services/analytics", () => ({ track: vi.fn(), trackEmbedded: vi.fn() }));
vi.mock("../../../services/errorLogger", () => ({ logClientError: vi.fn() }));

const activity = (id: string, description: string, startTime = 10): DiscoveryActivity =>
  ({ id, description, startTime, type: "Ride", userId: "owner" }) as DiscoveryActivity;
const page = (items: DiscoveryActivity[], nextCursor: string | null = null) =>
  ({ items, nextCursor }) as Awaited<ReturnType<typeof loadActivityDiscovery>>;
const reads = vi.mocked(loadActivityDiscovery);
const events = () => vi.mocked(track).mock.calls.filter(([name]) => name === "search_results");
const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;

beforeEach(() => {
  vi.useFakeTimers();
  reads.mockReset();
  vi.mocked(track).mockClear();
  vi.mocked(logClientError).mockClear();
});

afterEach(() => vi.useRealTimers());

describe("training log search", () => {
  it("waits for composition and searches self with one token, then merges only matching titles across pages", async () => {
    const local = activity("local", "SuperMATCH 서울", 30);
    const old = activity("old", "Match 서울 overnight");
    const older = activity("older", "match 서울 earlier", 1);
    reads.mockResolvedValueOnce(page([old, local, activity("nickname", "서울 commute"), activity("stale", "Match Japan")], "ad1.next"))
      .mockResolvedValueOnce(page([old, older]));
    function Log() {
      const search = useTrainingLogSearch([local], "all");
      return <><TrainingLogSearchField search={search} /><TrainingLogSearchResults search={search} /></>;
    }
    render(<MemoryRouter><Log /></MemoryRouter>);
    const field = screen.getByTestId("P1-1-2");
    fireEvent.compositionStart(field);
    fireEvent.change(field, { target: { value: "Mat" } });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(reads).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "MATCH, 서울" } });
    fireEvent.compositionEnd(field);
    expect(screen.getByRole("link", { name: /SuperMATCH 서울/ })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(999));
    expect(reads).not.toHaveBeenCalled();
    expect(events()).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(reads).toHaveBeenCalledExactlyOnceWith(expect.anything(), { scope: "self", keyword: "match", limit: 20 }, expect.any(AbortSignal));
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByRole("link", { name: /Match 서울 overnight/ })).toHaveAttribute("href", expect.stringContaining("/activity/old"));
    expect(events()).toEqual([["search_results", {
      category: "training_log", source: "page", count: 2, zero: false, has_more: true,
      q_len: 9, page_location: window.location.origin,
    }]]);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "더보기" })));
    expect(reads).toHaveBeenLastCalledWith(expect.anything(), { scope: "self", keyword: "match", limit: 20, cursor: "ad1.next" }, expect.any(AbortSignal));
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(screen.getByRole("link", { name: /match 서울 earlier/ })).toBeInTheDocument();
    expect(events()).toHaveLength(1);
  });

  it("drops a superseded response and retains a cursor even if title filtering leaves the page empty", async () => {
    let finish!: (value: ReturnType<typeof page>) => void;
    reads.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(page([activity("nickname", "commute")], "ad1.continue"))
      .mockResolvedValueOnce(page([activity("later", "Second route")]));
    const { result } = renderHook(() => useTrainingLogSearch([], "all"), { wrapper });
    act(() => result.current.change("first"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    const firstSignal = reads.mock.calls[0]?.[2];
    act(() => result.current.change("second"));
    expect(firstSignal?.aborted).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    await act(async () => finish(page([activity("old", "First route")])));
    expect(result.current.rows).toHaveLength(0);
    expect(result.current.hasMore).toBe(true);
    expect(events()[0]?.[1]).toMatchObject({ count: 0, zero: false, has_more: true });
    await act(async () => result.current.loadMore());
    expect(result.current.rows.map(row => row.id)).toEqual(["later"]);
    expect(events()).toHaveLength(1);
  });
  it("reuses the loaded page when a retained workout log becomes visible again", async () => {
    reads.mockResolvedValue(page([activity("found", "Ride route")], "ad1.next"));
    function Log({ visible }: { visible: boolean }) {
      return <RetainedPageContext.Provider value={visible}><SearchLog /></RetainedPageContext.Provider>;
    }
    function SearchLog() {
      const search = useTrainingLogSearch([], "all");
      return <><TrainingLogSearchField search={search} /><TrainingLogSearchResults search={search} /></>;
    }
    const view = render(<MemoryRouter><Log visible /></MemoryRouter>);
    fireEvent.change(screen.getByTestId("P1-1-2"), { target: { value: "ride" } });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("link", { name: /Ride route/ })).toBeInTheDocument();
    view.rerender(<MemoryRouter><Log visible={false} /></MemoryRouter>);
    view.rerender(<MemoryRouter><Log visible /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /Ride route/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "더보기" })).toBeEnabled();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(events()).toHaveLength(1);
  });

  it.each([
    ["2026-12-08", ["dec8"]],
    ["2026-12", ["dec12", "dec8"]],
    ["bc12", ["AbC12x"]],
    ["morning", ["dec8"]],
  ])("finds loaded records by date or activity ID as well as by title (#2337): %s", async (query, expected) => {
    reads.mockResolvedValue(page([]));
    const at = (iso: string) => Date.parse(`${iso}+09:00`);
    const month = [
      activity("dec8", "Morning ride", at("2026-12-08T07:00:00")),
      activity("dec12", "Evening ride", at("2026-12-12T19:00:00")),
      // 같은 숫자를 다른 순서로 가진 날짜는 걸리지 않는다
      activity("aug12", "Old ride", at("2026-08-12T00:30:00")),
      activity("AbC12x", "Commute", at("2026-11-30T23:00:00")),
    ];
    const { result } = renderHook(() => useTrainingLogSearch(month, "all"), { wrapper });
    act(() => result.current.change(query));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(result.current.rows.map(row => row.id)).toEqual(expected);
  });

  it("reports a web lookup failure without including the search text and retries the first page", async () => {
    reads.mockRejectedValueOnce(new FirebaseError("functions/unavailable", "Sensitive title"))
      .mockResolvedValueOnce(page([activity("found", "Sensitive title")]));
    const { result } = renderHook(() => useTrainingLogSearch([], "all"), { wrapper });
    act(() => result.current.change("Sensitive title"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(result.current.error).toBe(true);
    expect(logClientError).toHaveBeenCalledExactlyOnceWith("TrainingLogPage.searchActivities", new Error("activity_discovery_failed"),
      { scope: "self", continuation: false, code: "functions/unavailable" }, expect.anything(), auth.user);
    expect(events()).toHaveLength(0);
    await act(async () => result.current.retry());
    expect(result.current.rows.map(row => row.id)).toEqual(["found"]);
    expect(result.current.error).toBe(false);
    expect(events()).toHaveLength(1);
  });

});
