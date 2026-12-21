import type { DepartureAction, DepartureDecision, DepartureRequest } from "../../src/services/clubMeetingDecision";
import { useReducer } from "react";
import type { RecruitmentTransition } from "../../src/services/clubMeetings";
import { newClubMeeting } from "../../src/features/club-preparation/meetingCopy";
import type { ClubCafeSchedule } from "../../shared/clubCafeSchedule";
import type { CreateMeetingFromSourceRequest, MeetingSourceResponse } from "../../src/services/clubMeetingSource";
import { sourceApplyResult, sourceComparison, type SourceApplyRequest, type SourceReviewTarget } from "../../src/services/clubMeetingSourceReview";
import type { Meeting, Registration } from "../../src/features/club-preparation/domain";
// Synthetic data for the production club entry/list/form. No production reads or writes.
const params = new URLSearchParams(location.search);
export const english = params.get("lang") === "en";
export const role = params.get("role") === "leader" ? "leader" : "member";
export const group = {
  id: params.has("lara") ? "club-lara" : "fixture", creatorId: "fixture-host", memberCount: 5, sports: ["bike"],
  name: params.has("long") ? (english ? "Weekend Riverside Riders and Friends Cycling Club" : "주말마다 한강을 함께 달리는 라이더와 친구들의 클럽") : (english ? "Weekend riders" : "주말 라이더스"),
  description: (english ? "A welcoming club for riding together. " : "함께 모여 즐겁게 달리는 클럽입니다. ").repeat(20),
};
export const user = { uid: role === "leader" ? "fixture-host" : "fixture-member", isAnonymous: false, displayName: "Fixture rider" };
// 미리보기의 코스 지도(RouteMap)가 로그인 변화를 구독한다 — 가짜 auth 도 구독 해제 함수를 돌려줘야 화면이 죽지 않는다.
export const services = { auth: { currentUser: user, onIdTokenChanged: () => () => {} }, firestore: {}, functions: {}, scope: "web", ensureAppCheckReady: async () => {}, ensurePublicProfileAppCheckReady: async () => {} };
export const useAuth = () => ({ user, loading: false, signIn: async () => {} });
export const useGroup = () => ({ group, loading: false, error: null, retry: () => {} });
export const useGroupMemberRole = () => ({ role, loading: false, error: null, retry: () => {} });
export const usePendingGroupRequestIds = () => new Set<string>();
export const useGroupMembers = () => ({ members: params.has("decision")
  ? [{ id: "fixture-member", status: "active", profile: { nickname: "대리 라이더" } }] : [], loading: false, error: null, retry: () => {} });
const course = {
  name: "강변 한 바퀴", distance: 15000,
  trackPoints: Array.from({ length: 1000 }, (_, i) => ({ lat: 37 + i / 10000, lon: 127 + i / 10000, alt: 50 + 20 * Math.sin(i / 100) })),
  waypoints: [{ name: "입구", type: "START", latitude: 37, longitude: 127, distanceFromStartMeters: 0 }],
};
export const listPublicCourses = async () => ({ rows: [{ id: "river", data: course }], nextCursor: null });
export const loadCourseSource = async () => course;
export const doc = () => ({});
export const onSnapshot = () => () => {};
const past: Meeting = {
  ...newClubMeeting(), id: "past", venue: "outdoor", date: "2030-10-01", time: "06:45",
  title: "지난 강변 모임", place: "강변공원", capacity: 25,
};
const departureRider = (memberId: string, order: number, joinId?: string): Registration => ({
  memberId, order, joinId, status: "joined", payment: "unpaid", refundDue: 0, refunded: 0,
  outbound: "", inbound: "",
});
const joinedRiders = [user.uid, ...Array.from({ length: 9 }, (_, index) => `rider-${index}`)];
const departure: Meeting = {
  ...past, id: "departure", title: "주말 강변 라이딩", date: "2030-10-26",
  time: "08:00", place: "강변공원 광장", capacity: 12,
  description: "함께 여유롭게 달리는 라이딩입니다. ".repeat(20),
  status: params.has("cancelled") ? "cancelled" : "open",
  joins: [
    { id: "main", time: "08:00", place: "강변공원 광장" },
    { id: "bridge", time: "08:30", place: "방아교" },
  ],
  ...(params.has("converted") ? {
    courseSource: params.has("mapped-course")
      ? { kind: "builtin", id: "builtin_hangang", name: "한강 자전거길" }
      : { kind: "gpx", name: "Outdoor fixture GPX" },
  } : {}),
  registrations: [
    ...joinedRiders.map((id, index) => departureRider(id, index + 1, index === 0 ? "bridge" : index === 9 ? undefined : "main")),
    { ...departureRider("offered", 11), status: "offered", offerUntil: Date.parse("2030-10-20T09:01:00+09:00") },
  ],
  teams: [0, 1, 2].map(index => ({
    id: `team-${index}`, name: `${index + 1}조`,
    leaderId: joinedRiders[index * 3],
    memberIds: joinedRiders.slice(index * 3, index * 3 + 3),
  })),
  notices: [{ id: "departure-notice", title: params.has("cancelled") ? "우천으로 전체 취소" : "출발 안내",
    body: "모임 공지를 확인해 주세요.", targets: [user.uid], confirmed: [], at: 1 }],
};
const decisionScenario = params.has("decision");
const departureStarts = Date.parse("2030-10-26T08:00:00+09:00");
const decisionStorage = "fixture.departure.decision";
type DecisionState = Omit<DepartureDecision, "allowedActions" | "needsRecheck">;
const readDecision = (): DecisionState => JSON.parse(localStorage.getItem(decisionStorage) ?? "null")
  ?? { version: 0, decision: "undecided", nextDecisionAtMs: null, delegate: null };
function decisionView(includeDelegate: boolean): DepartureDecision {
  const { delegate, ...state } = readDecision();
  const allowedActions: DepartureAction[] = [];
  if (state.decision !== "cancelled") {
    if (role === "leader" || delegate?.uid === user.uid) {
      allowedActions.push("proceed", "pending");
      if (state.decision === "pending") allowedActions.push("rescheduleDecision");
      if (role === "leader" || delegate?.allowCancel) allowedActions.push("cancel");
    }
    if (role === "leader") allowedActions.push("set", "clear");
  }
  return { ...state, allowedActions, needsRecheck: false, ...(includeDelegate && role === "leader" ? { delegate } : {}) };
}
async function changeDecision(request: DepartureRequest) {
  const state = readDecision();
  if (state.version !== request.expectedVersion) throw Object.assign(new Error("Fixture conflict"), { code: "functions/aborted" });
  if (!decisionView(false).allowedActions.includes(request.action)) throw new Error("Unexpected action");
  switch (request.action) {
    case "set": state.delegate = { uid: request.delegateUid, expiresAtMs: departureStarts, allowCancel: request.allowCancel }; break;
    case "clear": state.delegate = null; break;
    case "proceed": state.decision = "proceed"; state.nextDecisionAtMs = null; break;
    case "pending":
    case "rescheduleDecision": state.decision = "pending"; state.nextDecisionAtMs = request.nextDecisionAtMs; break;
    case "cancel":
      state.decision = "cancelled"; state.delegate = null; state.nextDecisionAtMs = null;
      localStorage.setItem("fixture.departure.reason", request.reason);
      break;
  }
  state.version++;
  localStorage.setItem(decisionStorage, JSON.stringify(state));
  return { eventId: request.eventId, version: state.version };
}
const cancellationOutcome = params.get("lost-cancellation-response");
let failCancellationRead = false;
let pendingCancellationReason: string | undefined;
const replacementScenario = params.has("replacement");
let departureRevision = 1;
if (replacementScenario) {
  departure.recruitment = "open";
  departure.replacementPaused = false;
  departure.capacity = 10;
  departure.registrations.splice(10, 1, ...Array.from({ length: 7 }, (_, index): Registration => ({
    ...departureRider(`wait-${index}`, index + 11), status: "waiting",
  })));
  departure.registrations[9]!.status = "cancelled";
  departure.registrations[10]!.status = "offered";
  departure.registrations[10]!.offerUntil = Date.now() + 30 * 60_000;
}
let created: Meeting | undefined;
let failNextCreation = params.has("fail-first-create");
let rejectNextCreation = params.has("reject-first-create");
const tour08 = params.has("tour08");
export const tour08Url = "https://www.tour08.co.kr/home/goods_view/index.asp?ts=goods_day&strApart=E&strBpart=1&strCpart=1&goodsNum=6654";
const tour08Date = params.has("historical") ? "2026-12-27" : "2099-12-27";
const tour08Title = "백두대간 환상선 자전거투어";
const sourceMeetingId = tour08 ? "tour08-created" : "lara-created";
const sourceReceiptKey = tour08 ? "fixture.tour08.created" : "fixture.lara.created";
const sourceProjection = () => ({
  registrationMode: "external" as const,
  canUseInternalRegistration: false,
  sourceKey: tour08 ? "tour08:6654:265727" : `lara:30162577:${articleId}`,
  source: tour08 ? { url: tour08Url, selNum: "265727" } : { url: articleUrl },
  externalRegistration: { status: tour08 ? "closed" as const : "open" as const, checkedAt: new Date().toISOString(), capacity: null, participantCount: null },
});
const api = {
  getClubMeetingDecision: async () => decisionView(true),
  decideClubMeetingDeparture: changeDecision,
  setClubMeetingDelegate: changeDecision,
  listMyDelegatedClubMeetings: async () => ({
    meetings: decisionScenario && readDecision().delegate?.uid === user.uid
      ? [{ eventId: departure.id, title: departure.title, expiresAtMs: departureStarts }] : [],
    nextCursor: null,
  }),
  createClubMeetingFromSource: async (request: CreateMeetingFromSourceRequest) => {
    const previous = localStorage.getItem(sourceReceiptKey);
    if (request.groupId !== group.id || request.sourceKey !== sourceProjection().sourceKey ||
        request.url !== (tour08 ? tour08Url : articleUrl) || (tour08 && request.selNum !== "265727") || !request.requestId || request.registrationMode !== "external" ||
        "capacity" in request.meeting || !("date" in request.meeting) || request.meeting.date !== request.selectedDate)
      throw new Error("Unexpected source request");
    const calls = Number(localStorage.getItem("fixture.lara.calls") ?? "0");
    localStorage.setItem("fixture.lara.calls", String(calls + 1));
    if (tour08 && params.has("reject-first-source-save") && calls === 0) throw Object.assign(new Error("Verify the latest source"), {
      code: "functions/failed-precondition", details: { reason: "SOURCE_REFRESH_REQUIRED" },
    });
    if (params.has("denied-before-save")) throw Object.assign(new Error("Membership ended"), { code: "functions/permission-denied" });
    if (params.has("cancel-before-save")) throw Object.assign(new Error("Cancelled source"), {
      code: "functions/failed-precondition", details: { reason: "SOURCE_SCHEDULE_CANCELLED" },
    });
    if (previous && previous !== JSON.stringify(request)) throw new Error("Retry must keep the same request");
    localStorage.setItem(sourceReceiptKey, JSON.stringify(request));
    if (!previous && params.has("lose-source-response")) throw Object.assign(new Error("Lost response"), { code: "functions/deadline-exceeded" });
    return previous ? { result: "existing", eventId: sourceMeetingId, status: "OPEN" } :
      { result: "created", eventId: sourceMeetingId };
  },
  listClubMeetings: async () => ({ meetings: localStorage.getItem(sourceReceiptKey) && (params.has("lara") || tour08) ? [{
    ...fixtureSnapshot(sourceMeetingId), participantCount: null, waitingCount: null,
  }] : params.has("past") ? [{
    eventId: past.id, meeting: past, rideStatus: "FINISHED", participantCount: 0, waitingCount: 0, isHost: true,
  }] : [], nextCursor: null }),
  getClubMeetingRecap: async () => ({ state: "ready", publicRiders: [], nameOnlyRiders: [] }),
  getClubMeetingDiscord: async () => ({ available: false }),
  getClubMeetingSnapshot: async (id: string) => {
    const data = fixtureSnapshot(id);
    if (!data) throw new Error("Fixture meeting unavailable");
    return data;
  },
  cancelClubMeeting: async (eventId: string, reason: string) => {
    if (!cancellationOutcome || eventId !== departure.id || role !== "leader") throw new Error("Unexpected cancellation");
    failCancellationRead = true;
    if (cancellationOutcome === "cancelled") pendingCancellationReason = reason;
    throw Object.assign(new Error("Lost cancellation response"), { code: "functions/deadline-exceeded" });
  },
  setClubMeetingRecruitment: async (eventId: string, selection: NonNullable<Meeting["recruitment"]> | RecruitmentTransition) => {
    if (!replacementScenario || eventId !== departure.id) throw new Error("Unexpected recruitment change");
    if (typeof selection === "string") {
      departure.recruitment = selection;
      departureRevision++;
      return;
    }
    if (selection.expectedRevision !== departureRevision) throw Object.assign(new Error("Stale version"), { code: "aborted" });
    departure.recruitment = selection.action === "reopen-recruitment" ? "open" : "closed";
    departure.replacementPaused = selection.action === "pause-replacements";
    const waiting = departure.registrations.filter(person => person.status === "waiting");
    const occupied = departure.registrations.filter(person => person.status === "joined" || person.status === "offered").length;
    const offered = departure.replacementPaused ? [] : waiting.slice(0, (departure.capacity ?? 0) - occupied);
    offered.forEach(person => {
      person.status = "offered";
      person.offerUntil = Date.now() + 30 * 60_000;
    });
    const accepted = offered[0];
    if (accepted) accepted.status = "joined"; // Another rider accepts before the next fixture read.
    return { recruitment: departure.recruitment, replacementPaused: departure.replacementPaused,
      revision: ++departureRevision, offeredCount: offered.length, changed: true };
  },
  updateClubMeeting: async (eventId: string, meeting: Meeting, expectedRevision: number) => {
    if (!replacementScenario || eventId !== departure.id || expectedRevision !== departureRevision) throw new Error("Unexpected edit");
    if (params.has("delay-capacity-read")) sessionStorage.setItem("fixture.capacity.saved", String(meeting.capacity));
    departure.capacity = meeting.capacity;
    return { revision: ++departureRevision };
  },
  createClubMeeting: async (groupId: string, meeting: Meeting, requestId?: string) => {
    if (params.has("converted") && groupId === group.id) {
      if (!requestId || meeting.venue !== "indoor" || meeting.registrations.length || meeting.notices.length ||
        meeting.teams || meeting.joins.length !== 1 || meeting.joins[0].place !== meeting.place ||
        meeting.place === departure.place || meeting.weather || meeting.parking) throw new Error("Outdoor data in indoor creation");
      if (rejectNextCreation) {
        rejectNextCreation = false;
        throw Object.assign(new Error("미래의 출발 시각을 선택해주세요."), { code: "functions/invalid-argument" });
      }
      const key = "fixture.indoor.created";
      const previous = localStorage.getItem(key);
      if (previous && previous !== JSON.stringify({ requestId, meeting })) throw new Error("Duplicate or different indoor creation");
      localStorage.setItem(key, JSON.stringify({ requestId, meeting }));
      created = { ...meeting, hostId: user.uid, id: "created" };
      if (!previous && params.has("fail-first-create")) throw new Error("Fixture lost response after creation");
      return { eventId: created.id };
    }
    if (groupId !== group.id || created) throw new Error("unexpected creation");
    if (failNextCreation) {
      failNextCreation = false;
      throw new Error("Fixture network failure");
    }
    created = { ...meeting, hostId: user.uid, id: "created" };
    return { eventId: created.id };
  },
};
export const useClubMeetingsApi = () => api;
export const getVisibleEventPage = async () => ({ docs: [], nextCursor: null });
function fixtureSnapshot(id?: string) {
  const finished = id === past.id && params.has("past");
  const showingDeparture = id === departure.id && params.has("departure");
  const sourceReceipt = id === sourceMeetingId && localStorage.getItem(sourceReceiptKey);
  const stored = params.has("converted") && id === "created" && localStorage.getItem("fixture.indoor.created");
  const meeting = sourceReceipt ? {
    ...newClubMeeting(), ...JSON.parse(sourceReceipt).meeting as Meeting, id: sourceMeetingId, hostId: user.uid,
    capacity: null, status: params.has("cancelled-detail") ? "cancelled" : "open",
  } as Meeting : showingDeparture ? departure : finished ? past : created?.id === id ? created : stored
    ? { ...JSON.parse(stored).meeting as Meeting, id: "created", hostId: "fixture-member" } : undefined;
  if (showingDeparture && decisionScenario && readDecision().decision === "cancelled") {
    departure.status = "cancelled";
    departure.notices = [{ id: "fixture-cancel", title: "모임 취소", body: localStorage.getItem("fixture.departure.reason") ?? "", targets: [user.uid], confirmed: [], at: Date.now() }];
  }
  return meeting ? {
      ...(sourceReceipt ? sourceProjection() : {}),
      ...(showingDeparture && params.has("source-review") ? {
        sourceKey: `lara:30162577:${articleId}`, canManageSource: role === "leader" && !params.has("finished"),
      } : {}),
      ...(showingDeparture && params.has("converted") ? {
        registrationMode: "external" as const,
        canManageSource: false,
        canUseInternalRegistration: false,
        ...(params.get("converted") === "lara"
          ? { sourceKey: `lara:30162577:${articleId}`, source: { url: articleUrl } }
          : { sourceKey: "tour08:6654:265727", source: { url: tour08Url, selNum: "265727" } }),
      } : {}),
      eventId: id, groupId: group.id, meeting: structuredClone(meeting), revision: showingDeparture ? departureRevision : 1, isHost: !showingDeparture || role === "leader",
      rideStatus: meeting.status === "cancelled" ? "CANCELLED" : (finished || (showingDeparture && params.has("finished"))) ? "FINISHED" : "OPEN",
      noticeNextCursor: showingDeparture && role === "leader" ? "older" : undefined,
      ...(showingDeparture && decisionScenario ? { departureDecision: decisionView(false) } : {}),
      members: [
        { id: user.uid, name: user.displayName },
        ...(showingDeparture ? [{ id: "offered", name: "제안받은 회원" }] : []),
      ],
    } : null;
}
export function useClubMeeting(id?: string) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  return {
    data: fixtureSnapshot(id), loading: false, error: null,
    reload: async () => {
      if (params.has("delay-capacity-read") && departure.capacity === 10 &&
          !sessionStorage.getItem("fixture.capacity.read")) {
        await new Promise<void>(resolve => {
          window.addEventListener("fixture:release-capacity-read", () => resolve(), { once: true });
          sessionStorage.setItem("fixture.capacity.read", "pending");
        });
        if (params.has("concurrent-capacity-edit")) {
          departure.capacity = 12;
          departureRevision++;
        }
      }
      if (failCancellationRead) {
        failCancellationRead = false;
        throw new Error("Fixture snapshot unavailable");
      }
      if (pendingCancellationReason !== undefined) {
        departure.status = "cancelled";
        departure.notices = [{
          id: "fixture-cancel", title: "모임 취소", body: pendingCancellationReason, targets: [user.uid], confirmed: [], at: Date.now(),
        }];
        pendingCancellationReason = undefined;
      }
      if (replacementScenario || decisionScenario || cancellationOutcome || params.has("source-review")) refresh();
      return fixtureSnapshot(id) ?? undefined;
    },
    refreshCurrentPage: refresh,
    loadOlderNotices: async () => {},
  };
}

const articleId = "31371";
const cafeUrl = "https://cafe.naver.com/clublara";
const articleUrl = `${cafeUrl}/${articleId}`;
const title = "강변 투어";
const dates = ["2030-10-25", "2030-10-26"];
export const getClubCafeSchedule = async (): Promise<ClubCafeSchedule> => ({
  source: "naver-cafe", cafeUrl, syncedAt: Date.now(), undatedCount: 0, truncated: false,
  entries: [{
    id: articleId, title, dates, boardId: 10, boardName: "투어", author: "Fixture author", commentCount: 24,
    url: params.has("modern") ? `https://cafe.naver.com/f-e/cafes/30162577/articles/${articleId}?menuid=47` : articleUrl,
    closed: true, cancelled: params.has("cancelled"),
  }],
});
export const getClubMeetingSourceDraft = async ({ groupId, url, selNum }: { groupId: string; url: string; selNum?: string }): Promise<MeetingSourceResponse> => {
  if (tour08 && groupId === group.id && url === tour08Url) {
    const source = { kind: "tour08", goodsNum: "6654", url } as const;
    const checkedAt = new Date().toISOString();
    if (!selNum) return { result: "selection_required", source, checkedAt, title: tour08Title,
      departures: [
        { selNum: "265726", date: tour08Date.replace(/27$/, "26"), reservationStatus: "open" },
        { selNum: "265727", date: tour08Date, reservationStatus: "closed" },
      ] };
    if (selNum !== "265727") throw new Error("Unexpected departure");
    if (localStorage.getItem(sourceReceiptKey)) return { result: "existing", eventId: sourceMeetingId, status: "OPEN" };
    return { result: "draft", source: { ...source, selNum }, freshness: "fresh", warnings: [],
      snapshot: { schemaVersion: 1, checkedAt, fields: {
        title: tour08Title, dates: [tour08Date], reservationStatus: "closed", courseSummary: "22 km · 170 m",
      } } };
  }
  if (groupId !== "club-lara" || url !== articleUrl) throw new Error("Wrong article lookup");
  return {
    result: "draft", source: { kind: "lara", cafeId: "30162577", articleId, url },
    snapshot: { schemaVersion: 1, checkedAt: new Date().toISOString(), fields: {
      title, dates, reservationStatus: "closed", ...(params.has("cancelled") ? { scheduleStatus: "cancellation_reported" } : {}),
    } },
    freshness: "fresh", warnings: ["LIST_ONLY"],
  };
};

async function sourceReviewFixture(operation: "compare" | "apply", request: SourceReviewTarget) {
  const response = await fetch(`/e2e/source-review/${operation}`, {
    method: "POST", body: JSON.stringify(request),
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error("Source review fixture error"), payload);
  return payload;
}

export async function compareClubMeetingSource(request: SourceReviewTarget) {
  return sourceComparison.parse(await sourceReviewFixture("compare", request));
}

export async function applyClubMeetingSource(request: SourceApplyRequest) {
  const result = sourceApplyResult.parse(await sourceReviewFixture("apply", request));
  departureRevision = result.revision;
  for (const change of result.changes) {
    if (change.field === "meetingPlace") departure.place = change.after;
  }
  return result;
}
