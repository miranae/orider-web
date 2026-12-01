import { useCallback, useMemo, type Dispatch, type SetStateAction } from "react";
import type { RouteMapMedal } from "../../../components/RouteMap";
import { segmentMedalMark, segmentMedalRankText, segmentMedals, type SegmentMedalEffort } from "./segmentMedals";

export interface SegmentMedalLayer {
  medals: RouteMapMedal[];
  selectedMedalId: string | null;
  onMedalSelect: (id: string) => void;
}

/**
 * 활동 상세 지도의 구간 성과 메달 — 개인 기록 1~3위·KOM 을 구간이 시작하는 지점에 놓는다.
 * 메달을 누르면 그 구간을 지도에서 짚어 주고(구간 목록에 올렸을 때와 같은 강조), 같은 메달을 다시 누르면 푼다.
 * 공개 경로처럼 원본 표본 번호를 쓸 수 없는 지도에서는 `enabled` 를 꺼 메달을 만들지 않는다.
 */
export function useSegmentMapMedals<Effort extends SegmentMedalEffort>(
  enabled: boolean, efforts: readonly Effort[], latlng: unknown,
  highlighted: Effort | null, setHighlighted: Dispatch<SetStateAction<Effort | null>>, formatTime: (seconds: number) => string,
): SegmentMedalLayer {
  const selected = useMemo(() => enabled ? segmentMedals(efforts, latlng) : [], [enabled, efforts, latlng]);
  const medals = useMemo<RouteMapMedal[]>(() => selected.map(medal => ({
    id: medal.id, position: medal.position, mark: segmentMedalMark(medal),
    tone: medal.kind === "kom" ? "kom" : medal.rank === 1 ? "gold" : medal.rank === 2 ? "silver" : "bronze",
    label: [medal.effort.name, Number.isFinite(medal.effort.elapsedTime) && medal.effort.elapsedTime > 0 ? formatTime(medal.effort.elapsedTime) : null,
      segmentMedalRankText(medal)].filter(Boolean).join(" · "),
  })), [selected, formatTime]);
  const onMedalSelect = useCallback((id: string) => {
    const effort = selected.find(medal => medal.id === id)?.effort;
    if (effort) setHighlighted(previous => previous?.id === effort.id ? null : effort);
  }, [selected, setHighlighted]);
  return { medals, selectedMedalId: highlighted ? `medal-${highlighted.id}` : null, onMedalSelect };
}
