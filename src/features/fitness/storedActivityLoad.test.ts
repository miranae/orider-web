import { activitySummaryTitle } from "../../utils/activitySummaryFormat";
import { describe, expect, it } from "vitest";
import type { Activity } from "@shared/types";
import { storedActivityLoad } from "./storedActivityLoad";

const base = { id: "a", userId: "u", type: "Ride", startTime: 0, endTime: 0, summary: { distance: 40000, ridingTimeMillis: 7200000, averagePower: 200, tss: null } } as unknown as Activity;

describe("storedActivityLoad", () => {
  it("prefers server metrics, then stored activity values", () => {
    expect(storedActivityLoad({ ...base, summary: { ...base.summary, tss: 70 } }, { tss: 82.4 })).toBe(82);
    expect(storedActivityLoad({ ...base, summary: { ...base.summary, tss: 70 } })).toBe(70);
    expect(storedActivityLoad({ ...base, serverDerivedLoad: { schemaVersion: 1, userId: "u", inputBinding: "b", streamTss: 55 } } as unknown as Activity)).toBe(55);
  });
  it("never estimates load from power or duration and ignores provider summaries", () => {
    expect(storedActivityLoad(base)).toBeNull();
    expect(storedActivityLoad({ ...base, source: "strava", summary: { ...base.summary, tss: 70 } })).toBeNull();
  });
  it("prefers the edited description and supports older stored names", () => {
    const translate = (key: string) => key;
    expect(activitySummaryTitle({ ...base, name: " 남산 업힐 ", description: "메모" } as Activity, translate)).toBe("메모");
    expect(activitySummaryTitle({ ...base, name: " 한강 Z2 " } as Activity, translate)).toBe("한강 Z2");
    expect(activitySummaryTitle(base, translate)).toBe("common:sport.ride");
  });
});
