import { detectLangFromPath } from "../../i18n/detector";

/** 앱 밖으로 내보내는 주소. 호스트 승인이 필요한 임베드 경로와 쿼리·해시(일회용 로그인 코드)를 넣지 않는다. */
export function publicPageUrl(currentUrl: string, path: string): string {
  const current = new URL(currentUrl);
  return `${current.origin}/${detectLangFromPath(current.pathname) ?? "ko"}${path}`;
}
