import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useSearchParams } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { useCoachSportSelection, useHeaderSportGuard } from "../../embedded/sportHeader";
import { EmbeddedCoachNavigation } from "../../embedded/EmbeddedCoachNavigation";
import DisciplineTabs from "./DisciplineTabs";
import { EmbeddedCoachSportContext, EmbeddedNavigationContext } from "../../embedded/EmbeddedNavigationContext";

function Query() { const [params] = useSearchParams(); return <output>{params.toString()}</output>; }

describe("DisciplineTabs availability", () => {
  it("hides swimming and keeps keyboard navigation on visible sports", () => {
    const onChange = vi.fn();
    render(<MemoryRouter><DisciplineTabs value="bike" onChange={onChange} disabledKeys={["swim"]} /></MemoryRouter>);
    expect(screen.queryByRole("tab", { name: /수영/ })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("tab", { name: "사이클" }), { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("run");
    expect(screen.getByRole("tab", { name: "러닝" })).toHaveFocus();
  });

  it("normalizes an old swimming URL without losing other parameters", () => {
    render(<MemoryRouter initialEntries={["/?sport=swim&year=2026"]}><DisciplineTabs /><Query /></MemoryRouter>);
    expect(screen.getByRole("tab", { name: "사이클" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("status")).toHaveTextContent("year=2026");
  });

  it("does not change a controlled stored discipline merely by rendering", () => {
    const onChange = vi.fn();
    render(<MemoryRouter><DisciplineTabs value="swim" onChange={onChange} /></MemoryRouter>);
    expect(screen.queryByRole("tab", { name: /수영/ })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});


it("keeps the first visible sport reachable when the all-sports selection has no tab", () => {
  const onChange = vi.fn();
  render(<MemoryRouter><DisciplineTabs value="tri" onChange={onChange} /></MemoryRouter>);
  const bike = screen.getByRole("tab", { name: "사이클" });
  expect(bike).toHaveAttribute("aria-selected", "false");
  expect(bike).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("tab", { name: "러닝" })).toHaveAttribute("tabindex", "-1");
  fireEvent.keyDown(bike, { key: "ArrowRight" });
  expect(onChange).toHaveBeenCalledWith("run");
});

function Coach() {
  const selection = useCoachSportSelection(true, "a");
  useHeaderSportGuard(selection?.sport ?? null, "fitness", selection?.integrated);
  const [params] = useSearchParams();
  return <EmbeddedNavigationContext.Provider value={vi.fn()}>
    <EmbeddedCoachSportContext.Provider value={selection}>
      <EmbeddedCoachNavigation defaultPage="condition" selectionKey={0} />
      <DisciplineTabs includeTri={params.get("page") !== "analysis"} />
      <Query />
    </EmbeddedCoachSportContext.Provider>
  </EmbeddedNavigationContext.Provider>;
}

it("앱의 첫 종목에서 전환하고 분석을 거쳐 돌아와도 통합 선택을 유지한다", () => {
  render(<MemoryRouter initialEntries={["/?sport=run"]}><Coach /></MemoryRouter>);
  const tab = (name: string) => screen.getByRole("tab", { name });
  expect(tab("러닝")).toHaveAttribute("aria-selected", "true");
  fireEvent.click(tab("사이클"));
  expect(tab("사이클")).toHaveAttribute("aria-selected", "true");
  fireEvent.click(tab("통합"));
  expect(tab("통합")).toHaveAttribute("aria-selected", "true");
  expect(tab("러닝")).toHaveAttribute("aria-selected", "false");
  fireEvent.click(tab("분석"));
  expect(tab("사이클")).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("tab", { name: "통합" })).toBeNull();
  fireEvent.click(tab("컨디션"));
  expect(tab("통합")).toHaveAttribute("aria-selected", "true");
  fireEvent.click(tab("러닝"));
  expect(tab("러닝")).toHaveAttribute("aria-selected", "true");
});

it("종목을 바꾸면 이전 계획의 운동 링크만 지운다", () => {
  render(<MemoryRouter initialEntries={["/?sport=run&page=plan&goalId=g&weekId=w&dayIndex=1&detail=day"]}><Coach /></MemoryRouter>);
  fireEvent.click(screen.getByRole("tab", { name: "사이클" }));
  expect(screen.getByRole("status").textContent).toBe("sport=bike&page=plan");
});

it("통합 컨디션 주소를 다시 열어도 통합을 강조한다", () => {
  render(<MemoryRouter initialEntries={["/?page=condition&sport=tri"]}><Coach /></MemoryRouter>);
  expect(screen.getByRole("tab", { name: "통합" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "사이클" })).toHaveAttribute("aria-selected", "false");
});
