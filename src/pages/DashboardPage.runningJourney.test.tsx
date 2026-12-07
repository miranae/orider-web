import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { mockCallableInvocations, setCallableResult, simulateLogin } from "../__tests__/mocks/firebase";
import enDashboard from "../i18n/resources/en/dashboard.json";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { Activity } from "@shared/types";
import DashboardPage, { KOREAN_CYCLING_COMMUNITIES } from "./DashboardPage";
import { ThemeProvider } from "../contexts/ThemeContext";
import { LocaleProvider } from "../contexts/LocaleContext";
import { ToastProvider } from "../contexts/ToastContext";
import { OriderThemeProvider } from "../theme";
import { useRunHistory } from "../hooks/useRunHistory";
import { useUserFitness } from "../hooks/useUserFitness";
import { useFitnessTimeseries } from "../hooks/useFitnessTimeseries";
import { useRunRecords } from "../hooks/useRunRecords";
import { loadActivityDiscovery } from "../services/activityDiscovery";
import { SEARCH_PAGE_SIZE } from "../constants/pagination";

const state = vi.hoisted(() => ({ canonicalEnabled: false, recapSeason: false, mobile: true, sportFilter: "run", feedScope: "self", user: { uid: "owner", isAnonymous: false } as { uid: string; isAnonymous: boolean } | null, runs: [] as Activity[], available: true, update: vi.fn(), weeklyRequest: vi.fn(), weeklyLoad: undefined as Array<number | null> | undefined, feedControls: false }));
vi.mock("../services/activityDiscovery", async importOriginal => ({
  ...await importOriginal<typeof import("../services/activityDiscovery")>(), loadActivityDiscovery: vi.fn(),
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user, profile: { createdAt: 1, thresholdPace: null }, loading: false, signIn: vi.fn() }) }));
vi.mock("../hooks/useCanonicalFitnessSummary", () => ({ useCanonicalFitnessSummary: () => ({ enabled: state.canonicalEnabled, values: null, display: null }) }));
vi.mock("../hooks/useFitnessTimeseries", () => ({ useFitnessTimeseries: vi.fn(() => { throw new Error("중복 시계열 구독 금지"); }) }));
vi.mock("../hooks/useMobile", () => ({ useMobile: () => state.mobile }));
vi.mock("../hooks/useDashboardPreferences", () => ({ useDashboardPreferences: () => ({ preferences: { sportFilter: state.sportFilter, feedScope: state.feedScope, datePreset: "all" }, update: state.update }) }));
vi.mock("../hooks/useRunHistory", () => ({ useRunHistory: vi.fn(() => ({ runs: state.runs, loading: false, available: state.available })) }));
vi.mock("../hooks/useUserFitness", () => ({ useUserFitness: vi.fn(() => ({ fitness: null })) }));
vi.mock("../hooks/useRunRecords", () => ({ useRunRecords: vi.fn(() => ({ run: {}, loading: false })) }));
vi.mock("../hooks/useFirstSyncCelebration", () => ({ useFirstSyncCelebration: () => ({ show: false, activityId: null, dismiss: vi.fn() }) }));
vi.mock("../utils/yearRecapSeason", () => ({ isYearRecapSeason: () => state.recapSeason }));
vi.mock("../utils/runnerLevel", () => ({ estimateRunnerLevel: () => ({ level: "regular" }) }));
vi.mock("../utils/shoeStatus", () => ({ latestShoeStatus: () => ({ replacementDue: true }) }));
vi.mock("../utils/runWeeklyRecap", () => ({ computeRunWeeklyRecap: () => ({ lastWeek: { count: 1 } }), isRecapVisible: () => true }));
vi.mock("../components/mobile/MobileFeedPage", () => ({ default: ({ todayStrip, runningJourney, sportFilter, feedScope, datePreset, activitySearch, showYearRecapBanner, hasMore, onLoadMore, onRetry }: { todayStrip?: ReactNode; runningJourney?: ReactNode; sportFilter?: string; feedScope?: string; datePreset?: string; activitySearch?: { searchedKeyword: string }; showYearRecapBanner?: boolean; hasMore?: boolean; onLoadMore?: () => void; onRetry?: () => void }) => <div data-testid="mobile-journey-slot" data-sport-filter={sportFilter} data-feed-scope={feedScope} data-date-preset={datePreset} data-query={activitySearch?.searchedKeyword} data-year-recap={String(!!showYearRecapBanner)}>{todayStrip}{runningJourney}{state.feedControls && <><button disabled={!hasMore} onClick={onLoadMore}>Feed more</button><button onClick={onRetry}>Feed retry</button></>}</div> }));
vi.mock("../components/dashboard/RunEmptyState", () => ({ default: () => <div>run-empty-journey</div> }));
vi.mock("../components/dashboard/WeeklyRecapCard", () => ({ default: () => <div>run-weekly-recap</div> }));
vi.mock("../components/dashboard/ThresholdPaceNudge", () => ({ default: () => <div>run-threshold-nudge</div> }));
vi.mock("../components/dashboard/ShoeReplacementBadge", () => ({ default: () => <div>run-shoe-status</div> }));
vi.mock("../components/dashboard/CrossDisciplineLoadCard", () => ({ default: () => <div>run-cross-load</div> }));

vi.mock("../hooks/useActivities", async importOriginal => {
  const actual = await importOriginal<typeof import("../hooks/useActivities")>();
  return { ...actual, useWeeklyStats: (...args: Parameters<typeof actual.useWeeklyStats>) => {
    state.weeklyRequest(args[0]);
    const result = actual.useWeeklyStats(...args);
    return state.weeklyLoad === undefined ? result : { ...result, coverage: "ready" as const, weeklyStats: result.weeklyStats.slice(-state.weeklyLoad.length).map((week, index) => ({ ...week, distance: [20, 40, 0][index] ?? 0, tss: state.weeklyLoad![index] ?? null, tssEstimated: index === 1, tssUnknownCount: index === 1 ? 1 : 0 })) };
  } };
});

function show(route = "/ko", controls?: ReactNode) {
  if (state.user) simulateLogin(state.user);
  setCallableResult("getMyClubHome", { data: {
    state: "ok", clubs: [{ groupId: "club", name: "Fixture Club" }], selectedGroupId: "club", selection: "first",
    nextMeeting: null, latestFinished: null, unread: { posts: 0, meetings: 0 },
  } });
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[route]}><ThemeProvider><OriderThemeProvider><LocaleProvider><ToastProvider>{controls}<DashboardPage /></ToastProvider></LocaleProvider></OriderThemeProvider></ThemeProvider></MemoryRouter></QueryClientProvider>);
}

beforeEach(async () => { await i18n.changeLanguage("ko"); vi.clearAllMocks(); state.canonicalEnabled = false; state.recapSeason = false; state.mobile = true; state.sportFilter = "run"; state.feedScope = "self"; state.user = { uid: "owner", isAnonymous: false }; state.runs = []; state.available = true; state.weeklyLoad = undefined; state.feedControls = false;
  vi.mocked(loadActivityDiscovery).mockResolvedValue({ items: [], exhausted: true, nextCursor: null } as never);
});
afterEach(cleanup);

it("places the club card above the activities on mobile", async () => {
  state.mobile = true;
  show();
  const card = await screen.findByRole("region", { name: "내 클럽" });
  await within(card).findByRole("heading", { name: "Fixture Club" });
  const feed = screen.getByTestId("mobile-journey-slot");
  expect(card.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("places the club card in the desktop right rail, outside the activity feed", async () => {
  state.mobile = false;
  const { container } = show();
  const card = await screen.findByRole("region", { name: "내 클럽" });
  await within(card).findByRole("heading", { name: "Fixture Club" });
  expect(container.querySelector(".desktop-dashboard-right")?.contains(card)).toBe(true);
  expect(container.querySelector(".desktop-dashboard-feed")?.contains(card)).toBe(false);
});

it("leaves the club card and its callable out for anonymous visitors", () => {
  state.user = { uid: "guest", isAnonymous: true };
  show();
  expect(screen.queryByRole("region", { name: "내 클럽" })).toBeNull();
  expect(mockCallableInvocations.some(call => call.name === "getMyClubHome")).toBe(false);
});

it("keeps base feed pages and cursor across two search cycles and reads only the current search keyword", async () => {
  function Navigation() {
    const navigate = useNavigate();
    const search = (word: string) => navigate(`/ko/?scope=all&date=all&sport=all&q=${word}`);
    return <>
      <button onClick={() => search("alpha")}>Search alpha</button>
      <button onClick={() => search("beta")}>Search beta</button>
      <button onClick={() => navigate("/ko/")}>Clear search</button>
      <button onClick={() => navigate("/ko/?sport=run")}>Running feed</button>
    </>;
  }
  state.user = null;
  state.feedScope = "all";
  state.sportFilter = "all";
  state.feedControls = true;
  const requests = () => vi.mocked(loadActivityDiscovery).mock.calls.map(([, request]) => request);
  vi.mocked(loadActivityDiscovery).mockImplementation(async (_services, request) => {
    const nextCursor = request.limit === 3 ? "first-page" : request.limit === 7 ? "next-page" : null;
    return { items: [], exhausted: !nextCursor, nextCursor } as never;
  });
  show("/ko/", <Navigation />);
  const expected: ReturnType<typeof requests> = [
    { scope: "all", limit: 3 }, { scope: "all", limit: 7, cursor: "first-page" },
  ];
  await waitFor(() => expect(requests()).toEqual(expected));
  for (let round = 0; round < 2; round++) {
    for (const keyword of ["alpha", "beta"]) {
      fireEvent.click(screen.getByRole("button", { name: `Search ${keyword}` }));
      expected.push({ scope: "all", limit: SEARCH_PAGE_SIZE, keyword });
      await waitFor(() => expect(requests()).toEqual(expected));
      expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-query", keyword);
    }
    fireEvent.click(screen.getByRole("button", { name: "Search beta" }));
    expect(requests()).toEqual(expected);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-query", "");
    expect(requests()).toEqual(expected);
  }
  fireEvent.click(screen.getByRole("button", { name: "Feed more" }));
  expected.push({ scope: "all", limit: 10, cursor: "next-page" });
  await waitFor(() => expect(requests()).toEqual(expected));
  fireEvent.click(screen.getByRole("button", { name: "Running feed" }));
  const runningPages = [{ scope: "all", limit: 3, discipline: "run" }, { scope: "all", limit: 7, cursor: "first-page", discipline: "run" }] as const;
  expected.push(...runningPages);
  await waitFor(() => expect(requests()).toEqual(expected));
  fireEvent.click(screen.getByRole("button", { name: "Feed retry" }));
  expected.push(...runningPages);
  await waitFor(() => expect(requests()).toEqual(expected));
});

describe("owner running dashboard journey parity", () => {
  it("keeps communities below schedules without duplicating the global app installation footer", async () => {
    state.mobile = false;
    show();
    await screen.findByText("내 일정");
    const sidebar = screen.getAllByRole("complementary")[1]!;
    const communityTitle = within(sidebar).getByText("한국 자전거 커뮤니티");
    expect(communityTitle.closest("details")).toBeNull();
    expect(within(sidebar).getByText("내 일정").compareDocumentPosition(communityTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const community of KOREAN_CYCLING_COMMUNITIES) {
      expect(within(sidebar).getByRole("link", { name: new RegExp(community.name) })).toHaveAttribute("href", community.url);
    }
    expect(within(sidebar).queryByRole("link", { name: "App Store" })).not.toBeInTheDocument();
    expect(within(sidebar).queryByRole("link", { name: "Google Play" })).not.toBeInTheDocument();
    expect(within(sidebar).queryByRole("link", { name: "iOS 매뉴얼" })).not.toBeInTheDocument();
    expect(within(sidebar).queryByRole("button", { name: /더보기/ })).not.toBeInTheDocument();
  });
  it.each([
    { lang: "ko", loads: [0, 100, 100, null], values: ["≈67+", "≈100+", "—"] },
    { lang: "en", loads: [null, null, 0], values: ["0", "0", "0"] },
    { lang: "ko", loads: [null, null, null], values: ["—", "—", "—"] },
  ])("aligns distance and TSS average, peak and calendar-week values ($lang, $loads)", async ({ lang, loads, values }) => {
    i18n.addResourceBundle("en", "dashboard", enDashboard, true, true);
    await i18n.changeLanguage(lang);
    state.weeklyLoad = loads;
    state.mobile = false;
    state.sportFilter = "bike";
    show(`/${lang}?sport=bike`);
    const summary = await screen.findByLabelText(lang === "ko" ? "주간 거리와 훈련 부하 요약" : "Weekly distance and training load summary");
    const periods = within(summary).getAllByRole("definition");
    expect(periods).toHaveLength(3);
    expect(periods.map(period => period.children[0]?.lastChild?.textContent)).toEqual([loads.length === 4 ? "15" : "20", "40", "0"]);
    expect(periods.map(period => period.children[1]?.lastChild?.textContent)).toEqual(values);
    for (const period of periods) {
      expect(period).toHaveTextContent(lang === "ko" ? "이동거리 (km)" : "Distance traveled (km)");
      expect(period).toHaveTextContent(lang === "ko" ? "훈련 부하 (TSS)" : "Load (TSS)");
    }
    expect(screen.queryByTestId("weekly-tss-bar")).not.toBeInTheDocument();
  });
  it.each([true, false])("falls back from direct home swim links before rendering/querying the selected discipline (mobile=%s)", mobile => {
    state.mobile = mobile;
    show("/ko?sport=swim");
    expect(screen.queryByTestId("dashboard-running-journey")).not.toBeInTheDocument();
    if (mobile) expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-sport-filter", "all");
    else {
      expect(screen.getByRole("tab", { name: "사이클" })).toHaveAttribute("aria-selected", "true");
      expect(screen.queryByRole("tab", { name: /수영/ })).not.toBeInTheDocument();
    }
    expect(state.update).not.toHaveBeenCalled();
  });
  it("uses the saved mobile swim filter without silently persisting it", () => {
    state.sportFilter = "swim";
    show();
    expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-sport-filter", "all");
    expect(state.update).not.toHaveBeenCalled();
  });
  it("uses the mobile saved run filter without requiring a URL sport parameter", () => {
    show();
    expect(screen.getByTestId("mobile-journey-slot")).toHaveTextContent("run-empty-journey");
    expect(screen.queryByTestId("H2-3-1")).not.toBeInTheDocument();
    expect(useRunHistory).toHaveBeenCalledWith(8, true);
    expect(useUserFitness).toHaveBeenCalledWith(false);
    expect(useRunRecords).toHaveBeenCalledWith(true);
  });
  it("does not claim a first-run empty state when running history is unavailable", () => {
    state.available = false;
    show();
    expect(screen.queryByText("run-empty-journey")).not.toBeInTheDocument();
  });
  it("keeps situational running setup notices on mobile while leaving training recap and load to Coach", () => {
    state.runs = [{} as Activity];
    show();
    const slot = screen.getByTestId("mobile-journey-slot");
    for (const text of ["run-threshold-nudge", "run-shoe-status"]) expect(slot).toHaveTextContent(text);
    expect(slot).not.toHaveTextContent("run-cross-load");
    expect(slot).not.toHaveTextContent("run-weekly-recap");
    expect(screen.getByTestId("dashboard-running-journey")).not.toHaveTextContent("run-cross-load");
    expect(screen.getAllByText("run-threshold-nudge")).toHaveLength(1);
    expect(screen.getByTestId("dashboard-running-journey")).toHaveTextContent("run-threshold-nudge");
    expect(slot).not.toHaveTextContent("run-empty-journey");
  });
  it("uses an explicit URL run selection on mobile even when the saved filter is bike", () => {
    state.sportFilter = "bike";
    show("/ko?sport=run");
    expect(screen.getByTestId("dashboard-running-journey")).toBeInTheDocument();
    expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-sport-filter", "run");
    expect(useRunHistory).toHaveBeenCalledWith(8, true);
  });
  it.each(["all", "friends"])("keeps situational personal guidance independent of feed scope on the mobile %s feed", scope => {
    state.feedScope = scope; state.runs = [{} as Activity];
    show();
    expect(screen.getByTestId("dashboard-running-journey")).toBeInTheDocument();
    expect(screen.queryByTestId("H2-3-4")).not.toBeInTheDocument();
    expect(useRunHistory).toHaveBeenCalledWith(8, true);
  });
  it.each([null, { uid: "guest", isAnonymous: true }])("does not show an owner journey for a guest account", user => {
    state.user = user;
    state.sportFilter = "bike";
    state.recapSeason = true;
    show();
    expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-year-recap", "false");
    expect(screen.queryByTestId("dashboard-running-journey")).not.toBeInTheDocument();
    expect(useRunHistory).toHaveBeenCalledWith(8, false);
    expect(useUserFitness).toHaveBeenCalledWith(false);
    expect(useRunRecords).toHaveBeenCalledWith(false);
  });
  it("places desktop cross-sport context in the sidebar below running history rather than before primary activity", async () => {
    state.mobile = false;
    state.runs = [{} as Activity];
    show("/ko?sport=run");
    const sidebar = screen.getAllByRole("complementary")[1]!;
    const cross = await within(sidebar).findByText("run-cross-load");
    expect(screen.getByTestId("dashboard-running-journey")).not.toHaveTextContent("run-cross-load");
    expect(screen.getByTestId("run-monthly-distance").compareDocumentPosition(cross) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("renders the desktop running weekly distances as bars with distance-only summaries", async () => {
    state.mobile = false;
    state.weeklyLoad = [100, null, null];
    show("/ko?sport=run");
    const chart = await screen.findByTestId("run-weekly-activity");
    expect(within(chart).getAllByTestId("weekly-distance-bar")).toHaveLength(3);
    expect(within(chart).getByTestId("weekly-zero-marker")).toHaveAttribute("data-current-week", "true");
    expect(within(chart).getByText("20.0km")).toBeInTheDocument();
    const peakWeekSummary = within(chart).getByText("최고주", { selector: "dt" }).parentElement!;
    expect(within(peakWeekSummary).getByRole("definition")).toHaveTextContent("40.0km");
    expect(within(chart).getByText("0m")).toBeInTheDocument();
    expect(chart).not.toHaveTextContent("TSS");
    expect(within(chart).queryByRole("button", { name: /활동별 TSS/ })).not.toBeInTheDocument();
  });
  it("preserves desktop URL-run behavior even when the mobile preference is bike", async () => {
    state.mobile = false;
    state.sportFilter = "bike";
    state.feedScope = "all";
    show("/ko?sport=run");
    expect(screen.getByTestId("dashboard-running-journey")).toHaveTextContent("run-empty-journey");
    expect(screen.getByRole("heading", { name: "최근 7일 내 러닝·걷기·하이킹" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "훈련 상태" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("H2-3-1")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "월간 운동일지" })).toHaveAttribute("href", "/ko/athlete/me/activities?sport=run");
    expect(await screen.findByTestId("H2-1-1")).toHaveTextContent("역치 페이스");
    expect(screen.getByTestId("run-weekly-activity")).toBeInTheDocument();
    expect(screen.getByTestId("run-monthly-distance")).toBeInTheDocument();
    expect(state.weeklyRequest).toHaveBeenCalledWith(expect.objectContaining({ includeMonthlyDistance: true }));
    expect(screen.queryByText("한국 자전거 커뮤니티")).not.toBeInTheDocument();
    expect(useRunHistory).toHaveBeenCalledWith(8, true);
  });
});

it("정본 API가 켜진 자전거 홈은 현재 Fitness와 시계열을 중복 구독하지 않는다", () => {
  state.sportFilter = "bike";
  state.canonicalEnabled = true;
  show();
  expect(useUserFitness).toHaveBeenCalledWith(false);
  expect(useFitnessTimeseries).not.toHaveBeenCalled();
});


it.each(["self", "friends", "all"])("shares the desktop feed with the selected scope %s and sport rather than a duplicate search control", scope => {
  state.mobile = false;
  state.feedScope = scope;
  show("/ko?sport=run");
  expect(screen.getByTestId("mobile-journey-slot")).toHaveAttribute("data-sport-filter", "run");
  expect(screen.getByRole("tab", { name: "러닝" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("tab", { name: /수영/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it.each(["7d", "year"])("preserves the menu URL search and %s date filter in the shared desktop feed", async (date) => {
  state.mobile = false;
  state.sportFilter = "bike";
  show(`/ko?q=target&scope=friends&date=${date}&sport=run`);
  const feed = screen.getByTestId("mobile-journey-slot");
  expect(feed).toHaveAttribute("data-sport-filter", "run");
  expect(feed).toHaveAttribute("data-feed-scope", "friends");
  expect(feed).toHaveAttribute("data-date-preset", date);
  await waitFor(() => expect(feed).toHaveAttribute("data-query", "target"));
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

// 「역치 페이스 · —」 문구 자체를 누르면 그 입력칸으로 간다 — 버튼을 새로 두지 않는다.
it("links the missing threshold summary to the threshold field it names", async () => {
  state.mobile = false;
  show("/ko?sport=run");
  const link = await screen.findByRole("link", { name: "역치 페이스 · —" });
  expect(link.getAttribute("href")).toBe("/ko/settings/training?sport=run&focus=threshold-pace");
});
it("links the insufficient-fitness caption to the activity import window", async () => {
  state.mobile = false;
  show("/ko?sport=bike");
  const links = await screen.findAllByRole("link", { name: "데이터 부족" });
  expect(links.some(link => link.getAttribute("href") === "/ko/athlete/me/activities?import=1")).toBe(true);
  expect(await screen.findByRole("link", { name: "FTP · —" })).toHaveAttribute("href", "/ko/settings/training?sport=bike&focus=ftp");
});
