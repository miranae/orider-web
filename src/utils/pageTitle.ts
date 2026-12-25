import i18n from "../i18n";
import { detectLangFromPath, stripLangPrefix } from "../i18n/detector";

export const DEFAULT_PAGE_TITLE = "오라이더 O-Rider";

/** 화면 제목 뒤에 붙는 브랜드. 화면 제목에는 브랜드를 넣지 않는다. */
export function pageTitleBrand(lang: string): string {
  return lang === "ko" ? "오라이더" : "O-Rider";
}

/**
 * 고유 제목을 갖는 화면. 경로만 보고 정한다 — 활동·클럽 이름 같은 데이터는 받지 않으므로
 * 비공개 이름이 탭 제목을 거쳐 사용 통계(page_title)로 나가지 않는다.
 */
const TITLE_KEYS: Record<string, string> = {
  "/terms": "pageTitle.terms",
  "/strava-terms": "pageTitle.stravaTerms",
  "/privacy": "pageTitle.privacy",
  "/account-deletion": "pageTitle.accountDeletion",
  "/policies/ai-coach": "pageTitle.aiCoachPolicy",
  "/policies/community": "pageTitle.communityGuidelines",
  "/partnership": "pageTitle.partnership",
  "/partnership/build": "partnership.build.title",
  "/partnership/collaborate": "partnership.collaborate.title",
  "/partnership/investment": "partnership.investment.title",
};

function titleKey(pathname: string): string | undefined {
  return TITLE_KEYS[stripLangPrefix(pathname).replace(/(.)\/+$/, "$1")];
}

/** 제목 번역이 아직 없어 먼저 받아야 하는 언어. 필요 없으면 null. */
export function pageTitleLanguageToLoad(pathname: string): string | null {
  const lang = detectLangFromPath(pathname);
  return lang && titleKey(pathname) && !i18n.hasResourceBundle(lang, "common") ? lang : null;
}

export function resolvePageTitle(pathname: string): string {
  const lang = detectLangFromPath(pathname);
  const key = titleKey(pathname);
  if (!lang || !key || !i18n.exists(key, { lng: lang, ns: "common" })) return DEFAULT_PAGE_TITLE;
  return `${i18n.getFixedT(lang, "common")(key)} · ${pageTitleBrand(lang)}`;
}
