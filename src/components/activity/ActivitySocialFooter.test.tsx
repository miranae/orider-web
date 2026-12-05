import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { Activity } from "@shared/types";
import { FirebaseError } from "firebase/app";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { FirebaseServicesProvider, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { ensureAppCheckReady, firestore, functions } from "../../services/firebase";
import ActivitySocialFooter from "./ActivitySocialFooter";

const mocks = vi.hoisted(() => ({
  setKudos: vi.fn(),
  postComment: vi.fn(),
  showToast: vi.fn(),
  signIn: vi.fn(),
  signedIn: true,
  httpsCallable: vi.fn((_functions: unknown, name: string) =>
    name === "setActivityKudos" ? mocks.setKudos : mocks.postComment),
}));

vi.mock("../../contexts/AuthContext", () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    user: mocks.signedIn ? { uid: "viewer", displayName: "Viewer", photoURL: null } : null,
    profile: mocks.signedIn ? { nickname: "Viewer", photoURL: null } : null,
    signIn: mocks.signIn,
  }),
}));
vi.mock("../../contexts/ToastContext", () => ({
  ToastProvider: ({ children }: { children: React.ReactNode }) => children,
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock("../../hooks/useLocalizedNavigate", () => ({
  useLocalizedNavigate: () => vi.fn(),
  useLocalizedPath: (path: string) => path,
}));
vi.mock("./useHydratedSocialProfiles", () => ({ useHydratedSocialProfiles: (value: unknown) => value }));
vi.mock("firebase/functions", async (importOriginal) => ({
  ...await importOriginal<typeof import("firebase/functions")>(),
  httpsCallable: mocks.httpsCallable,
}));

const activity = {
  id: "a1",
  userId: "owner",
  type: "Ride",
  kudosCount: 3,
  commentCount: 1,
  recentKudos: [],
} as unknown as Activity;

describe("ActivitySocialFooter callable mutations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks 는 mock*Once 대기열을 비우지 않는다. 임베드 경우는 SDK callable 대신 fetch 로 보내
    // 쌓아 둔 응답이 소비되지 않고 다음 테스트로 넘어가므로, callable 응답 대기열을 테스트마다 비운다.
    mocks.setKudos.mockReset();
    mocks.postComment.mockReset();
    mocks.signedIn = true;
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["web", "embedded"] as const)("submits kudos and comments with the %s Firebase services", async (scope) => {
    mocks.setKudos.mockResolvedValueOnce({ data: { enabled: true } });
    mocks.postComment.mockResolvedValueOnce({ data: { commentId: "c2" } });
    const viewer = { isAnonymous: false, getIdToken: vi.fn().mockResolvedValue("viewer-token") };
    const embeddedServices = {
      scope: "embedded",
      isSessionApproved: (user: unknown) => user === viewer,
      auth: { currentUser: viewer },
      firestore,
      functions: { app: { options: { projectId: "demo" } } },
      ensureAppCheckReady: vi.fn().mockResolvedValue(undefined),
      getAppCheckToken: vi.fn().mockResolvedValue("app-check"),
    } as unknown as FirebaseServices;
    const fetch = vi.fn(async (url: string) => new Response(JSON.stringify({
      result: url.endsWith("/setActivityKudos") ? { enabled: true } : { commentId: "c2" },
    }), { status: 200 }));
    if (scope === "embedded") vi.stubGlobal("fetch", fetch);
    const footer = <ActivitySocialFooter activity={activity} />;
    renderWithProviders(scope === "embedded"
      ? <FirebaseServicesProvider services={embeddedServices}>{footer}</FirebaseServicesProvider>
      : footer);

    const kudos = screen.getByRole("button", { name: "좋아요" });
    fireEvent.click(kudos);
    await waitFor(() => expect(kudos).toBeEnabled());
    expect(kudos).toHaveAttribute("aria-pressed", "true");
    expect(kudos).toHaveTextContent("4");

    const comment = screen.getByRole("button", { name: "댓글" });
    fireEvent.click(comment);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
    expect(comment).toHaveTextContent("2");

    if (scope === "embedded") {
      // 임베드는 SDK callable 이 아니라 승인 게이트웨이(fetch 직전 호스트 승인 재확인)로 보낸다.
      expect(mocks.httpsCallable).not.toHaveBeenCalled();
      expect(fetch.mock.calls.map(([url, init]) => [url.split("/").pop(), JSON.parse((init as RequestInit).body as string)])).toEqual([
        ["setActivityKudos", { data: { activityId: "a1", enabled: true } }],
        ["postActivityComment", { data: { activityId: "a1", text: "hello", parentId: null } }],
      ]);
      return;
    }
    expect(mocks.httpsCallable.mock.calls).toEqual([
      [functions, "setActivityKudos"],
      [functions, "postActivityComment"],
    ]);
    expect(mocks.setKudos).toHaveBeenCalledWith({ activityId: "a1", enabled: true });
    expect(mocks.postComment).toHaveBeenCalledWith({ activityId: "a1", text: "hello", parentId: null });
    expect(ensureAppCheckReady).toHaveBeenCalledTimes(2);
  });

  it("로그인 만료 알림 문구를 누르면 로그인 창을 연다 — 고칠 수 없는 실패 알림은 글자 그대로", async () => {
    mocks.setKudos.mockRejectedValueOnce(new FirebaseError("functions/unauthenticated", "expired"));
    renderWithProviders(<ActivitySocialFooter activity={activity} />);
    fireEvent.click(screen.getByRole("button", { name: "좋아요" }));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith("로그인이 만료되었습니다. 다시 로그인해 주세요.", "error", { resolve: expect.any(Object) }));
    const [, , options] = mocks.showToast.mock.calls.at(-1)!;
    options.resolve.onClick();
    expect(mocks.signIn).toHaveBeenCalledTimes(1);

    mocks.setKudos.mockRejectedValueOnce(new FirebaseError("functions/permission-denied", "blocked"));
    fireEvent.click(screen.getByRole("button", { name: "좋아요" }));
    await waitFor(() => expect(mocks.showToast).toHaveBeenLastCalledWith(expect.any(String), "error"));
  });

  it("앱 보안 확인 실패 알림 문구는 누르면 새로고침한다", async () => {
    mocks.setKudos.mockRejectedValueOnce(new FirebaseError("functions/unauthenticated", "app check"));
    renderWithProviders(<ActivitySocialFooter activity={activity} />);
    fireEvent.click(screen.getByRole("button", { name: "좋아요" }));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(expect.stringContaining("새로고침"), "error", { resolve: { onClick: expect.any(Function) } }));
  });

  it("로그인 전 「로그인 후 댓글을 남길 수 있어요」 칸을 누르면 로그인 창을 연다", () => {
    mocks.signedIn = false;
    renderWithProviders(<ActivitySocialFooter activity={activity} />);
    fireEvent.click(screen.getByRole("button", { name: "댓글" }));
    const input = screen.getByPlaceholderText("로그인 후 댓글을 남길 수 있어요");
    expect(input).toHaveAttribute("readonly");
    fireEvent.click(input);
    expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
    expect(mocks.signIn).toHaveBeenCalledTimes(1);
    expect(mocks.postComment).not.toHaveBeenCalled();
  });

  it("refreshes exact viewer membership on return and sends removal instead of another add", async () => {
    mocks.setKudos.mockResolvedValue({ data: { enabled: false } });
    const { rerender } = renderWithProviders(<ActivitySocialFooter activity={{ ...activity, kudosCount: 0, viewerHasKudos: false }} presentation="feed" />);
    rerender(<ActivitySocialFooter activity={{ ...activity, kudosCount: 1, viewerHasKudos: true }} presentation="feed" />);
    const button = screen.getByRole("button", { name: "좋아요" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(mocks.setKudos).toHaveBeenCalledWith({ activityId: "a1", enabled: false });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("좋아요 0")).toBeVisible();
  });
  it("prefers canonical false over a stale avatar and ignores a prior activity rejection", async () => {
    let reject!: (reason: unknown) => void;
    mocks.setKudos.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    const { rerender } = renderWithProviders(<ActivitySocialFooter activity={{ ...activity, viewerHasKudos: false, recentKudos: [{ userId: "viewer", nickname: "Viewer", profileImage: null }] }} presentation="feed" />);
    expect(screen.getByRole("button", { name: "좋아요" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "좋아요" }));
    await waitFor(() => expect(mocks.setKudos).toHaveBeenCalled());
    rerender(<ActivitySocialFooter activity={{ ...activity, id: "next", kudosCount: 7, viewerHasKudos: true }} presentation="feed" />);
    await act(async () => reject(new Error("late")));
    expect(screen.getByText("좋아요 7")).toBeVisible();
    expect(screen.getByRole("button", { name: "좋아요" })).toHaveAttribute("aria-pressed", "true");
    expect(mocks.showToast).not.toHaveBeenCalled();
  });
  it("keeps feed totals and pressed state consistent when a kudos write fails", async () => {
    mocks.setKudos.mockRejectedValueOnce(new Error("blocked"));
    renderWithProviders(<ActivitySocialFooter activity={activity} presentation="feed" />);
    const button = screen.getByRole("button", { name: "좋아요" });
    expect(screen.getByText("좋아요 3")).toBeVisible();
    expect(button).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(button);
    expect(screen.getByText("좋아요 4")).toBeVisible();
    expect(button).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.getByText("좋아요 3")).toBeVisible());
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(mocks.setKudos).toHaveBeenCalledWith({ activityId: "a1", enabled: true });
  });

  it("rolls back optimistic kudos when the callable rejects", async () => {
    mocks.setKudos.mockRejectedValueOnce(new Error("blocked"));
    renderWithProviders(<ActivitySocialFooter activity={activity} />);
    const button = screen.getByRole("button", { name: "좋아요" });
    expect(button).toHaveTextContent("3");
    fireEvent.click(button);
    expect(button).toHaveTextContent("4");
    await waitFor(() => expect(button).toHaveTextContent("3"));
    expect(mocks.setKudos).toHaveBeenCalledWith({ activityId: "a1", enabled: true });
    expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), "error");
  });

  it("rolls back the optimistic comment count and preserves input on failure", async () => {
    mocks.postComment.mockRejectedValueOnce(new Error("private"));
    renderWithProviders(<ActivitySocialFooter activity={activity} />);
    fireEvent.click(screen.getByRole("button", { name: "댓글" }));
    const input = screen.getByPlaceholderText("댓글을 입력하세요");
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(expect.any(String), "error"));
    expect(mocks.postComment).toHaveBeenCalledWith({ activityId: "a1", text: "hello", parentId: null });
    expect(input).toHaveValue("hello");
    expect(screen.getByRole("button", { name: "댓글" })).toHaveTextContent("1");
  });
});

it("shows only actual visible feed comments and keeps the composer closed until requested", () => {
  vi.clearAllMocks();
  const comment = { id: "c1", userId: "reader", nickname: "라이더", profileImage: null, text: "함께 달려 즐거웠어요", createdAt: Date.now() - 60000 };
  renderWithProviders(<ActivitySocialFooter activity={activity} presentation="feed" commentsPreview={[comment, { ...comment, id: "hidden", text: "숨긴 댓글", hiddenByOwner: true }, { ...comment, id: "deleted", text: "삭제 댓글", deletedAt: Date.now() }]} />);
  expect(screen.getByText("함께 달려 즐거웠어요")).toBeVisible();
  expect(screen.queryByText("숨긴 댓글")).not.toBeInTheDocument();
  expect(screen.queryByText("삭제 댓글")).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "댓글" }));
  expect(screen.getByRole("textbox")).toBeVisible();
  expect(screen.getByRole("button", { name: "등록" })).toHaveClass("ds-btn--md");
  const input = screen.getByRole("textbox");
  expect(input.tagName).toBe("TEXTAREA");
  expect(input).toHaveAttribute("rows", "1");
  fireEvent.change(input, { target: { value: "첫 줄\n두 번째 줄" } });
  expect(input).toHaveValue("첫 줄\n두 번째 줄");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(mocks.postComment).not.toHaveBeenCalled();
});
