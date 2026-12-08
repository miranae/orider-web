import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Activity } from "@shared/types";
import { loadActivityDiscovery, type DiscoveryActivity } from "../../../services/activityDiscovery";
import { track } from "../../../services/analytics";
import { TrainingLogSearchField, TrainingLogSearchResults } from "./TrainingLogSearch";
import { useTrainingLogSearch } from "./useTrainingLogSearch";

const auth = vi.hoisted(() => ({ user: { uid: "owner" } }));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../../services/activityDiscovery", () => ({ loadActivityDiscovery: vi.fn() }));
vi.mock("../../../services/analytics", () => ({ track: vi.fn(), trackEmbedded: vi.fn() }));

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
});
