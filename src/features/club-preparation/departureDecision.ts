import { meetingStartMs } from "./meetingSchedule";

export const departureDecisionEnabled = () =>
  import.meta.env.VITE_CLUB_MEETING_DEPARTURE_DECISION_ENABLED === "true";

export const delegatedMeetingsPath = "/meetings/delegated";

export function validDecisionTime(input: string, start: number, now = Date.now()) {
  const [date = "", time = ""] = input.split("T");
  const next = meetingStartMs(date, time);
  return next > now && next < start ? next : undefined;
}

export function departureTimeLabel(time: number, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
  }).format(time);
}

export function decisionErrorCode(error: unknown) {
  return String((error as { code?: unknown })?.code ?? "").replace(/^functions\//, "");
}
