import type { ClubMeetingSourceDraft } from "../../services/clubMeetingSourceContract";

import type { Tour08Selection } from "@shared/tour08MeetingSource";
export { parseTour08Source, type Tour08Selection } from "@shared/tour08MeetingSource";

export type Tour08Draft = ClubMeetingSourceDraft & {
  source: Extract<ClubMeetingSourceDraft["source"], { kind: "tour08" }>;
};

export function matchesTour08Draft(draft: ClubMeetingSourceDraft, selection: Tour08Selection): draft is Tour08Draft {
  const { source, snapshot } = draft;
  return source.kind === "tour08" && source.goodsNum === selection.goodsNum
    && !!selection.selNum && source.selNum === selection.selNum && source.url === selection.url
    && snapshot.schemaVersion === 1 && snapshot.fields.dates?.length === 1
    && isDate(snapshot.fields.dates[0]) && draft.freshness === "fresh";
}

export const emptyTour08Schedule = {
  departureDate: "",
  timetable: "",
  trainDeparture: "",
  trainArrival: "",
  rideStart: "",
  rideStartPlace: "",
  rideReturn: "",
  regroupPlace: "",
  returnTrain: "",
  courseCandidate: "",
};

export type Tour08Schedule = typeof emptyTour08Schedule;
export type Tour08Review = {
  draft: Tour08Draft;
  schedule: Tour08Schedule & { startsAt: string; returnsAt: string };
};

function isDate(value: string | undefined): boolean {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function seoulDateTime(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) || !isDate(value.slice(0, 10))) return;
  return `${value}:00+09:00`;
}

export function reviewTour08Schedule(schedule: Tour08Schedule) {
  const startsAt = seoulDateTime(schedule.rideStart);
  const returnsAt = seoulDateTime(schedule.rideReturn);
  if (!startsAt || !returnsAt || !schedule.rideStartPlace.trim() || !schedule.regroupPlace.trim()) {
    return { error: "requiredSchedule" } as const;
  }
  if (returnsAt <= startsAt) return { error: "returnOrder" } as const;
  return { schedule: { ...schedule, startsAt, returnsAt } };
}
