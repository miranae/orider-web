import { useCallback, useMemo } from "react";
import type { RouteMapMedal } from "../../../components/RouteMap";
import { readSegmentMapPlacements, segmentMedalMark, segmentMedalRankText, segmentMedalTone, segmentMedals, type SegmentMedalEffort } from "./segmentMedals";

export interface SegmentMedalLayer {
  medals: RouteMapMedal[];
  selectedMedalId: string | null;
  onMedalSelect: (id: string) => void;
}

/**
 * 활동 상세 지도의 구간 성과 메달 — 개인 기록 1~3위·KOM 을 구간이 시작하는 지점에 놓는다.
 * 메달을 누르면 그 구간을 지도에서 짚어 주고(구간 목록에 올렸을 때와 같은 강조), 같은 메달을 다시 누르면 푼다.
 * 방문자는 서버가 활동 열람 권한을 확인해 제공한 구간 시작점만 사용한다.
 */
export function useSegmentMapMedals<Effort extends SegmentMedalEffort>(
  enabled: boolean, efforts: readonly Effort[], latlng: unknown,
  highlighted: Effort | null, onSelect: (effort: Effort) => void, formatTime: (seconds: number) => string,
  placements?: unknown,
): SegmentMedalLayer {
  const selected = useMemo(() => {
    if (placements === undefined) return enabled ? segmentMedals(efforts, latlng) : [];
    const effortsById = new Map(efforts.map(effort => [String(effort.id), effort]));
    return readSegmentMapPlacements(placements).flatMap(placement => {
      const effort = effortsById.get(placement.id);
      return effort ? [{ ...placement, id: `medal-${placement.id}`, effort }] : [];
    });
  }, [enabled, efforts, latlng, placements]);
  const medals = useMemo<RouteMapMedal[]>(() => selected.map(medal => ({
    id: medal.id, position: medal.position, mark: segmentMedalMark(medal),
    tone: segmentMedalTone(medal),
    label: [medal.effort.name, Number.isFinite(medal.effort.elapsedTime) && medal.effort.elapsedTime > 0 ? formatTime(medal.effort.elapsedTime) : null,
      segmentMedalRankText(medal)].filter(Boolean).join(" · "),
  })), [selected, formatTime]);
  const onMedalSelect = useCallback((id: string) => {
    const effort = selected.find(medal => medal.id === id)?.effort;
    if (effort) onSelect(effort);
  }, [selected, onSelect]);
  return { medals, selectedMedalId: highlighted ? `medal-${highlighted.id}` : null, onMedalSelect };
}
