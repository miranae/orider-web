import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { applyClubMeetingSource, compareClubMeetingSource } from "../../services/clubMeetingSource";
import { sourceComparison, sourceReviewTarget, reviewFields, type SourceApplyRequest } from "../../services/clubMeetingSourceReview";
import { MeetingSourceChangeReview } from "./MeetingSourceChangeReview";
import copy from "../../i18n/resources/ko/clubMeeting.json";
import { sourceSaveError, useMeetingSourceReview } from "./useMeetingSourceReview";

vi.mock("../../services/clubMeetingSource", () => ({
  applyClubMeetingSource: vi.fn(),
  compareClubMeetingSource: vi.fn(),
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

const source = sourceReviewTarget("club", "event", "tour08:6654:265727")!;
const target = source.request;
const storageKey = 'meeting-source-v2:["owner","club","event","tour08:6654:265727"]';
const versions = { meetingRevision: 1, linkRevision: 1, comparisonToken: "a".repeat(64) };
const request: SourceApplyRequest = {
  ...target, ...versions, requestId: crypto.randomUUID(),
  selections: [{ origin: "source", field: "time", action: "apply" }],
};
const item = {
  current: null, baseline: null, changed: false, allowedActions: [], manualAllowed: false,
  candidate: { confirmed: false, value: null, origin: "source", observedAt: null },
};
const comparison = sourceComparison.parse({
  ...versions, items: {
    ...Object.fromEntries(reviewFields.map(field => [field, item])),
    date: { ...item, current: "2030-10-20" },
    time: { ...item, current: "08:00", changed: true, allowedActions: ["apply"],
      candidate: { ...item.candidate, confirmed: true, value: "09:00" } },
  },
  manual: { allowed: false, reason: "fixture" }, publicNotice: { linked: false, noticeId: null },
});
const conflict = (code: string) => ({ code, details: { reason: "SOURCE_REQUEST_ID_CONFLICT" } });
const setup = () => {
  const onBusy = vi.fn();
  const reload = vi.fn().mockResolvedValue(true);
  return renderHook(() => useMeetingSourceReview(target, "owner", onBusy, reload));
};

afterEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
});

it.each(["failed-precondition", "functions/failed-precondition"])("requires a new comparison for %s request ID conflicts", code => {
  expect(sourceSaveError(conflict(code))).toBe("recheck");
});

it("discards the conflicting request and submits a fresh ID after the user compares again", async () => {
  const text = copy.sourceReview;
  sessionStorage.setItem(storageKey, JSON.stringify(request));
  const apply = vi.mocked(applyClubMeetingSource)
    .mockRejectedValueOnce(conflict("functions/failed-precondition"))
    .mockRejectedValueOnce({ code: "functions/unavailable" });
  vi.mocked(compareClubMeetingSource).mockResolvedValue(comparison);
  render(<MeetingSourceChangeReview target={source} uid="owner" revision={1} canReview disabled={false}
    onBusy={vi.fn()} reload={vi.fn().mockResolvedValue(true)} />);

  fireEvent.click(screen.getByRole("button", { name: text.recover }));
  expect(await screen.findByText(text.recheck)).toBeVisible();
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: text.compare }));
  const choice = await screen.findByRole("combobox", { name: text.chooseAction.replace("{{field}}", text.fields.time) });
  fireEvent.change(choice, { target: { value: "apply" } });
  fireEvent.click(screen.getByRole("button", { name: text.save }));
  await waitFor(() => expect(apply).toHaveBeenCalledTimes(2));
  expect(apply.mock.calls[1]?.[0].requestId).not.toBe(request.requestId);
});

it("allows comparing again in the current view when the storage delete fails", async () => {
  sessionStorage.setItem(storageKey, JSON.stringify(request));
  vi.mocked(applyClubMeetingSource).mockRejectedValueOnce(conflict("failed-precondition"));
  vi.mocked(compareClubMeetingSource).mockResolvedValue(comparison);
  const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("unavailable"); });
  try {
    const { result } = setup();
    await act(() => result.current.save(request));
    expect(result.current.pending).toBeUndefined();
    await act(() => result.current.compare(1));
    expect(result.current.comparison).toEqual(comparison);
  } finally {
    remove.mockRestore();
  }
});

it("reuses the same saved request after an uncertain result", async () => {
  const apply = vi.mocked(applyClubMeetingSource).mockRejectedValue({ code: "functions/unavailable" });
  const { result } = setup();
  await act(() => result.current.save(request));
  expect(result.current.message).toBe("recovery");
  expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual(request);
  await act(() => result.current.save(result.current.pending!));
  expect(apply.mock.calls.map(([submitted]) => submitted)).toEqual([request, request]);
});
