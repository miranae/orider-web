import { installEventDiscoveryFixture } from "../../__tests__/fixtures/eventDiscovery";
import { getDoc } from "firebase/firestore";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth, ensureAppCheckReady } from "../../services/firebase";
import { createGroupPost, updateGroupPost } from "../../hooks/useGroupPosts";
import { setCollectionDocs, setDocData, setCallableImplementation, mockCallableInvocations } from "../../__tests__/mocks/firebase";
import GroupDashboardPage from "./GroupDashboardPage";
import { httpsCallable } from "firebase/functions";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useGroup, useGroupMemberRole } from "../../hooks/useGroup";

const state = vi.hoisted(() => ({
  isAnonymous: false, signIn: vi.fn(), roleError: null as Error | null, retryRole: vi.fn(),
  aggregate: null as { lifetimeDistance: number; lifetimeRideCount: number; longestRideDistance: number } | null,
  ridesLoading: false, ridesError: null as string | null, retryRides: vi.fn(),
  visibility: "public", uid: "owner", role: "leader" as string | null, creatorId: "owner", authorId: "owner",
  showToast: vi.fn(), posts: [{ id: "post-1", content: "Original announcement", authorId: "owner", authorName: "Original author", kind: "announcement", createdAt: 1 }],
}));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: state.uid, isAnonymous: state.isAnonymous }, loading: false, signIn: state.signIn }) }));
vi.mock("../../contexts/ToastContext", () => ({ useToast: () => ({ showToast: state.showToast }) }));
vi.mock("../../hooks/useGroup", () => ({
  useGroup: vi.fn(() => ({ group: { id: "group-1", creatorId: state.creatorId, name: "QA group", description: "Private introduction", rules: "Private rules", visibility: state.visibility, memberCount: 2 }, loading: false })),
  useGroupMemberRole: vi.fn(() => ({ role: state.role, error: state.roleError, retry: state.retryRole })),
  useGroupMembers: () => ({ members: [], loading: false }),
}));
vi.mock("../../hooks/useGroupRides", () => ({ useGroupRideStats: () => ({ rides: [], loading: state.ridesLoading, error: state.ridesError, retry: state.retryRides, aggregate: state.aggregate }) }));
vi.mock("../../hooks/useGroupPosts", () => ({
  useGroupPosts: () => ({ posts: state.posts.map((post) => ({ ...post, authorId: state.authorId })), loading: false }),
  createGroupPost: vi.fn(), updateGroupPost: vi.fn(),
}));
vi.mock("../../services/publicClubs", () => ({
  getPublicClubPage: vi.fn(async () => ({ club: { id: "group-1", name: "Public club preview", approval: "auto", sports: ["bike"] }, schedule: null })),
  PublicClubUnavailable: class extends Error {},
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));
function Page() { return <MemoryRouter initialEntries={["/group/group-1"]}><Routes><Route path="/group/:groupId" element={<GroupDashboardPage />} /></Routes></MemoryRouter>; }
function edit() {
  fireEvent.click(screen.getByRole("button", { name: "수정", exact: true }));
  return screen.getByRole("textbox", { name: "게시글 내용 수정" });
}
beforeEach(() => {
  installEventDiscoveryFixture();
  state.isAnonymous = false; state.signIn.mockReset().mockResolvedValue(undefined);
  state.roleError = null; state.retryRole.mockReset();
  state.aggregate = null;
  state.ridesLoading = false; state.ridesError = null; state.retryRides.mockReset();
  state.visibility = "public"; state.uid = "owner"; state.role = "leader"; state.creatorId = "owner"; state.authorId = "owner";
  state.showToast.mockReset();
  vi.mocked(createGroupPost).mockReset().mockResolvedValue(undefined);
  vi.mocked(updateGroupPost).mockReset().mockResolvedValue(undefined);
  vi.mocked(ensureAppCheckReady).mockReset().mockResolvedValue(undefined);
  Object.assign(auth, { currentUser: { uid: "owner" } });
});
describe("group post editing", () => {
  it("puts post edit, delete, and report actions as icons in the post header", async () => {
    const view = render(<Page />);
    const header = screen.getByText("Original author").parentElement as HTMLElement;
    for (const name of ["수정", "삭제"]) {
      const button = within(header).getByRole("button", { name, exact: true });
      expect(button).toHaveClass("ds-btn--icon-only");
      expect(button).toHaveAttribute("title", name);
      expect(button.textContent).toBe("");
    }
    // 남의 공지는 관리자가 아니면 신고 아이콘만 보인다.
    state.uid = "member"; state.role = "member"; state.authorId = "owner"; Object.assign(auth, { currentUser: { uid: "member" } });
    view.rerender(<Page />);
    const memberHeader = screen.getByText("Original author").parentElement as HTMLElement;
    expect(within(memberHeader).getByRole("button", { name: "신고" })).toHaveClass("ds-btn--icon-only");
    expect(within(memberHeader).queryByRole("button", { name: "수정", exact: true })).toBeNull();
    expect(within(memberHeader).queryByRole("button", { name: "삭제" })).toBeNull();
  });
  it("keeps anonymous shared-link visitors on the public login path and resumes member access after real sign-in", async () => {
    state.isAnonymous = true;
    state.roleError = new Error("a guest must not reach the member error branch");
    const view = render(<Page />);
    expect(await screen.findByText("Public club preview")).toBeInTheDocument();
    expect(useGroup).toHaveBeenLastCalledWith(undefined, ":leader");
    expect(useGroupMemberRole).toHaveBeenLastCalledWith("group-1", undefined);
    expect(screen.queryByTestId("C1-0-3")).not.toBeInTheDocument();
    expect(screen.queryByTestId("C1-3-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "로그인하고 클럽 참여하기" }));
    await waitFor(() => expect(state.signIn).toHaveBeenCalledTimes(1));
    expect(mockCallableInvocations.some(call => call.name === "joinGroupPublic")).toBe(false);
    expect(mockCallableInvocations.some(call => call.name === "updateMyClubHome")).toBe(false);
    state.isAnonymous = false; state.roleError = null;
    view.rerender(<Page />);
    await waitFor(() => expect(screen.getByTestId("C1-3-1")).toBeInTheDocument());
    await waitFor(() => expect(mockCallableInvocations.filter(call => call.name === "updateMyClubHome")).toEqual([
      { name: "updateMyClubHome", data: { action: "seen", groupId: "group-1", scope: "posts" } },
    ]));
    expect(useGroupMemberRole).toHaveBeenLastCalledWith("group-1", "owner");
    expect(screen.queryByTestId("public-club-preview")).not.toBeInTheDocument();
  });


  it("identifies distance sums and explains the maximum combined group ride", async () => {
    state.aggregate = { lifetimeDistance: 522000, lifetimeRideCount: 3, longestRideDistance: 306600 };
    render(<Page />);
    expect(screen.getByText("522 km")).toBeInTheDocument();
    expect(screen.getByText("306.6 km")).toBeInTheDocument();
    for (const [name, description] of [
      ["누적 합산거리", "활성 클럽 회원의 공개 활동 이동거리를 모두 더한 값입니다."],
      ["1회 최대 합산거리", "공동 기록 1회에 포함된 공개 활동의 이동거리 합산값 중 최대입니다."],
    ]) {
      const trigger = screen.getByLabelText(name, { selector: "button" });
      expect(trigger).toHaveRole("button");
      await act(async () => { trigger.focus(); fireEvent.click(trigger); });
      expect(trigger).toHaveFocus();
      await waitFor(() => expect(trigger).toHaveAttribute("aria-describedby"));
      const tooltip = document.getElementById(trigger.getAttribute("aria-describedby")!);
      expect(tooltip).toHaveRole("tooltip");
      expect(tooltip).toBeVisible();
      expect(tooltip).toHaveTextContent(description);
      expect(trigger).toHaveAccessibleDescription(tooltip!.textContent!);
      await act(async () => { trigger.blur(); });
    }
  });
  it("uses the real meeting title and meeting attendance route for upcoming club meetings",async()=>{
    setCollectionDocs("events",[{id:"meeting-real",info:{name:"동호회 모임",kind:"CLUB_MEETING",status:"OPEN",groupId:"group-1",startTime:Date.now()+86400000}}]);
    setCallableImplementation("getClubMeetingSnapshot",()=>({data:{eventId:"meeting-real",groupId:"group-1",meeting:{title:"아침 그룹 라이딩"}}}));
    render(<Page />);
    expect(await screen.findByText("아침 그룹 라이딩")).toBeInTheDocument();
    expect(screen.getByRole("link",{name:/아침 그룹 라이딩/})).toHaveAttribute("href","/ko/club/group-1/meetings/meeting-real");
    expect(screen.getByRole("link",{name:"모임 보기"})).toHaveAttribute("href","/ko/club/group-1/meetings/meeting-real");
    expect(screen.queryByRole("link",{name:"참가 신청"})).not.toBeInTheDocument();
  });
  it("offers editing from upcoming cards only to the meeting or race host",async()=>{
    setCollectionDocs("events",[
      {id:"my-meeting",info:{name:"모임",kind:"CLUB_MEETING",status:"OPEN",groupId:"group-1",startTime:Date.now()+3600000}},
      {id:"my-race",info:{name:"내 대회",groupId:"group-1",status:"OPEN",creatorId:"owner",startTime:Date.now()+7200000}},
      {id:"other-race",info:{name:"남의 대회",groupId:"group-1",status:"OPEN",creatorId:"someone",startTime:Date.now()+10800000}},
    ]);
    setCallableImplementation("getClubMeetingSnapshot",()=>({data:{eventId:"my-meeting",groupId:"group-1",isHost:true,meeting:{title:"아침 모임"}}}));
    render(<Page />);
    expect(await screen.findByText("아침 모임")).toBeInTheDocument();
    await screen.findByText("남의 대회");
    expect(screen.getAllByTestId("club-dashboard-edit").map(link=>link.getAttribute("href"))).toEqual(["/ko/club/group-1/meetings/my-meeting/edit","/ko/event/my-race/host/edit"]);
    // 수정은 글자 버튼이 아니라 연필 아이콘 링크이고, 접근 이름은 기존 문구다.
    for(const [name,href] of [["모임 수정","/ko/club/group-1/meetings/my-meeting/edit"],["이벤트 정보 수정","/ko/event/my-race/host/edit"]]){
      const link=screen.getByRole("link",{name});
      expect(link).toHaveAttribute("href",href);
      expect(link).toHaveClass("ds-btn--icon-only");
      expect(link).toHaveAttribute("title",name);
      expect(link.textContent).toBe("");
    }
  });
  it("loads upcoming events through the screen services so the app embed is not left empty",async()=>{
    const embedded = { auth: { currentUser: { uid: "owner" } }, functions: { embedded: true }, ensureAppCheckReady: vi.fn(async()=>undefined), firestore: {}, getAppCheckToken: vi.fn() } as unknown as FirebaseServices;
    setCollectionDocs("events",[{id:"race",info:{name:"임베드 대회",groupId:"group-1",status:"OPEN",startTime:Date.now()+3600000}}]);
    vi.mocked(httpsCallable).mockClear();
    render(<FirebaseServicesProvider services={embedded}><Page /></FirebaseServicesProvider>);
    expect(await screen.findByText("임베드 대회")).toBeInTheDocument();
    expect(vi.mocked(httpsCallable)).toHaveBeenCalledWith(embedded.functions, "listVisibleEventEnvelopes");
    expect(embedded.ensureAppCheckReady).toHaveBeenCalled();
  });
  it("clears a composer on account change and ignores old account completion",async()=>{
    let finish!:()=>void;vi.mocked(createGroupPost).mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
    const view=render(<Page/>);
    fireEvent.change(screen.getByTestId("C1-3-1"),{target:{value:"Old account draft"}});
    fireEvent.click(screen.getByTestId("C1-3-2"));
    await waitFor(()=>expect(createGroupPost).toHaveBeenCalledTimes(1));
    state.uid="new-owner";state.creatorId="new-owner";Object.assign(auth,{currentUser:{uid:"new-owner"}});view.rerender(<Page/>);
    expect(screen.getByTestId("C1-3-1")).toHaveValue("");
    fireEvent.change(screen.getByTestId("C1-3-1"),{target:{value:"New account draft"}});
    await act(async()=>finish());
    expect(screen.getByTestId("C1-3-1")).toHaveValue("New account draft");
    expect(state.showToast).not.toHaveBeenCalled();
  });
  it("preserves a newer composer edit while its submitted snapshot finishes",async()=>{
    let finish!:()=>void;vi.mocked(createGroupPost).mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));render(<Page/>);
    fireEvent.change(screen.getByTestId("C1-3-1"),{target:{value:"Submitted"}});fireEvent.click(screen.getByTestId("C1-3-2"));
    fireEvent.change(screen.getByTestId("C1-3-1"),{target:{value:"New draft"}});await act(async()=>finish());
    expect(screen.getByTestId("C1-3-1")).toHaveValue("New draft");
  });
  it("shows a recoverable upcoming-events error instead of silently dropping the section",async()=>{
    setCallableImplementation("listVisibleEventEnvelopes",()=>{throw new Error("events offline");});render(<Page/>);
    expect(await screen.findByText("다가오는 이벤트를 불러오지 못했습니다.")).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId("C1-4")).getByRole("button",{name:/다시/}));
    await waitFor(()=>expect(screen.queryByText("다가오는 이벤트를 불러오지 못했습니다.")).not.toBeInTheDocument());
  });
  it("keeps an event visible but does not offer registration when my RSVP cannot be read",async()=>{
    setCollectionDocs("events",[{id:"optional-event",info:{name:"Optional event",groupId:"group-1",status:"OPEN",startTime:Date.now()+3600000}}]);
    vi.mocked(getDoc).mockRejectedValueOnce(new Error("participant unavailable"));render(<Page/>);
    expect(await screen.findByRole("link",{name:/Optional event/})).toBeInTheDocument();
    expect(screen.getByRole("link",{name:"이벤트 보기"})).toHaveAttribute("href","/ko/event/optional-event");
    expect(screen.queryByRole("link",{name:"참가 신청"})).not.toBeInTheDocument();
  });
  it("opens the report form as a labeled dialog and closes it without submitting", async () => {
    state.role = "member"; state.creatorId = "another-owner"; state.authorId = "another-author";
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "신고", exact: true }));
    const dialog = await screen.findByRole("dialog", { name: "게시글 신고" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("combobox", { name: "신고 사유" })).toHaveTextContent("기타");
    expect(within(dialog).getByRole("button", { name: "신고 보내기" })).toBeEnabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  it("cancels a selected report reason without submitting", async () => {
    state.role = "member"; state.creatorId = "another-owner"; state.authorId = "another-author";
    render(<Page />);
    fireEvent.click(screen.getByRole("button", { name: "신고", exact: true }));
    const dialog = await screen.findByRole("dialog", { name: "게시글 신고" });
    fireEvent.click(within(dialog).getByRole("combobox", { name: "신고 사유" }));
    fireEvent.click(screen.getByRole("option", { name: "스팸" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "취소", exact: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state.showToast).not.toHaveBeenCalled();
    expect(mockCallableInvocations.some(call=>call.name==="reportGroupPost")).toBe(false);
  });
  it("does not expose a private club introduction or rules to a nonmember", () => {
    state.role = null; state.visibility = "private";
    render(<Page />);
    expect(screen.getByTestId("C1.private")).toBeInTheDocument();
    expect(screen.queryByText("Private introduction")).not.toBeInTheDocument();
    expect(screen.queryByText("Private rules")).not.toBeInTheDocument();
  });
  it("「비공개 클럽입니다」를 누르면 초대 코드 입력칸으로 간다(새 버튼 없음)", () => {
    state.role = null; state.visibility = "private";
    render(<Page />);
    const gate = screen.getByTestId("C1.private");
    expect(within(gate).getByText("비공개 클럽입니다").closest("a")!.getAttribute("href")).toMatch(/\/clubs\?focus=club-invite-code$/);
    expect(within(gate).getAllByRole("link")).toHaveLength(1);
    expect(within(gate).queryByRole("button")).not.toBeInTheDocument();
  });
  it("restores an approval-pending state from the request mirror on page entry", async () => {
    state.role = null;
    setCollectionDocs("users/owner/group_requests", [{ id: "request", groupId: "group-1", status: "pending" }]);
    render(<Page />);
    expect(await screen.findByRole("button", { name: "승인 대기" })).toBeDisabled();
  });
  it("loads original content and updates only content through the protected callable", async () => {
    render(<Page />);
    expect(edit()).toHaveValue("Original announcement");
    fireEvent.change(screen.getByRole("textbox", { name: "게시글 내용 수정" }), { target: { value: "Updated announcement" } });
    fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    await waitFor(() => expect(updateGroupPost).toHaveBeenCalledWith({ groupId: "group-1", postId: "post-1", content: "Updated announcement" }, expect.anything()));
    expect(state.showToast).toHaveBeenCalledWith("게시글을 수정했습니다.");
    expect(screen.queryByRole("textbox", { name: "게시글 내용 수정" })).not.toBeInTheDocument();
    expect(screen.getByText("Original author")).toBeInTheDocument();
  });
  it("retains the draft on server rejection and shows a localized error", async () => {
    vi.mocked(updateGroupPost).mockRejectedValue(new Error("permission-denied"));
    render(<Page />); edit();
    fireEvent.change(screen.getByRole("textbox", { name: "게시글 내용 수정" }), { target: { value: "Retry draft" } });
    fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    await waitFor(() => expect(state.showToast).toHaveBeenCalledWith("게시글을 수정하지 못했습니다.", "error"));
    expect(screen.getByRole("textbox", { name: "게시글 내용 수정" })).toHaveValue("Retry draft");
  });
  it.each([
    ["member", "other", false], ["member", "owner", false], ["co-leader", "other", true], [null, "owner", false],
  ])("matches author/manager authority for role %s and author %s", (role, authorId, allowed) => {
    state.role = role; state.creatorId = "another-leader"; state.authorId = authorId;
    render(<Page />);
    expect(screen.queryByRole("button", { name: "수정", exact: true }) !== null).toBe(allowed);
  });
  it("cancels without sending changes and disables empty content", () => {
    render(<Page />); const box = edit();
    fireEvent.change(box, { target: { value: " " } });
    expect(screen.getByRole("button", { name: "수정 저장" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(updateGroupPost).not.toHaveBeenCalled();
    expect(screen.getByText("Original announcement")).toBeInTheDocument();
  });
  it.each(["account-change", "role-revocation", "unmount"])("does not dispatch a pending edit after %s", async (change) => {
    let ready!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
    const view = render(<Page />); edit();
    fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    expect(updateGroupPost).not.toHaveBeenCalled();
    if (change === "account-change") Object.assign(auth, { currentUser: { uid: "another-user" } });
    if (change === "role-revocation") { state.role = null; view.rerender(<Page />); }
    if (change === "unmount") view.unmount();
    await act(async () => ready());
    expect(updateGroupPost).not.toHaveBeenCalled();
    expect(state.showToast).not.toHaveBeenCalled();
  });
  it("does not revive an old pending edit when a revoked role is restored", async () => {
    let ready!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
    const view = render(<Page />); edit();
    fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    state.role = null; view.rerender(<Page />);
    state.role = "leader"; view.rerender(<Page />);
    await act(async () => ready());
    expect(updateGroupPost).not.toHaveBeenCalled();
    expect(state.showToast).not.toHaveBeenCalled();
  });
  it("waits for App Check before dispatching a still-current edit", async () => {
    let ready!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
    render(<Page />); edit();
    fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    expect(updateGroupPost).not.toHaveBeenCalled();
    await act(async () => ready());
    expect(updateGroupPost).toHaveBeenCalledWith({ groupId: "group-1", postId: "post-1", content: "Original announcement" }, expect.anything());
    expect(state.showToast).toHaveBeenCalledWith("게시글을 수정했습니다.");
  });
  it("fails closed when App Check readiness rejects", async () => {
    vi.mocked(ensureAppCheckReady).mockRejectedValue(new Error("app-check/token-timeout"));
    render(<Page />); edit(); fireEvent.click(screen.getByRole("button", { name: "수정 저장" }));
    await waitFor(() => expect(state.showToast).toHaveBeenCalledWith("게시글을 수정하지 못했습니다.", "error"));
    expect(updateGroupPost).not.toHaveBeenCalled();
  });
});

// Upcoming-event CTA must use the same canonical status contract as the club event list.
describe("club dashboard registration actions", () => {
  it.each(["REGISTERED", "PAID", "CHECKED_IN", "RIDING", "REFUNDED", "CANCELLED", "PENDING", "FUTURE_STATUS"])("renders the correct action for %s", async status => {
    setCollectionDocs("events", [{ id: "event-1", info: { name: "Upcoming fixture", groupId: "group-1", status: "OPEN", startTime: Date.now() + 86400000 } }]);
    setDocData("events/event-1/participants/owner", { status });
    render(<Page />);
    const active = ["REGISTERED", "PAID", "CHECKED_IN", "RIDING"].includes(status);
    expect(await screen.findByRole("link", { name: active ? "확인 · 취소" : "참가 신청" })).toHaveAttribute("href", active ? "/ko/event/event-1" : "/ko/event/event-1/register");
    expect(screen.queryByRole("link", { name: active ? "참가 신청" : "확인 · 취소" })).not.toBeInTheDocument();
  });
});


describe("club statistics failure isolation", () => {
  it.each(["loading", "unavailable", "error"])("keeps independent club content while statistics are %s", async statsState => {
    state.ridesLoading = statsState === "loading";
    state.ridesError = statsState === "loading" ? null : statsState;
    setCollectionDocs("events", [{ id: "event-survives", info: { name: "Independent upcoming event", groupId: "group-1", status: "OPEN", startTime: Date.now() + 86400000 } }]);
    render(<Page />);
    expect(screen.getByText("Private introduction")).toBeInTheDocument();
    expect(screen.getByText("Private rules")).toBeInTheDocument();
    expect(screen.getByText("Original announcement")).toBeInTheDocument();
    expect(await screen.findByText("Independent upcoming event")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "멤버 더보기" })).toBeInTheDocument();
    expect(screen.queryByTestId("C1-1")).not.toBeInTheDocument();
    expect(screen.queryByText("아직 그룹 라이드가 없어요")).not.toBeInTheDocument();
    if (statsState !== "loading") {
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
      expect(state.retryRides).toHaveBeenCalledOnce();
    }
  });
});


describe("club membership lookup failure", () => {
  it("shows a retryable error instead of offering membership join when membership is unconfirmed", () => {
    state.role = null;
    state.roleError = new Error("Membership lookup unavailable");
    render(<Page />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("C1.preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("C1-0-3")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(state.retryRole).toHaveBeenCalledOnce();
  });
});
