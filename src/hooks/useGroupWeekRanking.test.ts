import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockCallableInvocations, setCallableImplementation } from "../__tests__/mocks/firebase";
import { auth, ensureAppCheckReady } from "../services/firebase";
import { useGroupWeekRanking } from "./useGroupWeekRanking";
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: "viewer" } }) }));
beforeEach(() => {
  Object.assign(auth, { currentUser: { uid: "viewer" } });
  vi.mocked(ensureAppCheckReady).mockReset().mockResolvedValue(undefined);
  mockCallableInvocations.length = 0;
});
describe("week ranking pages", () => {
  it("loads only the first page until explicit action, preserves rows on failure and retries the cursor", async () => {
    const cursor = { phase: "members", userId: "", value: 0, metric: "distance", weekStartAt: 1 };
    let attempts = 0;
    setCallableImplementation("getGroupWeekRanking", request => {
      if ((request as { cursor?: unknown }).cursor) {
        if (++attempts === 1) throw new Error("offline");
        return { data: { entries: [{ userId: "zero", nickname: "Zero", distance: 0 }], nextCursor: null } };
      }
      return { data: { entries: [{ userId: "rider", nickname: "Rider", distance: 100 }], nextCursor: cursor } };
    });
    const { result } = renderHook(() => useGroupWeekRanking("club", "distance"));
    await waitFor(() => expect(result.current.entries).toHaveLength(1));
    expect(mockCallableInvocations).toHaveLength(1);
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.moreError).toBe(true); expect(result.current.entries).toHaveLength(1); expect(result.current.hasMore).toBe(true);
    await act(async () => { await result.current.loadMore(); });
    expect(result.current.entries.map(entry => entry.userId)).toEqual(["rider", "zero"]);
    expect(result.current.hasMore).toBe(false);
    expect(mockCallableInvocations.filter(call => call.name === "getGroupWeekRanking").map(call => call.data)).toEqual([
      { groupId: "club", metric: "distance", pageSize: 20, aggregationStatusVersion: 1 },
      { groupId: "club", metric: "distance", pageSize: 20, aggregationStatusVersion: 1, cursor },
      { groupId: "club", metric: "distance", pageSize: 20, aggregationStatusVersion: 1, cursor },
    ]);
  });
  it("passes an opaque cursor intact and restarts when its repair revision expires", async () => {
    const cursor = { phase: "scores", userId: "", value: 0, metric: "distance", weekStartAt: 1,
      revision: 1, membershipVersion: 1, repairRevision: "b".repeat(64), position: "opaque" };
    let firstPages = 0;
    setCallableImplementation("getGroupWeekRanking", request => {
      if ((request as { cursor?: unknown }).cursor) {
        throw Object.assign(new Error("group_ranking_changed"), { code: "functions/failed-precondition" });
      }
      if (++firstPages === 1) return { data: {
        entries: [{ userId: "old-first" }], nextCursor: cursor, aggregationStatus: { ranking: "partial" },
      } };
      return { data: { nextCursor: null, aggregationStatus: { ranking: "pending" } } };
    });
    const { result } = renderHook(() => useGroupWeekRanking("club", "distance"));
    await waitFor(() => expect(result.current.aggregationStatus).toBe("partial"));
    await act(async () => { await result.current.loadMore(); });
    await waitFor(() => expect(result.current.aggregationStatus).toBe("pending"));
    expect(result.current.entries).toEqual([]);
    expect(result.current.error).toBe(false);
    expect(result.current.hasMore).toBe(false);
    const firstRequest = { groupId: "club", metric: "distance", pageSize: 20, aggregationStatusVersion: 1 };
    expect(mockCallableInvocations.map(call => call.data)).toEqual([firstRequest, { ...firstRequest, cursor }, firstRequest]);
  });
  it("discards old metric responses and clears old rows while the new metric loads", async () => {
    let resolve!: (response: unknown) => void;
    setCallableImplementation("getGroupWeekRanking", request => (request as { metric: string }).metric === "distance"
      ? new Promise(done => { resolve = done; }) : { data: { entries: [{ userId: "time" }], nextCursor: null } });
    const { result, rerender } = renderHook(({ metric }) => useGroupWeekRanking("club", metric), { initialProps: { metric: "distance" as "distance" | "time" } });
    await waitFor(() => expect(mockCallableInvocations).toHaveLength(1));
    rerender({ metric: "time" });
    await waitFor(() => expect(result.current.entries[0]?.userId).toBe("time"));
    await act(async () => { resolve({ data: { entries: [{ userId: "old" }], nextCursor: null } }); });
    expect(result.current.entries[0].userId).toBe("time");
  });
});
