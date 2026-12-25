import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import type { MeetingSourceDraft } from "../../services/clubMeetingSource";
import type { State } from "./domain";
import { ResolvedMeetingSource, sourceDraftNamespace } from "./MeetingSourceAuthoring";
import { newClubMeeting } from "./meetingCopy";
import { readSourceCancellation, rememberSourceCancellation } from "./meetingDrafts";

vi.mock("./MeetingForm", () => ({
  default: ({ conversion }: { conversion: { cancelledDate?: string } }) => <output>{conversion.cancelledDate ?? "open"}</output>,
}));

const sourceKey = "lara:1:2";
const namespace = sourceDraftNamespace("member", "club", sourceKey);
const draft = (change: Partial<MeetingSourceDraft> = {}, cancelled = false): MeetingSourceDraft => ({
  result: "draft",
  source: { kind: "lara", cafeId: "1", articleId: "2", url: "https://example.invalid/2" } as MeetingSourceDraft["source"],
  snapshot: {
    schemaVersion: 1, checkedAt: "2030-01-01T00:00:00Z",
    fields: { reservationStatus: "open", ...(cancelled ? { scheduleStatus: "cancellation_reported" as const } : {}) },
  },
  freshness: "fresh", warnings: [], ...change,
});
const show = (response: MeetingSourceDraft, failed = false) => renderWithProviders(
  <ResolvedMeetingSource groupId="club" uid="member" state={{} as State} english={false} onClose={vi.fn()}
    onComplete={vi.fn()} refresh={vi.fn()} response={response} failed={failed} url={response.source.url}
    sourceKey={sourceKey} initial={newClubMeeting()} />,
);

describe("원문 취소 차단", () => {
  beforeEach(() => {
    localStorage.clear();
    rememberSourceCancellation(namespace, "2030-02-01");
  });

  it("최신 원문에 취소 표시가 없으면 차단을 푼다", () => {
    show(draft());
    expect(screen.getByText("open")).toBeInTheDocument();
    expect(readSourceCancellation(namespace)).toBeUndefined();
  });

  it.each([
    ["이전 조회 결과", draft({ freshness: "stale" }), false],
    ["캐시 경고", draft({ warnings: ["STALE_CACHE"] }), false],
    ["여전한 취소 표시", draft({}, true), false],
    ["조회 실패", draft({ freshness: "stale" }), true],
  ])("%s 이면 차단을 유지한다", (_, response, failed) => {
    show(response, failed);
    expect(readSourceCancellation(namespace)).toBe("2030-02-01");
  });
});
