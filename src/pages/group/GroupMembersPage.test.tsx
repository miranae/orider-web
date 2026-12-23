import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { onSnapshot } from "firebase/firestore";
import { mockCallableInvocations, mockUpdateDoc, setCallableResult, setCollectionDocs, simulateLogin } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import GroupMembersPage from "./GroupMembersPage";

const { mockConfirm, mockGetPublicUserProfiles, mockMembers, mockStatsRequests, groupState } = vi.hoisted(() => ({
  groupState: {loading:false},
  mockConfirm: vi.fn(),
  mockStatsRequests: vi.fn(),
  mockGetPublicUserProfiles: vi.fn(),
  mockMembers: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../services/publicProfiles", async importOriginal => ({
  ...await importOriginal<typeof import("../../services/publicProfiles")>(),
  getPublicUserProfiles: mockGetPublicUserProfiles,
}));

vi.mock("../../contexts/DialogContext", () => ({
  useDialog: () => ({ confirm: mockConfirm, alert: vi.fn() }),
}));

vi.mock("../../hooks/useGroup", () => ({
  useGroupMemberRole: () => ({ role: null }),
  useGroup: () => ({
    group: {
      id: "group-1",
      name: "Test Group",
      creatorId: "test-uid",
      memberCount: 1,
      inviteCode: "TESTCODE",
    },
    loading: groupState.loading,
  }),
  useGroupMembers: () => ({ members: mockMembers, loading: false }),
}));

vi.mock("../../hooks/useGroupRides", () => ({
  useGroupRideStats: (...args: unknown[]) => { mockStatsRequests(...args); return { memberStats: {} }; },
}));

describe("GroupMembersPage", () => {
  beforeEach(() => {
    groupState.loading=false;
    mockStatsRequests.mockClear();
    mockConfirm.mockReset();
    mockConfirm.mockResolvedValue(true);
    mockUpdateDoc.mockClear();
    mockCallableInvocations.length = 0;
    mockMembers.splice(0);
    mockGetPublicUserProfiles.mockReset();
    mockGetPublicUserProfiles.mockResolvedValue(new Map([
      ["requester-1", { id: "requester-1", nickname: "Pending Rider", photoURL: "https://example.com/rider.jpg" }],
    ]));
    setCollectionDocs("groups/group-1/pending", [
      { id: "requester-1", requestedAt: Date.now(), message: "함께 타고 싶어요" },
    ]);
  });

  it("requests stats only for the rendered member page and advances only after user action", async () => {
    for (let index = 0; index < 51; index++) mockMembers.push({ id: `paged-${index}`, status: "active", role: "member", profile: { nickname: `Paged Rider ${index}` } });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/members" element={<GroupMembersPage />} /></Routes>, { route: "/ko/club/group-1/members", authenticated: true });
    await waitFor(() => expect(mockStatsRequests).toHaveBeenCalled());
    expect(mockStatsRequests.mock.calls.every(call => (call[2] as string[]).length <= 50)).toBe(true);
    expect(mockStatsRequests.mock.calls.at(-1)?.[2]).not.toContain("paged-50");
    expect(within(screen.getByRole("region", { name: "멤버 관리" })).queryByText("Paged Rider 50", { exact: true })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다음 멤버" }));
    expect(within(screen.getByRole("region", { name: "멤버 관리" })).getByText("Paged Rider 50", { exact: true })).toBeInTheDocument();
    expect(mockStatsRequests.mock.calls.at(-1)?.[2]).toEqual(["paged-50"]);
    fireEvent.click(screen.getByRole("button", { name: "이전 멤버" }));
    expect(within(screen.getByRole("region", { name: "멤버 관리" })).getByText("Paged Rider 0", { exact: true })).toBeInTheDocument();
  });
  it("keeps a legacy creator in the leader role filter",async()=>{
    mockMembers.push({id:"test-uid",status:"active",profile:{nickname:"Legacy Owner"}},{id:"member",role:"member",status:"active",profile:{nickname:"Regular Member"}});
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/members" element={<GroupMembersPage />} /></Routes>,{route:"/ko/club/group-1/members",authenticated:true});
    fireEvent.click(screen.getByRole("combobox",{name:"모든 역할"}));
    fireEvent.click(screen.getByRole("option",{name:"리더",exact:true}));
    const table=within(screen.getByRole("region",{name:"멤버 관리"}));
    expect(table.getByText("Legacy Owner")).toBeInTheDocument();
    expect(table.queryByText("Regular Member")).not.toBeInTheDocument();
  });
  it("does not repeat the club breadcrumb inside member management and labels scrollable actions", () => {
    mockMembers.push({ id: "test-uid", role: "leader", status: "active", profile: { nickname: "Owner" } });
    renderWithProviders(<Routes><Route path="/ko/club/:groupId/settings" element={<GroupMembersPage management />} /></Routes>, {route: "/ko/club/group-1/settings",authenticated:true});
    expect(screen.queryByRole("link", { name: "Test Group" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "멤버 관리" })).not.toBeInTheDocument();
    expect(screen.getByRole("tablist", { name: "멤버 관리" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "멤버 관리" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByText("이동거리 · 공동기록")).toBeInTheDocument();
  });

  it("exposes standalone owner tools while keeping leadership below the table and collapsed", () => {
    mockMembers.push({id:"test-uid",role:"leader",status:"active",profile:{nickname:"Owner"}});
    renderMembersPage();
    expect(screen.getByRole("tab", {name:/대기중/})).toBeInTheDocument();
    expect(screen.getByRole("tab", {name:"초대"})).toBeInTheDocument();
    const transfer=screen.getByText("클럽장 이임",{selector:".ds-disclosure__title"}).closest("details")!;
    expect(transfer).not.toHaveAttribute("open");
    const table=screen.getByRole("region",{name:"멤버 관리"});
    expect(table.compareDocumentPosition(transfer)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens leadership deep links after the owner context finishes loading", async () => {
    groupState.loading=true;
    const page=<Routes><Route path="/ko/group/:groupId/members" element={<GroupMembersPage/>}/></Routes>;
    const view=renderWithProviders(page,{route:"/ko/group/group-1/members?section=leadership",authenticated:true});
    expect(screen.queryByTestId("C7-3")).not.toBeInTheDocument();
    groupState.loading=false;view.rerender(page);
    await waitFor(()=>expect(screen.getByText("클럽장 이임",{selector:".ds-disclosure__title"}).closest("details")).toHaveAttribute("open"));
  });

  it.each(["remove","role","transfer"])("cancels a stale %s confirmation after an account change",async action=>{
    let confirm!:(ok:boolean)=>void;mockConfirm.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{confirm=resolve;}));
    mockMembers.push({id:"member-1",role:"member",status:"active",profile:{nickname:"Rider One"}});renderMembersPage();
    if(action==="transfer"){fireEvent.click(screen.getByText("클럽장 이임",{selector:".ds-disclosure__title"}));fireEvent.click(screen.getByTestId("C7-3-1"));}
    else fireEvent.click(screen.getByRole("button",{name:action==="role"?"Rider One님 부리더 지정":"내보내기"}));
    await act(async()=>simulateLogin({uid:"other-account"}));await act(async()=>confirm(true));
    expect(mockCallableInvocations.filter(call=>["removeGroupMember","setGroupMemberRole","transferGroupLeadership"].includes(call.name))).toHaveLength(0);
  });
  it("selects members with the shared checkboxes and removes them in bulk", async () => {
    mockMembers.push({id:"test-uid",role:"leader",status:"active",profile:{nickname:"Owner"}},{id:"member-1",role:"member",status:"active",profile:{nickname:"Rider One"}},{id:"member-2",role:"co-leader",status:"active",profile:{nickname:"Rider Two"}});
    setCallableResult("removeGroupMember", { data: { success: true } });
    renderMembersPage();
    const all = screen.getByRole("checkbox", { name: "모두 선택" });
    fireEvent.click(screen.getByText("모두 선택"));
    expect(all).toBeChecked();
    expect(within(screen.getByRole("region", { name: "멤버 관리" })).getAllByRole("checkbox").filter(box => box !== all)).toHaveLength(2);
    fireEvent.click(screen.getByRole("checkbox", { name: /Rider Two/ }));
    expect(all).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Rider One/ })).toBeChecked();
    fireEvent.click(within(screen.getByTestId("C6-1")).getByRole("button", { name: "내보내기" }));
    await waitFor(() => expect(mockCallableInvocations).toContainEqual({ name: "removeGroupMember", data: { groupId: "group-1", targetUserId: "member-1" } }));
    expect(mockCallableInvocations.filter(call => call.name === "removeGroupMember")).toHaveLength(1);
    expect(screen.queryByText(/스크롤/)).not.toBeInTheDocument();
  });

  it("toggles leaving after transfer by tapping its text", () => {
    mockMembers.push({id:"member-1",role:"member",status:"active",profile:{nickname:"Rider One"}});
    renderMembersPage();
    fireEvent.click(screen.getByText("이임 완료 후 클럽에서 탈퇴"));
    expect(screen.getByRole("checkbox", { name: "이임 완료 후 클럽에서 탈퇴" })).toBeChecked();
  });

  it("uses arrow and Home/End keys to activate the member tab panels with one tab stop",()=>{
    renderMembersPage();const list=screen.getByRole("tablist",{name:"멤버 관리"});
    const first=list.querySelector<HTMLButtonElement>('[role="tab"]')!;first.focus();fireEvent.keyDown(first,{key:"ArrowRight"});
    const selected=list.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;expect(selected).toHaveFocus();expect(selected).toHaveAttribute("tabindex","0");expect(first).toHaveAttribute("tabindex","-1");
    fireEvent.keyDown(selected,{key:"End"});expect(screen.getByRole("tabpanel",{name:"초대"})).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("tab",{name:"초대"}),{key:"Home"});expect(first).toHaveFocus();expect(first).toHaveAttribute("aria-selected","true");
  });

  it("loads the pending badge before its tab is selected and shows requester profile details", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/ko/group/:groupId/members" element={<GroupMembersPage management />} />
      </Routes>,
      { route: "/ko/group/group-1/members", authenticated: true },
    );

    const pendingTab = await screen.findByRole("tab", { name: "대기중 1" });
    expect(pendingTab).toHaveAttribute("aria-selected", "false");

    fireEvent.click(pendingTab);
    expect(await screen.findByText("Pending Rider")).toBeInTheDocument();
    expect(screen.getByText(/함께 타고 싶어요/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("프로필 비공개 사용자")).not.toBeInTheDocument());
  });

  it("re-subscribes to join requests when the failed-load message itself is tapped", async () => {
    const original = vi.mocked(onSnapshot).getMockImplementation()!;
    let failing = true;
    vi.mocked(onSnapshot).mockImplementation(((...args: Parameters<typeof original>) => {
      const ref = args[0] as { path?: string };
      if (!failing || ref.path !== "groups/group-1/pending") return original(...args);
      (args[2] as (err: Error) => void)(new Error("unavailable"));
      return () => {};
    }) as never);
    try {
      renderWithProviders(
        <Routes>
          <Route path="/ko/group/:groupId/members" element={<GroupMembersPage management />} />
        </Routes>,
        { route: "/ko/group/group-1/members", authenticated: true },
      );
      const alert = await screen.findByText("클럽 정보를 불러오지 못했습니다.");
      expect(alert.closest("button")).not.toBeNull();
      expect(screen.getByRole("tab", { name: "대기중 0" })).toBeInTheDocument();
      failing = false;
      fireEvent.click(alert);
      expect(await screen.findByRole("tab", { name: "대기중 1" })).toBeInTheDocument();
      expect(screen.queryByText("클럽 정보를 불러오지 못했습니다.")).not.toBeInTheDocument();
    } finally { vi.mocked(onSnapshot).mockImplementation(original); }
  });

  it("updates the badge when a pending request arrives after the page loads", async () => {
    setCollectionDocs("groups/group-1/pending", []);
    renderMembersPage();

    expect(await screen.findByRole("tab", { name: "대기중 0" })).toHaveAttribute("aria-selected", "false");

    setCollectionDocs("groups/group-1/pending", [
      { id: "requester-1", requestedAt: Date.now() },
    ]);

    expect(await screen.findByRole("tab", { name: "대기중 1" })).toHaveAttribute("aria-selected", "false");
  });

  it("retains the authoritative pending count and list when profile enrichment fails", async () => {
    mockGetPublicUserProfiles.mockRejectedValue(new Error("profile lookup failed"));
    renderMembersPage();

    const pendingTab = await screen.findByRole("tab", { name: "대기중 1" });
    fireEvent.click(pendingTab);

    expect(await screen.findByText("프로필 비공개 사용자")).toBeInTheDocument();
    expect(screen.getByText(/함께 타고 싶어요/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "대기중 1" })).toBeInTheDocument();
  });

  it("lets only the creator promote a regular member to co-leader after confirmation", async () => {
    mockMembers.push({
      id: "member-1",
      userId: "member-1",
      joinedAt: Date.now(),
      status: "active",
      role: "member",
      profile: { id: "member-1", nickname: "Rider One", photoURL: null },
    });
    renderMembersPage();

    setCallableResult("setGroupMemberRole", { data: { success: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Rider One님 부리더 지정" }));

    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(
      "Rider One님을 부리더로 지정하시겠습니까?",
    ));
    // #379: 역할 변경은 직접 Firestore 쓰기가 아닌 setGroupMemberRole CF 를 경유한다.
    await waitFor(() => expect(mockCallableInvocations).toContainEqual({
      name: "setGroupMemberRole",
      data: { groupId: "group-1", userId: "member-1", role: "co-leader" },
    }));
    expect(mockUpdateDoc).not.toHaveBeenCalled();
    expect(await screen.findByText("Rider One님을 부리더로 지정했습니다.")).toBeInTheDocument();
  });

  it("targets the named eligible member and exposes no role action for a leader", async () => {
    mockMembers.push(
      {
        id: "member-2",
        userId: "member-2",
        joinedAt: Date.now(),
        status: "active",
        role: "member",
        profile: { id: "member-2", nickname: "Second Rider", photoURL: null },
      },
      {
        id: "co-leader-1",
        userId: "co-leader-1",
        joinedAt: Date.now(),
        status: "active",
        role: "co-leader",
        profile: { id: "co-leader-1", nickname: "Helper", photoURL: null },
      },
      {
        id: "leader-1",
        userId: "leader-1",
        joinedAt: Date.now(),
        status: "active",
        role: "leader",
        profile: { id: "leader-1", nickname: "Other Leader", photoURL: null },
      },
    );
    renderMembersPage();

    expect(await screen.findByRole("button", { name: "Second Rider님 부리더 지정" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Helper님 부리더 해제" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Other Leader님 부리더 지정" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Other Leader님 부리더 해제" })).not.toBeInTheDocument();
    setCallableResult("setGroupMemberRole", { data: { success: true } });
    fireEvent.click(screen.getByRole("button", { name: "Helper님 부리더 해제" }));

    await waitFor(() => expect(mockCallableInvocations).toContainEqual({
      name: "setGroupMemberRole",
      data: { groupId: "group-1", userId: "co-leader-1", role: "member" },
    }));
  });

  it("transfers leadership to an eligible active member and can leave atomically", async () => {
    mockMembers.push(
      {
        id: "member-1",
        userId: "member-1",
        joinedAt: Date.now(),
        status: "active",
        role: "member",
        profile: { id: "member-1", nickname: "Rider One", photoURL: null },
      },
      {
        id: "pending-1",
        userId: "pending-1",
        joinedAt: Date.now(),
        status: "pending",
        role: "member",
        profile: { id: "pending-1", nickname: "Pending One", photoURL: null },
      },
      {
        id: "legacy-leader-1",
        userId: "legacy-leader-1",
        joinedAt: Date.now(),
        status: "approved",
        role: "leader",
        profile: { id: "legacy-leader-1", nickname: "Recovered Leader", photoURL: null },
      },
    );
    setCallableResult("transferGroupLeadership", { data: { success: true, leftGroup: true } });
    renderMembersPage();

    fireEvent.click(screen.getByText("클럽장 이임", {selector:".ds-disclosure__title"}));
    fireEvent.click(screen.getByRole("combobox", { name: "새 클럽장" }));
    expect(await screen.findByRole("option", { name: "Rider One" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Recovered Leader" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Pending One" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Rider One" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "이임 완료 후 클럽에서 탈퇴" }));
    fireEvent.click(screen.getByRole("button", { name: "클럽장 이임" }));

    await waitFor(() => expect(mockConfirm).toHaveBeenCalledWith(
      "Rider One님에게 클럽장 권한을 이임하고 클럽에서 탈퇴하시겠습니까?",
      { destructive: true },
    ));
    await waitFor(() => expect(mockCallableInvocations).toContainEqual({
      name: "transferGroupLeadership",
      data: { groupId: "group-1", targetUserId: "member-1", leaveAfterTransfer: true },
    }));
  });
});

function renderMembersPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/ko/group/:groupId/members" element={<GroupMembersPage />} />
    </Routes>,
    { route: "/ko/group/group-1/members", authenticated: true },
  );
}
