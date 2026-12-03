import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import OwnProfileTabRow from "./OwnProfileTabRow";
import type { OwnProfileTab } from "../hubNavigation";

/** 탭 줄 위 표식(12px)의 아래 끝 문서 위치 — 탭 줄 제자리. 이보다 아래로 내려가 있으면 탭 줄이 위에 붙은 상태다. */
const MARKER_TOP = 300;
let scrollY = 0;
const scrollTo = vi.fn((_x: number, y: number) => { scrollY = y; });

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

  it("탭줄이 붙은 채 돌아오면 그 탭에서 마지막으로 보던 위치로 되돌린다", () => {
    const switchTo = renderRow("profile");
    scrollWindow(1500);
    switchTo("gear");
    expect(scrollTo).toHaveBeenLastCalledWith(0, MARKER_TOP);
    scrollWindow(640);
    switchTo("profile");
    expect(scrollTo).toHaveBeenLastCalledWith(0, 1500);
    switchTo("gear");
    expect(scrollTo).toHaveBeenLastCalledWith(0, 640);
  });

  it("다섯 탭을 같은 임베드 경로로 그리고 지금 탭에 밑줄을 둔다", () => {
    renderRow("records");
    const hrefs = screen.getAllByRole("link").map(link => link.getAttribute("href"));
    expect(hrefs).toEqual(["/ko/embed/athlete/owner-1", "/ko/embed/athlete/owner-1/activities", "/ko/embed/athlete/owner-1/records",
      "/ko/embed/athlete/owner-1/friends", "/ko/embed/athlete/owner-1/gear"]);
    expect(screen.getByTestId("P0-3")).toHaveAttribute("data-active-tab", "records");
  });
});
