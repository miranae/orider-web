import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import fixture from "../../shared/contracts/activity-summary-format.v3.6.json";
import { activitySummaryTitle, formatActivityDistance, formatActivityDuration, formatActivityElevation, formatActivityPace, formatActivitySpeed, formatRecordDistance, formatSwimPace } from "./activitySummaryFormat";

type Cases = readonly (readonly [number | null, string | null])[];
const contract: Record<Exclude<keyof typeof fixture, "version">, Cases> = fixture as typeof fixture & Record<Exclude<keyof typeof fixture, "version">, Cases>;

describe("FU.14 activity summary formatting", () => {
  it("matches every v3.6 fixture and pins the canonical bytes for the app copy", () => {
    const bytes = readFileSync(new URL("../../shared/contracts/activity-summary-format.v3.6.json", import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("77face0ba6523bc187a6a3cfcb55af83c4b37385491617092b79cd55a4ede794");
    for (const [input, expected] of contract.distanceMeters) expect(formatActivityDistance(input)?.text ?? null).toBe(expected);
    for (const [input, expected] of contract.durationSeconds) expect(formatActivityDuration(input)).toBe(expected);
    for (const [input, expected] of contract.speedKph) expect(formatActivitySpeed(input)?.text ?? null).toBe(expected);
    for (const [input, expected] of contract.paceSecondsPerKm) expect(formatActivityPace(input)?.text ?? null).toBe(expected);
    for (const [input, expected] of contract.elevationMeters) expect(formatActivityElevation(input)?.text ?? null).toBe(expected);
  });

  it.each([undefined, NaN, Infinity, -1])("preserves missing or invalid values (%s)", input => {
    for (const format of [formatActivityDistance, formatActivityDuration, formatActivitySpeed, formatActivityPace, formatActivityElevation]) {
      expect(format(input)).toBeNull();
    }
  });

  it("shows swim distance in metres and pace per 100m without rolling to 60 seconds", () => {
    expect(formatActivityDistance(615, "swim")?.text).toBe("615 m");
    expect(formatActivityDistance(615, "run")?.text).toBe("0.62 km");
    expect(formatSwimPace(100, 119.6)?.text).toBe("2:00/100m");
    for (const [meters, seconds] of [[0, 60], [615, 0], [null, 60], [615, NaN]] as const) {
      expect(formatSwimPace(meters, seconds)).toBeNull();
    }
  });

  it.each([["Workout", 0, null], ["Yoga", null, null], ["NordicSki", 12_000, "12.00 km"], ["Ride", 0, "0.00 km"], ["Run", 0, "0.00 km"], ["Swim", 0, "0 m"], ["", 0, "0.00 km"]])(
    "treats zero distance as missing only for other sports (%s, %s)", (type, meters, expected) => {
      expect(formatRecordDistance(type, meters)?.text ?? null).toBe(expected);
    },
  );

  it("keeps sub-kilometer distance, zero, and clock rollover distinct", () => {
    expect(formatActivityDistance(491)?.text).toBe("0.49 km");
    expect(formatActivityDistance(1005)?.text).toBe("1.01 km");
    expect(formatActivityDuration(3599.999)).toBe("59:59");
    expect(formatActivityDuration(0)).toBe("0:00");
    expect(formatActivityPace(359.6)?.text).toBe("6:00/km");
    expect(formatActivityPace(0)).toBeNull();
    expect(formatActivitySpeed(0)?.text).toBe("0.0 km/h");
  });

  it.each([["VirtualRide", "ride"], ["TrailRun", "run"], ["unknown", "activity"], ["Swim", "swim"]])(
    "uses the sport default for blank titles (%s)", (type, key) => {
      expect(activitySummaryTitle({ type, description: "  " }, value => value)).toBe(`common:sport.${key}`);
    },
  );
});
