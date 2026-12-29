import { act, waitFor } from "@testing-library/react";
import { getDocs } from "firebase/firestore";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanModel } from "../../../hooks/usePlanModel";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import PlanPresentation from "./PlanPresentation";

const date = Date.parse("2026-10-05T00:00:00+09:00");
const model = {
  discipline: "bike",
  goal: { id: "goal-1", courseName: "Test ride", goalType: "course" },
  weeks: [{ id: "week", weekNumber: 1, phase: "base", startDate: date, plannedTSS: 50,
    days: [{ date, dayOfWeek: 0, workout: "z2", plannedTSS: 50, plannedDurationMin: 60, completed: false, skipped: false }] }],
  loading: false, loadError: null, goalMatchesDiscipline: true, freshLoaded: true, isTodayCell: () => false,
} as unknown as PlanModel;
afterEach(() => vi.useRealTimers());
const reads = () => vi.mocked(getDocs).mock.calls.length;
const view = (next: PlanModel) => <PlanPresentation model={next} mobileWeekOffset={0} onMobileWeekOffsetChange={vi.fn()} />;

describe("PlanPresentation 저장 뒤 부하 비교 조회", () => {
  it("계획을 다시 확인하는 동안 활동을 다시 읽지 않고, 목표가 바뀌면 확인 뒤 읽는다", async () => {
    const page = renderWithProviders(view(model), { authenticated: true });
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    await act(async () => {});
    const before = reads();
    page.rerender(view({ ...model, freshLoaded: false }));
    page.rerender(view({ ...model, weeks: [...model.weeks] }));
    await act(async () => {});
    expect(reads()).toBe(before);
    page.rerender(view({ ...model, freshLoaded: false, goal: { ...model.goal!, id: "goal-2" } }));
    await act(async () => {});
    page.rerender(view({ ...model, goal: { ...model.goal!, id: "goal-2" } }));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("KST 자정을 넘기면 계획을 다시 확인하는 동안과 뒤를 통틀어 활동을 한 번만 더 읽는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T23:59:00+09:00"));
    const page = renderWithProviders(view(model), { authenticated: true });
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    await act(async () => {});
    const before = reads();
    vi.setSystemTime(new Date("2026-10-06T00:01:00+09:00"));
    for (const freshLoaded of [true, false, true]) {
      page.rerender(view({ ...model, freshLoaded }));
      await act(async () => {});
    }
    expect(reads()).toBe(before + 1);
  });
});
