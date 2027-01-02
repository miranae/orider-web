import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { BrowserRouter, MemoryRouter, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EmbeddedNavigationContext } from "../EmbeddedNavigationContext";

function listPage(name: string) {
  return {
    default: function MockListPage({ section }: { section?: string | null }) {
      const [params, setParams] = useSearchParams();
      return <div data-testid={`page-${name}`} data-query={params.toString()} data-section={section ?? ""}>
        <button type="button" onClick={() => setParams(current => { const next = new URLSearchParams(current); next.set("page", "2"); return next; }, { replace: true })}>next page</button>
      </div>;
    },
  };
}
vi.mock("../../pages/CoursesPage", () => listPage("courses"));
vi.mock("../../pages/ExplorePage", () => listPage("segments"));
vi.mock("../../pages/EventsPage", () => listPage("events"));
vi.mock("../../pages/ChallengesPage", () => listPage("challenges"));
vi.mock("../../pages/ExploreAthletesPage", () => listPage("athletes"));
vi.mock("../../pages/CreatorHubPage", () => ({
  default: function MockStudio({ mode, section, activityId }: { mode?: string; section?: string | null; activityId?: string | null }) {
    return <div data-testid="page-studio" data-mode={mode ?? ""} data-section={section ?? ""} data-activity={activityId ?? ""} />;
  },
}));
vi.mock("../../pages/BoardPage", () => listPage("board"));
vi.mock("../../pages/CommunityPage", () => listPage("community"));
vi.mock("../../pages/group/GroupsPage", () => listPage("clubs"));
vi.mock("../../components/redesign/MobileMenuSearch", async () => {
  const { useLocalizedNavigate } = await import("../../hooks/useLocalizedNavigate");
  return {
    default: function MockMenuSearch() {
      const navigate = useLocalizedNavigate();
      return <div>
        <button type="button" onClick={() => navigate("/clubs?q=river&sport=run")}>search clubs</button>
        <button type="button" onClick={() => navigate("/community/board?q=help")}>search posts</button>
        <button type="button" onClick={() => navigate("/explore/events?q=river")}>search events</button>
        <button type="button" onClick={() => navigate("/?q=ride&scope=all")}>search activities</button>
      </div>;
    },
  };
});

import ExploreSurface from "./ExploreSurface";
import SearchSurface from "./SearchSurface";
import RecordsStudioSurface from "./RecordsStudioSurface";

function Location() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function renderSurface(element: React.ReactNode, path: string, hostNavigate = vi.fn()) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <EmbeddedNavigationContext.Provider value={hostNavigate}>
        <Routes>
          <Route path="/:lang/embed/:hub" element={<>{element}<Location /></>} />
        </Routes>
      </EmbeddedNavigationContext.Provider>
    </MemoryRouter>,
  );
  return hostNavigate;
}

describe("explore embed", () => {
  const props = { retryKey: 0, onReady: vi.fn(), onError: vi.fn() };
  beforeEach(() => { props.onReady.mockClear(); });

  it("defaults to courses, renders the sub-tabs in hub order and reports readiness once content mounts", async () => {
    renderSurface(<ExploreSurface {...props} />, "/ko/embed/explore");
    expect(await screen.findByTestId("page-courses")).toBeInTheDocument();
    // 앱 코치 상단 탭과 같은 밑줄 탭(TabNav) — 알약형 토글(aria-pressed)이 아니다.
    const nav = screen.getByRole("navigation", { name: "탐색" });
    expect(within(nav).getByRole("tablist")).toBeInTheDocument();
    expect(within(nav).getAllByRole("tab").map(tab => tab.textContent)).toEqual(["실시간", "코스", "세그먼트", "이벤트", "챌린지", "커뮤니티"]);
    expect(within(nav).getByRole("tab", { name: "코스" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryAllByRole("button").filter(button => button.hasAttribute("aria-pressed"))).toEqual([]);
    expect(screen.getByTestId("embedded-explore")).toHaveClass("orider-embedded-explore");
    expect(props.onReady).toHaveBeenCalledTimes(1);
  });

  it("opens the requested page, switches tabs without keeping the previous filters and keeps the community when it paginates", async () => {
    renderSurface(<ExploreSurface {...props} />, "/ko/embed/explore?hubPage=events&type=race");
    expect(await screen.findByTestId("page-events")).toHaveAttribute("data-query", "hubPage=events&type=race");

    fireEvent.click(screen.getByRole("tab", { name: "커뮤니티" }));
    expect(await screen.findByTestId("page-community")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/ko/embed/explore?hubPage=community");

    // 커뮤니티 글 목록은 `page` 를 페이지 번호로 다시 쓴다 — 서브탭은 커뮤니티에 머문다.
    fireEvent.click(screen.getByRole("button", { name: "next page" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/ko/embed/explore?hubPage=community&page=2");
    expect(screen.getByTestId("page-community")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "커뮤니티" })).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    ["page=athletes&q=kim", "q=kim&hubPage=community"],
    ["page=board&type=inquiry", "type=inquiry&hubPage=community"],
    ["hubPage=athletes&q=kim", "hubPage=community&q=kim"],
    ["hubPage=board&type=inquiry&view=my", "hubPage=community&type=inquiry&view=my"],
    ["hubPage=board&page=2", "hubPage=community&page=2"],
  ])("opens the removed people and board tabs as the community, keeping their queries (%s)", async (query, normalized) => {
    renderSurface(<ExploreSurface {...props} />, `/ko/embed/explore?${query}`);
    expect(await screen.findByTestId("page-community")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "커뮤니티" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "사람" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "게시판" })).toBeNull();
    expect(screen.getByTestId("page-community")).toHaveAttribute("data-query", normalized);
  });

  it("TC-1-11: reload reads community pagination and browser back skips three lateral tab switches", async () => {
    window.history.replaceState({ idx: 0 }, "", "/ko/embed/clubs");
    window.history.pushState({ idx: 1 }, "", "/ko/embed/explore?hubPage=community&page=2");
    const initialLength = window.history.length;
    const view = render(<BrowserRouter><Routes>
      <Route path="/ko/embed/explore" element={<ExploreSurface {...props} />} />
      <Route path="/ko/embed/clubs" element={<h1>Club list</h1>} />
    </Routes></BrowserRouter>);
    try {
      expect(await screen.findByTestId("page-community")).toHaveAttribute("data-query", "hubPage=community&page=2");
      for (const name of ["코스", "세그먼트", "이벤트"]) {
        await act(async () => fireEvent.click(screen.getByRole("tab", { name })));
        expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
        expect(window.history.length).toBe(initialLength);
        expect(window.history.state.idx).toBe(1);
      }
      window.history.back();
      expect(await screen.findByRole("heading", { name: "Club list" })).toBeInTheDocument();
    } finally {
      view.unmount();
      window.history.replaceState(null, "", "/");
    }
  });

  it("scrolls only the tab row so a later selected tab stays visible", async () => {
    const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute("role") === "tablist") return rect(0, 300);
      if (this.getAttribute("role") === "tab" && this.textContent === "커뮤니티") return rect(420 - this.parentElement!.scrollLeft, 60);
      return rect(0, 0);
    });
    const windowScroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      renderSurface(<ExploreSurface {...props} />, "/ko/embed/explore?hubPage=community");
      expect(await screen.findByTestId("page-community")).toBeInTheDocument();
      expect(screen.getByRole("tablist").scrollLeft).toBe(180);
      expect(windowScroll).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
      windowScroll.mockRestore();
    }
  });

  it("hides only the explore page titles that repeat the top tab, like the coach embed", () => {
    // 코치(#1460)와 같은 시각 숨김 — 탐색 임베드 범위에서만, 검색 임베드·웹 사이트는 제목을 그대로 보인다.
    const embeddedCss = readFileSync(resolve(import.meta.dirname, "../embedded.css"), "utf8");
    const rule = /\.orider-embedded-explore :is\(\.explore-page-title, \[data-testid="E3-0"\] h1\) \{[^}]*clip-path: inset\(50%\);/;
    expect(embeddedCss).toMatch(rule);
    expect(embeddedCss).not.toMatch(/(^|[\s,])\.explore-page-title\s*\{/m);
  });

  it("puts the new course button beside the search box only in the narrow explore embed", () => {
    // 제목·부제가 숨은 앱 탐색에서는 「+ 새 코스」가 혼자 한 줄을 차지했다(#1976) — 검색 줄 버튼은 임베드에서만 보이고 웹은 숨긴다.
    const embeddedCss = readFileSync(resolve(import.meta.dirname, "../embedded.css"), "utf8");
    const courseCss = readFileSync(resolve(import.meta.dirname, "../../features/courses/course-review.css"), "utf8");
    expect(courseCss).toMatch(/\.course-catalog \.course-create-inline \{ display: none; \}/);
    const narrow = embeddedCss.slice(embeddedCss.indexOf("코스 목록(#1976)"));
    expect(narrow).toMatch(/@media \(max-width: 36rem\)/);
    expect(narrow).toMatch(/\.orider-embedded-explore \.course-catalog \.course-create-inline \{ display: inline-flex;/);
    expect(narrow).toMatch(/\.orider-embedded-explore \.course-create-head \{ display: none; \}/);
    // 머리 줄은 흐름에서만 뺀다 — display:none 이면 숨긴 제목이 접근성 트리에서 사라진다.
    expect(narrow).not.toMatch(/\.course-catalog-head[^{]*\{ display: none/);
  });

  it.each(["page=recipes", "hubPage=recipes&section=deploy"])("opens the default courses tab for the removed recipes tab (%s)", async query => {
    renderSurface(<ExploreSurface {...props} />, `/ko/embed/explore?${query}`);
    expect(await screen.findByTestId("page-courses")).toBeInTheDocument();
    expect(screen.queryByTestId("page-studio")).toBeNull();
    expect(screen.getByRole("tab", { name: "코스" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("records studio embed", () => {
  const props = { retryKey: 0, onReady: vi.fn(), onError: vi.fn() };

  it("renders the rider-only studio with the requested section and activity", async () => {
    renderSurface(<RecordsStudioSurface {...props} />, "/ko/embed/records-studio?section=share&activity=act-1");
    const page = await screen.findByTestId("page-studio");
    expect(page).toHaveAttribute("data-mode", "rider");
    expect(page).toHaveAttribute("data-section", "share");
    expect(page).toHaveAttribute("data-activity", "act-1");
    expect(screen.getByTestId("embedded-records-studio")).toBeInTheDocument();
    await waitFor(() => expect(props.onReady).toHaveBeenCalled());
  });

  it("falls back to the overview for developer or unknown sections and drops unsafe activity ids", async () => {
    renderSurface(<RecordsStudioSurface {...props} />, "/ko/embed/records-studio?section=deploy&activity=..%2Fx");
    const page = await screen.findByTestId("page-studio");
    expect(page).toHaveAttribute("data-section", "overview");
    expect(page).toHaveAttribute("data-activity", "");
  });
});

describe("search embed", () => {
  const props = { retryKey: 0, onReady: vi.fn(), onError: vi.fn() };

  it("shows list results in place with the submitted query instead of leaving the WebView", async () => {
    const host = renderSurface(<SearchSurface {...props} />, "/ko/embed/search");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "search clubs" })));
    expect(await screen.findByTestId("page-clubs")).toHaveAttribute("data-query", "q=river&sport=run");

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "search posts" })));
    expect(await screen.findByTestId("page-board")).toHaveAttribute("data-query", "q=help");
    expect(screen.queryByTestId("page-clubs")).toBeNull();
    expect(host).not.toHaveBeenCalled();
  });

  it("hands activity search (web home feed) to the app", async () => {
    const host = renderSurface(<SearchSurface {...props} />, "/ko/embed/search");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "search activities" })));
    expect(host).toHaveBeenCalledWith("/ko/?q=ride&scope=all");
  });

  it("renders an event search in place, and restores it from the embedded address", async () => {
    const view = <SearchSurface {...props} />;
    const host = renderSurface(view, "/ko/embed/search");
    fireEvent.click(screen.getByRole("button", { name: "search events" }));
    expect(await screen.findByTestId("page-events")).toHaveAttribute("data-query", "q=river&result=events");
    expect(host).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "search posts" }));
    expect(await screen.findByTestId("page-board")).toHaveAttribute("data-query", "q=help");
    expect(screen.queryByTestId("page-events")).not.toBeInTheDocument();

    const shared = "/ko/embed/search?q=river&result=events&status=OPEN";
    renderSurface(view, shared);
    expect(await screen.findByTestId("page-events")).toHaveAttribute("data-query", "q=river&result=events&status=OPEN");
  });
});
