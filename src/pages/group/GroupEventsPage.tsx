import { DelegatedMeetingsEntry } from "../../features/club-preparation/DelegatedMeetings";
import { departureDecisionEnabled } from "../../features/club-preparation/departureDecision";
import NoticeEntryLinks from "../../features/external-meeting-notices/NoticeEntryLinks";
import { externalNoticesEnabled } from "../../features/external-meeting-notices/paths";
import FirstClubMeeting from "../../features/group/FirstClubMeeting";
import { useEmbeddedContent } from "../../embedded/surfaceLoading";
import { useMyClubSeen } from "../../hooks/useMyClubHome";
import FirebaseSessionBoundary from "../../contexts/FirebaseSessionBoundary";
import { useLocalizedPath } from "../../hooks/useLocalizedNavigate";
import { useClubMeetingsApi } from "../../features/club-preparation/useClubMeetingsApi";
import ClubCafeSchedulePanel from "../../features/group/ClubCafeSchedulePanel";
import {
  type ClubMeetingListItem,
} from "../../services/clubMeetings";
import { isActiveEventRegistration } from "../../features/event/activeRegistration";
import { isEventHost } from "../../features/event/eventHost";
import { useEffect, useState, useRef } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { doc, getDoc } from "firebase/firestore";
import { getVisibleEventPage } from "../../services/eventDiscovery";
import { groupCalendarUrl } from "../../features/group/groupCalendar";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { normalizeStartTime } from "../../utils/event-time";
import { useAuth } from "../../contexts/AuthContext";
import { useGroup, useGroupMemberRole } from "../../hooks/useGroup";
import { canManageGroup } from "../../features/group/groupPermissions";
import GroupSubNav from "../../components/group/GroupSubNav";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
} from "../../components/redesign";
import { UnifiedClubEventList, type ClubEvent } from "../../features/group/UnifiedClubEventList";
import { clubEventQuery, type ClubEventWindow } from "../../features/group/clubEventWindow";
import { Button, buttonClass, Disclosure } from "../../theme/components";
import { logClientError } from "../../services/errorLogger";
import { useMobile } from "../../hooks/useMobile";

export default function GroupEventsPage() {
  return <FirebaseSessionBoundary><GroupEventsContent /></FirebaseSessionBoundary>;
}

function GroupEventsContent() {
  const services = useFirebaseServices();
  const { firestore } = services;
  const viewer = services.auth.currentUser;
  const { listClubMeetings } = useClubMeetingsApi();
  const mobile = useMobile();
  const { t, i18n } = useTranslation(["group", "event"]);
  const { groupId } = useParams();
  const { state } = useLocation();
  const clubHomePath = useLocalizedPath(`/club/${groupId ?? ""}`);
  const { user, loading: authLoading } = useAuth();
  const {
    role,
    loading: roleLoading,
    error: roleError,
    retry: retryRole,
  } = useGroupMemberRole(groupId, user?.uid);
  const accessKey = `${user?.uid ?? ""}:${role ?? ""}`;
  const {
    group,
    loading: groupLoading,
    error: groupError,
    retry: retryGroup,
  } = useGroup(groupId, accessKey);
  useMyClubSeen(!authLoading && role && !roleLoading ? user?.uid : undefined,
    !groupLoading && group?.id === groupId ? groupId : undefined, "meetings");
  const meetingScope = `${user?.uid ?? ""}:${groupId ?? ""}:${role ?? ""}`;
  const currentMeetingScope = useRef(meetingScope);
  currentMeetingScope.current = meetingScope;
  const [loadedMeetingScope, setLoadedMeetingScope] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [meetings, setMeetings] = useState<ClubMeetingListItem[]>([]);
  const [meetingError, setMeetingError] = useState(false);
  const [meetingLoading, setMeetingLoading] = useState(true);
  const [loadedEventScope, setLoadedEventScope] = useState("");
  const [events, setEvents] = useState<ClubEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  // 기본은 다가오는 이벤트(진행 중 먼저·가까운 순). 지난 이벤트는 탭으로 따로 본다(#1620).
  const [eventWindow, setEventWindow] = useState<ClubEventWindow>("upcoming");
  const eventScope = JSON.stringify([groupId, accessKey, eventWindow]);
  const [eventPage, setEventPage] = useState<{ scope: string; cursor?: string }>({ scope: "" });
  const eventCursor = eventPage.scope === eventScope ? eventPage.cursor : undefined;
  const [eventNextCursor, setEventNextCursor] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const current = () => !cancelled && services.auth.currentUser === viewer;
    setEvents([]);
    setEventNextCursor(null);
    setLoading(true);
    setError(false);
    if (!groupId) {
      setLoading(false);
      return;
    }
    (async () => {
      const page = await getVisibleEventPage({ groupId, publicOnly: !role, ...clubEventQuery(eventWindow), limit: 20, ...(eventCursor ? { cursor: eventCursor } : {}) }, services);
      if (current()) setEventNextCursor(page.nextCursor);
      return page.docs.filter(item => {
        const info = item.data().info ?? {};
        return info.kind !== "CLUB_MEETING" && info.deletedAt == null && info.status !== "DRAFT";
      });
    })()
      .then(async (eventDocs) => {
        if (!current()) return;
        const rows: Array<ClubEvent | null> = eventDocs.map((eventDoc) => {
          const data = eventDoc.data();
          const info = data.info ?? {};
          if (
            info.kind === "CLUB_MEETING" ||
            info.deletedAt != null ||
            info.status === "DRAFT"
          )
            return null;
          return {
            id: eventDoc.id,
            name: String(info.name ?? ""),
            status: String(info.status ?? ""),
            // 출발하지 않고 시간이 지나 서버가 닫은 이벤트 — '자동 종료'로 보이고 결과 링크를 숨긴다.
            autoFinished: info.autoFinishReason === "start_window_expired",
            startTime: normalizeStartTime(info.startTime),
            endTime: info.endTime == null ? null : normalizeStartTime(info.endTime) || null,
            registered:
              typeof data.counters?.totalRegistered === "number"
                ? data.counters.totalRegistered
                : null,
            myRsvp: null,
            // 주최자(만든 사람·공동 주최자)에게만 목록에서 바로 수정 진입을 보여준다.
            isHost: isEventHost(user?.uid, {
              creatorId: typeof info.creatorId === "string" ? info.creatorId : null,
              hostIds: Array.isArray(info.hostIds) ? info.hostIds : null,
            }),
          };
        });
        if (current()) {
          setEvents(rows.filter((row): row is ClubEvent => row !== null));
          setLoading(false);
          setLoadedEventScope(eventScope);
        }
        // 참가 여부는 카드 내용을 가리지 않고, 확인한 행만 갱신한다.
        if (user) await Promise.all(eventDocs.map(async eventDoc => {
          try {
            const participant = await getDoc(doc(firestore, "events", eventDoc.id, "participants", user.uid));
            if (!current()) return;
            const myRsvp = participant.exists() && isActiveEventRegistration(participant.data()?.status);
            setEvents(current => current.map(event => event.id === eventDoc.id ? { ...event, myRsvp } : event));
          } catch (reason) {
            logClientError("GroupEventsPage.registration", reason, { groupId, eventId: eventDoc.id }, services, viewer);
          }
        }));
      })
      .catch((err) => {
        logClientError("GroupEventsPage.load", err, { groupId });
        if (current()) setError(true);
      })
      .finally(() => {
        if (current()) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, accessKey, role, retry, eventWindow, eventCursor, services, eventScope, viewer]);
  useEffect(() => {
    let cancelled = false;
    setMeetings([]);
    setNextCursor(null);
    setLoadedMeetingScope("");
    setMeetingError(false);
    setMeetingLoading(true);
    if (!groupId || !user || !role) {
      setMeetingLoading(false);
      return;
    }
    listClubMeetings(groupId)
      .then((result) => {
        if (!cancelled) {
          setMeetings(result.meetings);
          setNextCursor(result.nextCursor);
          setLoadedMeetingScope(meetingScope);
        }
      })
      .catch(() => {
        if (!cancelled) setMeetingError(true);
      })
      .finally(() => {
        if (!cancelled) setMeetingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupId, user, role, retry, meetingScope, listClubMeetings]);
  const loadMoreMeetings = async () => {
    if (!groupId || !nextCursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const scope = meetingScope;
    try {
      const result = await listClubMeetings(groupId, nextCursor);
      if (currentMeetingScope.current === scope) {
        setMeetings((old) => [
          ...old,
          ...result.meetings.filter(
            (item) =>
              !old.some((existing) => existing.eventId === item.eventId),
          ),
        ]);
        setNextCursor(result.nextCursor);
      }
    } catch {
      if (currentMeetingScope.current === scope) setMeetingError(true);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  };
  const visibleMeetings = loadedMeetingScope === meetingScope ? meetings : [];
  useEmbeddedContent("club_events", {
    loading: roleLoading || groupLoading,
    error: roleError || groupError,
    reason: !group && !groupError && !roleError ? "not_found" : undefined,
  });
  if (groupLoading || roleLoading)
    return <LoadingSkeleton kind="list" count={3} />;
  if (groupError || roleError)
    return (
      <ErrorState
        title={t("error.loadFailed")}
        onRetry={roleError ? retryRole : retryGroup}
      />
    );
  if (!group) return <EmptyState title={t("empty.groupNotFound")} />;
  const manager = canManageGroup(group, user?.uid, role);
  if (!role) return <Navigate to={clubHomePath} replace />;
  const showOnboarding = state?.createdClubId === group.id ||
    (eventWindow === "upcoming" && loadedMeetingScope === meetingScope && !meetingLoading &&
      !meetingError && !visibleMeetings.length && !nextCursor);
  const calendarUrl = groupCalendarUrl(group);
  const meetingTools = (calendarUrl || user?.uid === group.creatorId) && <Disclosure className="club-meeting-tools" title={t("meetings.tools")}>
          <div className="club-meeting-tool-actions">
            {calendarUrl && <a data-testid="C3-0-1" className={buttonClass({ variant: "secondary" })} href={calendarUrl}>{t("events.subscribe")}</a>}
            {user?.uid === group.creatorId && <Link data-testid="C3-0-2" className={buttonClass({ variant: "secondary" })} to={`/event/create?groupId=${encodeURIComponent(group.id)}`}>{i18n.language.startsWith("en") ? "Create a race" : "대회 만들기"}</Link>}
          </div>
        </Disclosure>;

  return (
    <div data-testid="C3" className="space-y-4">
      <header data-testid="C3-0">
        <GroupSubNav group={group} isCreator={manager} compact />
        {/* 휴대폰은 탭 이름(모임)이 제목이다 — 제목·설명 문장을 두지 않고 「모임 만들기」를 목록 아래 넓은 버튼으로 둔다. */}
        {!mobile && <div className="club-meetings-heading">
          <div><h2>{t("meetings.title")}</h2><p>{t("meetings.description")}</p></div>
          <div className="flex flex-wrap gap-2">
          <Link className={buttonClass({ variant: "primary" })} to={`/club/${group.id}/meetings/new`}>{t("meetings.create")}</Link>
            {externalNoticesEnabled() && <NoticeEntryLinks groupId={group.id} />}
            {departureDecisionEnabled() && user && !user.isAnonymous && <DelegatedMeetingsEntry />}
          </div>
        </div>}
        {!mobile && meetingTools}
      </header>
      {showOnboarding && <FirstClubMeeting key={group.id} groupId={group.id} inviteManagerUid={manager ? user?.uid : undefined} />}
      <ClubCafeSchedulePanel meetings={visibleMeetings} key={meetingScope} groupId={group.id} language={i18n.language} uid={user?.isAnonymous ? undefined : user?.uid} />
      <div className="flex flex-wrap gap-2">
        {(["upcoming", "past"] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            touchHeight
            variant="neutral"
            aria-pressed={value === eventWindow}
            onClick={() => setEventWindow(value)}
          >
            {t(`events.window.${value}`)}
          </Button>
        ))}
      </div>
      <UnifiedClubEventList groupId={group.id} meetings={visibleMeetings} events={loadedEventScope === eventScope ? events : []} timeWindow={eventWindow}
        loading={loading || meetingLoading} error={error || meetingError}
        hasMore={!!(eventNextCursor || eventCursor || nextCursor)} onRetry={() => { setEventPage({ scope: eventScope }); setRetry(value => value + 1); }} />
      {loadedMeetingScope === meetingScope && nextCursor && !meetingError && (
        <Button loading={loadingMore} disabled={loadingMore} onClick={() => void loadMoreMeetings()}>
          {i18n.language.startsWith("en") ? "Load more meetings" : "모임 더 보기"}
        </Button>
      )}
      {mobile && <Link data-testid="C3-0-3" className={`${buttonClass({ variant: "primary" })} club-meetings-create`} to={`/club/${group.id}/meetings/new`}>{t("meetings.create")}</Link>}
      {mobile && departureDecisionEnabled() && user && !user.isAnonymous && <DelegatedMeetingsEntry />}
      {mobile && externalNoticesEnabled() && <div className="flex flex-wrap gap-2"><NoticeEntryLinks groupId={group.id} /></div>}
      {mobile && meetingTools}
      {!loading && !error && (eventNextCursor || eventCursor) && <div>
        <p role="status">{t("event:discovery.partial")}</p>
        {eventCursor && <Button variant="secondary" onClick={() => setEventPage({ scope: eventScope })}>{t("event:discovery.first")}</Button>}
        {eventNextCursor && <Button variant="secondary" onClick={() => setEventPage({ scope: eventScope, cursor: eventNextCursor })}>{t("event:message.next")}</Button>}
      </div>}
    </div>
  );
}
