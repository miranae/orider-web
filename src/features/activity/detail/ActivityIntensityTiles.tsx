import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ActivityIntensityRouteRanges } from "@shared/types/activity-intensity-locations";
import { useAuth } from "../../../contexts/AuthContext";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import type { ActivityMetricsDoc } from "../../../hooks/useActivityMetrics";
import { loadIntensityRouteEvidence } from "../../../services/activityRouteEvidence";
import { matchesAnalysisCapability } from "../../../services/analysisCapability";
import { createPublicActivityClient } from "../../../services/publicActivityDetail";
import { savedActivityMetrics } from "../../../services/savedActivityMetrics";
import { Button, Stat, Text } from "../../../theme/components";
import type { RoutePosition } from "../../../utils/routeGeometry";
import RouteMap from "../../../components/RouteMap";
import { intensityRanges, intensityRouteFragments, ownerIntensityGeometry, publishedIntensityGeometry, type IntensityEffort } from "./intensityRouteGeometry";

export type IntensityTile = [name: string, value: string, description?: string, effort?: IntensityEffort];
type RouteInput = { id: string; userId: string; thumbnailTrack: string; parts?: RoutePosition[][] };
type Props = { tiles: IntensityTile[]; activity?: RouteInput; metrics?: ActivityMetricsDoc | null; isOwner: boolean };

export default function ActivityIntensityTiles({ tiles, activity, metrics, isOwner }: Props) {
  const services = useFirebaseServices();
  const { user } = useAuth();
  const viewer = services.auth?.currentUser;
  const ownerUid = isOwner && user && !user.isAnonymous && user.uid === activity?.userId
    && viewer?.uid === user.uid && !viewer.isAnonymous && services.isSessionApproved?.(viewer) !== false
    && matchesAnalysisCapability(services, "intensityRoutes") ? user.uid : null;
  const candidate = metrics?.intensityRouteRangesV1;
  const revision = metrics?.metricsRevision;
  const activityId = activity?.id;
  const needsOwnerProjection = !!ownerUid && !!activityId && !candidate && !!revision
    && metrics?.intensityLocationsV1?.axis === "activity_elapsed_seconds";
  const [loaded, setLoaded] = useState<{ activityId: string; revision: string; services: typeof services; viewer: typeof viewer; ranges: ActivityIntensityRouteRanges }>();
  useEffect(() => {
    if (!needsOwnerProjection || !activityId || !revision) return;
    const controller = new AbortController();
    void createPublicActivityClient(services, { signal: controller.signal }).load(activityId).then(detail => {
      const read = detail.metrics && savedActivityMetrics(detail.metrics).metrics;
      const ranges = read?.intensityRouteRangesV1;
      if (!controller.signal.aborted && detail.activity.userId === ownerUid && read?.metricsRevision === revision
        && ranges?.routeKind === "owner_route_evidence") setLoaded({ activityId, revision, services, viewer, ranges });
    }).catch(() => { /* Route projection is optional. Saved tiles remain available. */ });
    return () => controller.abort();
  }, [activityId, needsOwnerProjection, ownerUid, revision, services, viewer]);

  const ranges = candidate ?? (needsOwnerProjection && loaded?.activityId === activityId && loaded?.revision === revision
    && loaded?.services === services && loaded.viewer === viewer ? loaded.ranges : undefined);
  const published = useMemo(() => ranges?.axis === "route_vertex_index" && activity && !isOwner
    ? publishedIntensityGeometry(ranges, activity.thumbnailTrack, activity.parts) : null, [activity, isOwner, ranges]);
  const owner = ranges?.axis === "route_vertex_index" && ranges.routeKind === "owner_route_evidence" && !!ownerUid;
  const [selection, setSelection] = useState<{ ranges: ActivityIntensityRouteRanges; effort: IntensityEffort; viewer: typeof viewer; services: typeof services }>();
  const selected = selection?.ranges === ranges && selection?.viewer === viewer && selection?.services === services
    && (owner || published) ? selection.effort : undefined;
  const [route, setRoute] = useState<{ ranges: ActivityIntensityRouteRanges; viewer: typeof viewer; services: typeof services; parts: RoutePosition[][] | null }>();
  const loadOwnerRoute = !!(owner && selected);
  useEffect(() => {
    if (!loadOwnerRoute || !activityId || !ownerUid || !ranges) return;
    let active = true;
    const accept = (parts: RoutePosition[][] | null) => {
      if (active && services.auth.currentUser === viewer) setRoute({ ranges, viewer, services, parts });
    };
    void loadIntensityRouteEvidence(services, ownerUid, activityId, ranges.routeRevision).then(result => {
      accept(result.state === "available" ? ownerIntensityGeometry(ranges, result.route) : null);
    }).catch(() => accept(null));
    return () => { active = false; };
  }, [activityId, loadOwnerRoute, ownerUid, ranges, services, viewer]);

  const geometry = published ?? (owner && route?.ranges === ranges && route?.viewer === viewer && route?.services === services ? route.parts : undefined);
  const { t } = useTranslation("activity");
  const map = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) {
      map.current?.focus({ preventScroll: true });
      map.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [selected]);
  const selectedTile = tiles.find(([, , , effort]) => selected && effort === selected);
  const fragments = useMemo(() => geometry && ranges && selected
    ? intensityRouteFragments(geometry, intensityRanges(ranges, selected)) : null, [geometry, ranges, selected]);
  return <>
    <div className="activity-analysis-intensity-stats">
      {tiles.map(([name, value, description, effort]) => {
        const canLocate = !!(ranges && effort && (owner || published) && intensityRanges(ranges, effort).length);
        return <Stat key={name} card compact label={name} value={value} description={canLocate ? <>
          {description}
          <div><Button variant="ghost" size="sm" touchHeight wrap
            aria-label={t("segments.viewOnMapNamed", { name })} aria-pressed={selected === effort}
            onClick={() => {
              if (selected === effort) setRoute(undefined);
              setSelection(selected === effort ? undefined : { ranges, effort, viewer, services });
            }}>{t("segments.viewOnMap")}</Button></div>
        </> : description} />;
      })}
    </div>
    {selectedTile && <div ref={map} tabIndex={-1} role="region" aria-label={t("segments.viewOnMapNamed", { name: selectedTile[0] })}>
      {fragments?.length ? <RouteMap routeParts={fragments} interactive />
        : <Text as="p" role="status" variant="bodySmall" tone="secondary">
          {owner && geometry === undefined ? t("analysisReading.intensityMapLoading") : t("analysisReading.intensityMapUnavailable")}
        </Text>}
    </div>}
  </>;
}
