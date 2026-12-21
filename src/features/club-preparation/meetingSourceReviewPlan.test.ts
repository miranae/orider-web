import { describe, expect, it } from "vitest";
import { reviewFields, sourceComparison, sourceReviewTarget, type SourceComparison } from "../../services/clubMeetingSourceReview";
import { manualReviewValue, reviewPlan } from "./meetingSourceReviewPlan";

function comparison() {
  const item = {
    current: null, baseline: null,
    candidate: { value: null, origin: "source", observedAt: null, confirmed: false },
    changed: false, allowedActions: [], manualAllowed: true,
  };
  const response = sourceComparison.parse({
    items: Object.fromEntries(reviewFields.map(field => [field, item])),
    manual: { allowed: true, reason: "LIST_ONLY" },
    publicNotice: { linked: false, noticeId: null },
    meetingRevision: 1, linkRevision: 3, comparisonToken: "a".repeat(64),
  });
  response.items.date.current = "2030-10-26";
  response.items.time.current = "09:00";
  response.items.returnAt.current = "2030-10-26T03:00:00Z";
  return response;
}

function candidate(review: SourceComparison, field: "date" | "time" | "meetingPlace" | "reservationStatus" | "scheduleStatus",
  value: string | string[]) {
  Object.assign(review.items[field].candidate, { value, confirmed: true });
  review.items[field].allowedActions = field === "scheduleStatus" ? ["keep"] : ["keep", "apply"];
}

describe("source review", () => {
  it("pins the exact provider and departure from the stored link", () => {
    expect(sourceReviewTarget("club", "event", "tour08:6654:265727")).toMatchObject({
      request: { sourceKey: "tour08:6654:265727", selNum: "265727" },
      manualSource: { kind: "tour08", goodsNum: "6654", selNum: "265727" },
    });
    expect(sourceReviewTarget("club", "event", "lara:30162577:31371")?.request.url).toBe("https://cafe.naver.com/clublara/31371");
    expect(sourceReviewTarget("club", "event", "tour08:6654")).toBeUndefined();
    expect(sourceReviewTarget("club", "event", "lara:42:31371")).toBeUndefined();
  });

  it("requires a complete v2 response and omits unselected fields", () => {
    expect(sourceComparison.safeParse({ meetingRevision: 1, linkRevision: 3 }).success).toBe(false);
    const review = comparison();
    candidate(review, "meetingPlace", "New place");
    candidate(review, "time", "08:00");
    expect(reviewPlan(review, { meetingPlace: "apply" }, {}, "")).toMatchObject({
      selections: [{ field: "meetingPlace", origin: "source", action: "apply" }],
      before: "2030-10-26T09:00:00+09:00",
      after: "2030-10-26T09:00:00+09:00",
    });
  });

  it("keeps the KST time when choosing a date and permits next-day return", () => {
    const review = comparison();
    candidate(review, "date", ["2030-10-27", "2030-10-28"]);
    expect(reviewPlan(review, { date: "apply" }, {}, "").invalid).toBe(true);
    expect(reviewPlan(review, { date: "apply" }, {}, "2030-10-28").invalidReturn).toBe(true);
    expect(reviewPlan(review, { date: "apply", returnAt: "apply" }, { returnAt: "2030-10-29T01:00" }, "2030-10-28"))
      .toMatchObject({
        after: "2030-10-28T09:00:00+09:00", invalid: false, invalidReturn: false,
        selections: [
          { field: "date", action: "apply", origin: "source", selectedDate: "2030-10-28" },
          { field: "returnAt", action: "apply", origin: "manual", value: "2030-10-29T01:00:00+09:00" },
        ],
      });
    expect(manualReviewValue("returnAt", "2030-02-30T01:00")).toBeUndefined();
    expect(reviewPlan(review, { returnAt: "keep" }, { returnAt: "2030-10-26T08:00" }, "").invalidReturn)
      .toBe(true);
  });

  it("confirms reported cancellation without applying it and separates registration", () => {
    const review = comparison();
    candidate(review, "scheduleStatus", "cancellation_reported");
    candidate(review, "reservationStatus", "closed");
    expect(reviewPlan(review, { scheduleStatus: "apply" }, {}, "").invalid).toBe(true);
    expect(reviewPlan(review, { scheduleStatus: "keep", reservationStatus: "apply" }, {}, "")).toMatchObject({
      applied: { reservationStatus: "closed" },
      selections: [
        { field: "reservationStatus", action: "apply", origin: "source" },
        { field: "scheduleStatus", action: "keep", origin: "source" },
      ],
    });
  });

  it("sends only an allowed, selected manual value", () => {
    const review = comparison();
    const values = { meetingPlace: "  bridge  ", courseSummary: "Local notes" };
    expect(reviewPlan(review, { meetingPlace: "keep" }, values, "").selections).toEqual([
      { field: "meetingPlace", action: "keep", origin: "manual", value: "bridge" },
    ]);
    review.manual.allowed = false;
    expect(reviewPlan(review, { meetingPlace: "keep" }, values, "")).toMatchObject({ selections: [], invalid: true });
  });
});
