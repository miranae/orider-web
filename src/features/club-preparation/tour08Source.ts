import type { ClubMeetingSourceDraft } from "../../services/clubMeetingSourceContract";

const origin = "https://www.tour08.co.kr";
const base = "/home/goods_view/";
const productPath = base + "index.asp";
const departurePaths = [base + "Day_ifrm_day_cal2.asp", base + "Day_ifrm_schedule.asp"];
const domestic = { strApart: "E", strBpart: "1", strCpart: "1" };

export type Tour08Selection = { url: string; goodsNum: string; selNum?: string };

function sourceNumber(value: string | null): string | undefined {
  if (!value || !/^\d{1,16}$/.test(value)) return;
  const number = Number(value);
  return number > 0 && Number.isSafeInteger(number) ? String(number) : undefined;
}

export function parseTour08Source(input: string): Tour08Selection | undefined {
  const value = input.trim();
  if (value.length > 2048 || /[\\\s#]/.test(value)) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.origin !== origin || url.username || url.password) return;
  const product = url.pathname === productPath;
  if (!product && !departurePaths.includes(url.pathname)) return;

  const expected = product ? { ts: "goods_day", ...domestic } : domestic;
  for (const [key, param] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1) return;
    if (key !== "goodsNum" && key !== "selNum" && expected[key as keyof typeof expected] !== param) return;
  }
  if (Object.entries(expected).some(([key, param]) => url.searchParams.get(key) !== param)) return;
  const goodsNum = sourceNumber(url.searchParams.get("goodsNum"));
  const selNum = sourceNumber(url.searchParams.get("selNum"));
  if (!goodsNum || (!selNum && (!product || url.searchParams.has("selNum")))) return;

  const query = new URLSearchParams({ ts: "goods_day", ...domestic, goodsNum });
  return { goodsNum, url: origin + productPath + "?" + query, ...(selNum ? { selNum } : {}) };
}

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
