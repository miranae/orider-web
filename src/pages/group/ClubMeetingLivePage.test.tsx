import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { Route, Routes, useNavigationType } from "react-router-dom";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { EmbeddedHostCapabilitiesContext, EmbeddedNavigationContext } from "../../embedded/EmbeddedNavigationContext";
import ClubMeetingLivePage from "./ClubMeetingLivePage";
const live = vi.hoisted(() => ({value: {data: null, loading: false, error: null as unknown, receivedAt: 0, locationSource: "normal", reload: () => {}}}));
const auth = vi.hoisted(() => ({user: {uid: "viewer"} as {uid: string} | null, reset: vi.fn()}));
vi.mock("../../vendor/world-observer", async importOriginal => ({...await importOriginal<object>(), resetObserverPacks: auth.reset}));
vi.mock("../../contexts/AuthContext", () => ({useAuth: () => ({user: auth.user, loading: false, signIn: vi.fn()}), AuthProvider: ({children}: {children: React.ReactNode}) => children}));
vi.mock("../../features/club-spectator/useMeetingSpectator", () => ({useMeetingSpectator: () => live.value}));
vi.mock("../../features/club-spectator/preferences", () => ({useSpectatorPreferences: () => ({value: {selectedUid: null}, update: vi.fn()})}));
vi.mock("../../features/club-preparation/MeetingDiscord", () => ({default: () => null}));
const show = () => renderWithProviders(<Routes><Route path="/club/:groupId/meetings/:meetingId/live" element={<ClubMeetingLivePage />} /></Routes>, {route: "/club/club-1/meetings/m-1/live"});
beforeEach(() => { live.value = {...live.value, data: null, error: null}; auth.user = {uid: "viewer"}; auth.reset.mockClear(); });

it("권한 없음은 회원 전용 안내로, 일시 오류는 다시 시도 안내로 나눈다 (#1955)", () => {
  live.value = {...live.value, error: Object.assign(new Error("denied"), {code: "functions/permission-denied"})};
  const view = show();
  expect(screen.getByText("클럽 회원만 볼 수 있어요.")).toBeInTheDocument();
  expect(screen.queryByText(/잠시 후 다시 시도/)).not.toBeInTheDocument();
  view.unmount();
  live.value = {...live.value, error: Object.assign(new Error("offline"), {code: "functions/unavailable"})};
  show();
  expect(screen.getByText(/잠시 후 다시 시도해주세요/)).toBeInTheDocument();
  expect(screen.queryByText("클럽 회원만 볼 수 있어요.")).not.toBeInTheDocument();
});

it("TC-1-11: returning from the embedded live meeting replaces the live entry", () => {
  function Meeting() { return <output data-testid="meeting-history">{useNavigationType()}</output>; }
  renderWithProviders(<EmbeddedNavigationContext.Provider value={() => {}}>
    <Routes>
      <Route path="/:lang/embed/clubs/:groupId/meetings/:meetingId/live" element={<ClubMeetingLivePage />} />
      <Route path="/:lang/embed/clubs/:groupId/meetings/:meetingId" element={<Meeting />} />
    </Routes>
  </EmbeddedNavigationContext.Provider>, { route: "/ko/embed/clubs/club-1/meetings/m-1/live" });
  fireEvent.click(screen.getByRole("link", { name: "← 모임 상세" }));
  expect(screen.getByTestId("meeting-history")).toHaveTextContent("REPLACE");
});

it.each([
  ["/ko/embed/clubs/club-1/meetings/m-1/live", [], true],
  ["/ko/embed/clubs/club-1/meetings/m-1/live", ["host.webBack.v1"], false],
  ["/ko/embed/event/e-1/meeting/club-1/m-1/live", [], true],
  ["/ko/embed/event/e-1/meeting/club-1/m-1/live", ["host.webBack.v1"], false],
  ["/ko/club/club-1/meetings/m-1/live", ["host.webBack.v1"], true],
])("%s 에서 호스트 기능 %j 이면 웹 뒤로 링크 표시=%s (#2715)", (route, capabilities, shown) => {
  renderWithProviders(<EmbeddedHostCapabilitiesContext.Provider value={capabilities}>
    <Routes>
      <Route path="/:lang/embed/clubs/:groupId/meetings/:meetingId/live" element={<ClubMeetingLivePage />} />
      <Route path="/:lang/embed/event/:eventId/meeting/:groupId/:meetingId/live" element={<ClubMeetingLivePage />} />
      <Route path="/:lang/club/:groupId/meetings/:meetingId/live" element={<ClubMeetingLivePage />} />
    </Routes>
  </EmbeddedHostCapabilitiesContext.Provider>, {route});
  expect(screen.queryByRole("link", {name: "← 모임 상세"}) != null).toBe(shown);
});

it("로그아웃하면 메모리에 둔 3D 팩을 버린다", () => {
  const tree = () => <Routes><Route path="/club/:groupId/meetings/:meetingId/live" element={<ClubMeetingLivePage />} /></Routes>;
  const view = renderWithProviders(tree(), {route: "/club/club-1/meetings/m-1/live"});
  expect(auth.reset).not.toHaveBeenCalled();
  auth.user = null;
  view.rerender(tree());
  expect(screen.getByText("로그인하고 클럽 모임을 관전하세요.")).toBeInTheDocument();
  expect(auth.reset).toHaveBeenCalledTimes(1);
});
