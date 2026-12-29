import { Navigate, useLocation } from "react-router-dom";
import { createContext, useContext, useEffect, useRef } from "react";

export const EmbeddedNavigationContext = createContext<((destination: string) => void) | null>(null);
export const useEmbeddedNavigation = () => useContext(EmbeddedNavigationContext);
export const useEmbeddedMode = () => useEmbeddedNavigation() !== null;

/** Shared redirects outside the coach area belong to the native host in an app session. */
export function EmbeddedOrRouterRedirect({ to }: { to: string }) {
  const navigateWithHost = useEmbeddedNavigation();
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!navigateWithHost || sent.current === to) return;
    sent.current = to;
    navigateWithHost(to);
  }, [navigateWithHost, to]);
  return navigateWithHost ? null : <Navigate replace to={to} />;
}

/** 앱 임베드에서 호스트가 `host.sessionAccepted.capabilities` 로 알린 기능. 임베드 밖·구버전 호스트는 빈 배열. */
export const EmbeddedHostCapabilitiesContext = createContext<readonly string[]>([]);
export const useEmbeddedHostCapabilities = () => useContext(EmbeddedHostCapabilitiesContext);

export const HOST_WEB_BACK_CAPABILITY = "host.webBack.v1";

/** 앱 헤더가 정한 종목. 호스트가 `host.sportHeader.v1` 을 알리지 않았으면 null(종목 토글을 그대로 둔다). */
export const EmbeddedHeaderSportContext = createContext<"bike" | "run" | "swim" | null>(null);
export const useEmbeddedHeaderSport = () => useContext(EmbeddedHeaderSportContext);

export function useHostWebBack(surface: "clubs" | "courses" | "event") {
  const { pathname } = useLocation();
  const capabilities = useEmbeddedHostCapabilities();
  return pathname.includes(`/embed/${surface}/`) && capabilities.includes(HOST_WEB_BACK_CAPABILITY);
}

/** Try returning to the preceding entry before a named back control uses its route fallback. */
export const EmbeddedPreviousPathContext = createContext<(to: string) => boolean>(() => false);
export const useEmbeddedBackTo = () => useContext(EmbeddedPreviousPathContext);
