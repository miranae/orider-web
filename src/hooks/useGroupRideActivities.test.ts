import { act, renderHook, waitFor } from "@testing-library/react";
import type { User } from "firebase/auth";
import { useGroupRideActivities } from "./useGroupRideActivities";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { createMockActivity } from "../__tests__/fixtures/mockData";
vi.mock("../services/activityDiscovery", () => ({ loadActivityDiscovery: vi.fn() }));
const owner = { uid: "owner" } as User;
const page = (ids: string[], cursor: string | null = null) => ({ items: ids.map(id => createMockActivity({ id })), nextCursor: cursor, exhausted: !cursor, scannedCount: 20, totalCount: null, expiresAt: Date.now() + 600000, order: "startTime_desc" as const, includesUndated: false, consistency: "current_authorized_seek_pages" as const });
beforeEach(() => { vi.mocked(loadActivityDiscovery).mockReset(); });
it("continues an empty authorized page and deduplicates later records", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page([], "first")).mockResolvedValueOnce(page(["a"], "next")).mockResolvedValueOnce(page(["a", "b"]));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  expect(result.current.activities).toEqual([]);
  await act(async () => result.current.loadMore());
  await act(async () => result.current.loadMore());
  expect(result.current.activities.map(a => a.id)).toEqual(["a", "b"]);
  expect(result.current.hasMore).toBe(false);
});
it("does not append an old page into another authentication session", async () => {
  let resolve!: (value: ReturnType<typeof page>) => void;
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["a"], "next")).mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockResolvedValueOnce(page(["new"]));
  const { result, rerender } = renderHook(({ user }) => useGroupRideActivities("ride", user), { initialProps: { user: owner } });
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.loadMore(); });
  rerender({ user: { uid: "owner" } as User });
  expect(result.current.activities).toEqual([]);
  await act(async () => { resolve(page(["old"])); await pending; });
  await waitFor(() => expect(result.current.activities.map(a => a.id)).toEqual(["new"]));
});
it("discards the observed pages after an in-app privacy change", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["hidden"])).mockResolvedValueOnce(page([]));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.activities).toHaveLength(1));
  act(() => window.dispatchEvent(new CustomEvent("orider:activity-safety-changed")));
  expect(result.current.activities).toEqual([]);
  await waitFor(() => expect(result.current.loading).toBe(false));
});
it("ignores unrelated activity, author and viewer events, and refreshes an affected author", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValue(page(["ride-activity"]));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.activities).toHaveLength(1));
  const author = result.current.activities[0]!.userId;
  const announce = (type: string, detail: object) => window.dispatchEvent(new CustomEvent(type, { detail }));
  act(() => {
    announce("orider:activity-content-changed", { activityId: "other-ride", membershipMayChange: false });
    announce("orider:activity-safety-changed", { targetUid: "other-author", blocked: true });
    announce("orider:activity-safety-changed", { uid: "other-viewer", targetUid: author });
  });
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(1);
  await act(async () => { announce("orider:activity-safety-changed", { uid: owner.uid, targetUid: author }); });
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(2);
});
it("allows an absent rider to reappear after unblocking or a visibility change", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["current"]))
    .mockResolvedValueOnce(page(["current", "unblocked"]))
    .mockResolvedValueOnce(page(["current", "unblocked", "newly-visible"]));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.activities).toHaveLength(1));
  const announce = (type: string, detail: object) => window.dispatchEvent(new CustomEvent(type, { detail }));
  await act(async () => { announce("orider:activity-safety-changed", { uid: owner.uid, targetUid: "absent-author", blocked: false }); });
  await waitFor(() => expect(result.current.activities.map(activity => activity.id)).toContain("unblocked"));
  act(() => announce("orider:activity-content-changed", { activityId: "other-ride", membershipMayChange: true, groupRideId: "another-ride" }));
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(2);
  await act(async () => { announce("orider:activity-content-changed", { activityId: "newly-visible", membershipMayChange: true, groupRideId: "ride" }); });
  await waitFor(() => expect(result.current.activities.map(activity => activity.id)).toContain("newly-visible"));
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(3);
});
it("removes only the hidden rider and discards it from an overlapping continuation", async () => {
  let resolve!: (value: ReturnType<typeof page>) => void;
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["hide", "retain"], "next"))
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.loadMore(); });
  act(() => window.dispatchEvent(new CustomEvent("orider:activity-safety-changed", {
    detail: { uid: owner.uid, activityId: "hide", hidden: true },
  })));
  expect(result.current.activities.map(activity => activity.id)).toEqual(["retain"]);
  await act(async () => { resolve(page(["hide", "appended"])); await pending; });
  expect(result.current.activities.map(activity => activity.id)).toEqual(["retain", "appended"]);
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(2);
});
it("keeps an access-denied activity out of an overlapping continuation", async () => {
  let resolve!: (value: ReturnType<typeof page>) => void;
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["denied", "retain"], "next"))
    .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  let pending!: Promise<void>;
  act(() => { pending = result.current.loadMore(); });
  act(() => result.current.removeActivity("denied"));
  expect(result.current.activities.map(activity => activity.id)).toEqual(["retain"]);
  await act(async () => { resolve(page(["denied", "appended"])); await pending; });
  expect(result.current.activities.map(activity => activity.id)).toEqual(["retain", "appended"]);
});
it("stops after the view budget without reporting a complete participant count", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValue(page([], "next"));
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  for (let i = 1; i < 10; i++) await act(async () => result.current.loadMore());
  expect(result.current.limited).toBe(true);
  expect(result.current.hasMore).toBe(false);
  await act(async () => result.current.loadMore());
  expect(loadActivityDiscovery).toHaveBeenCalledTimes(10);
});

it("removes earlier pages when the next request proves access was revoked", async () => {
  vi.mocked(loadActivityDiscovery).mockResolvedValueOnce(page(["private-later"], "next")).mockRejectedValueOnce({ code: "functions/permission-denied" });
  const { result } = renderHook(() => useGroupRideActivities("ride", owner));
  await waitFor(() => expect(result.current.hasMore).toBe(true));
  await act(async () => result.current.loadMore());
  expect(result.current.activities).toEqual([]);
  expect(result.current.error).toBe(true);
});
