import { describe, expect, it } from "vitest";
import type { Activity } from "@shared/types";
import { isTrivialActivity } from "./activityFilter";

const record = (type: string, distance: number, ridingTimeMillis: number) =>
  ({ type, summary: { distance, ridingTimeMillis } }) as Activity;

describe("isTrivialActivity", () => {
  it.each(["WeightTraining", "Yoga"])("거리가 없는 1시간 %s 기록은 목록에 남긴다", (type) => {
    expect(isTrivialActivity(record(type, 0, 3_600_000))).toBe(false);
  });

  it("거리를 재지 않는 종목도 1분 미만이면 숨긴다", () => {
    expect(isTrivialActivity(record("Yoga", 0, 59_000))).toBe(true);
  });

  it.each(["Ride", "Run", "Swim", ""])("100m 미만 기록은 계속 숨긴다 (종목 %j)", (type) => {
    expect(isTrivialActivity(record(type, 99, 3_600_000))).toBe(true);
  });
});
