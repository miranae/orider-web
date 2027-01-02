import Tour08MeetingAuthoring from "../../features/club-preparation/Tour08MeetingAuthoring";
import FirebaseSessionBoundary from "../../contexts/FirebaseSessionBoundary";
import { DepartureDecisionActions, DepartureDecisionFeedback, DepartureDecisionSummary, MeetingDelegateControls } from "../../features/club-preparation/DepartureDecisionControls";
import { decisionErrorCode, departureDecisionEnabled, departureTimeLabel } from "../../features/club-preparation/departureDecision";
import { useDepartureDecision } from "../../features/club-preparation/useDepartureDecision";
import { isDepartureDecision } from "../../services/clubMeetingDecision";
import MeetingExternalRegistration from "../../features/club-preparation/MeetingExternalRegistration";
import { meetingSourceLink, showsInternalRegistration } from "../../features/club-preparation/meetingRegistration";
import { laraArticleId } from "@shared/laraMeetingSource";
import MeetingSourceAuthoring from "../../features/club-preparation/MeetingSourceAuthoring";
import { MeetingContinuation, MeetingRecordings } from "../../features/club-preparation/MeetingAftercare";
import MeetingRaceResults from "../../features/club-preparation/MeetingRaceResults";
import MeetingRaceSetup from "../../features/club-preparation/MeetingRaceSetup";
import MeetingCalendar from "../../features/club-preparation/MeetingCalendar";
import ClubMeetingAccess, { MeetingInviteResult } from "./ClubMeetingAccess";
import type { EmbeddedMeetingInvite } from "../../features/group/meetingInviteEntry";
import { useMeetingClubJoin } from "../../features/group/useMeetingClubJoin";
import { embeddedEventDetailDestination } from "../../embedded/hubNavigation";
import { MEETING_RIDE_CAPABILITY, meetingRidePath } from "../../embedded/meetingRideBridge";
import { useEmbeddedContent } from "../../embedded/surfaceLoading";
import { firebaseDiagnosticCode, isPermissionDeniedError } from "../../utils/firebaseErrors";
import { isMeetingAccessDenied } from "../../features/club-preparation/meetingAccessDenied";
import { useEmbeddedBackTo, useEmbeddedHostCapabilities, useEmbeddedMode, useEmbeddedNavigation } from "../../embedded/EmbeddedNavigationContext";
import MeetingInviteShare from "../../features/club-preparation/MeetingInviteShare";
import MeetingDiscord from "../../features/club-preparation/MeetingDiscord";
import MeetingPlaceMaps from "../../features/club-preparation/MeetingPlaceMaps";
import { meetingPlaceText } from "../../features/club-preparation/meetingPlaceMap";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Pencil, RefreshCw, Users } from "lucide-react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useRetainedPageVisible } from "../../contexts/RetainedPageContext";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { useGroup, useGroupMemberRole } from "../../hooks/useGroup";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
} from "../../components/redesign";
import { Alert, Button, Card, Chip, Disclosure, IconButton, buttonClass, Stack } from "../../theme/components";
import { Field, Input, Select, Textarea } from "../../theme/components/Input";
import GroupSubNav from "../../components/group/GroupSubNav";
import InfoTip from "../../components/InfoTip";
import { canManageGroup } from "../../features/group/groupPermissions";
import { trackClubJourney } from "../../features/group/trackClubJourney";
import { hasCourse } from "../../features/club-preparation/domain";
import ReopenMeetingForm from "../../features/club-preparation/ReopenMeetingForm";
import IndoorFollowUpForm from "../../features/club-preparation/IndoorFollowUpForm";
import { indoorFollowUpSource, readIndoorConversionAccess } from "../../features/club-preparation/indoorFollowUp";
import MeetingForm from "../../features/club-preparation/MeetingForm";
import MeetingPeople from "../../features/club-preparation/MeetingPeople";
import MeetingTeams from "../../features/club-preparation/MeetingTeams";
import HostPreparationChecklist, { PreparationLinks, preparationFollowUps } from "../../features/club-preparation/HostPreparationChecklist";
import MyMeetingPreparation from "../../features/club-preparation/MyMeetingPreparation";
import { meetingSeatCounts, placeOfferDeadline, usePlaceOfferClock } from "../../features/club-preparation/meetingPreparation";
import CoursePreview, {
  CourseSummary,
} from "../../features/club-preparation/CoursePreview";
import { useClubMeeting } from "../../features/club-preparation/useClubMeeting";
import {
  canReopenMeeting,
  clearMeetingRequestId,
  meetingRequestId,
  newClubMeeting,
  resetMeetingDraft,
} from "../../features/club-preparation/meetingCopy";
import { meetingErrorMessage } from "../../features/club-preparation/meetingMessages";
import type { State } from "../../features/club-preparation/domain";
import { meetingStartMs } from "../../features/club-preparation/meetingSchedule";
import { capacityReviewKey, meetingCapacityImpact } from "../../features/club-preparation/MeetingCapacityPreview";
import MeetingRecruitmentControls, { recruitmentBeforeDeparture, recruitmentReviewKey, supportsReplacementControls, type RecruitmentChoice } from "../../features/club-preparation/MeetingRecruitmentControls";
import {
  isRecruitmentMode, type ClubMeetingSnapshot,
} from "../../services/clubMeetings";
import { MeetingSourceChangeReview } from "../../features/club-preparation/MeetingSourceChangeReview";
import { sourceReviewTarget } from "../../services/clubMeetingSourceReview";
import { useClubMeetingsApi } from "../../features/club-preparation/useClubMeetingsApi";
import "../../features/club-preparation/clubPreparation.css";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { formatActivityDuration } from "../../utils/activitySummaryFormat";

type MeetingSave = { scope: string; eventId: string };

type ClubMeetingPageProps = { mode?: "new" | "detail" | "edit"; embeddedInvite?: EmbeddedMeetingInvite };

export default function ClubMeetingPage({ mode = "detail", embeddedInvite }: ClubMeetingPageProps) {
  const { groupId, meetingId } = useParams();
  const { user } = useAuth();
  const [query] = useSearchParams();
  const from = mode === "new" ? query.get("from") : null;
  const purpose = mode === "new" ? query.get("purpose") : null;
  const source = mode === "new" ? [query.getAll("laraArticle"), query.getAll("source")] : null;
  return <FirebaseSessionBoundary><ClubMeetingContent key={JSON.stringify([groupId, meetingId, mode, from, purpose, source, user?.uid, user?.isAnonymous])}
    mode={mode} embeddedInvite={embeddedInvite} /></FirebaseSessionBoundary>;
}

function ClubMeetingContent({
  mode = "detail", embeddedInvite,
}: ClubMeetingPageProps) {
  const { createClubMeeting, updateClubMeeting } = useClubMeetingsApi();
  const services = useFirebaseServices();
  const { groupId, meetingId } = useParams();
  const [search] = useSearchParams();
  const { user, profile, loading: authLoading, signIn } = useAuth();
  const uid = user && !user.isAnonymous ? user.uid : undefined;
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith("en");
  const { t: clubText } = useTranslation("clubMeeting");
  const navigate = useLocalizedNavigate();
  const navigateInternal = useNavigate();
  const location = useLocation();
  const embedded = useEmbeddedMode();
  const backTo = useEmbeddedBackTo();
  const {
    role: liveRole,
    loading: liveRoleLoading,
    error: liveRoleError,
    retry: retryRole,
  } = useGroupMemberRole(groupId, uid);
  const {
    group: liveGroup,
    loading: liveGroupLoading,
    error: liveGroupError,
    retry: retryGroup,
  } = useGroup(uid ? groupId : undefined, `${uid ?? ""}:${liveRole ?? ""}`);
  const tour08 = mode === "new" && search.has("source");
  const converting = mode === "new" && search.has("laraArticle");
  const articleId = converting ? laraArticleId(search.get("laraArticle") ?? "") : undefined;
  const sourceId = mode === "new" ? (!converting && !tour08 ? search.get("from") || undefined : undefined) : meetingId;
  const indoorFollowUp = mode === "new" && (search.getAll("purpose").includes("indoor") || !!meetingId);
  const validIndoorRoute = indoorFollowUp && sourceId && (!meetingId || sourceId === meetingId) &&
    search.getAll("purpose").length === 1 && search.get("purpose") === "indoor" &&
    search.getAll("from").length === 1 && !["source", "laraArticle", "sourceDate", "sourceKind"].some(key => search.has(key));
  const authoringScope = `${user?.uid ?? ""}/${groupId ?? ""}/${mode}/${tour08 ? "tour08" : converting ? `lara:${articleId ?? ""}:${search.get("sourceDate") ?? ""}` : sourceId ?? ""}${indoorFollowUp ? "/indoor" : ""}`;
  const currentAuthoringScope = useRef(authoringScope);
  currentAuthoringScope.current = authoringScope;
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [createConflict, setCreateConflict] = useState(false);
  const saved = useRef<MeetingSave | null>(null);
  const pendingOpen = useRef<MeetingSave | null>(null);
  const [openFailed, setOpenFailed] = useState(false);
  const historySave: MeetingSave | undefined = location.state?.meetingSave;
  const completedSave = historySave?.scope === authoringScope ? historySave : null;
  const meetingPath = (eventId: string) => `/club/${groupId}/meetings/${eventId}`;
  const editDetail = mode === "edit" && meetingId ? meetingPath(meetingId) : null;
  const dedicatedEdit = embedded && !!editDetail && !!embeddedEventDetailDestination(location.pathname, editDetail);
  // 모임 상세 임베드에서 연 다시 열기 작성 화면은 클럽이 아니라 원본 모임 상세로 돌아간다.
  const reopenSourceDetail = embedded && mode === "new" && !indoorFollowUp && sourceId &&
    embeddedEventDetailDestination(location.pathname, meetingPath(sourceId)) ? meetingPath(sourceId) : null;
  const reportOpenFailure = useCallback((error: unknown) => {
    setOpenFailed(true);
    const code = error instanceof DOMException ? error.name : "unknown";
    logClientError("ClubMeetingPage.openSavedMeeting", new Error("Could not open saved meeting"), { code }, services);
  }, [services]);
  const openSavedMeeting = useCallback((eventId: string) => {
    const path = `/club/${groupId}/meetings/${eventId}`;
    try {
      if (mode === "edit" && embedded && backTo(path)) return;
      navigate(path, embedded ? { replace: true } : undefined);
      setOpenFailed(false);
    } catch (error) {
      reportOpenFailure(error);
    }
  }, [backTo, embedded, groupId, mode, navigate, reportOpenFailure]);
  const commitCompletion = (completion: MeetingSave) => {
    // Commit the completed history entry before opening the native surface or returning to detail.
    pendingOpen.current = completion;
    try {
      navigateInternal(location.pathname + location.search + location.hash, {
        replace: true, state: { ...location.state, meetingSave: completion },
      });
    } catch (error) {
      pendingOpen.current = null;
      reportOpenFailure(error);
    }
  };
  useEffect(() => {
    const pending = pendingOpen.current;
    if (!pending || completedSave?.scope !== pending.scope || completedSave.eventId !== pending.eventId) return;
    pendingOpen.current = null;
    openSavedMeeting(pending.eventId);
  }, [completedSave, openSavedMeeting]);
  const liveSnapshot = useClubMeeting(
    completedSave || (indoorFollowUp && !validIndoorRoute) ? undefined : sourceId,
    liveRole ? uid : undefined,
    groupId,
    departureDecisionEnabled(),
  );
  // 작성 화면은 권한·클럽·원본 모임을 다시 읽는 동안(일시 실패 포함) 마지막으로 확인한 값으로 유지한다.
  // 폼이 내려가면 미리보기와 확인 상태가 사라진다(#2662). 권한을 실제로 잃으면 버린다.
  const held = useRef<{ scope: string; role: typeof liveRole; group: typeof liveGroup; data: typeof liveSnapshot.data } | undefined>(undefined);
  const rolePending = liveRoleLoading || (!!liveRoleError && !isMeetingAccessDenied(liveRoleError));
  const groupPending = liveGroupLoading || (!!liveGroupError && !isMeetingAccessDenied(liveGroupError));
  const snapshotPending = !!sourceId && (rolePending || liveSnapshot.loading ||
    (!!liveSnapshot.error && !isMeetingAccessDenied(liveSnapshot.error)));
  const lost = (!rolePending && (!!liveRoleError || !liveRole)) ||
    (!groupPending && (!!liveGroupError || !liveGroup)) ||
    (!!sourceId && !snapshotPending && (!!liveSnapshot.error || !liveSnapshot.data));
  if (mode === "detail" || lost) held.current = undefined;
  else if (!rolePending && !groupPending && !snapshotPending) {
    held.current = { scope: authoringScope, role: liveRole, group: liveGroup, data: liveSnapshot.data };
  }
  const kept = held.current?.scope === authoringScope ? held.current : undefined;
  const keptRole = rolePending ? kept : undefined;
  const keptGroup = groupPending ? kept : undefined;
  const role = keptRole ? keptRole.role : liveRole;
  const roleLoading = !keptRole && liveRoleLoading;
  const roleError = keptRole ? null : liveRoleError;
  const group = keptGroup ? keptGroup.group : liveGroup;
  const groupLoading = !keptGroup && liveGroupLoading;
  const groupError = keptGroup ? null : liveGroupError;
  const snapshot = kept && snapshotPending
    ? { ...liveSnapshot, data: kept.data, loading: false, error: null }
    : liveSnapshot;
  const access = mode === "detail" && !!groupId && !!meetingId;
  const privateRead = isPermissionDeniedError(groupError);
  const accessError = roleError || (groupError && (role || !privateRead) ? groupError : null);
  const join = useMeetingClubJoin({
    groupId, meetingId: access ? meetingId : undefined, uid, retryRole,
    isMember: !!role, embeddedInvite,
    ready: access && !authLoading && !roleLoading && !roleError,
  });
  useEmbeddedContent("club_meeting", {
    loading: authLoading || roleLoading || groupLoading || (!!role && !!sourceId && !completedSave && snapshot.loading),
    error: accessError || (role && sourceId && !completedSave && !snapshot.data ? snapshot.error : null),
  });
  const onOnboard = !embedded && profile?.onboardingStep && profile.onboardingStep !== "done"
    ? () => navigate(`/onboarding?returnTo=${encodeURIComponent(meetingPath(meetingId ?? ""))}`)
    : undefined;
  if (authLoading || roleLoading || (groupLoading && (!access || !!role)))
    return <LoadingSkeleton kind="list" count={3} />;
  if (access && (!uid || !role || join.active) && (!roleError || join.result)) {
    return <ClubMeetingAccess groupId={groupId} meetingId={meetingId} uid={uid} join={join} onOnboard={onOnboard} retryRole={retryRole} />;
  }
  if (!user || !uid)
    return (
      <EmptyState
        title={clubText("clubMeetingPageCopy.sign_in_to_use_club_meetings")}
        actions={[
          { label: clubText("clubMeetingPageCopy.sign_in"), onClick: () => void signIn() },
        ]}
      />
    );
  if (groupError || roleError)
    return (
      <ErrorState
        title={clubText("clubMeetingPageCopy.could_not_verify_club_membership")}
        onRetry={roleError ? retryRole : retryGroup}
      />
    );
  if (!group || !role)
    return (
      <EmptyState
        title={clubText("clubMeetingPageCopy.an_active_club_membership_is_required")}
        actions={[
          { label: clubText("clubMeetingPageCopy.back_to_club"), href: `/club/${groupId}` },
        ]}
      />
    );
  const clubPath = `/club/${group.id}`;
  const returnPath = location.state?.cafeReturn;
  const cafeReturn = group.id === "club-lara" && (converting || mode === "detail") && typeof returnPath === "string" &&
    /^\/[a-z-]+\/(?:club\/club-lara(?:\/events)?|embed\/clubs\/club-lara)(?:[?#]|$)/.test(returnPath)
    ? returnPath : undefined;
  const closeForm = () => {
    if (cafeReturn) {
      if (!backTo(cafeReturn)) navigateInternal(cafeReturn, { replace: true });
      return;
    }
    if (embedded && editDetail && backTo(editDetail)) return;
    const to = indoorFollowUp && validIndoorRoute ? meetingPath(sourceId) : dedicatedEdit && editDetail ? editDetail
      : reopenSourceDetail ?? clubPath;
    if (!backTo(to)) navigate(to, embedded ? { replace: true } : undefined);
  };
  const completion = completedSave ?? (openFailed ? saved.current : null);
  if (mode !== "detail" && completion) {
    return (
      <EmptyState
        title={clubText(mode === "new" ? "clubMeetingPageCopy.created" : "clubMeetingPageCopy.updated")}
        description={openFailed ? clubText(mode === "new"
          ? "clubMeetingPageCopy.created_but_not_opened"
          : "clubMeetingPageCopy.updated_but_not_opened") : undefined}
        actions={[
          { label: clubText("clubMeetingPageCopy.reopen_meeting"), variant: "primary", onClick: () => {
            if (embedded && !completedSave) commitCompletion(completion);
            else openSavedMeeting(completion.eventId);
          } },
          { label: clubText("clubMeetingPageCopy.back_to_club"), onClick: () => {
            if (!backTo(clubPath)) navigate(clubPath, { replace: true });
          } },
        ]}
      />
    );
  }
  if (indoorFollowUp && !validIndoorRoute) {
    return <EmptyState title={clubText("indoorFollowUp.unavailable")}
      actions={[{ label: clubText("clubMeetingPageCopy.back_to_club"), href: clubPath }]} />;
  }
  if (sourceId && snapshot.loading)
    return <LoadingSkeleton kind="list" count={3} />;
  if (sourceId && (!snapshot.data || (mode === "new" && snapshot.error))) {
    const terminalIndoorError = indoorFollowUp && (isPermissionDeniedError(snapshot.error) ||
      ["not-found", "functions/not-found"].includes(firebaseDiagnosticCode(snapshot.error)));
    return (
      <Stack>
        <ErrorState title={meetingErrorMessage(snapshot.error, en)}
          onRetry={terminalIndoorError ? undefined : () => void snapshot.reload().catch(() => {})} />
        {mode === "new" && !indoorFollowUp && <Link to={`/club/${group.id}/meetings/new`}>{clubText("journey.newMeeting")}</Link>}
      </Stack>
    );
  }
  const data = snapshot.data;
  const registration = data?.meeting.registrations.find(item => item.memberId === uid);
  const resultAttendance = join.result?.attendance;
  const showInviteResult = data?.meeting.status !== "cancelled" && data?.rideStatus !== "CANCELLED" && data?.rideStatus !== "FINISHED" && (
    resultAttendance === "attending" && registration?.status === "joined"
    || resultAttendance === "waiting" && registration?.status === "waiting"
    || resultAttendance === "offered" && data && data.rideStatus !== "LIVE" &&
      placeOfferDeadline(data.meeting, registration) > Date.now());
  const indoorSource = indoorFollowUpSource(data, group.id, sourceId, group.isActive !== false && !snapshot.error, readIndoorConversionAccess);
  if (indoorFollowUp && (!indoorSource || !sourceId)) {
    return <EmptyState title={clubText("indoorFollowUp.unavailable")}
      actions={[{ label: clubText("clubMeetingPageCopy.back_to_club"), href: clubPath }]} />;
  }
  const reopening = mode === "new" && !!sourceId && !indoorFollowUp;
  if (reopening && (!data || data.groupId !== group.id || !showsInternalRegistration(data) || !canReopenMeeting(
    data.meeting.status === "cancelled" ? "CANCELLED" : data.rideStatus,
  ))) return <EmptyState title={clubText("journey.sourceUnavailable")}
    actions={[{ label: clubText("journey.newMeeting"), href: `/club/${group.id}/meetings/new` }]} />;
  const draftNamespace = `${encodeURIComponent(user.uid)}.${encodeURIComponent(group.id)}.${reopening ? `reopen.${encodeURIComponent(sourceId)}` : mode}`;
  const requestScope = reopening ? `${group.id}/reopen/${sourceId}` : `${group.id}/new`;
  if (createConflict) return <Stack>
    <ErrorState title={clubText("journey.createConflict")} description="" />
    <Link to={`/club/${group.id}/events`}>{clubText("clubMeetingPageCopy.meetings")}</Link>
    <Button variant="secondary" onClick={() => {
      resetMeetingDraft(user.uid, requestScope, draftNamespace);
      setCreateConflict(false);
    }}>{clubText("journey.newMeeting")}</Button>
  </Stack>;
  if (mode === "edit" && !data?.isHost)
    return (
      <EmptyState
        title={clubText("clubMeetingPageCopy.only_this_meeting_s_host_can")}
        resolve={{ to: `/club/${groupId}/meetings/${meetingId}` }}
      />
    );
  const kinds = [
    { id: "flash", name: clubText("clubMeetingPageCopy.spontaneous_ride"), active: true },
    { id: "tour", name: clubText("clubMeetingPageCopy.tour"), active: true },
  ];
  if (!indoorFollowUp && data && !kinds.some((kind) => kind.id === data.meeting.kindId))
    kinds.push({
      id: data.meeting.kindId,
      name: data.meeting.kindName ?? data.meeting.kindId,
      active: true,
    });
  const state: State = {
    version: 1,
    now: Date.now(),
    kinds,
    members: (!indoorFollowUp ? data?.members : undefined) ?? [
      { id: user.uid, name: user.displayName ?? clubText("clubMeetingPageCopy.me") },
    ],
    meetings: mode === "edit" && data ? [data.meeting] : [],
  };
  return (
    <div className="cp-app cp-product">
      {/* 작성 화면은 입력에만 집중하게 클럽 머리말을 두지 않는다 — 아래 「모임」 링크로 돌아간다. */}
      {mode === "detail" && <GroupSubNav group={group} isCreator={canManageGroup(group, user.uid, role)} compact hasOwnBackLink />}
      <div className="cp-product-header">
        <Link to={cafeReturn ?? (dedicatedEdit && editDetail ? editDetail : reopenSourceDetail ?? clubPath)} replace={embedded || undefined}
          onClick={event => {
            if (cafeReturn || converting || reopenSourceDetail || (mode === "edit" && embedded)) {
              event.preventDefault();
              closeForm();
            } else if (backTo(clubPath)) event.preventDefault();
          }}>
          ← {clubText(dedicatedEdit || reopenSourceDetail ? "clubMeetingPageCopy.back_to_meeting" : "clubMeetingPageCopy.meetings")}
        </Link>
        {mode === "detail" && (
          // 새로고침은 화면 상단 작은 아이콘으로 두고, 다시 읽는 동안 스피너를 보여준다.
          <IconButton
            size="sm"
            variant="ghost"
            loading={refreshing}
            aria-label={clubText("clubMeetingPageCopy.refresh")}
            title={clubText("clubMeetingPageCopy.refresh")}
            icon={<RefreshCw size={ICON_SIZE.sm} />}
            onClick={() => {
              setRefreshing(true);
              void snapshot
                .reload()
                .catch(() => {})
                .finally(() => setRefreshing(false));
            }}
          />
        )}
      </div>
      {mode === "new" && !tour08 && !converting && !sourceId && !indoorFollowUp &&
        group.isActive !== false && canManageGroup(group, uid, role) &&
        <Link to={`/club/${group.id}/meetings/new?source=tour08`}>{clubText("tour08.entry")}</Link>}
      {mode === "detail" && join.result && (showInviteResult || onOnboard)
        && <MeetingInviteResult result={showInviteResult ? join.result : undefined} onOnboard={onOnboard} />}
      {mode === "detail" && data ? (
        <ServerMeetingDetail
          key={`${user.uid}/${data.eventId}`}
          data={data}
          indoorFollowUpPath={indoorSource ? `/club/${group.id}/meetings/new?from=${encodeURIComponent(data.eventId)}&purpose=indoor` : undefined}
          uid={user.uid}
          en={en}
          publicClub={group.visibility === "public"}
          inviteRole={role}
          inviteManagerUid={canManageGroup(group, uid, role) ? uid : undefined}
          error={snapshot.error}
          reload={snapshot.reload}
          refreshCurrentPage={snapshot.refreshCurrentPage}
          loadOlderNotices={snapshot.loadOlderNotices}
          onEdit={() =>
            navigate(`/club/${group.id}/meetings/${data.eventId}/edit`)
          }
          onConfirmCourse={() =>
            navigate(
              `/club/${group.id}/meetings/${data.eventId}/edit?focus=course-ready`,
            )
          }
          onPrepareCourse={() =>
            navigate(
              `/club/${group.id}/meetings/${data.eventId}/edit?focus=course`,
            )
          }
        />
      ) : indoorFollowUp && indoorSource && sourceId ? (
        <IndoorFollowUpForm uid={uid} groupId={group.id} eventId={sourceId} source={indoorSource}
          readConversion={readIndoorConversionAccess} state={state}
          english={en} onClose={closeForm} onOpen={openSavedMeeting} />
      ) : tour08 ? (
        search.get("source") === "tour08" && search.getAll("source").length === 1 &&
          !["from", "purpose", "laraArticle", "sourceDate", "sourceKind"].some(key => search.has(key)) &&
          group.isActive !== false && canManageGroup(group, uid, role)
          ? <Tour08MeetingAuthoring key={authoringScope} groupId={group.id} uid={uid} state={state}
              english={en} onClose={() => navigate(`/club/${group.id}/meetings/new`, { replace: true })}
              onOpen={openSavedMeeting} />
          : <EmptyState title={clubText("journey.sourceUnavailable")}
              actions={[{ label: clubText("journey.newMeeting"), href: `/club/${group.id}/meetings/new` }]} />
      ) : converting ? (
        articleId && group.id === groupId && group.id === "club-lara" && !search.has("from") && search.getAll("laraArticle").length === 1
          ? <MeetingSourceAuthoring key={authoringScope} groupId={group.id} uid={uid} articleId={articleId}
              selectedDate={search.get("sourceDate") ?? undefined}
              kindId={kinds.find(kind => kind.id === search.get("sourceKind"))?.id ?? ""}
              state={state} english={en} onClose={closeForm} />
          : <EmptyState title={en ? "Check the meeting source link." : "변환할 원문 링크를 확인해주세요."} />
      ) : (
        <MeetingAuthoring
          source={reopening ? data?.meeting : undefined}
          state={state}
          initial={
            mode === "edit" && data ? data.meeting : newClubMeeting()
          }
          draftNamespace={draftNamespace}
          choicesUid={user.uid}
          warnDepartureReset={mode === "edit" && departureDecisionEnabled() && isDepartureDecision(data?.departureDecision)}
          externalEdit={mode === "edit" && data?.registrationMode === "external"}
          initialRevision={mode === "edit" ? data?.revision : undefined}
          english={en}
          focusCourseReady={
            mode === "edit" && search.get("focus") === "course-ready"
          }
          focusCoursePreparation={
            mode === "edit" && search.get("focus") === "course"
          }
          onClose={closeForm}
          onSave={async (meeting, baseRevision, _originalCourseId, capacityReview) => {
            if (saved.current || completedSave) return;
            let eventId: string;
            try {
              if (mode === "edit" && data) {
                if (baseRevision === undefined)
                  throw new Error("Missing edit revision");
                if (navigator.onLine === false) throw Object.assign(new Error("Offline"), { code: "club-meeting/offline" });
                const external = data.registrationMode === "external";
                if (!external && (capacityReview || meeting.capacity !== data.meeting.capacity)) {
                  const latest = await snapshot.reload();
                  if (!latest?.isHost || latest.eventId !== data.eventId ||
                      latest.registrationMode === "external" || latest.revision !== baseRevision) {
                    throw Object.assign(new Error("Edit revision is stale"), { code: "club-meeting/stale-preview" });
                  }
                  const now = Date.now();
                  const latestImpact = meetingCapacityImpact(latest.meeting, meeting.capacity, now);
                  if (latestImpact || capacityReview) {
                    if (!capacityReview || !latestImpact || latestImpact.shortfall ||
                        capacityReviewKey(capacityReview) !== capacityReviewKey(latestImpact)) {
                      throw Object.assign(new Error("Capacity review changed"), { code: "club-meeting/capacity-changed" });
                    }
                  } else if (recruitmentReviewKey(data, now) !== recruitmentReviewKey(latest, now)) {
                    // Legacy meetings without a numeric capacity have no seat preview.
                    throw Object.assign(new Error("Edit revision is stale"), { code: "club-meeting/stale-preview" });
                  }
                }
                if (external) await updateClubMeeting(data.eventId, meeting, baseRevision, true);
                else await updateClubMeeting(data.eventId, meeting, baseRevision);
                eventId = data.eventId;
              } else {
                const result = await createClubMeeting(
                  group.id,
                  meeting,
                  meetingRequestId(user.uid, requestScope),
                );
                clearMeetingRequestId(user.uid, requestScope);
                trackClubJourney(services, "club_meeting_create_success", {
                  has_course: hasCourse(meeting), is_reopen: reopening, venue: meeting.venue,
                });
                eventId = result.eventId;
              }
            } catch (error) {
              if (mode === "edit") snapshot.refreshCurrentPage();
              if (mode === "new" && error instanceof Error &&
                error.message.includes("같은 저장 요청으로 다른 모임을 만들 수 없습니다")) setCreateConflict(true);
              const code = (error as { code?: string })?.code;
              throw new Error(code === "club-meeting/stale-preview" ? clubText("replacement.editConflict")
                : code === "club-meeting/capacity-changed" ? clubText("replacement.capacityChanged")
                : code === "club-meeting/offline" ? clubText("replacement.editOffline")
                : meetingErrorMessage(error, en));
            }
            if (!mounted.current || currentAuthoringScope.current !== authoringScope) return;
            const completion = { scope: authoringScope, eventId };
            saved.current = completion;
            if (embedded) commitCompletion(completion);
            else openSavedMeeting(eventId);
          }}
        />
      )}
    </div>
  );
}

function MeetingAuthoring({ source, ...props }: React.ComponentProps<typeof MeetingForm> & { source?: State["meetings"][number] }) {
  if (source && props.draftNamespace) return <ReopenMeetingForm {...props} draftNamespace={props.draftNamespace} source={source} />;
  return <MeetingForm {...props} />;
}

/** Open the target and any surrounding disclosures before moving keyboard focus. */
function revealSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  for (let node: HTMLElement | null = target; node; node = node.parentElement) {
    if (node instanceof HTMLDetailsElement) node.open = true;
  }
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: "start" });
}

type CancellationAttempt = {
  status: "submitting" | "uncertain" | "accepted";
  expectedVersion: number | undefined;
};

const cancellationRejectionCodes = new Set([
  "aborted", "permission-denied", "unauthenticated", "not-found", "invalid-argument", "failed-precondition",
]);

function isMeetingCancelled(snapshot: ClubMeetingSnapshot) {
  return snapshot.meeting.status === "cancelled" || snapshot.rideStatus === "CANCELLED"
    || (isDepartureDecision(snapshot.departureDecision) && snapshot.departureDecision.decision === "cancelled");
}

function ServerMeetingDetail({
  data,
  uid,
  en,
  error,
  reload,
  refreshCurrentPage,
  loadOlderNotices,
  onEdit,
  onConfirmCourse,
  onPrepareCourse,
  inviteManagerUid,
  inviteRole,
  publicClub,
  indoorFollowUpPath,
}: {
  data: ClubMeetingSnapshot;
  indoorFollowUpPath?: string;
  uid: string;
  en: boolean;
  error: unknown;
  reload: () => Promise<ClubMeetingSnapshot | undefined>;
  refreshCurrentPage: () => void;
  loadOlderNotices: () => Promise<void>;
  onEdit: () => void;
  onConfirmCourse: () => void;
  onPrepareCourse: () => void;
  inviteManagerUid?: string;
  inviteRole: string;
  publicClub: boolean;
}) {
  const { setClubMeetingRecruitment, cancelClubMeeting, clubMeetingAttendance, publishClubMeetingNotice, confirmClubMeetingNotice, saveClubMeetingTeams, finishClubMeeting } = useClubMeetingsApi();
  const services = useFirebaseServices();
  const { t: clubText } = useTranslation("clubMeeting");
  const hostNavigate = useEmbeddedNavigation();
  const hostCapabilities = useEmbeddedHostCapabilities();
  const meeting = data.meeting;
  const start = meetingStartMs(meeting.date, meeting.time);
  const departure = useDepartureDecision(data, departureDecisionEnabled() && !error, start, reload);
  const decisionView = departure.decision;
  const snapshotDecision = isDepartureDecision(data.departureDecision) ? data.departureDecision : undefined;
  const cancellationVersionInvalid = data.departureDecision !== undefined && !snapshotDecision;
  const current = meeting.registrations.find((item) => item.memberId === uid);
  const [pending, setPending] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  const pendingRef = useRef(false);
  const rideRequestUntil = useRef(0);
  const [failure, setFailure] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeTitle, setNoticeTitle] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancellationReview, setCancellationReview] = useState<{ version: number | undefined }>();
  const cancelling = cancellationReview && cancellationReview.version === snapshotDecision?.version &&
    (!decisionView || cancellationReview.version === decisionView.version);
  const [confirmingFinish, setConfirmingFinish] = useState(false);
  const [introductionExpanded, setIntroductionExpanded] = useState(false);
  // Clear the old confirmation before the new meeting can receive a click.
  useLayoutEffect(() => setConfirmingFinish(false), [uid, data.eventId]);
  const [cancellation, setCancellation] = useState<CancellationAttempt>();
  const detailActive = useRef(false);
  useLayoutEffect(() => {
    detailActive.current = true;
    return () => { detailActive.current = false; };
  }, []);
  const [recruitmentReview, setRecruitmentReview] = useState<{ choice: RecruitmentChoice; key: string }>();
  const [recruitmentMessage, setRecruitmentMessage] = useState("");
  const travelSaveAwaitingSnapshot = useRef(false);
  const travelScope = current?.status === "joined"
    ? JSON.stringify([current.attendanceGeneration, current.order])
    : undefined;
  const [travelDraft, setTravelDraft] = useState<{
    scope: string | undefined;
    values: { joinId: string; outbound: string; inbound: string };
  }>();
  useLayoutEffect(() => {
    setTravelDraft(undefined);
    travelSaveAwaitingSnapshot.current = false;
  }, [travelScope]);
  const travel = travelDraft?.scope === travelScope && travelDraft ? travelDraft.values : {
    joinId: current?.joinId ?? "",
    outbound: current?.outbound ?? "",
    inbound: current?.inbound ?? "",
  };
  const travelInvalid = !!travel.joinId && !meeting.joins.some(point => point.id === travel.joinId);
  const setTravel = (values: typeof travel) => setTravelDraft({ scope: travelScope, values });
  const refreshDeparture = async () => {
    const latest = await reload();
    if (travelSaveAwaitingSnapshot.current) {
      travelSaveAwaitingSnapshot.current = false;
      setTravelDraft(undefined);
    }
    return latest;
  };
  const refreshCancellation = async (attempt: CancellationAttempt) => {
    const latest = await refreshDeparture();
    if (!latest || latest.eventId !== data.eventId || latest.groupId !== data.groupId) return;
    const decision = latest.departureDecision;
    const hasCurrentDecision = isDepartureDecision(decision)
      ? attempt.expectedVersion === undefined || decision.version >= attempt.expectedVersion
      : decision === undefined && attempt.expectedVersion === undefined;
    const stillOpen = latest.meeting.status === "open"
      && (latest.rideStatus === undefined || latest.rideStatus === "OPEN" || latest.rideStatus === "LIVE");
    if (isMeetingCancelled(latest) || (attempt.status === "uncertain" && stillOpen && hasCurrentDecision)) {
      setCancellation(current => current === attempt ? undefined : current);
    }
  };

  const run = async (action: () => Promise<unknown>, refresh = true) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailure("");
    try {
      await action();
      if (refresh) await reload();
    } catch (reason) {
      setFailure(meetingErrorMessage(reason, en));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };
  const state: State = {
    version: 1,
    now: Date.now(),
    kinds: [
      {
        id: meeting.kindId,
        name:
          meeting.kindName ??
          (meeting.kindId === "tour"
            ? clubText("clubMeetingPageCopy.tour")
            : meeting.kindId === "flash"
              ? clubText("clubMeetingPageCopy.spontaneous_ride")
              : meeting.kindId),
        active: true,
      },
    ],
    members: data.members,
    meetings: [meeting],
  };
  const introduction = meeting.description.trim();
  const introductionStyle = data.sourceKey?.startsWith("tour08:") ? { whiteSpace: "pre-line" as const } : undefined;
  const longIntroduction =
    introduction.length > 240 ||
    introduction.split(/\n\s*\n/).filter(Boolean).length >= 3 ||
    introduction.split("\n").filter((line) => line.trim()).length >= 5;
  const introductionLead = Array.from(
    (introduction.split(/\n\s*\n/)[0] ?? introduction).replace(/\s+/g, " "),
  )
    .slice(0, 180)
    .join("");
  const cancelled = isMeetingCancelled(data) || decisionView?.decision === "cancelled";
  const completed = !cancelled && data.rideStatus === "FINISHED";
  const { hash, search, state: locationState, key: locationKey } = useLocation();
  const visible = useRetainedPageVisible();
  useLayoutEffect(() => {
    rideRequestUntil.current = 0;
  }, [locationKey, visible]);
  const resultsRef = useRef<HTMLDivElement>(null);
  const completion = completed ? data.completion : undefined;
  const hasResults = Boolean(completion);
  const resultsRequested = hash === "#meeting-results";
  const waitingForFinish = resultsRequested && !cancelled && data.rideStatus === "LIVE";
  const waitingForAggregation = resultsRequested && completed && !hasResults;
  const showResultsCard = hasResults || waitingForFinish || waitingForAggregation;
  const viewedResults = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible || !hasResults || viewedResults.current === locationKey) return;
    viewedResults.current = locationKey;
    trackClubJourney(services, "club_meeting_result_view");
  }, [visible, hasResults, locationKey, services]);
  useEffect(() => {
    if (showResultsCard && (hash === "#results" || hash === "#meeting-results")) {
      resultsRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [hash, showResultsCard, locationKey]);
  useEffect(() => {
    if (!hash.startsWith("#meeting-")) return;
    if (hash !== "#meeting-results") revealSection(hash.slice(1));
  }, [hash, locationKey]);
  const live = !cancelled && !completed;
  const awaitingCancellation = !!cancellation;
  const checkingCancellation = live && cancellation && cancellation.status !== "submitting";
  const departureAllowed = !cancelled && !departure.cancelUnconfirmed && !awaitingCancellation
    && !(departureDecisionEnabled() && data.departureDecision !== undefined && error);
  const [raceRevision, setRaceRevision] = useState(0);
  const internal = showsInternalRegistration(data);
  const external = data.registrationMode === "external";
  const sourceLink = external ? undefined : meetingSourceLink(data);
  const attendanceOpen = live && departureAllowed && internal && data.canUseInternalRegistration !== false;
  const navigate = useNavigate();
  const busy = pending || sourceBusy || !!error;
  const sourceTarget = data.isHost && data.sourceKey
    ? sourceReviewTarget(data.groupId, data.eventId, data.sourceKey) : undefined;
  const canReviewSource = data.canManageSource === true && live && (data.rideStatus === undefined || data.rideStatus === "OPEN");
  const reviewSourceCancellation = () => void run(async () => {
    const latest = await refreshDeparture();
    if (!detailActive.current || !latest?.isHost || !latest.canManageSource || latest.eventId !== data.eventId ||
        latest.groupId !== data.groupId || isMeetingCancelled(latest) ||
        latest.rideStatus === "FINISHED" || latest.meeting.status !== "open") return;
    const latestDecision = latest.departureDecision;
    if (latestDecision !== undefined && !isDepartureDecision(latestDecision)) return;
    setCancellationReview({ version: latestDecision?.version });
    requestAnimationFrame(() => document.getElementById("cancel-reason")?.focus());
  }, false);
  const canRide = !!hostNavigate && hostCapabilities.includes(MEETING_RIDE_CAPABILITY) &&
    attendanceOpen && (data.rideStatus === "OPEN" || data.rideStatus === "LIVE") && current?.status === "joined";
  const joined = meeting.registrations.filter(
    (item) => item.status === "joined",
  );
  const waiting = meeting.registrations
    .filter((item) => item.status === "waiting" || item.status === "offered")
    .sort((a, b) => a.order - b.order);

  const teamBoard = (
      <MeetingTeams
        meeting={meeting}
        members={data.members}
        uid={uid}
        isHost={data.isHost && live}
        revision={data.revision}
        disabled={busy || !live}
        english={en}
        onReload={async () => { await reload(); }}
        onSave={async (teams, expectedRevision) => {
          await saveClubMeetingTeams({
            eventId: data.eventId,
            expectedRevision,
            teams,
          });
          await reload();
        }}
      />
  );
  // 첫 합류 지점은 모임의 집결 장소와 같다 — 다른 합류 지점이 있을 때만 따로 알린다.
  const extraJoins = meeting.joins.length > 1;
  const hostPreparation = internal && data.isHost && live ? meeting : undefined;
  const now = usePlaceOfferClock(live ? meeting : undefined);
  const { reserved } = meetingSeatCounts(meeting, now);
  const occupied = joined.length + (data.rideStatus === "LIVE" ? 0 : reserved);
  const deadline = placeOfferDeadline(meeting, current);
  const canAccept = data.rideStatus !== "LIVE" && deadline > now;
  const beforeStart = data.rideStatus !== "LIVE" && meetingStartMs(meeting.date, meeting.time) > now;
  const recruitmentAvailable = attendanceOpen && recruitmentBeforeDeparture(data, now);
  const reviewKey = recruitmentReviewKey(data, now);
  const expiredOffers = live ? JSON.stringify(meeting.registrations
    .filter(person => person.status === "offered" &&
      (data.rideStatus === "LIVE" || !(placeOfferDeadline(meeting, person) > now)))
    .map(person => [person.memberId, person.offerUntil])) : "[]";
  useEffect(() => {
    if (expiredOffers !== "[]") refreshCurrentPage();
  }, [expiredOffers, refreshCurrentPage]);
  useEffect(() => {
    if (!recruitmentReview || (recruitmentAvailable && supportsReplacementControls(data) &&
        recruitmentReview.key === reviewKey)) return;
    setRecruitmentReview(undefined);
    setRecruitmentMessage(clubText("replacement.reviewAgain"));
  }, [data, reviewKey, recruitmentAvailable, recruitmentReview, clubText]);

  const confirmRecruitment = (choice: RecruitmentChoice) => {
    if (navigator.onLine === false || !recruitmentBeforeDeparture(data, Date.now())) return;
    if (!recruitmentReview && isRecruitmentMode(choice) && meeting.replacementPaused === undefined) {
      void run(() => setClubMeetingRecruitment(data.eventId, choice));
      return;
    }
    if (recruitmentReview?.choice !== choice) return;
    void run(async () => {
      setRecruitmentMessage("");
      try {
        const latest = await reload();
        if (!latest || !supportsReplacementControls(latest) ||
            !recruitmentBeforeDeparture(latest, Date.now()) ||
            recruitmentReview.key !== recruitmentReviewKey(latest, Date.now())) {
          setRecruitmentMessage(clubText("replacement.reviewAgain"));
          return;
        }
        if (navigator.onLine === false) return;
        const result = await setClubMeetingRecruitment(latest.eventId, isRecruitmentMode(choice) ? choice : {
          action: choice, requestId: crypto.randomUUID(), expectedRevision: latest.revision,
        });
        setRecruitmentMessage(result ? clubText(result.changed ? "replacement.applied" : "replacement.same", {
          count: result.offeredCount,
        }) : clubText("replacement.saved"));
      } catch (reason) {
        const rawCode = (reason as { code?: unknown })?.code;
        const code = typeof rawCode === "string" && /^(functions\/)?(?:aborted|permission-denied|unavailable|deadline-exceeded|failed-precondition|unauthenticated|not-found|invalid-argument|internal)$/.test(rawCode)
          ? rawCode.replace(/^functions\//, "") : "unknown";
        logClientError("ClubMeetingDetail.recruitment", new Error("Recruitment change could not be verified"),
          { code, choice }, services);
        setRecruitmentMessage(clubText(code === "aborted"
          ? "replacement.reviewAgain" : "replacement.uncertain"));
      } finally {
        setRecruitmentReview(undefined);
        await reload();
      }
    }, false);
  };
  const rosterNow = data.rideStatus === "LIVE" ? Infinity : now;
  const followUps = hostPreparation ? preparationFollowUps(hostPreparation, rosterNow) : undefined;
  const noticePageLimited = Boolean(data.noticeNextCursor || data.noticePageCursor);
  return (
    <div
      className="cp-meeting-detail"
      onClickCapture={(event) => {
        const link = (event.target as Element).closest('a[href^="#meeting-"]');
        if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const targetHash = link.getAttribute("href");
        if (!targetHash || targetHash === "#meeting-results") return;
        event.preventDefault();
        if (hash === targetHash) revealSection(targetHash.slice(1));
        else void navigate({ search, hash: targetHash }, { preventScrollReset: true });
      }}
    >
      {!!(checkingCancellation || failure || error) && (
        <div className="cp-error" role="alert">
          {checkingCancellation ? clubText("departure.cancelConfirmationRequired") : failure || meetingErrorMessage(error, en)}{" "}
          <Button disabled={pending} onClick={() => void run(
            () => cancellation ? refreshCancellation(cancellation) : refreshDeparture(), false,
          )}>
            {clubText("clubMeetingPageCopy.reload_latest_information")}
          </Button>
        </div>
      )}
      {locationState?.sourceMeetingExisting && <p role="status">{clubText("sourceRegistration.existing")}</p>}
      <section className="cp-hero cp-meeting-hero">
        <div className="cp-actions">
          {cancelled && <Chip variant="danger">{clubText("clubMeetingPageCopy.cancelled")}</Chip>}
          <Chip>{state.kinds[0]!.name}</Chip>
          {meeting.venue && (
            <Chip>
              {meeting.venue === "indoor"
                ? clubText("clubMeetingPageCopy.indoor_meeting")
                : clubText("clubMeetingPageCopy.outdoor_meeting")}
            </Chip>
          )}
          {!cancelled && (completed || internal) && <Chip>
            {completed ? clubText("clubMeetingPageCopy.meeting_completed") : meeting.recruitment === "closed"
                ? clubText("clubMeetingPageCopy.registration_closed")
                : meeting.recruitment === "waitlist"
                  ? clubText("clubMeetingPageCopy.waitlist_open")
                  : clubText("clubMeetingPageCopy.registration_open")}
          </Chip>}
        </div>
        <div className="cp-hero-title">
          <h1>{meeting.title}</h1>
          {/* 주최자 수정은 큰 행 버튼 대신 제목 옆 연필 아이콘으로 둔다. */}
          {data.isHost && (
            <IconButton
              size="sm"
              variant="ghost"
              disabled={busy || !live}
              aria-label={clubText("clubMeetingPageCopy.edit_meeting")}
              title={clubText("clubMeetingPageCopy.edit_meeting")}
              icon={<Pencil size={ICON_SIZE.sm} />}
              onClick={onEdit}
            />
          )}
        </div>
        <div className="cp-meeting-facts">
          <span>
            <CalendarDays size={ICON_SIZE.md} aria-hidden="true" />
            {meeting.date} <strong>{meeting.time}</strong>
          </span>
          <span>
            <MapPin size={ICON_SIZE.md} aria-hidden="true" />
            {extraJoins && <span>{clubText("departureSummary.common_label")} ·</span>}
            <span className="cp-meeting-place">{meetingPlaceText(meeting)}</span>
            {departureAllowed && meeting.venue !== "indoor" && <MeetingPlaceMaps meeting={meeting} />}
          </span>
          {internal && <span>
            <Users size={ICON_SIZE.md} aria-hidden="true" />
            {clubText("clubMeetingPageCopy.attending_waiting", { value1: joined.length, value2: meeting.capacity, value3: waiting.length })}
          </span>}
        </div>
        {sourceLink && <a href={sourceLink} target="_blank" rel="noopener noreferrer">{clubText("sourceRegistration.source")}</a>}
        {indoorFollowUpPath && <Link className={buttonClass({ variant: "secondary" })} to={indoorFollowUpPath}>
          {clubText("indoorFollowUp.action")}
        </Link>}
        {canRide && <Button variant="primary" disabled={busy}
          onClick={() => {
            if (performance.now() < rideRequestUntil.current) return;
            // The host may reject the request without an acknowledgement. Allow a later retry.
            rideRequestUntil.current = performance.now() + 1500;
            setFailure("");
            try {
              hostNavigate(meetingRidePath(data.groupId, data.eventId));
            } catch (error) {
              rideRequestUntil.current = 0;
              setFailure(clubText("clubMeetingPageCopy.could_not_open_ride_preparation"));
              const code = error instanceof DOMException ? error.name : "unknown";
              logClientError("ClubMeetingPage.openRidePreparation", new Error("Could not open ride preparation"), { code }, services);
            }
          }}>
          {clubText("meetingAccess.ride")}
        </Button>}
        {!canRide && attendanceOpen && meeting.venue !== "outdoor" && current?.status === "joined" && (meeting.courseTrack?.points.length ?? 0) >= 2 && (meeting.courseTrack?.segmentStarts?.length ?? 0) <= 1 && (
          <p>
            <InfoTip
              title={clubText("clubMeetingPageCopy.ride_together_indoors")}
              label={clubText("clubMeetingPageCopy.ride_together_indoors")}
              content={clubText("clubMeetingPageCopy.select_this_meeting_on_the_app")}
            >
              {clubText("clubMeetingPageCopy.ride_together_indoors")}
            </InfoTip>
          </p>
        )}
      </section>
      {decisionView && <DepartureDecisionSummary decision={decisionView} />}
      <DepartureDecisionFeedback control={departure} />
      {/* 휴대폰은 이 순서 그대로 한 줄, 넓은 화면은 참석·명단이 오른쪽에 온다. */}
      <div className="cp-meeting-columns">
        <aside className="cp-meeting-attend">
          {external && <MeetingExternalRegistration item={data} allowSignup={live && departureAllowed && beforeStart} />}
          {internal && <Card className="cp-attendance-panel">
            <h2>{clubText("clubMeetingPageCopy.my_attendance")}</h2>
            <p>
              {completed
                ? clubText(current?.status === "joined"
                  ? "clubMeetingPageCopy.this_meeting_has_ended_check_your"
                  : "clubMeetingPageCopy.this_meeting_has_ended")
                : !live
                  ? clubText("clubMeetingPageCopy.this_meeting_was_cancelled")
                  : current?.status === "joined"
                    ? clubText("clubMeetingPageCopy.attending")
                    : current?.status === "waiting"
                      ? clubText("clubMeetingPageCopy.waitlist_position", { value1: waiting.findIndex((item) => item.memberId === uid) + 1 })
                      : current?.status === "offered"
                        ? clubText(canAccept ? "clubMeetingPageCopy.a_place_has_been_offered_to" : beforeStart ? "replacement.checkingOffer" : "replacement.offerEnded")
                        : clubText("clubMeetingPageCopy.ready_to_ride_together")}
            </p>
            {attendanceOpen && current?.status === "waiting" && meeting.replacementPaused === true &&
              <p>{clubText("replacement.paused")}</p>}
            {attendanceOpen && (
              <div className="cp-actions">
                {beforeStart && (!current || current.status === "cancelled") &&
                  meeting.recruitment !== "closed" && (
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          clubMeetingAttendance(data.eventId, "join"),
                        )
                      }
                    >
                      {meeting.recruitment === "waitlist" ||
                      occupied >= (meeting.capacity ?? 0) ||
                      waiting.length
                        ? clubText("clubMeetingPageCopy.join_waitlist")
                        : clubText("clubMeetingPageCopy.join_meeting")}
                    </Button>
                  )}
                {canAccept && (
                  <>
                    <span>
                      {clubText("clubMeetingPageCopy.accept_by")}{" "}
                      {new Date(deadline).toLocaleTimeString(en ? "en-US" : "ko-KR", { timeZone: "Asia/Seoul" })}
                    </span>
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() => {
                        if (deadline <= Date.now()) {
                          void run(reload, false);
                          return;
                        }
                        void run(async () => {
                          try { await clubMeetingAttendance(data.eventId, "accept-offer"); }
                          catch (error) {
                            refreshCurrentPage();
                            throw error;
                          }
                        });
                      }}
                    >
                      {clubText("clubMeetingPageCopy.accept_place")}
                    </Button>
                  </>
                )}
                {current && current.status !== "cancelled" && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        clubMeetingAttendance(
                          data.eventId,
                          current.status === "joined"
                            ? "cancel"
                            : "leave-waitlist",
                        ),
                      )
                    }
                  >
                    {current.status === "joined"
                      ? clubText("clubMeetingPageCopy.cancel_attendance")
                      : clubText("clubMeetingPageCopy.leave_waitlist")}
                  </Button>
                )}
              </div>
            )}
            {meeting.venue !== "indoor" && current?.status === "joined" && attendanceOpen && (
              <MyMeetingPreparation meeting={meeting} uid={uid} members={data.members} isHost={data.isHost} />
            )}
            {attendanceOpen && data.rideStatus !== "LIVE" && current?.status === "joined" &&
              <MeetingCalendar groupId={data.groupId} eventId={data.eventId} meeting={meeting} />}
            {meeting.venue !== "indoor" && current?.status === "joined" && attendanceOpen && (
              <Disclosure title={clubText("clubMeetingPageCopy.meeting_point_and_travel")}>
                <div className="cp-stack">
                  <Field
                    label={clubText("clubMeetingPageCopy.meeting_point")}
                    htmlFor="meeting-join"
                  >
                    <Select
                      id="meeting-join"
                      disabled={busy}
                      aria-invalid={travelInvalid || undefined}
                      aria-describedby={travelInvalid ? "meeting-join-invalid" : undefined}
                      value={travel.joinId}
                      onChange={(event) =>
                        setTravel({ ...travel, joinId: event.target.value })
                      }
                    >
                      {travelInvalid && <option value={travel.joinId} disabled>
                        {clubText("departureSummary.join_removed")}
                      </option>}
                      <option value="">
                        {clubText("clubMeetingPageCopy.not_decided")}
                      </option>
                      {meeting.joins.map((join) => (
                        <option key={join.id} value={join.id}>
                          {join.time} {meetingPlaceText(meeting, join.place)}
                        </option>
                      ))}
                    </Select>
                    {travelInvalid && <p id="meeting-join-invalid">{clubText("departureSummary.join_removed")}</p>}
                  </Field>
                  {(["outbound", "inbound"] as const).map((key) => (
                    <Field
                      key={key}
                      label={
                        key === "outbound"
                          ? clubText("clubMeetingPageCopy.outbound")
                          : clubText("clubMeetingPageCopy.return")
                      }
                      htmlFor={`meeting-${key}`}
                    >
                      <Input
                        id={`meeting-${key}`}
                        maxLength={100}
                        disabled={busy}
                        value={travel[key]}
                        onChange={(event) =>
                          setTravel({ ...travel, [key]: event.target.value })
                        }
                      />
                    </Field>
                  ))}
                  <Stack direction="row" wrap><Button
                    disabled={busy || travelInvalid}
                    onClick={() => void run(async () => {
                      await clubMeetingAttendance(data.eventId, "travel", travel);
                      travelSaveAwaitingSnapshot.current = true;
                      await refreshDeparture();
                    }, false)}
                  >
                    {clubText("clubMeetingPageCopy.save_travel_plan")}
                  </Button></Stack>
                </div>
              </Disclosure>
            )}
          </Card>}
          {internal && departureAllowed && <div className="cp-meeting-links">
            {attendanceOpen && <MeetingInviteShare key={`${data.groupId}/${data.eventId}`} groupId={data.groupId} eventId={data.eventId} title={meeting.title} date={meeting.date} time={meeting.time} uid={uid} role={inviteRole} />}
            <div className="cp-actions"><Link className={buttonClass({variant: "secondary"})} to={`/club/${data.groupId}/meetings/${data.eventId}/live`}>{/* 실내 모임만 가상주행이다. 야외(구분 전 모임 포함)는 그냥 관전이다(#1954). */}{clubText(completed ? "clubMeetingPageCopy.spectator_results" : meeting.venue !== "indoor" ? "clubMeetingPageCopy.spectator_outdoor" : meeting.courseTrack ? "clubMeetingPageCopy.spectator_watch" : "clubMeetingPageCopy.spectator_lobby")}</Link></div>
          </div>}
        </aside>
        <div className="cp-meeting-main">
          {internal && (completed || cancelled) && <MeetingContinuation groupId={data.groupId} eventId={data.eventId}
            completed={completed} leader={data.isHost || Boolean(inviteManagerUid)} />}
          {longIntroduction ? (
            <div className="cp-hero-introduction">
              {!introductionExpanded && <p>
                {introductionLead}
                {introduction.length > introductionLead.length ? "…" : ""}
              </p>}
              <Disclosure title={clubText("clubMeetingPageCopy.read_full_introduction")} onToggle={(event) => setIntroductionExpanded(event.currentTarget.open)}>
                <p style={introductionStyle}>{meeting.description}</p>
              </Disclosure>
            </div>
          ) : (
            <p style={introductionStyle}>{meeting.description}</p>
          )}
          {completed && <MeetingRecordings key={JSON.stringify([locationKey, data.eventId])}
            refreshKey={JSON.stringify([data.completion?.state, data.snapshotSignalVersion])}
            groupId={data.groupId} eventId={data.eventId} uid={uid} allowShare={visible} pauseShare={busy}
            publicClubUrl={publicClub ? `${window.location.origin}/${en ? "en" : "ko"}/club/${encodeURIComponent(data.groupId)}` : undefined} />}
          {showResultsCard && (
            <Card id="results" ref={resultsRef}>
              {/* 결과 새로고침은 카드 하단 버튼 대신 제목 옆 아이콘으로 두고, 다시 읽는 동안 스피너를 보여준다. */}
              <div className="cp-heading-with-edit">
                <h2 id="meeting-results">{clubText("clubMeetingPageCopy.meeting_results")}</h2>
                <IconButton
                  size="sm"
                  variant="ghost"
                  loading={busy}
                  aria-label={clubText("clubMeetingPageCopy.refresh_results")}
                  title={clubText("clubMeetingPageCopy.refresh_results")}
                  icon={<RefreshCw size={ICON_SIZE.sm} />}
                  onClick={() => void run(async () => {})}
                />
              </div>
              <div aria-live="polite">
                {waitingForFinish && <p>{clubText("clubMeetingPageCopy.meeting_results_waiting_for_finish")}</p>}
                {waitingForAggregation && <p>{clubText("clubMeetingPageCopy.meeting_results_waiting_for_aggregation")}</p>}
                {completion && (completion.summary ? <p>{clubText("clubMeetingPageCopy.finished_pending_dnf_total", { value1: completion.summary.finishedCount, value2: completion.summary.pendingCount, value3: completion.summary.dnfCount, value4: completion.summary.totalParticipants })}</p> : <p>{clubText("clubMeetingPageCopy.the_meeting_summary_is_processing_individual")}</p>)}
                {completion?.own && <p>{clubText("clubMeetingPageCopy.my_recording")} · {completion.own.verified
                  ? clubText("clubMeetingPageCopy.result_verified")
                  : ["REGISTERED", "CHECKED_IN", "PAID"].includes(completion.own.status) ? clubText("clubMeetingPageCopy.no_recording") : clubText("clubMeetingPageCopy.result_pending")}
                  {completion.own.verified && completion.own.durationMs != null && <> · {formatActivityDuration(completion.own.durationMs / 1000)}</>}
                </p>}
              </div>
              {completion?.riders && <ul aria-label={clubText("clubMeetingPageCopy.this_meeting_s_rider_results")}>
                {completion.riders.map(rider => <li key={rider.uid}>
                  <strong>{rider.displayName}</strong>{" · "}{clubText(rider.status === "FINISHED" ? "clubMeetingPageCopy.verified" : rider.status === "DNF" ? "clubMeetingPageCopy.did_not_finish" : rider.status === "NO_RECORDING" ? "clubMeetingPageCopy.no_recording" : "clubMeetingPageCopy.rider_result_pending")}
                  {rider.status === "FINISHED" && rider.durationMs != null && <> · {formatActivityDuration(rider.durationMs / 1000)}</>}
                </li>)}
              </ul>}
            </Card>
          )}
          {data.isHost && attendanceOpen && meeting.venue === "indoor" && <MeetingRaceSetup key={data.eventId} eventId={data.eventId}
            refreshKey={data.snapshotSignalVersion ?? ""}
            hasCourse={(meeting.courseTrack?.points.length ?? 0) >= 2 && (meeting.courseTrack?.segmentStarts?.length ?? 0) <= 1}
            defaultStartMs={meetingStartMs(meeting.date, meeting.time)} defaultDistanceKm={meeting.courseTrack?.distanceKm}
            onConfigured={() => setRaceRevision(value => value + 1)} />}
          {internal && !cancelled && meeting.venue === "indoor" && <MeetingRaceResults eventId={data.eventId} ended={completed}
            refreshKey={JSON.stringify([data.completion?.state, data.snapshotSignalVersion, raceRevision])} />}
          {(extraJoins || meeting.parking || meeting.weather || meeting.fee > 0) && <Card className="cp-preparation-panel">
            <h2>{clubText("clubMeetingPageCopy.meeting_and_preparation")}</h2>
            {extraJoins && meeting.joins.map((join) => (
              <p key={join.id}>
                {join.time} · {meetingPlaceText(meeting, join.place)}
              </p>
            ))}
            {meeting.parking && <p>{meeting.parking}</p>}
            {meeting.weather && <p className="cp-notice">☁ {meeting.weather}</p>}
            {meeting.fee > 0 && (
              <p>
                <InfoTip
                  title={clubText("clubMeetingPageCopy.estimated_cost")}
                  label={clubText("clubMeetingPageCopy.estimated_cost")}
                  content={clubText("clubMeetingPageCopy.information_only_payment_status_is_not")}
                >{clubText("clubMeetingPageCopy.estimated_cost")}</InfoTip>{" · "}
                {meeting.fee.toLocaleString(en ? "en-US" : "ko-KR")} {clubText("clubMeetingPageCopy.krw")}
              </p>
            )}
          </Card>}
          {(data.isHost || meeting.notices.length > 0 || data.noticePageCursor) && <Card id="meeting-notices" tabIndex={-1}>
            {/* 이전·최신 공지 이동은 카드 제목 옆 작은 화살표 아이콘으로 둔다. */}
            <div className="cp-heading-with-edit">
              <h2>{clubText("clubMeetingPageCopy.notices_and_changes")}</h2>
              {data.noticeNextCursor && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={clubText("clubMeetingPageCopy.older_notices")}
                  title={clubText("clubMeetingPageCopy.older_notices")}
                  icon={<ChevronLeft size={ICON_SIZE.sm} />}
                  disabled={busy}
                  onClick={() => void run(loadOlderNotices, false)}
                />
              )}
              {data.noticePageCursor && (
                <IconButton
                  size="sm"
                  variant="ghost"
                  aria-label={clubText("clubMeetingPageCopy.latest_notices")}
                  title={clubText("clubMeetingPageCopy.latest_notices")}
                  icon={<ChevronRight size={ICON_SIZE.sm} />}
                  disabled={busy}
                  onClick={() => void run(reload, false)}
                />
              )}
            </div>
            {(data.noticeNextCursor || data.noticePageCursor) && <p className="cp-muted">
              {clubText("clubMeetingPageCopy.notices_and_follow_ups_reflect_the")}
            </p>}
            {meeting.notices.length === 0 && (
              <p>{clubText("clubMeetingPageCopy.no_notices_yet")}</p>
            )}
            {meeting.notices.map((item) => (
              <article className="cp-announcement" key={item.id}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                {data.isHost ? (
                  <>
                    <p>
                      {clubText("clubMeetingPageCopy.confirmed", { value1: item.confirmed.length, value2: item.targets.length })}
                    </p>
                    <Disclosure title={clubText("clubMeetingPageCopy.members_who_have_not_confirmed")}>
                      <p>
                        {item.targets
                          .filter((id) => !item.confirmed.includes(id))
                          .map(
                            (id) =>
                              data.members.find((member) => member.id === id)
                                ?.name ?? clubText("clubMeetingPageCopy.club_member"),
                          )
                          .join(", ") ||
                          clubText("clubMeetingPageCopy.everyone_confirmed")}
                      </p>
                    </Disclosure>
                  </>
                ) : item.targets.includes(uid) && !item.confirmed.includes(uid) ? (
                  <Stack direction="row" wrap><Button
                    disabled={busy}
                    onClick={() =>
                      void run(() =>
                        confirmClubMeetingNotice(data.eventId, item.id),
                      )
                    }
                  >
                    {clubText("clubMeetingPageCopy.i_have_read_this")}
                  </Button></Stack>
                ) : (
                  <span>
                    {item.confirmed.includes(uid)
                      ? clubText("clubMeetingPageCopy.confirmed_notice")
                      : clubText("clubMeetingPageCopy.meeting_notice_2")}
                  </span>
                )}
              </article>
            ))}
          </Card>}
          <MeetingDiscord key={`${uid}/${data.eventId}`} eventId={data.eventId} groupId={data.groupId} uid={uid} en={en} ended={!live} isHost={data.isHost} />
          <CoursePreview
            summary={<CourseSummary meeting={meeting} />}
            meeting={meeting}
            descriptionMode="course-only"
            showDirections={departureAllowed && meeting.venue !== "indoor"}
            onEdit={data.isHost && live ? onEdit : undefined}
            onConfirmCourse={data.isHost && live ? onConfirmCourse : undefined}
            onPrepareCourse={data.isHost && live ? onPrepareCourse : undefined}
          />
        </div>
        {internal && <aside className="cp-meeting-sidebar">
          <MeetingPeople state={state} now={rosterNow} meeting={meeting} actor={uid} phase={cancelled ? "cancelled" : completed ? "completed" : "active"} />
          {/* 주최자의 조 편성은 아래 「모임 관리」에서 한다. */}
          {!data.isHost && teamBoard}
        </aside>}
      </div>
      {data.isHost && (
        <>
        <Disclosure
          id="meeting-host-tools"
          className="cp-manage"
          variant="panel"
          title={<span role="heading" aria-level={2}>{clubText("clubMeetingPageCopy.manage_meeting")}</span>}
        >
          {sourceTarget && <MeetingSourceChangeReview
            key={JSON.stringify([uid, data.groupId, data.eventId, data.sourceKey])}
            target={sourceTarget} uid={uid} revision={data.revision} canReview={canReviewSource}
            disabled={pending || !!error || awaitingCancellation || !!cancelling || departure.saving || departure.awaitingResolution || !departureAllowed}
            onBusy={setSourceBusy} reload={refreshDeparture}
            departureStatus={decisionView ? clubText(`departure.status.${decisionView.decision}`) : undefined}
            onCancel={cancellationVersionInvalid ? undefined : reviewSourceCancellation}
          />}
          {data.canManageSource && data.sourceKey && !sourceTarget && canReviewSource &&
            <Alert variant="warning">{clubText("sourceReview.accessLost")}</Alert>}
          {decisionView && !cancelled && <>
            <DepartureDecisionActions key={`decision-${decisionView.version}`} decision={decisionView} control={departure}
              start={start} host title={meeting.title} disabled={busy || !live || !departureAllowed} />
            <MeetingDelegateControls key={`delegate-${decisionView.version}`} decision={decisionView} control={departure}
              start={start} groupId={data.groupId} uid={uid} disabled={busy || !live || !departureAllowed} />
          </>}
          {recruitmentAvailable && <MeetingRecruitmentControls
            data={data} now={now} busy={busy || navigator.onLine === false}
            choice={recruitmentReview?.key === reviewKey ? recruitmentReview.choice : undefined}
            message={recruitmentMessage}
            onChoose={choice => {
              setRecruitmentMessage("");
              setRecruitmentReview(choice ? { choice, key: reviewKey } : undefined);
            }}
            onConfirm={confirmRecruitment}
            onReload={() => void run(reload, false)}
          />}
          {followUps && (
            <HostPreparationChecklist meeting={meeting} members={data.members}
              followUps={followUps} noticePageLimited={noticePageLimited} />
          )}
          {internal && live && meeting.teams?.length ? <a href="#meeting-teams">{clubText("replacement.inspectTeams")}</a> : null}
          {internal && teamBoard}
          {internal && <Card>
            <Disclosure id="meeting-travel" tabIndex={-1} title={clubText("clubMeetingPageCopy.meeting_points_and_travel_plans")}>
              {[
                ...meeting.joins,
                {
                  id: "",
                  place: clubText("clubMeetingPageCopy.meeting_point_not_selected"),
                  time: "",
                },
              ].map((join) => (
                <section className="cp-announcement" key={join.id}>
                  <h3>
                    {join.time} {meetingPlaceText(meeting, join.place)}
                  </h3>
                  {meeting.registrations
                    .filter(
                      (person) =>
                        person.status === "joined" &&
                        (join.id
                          ? person.joinId === join.id
                          : !meeting.joins.some(
                              (point) => point.id === person.joinId,
                            )),
                    )
                    .map((person) => (
                      <p key={person.memberId}>
                        <strong>
                          {data.members.find(
                            (member) => member.id === person.memberId,
                          )?.name ?? clubText("clubMeetingPageCopy.club_member")}
                        </strong>{" "}
                        · {clubText("clubMeetingPageCopy.outbound")}:{" "}
                        {person.outbound || clubText("clubMeetingPageCopy.not_set")} ·{" "}
                        {clubText("clubMeetingPageCopy.return")}:{" "}
                        {person.inbound || clubText("clubMeetingPageCopy.not_set")}
                      </p>
                    ))}
                </section>
              ))}
            </Disclosure>
          </Card>}
        {live && (
          <Card>
            <Disclosure title={clubText("clubMeetingPageCopy.publish_a_notice")}>
              <Field
                label={clubText("clubMeetingPageCopy.notice_title")}
                htmlFor="notice-title"
              >
                <Input
                  id="notice-title"
                  maxLength={150}
                  value={noticeTitle}
                  onChange={(event) => setNoticeTitle(event.target.value)}
                />
              </Field>
              <Field
                label={clubText("clubMeetingPageCopy.notice_body")}
                htmlFor="notice-body"
              >
                <Textarea
                  id="notice-body"
                  maxLength={3000}
                  value={notice}
                  onChange={(event) => setNotice(event.target.value)}
                />
              </Field>
              <Button
                disabled={busy || !notice.trim()}
                onClick={() =>
                  void run(async () => {
                    await publishClubMeetingNotice(
                      data.eventId,
                      noticeTitle || clubText("clubMeetingPageCopy.meeting_notice"),
                      notice,
                    );
                    setNotice("");
                    setNoticeTitle("");
                  })
                }
              >
                {clubText("clubMeetingPageCopy.publish_notice")}
              </Button>
            </Disclosure>
          </Card>
        )}
          {live && <Card>
            <div className="cp-actions">
              <Button disabled={busy} onClick={() => setConfirmingFinish(true)}>{clubText("clubMeetingPageCopy.finish_meeting")}</Button>
              {/* 모임 전체 취소는 공지 카드에서 떼어 모임 관리 맨 끝의 위험 동작으로 둔다(파괴적 동작이라 글자 버튼 유지, 확정 단계 그대로). */}
              <Button variant="danger" disabled={busy || cancellationVersionInvalid || awaitingCancellation} onClick={() => setCancellationReview({ version: snapshotDecision?.version })}>{clubText("clubMeetingPageCopy.cancel_the_meeting")}</Button>
            </div>
            {confirmingFinish && <div role="group" aria-label={clubText("clubMeetingPageCopy.confirm_meeting_completion")}>
              <p>{clubText("clubMeetingPageCopy.finishing_closes_new_participation_and_location")}</p>
              <Button loading={busy} onClick={() => void run(() => finishClubMeeting(data.eventId, data.revision))}>{clubText("clubMeetingPageCopy.confirm_finish")}</Button>
              <Button disabled={busy} onClick={() => setConfirmingFinish(false)}>{clubText("clubMeetingPageCopy.go_back")}</Button>
            </div>}
            {cancelling && (
              <div className="cp-notice">
                <p>
                  {snapshotDecision && Number.isFinite(start)
                    ? clubText("departure.cancelImpact", { title: meeting.title, time: departureTimeLabel(start, en ? "en" : "ko") })
                    : clubText("clubMeetingPageCopy.a_cancellation_notice_will_be_recorded")}
                </p>
                <Field
                  label={clubText("clubMeetingPageCopy.cancellation_reason")}
                  htmlFor="cancel-reason"
                >
                  <Textarea
                    id="cancel-reason"
                    maxLength={3000}
                    value={cancelReason}
                    onChange={(event) => setCancelReason(event.target.value)}
                  />
                </Field>
                <Stack direction="row" wrap>
                <Button
                  variant="danger"
                  disabled={busy || cancellationVersionInvalid || awaitingCancellation || !cancelReason.trim()}
                  onClick={() =>
                    void run(async () => {
                      const submitting: CancellationAttempt = { status: "submitting", expectedVersion: snapshotDecision?.version };
                      setCancellation(submitting);
                      let result: CancellationAttempt = { ...submitting, status: "accepted" };
                      try {
                        if (snapshotDecision) await cancelClubMeeting(data.eventId, cancelReason.trim(), snapshotDecision.version);
                        else await cancelClubMeeting(data.eventId, cancelReason);
                      } catch (reason) {
                        if (!detailActive.current) return;
                        const code = decisionErrorCode(reason);
                        if (snapshotDecision) {
                          logClientError("ClubMeetingPage.cancel", new Error("Meeting cancellation failed"), { code }, services);
                        }
                        if (cancellationRejectionCodes.has(code)) {
                          setCancellation(current => current === submitting ? undefined : current);
                          if (snapshotDecision) {
                            setCancellationReview(undefined);
                            try {
                              await reload();
                            } catch {
                              // The snapshot hook records read failures with its diagnostic code.
                              setFailure(clubText("departure.error.readFailed"));
                              return;
                            }
                          }
                          throw reason;
                        }
                        result = { ...submitting, status: "uncertain" };
                      }
                      if (!detailActive.current) return;
                      setCancellationReview(undefined);
                      setCancellation(current => current === submitting ? result : current);
                      await refreshCancellation(result);
                    }, false)
                  }
                >
                  {clubText("clubMeetingPageCopy.confirm_cancellation")}
                </Button>
                <Button disabled={pending} onClick={() => setCancellationReview(undefined)}>
                  {clubText("clubMeetingPageCopy.go_back")}
                </Button>
                </Stack>
              </div>
            )}
          </Card>}
        </Disclosure>
        {followUps && <PreparationLinks followUps={followUps} noticePageLimited={noticePageLimited} onlyPending />}
        </>
      )}
    </div>
  );
}
