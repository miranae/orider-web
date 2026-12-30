import type { HeaderSport } from "./sportHeader";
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

/** 앱에서 진입한 종목을 기본으로 쓰고, 직접 고른 조회 종목은 코치가 열려 있는 동안 유지한다. */
export const EmbeddedCoachSportContext = createContext<{
  sport: HeaderSport;
  integrated: boolean;
  select: (sport: HeaderSport | "tri") => void;
} | null>(null);
export const useEmbeddedCoachSport = () => useContext(EmbeddedCoachSportContext);

export function useHostWebBack(surface: "clubs" | "courses" | "event") {
  const { pathname } = useLocation();
  const capabilities = useEmbeddedHostCapabilities();
  return pathname.includes(`/embed/${surface}/`) && capabilities.includes(HOST_WEB_BACK_CAPABILITY);
}

/** Try returning to the preceding entry before a named back control uses its route fallback. */
export const EmbeddedPreviousPathContext = createContext<(to: string) => boolean>(() => false);
export const useEmbeddedBackTo = () => useContext(EmbeddedPreviousPathContext);
