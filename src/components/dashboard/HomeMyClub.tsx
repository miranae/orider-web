import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Users } from "lucide-react";
import Avatar from "../Avatar";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { LocalizedLink as Link } from "../LocalizedLink";
import { LoadingSkeleton } from "../redesign";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import { useMyClubHome, useMyClubUpcomingMeetings, type MyClubMeetingRow } from "../../hooks/useMyClubHome";
import { normalizeGroupInviteCode } from "../../features/group/groupInviteLink";
import { activityTimestampParts, toLocalDate } from "../../utils/dateUtils";
import { normalizeStartTime } from "../../utils/event-time";
import { Alert, Button, Card, Chip, DropdownSelect, Input, List, ListRow, Stack, Text, buttonClass, listActionClass } from "../../theme/components";
import "./HomeMyClub.css";

export default function HomeMyClub({ uid }: { uid: string }) {
  const { t, i18n } = useTranslation("dashboard");
  const { query, selection } = useMyClubHome(uid);
  const summary = query.data;
  // 다음 모임이 있는 클럽만 모임 목록을 읽는다 — 없으면 호출하지 않는다.
  const upcoming = useMyClubUpcomingMeetings(uid, summary?.state === "ok" && summary.nextMeeting ? summary.selectedGroupId : null);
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
  const locale = i18n.language;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  // 날짜 칸(월·일) + 한 줄 정보(오늘·내일·요일 시각 · 실내외 · 신청).
  const schedule = (start: number) => {
    if (!(start > 0)) return null;
    const date = new Date(start);
    const time = activityTimestampParts(start, locale);
    const day = time?.day === "today" ? t("myClub.today")
      : toLocalDate(start) === toLocalDate(tomorrow.getTime()) ? t("myClub.tomorrow")
      : new Intl.DateTimeFormat(locale, { weekday: "short" }).format(date);
    const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
    return {
      date: { month: new Intl.DateTimeFormat(locale, { month: "short" }).format(date), day: String(date.getDate()) },
      when: <time dateTime={new Date(start).toISOString()}>{day} {clock}</time>,
    };
  };
  // 목록을 받았으면 진행 중·다가오는 모임 전부(5개 높이까지, 넘치면 카드 안에서 스크롤), 받기 전·실패면 요약의 다음 모임 하나.
  const rows: MyClubMeetingRow[] = upcoming.data?.length ? upcoming.data
    : nextMeeting ? [{ eventId: nextMeeting.eventId, title: nextMeeting.title, startTime: normalizeStartTime(nextMeeting.startTime), live: nextMeeting.status === "LIVE", indoor: nextMeeting.indoor }]
    : [];
  return (
    <section className="home-my-club" aria-label={t("myClub.title")}>
      <Card className="home-my-club-card" aria-busy={selection.isPending || undefined}>
        <Stack gap="var(--space-2)">
          <div className="home-my-club-header">
            <Link to={base} data-testid="F1-1" className="home-my-club-identity">
              {/* 클럽 이미지가 없으면 사람 아바타의 색 글자 대신 차분한 클럽 아이콘 — 카드 안에서 튀지 않게. */}
              {club.avatarUrl ? <Avatar name={club.name} imageUrl={club.avatarUrl} size="md" />
                : <span className="home-my-club-mark" aria-hidden="true"><Users size={ICON_SIZE.md} /></span>}
              <div className="home-my-club-heading">
                <Text as="span" variant="caption" tone="secondary">{t("myClub.title")}</Text>
                <Text as="h2" variant="subtitle" className="home-my-club-title">{club.name}</Text>
              </div>
            </Link>
            {summary.clubs.length > 1 && (
              <DropdownSelect iconOnly label={t("myClub.switchClub")} value={club.groupId} disabled={selection.isPending}
                options={summary.clubs.map(item => ({ value: item.groupId, label: item.name }))}
                onChange={groupId => { if (groupId !== club.groupId) selection.mutate(groupId); }} />
            )}
          </div>
          {selection.isError && <Alert variant="danger" role="alert">{t("myClub.switchFailed")}</Alert>}
          {rows.length ? (
            <List maxVisibleRows={5} aria-label={t("myClub.meetings")}>
              {rows.map((row, index) => {
                const when = schedule(row.startTime);
                const registered = row.eventId === nextMeeting?.eventId ? t(nextMeeting.registered ? "myClub.registered" : "myClub.notRegistered") : null;
                return <li key={row.eventId}>
                  <Link to={meetingPath(row.eventId)} data-testid={index === 0 ? "F1-3" : undefined} className={listActionClass()}>
                    <ListRow date={when?.date} title={row.title} chevron
                      meta={<>{when?.when}{when && " · "}{t(row.indoor ? "myClub.indoor" : "myClub.outdoor")}{registered && ` · ${registered}`}</>}
                      trailing={row.live ? <Chip variant="success" dot>{t("myClub.live")}</Chip> : undefined} />
                  </Link>
                </li>;
              })}
            </List>
          ) : <Text as="p" variant="bodySmall" tone="secondary" data-testid="F1-3" className="home-my-club-row">{t("myClub.noMeetings")}</Text>}
          {latestFinished && (
            <List aria-label={t("myClub.viewResults")}>
              <li><Link to={`${meetingPath(latestFinished.eventId)}#results`} data-testid="F1-4" className={listActionClass()}>
                <ListRow title={latestFinished.title} meta={t(latestFinished.resultReady ? "myClub.viewResults" : "myClub.resultsPending")} chevron />
              </Link></li>
            </List>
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
