import type { ActivityRouteEvidence } from "@shared/activity-route-comparison";
import type { ActivityIntensityRouteRange, ActivityIntensityRouteRanges } from "@shared/types/activity-intensity-locations";
import { decodePolyline, encodePolyline } from "../../../utils/polyline";
import { isRoutePosition, shortestLongitudeDelta, unwrapLongitudeNear, type RoutePosition } from "../../../utils/routeGeometry";

export type IntensityEffort = "matches" | "anaerobic" | "longestZ4Plus" | "longestMatch";

export function intensityRanges(ranges: ActivityIntensityRouteRanges, effort: IntensityEffort): ActivityIntensityRouteRange[] {
  if (effort === "matches" || effort === "anaerobic") {
    const efforts = ranges[effort];
    return Array.isArray(efforts) ? efforts.flat() : [];
  }
  const value = ranges[effort];
  return Array.isArray(value) ? value : [];
}

export function publishedIntensityGeometry(
  ranges: ActivityIntensityRouteRanges, track: string, parts?: RoutePosition[][],
): RoutePosition[][] | null {
  if (ranges.routeKind !== "published_polyline") return null;
  const polylines = parts === undefined ? (track ? [track] : []) : parts.map(encodePolyline);
  if (!polylines.length || !Array.isArray(ranges.publishedPolylines) || ranges.publishedPolylines.length !== polylines.length
    || !polylines.every((part, index) => part === ranges.publishedPolylines?.[index])) return null;
  // Preserve the server's vertex axis until after slicing. No display decimation here.
  if (parts) return parts;
  const points = decodePolyline(polylines[0]!, 501);
  return points.length >= 2 && points.length <= 500 && points.every(isRoutePosition)
    && encodePolyline(points) === polylines[0] ? [points] : null;
}

export function ownerIntensityGeometry(ranges: ActivityIntensityRouteRanges, route: ActivityRouteEvidence): RoutePosition[][] | null {
  if (ranges.routeKind !== "owner_route_evidence" || ranges.routeRevision !== route.routeInputRevision) return null;
  const parts: RoutePosition[][] = [];
  for (const point of route.points) {
    if (!parts.length || point.segmentBreakBefore) parts.push([]);
    parts[parts.length - 1]!.push([point.lat, point.lon]);
  }
  return parts;
}

function vertexAt(part: RoutePosition[], index: number): RoutePosition {
  const left = part[Math.floor(index)]!;
  const right = part[Math.ceil(index)]!;
  const fraction = index % 1;
  return [left[0] + (right[0] - left[0]) * fraction,
    unwrapLongitudeNear(left[1] + shortestLongitudeDelta(right[1] - left[1]) * fraction, 0)];
}

export function intensityRouteFragments(parts: RoutePosition[][], ranges: ActivityIntensityRouteRange[]): RoutePosition[][] {
  return ranges.flatMap(range => {
    if (!range || !Number.isInteger(range.part) || !Number.isFinite(range.start) || !Number.isFinite(range.end)
      || range.start < 0 || range.start >= range.end) return [];
    const part = parts[range.part];
    if (!part || range.end > part.length - 1) return [];
    if (!isRoutePosition(part[Math.floor(range.start)]) || !isRoutePosition(part[Math.ceil(range.end)])) return [];
    const interior = part.slice(Math.floor(range.start) + 1, Math.ceil(range.end));
    if (!interior.every(isRoutePosition)) return [];
    return [[vertexAt(part, range.start), ...interior, vertexAt(part, range.end)]];
  });
}
