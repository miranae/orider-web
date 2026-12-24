import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import type { Meeting } from "./domain";
import { checkOfficialRoute } from "./indoorCourseCatalog";
import { validatedMeetingSource } from "./meetingRegistration";
import { newIndoorFollowUp } from "./meetingCopy";

export class IndoorFollowUpCourseChanged extends Error {}

export type IndoorConversionAccess = {
  provider: "club-lara" | "travel-workshop";
  builtinCourseId?: string;
  /** 원래 모임에 저장된 코스. 후속 모임은 이 경로를 기본으로 쓴다. */
  previousCourse?: Meeting;
};

export type ReadIndoorConversionAccess =
  (snapshot: ClubMeetingSnapshot) => IndoorConversionAccess | undefined;

export const readIndoorConversionAccess: ReadIndoorConversionAccess = snapshot => {
  const source = validatedMeetingSource(snapshot);
  if (!source) return;
  const course = snapshot.meeting.courseSource;
  if (course?.kind === "builtin" && course.id && /^builtin_[a-z0-9][a-z0-9_]{0,47}$/.test(course.id)) {
    return { provider: source.provider, builtinCourseId: course.id,
      ...(snapshot.meeting.courseTrack && { previousCourse: snapshot.meeting }) };
  }
  return { provider: source.provider };
};

export function indoorFollowUpSource(
  snapshot: ClubMeetingSnapshot | null | undefined,
  groupId: string | undefined,
  eventId: string | undefined,
  canCreate: boolean,
  readConversion?: ReadIndoorConversionAccess,
) {
  if (!canCreate || !snapshot || snapshot.groupId !== groupId || snapshot.eventId !== eventId ||
    snapshot.meeting.venue !== "outdoor") return;
  const status = snapshot.meeting.status === "cancelled" ? "CANCELLED" : snapshot.rideStatus;
  if (!status || !["OPEN", "LIVE", "FINISHED", "CANCELLED"].includes(status)) return;
  const conversion = readConversion?.(snapshot);
  if (conversion?.provider !== "club-lara" && conversion?.provider !== "travel-workshop") return;
  return { status, title: snapshot.meeting.title, date: snapshot.meeting.date, time: snapshot.meeting.time, ...conversion };
}

export function normalizeIndoorFollowUp(meeting: Meeting, place = ""): Meeting {
  return {
    ...newIndoorFollowUp(meeting.title),
    kindId: meeting.kindId,
    kindName: meeting.kindName,
    date: meeting.date,
    time: meeting.time,
    capacity: meeting.capacity,
    pace: meeting.pace,
    description: meeting.description,
    fee: meeting.fee,
    place,
    joins: [{ id: "main", place, time: meeting.time }],
    courseSource: meeting.courseSource,
    courseTrack: meeting.courseTrack,
    segments: meeting.segments,
    distanceKm: meeting.distanceKm,
    elevationGainM: meeting.elevationGainM,
    courseCheckpoints: meeting.courseCheckpoints,
    courseStops: meeting.courseStops,
    courseHighlights: meeting.courseHighlights,
    courseInfoVersion: meeting.courseInfoVersion,
    courseReady: meeting.courseReady,
  };
}

export function validateFollowUpCourse(
  meeting: Meeting, id: string | undefined, services: FirebaseServices, previous?: Meeting,
) {
  return checkOfficialRoute(meeting, id, services, previous);
}
