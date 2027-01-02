import { describe, expect, it } from "vitest";
import { readIndoorRaceDraft, toLocalInput } from "./indoorRaceConfig";

const now = new Date("2027-01-02T10:00").getTime();
const draft = { start: "2027-01-02T11:00", finishKm: "20", minWeightKg: "40", maxWeightKg: "120" };

describe("readIndoorRaceDraft", () => {
  it("builds the seven fields the client decides", () => {
    expect(readIndoorRaceDraft(draft, now)).toEqual({ values: {
      version: 1, startAtMs: now + 3_600_000, finishMeters: 20_000, checkpoints: [], measuredPowerRequired: true,
      minWeightKg: 40, maxWeightKg: 120,
    } });
  });

  it.each([
    ["", "start"], ["2027-01-02T10:00", "start"], ["2027-01-09T10:01", "start"],
  ])("rejects start %j", (start, error) => {
    expect(readIndoorRaceDraft({ ...draft, start }, now)).toEqual({ error });
  });

  it("accepts a start exactly seven days ahead", () => {
    expect(readIndoorRaceDraft({ ...draft, start: "2027-01-09T10:00" }, now)).toHaveProperty("values");
  });

  it.each(["", "0.099", "500.001", "x"])("rejects distance %j", finishKm => {
    expect(readIndoorRaceDraft({ ...draft, finishKm }, now)).toEqual({ error: "distance" });
  });

  it.each([["19.9", "120"], ["40", "251"], ["80", "79"], ["", "120"]])("rejects weight %j–%j", (minWeightKg, maxWeightKg) => {
    expect(readIndoorRaceDraft({ ...draft, minWeightKg, maxWeightKg }, now)).toEqual({ error: "weight" });
  });

  it("round-trips a local input value", () => {
    expect(toLocalInput(new Date("2027-03-05T07:08").getTime())).toBe("2027-03-05T07:08");
  });
});
