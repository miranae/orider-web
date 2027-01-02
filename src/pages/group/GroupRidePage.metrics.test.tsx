import { mockCollectionData } from "../../__tests__/mocks/firebase";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useNavigate } from "react-router-dom";
import i18n from "i18next";
import enGroup from "../../i18n/resources/en/group.json";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCollectionDocs, setDocData, setCallableImplementation, mockCallableInvocations, simulateLogout, simulateLogin, getCurrentUser } from "../../__tests__/mocks/firebase";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { auth, firestore, functions, ensureAppCheckReady, getAppCheckToken } from "../../services/firebase";
import { FirebaseServicesProvider } from "../../contexts/FirebaseServicesContext";
import { getDoc } from "firebase/firestore";
import { loadActivityDiscovery } from "../../services/activityDiscovery";
import GroupRidePage from "./GroupRidePage";
import { useTheme } from "../../contexts/ThemeContext";
import { FUNCTIONAL_COLORS } from "../../theme/generated";
import { getPersonSeriesColors } from "../../theme/charts/comparisonSeriesColors";
import { groupRideRecordColors } from "./groupRideColors";

const { comparison, elevation, publicProfiles, streamsApi } = vi.hoisted(() => ({ comparison: vi.fn(), elevation: vi.fn(), publicProfiles: vi.fn(), streamsApi: vi.fn() }));
vi.mock("../../services/personalDataApi", () => ({ getActivityStreams: streamsApi, getActivityStreamsWithAuth: streamsApi }));
vi.mock("../../services/publicActivityMaps", () => ({ loadPublicActivityMap: vi.fn(async (_services: unknown, id: string) => {
  const a = (mockCollectionData.get("activities") ?? []).find(item => item.id === id);
  const encodedPolyline = a?.thumbnailTrack ?? (["first", "second"].includes(id) ? "37,127;38,128" : null);
  return { activityId: id, revision: "safe-fixture", mapPreview: { encodedPolyline, imageUrl: null } };
}) }));
vi.mock("../../services/publicProfiles", () => ({ getPublicUserProfiles: publicProfiles }));
type WorldListener = (ready: boolean, failed: boolean, denied?: boolean, changed?: boolean) => void;
const world = vi.hoisted(() => ({ endpoint: undefined as string | undefined, listeners: new Map<string, WorldListener>() }));
vi.mock("../../features/ride-world/activityMapSignalPool", () => ({
  activityMapWorldEndpoint: () => world.endpoint,
  subscribeActivityMapSignals: (_services: unknown, _user: unknown, _endpoint: string, ids: string[], listener: WorldListener) => {
    world.listeners.set(ids[0]!, listener);
    return () => { world.listeners.delete(ids[0]!); };
  },
}));
const apiStreamFixtures = new Map<string, unknown>();
function setRideStream(id: string, data: Record<string, unknown>) {
  setDocData(`activity_streams/${id}`, data);
  apiStreamFixtures.set(id, data);
}

beforeEach(() => {
  // withImplementation 은 비동기 콜백이 실패하면 이전 구현을 복원하지 않으므로 테스트마다 기본 구현으로 되돌린다.
  vi.mocked(loadActivityDiscovery).mockReset();
  publicProfiles.mockReset().mockResolvedValue(new Map());
  apiStreamFixtures.clear();
  world.endpoint = undefined;
  world.listeners.clear();
  streamsApi.mockReset().mockImplementation(async (_auth, id: string) => apiStreamFixtures.get(id));
  vi.mocked(ensureAppCheckReady).mockReset().mockResolvedValue(undefined);
});
vi.mock("../../hooks/useGroup", () => ({ useGroup: () => ({ group: { toggles: { ridePhotos: false } } }) }));
vi.mock("../../components/ComparisonChart", () => ({ default: (props: unknown) => { comparison(props); return <div />; } }));
vi.mock("./GroupRidePerformanceChart", () => ({ default: (props: { beforePlot?: React.ReactNode }) => { elevation(props); return <>{props.beforePlot}</>; } }));
vi.mock("../../utils/mapbox", () => ({ getMapboxToken: () => "test-token", MAP_STYLE: "", applyKoreaCyclingStyle: vi.fn() }));
vi.mock("react-map-gl/mapbox", () => ({ default: ({ children, onError }: { children: React.ReactNode; onError: () => void }) => <div><button onClick={onError}>simulate map error</button>{children}</div>, Source: ({ children, data }: { children: React.ReactNode; data: unknown }) => <div data-testid="route-source" data-geometry={JSON.stringify(data)}>{children}</div>, Layer: ({ id, paint }: { id: string; paint: Record<string, string> }) => <div data-testid={`layer-${id}`} data-color={paint["line-color"]} data-width={paint["line-width"]} data-opacity={paint["line-opacity"]} />, Marker: ({ longitude, latitude }: { longitude: number; latitude: number }) => <div data-testid="hover-marker" data-longitude={longitude} data-latitude={latitude} /> }));

function dotColor(element: Element | null | undefined) { return (element?.querySelector(".club-ride-record-dot") as HTMLElement | null)?.style.background; }
function rgb(hex: string) { return `rgb(${[1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)).join(", ")})`; }

function RideWithExit() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate("/ko/elsewhere")}>다른 화면</button><GroupRidePage /></>;
}

function activity(id: string, power: number | null, fallback: number | null, type: string = "Ride") {
  return { id, userId: id, nickname: id, type, source: "manual", startTime: 1792105200000, summary: { distance: 10000, ridingTimeMillis: 3600000, averageSpeed: 10, averagePower: power, averageHeartRate: null, averageCadence: null }, avgPower: fallback };
}

describe("club ride metric presentation", () => {
  it("counts distinct valid riders separately from records and distinguishes one rider's activities", async () => {
    setCollectionDocs("activities", [
      { ...activity("one", null, null), userId: "same-private-id", nickname: "같은 사람", summary: { ...activity("one", null, null).summary, distance: 69700 } },
      { ...activity("two", null, null), userId: "same-private-id", nickname: "같은 사람", summary: { ...activity("two", null, null).summary, distance: 52400 } },
      { ...activity("three", null, null), userId: "second-private-id", nickname: "다른 사람" },
      { ...activity("four", null, null), userId: "third-private-id", nickname: "또 다른 사람" },
    ]);
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByText("활동 기록 4개 · 참가자 3명")).toBeInTheDocument();
    const scope = screen.getByTestId("club-ride-detail-scope");
    expect(scope).not.toHaveTextContent("회원 외 동행자와 본인의 연결 활동");
    fireEvent.click(within(scope).getByRole("button", { name: "상세 기록의 조회 범위" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("회원 외 동행자와 본인의 연결 활동");
    expect(screen.getByRole("tooltip")).toHaveTextContent("현재 조회한 공개 활동과 본인 활동을 비교합니다.");
    expect(screen.getByRole("button", { name: "같은 사람 · 69.7 km 숨기기" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "같은 사람 · 52.4 km 숨기기" }));
    expect(screen.getByRole("button", { name: "같은 사람 · 52.4 km 표시" })).toBeInTheDocument();
    expect(screen.getByText("활동 기록 4개 · 참가자 3명")).toBeInTheDocument();
    expect(screen.queryByText("same-private-id")).not.toBeInTheDocument();
  });
  it("does not count a missing user ID as an additional participant", async () => {
    setCollectionDocs("activities", [{ ...activity("known", null, null), nickname: "알려진 사람" }, { ...activity("unknown", null, null), userId: " ", nickname: "기록 보유자" }]);
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByText("활동 기록 2개 · 참가자 1명")).toBeInTheDocument();
  });
  it("puts activity refresh as an icon next to the page title", async () => {
    setCollectionDocs("activities", [{ ...activity("known", null, null), nickname: "알려진 사람" }]);
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    const refresh = await screen.findByRole("button", { name: "활동 새로 조회" });
    expect(refresh).toHaveClass("ds-btn--icon-only");
    expect(refresh).toHaveAttribute("title", "활동 새로 조회");
    expect(refresh.parentElement).toBe(screen.getByTestId("C2R-0").parentElement);
  });
  it("shows a fallback immediately and hydrates missing public names without cancelling pending streams", async () => {
    setCollectionDocs("activities", [{ ...activity("missing", null, null), nickname: " ", source: "strava", stravaActivityId: "missing" }]);
    let resolveProfiles!: (value: Map<string, { nickname: string }>) => void;
    publicProfiles.mockReturnValue(new Promise(resolve => { resolveProfiles = resolve; }));
    let resolveReady!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise(resolve => { resolveReady = resolve; }));
    setCallableImplementation("stravaGetActivityStreams", () => ({ data: { distance: [0, 1000], altitude: [10, 20] } }));
    mockCallableInvocations.length = 0;
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByRole("button", { name: "참가자 1 숨기기" })).toBeInTheDocument();
    expect(screen.getByTestId("ride-chart-inspection")).toBeInTheDocument();
    expect(mockCallableInvocations.filter(call => call.name === "stravaGetActivityStreams")).toHaveLength(0);
    await act(async () => { resolveProfiles(new Map([["missing", { nickname: "공개 이름" }]])); });
    expect(screen.getByRole("button", { name: "공개 이름 숨기기" })).toBeInTheDocument();
    expect(publicProfiles).toHaveBeenCalledExactlyOnceWith(["missing"], expect.anything());
    await act(async () => { resolveReady(); });
    expect(await screen.findByTestId("C2R-2")).toBeInTheDocument();
    expect(mockCallableInvocations.filter(call => call.name === "stravaGetActivityStreams")).toHaveLength(1);
  });
  it("keeps participant names nonblank and summaries available when profiles fail", async () => {
    setCollectionDocs("activities", [{ ...activity("missing", null, null), nickname: "" }]);
    publicProfiles.mockRejectedValue(Object.assign(new Error("denied"), { code: "permission-denied" }));
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByRole("button", { name: "참가자 1 숨기기" })).toBeInTheDocument();
    expect(within(screen.getByTestId("ride-chart-inspection")).getByText("참가자 1")).toBeInTheDocument();
  });
  it("shares pending streams across pagination and loads only newly missing names", async () => {
    const first = { ...activity("first-foreign", null, null), nickname: "", source: "orider" };
    const second = { ...activity("next-foreign", null, null), nickname: "", source: "orider" };
    const page = (items: typeof first[], nextCursor: string | null) => ({
      items, nextCursor, scannedCount: items.length, exhausted: nextCursor === null, totalCount: null,
    }) as Awaited<ReturnType<typeof loadActivityDiscovery>>;
    const discovery = vi.mocked(loadActivityDiscovery);
    let resolveFirst!: (value: object) => void;
    streamsApi.mockImplementation((_auth, id: string) => id === first.id
      ? new Promise(resolve => { resolveFirst = resolve; })
      : Promise.resolve({ distance: [0, 1000], altitude: [40, 50] }));
    publicProfiles.mockImplementation(async (ids: string[]) => new Map(ids.map(id => [id, { nickname: `Rider ${id}` }])));
    await discovery.withImplementation(async (_services, request) => request.cursor ? page([second], null) : page([first], "ad1.fixture"), async () => {
      renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>,
        { route: "/ko/club/club/rides/ride", authenticated: true });
      await screen.findByRole("button", { name: "Rider first-foreign 숨기기" });
      expect(streamsApi).toHaveBeenCalledExactlyOnceWith(auth, first.id, { functions, ensureAppCheckReady });
      const initialPageReads = discovery.mock.calls.length;
      fireEvent.click(screen.getByRole("button", { name: "활동 더 불러오기" }));
      await screen.findByRole("button", { name: "Rider next-foreign 숨기기" });
      expect(streamsApi.mock.calls.map(([, id]) => id)).toEqual([first.id, second.id]);
      expect(publicProfiles.mock.calls.map(([ids]) => ids)).toEqual([[first.userId], [second.userId]]);
      expect(vi.mocked(getDoc).mock.calls.some(([ref]) => ref.path === `activity_streams/${first.id}`)).toBe(false);
      act(() => window.dispatchEvent(new CustomEvent("orider:activity-content-changed", {
        detail: { activityId: first.id, membershipMayChange: false },
      })));
      expect(loadActivityDiscovery).toHaveBeenCalledTimes(initialPageReads + 1);
      expect(streamsApi).toHaveBeenCalledTimes(2);
      await act(async () => { resolveFirst({ distance: [0, 1000], altitude: [10, 20] }); });
      expect(screen.queryByText(i18n.t("group:rides.streamLoading"))).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
  it("does not dispatch a pending Strava stream after leaving its route", async () => {
    setCollectionDocs("activities", [{ ...activity("stream", null, null), source: "strava", stravaActivityId: "stream" }]);
    let resolveReady!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise(resolve => { resolveReady = resolve; }));
    mockCallableInvocations.length = 0;
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<RideWithExit />} /><Route path="/:lang/elsewhere" element={<div>다음 화면</div>} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(ensureAppCheckReady).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "다른 화면" }));
    await act(async () => { resolveReady(); });
    expect(screen.getByText("다음 화면")).toBeInTheDocument();
    expect(mockCallableInvocations.filter(call => call.name === "stravaGetActivityStreams")).toHaveLength(0);
  });
  it.each(["unmount", "account"])("does not dispatch a pending Strava stream after %s changes", async change => {
    setCollectionDocs("activities", [{ ...activity("stream", null, null), source: "strava", stravaActivityId: "stream" }]);
    let resolveReady!: () => void;
    const requestUsers: Array<string | undefined> = [];
    setCallableImplementation("stravaGetActivityStreams", () => { requestUsers.push(getCurrentUser()?.uid); return { data: { distance: [0, 1000], altitude: [10, 20] } }; });
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise(resolve => { resolveReady = resolve; }));
    mockCallableInvocations.length = 0;
    const view = renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(ensureAppCheckReady).toHaveBeenCalledOnce());
    if (change === "unmount") view.unmount(); else simulateLogout();
    await act(async () => { resolveReady(); });
    expect(requestUsers).not.toContain("test-uid");
    expect(requestUsers).toHaveLength(change === "unmount" ? 0 : 1);
  });
  it("does not use another rider's GPS index when the elevation base has no GPS", async () => {
    setCollectionDocs("activities", ["base", "gps"].map(id => ({ ...activity(id, null, null), source: "orider" })));
    setRideStream("base", { distance: [0, 1000], altitude: [10, 20] });
    setRideStream("gps", { distance: [0, 500, 2000], altitude: [30, 40, 50], latlng: [[37, 127], [37.1, 127.1], [37.2, 127.2]] });
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].overlays?.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yElev").length).toBe(1));
    act(() => elevation.mock.lastCall?.[0].onHoverIndex(1));
    expect(screen.queryByTestId("hover-marker")).not.toBeInTheDocument();
  });
  it("omits another rider's sensor channel when that stream has no distance axis", async () => {
    setCollectionDocs("activities", ["base", "sensor"].map(id => ({ ...activity(id, null, null), source: "orider" })));
    setRideStream("base", { distance: [0, 1000], altitude: [10, 20] });
    setDocData("activity_streams/sensor", { watts: [100, 200], altitude: [10, 20] });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await screen.findByTestId("C2R-2");
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "운동파워" })).not.toBeInTheDocument();
  });
  it("retains summaries and successful streams while explicitly retrying only failed streams", async () => {
    const requests: string[] = [];
    setCollectionDocs("activities", ["good", "failed"].map(id => ({ ...activity(id, null, null), source: "strava", stravaActivityId: id })));
    setCallableImplementation("stravaGetActivityStreams", request => {
      const id = (request as { stravaActivityId: string }).stravaActivityId;
      requests.push(id);
      if (id === "failed" && requests.filter(value => value === id).length === 1) throw new Error("offline");
      return { data: { distance: [0, 1000], altitude: [10, 20] } };
    });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("개별 활동은 아래 표의 이름에서 확인할 수 있습니다.");
    expect(screen.getByTestId("ride-chart-inspection")).toBeInTheDocument();
    expect(screen.getByTestId("C2R-2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(requests).toEqual(["good", "failed", "failed"]);
    expect(screen.getByTestId("ride-chart-inspection")).toBeInTheDocument();
  });
  it("passes each rider's own elevation distances without truncating different sample counts", async () => {
    setCollectionDocs("activities", ["first", "second"].map(id => ({ ...activity(id, null, null), source: "orider", userId: id === "valid" || id === "first" ? "test-uid" : id })));
    setRideStream("first", { distance: [0, 1000], altitude: [10, 20] });
    setRideStream("second", { distance: [0, 500, 2000], altitude: [30, 40, 50] });
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.calls.map(call => call[0]).some(props =>
      props.overlays?.some((overlay: { distance?: number[] }) => overlay.distance?.join() === "0,500,2000"))).toBe(true));
  });
  it.each(["Ride", "Run"])("keeps activity navigation without substituting summary values for missing %s streams", async type => {
    setCollectionDocs("activities", [activity("Fallback rider", null, 237, type), activity("Missing rider", null, null, type)]);
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    const panel = await screen.findByTestId("ride-chart-inspection");
    expect(within(panel).getByRole("link", { name: "Fallback rider" })).toHaveAttribute("href", "/ko/activity/Fallback rider");
    expect(panel).not.toHaveTextContent("237");
    expect(within(panel).getByRole("row", { name: /Missing rider/ })).toHaveTextContent("평균 —");
    expect(screen.getAllByRole("table")).toHaveLength(1);
    expect(screen.queryByTestId("C2R-3")).not.toBeInTheDocument();
  });
  it("filters the only table by the record chips and says 'none selected' in one place", async () => {
    setCollectionDocs("activities", [activity("Zero rider", 0, 250), activity("Missing rider", null, null)]);
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    const panel = await screen.findByTestId("ride-chart-inspection");
    expect(within(panel).getByRole("table")).toHaveAccessibleName(i18n.t("group:ridePage.chart.pointTitle"));
    expect(within(panel).queryAllByRole("checkbox")).toHaveLength(0);
    for (const button of screen.getAllByTestId("C2R-0-1")) fireEvent.click(button);
    expect(screen.getByRole("status")).toHaveTextContent("표시할 기록을 선택하세요");
    expect(screen.getAllByText("표시할 기록을 선택하세요.")).toHaveLength(1);
    expect(screen.queryByTestId("ride-range-context")).not.toBeInTheDocument();
    expect(panel).not.toHaveTextContent(i18n.t("group:ridePage.chart.selectSample"));
    expect(screen.queryByText(i18n.t("group:ridePage.chart.inspectHint"))).not.toBeInTheDocument();
    expect(within(panel).queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Zero rider 표시" }));
    expect(screen.getByRole("button", { name: "Zero rider 숨기기" })).toHaveAttribute("aria-pressed", "true");
    const table = within(panel).getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByRole("row", { name: /Zero rider/ })).toBeInTheDocument();
    expect(within(table).queryByText("Missing rider")).not.toBeInTheDocument();
  });
  it("distinguishes equal-distance records by the same rider everywhere", async () => {
    setCollectionDocs("activities", ["one", "two"].map(id => ({ ...activity(id, null, null), userId: "same", nickname: "Same rider" })));
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByRole("button", { name: "Same rider · 10.0 km · 기록 1 숨기기" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Same rider · 10.0 km · 기록 2" })).toHaveAttribute("href", "/ko/activity/two");
  });

  it("skips empty or invalid elevation records when choosing the chart and map reference", async () => {
    setCollectionDocs("activities", ["empty", "invalid", "valid"].map(id => ({ ...activity(id, null, null), source: "orider", userId: id === "valid" || id === "first" ? "test-uid" : id })));
    setRideStream("empty", { distance: [0, 1000], altitude: [] });
    setRideStream("invalid", { distance: [0, 1000], altitude: [NaN, Infinity] });
    setRideStream("valid", { distance: [0, 1000], altitude: [0, 20], latlng: [[37, 127], [38, 128]] });
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].baseLabel).toBe("valid 고도"));
    expect(elevation.mock.lastCall?.[0].data).toEqual([{ distance: 0, elevation: 0 }, { distance: 1000, elevation: 20 }]);
    act(() => elevation.mock.lastCall?.[0].onHoverIndex(1));
    expect(screen.getByTestId("hover-marker")).toHaveAttribute("data-latitude", "38");
    expect(screen.getByTestId("hover-marker")).toHaveAttribute("data-longitude", "128");
  });
  it("omits incomplete elevation pairs without synthesizing zero and retains original GPS indices", async () => {
    setCollectionDocs("activities", [{ ...activity("sparse", null, null), source: "orider", userId: "test-uid" }]);
    setRideStream("sparse", { distance: [0, NaN, 1000, 2000, Infinity, 3000], altitude: [0, 99, 20], latlng: [[37, 127], [37.1, 127.1], [38, 128], [39, 129]] });
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].data).toEqual([{ distance: 0, elevation: 0 }, { distance: 1000, elevation: 20 }]));
    act(() => elevation.mock.lastCall?.[0].onHoverIndex(1));
    expect(screen.getByTestId("hover-marker")).toHaveAttribute("data-latitude", "38");
    expect(screen.getByTestId("hover-marker")).toHaveAttribute("data-longitude", "128");
    expect(screen.getByTestId("ride-chart-inspection")).toHaveTextContent("1.00");
  });
  it("keeps summaries and shows the missing-elevation state when no finite pair exists", async () => {
    setCollectionDocs("activities", [{ ...activity("empty", null, null), source: "orider" }]);
    setRideStream("empty", { distance: [0, 1000], altitude: [] });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await screen.findByTestId("ride-chart-inspection");
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.queryByTestId("C2R-2")).not.toBeInTheDocument();
    expect(screen.getByText("선택한 기록에 거리와 고도가 함께 있는 흐름 데이터가 없습니다.")).toBeInTheDocument();
  });

  it.each(["ko", "en"])("distinguishes failed selected streams, genuine missing data and all-hidden state in %s", async lang => {
    i18n.addResourceBundle("en", "group", enGroup, true, true);
    await i18n.changeLanguage(lang);
    try {
      setCollectionDocs("activities", [{ ...activity("failed", null, null), source: "strava", stravaActivityId: "failed" }, activity("empty", null, null)]);
      setCallableImplementation("stravaGetActivityStreams", () => { throw new Error("offline"); });
      renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: `/${lang}/club/club/rides/ride`, authenticated: true });
      await screen.findByRole("alert");
      expect(screen.getByRole("button", { name: i18n.t("group:invite.retry") })).toBeEnabled();
      const noRoute = i18n.t("group:ridePage.noRoute");
      const noElevation = i18n.t("group:ridePage.noElevation");
      expect(screen.queryByText(noRoute)).not.toBeInTheDocument();
      expect(screen.queryByText(noElevation)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: i18n.t("group:ridePage.hideRider", { name: "failed" }) }));
      expect(screen.getByText(noRoute)).toBeInTheDocument();
      expect(screen.getByText(noElevation)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: i18n.t("group:ridePage.hideRider", { name: "empty" }) }));
      expect(screen.getByRole("status")).toHaveTextContent(i18n.t("group:ridePage.noneSelected"));
      expect(screen.getByTestId("ride-chart-inspection")).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("ko");
    }
  });

  it("loads GCS-backed records through the authenticated stream API using only returned channels", async () => {
    setCollectionDocs("activities", [{ ...activity("gcs", null, null), source: "orider" }]);
    setDocData("activity_streams/gcs", { storage: "gcs", gcsPath: "private/streams/gcs.json" });
    streamsApi.mockResolvedValue({ distance: [0, 1000], altitude: [0, 20] });
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].data).toEqual([{ distance: 0, elevation: 0 }, { distance: 1000, elevation: 20 }]));
    expect(streamsApi).toHaveBeenCalledExactlyOnceWith(auth, "gcs", { functions, ensureAppCheckReady });
    expect(screen.queryByRole("button", { name: "운동파워" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "운동심박수" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it.each(["gcs", "denied", "strava"])("uses the embedded session for %s API streams", async branch => {
    const embeddedAuth = { ...auth, currentUser: { ...getCurrentUser(), uid: "embedded-fixture" } };
    const services = { auth: embeddedAuth, firestore, functions, ensureAppCheckReady, getAppCheckToken };
    setCollectionDocs("activities", [{ ...activity("embedded", null, null), source: branch === "strava" ? "strava" : "orider", userId: embeddedAuth.currentUser.uid }]);
    setDocData("activity_streams/embedded", { storage: "gcs", gcsPath: "fixture/streams.json" });
    if (branch === "denied") vi.mocked(getDoc).mockRejectedValueOnce(Object.assign(new Error("fixture denied"), { code: "permission-denied" }));
    streamsApi.mockResolvedValue({ distance: [0, 1000], altitude: [0, 20] });
    elevation.mockClear();
    renderWithProviders(<FirebaseServicesProvider services={services}><Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes></FirebaseServicesProvider>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].data).toEqual([{ distance: 0, elevation: 0 }, { distance: 1000, elevation: 20 }]));
    expect(streamsApi).toHaveBeenCalledExactlyOnceWith(embeddedAuth, "embedded", { functions, ensureAppCheckReady });
    expect(embeddedAuth).not.toBe(auth);
  });
  it("surfaces GCS API failures and retries through the same API", async () => {
    setCollectionDocs("activities", [{ ...activity("gcs", null, null), source: "orider" }]);
    setDocData("activity_streams/gcs", { storage: "gcs", gcsPath: "private/streams/gcs.json" });
    streamsApi.mockRejectedValueOnce(new Error("SIGN_IN_REQUIRED")).mockResolvedValue({ distance: [0, 1000], altitude: [0, 20] });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await screen.findByRole("alert");
    expect(screen.queryByText("선택한 기록에 거리와 고도가 함께 있는 흐름 데이터가 없습니다.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    await screen.findByTestId("C2R-2");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(streamsApi).toHaveBeenCalledTimes(2);
  });
  it.each(["raw", "json"])("preserves legacy %s stream documents without calling the GCS API", async format => {
    const stream = { distance: [0, 1000], altitude: [0, 20] };
    setCollectionDocs("activities", [{ ...activity("legacy", null, null), source: "orider", userId: "test-uid" }]);
    setDocData("activity_streams/legacy", format === "json" ? { json: JSON.stringify(stream) } : stream);
    elevation.mockClear();
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(elevation.mock.lastCall?.[0].data).toEqual([{ distance: 0, elevation: 0 }, { distance: 1000, elevation: 20 }]));
    expect(streamsApi).not.toHaveBeenCalled();
  });
  it.each(["missing", "unsupported"])("surfaces %s stream documents as failures rather than normal empty data", async shape => {
    setCollectionDocs("activities", [{ ...activity("broken", null, null), source: "orider", userId: "test-uid" }]);
    if (shape === "unsupported") setDocData("activity_streams/broken", { storage: "unsupported" });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await screen.findByRole("alert");
    expect(screen.queryByText("선택한 기록에 거리와 고도가 함께 있는 흐름 데이터가 없습니다.")).not.toBeInTheDocument();
    expect(streamsApi).not.toHaveBeenCalled();
  });
  it("does not publish a delayed GCS response after leaving the page", async () => {
    setCollectionDocs("activities", [{ ...activity("gcs", null, null), source: "orider" }]);
    setDocData("activity_streams/gcs", { storage: "gcs", gcsPath: "private/streams/gcs.json" });
    let resolveStream!: (stream: object) => void;
    streamsApi.mockReturnValue(new Promise(resolve => { resolveStream = resolve; }));
    elevation.mockClear();
    const view = renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    await waitFor(() => expect(streamsApi).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => resolveStream({ distance: [0, 1000], altitude: [0, 20] }));
    expect(elevation).not.toHaveBeenCalled();
  });

  it("reschedules streams after anonymous-to-signed-in context changes without leaving loading stuck", async () => {
    setCollectionDocs("activities", [{ ...activity("gcs", null, null), source: "orider" }]);
    setDocData("activity_streams/gcs", { storage: "gcs", gcsPath: "private/streams/gcs.json" });
    streamsApi.mockRejectedValueOnce(new Error("SIGN_IN_REQUIRED")).mockResolvedValue({ distance: [0, 1000], altitude: [0, 20] });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: false });
    await screen.findByRole("alert");
    await act(async () => simulateLogin({ uid: "signed-in" }));
    await screen.findByTestId("C2R-2");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the missing-route explanation when all recorded GPS points are invalid", async () => {
    setCollectionDocs("activities", [{ ...activity("invalid-gps", null, null), source: "orider" }]);
    setRideStream("invalid-gps", { distance: [0, 100], altitude: [10, 20], latlng: [[0, 0], [NaN, 127]] });
    renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
    expect(await screen.findByText(i18n.t("group:ridePage.noRoute"))).toBeInTheDocument();
    expect(screen.queryByTestId("C2R-1")).not.toBeInTheDocument();
  });

});


it("updates map, elevation, sensor series and table colors together on theme changes without changing data", async () => {
  function ThemeSwitch() {
    const { setTheme } = useTheme();
    return <><button onClick={() => setTheme("light")}>Light fixture</button><button onClick={() => setTheme("dark")}>Dark fixture</button></>;
  }
  elevation.mockClear();
  setCollectionDocs("activities", ["first", "second"].map(id => ({ ...activity(id, null, null), source: "orider", userId: id === "valid" || id === "first" ? "test-uid" : id })));
  for (const id of ["first", "second"]) setRideStream(`${id}`, { distance: [0, 1000], altitude: [10, 20], watts: [0, 200], latlng: [[37, 127], [38, 128]] });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<><ThemeSwitch /><GroupRidePage /></>} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "Light fixture" }));
  await screen.findByTestId("C2R-2");
  await screen.findByTestId("layer-route-main-second");
  const points = elevation.mock.lastCall?.[0].data;
  const checkColors = (mode: "light" | "dark") => {
    const colors = getPersonSeriesColors(mode);
    expect(screen.getByTestId("layer-route-main-first")).toHaveAttribute("data-color", colors[0]);
    expect(screen.getByTestId("layer-route-main-second")).toHaveAttribute("data-color", colors[1]);
    expect(elevation.mock.lastCall?.[0].baseColor).toBe(colors[0]);
    expect(elevation.mock.lastCall?.[0].overlays.find((overlay: { yAxisID: string }) => overlay.yAxisID === "yElev").color).toBe(colors[1]);
    const powers = elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower");
    expect(powers.map((overlay: { color: string }) => overlay.color)).toEqual([colors[0], colors[1]]);
    for (const [index, name] of ["first", "second"].entries()) {
      const row = within(screen.getByTestId("ride-chart-inspection")).getByRole("link", { name });
      expect(dotColor(row.closest("tr"))).toBe(rgb(colors[index]!));
      expect(dotColor(screen.getByRole("button", { name: `${name} 숨기기` }))).toBe(rgb(colors[index]!));
    }
    expect(elevation.mock.lastCall?.[0].data).toEqual(points);
    for (const id of ["first", "second"]) {
      const casing = screen.queryByTestId(`layer-route-casing-${id}`);
      expect(casing).toHaveAttribute("data-opacity", mode === "light" ? "0" : "0.5");
      expect(screen.getByTestId(`layer-route-main-${id}`)).toHaveAttribute("data-width", "2");
      expect(screen.queryByTestId(`layer-route-glow-${id}`)).not.toBeInTheDocument();
      {
        expect(casing).toHaveAttribute("data-color", FUNCTIONAL_COLORS.map.routeCasing);
        expect(casing).toHaveAttribute("data-width", "3.5");
        expect(casing!.compareDocumentPosition(screen.getByTestId(`layer-route-main-${id}`)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    }
  };
  checkColors("light");
  // 겹친 곳이 진해지도록 반투명 선(구간 강조 전).
  for (const id of ["first", "second"]) expect(screen.getByTestId(`layer-route-main-${id}`)).toHaveAttribute("data-opacity", "0.65");
  const stableCasing = screen.getByTestId("layer-route-casing-first");
  fireEvent.click(screen.getByRole("button", { name: "Dark fixture" }));
  await waitFor(() => checkColors("dark"));
  expect(screen.getByTestId("layer-route-casing-first")).toBe(stableCasing);
  act(() => elevation.mock.lastCall?.[0].onViewportChange([0, 0.5], [0, 1]));
  const rangeCasing = await screen.findByTestId("layer-range-casing-first");
  expect(rangeCasing).toHaveAttribute("data-color", FUNCTIONAL_COLORS.map.routeCasing);
  expect(rangeCasing).toHaveAttribute("data-width", "7");
  expect(rangeCasing.compareDocumentPosition(screen.getByTestId("layer-range-main-first")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByTestId("layer-route-casing-first")).toHaveAttribute("data-opacity", "0.15");
  expect(screen.getByTestId("layer-range-main-first")).toHaveAttribute("data-opacity", "0.95");
  fireEvent.click(screen.getByRole("button", { name: "Light fixture" }));
  await waitFor(() => checkColors("light"));
  expect(screen.getByTestId("layer-route-casing-first")).toBe(stableCasing);
  expect(screen.getByTestId("layer-range-casing-first")).toBe(rangeCasing);
  expect(rangeCasing).toHaveAttribute("data-opacity", "0");
});


it("uses the record chips as the only selector and color legend for all records, without a chart legend", async () => {
  setCollectionDocs("activities", Array.from({ length: 6 }, (_, index) => ({ ...activity(`Record ${index + 1}`, null, null), source: "orider" })));
  for (let index = 1; index <= 6; index++) setRideStream(`Record ${index}`, { distance: [0, 1000], altitude: [10, 20], watts: [0, 200], latlng: [[37, 127], [38, 128]] });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  await screen.findByTestId("C2R-2");
  await waitFor(() => expect(elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower")).toHaveLength(6));
  expect(elevation.mock.lastCall?.[0].beforePlot).toBeUndefined();
  expect(screen.queryByRole("list", { name: i18n.t("group:ridePage.selectionTitle") })).not.toBeInTheDocument();
  const chips = screen.getAllByTestId("C2R-0-1");
  expect(chips).toHaveLength(6);
  for (const chip of chips) expect(chip.querySelector(".club-ride-record-dot")).not.toHaveAttribute("data-faded");
  const table = within(screen.getByTestId("ride-chart-inspection")).getByRole("table");
  expect(within(table).queryAllByRole("checkbox")).toHaveLength(0);
  expect(within(table).getAllByRole("row")).toHaveLength(7);
  fireEvent.click(screen.getByRole("button", { name: "Record 1 숨기기" }));
  expect(screen.getByRole("button", { name: "Record 1 표시" }).querySelector(".club-ride-record-dot")).toHaveAttribute("data-faded", "true");
  expect(within(table).queryByRole("row", { name: /Record 1/ })).not.toBeInTheDocument();
  expect(within(table).getAllByRole("row")).toHaveLength(6);
  expect(screen.getByTestId("ride-selection-count")).toHaveTextContent("6개 중 5개 표시");
  expect(elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower")).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "Record 1 표시" }));
  expect(within(table).getByRole("row", { name: /Record 1/ })).toBeInTheDocument();
  expect(elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower")).toHaveLength(6);
});

it("shows why a loaded record has no flow as text on its chip, not only on hover", async () => {
  setCollectionDocs("activities", ["first", "second"].map(id => ({ ...activity(id, null, null), source: "strava", stravaActivityId: id })));
  setCallableImplementation("stravaGetActivityStreams", request =>
    (request as { stravaActivityId: string }).stravaActivityId === "second" ? { data: {} } : { data: { distance: [0, 1000], altitude: [10, 20], watts: [100, 200] } });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  const chip = await screen.findByRole("button", { name: "second 숨기기" });
  await waitFor(() => expect(chip).toHaveTextContent(i18n.t("group:ridePage.chart.recordNoFlow")));
  expect(screen.getByRole("button", { name: "first 숨기기" }).querySelector(".club-ride-chip-state")).toBeNull();
  // 가로축 범위가 그려진 기록만으로 잡히므로, 빠진 기록을 현재 구간 옆에 밝힌다.
  await waitFor(() => expect(elevation.mock.lastCall?.[0].excludedNote).toBe("second 제외(흐름 없음)"));
  fireEvent.click(chip);
  await waitFor(() => expect(elevation.mock.lastCall?.[0].excludedNote).toBeUndefined());
});

it("orders the page head → failure → record chips → map → performance card and states each fact once", async () => {
  setCollectionDocs("activities", ["first", "second"].map(id => ({ ...activity(id, null, null), source: "strava", stravaActivityId: id })));
  setCallableImplementation("stravaGetActivityStreams", request => {
    if ((request as { stravaActivityId: string }).stravaActivityId === "second") throw new Error("offline");
    return { data: { distance: [0, 1000], altitude: [10, 20], watts: [100, 200] } };
  });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  const alert = await screen.findByRole("alert");
  const card = await screen.findByTestId("C2R-2");
  const map = await screen.findByTestId("C2R-1");
  const sequence = [screen.getByTestId("C2R-0"), screen.getByTestId("club-ride-detail-scope"), alert, screen.getByRole("heading", { name: i18n.t("group:ridePage.selectionTitle") }), map, card];
  for (let index = 1; index < sequence.length; index++) expect(sequence[index - 1]!.compareDocumentPosition(sequence[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // 카드 안: 제목+축 전환(머리) → 지표 토글 → 차트 → 비교 표
  const header = within(card).getByTestId("ride-chart-header");
  expect(within(header).getByRole("group", { name: i18n.t("group:ridePage.chart.axisChoice") })).toBeInTheDocument();
  expect(within(header).getByRole("button", { name: i18n.t("group:ridePage.chart.basisTitle") })).toBeInTheDocument();
  const inCard = [header, within(card).getByTestId("C2R-2-1"), within(card).getByRole("group", { name: i18n.t("group:ridePage.elevationAndPerf") }), within(card).getByTestId("ride-chart-inspection")];
  for (let index = 1; index < inCard.length; index++) expect(inCard[index - 1]!.compareDocumentPosition(inCard[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // 반복 제거: 상시 안내 문장·범례 실패 표시·표본 평균 줄·키보드 안내 글자
  for (const key of ["ridePage.detailScope", "ridePage.discoveryScope", "ridePage.chart.samplingNote", "ridePage.chart.recordFailed"]) expect(screen.queryByText(i18n.t(`group:${key}`), { exact: false })).not.toBeInTheDocument();
  expect(screen.queryByText(/지도·차트·표에 같은 기록 선택/)).not.toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: i18n.t("group:invite.retry") })).toHaveLength(1);
  const failedChip = screen.getByRole("button", { name: "second 숨기기" });
  expect(failedChip).toHaveAttribute("title", i18n.t("group:ridePage.chart.recordFailed"));
  expect(failedChip.querySelector(".club-ride-record-dot")).toHaveAttribute("data-faded", "true");
  expect(screen.getByRole("button", { name: "first 숨기기" }).querySelector(".club-ride-record-dot")).not.toHaveAttribute("data-faded");
  const hint = screen.getByText(i18n.t("group:ridePage.chart.inspectHint"));
  expect(hint).toHaveClass("sr-only");
  expect(within(card).getByRole("group", { name: i18n.t("group:ridePage.elevationAndPerf") })).toHaveAttribute("aria-describedby", hint.id);
});

it("colors records by person: different people get different palette colors, one person's records share a shaded hue everywhere", async () => {
  function LightTheme() { const { setTheme } = useTheme(); return <button onClick={() => setTheme("light")}>Light fixture</button>; }
  const records = [{ id: "first", userId: "same" }, { id: "second", userId: "same" }, { id: "third", userId: "other" }];
  setCollectionDocs("activities", records.map(record => ({ ...activity(record.id, null, null), userId: record.userId, source: "orider" })));
  for (const { id } of records) setRideStream(id, { distance: [0, 1000], altitude: [10, 20], watts: [0, 200] });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<><LightTheme /><GroupRidePage /></>} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  fireEvent.click(screen.getByRole("button", { name: "Light fixture" }));
  await screen.findByTestId("C2R-2");
  await waitFor(() => expect(elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower")).toHaveLength(3));
  const palette = getPersonSeriesColors("light");
  const expected = groupRideRecordColors(records, palette);
  expect(expected.get("first")).toBe(palette[0]);
  expect(expected.get("third")).toBe(palette[1]);
  expect(expected.get("second")).not.toBe(expected.get("first"));
  const check = () => {
    const powers = elevation.mock.lastCall?.[0].overlays.filter((overlay: { yAxisID: string }) => overlay.yAxisID === "yPower");
    for (const { id } of records) {
      const color = expected.get(id)!;
      // 픽스처의 공개 지도 미리보기는 first·second 에만 있다.
      if (id !== "third") expect(screen.getByTestId(`layer-route-main-${id}`)).toHaveAttribute("data-color", color);
      expect(dotColor(screen.getByRole("button", { name: new RegExp(`^${id} .* 숨기기$|^${id} 숨기기$`) }))).toBe(rgb(color));
      expect(dotColor(within(screen.getByTestId("ride-chart-inspection")).getByRole("link", { name: new RegExp(`^${id}`) }).closest("tr"))).toBe(rgb(color));
      expect(powers.find((overlay: { key: string }) => overlay.key === `power:${id}`).color).toBe(color);
    }
  };
  await waitFor(check);
  // 선택을 바꿔도 남은 기록의 색은 그대로다.
  fireEvent.click(screen.getByRole("button", { name: /^first .* 숨기기$/ }));
  expect(screen.getByTestId("layer-route-main-second")).toHaveAttribute("data-color", expected.get("second"));
  expect(dotColor(screen.getByRole("button", { name: "third 숨기기" }))).toBe(rgb(expected.get("third")!));
});

vi.mock("../../services/activityDiscovery", () => ({ loadActivityDiscovery: vi.fn(async () => ({ items: mockCollectionData.get("activities") ?? [], nextCursor: null, scannedCount: 0, exhausted: true, totalCount: null })) }));

it("loads authorized stored provider streams by public activity identity without a provider id", async () => {
  setCollectionDocs("activities", [{ ...activity("provider-record", null, null), source: "strava" }]);
  streamsApi.mockResolvedValue({ distance: [0, 1000], altitude: [10, 20] });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  expect(await screen.findByTestId("C2R-2")).toBeInTheDocument();
  expect(streamsApi).toHaveBeenCalledWith(auth, "provider-record", { functions, ensureAppCheckReady });
  expect(mockCallableInvocations.some(call => call.name === "stravaGetActivityStreams")).toBe(false);
});

it("renders a safe preview independently of unrelated same-length sensor clocks", async () => {
  elevation.mockClear();
  setCollectionDocs("activities", [{ ...activity("preview", null, null), source: "strava", thumbnailTrack: "37,127;37,127.002;37,127.004" }]);
  const epoch = 1792105200000;
  streamsApi.mockResolvedValue({ time: [epoch, epoch + 1000, epoch + 2000], distance: [0, 10, 20], altitude: [10, 11, 12] });
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  await waitFor(() => expect(streamsApi).toHaveBeenCalledWith(auth, "preview", { functions, ensureAppCheckReady }));
  await waitFor(() => expect(elevation.mock.lastCall?.[0].data).toHaveLength(3));
  await screen.findByTestId("C2R-2");
  await waitFor(() => {
    const source = screen.getAllByTestId("route-source")[0]!;
    expect(JSON.parse(source.getAttribute("data-geometry")!).geometry.coordinates).toEqual([[[127, 37], [127.002, 37], [127.004, 37]]]);
  });
  expect(screen.queryByTestId("hover-marker")).not.toBeInTheDocument();
});

vi.mock("../../components/RouteMap", async importOriginal => ({ ...await importOriginal<typeof import("../../components/RouteMap")>(), supportsWebGL: () => true }));

it("removes a rider's record and streams when World denies access after they loaded", async () => {
  elevation.mockClear();
  world.endpoint = "ws://world.test/activity-map-signals";
  setCollectionDocs("activities", ["revoked", "retained"].map(id => ({ ...activity(id, null, null), source: "orider" })));
  ["revoked", "retained"].forEach(id => setRideStream(id, { distance: [0, 1000], altitude: [10, 20], heartrate: [120, 130] }));
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  const plotted = () => JSON.stringify(elevation.mock.lastCall?.[0]);
  await waitFor(() => { expect(plotted()).toContain("hr:revoked"); expect(plotted()).toContain("hr:retained"); });
  await waitFor(() => expect(world.listeners.has("revoked")).toBe(true));
  act(() => world.listeners.get("revoked")!(false, false, true));
  await waitFor(() => expect(screen.queryByText(/revoked/)).not.toBeInTheDocument());
  expect(plotted()).not.toContain("revoked");
  expect(plotted()).toContain("hr:retained");
  expect(screen.getByRole("button", { name: "retained 숨기기" })).toBeInTheDocument();
});

it("removes a fellow rider's record on explicit stream denial without a map signal", async () => {
  setCollectionDocs("activities", [
    { ...activity("revoked", null, null), source: "orider" },
    activity("retained", null, null),
  ]);
  let denyStream!: (error: Error) => void;
  streamsApi.mockReturnValue(new Promise((_, reject) => { denyStream = reject; }));
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, {
    route: "/ko/club/club/rides/ride?from=meeting", authenticated: true,
  });
  expect(await screen.findByRole("button", { name: "revoked 숨기기" })).toBeInTheDocument();
  // 활동 버튼은 스트림 요청보다 먼저 뜰 수 있다. 요청 전에 거부하면 처리되지 않은 rejection이 된다.
  await waitFor(() => expect(streamsApi).toHaveBeenCalledWith(auth, "revoked", { functions, ensureAppCheckReady }));
  await act(async () => denyStream(Object.assign(new Error("denied"), { code: "permission-denied" })));
  expect(screen.queryByText(/revoked/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "retained 숨기기" })).toBeInTheDocument();
});

it("renders the existing safe route-line fallback when the map provider fails", async () => {
  setCollectionDocs("activities", [{ ...activity("preview", null, null), source: "strava", thumbnailTrack: "37,127;37,127.002;37,127.004" }]);
  renderWithProviders(<Routes><Route path="/:lang/club/:groupId/rides/:rideId" element={<GroupRidePage />} /></Routes>, { route: "/ko/club/club/rides/ride", authenticated: true });
  fireEvent.click(await screen.findByRole("button", { name: "simulate map error" }));
  const map = screen.getByTestId("C2R-1");
  expect(map.querySelector("svg path")?.getAttribute("d")).toBeTruthy();
  expect(within(map).getByText("경로 미리보기")).toBeInTheDocument();
  expect(within(map).getByRole("button", { name: "전체 경로 보기" })).toBeDisabled();
});
