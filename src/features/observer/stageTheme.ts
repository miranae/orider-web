import type { CSSProperties } from "react";
import { DEFAULT_THEME } from "../../theme/themes";
import { COLOR_CSS_VARIABLES } from "../../theme/generated";

/** 영상 위 오버레이는 페이지 테마와 상관없이 어두운 팔레트를 쓴다(MediaViewer 와 같은 방식). */
const dark = DEFAULT_THEME.scheme.dark.colors;
export const STAGE_THEME = {
  ...Object.fromEntries(Object.entries(COLOR_CSS_VARIABLES).map(([key, name]) => [name, dark[key as keyof typeof dark]])),
  "--accent-text": dark.accent,
  "--control-accent-text": dark.accent,
  "--control-primary-fill": dark.accent,
  "--control-fill": dark.surfaceVariant,
} as CSSProperties;
