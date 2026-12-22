import { SUPPORTED_LANGS } from "../i18n/detector";
import { DEFAULT_PAGE_TITLE, resolvePageTitle } from "./pageTitle";

const TITLED = [
  "terms", "strava-terms", "privacy", "account-deletion", "policies/ai-coach", "policies/community",
  "partnership", "partnership/build", "partnership/collaborate", "partnership/investment",
];

describe("resolvePageTitle", () => {
  it.each([...SUPPORTED_LANGS])("gives every policy and partnership screen its own %s title", (lang) => {
    const titles = TITLED.map((path) => resolvePageTitle(`/${lang}/${path}`));
    for (const title of titles) {
      expect(title.endsWith(` · ${DEFAULT_PAGE_TITLE}`)).toBe(true);
      expect(title).not.toMatch(/pageTitle\.|partnership\./);
    }
    expect(new Set(titles).size).toBe(TITLED.length);
  });

  it.each(["/ko/activity/abc", "/ko/club/abc", "/ko/course/abc", "/ko", "/ko/unknown", "/terms"])(
    "keeps the default title for %s",
    (path) => {
      expect(resolvePageTitle(path)).toBe(DEFAULT_PAGE_TITLE);
    },
  );
});
