import { useEffect } from "react";
import * as activityAcceptance from "../../utils/estimateTSS";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import i18n from "i18next";
import enTraining from "../../i18n/resources/en/training.json";
import { MemoryRouter, useNavigate, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Activity } from "@shared/types";
import MobileLogPage from "./MobileLogPage";
import { EmbeddedCoachSportContext } from "../../embedded/EmbeddedNavigationContext";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/useLocalizedNavigate", () => ({ useLocalizedNavigate: () => navigate }));
vi.mock("./ImportActivityModal", () => ({ default: () => null }));
// 화면 배치를 보는 테스트라 저장 지표는 활동의 summary 와 같다고 둔다. 읽기 동작은 훅 테스트가 본다.
vi.mock("../../hooks/useStoredActivitySummaries", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../hooks/useStoredActivitySummaries")>(),
  useStoredActivitySummaries: () => (item: Activity) => item.summary,
}));

function activity(id: string, day: number): Activity {
  return {
    id, type: "Ride", description: `Ride ${id}`,
    startTime: new Date(2026, 8, day, 9).getTime(),
    summary: { distance: 20000, ridingTimeMillis: 3600000, elevationGain: 100, tss: 60 },
  } as Activity;
}

function QueryNavigation() {
  const navigateQuery = useNavigate();
  const location = useLocation();
  return <><button onClick={() => navigateQuery("?sport=swim")}>Change query</button><output data-testid="query">{location.search}</output></>;
}

describe("MobileLogPage", () => {
  it("opens on the recent list by default and keeps the calendar behind the view toggle", () => {
    render(<MemoryRouter><QueryNavigation /><MobileLogPage activities={[activity("bike", 2)]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map(tab => tab.textContent)).toEqual(["목록", "달력"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("region", { name: "활동" })).toHaveTextContent("Ride bike");
    expect(screen.queryByRole("button", { name: "9월 2일 활동 1건" })).not.toBeInTheDocument();
    expect(screen.getByTestId("P1-0-2")).toHaveTextContent("가져오기");
    fireEvent.click(tabs[1]!);
    expect(screen.getByTestId("query")).toHaveTextContent("view=calendar");
    expect(screen.getByRole("button", { name: "9월 2일 활동 1건" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("tab")[0]!);
    expect(screen.getByTestId("query")).not.toHaveTextContent("view=");
  });
  it("honors incoming sport and later navigation without losing unrelated query parameters", () => {
    const run = { ...activity("run", 3), type: "Run", description: "Run only" };
    const swim = { ...activity("swim", 4), type: "Swim", description: "Swim only" };
    render(<MemoryRouter initialEntries={["/?sport=run&keep=1"]}><QueryNavigation /><MobileLogPage activities={[activity("bike", 2), run, swim]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    const sports = within(screen.getByRole("group"));
    expect(sports.getByRole("button", { name: /러닝/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("region", { name: "활동" })).toHaveTextContent("Run only");
    expect(screen.getByRole("region", { name: "활동" })).not.toHaveTextContent("Ride bike");
    fireEvent.click(sports.getByRole("button", { name: /사이클/ }));
    expect(screen.getByTestId("query")).toHaveTextContent("sport=bike&keep=1");
    fireEvent.click(screen.getByRole("button", { name: "Change query" }));
    expect(sports.queryByRole("button", { name: /수영/ })).not.toBeInTheDocument();
    expect(sports.getByRole("button", { name: "전체" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("region", { name: "활동" })).toHaveTextContent("Swim only");
    expect(screen.getByRole("region", { name: "활동" })).toHaveTextContent("Run only");
  });

  it("falls back to all activities for an unsupported sport", () => {
    render(<MemoryRouter initialEntries={["/?sport=invalid"]}><MobileLogPage activities={[activity("bike", 2)]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    expect(screen.getByRole("button", { name: "전체" })).toHaveAttribute("aria-pressed", "true");
  });

  it.each([["ko", "계획"], ["en", "Plan"]])("renders planned-day labels in %s without leaking a namespace key", async (language, label) => {
    i18n.addResourceBundle("en", "training", enTraining, true, true);
    await i18n.changeLanguage(language);
    try {
      render(<MemoryRouter initialEntries={["/?view=calendar"]}><MobileLogPage activities={[]} plannedDates={["2026-09-03"]} plannedSports={{ "2026-09-03": "run" }} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
      expect(screen.getByTestId("P1-2-2")).toHaveTextContent(label);
      expect(screen.queryByText("log.planLabel")).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId("P1-2-2"));
      expect(navigate).toHaveBeenCalledWith("/coach/plan?sport=run&date=2026-09-03");
    } finally { await i18n.changeLanguage("ko"); }
  });

  it("selects the planned sport in the embedded coach before opening its plan", () => {
    const select = vi.fn();
    render(<EmbeddedCoachSportContext.Provider value={{ sport: "bike", integrated: false, select }}><MemoryRouter initialEntries={["/?view=calendar"]}><MobileLogPage activities={[]} plannedDates={["2026-09-03"]} plannedSports={{ "2026-09-03": "run" }} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter></EmbeddedCoachSportContext.Provider>);
    fireEvent.click(screen.getByTestId("P1-2-2"));
    expect(select).toHaveBeenCalledWith("run");
    expect(navigate).toHaveBeenCalledWith("/coach/plan?sport=run&date=2026-09-03");
  });

  it("shows the month count, distance and time tiles above the recent list", () => {
    const unnamedRide = activity("a", 3);
    unnamedRide.description = "";
    const view = render(<MemoryRouter><MobileLogPage activities={[unnamedRide, activity("b", 22)]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    const glance = screen.getByLabelText("이번 달 운동 요약");
    const list = screen.getByRole("region", { name: "활동" });
    expect(glance).toHaveTextContent("활동횟수2");
    expect(glance).toHaveTextContent("40.0km");
    expect(within(glance).getByText("2h 0m")).toBeInTheDocument();
    expect(glance).not.toHaveTextContent("120");
    expect(glance.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const ride = within(list).getByRole("button", { name: /Ride b/ });
    expect(ride).toHaveTextContent("20.00 km");
    expect(ride).toHaveTextContent("1:00:00");
    expect(within(list).getByRole("button", { name: /라이딩/ })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: /Ride b/ }));
    expect(navigate).toHaveBeenCalledWith("/activity/b");
    expect(view.container.querySelectorAll(".mobile-log__activity")).toHaveLength(2);
  });

  it("makes calendar days and URL-backed activity details keyboard-operable", async () => {
    const changeMonth = vi.fn();
    const estimatedRide = activity("b", 3);
    estimatedRide.summary.tss = null;
    // 같은 날짜의 별도 운동이다. 시작 시각을 분리해 중복 운동 대표 선택과 구분한다.
    estimatedRide.startTime += 2 * 60 * 60 * 1000;
    render(<MemoryRouter initialEntries={["/?view=calendar"]}><MobileLogPage activities={[activity("a", 3), estimatedRide, activity("c", 22)]} year={2026} month={8} onChangeMonth={changeMonth} /></MemoryRouter>);
    const day = screen.getByRole("button", { name: "9월 3일 활동 2건" });
    day.focus();
    fireEvent.keyDown(day, { key: "Enter" });
    fireEvent.click(day);
    const sheet = screen.getByRole("dialog", { name: "2026-09-03 계획과 기록" });
    const ride = within(sheet).getByRole("button", { name: /Ride a/ });
    expect(ride).toBeVisible();
    expect(ride).toHaveTextContent("20.00 km · 1:00:00");
    const close = within(sheet).getByRole("button", { name: "← 뒤로" });
    expect(sheet.parentElement?.parentElement).toBe(document.body);
    expect(document.body.style.overflow).toBe("hidden");
    expect(close).toHaveFocus();
    expect(within(sheet).getByRole("button", { name: /Ride b/ })).toHaveTextContent("TSS 추정");
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(within(sheet).getByRole("button", { name: /Ride b/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(day).toHaveFocus();
    expect(document.body.style.overflow).not.toBe("hidden");
    fireEvent.click(screen.getByRole("button", { name: "9월 22일 활동 1건" }));
    expect(navigate).toHaveBeenCalledWith("/activity/c");
    fireEvent.click(screen.getByRole("button", { name: "← 이전 달" }));
    expect(changeMonth).toHaveBeenCalledWith(-1);
  });
});

it("추가 대표의 정정된 날짜로 합계를 계산하고 원본 최근 목록은 보존한다", () => {
  const original = activity("fragment", 3);
  const representative = {...original, id: "canonical", source: "strava", summary: {...original.summary, distance: 42000}} as Activity;
  render(<MemoryRouter><MobileLogPage activities={[original]} representativeCandidates={[original, representative]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
  expect(screen.getByLabelText("이번 달 운동 요약")).toHaveTextContent("42.0km");
  expect(screen.getByRole("region", {name: "활동"})).toHaveTextContent("Ride fragment");
});

it("대표 확인 실패는 합계만 미확인으로 표시하고 원본 활동을 숨기지 않는다", () => {
  render(<MemoryRouter><MobileLogPage activities={[activity("fragment", 3)]} aggregateUnavailable year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
  const glance = screen.getByLabelText("이번 달 운동 요약");
  expect(glance).not.toHaveTextContent("20.0km");
  expect(glance).toHaveTextContent("–");
  const preview = screen.getByRole("region", {name: "활동"});
  expect(preview).toHaveTextContent("Ride fragment");
  expect(screen.getByRole("tab", {name: "목록"})).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", {name: /Ride fragment/})).toBeInTheDocument();
});


it("탭과 날짜 상세 상태 변경은 월 대표를 다시 계산하지 않는다", () => {
  const second = activity("memo-second", 3);
  second.startTime += 7200000;
  const rows = [activity("memo", 3), second];
  const representatives = vi.spyOn(activityAcceptance, "acceptedPhysicalActivities");
  try {
    render(<MemoryRouter initialEntries={["/?view=calendar"]}><MobileLogPage activities={rows} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    const calls = representatives.mock.calls.length;
    fireEvent.click(screen.getByRole("button", {name: "9월 3일 활동 2건"}));
    expect(representatives.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByRole("tab", {name: "목록"}));
    expect(representatives.mock.calls.length).toBe(calls);
    fireEvent.click(screen.getByRole("tab", {name: "달력"}));
    expect(representatives.mock.calls.length).toBe(calls);
  } finally { representatives.mockRestore(); }
});


it("keeps dense month records bounded by page and starts a changed month or sport at page one", () => {
  // 같은 시각·시간이 겹치면 한 주행으로 묶이므로 서로 겹치지 않는 짧은 기록으로 만든다.
  const rides = Array.from({ length: 41 }, (_, i) => ({ ...activity(`dense-${i}`, 2), startTime: new Date(2026, 8, 2, 9).getTime() + i * 1000, summary: { distance: 20000, ridingTimeMillis: 500, tss: 60 } } as Activity));
  const runs = rides.map((a, i) => ({ ...a, id: `run-${i}`, type: "Run", description: `Run dense-${i}` }));
  const october = rides.map(a => ({ ...a, id: `oct-${a.id}`, description: `October ${a.id}`, startTime: new Date(2026, 9, 2, 9).getTime() + (a.startTime % 100000) }));
  const acts = [...rides, ...runs, ...october];
  // 문서 전체를 getByRole 로 훑으면 게이트 부하에서 5초를 넘겨, 버튼이 속한 영역 안에서만 찾는다.
  const nextPage = () => within(screen.getByLabelText("활동 기록 페이지")).getByRole("button", { name: "다음 기록" });
  const sportTab = (name: string | RegExp) => within(screen.getByLabelText("종목 선택")).getByRole("button", { name });
  const view = render(<MemoryRouter><MobileLogPage activities={acts} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
  expect(screen.getAllByText(/^(Ride|Run) dense-/)).toHaveLength(20);
  fireEvent.click(nextPage());
  expect(screen.getAllByText(/^(Ride|Run) dense-/)).toHaveLength(20);
  fireEvent.click(sportTab(/러닝/));
  expect(screen.getAllByText(/^Run dense-/)).toHaveLength(20);
  view.rerender(<MemoryRouter><MobileLogPage activities={acts} year={2026} month={9} onChangeMonth={vi.fn()} /></MemoryRouter>);
  fireEvent.click(sportTab("전체"));
  expect(screen.getAllByText(/^October dense-/)).toHaveLength(20);
  fireEvent.click(nextPage());
  fireEvent.click(nextPage());
  expect(screen.getAllByText(/^October dense-/)).toHaveLength(1);
  expect(nextPage()).toBeDisabled();
});

describe("같은 주행의 O-Rider·Strava 사본 (#1963)", () => {
  const orider = { ...activity("orider-copy", 3), userId: "u1", source: "orider" } as Activity;
  const strava = { ...orider, id: "strava-copy", source: "strava", description: "Ride strava-copy" } as Activity;

  it("목록·달력·날짜 상세가 월 합계와 같은 대표 1건만 보여 준다", () => {
    render(<MemoryRouter><MobileLogPage activities={[orider, strava]} year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    expect(screen.getByLabelText("이번 달 운동 요약")).toHaveTextContent("1");
    expect(screen.getAllByRole("button", { name: /^Ride (orider|strava)-copy/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "달력" }));
    expect(screen.getByRole("button", { name: "9월 3일 활동 1건" })).toBeInTheDocument();
  });

  it("대표 확인 중·실패일 때는 원본을 숨기지 않는다", () => {
    render(<MemoryRouter><MobileLogPage activities={[orider, strava]} aggregateUnavailable year={2026} month={8} onChangeMonth={vi.fn()} /></MemoryRouter>);
    expect(screen.getAllByRole("button", { name: /^Ride (orider|strava)-copy/ })).toHaveLength(2);
  });
});
