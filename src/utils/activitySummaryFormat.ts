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

export function formatActivityDistance(meters: number | null | undefined): Measurement | null {
  return valid(meters) ? measurement((Math.round(meters / 10) / 100).toFixed(2), "km") : null;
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
