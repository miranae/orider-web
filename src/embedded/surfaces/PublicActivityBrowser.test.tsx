import { Activity } from "react";
import { embeddedCommentId } from "../commentTarget";
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicActivityBrowser from "./PublicActivityBrowser";
import { FirebaseServicesProvider } from "../../contexts/FirebaseServicesContext";
import { BUNDLED_FUNCTIONS_BASES } from "../../services/runtimeConfig";
const mocks = vi.hoisted(() => ({ services: { auth: { currentUser: { uid: "viewer" } } }, listeners: [] as (() => void)[], detailProps: vi.fn(), load: vi.fn() }));
vi.mock("../../services/firebase", () => ({ auth: undefined, firestore: undefined, functions: undefined, ensureAppCheckReady: vi.fn(), getAppCheckToken: vi.fn() }));
const render = (ui: React.ReactNode) => rtlRender(ui, { wrapper: ({ children }) => <FirebaseServicesProvider services={mocks.services as never}>{children}</FirebaseServicesProvider> });
vi.mock("firebase/auth", () => ({ onAuthStateChanged: (_auth: unknown, callback: () => void) => { mocks.listeners.push(callback); return () => { mocks.listeners = mocks.listeners.filter(fn => fn !== callback); }; } }));
vi.mock("../../services/activityDiscovery", () => ({ loadActivityDiscovery: mocks.load }));
vi.mock("./PublicActivitySurface", () => ({ default: (props: { activityId: string; initialDetail?: unknown }) => { mocks.detailProps(props); const { activityId } = props; return <div><span>detail:{activityId}</span><a href="/ko/athlete/author">author</a><a href="/ko/athlete/commenter">comment author</a><a href="/ko/settings">settings</a></div>; } }));
vi.mock("../../components/notifications/NotificationCommentTarget", () => ({ NotificationCommentTarget: ({ activityId, commentId }: { activityId: string; commentId: string }) => <div>target:{activityId}:{commentId}</div> }));
const row = { id: "public-ride", userId: "author", nickname: "Public Rider", profileImage: null, description: "Public Ride" };
const props = { activityId: "original", retryKey: 0, embedded: true, onReady: vi.fn(), onError: vi.fn() };
beforeEach(() => { mocks.services = { auth: { currentUser: { uid: "viewer" } } }; mocks.listeners = []; mocks.load.mockReset().mockResolvedValue({ items: [row], nextCursor: null }); });
afterEach(cleanup);
describe("embedded public profile navigation", () => {
  it("retains the visited activity and back stack after effect reconnection", async () => {
    const view = render(<Activity mode="visible"><PublicActivityBrowser {...props} /></Activity>);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    fireEvent.click(screen.getByRole("button", { name: "Public Ride" }));
    view.rerender(<Activity mode="hidden"><PublicActivityBrowser {...props} /></Activity>);
    view.rerender(<Activity mode="visible"><PublicActivityBrowser {...props} /></Activity>);
    expect(await screen.findByText("detail:public-ride")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "돌아가기" })).toHaveClass("ds-btn--icon-only");
    expect(screen.getByRole("button", { name: "돌아가기" })).toHaveAttribute("title", "돌아가기");
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    await screen.findByText("Public Rider");
  });
  it("binds the notification target only to the initial activity and re-mounts it on return", async () => {
    render(<PublicActivityBrowser {...props} commentId="outside-preview" />);
    expect(screen.getByText("target:original:outside-preview")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    expect(screen.queryByText(/target:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Public Ride" }));
    expect(screen.queryByText(/target:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    await screen.findByText("Public Rider");
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    expect(screen.getByText("target:original:outside-preview")).toBeInTheDocument();
  });
  it("strictly parses the explicit embed commentId contract", () => {
    expect(embeddedCommentId(new URLSearchParams("commentId=c_25-ABC"))).toBe("c_25-ABC");
    expect(embeddedCommentId(new URLSearchParams("comment=legacy"))).toBeNull();
    for (const query of ["commentId=", "commentId=a&commentId=b", "commentId=%2Fother", "commentId=%252Fother", "commentId=..", `commentId=${"a".repeat(201)}`]) {
      expect(embeddedCommentId(new URLSearchParams(query))).toBe("");
    }
  });
  it.each(["author", "comment author"])("opens %s through injected discovery and returns to original detail", async label => {
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: label }));
    await screen.findByText("Public Rider");
    expect(mocks.load).toHaveBeenCalledWith(mocks.services, { scope: "athlete", targetUid: label === "author" ? "author" : "commenter", limit: 20 });
    fireEvent.click(screen.getByRole("button", { name: "Public Ride" }));
    expect(screen.getByText("detail:public-ride")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    await screen.findByText("Public Rider");
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    expect(screen.getByText("detail:original")).toBeInTheDocument();
  });
  it("does not expose blocked profile data or fall back to raw profiles", async () => {
    mocks.load.mockResolvedValue({ items: [], nextCursor: null });
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("표시할 공개 활동이 없습니다.");
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
  });
  it("discards a delayed response after same-UID SDK replacement", async () => {
    let finish!: (value: unknown) => void;
    mocks.load.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await waitFor(() => expect(mocks.load).toHaveBeenCalled());
    act(() => { mocks.services.auth.currentUser = { uid: "viewer" }; mocks.listeners.slice().forEach(fn => fn()); });
    await act(async () => finish({ items: [row], nextCursor: null }));
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
    expect(screen.getByText("detail:original")).toBeInTheDocument();
  });
  it("never reuses preflight detail when returning from a profile", async () => {
    const initialDetail = { activity: { id: "original" } } as never;
    render(<PublicActivityBrowser {...props} initialDetail={initialDetail} />);
    expect(mocks.detailProps.mock.lastCall?.[0].initialDetail).toBe(initialDetail);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    fireEvent.click(screen.getByRole("button", { name: "돌아가기" }));
    expect(mocks.detailProps.mock.lastCall?.[0].initialDetail).toBeUndefined();
    props.onError.mockClear(); props.onReady.mockClear();
    mocks.detailProps.mock.lastCall?.[0].onError("activity_load_failed");
    mocks.detailProps.mock.lastCall?.[0].onReady();
    expect(props.onError).not.toHaveBeenCalled();
    expect(props.onReady).not.toHaveBeenCalled();
  });
  it("clears the profile when the injected Firebase app is replaced", async () => {
    const view = render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    mocks.services = { auth: { currentUser: { uid: "viewer" } } };
    view.rerender(<PublicActivityBrowser {...props} />);
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
    expect(screen.getByText("detail:original")).toBeInTheDocument();
  });
  it("clears previous rows when a continuation loses access", async () => {
    mocks.load.mockResolvedValueOnce({ items: [row], nextCursor: "next" }).mockRejectedValueOnce(new Error("permission-denied"));
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    fireEvent.click(screen.getByRole("button", { name: "더 보기" }));
    await screen.findByRole("alert");
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
  });
  it("reports unsupported destinations without silent native acceptance", () => {
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "settings" }));
    expect(screen.getByRole("status")).toHaveTextContent("이 화면에서 지원하지 않는 이동입니다.");
  });
});
it("does not reload the athlete activity list while it stays open", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "setTimeout"] });
  try {
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Public Rider")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(mocks.load).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Public Rider")).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

it("keeps a recent athlete page on tab return and requires explicit refresh after expiry", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const show = (value: boolean) => {
    hidden.mockReturnValue(value);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
  };
  try {
    render(<PublicActivityBrowser {...props} />);
    fireEvent.click(screen.getByRole("link", { name: "author" }));
    await screen.findByText("Public Rider");
    show(true);
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
    show(false);
    expect(screen.getByText("Public Rider")).toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    show(true);
    now.mockReturnValue(1_030_000);
    show(false);
    expect(screen.queryByText("Public Rider")).not.toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
    await screen.findByText("Public Rider");
    expect(mocks.load).toHaveBeenCalledTimes(2);
  } finally { hidden.mockRestore(); now.mockRestore(); }
});

it("reuses an authorized athlete page when the same embedded surface reconnects", async () => {
  const view = render(<Activity mode="visible"><PublicActivityBrowser {...props} /></Activity>);
  fireEvent.click(screen.getByRole("link", { name: "author" }));
  await screen.findByText("Public Rider");
  view.rerender(<Activity mode="hidden"><PublicActivityBrowser {...props} /></Activity>);
  view.rerender(<Activity mode="visible"><PublicActivityBrowser {...props} /></Activity>);
  expect(screen.getByText("Public Rider")).toBeVisible();
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

// 실패 문구 자체를 누르면 다시 읽는다 — 「다시 시도」 버튼을 새로 두지 않는다.
it("re-reads the embedded profile when its failure text is pressed and logs the failure", async () => {
  const errorLogger = await import("../../services/errorLogger");
  const logged = vi.spyOn(errorLogger, "logClientError").mockImplementation(() => {});
  mocks.load.mockRejectedValueOnce(new Error("offline"));
  render(<PublicActivityBrowser {...props} />);
  fireEvent.click(screen.getByRole("link", { name: "author" }));
  const failure = await screen.findByRole("button", { name: "현재 프로필 활동을 확인할 수 없습니다." });
  expect(logged).toHaveBeenCalledWith("PublicActivityBrowser.profile", expect.any(Error), { targetUid: "author" }, mocks.services);
  expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  fireEvent.click(failure);
  expect(await screen.findByText("Public Rider")).toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("현재 프로필 활동을 확인할 수 없습니다.")).toBeNull();
  logged.mockRestore();
});

it.each(["development", "production"] as const)("keeps the %s bundled provider for initial and continuation requests and discards replaced-provider pages", async environment => {
  const previous = { auth: { currentUser: { uid: "viewer" } }, functions: { customDomain: BUNDLED_FUNCTIONS_BASES[environment], app: { name: `embedded-${environment}` } } };
  mocks.services = previous;
  let finish!: (value: unknown) => void;
  mocks.load.mockResolvedValueOnce({ items: [row], nextCursor: "ad1.next" })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ items: [{ ...row, nickname: "Replacement Rider" }], nextCursor: null });
  const view = render(<PublicActivityBrowser {...props} />);
  fireEvent.click(screen.getByRole("link", { name: "author" }));
  await screen.findByText("Public Rider");
  expect(mocks.load).toHaveBeenNthCalledWith(1, previous, { scope: "athlete", targetUid: "author", limit: 20 });
  fireEvent.click(screen.getByRole("button", { name: "더 보기" }));
  await waitFor(() => expect(mocks.load).toHaveBeenNthCalledWith(2, previous, { scope: "athlete", targetUid: "author", limit: 20, cursor: "ad1.next" }));
  const replacement = { ...previous, auth: { currentUser: { uid: "viewer" } }, functions: { ...previous.functions, app: { name: "replacement-embedded" } } };
  mocks.services = replacement;
  view.rerender(<PublicActivityBrowser {...props} />);
  expect(screen.getByText("detail:original")).toBeInTheDocument();
  await act(async () => finish({ items: [{ ...row, nickname: "Stale Rider" }], nextCursor: null }));
  expect(screen.queryByText("Stale Rider")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("link", { name: "author" }));
  await screen.findByText("Replacement Rider");
  expect(mocks.load).toHaveBeenLastCalledWith(replacement, { scope: "athlete", targetUid: "author", limit: 20 });
});
