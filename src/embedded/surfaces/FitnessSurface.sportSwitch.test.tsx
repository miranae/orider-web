import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { useCoachFitnessModel } from "../../pages/coach/CoachFitnessModelContext";

const mocks = vi.hoisted(() => ({ model: {} as Record<string, unknown> }));
vi.mock("../../hooks/useFitnessModel", () => ({ useFitnessModel: () => mocks.model }));
vi.mock("../../pages/coach/CoachQuestionEntry", () => ({ CoachQuestionEntry: ({ model }: { model: { discipline: string } }) => <p>질문 {model.discipline}</p> }));
vi.mock("../../pages/coach/CoachAnalysisPage", () => ({ default: () => null }));
vi.mock("../../pages/coach/CoachConditionPage", () => ({
  default: function Condition() { return <p>컨디션 {useCoachFitnessModel().discipline}</p>; },
}));

import FitnessSurface from "./FitnessSurface";

const ready = { discipline: "bike", user: { uid: "owner" }, loading: false, error: null, timeseriesLoaded: true, freshLoaded: true, cacheHit: false, derivedMetricsSettled: true, derivedMetricsError: false, t: (key: string) => key, retryLoad: vi.fn() };
const onReady = vi.fn();
const view = () => <MemoryRouter initialEntries={["/ko/embed/fitness?sport=bike"]}><FitnessSurface onReady={onReady} retryKey={0} /></MemoryRouter>;

beforeEach(() => { mocks.model = ready; });

it("종목을 바꾸는 동안 이전 화면을 유지하고 준비되면 바꾼다", () => {
  const { rerender } = render(view());
  mocks.model = { ...ready, discipline: "run", loading: true, timeseriesLoaded: false };
  rerender(view());
  expect(screen.getByText("컨디션 bike")).toBeInTheDocument();
  expect(screen.getByText("질문 run")).toBeInTheDocument();
  expect(screen.getByTestId("embedded-fitness")).toHaveAttribute("aria-busy", "true");
  mocks.model = { ...ready, discipline: "run" };
  rerender(view());
  expect(screen.getByText("컨디션 run")).toBeInTheDocument();
  expect(screen.getByTestId("embedded-fitness")).not.toHaveAttribute("aria-busy");
});

it("다른 계정이나 조회 실패에는 이전 화면을 남기지 않는다", () => {
  const { rerender } = render(view());
  mocks.model = { ...ready, discipline: "run", user: { uid: "other" }, loading: true };
  rerender(view());
  expect(screen.queryByText(/^컨디션/)).toBeNull();
  mocks.model = { ...ready, discipline: "run", error: "failed" };
  rerender(view());
  expect(screen.queryByText(/^컨디션/)).toBeNull();
});

it("시계열 조회에 실패한 화면은 다음 종목에서 유지하지 않는다", () => {
  mocks.model = { ...ready, timeseriesError: new Error("failed") };
  const { rerender } = render(view());
  mocks.model = { ...ready, discipline: "run", loading: true };
  rerender(view());
  expect(screen.queryByText(/^컨디션/)).toBeNull();
});
