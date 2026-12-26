import { describe, expect, it } from "vitest";
import { spreadDots } from "./eventMapRiders";

const dot = (uid: string, x: number, lane: number) => ({ uid, x, y: 0, lane });

describe("spreadDots", () => {
  it("겹친 점은 차선 순서대로 벌린다", () => {
    const shifts = spreadDots([dot("b", 100, 1), dot("a", 100, 0), dot("c", 100, 2)]);
    expect([shifts.get("a"), shifts.get("b"), shifts.get("c")]).toEqual([-16, 0, 16]);
  });

  it("거리가 조금 바뀌면 벌리는 양도 조금만 바뀐다", () => {
    let previous = 8;
    for (let gap = 0; gap <= 20; gap += 0.1) {
      const shift = spreadDots([dot("a", 0, 0), dot("b", gap, 1)]).get("b")!;
      expect(Math.abs(shift - previous)).toBeLessThan(0.1);
      previous = shift;
    }
    expect(previous).toBe(0);
  });
});
