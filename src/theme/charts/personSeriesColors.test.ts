import { describe, expect, it } from "vitest";
import { getPersonSeriesColors } from "./comparisonSeriesColors";

describe("사람 색 팔레트", () => {
  it.each(["light", "dark"] as const)("%s 테마는 서로 다른 hex 12색이다", (mode) => {
    const colors = getPersonSeriesColors(mode);
    expect(colors).toHaveLength(12);
    colors.forEach(color => expect(color).toMatch(/^#[0-9A-F]{6}$/));
    expect(new Set(colors).size).toBe(12);
  });
});
