import { ORIDER_PLAY_STORE_URL } from "../../constants/appStoreLinks";

/** 광고 링크 slug. 정본은 앱 `OriderDeepLinkParser.INDOOR_COURSE_IDS`. */
export const INDOOR_COURSE_SLUGS = ["otgeori", "jamsil-yangsu", "namsan", "bukak", "haogogae", "velodrome"] as const;
export type IndoorCourseSlug = typeof INDOOR_COURSE_SLUGS[number];

export const indoorCourseSlug = (value: string | undefined): IndoorCourseSlug | undefined =>
  INDOOR_COURSE_SLUGS.find((slug) => slug === value);

export type Device = "android" | "ios" | "desktop";

export function detectDevice({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">): Device {
  // iPadOS 와 안드로이드 태블릿은 데스크톱 UA 로 올 수 있어 터치 지원으로 구분한다.
  if (/iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && maxTouchPoints > 1)) return "ios";
  if (/android/i.test(userAgent) || (/linux/i.test(userAgent) && maxTouchPoints > 1)) return "android";
  return "desktop";
}

/** Play 설치 주소. 코스를 알면 설치 referrer 에 코스와 형식을 확인한 utm 만 싣는다. */
export function indoorPlayStoreUrl(slug: IndoorCourseSlug | undefined, search: string): string {
  if (!slug) return ORIDER_PLAY_STORE_URL;
  const params = new URLSearchParams(search);
  let referrer = `indoor=${slug}`;
  for (const key of ["utm_source", "utm_medium", "utm_campaign"]) {
    const value = params.get(key);
    if (value && /^[A-Za-z0-9._-]{1,64}$/.test(value)) referrer += `&${key}=${value}`;
  }
  const url = new URL(ORIDER_PLAY_STORE_URL);
  url.searchParams.set("referrer", referrer);
  return url.href;
}

/** 앱 열기 주소. Android 는 앱이 없으면 Play 로 가는 intent 를 쓴다. */
export function indoorAppUrl(slug: IndoorCourseSlug, device: "android" | "ios", playUrl: string): string {
  if (device === "ios") return `orider://indoor/${slug}`;
  return `intent://indoor/${slug}#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=${encodeURIComponent(playUrl)};end`;
}
