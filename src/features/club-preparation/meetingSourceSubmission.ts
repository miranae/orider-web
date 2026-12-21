import type { CreateMeetingFromSourceRequest, MeetingSourceDraft } from "../../services/clubMeetingSource";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import type { Meeting } from "./domain";
import { meetingStartMs } from "./meetingSchedule";

export function sourceMeetingIssue(source: MeetingSourceDraft, meeting: Meeting) {
  const fields = source.snapshot.fields;
  if (!fields.dates?.includes(meeting.date)) return "date";
  if (!Number.isFinite(meetingStartMs(meeting.date, meeting.time))) return "time";
  if (!meeting.place.trim() || /^(?:미정|미확인|추후\s*공지|tbd|unknown)$/i.test(meeting.place.trim())) return "place";
  return null;
}

export function sourceSubmissionFailure(error: unknown) {
  const code = firebaseDiagnosticCode(error).replace(/^functions\//, "");
  const details = (error as { details?: { reason?: string } } | null)?.details;
  if (code === "failed-precondition" && details?.reason === "SOURCE_SCHEDULE_CANCELLED") return "cancelled";
  if (code === "permission-denied" || code === "unauthenticated") return "denied";
  if (code === "failed-precondition" || code === "invalid-argument" || code === "already-exists") return "rejected";
  return "uncertain";
}

export type SourceSubmission = { request: CreateMeetingFromSourceRequest; draftVersion: string | null; scope: string };
