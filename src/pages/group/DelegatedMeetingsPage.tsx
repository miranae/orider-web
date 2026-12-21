import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import FirebaseSessionBoundary from "../../contexts/FirebaseSessionBoundary";
import { LocalizedLink } from "../../components/LocalizedLink";
import { Button, Card, Stack, buttonClass } from "../../theme/components";
import { DelegatedMeetingList } from "../../features/club-preparation/DelegatedMeetings";
import { DepartureDecisionActions, DepartureDecisionFeedback, DepartureDecisionSummary } from "../../features/club-preparation/DepartureDecisionControls";
import { useClubMeeting } from "../../features/club-preparation/useClubMeeting";
import { useClubMeetingsApi } from "../../features/club-preparation/useClubMeetingsApi";
import { useDepartureDecision } from "../../features/club-preparation/useDepartureDecision";
import { decisionErrorCode, delegatedMeetingsPath, departureDecisionEnabled } from "../../features/club-preparation/departureDecision";
import { meetingStartMs } from "../../features/club-preparation/meetingSchedule";
import type { ClubMeetingSnapshot } from "../../services/clubMeetings";

export default function DelegatedMeetingsPage() {
  return <FirebaseSessionBoundary><DelegatedMeetingContent /></FirebaseSessionBoundary>;
}

function DelegatedMeetingContent() {
  const { t } = useTranslation("clubMeeting");
  const { meetingId } = useParams();
  const { user, loading } = useAuth();
  return <Stack>
    {loading ? <p role="status">{t("departure.loading")}</p>
      : !departureDecisionEnabled() || !user || user.isAnonymous ? <p>{t("departure.unavailable")}</p>
      : meetingId ? <DelegatedDetail key={meetingId} eventId={meetingId} uid={user.uid} /> : <DelegatedMeetingList />}
  </Stack>;
}

function DelegatedDetail({ eventId, uid }: { eventId: string; uid: string }) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { getClubMeetingSnapshot } = useClubMeetingsApi();
  const [group, setGroup] = useState<string | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void getClubMeetingSnapshot(eventId).then(snapshot => {
      if (current) setGroup(snapshot.eventId === eventId && !snapshot.isHost && snapshot.departureDecision?.allowedActions.length
        ? snapshot.groupId : null);
    }).catch(error => {
      if (!current) return;
      logClientError("DelegatedMeetings.lookup", new Error("Delegated meeting lookup failed"),
        { code: decisionErrorCode(error) }, services);
      setGroup(null);
    });
    return () => { current = false; };
  }, [eventId, getClubMeetingSnapshot, attempt, services]);

  return <>
    <LocalizedLink className={buttonClass()} to={delegatedMeetingsPath}>{t("departure.myMeetings")}</LocalizedLink>
    {group ? <LiveDelegatedDetail eventId={eventId} uid={uid} groupId={group} />
      : group === null ? <>
        <p role="alert">{t("departure.unavailable")}</p>
        <Button onClick={() => { setGroup(undefined); setAttempt(value => value + 1); }}>{t("departure.reload")}</Button>
      </> : <p role="status">{t("departure.loading")}</p>}
  </>;
}

function LiveDelegatedDetail({ eventId, uid, groupId }: { eventId: string; uid: string; groupId: string }) {
  const { t } = useTranslation("clubMeeting");
  const snapshot = useClubMeeting(eventId, uid, groupId, true);
  const services = useFirebaseServices();
  const retry = () => void snapshot.reload().catch(error => {
    logClientError("DelegatedMeetings.retry", new Error("Delegated meeting refresh failed"),
      { code: decisionErrorCode(error) }, services);
  });
  if (snapshot.error && !snapshot.data) return <>
    <p role="alert">{t("departure.unavailable")}</p>
    <Button onClick={retry}>{t("departure.reload")}</Button>
  </>;
  if (!snapshot.data) return <p role="status">{t("departure.loading")}</p>;
  return <DelegatedActions data={snapshot.data} reload={snapshot.reload} readFailed={!!snapshot.error} retry={retry} />;
}

function DelegatedActions({ data, reload, readFailed, retry }: {
  data: ClubMeetingSnapshot; reload: () => Promise<ClubMeetingSnapshot | undefined>; readFailed: boolean; retry: () => void;
}) {
  const { t } = useTranslation("clubMeeting");
  const { meeting } = data;
  const start = meetingStartMs(meeting.date, meeting.time);
  const control = useDepartureDecision(data, !data.isHost && !readFailed, start, reload);
  const view = control.decision;
  const authorized = view && !("delegate" in view) && view.allowedActions.some(action => action === "proceed");
  const cancelled = view?.decision === "cancelled";
  return <>
    {readFailed && <Button onClick={retry}>{t("departure.reload")}</Button>}
    <DepartureDecisionFeedback control={control} />
    {authorized ? <Card title={meeting.title}>
      <Stack>
        <DepartureDecisionSummary decision={view} />
        <DepartureDecisionActions key={view.version} decision={view} control={control} start={start}
          title={meeting.title} disabled={control.cancelUnconfirmed || data.rideStatus !== "OPEN"} />
      </Stack>
    </Card> : cancelled ? <DepartureDecisionSummary decision={view} />
      : control.reading || control.saving ? <p role="status">{t("departure.loading")}</p>
      : <p>{t("departure.unavailable")}</p>}
  </>;
}
