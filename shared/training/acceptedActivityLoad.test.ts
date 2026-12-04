import { describe, expect, it } from "vitest";
import { acceptedActivityLoad } from "./acceptedActivityLoad";

const activity = {
  userId: "owner",
  summary: { ridingTimeMillis: 3_600_000, averagePower: 200 },
  serverDerivedLoad: { schemaVersion: 1, userId: "owner", inputBinding: "bound", streamTss: 91 },
};

describe("accepted server load", () => {
  it.each(["orider", "strava", "manual", undefined])("uses server HR load over recorded virtual-power TSS for %s", source => {
    const ride = {
      ...activity,
      source,
      tss: 100,
      summary: { ...activity.summary, tss: 110 },
      serverDerivedLoad: { ...activity.serverDerivedLoad, streamTss: 40, loadSource: "trimp" },
    };
    const original = structuredClone(ride);

    expect(acceptedActivityLoad(ride, "bike", 250))
      .toEqual({ value: 40, known: true, reliable: true, source: "server" });
    expect(ride).toEqual(original);
    expect(acceptedActivityLoad({ ...ride, serverDerivedLoad: null }, "bike", 250))
      .toMatchObject({ value: 100, source: "recorded" });
  });

  it("prefers final server load over summary TSS and average power", () => {
    expect(acceptedActivityLoad({ ...activity, summary: { ...activity.summary, tss: 85 } }, "bike", 250))
      .toEqual({ value: 91, known: true, reliable: true, source: "server" });
  });

  it.each([{ userId: "other" }, { schemaVersion: 2 }, { inputBinding: "" }, { streamTss: 601 }, { streamTss: NaN }, { streamTss: 0 }])(
    "falls back to recorded TSS or estimated power when the server envelope is invalid (%j)", patch => {
      const invalid = { ...activity, serverDerivedLoad: { ...activity.serverDerivedLoad, ...patch } };

      expect(acceptedActivityLoad({ ...invalid, tss: 35 }, "bike", 250))
        .toEqual({ value: 35, known: true, reliable: true, source: "recorded" });
      expect(acceptedActivityLoad({ ...invalid, summary: { ...invalid.summary, tss: 40 } }, "bike", 250))
        .toEqual({ value: 40, known: true, reliable: true, source: "recorded" });
      expect(acceptedActivityLoad(invalid, "bike", 250))
        .toEqual({ value: 64, known: true, reliable: false, source: "power_estimate" });
    },
  );

  it("still excludes negligible rides with a final server load", () => {
    const negligible = { ...activity, summary: { ridingTimeMillis: 10_000, distance: 10 } };

    expect(acceptedActivityLoad(negligible, "bike", 250))
      .toEqual({ value: 0, known: true, reliable: true, source: "excluded" });
  });
});
