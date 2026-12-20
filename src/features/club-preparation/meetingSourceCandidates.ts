import type { MeetingSourceDraft } from "../../services/clubMeetingSource";
import { newClubMeeting } from "./meetingCopy";

export function meetingFromSource(source: MeetingSourceDraft, kindId: string) {
  const { fields } = source.snapshot;
  const time = fields.startsAt
    ? new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(new Date(fields.startsAt))
    : "";
  const place = fields.meetingPlace ?? "";
  return {
    ...newClubMeeting(),
    title: fields.title ?? "",
    kindId,
    date: fields.dates?.length === 1 ? fields.dates[0] ?? "" : "",
    venue: "outdoor" as const,
    time,
    place,
    capacity: 0,
    joins: [{ id: "main", place, time }],
  };
}

/** Read only explicitly labelled lines. Values require a separate adoption action. */
export function meetingSourceCandidates(text: string) {
  const times = new Set<string>();
  const places = new Set<string>();
  const distances = new Set<number>();
  const speeds = new Set<string>();
  const capacities = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const field = /^\s*(?:[-•]\s*)?([^:：]+)[:：]\s*(.*?)\s*$/.exec(line);
    if (!field) continue;
    const [, label = "", value = ""] = field;
    if (/^(?:집결\s*(?:시각|시간)|meet(?:ing)? time)$/i.test(label)) {
      const time = /^(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})$/.exec(value);
      if (!time || Number(time[3]) > 59) continue;
      const hour = Number(time[2]);
      if (time[1] ? hour < 1 || hour > 12 : hour > 23) continue;
      const hour24 = time[1] ? hour % 12 + (time[1] === "오후" ? 12 : 0) : hour;
      times.add(`${String(hour24).padStart(2, "0")}:${time[3]}`);
    } else if (/^(?:집결\s*(?:장소|지)|meeting place)$/i.test(label)) {
      if (value && value.length <= 120 && !/미정|추후|미확정|\b(?:tbd|pending|unknown)\b/i.test(value)) places.add(value);
    } else if (/^(?:총\s*거리|거리|distance)$/i.test(label)) {
      const km = /^(\d{1,4}(?:\.\d{1,2})?)\s*km$/i.exec(value);
      if (km && Number(km[1]) > 0) distances.add(Number(km[1]));
    } else if (/^(?:평속|평균\s*속도|average speed)$/i.test(label)) {
      if (/^\d{1,2}(?:\.\d)?(?:\s*[-–~]\s*\d{1,2}(?:\.\d)?)?\s*km\/h$/i.test(value)) speeds.add(value);
    } else if (/^(?:모집\s*정원|정원|capacity)$/i.test(label)) {
      const count = /^(\d{1,3})\s*(?:명|people|riders)$/i.exec(value);
      if (count && Number(count[1]) >= 1 && Number(count[1]) <= 200) capacities.add(Number(count[1]));
    }
  }
  return {
    times: [...times], places: [...places], distances: [...distances], speeds: [...speeds], capacities: [...capacities],
  };
}
