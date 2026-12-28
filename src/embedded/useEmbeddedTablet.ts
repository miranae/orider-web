import { useMediaQuery } from "../hooks/useMobile";
import { useEmbeddedMode } from "./EmbeddedNavigationContext";

/** 태블릿 세로 폭을 포함하되 가로로 돌린 휴대폰과 좁은 분할 창에는 기존 배치를 유지한다. */
export function useEmbeddedTablet(): boolean {
  const embedded = useEmbeddedMode();
  const wide = useMediaQuery("(min-width: 44rem) and (min-height: 32rem)");
  return embedded && wide;
}
