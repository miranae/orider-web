import { simulateLogin } from "../../__tests__/mocks/firebase";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NotificationCommentTarget } from "./NotificationCommentTarget";
const state = vi.hoisted(() => ({ user: { uid: "viewer", isAnonymous: false } as { uid: string; isAnonymous: boolean } | null, comment: vi.fn(), signIn: vi.fn() }));
vi.mock("react-router-dom", async original => ({ ...await original<typeof import("react-router-dom")>(), useParams: () => ({ activityId: "ride" }), useSearchParams: () => [new URLSearchParams("comment=target")] }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user, signIn: state.signIn, loading: false }) }));
vi.mock("../../services/webNotifications", () => ({ createWebNotificationClient: () => ({ comment: state.comment }) }));
beforeEach(() => { vi.clearAllMocks(); state.user = { uid: "viewer", isAnonymous: false }; state.comment.mockResolvedValue({ comment: { id: "target", nickname: "작성자", text: "멀리 있는 정확한 댓글" } }); });
afterEach(cleanup);
it("focuses a new destination but preserves keyboard focus during access refresh", async () => {
  const view = render(<><input aria-label="댓글 작성" /><NotificationCommentTarget activityId="ride" commentId="target" /></>);
  await screen.findByText("멀리 있는 정확한 댓글");
  await waitFor(() => expect(screen.getByText("멀리 있는 정확한 댓글").closest('[tabindex="-1"]')).toHaveFocus());
  const input = screen.getByRole("textbox", { name: "댓글 작성" });
  input.focus();
  // 접근 재확인(내용 변경 신호)으로 다시 그려도 키보드 포커스는 유지한다.
  await act(async () => window.dispatchEvent(new CustomEvent("orider:activity-content-changed", { detail: { activityId: "ride" } })));
  await screen.findByText("멀리 있는 정확한 댓글");
  expect(state.comment).toHaveBeenCalledTimes(2);
  expect(input).toHaveFocus();
  view.rerender(<><input aria-label="댓글 작성" /><NotificationCommentTarget activityId="ride" commentId="another" /></>);
  await screen.findByText("멀리 있는 정확한 댓글");
  await waitFor(() => expect(screen.getByText("멀리 있는 정확한 댓글").closest('[tabindex="-1"]')).toHaveFocus());
});
it("loads an exact comment independently of paginated preview comments", async () => {
  render(<NotificationCommentTarget />); expect(await screen.findByText("멀리 있는 정확한 댓글")).toBeInTheDocument();
  expect(state.comment).toHaveBeenCalledWith("ride", "target");
});
it.each([null, "denied"])("explains deleted/blocked comment %s without stale body", async condition => {
  if (condition === null) state.comment.mockResolvedValue({ comment: null }); else state.comment.mockRejectedValue({ code: "functions/permission-denied" });
  render(<NotificationCommentTarget />);
  expect(await screen.findByText(/댓글이 삭제·숨김/)).toBeInTheDocument(); expect(screen.queryByText("멀리 있는 정확한 댓글")).not.toBeInTheDocument();
});
it("preserves the URL while requesting sign-in and ignores a previous viewer's response", async () => {
  let resolve!: (v: unknown) => void; state.comment.mockReturnValue(new Promise(r => { resolve = r; }));
  const view = render(<NotificationCommentTarget />); state.user = null; view.rerender(<NotificationCommentTarget />);
  fireEvent.click(screen.getByRole("button", { name: "로그인" })); expect(state.signIn).toHaveBeenCalled();
  await act(async () => resolve({ comment: { text: "old private text" } })); expect(screen.queryByText("old private text")).not.toBeInTheDocument();
});
it("clears the displayed comment immediately on safety changes and explains revoked access", async () => {
  render(<NotificationCommentTarget />); await screen.findByText("멀리 있는 정확한 댓글");
  state.comment.mockRejectedValue({ code: "functions/permission-denied" });
  act(() => window.dispatchEvent(new CustomEvent("orider:activity-safety-changed", { detail: { activityId: "ride" } })));
  expect(screen.queryByText("멀리 있는 정확한 댓글")).not.toBeInTheDocument();
  await screen.findByText(/댓글이 삭제·숨김/);
});
it("hides comment text while backgrounded and reuses a recent check on return", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const show = (value: DocumentVisibilityState) => {
    visibility.mockReturnValue(value);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
  };
  try {
    visibility.mockReturnValue("visible");
    render(<NotificationCommentTarget />); await screen.findByText("멀리 있는 정확한 댓글");
    show("hidden");
    expect(screen.queryByText("멀리 있는 정확한 댓글")).not.toBeInTheDocument();
    show("visible");
    expect(screen.getByText("멀리 있는 정확한 댓글")).toBeInTheDocument();
    expect(state.comment).toHaveBeenCalledTimes(1);
    show("hidden");
    now.mockReturnValue(1_000_000 + 5 * 60_000);
    state.comment.mockResolvedValue({ comment: null });
    show("visible");
    expect(screen.queryByText("멀리 있는 정확한 댓글")).not.toBeInTheDocument();
    expect(state.comment).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
    await screen.findByText(/댓글이 삭제·숨김/);
    expect(state.comment).toHaveBeenCalledTimes(2);
  } finally { visibility.mockRestore(); now.mockRestore(); }
});

it("uses explicit embedded activity/comment targets instead of route parameters", async () => {
  render(<NotificationCommentTarget activityId="embedded-ride" commentId="comment-25" embedded />);
  await screen.findByText("멀리 있는 정확한 댓글");
  expect(state.comment).toHaveBeenCalledWith("embedded-ride", "comment-25");
});
it.each(["", "../bad", "a/b", "a".repeat(201)])("rejects malformed explicit targets without an API read: %s", commentId => {
  render(<NotificationCommentTarget activityId="ride" commentId={commentId} embedded />);
  expect(screen.getByText(/댓글이 삭제·숨김/)).toBeInTheDocument();
  expect(state.comment).not.toHaveBeenCalled();
});
it("does not inherit the router comment when the explicit target is absent", () => {
  render(<NotificationCommentTarget activityId="other-ride" commentId={null} embedded />);
  expect(state.comment).not.toHaveBeenCalled();
});
it("discards a pending response after exact SDK user replacement", async () => {
  let resolve!: (value: unknown) => void;
  state.comment.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue({ comment: null });
  render(<NotificationCommentTarget activityId="ride" commentId="target" embedded />);
  act(() => simulateLogin({ uid: "viewer" }));
  await act(async () => resolve({ comment: { text: "stale target body" } }));
  expect(screen.queryByText("stale target body")).not.toBeInTheDocument();
});
it("does not poll the exact comment and requests explicit reload after verification ages", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  vi.useFakeTimers({ toFake: ["setInterval", "setTimeout"] });
  try {
    render(<NotificationCommentTarget />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("멀리 있는 정확한 댓글")).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(state.comment).toHaveBeenCalledTimes(1);
    expect(screen.getByText("멀리 있는 정확한 댓글")).toBeInTheDocument();
    now.mockReturnValue(1_000_000 + 5 * 60_000);
    await act(async () => { window.dispatchEvent(new Event("focus")); await vi.advanceTimersByTimeAsync(0); });
    expect(state.comment).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("멀리 있는 정확한 댓글")).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "새로고침" })); await vi.advanceTimersByTimeAsync(0); });
    expect(state.comment).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); now.mockRestore(); }
});
