import i18n from "i18next";
import { within } from "@testing-library/react";
import { expect } from "vitest";
import copy from "../../../shared/contracts/activity-visibility-copy.v3.7.json";
import enCommon from "../../i18n/resources/en/common.json";

type Locale = keyof typeof copy;

export async function setVisibilityTestLocale(locale: Locale) {
  i18n.addResourceBundle("en", "common", enCommon, true, true);
  await i18n.changeLanguage(locale);
}

export function expectVisibilityChoices(container: HTMLElement, locale: Locale, includeFollowers: boolean) {
  const ordered = includeFollowers ? ["everyone", "followers", "friends", "private"] as const : ["everyone", "friends", "private"] as const;
  const radios = within(container).getAllByRole("radio");
  expect(radios).toHaveLength(ordered.length);
  ordered.forEach((value, index) => {
    const { name, description } = copy[locale].options[value];
    expect(radios[index]).toHaveAccessibleName(name);
    expect(radios[index]).toHaveAccessibleDescription(description);
  });
}
