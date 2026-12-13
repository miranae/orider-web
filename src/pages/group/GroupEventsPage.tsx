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
import { Navigate, useParams } from "react-router-dom";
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
import { UnifiedClubEventList, meetingEventStatus, meetingStartMs, type ClubEvent } from "../../features/group/UnifiedClubEventList";
import { clubEventQuery, clubEventWindow, type ClubEventWindow } from "../../features/group/clubEventWindow";
import { Button, buttonClass, Disclosure } from "../../theme/components";
import { logClientError } from "../../services/errorLogger";
import { useMobile } from "../../hooks/useMobile";

type ListMeetings = ReturnType<typeof useClubMeetingsApi>["listClubMeetings"];
type MeetingPage = Awaited<ReturnType<ListMeetings>>;

// The API cursor counts all meetings, including ones outside the upcoming window.
async function findUpcomingMeetingPage(
  list: (cursor: string) => Promise<MeetingPage>,
  page: MeetingPage,
  now: number,
  current: () => boolean,
): Promise<MeetingPage> {
  while (current()) {
    const meetings = page.meetings.filter(item =>
      clubEventWindow(meetingEventStatus(item), meetingStartMs(item), now) === "upcoming",
    );
    if (meetings.length || !page.nextCursor) return { meetings, nextCursor: page.nextCursor };
    page = await list(page.nextCursor);
  }
  return { meetings: [], nextCursor: null };
}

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
  // 기본은 다가오는 이벤트(진행 중 먼저·가까운 순). 지난 이벤트는 탭으로 따로 본다(#1620).
  const [eventWindow, setEventWindow] = useState<ClubEventWindow>("upcoming");
  useMyClubSeen(!authLoading && role && !roleLoading ? user?.uid : undefined,
    !groupLoading && group?.id === groupId ? groupId : undefined, "meetings");
  const meetingScope = JSON.stringify([groupId, accessKey, eventWindow]);
  const meetingRequest = useRef<AbortSignal | null>(null);
  const [loadedMeetingScope, setLoadedMeetingScope] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [nextUpcomingPage, setNextUpcomingPage] = useState<MeetingPage | null>(null);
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
    const request = new AbortController();
    meetingRequest.current = request.signal;
    const current = () => !request.signal.aborted && services.auth.currentUser === viewer;
    setMeetings([]);
    setNextCursor(null);
    setNextUpcomingPage(null);
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoadedMeetingScope("");
    setMeetingError(false);
    setMeetingLoading(true);
    if (!groupId || !user || !role) {
      setMeetingLoading(false);
      return;
    }
    const list = (cursor?: string) => listClubMeetings(groupId, cursor);
    (async () => {
      const now = Date.now();
      const first = await list();
      const page = eventWindow === "upcoming"
        ? await findUpcomingMeetingPage(list, first, now, current)
        : first;
      if (!current()) return;
      setMeetings(page.meetings);
      setLoadedMeetingScope(meetingScope);

      if (eventWindow === "past") {
        setNextCursor(page.nextCursor);
      } else if (page.nextCursor) {
        const next = await findUpcomingMeetingPage(list, await list(page.nextCursor), now, current);
        if (current() && next.meetings.length) setNextUpcomingPage(next);
      }
    })()
      .catch(() => {
        if (current()) setMeetingError(true);
      })
      .finally(() => {
        if (current()) setMeetingLoading(false);
      });
    return () => {
      request.abort();
    };
  }, [groupId, user, role, retry, meetingScope, eventWindow, listClubMeetings, services, viewer]);
  const loadMoreMeetings = async () => {
    const request = meetingRequest.current;
    if (!groupId || !request || (!nextUpcomingPage && !nextCursor) || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const current = () => !request.aborted && services.auth.currentUser === viewer;
    try {
      const result = nextUpcomingPage ?? await listClubMeetings(groupId, nextCursor ?? undefined);
      if (!current()) return;
      setMeetings((old) => [
        ...old,
        ...result.meetings.filter(
          (item) => !old.some((existing) => existing.eventId === item.eventId),
        ),
      ]);
      if (eventWindow === "past") {
        setNextCursor(result.nextCursor);
      } else {
        const next = result.nextCursor
          ? await findUpcomingMeetingPage(
            cursor => listClubMeetings(groupId, cursor),
            await listClubMeetings(groupId, result.nextCursor),
            Date.now(),
            current,
          )
          : null;
        if (current()) setNextUpcomingPage(next?.meetings.length ? next : null);
      }
    } catch {
      if (current()) setMeetingError(true);
    } finally {
      if (current()) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  };
  const visibleMeetings = loadedMeetingScope === meetingScope ? meetings : [];
  const hasMoreMeetings = loadedMeetingScope === meetingScope && !!(nextUpcomingPage || nextCursor);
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
          <Link className={buttonClass({ variant: "primary" })} to={`/club/${group.id}/meetings/new`}>{t("meetings.create")}</Link>
        </div>}
        {!mobile && meetingTools}
      </header>
      <ClubCafeSchedulePanel groupId={group.id} language={i18n.language} />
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
        hasMore={!!(eventNextCursor || eventCursor || hasMoreMeetings)} onRetry={() => { setEventPage({ scope: eventScope }); setRetry(value => value + 1); }} />
      {hasMoreMeetings && !meetingError && (
        <Button loading={loadingMore} disabled={loadingMore} onClick={() => void loadMoreMeetings()}>
          {i18n.language.startsWith("en") ? "Load more meetings" : "모임 더 보기"}
        </Button>
      )}
      {mobile && <Link data-testid="C3-0-3" className={`${buttonClass({ variant: "primary" })} club-meetings-create`} to={`/club/${group.id}/meetings/new`}>{t("meetings.create")}</Link>}
      {mobile && meetingTools}
      {!loading && !error && (eventNextCursor || eventCursor) && <div>
        <p role="status">{t("event:discovery.partial")}</p>
        {eventCursor && <Button variant="secondary" onClick={() => setEventPage({ scope: eventScope })}>{t("event:discovery.first")}</Button>}
        {eventNextCursor && <Button variant="secondary" onClick={() => setEventPage({ scope: eventScope, cursor: eventNextCursor })}>{t("event:message.next")}</Button>}
      </div>}
    </div>
  );
}
