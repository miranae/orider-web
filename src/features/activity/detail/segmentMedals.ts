import { isRoutePosition, type RoutePosition } from "../../../utils/routeGeometry";

/** 지도에 메달로 올리는 성과 — 개인 기록 1~3위와 KOM 1~10위(구간 목록의 배지와 같은 기준). */
export type SegmentMedalKind = "pr" | "kom";
export type SegmentMapPlacement = { id: string; position: RoutePosition; kind: SegmentMedalKind; rank: number };
export type SegmentMapReference = Omit<SegmentMapPlacement, "position"> & { segmentId: string };

export function readSegmentMapReferences(value: unknown): SegmentMapReference[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).filter((item): item is SegmentMapReference =>
    !!item && typeof item.id === "string" && typeof item.segmentId === "string" && /^[A-Za-z0-9_-]{1,200}$/u.test(item.segmentId)
    && (item.kind === "pr" || item.kind === "kom")
    && Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= (item.kind === "kom" ? 10 : 3));
}

export function segmentMedalTone({ kind, rank }: Pick<SegmentMapPlacement, "kind" | "rank">) {
  return kind === "kom" ? "kom" : rank === 1 ? "gold" : rank === 2 ? "silver" : "bronze";
}

export interface SegmentMedalEffort {
  id: string | number;
  name: string;
  elapsedTime: number;
  distance: number;
  startIndex: number;
  endIndex: number;
  prRank: number | null;
  komRank: number | null;
  segment?: { id?: number | string };
}

export interface SegmentMedal<Effort extends SegmentMedalEffort = SegmentMedalEffort> {
  id: string;
  effort: Effort;
  kind: SegmentMedalKind;
  rank: number;
  /** 구간이 시작하는 지점 `[위도, 경도]`. */
  position: RoutePosition;
}

const medalOf = (effort: SegmentMedalEffort): { kind: SegmentMedalKind; rank: number } | null => {
  if (effort.komRank != null && effort.komRank >= 1 && effort.komRank <= 10) return { kind: "kom", rank: effort.komRank };
  if (effort.prRank != null && effort.prRank >= 1 && effort.prRank <= 3) return { kind: "pr", rank: effort.prRank };
  return null;
};

export function segmentMapReferences(efforts: readonly SegmentMedalEffort[]): SegmentMapReference[] {
  const ranked = efforts.flatMap(effort => {
    const medal = medalOf(effort);
    const providerId = String(effort.segment?.id ?? "");
    const segmentId = /^\d+$/u.test(providerId) ? `strava_${providerId}` : providerId;
    return medal && /^[A-Za-z0-9_-]{1,200}$/u.test(segmentId) ? [{...medal, id: String(effort.id), segmentId, effort}] : [];
  }).sort((a, b) => a.rank - b.rank || b.effort.distance - a.effort.distance || a.effort.startIndex - b.effort.startIndex || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  return ranked.flatMap(({ id, segmentId, kind, rank }) => {
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, segmentId, kind, rank }];
  }).slice(0, 200);
}

/**
 * 구간 결과에서 지도에 올릴 메달을 만든다. 순위가 높은 것 → 거리가 긴 것 순으로 정렬해 돌려준다
 * (겹칠 때 앞의 것이 남는다). 시작 지점이 기록 좌표에 없으면 그 메달은 만들지 않는다 — 엉뚱한 자리에 두지 않는다.
 */
export function segmentMedals<Effort extends SegmentMedalEffort>(efforts: readonly Effort[], latlng: unknown): SegmentMedal<Effort>[] {
  if (!Array.isArray(latlng)) return [];
  const medals: SegmentMedal<Effort>[] = [];
  for (const effort of efforts) {
    const medal = medalOf(effort);
    if (!medal || !Number.isInteger(effort.startIndex) || effort.startIndex < 0) continue;
    const position = latlng[effort.startIndex];
    if (!isRoutePosition(position) || (position[0] === 0 && position[1] === 0)) continue;
    medals.push({ id: `medal-${effort.id}`, effort, ...medal, position: [position[0], position[1]] });
  }
  return medals.sort((a, b) => a.rank - b.rank || b.effort.distance - a.effort.distance
    || a.effort.startIndex - b.effort.startIndex || String(a.effort.id).localeCompare(String(b.effort.id)));
}

/** 화면에서 서로 겹치는 메달은 앞의 것(순위가 높은 것)만 남긴다. `diameter` 는 메달 지름(px). */
export function visibleSegmentMedals<Medal extends { id: string }>(
  projected: readonly { medal: Medal; x: number; y: number }[], diameter: number,
): Medal[] {
  const kept: { x: number; y: number }[] = [], result: Medal[] = [];
  for (const item of projected) {
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    if (kept.some(other => Math.hypot(other.x - item.x, other.y - item.y) < diameter)) continue;
    kept.push({ x: item.x, y: item.y });
    result.push(item.medal);
  }
  return result;
}

/** 메달 안에 쓰는 짧은 글자 — 개인 기록은 순위 숫자, KOM 은 K. */
export const segmentMedalMark = (medal: { kind: SegmentMedalKind; rank: number }) => medal.kind === "kom" ? "K" : String(medal.rank);

/** 구간 목록의 배지와 같은 표기(언어와 무관). */
export const segmentMedalRankText = (medal: { kind: SegmentMedalKind; rank: number }) =>
  medal.kind === "kom" ? `KOM #${medal.rank}` : medal.rank === 1 ? "PR" : medal.rank === 2 ? "2nd" : "3rd";
