import { describe, expect, it } from "vitest";
import { calculateVirtualPowerTool, exceedsSustainablePower } from "./virtualPowerTool";

describe("calculateVirtualPowerTool", () => {
  it("wraps the virtual power stream into guest-facing watts, TSS, FTP, and distance estimates", () => {
    const result = calculateVirtualPowerTool({
      speedKmh: 28,
      gradePercent: 3,
      durationMin: 40,
      riderWeightKg: 68,
      bikeWeightKg: 9,
      ftp: 220,
    });

    expect(result.averageWatts).toBeGreaterThan(100);
    expect(result.estimatedTss).toBeGreaterThan(0);
    expect(result.ftpEstimate).toBeNull();
    expect(result.distanceKm).toBe(18.7);
  });

  it.each([19, 19.9, 20, 20.1, 21, 40])("estimates FTP only for a 20-minute effort (%s min)", (durationMin) => {
    const result = calculateVirtualPowerTool({ speedKmh: 28, gradePercent: 3, durationMin, riderWeightKg: 68, bikeWeightKg: 9, ftp: 220 });

    expect(result.ftpEstimate).toBe(durationMin === 20 ? Math.round(result.averageWatts * 0.95) : null);
  });

  it.each([
    [3, 260], [5, 260], [5.1, 230], [20, 230], [20.1, 210], [60, 210], [60.1, 190],
  ])("flags power above the limit for %s min only when it exceeds %s W at FTP 200", (minutes, limit) => {
    expect(exceedsSustainablePower(limit, 200, minutes)).toBe(false);
    expect(exceedsSustainablePower(limit + 1, 200, minutes)).toBe(true);
  });

  it("does not flag power without a usable FTP or for efforts under 3 minutes", () => {
    expect(exceedsSustainablePower(900, 0, 40)).toBe(false);
    expect(exceedsSustainablePower(900, 200, 2.9)).toBe(false);
  });
});
