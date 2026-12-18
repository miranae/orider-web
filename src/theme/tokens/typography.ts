/**
 * 타이포그래피 토큰 — 웹 단일 진실원.
 *
 * 크기는 Apple HIG 텍스트 스타일(`HIG_TEXT_SIZE`)을 따른다 — 앱(KMP, Material 3)과는 이름(역할)만 정합하고
 * 크기는 다르다 (본문 웹 17 / 앱 14). 데이터 위계(data*)만 앱 비례를 유지.
 *
 * 패밀리:
 * - 본문: Apple 시스템 글꼴 우선 (운영체제 기본 대체 글꼴)
 * - 수치: SFMono-Regular / 시스템 monospace (tnum)
 */
export type FontWeight = 400 | 500 | 600 | 700;

export interface TypeToken {
  size: number;        // px
  weight: FontWeight;
  lineHeight?: number; // unitless
  letterSpacing?: string; // 'em' 단위, e.g. '-0.02em'
  mono?: boolean;      // 시스템 monospace 사용 여부
}

export interface TypographyTokens {
  // === 데이터 표시 (4단계 위계) — 앱 dataHero/Large/Medium/Small 정합 ===
  dataHero: TypeToken;    // 라이드 메인 수치 (속도 96)
  dataLarge: TypeToken;   // 48
  dataMedium: TypeToken;  // 32
  dataSmall: TypeToken;   // 20

  // === UI 텍스트 ===
  pageTitle: TypeToken;
  title: TypeToken;
  subtitle: TypeToken;
  bodyLarge: TypeToken;
  body: TypeToken;
  bodyMedium: TypeToken;
  bodySmall: TypeToken;
  caption: TypeToken;
  label: TypeToken;
  status: TypeToken;
  eyebrow: TypeToken;     // 웹 고유 — uppercase tracking label
}

/**
 * Apple HIG 텍스트 스타일 (iOS 기본 글자 크기 Large 기준, px = pt).
 * 웹 기본 타이포는 이 표에서만 크기를 가져온다 — 다른 곳에 숫자를 두지 말 것.
 * caption2(11) 는 모바일 접근성 하한(#401, 12px) 아래라 램프에서 쓰지 않는다.
 */
export const HIG_TEXT_SIZE = {
  caption2: 11,
  caption1: 12,
  footnote: 13,
  subheadline: 15,
  callout: 16,
  body: 17,
  title3: 20,
  title2: 22,
  title1: 28,
  largeTitle: 34,
} as const;

const H = HIG_TEXT_SIZE;

/**
 * 일반 크기 램프 — `--fs-*` CSS 변수와 `<Text size>` 의 원천.
 * 단계마다 HIG 스타일 하나에 대응해 단조 증가한다.
 * `design-tokens/orider.tokens.json` 의 정적 `--fs-*` (하이드레이션 전 기본값) 도 이 값과 같아야 한다.
 */
export const FONT_SIZE_RAMP = {
  '2xs': H.caption1,
  xs: H.footnote,
  sm: H.subheadline,
  base: H.callout,
  md: H.body,
  lg: H.title3,
  xl: H.title2,
  '2xl': H.title1,
  '3xl': H.largeTitle,
  '4xl': 40,
  '5xl': 48,
} as const;

export type FontSizeStep = keyof typeof FONT_SIZE_RAMP;

/**
 * 데스크톱 글자 크기 — 휴대폰·태블릿은 iOS 단계(`FONT_SIZE_RAMP`), 데스크톱은 구글 M3 단계.
 * 애플도 Mac 에서는 iOS 크기를 그대로 쓰지 않는다(본문 17→13, Mac Catalyst 77%). 웹에서 13 은 작아 M3(본문 16)를 따른다.
 * 데스크톱 = 1024px 이상 + 마우스. iPad 처럼 넓어도 터치면 iOS 단계(애플 iPad 본문 17pt).
 */
export const DESKTOP_TYPE_MEDIA = '(min-width: 64rem) and (hover: hover) and (pointer: fine)';
/** iOS 크기 → 데스크톱(M3) 크기. 표에 없는 크기(데이터 수치 등)는 바꾸지 않는다. 하한 12px(#401). */
export const DESKTOP_FONT_SIZE_MAP: Readonly<Record<number, number>> = {
  34: 28, // Large Title → Headline M
  28: 24, // Title 1 → Headline S
  22: 22, // Title 2 = Title L
  20: 18, // Title 3
  17: 16, // Body → Body L
  16: 15, // Callout
  15: 14, // Subheadline → Body M
  13: 12, // Footnote → Label M
  12: 12, // Caption 1 = Body S (하한)
};

export const DEFAULT_TYPOGRAPHY: TypographyTokens = {
  dataHero:   { size: 44, weight: 500, mono: true, letterSpacing: '-0.03em', lineHeight: 1 },
  dataLarge:  { size: 28, weight: 500, mono: true, letterSpacing: '-0.02em', lineHeight: 1 },
  dataMedium: { size: 18, weight: 500, mono: true, letterSpacing: '-0.01em', lineHeight: 1 },
  dataSmall:  { size: 14, weight: 500, mono: true, lineHeight: 1.2 },

  pageTitle:  { size: H.largeTitle,  weight: 700, lineHeight: 1.2, letterSpacing: '-0.01em' },
  title:      { size: H.title2,      weight: 700, lineHeight: 1.3 },
  subtitle:   { size: H.body,        weight: 600, lineHeight: 1.35, letterSpacing: '-0.01em' }, // Headline
  bodyLarge:  { size: H.body,        weight: 500, lineHeight: 1.5 },
  body:       { size: H.body,        weight: 400, lineHeight: 1.5 },
  bodyMedium: { size: H.body,        weight: 500, lineHeight: 1.5 },
  bodySmall:  { size: H.subheadline, weight: 400, lineHeight: 1.45 },
  caption:    { size: H.caption1,    weight: 400, lineHeight: 1.4 },
  label:      { size: H.footnote,    weight: 500, lineHeight: 1.3, letterSpacing: '0' },
  status:     { size: H.footnote,    weight: 500, lineHeight: 1.3, letterSpacing: '0' },
  eyebrow:    { size: H.footnote,    weight: 400, letterSpacing: '0' }, // HIG 섹션 라벨 — 고정폭·자간·대문자 없음
};

/**
 * HIG 전환 이전 크기 — 앱 WebView 임베드 화면(`/:lang/embed/*`)만 아직 이 값을 쓴다.
 * Provider `typeScale="legacy"` 가 주입한다. 임베드에도 HIG 를 적용할 때 이 두 상수,
 * Provider 분기, components.css 의 `data-type-scale="legacy"` 규칙을 함께 지운다.
 */
export const LEGACY_FONT_SIZE_RAMP: Record<FontSizeStep, number> = {
  '2xs': 12, xs: 12, sm: 12, base: 15, md: 15, lg: 17,
  xl: 22, '2xl': 28, '3xl': 32, '4xl': 36, '5xl': 48,
};

type UiTypographyKey = Exclude<keyof TypographyTokens, 'dataHero' | 'dataLarge' | 'dataMedium' | 'dataSmall'>;

export const LEGACY_UI_TYPOGRAPHY: Pick<TypographyTokens, UiTypographyKey> = {
  pageTitle:  { size: 32, weight: 700, lineHeight: 1.15 },
  title:      { size: 20, weight: 700, lineHeight: 1.3 },
  subtitle:   { size: 17, weight: 600, lineHeight: 1.4, letterSpacing: '-0.01em' },
  bodyLarge:  { size: 17, weight: 400, lineHeight: 1.5 },
  body:       { size: 15, weight: 400, lineHeight: 1.5 },
  bodyMedium: { size: 15, weight: 500, lineHeight: 1.5 },
  bodySmall:  { size: 13, weight: 400, lineHeight: 1.5 },
  caption:    { size: 12, weight: 400, lineHeight: 1.4 },
  label:      { size: 13, weight: 500, lineHeight: 1.3, letterSpacing: '0' },
  status:     { size: 13, weight: 500, lineHeight: 1.3, letterSpacing: '0' },
  eyebrow:    { size: 12, weight: 500, mono: true, letterSpacing: '0.14em' },
};

/** 앱 패리티 — 모바일 컴퓨터 화면 가독성용 큰 데이터 위계. */
export const APP_PARITY_TYPOGRAPHY: TypographyTokens = {
  ...DEFAULT_TYPOGRAPHY,
  dataHero:   { size: 96, weight: 700, mono: true, letterSpacing: '-0.02em', lineHeight: 1 },
  dataLarge:  { size: 48, weight: 600, mono: true, letterSpacing: '-0.01em', lineHeight: 1 },
  dataMedium: { size: 32, weight: 500, mono: true, lineHeight: 1 },
  dataSmall:  { size: 20, weight: 500, mono: true, lineHeight: 1.1 },
};
