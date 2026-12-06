import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import Avatar from "../Avatar";
import { LocalizedLink as Link } from "../LocalizedLink";
import { LoadingSkeleton } from "../redesign";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import { useMyClubHome } from "../../hooks/useMyClubHome";
import { normalizeGroupInviteCode } from "../../features/group/groupInviteLink";
import { activityTimestampParts, toLocalDate } from "../../utils/dateUtils";
import { normalizeStartTime } from "../../utils/event-time";
import { Alert, Button, Card, Chip, Input, Select, Stack, Text, buttonClass } from "../../theme/components";
import "./HomeMyClub.css";

export default function HomeMyClub({ uid }: { uid: string }) {
  const { t, i18n } = useTranslation("dashboard");
  const { query, selection } = useMyClubHome(uid);
  const summary = query.data;
  if (summary === null && !query.isError) return null;

  const club = summary?.state === "ok" ? summary.clubs.find(item => item.groupId === summary.selectedGroupId) : undefined;
  if (query.isError || (summary?.state === "ok" && !club)) {
    return (
      <section className="home-my-club" aria-label={t("myClub.title")}>
        <Card className="home-my-club-card" data-testid="F1-7">
          <Stack>
            <Alert variant="danger" role="alert">{t("myClub.loadFailed")}</Alert>
            <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>{t("myClub.retry")}</Button>
          </Stack>
        </Card>
      </section>
    );
  }

  if (!summary) {
    return <section className="home-my-club home-my-club-card" aria-label={t("myClub.title")} data-testid="F1-7"><LoadingSkeleton /></section>;
  }
  if (summary.state === "no_club") {
    return <section className="home-my-club" aria-label={t("myClub.title")}><JoinClubCard /></section>;
  }
  if (!club) return null;

  const base = `/club/${encodeURIComponent(club.groupId)}`;
  const meetingPath = (eventId: string) => `${base}/meetings/${encodeURIComponent(eventId)}`;
  const { nextMeeting, latestFinished, unread } = summary;
  const unreadCount = unread.posts + unread.meetings;
  const startTime = normalizeStartTime(nextMeeting?.startTime);
  const locale = i18n.language;
  const time = activityTimestampParts(startTime, locale);
  const meetingTime = time && locale.startsWith("ko")
    ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(startTime)
    : time?.time;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const meetingDate = time?.day === "today" ? t("myClub.today")
    : startTime > 0 && toLocalDate(startTime) === toLocalDate(tomorrow.getTime()) ? t("myClub.tomorrow")
    : time?.date;

  return (
    <section className="home-my-club" aria-label={t("myClub.title")}>
      <Card className="home-my-club-card" aria-busy={selection.isPending || undefined}>
        <Stack gap="var(--space-2)">
          <div className="home-my-club-header">
            <Link to={base} data-testid="F1-1" className="home-my-club-identity">
              <Avatar name={club.name} imageUrl={club.avatarUrl ?? undefined} size="md" />
              <div className="home-my-club-heading">
                <Text as="span" variant="caption" tone="secondary">{t("myClub.title")}</Text>
                <Text as="h2" variant="subtitle" className="home-my-club-title">{club.name}</Text>
              </div>
            </Link>
            {summary.clubs.length > 1 && (
              <Select variant="filter" data-testid="F1-2" value="" aria-label={t("myClub.switchClub")} disabled={selection.isPending}
                onChange={event => selection.mutate(event.target.value)}>
                <option value="" disabled>{t("myClub.switchClub")}</option>
                {summary.clubs.map(item => <option key={item.groupId} value={item.groupId} disabled={item.groupId === club.groupId}>{item.name}</option>)}
              </Select>
            )}
          </div>
          {selection.isError && <Alert variant="danger" role="alert">{t("myClub.switchFailed")}</Alert>}
          {nextMeeting ? (
            <Link to={meetingPath(nextMeeting.eventId)} data-testid="F1-3" className="home-my-club-row">
              <Text as="span" variant="body" weight={600} className="home-my-club-title">{nextMeeting.title}</Text>
              <div className="home-my-club-meta">
                {nextMeeting.status === "LIVE" && <Chip variant="success" dot>{t("myClub.live")}</Chip>}
                {time && <Text variant="caption" tone="secondary"><time dateTime={time.iso}>{meetingDate} {meetingTime}</time></Text>}
                <Text variant="caption" tone="secondary">{t(nextMeeting.indoor ? "myClub.indoor" : "myClub.outdoor")}</Text>
                <Text variant="caption" tone="secondary">{t(nextMeeting.registered ? "myClub.registered" : "myClub.notRegistered")}</Text>
              </div>
            </Link>
          ) : <Text as="p" variant="bodySmall" tone="secondary" data-testid="F1-3" className="home-my-club-row">{t("myClub.noMeetings")}</Text>}
          {latestFinished && (
            <Link to={`${meetingPath(latestFinished.eventId)}#results`} data-testid="F1-4" className="home-my-club-row home-my-club-result">
              <Text variant="bodySmall" weight={600} className="home-my-club-title">{latestFinished.title}</Text>
              <Text variant="caption" tone="secondary">{t(latestFinished.resultReady ? "myClub.viewResults" : "myClub.resultsPending")}</Text>
            </Link>
          )}
          {unreadCount > 0 && (
            <Link to={`${base}/news`} data-testid="F1-5" className={buttonClass({ variant: "secondary", size: "sm", touchHeight: true, wrap: true })}>
              {t("myClub.unread", { total: unreadCount >= 10 ? "9+" : new Intl.NumberFormat(locale).format(unreadCount) })}
            </Link>
          )}
        </Stack>
      </Card>
    </section>
  );
}

function JoinClubCard() {
  const { t } = useTranslation("dashboard");
  const navigate = useLocalizedNavigate();
  const [code, setCode] = useState("");
  const inviteCode = normalizeGroupInviteCode(code);
  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inviteCode) return;
    setCode("");
    navigate(`/club/join/${encodeURIComponent(inviteCode)}`);
  };

  return (
    <Card className="home-my-club-card" data-testid="F1-6">
      <Stack>
        <Text as="h2" variant="subtitle">{t("myClub.joinTitle")}</Text>
        <form className="home-my-club-join" onSubmit={join}>
          <Input aria-label={t("myClub.inviteCode")} placeholder={t("myClub.inviteCode")} value={code}
            autoCapitalize="characters" autoComplete="off" spellCheck={false} onChange={event => setCode(event.target.value)} />
          <Button type="submit" disabled={!inviteCode}>{t("myClub.join")}</Button>
        </form>
        <Link to="/clubs" className={buttonClass({ variant: "ghost", size: "sm", touchHeight: true, wrap: true })}>{t("myClub.browse")}</Link>
      </Stack>
    </Card>
  );
}
