import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { simulateLogin, simulateLogout } from "../__tests__/mocks/firebase";
import { useNotificationInbox } from "./useNotificationInbox";
import { compareNotifications, restoreNotifications } from "./notificationInboxDeletion";
import type { Notification } from "@shared/types";

const state = vi.hoisted(() => ({ user: { uid: "a", isAnonymous: false }, list: vi.fn(), markRead: vi.fn(), remove: vi.fn() }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock("../services/webNotifications", () => ({
  createWebNotificationClient: () => ({ list: state.list, markRead: state.markRead, delete: state.remove }),
}));

const row = (id: string, createdAt: number) => ({ id, createdAt, message: id, read: false }) as unknown as Notification;
const ids = (items: Notification[]) => items.map(item => item.id);
const deferred = <T,>() => { let resolve!: (value: T) => void, reject!: (error: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

beforeEach(() => {
  vi.clearAllMocks();
  simulateLogin({ uid: "a" });
  state.user = { uid: "a", isAnonymous: false };
  state.list.mockResolvedValue({ items: [row("n3", 300), row("n2", 200), row("n1", 100)], nextCursor: null });
  state.remove.mockImplementation(async (batch: string[]) => ({ ids: batch }));
});
afterEach(() => { cleanup(); simulateLogout(); });

async function loaded() {
  const hook = renderHook(() => useNotificationInbox());
  await waitFor(() => expect(hook.result.current.items).toHaveLength(3));
  return hook;
}

it("removes rows immediately and sends deletes made within 300 ms as one batch", async () => {
  const { result } = await loaded();
  act(() => { result.current.remove("n3"); });
  act(() => { result.current.remove("n1"); });
  expect(ids(result.current.items)).toEqual(["n2"]);
  expect(state.remove).not.toHaveBeenCalled();
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
  expect(state.remove).toHaveBeenCalledWith(["n3", "n1"]);
  expect(result.current.deleteFailed).toBe(false);
});

it("splits large deletions into batches of at most 20 ids", async () => {
  const many = Array.from({ length: 25 }, (_, n) => row(`m${String(n).padStart(2, "0")}`, 1000 - n));
  state.list.mockResolvedValue({ items: many, nextCursor: null });
  const { result } = renderHook(() => useNotificationInbox());
  await waitFor(() => expect(result.current.items).toHaveLength(25));
  act(() => { for (const item of many) result.current.remove(item.id); });
  expect(result.current.items).toHaveLength(0);
  expect(state.remove).toHaveBeenCalledTimes(1);
  expect(state.remove.mock.calls[0][0]).toHaveLength(20);
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(2));
  expect(state.remove.mock.calls[1][0]).toHaveLength(5);
});

it("restores failed rows to their original order and reports a delete error separate from load errors", async () => {
  state.remove.mockRejectedValueOnce(new Error("offline"));
  const { result } = await loaded();
  act(() => { result.current.remove("n2"); });
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
  await waitFor(() => expect(result.current.deleteFailed).toBe(true));
  expect(ids(result.current.items)).toEqual(["n3", "n2", "n1"]);
  expect(result.current.failed).toBe(false);
  act(() => { result.current.remove("n1"); });
  expect(result.current.deleteFailed).toBe(false);
});

it("restores only the ids the server did not confirm", async () => {
  state.remove.mockResolvedValueOnce({ ids: ["n3"] });
  const { result } = await loaded();
  act(() => { result.current.remove("n3"); result.current.remove("n1"); });
  await waitFor(() => expect(result.current.deleteFailed).toBe(true));
  expect(ids(result.current.items)).toEqual(["n2", "n1"]);
});

it("restores a failed row from the second loaded page into its place", async () => {
  state.list.mockImplementation(async (cursor?: string) => cursor === "p2"
    ? { items: [row("b2", 50), row("b1", 40)], nextCursor: null }
    : { items: [row("a2", 200), row("a1", 100)], nextCursor: "p2" });
  const { result } = renderHook(() => useNotificationInbox());
  await waitFor(() => expect(result.current.items).toHaveLength(2));
  await act(async () => result.current.more());
  expect(ids(result.current.items)).toEqual(["a2", "a1", "b2", "b1"]);
  state.remove.mockRejectedValueOnce(new Error("offline"));
  act(() => { result.current.remove("b2"); result.current.remove("a2"); });
  expect(ids(result.current.items)).toEqual(["a1", "b1"]);
  await waitFor(() => expect(result.current.deleteFailed).toBe(true));
  expect(ids(result.current.items)).toEqual(["a2", "a1", "b2", "b1"]);
});

it("does not resurrect a deleted row from a read that started before the delete", async () => {
  const { result } = await loaded();
  const slow = deferred<unknown>();
  state.list.mockReturnValueOnce(slow.promise);
  act(() => { void result.current.refresh(); });
  act(() => { result.current.remove("n2"); });
  await waitFor(() => expect(state.remove).toHaveBeenCalledWith(["n2"]));
  await act(async () => slow.resolve({ items: [row("n3", 300), row("n2", 200), row("n1", 100)], nextCursor: null }));
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
  // 확정된 뒤 다시 읽어도 되살아나지 않는다(서버 배포 전 캐시된 응답 포함).
  await act(async () => result.current.refresh());
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
});

it("does not resurrect a deleted row from a more() page that was in flight", async () => {
  state.list.mockResolvedValueOnce({ items: [row("a1", 100)], nextCursor: "p2" });
  const { result } = renderHook(() => useNotificationInbox());
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  const slow = deferred<unknown>();
  state.list.mockReturnValueOnce(slow.promise);
  act(() => { void result.current.more(); });
  act(() => { result.current.remove("a1"); });
  await act(async () => slow.resolve({ items: [row("a1", 100), row("b1", 50)], nextCursor: null }));
  expect(ids(result.current.items)).toEqual(["b1"]);
});

it("discards the pending batch when the account changes and ignores late responses", async () => {
  const { result, rerender } = await loaded();
  act(() => { result.current.remove("n3"); });
  simulateLogin({ uid: "b" });
  state.user = { uid: "b", isAnonymous: false };
  state.list.mockResolvedValue({ items: [row("other", 10)], nextCursor: null });
  rerender();
  await waitFor(() => expect(ids(result.current.items)).toEqual(["other"]));
  await new Promise(resolve => setTimeout(resolve, 400));
  expect(state.remove).not.toHaveBeenCalled();
  expect(result.current.deleteFailed).toBe(false);
});

it("ignores a failure that arrives after the account changed", async () => {
  const slow = deferred<unknown>();
  state.remove.mockReturnValueOnce(slow.promise);
  const { result, rerender } = await loaded();
  act(() => { result.current.remove("n3"); });
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
  simulateLogin({ uid: "b" });
  state.user = { uid: "b", isAnonymous: false };
  state.list.mockResolvedValue({ items: [row("other", 10)], nextCursor: null });
  rerender();
  await waitFor(() => expect(ids(result.current.items)).toEqual(["other"]));
  await act(async () => slow.reject(new Error("late")));
  expect(ids(result.current.items)).toEqual(["other"]);
  expect(result.current.deleteFailed).toBe(false);
});

it("sends the pending batch immediately on unmount and when the page is hidden", async () => {
  const first = await loaded();
  act(() => { first.result.current.remove("n3"); });
  first.unmount();
  expect(state.remove).toHaveBeenCalledWith(["n3"]);

  const second = await loaded();
  act(() => { second.result.current.remove("n2"); });
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  expect(state.remove).toHaveBeenLastCalledWith(["n2"]);
});

it("follows empty pages up to three times, then keeps the cursor for load more", async () => {
  const { result } = await loaded();
  act(() => { result.current.remove("n3"); result.current.remove("n2"); result.current.remove("n1"); });
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
  // 서버가 숨긴 행을 건너뛰어 빈 페이지 + 커서를 준다.
  state.list.mockReset();
  state.list.mockResolvedValue({ items: [], nextCursor: "c" });
  await act(async () => result.current.refresh());
  expect(state.list).toHaveBeenCalledTimes(4);
  expect(result.current.items).toEqual([]);
  expect(result.current.hasMore).toBe(true);
  state.list.mockReset();
  state.list.mockResolvedValueOnce({ items: [], nextCursor: "d" }).mockResolvedValueOnce({ items: [row("old", 1)], nextCursor: null });
  await act(async () => result.current.more());
  expect(state.list).toHaveBeenCalledTimes(2);
  expect(ids(result.current.items)).toEqual(["old"]);
  expect(result.current.hasMore).toBe(false);
});

it("orders restored rows by createdAt desc then id desc", () => {
  const items = [row("c", 300), row("a", 100)];
  expect(ids(restoreNotifications(items, [row("b2", 200), row("b1", 200), row("z", 50)]))).toEqual(["c", "b2", "b1", "a", "z"]);
  expect(compareNotifications(row("x", 5), row("y", 5))).toBeGreaterThan(0);
});

it("does not restore a pending row that a newer fetch no longer returns when the delete fails", async () => {
  const slow = deferred<unknown>();
  state.remove.mockReturnValueOnce(slow.promise);
  const { result } = await loaded();
  act(() => { result.current.remove("n2"); });
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
  // 접근이 철회되어 서버가 n2 를 조회 결과에서 뺀다.
  state.list.mockResolvedValue({ items: [row("n3", 300), row("n1", 100)], nextCursor: null });
  await act(async () => result.current.refresh());
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
  await act(async () => slow.reject(new Error("offline")));
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
  expect(result.current.deleteFailed).toBe(true);
});

it("still restores a failed row that a newer fetch keeps returning", async () => {
  const slow = deferred<unknown>();
  state.remove.mockReturnValueOnce(slow.promise);
  const { result } = await loaded();
  act(() => { result.current.remove("n2"); });
  await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
  await act(async () => result.current.refresh());
  expect(ids(result.current.items)).toEqual(["n3", "n1"]);
  await act(async () => slow.reject(new Error("offline")));
  expect(ids(result.current.items)).toEqual(["n3", "n2", "n1"]);
});

it("ignores a late load-more response from the previous account", async () => {
  state.list.mockResolvedValueOnce({ items: [row("a1", 100)], nextCursor: "p2" });
  const { result, rerender } = renderHook(() => useNotificationInbox());
  await waitFor(() => expect(result.current.items).toHaveLength(1));
  const slow = deferred<unknown>();
  state.list.mockReturnValueOnce(slow.promise);
  act(() => { void result.current.more(); });
  simulateLogin({ uid: "b" });
  state.user = { uid: "b", isAnonymous: false };
  state.list.mockResolvedValue({ items: [row("b1", 10)], nextCursor: "q2" });
  rerender();
  await waitFor(() => expect(ids(result.current.items)).toEqual(["b1"]));
  await act(async () => slow.resolve({ items: [row("a2", 50)], nextCursor: null }));
  expect(ids(result.current.items)).toEqual(["b1"]);
  expect(result.current.hasMore).toBe(true);
  // 이전 세션 응답이 새 알림함의 페이지 깊이를 늘리지 않는다 — 신호 재조회가 1페이지만 읽는다.
  state.list.mockClear();
  await act(async () => result.current.refresh());
  expect(state.list).toHaveBeenCalledTimes(1);
});
