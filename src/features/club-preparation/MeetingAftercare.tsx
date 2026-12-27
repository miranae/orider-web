import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import NextEventContinuation from "../../components/group/NextEventContinuation";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import type { ClubMeetingListItem, ClubMeetingRecap } from "../../services/clubMeetings";
import { logClientError } from "../../services/errorLogger";
import { Button, Card, Stack, buttonClass } from "../../theme/components";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { meetingEventStatus, meetingStartMs } from "../group/UnifiedClubEventList";
import { reopenMeetingPath } from "./meetingCopy";
import MeetingRecapShare from "./share/MeetingRecapShare";
import { useClubMeetingsApi } from "./useClubMeetingsApi";

const MAX_NEXT_MEETING_PAGES = 5;

function nextClubMeeting(items: ClubMeetingListItem[], eventId: string, now: number) {
  return items.filter(item => item.eventId !== eventId && meetingEventStatus(item) === "OPEN" && meetingStartMs(item) > now)
    .sort((a, b) => meetingStartMs(a) - meetingStartMs(b))[0];
}

export function MeetingContinuation({ groupId, eventId, leader, completed }: {
  groupId: string; eventId: string; leader: boolean; completed: boolean;
}) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { listClubMeetings } = useClubMeetingsApi();
  const [next, setNext] = useState<ClubMeetingListItem>();
  useEffect(() => {
    if (leader || !completed) return;
    let current = true;
    const viewer = services.auth.currentUser;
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
    void findNext().catch(error => {
      if (current) logClientError("MeetingContinuation.nextMeeting", new Error("Next meeting lookup failed"),
        { code: firebaseDiagnosticCode(error) }, services, viewer);
    });
    return () => { current = false; };
  }, [groupId, eventId, leader, completed, listClubMeetings, services]);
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

export function MeetingRecordings({ groupId, eventId, uid, publicClubUrl, allowShare, pauseShare, refreshKey }: {
  groupId: string; eventId: string; uid: string; publicClubUrl?: string; allowShare: boolean;
  /** 새 공유 시작만 막는다. 다시 만들지 않으므로 열린 크루 카드 대화상자는 남는다(#2652). */
  pauseShare?: boolean;
  /** 바뀌면 결과를 다시 읽는다. 다시 만들지 않으므로 열린 크루 카드 대화상자는 남는다(#2650). */
  refreshKey?: string;
}) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { getClubMeetingRecap } = useClubMeetingsApi();
  const [attempt, setAttempt] = useState(0);
  const [recap, setRecap] = useState<ClubMeetingRecap | "error">();
  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void getClubMeetingRecap(eventId).then(result => {
      if (current) setRecap(result);
    }, error => {
      if (!current) return;
      setRecap("error");
      logClientError("MeetingRecordings.recap", new Error("Meeting recap lookup failed"),
        { code: firebaseDiagnosticCode(error) }, services, viewer);
    });
    return () => { current = false; };
  }, [eventId, attempt, refreshKey, getClubMeetingRecap, services]);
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
      {allowShare && <MeetingRecapShare key={eventId} eventId={eventId} uid={uid} publicClubUrl={publicClubUrl}
        canOpen={!pauseShare && !!recap && recap !== "error" && recap.state === "ready"} refreshKey={refreshKey} />}
    </Stack>
  </Card>;
}
