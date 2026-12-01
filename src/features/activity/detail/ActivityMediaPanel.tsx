import { activityIndependentRoute } from "./activityIndependentRoute";
import { importedObservations } from "./importedActivityObservations";
import NativeOwnerRoutePreview from "./NativeOwnerRoutePreview";
import { observedRouteAvailable } from "../../../services/activityRouteEvidence";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { TFunction } from "i18next";
import type { Activity, ActivityStreams } from "@shared/types";
import RouteMap from "../../../components/RouteMap";
import type { SegmentMedalLayer } from "./useSegmentMapMedals";
import { Button, Card, MapResizeControls, Stack, Text } from "../../../theme/components";
import { formatDuration, type SegmentEffortData, type SportCategory } from "./activityDetailUtils";
import type { UploadedPhoto } from "./activityDisplay";
import { isIndoorActivity } from "../../../utils/indoorActivity";
import { isRoutePosition } from "../../../utils/routeGeometry";

type StreamPhoto = {
  id: string | number;
  url?: string | null;
  location?: [number, number] | null;
  caption?: string | null;
};

type ActivityMediaPanelProps = {
  activity: Activity;
  allowOwnerPreview?: boolean;
  publicRouteParts?: [number, number][][];
  streams: ActivityStreams | null;
  loadingStreams?: boolean;
  sport: SportCategory;
  hasTrack: boolean;
  routeLookup?: { state: "idle" | "loading" | "error"; onLoad: () => void };
  summary: Activity["summary"];
  markerPosition: [number, number] | null;
  hoveredSegment: SegmentEffortData | null;
  /** Chart highlight only, including split/peak ranges; never an imperative camera request. */
  selectedRunRange?: { startIndex: number; endIndex: number };
  /** Explicit segment camera command. requestId distinguishes repeated clicks on the same range. */
  selectedSegmentRange?: { startIndex: number; endIndex: number; requestId?: number } | null;
  photos: StreamPhoto[];
  uploadedPhotos: UploadedPhoto[];
  /** 구간 성과 메달. 공개 경로처럼 원본 표본 번호를 쓸 수 없는 지도에는 그리지 않는다. */
  medalLayer?: SegmentMedalLayer;
  requestMedalStreams?: () => void;
  openMapRequest?: number;
  flyToPosition: [number, number] | null;
  t: TFunction<"activity">;
  /** 주인 전용 버튼. 지도가 있으면 왼쪽 아래 모서리("overlay"), 지도가 없으면 안내 아래("inline")에 둔다. */
  mapOverlay?: (placement: "overlay" | "inline") => ReactNode;
  /** 지도 바로 아래에 펼치는 주인 전용 패널(닫혀 있으면 null). */
  mapPanel?: ReactNode;
};

export function ActivityMediaPanel({
  activity,
  allowOwnerPreview = true,
  publicRouteParts,
  streams,
  loadingStreams = false,
  sport,
  hasTrack,
  routeLookup,
  summary,
  markerPosition,
  hoveredSegment,
  selectedRunRange,
  selectedSegmentRange,
  photos,
  uploadedPhotos,
  medalLayer,
  requestMedalStreams,
  openMapRequest = 0,
  flyToPosition,
  t,
  mapOverlay,
  mapPanel,
}: ActivityMediaPanelProps) {
  const [mapExpanded, setMapExpanded] = useState(false);
  const mapId = useId();
  const mapFrame = useRef<HTMLDivElement>(null);
  const handledOpen = useRef(0);
  const requestedMedalStreams = useRef<typeof requestMedalStreams>(undefined);
  const independentRoute = !streams?.latlng?.length ? activityIndependentRoute(streams) : null;
  const mapRange = publicRouteParts || independentRoute ? undefined : selectedSegmentRange;
  const mapPosition = independentRoute || mapRange ? undefined : flyToPosition;
  const { startIndex, endIndex, requestId } = mapRange ?? {};
  useEffect(() => {
    const explicitOpen = openMapRequest > 0 && handledOpen.current !== openMapRequest;
    handledOpen.current = openMapRequest;
    if (explicitOpen || isRoutePosition(mapPosition) || (startIndex !== undefined && endIndex !== undefined)) setMapExpanded(true);
  }, [mapPosition, startIndex, endIndex, requestId, openMapRequest]);
  useEffect(() => {
    const frame = mapFrame.current;
    if (!requestMedalStreams || requestedMedalStreams.current === requestMedalStreams) return;
    const load = () => {
      requestedMedalStreams.current = requestMedalStreams;
      requestMedalStreams();
    };
    if (mapExpanded) { load(); return; }
    if (!frame || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active || !entries.some(entry => entry.isIntersecting)) return;
      active = false;
      observer.disconnect();
      load();
    });
    observer.observe(frame);
    return () => { active = false; observer.disconnect(); };
  }, [hasTrack, mapExpanded, requestMedalStreams]);

  // Start the interactive map with the resolved route so its camera is only initialized once.
  const previewOnly = !mapExpanded || (!streams && (loadingStreams || requestMedalStreams !== undefined));
  if (hasTrack || publicRouteParts?.length || activity.mapImageUrl) {
    return (
      <div className="activity-detail-route-frame" data-map-expanded={mapExpanded}>
        <div id={mapId} ref={mapFrame} className="activity-detail-resizable-map">
          <RouteMap
            routeParts={publicRouteParts}
            polyline={publicRouteParts ? undefined : activity.thumbnailTrack}
            latlng={streams?.latlng?.length ? streams.latlng : independentRoute ?? undefined}
            height="activity-detail-route-map"
            interactive
            previewOnly={previewOnly}
            previewWhileLoading
            showRouteEndpoints
            routeLineWidth={3}
            navigationLabels={{ zoomIn: t("page.mapView.zoomIn"), zoomOut: t("page.mapView.zoomOut"), fitRoute: t("page.mapView.fitRoute") }}
            markerPosition={publicRouteParts || independentRoute ? null : markerPosition}
            highlightRange={publicRouteParts || independentRoute ? undefined : hoveredSegment ? {
              startIndex: hoveredSegment.startIndex,
              endIndex: hoveredSegment.endIndex,
            } : selectedRunRange}
            photos={[
              ...photos
                .filter((p) => p.url && p.location)
                .map((p) => ({ id: String(p.id), url: p.url!, location: p.location!, caption: p.caption })),
              ...uploadedPhotos
                .filter((p) => p.location)
                .map((p) => ({ id: `upload-${p.id}`, url: p.url, nativePhoto: p.nativePhoto, location: p.location!, caption: null as string | null })),
            ]}
            medals={publicRouteParts || independentRoute ? undefined : medalLayer?.medals}
            selectedMedalId={medalLayer?.selectedMedalId}
            onMedalSelect={medalLayer?.onMedalSelect}
            flyToRange={mapRange}
            rangeUsesRawSamples
            flyToPosition={mapPosition}
            fallbackImageUrl={publicRouteParts ? null : activity.mapImageUrl}
          />
          <MapResizeControls expanded={mapExpanded} openFromPreview controlsId={mapId}
            expandLabel={t("page.mapView.expand")} collapseLabel={t("page.mapView.collapse")}
            onToggle={() => {
              if (!mapExpanded && !hasTrack && routeLookup?.state !== "loading") routeLookup?.onLoad();
              setMapExpanded(expanded => !expanded);
            }} />
          {mapOverlay?.("overlay")}
        </div>
        {mapPanel}
        {!hasTrack && routeLookup && <Card><Stack gap="var(--space-3)">
          <Text as="p" role="status" tone="secondary">{t(`page.routeLookup.${routeLookup.state}`)}</Text>
          <Button variant="outline" loading={routeLookup.state === "loading"} disabled={routeLookup.state === "loading"} onClick={routeLookup.onLoad}>
            {t(routeLookup.state === "error" ? "page.retry" : "page.routeLookup.load")}
          </Button>
        </Stack></Card>}
      </div>
    );
  }

  // 지도를 그리지 않는 활동에서도 주인용 진입점(공개 지도 보호 등)이 사라지지 않게 내용 아래에 붙인다.
  const withOwnerActions = (content: ReactNode) => mapOverlay || mapPanel
    ? <div className="activity-detail-route-frame">{content}{mapOverlay && <div>{mapOverlay("inline")}</div>}{mapPanel}</div>
    : content;

  if (sport === "swim") {
    const laps = streams?.laps ?? [];
    const setBars = laps
      .map((lap, index) => {
        const duration = lap.durationMs;
        const distance = lap.distanceKm * 1000;
        return { index, duration, distance };
      })
      .filter((lap) => lap.duration > 0 || lap.distance > 0);
    const maxDuration = Math.max(...setBars.map((lap) => lap.duration), 1);

    return withOwnerActions(
      <Card padding="none" style={{ padding: "var(--space-5)" }}>
        <h3 className="text-[length:var(--fs-sm)] font-semibold mb-3" style={{ color: "var(--ink-1)" }}>
          {t("page.swim.setTimeline")}
        </h3>
        {setBars.length > 0 ? (
          <div
            style={{
              position: "relative",
              height: 160,
              background: "linear-gradient(180deg, var(--bg-2), var(--bg-1))",
              borderRadius: "var(--r-md)",
              overflow: "hidden",
              border: "1px solid var(--line-soft)",
            }}
          >
            {[0.25, 0.5, 0.75].map((p) => (
              <div
                key={p}
                style={{
                  position: "absolute",
                  left: 0,
                  right: 0,
                  top: `${p * 100}%`,
                  height: 1,
                  background: "repeating-linear-gradient(90deg, color-mix(in srgb, var(--aqua) 30%, transparent) 0 10px, transparent 10px 16px)",
                }}
              />
            ))}
            <div style={{ position: "absolute", inset: "20px 20px 34px", display: "flex", alignItems: "flex-end", gap: 6 }}>
              {setBars.map((lap) => (
                <div
                  key={lap.index}
                  title={t("page.swim.setLabel", {
                    index: lap.index + 1,
                    distance: Math.round(lap.distance).toLocaleString(),
                    time: formatDuration(lap.duration),
                  })}
                  style={{
                    flex: "1 1 0",
                    minWidth: 8,
                    height: `${Math.max(12, Math.round((lap.duration / maxDuration) * 100))}%`,
                    background: "var(--aqua)",
                    opacity: 0.72,
                    borderRadius: "3px 3px 0 0",
                    border: "1px solid var(--aqua)",
                  }}
                />
              ))}
            </div>
            <div
              style={{
                position: "absolute",
                left: 20,
                right: 20,
                bottom: 8,
                display: "flex",
                justifyContent: "space-between",
                fontSize: "var(--fs-2xs)",
                fontFamily: "var(--font-mono)",
                color: "var(--ink-4)",
              }}
            >
              <span>0m</span>
              <span>{Number.isFinite(summary.distance) ? Math.round(summary.distance / 2).toLocaleString() : "—"}m</span>
              <span>{Number.isFinite(summary.distance) ? Math.round(summary.distance).toLocaleString() : "—"}m</span>
            </div>
          </div>
        ) : (
          <div
            className="rounded-[var(--r-md)] border px-4 py-6 text-[length:var(--fs-sm)]"
            style={{ borderColor: "var(--line-soft)", background: "var(--bg-1)", color: "var(--ink-2)" }}
          >
            {t("page.swim.noSetTimeline")}
          </div>
        )}
        <div className="text-[length:var(--fs-xs)] mt-2" style={{ color: "var(--ink-3)" }}>
          {t("page.swim.totalSummary", { distance: Number.isFinite(summary.distance) ? Math.round(summary.distance).toLocaleString() : "—", time: Number.isFinite(summary.ridingTimeMillis) ? formatDuration(summary.ridingTimeMillis) : "—" })}
        </div>
      </Card>
    );
  }

  // 실내 판정은 trainer 필드와 Virtual* 종목을 함께 본다 — "가상 라이딩" 고정 문구는 러닝·트레이너 라이딩에 틀렸다.
  const indoor = isIndoorActivity(activity);
  const imported = streams ? importedObservations(streams, activity.startTime, summary.elapsedTimeMillis == null ? undefined : summary.elapsedTimeMillis / 1000) : null;
  const confirmedNoGps = imported?.routeTimeMs?.length === 0;
  // A missing preview is not evidence that the original activity has no GPS.
  // Explicit lookup reuses the ACL-bound loader without auto-reading full streams.
  if (routeLookup && !indoor && !confirmedNoGps) {
    return withOwnerActions(<Card><Stack gap="var(--space-3)">
      <Text as="h3" variant="subtitle">{t("page.routePreviewUnavailable")}</Text>
      <Text as="p" role="status" tone="secondary">{t(`page.routeLookup.${routeLookup.state}`)}</Text>
      <Button variant="outline" loading={routeLookup.state === "loading"} disabled={routeLookup.state === "loading"} onClick={routeLookup.onLoad}>
        {t(routeLookup.state === "error" ? "page.retry" : "page.routeLookup.load")}
      </Button>
    </Stack></Card>);
  }
  const nativePreviewAvailable = allowOwnerPreview && !confirmedNoGps && !indoor && activity.source === "orider" && observedRouteAvailable();
  const lowerType = activity.type?.toLowerCase() ?? "";
  const indoorTitle = sport === "ride"
    ? t("page.indoorRide")
    : sport === "run" && lowerType.includes("run") ? t("page.indoorRun") : t("page.indoorActivity");

  return withOwnerActions(
    <Card padding="none" className="px-6 py-8 flex items-center gap-4">
      <div className="w-12 h-12 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: "color-mix(in srgb, var(--lime) 12%, transparent)" }}>
        <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--lime)" }}>
          <rect x="4" y="2" width="16" height="20" rx="2" />
          <circle cx="12" cy="12" r="4" />
          <path d="M12 8v1m0 6v1m-4-4h1m6 0h1" />
        </svg>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[length:var(--fs-sm)] font-semibold" style={{ color: "var(--ink-1)" }}>
          {indoor ? indoorTitle : t(!confirmedNoGps && activity.source === "orider" ? "page.routePreviewUnavailable" : "page.noGps")}
        </p>
        <p className="text-[length:var(--fs-xs)] mt-0.5" style={{ color: "var(--ink-2)" }}>
          {indoor ? t("page.indoorDesc") : t(nativePreviewAvailable ? "page.ownerRoutePreview.hint" : !confirmedNoGps && activity.source === "orider" ? "page.routePreviewUnavailableDesc" : "page.noGpsDesc")}
        </p>
        {nativePreviewAvailable && <NativeOwnerRoutePreview activity={activity} t={t} />}
      </div>
    </Card>
  );
}
