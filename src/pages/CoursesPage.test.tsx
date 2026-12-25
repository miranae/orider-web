import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import type { CourseData } from "../features/courses/courseSnapshot";
import CoursesPage from "./CoursesPage";
import courseKo from "../i18n/resources/ko/course.json";
import courseEn from "../i18n/resources/en/course.json";
import { track } from "../services/analytics";
import { searchVisibleCoursesPage } from "../features/courses/useCourseCatalog";

const { mockLogClientError, mockInBounds } = vi.hoisted(() => ({
  mockLogClientError: vi.fn(),
  // 지도 범위 판정 — 기본은 모두 범위 안. 종목 숨김 수를 범위에서 세는지 볼 때만 바꾼다(#2230).
  mockInBounds: vi.fn((_course: { id: string }) => true),
}));

const mockCourses: CourseData[] = [
  {
    id: "course-a",
    name: "남한강 자전거길",
    polyline: "",
    distance: 42000,
    elevationGain: 320,
    climbs: [],
    regions: ["양평"],
    tags: ["distance:long"],
    autoTags: [],
    segmentNames: [],
    distanceBand: "long",
    elevationBand: "rolling",
    difficultyBand: "moderate",
    bikeLaneRatioStatus: null,
    likeCount: 3,
    createdAt: 2,
    surface: "paved",
    sports: null,
    difficulty: 2,
    startLat: 37.5,
    startLon: 127.0,
    visibility: "public",
    curated: false,
    creatorId: null,
  },
  {
    id: "course-b",
    name: "북한강 코스",
    polyline: "",
    distance: 30000,
    elevationGain: 210,
    climbs: [],
    regions: ["춘천"],
    tags: [],
    autoTags: [],
    segmentNames: [],
    distanceBand: null,
    elevationBand: null,
    difficultyBand: null,
    bikeLaneRatioStatus: null,
    likeCount: 1,
    createdAt: 1,
    surface: "paved",
    sports: null,
    difficulty: 1,
    startLat: 37.6,
    startLon: 127.1,
    visibility: "public",
    curated: false,
    creatorId: null,
  },
];

vi.mock("../utils/mapbox", () => ({
  getMapboxToken: () => "test-token",
}));

vi.mock("../services/errorLogger", () => ({
  logClientError: mockLogClientError,
}));

vi.mock("../features/courses/useCourseCatalog", () => ({
  searchVisibleCoursesPage: vi.fn().mockResolvedValue({ items: [], cursor: null, hasMore: false }),
  useCourseCatalog: () => ({
    courses: mockCourses,
    loading: false,
    loadingMore: false,
    hasMore: false,
    loadMore: vi.fn(),
    polylineCache: { current: new Map() },
  }),
}));

// 실제 훅처럼 같은 목록 참조를 돌려준다. 공개 목록 코스에 내 비공개 코스 하나를 더한다.
let myCourses: CourseData[] | null = null;
vi.mock("../hooks/useCourses", () => ({
  useMyCourseCatalog: () => ({
    courses: (myCourses ??= [...mockCourses, { ...mockCourses[1]!, id: "mine-private", name: "내 비공개 코스", visibility: "private" }]),
    loading: false,
    error: false,
    retry: vi.fn(),
    polylineCache: { current: new Map() },
  }),
}));

vi.mock("../features/courses/CoursesMap", () => ({
  isCourseInBounds: (course: { id: string }) => mockInBounds(course),
  CoursesMap: ({ className, onMapFailed, onBoundsChange, onSelectCourse }: {
    className?: string;
    onMapFailed: (error: unknown, context: Record<string, unknown>) => void;
    onBoundsChange?: (bounds: unknown) => void;
    onSelectCourse?: (id: string) => void;
  }) => (
    <div data-testid="courses-map" className={className}>
      지도
      <button type="button" onClick={() => onMapFailed(new Error("style blocked"), { phase: "style-load", status: 403 })}>
        지도 실패
      </button>
      <button type="button" onClick={() => onBoundsChange?.({})}>지도 범위 정하기</button>
      <button type="button" onClick={() => onSelectCourse?.("course-b")}>지도에서 북한강 고르기</button>
    </div>
  ),
}));

describe("CoursesPage guest call to action", () => {
  it("asks a guest to sign in to create courses instead of leaving for the calculator, in both locales", async () => {
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });

    expect(screen.queryByRole("link", { name: /가상 파워/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: courseKo["guest.signInCta"] }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(courseEn["guest.signInCta"]).not.toMatch(/[가-힣]/);
  });
});

vi.mock("../services/analytics", () => ({ track: vi.fn() }));

describe("CoursesPage mobile layout", () => {
  beforeEach(() => {
    mockLogClientError.mockClear();
    vi.mocked(track).mockClear();
  });

  it("queries the server only after the user submits the course search", async () => {
    vi.mocked(searchVisibleCoursesPage).mockClear();
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });
    const input = screen.getByRole("searchbox");
    vi.useFakeTimers();
    try {
      fireEvent.change(input, { target: { value: "남한강" } });
      fireEvent.keyDown(input, { key: "Enter", isComposing: true });
      fireEvent.keyDown(input, { key: "Enter", keyCode: 229, isComposing: false });
      await act(async () => { await vi.advanceTimersByTimeAsync(500); });
      expect(searchVisibleCoursesPage).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(searchVisibleCoursesPage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(vi.mocked(track).mock.calls.filter(([name]) => name === "search_results")).toEqual([
      ["search_results", { category: "course", source: "page", count: 0, zero: true, has_more: false, q_len: 3, page_location: location.origin }],
    ]));
  });

  it("returns to the catalog when the active course search is cleared", async () => {
    function CurrentQuery() {
      return <output data-testid="course-query">{useLocation().search}</output>;
    }

    vi.mocked(searchVisibleCoursesPage).mockClear();
    renderWithProviders(<><CoursesPage /><CurrentQuery /></>, {
      route: "/explore/courses?surface=paved&q=남한강",
    });
    await waitFor(() => expect(searchVisibleCoursesPage).toHaveBeenCalledTimes(1));

    fireEvent.input(screen.getByRole("searchbox"), { target: { value: "" } });

    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByTestId("course-query")).toHaveTextContent(/^\?surface=paved$/);
    expect(searchVisibleCoursesPage).toHaveBeenCalledTimes(1);
  });

  it("shows a region-and-tag match and measures the filtered course results", async () => {
    vi.mocked(searchVisibleCoursesPage).mockResolvedValueOnce({
      items: [
        { ...mockCourses[0]!, tags: ["업힐"] },
        { ...mockCourses[1]!, regions: ["양평"] },
      ],
      cursor: null,
      hasMore: false,
    });
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?q=양평%20업힐" });

    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "북한강 코스" })).not.toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(track).mock.calls.filter(([name]) => name === "search_results")).toEqual([
      ["search_results", { category: "course", source: "page", count: 1, zero: false, has_more: false, q_len: 5, page_location: location.origin }],
    ]));
  });

  it("applies menu surface and difficulty filters, external updates, reset, and history on the mounted page", async () => {
    function RouteControls() {
      const navigate = useNavigate();
      const location = useLocation();
      return <>
        <output data-testid="route">{location.search}</output>
        <button onClick={() => navigate("/explore/courses?surface=paved&difficulty=1&mine=1")}>Menu course filters</button>
        <button onClick={() => navigate("/explore/courses")}>Clear menu course filters</button>
        <button onClick={() => navigate(-1)}>Back</button>
      </>;
    }
    renderWithProviders(<><RouteControls /><CoursesPage /></>, {
      route: "/explore/courses?surface=gravel&difficulty=2", authenticated: true,
    });
    expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "코스 조건 · 2개 적용" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Menu course filters" }));
    expect(await screen.findByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "내 코스" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Clear menu course filters" }));
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "코스 조건 · 0개 적용" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByTestId("course-mobile-reset"));
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByTestId("route")).toHaveTextContent("?mine=1");
  });

  it("preserves active conditions when folded and resets them without clearing My Courses or search", async () => {
    renderWithProviders(<CoursesPage />, { route: "/explore/courses", authenticated: true });
    const filterPanel = screen.getByTestId("E1-3");
    const filters = within(filterPanel);
    expect(filterPanel).toHaveAttribute("data-collapsed", "true");
    await userEvent.click(screen.getByRole("button", { name: "코스 조건 · 0개 적용" }));
    expect(filterPanel).toHaveAttribute("data-collapsed", "false");
    await userEvent.click(filters.getByRole("button", { name: "비포장" }));
    fireEvent.change(filters.getByRole("slider", { name: "최소 이동거리" }), { target: { value: "20" } });
    await userEvent.click(screen.getByRole("button", { name: "내 코스" }));
    await userEvent.type(screen.getByTestId("E1-1-1"), "draft");
    const conditions = screen.getByRole("button", { name: "코스 조건 · 2개 적용" });
    await userEvent.click(conditions);
    expect(filterPanel).toHaveAttribute("data-collapsed", "true");
    expect(conditions).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(screen.getByTestId("course-mobile-reset"));
    expect(screen.getByRole("button", { name: "코스 조건 · 0개 적용" })).toBeInTheDocument();
    expect(filters.getByRole("slider", { name: "최소 이동거리" })).toHaveValue("0");
    expect(screen.getByRole("button", { name: "내 코스" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("E1-1-1")).toHaveValue("draft");
  });

  it("retries location with the same radius when a timeout message is tapped, but not after permission denial", async () => {
    const getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    getCurrentPosition.mockImplementationOnce((_ok: unknown, fail: (err: { code: number }) => void) => fail({ code: 3 }));
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });
    fireEvent.click(screen.getAllByText("20km")[0]!);
    const failure = await screen.findByText(/현재 위치를 가져오지 못했습니다/);
    expect(failure.closest("button")).not.toBeNull();
    getCurrentPosition.mockImplementationOnce((_ok: unknown, fail: (err: { code: number }) => void) => fail({ code: 1 }));
    fireEvent.click(failure);
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
    const denied = await screen.findByText(/현재 위치를 가져오지 못했습니다/);
    expect(denied.closest("button")).toBeNull();
  });

  it("requests location again from the embedded permission prompt", async () => {
    const getCurrentPosition = vi.fn((_ok: unknown, fail: (err: { code: number }) => void) => fail({ code: 1 }));
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    renderWithProviders(<CoursesPage embedded />, { route: "/ko/embed/explore?hubPage=courses" });
    fireEvent.click(screen.getAllByText("20km")[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "위치 권한이 필요합니다" }));
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  });

  it("keeps the map hidden by default and shows it from the mobile toggle", async () => {
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });

    expect(screen.getByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByTestId("courses-map")).toHaveClass("hidden");

    await userEvent.click(screen.getByRole("button", { name: "지도 보기" }));

    expect(screen.getByTestId("courses-map")).not.toHaveClass("hidden");
    expect(screen.getByTestId("courses-map")).toHaveClass("h-56");
    expect(screen.getByRole("button", { name: "지도 접기" })).toHaveAttribute("aria-expanded", "true");
  });

  it("jumps to the map when opened and returns to the reading position when folded", async () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      renderWithProviders(<CoursesPage />, { route: "/explore/courses" });
      const list = screen.getByTestId("course-results");
      list.scrollTop = 400;
      await userEvent.click(screen.getByRole("button", { name: "지도 보기" }));
      expect(scrolled).toHaveBeenCalledWith({ block: "start" });
      list.scrollTop = 0;
      await userEvent.click(screen.getByRole("button", { name: "지도 접기" }));
      expect(list.scrollTop).toBe(400);

      // 지도를 연 채 조건을 바꾸면 목록 처음을 보인다.
      await userEvent.click(screen.getByRole("button", { name: "지도 보기" }));
      await userEvent.click(screen.getByRole("button", { name: "인기순" }));
      await userEvent.click(screen.getByRole("button", { name: "지도 접기" }));
      expect(list.scrollTop).toBe(0);
    } finally { Element.prototype.scrollIntoView = original; }
  });

  it("logs a fatal map failure and lets the user retry without leaving the page", async () => {
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });

    await userEvent.click(within(screen.getByTestId("courses-map")).getByRole("button", { name: "지도 실패" }));

    expect(mockLogClientError).toHaveBeenCalledWith(
      "CoursesPage.map",
      expect.objectContaining({ message: "style blocked" }),
      { phase: "style-load", status: 403 },
    );
    expect(screen.queryByTestId("courses-map")).not.toBeInTheDocument();
    expect(screen.getByText("지도 표시를 준비하지 못했습니다")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "지도 다시 불러오기" }));

    expect(screen.getByTestId("courses-map")).toBeInTheDocument();
  });
});

describe("CoursesPage running viewer (#2201)", () => {
  it("offers race-distance shortcuts on a running range and restores the cycling range when the viewed sport changes", async () => {
    function SportSwitch() {
      const navigate = useNavigate();
      return <button onClick={() => navigate("/explore/courses?sport=bike")}>Switch to cycling</button>;
    }
    renderWithProviders(<><SportSwitch /><CoursesPage /></>, { route: "/explore/courses?sport=run" });
    const filters = within(screen.getByTestId("E1-3"));
    expect(filters.getByRole("slider", { name: "최대 이동거리" })).toHaveAttribute("max", "50");
    const shortcuts = within(filters.getByRole("group", { name: courseKo["filter.runDistancePresets"] }));
    const marathon = shortcuts.getByRole("button", { name: courseKo["filter.runDistance.full"] });

    await userEvent.click(marathon);
    expect(marathon).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "북한강 코스" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "코스 조건 · 1개 적용" })).toBeInTheDocument();

    await userEvent.click(marathon);
    expect(screen.getByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "코스 조건 · 0개 적용" })).toBeInTheDocument();

    await userEvent.click(marathon);
    fireEvent.click(screen.getByRole("button", { name: "Switch to cycling" }));
    expect(await screen.findByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "코스 조건 · 0개 적용" })).toBeInTheDocument();
    expect(filters.getByRole("slider", { name: "최대 이동거리" })).toHaveAttribute("max", "200");
    expect(filters.queryByRole("group", { name: courseKo["filter.runDistancePresets"] })).not.toBeInTheDocument();
  });
});

it("my courses lists and searches the viewer's own private course without the public search (#2554)", async () => {
  vi.mocked(searchVisibleCoursesPage).mockClear();
  renderWithProviders(<CoursesPage />, { authenticated: true, route: "/explore/courses?mine=1&q=비공개" });
  expect(await screen.findByRole("heading", { name: "내 비공개 코스" })).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument();
  expect(searchVisibleCoursesPage).not.toHaveBeenCalled();
});

it("TC-1-11: the embedded my courses chip replaces the current list entry", () => {
  function Probe() {
    const { search } = useLocation();
    return <output data-testid="entry">{useNavigationType()} {search}</output>;
  }
  renderWithProviders(<><Probe /><CoursesPage embedded /></>, { authenticated: true, route: "/ko/embed/explore?hubPage=courses" });
  fireEvent.click(screen.getByTestId("E1-3-7"));
  expect(screen.getByTestId("entry")).toHaveTextContent(/REPLACE .*mine=1/);
  fireEvent.click(screen.getByTestId("E1-3-7"));
  expect(screen.getByTestId("entry")).toHaveTextContent("REPLACE ?hubPage=courses");
});

describe("CoursesPage course sport tags (#2230)", () => {
  function nearHere() {
    const getCurrentPosition = vi.fn((ok: (pos: { coords: { latitude: number; longitude: number } }) => void) =>
      ok({ coords: { latitude: 37.55, longitude: 127.05 } }));
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
  }
  function tagCourses(a: CourseData["sports"], b: CourseData["sports"]) {
    mockCourses[0]!.sports = a;
    mockCourses[1]!.sports = b;
  }
  const hiddenText = (count: number) => courseKo["sportFilter.hidden"].replace("{{count}}", String(count));
  const sportGroup = () => within(screen.getByRole("group", { name: courseKo["edit.sports"] }));
  afterEach(() => {
    tagCourses(null, null);
    mockInBounds.mockImplementation(() => true);
  });

  it("종목을 모르는 방문자(sport 없음·비로그인)는 '전체'로 시작해 러닝 전용 코스도 보인다 (P9)", async () => {
    tagCourses(["bike"], ["run"]);
    renderWithProviders(<CoursesPage />, { route: "/explore/courses" });
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(sportGroup().getByRole("button", { name: courseKo["filter.all"] })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("course-sport-filter")).not.toBeInTheDocument();
  });

  it("고른 코스가 종목 거르기로 빠지면 선택이 풀려 목록·선택 창에 남지 않는다", async () => {
    tagCourses(null, ["run"]);
    const { container } = renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=tri" });
    await userEvent.click(screen.getByRole("button", { name: "지도에서 북한강 고르기" }));
    await waitFor(() => expect(container.querySelector(".course-selected-panel")).not.toBeNull());

    await userEvent.click(sportGroup().getByRole("button", { name: courseKo["filter.sport.bike"] }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "북한강 코스" })).not.toBeInTheDocument());
    expect(container.querySelector(".course-selected-panel")).toBeNull();
    expect(screen.getByTestId("course-sport-filter")).toHaveTextContent(hiddenText(1));
  });

  it("선택한 코스가 계속 보이면 선택을 유지하면서 종목에 맞게 목록을 다시 고정한다", async () => {
    tagCourses(["bike"], null);
    const { container } = renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=tri" });
    await userEvent.click(screen.getByRole("button", { name: "지도에서 북한강 고르기" }));
    await waitFor(() => expect(container.querySelector(".course-selected-panel")).not.toBeNull());

    await userEvent.click(sportGroup().getByRole("button", { name: courseKo["filter.sport.run"] }));
    expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument();
    expect(container.querySelector(".course-selected-panel")).not.toBeNull();

    await userEvent.click(sportGroup().getByRole("button", { name: courseKo["filter.all"] }));
    expect(screen.getByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(container.querySelector(".course-selected-panel")).not.toBeNull();
  });

  it("목록이 지도 범위로 좁혀지면 숨긴 수도 범위 안에서만 센다", async () => {
    tagCourses(["bike"], null);
    mockInBounds.mockImplementation((course) => course.id !== "course-a");
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=run" });
    expect(await screen.findByTestId("course-sport-filter")).toHaveTextContent(hiddenText(1));

    // 화면 밖에만 있는 '자전거만' 코스는 '전체'를 골라도 지금 목록에 늘지 않으므로 세지 않는다.
    await userEvent.click(screen.getByRole("button", { name: "지도 범위 정하기" }));
    await waitFor(() => expect(screen.queryByTestId("course-sport-filter")).not.toBeInTheDocument());
  });

  it("내 주변 + 러너: 종목은 '러닝'으로 시작해 '자전거만' 코스를 빼고 수를 알린다. '전체'를 고르면 둘 다 보인다", async () => {
    tagCourses(["bike"], null);
    nearHere();
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=run" });
    fireEvent.click(screen.getAllByText("20km")[0]!);

    expect(await screen.findByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(sportGroup().getByRole("button", { name: courseKo["filter.sport.run"] })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("heading", { name: "남한강 자전거길" })).not.toBeInTheDocument();
    expect(screen.getByTestId("course-sport-filter")).toHaveTextContent(hiddenText(1));
    // 처음 선택은 적용 조건으로 세지 않는다(내 주변만 1개).
    expect(screen.getByRole("button", { name: "코스 조건 · 1개 적용" })).toBeInTheDocument();

    await userEvent.click(sportGroup().getByRole("button", { name: courseKo["filter.all"] }));
    expect(screen.getByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(screen.queryByTestId("course-sport-filter")).not.toBeInTheDocument();
    expect(screen.getByTestId("course-sport-badge")).toHaveTextContent(courseKo["edit.sports.bike"]);
    expect(screen.getByRole("button", { name: "코스 조건 · 2개 적용" })).toBeInTheDocument();
  });

  it("러너가 '자전거'를 고르면 '러닝만'이 빠지고 거리 칸이 자전거 범위가 되며, 초기화하면 '러닝'으로 돌아간다", async () => {
    tagCourses(null, ["run"]);
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=run" });
    const filters = within(screen.getByTestId("E1-3"));
    expect(filters.getByRole("slider", { name: "최대 이동거리" })).toHaveAttribute("max", "50");

    await userEvent.click(sportGroup().getByRole("button", { name: courseKo["filter.sport.bike"] }));
    expect(screen.getByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "북한강 코스" })).not.toBeInTheDocument();
    expect(filters.getByRole("slider", { name: "최대 이동거리" })).toHaveAttribute("max", "200");
    expect(filters.queryByRole("group", { name: courseKo["filter.runDistancePresets"] })).not.toBeInTheDocument();

    await userEvent.click(screen.getAllByRole("button", { name: courseKo["filter.reset"] })[0]!);
    expect(sportGroup().getByRole("button", { name: courseKo["filter.sport.run"] })).toHaveAttribute("aria-pressed", "true");
    expect(filters.getByRole("slider", { name: "최대 이동거리" })).toHaveAttribute("max", "50");
    expect(screen.getByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
  });

  it("라이더는 '자전거'로 시작해 '러닝만' 코스를 뺀다", async () => {
    tagCourses(null, ["run"]);
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=bike" });
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(sportGroup().getByRole("button", { name: courseKo["filter.sport.bike"] })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("heading", { name: "북한강 코스" })).not.toBeInTheDocument();
    expect(screen.getByTestId("course-sport-filter")).toHaveTextContent(hiddenText(1));
  });

  it.each(["tri", "swim"])("보는 종목이 %s 이면 '전체'로 시작해 아무것도 빼지 않는다", async (sport) => {
    tagCourses(["bike"], ["run"]);
    renderWithProviders(<CoursesPage />, { route: `/explore/courses?sport=${sport}` });
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "북한강 코스" })).toBeInTheDocument();
    expect(sportGroup().getByRole("button", { name: courseKo["filter.all"] })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("course-sport-filter")).not.toBeInTheDocument();
  });

  it("태그가 없으면(둘 다) 안내 문구와 표시를 그리지 않는다", async () => {
    renderWithProviders(<CoursesPage />, { route: "/explore/courses?sport=run" });
    expect(await screen.findByRole("heading", { name: "남한강 자전거길" })).toBeInTheDocument();
    expect(screen.queryByTestId("course-sport-filter")).not.toBeInTheDocument();
    expect(screen.queryByTestId("course-sport-badge")).not.toBeInTheDocument();
  });
});
