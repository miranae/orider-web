import i18n from "../i18n";
import { SUPPORTED_LANGS } from "../i18n/detector";
import { DEFAULT_PAGE_TITLE, pageTitleBrand, resolvePageTitle } from "./pageTitle";

const TITLED = [
  "terms", "strava-terms", "privacy", "account-deletion", "policies/ai-coach", "policies/community",
  "partnership", "partnership/build", "partnership/collaborate", "partnership/investment",
];

describe("resolvePageTitle", () => {
  // 테스트 환경은 한국어만 초기화한다 — 등록하지 않으면 모든 언어가 한국어로 대체된다.
  beforeAll(async () => {
    for (const lang of SUPPORTED_LANGS) {
      const { default: common } = await import(`../i18n/resources/${lang}/common.json`);
      i18n.addResourceBundle(lang, "common", common, true, true);
    }
  });

  it.each([...SUPPORTED_LANGS])("gives every policy and partnership screen its own %s title", (lang) => {
    const titles = TITLED.map((path) => resolvePageTitle(`/${lang}/${path}`));
    for (const title of titles) {
      expect(title.endsWith(` · ${pageTitleBrand(lang)}`)).toBe(true);
      expect(title.match(/오라이더|O-Rider/g)).toHaveLength(1);
      expect(title).not.toMatch(/pageTitle\.|partnership\./);
    }
    expect(new Set(titles).size).toBe(TITLED.length);
  });

  it("shows the brand once, in the language of the screen", () => {
    expect(resolvePageTitle("/ko/terms")).toBe("서비스 이용약관 · 오라이더");
    expect(resolvePageTitle("/en/terms")).toBe("Terms of Service · O-Rider");
  });

  it.each(["/ko/activity/abc", "/ko/club/abc", "/ko/course/abc", "/ko", "/ko/unknown", "/terms"])(
    "keeps the default title for %s",
    (path) => {
      expect(resolvePageTitle(path)).toBe(DEFAULT_PAGE_TITLE);
    },
  );
});
