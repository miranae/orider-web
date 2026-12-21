import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { callExternalNotice } from "../../services/externalMeetingNotices";
import { detailSchema, publicNoticeSchema, receiptSchema } from "./contract";
import { useNoticeEditor } from "./useNoticeEditor";

vi.mock("../../services/externalMeetingNotices", () => ({
  callExternalNotice: vi.fn(),
  noticeErrorCode: (error: { code?: string }) => error.code,
}));

const noticeId = "A".repeat(43);
const groupId = "fixture";
const createdAtMs = 1800000000000;
const detail = (version: number) => detailSchema.parse({
  groupId, noticeId, version, lifecycle: "published", editable: true,
  title: "Demo ride", createdAtMs, updatedAtMs: createdAtMs + version,
  content: {
    title: "Demo ride", placeText: `Gate ${version}`, startsAtMs: createdAtMs + 60_000,
    decision: "proceed", registration: "closed",
  },
});
function fixture() {
  let current = detail(1);
  let publicVersion = 1;
  let receiptVersion = 2;
  const write = vi.fn(async () => receiptSchema.parse({ noticeId, version: receiptVersion }));
  const readPublic = vi.fn(async () => {
    const published = detail(publicVersion);
    if (published.lifecycle !== "published") throw new Error("Expected published fixture");
    return publicNoticeSchema.parse({ ...published.content, updatedAtMs: published.updatedAtMs });
  });
  vi.mocked(callExternalNotice).mockImplementation(async (_services, action) => {
    if (action === "getMyExternalNotice") return current;
    if (action === "getPublicExternalNotice") return readPublic();
    if (action === "updateExternalNotice" || action === "revokeExternalNotice") return write();
    throw new Error(`Unexpected action ${action}`);
  });
  const { result } = renderHook(() => useNoticeEditor(groupId, noticeId));
  return {
    result, write, readPublic,
    respondWith(version: number, publicationVersion = version) {
      current = detail(version);
      publicVersion = publicationVersion;
    },
    receiptVersion(version: number) { receiptVersion = version; },
    async update() {
      const saved = detail(2);
      if (saved.lifecycle !== "published") throw new Error("Expected published fixture");
      await act(() => result.current.save({
        kind: "update", noticeId, expectedVersion: result.current.detail!.version,
        requestId: "update", content: saved.content,
      }));
    },
  };
}

beforeEach(() => vi.resetAllMocks());

it("keeps a successful write blocked through repeated older reads and recovers without writing again", async () => {
  const { result, write, readPublic, respondWith, update } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  await update();
  expect(result.current.blocked).toBe(true);
  expect(result.current.trusted).toBeUndefined();
  expect(result.current.pending).toBeUndefined();

  await act(() => result.current.reload(noticeId));
  expect(result.current.blocked).toBe(true);
  expect(result.current.trusted).toBeUndefined();
  expect(readPublic).toHaveBeenCalledTimes(1);

  respondWith(3);
  await act(() => result.current.reload(noticeId));
  expect(result.current.trusted).toMatchObject({ placeText: "Gate 3" });
  respondWith(2);
  await act(() => result.current.reload(noticeId));
  expect(result.current.detail?.version).toBe(3);
  expect(result.current.trusted).toBeUndefined();
  expect(write).toHaveBeenCalledTimes(1);
});

it("rejects an older detail even when its public copy agrees, then requires confirmation of a newer copy", async () => {
  const { result, readPublic, respondWith, update } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  respondWith(2);
  await update();
  readPublic.mockClear();
  respondWith(1);
  const copy = vi.fn();
  await act(() => result.current.withLatestPublication(copy));
  expect(result.current.detail?.version).toBe(2);
  expect(result.current.trusted).toBeUndefined();
  expect(readPublic).not.toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();

  respondWith(2, 1);
  await act(() => result.current.reload(noticeId));
  expect(result.current.trusted).toBeUndefined();
  respondWith(2);
  await act(() => result.current.reload(noticeId));
  respondWith(3);
  await act(() => result.current.withLatestPublication(copy));
  expect(result.current.detail?.version).toBe(3);
  expect(copy).not.toHaveBeenCalled();
  await act(() => result.current.withLatestPublication(copy));
  expect(copy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ placeText: "Gate 3" }), expect.any(Function));
});

it("keeps an observed newer version as the floor if its publication cannot be verified", async () => {
  const { result, respondWith, readPublic } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  const copy = vi.fn();
  respondWith(2, 1);
  await act(() => result.current.withLatestPublication(copy));
  expect(result.current.trusted).toBeUndefined();
  expect(copy).not.toHaveBeenCalled();

  readPublic.mockClear();
  respondWith(1);
  await act(() => result.current.reload(noticeId));
  expect(result.current.trusted).toBeUndefined();
  expect(readPublic).not.toHaveBeenCalled();

  respondWith(2);
  await act(() => result.current.reload(noticeId));
  await act(() => result.current.withLatestPublication(copy));
  expect(copy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ placeText: "Gate 2" }), expect.any(Function));
});

it("preserves the draft and version when a conflict refresh returns an older detail", async () => {
  const { result, write, respondWith, update, receiptVersion } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  respondWith(2);
  await update();
  act(() => result.current.changeDraft({ ...result.current.draft, placeText: "Draft gate" }));
  respondWith(1);
  write.mockRejectedValueOnce({ code: "functions/aborted" });
  await update();
  await waitFor(() => expect(result.current.busy).toBe(false));
  expect(result.current.blocked).toBe(true);
  expect(result.current.detail?.version).toBe(2);
  expect(result.current.draft.placeText).toBe("Draft gate");

  respondWith(3);
  act(() => result.current.retryRead());
  await waitFor(() => expect(result.current.detail?.version).toBe(3));
  expect(result.current.draft.placeText).toBe("Draft gate");
  expect(result.current.blocked).toBe(false);
  expect(result.current.confirmed).toBe(false);
  receiptVersion(4);
  respondWith(4);
  const updated = detail(4);
  if (updated.lifecycle !== "published") throw new Error("Expected published fixture");
  await act(() => result.current.save({
    kind: "update", noticeId, expectedVersion: result.current.detail!.version,
    requestId: "conflict-resolved", content: { ...updated.content, placeText: result.current.draft.placeText },
  }));
  expect(vi.mocked(callExternalNotice)).toHaveBeenCalledWith(expect.anything(), "updateExternalNotice",
    expect.objectContaining({ expectedVersion: 3, content: expect.objectContaining({ placeText: "Draft gate" }) }));
});

it.each(["update", "revoke"] as const)("keeps published data blocked after a %s receipt and stale reads", async kind => {
  const { result, readPublic } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  const keys = { noticeId, expectedVersion: 1, requestId: kind };
  await act(() => result.current.save(kind === "update"
    ? { ...keys, kind, content: { decision: "cancelled" } }
    : { ...keys, kind }));
  await act(() => result.current.reload(noticeId));
  expect(result.current.blocked).toBe(true);
  expect(result.current.trusted).toBeUndefined();
  expect(readPublic).toHaveBeenCalledTimes(1);
});

it("discards a copy verification that completes after the page is hidden", async () => {
  const { result, readPublic } = fixture();
  await waitFor(() => expect(result.current.trusted).toBeDefined());
  const publication = await readPublic();
  let finish!: (value: typeof publication) => void;
  readPublic.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const copy = vi.fn();
  let verification!: Promise<void>;
  act(() => { verification = result.current.withLatestPublication(copy); });
  await waitFor(() => expect(readPublic).toHaveBeenCalledTimes(3));
  act(() => { window.dispatchEvent(new Event("pagehide")); });
  await act(async () => { finish(publication); await verification; });
  expect(copy).not.toHaveBeenCalled();
  expect(result.current.trusted).toBeUndefined();
});
