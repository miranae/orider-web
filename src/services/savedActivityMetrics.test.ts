import { describe, expect, it } from "vitest";
import type { ActivityMetricsDoc } from "../hooks/useActivityMetrics";
import { savedActivitySummary } from "./savedActivityMetrics";

describe("저장된 활동 거리", () => {
  const distance = (metrics: object) => savedActivitySummary(metrics as ActivityMetricsDoc).distance;
  it("반올림 전 distanceM 을 먼저 쓴다", () => {
    expect(distance({ distanceM: 1525, distanceKm: 1.53 })).toBe(1525);
  });
  it("옛 활동은 distanceKm 를 쓴다", () => {
    expect(distance({ distanceKm: 1.53 })).toBe(1530);
  });
  it("관측 거리가 아니면 distanceM 도 쓰지 않는다", () => {
    expect(distance({ distanceM: 1525, distanceKm: 1.53, distanceSource: null })).toBeNull();
  });
});
