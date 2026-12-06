import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useTheme, type ResolvedTheme } from '../contexts/ThemeContext';
import type { OriderTheme, OriderThemeVariant } from './OriderTheme';
import { DEFAULT_THEME, THEMES, type ThemeId } from './themes';
import { CHART_CSS_VARIABLES, COLOR_CSS_VARIABLES, DIMENSION_CSS_VARIABLES } from './generated';
import { DESKTOP_FONT_SIZE_MAP, DESKTOP_TYPE_MEDIA, FONT_SIZE_RAMP, LEGACY_FONT_SIZE_RAMP, LEGACY_UI_TYPOGRAPHY } from './tokens/typography';

/**
 * 디자인 시스템 Provider — 앱(Compose `LocalOriderTheme`) 패턴의 웹 포팅.
 *
 * 책임:
 * 1. 사용자 선택 테마 id 보관 (`localStorage("orider.designTheme")`)
 * 2. `ThemeContext` 의 `resolvedTheme` (light/dark) 와 결합해 variant 선택
 * 3. 선택된 variant 의 색·치수·타이포 토큰을 `<html>` inline CSS 변수로 주입
 *    → `index.css` 의 기본 토큰을 cascade 로 오버라이드
 * 4. JS 컴포넌트(차트 등) 에서 토큰을 직접 읽을 수 있도록 `useOriderTheme()` 제공
 */

const STORAGE_KEY = 'orider.designTheme';

interface OriderThemeContextValue {
  /** 현재 적용된 테마 (id, label, tokens 포함). */
  theme: OriderTheme;
  /** 현재 light/dark variant — 색·차트 토큰. */
  variant: OriderThemeVariant;
  /** 등록된 모든 테마. 설정 UI 에서 옵션 노출용. */
  availableThemes: OriderTheme[];
  /** 테마 교체. id 가 등록되지 않은 경우 무시. */
  setThemeId: (id: ThemeId) => void;
}

const OriderThemeContext = createContext<OriderThemeContextValue | null>(null);

function readStoredId(): ThemeId {
  if (typeof window === 'undefined') return DEFAULT_THEME.id;
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v && THEMES[v]) return v;
  } catch {}
  return DEFAULT_THEME.id;
}

/** kebab-case 변환 (typography key `dataHero` → `data-hero`). */
function toKebab(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

/**
 * 토큰을 `<html>` inline style 로 주입.
 *
 * 매핑:
 * - colors      → `--bg-0`, `--ink-0` 등 (기존 index.css 변수와 1:1)
 * - chartColors → `--chart-{key}`, `--grid-soft/--grid-axis` (기존 호환)
 * - dimens      → `--space-*`, `--r-*` (기존 호환) + `--dim-*` (확장)
 * - typography  → `--fs-data-hero`, `--fw-*` 등 `--ft-{kebab}-{prop}`
 */
/**
 * 글자 크기 단계. `hig` 가 웹 기본, `legacy` 는 HIG 전환 전 크기로 앱 WebView 임베드만 쓴다.
 * `<html data-type-scale>` 로도 노출해 포털(모달·툴팁)까지 같은 단계를 받는다.
 */
export type TypeScale = 'hig' | 'legacy';

function applyToRoot(theme: OriderTheme, variant: OriderThemeVariant, typeScale: TypeScale = 'hig') {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;

  // --- Colors → index.css 변수 호환 매핑 ---
  const c = variant.colors;
  for (const [key, cssVariable] of Object.entries(COLOR_CSS_VARIABLES)) {
    style.setProperty(cssVariable, c[key as keyof typeof c]);
  }
  style.setProperty('--lime', c.accent);
  // --accent: 컴포넌트 CSS (.ds-btn--primary 등) 가 직접 var(--accent) 를 참조해 왔으나
  // 옛 provider 는 --lime 만 노출해 폴백 fail → 라이트 테마에서 primary 버튼 배경 투명.
  // --accent + --accent-dark 둘 다 명시적으로 노출해 컴포넌트 CSS 가 의도대로 동작.
  // 확장: 의미 토큰 직접 노출 (기존 var(--lime) 사용처 점진 마이그레이션용)
  style.setProperty('--color-accent', c.accent);

  // --- Chart colors ---
  const ch = variant.chartColors;
  for (const [key, cssVariable] of Object.entries(CHART_CSS_VARIABLES)) {
    style.setProperty(cssVariable, ch[key as keyof typeof ch]);
  }

  // --- Dimens → index.css `--space-*`, `--r-*` 호환 + 확장 ---
  const d = theme.dimens;
  for (const [key, cssVariable] of Object.entries(DIMENSION_CSS_VARIABLES)) {
    style.setProperty(cssVariable, `${d[key as keyof typeof d]}px`);
  }
  style.setProperty('--space-0', `0`);
  style.setProperty('--space-0-5', `2px`);
  style.setProperty('--space-1-5', `6px`);
  style.setProperty('--space-5', `20px`);
  style.setProperty('--space-8', `48px`);

  // --- Typography — 데이터 위계만 CSS 변수로 (UI 텍스트는 컴포넌트에서 직접 사용) ---
  const t = typeScale === 'legacy' ? { ...theme.typography, ...LEGACY_UI_TYPOGRAPHY } : theme.typography;
  style.setProperty('--fs-data-hero', `${t.dataHero.size}px`);
  style.setProperty('--fs-data-large', `${t.dataLarge.size}px`);
  style.setProperty('--fs-data-medium', `${t.dataMedium.size}px`);
  style.setProperty('--fs-data-small', `${t.dataSmall.size}px`);
  // 일반 ramp — HIG 텍스트 스타일 단계 (`FONT_SIZE_RAMP`). 최소 12px — 모바일 접근성 하한 (#401).
  for (const [step, size] of Object.entries(typeScale === 'legacy' ? LEGACY_FONT_SIZE_RAMP : FONT_SIZE_RAMP)) {
    style.setProperty(`--fs-${step}`, `${size}px`);
  }

  // 모든 typography 키 — `--ft-{kebab}-{size|weight}` 로도 노출
  (Object.keys(t) as Array<keyof typeof t>).forEach((key) => {
    const tk = t[key];
    const k = toKebab(key as string);
    style.setProperty(`--ft-${k}-size`, `${tk.size}px`);
    style.setProperty(`--ft-${k}-weight`, String(tk.weight));
    if (tk.lineHeight) style.setProperty(`--ft-${k}-line-height`, String(tk.lineHeight));
    if (tk.letterSpacing) style.setProperty(`--ft-${k}-letter-spacing`, tk.letterSpacing);
  });

  applyDesktopTypeScale(typeScale === 'hig' ? [
    ...Object.entries(FONT_SIZE_RAMP).map(([step, size]) => [`--fs-${step}`, size] as const),
    ...(Object.keys(t) as Array<keyof typeof t>).filter((key) => !String(key).startsWith('data')).map((key) => [`--ft-${toKebab(key as string)}-size`, t[key].size] as const),
  ] : []);

  // 테마 식별자 — CSS 에서 attr 셀렉터 활용 가능
  document.documentElement.setAttribute('data-design-theme', theme.id);
  document.documentElement.setAttribute('data-type-scale', typeScale);
}

const DESKTOP_TYPE_STYLE_ID = 'orider-desktop-type-scale';

/**
 * 데스크톱 모드 글자 크기를 미디어 쿼리 스타일로 덧씌운다. 휴대폰 값은 위에서 인라인으로 넣었으니
 * 화면 폭·입력 방식이 바뀌면 CSS 가 즉시 고른다(자바스크립트 감시·깜빡임 없음).
 * 인라인 스타일이 일반 규칙보다 우선이라 데스크톱 값에만 !important 를 쓴다.
 */
function applyDesktopTypeScale(vars: ReadonlyArray<readonly [string, number]>) {
  let el = document.getElementById(DESKTOP_TYPE_STYLE_ID);
  const decls = vars.filter(([, size]) => DESKTOP_FONT_SIZE_MAP[size] !== undefined && DESKTOP_FONT_SIZE_MAP[size] !== size)
    .map(([name, size]) => `${name}:${DESKTOP_FONT_SIZE_MAP[size]}px !important;`);
  if (!decls.length) { el?.remove(); return; }
  if (!el) { el = document.createElement('style'); el.id = DESKTOP_TYPE_STYLE_ID; document.head.appendChild(el); }
  el.textContent = `@media ${DESKTOP_TYPE_MEDIA}{:root{${decls.join('')}}}`;
}

export function OriderThemeProvider({ children, typeScale = 'hig' }: { children: ReactNode; typeScale?: TypeScale }) {
  const { resolvedTheme } = useTheme();
  const [themeId, setThemeIdState] = useState<ThemeId>(() => readStoredId());

  const theme = THEMES[themeId] ?? DEFAULT_THEME;
  const variant: OriderThemeVariant =
    resolvedTheme === 'dark' ? theme.scheme.dark : theme.scheme.light;

  // 첫 페인트 전에 주입 — 임베드가 HIG 정적 기본값으로 한 번 그려졌다 줄어드는 깜빡임 방지
  useLayoutEffect(() => {
    applyToRoot(theme, variant, typeScale);
  }, [theme, variant, typeScale]);

  const setThemeId = useCallback((next: ThemeId) => {
    if (!THEMES[next]) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {}
    setThemeIdState(next);
  }, []);

  const value = useMemo<OriderThemeContextValue>(
    () => ({
      theme,
      variant,
      availableThemes: Object.values(THEMES),
      setThemeId,
    }),
    [theme, variant, setThemeId],
  );

  return <OriderThemeContext.Provider value={value}>{children}</OriderThemeContext.Provider>;
}

export function useOriderTheme(): OriderThemeContextValue {
  const ctx = useContext(OriderThemeContext);
  if (!ctx) throw new Error('useOriderTheme must be used within OriderThemeProvider');
  return ctx;
}

/** 비-React 환경 (Chart.js plugin 등) 용 — variant 만 직접 조회. */
export function readVariantFromDom(): {
  background: string;
  textPrimary: string;
  gridSoft: string;
  gridAxis: string;
} | null {
  if (typeof document === 'undefined') return null;
  const cs = getComputedStyle(document.documentElement);
  return {
    background: cs.getPropertyValue('--bg-0').trim(),
    textPrimary: cs.getPropertyValue('--ink-0').trim(),
    gridSoft: cs.getPropertyValue('--grid-soft').trim(),
    gridAxis: cs.getPropertyValue('--grid-axis').trim(),
  };
}

/** 테스트/스토리북에서 특정 테마+variant 강제 적용 시 사용. */
export function _testApplyTheme(theme: OriderTheme, resolved: ResolvedTheme, typeScale: TypeScale = 'hig') {
  applyToRoot(theme, resolved === 'dark' ? theme.scheme.dark : theme.scheme.light, typeScale);
}
