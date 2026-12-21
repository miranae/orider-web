import { clearDraft, draftScope } from "./meetingDrafts";
import { duplicateMeeting, type Meeting } from "./domain";
/** 새 모임 초안 — 소유자·참가자·개최일을 미리 정하지 않는다. */
export function newClubMeeting(): Meeting {
  return {
    id: "new",
    kindId: "flash",
    title: "",
    date: "",
    time: "08:00",
    place: "",
    capacity: 12,
    pace: "",
    description: "",
    courseReady: false,
    fee: 0,
    joins: [{ id: "main", place: "", time: "08:00" }],
    parking: "",
    weather: "",
    status: "open",
    registrations: [],
    notices: [],
  };
}
export function meetingRequestId(uid: string, groupId: string): string {
  const key = `orider.club-meeting.request.v1.${encodeURIComponent(uid)}.${encodeURIComponent(groupId)}`;
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}
export function clearMeetingRequestId(uid: string, groupId: string): void {
  localStorage.removeItem(
    `orider.club-meeting.request.v1.${encodeURIComponent(uid)}.${encodeURIComponent(groupId)}`,
  );
}

export function canReopenMeeting(status: string | undefined): boolean {
  return status === "FINISHED" || status === "CANCELLED";
}

export function reopenMeetingPath(groupId: string, eventId: string): string {
  return `/club/${groupId}/meetings/new?from=${encodeURIComponent(eventId)}`;
}

export function copyClubMeeting(source: Meeting): Meeting {
  const copy = duplicateMeeting(source, "new");
  const venue = copy.venue ?? "outdoor";
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(copy.time) ? copy.time
    : venue === "indoor" ? "20:00" : "08:00";
  return {
    ...newClubMeeting(),
    title: source.title,
    place: copy.place,
    time,
    venue,
    capacity: copy.capacity,
    kindId: copy.kindId,
    kindName: copy.kindName,
    joins: [{ id: "main", place: copy.place, time }],
    distanceKm: copy.distanceKm,
    elevationGainM: copy.elevationGainM,
    courseTrack: copy.courseTrack,
    courseSource: copy.courseSource,
    courseCheckpoints: copy.courseCheckpoints?.filter(point => point.source !== "manual"),
    segments: copy.segments,
  };
}

export function resetMeetingDraft(uid: string, requestScope: string, draftNamespace: string): void {
  clearDraft(`${draftNamespace}.${draftScope(newClubMeeting(), false)}`);
  clearMeetingRequestId(uid, requestScope);
}

export function newIndoorFollowUp(title: string): Meeting {
  const time = "20:00";
  return {
    ...newClubMeeting(),
    title,
    venue: "indoor",
    time,
    joins: [{ id: "main", place: "", time }],
  };
}
