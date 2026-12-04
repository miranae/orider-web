import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isDetailRoute, PRIMARY_HUBS, type HubKey } from "../../config/navHubs";
import { stripLangPrefix } from "../../i18n/detector";
import { HUB_RETURN_STATE, hubReturnTarget } from "../../services/hubReturn";
import { ICON_SIZE } from "../../theme/tokens/icon";
import "./MobileTabBar.css";

const mobileTabFocusClass = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--lime)]";

// 모바일 5탭 = 5개 기본 허브. 데스크톱 nav 와 동일한 단일 진실원(config/navHubs.ts)을
// 공유해 cross-device 일관성 보장. active 는 허브 매칭(서브 경로 포함)으로 판정 — 예: /plan·/log
// 진입 시에도 "코치" 탭이 활성.
export default function MobileTabBar({
  active,
}: {
  active: HubKey | null;
}) {
  const { t } = useTranslation("common");
  const { lang } = useParams();
  const fromDetail = isDetailRoute(stripLangPrefix(useLocation().pathname));
  const localized = (to: string) => `/${lang ?? 'ko'}${to === '/' ? '' : to}`;

  return (
    <div
      className="mobile-tab-bar lg:hidden shrink-0 z-50"
      style={{
        background: "var(--bg-1)",
        borderTop: "1px solid var(--line-soft)",
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
      }}
    >
      <nav data-testid="X1-1" className="mobile-tab-bar-nav" aria-label={t("nav.mainNavAria")}>
        {PRIMARY_HUBS.map(({ key, to, icon: Icon, labelKey }) => {
          const label = t(labelKey);
          const isActive = active === key;
          const returning = !isActive || fromDetail;
          return (
            <Link
              key={key}
              to={localized(returning ? hubReturnTarget(key, to) : to)}
              state={returning ? HUB_RETURN_STATE : undefined}
              aria-current={isActive ? "page" : undefined}
              className={`mobile-tab-bar-item ${mobileTabFocusClass}`}
            >
              <span className="relative">
                <Icon size={ICON_SIZE.lg} strokeWidth={isActive ? 2.2 : 1.7} />
              </span>
              <span className="mobile-tab-bar-label">
                {label}
              </span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
