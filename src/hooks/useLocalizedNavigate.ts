import { useCallback, useRef } from 'react';
import { useEmbeddedNavigation } from '../embedded/EmbeddedNavigationContext';
import { embeddedInternalDestination, embeddedNativeMeetingDestination } from '../embedded/hubNavigation';
import { useNavigate, useParams, useLocation, type NavigateOptions } from 'react-router-dom';
import { isDetailRoute, resolveDetailHub } from "../config/navHubs";
import { detectLangFromPath, stripLangPrefix, SUPPORTED_LANGS } from '../i18n/detector';

const langSet = new Set<string>([...SUPPORTED_LANGS]);

function isAbsolute(url: string) {
  return /^[a-z]+:\/\//i.test(url) || url.startsWith('//') || url.startsWith('mailto:') || url.startsWith('tel:');
}

function hasLangPrefix(path: string) {
  const seg = path.split(/[/?#]/, 2)[1];
  return seg !== undefined && langSet.has(seg);
}

export function useLocalizedPath(to: string): string {
  const { lang } = useParams();
  const location = useLocation();
  const embedded = embeddedInternalDestination(location.pathname, to, location.search);
  if (embedded) return embedded;
  if (isAbsolute(to)) return to;
  const norm = to.startsWith('/') ? to : '/' + to;
  if (hasLangPrefix(norm)) return norm;
  // 언어 라우트(:lang) 밖에서 그려지는 링크(전역 알림 등)는 params 에 lang 이 없다 — 현재 주소의 언어를 따른다.
  return `/${lang ?? detectLangFromPath(location.pathname) ?? 'ko'}${norm}`;
}

export function useLocalizedNavigate() {
  const navigate = useNavigate();
  const location = useLocation();
  const { lang } = useParams();
  const hostNavigate = useEmbeddedNavigation();
  const current = useRef({ navigate, location, lang, hostNavigate });
  current.current = { navigate, location, lang, hostNavigate };
  return useCallback(
    (to: string | number, opts?: NavigateOptions) => {
      const { navigate, location, lang, hostNavigate } = current.current;
      if (typeof to === 'number') {
        navigate(to);
        return;
      }
      if (isAbsolute(to)) {
        if (hostNavigate) { hostNavigate(to); return; }
        window.location.href = to;
        return;
      }
      const embedded = embeddedInternalDestination(location.pathname, to, location.search);
      if (embedded) { navigate(embedded, opts); return; }
      const norm = to.startsWith('/') ? to : '/' + to;
      const nativeMeeting = hostNavigate && embeddedNativeMeetingDestination(location.pathname, norm);
      if (hostNavigate && nativeMeeting) { hostNavigate(nativeMeeting); return; }
      const target = hasLangPrefix(norm) ? norm : `/${lang ?? 'ko'}${norm}`;
      if (hostNavigate && target.split(/[?#]/)[0] !== location.pathname) { hostNavigate(target); return; }
      const hub = resolveDetailHub(stripLangPrefix(location.pathname), location.state);
      const inferState = isDetailRoute(stripLangPrefix(norm.split(/[?#]/)[0]!));
      const state = inferState && (opts?.state === undefined || (opts.state !== null && typeof opts.state === "object"))
        ? { fromHub: hub === "settings" ? "home" : hub, ...opts?.state }
        : opts?.state;
      navigate(target, inferState ? { ...opts, state } : opts);
    },
    []
  );
}
