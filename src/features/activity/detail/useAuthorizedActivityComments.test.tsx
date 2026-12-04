import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { FirebaseServicesProvider, type FirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { clearPublicActivityDetails, isPublicActivityReceiptCurrent, readPublicActivityDetail, type PublicActivityReceipt } from "../../../services/publicActivityDetailCache";
import { announceActivityContentChange } from "../../../services/activityContentChanged";
import type { ActivityPublicAccessState } from "./ActivityPublicAccess";
import { useAuthorizedActivityComments } from "./useAuthorizedActivityComments";

vi.mock("firebase/firestore", async importOriginal => ({
  ...await importOriginal<typeof import("firebase/firestore")>(),
  doc: (_db: unknown, ...parts: string[]) => parts.join("/"),
  onSnapshot: (_ref: unknown, _options: unknown, next: (value: unknown) => void) => {
    next({ metadata: { fromCache: false }, data: () => ({ seq: 1 }) });
    return () => {};
  },
}));

function access(id: string, client: object, comments = [{ id: "comment", text: "current" }], receipt?: PublicActivityReceipt, commentCount = 2) {
  return { model: { activity: { id } }, session: { client, receipt, detail: { activity: { id, commentCount }, content: { comments } },
    revokeAccess: vi.fn() } } as unknown as ActivityPublicAccessState;
}

function authorizedFixture() {
  const services = { auth: { currentUser: { uid: "viewer", metadata: { lastSignInTime: "session" } } },
    firestore: { app: { options: {} } } } as unknown as FirebaseServices;
  const wrapper = ({ children }: { children: ReactNode }) => <FirebaseServicesProvider services={services}>{children}</FirebaseServicesProvider>;
  const authorize = (id: string, force = false) => {
    const detail = access(id, {}).session.detail!;
    return readPublicActivityDetail(services, id, async () => detail, { force });
  };
  return { services, wrapper, authorize };
}
describe("authorized comments controller", () => {
  it("keeps an empty intermediate page resumable and deduplicates later comments", async () => {
    const client = { comments: vi.fn().mockResolvedValueOnce({ comments: [], nextCursor: "next" }).mockResolvedValueOnce({ comments: [{ id: "c", text: "one" }, { id: "c", text: "one" }], nextCursor: null }) };
    const input = access("activity", client);
    const { result } = renderHook(() => useAuthorizedActivityComments(input));
    await act(async () => result.current.load());
    expect(result.current.canLoad).toBe(true);
    await act(async () => result.current.load());
    expect(client.comments).toHaveBeenLastCalledWith("activity", "next");
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.canLoad).toBe(false);
  });
  it("ignores a previous activity delete rejection after switching client/session", async () => {
    let reject!: (reason: unknown) => void;
    const first = access("a", { deleteComment: vi.fn(() => new Promise((_resolve, fail) => { reject = fail; })) });
    const second = access("b", { deleteComment: vi.fn() }, [{ id: "b-comment", text: "new session" }]);
    const { result, rerender } = renderHook(({ input }) => useAuthorizedActivityComments(input), { initialProps: { input: first } });
    let pending!: Promise<void>;
    act(() => { pending = result.current.mutate("delete", "comment"); });
    rerender({ input: second });
    await act(async () => { reject({ code: "permission-denied" }); await pending; });
    expect(result.current.rows.map(row => row.text)).toEqual(["new session"]);
    expect(second.session.revokeAccess).not.toHaveBeenCalled();
    expect(result.current.failed).toBe(false);
    expect(result.current.busy).toBe(false);
  });
  it("rebuilt cursors restart once without revoking the activity", async () => {
    const client = { comments: vi.fn()
      .mockResolvedValueOnce({ comments: [{ id: "removed", text: "gone" }], nextCursor: "removed" })
      .mockRejectedValueOnce({ code: "functions/failed-precondition", message: "댓글 목록이 변경되었습니다. 처음부터 다시 불러와주세요." })
      .mockResolvedValueOnce({ comments: [{ id: "new", text: "current" }], nextCursor: null }) };
    const input = access("a", client);
    const { result } = renderHook(() => useAuthorizedActivityComments(input));
    await act(async () => result.current.load());
    await act(async () => result.current.load());
    expect(client.comments.mock.calls).toEqual([["a", null], ["a", "removed"], ["a", null]]);
    expect(result.current.rows.map(row => row.id)).toEqual(["new"]);
    expect(result.current.canLoad).toBe(false);
    expect(input.session.revokeAccess).not.toHaveBeenCalled();
  });
  it("retries from the first page if automatic cursor recovery fails", async () => {
    const client = { comments: vi.fn()
      .mockResolvedValueOnce({ comments: [{ id: "removed", text: "gone" }], nextCursor: "removed" })
      .mockRejectedValueOnce({ code: "functions/failed-precondition" })
      .mockRejectedValueOnce({ code: "functions/unavailable" })
      .mockResolvedValueOnce({ comments: [{ id: "new", text: "current" }], nextCursor: null }) };
    const input = access("a", client);
    const { result } = renderHook(() => useAuthorizedActivityComments(input));
    await act(async () => result.current.load());
    await act(async () => result.current.load());
    expect(result.current.failed).toBe(true);
    expect(result.current.rows.map(row => row.id)).not.toContain("removed");
    await act(async () => result.current.load());
    expect(client.comments).toHaveBeenLastCalledWith("a", null);
    expect(result.current.rows.map(row => row.id)).toEqual(["new"]);
    expect(input.session.revokeAccess).not.toHaveBeenCalled();
  });
  it.each([
    { code: "functions/permission-denied" },
    { code: "functions/failed-precondition", details: { reason: "account-deleting" } },
  ])("still revokes the activity when a continuation proves access loss (%j)", async denial => {
    const client = { comments: vi.fn().mockResolvedValueOnce({ comments: [], nextCursor: "next" }).mockRejectedValueOnce(denial) };
    const input = access("a", client);
    const { result } = renderHook(() => useAuthorizedActivityComments(input));
    await act(async () => result.current.load());
    await act(async () => result.current.load());
    expect(client.comments).toHaveBeenCalledTimes(2);
    expect(input.session.revokeAccess).toHaveBeenCalledOnce();
  });
  it("removes a missing comment and keeps comment-only ownership denial local", async () => {
    const client = { deleteComment: vi.fn().mockRejectedValueOnce({ code: "functions/not-found", message: "Comment not found" })
      .mockRejectedValueOnce({ code: "functions/permission-denied", message: "Comment owner required" }) };
    const input = access("a", client);
    const { result } = renderHook(() => useAuthorizedActivityComments(input));
    await act(async () => result.current.mutate("delete", "comment"));
    expect(result.current.rows).toEqual([]);
    expect(result.current.failed).toBe(false);
    await act(async () => result.current.mutate("delete", "comment"));
    expect(result.current.failed).toBe(true);
    expect(input.session.revokeAccess).not.toHaveBeenCalled();
  });
  it("keeps expanded rows through confirmed edits and deletes that announce comment changes before returning", async () => {
    const { services, wrapper, authorize } = authorizedFixture();
    try {
      const receipt = await authorize("a");
      const changed = () => announceActivityContentChange("a", { commentsOnly: true });
      const client = {
        comments: vi.fn().mockResolvedValue({ comments: [{ id: "first", text: "first" }, { id: "last", text: "before" }], nextCursor: "next" }),
        editComment: vi.fn(async () => { changed(); return { text: "edited" }; }),
        deleteComment: vi.fn(async () => { changed(); return { deleted: true }; }),
      };
      const { result } = renderHook(() => useAuthorizedActivityComments(access("a", client, [], receipt)), { wrapper });
      await act(async () => result.current.load());
      await act(async () => result.current.mutate("edit", "last", "edited"));
      expect(result.current.rows.map(row => row.text)).toEqual(["first", "edited"]);
      await act(async () => result.current.mutate("delete", "first"));
      expect(result.current.rows.map(row => row.text)).toEqual(["edited"]);
      expect(result.current.canLoad).toBe(true);
      expect(client.comments).toHaveBeenCalledOnce();
      expect(isPublicActivityReceiptCurrent(services, receipt)).toBe(true);
      act(() => window.dispatchEvent(new CustomEvent("orider:activity-safety-changed", { detail: { activityId: "a", uid: "viewer" } })));
      expect(isPublicActivityReceiptCurrent(services, receipt)).toBe(false);
    } finally { clearPublicActivityDetails(services); }
  });
  it("reopens the same valid receipt at the next cached comment cursor", async () => {
    const { services, wrapper, authorize } = authorizedFixture();
    try {
      const receipt = await authorize("a");
      const client = { comments: vi.fn()
        .mockResolvedValueOnce({ comments: [{ id: "first", text: "one" }], nextCursor: "next" })
        .mockResolvedValueOnce({ comments: [], nextCursor: "after-empty" })
        .mockResolvedValueOnce({ comments: [{ id: "last", text: "two" }], nextCursor: null }) };
      const input = access("a", client, [], receipt);
      const mounted = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      await act(async () => mounted.result.current.load());
      await act(async () => mounted.result.current.load());
      mounted.unmount();
      const reopened = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      expect(reopened.result.current.rows.map(row => row.id)).toEqual(["first"]);
      expect(client.comments).toHaveBeenCalledTimes(2);
      await act(async () => reopened.result.current.load());
      expect(client.comments).toHaveBeenLastCalledWith("a", "after-empty");
      expect(reopened.result.current.rows.map(row => row.id)).toEqual(["first", "last"]);
      expect(reopened.result.current.canLoad).toBe(false);
    } finally { clearPublicActivityDetails(services); }
  });
  it("refreshes expired comment pages without refreshing the valid activity receipt", async () => {
    const { services, wrapper, authorize } = authorizedFixture();
    const now = vi.spyOn(Date, "now");
    try {
      const receipt = await authorize("a");
      now.mockReturnValue(receipt.verifiedAt);
      let resolve!: (page: unknown) => void;
      const client = { comments: vi.fn()
        .mockResolvedValueOnce({ comments: [{ id: "removed", text: "before moderation" }], nextCursor: null })
        .mockImplementationOnce(() => new Promise(done => { resolve = done; })) };
      const input = access("a", client, [], receipt);
      const mounted = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      await act(async () => mounted.result.current.load());
      mounted.unmount();
      now.mockReturnValue(receipt.verifiedAt + 30_000);
      const reopened = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      const concurrent = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      expect(reopened.result.current.rows).toEqual([]);
      let first!: Promise<void>;
      let second!: Promise<void>;
      act(() => { first = reopened.result.current.load(); second = concurrent.result.current.load(); });
      expect(client.comments).toHaveBeenCalledTimes(2);
      expect(client.comments).toHaveBeenLastCalledWith("a", null);
      await act(async () => { resolve({ comments: [], nextCursor: null }); await Promise.all([first, second]); });
      expect(reopened.result.current.canLoad).toBe(false);
      expect(concurrent.result.current.canLoad).toBe(false);
    } finally {
      now.mockRestore();
      clearPublicActivityDetails(services);
    }
  });
  it("shares a pending first page when reopened during the same valid receipt", async () => {
    const { services, wrapper, authorize } = authorizedFixture();
    try {
      const receipt = await authorize("a");
      let resolve!: (page: unknown) => void;
      const client = { comments: vi.fn(() => new Promise(done => { resolve = done; })) };
      const input = access("a", client, [], receipt);
      const mounted = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      let earlier!: Promise<void>;
      act(() => { earlier = mounted.result.current.load(); });
      mounted.unmount();
      const reopened = renderHook(() => useAuthorizedActivityComments(input), { wrapper });
      let later!: Promise<void>;
      act(() => { later = reopened.result.current.load(); });
      expect(client.comments).toHaveBeenCalledOnce();
      await act(async () => { resolve({ comments: [{ id: "first", text: "first" }], nextCursor: null }); await Promise.all([earlier, later]); });
      expect(reopened.result.current.rows.map(row => row.id)).toEqual(["first"]);
      expect(reopened.result.current.canLoad).toBe(false);
    } finally { clearPublicActivityDetails(services); }
  });
  it("does not publish pages or errors from the same activity's previous receipt", async () => {
    const { services, wrapper, authorize } = authorizedFixture();
    try {
      const first = await authorize("a");
      let reject!: (error: unknown) => void;
      const client = { comments: vi.fn().mockResolvedValueOnce({ comments: [{ id: "older", text: "previous page" }], nextCursor: "next" })
        .mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; })) };
      const { result, rerender } = renderHook(({ input }) => useAuthorizedActivityComments(input), {
        wrapper, initialProps: { input: access("a", client, [], first) },
      });
      await act(async () => result.current.load());
      let request!: Promise<void>;
      act(() => { request = result.current.load(); });
      const second = await authorize("a", true);
      const input = access("a", client, [{ id: "new", text: "fresh preview" }], second);
      rerender({ input });
      expect(result.current.rows.map(row => row.id)).toEqual(["new"]);
      await act(async () => { reject({ code: "functions/permission-denied" }); await request; });
      expect(result.current.rows.map(row => row.id)).toEqual(["new"]);
      expect(input.session.revokeAccess).not.toHaveBeenCalled();
      expect(result.current.busy).toBe(false);
    } finally { clearPublicActivityDetails(services); }
  });
});
