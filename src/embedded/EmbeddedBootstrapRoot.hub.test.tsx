import { ref } from "firebase/storage";
import { onSnapshot } from "firebase/firestore";
import { useState } from "react";
import { useEmbeddedContent, EMBEDDED_CONTENT_DEADLINE_MS } from "./surfaceLoading";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { httpsCallable } from "firebase/functions";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, useLocation, useNavigationType } from "react-router-dom";

import { useAuth } from "../contexts/AuthContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { setDocData, simulateLogin, simulateLogout, simulateTokenChange } from "../__tests__/mocks/firebase";
import { resolveMyGroupSummaries } from "../services/groupSummaries";
import type { EmbeddedBridge, HostBridgeEnvelope, WebMessageType } from "./bridge";
import { useEmbeddedShareImage } from "./shareImage";
import { ensureEmbeddedAppCheckReady } from "./embeddedFirebase";

const mocks = vi.hoisted(() => {
  const state = { currentUser: { uid: "owner-1" } as { uid: string; isAnonymous?: boolean } | null };
  return {
    state,
    captureClubServices: vi.fn(),
    isolate: vi.fn(async (_uid: string | null) => {}),
    consumeHandoff: vi.fn().mockResolvedValue(undefined),
    firestore: { instance: "embedded" },
    functions: {},
    auth: {
      get currentUser() { return state.currentUser; },
      authStateReady: vi.fn().mockResolvedValue(undefined),
    },
  };
});

vi.mock("./embeddedFirebase", () => ({
  initEmbeddedFirebase: () => ({ app: {}, auth: mocks.auth, firestore: mocks.firestore, functions: mocks.functions }),
  ensureEmbeddedAppCheckReady: vi.fn().mockResolvedValue(undefined),
  getEmbeddedAppCheckToken: vi.fn().mockResolvedValue("token"),
  embeddedAccountReady: () => true,
  embeddedAuthPersistsSession: () => false,
  embeddedFirestoreOwnerUid: () => null,
  getEmbeddedStorage: () => ({}),
  getEmbeddedFirestore: () => mocks.firestore,
  isolateEmbeddedAccount: (uid: string | null) => mocks.isolate(uid),
}));
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: mocks.consumeHandoff }));

function hubSurfaceMock(testId: string) {
  return {
    default: function HubFixture({ onReady }: { onReady: () => void }) {
      const services = useFirebaseServices();
      const hostShare = useEmbeddedShareImage();
      const { search, state } = useLocation();
      const action = useNavigationType();
      const { user, signIn } = useAuth();
      if (testId === "clubs-surface") mocks.captureClubServices(services);
      const [status, setStatus] = useState<{ loading: boolean; error?: Error }>(() => ({ loading: true }));
      useEmbeddedContent("hub_fixture", status);
      return <div data-testid={testId} data-embedded-scroll-container data-viewer={user?.uid ?? "guest"}>
        <button type="button" onClick={() => void signIn()}>sign in</button>
        <button type="button" onClick={onReady}>ready</button>
        {hostShare && user && <button type="button" onClick={() => void hostShare(new Blob(["card"], { type: "image/png" }),
          user.uid, () => true, { cardKind: "crew", eventId: "meeting-b" })}>share crew card</button>}
        <button type="button" onClick={() => setStatus({ loading: false })}>finish request</button>
        <button type="button" onClick={() => setStatus({ loading: false, error: Object.assign(new Error(), { code: "permission-denied" }) })}>deny request</button>
        {!status.loading && !status.error && <p>empty result</p>}
        <a href="/ko/club/club-1">club detail</a>
        <a href="/ko/explore/events?type=race">events tab</a>
        <Link to="/ko/explore/events?type=ride" replace state={{ marker: "keep" }}>events router link</Link>
        <output data-testid="hub-history">{action} {search} {state?.marker}</output>
        <a href="https://example.com/rules">external</a>
        <a href="/web-manual/ja/ch06-advanced.html#s6-3">localized manual</a>
        {testId === "explore-surface" && <MeetingCalendar groupId="club-1" eventId="meeting-1"
          meeting={{ ...newClubMeeting(), title: "모임", date: "2099-11-15", time: "09:00" }} />}
      </div>;
    },
  };
}
vi.mock("./surfaces/ClubsSurface", () => hubSurfaceMock("clubs-surface"));
vi.mock("./surfaces/ExploreSurface", () => hubSurfaceMock("explore-surface"));
vi.mock("./surfaces/SearchSurface", () => hubSurfaceMock("search-surface"));
vi.mock("./surfaces/RecordsStudioSurface", () => hubSurfaceMock("records-studio-surface"));
vi.mock("./surfaces/MenuPageSurface", () => hubSurfaceMock("menu-surface"));

// 클럽 상세는 실제 ClubDetailSurface(하위 라우팅)를 쓰고 웹 클럽 화면만 가볍게 바꾼다.
function clubPageMock(name: string) {
  return {
    default: () => (
      <div data-testid={`club-page-${name}`}>
        <a href="/ko/club/club-1/members">members</a>
        <a href="/ko/club/club-1">club home</a>
        <a href="/ko/club/club-2">other club</a>
        <a href="/ko/athlete/user-9">athlete</a>
      </div>
    ),
  };
}
vi.mock("../pages/group/ClubHomePage", () => clubPageMock("home"));
vi.mock("../pages/group/GroupDashboardPage", () => clubPageMock("dashboard"));
vi.mock("../pages/group/GroupMembersPage", () => clubPageMock("members"));
vi.mock("../pages/group/GroupWeekPage", () => clubPageMock("week"));
// 코스 상세도 실제 CourseDetailSurface 를 쓰고 웹 코스 상세 화면만 가볍게 바꾼다.
vi.mock("../pages/CoursePage", () => ({
  default: () => (
    <div data-testid="course-page">
      <a href="/ko/course/course-1?tab=prepare">prepare tab</a>
      <a href="/ko/course/course-2">other course</a>
      <a href="/ko/segment/seg-1">segment</a>
    </div>
  ),
}));

// 세그먼트 상세도 실제 SegmentDetailSurface 를 쓰고 웹 세그먼트 상세 화면만 가볍게 바꾼다.
vi.mock("../pages/SegmentPage", () => ({
  default: () => (
    <div data-testid="segment-page">
      <a href="/ko/segment/seg-1?tab=ranking">ranking tab</a>
      <a href="/ko/segment/seg-2">other segment</a>
      <a href="/ko/course/course-1">course</a>
    </div>
  ),
}));

vi.mock("../pages/event/EventDetailPage", () => ({
  default: function EventDetailFixture() {
    useEmbeddedContent("event_fixture", { loading: false });
    return <a href="/ko/event/event-1/register">register</a>;
  },
}));
vi.mock("../pages/event/EventRegisterPage", () => ({
  default: () => <form aria-label="event registration"><input aria-label="registration name" /></form>,
}));

// 선수 프로필도 실제 AthleteProfileSurface 를 쓰고 웹 선수 프로필 화면만 가볍게 바꾼다.
// 내 프로필이면 실제 AthletePage 처럼 탭 줄(ownTabs.nav)과 프로필이 아닌 탭의 내용(ownTabs.content)을 그린다(#2076).
vi.mock("../pages/AthletePage", () => ({
  default: ({ meUserId, ownTabs }: { meUserId?: string; ownTabs?: { active: string; nav: ReactNode; content: ReactNode } }) => (
    <div data-testid="athlete-page" data-me={meUserId ?? ""} data-tab={ownTabs?.active ?? ""}>
      {ownTabs?.nav}
      {ownTabs && ownTabs.active !== "profile" ? ownTabs.content : <>
        <a href="/ko/athlete/rider-1?tab=activities">activities tab</a>
        <a href="/ko/athlete/rider-2">other rider</a>
        <a href="/ko/activity/act-1">activity</a>
        <a href="/ko/athlete/me/records">records tab</a>
        <a href="/ko/athlete/me/friends">friends tab</a>
        <a href="/ko/athlete/me/gear">gear tab</a>
        <a href="/ko/athlete/me">profile tab</a>
      </>}
    </div>
  ),
}));
// 내 프로필 「운동일지」·「친구」(#2076) — 웹 화면만 가볍게 바꾼다.
vi.mock("../pages/TrainingLogPage", () => ({ default: () => <div data-testid="training-log-page" /> }));
vi.mock("../pages/FriendsPage", () => ({ default: () => <div data-testid="friends-page" /> }));

// 내 프로필 「기록」(#2041) — 웹 기록 화면만 가볍게 바꾼다.
vi.mock("../pages/YearRecapPage", () => ({
  default: () => <div data-testid="year-recap-page" />,
}));
// 내 프로필 「장비」(#2066) — 장비 패널만 가볍게 바꾼다.
vi.mock("../components/settings/PaneEquipment", () => ({
  PaneEquipment: () => <div data-testid="pane-equipment" />,
}));

import MeetingCalendar from "../features/club-preparation/MeetingCalendar";
import { newClubMeeting } from "../features/club-preparation/meetingCopy";
import EmbeddedBootstrapRoot, { type EmbeddedSurfaceKind } from "./EmbeddedBootstrapRoot";
import { isEmbeddedRoutePath } from "../App";

interface FakeBridge extends EmbeddedBridge {
  emit(message: HostBridgeEnvelope): void;
  sent: Array<{ type: WebMessageType; payload: unknown; requestId?: string }>;
}

function createFakeBridge(): FakeBridge {
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const sent: FakeBridge["sent"] = [];
  return {
    sent,
    send(type, payload, requestId) { sent.push({ type, payload, requestId }); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dispose: vi.fn(),
    emit(message) { listeners.forEach((listener) => listener(message)); },
  };
}

const message = (type: HostBridgeEnvelope["type"], payload: unknown, requestId?: string): HostBridgeEnvelope =>
  ({ version: 1, type, payload, requestId });
const accepted = { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } };

function renderHub(bridge: FakeBridge, surfaceKind: EmbeddedSurfaceKind, path = `/ko/embed/${surfaceKind}`) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/:lang/embed/:hub" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind={surfaceKind} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function authorize(bridge: FakeBridge, payload: unknown) {
  await act(async () => bridge.emit(message("host.authorize", payload, "auth-1")));
  await waitFor(() => expect(bridge.sent.some(item => item.type === "auth.state")).toBe(true));
}

describe("app tab hub embeds", () => {
  it.each(["clubs", "explore"] as const)("keeps the %s URL and scrolls to the top on its own selection", async (surfaceKind) => {
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const bridge = createFakeBridge();
    function Probe() {
      const { search } = useLocation();
      return <output data-testid="selection-url">{search}</output>;
    }
    render(<MemoryRouter initialEntries={[`/ko/embed/${surfaceKind}?hubPage=events`]}>
      <Probe /><EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind={surfaceKind} />
    </MemoryRouter>);
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    const panel = await screen.findByTestId(`${surfaceKind}-surface`);
    panel.scrollTop = 120;
    act(() => bridge.emit(message("host.surfaceSelected", { surface: surfaceKind })));
    expect(scroll).toHaveBeenLastCalledWith(0, 0);
    expect(panel.scrollTop).toBe(0);
    expect(screen.getByTestId("selection-url")).toHaveTextContent("?hubPage=events");
    scroll.mockRestore();
  });

  beforeEach(() => {
    mocks.state.currentUser = { uid: "owner-1" };
    setDocData("users/owner-1", { nickname: "owner" });
    // 표면 계정 잠금(onAuthStateChanged)도 같은 계정을 본다.
    simulateLogin({ uid: "owner-1" });
    mocks.isolate.mockClear();
    mocks.consumeHandoff.mockClear();
  });

  it("negotiates crew-card context for each accepted session", async () => {
    const bridge = createFakeBridge();
    const requests = () => bridge.sent.filter(message => message.type === "share.image");
    const authorizeShareSession = async (uid: string) => {
      await authorize(bridge, { expectedUid: uid, contractVersion: 1 });
      expect(screen.queryByRole("button", { name: "share crew card" })).not.toBeInTheDocument();
      expect(requests()).toHaveLength(0);
    };
    renderHub(bridge, "clubs");
    await authorizeShareSession("owner-1");
    act(() => bridge.emit(message("host.sessionAccepted", {
      ...accepted, capabilities: ["host.shareImage.v1", "host.shareImageContext.v1"],
    })));
    fireEvent.click(await screen.findByRole("button", { name: "share crew card" }));
    await waitFor(() => expect(requests().map(message => message.payload)).toEqual([
      { storagePath: vi.mocked(ref).mock.lastCall?.[1], cardKind: "crew", eventId: "meeting-b" },
    ]));

    await act(async () => bridge.emit(message("host.logout", {})));
    await waitFor(() => expect(screen.queryByTestId("clubs-surface")).not.toBeInTheDocument());
    bridge.sent.length = 0;
    mocks.state.currentUser = { uid: "owner-2" };
    simulateLogin({ uid: "owner-2" });
    await authorizeShareSession("owner-2");
    act(() => bridge.emit(message("host.sessionAccepted", {
      ...accepted, capabilities: ["host.shareImage.v1"],
    })));
    fireEvent.click(await screen.findByRole("button", { name: "share crew card" }));
    await waitFor(() => expect(requests().map(message => message.payload)).toEqual([
      { storagePath: vi.mocked(ref).mock.lastCall?.[1] },
    ]));
  });

  it("routes the hub embeds and club detail outside the standard web shell", () => {
    for (const hub of ["clubs", "explore", "search", "records-studio", "about", "policies/community", "feedback", "activity/owned/edit"]) {
      expect(isEmbeddedRoutePath(`/ko/embed/${hub}`)).toBe(true);
      expect(isEmbeddedRoutePath(`/en/embed/${hub}/`)).toBe(true);
    }
    expect(isEmbeddedRoutePath("/ko/embed/clubs/club-1")).toBe(true);
    expect(isEmbeddedRoutePath("/en/embed/clubs/club-1/meetings/m-1/edit")).toBe(true);
    expect(isEmbeddedRoutePath("/ko/embed/courses/course-1")).toBe(true);
    expect(isEmbeddedRoutePath("/ko/course/course-1")).toBe(false);
    expect(isEmbeddedRoutePath("/ko/embed/segments/seg-1")).toBe(true);
    expect(isEmbeddedRoutePath("/ko/segment/seg-1")).toBe(false);
    expect(isEmbeddedRoutePath("/ko/embed/athlete/rider-1")).toBe(true);
    expect(isEmbeddedRoutePath("/ko/athlete/rider-1")).toBe(false);
    expect(isEmbeddedRoutePath("/ko/embed/explore/extra")).toBe(false);
    expect(isEmbeddedRoutePath("/ko/club/club-1")).toBe(false);
    expect(isEmbeddedRoutePath("/ko/clubs")).toBe(false);
  });

  it("advertises the club detail embed so the app only opens it in-app on a web that has the route", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "clubs");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("club-detail-embed-v1");
  });

  it("advertises the course detail embed so the app maps /course/{id} to it only on a web that has the route", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("course-detail-embed-v1");
  });

  it("advertises the segment detail embed so the app maps /segment/{id} to it only on a web that has the route", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("segment-detail-embed-v1");
  });

  it("advertises the records studio embed so the app opens it only on a web that has the route", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "records-studio");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("records-studio-embed-v1");
  });

  it.each(["clubs", "explore", "search", "records-studio"] as const)("opens the signed-in %s surface with the existing handoff and reports readiness", async (kind) => {
    const bridge = createFakeBridge();
    renderHub(bridge, kind);
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: "owner-1" }, requestId: "auth-1" });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    fireEvent.click(await screen.findByRole("button", { name: "ready" }));
    expect(bridge.sent).toContainEqual({ type: "surface.ready", payload: { surface: kind }, requestId: undefined });
  });

  describe("FU.17 surface loading signals", () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it.each([["clubs", "club"], ["explore", "explore"]] as const)(
      "opens %s while the signed-in profile read stalls, then reports empty content and retained visibility",
      async (kind, surface) => {
        vi.mocked(onSnapshot).mockImplementationOnce(() => () => {});
        const bridge = createFakeBridge();
        renderHub(bridge, kind);
        await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
        act(() => bridge.emit(message("host.sessionAccepted", accepted, "initial-entry")));
        const ready = await screen.findByRole("button", { name: "ready" });
        fireEvent.click(ready);
        fireEvent.click(ready);
        const firstContent = () => bridge.sent.filter(item => item.type === "telemetry.event");
        expect(firstContent()).toHaveLength(0);
        expect(bridge.sent.filter(item => item.type === "surface.ready")).toHaveLength(1);

        fireEvent.click(screen.getByRole("button", { name: "finish request" }));
        expect(screen.getByText("empty result")).toBeVisible();
        await waitFor(() => expect(firstContent()).toHaveLength(1));
        expect(firstContent()[0].requestId).toBe("initial-entry");
        expect(firstContent()[0].payload).toMatchObject({ surface, milestone: "first_content", loadState: "cold" });

        act(() => bridge.emit(message("host.lifecycle", { state: "background" })));
        act(() => bridge.emit(message("host.lifecycle", { state: "foreground" }, "retained-entry")));
        await waitFor(() => expect(firstContent()).toHaveLength(2));
        expect(firstContent()[1].requestId).toBe("retained-entry");
        expect(firstContent()[1].payload).toMatchObject({ surface, milestone: "first_content", loadState: "warm" });
        expect(bridge.sent.filter(item => item.type === "surface.ready")).toHaveLength(1);
      },
    );

    it("reports a stalled content read before the host's 10 seconds and gives retry its own signals", async () => {
      const bridge = createFakeBridge();
      renderHub(bridge, "clubs");
      await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
      vi.useFakeTimers();
      await act(async () => bridge.emit(message("host.sessionAccepted", accepted, "initial-entry")));
      // The pending result is real test data from the mounted hub, regardless of chunk timing.
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      fireEvent.click(screen.getByRole("button", { name: "ready" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(EMBEDDED_CONTENT_DEADLINE_MS - 501); });
      expect(bridge.sent.filter(item => item.type === "surface.error")).toHaveLength(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(bridge.sent.filter(item => item.type === "surface.error")).toEqual([
        expect.objectContaining({ payload: { code: "surface_load_failed", reason: "timeout" } }),
      ]);
      fireEvent.click(screen.getByRole("button", { name: /다시 시도/ }));
      fireEvent.click(screen.getByRole("button", { name: "ready" }));
      fireEvent.click(screen.getByRole("button", { name: "finish request" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(32); });
      expect(bridge.sent.filter(item => item.type === "surface.ready")).toHaveLength(2);
      expect(bridge.sent.filter(item => item.type === "telemetry.event")).toHaveLength(1);
    });

    it("reports network failure before the shell if an offline authorization never resolves its data session", async () => {
      mocks.state.currentUser = null;
      simulateLogout();
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
      const bridge = createFakeBridge();
      renderHub(bridge, "clubs");
      await authorize(bridge, { contractVersion: 1 });
      mocks.isolate.mockImplementationOnce(() => new Promise(() => {}));
      vi.useFakeTimers();
      await act(async () => bridge.emit(message("host.sessionAccepted", accepted, "offline-entry")));
      await act(async () => { await vi.advanceTimersByTimeAsync(EMBEDDED_CONTENT_DEADLINE_MS); });
      expect(bridge.sent.filter(item => item.type === "surface.error")).toEqual([
        expect.objectContaining({ payload: { code: "surface_load_failed", reason: "network" } }),
      ]);
      expect(bridge.sent.some(item => item.type === "surface.ready")).toBe(false);
      expect(screen.getByRole("button", { name: /다시 시도/ })).toBeVisible();
    });

    it("keeps event registration visible on retained re-entry and refresh", async () => {
      const bridge = createFakeBridge();
      render(
        <MemoryRouter initialEntries={["/ko/embed/event/event-1"]}>
          <Routes><Route path="/:lang/embed/event/:eventId/*"
            element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="event-detail" />} /></Routes>
        </MemoryRouter>,
      );
      await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
      act(() => bridge.emit(message("host.sessionAccepted", accepted, "event-entry")));
      const registrationLink = await screen.findByRole("link", { name: "register" });
      await waitFor(() => expect(bridge.sent.some(item => item.type === "telemetry.event")).toBe(true));
      fireEvent.click(registrationLink);
      expect(await screen.findByRole("form", { name: "event registration" })).toBeVisible();
      vi.useFakeTimers();
      act(() => bridge.emit(message("host.lifecycle", { state: "background" })));
      act(() => bridge.emit(message("host.lifecycle", { state: "foreground" })));
      await act(async () => { await vi.advanceTimersByTimeAsync(EMBEDDED_CONTENT_DEADLINE_MS); });
      act(() => bridge.emit(message("host.retry", {}, "register-refresh")));
      await act(async () => { await vi.advanceTimersByTimeAsync(EMBEDDED_CONTENT_DEADLINE_MS); });
      expect(screen.getByRole("form", { name: "event registration" })).toBeVisible();
      expect(bridge.sent.filter(item => item.type === "surface.error")).toHaveLength(0);
    });

    it("retries a failed guest data-session preparation with the same authorized session", async () => {
      mocks.state.currentUser = null;
      simulateLogout();
      const bridge = createFakeBridge();
      renderHub(bridge, "clubs");
      await authorize(bridge, { contractVersion: 1 });
      mocks.isolate.mockRejectedValueOnce(new Error("data session unavailable"));
      act(() => bridge.emit(message("host.sessionAccepted", accepted, "guest-entry")));
      const retry = await screen.findByRole("button", { name: /다시 시도/ });
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "surface.error", requestId: "guest-entry", payload: { code: "surface_load_failed" },
      }));
      fireEvent.click(retry);
      expect(await screen.findByTestId("clubs-surface")).toBeVisible();
    });

    it("reports a denied data read after the Explore shell is ready", async () => {
      const bridge = createFakeBridge();
      renderHub(bridge, "explore");
      await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
      act(() => bridge.emit(message("host.sessionAccepted", accepted, "initial-entry")));
      fireEvent.click(await screen.findByRole("button", { name: "ready" }));
      fireEvent.click(screen.getByRole("button", { name: "deny request" }));
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "surface.error", payload: { code: "surface_load_failed", reason: "denied" },
      }));
      expect(screen.getByRole("alert")).toBeVisible();
      expect(bridge.sent.some(item => item.type === "telemetry.event")).toBe(false);
    });
  });

  // 이 기록으로 만들기도 비로그인이면 웹과 같이 데모 데이터로 보인다(#3956).
  it.each(["clubs", "records-studio"] as const)("shows public %s content as a guest when the app has no signed-in web session", async kind => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    renderHub(bridge, kind);
    await authorize(bridge, { contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: null }, requestId: "auth-1" });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId(`${kind}-surface`)).toBeInTheDocument();
    expect(mocks.isolate).toHaveBeenCalledWith(null);
    expect(bridge.sent.some(item => item.type === "surface.error")).toBe(false);
  });

  it("revokes an accepted guest surface when a late handoff signs in an unapproved account", async () => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge(); renderHub(bridge, "clubs");
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("clubs-surface");
    act(() => { mocks.state.currentUser = { uid: "late-account" }; simulateTokenChange(mocks.auth); });
    await waitFor(() => expect(screen.queryByTestId("clubs-surface")).not.toBeInTheDocument());
    expect(bridge.sent).toContainEqual(expect.objectContaining({ type: "surface.error", payload: { code: "auth_uid_changed" } }));
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(screen.queryByTestId("clubs-surface")).not.toBeInTheDocument();
  });

  it("keeps the previous approval invalid when the same guest is approved again", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    mocks.captureClubServices.mockClear();
    const bridge = createFakeBridge();
    renderHub(bridge, "clubs");
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("clubs-surface");
    const oldServices = mocks.captureClubServices.mock.lastCall?.[0];
    expect(oldServices.isSessionApproved(null)).toBe(true);

    act(() => bridge.emit(message("host.sessionRejected", { reason: "expired" })));
    await waitFor(() => expect(screen.queryByTestId("clubs-surface")).not.toBeInTheDocument());
    expect(oldServices.isSessionApproved(null)).toBe(false);

    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("clubs-surface");
    const newServices = mocks.captureClubServices.mock.lastCall?.[0];
    expect(newServices).not.toBe(oldServices);
    expect(newServices.isSessionApproved(null)).toBe(true);
    expect(oldServices.isSessionApproved(null)).toBe(false);
  });

  it("does not request club summaries when approval is revoked during App Check preparation", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "clubs");
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("clubs-surface");
    const services = mocks.captureClubServices.mock.lastCall?.[0];
    const viewer = services.auth.currentUser;

    let finishAppCheck!: () => void;
    const appCheck = new Promise<void>(resolve => { finishAppCheck = resolve; });
    vi.mocked(ensureEmbeddedAppCheckReady).mockReturnValueOnce(appCheck);
    vi.mocked(httpsCallable).mockClear();
    const request = resolveMyGroupSummaries(services, ["club-1"]);
    const rejected = expect(request).rejects.toThrow("account_changed");

    act(() => bridge.emit(message("host.sessionRejected", { reason: "expired" })));
    expect(services.auth.currentUser).toBe(viewer);
    finishAppCheck();
    await rejected;
    expect(httpsCallable).not.toHaveBeenCalledWith(services.functions, "resolveMyGroupSummaries");
  });

  it.each(["about", "community-guidelines"] as const)("%s 안내는 로그인 인계 없이 열 수 있다", async kind => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge(); renderHub(bridge, kind);
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("menu-surface")).toBeInTheDocument();
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: null }, requestId: "auth-1" });
    expect(mocks.isolate).toHaveBeenCalledWith(null);
  });
  it("피드백 작성은 게스트 승인을 받지 않는다", () => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge(); renderHub(bridge, "feedback");
    act(() => bridge.emit(message("host.authorize", { contractVersion: 1 }, "guest")));
    expect(bridge.sent).toContainEqual({ type: "surface.error", payload: { code: "invalid_host_payload" }, requestId: "guest" });
    expect(screen.queryByTestId("menu-surface")).toBeNull();
  });

  it("falls back to a guest session when the handoff for the expected account produced no user", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("explore-surface")).toBeInTheDocument();
  });

  it("still rejects a different signed-in account and keeps guest authorization limited to hub surfaces", async () => {
    mocks.state.currentUser = { uid: "someone-else" };
    const bridge = createFakeBridge();
    renderHub(bridge, "search");
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted, "accept-1")));
    expect(bridge.sent).toContainEqual({ type: "surface.error", payload: { code: "auth_uid_mismatch" }, requestId: "accept-1" });
    expect(screen.queryByTestId("search-surface")).toBeNull();

    mocks.state.currentUser = null;
    const fitnessBridge = createFakeBridge();
    renderHub(fitnessBridge, "fitness", "/ko/embed/fitness");
    act(() => fitnessBridge.emit(message("host.authorize", { contractVersion: 1 }, "auth-2")));
    expect(fitnessBridge.sent).toContainEqual({ type: "surface.error", payload: { code: "invalid_host_payload" }, requestId: "auth-2" });
  });

  it("advertises the sign-in request contract", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("host.signInRequest.v1");
  });

  it("asks the app to open its sign-in screen from a guest hub when the host supports it", async () => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge();
    renderHub(bridge, "explore", "/ko/embed/explore?tab=athletes");
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", { ...accepted, capabilities: ["host.signInRequest.v1"] })));
    fireEvent.click(await screen.findByRole("button", { name: "sign in" }));
    expect(bridge.sent).toContainEqual({
      type: "auth.signInRequested",
      payload: { surface: "explore", returnPath: "/ko/embed/explore?tab=athletes" },
      requestId: undefined,
    });
    expect(screen.queryByText("앱의 설정 › 계정에서 로그인해 주세요.")).toBeNull();
  });

  it("tells the user to sign in from the app settings when an older host cannot open sign-in", async () => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge();
    renderHub(bridge, "clubs");
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    fireEvent.click(await screen.findByRole("button", { name: "sign in" }));
    expect(await screen.findByText("앱의 설정 › 계정에서 로그인해 주세요.")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "auth.signInRequested")).toBe(false);
  });

  it("reopens a live guest hub as the signed-in user after the app authorizes the new account", async () => {
    mocks.state.currentUser = null; simulateLogout();
    const bridge = createFakeBridge();
    const withSignIn = { ...accepted, capabilities: ["host.signInRequest.v1"] };
    renderHub(bridge, "explore");
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", withSignIn)));
    expect(await screen.findByTestId("explore-surface")).toHaveAttribute("data-viewer", "guest");
    fireEvent.click(screen.getByRole("button", { name: "sign in" }));

    // 앱 로그인 뒤 호스트가 새 인계와 함께 다시 승인한다.
    mocks.consumeHandoff.mockImplementationOnce(async () => { mocks.state.currentUser = { uid: "owner-1" }; });
    bridge.sent.length = 0;
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: "owner-1" }, requestId: "auth-1" });
    act(() => { simulateLogin({ uid: "owner-1" }); simulateTokenChange(mocks.auth); });
    act(() => bridge.emit(message("host.sessionAccepted", withSignIn)));
    await waitFor(() => expect(screen.getByTestId("explore-surface")).toHaveAttribute("data-viewer", "owner-1"));
    expect(bridge.sent.some(item => item.type === "surface.error")).toBe(false);
    expect(bridge.sent.filter(item => item.type === "auth.state")).toHaveLength(1);
  });

  it("rejects training surface selection messages on hub surfaces", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("explore-surface");
    act(() => bridge.emit(message("host.surfaceSelected", { surface: "fitness" }, "select-1")));
    expect(bridge.sent).toContainEqual({ type: "surface.error", payload: { code: "invalid_host_state" }, requestId: "select-1" });
  });

  it("opens a public club detail as a guest and keeps the club's own sub pages inside the embed", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/clubs/club-1"]}>
        <Routes>
          <Route path="/:lang/embed/clubs/:groupId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="club-detail" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("club-page-home")).toBeInTheDocument();
    await waitFor(() => expect(bridge.sent).toContainEqual({ type: "surface.ready", payload: { surface: "club-detail" }, requestId: undefined }));

    fireEvent.click(screen.getByRole("link", { name: "members" }));
    expect(await screen.findByTestId("club-page-members")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "club home" }));
    expect(await screen.findByTestId("club-page-home")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative")).toBe(false);

    // 다른 클럽·상세 밖 경로는 앱이 정한다(다른 클럽은 앱이 새 상세로 push).
    fireEvent.click(screen.getByRole("link", { name: "other club" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/club/club-2" }, requestId: undefined });
    fireEvent.click(screen.getByRole("link", { name: "athlete" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/athlete/user-9" }, requestId: undefined });
  });

  it("opens a public course detail as a guest, keeps the same course inside the embed and hands other links to the app", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/courses/course-1"]}>
        <Routes>
          <Route path="/:lang/embed/courses/:courseId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="course-detail" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: null }, requestId: "auth-1" });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("embedded-course-detail")).toBeInTheDocument();
    expect(await screen.findByTestId("course-page")).toBeInTheDocument();
    await waitFor(() => expect(bridge.sent).toContainEqual({ type: "surface.ready", payload: { surface: "course-detail" }, requestId: undefined }));
    expect(bridge.sent.some(item => item.type === "surface.error")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "prepare tab" }));
    expect(await screen.findByTestId("course-page")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "other course" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/course/course-2" }, requestId: undefined });
    fireEvent.click(screen.getByRole("link", { name: "segment" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/segment/seg-1" }, requestId: undefined });
  });

  it("advertises the athlete profile embed so the app opens /athlete/{uid} in the app only on a web that has the route", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find(item => item.type === "bootstrap.ready");
    expect((ready?.payload as { capabilities: string[] }).capabilities).toContain("athlete-profile-embed-v1");
  });

  it("opens another rider's profile, keeps the same profile inside the embed and hands other links to the app", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/rider-1"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("embedded-athlete-profile")).toBeInTheDocument();
    const page = await screen.findByTestId("athlete-page");
    // 남의 프로필은 `me` 해석 없이 연다.
    expect(page.getAttribute("data-me")).toBe("");
    await waitFor(() => expect(bridge.sent).toContainEqual({ type: "surface.ready", payload: { surface: "athlete-profile" }, requestId: undefined }));
    expect(bridge.sent.some(item => item.type === "surface.error")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "activities tab" }));
    expect(await screen.findByTestId("athlete-page")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "other rider" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/athlete/rider-2" }, requestId: undefined });
    fireEvent.click(screen.getByRole("link", { name: "activity" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/activity/act-1" }, requestId: undefined });
  });

  it("opens my records tab inside the profile embed and returns to the profile", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/owner-1"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    const page = await screen.findByTestId("athlete-page");
    expect(page.getAttribute("data-me")).toBe("owner-1");

    fireEvent.click(screen.getByRole("link", { name: "records tab" }));
    expect(await screen.findByTestId("year-recap-page")).toBeInTheDocument();
    expect(screen.getByTestId("embedded-athlete-profile")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative" || item.type === "navigation.openExternal")).toBe(false);

    // 앱에는 WebView 뒤로 가기가 없다 — 기록 위 프로필 탭 줄의 「개요」로 임베드 안에서 돌아간다.
    expect(screen.getByRole("link", { name: "연간 기록" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("link", { name: "프로필" }));
    expect(await screen.findByTestId("athlete-page")).toBeInTheDocument();
    expect(screen.queryByTestId("year-recap-page")).toBeNull();
    expect(bridge.sent.some(item => item.type === "navigation.openNative")).toBe(false);

    // 운동일지·친구도 앱 화면으로 넘기지 않고 같은 임베드 안 탭으로 연다(#2076).
    fireEvent.click(screen.getByRole("link", { name: "friends tab" }));
    expect(await screen.findByTestId("friends-page")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "친구" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("link", { name: "운동일지" }));
    expect(await screen.findByTestId("training-log-page")).toBeInTheDocument();
    expect(screen.queryByTestId("friends-page")).toBeNull();
    expect(bridge.sent.some(item => item.type === "navigation.openNative" || item.type === "navigation.openExternal")).toBe(false);
  });

  it("opens my gear tab inside the profile embed and keeps the profile tab in place (#2066)", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/owner-1"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect((await screen.findByTestId("athlete-page")).getAttribute("data-me")).toBe("owner-1");

    // 프로필 화면에서 「프로필」 탭을 눌러도 앱으로 넘기지 않는다 — 종전에는 앱이 웹을 바깥 브라우저로 열었다.
    fireEvent.click(screen.getByRole("link", { name: "profile tab" }));
    expect(screen.getByTestId("athlete-page")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative" || item.type === "navigation.openExternal")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "gear tab" }));
    expect(await screen.findByTestId("pane-equipment")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "장비" })).toHaveAttribute("aria-current", "page");
    // 장비 ↔ 연간 기록도 임베드 안에서 오간다.
    fireEvent.click(screen.getByRole("link", { name: "연간 기록" }));
    expect(await screen.findByTestId("year-recap-page")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "장비" }));
    expect(await screen.findByTestId("pane-equipment")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "프로필" }));
    expect(await screen.findByTestId("athlete-page")).toBeInTheDocument();
    expect(screen.queryByTestId("pane-equipment")).toBeNull();
    expect(bridge.sent.some(item => item.type === "navigation.openNative" || item.type === "navigation.openExternal")).toBe(false);
  });

  it("does not show records before the host hands over auth or to a signed-out viewer", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/owner-1/records"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(bridge.sent.some(item => item.type === "bootstrap.ready")).toBe(true));
    expect(screen.queryByTestId("year-recap-page")).toBeNull();
    await authorize(bridge, { contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    const page = await screen.findByTestId("athlete-page");
    expect(page.getAttribute("data-me")).toBe("");
    expect(screen.queryByTestId("year-recap-page")).toBeNull();
  });

  it("does not show records on another rider's profile embed", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/rider-1/records"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    const page = await screen.findByTestId("athlete-page");
    expect(page.getAttribute("data-me")).toBe("");
    expect(screen.queryByTestId("year-recap-page")).toBeNull();
  });

  it("does not open the reserved me path as an athlete profile", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/athlete/me"]}>
        <Routes>
          <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("embedded-athlete-profile")).toBeInTheDocument();
    expect(screen.queryByTestId("athlete-page")).toBeNull();
    // 연결 문제로 오해하지 않게 「프로필을 찾을 수 없어요」로 바로잡는다(해결 경로가 없어 누를 수 없음).
    expect(screen.getByRole("alert")).toHaveTextContent("프로필을 찾을 수 없어요.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("연결 상태를 확인");
  });

  it("opens a public segment detail as a guest, keeps the same segment inside the embed and hands other links to the app", async () => {
    mocks.state.currentUser = null;
    simulateLogout();
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/segments/seg-1"]}>
        <Routes>
          <Route path="/:lang/embed/segments/:segmentId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="segment-detail" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: null }, requestId: "auth-1" });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("embedded-segment-detail")).toBeInTheDocument();
    expect(await screen.findByTestId("segment-page")).toBeInTheDocument();
    await waitFor(() => expect(bridge.sent).toContainEqual({ type: "surface.ready", payload: { surface: "segment-detail" }, requestId: undefined }));
    expect(bridge.sent.some(item => item.type === "surface.error")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "ranking tab" }));
    expect(await screen.findByTestId("segment-page")).toBeInTheDocument();
    expect(bridge.sent.some(item => item.type === "navigation.openNative")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "other segment" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/segment/seg-2" }, requestId: undefined });
    fireEvent.click(screen.getByRole("link", { name: "course" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/course/course-1" }, requestId: undefined });
  });

  it("opens the course detail for a signed-in app session too", async () => {
    const bridge = createFakeBridge();
    render(
      <MemoryRouter initialEntries={["/ko/embed/courses/course-1"]}>
        <Routes>
          <Route path="/:lang/embed/courses/:courseId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="course-detail" />} />
        </Routes>
      </MemoryRouter>,
    );
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    expect(bridge.sent).toContainEqual({ type: "auth.state", payload: { uid: "owner-1" }, requestId: "auth-1" });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    expect(await screen.findByTestId("course-page")).toBeInTheDocument();
  });

  it("hands detail and other-hub links to the app, keeps explore list links in the WebView, and opens external links outside", async () => {
    const bridge = createFakeBridge();
    renderHub(bridge, "explore");
    await authorize(bridge, { expectedUid: "owner-1", contractVersion: 1 });
    act(() => bridge.emit(message("host.sessionAccepted", accepted)));
    await screen.findByTestId("explore-surface");

    fireEvent.click(screen.getByRole("link", { name: "club detail" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openNative", payload: { path: "/ko/club/club-1" }, requestId: undefined });

    const before = bridge.sent.length;
    fireEvent.click(screen.getByRole("link", { name: "events tab" }));
    expect(bridge.sent.slice(before).some(item => item.type === "navigation.openNative")).toBe(false);

    fireEvent.click(screen.getByRole("link", { name: "events router link" }));
    expect(screen.getByTestId("hub-history")).toHaveTextContent(/REPLACE .*type=ride.*hubPage=events keep/);

    fireEvent.click(screen.getByRole("link", { name: "external" }));
    expect(bridge.sent).toContainEqual({ type: "navigation.openExternal", payload: { url: "https://example.com/rules" }, requestId: undefined });
    fireEvent.click(screen.getByRole("link", { name: "localized manual" }));
    expect(bridge.sent).toContainEqual({
      type: "navigation.openExternal",
      payload: { url: window.location.origin + "/web-manual/ja/ch06-advanced.html#s6-3" },
      requestId: undefined,
    });

    // 앱은 일정 파일을 저장하지 못하므로 같은 origin 모임 주소를 외부 브라우저로 넘긴다.
    const meetingStart = bridge.sent.length;
    fireEvent.click(screen.getByRole("link", { name: /브라우저|browser/i }));
    expect(bridge.sent.slice(meetingStart).filter(item => item.type.startsWith("navigation.open"))).toEqual([{
      type: "navigation.openExternal",
      payload: { url: expect.stringMatching(new RegExp(`^${window.location.origin}/(ko|en)/club/club-1/meetings/meeting-1$`)) },
      requestId: undefined,
    }]);
  });
});
