// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";

const chart = vi.hoisted(() => vi.fn());
vi.mock("../../theme/components", async original => ({ ...await original<typeof import("../../theme/components")>(), ComparisonChart: (props: unknown) => { chart(props); return null; } }));
import GroupRidePerformanceChart from "./GroupRidePerformanceChart";

describe("빠진 기록 안내", () => {
  it("현재 구간 글자 옆에 흐름이 없어 빠진 기록을 붙인다", () => {
    const props = { data: [{ distance: 0, elevation: 10 }, { distance: 39_400, elevation: 20 }], activeMetrics: new Set<string>(), selectedCoordinate: null, onHoverCoordinate: () => {}, onViewportChange: () => {} };
    renderWithProviders(<GroupRidePerformanceChart {...props} excludedNote="경남 문 · 64.6 km 외 3개 제외(흐름 없음)" />);
    const label = (chart.mock.lastCall?.[0] as { rangeLabel: (a: number, b: number) => string }).rangeLabel(0, 39.4);
    expect(label).toMatch(/39\.4.*km · 경남 문 · 64\.6 km 외 3개 제외\(흐름 없음\)$/);
    renderWithProviders(<GroupRidePerformanceChart {...props} />);
    expect((chart.mock.lastCall?.[0] as { rangeLabel: (a: number, b: number) => string }).rangeLabel(0, 39.4)).not.toMatch(/제외/);
  });
});
