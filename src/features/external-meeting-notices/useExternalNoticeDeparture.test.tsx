import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { callExternalNotice, type DepartureRequest } from "../../services/externalMeetingNotices";
import { departureDetailSchema, type DepartureDetail } from "./contract";
import { useExternalNoticeDeparture } from "./useExternalNoticeDeparture";

vi.mock("../../services/externalMeetingNotices", () => ({
  callExternalNotice: vi.fn(),
  noticeErrorCode: (error: { code?: string }) => error.code,
}));

const groupId = "club";
const noticeId = "A".repeat(43);
const startsAtMs = 1_900_000_000_000;
const base = departureDetailSchema.parse({
  groupId, noticeId, startsAtMs, title: "Morning ride", lifecycle: "published",
  decision: "pending", nextDecisionAtMs: null, version: 4, decisionVersion: 0, delegationVersion: 0,
  allowedActions: ["proceed", "pending", "cancel", "setDelegate"], delegation: null,
});

beforeEach(() => vi.resetAllMocks());

it("resends the exact cancellation after a lost response and retains success when the delegate loses access", async () => {
  const requests: DepartureRequest["input"][] = [];
  const cancelled = {
    noticeId, lifecycle: "cancelled", decision: "cancelled", nextDecisionAtMs: null,
    version: 5, decisionVersion: 3, delegationVersion: 2,
  } as const;
  vi.mocked(callExternalNotice).mockImplementation(async (_services, route, input) => {
    if (route === "getExternalNoticeDeparture" && requests.length === 0) {
      return { ...base, decisionVersion: 2, delegationVersion: 1, allowedActions: ["cancel"],
        delegation: { assignedToMe: true, expiresAtMs: startsAtMs } };
    }
    if (route === "decideExternalNoticeDeparture") {
      requests.push(input as DepartureRequest["input"]);
      if (requests.length === 1) throw { code: "functions/unavailable" };
      return cancelled;
    }
    throw { code: "functions/not-found" };
  });
  const { result } = renderHook(() => useExternalNoticeDeparture(groupId, noticeId, true));
  await waitFor(() => expect(result.current.detail).toBeDefined());
  act(() => result.current.submit({ decision: "cancelled", reason: "Rain" }));
  await waitFor(() => expect(result.current.readError).toBe("unavailable"));
  expect(result.current.detail).toBeUndefined();
  expect(result.current.pending).toBeDefined();
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.receipt).toEqual(cancelled));
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({
    expectedVersion: 4, expectedDecisionVersion: 2, expectedDelegationVersion: 1,
    decision: "cancelled", reason: "Rain",
  });
  expect(requests[1]).toEqual(requests[0]);
  expect(result.current.pending).toBeUndefined();
});

it("re-reads after a conflict and requires a new decision", async () => {
  let detail: DepartureDetail = base;
  const write = vi.fn(async () => {
    detail = { ...base, version: 5, decisionVersion: 1, allowedActions: ["pending"] };
    throw { code: "functions/aborted" };
  });
  vi.mocked(callExternalNotice).mockImplementation(async (_services, route) =>
    route === "getExternalNoticeDeparture" ? detail : write());
  const { result } = renderHook(() => useExternalNoticeDeparture(groupId, noticeId, false));
  await waitFor(() => expect(result.current.detail).toEqual(base));
  act(() => result.current.submit({ decision: "proceed" }));
  await waitFor(() => expect(result.current.detail?.version).toBe(5));
  expect(result.current.message).toBe("conflict");
  expect(result.current.pending).toBeUndefined();
  act(() => result.current.submit({ decision: "proceed" }));
  expect(write).toHaveBeenCalledTimes(1);
});

it("locks on return until the latest delegation is confirmed and drops a late response", async () => {
  const delegated = { ...base, allowedActions: ["proceed"], delegation: { assignedToMe: true, expiresAtMs: startsAtMs } } as const;
  let resolveOld!: (value: unknown) => void;
  const read = vi.fn()
    .mockResolvedValueOnce(delegated)
    .mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockRejectedValueOnce({ code: "functions/not-found" });
  vi.mocked(callExternalNotice).mockImplementation(read);
  const { result } = renderHook(() => useExternalNoticeDeparture(groupId, noticeId, true));
  await waitFor(() => expect(result.current.detail).toBeDefined());
  act(() => window.dispatchEvent(new Event("focus")));
  expect(result.current.detail).toBeUndefined();
  act(() => result.current.submit({ decision: "proceed" }));
  expect(read).toHaveBeenCalledTimes(2);
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(result.current.readError).toBe("unavailable"));
  await act(async () => resolveOld(delegated));
  expect(result.current.detail).toBeUndefined();
});

it("refreshes at the decision deadline and at expiry without submitting a decision", async () => {
  vi.useFakeTimers();
  try {
    const now = Date.now();
    const departure = {
      ...base, startsAtMs: now + 60_000, nextDecisionAtMs: now + 30_000,
      allowedActions: ["proceed", "pending"], delegation: { assignedToMe: true, expiresAtMs: now + 60_000 },
    };
    const calls = vi.mocked(callExternalNotice)
      .mockResolvedValueOnce(departure).mockResolvedValueOnce({ ...departure }).mockRejectedValueOnce({ code: "functions/not-found" });
    const { result } = renderHook(() => useExternalNoticeDeparture(groupId, noticeId, true));
    await act(async () => {});
    expect(result.current.detail?.decision).toBe("pending");
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.detail?.decision).toBe("pending");
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.detail).toBeUndefined();
    expect(result.current.readError).toBe("unavailable");
    expect(calls.mock.calls.map(([, route]) => route)).toEqual(Array(3).fill("getExternalNoticeDeparture"));
  } finally {
    vi.useRealTimers();
  }
});
