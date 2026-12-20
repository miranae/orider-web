import type { ClubMeetingSnapshot } from "../../services/clubMeetings";
import { BUILTIN_COURSES, loadBuiltinCoursePlan } from "./builtinCourseCatalog";
import { indoorCourseIssue, type Meeting } from "./domain";
import { newIndoorFollowUp } from "./meetingCopy";
import { applyCoursePlan, clearCourse } from "./meetingCoursePlan";

export class IndoorFollowUpCourseChanged extends Error {}

export type IndoorConversionAccess = {
  provider: "club-lara" | "travel-workshop";
  builtinCourseId?: string;
};

// Supply this adapter only once the conversion snapshot exposes trusted provenance
// and a course reuse decision for the current viewer.
export type ReadIndoorConversionAccess =
  (snapshot: ClubMeetingSnapshot) => IndoorConversionAccess | undefined;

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

function trackGeometry(track: Meeting["courseTrack"]) {
  return track && [track.points.map(point => [point.lat, point.lon, point.ele]), track.segmentStarts ?? []];
}

export async function validateFollowUpCourse(meeting: Meeting, id?: string) {
  const builtin = BUILTIN_COURSES.find(course => course.id === id);
  if (!builtin) return clearCourse(meeting);
  const canonical = applyCoursePlan(clearCourse(meeting), await loadBuiltinCoursePlan(builtin));
  if (indoorCourseIssue(canonical)) return clearCourse(meeting);
  if (meeting.courseSource?.kind === "builtin" &&
      JSON.stringify(trackGeometry(meeting.courseTrack)) === JSON.stringify(trackGeometry(canonical.courseTrack))) return meeting;
  return canonical;
}
