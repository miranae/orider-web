import type { SportDiscipline } from "@shared/sport/discipline";
import { getDiscipline } from "./disciplineFilter";
import { getSportLabelKey } from "./sportType";

type Measurement = { value: string; unit: string; separator: string; text: string };

function measurement(value: string, unit: string, separator = " "): Measurement {
  return { value, unit, separator, text: `${value}${separator}${unit}` };
}

function valid(value: number | null | undefined): value is number {
  return value != null && Number.isFinite(value) && value >= 0;
}

function decimal(value: number, digits: number): string {
  const factor = 10 ** digits;
  return (Math.round(value * factor) / factor).toFixed(digits);
}

/** 개별 기록의 거리. 수영은 m, 그 밖에는 km 다. 여러 종목을 합친 합계에는 종목을 넘기지 않는다. */
export function formatActivityDistance(meters: number | null | undefined, discipline?: SportDiscipline | null): Measurement | null {
  if (!valid(meters)) return null;
  if (discipline === "swim") return measurement(decimal(meters, 0), "m");
  return measurement((Math.round(meters / 10) / 100).toFixed(2), "km");
}

/** 기록 목록 한 줄의 거리. 거리를 재지 않는 종목(근력·요가 등)의 0은 값 없음이다. 종목이 비어 있으면 0도 보인다. */
export function formatRecordDistance(type: string, meters: number | null | undefined): Measurement | null {
  const discipline = getDiscipline(type);
  return type && !discipline && meters === 0 ? null : formatActivityDistance(meters, discipline);
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatActivityDuration(seconds: number | null | undefined): string | null {
  if (!valid(seconds)) return null;
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  return hours ? `${hours}:${clock(whole % 3600).padStart(5, "0")}` : clock(whole);
}

export function formatActivitySpeed(kph: number | null | undefined): Measurement | null {
  return valid(kph) ? measurement(decimal(kph, 1), "km/h") : null;
}

export function formatActivityPace(secondsPerKm: number | null | undefined): Measurement | null {
  return valid(secondsPerKm) && secondsPerKm > 0
    ? measurement(clock(Math.round(secondsPerKm)), "/km", "")
    : null;
}

/** 수영 평균 페이스(/100m). 거리나 시간이 없거나 0 이면 null. */
export function formatSwimPace(meters: number | null | undefined, seconds: number | null | undefined): Measurement | null {
  if (!valid(meters) || !valid(seconds) || meters === 0 || seconds === 0) return null;
  // 초를 먼저 반올림해야 "1:60" 이 나오지 않는다.
  return measurement(clock(Math.round(seconds / meters * 100)), "/100m", "");
}

export function formatActivityElevation(meters: number | null | undefined): Measurement | null {
  return valid(meters) ? measurement(decimal(meters, 0), "m") : null;
}

export function activitySummaryTitle(
  activity: { description?: unknown; type: string },
  translate: (key: string) => string,
): string {
  const name = "name" in activity ? activity.name : undefined;
  for (const candidate of [activity.description, name]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
  }
  const discipline = getDiscipline(activity.type);
  const key = discipline === "bike" ? "sport.ride" : discipline === "run" ? "sport.run" : getSportLabelKey(activity.type);
  return translate(`common:${key}`);
}
