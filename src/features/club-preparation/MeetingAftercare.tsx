import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import NextEventContinuation from "../../components/group/NextEventContinuation";
import type { ClubMeetingListItem, ClubMeetingRecap } from "../../services/clubMeetings";
import { Button, Card, Stack, buttonClass } from "../../theme/components";
import { meetingEventStatus, meetingStartMs } from "../group/UnifiedClubEventList";
import { reopenMeetingPath } from "./meetingCopy";
import MeetingRecapShare from "./share/MeetingRecapShare";
import { useClubMeetingsApi } from "./useClubMeetingsApi";

const MAX_NEXT_MEETING_PAGES = 10;

function nextClubMeeting(items: ClubMeetingListItem[], eventId: string, now: number) {
  return items.filter(item => item.eventId !== eventId && meetingEventStatus(item) === "OPEN" && meetingStartMs(item) > now)
    .sort((a, b) => meetingStartMs(a) - meetingStartMs(b))[0];
}

export function MeetingContinuation({ groupId, eventId, leader, completed }: {
  groupId: string; eventId: string; leader: boolean; completed: boolean;
}) {
  const { t } = useTranslation("clubMeeting");
  const { listClubMeetings } = useClubMeetingsApi();
  const [next, setNext] = useState<ClubMeetingListItem>();
  useEffect(() => {
    if (leader || !completed) return;
    let current = true;
    setNext(undefined);
    async function findNext() {
      const now = Date.now();
      let cursor: string | undefined;
      let nearest: ClubMeetingListItem | undefined;
      for (let page = 0; current && page < MAX_NEXT_MEETING_PAGES; page++) {
        const { meetings, nextCursor } = await listClubMeetings(groupId, cursor);
        if (!current) return;
        const candidate = nextClubMeeting(meetings, eventId, now);
        if (candidate && (!nearest || meetingStartMs(candidate) < meetingStartMs(nearest))) nearest = candidate;
        // The server pages by descending start time. Once we reach past meetings,
        // later pages cannot contain a closer future meeting.
        if (!nextCursor || meetings.some(item => {
          const start = meetingStartMs(item);
          return start > 0 && start <= now;
        })) {
          if (nearest && meetingStartMs(nearest) > Date.now()) setNext(nearest);
          return;
        }
        cursor = nextCursor;
      }
    }
    // Keep the upcoming-list link if the scan fails or reaches its request limit.
    void findNext().catch(() => {});
    return () => { current = false; };
  }, [groupId, eventId, leader, completed, listClubMeetings]);
  return <Card>
    <Stack>
      {(leader || !completed) && <Link className={buttonClass({ variant: "secondary" })} to={reopenMeetingPath(groupId, eventId)}>
        {t(completed ? "journey.openNext" : "journey.reopen")}
      </Link>}
      {leader && completed && <Link to={reopenMeetingPath(groupId, eventId)}>{t("journey.reopen")}</Link>}
      {!leader && completed && <>
        {next ? <Link to={`/club/${groupId}/meetings/${next.eventId}`}>
          {t("journey.nextMeeting")} · {next.meeting.title} · {next.meeting.date} {next.meeting.time}
        </Link> : <NextEventContinuation groupId={groupId} />}
        <Link to={reopenMeetingPath(groupId, eventId)}>{t("journey.reopen")}</Link>
      </>}
    </Stack>
  </Card>;
}

export function MeetingRecordings({ groupId, eventId, uid, publicClubUrl, allowShare }: {
  groupId: string; eventId: string; uid: string; publicClubUrl?: string; allowShare: boolean;
}) {
  const { t } = useTranslation("clubMeeting");
  const { getClubMeetingRecap } = useClubMeetingsApi();
  const [attempt, setAttempt] = useState(0);
  const [recap, setRecap] = useState<ClubMeetingRecap | "error">();
  useEffect(() => {
    let current = true;
    void getClubMeetingRecap(eventId).then(result => {
      if (current) setRecap(result);
    }, () => { if (current) setRecap("error"); });
    return () => { current = false; };
  }, [eventId, attempt, getClubMeetingRecap]);
  const rideIds = recap && recap !== "error" && recap.state === "ready"
    ? [...new Set(recap.publicRiders.flatMap(rider => rider.groupRideId ? [rider.groupRideId] : []))]
    : [];
  return <Card>
    <h2>{t("journey.recordings")}</h2>
    <Stack>
      {!recap && <p role="status">{t("journey.recordingsLoading")}</p>}
      {recap === "error" && <p role="alert">{t("journey.recordingsError")}</p>}
      {recap && recap !== "error" && recap.state !== "ready" && <p>{t("journey.recordingsPending")}</p>}
      {recap && (recap === "error" || recap.state !== "ready") &&
        <Button onClick={() => { setRecap(undefined); setAttempt(n => n + 1); }}>{t("journey.retry")}</Button>}
      {recap && recap !== "error" && recap.state === "ready" && !rideIds.length && <p>{t("journey.recordingsEmpty")}</p>}
      {rideIds.map((id, index) => <Link key={id} to={`/club/${groupId}/rides/${encodeURIComponent(id)}?from=meeting`}>
        {rideIds.length === 1 ? t("journey.viewRecording") : t("journey.viewRecordingNumber", { number: index + 1 })}
      </Link>)}
      {allowShare && recap && recap !== "error" && recap.state === "ready" &&
        <MeetingRecapShare eventId={eventId} uid={uid} publicClubUrl={publicClubUrl} />}
    </Stack>
  </Card>;
}
