/** Half-open bounds on the elapsed clock. Duration is the metric's sample-weighted time. */
export interface ActivityIntensityInterval {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ActivityIntensityLocations {
  axis: "activity_elapsed_seconds";
  matches: ActivityIntensityInterval[];
  anaerobic: ActivityIntensityInterval[];
  longestZ4Plus: ActivityIntensityInterval | null;
  longestMatch: ActivityIntensityInterval | null;
}

export interface ActivityIntensityRouteRange {
  part: number;
  /** Fractional vertex indices. An integer identifies a vertex of this part. */
  start: number;
  end: number;
}

export interface ActivityIntensityRouteRanges {
  axis: "route_vertex_index";
  routeRevision: string;
  routeKind: "owner_route_evidence" | "published_polyline";
  /** Exact display geometry for the published axis, in part order. */
  publishedPolylines?: string[];
  /** Each entry is one effort, possibly clipped into multiple visible fragments. */
  matches: ActivityIntensityRouteRange[][];
  anaerobic: ActivityIntensityRouteRange[][];
  longestZ4Plus: ActivityIntensityRouteRange[];
  longestMatch: ActivityIntensityRouteRange[];
}
