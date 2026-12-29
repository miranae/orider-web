import { readOwnSubscriptionPage, readOwnBlockedPage, setActivitySubscription, unblockActivitySubscriptionTarget } from "../services/activitySubscriptions";
const subscriptionFlags = vi.hoisted(() => ({ enabled: false }));
vi.mock("../config/activitySubscriptions", () => ({ get ACTIVITY_SUBSCRIPTIONS_ENABLED() { return subscriptionFlags.enabled; } }));
vi.mock("../services/activitySubscriptions", () => ({ readOwnSubscriptionPage: vi.fn(), readOwnBlockedPage: vi.fn(), setActivitySubscription: vi.fn(), unblockActivitySubscriptionTarget: vi.fn(),
  isSubscriptionsNotDeployed: (error: { code?: string }) => error?.code === "subscriptions/not-deployed" }));
beforeEach(() => {
  subscriptionFlags.enabled = false;
  vi.mocked(readOwnSubscriptionPage).mockReset().mockResolvedValue({ items: [], cursor: null, hasMore: false });
  vi.mocked(readOwnBlockedPage).mockReset().mockResolvedValue({ items: [], cursor: null, hasMore: false });
  vi.mocked(setActivitySubscription).mockReset().mockResolvedValue({ targetUid: "target", subscribed: false });
  vi.mocked(unblockActivitySubscriptionTarget).mockReset().mockResolvedValue(undefined);
});
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { track } from "../services/analytics";
import { DialogProvider } from "../contexts/DialogContext";
import FriendsPage from "./FriendsPage";
import { getDocsFromServer, query } from "firebase/firestore";
import { FRIEND_LIST_PAGE_SIZE } from "../hooks/useFriendList";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import {
  setCollectionDocs,
  mockDeleteDoc,
  setCallableResult,
} from "../__tests__/mocks/firebase";
import { createMockFriend, createMockFriendRequest } from "../__tests__/fixtures/mockData";

vi.mock("../services/analytics", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/analytics")>(),
  track: vi.fn(),
}));

function CurrentAddress() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="current-address">{pathname}{search}{hash}</output>;
}

describe("FriendsPage", () => {
  it("shows login required when not authenticated", () => {
    renderWithProviders(<FriendsPage />, { authenticated: false, route: "/ko/friends?source=onboarding&returnTo=%2Fplan" });
    expect(screen.getByText("친구 목록을 보려면 로그인이 필요합니다.")).toBeInTheDocument();
    expect(screen.queryByText("친구와 함께 시작해 보세요")).not.toBeInTheDocument();
  });

  it("shows the onboarding handoff panel only for signed-in onboarding traffic", async () => {
    renderWithProviders(<FriendsPage />, {
      authenticated: true,
      route: "/ko/friends?source=onboarding&returnTo=%2Fplan",
      profile: { friendCode: "ABC123" },
    });
    expect(await screen.findByText("친구와 함께 시작해 보세요")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "계속하기" })).toBeInTheDocument();
  });

  it("renders friend page heading", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "친구" })).toBeInTheDocument();
    });
  });

  it("opens the existing invitation card from the header invitation control", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    const invite = await screen.findByRole("link", { name: "초대" });
    expect(invite).toHaveAttribute("data-testid", "P3-0-2");
    expect(invite).toHaveAttribute("href", "#friend-invite");
    expect(screen.getByTestId("P3-3")).toHaveAttribute("id", "friend-invite");
  });

  it("links to the people search from the header", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    const find = await screen.findByRole("link", { name: "사람 찾기" });
    expect(find).toHaveAttribute("data-testid", "P3-0-3");
    expect(find.getAttribute("href")).toMatch(/\/explore\/athletes$/);
  });

  it("shows friend code input", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByPlaceholderText("친구코드를 입력하세요")).toBeInTheDocument();
    });
  });

  it("shows friend code when available", async () => {
    renderWithProviders(<FriendsPage />, {
      authenticated: true,
      profile: { friendCode: "ABC123" },
    });
    await waitFor(() => {
      expect(screen.getByText("ABC123")).toBeInTheDocument();
    });
  });

  it("shows empty state when no friends", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByText(/아직 친구가 없습니다/)).toBeInTheDocument();
    });
  });

  it("renders friend list", async () => {
    setCollectionDocs("friends/test-uid/users", [
      { id: "f1", ...createMockFriend({ userId: "f1", nickname: "친구1" }) },
      { id: "f2", ...createMockFriend({ userId: "f2", nickname: "친구2" }) },
    ]);

    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByText("친구1")).toBeInTheDocument();
      expect(screen.getByText("친구2")).toBeInTheDocument();
    });
  });

  it("shows tabs for friends and requests", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "친구 목록" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "받은 요청" })).toBeInTheDocument();
    });
  });

  it("switches to requests tab and shows requests", async () => {
    const user = userEvent.setup();

    setCollectionDocs("friend_requests/test-uid/items", [
      { id: "r1", ...createMockFriendRequest({ requesterId: "r1", nickname: "요청자" }) },
    ]);

    renderWithProviders(<FriendsPage />, { authenticated: true });

    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "받은 요청" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("tab", { name: "받은 요청" }));

    await waitFor(() => {
      expect(screen.getByText("요청자")).toBeInTheDocument();
      expect(screen.getByText("수락")).toBeInTheDocument();
      expect(screen.getByText("거절")).toBeInTheDocument();
    });
  });

  it("filters nickname substrings in each tab and keeps the query off the address", async () => {
    setCollectionDocs("friends/test-uid/users", [
      { id: "f1", ...createMockFriend({ nickname: "Blue RIDER One" }) },
      { id: "f2", ...createMockFriend({ nickname: "Other friend" }) },
    ]);
    setCollectionDocs("friend_requests/test-uid/items", [
      { id: "r1", ...createMockFriendRequest({ nickname: "Green Rider Two" }) },
      { id: "r2", ...createMockFriendRequest({ nickname: "Other requester" }) },
    ]);
    setCollectionDocs("users/test-uid/sent_friend_requests", [
      { id: "s1", targetNickname: "Red rider Three" },
      { id: "s2", targetNickname: "Other recipient" },
      { id: "s3", targetNickname: "" },
    ]);
    const address = "/ko/athlete/me/friends";
    renderWithProviders(<><FriendsPage /><CurrentAddress /></>, { authenticated: true, route: address });
    expect(await screen.findByText("Other friend")).toBeInTheDocument();

    const input = screen.getByRole("searchbox");
    const user = userEvent.setup();
    await user.type(input, "  rIdEr ");
    expect(screen.getByText("Blue RIDER One")).toBeInTheDocument();
    expect(screen.queryByText("Other friend")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^받은 요청/ }));
    expect(screen.getByText("Green Rider Two")).toBeInTheDocument();
    expect(screen.queryByText("Other requester")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^보낸 요청/ }));
    expect(screen.getByText("Red rider Three")).toBeInTheDocument();
    expect(screen.getAllByTestId("P3-5-1")).toHaveLength(1);
    expect(input).toHaveValue("  rIdEr ");
    expect(screen.getByTestId("current-address")).toHaveTextContent(address);
    expect(screen.getByTestId("current-address").textContent).toBe(address);

    fireEvent.change(input, { target: { value: "missing" } });
    expect(screen.getByTestId("P3.empty")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getAllByTestId("P3-5-1")).toHaveLength(3);
  });

  it("fetches a single next page only when requested, even with zero nickname matches", async () => {
    const path = "friends/test-uid/users";
    const initial = Array.from({ length: FRIEND_LIST_PAGE_SIZE }, (_, index) => ({
      id: `friend-${index}`, nickname: `Rider ${index}`,
    }));
    setCollectionDocs(path, initial);
    const reads = vi.mocked(getDocsFromServer);
    const friendReads = () => reads.mock.calls.filter(([request]) =>
      (request as unknown as { _collectionPath: string })._collectionPath === path);
    reads.mockClear();

    renderWithProviders(<FriendsPage />, { authenticated: true });
    await screen.findByText("Rider 0");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Later Rider" } });
    expect(screen.getByTestId("P3.empty")).toBeInTheDocument();
    expect(friendReads()).toHaveLength(1);

    setCollectionDocs(path, [{ id: "later", nickname: "Later Rider" }]);
    fireEvent.click(screen.getByRole("button", { name: "더 보기" }));
    expect(await screen.findByText("Later Rider")).toBeInTheDocument();
    expect(friendReads()).toHaveLength(2);
    expect(vi.mocked(query)).toHaveBeenCalledWith(expect.objectContaining({ path }),
      expect.objectContaining({ type: "orderBy", args: ["__name__"] }),
      expect.objectContaining({ type: "startAfter", args: [initial[initial.length - 1].id] }),
      expect.objectContaining({ type: "limit", args: [FRIEND_LIST_PAGE_SIZE] }));
    expect(screen.queryByRole("button", { name: "더 보기" })).toBeNull();
  });

  it("records the settled nickname search once, after composition, with only aggregate fields", async () => {
    setCollectionDocs("friends/test-uid/users", [
      { id: "f1", ...createMockFriend({ nickname: "Blue Rider" }) },
    ]);
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await screen.findByText("Blue Rider");
    const input = screen.getByRole("searchbox");
    const searchEvents = () => vi.mocked(track).mock.calls.filter(([name]) => name === "search_results");
    vi.mocked(track).mockClear();
    vi.useFakeTimers();
    try {
      fireEvent.compositionStart(input);
      fireEvent.change(input, { target: { value: "RiDeR" } });
      act(() => vi.advanceTimersByTime(1000));
      expect(searchEvents()).toEqual([]);

      fireEvent.compositionEnd(input);
      act(() => vi.advanceTimersByTime(999));
      expect(searchEvents()).toEqual([]);
      act(() => vi.advanceTimersByTime(1));
      expect(searchEvents()).toEqual([
        ["search_results", { category: "friend", source: "page", count: 1, zero: false, has_more: false, q_len: 5, page_location: location.origin }],
      ]);

      fireEvent.click(screen.getByRole("tab", { name: /^받은 요청/ }));
      expect(screen.getByTestId("P3.empty")).toBeInTheDocument();
      fireEvent.change(input, { target: { value: "rider" } });
      act(() => vi.advanceTimersByTime(1000));
      expect(searchEvents()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows add button for friend code input", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      expect(screen.getByText("추가")).toBeInTheDocument();
    });
  });

  it("disables add button when input is empty", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true });
    await waitFor(() => {
      const addBtn = screen.getByRole("button", { name: "추가" });
      expect(addBtn).toBeDisabled();
    });
  });
  it("cancels a sent mirror request by deleting the original recipient request", async () => {
    setCollectionDocs("users/test-uid/sent_friend_requests", [{ id: "target-user", targetNickname: "Recipient", createdAt: 1 }]);
    renderWithProviders(<DialogProvider><FriendsPage /></DialogProvider>, { authenticated: true });
    expect(await screen.findAllByRole("tab")).toHaveLength(3);
    await userEvent.click(screen.getByRole("tab", { name: "보낸 요청" }));
    expect(screen.getByText("Recipient")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "요청 취소" }));
    expect(mockDeleteDoc).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "확인" }));
    await waitFor(() => expect(mockDeleteDoc).toHaveBeenCalledWith(expect.objectContaining({ path: "friend_requests/target-user/items/test-uid" })));
  });

  it("keeps the request when cancellation confirmation is declined", async () => {
    mockDeleteDoc.mockClear();
    setCollectionDocs("users/test-uid/sent_friend_requests", [{ id: "target-user", targetNickname: "Recipient", targetPhotoURL: "https://example.com/avatar.jpg", createdAt: 1000 }]);
    renderWithProviders(<DialogProvider><FriendsPage /></DialogProvider>, { authenticated: true, route: "/ko/athlete/me/friends?tab=sent" });
    expect(await screen.findByText("Recipient")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "보낸 요청" })).toHaveAttribute("aria-selected", "true");
    await userEvent.click(screen.getByRole("button", { name: "요청 취소" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "취소" }));
    expect(mockDeleteDoc).not.toHaveBeenCalled();
    expect(screen.getByText("Recipient")).toBeInTheDocument();
  });

  it("shows an unknown marker instead of fabricating a missing sent-request timestamp", async () => {
    setCollectionDocs("users/test-uid/sent_friend_requests", [{ id: "target-user", targetNickname: "No timestamp" }]);
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?tab=sent" });
    expect(await screen.findByText("No timestamp")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
  });

});

describe("relationship management inside friends", () => {
  it("keeps old friend controls while the feature is off even with a blocked deep link", async () => {
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?view=blocked" });
    expect(await screen.findByPlaceholderText("친구코드를 입력하세요")).toBeInTheDocument();
    expect(readOwnBlockedPage).not.toHaveBeenCalled(); expect(readOwnSubscriptionPage).not.toHaveBeenCalled();
  });
  it("opens subscription management without invitation controls and preserves the requested friend subtab", async () => {
    subscriptionFlags.enabled = true;
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?view=subscriptions&tab=requests" });
    const navigation = screen.getByRole("tablist", { name: "친구 및 관계 관리" });
    expect(within(navigation).getByRole("tab", { name: "구독 중" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByPlaceholderText("친구코드를 입력하세요")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "초대" })).not.toBeInTheDocument();
    await userEvent.click(within(navigation).getByRole("tab", { name: "친구" }));
    expect(screen.getByPlaceholderText("친구코드를 입력하세요")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /^받은 요청/ })).toHaveAttribute("aria-selected", "true");
  });
  it("paginates subscriptions and removes a relationship only after unsubscribe succeeds", async () => {
    subscriptionFlags.enabled = true;
    vi.mocked(readOwnSubscriptionPage).mockResolvedValueOnce({ items: [{ userId: "target", nickname: "구독 대상", profileImage: null }], cursor: "target", hasMore: true })
      .mockResolvedValueOnce({ items: [{ userId: "next", nickname: "다음 대상", profileImage: null }], cursor: "next", hasMore: false });
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?view=subscriptions" });
    expect(await screen.findByRole("link", { name: "구독 대상" })).toHaveAttribute("href", "/ko/athlete/target");
    await userEvent.click(screen.getByRole("button", { name: "더 보기" }));
    expect(await screen.findByText("다음 대상")).toBeInTheDocument();
    expect(readOwnSubscriptionPage).toHaveBeenLastCalledWith("test-uid", "subscriptions", "target", { services: expect.objectContaining({ firestore: expect.anything() }) });
    await userEvent.click(screen.getAllByRole("button", { name: "구독 취소" })[0]!);
    await waitFor(() => expect(screen.queryByText("구독 대상")).not.toBeInTheDocument());
    expect(setActivitySubscription).toHaveBeenCalledWith("test-uid", "target", false, expect.objectContaining({ firestore: expect.anything() }));
  });
  it("lists only outbound blocks and unblocks without restoring subscriptions", async () => {
    subscriptionFlags.enabled = true;
    vi.mocked(readOwnBlockedPage).mockResolvedValue({ items: [{ userId: "target", nickname: "차단 대상", profileImage: null }], cursor: "target", hasMore: false });
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?view=blocked" });
    await screen.findByText("차단 대상");
    expect(readOwnBlockedPage).toHaveBeenCalledWith("test-uid", null, expect.objectContaining({ firestore: expect.anything() }));
    await userEvent.click(screen.getByRole("button", { name: "차단 해제" }));
    await waitFor(() => expect(screen.queryByText("차단 대상")).not.toBeInTheDocument());
    expect(unblockActivitySubscriptionTarget).toHaveBeenCalledWith("test-uid", "target", expect.objectContaining({ firestore: expect.anything() }));
    expect(setActivitySubscription).not.toHaveBeenCalled();
  });
  it("shows availability rather than an empty successful list for an undeployed backend", async () => {
    subscriptionFlags.enabled = true;
    vi.mocked(readOwnBlockedPage).mockRejectedValue({ code: "subscriptions/not-deployed" });
    renderWithProviders(<FriendsPage />, { authenticated: true, route: "/ko/athlete/me/friends?view=blocked" });
    expect(await screen.findByText("관계 관리 기능 준비 중")).toBeInTheDocument();
    expect(screen.queryByText("아직 연결된 사용자가 없습니다.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "차단 해제" })).not.toBeInTheDocument();
  });
});
