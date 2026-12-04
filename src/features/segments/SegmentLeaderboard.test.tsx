import { createSurfaceLoading, SurfaceLoadingContext } from "../../embedded/surfaceLoading";
import { fireEvent, screen, waitFor, act } from "@testing-library/react";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { simulateLogin } from "../../__tests__/mocks/firebase";
import SegmentLeaderboard from "./SegmentLeaderboard";
const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../../services/segmentLeaderboard", async importOriginal => ({ ...await importOriginal<typeof import("../../services/segmentLeaderboard")>(), loadSegmentLeaderboard: mocks.load }));
vi.mock("../../hooks/useGroup", () => ({ useMyGroups: () => ({ groups: [{ id: "club", name: "남산 클럽" }], error: null, retry: vi.fn() }) }));
const response = (name = "라이더", nextCursor: string | null = "next") => ({ entries: [{ id: "e", activityId: "a", userId: "rider", nickname: name, elapsedTime: 100000, averageSpeed: 36, startDate: Date.now() }], nextCursor, scannedCount: 50, limitReached: false, scopeMemberCount: null });
beforeEach(() => { mocks.load.mockReset(); mocks.load.mockResolvedValue(response()); });
it("uses server units, transmits period and scope, and replaces rather than retaining old pages", async () => {
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  expect(await screen.findByRole("link", { name: /라이더/ })).toHaveAttribute("href", "/ko/activity/a");
  expect(screen.getByText(/36.0 km\/h/)).toBeInTheDocument();
  mocks.load.mockResolvedValueOnce(response("다음 라이더", null));
  fireEvent.click(screen.getByRole("button", { name: "다음 빠른 기록 확인" }));
  await screen.findByRole("link", { name: /다음 라이더/ });
  expect(mocks.load).toHaveBeenLastCalledWith(expect.anything(), "test-uid", expect.objectContaining({ cursor: "next", scope: "all", fromMs: expect.any(Number), toMs: expect.any(Number) }), expect.any(AbortSignal));
  fireEvent.change(screen.getByLabelText("비교 대상"), { target: { value: "club" } });
  expect(screen.queryByRole("link", { name: /다음 라이더/ })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "처음부터 조회·새로고침" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("내 클럽"), { target: { value: "club" } });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  await waitFor(() => expect(mocks.load).toHaveBeenLastCalledWith(expect.anything(), "test-uid", expect.objectContaining({ scope: "club", clubId: "club" }), expect.any(AbortSignal)));
});
it("drops late scope responses and clears previously visible records on denied refresh", async () => {
  let resolve!: (v: unknown) => void;
  mocks.load.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  fireEvent.change(screen.getByLabelText("비교 대상"), { target: { value: "following" } });
  await act(async () => resolve(response("오래된 라이더")));
  expect(screen.queryByRole("link", { name: /오래된 라이더/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  await screen.findByRole("link", { name: /라이더/ });
  mocks.load.mockRejectedValueOnce({ code: "functions/permission-denied" });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  await screen.findByRole("alert"); expect(screen.queryByRole("link", { name: /라이더/ })).not.toBeInTheDocument();
});
it("offers continuation even when a scanned page has no eligible rider", async () => {
  mocks.load.mockResolvedValue({ ...response(), entries: [] });
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  expect(await screen.findByRole("button", { name: "다음 빠른 기록 확인" })).toBeEnabled();
});

it("announces a completed empty embedded result without a resolution control", async () => {
  mocks.load.mockResolvedValue({ ...response("", null), entries: [] });
  const flow = createSurfaceLoading("segment-detail", vi.fn(), vi.fn());
  renderWithProviders(<SurfaceLoadingContext.Provider value={flow}><SegmentLeaderboard segmentId="s" /></SurfaceLoadingContext.Provider>,
    { authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  const state = await screen.findByRole("status");
  expect(state).toHaveTextContent("아직 기록이 없어요");
  expect(state.querySelector("a, button")).toBeNull();
});

it("keeps detailed criteria collapsed and gives anonymous riders a readable label", async () => {
  mocks.load.mockResolvedValue({ ...response("", null), scopeMemberCount: 3 });
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  expect(screen.getByText("비교 기준과 조회 범위").closest("details")).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  expect(await screen.findByRole("link", { name: /라이더/ })).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("이 페이지에서 확인된 라이더 1명 · 대상 회원 3명");
});

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
it("requires explicit refresh after an expired tab return and clears records on failure", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  const load = screen.getByRole("button", { name: "처음부터 조회·새로고침" });
  fireEvent.click(load);
  await screen.findByRole("link", { name: /라이더/ });
  now.mockReturnValue(1_000_000 + 5 * 60_000);
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(mocks.load).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("link", { name: /라이더/ })).toBeInTheDocument();
  await act(async () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
  await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByRole("link", { name: /라이더/ })).not.toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(1);
  mocks.load.mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(load);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
it("rejects an in-flight result delivered while hidden and waits for another explicit request", async () => {
  let visibility: DocumentVisibilityState = "visible", resolve!: (value: unknown) => void;
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  mocks.load.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  const load = screen.getByRole("button", { name: "처음부터 조회·새로고침" });
  fireEvent.click(load);
  await act(async () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); resolve(response("이전 라이더")); });
  expect(screen.queryByRole("link", { name: /이전 라이더/ })).not.toBeInTheDocument();
  await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); });
  expect(mocks.load).toHaveBeenCalledTimes(1);
  fireEvent.click(load);
  expect(await screen.findByRole("link", { name: /라이더/ })).toBeInTheDocument();
});

it("clears a displayed result when the same UID receives a new SDK session", async () => {
 renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
 fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
 await screen.findByRole("link", { name: /라이더/ });
 await act(async()=>{simulateLogin({uid:"test-uid",displayName:"새 세션",email:"test@example.com",photoURL:null})});
 expect(screen.queryByRole("link",{name:/라이더/})).not.toBeInTheDocument();
 expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("reuses the selected ranking page after a fast hidden-visible round trip", async () => {
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  renderWithProviders(<SegmentLeaderboard segmentId="s" />, { authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "처음부터 조회·새로고침" }));
  await screen.findByRole("link", { name: /라이더/ });
  mocks.load.mockResolvedValueOnce(response("다음 페이지", null));
  fireEvent.click(screen.getByRole("button", { name: "다음 빠른 기록 확인" }));
  await screen.findByRole("link", { name: /다음 페이지/ });
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(mocks.load).toHaveBeenCalledTimes(2);
  await act(async () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByRole("link", { name: /다음 페이지/ })).not.toBeInTheDocument();
  await act(async () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); });
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("link", { name: /다음 페이지/ })).toBeInTheDocument();
});

it("로그인 전 안내 문구를 누르면 로그인 창을 열고, 새 버튼은 만들지 않는다", async () => {
  renderWithProviders(<SegmentLeaderboard segmentId="s" />);
  fireEvent.click(await screen.findByText("로그인하면 내 기록을 확인할 수 있습니다"));
  expect(screen.queryByRole("button", { name: "로그인" })).not.toBeInTheDocument();
  expect(await screen.findByRole("dialog", { name: "로그인" })).toBeInTheDocument();
  expect(mocks.load).not.toHaveBeenCalled();
});
