import { act, fireEvent, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { DepartureDecision } from "../../services/clubMeetingDecision";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import { newClubMeeting } from "./meetingCopy";
import { validDecisionTime } from "./departureDecision";
import { useDepartureDecision } from "./useDepartureDecision";

const api = vi.hoisted(() => ({
  getClubMeetingDecision: vi.fn(), setClubMeetingDelegate: vi.fn(), decideClubMeetingDeparture: vi.fn(),
}));
vi.mock("./useClubMeetingsApi", () => ({ useClubMeetingsApi: () => api }));

const open: DepartureDecision = {
  version: 0, decision: "undecided", nextDecisionAtMs: null, needsRecheck: false, allowedActions: ["proceed", "pending", "cancel"],
};
const snapshot: ClubMeetingSnapshot = {
  eventId: "ride", groupId: "club", isHost: false, departureDecision: open, revision: 1,
  meeting: newClubMeeting(), members: [], rideStatus: "OPEN",
};
const start = Date.now() + 600_000;
const reload = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  api.getClubMeetingDecision.mockResolvedValue(open);
  reload.mockResolvedValue(snapshot);
});

it("resends the same request after an uncertain cancellation and closes actions when the server confirms it", async () => {
  const cancelled = { ...open, version: 1, decision: "cancelled", allowedActions: [] };
  api.decideClubMeetingDeparture.mockRejectedValueOnce({ code: "functions/unavailable" })
    .mockImplementationOnce(() => {
      reload.mockResolvedValue({ ...snapshot, departureDecision: cancelled, rideStatus: "CANCELLED" });
      api.getClubMeetingDecision.mockResolvedValue(cancelled);
      return { eventId: "ride", version: 1 };
    });
  const { result, rerender } = renderHook(({ data }) => useDepartureDecision(data, true, start, reload),
    { initialProps: { data: snapshot } });
  await waitFor(() => expect(result.current.decision?.version).toBe(0));
  act(() => result.current.submit({ action: "cancel", reason: "Weather" }));
  await waitFor(() => expect(result.current.saving).toBe(false));
  expect(result.current.problem).toBe("uncertain");
  expect(result.current.cancelUnconfirmed).toBe(true);
  act(() => result.current.retry?.());
  await waitFor(() => expect(api.decideClubMeetingDeparture).toHaveBeenCalledTimes(2));
  expect(api.decideClubMeetingDeparture.mock.calls[0]).toEqual(api.decideClubMeetingDeparture.mock.calls[1]);
  rerender({ data: await reload() });
  await waitFor(() => expect(result.current.decision?.decision).toBe("cancelled"));
  expect(result.current.decision?.allowedActions).toEqual([]);
});

it("drops the old authority on a refreshed snapshot and discards a delayed response", async () => {
  let resolveOld!: (value: DepartureDecision) => void;
  api.getClubMeetingDecision.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  const revoked = { ...open, version: 1, allowedActions: [] };
  api.getClubMeetingDecision.mockResolvedValue(revoked);
  const { result, rerender } = renderHook(({ data }) => useDepartureDecision(data, true, start, reload),
    { initialProps: { data: snapshot } });
  rerender({ data: { ...snapshot, departureDecision: revoked } });
  await waitFor(() => expect(result.current.decision?.version).toBe(1));
  await act(async () => resolveOld(open));
  act(() => result.current.submit({ action: "proceed" }));
  expect(api.decideClubMeetingDeparture).not.toHaveBeenCalled();
});

it("refreshes after a conflict and requires a new decision", async () => {
  api.decideClubMeetingDeparture.mockRejectedValue({ code: "functions/aborted" });
  const { result } = renderHook(() => useDepartureDecision(snapshot, true, start, reload));
  await waitFor(() => expect(result.current.decision).toEqual(open));
  fireEvent.focus(window);
  expect(result.current.decision).toBeUndefined();
  await waitFor(() => expect(result.current.decision).toEqual(open));
  act(() => result.current.submit({ action: "proceed" }));
  await waitFor(() => expect(result.current.problem).toBe("conflict"));
  expect(reload).toHaveBeenCalled();
  expect(result.current.retry).toBeUndefined();
  expect(api.decideClubMeetingDeparture).toHaveBeenCalledTimes(1);
});

it("interprets decision times in Korea and excludes both time boundaries", () => {
  const now = Date.parse("2026-12-21T08:00:00+09:00");
  const starts = now + 120_000;
  expect(validDecisionTime("2026-12-21T08:00", starts, now)).toBeUndefined();
  expect(validDecisionTime("2026-12-21T08:01", starts, now)).toBe(now + 60_000);
  expect(validDecisionTime("2026-12-21T08:02", starts, now)).toBeUndefined();
});

it("rechecks a deferred decision at its deadline without submitting a change", async () => {
  vi.useFakeTimers();
  try {
    const nextDecisionAtMs = Date.now() + 20_000;
    const pending = { ...open, decision: "pending" as const, nextDecisionAtMs };
    api.getClubMeetingDecision.mockResolvedValue(pending);
    const { result } = renderHook(() => useDepartureDecision(snapshot, true, start, reload));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(result.current.decision?.needsRecheck).toBe(false);
    api.getClubMeetingDecision.mockResolvedValue({ ...pending, needsRecheck: true });
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(result.current.decision).toMatchObject({ decision: "pending", needsRecheck: true });
    expect(api.decideClubMeetingDeparture).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
