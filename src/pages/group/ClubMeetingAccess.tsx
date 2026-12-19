import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import { callMeetingInvite, meetingInviteErrorCode, reportMeetingInviteFailure, type MeetingInviteSummary } from "../../features/group/meetingInviteApi";
import type { useMeetingClubJoin } from "../../features/group/useMeetingClubJoin";
import { useInPlaceSignIn } from "../../hooks/useInPlaceSignIn";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { Alert, Button, Card, Stack, Text } from "../../theme/components";

type Join = ReturnType<typeof useMeetingClubJoin>;

export function MeetingInviteResult({ result, onOnboard }: { result?: NonNullable<Join["result"]>; onOnboard?: () => void }) {
  const { t } = useTranslation("clubMeeting");
  return <Stack align="start">
    {result && <Alert variant={result.attendance === "attending" ? "success" : "info"}>{t(`inviteLanding.${result.attendance}`)}</Alert>}
    {onOnboard && <Button variant="secondary" onClick={onOnboard}>{t("inviteLanding.onboarding")}</Button>}
  </Stack>;
}

export default function ClubMeetingAccess({ groupId, meetingId, uid, join, onOnboard, retryRole }: {
  groupId: string;
  meetingId: string;
  uid?: string;
  join: Join;
  onOnboard?: () => void;
  retryRole: () => void;
}) {
  const { t, i18n } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const { login, pending, failed } = useInPlaceSignIn();
  const [summary, setSummary] = useState<MeetingInviteSummary | "unavailable" | "error">();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    void callMeetingInvite(services, "getClubMeetingInviteSummary", { groupId, meetingId }).then(value => {
      if (current) setSummary(value);
    }).catch(error => {
      if (!current) return;
      const unavailable = meetingInviteErrorCode(error) === "functions/not-found";
      if (!unavailable && services.scope !== "embedded") reportMeetingInviteFailure("summary", error, services);
      setSummary(unavailable ? "unavailable" : "error");
    });
    return () => { current = false; };
  }, [groupId, meetingId, retry, services, uid]);

  const result = join.result && <MeetingInviteResult result={join.result} onOnboard={onOnboard} />;
  const signIn = !uid && <Button variant="secondary" loading={pending} onClick={() => void login()}>{t("focusedClub.signIn")}</Button>;
  if (!summary) return result || <LoadingSkeleton kind="list" count={2} />;
  if (summary === "error") return result || <ErrorState title={t("inviteLanding.summaryError")} onRetry={() => {
    setSummary(undefined);
    setRetry(retry + 1);
  }} />;
  if (summary === "unavailable" || !("title" in summary)) {
    return <Stack align="start">
      <EmptyState title={t(`inviteLanding.${summary === "unavailable" ? summary : summary.status}`)} />
      {signIn}
      {failed && <Alert variant="warning">{t("common:auth.loginFailed")}</Alert>}
      {join.result && onOnboard && <MeetingInviteResult onOnboard={onOnboard} />}
    </Stack>;
  }
  const { course } = summary;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return <Card title={summary.title} sub={summary.clubName}>
    <Stack align="start">
      <Text>{new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(summary.startTimeMs)}</Text>
      {course?.venue && <Text>{t(`inviteLanding.${course.venue}`)}</Text>}
      {course?.distanceKm != null && <Text>{t("inviteLanding.distance", { value: number.format(course.distanceKm) })}</Text>}
      {course?.elevationGainM != null && <Text>{t("inviteLanding.elevation", { value: number.format(course.elevationGainM) })}</Text>}
      {result}
      {join.result?.membership === "active" && <Button variant="secondary" onClick={retryRole}>{t("inviteLanding.refresh")}</Button>}
      {join.state === "retry" && <ErrorState title={t("inviteLanding.retry")} onRetry={join.retry} />}
      {(join.state === "unavailable" || join.state === "capacity" || join.state === "conflict") &&
        <Alert variant="warning">{t(`inviteLanding.${join.state}`)}</Alert>}
      {failed && <Alert variant="warning">{t("common:auth.loginFailed")}</Alert>}
      {!result && summary.status === "live" && <Alert variant="info">{t("inviteLanding.live")}</Alert>}
      {(summary.status === "live" || join.state === "unavailable") && signIn}
      {!result && summary.status === "open" && (join.state === "idle" || join.state === "joining") &&
        <Button variant="primary" loading={pending || join.state === "joining"} disabled={join.active && !!uid} onClick={async () => {
          const id = join.begin();
          if (!uid && id && !await login(id)) join.cancelLogin(id);
        }}>{t("inviteLanding.attend")}</Button>}
    </Stack>
  </Card>;
}
