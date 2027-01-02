/** 서버 `configureClubMeetingIndoorRace` 의 `config`. 필드는 정확히 8개여야 한다(`validIndoorConfig`). */
export type IndoorRaceConfig = {
  version: 1;
  courseId: string;
  startAtMs: number;
  finishMeters: number;
  checkpoints: number[];
  measuredPowerRequired: true;
  minWeightKg: number;
  maxWeightKg: number;
};
export type IndoorRaceDraft = { start: string; finishKm: string; minWeightKg: string; maxWeightKg: string };
export type IndoorRaceDraftError = "start" | "distance" | "weight";

const MIN_LEAD_MS = 30_000;
const MAX_LEAD_MS = 7 * 24 * 60 * 60 * 1000;
const within = (value: number, min: number, max: number) => value >= min && value <= max;
const number = (text: string) => text.trim() ? Number(text) : Number.NaN;

/** 코스 id 는 서버가 모임 코스에서 만들어, 검증을 통과한 뒤에 채운다. */
export function readIndoorRaceDraft(draft: IndoorRaceDraft, nowMs: number):
  { error: IndoorRaceDraftError } | { values: Omit<IndoorRaceConfig, "courseId"> } {
  // `datetime-local` 값은 브라우저 현지 시각으로 읽힌다.
  const startAtMs = new Date(draft.start).getTime();
  if (!within(startAtMs, nowMs + MIN_LEAD_MS, nowMs + MAX_LEAD_MS)) return { error: "start" };
  const finishMeters = Math.round(number(draft.finishKm) * 1000);
  if (!within(finishMeters, 100, 500_000)) return { error: "distance" };
  const minWeightKg = number(draft.minWeightKg);
  const maxWeightKg = number(draft.maxWeightKg);
  if (!within(minWeightKg, 20, 250) || !within(maxWeightKg, minWeightKg, 250)) return { error: "weight" };
  return { values: { version: 1, startAtMs, finishMeters, checkpoints: [], measuredPowerRequired: true, minWeightKg, maxWeightKg } };
}

/** 시각을 `datetime-local` 값으로. */
export function toLocalInput(ms: number): string {
  const date = new Date(ms);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}
