import { describe, expect, it } from "vitest";
import { courseFilterScale } from "./courseFilterScale";

const OFFICIAL_KM = { "5k": 5, "10k": 10, half: 21.0975, full: 42.195 } as const;

describe("course filter scale", () => {
  it("gives runners shortcuts that contain each race distance and stay selectable on the running slider", () => {
    const scale = courseFilterScale("run");
    expect(scale.distancePresets.map((preset) => preset.id)).toEqual(["5k", "10k", "half", "full"]);
    for (const preset of scale.distancePresets) {
      expect(preset.minKm).toBeLessThanOrEqual(OFFICIAL_KM[preset.id]);
      expect(preset.maxKm).toBeGreaterThanOrEqual(OFFICIAL_KM[preset.id]);
      // 슬라이더 끝 값은 "상한 없음"이므로 빠른 선택의 상한은 그보다 작아야 범위로 걸린다.
      expect(preset.maxKm).toBeLessThan(scale.distanceMaxKm);
      expect(preset.minKm % scale.distanceStepKm).toBe(0);
      expect(preset.maxKm % scale.distanceStepKm).toBe(0);
    }
  });

  it("keeps the cycling range for every other discipline", () => {
    const bike = courseFilterScale("bike");
    expect(bike.distancePresets).toEqual([]);
    expect(courseFilterScale("tri")).toBe(bike);
    expect(courseFilterScale("swim")).toBe(bike);
    expect(courseFilterScale("run").distanceMaxKm).toBeLessThan(bike.distanceMaxKm);
  });
});
