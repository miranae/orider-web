import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from "react-router-dom";
import OwnProfileTabRow from "./OwnProfileTabRow";
import type { OwnProfileTab } from "../hubNavigation";

/** 탭 줄 위 표식(12px)의 아래 끝 문서 위치 — 탭 줄 제자리. 이보다 아래로 내려가 있으면 탭 줄이 위에 붙은 상태다. */
const MARKER_TOP = 300;
const VIEWPORT = 844;
let scrollY = 0;
/** 문서 높이 — 브라우저처럼 스크롤 위치를 [0, 높이 - 화면] 으로 자른다. */
let documentHeight = 5000;
const clamp = (y: number) => Math.max(0, Math.min(y, documentHeight - VIEWPORT));
const scrollTo = vi.fn((_x: number, y: number) => { scrollY = clamp(y); });

function scrollWindow(y: number) {
  scrollY = y;
  act(() => { window.dispatchEvent(new Event("scroll")); });
}

function renderRow(active: OwnProfileTab) {
  const view = render(<MemoryRouter initialEntries={["/ko/embed/athlete/owner-1"]}><OwnProfileTabRow userId="owner-1" active={active} /></MemoryRouter>);
  return (next: OwnProfileTab) => view.rerender(<MemoryRouter initialEntries={["/ko/embed/athlete/owner-1"]}><OwnProfileTabRow userId="owner-1" active={next} /></MemoryRouter>);
}

beforeEach(() => {
  scrollY = 0;
  documentHeight = 5000;
  scrollTo.mockClear();
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => scrollY);
  vi.spyOn(window, "scrollTo").mockImplementation(scrollTo as unknown as typeof window.scrollTo);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const top = this.classList.contains("athlete-own-tabs__marker") ? MARKER_TOP - 12 - scrollY : 0;
    const bottom = this.classList.contains("athlete-own-tabs__marker") ? MARKER_TOP - scrollY : 0;
    return { top, bottom, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  });
});
afterEach(() => vi.restoreAllMocks());

describe("내 프로필 제자리 탭 줄 스크롤", () => {
  it("머리를 지나 내려가 있었으면 탭을 바꿀 때 탭 줄을 맨 위에 둔다", () => {
    const switchTo = renderRow("profile");
    scrollWindow(900);
    switchTo("activities");
    expect(scrollTo).toHaveBeenLastCalledWith(0, MARKER_TOP);
  });

  it("머리가 보이던 중이면 탭을 바꿔도 위치를 옮기지 않는다", () => {
    const switchTo = renderRow("profile");
    scrollWindow(120);
    switchTo("friends");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("붙은 채 「프로필」로 돌아오면 프로필에서 보던 위치로 정확히 되돌린다 — 프로필 내용은 상태째 남아 높이가 그대로다", () => {
    const switchTo = renderRow("profile");
    scrollWindow(1500);
    switchTo("gear");
    expect(scrollTo).toHaveBeenLastCalledWith(0, MARKER_TOP);
    scrollWindow(640);
    switchTo("profile");
    expect(scrollY).toBe(1500);
  });

  it("다시 마운트되는 탭은 늦게 커져도 기억한 위치 대신 탭 줄 바로 아래(내용 시작)에 맞춘다", async () => {
    // 탭 패널은 최소 화면 높이라, 다시 마운트된 탭의 첫 문서 높이 = 탭 줄 제자리 + 탭 줄(44) + 화면.
    const shortTab = MARKER_TOP + 44 + VIEWPORT;
    const switchTo = renderRow("profile");
    documentHeight = 3000; scrollWindow(1500);
    documentHeight = shortTab; switchTo("activities");
    expect(scrollY).toBe(MARKER_TOP);
    // 운동일지가 다 읽혀 길어진 뒤 아래로 내려 읽는다.
    documentHeight = 2600; scrollWindow(1800);
    // 다른 탭으로 갔다가(짧게 시작) 운동일지로 돌아온다 — 다시 마운트되어 또 짧게 시작한다.
    documentHeight = shortTab; switchTo("friends");
    expect(scrollY).toBe(MARKER_TOP);
    documentHeight = shortTab; switchTo("activities");
    expect(scrollY).toBe(MARKER_TOP);
    // 내용이 다시 커져도(ResizeObserver·한 프레임 뒤) 위치는 내용 시작에 머문다 — 탭 줄 밑에 내용 위쪽이 가려지지 않는다.
    documentHeight = 2600;
    await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
    expect(scrollY).toBe(MARKER_TOP);
    expect(scrollTo).not.toHaveBeenCalledWith(0, 1800);
  });

  it("다섯 탭을 같은 임베드 경로로 그리고 지금 탭에 밑줄을 둔다", () => {
    renderRow("records");
    const hrefs = screen.getAllByRole("link").map(link => link.getAttribute("href"));
    expect(hrefs).toEqual(["/ko/embed/athlete/owner-1", "/ko/embed/athlete/owner-1/activities", "/ko/embed/athlete/owner-1/records",
      "/ko/embed/athlete/owner-1/friends", "/ko/embed/athlete/owner-1/gear"]);
    expect(screen.getByTestId("P0-3")).toHaveAttribute("data-active-tab", "records");
  });

  it("탭을 바꿔도 이력을 쌓지 않는다 — 쌓으면 앱이 깊이를 보고 왼쪽 위를 「뒤로」로 바꾼다", () => {
    function Probe() {
      const { pathname } = useLocation();
      return <output data-testid="nav">{`${useNavigationType()} ${pathname}`}</output>;
    }
    render(<MemoryRouter initialEntries={["/ko/embed/athlete/owner-1"]}><Routes><Route path="/:lang/*" element={<>
      <OwnProfileTabRow userId="owner-1" active="profile" /><Probe />
    </>} /></Routes></MemoryRouter>);
    fireEvent.click(screen.getAllByRole("link")[1]);
    expect(screen.getByTestId("nav")).toHaveTextContent("REPLACE /ko/embed/athlete/owner-1/activities");
  });
});
