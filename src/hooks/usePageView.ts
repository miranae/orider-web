import { useEffect } from "react";
import type { Location } from "react-router-dom";
import i18n from "../i18n";
import { track } from "../services/analytics";
import { pageTitleLanguageToLoad, resolvePageTitle } from "../utils/pageTitle";

/** 화면 이동마다 탭 제목을 정하고, 같은 제목으로 page_view 를 한 번 보낸다. */
export function usePageView(location: Location): void {
  useEffect(() => {
    let current = true;
    const { pathname } = location;
    const send = () => {
      const title = resolvePageTitle(pathname);
      // 번역을 받는 사이 다른 화면으로 갔으면 탭 제목은 건드리지 않는다.
      if (current) document.title = title;
      track("page_view", { page_path: pathname, page_title: title });
    };
    const lang = pageTitleLanguageToLoad(pathname);
    if (lang) void i18n.loadLanguages(lang).then(send, send);
    else send();
    return () => { current = false; };
  }, [location]);
}
