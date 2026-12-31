import { ThemeProvider } from "../contexts/ThemeContext";
import { OriderThemeProvider } from "../theme";
import type { ClubMeetingListItem } from "../services/clubMeetings";
import type { Meeting } from "../features/club-preparation/domain";
import { newClubMeeting } from "../features/club-preparation/meetingCopy";
import { readDraft } from "../features/club-preparation/meetingDrafts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import { auth, firestore, functions, initFirebase } from "../services/firebase";
import { setDocData, setCallableImplementation, simulateLogin } from "../__tests__/mocks/firebase";
import { logClientError } from "../services/errorLogger";
import { clearDepartedMeetingInvite, stashMeetingInvite } from "../features/group/meetingInviteEntry";
import { resetRuntimeConfigForTests } from "../services/runtimeConfig";
import type { EmbeddedBridge, HostBridgeEnvelope } from "./bridge";
import EmbeddedBootstrapRoot from "./EmbeddedBootstrapRoot";
// 표면과 이 흐름이 lazy 로 여는 실제 페이지를 수집 단계에서 미리 변환해 둔다. 게이트 부하에서는 첫 테스트가 세 페이지의
// 변환·로드를 차례로 기다리다 제한 시간을 넘겼다. lazy()·Suspense 경로는 그대로 타고, 캐시된 모듈로 풀린다.
import "./surfaces/ClubDetailSurface";
import "../pages/group/ClubHomePage";
import "../pages/group/ClubMeetingPage";
import "../pages/group/GroupDashboardPage";

const isolated = vi.hoisted(() => ({
  auth: { currentUser: null as { uid: string; getIdToken?: () => Promise<string> } | null, authStateReady: vi.fn().mockResolvedValue(undefined) },
  firestore: { instance: "embedded-only" }, functions: { app: { name: "embedded-only", options: { projectId: "example-test" } } },
  ordinaryInit: vi.fn(),
}));
const catalogCalls = vi.hoisted(() => ({ page: vi.fn(), course: vi.fn() }));
// Keep shared SDK network fakes, but remove the ordinary app that otherwise hides missing injection.
vi.mock("../services/firebase", async importOriginal => ({
  ...await importOriginal<object>(), auth: undefined, firestore: undefined, functions: undefined,
  initFirebase: isolated.ordinaryInit,
}));
vi.mock("./embeddedFirebase", () => ({
  initEmbeddedFirebase: () => ({ app: {}, auth: isolated.auth, firestore: isolated.firestore, functions: isolated.functions }),
  ensureEmbeddedAppCheckReady: vi.fn().mockResolvedValue(undefined), getEmbeddedAppCheckToken: vi.fn().mockResolvedValue("embedded-token"),
  embeddedAccountReady: () => true, embeddedAuthPersistsSession: () => false,
  embeddedFirestoreOwnerUid: () => null, getEmbeddedFirestore: () => isolated.firestore,
  isolateEmbeddedAccount: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/errorLogger", async importOriginal => ({
  ...await importOriginal<object>(), logClientError: vi.fn(),
}));
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: vi.fn().mockResolvedValue(undefined) }));


vi.mock("../features/club-preparation/courseCatalog", async importOriginal => {
  const catalog = await importOriginal<typeof import("../features/club-preparation/courseCatalog")>();
  const course = catalog.parseSavedCourse("ridge", {
    name: "테스트 능선", distance: 1400,
    trackPoints: [{ lat: 37, lon: 127, alt: 10 }, { lat: 37.01, lon: 127.01, alt: 30 }],
    waypoints: [{ name: "입구", type: "START", latitude: 37, longitude: 127, distanceFromStartMeters: 0 }],
  })!;
  catalogCalls.page.mockResolvedValue({ items: [course], hasMore: false, cursor: null });
  catalogCalls.course.mockResolvedValue(course);
  return { ...catalog, loadCourseCatalogPage: catalogCalls.page, loadSavedCourse: catalogCalls.course };
});

// 호출 기록은 테스트 사이에 남기지 않는다. 구현(mockResolvedValue 등)은 유지된다.
beforeEach(() => { vi.clearAllMocks(); });

async function openClub({ meetings = [], dedicated = false, startPath }: {
  meetings?: ClubMeetingListItem[]; dedicated?: boolean; startPath?: string;
} = {}) {
  simulateLogin({ uid: "owner-1" });
  isolated.auth.currentUser = { uid: "owner-1" };
  setDocData("groups/club-lara", { name: "One coherent club", creatorId: "another-host", memberCount: 3, description: "Club introduction", sports: ["bike"], visibility: "public" });
  setDocData("groups/club-lara/members/owner-1", { role: "member", status: "active" });
  setCallableImplementation("listVisibleEventEnvelopes", () => ({ data: { rows: [], nextCursor: null } }));
  setCallableImplementation("listClubMeetings", () => ({ data: { meetings, nextCursor: null } }));
  setCallableImplementation("getClubCafeSchedule", () => ({ data: { schedule: { source: "naver-cafe", cafeUrl: "https://cafe.naver.com/clublara", syncedAt: Date.now(), undatedCount: 0, truncated: false, entries: [{ id: "fixture-cafe", title: "Isolated cafe schedule", dates: ["2099-11-15"], boardId: 4, boardName: "번개", author: "Fixture author", commentCount: 0, url: "https://cafe.naver.com/clublara/123", closed: false, cancelled: false }] } } }));
  setCallableImplementation("listMyGroupSummaries", () => ({ data: { groups: [] } }));
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const send = vi.fn(), dispose = vi.fn();
  const bridge: EmbeddedBridge = { send, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, dispose };
  const factory = vi.fn(() => bridge);
  const emit = (type: HostBridgeEnvelope["type"], payload: unknown) => act(async () => {
    for (const listener of listeners) listener({ version: 1, type, payload });
  });
  function HistoryAction() {
    const { pathname } = useLocation();
    const action = useNavigationType();
    return <output data-testid="history-action" data-path={pathname}>{action}</output>;
  }
  window.history.replaceState({ idx: 0 }, "", startPath ?? "/ko/embed/clubs/club-lara");
  const view = render(<ThemeProvider><OriderThemeProvider><BrowserRouter><HistoryAction /><Routes>
    {dedicated
      ? <Route path="/:lang/embed/event/:eventId/*" element={<EmbeddedBootstrapRoot bridgeFactory={factory} surfaceKind="event-detail" />} />
      : <Route path="/:lang/embed/clubs/:groupId/*" element={<EmbeddedBootstrapRoot bridgeFactory={factory} surfaceKind="club-detail" />} />}
  </Routes></BrowserRouter></OriderThemeProvider></ThemeProvider>);
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  await emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 });
  await waitFor(() => expect(send).toHaveBeenCalledWith("auth.state", { uid: "owner-1" }, undefined));
  await emit("host.sessionAccepted", { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } });
  return { view, send, factory, emit, dispose };
}

// 앱 전체를 띄워 화면 셋을 오가는 통합 테스트다. 안쪽 대기(최대 10초 + 5초씩 여러 번)의 합이 15초를 넘으므로,
// 게이트 부하에서 개별 대기보다 전체 제한이 먼저 끝나지 않게 이 테스트에만 30초를 준다.
it("opens the real meeting form, pops back to its parent, and replaces the news tab without reopening the session", async () => {
  const { view, send, factory, emit, dispose } = await openClub();
  const create = await screen.findByRole("link", { name: "모임 만들기" });
  await screen.findByText("Isolated cafe schedule");
  expect(screen.getAllByRole("link", { name: "모임 만들기" })).toHaveLength(1);
  expect(screen.getByRole("link", { name: "모임", exact: true })).toHaveAttribute("aria-current", "page");
  fireEvent.click(create);
  // 라우터 전환은 새 화면이 준비될 때까지 이전 화면(POP)을 유지한다 — 게이트 부하에서 무거운 첫 렌더에 여유를 준다.
  await screen.findByRole("heading", { name: "모임 준비하기" }, { timeout: 10000 });
  expect(screen.getByTestId("history-action")).toHaveTextContent("PUSH");
  expect(screen.queryByRole("link", { name: "모임 만들기" })).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "← 모임 목록" })).toHaveAttribute("href", "/ko/embed/clubs/club-lara");
  await emit("host.themeChanged", { mode: "dark" });
  expect(document.documentElement.dataset.theme).toBe("dark");
  fireEvent.click(screen.getByRole("link", { name: "← 모임 목록" }));
  await screen.findByRole("link", { name: "모임 만들기" });
  expect(screen.getByTestId("history-action")).toHaveTextContent("POP");
  expect(window.history.state.idx).toBe(0);
  fireEvent.click(screen.getByRole("link", { name: "소식", exact: true }));
  await screen.findByText("Club introduction");
  expect(screen.getByRole("link", { name: "소식", exact: true })).toHaveAttribute("aria-current", "page");
  expect(screen.getByTestId("history-action")).toHaveTextContent("REPLACE");
  expect(dispose).not.toHaveBeenCalled();
  expect(factory).toHaveBeenCalledTimes(1);
  expect(isolated.auth.currentUser?.uid).toBe("owner-1");
  expect(send.mock.calls.some(([type]) => type === "navigation.openNative" || type === "navigation.openExternal")).toBe(false);
  const factories = vi.mocked(httpsCallable).mock.calls.filter(([, name]) => ["listVisibleEventEnvelopes", "listClubMeetings", "getClubCafeSchedule"].includes(name));
  expect(factories.some(([, name]) => name === "getClubCafeSchedule")).toBe(true);
  expect(factories.length).toBeGreaterThan(0);
  for (const [instance] of factories) expect(instance).toBe(isolated.functions);
  expect(auth).toBeUndefined(); expect(firestore).toBeUndefined(); expect(functions).toBeUndefined();
  expect(initFirebase).not.toHaveBeenCalled();
  view.unmount();
  window.history.replaceState(null, "", "/");
  expect(dispose).toHaveBeenCalledTimes(1);
}, 30000);


describe("embedded meeting creation", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-10-20T09:00:00+09:00"));
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  const base = "/ko/embed/clubs/club-lara/meetings/";
  const draft = "owner-1.club-lara.new.new-new";
  function deferred() {
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    return { ready, release };
  }

  function expectEmbeddedCalls(callable: string) {
    const instances = vi.mocked(httpsCallable).mock.calls.filter(([, name]) => name === callable).map(([instance]) => instance);
    expect(instances.length).toBeGreaterThan(0);
    for (const instance of instances) expect(instance).toBe(isolated.functions);
  }

  async function preview(venue: "indoor" | "outdoor") {
    const { send, factory } = await openClub();
    const eventId = "created-" + venue;
    const title = "테스트 라이딩 " + venue;
    let meeting: Meeting;
    const create = vi.fn(async request => {
      meeting = { ...newClubMeeting(), ...request.meeting, id: eventId, hostId: "owner-1" };
      return { data: { eventId } };
    });
    const read = vi.fn(async request => {
      if (request.eventId !== eventId || create.mock.calls[0]?.[0].groupId !== "club-lara") throw new Error("unknown meeting");
      return { data: { eventId, groupId: "club-lara", meeting, members: [{ id: "owner-1", name: "Host" }], revision: 1, isHost: true } };
    });
    setCallableImplementation("createClubMeeting", create);
    setCallableImplementation("getClubMeetingSnapshot", read);
    fireEvent.click(await screen.findByRole("link", { name: "모임 만들기" }));
    await screen.findByRole("heading", { name: "모임 준비하기" });
    expect(window.location.pathname).toBe(base + "new");
    fireEvent.click(screen.getByRole("radio", { name: venue === "outdoor" ? /실외/ : /실내/ }));
    fireEvent.click(document.getElementById("meeting-date")!);
    const sheet = within(screen.getByRole("dialog"));
    fireEvent.click(sheet.getByRole("button", { name: "10월 25일 (금)" }));
    fireEvent.click(sheet.getByRole("button", { name: "정하기" }));
    fireEvent.change(screen.getByLabelText("모임 이름 (필수)"), { target: { value: title } });
    if (venue === "outdoor") fireEvent.change(screen.getByLabelText("집결 장소 (필수)"), { target: { value: "광장" } });
    fireEvent.click((await screen.findAllByRole("button", { name: "이 코스 가져오기" }))[0]!);
    await waitFor(() => expect(screen.getAllByRole("status").some(node => node.textContent?.includes(venue === "outdoor" ? "테스트 능선" : "앱 실내 코스"))).toBe(true));
    const embedded = expect.objectContaining({ functions: isolated.functions, firestore: isolated.firestore });
    if (venue === "outdoor") {
      expect(catalogCalls.page).toHaveBeenCalledWith(null, embedded);
      expect(catalogCalls.course).toHaveBeenCalledWith("ridge", embedded);
    } else {
      // 실내는 저장 코스를 조회하지 않고 앱 실내 코스를 쓴다. 여기서는 서버 목록을 못 받아 내장 목록으로 대신한다.
      expect(catalogCalls.course).not.toHaveBeenCalled();
    }
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    fireEvent.click(screen.getByRole("checkbox"));
    const publish = screen.getByRole("button", { name: "모집 시작" });
    return { send, factory, publish, create, read, eventId, title };
  }

  it.each(["outdoor", "indoor"] as const)("publishes an %s ride once and opens the returned meeting", async venue => {
    const { send, factory, publish, create, read, eventId } = await preview(venue);
    const response = deferred();
    const save = create.getMockImplementation()!;
    create.mockImplementationOnce(async request => { await response.ready; return save(request); });
    const atOpen: Array<{ action: string | null; formVisible: boolean }> = [];
    send.mockImplementation(type => {
      if (type === "navigation.openNative") atOpen.push({
        action: screen.getByTestId("history-action").textContent,
        formVisible: !!screen.queryByRole("button", { name: "모집 시작" }),
      });
    });
    fireEvent.click(publish);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(publish).toBeDisabled();
    fireEvent.click(publish);
    await act(async () => response.release());
    expect(await screen.findByText("모임을 만들었어요.")).toBeVisible();
    const nativeCall = ["navigation.openNative", { path: `/ko/club/club-lara/meetings/${eventId}` }];
    const openCalls = () => send.mock.calls.filter(([type]) => type === "navigation.openNative");
    await waitFor(() => expect(openCalls()).toEqual([nativeCall]));
    expectEmbeddedCalls("createClubMeeting");
    expect(create.mock.calls[0]![0].meeting).toMatchObject({
      venue, courseSource: venue === "outdoor" ? { kind: "saved-course", id: "ridge" } : { kind: "builtin", id: "builtin_hangang" },
    });
    expect(atOpen).toEqual([{ action: "REPLACE", formVisible: false }]);
    expect(window.location.pathname).toBe(base + "new");
    expect(window.history.state.idx).toBe(1);
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "클럽으로" }));
    await screen.findByRole("link", { name: "모임 만들기" });
    expect(window.history.state.idx).toBe(0);
    window.history.forward();
    fireEvent.click(await screen.findByRole("button", { name: "모임 다시 열기" }));
    expect(openCalls()).toEqual([nativeCall, nativeCall]);
    expect(create).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledTimes(1);
  }, 15000);

  it("reopens a finished meeting inside the event detail and opens only the new meeting natively", async () => {
    const detail = "/ko/embed/event/first/meeting/club-lara/first";
    const source: Meeting = { ...newClubMeeting(), id: "first", title: "지난 라이딩", date: "2030-10-13", venue: "outdoor", place: "광장", hostId: "owner-1" };
    setCallableImplementation("getClubMeetingSnapshot", () => ({ data: {
      eventId: "first", groupId: "club-lara", meeting: source, members: [], revision: 1, isHost: true, rideStatus: "FINISHED",
    } }));
    setCallableImplementation("getClubMeetingRecap", () => ({ data: { state: "pending" } }));
    const create = vi.fn(() => ({ data: { eventId: "next" } }));
    setCallableImplementation("createClubMeeting", create);
    const { send } = await openClub({ dedicated: true, startPath: detail });
    const openNext = () => screen.findByRole("link", { name: "다음 모임 열기" }, { timeout: 10000 });
    fireEvent.click(await openNext());
    fireEvent.click(await screen.findByRole("link", { name: "← 모임 상세" }, { timeout: 10000 }));
    await openNext();
    expect(window.location.pathname).toBe(detail);
    expect(window.history.state.idx).toBe(0);
    fireEvent.click(await openNext());
    await screen.findByRole("button", { name: "모집 시작" }, { timeout: 10000 });
    expect(window.location.pathname + window.location.search).toBe(detail + "/reopen?from=first");
    fireEvent.click(document.getElementById("reopen-date")!);
    const sheet = within(screen.getByRole("dialog"));
    fireEvent.click(sheet.getByRole("button", { name: "10월 25일 (금)" }));
    fireEvent.click(sheet.getByRole("button", { name: "정하기" }));
    fireEvent.click(screen.getByRole("button", { name: "모집 시작" }));
    expect(await screen.findByText("모임을 만들었어요.")).toBeVisible();
    expect(create).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([
      ["navigation.openNative", { path: "/ko/club/club-lara/meetings/next" }],
    ]));
  }, 30000);

  it("reuses the draft and request ID after a failed write and retries a failed bridge send separately", async () => {
    const { send, create, read, publish, title, eventId } = await preview("outdoor");
    create.mockRejectedValueOnce(new Error("offline"));
    let failOpen = true;
    send.mockImplementation(type => {
      if (type === "navigation.openNative" && failOpen) {
        failOpen = false;
        throw new DOMException("bridge unavailable", "InvalidStateError");
      }
    });
    fireEvent.click(publish);
    await screen.findByRole("alert");
    expect(readDraft(draft).meeting?.title).toBe(title);
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    expect(await screen.findByText("모임을 만들었지만 상세 화면을 열지 못했어요.")).toBeVisible();
    expect(create.mock.calls[0]![0].requestId).toBeTruthy();
    expect(create.mock.calls[1]![0]).toEqual(create.mock.calls[0]![0]);
    expect(readDraft(draft).meeting).toBeUndefined();
    expect(publish).not.toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith("ClubMeetingPage.openSavedMeeting", expect.any(Error),
      { code: "InvalidStateError" }, expect.objectContaining({ functions: isolated.functions }));
    fireEvent.click(screen.getByRole("button", { name: "모임 다시 열기" }));
    expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual(
      Array.from({ length: 2 }, () => ["navigation.openNative", { path: `/ko/club/club-lara/meetings/${eventId}` }]),
    );
    expect(read).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
  }, 15000);

  it("retries completion and opening after history rejects replacement without saving again", async () => {
    const { send, create, publish, eventId } = await preview("outdoor");
    const replace = vi.spyOn(window.history, "replaceState").mockImplementationOnce(() => {
      throw new DOMException("history unavailable", "SecurityError");
    });
    try {
      fireEvent.click(publish);
      expect(await screen.findByText("모임을 만들었지만 상세 화면을 열지 못했어요.")).toBeVisible();
    } finally {
      replace.mockRestore();
    }
    expect(publish).not.toBeInTheDocument();
    expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([]);
    expect(logClientError).toHaveBeenCalledWith("ClubMeetingPage.openSavedMeeting", expect.any(Error),
      { code: "SecurityError" }, expect.objectContaining({ functions: isolated.functions }));
    fireEvent.click(screen.getByRole("button", { name: "모임 다시 열기" }));
    await waitFor(() => expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([
      ["navigation.openNative", { path: `/ko/club/club-lara/meetings/${eventId}` }],
    ]));
    expect(screen.getByTestId("history-action")).toHaveTextContent("REPLACE");
    expect(create).toHaveBeenCalledTimes(1);
  }, 15000);

  it("keeps a new draft written after reentering while the earlier creation is pending", async () => {
    const { create, publish, eventId } = await preview("outdoor");
    const response = deferred();
    create.mockImplementationOnce(async () => { await response.ready; return { data: { eventId } }; });
    fireEvent.click(publish);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "← 모임 목록" }));
    fireEvent.click(await screen.findByRole("link", { name: "모임 만들기" }));
    const name = await screen.findByLabelText("모임 이름 (필수)", {}, { timeout: 10000 });
    fireEvent.change(name, { target: { value: "다시 쓴 새 모임" } });
    await waitFor(() => expect(readDraft(draft).meeting?.title).toBe("다시 쓴 새 모임"));
    const requestKey = "orider.club-meeting.request.v1.owner-1.club-lara%2Fnew";
    const firstRequestId = create.mock.calls[0]![0].requestId;
    expect(localStorage.getItem(requestKey)).toBe(firstRequestId);
    await act(async () => response.release());
    expect(readDraft(draft).meeting?.title).toBe("다시 쓴 새 모임");
    expect(create).toHaveBeenCalledTimes(1);
    // 성공한 요청 ID 는 다 쓴 것이다. 새 초안은 새 ID 로 저장해야 이전 요청과 충돌하지 않는다.
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "모집 시작" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create.mock.calls[1]![0].meeting.title).toBe("다시 쓴 새 모임");
    expect(create.mock.calls[1]![0].requestId).not.toBe(firstRequestId);
  }, 15000);

  it("ignores the result when the author returns to the club during creation", async () => {
    const { send, create, read, publish, eventId } = await preview("outdoor");
    const response = deferred();
    create.mockImplementationOnce(async () => { await response.ready; return { data: { eventId } }; });
    fireEvent.click(publish);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "← 모임 목록" }));
    await screen.findByRole("link", { name: "모임 만들기" });
    await act(async () => response.release());
    expect(window.location.pathname).toBe("/ko/embed/clubs/club-lara");
    expect(read).not.toHaveBeenCalled();
    expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([]);
  }, 15000);
});

describe("meeting detail and edit navigation", () => {
  function meetingItem(eventId: string): ClubMeetingListItem {
    return {
      eventId, groupId: "club-lara", revision: 1, isHost: true, rideStatus: "OPEN", members: [],
      participantCount: 0, waitingCount: 0,
      meeting: { ...newClubMeeting(), id: eventId, date: "2099-11-15", time: "10:00", venue: "outdoor",
        title: `Weekend ride ${eventId}`, place: "Plaza", hostId: "owner-1",
        courseTrack: { fileName: "test.gpx", distanceKm: 2, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127.01 }] } },
    };
  }

  function stubMeetingWrites(initial: ClubMeetingListItem) {
    let snapshot = initial;
    const update = vi.fn(request => {
      snapshot = { ...snapshot, revision: 2, meeting: { ...snapshot.meeting, ...request.meeting } };
      return { data: { revision: 2 } };
    });
    setCallableImplementation("getClubMeetingSnapshot", () => ({ data: snapshot }));
    setCallableImplementation("updateClubMeeting", update);
    return update;
  }

  async function saveEdit() {
    const name = await screen.findByLabelText("모임 이름 (필수)", {}, { timeout: 10000 });
    fireEvent.change(name, { target: { value: "Updated weekend ride" } });
    fireEvent.click(screen.getByRole("button", { name: "모집글 미리보기" }));
    fireEvent.click(screen.getByRole("button", { name: "변경 내용 저장" }));
  }

  afterEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("sends the schedule link and an embedded anchor to native exactly once each", async () => {
    const { send } = await openClub({ meetings: [meetingItem("first"), meetingItem("second")] });
    fireEvent.click(await screen.findByRole("link", { name: "Weekend ride first" }));
    const anchor = document.createElement("a");
    anchor.href = "/ko/embed/clubs/club-lara/meetings/second/";
    const root = screen.getByTestId("embedded-bootstrap-root");
    root.append(anchor);
    try {
      fireEvent.click(anchor);
      expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([
        ["navigation.openNative", { path: "/ko/club/club-lara/meetings/first" }, undefined],
        ["navigation.openNative", { path: "/ko/club/club-lara/meetings/second" }, undefined],
      ]);
      expect(window.location.pathname).toBe("/ko/embed/clubs/club-lara");
      expect(window.history.state.idx).toBe(0);
    } finally {
      anchor.remove();
    }
  }, 15000);

  it("keeps a saved schedule edit complete when native open fails and retries just that ID", async () => {
    const item = meetingItem("first");
    const update = stubMeetingWrites(item);
    const { send } = await openClub({ meetings: [item] });
    let firstOpen = true;
    send.mockImplementation(type => {
      if (type === "navigation.openNative" && firstOpen) {
        firstOpen = false;
        throw new Error("Bridge unavailable");
      }
    });
    fireEvent.click(await screen.findByTestId("club-meeting-edit"));
    await saveEdit();
    expect(await screen.findByText("모임을 수정했지만 상세 화면을 열지 못했어요.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "모임 다시 열기" }));
    expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual(
      Array.from({ length: 2 }, () => ["navigation.openNative", { path: "/ko/club/club-lara/meetings/first" }]),
    );
    expect(screen.queryByLabelText("모임 이름 (필수)")).not.toBeInTheDocument();
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventId: "first", expectedRevision: 1 }));
  }, 15000);

  it("returns a dedicated edit to the existing detail after closing or saving", async () => {
    const detail = "/ko/embed/event/first/meeting/club-lara/first/";
    const update = stubMeetingWrites(meetingItem("first"));
    const { send } = await openClub({ dedicated: true, startPath: detail });
    const edit = () => screen.findByRole("button", { name: "모임 수정" }, { timeout: 10000 });
    fireEvent.click(await edit());
    fireEvent.click(await screen.findByRole("button", { name: "닫고 나중에 계속" }));
    fireEvent.click(await edit());
    await saveEdit();
    expect(await screen.findByRole("heading", { name: "Updated weekend ride", level: 1 })).toBeVisible();
    const reads = vi.mocked(httpsCallable).mock.calls.filter(([, name]) => name === "getClubMeetingSnapshot");
    expect(reads.length).toBeGreaterThan(0);
    for (const [instance] of reads) expect(instance).toBe(isolated.functions);
    expect(window.location.pathname).toBe(detail);
    expect(window.history.state.idx).toBe(0);
    expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toEqual([]);
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventId: "first", expectedRevision: 1 }));
  }, 15000);
});

describe("embedded meeting invitation", () => {
  const meetingPath = "/ko/embed/event/event/meeting/club/event";
  const session = { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } };
  const inviteCapabilities = ["host.meetingInvite.v1", "host.meetingInviteBinding.v1"];
  const boundInvite = (authorizeRequestId: string, approvedUid: string, invite = "aBcd2345") => ({
    ...session, capabilities: inviteCapabilities, invite, inviteBinding: { authorizeRequestId, approvedUid },
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetRuntimeConfigForTests();
    clearDepartedMeetingInvite("/");
    window.history.replaceState(null, "", "/");
  });

  async function openMeeting(search = "") {
    resetRuntimeConfigForTests({ publicClubApiUrl: "https://example.test/publicClubs" });
    simulateLogin({ uid: "owner-1" });
    isolated.auth.currentUser = { uid: "owner-1", getIdToken: async () => "test-id-token" };
    setDocData("groups/club", { name: "Invitation club" });
    const fetch = vi.fn<(url: string | URL, init?: RequestInit) => Promise<Response>>(async url => String(url).endsWith("/joinGroupAndAttendMeeting")
      ? Response.json({ result: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" } })
      : Response.json({ result: { status: "open", title: "Invitation ride", clubName: "Invitation club", startTimeMs: 1893560400000 } }));
    vi.stubGlobal("fetch", fetch);
    const listeners = new Set<(message: HostBridgeEnvelope) => void>();
    const send = vi.fn();
    const bridge: EmbeddedBridge = {
      send,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      dispose: vi.fn(),
    };
    const emit = (type: HostBridgeEnvelope["type"], payload: unknown, requestId?: string) => act(async () => {
      for (const listener of listeners) listener({ version: 1, type, payload, requestId });
    });
    window.history.replaceState(null, "", meetingPath + search);
    stashMeetingInvite();
    render(<BrowserRouter><Routes>
      <Route path="/:lang/embed/event/:eventId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="event-detail" />} />
    </Routes></BrowserRouter>);
    expect(send).toHaveBeenCalledWith("bootstrap.ready", expect.objectContaining({
      capabilities: expect.arrayContaining(inviteCapabilities),
    }), undefined);
    const authorize = async (uid: string, requestId: string) => {
      await emit("host.authorize", { expectedUid: uid, contractVersion: 1 }, requestId);
      await waitFor(() => expect(send).toHaveBeenCalledWith("auth.state", { uid }, requestId));
    };
    await authorize("owner-1", "authorize-1");
    return { fetch, send, emit, authorize };
  }

  const token = "a_B-" + "x".repeat(39);
  const legacyCredential = { route: "invite_code", code: "ABCD-2345" };
  it.each([
    ["the bridge token bound to the current approval", "?invite=ZZZZ9999", boundInvite("authorize-1", "owner-1", token),
      { route: "meeting_link", token }],
    ["a legacy bridge code", "", boundInvite("authorize-1", "owner-1"), legacyCredential],
    ["the URL code on a legacy host", "?invite=aBcd2345", session, legacyCredential],
  ] as const)("joins a non-member using %s and displays the approval request", async (_, search, payload, credential) => {
    const { fetch, send, emit } = await openMeeting(search);
    await emit("host.sessionAccepted", payload, "session-trace");

    const attend = await screen.findByRole("button", { name: "참석하기" });
    expect(screen.getByText("Invitation ride")).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toBe(false);
    fireEvent.click(attend);
    expect(await screen.findByText("승인되면 자동으로 참석 처리돼요.")).toBeInTheDocument();
    const requests = fetch.mock.calls.filter(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"));
    expect(requests.map(([, init]) => JSON.parse(String(init?.body)).data)).toEqual([{
      groupId: "club", meetingId: "event", requestId: expect.any(String), ...credential,
    }]);
    expect(window.location.href).toBe(window.location.origin + meetingPath);
    const observed = JSON.stringify([window.history.state, { ...sessionStorage }, send.mock.calls]);
    expect(observed).not.toMatch(/abcd-?2345|zzzz-?9999/i);
    expect(observed).not.toContain(token);
  }, 15000);

  it.each([
    ["the previous account", "authorize-1", "owner-1"],
    ["a different request for the current account", "authorize-1", "owner-2"],
    ["a different UID on the current request", "authorize-2", "owner-1"],
  ])("discards an invite bound to %s after switching accounts", async (_, requestId, uid) => {
    const { fetch, emit, authorize } = await openMeeting();
    await emit("host.sessionRejected", { reason: "native_session_closed" });
    isolated.auth.currentUser = { uid: "owner-2", getIdToken: async () => "second-test-id-token" };
    simulateLogin({ uid: "owner-2" });
    await authorize("owner-2", "authorize-2");
    vi.mocked(logClientError).mockClear();

    await emit("host.sessionAccepted", boundInvite(requestId, uid), "session-trace");

    expect(await screen.findByRole("button", { name: "참석하기" })).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toBe(false);
    expect(logClientError).toHaveBeenCalledWith("embedded.meetingInvite", new Error("embedded-bridge/meeting-invite-binding-mismatch"),
      undefined, expect.any(Object));
    expect(JSON.stringify(vi.mocked(logClientError).mock.calls)).not.toMatch(/abcd-?2345/i);
  }, 15000);

  it("discards a stashed URL invite when another account authorizes before the first acceptance", async () => {
    const { fetch, emit, authorize } = await openMeeting("?invite=ABCD2345#invite=ABCD2345");
    isolated.auth.currentUser = { uid: "owner-2", getIdToken: async () => "second-test-id-token" };
    simulateLogin({ uid: "owner-2" });
    await authorize("owner-2", "authorize-2");
    await emit("host.sessionAccepted", session);

    expect(await screen.findByRole("button", { name: "참석하기" })).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toBe(false);
    expect(window.location.href).toBe(window.location.origin + meetingPath);
  }, 15000);

  it("does not retry an unconsumed legacy URL invite under a second account after session rejection", async () => {
    const { fetch, emit, authorize } = await openMeeting("?invite=ABCD2345");
    const fetchFixture = fetch.getMockImplementation()!;
    fetch.mockImplementation((url, init) => String(url).endsWith("/joinGroupAndAttendMeeting")
      ? Promise.reject(new Error("offline"))
      : fetchFixture(url, init));
    await emit("host.sessionAccepted", session);
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    await screen.findByRole("button", { name: "다시 시도" });
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toHaveLength(1);

    await emit("host.sessionRejected", { reason: "native_session_closed" });
    const uid = "owner-2";
    isolated.auth.currentUser = { uid, getIdToken: async () => "second-test-id-token" };
    simulateLogin({ uid });
    await authorize(uid, "authorize-2");
    await emit("host.sessionAccepted", session);

    expect(await screen.findByRole("button", { name: "참석하기" })).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toHaveLength(1);
  }, 15000);

  it.each([
    ["a legacy host", "", session],
    ["an invalid invite", "", boundInvite("authorize-1", "owner-1", "test.invalid-code")],
    ["an unbound bridge invite", "", { ...session, capabilities: ["host.meetingInvite.v1"], invite: "aBcd2345" }],
    ["a capable host with only a URL invite", "?invite=ABCD2345", { ...session, capabilities: ["host.meetingInvite.v1"] }],
  ])("shows existing access options for %s", async (_, search, payload) => {
    const { fetch, send, emit } = await openMeeting(search);
    vi.mocked(logClientError).mockClear();
    await emit("host.sessionAccepted", payload);
    expect(await screen.findByRole("button", { name: "참석하기" })).toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith("/joinGroupAndAttendMeeting"))).toBe(false);
    expect(window.location.search).toBe("");
    expect(JSON.stringify(send.mock.calls)).not.toContain("test.invalid-code");
    if ("invite" in payload) {
      const reason = "inviteBinding" in payload ? "invalid-meeting-invite" : "meeting-invite-binding-mismatch";
      expect(logClientError).toHaveBeenCalledWith("embedded.meetingInvite", new Error(`embedded-bridge/${reason}`),
        undefined, expect.any(Object));
      expect(JSON.stringify(vi.mocked(logClientError).mock.calls)).not.toContain(payload.invite);
    }
  }, 15000);
});
