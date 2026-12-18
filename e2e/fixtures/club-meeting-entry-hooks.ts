import type { Meeting } from "../../src/features/club-preparation/domain";
// Synthetic data for the production club entry/list/form. No production reads or writes.
const params = new URLSearchParams(location.search);
export const english = params.get("lang") === "en";
export const role = params.get("role") === "leader" ? "leader" : "member";
export const group = {
  id: "fixture", creatorId: "fixture-host", memberCount: 5, sports: ["bike"],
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
export const useGroupMembers = () => ({ members: [], loading: false, error: null, retry: () => {} });
const course = {
  name: "강변 한 바퀴", distance: 15000,
  trackPoints: Array.from({ length: 1000 }, (_, i) => ({ lat: 37 + i / 10000, lon: 127 + i / 10000, alt: 50 + 20 * Math.sin(i / 100) })),
  waypoints: [{ name: "입구", type: "START", latitude: 37, longitude: 127, distanceFromStartMeters: 0 }],
};
export const listPublicCourses = async () => ({ rows: [{ id: "river", data: course }], nextCursor: null });
export const loadCourseSource = async () => course;
export const doc = () => ({});
export const onSnapshot = () => () => {};
let created: Meeting | undefined;
let failNextCreation = params.has("fail-first-create");
const api = {
  listClubMeetings: async () => ({ meetings: [], nextCursor: null }),
  getClubMeetingDiscord: async () => ({ available: false }),
  createClubMeeting: async (groupId: string, meeting: Meeting) => {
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
export const useClubMeeting = (id?: string) => ({
  data: id && created?.id === id
    ? { eventId: id, groupId: group.id, meeting: created, revision: 1, isHost: true, members: [{ id: user.uid, name: user.displayName }] } : null,
  loading: false, error: null, reload: async () => {}, loadOlderNotices: async () => {},
});
