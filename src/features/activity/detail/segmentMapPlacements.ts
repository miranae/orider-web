import type { FirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { loadSegmentMetadataPage } from "../../../services/segmentMetadata";
import { isRoutePosition } from "../../../utils/routeGeometry";
import type { SegmentMapPlacement, SegmentMapReference } from "./segmentMedals";

export async function loadSegmentMapPlacements(references: readonly SegmentMapReference[], services: FirebaseServices): Promise<SegmentMapPlacement[]> {
  const ids = [...new Set(references.map(reference => reference.segmentId))];
  const pages = await Promise.all(Array.from({ length: Math.ceil(ids.length / 20) }, (_, page) =>
    loadSegmentMetadataPage({ ids: ids.slice(page * 20, (page + 1) * 20), publicOnly: true }, services)));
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
