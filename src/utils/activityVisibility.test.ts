import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import copy from "../../shared/contracts/activity-visibility-copy.v3.7.json";
import en from "../i18n/resources/en/common.json";
import ko from "../i18n/resources/ko/common.json";
import { activityVisibilityKeys, activityVisibilityOptions, isActivityVisibility } from "./activityVisibility";

describe("activity visibility display contract", () => {
  it("orders all four choices and omits followers from the three-choice picker", () => {
    expect(activityVisibilityOptions(true)).toEqual(["everyone", "followers", "friends", "private"]);
    expect(activityVisibilityOptions(false)).toEqual(["everyone", "friends", "private"]);
  });

  it.each(activityVisibilityOptions(true))("looks up the confirmed name and description keys for %s", value => {
    expect(isActivityVisibility(value)).toBe(true);
    expect(activityVisibilityKeys(value)).toEqual({
      name: `activityVisibility.options.${value}.name`,
      description: `activityVisibility.options.${value}.description`,
    });
  });

  it.each(["only_me", "constructor", null, undefined])("reports %s as unknown without assigning a description", value => {
    expect(isActivityVisibility(value)).toBe(false);
    expect(activityVisibilityKeys(value)).toEqual({ name: "activityVisibility.unknown", description: undefined });
  });

  it("matches the canonical app and web v3.7 copy and pins the file bytes for the app copy", () => {
    const bytes = readFileSync(new URL("../../shared/contracts/activity-visibility-copy.v3.7.json", import.meta.url));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("750184c22bbd57503527cee34376403cf61c12bbe1ccced8040796ef7f3985d4");
    expect(ko.activityVisibility).toEqual(copy.ko);
    expect(en.activityVisibility).toEqual(copy.en);
  });
});
