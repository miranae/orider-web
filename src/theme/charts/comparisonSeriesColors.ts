import tokens from '../../../design-tokens/orider.tokens.json';

export type ComparisonSeriesMode = 'light' | 'dark';
const palette = (variables: Readonly<Record<string, string>>) => Object.freeze(Array.from({ length: 8 }, (_, index) => variables[`--chart-series-${index + 1}`]!));
const palettes = Object.freeze({ light: palette(tokens.themeCssVariables.light), dark: palette(tokens.themeCssVariables.dark) });

/** 정렬된 기록 index를 지도·범례·표·차트에서 같은 색으로 연결한다. */
export function getComparisonSeriesColors(mode: ComparisonSeriesMode): readonly string[] { return palettes[mode]; }
export function getComparisonSeriesColor(index: number, mode: ComparisonSeriesMode): string {
  const colors = palettes[mode];
  return colors[((index % colors.length) + colors.length) % colors.length]!;
}

/**
 * 사람(참가자)마다 붙이는 소프트 비비드 12색. 이웃한 번호끼리 색상환에서 멀리 떨어지게 배치해
 * 두세 명만 있어도 확실히 다른 색이 붙는다. 지도(MapLibre)가 읽을 수 있게 hex 로 둔다.
 */
const personPalette = (variables: Readonly<Record<string, string>>) => Object.freeze(Array.from({ length: 12 }, (_, index) => variables[`--person-series-${index + 1}`]!));
const personPalettes = Object.freeze({ light: personPalette(tokens.themeCssVariables.light), dark: personPalette(tokens.themeCssVariables.dark) });
export function getPersonSeriesColors(mode: ComparisonSeriesMode): readonly string[] { return personPalettes[mode]; }
