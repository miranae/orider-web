import { useLayoutEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { isSportUiEnabled } from "../config/sportFeatures";
import { embeddedCoachPage } from "./coachNavigation";

/**
 * 앱 헤더가 첫 조회 종목을 정한다(orider-g1-app#5341).
 * 협상: 웹은 `bootstrap.ready.capabilities` 에 넣고, 앱은 헤더 아래에 여는 화면에서만
 * `host.sessionAccepted.capabilities` 로 되돌린다.
 */
export const HOST_SPORT_HEADER_CAPABILITY = "host.sportHeader.v1";

export type HeaderSport = "bike" | "run" | "swim";

/** 앱이 화면을 연 `sport=`. 없거나 모르는 값이면 자전거(화면 기본값과 같다). */
export function headerSportFromSearch(search: string): HeaderSport {
  const sport = new URLSearchParams(search).get("sport");
  return (sport === "run" || sport === "swim") && isSportUiEnabled(sport) ? sport : "bike";
}

/** 앱의 종목 전환은 호스트를 다시 연다. 통합과 기록 필터는 마지막 단일 종목을 바꾸지 않는다. */
export function useCoachSportSelection(enabled: boolean, owner: string | null) {
  const { search } = useLocation();
  const [initial] = useState(() => {
    const params = new URLSearchParams(search);
    const page = params.get("page");
    return {
      sport: headerSportFromSearch(search),
      integrated: params.get("sport") === "tri" && (!page || page === "condition"),
    };
  });
  const [selection, setSelection] = useState({ owner, ...initial });
  if (selection.owner !== owner) {
    setSelection({ owner, ...initial });
  }
  return useMemo(() => enabled ? {
    sport: selection.sport,
    integrated: selection.integrated,
    select: (next: HeaderSport | "tri") => {
      // 꺼진 종목을 담으면 계획 화면의 주소 교체와 종목 되돌리기가 끝없이 반복된다.
      if (!isSportUiEnabled(next)) return;
      setSelection({
        owner: selection.owner,
        sport: next === "tri" ? selection.sport : next,
        integrated: next === "tri",
      });
    },
  } : null, [enabled, selection]);
}

/**
 * 링크가 코치에서 직접 선택한 종목을 덮어쓰지 않게 한다.
 * 활동 기록(`page=records`)의 종목은 목록 필터라 두고, 통합은 컨디션 화면에서만 남긴다.
 */
export function headerSportSearch(search: string, surface: "fitness" | "plan", header: HeaderSport, integrated?: boolean): string {
  const params = new URLSearchParams(search);
  const page = params.get("page");
  const sport = params.get("sport");
  if (page === "records") return search;
  // 호스트가 고른 표면이 아니라 실제로 그려지는 화면으로 판단한다(계획 표면에서도 컨디션 탭을 연다).
  const shown = embeddedCoachPage(page) ?? (surface === "fitness" ? "condition" : "plan");
  const target = shown === "condition" && (integrated ?? (sport === "tri")) ? "tri" : header;
  if (sport === target || (sport === null && target === "bike")) return search;
  params.set("sport", target);
  return `?${params}`;
}

/** 지금 주소의 종목이 코치 선택과 어긋나면 그리기 전에 되돌린다. */
export function useHeaderSportGuard(header: HeaderSport | null, surface: string | null, integrated?: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  useLayoutEffect(() => {
    if (!header || (surface !== "fitness" && surface !== "plan")) return;
    const search = headerSportSearch(location.search, surface, header, integrated);
    if (search !== location.search) navigate({ search, hash: location.hash }, { replace: true, state: location.state });
  }, [header, surface, location, navigate, integrated]);
}
