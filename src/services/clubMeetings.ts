import type { DelegatedMeetingCursor, DelegatedMeetingPage, DepartureDecision, DepartureReceipt, DepartureRequest } from "./clubMeetingDecision";
import { doc, getDocFromServer } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 convenience exports 기본값. 임베드는 createClubMeetingsApi(services)를 사용한다.
import { ensureAppCheckReady, functions } from "./firebase";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import type { Meeting, MeetingTeam } from "../features/club-preparation/domain";
import { createClubMeetingFromSource as saveFromSource, type CreateMeetingFromSourceRequest } from "./clubMeetingSource";
import type { GetClubMeetingSourceDraft } from "./clubMeetingSourceContract";

export interface MeetingDiscordView {
  available: boolean;
  isHost: boolean;
  linked: boolean;
  state: "none" | "preparing" | "ready" | "closing" | "closed";
  inviteUrl: string | null;
  channelUrl: string | null;
  serverInviteUrl: string | null;
  expiresAt: number | null;
}
export type ClubMeeting = Meeting & { kindName?: string };
export interface ClubMeetingSnapshot {
  departureDecision?: DepartureDecision;
  noticeNextCursor?: string | null;
  noticePageCursor?: string | null;
  snapshotSignalVersion?: string | null;
  runtimeWindow?: { opensAtMs: number; closesAtMs: number } | null;
  eventId: string;
  groupId: string;
  rideStatus?: "OPEN" | "LIVE" | "FINISHED" | "CANCELLED";
  completion?: {
    state: "ready" | "processing";
    riders?: {uid: string; displayName: string; status: "FINISHED" | "DNF" | "RESULT_PENDING" | "NO_RECORDING"; durationMs: number | null}[];
    summary: {totalParticipants: number; finishedCount: number; pendingCount: number; dnfCount: number} | null;
    own?: {status: string; verified: boolean; durationMs: number | null};
  };
  registrationMode?: "direct" | "external" | null;
  sourceKey?: string;
  source?: { url: string; selNum?: string } | null;
  externalRegistration?: { status: "open" | "closed" | "unknown"; checkedAt: string; participantCount: number | null; capacity: number | null } | null;
  canUseInternalRegistration?: boolean;
  canManageSource?: boolean;
  revision: number;
  isHost: boolean;
  meeting: ClubMeeting;
  members: { id: string; name: string }[];
}
export interface MeetingRecapRider {
  uid: string;
  name: string;
  avatar: string | null;
}
export interface ClubMeetingRecap {
  state: "ready" | "processing";
  resultRevision: number;
  club: { name: string; logo: string | null };
  meeting: { title: string; date: string };
  verifiedCount: number;
  headline?: { distanceMedian: number | null; elevationMedian: number | null; basis: "public"; count: number };
  publicRiders: (MeetingRecapRider & {
    activityId: string;
    distance?: number;
    elevationGain?: number;
    movingTimeSec?: number;
    encodedPolyline: string | null;
    groupRideId?: string;
  })[];
  nameOnlyRiders: MeetingRecapRider[];
  hiddenCount: number;
}
/** The recap omits private activity IDs. Read only the current viewer's participant document. */
export async function getOwnClubMeetingRecapActivityId(services: FirebaseServices, eventId: string): Promise<string | undefined> {
  const viewer = services.auth.currentUser;
  const allowed = () => !!viewer && !viewer.isAnonymous && services.auth.currentUser === viewer
    && (services.isSessionApproved?.(viewer) ?? true);
  if (!viewer || !allowed()) return;
  const own = await getDocFromServer(doc(services.firestore, "events", eventId, "participants", viewer.uid));
  if (!allowed()) return;
  const id: unknown = own.data()?.verifiedActivityId;
  if (typeof id === "string" && /^orider_(?!orider_)[A-Za-z0-9][A-Za-z0-9_-]{0,152}$/.test(id)) return id;
}

export type ClubMeetingListItem = ClubMeetingSnapshot & {
  participantCount: number | null;
  waitingCount: number | null;
};
export type MeetingAttendanceAction =
  "join" | "cancel" | "leave-waitlist" | "accept-offer" | "travel";
/** 참가자·권한·현재 모집 상태는 서버가 결정한다. 작성 필드만 보낸다. */
export function clubMeetingAuthoring(meeting: ClubMeeting, external = false) {
  const {
    kindId,
    kindName,
    venue,
    title,
    date,
    time,
    place,
    capacity,
    pace,
    description,
    courseReady,
    fee,
    joins,
    parking,
    weather,
    courseInfoVersion,
    distanceKm,
    elevationGainM,
    courseHighlights,
    courseStops,
    courseTrack,
    segments,
    courseSource,
    courseCheckpoints,
  } = meeting;
  const authoring = JSON.parse(
    JSON.stringify({
      kindId,
      kindName,
      // 실내/실외. 서버는 생성 때 필수(club-meeting/venue-required), 수정 때 빠지면 기존 값을 유지한다.
      venue,
      title,
      date,
      time,
      place,
      ...(external ? {} : { capacity }),
      pace,
      description,
      courseReady,
      fee,
      joins,
      parking,
      weather,
      courseInfoVersion,
      distanceKm,
      elevationGainM,
      courseHighlights,
      courseStops,
      courseTrack,
      segments,
      courseSource,
      courseCheckpoints,
    }),
  ) as Omit<
    ClubMeeting,
    | "id"
    | "hostId"
    | "registrations"
    | "notices"
    | "status"
    | "replacementPaused"
    | "recruitment"
    | "teams"
  >;
  const count =
    (courseTrack?.points.length ?? 0) +
    (courseTrack?.elevationProfile?.length ?? 0) +
    (segments ?? []).reduce(
      (sum, segment) =>
        sum +
        (segment.geometry?.length ?? 0) +
        (segment.elevationProfile?.length ?? 0),
      0,
    );
  if (
    count > 20000 ||
    new TextEncoder().encode(JSON.stringify(authoring)).length > 700 * 1024
  )
    throw new Error("club-meeting/payload-limit");
  return authoring;
}
export type RecruitmentTransition = {
  action: "pause-replacements" | "resume-replacements" | "reopen-recruitment";
  requestId: string;
  expectedRevision: number;
};

export function isRecruitmentMode(mode: unknown): mode is "open" | "waitlist" | "closed" {
  return mode === "open" || mode === "waitlist" || mode === "closed";
}

export function isMeetingRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

type RecruitmentResult = {
  recruitment: "open" | "waitlist" | "closed";
  replacementPaused: boolean;
  revision: number;
  offeredCount: number;
  changed: boolean;
};

type MeetingServices = Pick<FirebaseServices, "auth" | "functions" | "ensureAppCheckReady" | "isSessionApproved">;
export function createClubMeetingsApi(services?: MeetingServices) {
  async function call<Request, Response>(name: string, request: Request): Promise<Response> {
    const provider = services ?? { functions, ensureAppCheckReady };
    const viewer = services?.auth.currentUser;
    const current = () => !services || services.auth.currentUser === viewer;
    await provider.ensureAppCheckReady();
    if (!current()) throw new Error("account_changed");
    const response = await httpsCallable<Request, Response>(provider.functions, name)(request);
    if (!current()) throw new Error("account_changed");
    return response.data;
  }
  const getClubMeetingSourceDraft: GetClubMeetingSourceDraft = (request) =>
    call("getClubMeetingSourceDraft", request);
const createClubMeetingFromSource = (request: CreateMeetingFromSourceRequest) => {
  if (!services) throw new Error("meeting_source_services_required");
  return saveFromSource(request, services);
};
const createClubMeeting = (
  groupId: string,
  meeting: ClubMeeting,
  requestId: string,
) =>
  call<
    {
      groupId: string;
      meeting: ReturnType<typeof clubMeetingAuthoring>;
      requestId: string;
    },
    { eventId: string }
  >("createClubMeeting", {
    groupId,
    meeting: clubMeetingAuthoring(meeting),
    requestId,
  });
const updateClubMeeting = (
  eventId: string,
  meeting: ClubMeeting,
  expectedRevision: number,
  external = false,
) =>
  call<
    {
      eventId: string;
      meeting: ReturnType<typeof clubMeetingAuthoring>;
      expectedRevision: number;
    },
    { revision: number }
  >("updateClubMeeting", {
    eventId,
    meeting: clubMeetingAuthoring(meeting, external),
    expectedRevision,
  });
const getClubMeetingSnapshot = (eventId: string, noticeCursor?: string) =>
  call<{ eventId: string; noticeCursor?: string }, ClubMeetingSnapshot>("getClubMeetingSnapshot", {
    eventId,
    ...(noticeCursor ? { noticeCursor } : {}),
  });
const getClubMeetingRecap = (eventId: string) =>
  call<{ eventId: string }, ClubMeetingRecap>("getClubMeetingRecap", { eventId });
/** `upcoming` 은 서버가 표시할 예정 모임만 골라 주는 조회다. 커서는 그 조회 전용이다. */
const listClubMeetings = (groupId: string, cursor?: string, upcoming?: boolean) =>
  call<
    { groupId: string; cursor?: string; upcoming?: true },
    { meetings: ClubMeetingListItem[]; nextCursor: string | null }
  >("listClubMeetings", { groupId, ...(upcoming ? { upcoming: true as const } : {}), ...(cursor ? { cursor } : {}) }).then(
    (result) => {
      if (!Array.isArray(result?.meetings))
        throw new Error("Invalid club meeting list");
      return result;
    },
  );
const setClubMeetingRecruitment = (
  eventId: string,
  selection: "open" | "waitlist" | "closed" | RecruitmentTransition,
): Promise<RecruitmentResult | undefined> => {
  if (typeof selection === "string") {
    return call("setClubMeetingRecruitment", { eventId, mode: selection }).then(() => undefined);
  }
  return call<{ eventId: string } & RecruitmentTransition, RecruitmentResult>(
    "setClubMeetingRecruitment",
    { eventId, ...selection },
  ).then(result => {
    const paused = selection.action === "pause-replacements";
    if (result?.recruitment !== (selection.action === "reopen-recruitment" ? "open" : "closed") ||
        result.replacementPaused !== paused || !isMeetingRevision(result.revision) ||
        !Number.isSafeInteger(result.offeredCount) || result.offeredCount < 0 ||
        typeof result.changed !== "boolean" ||
        result.revision !== selection.expectedRevision + Number(result.changed)) {
      throw new Error("Invalid recruitment transition response");
    }
    return result;
  });
};
const cancelClubMeeting = (eventId: string, reason: string, expectedVersion?: number) =>
  call("cancelClubMeeting", { eventId, reason, ...(expectedVersion === undefined ? {} : { expectedVersion }) });
const getClubMeetingDecision = (eventId: string) =>
  call<{ eventId: string }, DepartureDecision>("getClubMeetingDecision", { eventId });
const setClubMeetingDelegate = (request: DepartureRequest) =>
  call<DepartureRequest, DepartureReceipt>("setClubMeetingDelegate", request);
const decideClubMeetingDeparture = (request: DepartureRequest) =>
  call<DepartureRequest, DepartureReceipt>("decideClubMeetingDeparture", request);
const listMyDelegatedClubMeetings = (cursor?: DelegatedMeetingCursor) =>
  call<{ cursor?: DelegatedMeetingCursor }, DelegatedMeetingPage>("listMyDelegatedClubMeetings", cursor ? { cursor } : {});
const clubMeetingAttendance = (
  eventId: string,
  action: MeetingAttendanceAction,
  travel?: { joinId?: string; outbound?: string; inbound?: string },
) => call("clubMeetingAttendance", { eventId, action, ...travel });
const publishClubMeetingNotice = (
  eventId: string,
  title: string,
  body: string,
) => call("publishClubMeetingNotice", { eventId, title, body });
const confirmClubMeetingNotice = (eventId: string, noticeId: string) =>
  call("confirmClubMeetingNotice", { eventId, noticeId });

/** 조편성은 최신 참석 명단과 revision을 서버에서 검증한 뒤 저장한다. */
const saveClubMeetingTeams = (request: {
  eventId: string;
  expectedRevision: number;
  teams: MeetingTeam[];
}) =>
  call<typeof request, { revision: number }>(
    "saveClubMeetingTeams",
    JSON.parse(JSON.stringify(request)) as typeof request,
  );

/** 호스트 권한과 최신 revision은 서버가 확인한다. 개인 주행 시작/종료를 대신하지 않는다. */
const finishClubMeeting = (eventId: string, expectedRevision: number) =>
  call<{eventId: string; expectedRevision: number}, {success: true}>("finishClubMeeting", {eventId, expectedRevision});

const getClubMeetingDiscord = (eventId: string) => call<{eventId: string}, MeetingDiscordView>("getClubMeetingDiscord", {eventId});
const openClubMeetingDiscord = (eventId: string) => call<{eventId: string}, MeetingDiscordView>("openClubMeetingDiscord", {eventId});
const closeClubMeetingDiscord = (eventId: string) => call<{eventId: string}, MeetingDiscordView>("closeClubMeetingDiscord", {eventId});
return { getClubMeetingDecision, setClubMeetingDelegate, decideClubMeetingDeparture, listMyDelegatedClubMeetings, getClubMeetingSourceDraft, createClubMeetingFromSource, getClubMeetingDiscord, openClubMeetingDiscord, closeClubMeetingDiscord, createClubMeeting, updateClubMeeting, getClubMeetingSnapshot, getClubMeetingRecap, listClubMeetings, setClubMeetingRecruitment, cancelClubMeeting, clubMeetingAttendance, publishClubMeetingNotice, confirmClubMeetingNotice, saveClubMeetingTeams, finishClubMeeting };
}

// Resolve live default bindings when a request starts, after Firebase initialization.
export const { createClubMeeting, updateClubMeeting, getClubMeetingSnapshot, listClubMeetings, setClubMeetingRecruitment, cancelClubMeeting, clubMeetingAttendance, publishClubMeetingNotice, confirmClubMeetingNotice, saveClubMeetingTeams, finishClubMeeting } = createClubMeetingsApi();
