import { useCallback, useEffect, useMemo, useState } from "react";
import type { RouteMapMedal } from "../../../components/RouteMap";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { logClientError } from "../../../services/errorLogger";
import { loadSegmentMapPlacements } from "./segmentMapPlacements";
import { segmentMapReferences, segmentMedalMark, segmentMedalRankText, segmentMedalTone, segmentMedals, type SegmentMapPlacement, type SegmentMedalEffort } from "./segmentMedals";

export interface SegmentMedalLayer {
  medals: RouteMapMedal[];
  selectedMedalId: string | null;
  onMedalSelect: (id: string) => void;
}

/**
 * 활동 상세 지도의 구간 성과 메달 — 개인 기록 1~3위·KOM 을 구간이 시작하는 지점에 놓는다.
 * 메달을 누르면 그 구간을 지도에서 짚어 주고(구간 목록에 올렸을 때와 같은 강조), 같은 메달을 다시 누르면 푼다.
 * 방문자는 열람이 허용된 구간 기록을 공개 구간 카탈로그의 시작점에 놓는다.
 */
export function useSegmentMapMedals<Effort extends SegmentMedalEffort>(
  enabled: boolean, efforts: readonly Effort[], latlng: unknown,
  highlighted: Effort | null, onSelect: (effort: Effort) => void, formatTime: (seconds: number) => string,
  publicActivity = false,
): SegmentMedalLayer {
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const references = useMemo(() => publicActivity ? segmentMapReferences(efforts) : [], [publicActivity, efforts]);
  const [published, setPublished] = useState<{ references: typeof references; placements: SegmentMapPlacement[]; services: typeof services; viewer: typeof viewer }>();
  useEffect(() => {
    if (!references.length) return;
    let active = true;
    void loadSegmentMapPlacements(references, services).then(placements => {
      if (active && viewer === services.auth.currentUser) setPublished({ references, placements, services, viewer });
    }).catch(error => {
      if (active && viewer === services.auth.currentUser) logClientError("ActivityPage.segmentMap", error, undefined, services);
    });
    return () => { active = false; };
  }, [references, services, viewer]);
  const selected = useMemo(() => {
    if (!publicActivity) return enabled ? segmentMedals(efforts, latlng) : [];
    if (published?.references !== references || published.services !== services || published.viewer !== viewer) return [];
    const effortsById = new Map(efforts.map(effort => [String(effort.id), effort]));
    return published.placements.flatMap(placement => {
      const effort = effortsById.get(placement.id);
      return effort ? [{ ...placement, id: `medal-${placement.id}`, effort }] : [];
    });
  }, [enabled, efforts, latlng, publicActivity, published, references, services, viewer]);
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
