import { useEffect } from "react";
import type { Location } from "react-router-dom";
import i18n from "../i18n";
import { track } from "../services/analytics";
import { logClientError } from "../services/errorLogger";
import { pageTitleLanguageToLoad, resolvePageTitle } from "../utils/pageTitle";

/** 화면 이동마다 탭 제목을 정하고, 같은 제목으로 page_view 를 한 번 보낸다. */
export function usePageView(location: Location): void {
  useEffect(() => {
    let current = true;
    const { pathname } = location;
    const send = () => {
      // 번역을 받는 사이 다른 화면으로 갔으면 탭 제목도 page_view 도 남기지 않는다 —
      // 늦게 보내면 방문 순서가 뒤바뀌고 새 화면의 URL·계정에 섞인다.
      if (!current) return;
      const title = resolvePageTitle(pathname);
      document.title = title;
      track("page_view", { page_path: pathname, page_title: title });
    };
    const lang = pageTitleLanguageToLoad(pathname);
    if (lang) {
      void i18n.loadLanguages(lang).then(send, (error: unknown) => {
        logClientError("usePageView.loadLanguages", error, { lang, pathname });
        send();
      });
    } else send();
    return () => { current = false; };
  }, [location]);
}
