import { EmbeddedHostCapabilitiesContext, EmbeddedNavigationContext } from "../../embedded/EmbeddedNavigationContext";
import { getCurrentUser, mockSignInWithPopup, mockCallableInvocations, setCallableImplementation, setCallableResult, setDocData, simulateLogin } from "../../__tests__/mocks/firebase";
import { track } from "../../services/analytics";
import { clearMeetingInvite, saveMeetingSession, stashMeetingInvite } from "../../features/group/meetingInviteEntry";
import type { MeetingInviteSummary } from "../../features/group/meetingInviteApi";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Link, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { FirebaseServicesProvider, useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import ClubMeetingPage from "./ClubMeetingPage";
import { loadSavedCourse } from "../../features/club-preparation/courseCatalog";
import { writeDraft } from "../../features/club-preparation/meetingDrafts";
import { meetingCapacityImpact, type MeetingCapacityImpact } from "../../features/club-preparation/MeetingCapacityPreview";
import { newClubMeeting } from "../../features/club-preparation/meetingCopy";
import {
  cancelClubMeeting,
  clubMeetingAttendance,
  finishClubMeeting,
  setClubMeetingRecruitment,
  createClubMeeting,
  listClubMeetings,
  updateClubMeeting,
  type ClubMeetingSnapshot,
} from "../../services/clubMeetings";
const control = vi.hoisted(() => ({
  getRecap: vi.fn(),
  role: "member" as string | null,
  data: null as ClubMeetingSnapshot | null,
  error: null as unknown,
  loading: false,
  roleLoading: false,
  groupLoading: false,
  reload: vi.fn(),
  retryRole: vi.fn(),
  loadOlderNotices: vi.fn(),
  form: null as null | {
    initial: ReturnType<typeof newClubMeeting>;
    reopenDraft?: ReturnType<typeof newClubMeeting>;
    initialRevision?: number;
    onSave: (
      meeting: ReturnType<typeof newClubMeeting>,
      revision?: number,
      originalCourseId?: string,
      capacityReview?: MeetingCapacityImpact,
    ) => Promise<void>;
  },
}));
vi.mock("../../services/analytics", async original => ({
  ...await original<typeof import("../../services/analytics")>(), track: vi.fn(),
}));
vi.mock("../../hooks/useGroup", () => ({
  useGroup: () => ({
    group: control.groupLoading ? null : { id: "club", name: "Club", creatorId: "owner" },
    loading: control.groupLoading,
  }),
  useGroupMemberRole: () => ({
    role: control.roleLoading ? null : control.role, loading: control.roleLoading, retry: control.retryRole,
  }),
  usePendingGroupRequestIds: () => new Set<string>(),
}));
vi.mock("../../features/club-preparation/useClubMeeting", () => ({
  useClubMeeting: () => ({
    data: control.loading ? null : control.data,
    loading: control.loading,
    error: control.error,
    reload: control.reload,
    refreshCurrentPage: control.reload,
    loadOlderNotices: control.loadOlderNotices,
  }),
}));
vi.mock("../../features/club-preparation/courseCatalog", async original => ({
  ...await original<typeof import("../../features/club-preparation/courseCatalog")>(),
  loadSavedCourse: vi.fn(),
}));
vi.mock("../../features/club-preparation/MeetingForm", () => ({
  default: (props: NonNullable<typeof control.form>) => {
    control.form = props;
    return (
      <button onClick={() => void props.onSave(props.initial, 3)}>
        서버 저장
      </button>
    );
  },
}));
vi.mock("../../features/club-preparation/CoursePreview", () => ({
  default: (props: { onPrepareCourse?: () => void }) =>
    props.onPrepareCourse ? <button onClick={props.onPrepareCourse}>주행 경로를 준비해주세요</button> : null,
  CourseSummary: () => null,
}));
vi.mock("../../features/club-preparation/share/meetingRecapCard", () => ({
  drawMeetingRecapCard: vi.fn(async () => document.createElement("canvas")),
}));
vi.mock("../../features/activity/share/activityShareCard", () => ({
  canvasToPng: vi.fn(async () => new Blob(["demo"], { type: "image/png" })),
}));
vi.mock("../../components/group/GroupSubNav", () => ({ default: () => null }));
vi.mock("../../services/clubMeetings", async original => { const api = {
  getClubMeetingRecap: control.getRecap,
  listClubMeetings: vi.fn(async () => ({ meetings: [], nextCursor: null })),
  getClubMeetingDiscord: vi.fn(async () => ({available:false})),
  createClubMeeting: vi.fn(async () => ({ eventId: "created" })),
  updateClubMeeting: vi.fn(async () => ({ revision: 4 })),
  clubMeetingAttendance: vi.fn(async () => ({ status: "none" })),
  setClubMeetingRecruitment: vi.fn(),
  cancelClubMeeting: vi.fn(),
  finishClubMeeting: vi.fn(async () => ({success: true})),
  publishClubMeetingNotice: vi.fn(),
  confirmClubMeetingNotice: vi.fn(),
}; return { ...await original<typeof import("../../services/clubMeetings")>(), ...api, createClubMeetingsApi: () => api }; });
const registration = {
  memberId: "test-uid",
  status: "joined" as const,
  order: 1,
  payment: "unpaid" as const,
  refundDue: 0,
  refunded: 0,
  outbound: "자전거",
  inbound: "기차",
  joinId: "main",
};
function show(mode: "new" | "detail" | "edit", route?: string, options: {
  authenticated?: boolean;
  host?: (path: string) => void;
  capabilities?: string[];
  nextRoute?: string;
  services?: FirebaseServices;
} = {}) {
  const page = () => (
    <EmbeddedNavigationContext.Provider value={options.host ?? null}>
    <EmbeddedHostCapabilitiesContext.Provider value={options.capabilities ?? []}>
    {options.nextRoute && <Link to={options.nextRoute}>다른 모임 열기</Link>}
    <Routes>
      <Route
        path={`/:lang/club/:groupId/meetings/${mode === "new" ? "new" : ":meetingId" + (mode === "edit" ? "/edit" : "")}`}
        element={<ClubMeetingPage mode={mode} />}
      />
      <Route
        path="/:lang/embed/clubs/:groupId/meetings/:meetingId"
        element={<ClubMeetingPage mode="detail" />}
      />
      <Route
        path="/:lang/club/:groupId/meetings/created"
        element={<p>생성 완료</p>}
      />
    </Routes>
    </EmbeddedHostCapabilitiesContext.Provider>
    </EmbeddedNavigationContext.Provider>
  );
  const content = () => options.services
    ? <FirebaseServicesProvider services={options.services}>{page()}</FirebaseServicesProvider>
    : page();
  const view = renderWithProviders(content(),
    {
      route:
        route ??
        `/ko/club/club/meetings/${mode === "new" ? "new" : "event" + (mode === "edit" ? "/edit" : "")}`,
      authenticated: options.authenticated ?? true,
    },
  );
  return { ...view, rerenderPage: () => view.rerender(content()) };
}
beforeEach(() => {
  localStorage.clear();
  control.role = "member";
  control.data = null;
  control.error = null;
  control.loading = false;
  control.roleLoading = false;
  control.groupLoading = false;
  control.form = null;
  vi.clearAllMocks();
  control.reload.mockReset().mockResolvedValue(undefined);
  vi.mocked(listClubMeetings).mockReset().mockResolvedValue({ meetings: [], nextCursor: null });
  control.getRecap.mockReset().mockResolvedValue({ state: "processing" });
  setCallableResult("getClubMeetingInviteSummary", { data: {
    status: "open", title: "Weekend ride", clubName: "Private club", startTimeMs: 1893560400000,
    course: { venue: "outdoor", distanceKm: 0, elevationGainM: 200 },
  } });
  // 기본은 경기가 없는 모임이다. 공용 목의 빈 응답은 조회 실패 화면을 만든다.
  setCallableImplementation("getClubMeetingIndoorRace", () =>
    Promise.reject(Object.assign(new Error("none"), { code: "functions/not-found" })));
});
afterEach(() => {
  clearMeetingInvite("club");
  window.history.replaceState(null, "", "/");
});

describe("meeting link access", () => {
  afterEach(() => vi.restoreAllMocks());

  function invite() {
    window.history.replaceState(null, "", "/ko/m/club/event?invite=ABCD2345");
    stashMeetingInvite();
  }

  function visibility(state: "hidden" | "visible") {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  }

  function summaryCalls() {
    return mockCallableInvocations.filter(call => call.name === "getClubMeetingInviteSummary");
  }

  function pendingSummary() {
    let resolve!: (value: { data: MeetingInviteSummary }) => void;
    let reject!: (reason: Error) => void;
    const response = new Promise<{ data: MeetingInviteSummary }>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    setCallableImplementation("getClubMeetingInviteSummary", () => response);
    return { resolve, reject };
  }

  function resumeTab() {
    act(() => visibility("hidden"));
    return act(async () => visibility("visible"));
  }

  it("refreshes a cancelled invitation once when the tab and page resume", async () => {
    control.role = null;
    show("detail", undefined, { authenticated: false });
    expect(await screen.findByRole("button", { name: "참석하기" })).toBeEnabled();
    expect(summaryCalls()).toHaveLength(1);

    setCallableResult("getClubMeetingInviteSummary", { data: { status: "cancelled" } });
    act(() => visibility("hidden"));
    expect(screen.queryByText("Weekend ride")).toBeNull();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    await act(async () => {
      visibility("visible");
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("취소된 모임이에요.")).toBeVisible();
    expect(screen.queryByText("Weekend ride")).toBeNull();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 600)); });
    expect(summaryCalls()).toEqual(Array.from({ length: 2 }, () => ({
      name: "getClubMeetingInviteSummary", data: { groupId: "club", meetingId: "event" },
    })));
  });

  it("ignores focus and normal pageshow, then checks once on a persisted pageshow alone", async () => {
    control.role = null;
    const view = show("detail", undefined, { authenticated: false });
    await screen.findByText("Weekend ride");
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pageshow"));
      window.dispatchEvent(new Event("focus"));
      visibility("visible");
    });
    expect(summaryCalls()).toHaveLength(1);

    setCallableResult("getClubMeetingInviteSummary", { data: { status: "deleted" } });
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(await screen.findByText("삭제된 모임이에요.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    expect(summaryCalls()).toHaveLength(2);
    view.unmount();
    await resumeTab();
    expect(summaryCalls()).toHaveLength(2);
  });

  it("waits for visibility after a hidden cache restore and displays the new departure time", async () => {
    control.role = null;
    show("detail", undefined, { authenticated: false });
    const format = new Intl.DateTimeFormat("ko", { dateStyle: "long", timeStyle: "short" });
    const oldTime = format.format(1893560400000);
    const newTime = format.format(1893646800000);
    expect(await screen.findByText(oldTime)).toBeVisible();
    act(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    expect(screen.queryByText(oldTime)).toBeNull();

    await act(async () => {
      visibility("hidden");
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    expect(summaryCalls()).toHaveLength(1);
    const latest = pendingSummary();
    await act(async () => visibility("visible"));
    expect(summaryCalls()).toHaveLength(2);
    expect(screen.queryByText("거리 0 km")).toBeNull();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();

    await act(async () => latest.resolve({ data: {
      status: "open", title: "Weekend ride", clubName: "Private club", startTimeMs: 1893646800000,
    } }));
    expect(screen.getByText(newTime)).toBeVisible();
    expect(screen.queryByText(oldTime)).toBeNull();
    expect(screen.queryByText("거리 0 km")).toBeNull();
    expect(screen.getByRole("button", { name: "참석하기" })).toBeEnabled();
  });

  it.each([
    ["finished", "종료된 모임이에요."],
    ["not-found", "이 초대 또는 모임을 이용할 수 없어요."],
  ] as const)("shows the latest %s state after returning", async (status, notice) => {
    control.role = null;
    show("detail", undefined, { authenticated: false });
    await screen.findByRole("button", { name: "참석하기" });
    setCallableImplementation("getClubMeetingInviteSummary", () => {
      if (status === "not-found") throw Object.assign(new Error("gone"), { code: "functions/not-found" });
      return { data: { status } };
    });
    await resumeTab();
    expect(screen.getByText(notice)).toBeVisible();
    expect(screen.queryByText("Weekend ride")).toBeNull();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it.each(["success", "failure"] as const)("discards an earlier %s after another return", async outcome => {
    control.role = null;
    show("detail");
    await screen.findByText("Weekend ride");
    const old = pendingSummary();
    await resumeTab();
    expect(summaryCalls()).toHaveLength(2);
    setCallableImplementation("getClubMeetingInviteSummary", () => ({ data: { status: "cancelled" } }));
    await resumeTab();
    expect(summaryCalls()).toHaveLength(3);
    await act(async () => {
      if (outcome === "success") old.resolve({ data: {
        status: "open", title: "Expired departure", clubName: "Club", startTimeMs: 1893560400000,
      } });
      else old.reject(new Error("old request failed"));
    });
    expect(screen.getByText("취소된 모임이에요.")).toBeVisible();
    expect(screen.queryByText("Expired departure")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  });

  it("checks a new meeting independently of a pending summary for the previous link", async () => {
    control.role = null;
    const previous = pendingSummary();
    show("detail", undefined, { authenticated: false, nextRoute: "/ko/club/next-club/meetings/next-event" });
    await waitFor(() => expect(summaryCalls()).toHaveLength(1));
    setCallableImplementation("getClubMeetingInviteSummary", () => ({ data: {
      status: "open", title: "Next club ride", clubName: "Next club", startTimeMs: 1893560400000,
    } }));
    fireEvent.click(screen.getByRole("link", { name: "다른 모임 열기" }));
    expect(await screen.findByText("Next club ride")).toBeVisible();
    await act(async () => previous.resolve({ data: { status: "cancelled" } }));
    expect(screen.getByText("Next club ride")).toBeVisible();
    expect(screen.queryByText("취소된 모임이에요.")).toBeNull();
    expect(summaryCalls().map(call => call.data)).toEqual([
      { groupId: "club", meetingId: "event" },
      { groupId: "next-club", meetingId: "next-event" },
    ]);
  });

  it("loads only after a hidden mount becomes visible and discards a response from replaced services", async () => {
    control.role = null;
    visibility("hidden");
    const old = pendingSummary();
    // Keep the provider mounted when changing the service instance for the same link.
    let services!: FirebaseServices;
    function CaptureServices() {
      services = useFirebaseServices();
      return null;
    }
    const probe = renderWithProviders(<CaptureServices />);
    probe.unmount();
    const options = { authenticated: false, services };
    const view = show("detail", undefined, options);
    expect(summaryCalls()).toHaveLength(0);
    await act(async () => visibility("visible"));
    expect(summaryCalls()).toHaveLength(1);

    setCallableImplementation("getClubMeetingInviteSummary", () => ({ data: { status: "finished" } }));
    options.services = { ...services };
    view.rerenderPage();
    expect(await screen.findByText("종료된 모임이에요.")).toBeVisible();
    await act(async () => old.reject(new Error("old services failed")));
    expect(screen.getByText("종료된 모임이에요.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(summaryCalls()).toHaveLength(2);
  });

  it("shows a summary error and allows retry while preserving the approval result", async () => {
    control.role = null;
    setDocData("users/test-uid/group_requests/pending", { groupId: "club", status: "pending" });
    saveMeetingSession({ groupId: "club", meetingId: "event", at: Date.now(), uid: "test-uid", requestId: "applied",
      result: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" },
    });
    show("detail");
    const approval = "승인되면 자동으로 참석 처리돼요.";
    expect(await screen.findByText(approval)).toBeVisible();
    setCallableImplementation("getClubMeetingInviteSummary", () => {
      throw Object.assign(new Error("offline"), { code: "functions/unavailable" });
    });
    await resumeTab();
    expect(screen.getByText("모임 정보를 불러오지 못했어요.")).toBeVisible();
    expect(screen.queryByText("Weekend ride")).toBeNull();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();

    const latest = pendingSummary();
    const retry = screen.getByRole("button", { name: "다시 시도" });
    await act(async () => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    expect(summaryCalls()).toHaveLength(3);
    expect(screen.queryByText(approval)).toBeNull();
    await act(async () => latest.resolve({ data: {
      status: "live", title: "Weekend ride", clubName: "Club", startTimeMs: 1893560400000,
    } }));
    expect(screen.getByText("이미 시작한 모임이에요.")).toBeVisible();
    expect(screen.getByText(approval)).toBeVisible();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    expect(mockCallableInvocations.some(call => call.name === "joinGroupAndAttendMeeting")).toBe(false);
  });

  it("keeps an invite login pending during refresh and permits a new attempt after cancellation", async () => {
    control.role = null;
    invite();
    show("detail", undefined, { authenticated: false });
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    expect(await screen.findByRole("dialog")).toBeVisible();
    await resumeTab();
    expect(summaryCalls()).toHaveLength(2);
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByRole("button", { name: "참석하기", hidden: true })).toBeDisabled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "닫기" }));
    const attend = await screen.findByRole("button", { name: "참석하기" });
    await waitFor(() => expect(attend).toBeEnabled());
    fireEvent.click(attend);
    expect(await screen.findByRole("dialog")).toBeVisible();
    expect(mockCallableInvocations.some(call => call.name === "joinGroupAndAttendMeeting")).toBe(false);
  });

  it("shows a private meeting summary and submits once after an explicit click and login", async () => {
    control.role = null;
    invite();
    setCallableResult("joinGroupAndAttendMeeting", { data: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" } });
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false,
      meeting: { ...newClubMeeting(), place: "Private meeting point", title: "Members-only details" }, members: [] };
    show("detail", undefined, { authenticated: false });
    const attend = await screen.findByRole("button", { name: "참석하기" });
    expect(screen.getByText("Weekend ride")).toBeInTheDocument();
    expect(screen.getByText("거리 0 km")).toBeInTheDocument();
    expect(screen.queryByText("Private meeting point")).toBeNull();
    expect(mockCallableInvocations.filter(call => call.name.startsWith("joinGroup"))).toEqual([]);
    fireEvent.click(attend);
    mockSignInWithPopup.mockImplementationOnce(async () => {
      simulateLogin({ uid: "test-uid", isAnonymous: false });
      return { user: getCurrentUser() };
    });
    fireEvent.click(await screen.findByRole("button", { name: "Google로 계속하기" }));
    expect(await screen.findByText("승인되면 자동으로 참석 처리돼요.")).toBeInTheDocument();
    expect(mockCallableInvocations.filter(call => call.name === "joinGroupAndAttendMeeting")).toEqual([{
      name: "joinGroupAndAttendMeeting",
      data: { groupId: "club", meetingId: "event", requestId: expect.any(String), route: "invite_code", code: "ABCD-2345" },
    }]);
    expect(vi.mocked(track).mock.calls.filter(([event]) => event.startsWith("meeting_invite_"))).toEqual([
      ["meeting_invite_view", { membership: "signed_out" }],
      ["meeting_invite_attend_click", undefined],
      ["meeting_invite_login_complete", undefined],
    ]);
  });

  it("does not submit under a tab-wide auth change without the invite login completing", async () => {
    control.role = null;
    invite();
    show("detail", undefined, { authenticated: false });
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    const signedOut = pendingSummary();
    await resumeTab();
    expect(summaryCalls()).toHaveLength(2);
    setCallableImplementation("getClubMeetingInviteSummary", () => ({ data: {
      status: "open", title: "New account's ride", clubName: "Club", startTimeMs: 1893560400000,
    } }));
    act(() => simulateLogin({ uid: "other-account", isAnonymous: false }));
    expect(await screen.findByRole("button", { name: "참석하기" })).toBeEnabled();
    await act(async () => signedOut.resolve({ data: { status: "cancelled" } }));
    expect(screen.getByText("New account's ride")).toBeVisible();
    expect(mockCallableInvocations.filter(call => call.name === "joinGroupAndAttendMeeting")).toEqual([]);
  });

  it("records confirmed conversions and refreshes membership after an ordinary member's token is used", async () => {
    control.role = null;
    const token = "A_-b" + "x".repeat(39);
    window.history.replaceState(null, "", `/ko/m/club/event?invite=${token}`);
    stashMeetingInvite();
    setCallableResult("joinGroupAndAttendMeeting", { data: { membership: "active", attendance: "attending" } });
    show("detail");
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    expect(await screen.findByText("참석이 확정됐어요.")).toBeInTheDocument();
    expect(mockCallableInvocations).toContainEqual({ name: "joinGroupAndAttendMeeting",
      data: { groupId: "club", meetingId: "event", requestId: expect.any(String), route: "meeting_link", token } });
    expect(control.retryRole).toHaveBeenCalled();
    expect(vi.mocked(track).mock.calls.filter(([event]) => event.startsWith("meeting_invite_"))).toEqual([
      ["meeting_invite_view", { membership: "nonmember" }],
      ["meeting_invite_attend_click", undefined],
      ["meeting_invite_join_complete", { route: "meeting_link" }],
      ["meeting_invite_attendance_complete", undefined],
    ]);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(token);
  });

  it("uses the current attendance record instead of the saved invite outcome after cancellation", async () => {
    saveMeetingSession({ groupId: "club", meetingId: "event", at: Date.now(), uid: "test-uid", requestId: "applied",
      result: { membership: "active", attendance: "attending" },
    });
    const meeting = { ...newClubMeeting(), title: "Ride with a cancelled attendance" };
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false,
      meeting: { ...meeting, registrations: [registration] }, members: [] };
    const first = show("detail");
    expect(await screen.findByText("참석이 확정됐어요.")).toBeInTheDocument();
    first.unmount();
    control.data = { ...control.data, meeting: { ...meeting, registrations: [] } };
    show("detail");
    expect(await screen.findByRole("heading", { name: meeting.title })).toBeInTheDocument();
    expect(screen.queryByText("참석이 확정됐어요.")).toBeNull();
  });

  it("uses the cancelled meeting state over a saved pending approval result", async () => {
    control.role = null;
    saveMeetingSession({ groupId: "club", meetingId: "event", at: Date.now(), uid: "test-uid", requestId: "applied",
      result: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" },
    });
    show("detail");
    expect(await screen.findByText("승인되면 자동으로 참석 처리돼요.")).toBeVisible();
    setCallableResult("getClubMeetingInviteSummary", { data: { status: "cancelled" } });
    await resumeTab();
    expect(await screen.findByText("취소된 모임이에요.")).toBeInTheDocument();
    expect(screen.queryByText("승인되면 자동으로 참석 처리돼요.")).toBeNull();
  });

  it.each(["meeting_link", "public"])("refreshes a rejected %s request when returning to the tab", async source => {
    control.role = null;
    const requestPath = "users/test-uid/group_requests/pending";
    setDocData(requestPath, { groupId: "club", status: "pending" });
    saveMeetingSession({ groupId: "club", meetingId: "event", at: Date.now(), uid: "test-uid", requestId: "applied",
      result: { membership: "pending", attendance: "pending_approval", joinRequestId: "pending" },
    });
    show("detail");
    expect(await screen.findByText("Weekend ride")).toBeInTheDocument();
    expect(screen.getByText("승인되면 자동으로 참석 처리돼요.")).toBeInTheDocument();
    await act(async () => {
      setDocData(requestPath, { groupId: "club", status: "rejected", source });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(screen.queryByText("승인되면 자동으로 참석 처리돼요.")).toBeNull());
    const attend = screen.queryByRole("button", { name: "참석하기" });
    if (source === "public") expect(attend).toBeEnabled();
    else expect(attend).toBeNull();
    expect(mockCallableInvocations.some(call => call.name === "joinGroupAndAttendMeeting")).toBe(false);
  });

  it("allows a signed-out member to log in for a meeting already in progress without submitting attendance", async () => {
    control.role = null;
    invite();
    setCallableResult("getClubMeetingInviteSummary", { data: {
      status: "live", title: "Weekend ride", clubName: "Club", startTimeMs: Date.now(),
    } });
    show("detail", undefined, { authenticated: false });
    fireEvent.click(await screen.findByRole("button", { name: "로그인", exact: true }));
    mockSignInWithPopup.mockImplementationOnce(async () => {
      control.role = "member";
      control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false, rideStatus: "LIVE",
        meeting: { ...newClubMeeting(), title: "Member meeting detail" }, members: [] };
      simulateLogin({ uid: "test-uid", isAnonymous: false });
      return { user: getCurrentUser() };
    });
    fireEvent.click(await screen.findByRole("button", { name: "Google로 계속하기" }));
    expect(await screen.findByRole("heading", { name: "Member meeting detail" })).toBeInTheDocument();
    expect(mockCallableInvocations.some(call => call.name === "joinGroupAndAttendMeeting")).toBe(false);
  });

  it("does not fall back to public joining when the saved invite expires", async () => {
    control.role = null;
    saveMeetingSession({ groupId: "club", meetingId: "event", at: Date.now() - 3_600_001, code: "ABCD2345" });
    show("detail");
    expect(await screen.findByText("Weekend ride")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("ABCD2345");
    expect(mockCallableInvocations.some(call => call.name === "joinGroupAndAttendMeeting")).toBe(false);
  });

  it("retries a lost response with the original invite credential and request ID", async () => {
    control.role = null;
    invite();
    setCallableImplementation("joinGroupAndAttendMeeting", () => {
      throw Object.assign(new Error("timeout"), { code: "functions/deadline-exceeded" });
    });
    show("detail");
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    await screen.findByRole("button", { name: "다시 시도" });
    setCallableResult("getClubMeetingInviteSummary", { data: {
      status: "live", title: "Weekend ride", clubName: "Club", startTimeMs: 1893560400000,
    } });
    await resumeTab();
    expect(screen.getByText("이미 시작한 모임이에요.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(mockCallableInvocations.filter(call => call.name === "joinGroupAndAttendMeeting")).toHaveLength(1);
    setCallableResult("getClubMeetingInviteSummary", { data: {
      status: "open", title: "Weekend ride", clubName: "Club", startTimeMs: 1893560400000,
    } });
    await resumeTab();
    const retry = screen.getByRole("button", { name: "다시 시도" });
    setCallableImplementation("joinGroupAndAttendMeeting", () => ({
      data: { membership: "active", attendance: "attending" },
    }));
    fireEvent.click(retry);
    expect(await screen.findByText("참석이 확정됐어요.")).toBeInTheDocument();
    const calls = mockCallableInvocations.filter(call => call.name === "joinGroupAndAttendMeeting");
    expect(calls).toHaveLength(2);
    expect(calls[1]?.data).toEqual(calls[0]?.data);
    expect(calls[1]?.data).toMatchObject({ route: "invite_code", code: "ABCD-2345" });
  });

  it("opens the member detail even when an old invitation contains an invalid credential", async () => {
    window.history.replaceState(null, "", "/ko/m/club/event?invite=malformed-token");
    stashMeetingInvite();
    const meeting = { ...newClubMeeting(), title: "Member meeting detail" };
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false, meeting, members: [] };
    show("detail");
    expect(await screen.findByRole("heading", { name: meeting.title })).toBeInTheDocument();
    expect(mockCallableInvocations.filter(call => call.name === "joinGroupAndAttendMeeting")).toEqual([]);
  });

  it("discards an expired credential without falling back to public joining", async () => {
    control.role = null;
    invite();
    setCallableImplementation("joinGroupAndAttendMeeting", () => {
      throw Object.assign(new Error("expired"), { code: "functions/not-found" });
    });
    show("detail");
    fireEvent.click(await screen.findByRole("button", { name: "참석하기" }));
    expect(await screen.findByText("이 초대 또는 모임을 이용할 수 없어요.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "참석하기" })).toBeNull();
    expect(mockCallableInvocations.filter(call => call.name.startsWith("joinGroup"))).toHaveLength(1);
  });

  it.each([
    ["indoor", "OPEN", "joined", true, true],
    ["outdoor", "LIVE", "joined", true, true],
    ["outdoor", "OPEN", "waiting", true, false],
    ["outdoor", "OPEN", "offered", true, false],
    ["indoor", "FINISHED", "joined", true, false],
    ["indoor", "CANCELLED", "joined", true, false],
    ["outdoor", "OPEN", "joined", false, false],
  ] as const)("shows ride for venue=%s phase=%s registration=%s capability=%s", async (venue, rideStatus, status, capability, visible) => {
    const host = vi.fn();
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false, rideStatus,
      meeting: { ...newClubMeeting(), title: "Weekend ride", venue, registrations: [{ ...registration, status }] }, members: [] };
    show("detail", undefined, { host, capabilities: capability ? ["host.meetingRide.v1"] : [] });
    await screen.findByRole("heading", { name: "Weekend ride" });
    const button = screen.queryByRole("button", { name: "이 모임으로 주행" });
    expect(!!button).toBe(visible);
    if (button) {
      fireEvent.click(button);
      fireEvent.click(button);
      expect(host).toHaveBeenCalledExactlyOnceWith("/club/club/meetings/event/ride");
    }
  });
  it("allows the same ride request to be retried immediately after a bridge exception", async () => {
    const host = vi.fn().mockImplementationOnce(() => { throw new DOMException("bridge unavailable", "InvalidStateError"); });
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false, rideStatus: "OPEN",
      meeting: { ...newClubMeeting(), venue: "indoor", registrations: [registration] }, members: [] };
    show("detail", undefined, { host, capabilities: ["host.meetingRide.v1"] });
    const ride = await screen.findByRole("button", { name: "이 모임으로 주행" });
    fireEvent.click(ride);
    expect(screen.getByRole("alert")).toBeVisible();
    fireEvent.click(ride);
    expect(host.mock.calls).toEqual(Array.from({ length: 2 }, () => ["/club/club/meetings/event/ride"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

});

describe("실제 인증 회원의 클럽 모임 동선", () => {
  it("과거 공지 페이지 요청을 최신 페이지 재조회로 덮지 않는다", async () => {
    control.data = {eventId: "event", groupId: "club", revision: 1, isHost: true,
      noticeNextCursor: "n480", noticePageCursor: "n500", meeting: newClubMeeting(), members: []};
    show("detail");
    const older = await screen.findByRole("button", {name: "이전 공지 보기"});
    // 이전·최신 공지 이동은 공지 카드 제목 옆 아이콘 전용 버튼이다.
    for (const button of [older, screen.getByRole("button", {name: "최신 공지 보기"})]) {
      expect(button.className).toContain("ds-btn--icon-only");
      expect(button.textContent).toBe("");
      expect(button).toHaveAttribute("title", button.getAttribute("aria-label"));
      expect(button.closest(".cp-heading-with-edit")?.querySelector("h2")?.textContent).toBe("공지와 변경");
    }
    fireEvent.click(older);
    await waitFor(() => expect(control.loadOlderNotices).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", {name: "최신 공지 보기"})).not.toBeDisabled());
    expect(control.reload).not.toHaveBeenCalled();
    expect(screen.getByText(/공지 미확인 명단은 현재 표시된 공지 기준/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "최신 공지 보기"}));
    await waitFor(() => expect(control.reload).toHaveBeenCalledTimes(1));
  });
  it("일반 회원도 역할 선택 없이 생성하고 서버가 부여한 ID로 이동한다", async () => {
    show("new");
    await screen.findByRole("button", { name: "서버 저장" });
    expect(control.form?.initial.hostId).toBeUndefined();
    expect(control.form?.initial.registrations).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "서버 저장" }));
    await waitFor(() => expect(createClubMeeting).toHaveBeenCalled());
    expect(vi.mocked(createClubMeeting).mock.calls[0]![0]).toBe("club");
    expect(vi.mocked(createClubMeeting).mock.calls[0]![2]).toBeTruthy();
  });
  it("복구한 초안의 기준 revision을 서버 수정 요청에 그대로 전달한다", async () => {
    control.data = {
      eventId: "event",
      groupId: "club",
      revision: 9,
      isHost: true,
      meeting: { ...newClubMeeting(), id: "event", hostId: "test-uid" },
      members: [],
    };
    show("edit");
    await screen.findByRole("button", { name: "서버 저장" });
    expect(control.form?.initialRevision).toBe(9);
    fireEvent.click(screen.getByRole("button", { name: "서버 저장" }));
    await waitFor(() =>
      expect(updateClubMeeting).toHaveBeenCalledWith(
        "event",
        expect.any(Object),
        3,
      ),
    );
  });
  it.each(["unchanged", "revision-changed", "write-conflict"] as const)(
    "checks revision before saving a reviewed capacity change (%s)",
    async scenario => {
      const now = Date.now();
      const meeting = { ...newClubMeeting(), id: "event", capacity: 10, hostId: "test-uid" };
      const original = { eventId: "event", groupId: "club", revision: 7, isHost: true, meeting, members: [] };
      control.data = original;
      const latest = scenario === "revision-changed" ? { ...original, revision: 8 } : original;
      control.reload.mockResolvedValue(latest);
      if (scenario === "write-conflict") {
        vi.mocked(updateClubMeeting).mockRejectedValueOnce(Object.assign(new Error("Conflict"), { code: "functions/aborted" }));
      }
      show("edit");
      await screen.findByRole("button", { name: "서버 저장" });
      const form = control.form!;
      const draft = { ...form.initial, capacity: 16, title: "Edited title" };
      const review = meetingCapacityImpact(form.initial, 16, now);
      expect(review).toBeDefined();
      await act(async () => {
        const save = form.onSave(draft, 7, undefined, review);
        if (scenario === "unchanged") await save;
        else await expect(save).rejects.toThrow();
      });
      if (scenario === "revision-changed") expect(updateClubMeeting).not.toHaveBeenCalled();
      else expect(updateClubMeeting).toHaveBeenCalledExactlyOnceWith("event", draft, 7);
    },
  );
  it("주최 권한과 자신의 참석 취소를 독립적으로 처리하고 합류 계획은 주최자에게만 보여준다", async () => {
    control.data = {
      eventId: "event",
      groupId: "club",
      revision: 1,
      isHost: true,
      meeting: {
        ...newClubMeeting(),
        id: "event",
        hostId: "test-uid",
        title: "실제 모임",
        registrations: [registration],
      },
      members: [{ id: "test-uid", name: "실제 회원" }],
    };
    show("detail");
    expect(await screen.findByText("합류·이동 현황")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "참석 취소" }));
    await waitFor(() =>
      expect(clubMeetingAttendance).toHaveBeenCalledWith("event", "cancel"),
    );
    // 모임 수정은 운영 바로가기 줄이 아니라 제목 옆 연필 아이콘이다.
    const edit = screen.getByRole("button", { name: "모임 수정" });
    expect(edit.className).toContain("ds-btn--icon-only");
    expect(edit.closest(".cp-hero-title")?.querySelector("h1")?.textContent).toBe("실제 모임");
  });
  it("새로고침은 아이콘 버튼이고 다시 읽는 동안 로딩 상태를 보여준다", async () => {
    let finish: () => void = () => {};
    control.reload.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false,
      meeting: { ...newClubMeeting(), id: "event", title: "실제 모임" }, members: [] };
    show("detail");
    const refresh = await screen.findByRole("button", { name: "새로고침" });
    expect(refresh.className).toContain("ds-btn--icon-only");
    fireEvent.click(refresh);
    expect(control.reload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(refresh).toHaveAttribute("aria-busy", "true"));
    finish();
    await waitFor(() => expect(refresh).not.toHaveAttribute("aria-busy"));
  });
  it("모임 상세에 실내 실외 구분을 보여주고 실외 모임에는 집결 장소 지도 버튼을 두며 실내 함께 타기 안내를 숨긴다", async () => {
    const meeting = {
      ...newClubMeeting(),
      id: "event",
      hostId: "test-uid",
      title: "실외 모임",
      venue: "outdoor" as const,
      place: "사당역 4번 출구",
      registrations: [registration],
      courseTrack: { fileName: "a.gpx", distanceKm: 1, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127.01 }] },
    };
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: true, meeting, members: [{ id: "test-uid", name: "실제 회원" }] };
    show("detail");
    expect(await screen.findByText("실외 모임", { selector: ".ds-chip, .ds-chip *" })).toBeInTheDocument();
    expect(screen.queryByText("실내에서 함께 타기")).toBeNull();
    const maps = within(screen.getByRole("group", { name: "집결 장소를 지도 앱에서 보기" }));
    expect(maps.getByRole("link", { name: "카카오맵" })).toHaveAttribute("href", `https://map.kakao.com/link/search/${encodeURIComponent("사당역 4번 출구")}`);
    expect(maps.getByRole("link", { name: "네이버 지도" })).toHaveAttribute("href", `https://map.naver.com/p/search/${encodeURIComponent("사당역 4번 출구")}`);
  });
  it("예전 모임의 집결 장소 좌표를 숫자 대신 읽을 수 있는 문구로 보여주고 지도 버튼은 그 좌표를 연다", async () => {
    const place = "37.12345, 127.12345";
    const meeting = {
      ...newClubMeeting(),
      id: "event",
      hostId: "test-uid",
      title: "예전 모임",
      venue: "outdoor" as const,
      place,
      joins: [{ id: "main", place, time: "08:00" }, { id: "second", place: "강변공원", time: "08:30" }],
      registrations: [{ ...registration, joinId: "main" }],
      courseSource: { kind: "gpx" as const, name: "a" },
      courseTrack: { fileName: "a.gpx", distanceKm: 1, points: [{ lat: 37.12345, lon: 127.12345 }, { lat: 37.13, lon: 127.13 }] },
    };
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: true, meeting, members: [{ id: "test-uid", name: "실제 회원" }] };
    show("detail");
    expect(await screen.findByText("코스 출발 지점", { selector: ".cp-meeting-place" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(place);
    expect(screen.getByText("08:00 · 코스 출발 지점")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "카카오맵" })).toHaveAttribute("href", expect.stringMatching(/,37\.12345,127\.12345$/));
  });
  it("비회원에게 작성 동작을 제공하지 않는다", async () => {
    control.role = null;
    show("new");
    expect(
      await screen.findByText("현재 활동 중인 클럽 회원만 이용할 수 있어요."),
    ).toBeInTheDocument();
    expect(control.form).toBeNull();
  });
  it("실내 참가 방법과 비용 기준은 필요할 때 열고 닫으며 예상 금액은 바로 확인한다", async () => {
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false,
      meeting: { ...newClubMeeting(), id: "event", venue: "indoor", fee: 10000,
        registrations: [registration],
        courseTrack: { fileName: "indoor.gpx", distanceKm: 1, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127.01 }] },
      }, members: [{ id: "test-uid", name: "실제 회원" }] };
    show("detail");
    const indoorHelp = await screen.findByRole("button", { name: "실내에서 함께 타기" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(screen.getByText(/10,000 원/)).toBeVisible();
    fireEvent.click(indoorHelp);
    expect(screen.getByRole("tooltip")).toHaveTextContent("실내 자전거와 트레이너를 연결");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(indoorHelp).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "예상 비용" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("입금·결제 상태는 처리하지 않습니다");
  });
  it("긴 모집 소개를 펼치면 요약을 반복하지 않고 원문을 보여준다", async () => {
    const description = `특별한 모집 소개입니다.\n\n${"함께 달릴 준비를 해주세요. ".repeat(25)}`;
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: false,
      meeting: { ...newClubMeeting(), id: "event", description }, members: [] };
    show("detail");
    const expand = await screen.findByText("모집 소개 전체보기");
    expect(screen.getByText("특별한 모집 소개입니다.…")).toBeVisible();
    fireEvent.click(expand);
    await waitFor(() => expect(screen.queryByText("특별한 모집 소개입니다.…")).toBeNull());
    expect(screen.getByText(description.replace(/\s+/g, " ").trim())).toBeVisible();
    fireEvent.click(expand);
    await waitFor(() => expect(screen.getByText("특별한 모집 소개입니다.…")).toBeVisible());
  });
});

describe("모임 상세의 읽는 순서", () => {
  function detail(isHost: boolean, over: Partial<ReturnType<typeof newClubMeeting>> = {}) {
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost, rideStatus: "OPEN",
      meeting: { ...newClubMeeting(), id: "event", hostId: isHost ? "test-uid" : "host", parking: "공원 주차장", registrations: [registration],
        notices: [{ id: "n", title: "출발 안내", body: "7시 출발", targets: ["test-uid"], confirmed: [] }], ...over } as never,
      members: [{ id: "test-uid", name: "실제 회원" }] };
  }
  it.each([
    [false, "최종 마감", "pause-replacements"],
    [true, "기존 대기자 충원만 재개", "resume-replacements"],
    [true, "신규 접수도 재개", "reopen-recruitment"],
  ] as const)("충원 설정 %s에서 %s를 확인한 뒤 한 번 전송한다", async (paused, label, action) => {
    detail(true, { date: "2090-01-01", recruitment: "closed", replacementPaused: paused });
    control.reload.mockImplementation(async () => control.data);
    show("detail", "/ko/club/club/meetings/event#meeting-host-tools");
    fireEvent.click(await screen.findByRole("button", { name: label }));
    expect(setClubMeetingRecruitment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "변경 취소" }));
    expect(setClubMeetingRecruitment).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label }));
    const save = screen.getByRole("button", { name: "모집 변경 저장" });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(setClubMeetingRecruitment).toHaveBeenCalledTimes(1));
    expect(setClubMeetingRecruitment).toHaveBeenCalledWith("event", {
      action, expectedRevision: 1, requestId: expect.any(String),
    });
  });

  it("다른 기기의 수정이 저장 전 조회에서 발견되면 전환을 보내지 않는다", async () => {
    detail(true, { date: "2090-01-01", recruitment: "closed", replacementPaused: false });
    control.reload.mockResolvedValue({ ...control.data, revision: 2 });
    show("detail", "/ko/club/club/meetings/event#meeting-host-tools");
    fireEvent.click(await screen.findByRole("button", { name: "최종 마감" }));
    fireEvent.click(screen.getByRole("button", { name: "모집 변경 저장" }));
    await screen.findByText(/최신 정보를 확인한 뒤/);
    expect(setClubMeetingRecruitment).not.toHaveBeenCalled();
  });

  it.each([
    [true, undefined, "2090-01-01"],
    [false, false, "2090-01-01"],
    [true, false, "2000-01-01"],
  ] as const)("미지원·일반 회원·출발 이후에는 최종 마감 제어가 없다", async (host, paused, date) => {
    detail(host, { date, recruitment: "closed", replacementPaused: paused });
    show("detail", "/ko/club/club/meetings/event#meeting-host-tools");
    await screen.findByRole("heading", { name: "내 참석" });
    expect(screen.queryByRole("button", { name: "최종 마감" })).not.toBeInTheDocument();
  });

  it("최종 마감 중 받은 제안은 출발 전에 수락하거나 철회할 수 있다", async () => {
    detail(false, { date: "2090-01-01", recruitment: "closed", replacementPaused: true,
      registrations: [{ ...registration, status: "offered", offerUntil: Date.now() + 60_000 }] });
    show("detail");
    const accept = await screen.findByRole("button", { name: /수락/ });
    expect(screen.getByRole("button", { name: /대기.*취소|대기.*철회/ })).toBeVisible();
    fireEvent.click(accept);
    await waitFor(() => expect(clubMeetingAttendance).toHaveBeenCalledWith("event", "accept-offer"));
  });

  it("출발 시각이 지난 제안은 서버 기한이 남아도 수락하거나 기한을 표시하지 않는다", async () => {
    detail(false, { date: "2000-01-01", recruitment: "closed", replacementPaused: true,
      registrations: [{ ...registration, status: "offered", offerUntil: Date.now() + 60_000 }] });
    show("detail");
    await screen.findByText("자리 제안 수락이 종료됐습니다.");
    expect(screen.queryByRole("button", { name: /수락/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/수락 기한/)).not.toBeInTheDocument();
    await waitFor(() => expect(control.reload).toHaveBeenCalledOnce());
  });

  it.each([true, false])("참석 → 집결·공지 → 참석자 순서로 읽는다 (주최자 %s)", async (isHost) => {
    detail(isHost);
    show("detail");
    await screen.findByRole("heading", { name: "내 참석" });
    const order = ["내 참석", "집결과 준비", "공지와 변경", "누가 함께 오나요?"].map(name => screen.getByRole("heading", { name }));
    order.slice(1).forEach((item, index) =>
      expect(order[index]!.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  });
  it("주최자 도구는 접혀 있고 접힌 채로 챙길 일을 알린다", async () => {
    detail(true);
    show("detail");
    const manage = (await screen.findByText("모임 관리")).closest("details")!;
    expect(manage).not.toHaveAttribute("open");
    const followUp = screen.getAllByRole("link", { name: "공지 미확인 1" }).find(link => !manage.contains(link));
    expect(followUp).toBeVisible();
    expect(manage.querySelector("summary")).not.toContainElement(followUp);
    expect(manage).toContainElement(document.getElementById("meeting-followups"));
  });
  it("편집 초안과 저장된 합류를 구분하고 변경된 조와 삭제된 합류지를 반영한다", async () => {
    const main = { id: "main", time: "08:00", place: "집결광장" };
    const bridge = { id: "bridge", time: "08:30", place: "방아교" };
    detail(false, {
      place: main.place, time: main.time, joins: [main, bridge],
      registrations: [{ ...registration, joinId: bridge.id }],
      teams: [{ id: "one", name: "1조", memberIds: [registration.memberId], leaderId: registration.memberId }],
    });
    const view = show("detail");
    const change = await screen.findByRole("link", { name: "합류 변경" });
    expect(screen.getByText("내 합류 · 08:30 · 방아교")).toBeVisible();
    expect(screen.getByText("내 조 · 1조 · 내가 조장")).toBeVisible();
    fireEvent.click(change);
    const select = screen.getByRole("combobox", { name: "합류 지점" });
    expect(select).toHaveFocus();
    fireEvent.change(select, { target: { value: main.id } });
    expect(screen.getByText("내 합류 · 08:30 · 방아교")).toBeVisible();

    control.data = { ...control.data!, meeting: {
      ...control.data!.meeting, joins: [bridge],
      teams: [{ id: "two", name: "2조", memberIds: [registration.memberId] }],
    } };
    view.rerenderPage();
    expect(screen.getByText("내 조 · 2조 · 조장 미지정")).toBeVisible();
    expect(screen.queryByText("내 조 · 1조 · 내가 조장")).not.toBeInTheDocument();
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "이동 계획 저장" })).toBeDisabled();
  });
  it.each(["cancelled", "closed", "FINISHED"] as const)("%s에서는 집결 장소 지도 링크를 유지한다", async condition => {
    detail(false, {
      venue: "outdoor", place: "강변공원",
      recruitment: condition === "closed" ? "closed" : "open",
      registrations: [{ ...registration, status: condition === "cancelled" ? "cancelled" : "joined" }],
    });
    if (condition === "FINISHED") control.data!.rideStatus = condition;
    show("detail");
    expect(await screen.findByRole("link", { name: "카카오맵" })).toBeVisible();
    expect(screen.getByRole("link", { name: "네이버 지도" })).toBeVisible();
  });
  it("계정이 바뀌면 이전 계정의 저장 합류와 주최자 조치를 지운다", async () => {
    detail(true, {
      joins: [{ id: "main", time: "08:00", place: "이전 계정 합류지" }],
    });
    show("detail");
    const summary = await screen.findByText("내 합류 · 08:00 · 이전 계정 합류지");
    expect(summary).toBeVisible();
    expect(screen.getByText("모임 관리")).toBeVisible();
    control.data = { ...control.data!, isHost: false };
    act(() => simulateLogin({ uid: "other-account", isAnonymous: false }));
    await waitFor(() => expect(summary).not.toBeInTheDocument());
    expect(screen.queryByText("모임 관리")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "합류 변경" })).not.toBeInTheDocument();
  });
  it("모임 관리 안을 가리키는 주소로 오면 펼친다", async () => {
    detail(true);
    show("detail", "/ko/club/club/meetings/event#meeting-followups");
    const manage = (await screen.findByText("모임 관리")).closest("details")!;
    await waitFor(() => expect(manage).toHaveAttribute("open"));
  });
  it("참가자에게는 주최자 도구와 내용 없는 공지 카드를 두지 않는다", async () => {
    detail(false, { notices: [], parking: "" });
    show("detail");
    await screen.findByRole("heading", { name: "내 참석" });
    expect(screen.queryByText("모임 관리")).toBeNull();
    expect(screen.queryByRole("heading", { name: "공지와 변경" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "집결과 준비" })).toBeNull();
  });
});

describe("클럽 모임 마무리와 개인 결과", () => {
  function fixture(isHost: boolean, completed = false) {
    control.data = {eventId:"event",groupId:"club",revision:7,isHost,rideStatus:completed?"FINISHED":"OPEN",meeting:{...newClubMeeting(),id:"event",hostId:isHost?"test-uid":"host",registrations:[registration]},members:[{id:"test-uid",name:"테스트 회원"}],...(completed?{completion:{state:"ready" as const,summary:{totalParticipants:6,finishedCount:5,pendingCount:1,dnfCount:0},own:{status:"FINISHED",verified:true,durationMs:125000}}}:{})};
  }
  const embeddedResults = "/ko/embed/clubs/club/meetings/event#meeting-results";

  it.each([
    ["/ko/club/club/meetings/event#results", true],
    [embeddedResults, false],
  ])("scrolls %s to the results card when the meeting renders", async (route, completed) => {
    fixture(false, completed);
    if (!completed) control.data!.rideStatus = "LIVE";
    const original = HTMLElement.prototype.scrollIntoView;
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      show("detail", route);
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
      expect(scrollIntoView.mock.instances).toContain(
        (await screen.findByRole("heading", { name: "모임 결과" })).closest("#results"),
      );
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });
  it("refreshes the embedded results from a live ride through aggregation to the completed results", async () => {
    fixture(false, true);
    const completed = control.data!;
    control.data = {
      ...completed,
      rideStatus: "LIVE",
      completion: undefined,
      meeting: {
        ...completed.meeting,
        registrations: [registration, { ...registration, memberId: "other-rider", order: 2 }],
      },
    };
    control.getRecap.mockResolvedValue({
      state: "ready", resultRevision: 1, club: { name: "Club", logo: null },
      meeting: { title: "Weekend ride", date: "2026-12-06" }, verifiedCount: 1,
      publicRiders: [], nameOnlyRiders: [], hiddenCount: 1,
    });
    const { rerenderPage } = show("detail", embeddedResults);
    control.reload
      .mockRejectedValueOnce(new Error("temporarily unavailable"))
      .mockImplementationOnce(async () => {
        control.data = { ...control.data!, rideStatus: "FINISHED" };
        rerenderPage();
      })
      .mockImplementationOnce(async () => {
        control.data = completed;
        rerenderPage();
      });

    const heading = await screen.findByRole("heading", { name: "모임 결과" });
    expect(heading).toHaveAttribute("id", "meeting-results");
    const results = within(heading.closest("#results")! as HTMLElement);
    const liveNotice = results.getByText(/아직 모임이 진행 중/);
    expect(liveNotice).toBeVisible();
    expect(control.getRecap).not.toHaveBeenCalled();

    const refresh = results.getByRole("button", { name: "결과 새로고침" });
    fireEvent.click(refresh);
    await screen.findByText(/최신 상태 확인에 실패/);
    expect(liveNotice).toBeVisible();

    fireEvent.click(refresh);
    const aggregating = await results.findByText(/결과를 집계하고 있으니/);
    expect(liveNotice).not.toBeInTheDocument();
    expect(results.queryByText(/내 기록/)).not.toBeInTheDocument();
    expect(vi.mocked(track).mock.calls.some(([event]) => event === "club_meeting_result_view")).toBe(false);

    fireEvent.click(refresh);
    expect(await results.findByText(/완료 5명 · 확인 대기 1명/)).toBeVisible();
    expect(results.getByText(/내 기록 · 결과 확인 완료 · 2:05/)).toBeVisible();
    expect(await screen.findByRole("button", { name: "크루 카드 공유" })).toBeVisible();
    expect(aggregating).not.toBeInTheDocument();
    expect(vi.mocked(track).mock.calls.filter(([event]) => event === "club_meeting_result_view")).toHaveLength(1);
  });

  it("모임 정보 재조회가 일시 실패해도 열린 크루 카드 대화상자를 유지하고 새 공유 버튼만 숨긴다", async () => {
    fixture(false, true);
    control.getRecap.mockResolvedValue({
      state: "ready", resultRevision: 1, club: { name: "Club", logo: null },
      meeting: { title: "Weekend ride", date: "2026-12-06" }, verifiedCount: 1,
      publicRiders: [], nameOnlyRiders: [], hiddenCount: 1,
    });
    const { rerenderPage } = show("detail");
    fireEvent.click(await screen.findByRole("button", { name: "크루 카드 공유" }));
    fireEvent.click(await screen.findByRole("button", { name: "스토리 9:16" }));

    control.error = new Error("temporarily unavailable");
    await act(async () => rerenderPage());

    expect(screen.getByRole("button", { name: "스토리 9:16" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "크루 카드 공유" })).not.toBeInTheDocument();
  });

  it.each([
    ["LIVE", ""],
    ["LIVE", "#meeting-notices"],
    ["LIVE", "#results"],
    ["FINISHED", ""],
    ["OPEN", "#meeting-results"],
    ["CANCELLED", "#meeting-results"],
  ] as const)("does not offer preparing results for %s with hash %s", async (status, hash) => {
    fixture(false);
    control.data!.rideStatus = status;
    show("detail", `/ko/club/club/meetings/event${hash}`);
    expect(await screen.findByRole("heading", { name: "내 참석" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "모임 결과" })).not.toBeInTheDocument();
  });

  it("keeps the embedded result anchor behind the active membership check", async () => {
    fixture(false);
    control.data!.rideStatus = "LIVE";
    control.role = null;

    show("detail", embeddedResults);

    expect(await screen.findByText("Weekend ride")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "모임 결과" })).not.toBeInTheDocument();
  });

  it.each([
    ["권한 재확인", () => { control.roleLoading = true; }],
    ["클럽 재조회", () => { control.groupLoading = true; }],
    ["모임 재조회", () => { control.loading = true; }],
    ["모임 재조회의 일시 실패", () => { control.data = null; control.error = { code: "functions/unavailable" }; }],
  ])("작성 중 %s에도 작성 화면을 내리지 않는다", async (_name, reread) => {
    const data: ClubMeetingSnapshot = { eventId: "event", groupId: "club", revision: 1, isHost: true,
      meeting: { ...newClubMeeting(), id: "event" }, members: [] };
    control.data = data;
    const view = show("edit");
    const form = await screen.findByRole("button", { name: "서버 저장" });
    reread();
    view.rerenderPage();
    expect(screen.getByRole("button", { name: "서버 저장" })).toBe(form);
    Object.assign(control, { data, error: null, loading: false, roleLoading: false, groupLoading: false });
    view.rerenderPage();
    expect(screen.getByRole("button", { name: "서버 저장" })).toBe(form);
  });

  it.each([
    ["회원 자격", () => { control.role = null; }],
    ["모임 읽기 권한", () => { control.data = null; control.error = { code: "functions/permission-denied" }; }],
  ])("작성 중 %s을 잃으면 작성 화면을 내린다", async (_name, lose) => {
    control.data = { eventId: "event", groupId: "club", revision: 1, isHost: true,
      meeting: { ...newClubMeeting(), id: "event" }, members: [] };
    const view = show("edit");
    await screen.findByRole("button", { name: "서버 저장" });
    lose();
    view.rerenderPage();
    expect(screen.queryByRole("button", { name: "서버 저장" })).not.toBeInTheDocument();
  });

  it("주최자가 아닌 회원이 수정 화면에 오면 안내 문구를 눌러 모임으로 돌아간다", async () => {
    fixture(false);
    show("edit");
    const notice = await screen.findByText("이 모임의 주최자만 수정할 수 있어요.");
    expect(notice.closest("a")).toHaveAttribute("href", "/ko/club/club/meetings/event");
    expect(screen.queryByRole("link", { name: "모임 보기" })).not.toBeInTheDocument();
  });
  it("주최자가 「주행 경로를 준비해주세요」를 누르면 수정 화면의 코스 준비 칸으로 간다", async () => {
    fixture(true);
    renderWithProviders(
      <Routes>
        <Route path="/:lang/club/:groupId/meetings/:meetingId" element={<ClubMeetingPage mode="detail" />} />
        <Route path="/:lang/club/:groupId/meetings/:meetingId/edit" element={<ClubMeetingPage mode="edit" />} />
      </Routes>,
      { route: "/ko/club/club/meetings/event", authenticated: true },
    );
    fireEvent.click(await screen.findByRole("button", { name: "주행 경로를 준비해주세요" }));
    await waitFor(() => expect((control.form as { focusCoursePreparation?: boolean } | null)?.focusCoursePreparation).toBe(true));
  });
  it("참가자에게는 코스 준비로 가는 경로를 주지 않는다", async () => {
    fixture(false);
    show("detail");
    await screen.findByRole("button", { name: "참석 취소" });
    expect(screen.queryByRole("button", { name: "주행 경로를 준비해주세요" })).not.toBeInTheDocument();
  });
  it("주최자의 확인 뒤만 최신 revision으로 마무리하며 중복 클릭을 막는다", async () => {
    fixture(true);let release!:()=>void;
    vi.mocked(finishClubMeeting).mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({success:true});}));
    show("detail");fireEvent.click(await screen.findByRole("button",{name:"모임 마무리"}));
    expect(finishClubMeeting).not.toHaveBeenCalled();
    const confirm=screen.getByRole("button",{name:"마무리 확정"});fireEvent.click(confirm);fireEvent.click(confirm);
    expect(finishClubMeeting).toHaveBeenCalledTimes(1);expect(finishClubMeeting).toHaveBeenCalledWith("event",7);release();
    await waitFor(()=>expect(control.reload).toHaveBeenCalled());
  });
  it("모임 전체 취소는 모임 관리의 글자 버튼이고 사유 입력과 확정 뒤에만 취소한다", async () => {
    fixture(true);show("detail");
    const trigger=await screen.findByRole("button",{name:"모임 전체 취소"});
    // 접힌 「모임 관리」 안의 위험 동작이며, 파괴적 동작이라 글자를 유지한다.
    const hostCard=trigger.closest("#meeting-host-tools");
    expect(hostCard?.querySelector("summary")).toHaveTextContent("모임 관리");
    expect(trigger).toHaveClass("ds-btn--danger");
    expect(trigger).not.toHaveClass("ds-btn--icon-only");
    expect(trigger.textContent).toBe("모임 전체 취소");
    fireEvent.click(trigger);
    expect(cancelClubMeeting).not.toHaveBeenCalled();
    const confirm=screen.getByRole("button",{name:"전체 취소 확정"});
    expect(hostCard).toContainElement(confirm);
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("취소 사유"),{target:{value:"우천"}});
    fireEvent.click(confirm);
    await waitFor(()=>expect(cancelClubMeeting).toHaveBeenCalledWith("event","우천"));
  });
  function openCancellation() {
    fireEvent.click(screen.getByRole("button", { name: "모임 전체 취소" }));
    const reason = screen.getByLabelText("취소 사유");
    fireEvent.change(reason, { target: { value: "우천" } });
    return { reason, confirm: screen.getByRole("button", { name: "전체 취소 확정" }) };
  }

  it("취소 요청이 거부되면 재조회 없이 출발 동작을 복구하고 같은 사유로 재시도할 수 있다", async () => {
    fixture(true);
    control.data!.meeting = { ...control.data!.meeting, date: "2099-01-15", venue: "outdoor", place: "강변공원" };
    let rejectCancellation!: (error: Error) => void;
    vi.mocked(cancelClubMeeting).mockImplementationOnce(() => new Promise((_, reject) => {
      rejectCancellation = reject;
    }));
    const view = show("detail", undefined, { host: vi.fn(), capabilities: ["host.meetingRide.v1"] });
    const links = { name: /카카오맵|네이버 지도|외부 브라우저에서 열기/ };
    const departure = { name: /참석 취소|이 모임으로 주행/ };
    expect(await screen.findAllByRole("link", links)).toHaveLength(3);
    expect(screen.getAllByRole("button", departure)).toHaveLength(2);

    const { reason, confirm } = openCancellation();
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(cancelClubMeeting).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", links)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", departure)).not.toBeInTheDocument();

    await act(async () => rejectCancellation(Object.assign(new Error("Cancellation rejected"), { code: "functions/invalid-argument" })));
    expect(screen.getByRole("alert")).toBeVisible();
    expect(control.reload).not.toHaveBeenCalled();
    expect(reason).toHaveValue("우천");
    expect(screen.getAllByRole("link", links)).toHaveLength(3);
    expect(screen.getAllByRole("button", departure)).toHaveLength(2);

    control.reload.mockImplementationOnce(async () => {
      control.data = { ...control.data!, rideStatus: "CANCELLED" };
      view.rerenderPage();
      return control.data;
    });
    fireEvent.click(confirm);
    expect(await screen.findByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
    expect(cancelClubMeeting).toHaveBeenNthCalledWith(2, "event", "우천");
    expect(control.reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", links)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", departure)).not.toBeInTheDocument();
  });

  it("requires review of the latest version when the first read after a versioned rejection fails", async () => {
    fixture(true);
    const decision = { version: 2, decision: "undecided" as const, nextDecisionAtMs: null, needsRecheck: false, allowedActions: [] };
    control.data!.departureDecision = decision;
    control.data!.meeting = { ...control.data!.meeting, venue: "outdoor", place: "강변공원" };
    vi.mocked(cancelClubMeeting).mockRejectedValueOnce({ code: "functions/aborted" });
    const view = show("detail");
    await screen.findByRole("link", { name: "카카오맵" });
    control.reload.mockRejectedValueOnce(new Error("Snapshot unavailable")).mockImplementationOnce(async () => {
      control.data = { ...control.data!, departureDecision: { ...decision, version: 3 } };
      view.rerenderPage();
      return control.data;
    });

    const { confirm } = openCancellation();
    await act(async () => fireEvent.click(confirm));
    expect(cancelClubMeeting).toHaveBeenCalledWith("event", "우천", 2);
    expect(control.reload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "카카오맵" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "전체 취소 확정" })).not.toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("최신 출발 판단을 확인할 수 없습니다.");
    await act(async () => fireEvent.click(within(alert).getByRole("button", { name: "최신 상태 다시 확인" })));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "모임 전체 취소" }));
    expect(screen.getByLabelText("취소 사유")).toHaveValue("우천");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "전체 취소 확정" })));
    expect(cancelClubMeeting).toHaveBeenNthCalledWith(2, "event", "우천", 3);
  });

  it.each([
    ["OPEN", false],
    ["CANCELLED", false],
    ["OPEN", true],
  ] as const)("blocks departure after a lost response until a fresh %s snapshot (versioned: %s)", async (rideStatus, versioned) => {
    fixture(true);
    control.data!.meeting = { ...control.data!.meeting, date: "2099-01-15", venue: "outdoor", place: "강변공원" };
    const decision = { version: 2, decision: "undecided" as const, nextDecisionAtMs: null, needsRecheck: false, allowedActions: [] };
    if (versioned) control.data!.departureDecision = decision;
    vi.mocked(cancelClubMeeting).mockRejectedValueOnce(rideStatus === "OPEN"
      ? new Error("Response lost")
      : { code: "functions/deadline-exceeded" });
    control.reload.mockRejectedValueOnce(new Error("Snapshot unavailable")).mockResolvedValueOnce(undefined);
    const view = show("detail", undefined, { host: vi.fn(), capabilities: ["host.meetingRide.v1"] });
    const links = { name: /카카오맵|네이버 지도|외부 브라우저에서 열기/ };
    const actions = { name: /참석 취소|이 모임으로 주행/ };
    const retry = { name: "최신 상태 다시 확인" };
    expect(await screen.findAllByRole("link", links)).toHaveLength(3);
    expect(screen.getAllByRole("button", actions)).toHaveLength(2);
    const { confirm } = openCancellation();
    await act(async () => fireEvent.click(confirm));
    expect(control.reload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "모임 전체 취소" })).toBeDisabled();
    expect(screen.queryAllByRole("link", links)).toHaveLength(0);
    expect(screen.queryAllByRole("button", actions)).toHaveLength(0);

    control.data = { ...control.data!, revision: 8 };
    view.rerenderPage();
    await act(async () => fireEvent.click(screen.getByRole("button", retry)));
    expect(screen.queryAllByRole("link", links)).toHaveLength(0);
    expect(screen.queryAllByRole("button", actions)).toHaveLength(0);

    if (versioned) {
      for (const departureDecision of [{ ...decision, version: 1 }, undefined]) {
        control.reload.mockImplementationOnce(async () => {
          control.data = { ...control.data!, departureDecision };
          view.rerenderPage();
          return control.data;
        });
        await act(async () => fireEvent.click(screen.getByRole("button", retry)));
        expect(screen.queryAllByRole("link", links)).toHaveLength(0);
        expect(screen.queryAllByRole("button", actions)).toHaveLength(0);
      }
    }
    control.reload.mockImplementationOnce(async () => {
      control.data = { ...control.data!, rideStatus, departureDecision: versioned ? decision : undefined };
      view.rerenderPage();
      return control.data;
    });
    await act(async () => fireEvent.click(screen.getByRole("button", retry)));
    expect(cancelClubMeeting).toHaveBeenCalledTimes(1);
    expect(cancelClubMeeting).toHaveBeenCalledWith("event", "우천", ...(versioned ? [2] : []));
    if (rideStatus === "OPEN") {
      expect(screen.getAllByRole("link", links)).toHaveLength(3);
      expect(screen.getAllByRole("button", actions)).toHaveLength(2);
      fireEvent.click(screen.getByRole("button", { name: "모임 전체 취소" }));
      expect(screen.getByLabelText("취소 사유")).toHaveValue("우천");
    } else {
      expect(screen.getByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
      expect(screen.queryAllByRole("link", links)).toHaveLength(0);
      expect(screen.queryAllByRole("button", actions)).toHaveLength(0);
    }
  });

  it.each(["cancelled", "next meeting", "next account"] as const)("ignores stale departure state after a rejected cancellation (%s)", async transition => {
    fixture(true);
    control.data!.meeting = { ...control.data!.meeting, venue: "outdoor", place: "강변공원" };
    let rejectCancellation!: (error: Error) => void;
    vi.mocked(cancelClubMeeting).mockImplementationOnce(() => new Promise((_, reject) => {
      rejectCancellation = reject;
    }));
    const view = show("detail", undefined, { nextRoute: "/ko/club/club/meetings/next-event" });
    await screen.findByRole("link", { name: "카카오맵" });
    fireEvent.click(openCancellation().confirm);
    if (transition === "cancelled") {
      control.data = { ...control.data!, rideStatus: "CANCELLED" };
      view.rerenderPage();
    } else if (transition === "next meeting") {
      control.data = {
        ...control.data!, eventId: "next-event",
        meeting: { ...control.data!.meeting, id: "next-event", title: "다음 모임" },
      };
      fireEvent.click(screen.getByRole("link", { name: "다른 모임 열기" }));
      await screen.findByRole("heading", { name: "다음 모임" });
    } else {
      await act(async () => simulateLogin({ uid: "next-uid", email: "next@example.test" }));
      expect(screen.getByRole("link", { name: "카카오맵" })).toBeVisible();
    }
    const error = transition === "cancelled"
      ? Object.assign(new Error("Cancellation rejected"), { code: "functions/invalid-argument" })
      : new Error("Response lost");
    await act(async () => rejectCancellation(error));
    expect(control.reload).not.toHaveBeenCalled();
    if (transition === "cancelled") {
      expect(screen.getByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
      expect(screen.queryByRole("link", { name: /카카오맵|네이버 지도/ })).not.toBeInTheDocument();
    } else {
      expect(screen.getByRole("link", { name: "카카오맵" })).toBeVisible();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("취소 사유")).not.toBeInTheDocument();
    }
  });

  it("취소 성공 뒤 재조회에 실패하면 길찾기를 최신 상태 확인까지 숨긴다", async () => {
    fixture(true);
    control.data!.meeting = { ...control.data!.meeting, venue: "outdoor", place: "강변공원" };
    control.reload.mockRejectedValueOnce(new Error("snapshot unavailable"));
    const view = show("detail");
    expect(await screen.findByRole("link", { name: "카카오맵" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "모임 전체 취소" }));
    fireEvent.change(screen.getByLabelText("취소 사유"), { target: { value: "우천" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "전체 취소 확정" }));
    });
    expect(cancelClubMeeting).toHaveBeenCalledWith("event", "우천");
    expect(control.reload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link", { name: "카카오맵" })).not.toBeInTheDocument();

    const retry = screen.getByRole("button", { name: "최신 상태 다시 확인" });
    control.reload.mockResolvedValueOnce(control.data);
    await act(async () => { fireEvent.click(retry); });
    expect(screen.queryByRole("link", { name: "카카오맵" })).not.toBeInTheDocument();
    expect(retry).toBeEnabled();
    control.reload.mockImplementationOnce(async () => {
      control.data = { ...control.data!, rideStatus: "CANCELLED" };
      view.rerenderPage();
      return control.data;
    });
    await act(async () => { fireEvent.click(retry); });
    expect(cancelClubMeeting).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "카카오맵" })).not.toBeInTheDocument();
  });
  it("참가자에게는 모임 전체 취소를 제공하지 않는다", async () => {
    fixture(false);show("detail");
    await screen.findByRole("button",{name:"참석 취소"});
    expect(screen.queryByRole("button",{name:"모임 전체 취소"})).not.toBeInTheDocument();
  });
  it.each(["OPEN", "LIVE"] as const)("열린 모임(%s)은 초대와 예정 명단을 유지한다", async rideStatus => {
    fixture(false);
    control.data!.rideStatus = rideStatus;
    show("detail");
    expect(await screen.findByRole("region", { name: "모임 초대" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "누가 함께 오나요?" })).toBeVisible();
  });
  it.each(["OPEN", "CANCELLED"] as const)("shows the source and restricts external registration actions in %s", async rideStatus => {
    fixture(true);
    control.data = {
      ...control.data!, rideStatus, registrationMode: "external", canUseInternalRegistration: false,
      sourceKey: "lara:30162577:31371", source: { url: "https://cafe.naver.com/clublara/31371" },
      externalRegistration: { status: "open", checkedAt: "2030-10-20T00:00:00Z", participantCount: null, capacity: null },
      meeting: { ...control.data!.meeting, capacity: null, place: "강변공원", venue: "outdoor", date: "2099-10-25" },
    };
    show("detail");
    expect(await screen.findByRole("heading", { name: "외부 모집" })).toBeVisible();
    const sourceLabel = rideStatus === "OPEN" ? "외부 신청처" : "원문 보기";
    expect(screen.getByRole("link", { name: sourceLabel, exact: true })).toHaveAttribute("href", "https://cafe.naver.com/clublara/31371");
    expect(screen.queryByRole("heading", { name: "내 참석" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "모임 초대" })).not.toBeInTheDocument();
    if (rideStatus === "CANCELLED") {
      expect(screen.queryByRole("link", { name: "외부 신청처" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /카카오맵|네이버 지도/ })).not.toBeInTheDocument();
    }
  });
  it.each(["meeting", "ride", "both"] as const)("취소된 모임(%s)은 초대를 숨기고 취소 당시 명단을 표시한다", async cancelledBy => {
    fixture(false);
    control.data!.meeting = {
      ...control.data!.meeting, place: "강변공원", venue: "outdoor",
      status: cancelledBy === "ride" ? control.data!.meeting.status : "cancelled",
    };
    if (cancelledBy !== "meeting") control.data!.rideStatus = "CANCELLED";
    show("detail");
    expect(await screen.findByRole("heading", { name: "취소 당시 신청 인원" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "모임 초대" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "크루 카드 공유" })).not.toBeInTheDocument();
    expect(screen.getByText("강변공원")).toBeVisible();
    expect(screen.queryByRole("link", { name: /카카오맵|네이버 지도/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /캘린더에 추가|참석 취소/ })).not.toBeInTheDocument();
  });
  it("참가자에게 마무리 조작을 제공하지 않고 자기 결과와 대기 수를 구분한다", async () => {
    fixture(false,true);show("detail");
    expect(await screen.findByText("모임 결과")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "함께한 사람" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "모임 초대" })).not.toBeInTheDocument();
    expect(screen.getByText(/내 결과를 확인하세요/)).toBeInTheDocument();
    expect(screen.getByText(/완료 5명 · 확인 대기 1명/)).toBeInTheDocument();
    expect(screen.getByText(/내 기록 · 결과 확인 완료 · 2:05/)).toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"모임 마무리"})).not.toBeInTheDocument();
    expect(screen.queryByRole("button",{name:"참석 신청"})).not.toBeInTheDocument();
    // 결과 새로고침은 카드 하단 글자 버튼이 아니라 결과 제목 옆 아이콘이다.
    const refresh=screen.getByRole("button",{name:"결과 새로고침"});
    expect(refresh).toHaveClass("ds-btn--icon-only");
    expect(refresh).toHaveAttribute("title","결과 새로고침");
    expect(refresh.closest(".cp-heading-with-edit")?.querySelector("h2")?.textContent).toBe("모임 결과");
  });
  it("회원에게 여러 페이지 중 가장 가까운 모집 중 모임으로 연결한다", async () => {
    fixture(false, true);
    const item = (eventId: string, date: string, rideStatus: ClubMeetingSnapshot["rideStatus"] = "OPEN") => ({
      ...control.data!, eventId, rideStatus,
      meeting: { ...control.data!.meeting, id: eventId, title: eventId, date },
      participantCount: 0, waitingCount: 0,
    });
    vi.mocked(listClubMeetings)
      .mockResolvedValueOnce({ meetings: [item("far", "2099-10-03")], nextCursor: "first" })
      .mockResolvedValueOnce({ meetings: [], nextCursor: "empty" })
      .mockResolvedValueOnce({
        meetings: [item("near", "2099-10-02"), item("cancelled", "2099-10-01", "CANCELLED"), item("past", "2020-10-01")],
        nextCursor: "past",
      });
    show("detail");
    expect(await screen.findByRole("link", { name: /다음 예정 모임 · near/ }))
      .toHaveAttribute("href", "/ko/club/club/meetings/near");
    expect(vi.mocked(listClubMeetings).mock.calls).toEqual([
      ["club", undefined], ["club", "first"], ["club", "empty"],
    ]);
  });
  it.each(["none", "waiting", "offered", "cancelled"] as const)(
    "마무리된 모임에서 참석하지 않은 회원(%s)에게 개인 결과를 안내하지 않는다",
    async status => {
      fixture(false, true);
      const { meeting, completion } = control.data!;
      meeting.registrations = [
        { ...registration, memberId: "host" },
        ...(status === "none" ? [] : [{ ...registration, status }]),
      ];
      delete completion!.own;
      show("detail");

      expect(await screen.findByRole("heading", { name: "내 참석" })).toBeInTheDocument();
      expect(screen.queryByText(/내 결과를 확인하세요/)).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "모임 결과" })).toBeInTheDocument();
    },
  );
  it.each(["REGISTERED", "CHECKED_IN", "PAID"])("미시작 참가 상태 %s는 기록 없음으로 표시한다", async status => {
    fixture(false,true);control.data!.completion={state:"ready",summary:null,own:{status,verified:false,durationMs:null}};show("detail");
    expect(await screen.findByText(/내 기록 · 기록 없음/)).toBeInTheDocument();
    expect(screen.queryByText(/내 기록 · 결과 확인 대기/)).not.toBeInTheDocument();
  });
  it("집계 전이나 자기 미확인 기록을 성공으로 표시하지 않는다", async () => {
    fixture(false,true);control.data!.completion={state:"processing",summary:null,own:{status:"FINISHED",verified:false,durationMs:null}};show("detail");
    expect(await screen.findByText(/모임 요약을 집계 중/)).toBeInTheDocument();
    expect(screen.getByText(/내 기록 · 결과 확인 대기/)).toBeInTheDocument();
    expect(screen.queryByText(/결과 확인 완료/)).not.toBeInTheDocument();
  });
  it("drops a saved course that is no longer accessible when reopening", async () => {
    fixture(false, true);
    const source = control.data!.meeting;
    source.venue = "outdoor";
    source.title = "지난 강변 모임";
    source.place = "강변공원";
    source.courseSource = { kind: "saved-course", id: "old-route", name: "Old route" };
    vi.mocked(loadSavedCourse).mockResolvedValueOnce(null);
    show("new", "/ko/club/club/meetings/new?from=event");
    await screen.findByRole("button", { name: "서버 저장" });
    expect(control.form?.initial).toMatchObject({ title: source.title, date: "", place: source.place, courseReady: false });
    expect(control.form?.initial.courseSource).toBeUndefined();
    expect(source.courseSource.id).toBe("old-route");
  });

  it.each(["unavailable", "skip", "no course", "invalid GPX"])(
    "clears an unlocated course start when reopening with %s",
    async scenario => {
      fixture(false, true);
      const source = control.data!.meeting;
      source.venue = "outdoor";
      source.place = "Course start";
      if (scenario === "invalid GPX") {
        source.courseSource = { kind: "gpx", name: "Broken route" };
        source.courseTrack = { fileName: "broken.gpx", distanceKm: 1, points: [{ lat: 100, lon: 0 }, { lat: 101, lon: 0 }] };
      } else if (scenario !== "no course") {
        source.courseSource = { kind: "saved-course", id: "old-route", name: "Old route" };
      }
      if (scenario === "skip") vi.mocked(loadSavedCourse).mockRejectedValueOnce(new Error("network"));
      if (scenario === "unavailable") vi.mocked(loadSavedCourse).mockResolvedValueOnce(null);
      show("new", "/ko/club/club/meetings/new?from=event");
      if (scenario === "skip") fireEvent.click(await screen.findByRole("button", { name: /코스 없이 계속/ }));
      await screen.findByRole("button", { name: "서버 저장" });
      expect(control.form?.initial).toMatchObject({ place: "", joins: [{ place: "" }] });
      expect(source.place).toBe("Course start");
    },
  );

  it("clears an unlocated course start in a recovered draft", async () => {
    fixture(false, true);
    const draft = { ...newClubMeeting(), venue: "outdoor" as const, title: "Recovered", place: "Course start" };
    draft.joins = [{ ...draft.joins[0]!, place: draft.place }, { id: "next", place: "River park", time: "09:00" }];
    writeDraft("test-uid.club.reopen.event.new-new", draft);
    show("new", "/ko/club/club/meetings/new?from=event");
    await screen.findByRole("button", { name: "서버 저장" });
    expect(control.form?.reopenDraft).toMatchObject({
      title: draft.title, place: "", joins: [{ place: "" }, { place: "River park" }],
    });
  });

  it.each([true, false])("keeps manual course edits in a recovered draft only while its course is accessible (%s)", async accessible => {
    fixture(false, true);
    const track = { fileName: "route.gpx", distanceKm: 1, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127 }] };
    const edited = {
      distanceKm: 42, elevationGainM: 500, courseStops: ["직접 적은 경유지"], courseReady: true,
      courseCheckpoints: [{ name: "쉼터", note: "직접 적은 메모", lat: 37, lon: 127, distanceKm: 0.5, source: "course" as const }],
    };
    writeDraft("test-uid.club.reopen.event.new-new", {
      ...newClubMeeting(), venue: "outdoor", title: "Recovered", place: "강변공원", courseInfoVersion: 1,
      courseSource: { kind: "saved-course", id: "route", name: "Route" }, courseTrack: track, ...edited,
    });
    vi.mocked(loadSavedCourse).mockResolvedValueOnce(accessible ? {
      id: "route", name: "Route", distanceKm: 1, elevationGainM: 10, track,
      checkpoints: [{ name: "원본", lat: 37, lon: 127, source: "course" }],
    } : null);
    show("new", "/ko/club/club/meetings/new?from=event");
    await screen.findByRole("button", { name: "서버 저장" });
    expect(control.form?.reopenDraft).toMatchObject(accessible
      ? edited : { title: "Recovered", courseCheckpoints: [], courseStops: [] });
  });

  it("retries a temporary saved course error before allowing a reopened draft", async () => {
    fixture(false, true);
    const source = control.data!.meeting;
    source.venue = "outdoor";
    source.courseSource = { kind: "saved-course", id: "retry-route", name: "Route" };
    source.place = "Course start";
    const track = { fileName: "route.gpx", distanceKm: 1, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127 }] };
    vi.mocked(loadSavedCourse).mockRejectedValueOnce(new Error("network")).mockResolvedValueOnce({
      id: "retry-route", name: "Route", checkpoints: [], track,
    });
    show("new", "/ko/club/club/meetings/new?from=event");
    const error = await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "서버 저장" })).not.toBeInTheDocument();
    fireEvent.click(within(error).getByRole("button"));
    await screen.findByRole("button", { name: "서버 저장" });
    expect(loadSavedCourse).toHaveBeenCalledTimes(2);
    expect(control.form?.initial).toMatchObject({ place: source.place, courseTrack: track });
  });

  it("links each public recording once, using the group ride ID", async () => {
    fixture(true, true);
    control.getRecap.mockResolvedValue({
      state: "ready",
      publicRiders: [{ groupRideId: "r1" }, { groupRideId: "r1" }, { groupRideId: "r2" }, {}],
    });
    show("detail");
    const links = await screen.findAllByRole("link", { name: /공동 기록 \d 보기/ });
    expect(links.map(link => link.getAttribute("href"))).toEqual([
      "/ko/club/club/rides/r1?from=meeting", "/ko/club/club/rides/r2?from=meeting",
    ]);
    expect(control.getRecap).toHaveBeenCalledTimes(1);
  });

  it("offers an individual calendar file for confirmed attendance", async () => {
    fixture(false);
    const meeting = control.data!.meeting;
    meeting.date = "2099-01-15";
    show("detail");
    expect(await screen.findByRole("button", { name: "캘린더에 추가" })).toBeInTheDocument();
  });

  it.each(["processing", "unavailable"])("hides the crew card while recap is %s", async state => {
    fixture(false, true);
    if (state === "unavailable") control.getRecap.mockRejectedValue(new Error("callable unavailable"));
    show("detail");
    await waitFor(() => expect(control.getRecap).toHaveBeenCalledWith("event"));
    expect(screen.queryByRole("button", { name: "크루 카드 공유" })).not.toBeInTheDocument();
  });

  it("re-reads the recap on opening and links a name-only rider to their own visibility settings", async () => {
    fixture(false, true);
    const host = vi.fn();
    const recap = {
      state: "ready", resultRevision: 1, club: { name: "Club", logo: null },
      meeting: { title: "Sunday ride", date: "2026-12-06" }, verifiedCount: 1,
      publicRiders: [], nameOnlyRiders: [], hiddenCount: 1,
    };
    control.getRecap.mockResolvedValueOnce(recap).mockResolvedValueOnce({
      ...recap, nameOnlyRiders: [{ uid: "test-uid", name: "Demo", avatar: null }], hiddenCount: 0,
    });
    setDocData("events/event/participants/test-uid", { verifiedActivityId: "orider_demo" });
    show("detail", undefined, { host });
    const share = await screen.findByRole("button", { name: "크루 카드 공유" });
    const riderSummary = screen.getByText(/완료 5명 · 확인 대기 1명/);
    expect(share.compareDocumentPosition(riderSummary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(share);
    fireEvent.click(await screen.findByRole("button", { name: "경로·기록은 카드에 안 나와요" }));
    expect(control.getRecap).toHaveBeenCalledTimes(2);
    expect(host).toHaveBeenCalledWith("/ko/activity/orider_demo/edit#activity-visibility");
  });

  it("같은 모임의 친구별 기록 확인 상태를 구분하고 대기 시간을 기록으로 표시하지 않는다", async () => {
    fixture(false, true);
    control.data!.completion!.riders = [
      {uid: "friend", displayName: "함께 탄 친구", status: "FINISHED", durationMs: 125000},
      {uid: "long", displayName: "오래 탄 친구", status: "FINISHED", durationMs: 5400000},
      {uid: "pending", displayName: "업로드 중 친구", status: "RESULT_PENDING", durationMs: null},
      {uid: "waiting", displayName: "미시작 친구", status: "NO_RECORDING", durationMs: null},
    ];
    show("detail");
    const list = await screen.findByRole("list", {name: "이 모임의 참가자 기록"});
    expect(list).toHaveTextContent("함께 탄 친구 · 결과 확인 완료 · 2:05");
    expect(list).toHaveTextContent("오래 탄 친구 · 결과 확인 완료 · 1:30:00");
    expect(list).toHaveTextContent("업로드 중 친구 · 기록 확인 대기");
    expect(list).toHaveTextContent("미시작 친구 · 기록 없음");
  });

});
