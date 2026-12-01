import type { FirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { loadSegmentMetadataPage } from "../../../services/segmentMetadata";
import { isRoutePosition, unwrapLongitudeNear, type RoutePosition, type RouteSlot } from "../../../utils/routeGeometry";
import type { SegmentMapPlacement, SegmentMapReference } from "./segmentMedals";

export async function loadSegmentMapPlacements(references: readonly SegmentMapReference[], services: FirebaseServices, assertAccount?: () => void): Promise<SegmentMapPlacement[]> {
  const ids = [...new Set(references.map(reference => reference.segmentId))];
  const pages = await Promise.all(Array.from({ length: Math.ceil(ids.length / 20) }, (_, page) => {
    assertAccount?.();
    return loadSegmentMetadataPage({ ids: ids.slice(page * 20, (page + 1) * 20), publicOnly: true }, services);
  }));
  assertAccount?.();
  // Use only published landmarks, including when the preview is created by a segment owner.
  const catalog = new Map(pages.flatMap(page => page.items).flatMap(row => {
    if (!["active", "approved"].includes(String(row.status)) || !isRoutePosition(row.startLatlng)) return [];
    return [[row.id, row.startLatlng] as const];
  }));
  return references.flatMap(({ id, segmentId, kind, rank }) => {
    const position = catalog.get(segmentId);
    return position ? [{ id, position, kind, rank }] : [];
  });
}

/** Pin a landmark to the line already being shown, keeping gaps between route parts. */
export function pinMedalsToDisplayedRoute<Medal extends { position: RoutePosition }>(
  medals: readonly Medal[], parts: readonly (readonly RouteSlot[])[],
): Medal[] {
  return medals.flatMap(medal => {
    const [latitude, longitude] = medal.position;
    const longitudeScale = Math.cos(latitude * Math.PI / 180);
    let nearest: RoutePosition | undefined;
    let closest = (40 / 111_195) ** 2;
    for (const part of parts) {
      for (let index = 1; index < part.length; index++) {
        const start = part[index - 1], end = part[index];
        if (!start || !end) continue;
        const startLongitude = unwrapLongitudeNear(start[1], longitude);
        const endLongitude = unwrapLongitudeNear(end[1], startLongitude);
        const x = (startLongitude - longitude) * longitudeScale, y = start[0] - latitude;
        const dx = (endLongitude - startLongitude) * longitudeScale, dy = end[0] - start[0];
        const length = dx * dx + dy * dy;
        if (!length) continue;
        const progress = Math.min(1, Math.max(0, -(x * dx + y * dy) / length));
        const distance = (x + progress * dx) ** 2 + (y + progress * dy) ** 2;
        if (distance > closest) continue;
        closest = distance;
        nearest = [start[0] + progress * dy, unwrapLongitudeNear(startLongitude + progress * (endLongitude - startLongitude), 0)];
      }
    }
    return nearest ? [{ ...medal, position: nearest }] : [];
  });
}
