import { useEmbeddedContent } from "../../embedded/surfaceLoading";
import { useMyClubSeen } from "../../hooks/useMyClubHome";
import { useClubMeetingsApi } from "../../features/club-preparation/useClubMeetingsApi";
import { getVisibleEventPage } from "../../services/eventDiscovery";
import { clubEventQuery, clubEventWindow, compareClubEvents } from "../../features/group/clubEventWindow";
import "./ClubSurface.css";
import { Flag, LockKeyhole, Pencil, Trash2, Users } from "lucide-react";
import { isActiveEventRegistration } from "../../features/event/activeRegistration";
import { isEventHost } from "../../features/event/eventHost";
import Modal from "../../components/Modal";
import InfoTip from "../../components/InfoTip";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isPublicProfileAppCheckError } from "../../services/publicProfiles";
import { useLocation, useParams, useSearchParams } from "react-router-dom";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { collection, doc, getDoc, query, where, limit, onSnapshot } from "firebase/firestore";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { FOCUS_TARGETS, withFocus } from "../../services/focusTarget";
import { isPermissionDeniedError } from "../../utils/firebaseErrors";
import { useAuth } from "../../contexts/AuthContext";
import { useDialog } from "../../contexts/DialogContext";
import type { JoinGroupPublicResult } from "../../features/group/groupJoinResult";
import { canManageGroup } from "../../features/group/groupPermissions";
import { httpsCallable } from "firebase/functions";
import { useToast } from "../../contexts/ToastContext";
import { useGroup, useGroupMemberRole, useGroupMembers } from "../../hooks/useGroup";
import { useGroupRideStats } from "../../hooks/useGroupRides";
import { createGroupPost, updateGroupPost, useGroupPosts } from "../../hooks/useGroupPosts";
import PublicClubPreview from "../../components/group/PublicClubPreview";
import PublicCafeSchedulePanel from "../../features/group/PublicCafeSchedulePanel";
import GroupSubNav from "../../components/group/GroupSubNav";
import RideCard from "../../components/group/RideCard";
import Avatar from "../../components/Avatar";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import { Alert, DropdownSelect, Button, Card, Chip, IconButton, Text, buttonClass, Textarea } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { useMobile } from "../../hooks/useMobile";

interface UpcomingEvent {
  meeting: boolean;
  id: string;
  name: string;
  startTime: number;
  /** 종료 시각(있으면) — 시작 후 3시간이 지나도 종료 전 OPEN 은 다가오는 이벤트다. */
  endTime: number | null;
  status: string;
  participantCount: number | null;
  myRsvp: boolean | null;
  /** 주최자면 카드에서 바로 수정으로 간다. 수정 가능 여부는 수정 화면과 서버가 다시 판정한다. */
  isHost: boolean;
}

export default function GroupDashboardPage() {
  const { getClubMeetingSnapshot } = useClubMeetingsApi();
  // 휴대폰 소식 탭은 소개·규칙·게시글·클럽 정보만 둔다. 모임·공동 기록·멤버 미리보기는 각 탭(모임·활동·⋯ 멤버)과 겹쳐 읽지도 그리지도 않는다.
  const mobile = useMobile();
  const { auth, ensureAppCheckReady, firestore, functions } = useFirebaseServices();
  const { t, i18n } = useTranslation(["group", "event"]);
  const { groupId } = useParams();
  const { pathname, state: locationState } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const postId = /\/news\/?$/.test(pathname) ? searchParams.get("postId") || undefined : undefined;
  const { user: authUser, loading: authLoading } = useAuth();
  // Anonymous Firebase sessions are visitors, not club members or join identities.
  const user = authUser?.isAnonymous ? null : authUser;
  const dialog = useDialog();
  const [joining, setJoining] = useState(false);
  const [joinPending, setJoinPending] = useState(false);
  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<"spam" | "abuse" | "privacy" | "illegal" | "other">("other");
  const [postActionBusy, setPostActionBusy] = useState(false);
  const { showToast } = useToast();
  const { role: currentMemberRole, loading: roleLoading, error: roleError, retry: retryRole } = useGroupMemberRole(groupId, user?.uid);
  const accessKey = `${user?.uid ?? ""}:${currentMemberRole ?? ""}`;
  const { group, loading: groupLoading, error: groupError, inactive: groupInactive } = useGroup(user ? groupId : undefined, accessKey);
  useMyClubSeen(!authLoading && currentMemberRole && !roleLoading ? user?.uid : undefined,
    !groupLoading && group?.id === groupId ? groupId : undefined, "posts");
  const { members, loading: membersLoading, error: membersError, retry: retryMembers } = useGroupMembers(user && currentMemberRole && !mobile ? groupId : undefined, 8, accessKey);
  const profileError = isPublicProfileAppCheckError(membersError) ? membersError : null;
  const memberErrorTitle = profileError
    ? t(profileError.retryable ? "common:profileVerification.temporary" : "common:profileVerification.unavailable")
    : t("error.membersLoadFailed");

  const { rides, aggregate, aggregationStatus, loading: ridesLoading, error: ridesError, retry: retryRides } = useGroupRideStats(user && currentMemberRole ? groupId : undefined, accessKey);
  const canReadPosts = !authLoading && !!user && !roleLoading && !!currentMemberRole
    && !groupLoading && !!group && group.id === groupId;
  const { posts, loading: postsLoading, error: postsError, retry: retryPosts } = useGroupPosts(canReadPosts ? groupId : undefined, accessKey, postId);
  const [postContent, setPostContent] = useState("");
  const [posting, setPosting] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [savingPost, setSavingPost] = useState(false);
  const editIntent = useRef(0);
  useEffect(() => {
    editIntent.current += 1;
    setPostContent("");
    setPosting(false);
    setEditingPostId(null);
    setEditingContent("");
    setSavingPost(false);
    setPostActionBusy(false); setReportingPostId(null);
    return () => { editIntent.current += 1; };
  }, [groupId, accessKey, postId]);

  useEffect(() => {
    setJoining(false);
    setJoinPending(false);
    if (!user || !groupId || currentMemberRole) return;
    return onSnapshot(query(collection(firestore, "users", user.uid, "group_requests"), where("groupId", "==", groupId), where("status", "==", "pending"), limit(1)), snapshot => setJoinPending(!snapshot.empty), error => { logClientError("GroupDashboardPage.pending", error, { groupId }); });
  }, [groupId, user?.uid, currentMemberRole]);

  // 다가오는 그룹 이벤트
  const [upcomingEvents, setUpcomingEvents] = useState<UpcomingEvent[]>([]);
  const [upcomingError, setUpcomingError] = useState(false);
  const [upcomingIncomplete, setUpcomingIncomplete] = useState(false);
  const [upcomingLoading, setUpcomingLoading] = useState(true);
  const [upcomingAttempt, setUpcomingAttempt] = useState(0);
  useEffect(() => {
    // 휴대폰 회원 화면은 다가오는 모임을 모임 탭에서 본다 — 방문자 미리보기에서만 읽는다.
    if (!groupId || !user || mobile && currentMemberRole) { setUpcomingEvents([]); setUpcomingLoading(false); return; }
    let cancelled = false;
    setUpcomingEvents([]);
    setUpcomingError(false);
    setUpcomingIncomplete(false);
    setUpcomingLoading(true);
    (async () => {
      try {
        // 임베드(앱 클럽 상세)는 기본 Firebase 가 없다 — 화면의 서비스로 불러야 앱에서도 목록이 보인다.
        // 다가오는 구간은 서버가 시작이 지난 OPEN 을 건너뛰고 3건을 채운다(#1620). 구간을 모르는 서버 응답도 같은 규칙으로 거른다.
        const snap = await getVisibleEventPage({ groupId, publicOnly: !currentMemberRole, ...clubEventQuery("upcoming"), limit: 3 }, { auth, functions, ensureAppCheckReady });
        if (cancelled) return;
        setUpcomingIncomplete(Boolean(snap.nextCursor));
        const list: UpcomingEvent[] = await Promise.all(snap.docs.map(async (d) => {
          const data = d.data();
          const info = data.info ?? {};
          const startTime =
            typeof info.startTime === "number" ? info.startTime :
            info.startTime?._seconds ? info.startTime._seconds * 1000 :
            info.startTime?.seconds ? info.startTime.seconds * 1000 : 0;
          const meeting = info.kind === "CLUB_MEETING";
          let name = info.name ?? t("dashboard.fallbackEventName");
          let isHost = !meeting && isEventHost(user?.uid, {
            creatorId: typeof info.creatorId === "string" ? info.creatorId : null,
            hostIds: Array.isArray(info.hostIds) ? info.hostIds : null,
          });
          if (meeting) {
            // 모임 한 건을 못 읽어도 목록 전체를 실패시키지 않는다 — 이벤트 이름으로 보이고 원인을 남긴다.
            try {
              const snapshot = await getClubMeetingSnapshot(d.id);
              name = snapshot.meeting.title;
              isHost = snapshot.isHost === true;
            } catch (err) {
              logClientError("GroupDashboardPage.loadMeetingSnapshot", err, { groupId, eventId: d.id });
            }
          }
          let myRsvp: boolean | null = null;
          if (!meeting && user?.uid && currentMemberRole) {
            try {
              const participant = await getDoc(doc(firestore, "events", d.id, "participants", user.uid));
              myRsvp = participant.exists() && isActiveEventRegistration(participant.data()?.status);
            } catch (err) {
              logClientError("GroupDashboardPage.loadMyRsvp", err, { groupId, eventId: d.id });
            }
          }
          return {
            id: d.id,
            name, meeting,
            startTime,
            endTime: typeof info.endTime === "number" ? info.endTime :
              info.endTime?._seconds ? info.endTime._seconds * 1000 :
              info.endTime?.seconds ? info.endTime.seconds * 1000 : null,
            status: info.status ?? "UNKNOWN",
            participantCount: typeof data.counters?.totalRegistered === "number" ? data.counters.totalRegistered : null,
            myRsvp,
            isHost,
          };
        }));
        const now = Date.now();
        if (!cancelled) setUpcomingEvents(list
          .filter(event => clubEventWindow(event.status, event.startTime, now, event.endTime) === "upcoming")
          .sort((a, b) => compareClubEvents("upcoming", { ...a, at: a.startTime }, { ...b, at: b.startTime })));
      } catch (err) {
        // 인덱스 없을 시 조용히 실패
        if (!cancelled) { setUpcomingError(true); logClientError("GroupDashboardPage.loadUpcomingEvents", err, { groupId }); }
      } finally { if (!cancelled) setUpcomingLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [groupId, t, user?.uid, accessKey, upcomingAttempt, getClubMeetingSnapshot, auth, functions, ensureAppCheckReady, mobile]);

  const clubLoading = authLoading || (!!user && (groupLoading || roleLoading));
  useEmbeddedContent("club_detail", postId ? {
    // Unavailable posts have an inline state with a route back to news.
    loading: clubLoading || (canReadPosts && postsLoading),
  } : {
    // Guests delegate the primary read to PublicClubPreview.
    loading: authLoading || !user || groupLoading || roleLoading,
    error: roleError || groupError,
    reason: roleError || groupError ? undefined : !group ? "not_found"
      : !currentMemberRole && group.visibility !== "public" ? "denied" : undefined,
  });

  const backToNews = postId && (
    <Button variant="secondary" wrap onClick={() => {
      const next = new URLSearchParams(searchParams);
      next.delete("postId");
      setSearchParams(next, { state: locationState });
    }}>{t("dashboard.posts.backToNews")}</Button>
  );
  const postUnavailable = <Alert title={t("dashboard.posts.unavailable")} />;
  if (postId && !clubLoading && !canReadPosts) {
    const accessError = roleError || groupError;
    return <div className="club-surface space-y-4">
      {accessError && !isPermissionDeniedError(accessError)
        ? <ErrorState title={t("error.loadFailed")} onRetry={roleError ? retryRole : () => window.location.reload()} />
        : postUnavailable}
      {backToNews}
    </div>;
  }
  if (!user && !authLoading) return <PublicClubPreview groupId={groupId} />;

  // 「비공개 클럽입니다」를 누르면 클럽 찾기의 초대 코드 입력칸으로 데려간다.
  const privateClubResolve = { to: withFocus("/clubs", FOCUS_TARGETS.clubInviteCode) };

  if (roleError && !roleLoading) {
    return <ErrorState title={t("error.loadFailed")} onRetry={retryRole} />;
  }

  if (authLoading || groupLoading || roleLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-6 w-48 rounded-[var(--r-sm)]" style={{ background: "var(--bg-2)" }} />
        <div className="h-4 w-32 rounded-[var(--r-sm)]" style={{ background: "var(--bg-2)" }} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => <div key={i} className="h-20 rounded-[var(--r-lg)]" style={{ background: "var(--bg-2)" }} />)}
        </div>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="h-16 rounded-[var(--r-lg)]" style={{ background: "var(--bg-2)" }} />)}
        </div>
        <div className="flex gap-3">
          {[1, 2, 3, 4].map((i) => <div key={i} className="w-10 h-10 rounded-full" style={{ background: "var(--bg-2)" }} />)}
        </div>
      </div>
    );
  }

  if (groupError) {
    if (isPermissionDeniedError(groupError)) {
      return (
        <div className="max-w-xl mx-auto py-16">
          <EmptyState
            icon={<LockKeyhole size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />}
            title={t("empty.groupAccessDenied")}
            description={t("empty.groupAccessDeniedDesc")}
            resolve={privateClubResolve}
            actions={[{ label: t("empty.goToList"), variant: "primary", href: "/clubs" }]}
          />
        </div>
      );
    }
    return (
      <div className="max-w-xl mx-auto py-16">
        <ErrorState title={t("error.loadFailed")} onRetry={() => window.location.reload()} />
      </div>
    );
  }

  if (!group) {
    return (
      <div className="max-w-xl mx-auto py-16">
        <EmptyState
          icon={<Users size={ICON_SIZE.lg} style={{ marginInline: "auto" }} />}
          title={groupInactive ? t("empty.groupInactive") : t("empty.groupNotFound")}
          description={groupInactive ? t("empty.groupInactiveDesc") : undefined}
          actions={[{ label: t("empty.goToList"), variant: "primary", href: "/clubs" }]}
        />
      </div>
    );
  }

  const canManage = canManageGroup(group, user?.uid, currentMemberRole);
  if (!currentMemberRole && group.visibility !== "public") return <div data-testid="C1.private"><EmptyState title={t("empty.groupAccessDenied")} description={t("empty.groupAccessDeniedDesc")} resolve={privateClubResolve} /></div>;
  if (!currentMemberRole) return <div data-testid="C1.preview" className="club-surface space-y-4">
    <Text as="h1" variant="pageTitle" data-testid="C1-0-1">{group.name}</Text><p data-testid="C1-2-1">{group.description}</p>{group.rules && <Card data-testid="C1-2"><h2>{t("dashboard.rules.title")}</h2><p data-testid="C1-2-2" className="whitespace-pre-wrap">{group.rules}</p></Card>}
    <p>{t("dashboard.previewHint")}</p>
    {group.id === "club-lara" && <PublicCafeSchedulePanel groupId={group.id} language={i18n.language} />}
    {user && group.visibility === "public" && <button type="button" data-testid="C1-0-3" className={buttonClass({ variant: "primary" })} disabled={joining || joinPending} onClick={async () => {
      const uid = user.uid; const intent = editIntent.current; setJoining(true);
      try {
        await ensureAppCheckReady(); if (editIntent.current !== intent || auth.currentUser?.uid !== uid) return;
        const result = await httpsCallable<{ groupId: string }, JoinGroupPublicResult>(functions, "joinGroupPublic")({ groupId: group.id });
        if (editIntent.current !== intent || auth.currentUser?.uid !== uid) return;
        if (result.data.success !== true) throw new Error("invalid-group-join-response");
        setJoinPending(result.data.status === "pending");
      } catch (error) { logClientError("GroupDashboardPage.join", error, { groupId }); showToast(t("error.joinFailed"), "error"); }
      finally { if (editIntent.current === intent) setJoining(false); }
    }}>{joinPending ? t("card.joinPending") : t("button.join")}</button>}
    {upcomingError && <ErrorState title={t("error.eventsLoadFailed")} onRetry={()=>setUpcomingAttempt(value=>value+1)} compact />}
    {upcomingEvents.slice(0, 3).map(event => <Card key={event.id}><Link to={`/event/${event.id}`}>{event.name}</Link></Card>)}
  </div>;
  const canPost = currentMemberRole !== null && (canManage || group.toggles?.membersPost !== false);
  const submitPost = async () => {
    if (!groupId || !user || !canPost || posting || !postContent.trim()) return;
    const uid = user.uid;
    const intent = editIntent.current;
    const submitted = postContent;
    const current = () => intent === editIntent.current && auth.currentUser?.uid === uid;
    if (!current()) return;
    setPosting(true);
    try {
      await createGroupPost({groupId, content: submitted, kind: canManage ? "announcement" : "post"}, functions);
      if (!current()) return;
      setPostContent(draft => draft === submitted ? "" : draft);
      showToast(t("dashboard.posts.success"));
    } catch (err) {
      if (!current()) return;
      logClientError("GroupDashboardPage.createPost", err, { groupId });
      showToast(t("dashboard.posts.failed"), "error");
    } finally { if (current()) setPosting(false); }
  };

  const savePost = async () => {
    if (!groupId || !user || !editingPostId || savingPost) return;
    const uid = user.uid;
    const intent = editIntent.current;
    const post = posts.find((item) => item.id === editingPostId);
    if (!post || currentMemberRole === null || (!canManage && (post.kind !== "post" || post.authorId !== uid))) return;
    setSavingPost(true);
    try {
      await ensureAppCheckReady();
      if (editIntent.current !== intent || auth.currentUser?.uid !== uid) return;
      await updateGroupPost({ groupId, postId: post.id, content: editingContent }, functions);
      if (editIntent.current !== intent || auth.currentUser?.uid !== uid) return;
      setEditingPostId(null);
      setEditingContent("");
      if (postId) retryPosts();
      showToast(t("dashboard.posts.updated"));
    } catch (err) {
      if (editIntent.current !== intent || auth.currentUser?.uid !== uid) return;
      logClientError("GroupDashboardPage.updatePost", err, { groupId, postId: post.id });
      showToast(t("dashboard.posts.updateFailed"), "error");
    } finally {
      if (editIntent.current === intent) setSavingPost(false);
    }
  };

  return (
    <div className="club-surface club-dashboard">
      <Modal accessible open={reportingPostId !== null} onClose={() => setReportingPostId(null)} title={t("dashboard.posts.reportTitle")} maxWidth="max-w-md">
        <label className="grid gap-2 text-[length:var(--ft-body-size)]">{t("dashboard.posts.reportReasonLabel")}<DropdownSelect value={reportReason} onChange={value => setReportReason(value as typeof reportReason)} label={t("dashboard.posts.reportReasonLabel")} options={(["spam", "abuse", "privacy", "illegal", "other"] as const).map(reason => ({ value: reason, label: t(`dashboard.posts.reason.${reason}`) }))} /></label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={buttonClass({ variant: "secondary" })} onClick={() => setReportingPostId(null)}>{t("dashboard.posts.cancel")}</button>
          <button type="button" className={buttonClass({ variant: "primary" })} disabled={postActionBusy} onClick={async () => {
          if (!user || !reportingPostId || postActionBusy) return;
          const uid = user.uid; const intent = editIntent.current;
          const postId = reportingPostId;
          const isCurrent = () => editIntent.current === intent && auth.currentUser?.uid === uid;
          setPostActionBusy(true);
          try {
            await ensureAppCheckReady(); if (!isCurrent()) return;
            await httpsCallable(functions, "reportGroupPost")({ groupId, postId, reason: reportReason });
            if (isCurrent()) { setReportingPostId(null); showToast(t("dashboard.posts.reported")); }
          } catch (error) { if (isCurrent()) showToast(t("dashboard.posts.actionFailed"), "error"); logClientError("GroupDashboardPage.reportPost", error, { groupId, postId }); }
          finally { if (isCurrent()) setPostActionBusy(false); }
          }}>{t("dashboard.posts.reportSubmit")}</button>
        </div>
      </Modal>
      <GroupSubNav group={group} isCreator={canManage} />

      {!postId && <>
      {/* Hero 영역 */}
      <Card padding="none" className="club-identity mb-4" style={{ borderRadius: "var(--r-lg)", padding: "var(--space-4)" }}>
        <div className="club-identity-main">
          <div style={{
            width: "calc(var(--space-6) * 2)", height: "calc(var(--space-6) * 2)", borderRadius: "var(--r-xl)", background: "var(--bg-2)",
            border: "1px solid var(--line)", display: "grid", placeItems: "center",
            fontSize: "var(--ft-body-medium-size)", lineHeight: 1, fontWeight: 800, color: "var(--lime)", letterSpacing: "-0.02em", flexShrink: 0,
            whiteSpace: "nowrap", overflow: "hidden",
          }}>
            {(group.badge ?? group.name ?? "").slice(0, 3).toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Text as="div" variant="body" style={{ marginBottom: "var(--space-1-5)" }}>
              {group.kind === "running_crew" ? t("dashboard.kind.runningCrew") : group.kind === "tri_team" ? t("dashboard.kind.triTeam") : group.kind === "corporate" ? t("dashboard.kind.corporate") : t("dashboard.kind.club")}
              {group.city ? ` · ${group.city}` : ""}
            </Text>

          </div>
        </div>
      </Card>

      {group.rules?.trim() && (
        <Card padding="none" className="mb-4" style={{ borderRadius: "var(--r-lg)", padding: "var(--space-4)" }}>
          <h2 className="club-card-title" style={{ color: "var(--ink-1)", marginBottom: "var(--space-2)" }}>
            {t("dashboard.rules.title")}
          </h2>
          <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-2)", margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {group.rules}
          </p>
        </Card>
      )}

      </>}

      <Card data-testid="C1-3" padding="none" className="mb-4" style={{ borderRadius: "var(--r-lg)", padding: "var(--space-4)" }}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="club-card-title" style={{ color: "var(--ink-1)" }}>{t("dashboard.posts.title")}</h2>
          {postId ? backToNews : <Text as="span" variant="body">{t("dashboard.posts.latest")}</Text>}
        </div>
        {!postId && canPost && (
          <div className="flex items-end mb-4" style={{ gap: "var(--space-2)" }}>
            <Textarea data-testid="C1-3-1"
              value={postContent}
              onChange={(event) => setPostContent(event.target.value.slice(0, 1_000))}
              maxLength={1_000}
              rows={2}
              placeholder={canManage ? t("dashboard.posts.announcementPlaceholder") : t("dashboard.posts.placeholder")}
              aria-label={t("dashboard.posts.placeholder")}
              style={{ flex: 1, resize: "vertical", borderRadius: "var(--r-md)", border: "1px solid var(--line-soft)", background: "var(--bg-2)", color: "var(--ink-0)" }}
            />
            <button data-testid="C1-3-2" type="button" className={buttonClass({ variant: "primary" })} disabled={posting || !postContent.trim()} onClick={() => { void submitPost(); }}>
              {posting ? t("dashboard.posts.posting") : t("dashboard.posts.submit")}
            </button>
          </div>
        )}
        {postsLoading ? (
          <LoadingSkeleton kind="list" count={2} />
        ) : postId && (isPermissionDeniedError(postsError) || (!postsError && posts.length === 0)) ? postUnavailable
          : postsError ? <ErrorState title={t("error.loadFailed")} onRetry={postId ? retryPosts : () => window.location.reload()} /> : posts.length === 0 ? (
          <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-3)" }}>{t("dashboard.posts.empty")}</p>
        ) : (
          <ul className="space-y-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {posts.map((post) => {
              // 관리자이거나 내 일반 글이면 삭제, 아니면 신고. 수정 권한도 같다.
              const canDeletePost = canManage || (post.kind === "post" && post.authorId === user?.uid);
              return (
              <li key={post.id} style={{ padding: "10px 12px", border: "1px solid var(--line-soft)", borderRadius: "var(--r-md)" }}>
                <div className="flex items-center mb-1" style={{ gap: "var(--space-2)" }}>
                  {post.kind === "announcement" && <Chip style={{ color: "var(--amber)", fontSize: "var(--ft-body-size)" }}>{t("dashboard.posts.announcement")}</Chip>}
                  <span className="text-[length:var(--ft-body-size)] font-semibold" style={{ color: "var(--ink-1)" }}>{post.authorName || t("dashboard.posts.memberFallback")}</span>
                  {post.createdAt > 0 && <span className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-4)" }}>{new Date(post.createdAt).toLocaleDateString(i18n.language)}</span>}
                  {/* 수정·삭제·신고는 글 아래 글자 버튼 대신 머리줄 오른쪽 작은 아이콘으로 둔다. 권한 판정은 그대로. */}
                  {editingPostId !== post.id && currentMemberRole !== null && (
                    <span className="flex items-center ms-auto" style={{ gap: "var(--space-1)" }}>
                      {canDeletePost && (
                        <IconButton
                          data-testid="C1-3-3"
                          size="sm"
                          variant="ghost"
                          disabled={savingPost}
                          aria-label={t("dashboard.posts.edit")}
                          title={t("dashboard.posts.edit")}
                          icon={<Pencil size={ICON_SIZE.sm} />}
                          onClick={() => { setEditingPostId(post.id); setEditingContent(post.content); }}
                        />
                      )}
                      {(canManage || post.kind === "post" || post.authorId !== user?.uid) && (
                        <IconButton
                          data-testid="C1-3-4"
                          size="sm"
                          variant="ghost"
                          disabled={postActionBusy}
                          aria-label={canDeletePost ? t("dashboard.posts.delete") : t("dashboard.posts.report")}
                          title={canDeletePost ? t("dashboard.posts.delete") : t("dashboard.posts.report")}
                          icon={canDeletePost ? <Trash2 size={ICON_SIZE.sm} /> : <Flag size={ICON_SIZE.sm} />}
                          onClick={async () => {
                          if (!user || postActionBusy) return;
                          const uid = user.uid; const intent = editIntent.current;
                          const isCurrent = () => editIntent.current === intent && auth.currentUser?.uid === uid;
                          const deleting = canDeletePost;
                          if (deleting && !(await dialog.confirm(t("dashboard.posts.deleteConfirm"), { destructive: true }))) return;
                          if (!deleting) { setReportingPostId(post.id); return; }
                          if (!isCurrent()) return;
                          setPostActionBusy(true);
                          try {
                            await ensureAppCheckReady();
                            if (!isCurrent()) return;
                            await httpsCallable(functions, "deleteGroupPost")({ groupId, postId: post.id });
                            if (!isCurrent()) return;
                            if (postId) retryPosts();
                          } catch (error) { if (!isCurrent()) return; logClientError("GroupDashboardPage.postAction", error, { groupId, postId: post.id }); showToast(t("dashboard.posts.actionFailed"), "error"); }
                          finally { if (isCurrent()) setPostActionBusy(false); }
                          }}
                        />
                      )}
                    </span>
                  )}
                </div>
                {editingPostId === post.id ? (
                  <div className="space-y-2">
                    <Textarea
                      aria-label={t("dashboard.posts.editContent")}
                      className="ds-input"
                      value={editingContent}
                      onChange={(event) => setEditingContent(event.target.value.slice(0, 1_000))}
                      maxLength={1_000}
                      rows={3}
                      disabled={savingPost}
                    />
                    <div className="flex gap-2">
                      <button type="button" className={buttonClass({ variant: "primary" })} disabled={savingPost || !editingContent.trim()} onClick={() => { void savePost(); }}>
                        {t("dashboard.posts.save")}
                      </button>
                      <button type="button" className={buttonClass({ variant: "secondary" })} disabled={savingPost} onClick={() => { setEditingPostId(null); setEditingContent(""); }}>
                        {t("dashboard.posts.cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[length:var(--ft-body-size)]" style={{ color: "var(--ink-2)", margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{post.content}</p>
                )}
              </li>
              );
            })}
          </ul>
        )}
      </Card>

      {ridesLoading ? <LoadingSkeleton kind="list" count={1} /> : ridesError ? (
        <Card className="club-news-stats-error mb-4" role="alert" padding="card"><div>
          <Text as="p" variant="bodyMedium">{t(ridesError === "unavailable" ? "error.rideStatsUnavailable" : "error.rideStatsLoadFailed")}</Text>
          <Text as="p" variant="body" tone="secondary">{t("error.rideStatsRetry")}</Text>
        </div><Button variant="secondary" onClick={retryRides}>{t("invite.retry")}</Button></Card>
      ) : aggregate && (
        <Card data-testid="C1-1" padding="none" className="mb-4" style={{ borderRadius: "var(--r-lg)", padding: "var(--space-4)" }}>
          <div data-testid="C1-1-1" className="grid grid-cols-1 sm:grid-cols-3" style={{ gap: "var(--space-3)" }}>
            <div>
              <Text as="div" variant="body"><InfoTip title={t("dashboard.identity.lifetimeDistance")} content={t("dashboard.identity.distanceHelp")} label={t("dashboard.identity.lifetimeDistance")}>{t("dashboard.identity.lifetimeDistance")}</InfoTip></Text>
              <Text as="div" variant="dataLarge">{aggregate.lifetimeDistance === undefined ? t("aggregation.inProgress") : `${(aggregate.lifetimeDistance / 1000).toLocaleString(undefined, { maximumFractionDigits: 0 })} km`}</Text>
            </div>
            <div>
              <Text as="div" variant="body">{t("dashboard.identity.rideCount")}</Text>
              <Text as="div" variant="dataLarge">{aggregate.lifetimeRideCount === undefined ? t("aggregation.inProgress") : `${aggregate.lifetimeRideCount.toLocaleString()} ${t("members.rideUnit")}`}</Text>
            </div>
            <div>
              <Text as="div" variant="body"><InfoTip title={t("dashboard.identity.longestRide")} content={t("dashboard.identity.longestRideHelp")} label={t("dashboard.identity.longestRide")}>{t("dashboard.identity.longestRide")}</InfoTip></Text>
              <Text as="div" variant="dataLarge">{aggregate.longestRideDistance === undefined ? t("aggregation.inProgress") : `${(aggregate.longestRideDistance / 1000).toFixed(1)} km`}</Text>
            </div>
          </div>
          {(group.monthlyGoalKm ?? 0) > 0 && (
            <div data-testid="C1-1-2" className="mt-4 pt-4" style={{ borderTop: "1px solid var(--line-soft)" }}>
              <div className="flex items-center justify-between text-[length:var(--ft-body-size)] mb-2" style={{ color: "var(--ink-2)" }}>
                <span>{t("dashboard.monthlyGoal.title", { month: aggregate.monthKey })}</span>
                <span>{aggregate.monthlyDistance === undefined ? t("aggregation.inProgress") : `${(aggregate.monthlyDistance / 1000).toFixed(1)} / ${group.monthlyGoalKm?.toLocaleString()} km`}</span>
              </div>
              {aggregate.monthlyDistance !== undefined && <div style={{ height: 8, borderRadius: "var(--r-xl)", overflow: "hidden", background: "var(--bg-3)" }}>
                <div style={{ width: `${Math.min(100, aggregate.monthlyDistance / ((group.monthlyGoalKm ?? 1) * 1000) * 100)}%`, height: "100%", background: "var(--lime)" }} />
              </div>}
            </div>
          )}
        </Card>
      )}

      {/* 다가오는 이벤트 */}
      {!mobile && (upcomingEvents.length > 0 || upcomingLoading || upcomingError || upcomingIncomplete) && (
        <Card data-testid="C1-4" padding="none" className="mb-4 p-4" style={{ borderRadius: "var(--r-lg)" }}>
          <div className="flex items-center justify-between mb-3">
            <h2 className="club-card-title" style={{ color: "var(--ink-1)" }}>{t("dashboard.upcomingEvents")}</h2>
            <Link data-testid="C1-4-1" to={`/club/${groupId}`} className="text-[length:var(--ft-body-size)]" style={{ color: "var(--lime)" }}>{t("dashboard.moreEvents")}</Link>
          </div>
          {upcomingIncomplete && !upcomingLoading && !upcomingError && <p role="status">{t("event:discovery.partial")}</p>}
          {upcomingLoading ? <LoadingSkeleton kind="list" count={2} /> : upcomingError ? <ErrorState title={t("error.eventsLoadFailed")} onRetry={()=>setUpcomingAttempt(value=>value+1)} compact /> : <ul role="list" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3" style={{ listStyle: "none", margin: 0, padding: 0, gap: "var(--space-2)" }}>
            {upcomingEvents.map((e) => (
              <li key={e.id} className="flex items-center justify-between" style={{ padding: "10px 12px", border: "1px solid var(--line-soft)", borderRadius: "var(--r-md)", gap: "var(--space-2)" }}>
                <Link to={e.meeting ? `/club/${groupId}/meetings/${e.id}` : `/event/${e.id}`} className="min-w-0 flex-1">
                  <div className="min-w-0">
                    <div className="text-[length:var(--ft-body-size)] font-semibold truncate" style={{ color: "var(--ink-0)" }}>{e.name}</div>
                    <div className="text-[length:var(--ft-body-size)] mt-0.5" style={{ color: "var(--ink-3)" }}>
                      {e.startTime ? new Date(e.startTime).toLocaleDateString(i18n.language, { month: "long", day: "numeric", weekday: "short" }) : "-"}
                      {e.participantCount != null ? ` · ${t("dashboard.eventParticipants", { count: e.participantCount })}` : ""}
                    </div>
                  </div>
                </Link>
                <div className="flex items-center" style={{ gap: "var(--space-1)" }}>
                  {e.isHost && (e.meeting || e.status === "OPEN") && (
                    // 주최자 수정은 글자 버튼 대신 연필 아이콘 링크로 둔다. 접근 이름은 기존 문구 그대로.
                    <Link
                      data-testid="club-dashboard-edit"
                      to={e.meeting ? `/club/${groupId}/meetings/${e.id}/edit` : `/event/${e.id}/host/edit`}
                      className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
                      aria-label={e.meeting ? (i18n.language.startsWith("en") ? "Edit meeting" : "모임 수정") : t("event:action.editEvent")}
                      title={e.meeting ? (i18n.language.startsWith("en") ? "Edit meeting" : "모임 수정") : t("event:action.editEvent")}
                    >
                      <span className="ds-btn__icon" aria-hidden><Pencil size={ICON_SIZE.sm} /></span>
                    </Link>
                  )}
                  {e.status === "OPEN" && (
                    <Link
                      to={e.meeting ? `/club/${groupId}/meetings/${e.id}` : e.myRsvp === null || e.myRsvp ? `/event/${e.id}` : `/event/${e.id}/register`}
                      className={buttonClass({ variant: e.myRsvp ? "secondary" : "primary", size: "sm", touchHeight: true })}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {e.meeting ? t("dashboard.viewMeeting") : e.myRsvp === null ? t("events.viewDetails") : e.myRsvp ? t("dashboard.eventAction.manageRsvp") : t("dashboard.eventAction.rsvp")}
                    </Link>
                  )}
                  {e.status === "LIVE" && <Chip style={{ color: "var(--lime)", fontSize: "var(--ft-body-size)", whiteSpace: "nowrap" }}>{t("dashboard.eventStatus.live")}</Chip>}
                </div>
              </li>
            ))}
          </ul>}
        </Card>
      )}

      <div className={`club-news-layout${mobile || ridesError || rides.length === 0 ? " club-news-layout--no-rides" : ""}`}>
        {/* 멤버 랭킹 */}
        <div className="flex-1 min-w-0">
          {/* 최근 그룹 라이드 */}
          {!mobile && !ridesError && (group.sports ?? [group.discipline ?? "bike"]).includes("bike") && <div className="mt-4">
            <div data-testid="C1-4-2" className="flex items-center justify-between mb-3">
              <h2 className="club-card-title" style={{ color: "var(--ink-1)" }}>{t("dashboard.recentRides")}</h2>
              <Link to={`/club/${groupId}/rides`} className="text-[length:var(--ft-body-size)]" style={{ color: "var(--lime)" }}>{t("dashboard.moreRides")}</Link>
            </div>
            {!ridesLoading && aggregationStatus?.rides && aggregationStatus.rides !== "ready" && <p role="status">{t("aggregation.inProgress")}</p>}
            {ridesLoading ? (
              <LoadingSkeleton kind="list" count={3} />
            ) : rides.length === 0 && (!aggregationStatus?.rides || aggregationStatus.rides === "ready") ? (
              <Text as="p" variant="body" tone="secondary">{t("dashboard.noRides")}</Text>
            ) : (
              <div className="space-y-3">
                {rides.slice(0, 3).map((r) => (
                  <RideCard key={r.groupRideId} ride={r} />
                ))}
              </div>
            )}
          </div>}
        </div>

        {/* Sidebar */}
        <div className="club-news-sidebar">
          {/* 멤버 미리보기 */}
          {!mobile && <Card padding="none" className="p-4" style={{ borderRadius: "var(--r-lg)" }}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="club-card-title" style={{ color: "var(--ink-1)" }}>{t("dashboard.memberPreview")}</h2>
              <Link to={`/club/${groupId}/members`} className="text-[length:var(--ft-body-size)]" style={{ color: "var(--lime)" }}>{t("dashboard.moreMembers")}</Link>
            </div>
            {Boolean(membersError) && <ErrorState title={memberErrorTitle} onRetry={retryMembers} compact />}
            {membersError && !profileError ? null : membersLoading ? (
              <div className="flex gap-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="w-10 h-10 rounded-full animate-pulse" style={{ background: "var(--bg-2)" }} />
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-3 flex-wrap">
                {members.map((m) => (
                  <Link key={m.id} to={`/athlete/${m.id}`} title={m.profile?.nickname ?? m.id}>
                    <Avatar name={m.profile?.nickname ?? "?"} imageUrl={m.profile?.photoURL} size="md" />
                  </Link>
                ))}
                {group.memberCount > members.length && (
                  <Link
                    to={`/club/${groupId}/members`}
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[length:var(--ft-body-size)]"
                    style={{ background: "var(--bg-2)", color: "var(--ink-2)" }}
                  >
                    +{group.memberCount - members.length}
                  </Link>
                )}
              </div>
            )}
          </Card>}

          {/* 그룹 정보 카드 */}
          <Card padding="none" className="p-4" style={{ borderRadius: "var(--r-lg)" }}>
            <h2 className="club-card-title mb-3" style={{ color: "var(--ink-1)" }}>{t("dashboard.groupInfo")}</h2>
            <dl className="space-y-2 text-[length:var(--ft-body-size)]">

              {group.createdAt && (
                <div className="flex justify-between">
                  <dt style={{ color: "var(--ink-2)" }}>{t("dashboard.createdDate")}</dt>
                  <dd className="font-medium" style={{ color: "var(--ink-0)" }}>
                    {(() => {
                      const ts = group.createdAt;
                      const d = typeof ts === "number" ? new Date(ts)
                        : ts && typeof ts === "object" && "seconds" in ts ? new Date((ts as { seconds: number }).seconds * 1000)
                        : null;
                      return d ? d.toLocaleDateString(i18n.language, { year: "numeric", month: "long", day: "numeric" }) : "";
                    })()}
                  </dd>
                </div>
              )}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  );
}
