import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import MeetingSpectatorView from "./MeetingSpectatorView";
import { spectatorFixture } from "./fixtures";
const renderEventMap = vi.hoisted(() => vi.fn());
const mapMounts = vi.hoisted(() => ({count: 0}));
const mockServices = vi.hoisted(() => ({auth: {currentUser: {uid: "spectator-viewer"} as {uid: string} | null}}));
vi.mock("../../contexts/FirebaseServicesContext", () => ({useFirebaseServices: () => mockServices}));
vi.mock("../../services/errorLogger", () => ({logClientError: vi.fn()}));
vi.mock("../../components/event/EventMap", () => ({default: function EventMapStub(props: React.ComponentProps<typeof import("../../components/event/EventMap").default>) {
  renderEventMap(props);
  useState(() => ++mapMounts.count);
  const {selectedUid, onSelectParticipant, onLogError} = props;
  return <><button onClick={() => onSelectParticipant("rider-two")}>지도 선택 {selectedUid}</button>{onLogError && <button onClick={() => onLogError("EventMap.render", new Error("tile error"), {sourceId: "mapbox://test"})}>지도 오류 로그</button>}</>;
}}));
describe("클럽 가상 관전", () => {
  it("배번 없이 검색·선택·팔로우하고 코스 전체 보기에서도 친구 선택을 유지한다", () => {
    const fixture = spectatorFixture(100000);
    const ranked = {...fixture, locations: fixture.locations.map(r => ({...r, rank: r.uid === "rider-one" ? 1 : 2}))};
    renderWithProviders(<MeetingSpectatorView snapshot={ranked} now={100000} receivedAt={100000} en={false} />);
    const table = within(screen.getByRole("table"));
    const [header, leader, second] = table.getAllByRole("row");
    expect(within(leader).getByRole("rowheader")).toHaveTextContent("솔바람");
    expect(within(second).getByRole("rowheader")).toHaveTextContent("나래");
    expect(within(header).getByRole("columnheader", {name: "순위"})).toHaveAttribute("aria-sort", "ascending");
    expect(within(second).getAllByRole("cell")[0]).toHaveTextContent("2");
    expect(within(header).getByRole("columnheader", {name: "선두 격차"})).toBeInTheDocument();
    expect(within(second).getByText("+120 m")).toBeInTheDocument();
    expect(within(second).getByText("0 W")).toBeInTheDocument();
    fireEvent.click(within(leader).getByText("2.40 km"));
    expect(screen.getByRole("button", {name: "지도 선택 rider-one"})).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", {name: "지도 선택 rider-one"}));
    expect(within(second).getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(second).getByRole("button", {name: "나래 팔로우"}));
    fireEvent.click(screen.getByRole("button", {name: /팔로우만 보기/}));
    expect(table.queryByRole("button", {name: "솔바람", exact: true})).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox"), {target: {value: "rider-two"}});
    expect(table.getByRole("button", {name: "나래", exact: true})).toBeInTheDocument();
    const fitCourse = screen.getByRole("button", {name: "코스 전체 보기"});
    fireEvent.click(fitCourse);
    expect(table.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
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

it("야외 관람에서는 지도와 이름순 위치 정보를 표시하고 코스 비교는 숨긴다", () => {
  const fixture = spectatorFixture(100000);
  const free = {...fixture, course: null, locations: fixture.locations.map(r => ({...r, courseId: null, progressM: null, gapToLeaderM: null}))};
  const view = renderWithProviders(<MeetingSpectatorView snapshot={free} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByRole("heading", {name: "함께 달리는 위치"})).toBeInTheDocument();
  expect(screen.getByRole("button", {name: /지도 선택/})).toBeInTheDocument();
  expect(screen.queryByRole("button", {name: "코스 전체 보기"})).not.toBeInTheDocument();
  expect(screen.queryByText(/모임 코스를 준비하고 있어요/)).not.toBeInTheDocument();
  const table = screen.getByRole("table");
  expect(within(table).getAllByRole("columnheader").map(header => header.textContent))
    .toEqual(["닉네임", "참가 상태", "속도", "위치 수신", "팔로우"]);
  expect(within(table).getByRole("columnheader", {name: "닉네임"})).toHaveAttribute("aria-sort", "ascending");
  expect(within(table).getAllByRole("rowheader").map(row => row.textContent)).toEqual(["나래", "새벽", "솔바람", "여울"]);
  expect(screen.queryByText(/같은 코스에서의 앞뒤 간격/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name: /지도 선택/}));
  expect(within(table).getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(within(table).getByText("28.8 km/h"));
  expect(screen.getByRole("button", {name: "지도 선택 rider-one"})).toBeInTheDocument();

  view.rerender(<MeetingSpectatorView snapshot={{...fixture, venue: "outdoor"}} now={100000} receivedAt={100000} en={false} />);
  expect(screen.getByRole("button", {name: "코스 전체 보기"})).toBeInTheDocument();
  expect(screen.queryByRole("columnheader", {name: /순위|코스 위치|선두 격차/})).not.toBeInTheDocument();
  expect(screen.queryByText(/같은 코스에서의 앞뒤 간격/)).not.toBeInTheDocument();
  expect(within(table).getAllByRole("rowheader").map(row => row.textContent)).toEqual(["나래", "새벽", "솔바람", "여울"]);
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

it("코스 없는 야외 관람에서 표시된 주행자만 첫 카메라 맞춤에 전달한다", () => {
  const now = 100000;
  const fixture = spectatorFixture(now);
  const snapshot = {...fixture, course: null, locations: fixture.locations.map(rider => ({...rider, courseId: null}))};
  const view = renderWithProviders(<MeetingSpectatorView snapshot={snapshot} now={now} receivedAt={now} en={false} />);
  expect(renderEventMap).toHaveBeenLastCalledWith(expect.objectContaining({fitToInitialParticipants: true}));

  view.rerender(<MeetingSpectatorView snapshot={{...snapshot, venue: "outdoor"}} now={now} receivedAt={now} en={false} />);
  fireEvent.change(screen.getByRole("textbox"), {target: {value: "나래"}});
  expect(renderEventMap).toHaveBeenLastCalledWith(expect.objectContaining({
    fitToInitialParticipants: true, locations: [expect.objectContaining({uid: "rider-two"})],
  }));

  view.rerender(<MeetingSpectatorView snapshot={{...snapshot, venue: "indoor"}} now={now} receivedAt={now} en={false} />);
  expect(renderEventMap).toHaveBeenLastCalledWith(expect.objectContaining({fitToInitialParticipants: false}));
  view.rerender(<MeetingSpectatorView snapshot={{...fixture, venue: "outdoor"}} now={now} receivedAt={now} en={false} />);
  expect(renderEventMap).toHaveBeenLastCalledWith(expect.objectContaining({fitToInitialParticipants: false}));
});

it.each([true, false])("가이드가 따라가던 참가자가 철회하면 선택은 두고 지도를 새로 맞춘다 (코스 %s)", hasCourse => {
  const fixture = spectatorFixture(100000);
  const guide = {...fixture, guideView: true, course: hasCourse ? fixture.course : null,
    locations: fixture.locations.map(row => hasCourse ? row : {...row, courseId: null})};
  const element = (snapshot: typeof guide) => <MeetingSpectatorView snapshot={snapshot} now={100000} receivedAt={100000} en={false} />;
  const view = renderWithProviders(element(guide));
  fireEvent.click(screen.getByRole("button", {name: "나래", exact: true}));
  const mounted = mapMounts.count;
  view.rerender(element({...guide, locations: guide.locations.filter(row => row.uid !== "rider-two")}));
  expect(mapMounts.count).toBe(mounted + 1);
  expect(renderEventMap.mock.lastCall![0].selectedUid).toBeNull();
  expect(renderEventMap.mock.lastCall![0].locations.map((row: {uid: string}) => row.uid)).not.toContain("rider-two");
  expect(screen.getByRole("button", {name: "나래", exact: true})).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("선택한 참가자의 위치를 기다리고 있어요.")).toBeInTheDocument();
  view.rerender(element(guide));
  expect(renderEventMap.mock.lastCall![0].selectedUid).toBe("rider-two");
});

it("가이드 때 따라가던 참가자가 일반 보기 전환과 함께 빠지면 지도를 새로 맞춘다 (#2536)", () => {
  const fixture = spectatorFixture(100000);
  const element = (snapshot: typeof fixture & {guideView?: boolean}) => <MeetingSpectatorView snapshot={snapshot} now={100000} receivedAt={100000} en={false} />;
  const view = renderWithProviders(element({...fixture, guideView: true}));
  fireEvent.click(screen.getByRole("button", {name: "나래", exact: true}));
  const mounted = mapMounts.count;
  view.rerender(element({...fixture, locations: []}));
  expect(mapMounts.count).toBe(mounted + 1);
  expect(renderEventMap.mock.lastCall![0].locations).toEqual([]);
});

it("가이드가 따라가던 참가자의 신호가 늦어지면 마커를 두고 지도를 다시 만들지 않는다", () => {
  const snapshot = {...spectatorFixture(100000), guideView: true};
  const view = renderWithProviders(<MeetingSpectatorView snapshot={snapshot} now={100000} receivedAt={100000} en={false} />);
  fireEvent.click(screen.getByRole("button", {name: "나래", exact: true}));
  const mounted = mapMounts.count;
  view.rerender(<MeetingSpectatorView snapshot={snapshot} now={140000} receivedAt={100000} en={false} />);
  expect(mapMounts.count).toBe(mounted);
  expect(renderEventMap.mock.lastCall![0].locations.map((row: {uid: string}) => row.uid)).toContain("rider-two");
});

it("코스 없는 관전에서 위치가 잠시 비어도 지도를 다시 만들지 않는다", () => {
  const fixture = spectatorFixture(100000);
  const free = {...fixture, course: null, locations: fixture.locations.map(rider => ({...rider, courseId: null}))};
  const element = (snapshot: typeof free) => <MeetingSpectatorView snapshot={snapshot} now={100000} receivedAt={100000} en={false} />;
  const view = renderWithProviders(element(free));
  const mounted = mapMounts.count;
  view.rerender(element({...free, locations: []}));
  expect(screen.getByRole("button", {name: /^지도 선택/})).toBeInTheDocument();
  view.rerender(element(free));
  expect(mapMounts.count).toBe(mounted);
});
