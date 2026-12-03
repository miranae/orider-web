import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import MeetingSpectatorView from "./MeetingSpectatorView";
import { spectatorFixture } from "./fixtures";
const mockServices = vi.hoisted(() => ({auth: {currentUser: {uid: "spectator-viewer"} as {uid: string} | null}}));
vi.mock("../../contexts/FirebaseServicesContext", () => ({useFirebaseServices: () => mockServices}));
vi.mock("../../services/errorLogger", () => ({logClientError: vi.fn()}));
vi.mock("../../components/event/EventMap", () => ({default: ({selectedUid, onSelectParticipant, onLogError}: {selectedUid: string | null; onSelectParticipant: (uid: string | null) => void; onLogError?: (source: string, error: unknown, context?: Record<string, unknown>) => void}) => <><button onClick={() => onSelectParticipant("rider-two")}>지도 선택 {selectedUid}</button><button onClick={() => onSelectParticipant(null)}>지도 팝업 닫기</button>{onLogError && <button onClick={() => onLogError("EventMap.render", new Error("tile error"), {sourceId: "mapbox://test"})}>지도 오류 로그</button>}</>}));
describe("클럽 가상 관전", () => {
  it("배번 없이 검색·선택·팔로우하고 코스 전체 보기에서도 친구 선택을 유지한다", () => {
    renderWithProviders(<MeetingSpectatorView snapshot={spectatorFixture(100000)} now={100000} receivedAt={100000} en={false} />);
    expect(screen.getAllByText("0 W")[0]).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "지도 선택"}));
    expect(screen.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", {name: "나래 팔로우"}));
    fireEvent.click(screen.getByRole("button", {name: /팔로우만 보기/}));
    expect(screen.queryByRole("button", {name: "솔바람", exact: true})).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), {target: {value: "rider-two"}});
    expect(screen.getByRole("button", {name: "나래", exact: true})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "지도 팝업 닫기"}));
    expect(screen.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
    const fitCourse = screen.getByRole("button", {name: "코스 전체 보기"});
    // 코스 전체 보기는 코스 이름 옆 아이콘 전용 버튼이다.
    expect(fitCourse.className).toContain("ds-btn--icon-only");
    expect(fitCourse).toHaveAttribute("title", "코스 전체 보기");
    expect(fitCourse.closest(".club-live-title-action")?.querySelector("h2")).toBeInTheDocument();
    fireEvent.click(fitCourse);
    expect(screen.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
  });
  it("종료 후 실시간 위치 대신 모임 결과와 기록 비교 진입을 제공한다", () => {
    renderWithProviders(<MeetingSpectatorView snapshot={{...spectatorFixture(100000), status: "FINISHED", course: null, locations: []}} now={100000} receivedAt={100000} en={false} />);
    expect(screen.getByRole("link", {name: "모임 결과 확인"})).toHaveAttribute("href", "/ko/club/fixture-club/meetings/fixture#meeting-results");
    expect(screen.queryByText(/지도 선택/)).not.toBeInTheDocument();
  });
});

it("위치가 없는 출발 대기 친구도 검색하고 선택한다", () => {
  renderWithProviders(<MeetingSpectatorView snapshot={{...spectatorFixture(100000), participants: [{uid: "waiting", displayName: "출발 전 친구", status: "REGISTERED"}], locations: []}} now={100000} receivedAt={100000} en={false} />);
  fireEvent.change(screen.getByRole("textbox"), {target: {value: "출발 전 친구"}});
  fireEvent.click(screen.getByRole("button", {name: "출발 전 친구", exact: true}));
  expect(screen.getByRole("button", {name: "출발 전 친구", exact: true})).toHaveAttribute("aria-pressed", "true");
  expect(screen.getAllByText("출발 대기").length).toBeGreaterThan(0);
});
it("취소된 모임에 결과 업로드를 안내하지 않는다", () => {
  renderWithProviders(<MeetingSpectatorView snapshot={{...spectatorFixture(100000), status: "CANCELLED"}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByText("모임이 취소됐어요")).toBeInTheDocument();
  expect(screen.queryByRole("link", {name: "모임 결과 확인"})).not.toBeInTheDocument();
});

it("출발 전에 고른 친구의 위치가 들어오면 재선택 없이 지도를 따라간다", () => {
  const fixture = spectatorFixture(100000);
  const waiting = {...fixture, participants: [{uid: "rider-two", displayName: "나래", status: "REGISTERED"}], locations: []};
  const view = renderWithProviders(<MeetingSpectatorView snapshot={waiting} now={100000} receivedAt={100000} en={false} />);
  fireEvent.click(screen.getByRole("button", {name: "나래", exact: true}));
  view.rerender(<MeetingSpectatorView snapshot={{...fixture, participants: [{uid: "rider-two", displayName: "나래", status: "RIDING"}]}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByRole("button", {name: "지도 선택 rider-two"})).toBeInTheDocument();
  expect(screen.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
});

it("목록의 팔로우는 친구를 지도에서 바로 선택하고 위치가 없으면 기다림을 알린다", () => {
  const fixture = spectatorFixture(100000);
  const view = renderWithProviders(<MeetingSpectatorView snapshot={fixture} now={100000} receivedAt={100000} en={false} />);
  fireEvent.click(screen.getByRole("button", {name: "나래 팔로우"}));
  expect(screen.getByRole("button", {name: "나래 팔로우"})).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", {name: "지도 선택 rider-two"})).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", {name: "새벽 팔로우"}));
  expect(screen.getByRole("status")).toHaveTextContent("선택한 참가자의 위치를 기다리고 있어요.");

  const latest = {...fixture, locations: [...fixture.locations, {...fixture.locations[0], uid: "rider-four", displayName: "새벽"}]};
  view.rerender(<MeetingSpectatorView snapshot={latest} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByRole("button", {name: "지도 선택 rider-four"})).toBeInTheDocument();
  expect(screen.queryByText("선택한 참가자의 위치를 기다리고 있어요.")).not.toBeInTheDocument();
});

it("지도 오류를 주입된 서비스 객체와 함께 logClientError로 기록한다", async () => {
  const { logClientError } = await import("../../services/errorLogger");
  renderWithProviders(<MeetingSpectatorView snapshot={spectatorFixture(100000)} now={100000} receivedAt={100000} en={false} />);
  fireEvent.click(screen.getByRole("button", {name: "지도 오류 로그"}));
  expect(logClientError).toHaveBeenCalledWith("EventMap.render", expect.any(Error), {sourceId: "mapbox://test"}, mockServices, mockServices.auth.currentUser);
});

it("코스 없는 야외 모임도 위치가 오면 지도를 보여 주고 코스 준비 안내를 띄우지 않는다 (#4215)", () => {
  const fixture = spectatorFixture(100000);
  const free = {...fixture, course: null, locations: fixture.locations.map(r => ({...r, courseId: null, progressM: null, gapToLeaderM: null}))};
  renderWithProviders(<MeetingSpectatorView snapshot={free} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByRole("heading", {name: "함께 달리는 위치"})).toBeInTheDocument();
  expect(screen.getByRole("button", {name: /지도 선택/})).toBeInTheDocument();
  expect(screen.queryByRole("button", {name: "코스 전체 보기"})).not.toBeInTheDocument();
  expect(screen.queryByText(/모임 코스를 준비하고 있어요/)).not.toBeInTheDocument();
});

it("위치 출처가 정상이 아니면 배너를 한 줄로 보이고 정상이면 숨긴다 (#1952)", () => {
  const view = renderWithProviders(<MeetingSpectatorView snapshot={spectatorFixture(100000)} now={100000} receivedAt={100000} en={false} locationSource="failed" />);
  expect(screen.getByText(/위치 연결 실패/)).toBeInTheDocument();
  view.rerender(<MeetingSpectatorView snapshot={spectatorFixture(100000)} now={100000} receivedAt={100000} en={false} locationSource="outage" />);
  expect(screen.getByText(/대체 경로로 위치를 받고 있어요/)).toBeInTheDocument();
  view.rerender(<MeetingSpectatorView snapshot={spectatorFixture(100000)} now={100000} receivedAt={100000} en={false} locationSource="normal" />);
  expect(screen.queryByText(/위치 연결|대체 경로/)).not.toBeInTheDocument();
});

it("센서를 받지 못하는 비참가 관람자에게는 빈 파워 칸 대신 안내를, 참가자에게는 파워 칸을 보인다 (#1956)", () => {
  const fixture = spectatorFixture(100000);
  // 값이 없는 주행자만 남겨 빈 칸 여부를 본다.
  const noPower = {...fixture, locations: fixture.locations.map(r => ({...r, powerWatts: null, powerExpiresAtMs: null}))};
  const view = renderWithProviders(<MeetingSpectatorView snapshot={noPower} now={100000} receivedAt={100000} en={false} />);
  expect(screen.queryByText("파워")).not.toBeInTheDocument();
  expect(screen.getByText(/파워는 주행 참가자만 볼 수 있어요/)).toBeInTheDocument();
  const asRider = {...noPower, participants: [...noPower.participants!, {uid: "spectator-viewer", displayName: "나", status: "RIDING"}]};
  view.rerender(<MeetingSpectatorView snapshot={asRider} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getAllByText("파워").length).toBeGreaterThan(0);
  expect(screen.queryByText(/파워는 주행 참가자만/)).not.toBeInTheDocument();
});


it("빈 상태 문구를 명단 0명·출발 전·주행 중으로 나눈다 (#1954)", () => {
  const fixture = spectatorFixture(100000);
  const view = renderWithProviders(<MeetingSpectatorView snapshot={{...fixture, participants: [], locations: []}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByText("아직 참석 명단이 없어요.")).toBeInTheDocument();
  view.rerender(<MeetingSpectatorView snapshot={{...fixture, status: "OPEN", participants: undefined, locations: []}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByText("출발하면 참가자 위치를 보여 드려요.")).toBeInTheDocument();
  view.rerender(<MeetingSpectatorView snapshot={{...fixture, participants: undefined, course: null, locations: []}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByText("주행 중인 참가자의 위치를 기다리고 있어요.")).toBeInTheDocument();
  expect(screen.getByText(/정해진 코스가 없는 모임이에요/)).toBeInTheDocument();
});
