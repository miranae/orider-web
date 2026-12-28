import { storageDisplayUrl } from "../../utils/storageDisplayUrl";
import type { Map as MapboxMap } from "mapbox-gl";
import { captureThumbnailProjection } from "../../utils/mapThumbnailProjection";
import { drawMapThumbnailMedals } from "../../utils/mapThumbnailMedals";
import { routeTrackSlots } from "../../utils/routeGeometry";
import { pinMedalsToDisplayedRoute } from "../../features/activity/detail/segmentMapPlacements";
import { createPublicActivityClient } from "../../services/publicActivityDetail";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { httpsCallable } from "firebase/functions";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { lazyWithRetry as lazy } from "../../utils/lazyWithRetry";
import { RefreshCw } from "lucide-react";
import { IconButton, Stack, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import {
  MAP_THUMBNAIL_PIXEL_RATIO,
  MAP_THUMBNAIL_VIEWPORT_HEIGHT,
  MAP_THUMBNAIL_VIEWPORT_WIDTH,
  blobToBase64,
  copyCanonicalMapThumbnailCanvas,
  getCanonicalMapThumbnailCrop,
  createCanonicalMapThumbnailBlob,
  invokeMapThumbnailCoordinatorWithRetry,
  resolveActivityMapThumbnailRevision,
} from "./ActivityRouteThumbnail";

const RouteMap = lazy(() => import("../RouteMap"));
const CAPTURE_TIMEOUT_MS = 20_000;

interface Props {
  activityId: string;
  polyline: string;
  segmentEffortCount?: number;
  contentRevision?: unknown;
  contentSelectedRevision?: unknown;
}

/**
 * 주인 전용: 지도 썸네일 다시 만들기. 주인 브라우저가 피드 썸네일과 같은 규격으로 새로 캡처하고,
 * 서버가 한 번에 정본을 새 이미지로 바꾼다. 썸네일이 비는 순간이 없다.
 */
export default function ActivityMapThumbnailReplaceControl({ activityId, polyline, segmentEffortCount, contentRevision, contentSelectedRevision }: Props) {
  const { t } = useTranslation("activity");
  const services = useFirebaseServices();
  const { ensureAppCheckReady, functions } = services;
  const [capturing, setCapturing] = useState(false);
  const [result, setResult] = useState<{ kind: "done"; mapImageUrl: string } | { kind: "failed" } | null>(null);
  const captureRef = useRef<HTMLDivElement>(null);
  const handled = useRef(false);
  const revision = resolveActivityMapThumbnailRevision(contentRevision, contentSelectedRevision);

  const fail = useCallback((error: unknown, phase: string) => {
    logClientError("ActivityMapThumbnailReplaceControl.replace", error, { activityId, phase }, services);
    setResult({ kind: "failed" });
    setCapturing(false);
  }, [activityId, services]);

  useEffect(() => {
    if (!capturing) return;
    const timer = globalThis.setTimeout(() => {
      if (handled.current) return;
      handled.current = true;
      fail(new Error("map-thumbnail/replace-capture-timeout"), "capture");
    }, CAPTURE_TIMEOUT_MS);
    return () => globalThis.clearTimeout(timer);
  }, [capturing, fail]);

  const handleMapLoad = useCallback(async (map?: MapboxMap) => {
    if (handled.current) return;
    handled.current = true;
    const viewer = services.auth.currentUser;
    const stillCurrent = () => services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) !== false;
    let phase = "capture";
    try {
      const canvas = captureRef.current?.querySelector("canvas");
      if (!canvas) throw new Error("map-thumbnail/canvas-not-found");
      const snapshot = copyCanonicalMapThumbnailCanvas(canvas);
      let mapProjection = map ? captureThumbnailProjection(map, canvas, getCanonicalMapThumbnailCrop(canvas.width, canvas.height)) : undefined;
      if ((segmentEffortCount ?? 0) > 0) {
        if (!mapProjection) throw new Error("map-thumbnail/medal-projection-missing");
        const medals = await createPublicActivityClient(services).mapMedals(activityId);
        if (!stillCurrent()) throw new Error("account_changed");
        if (drawMapThumbnailMedals(snapshot, mapProjection, pinMedalsToDisplayedRoute(medals, [routeTrackSlots(polyline)]))) {
          mapProjection += ";medals";
        }
      }
      phase = "encode";
      const imageBase64 = await blobToBase64(await createCanonicalMapThumbnailBlob(snapshot));
      phase = "replace";
      const payload = { activityId, imageBase64, ...(mapProjection ? { mapProjection } : {}), ...(revision.kind === "managed" ? { expectedHeadRevision: revision.headRevision } : {}) };
      const data = await invokeMapThumbnailCoordinatorWithRetry(async forceRefresh => {
        await ensureAppCheckReady(forceRefresh);
        if (!stillCurrent()) throw new Error("account_changed");
        return (await httpsCallable<typeof payload, { mapImageUrl: string }>(functions, "replaceActivityMapThumbnail")(payload)).data;
      });
      if (!stillCurrent()) throw new Error("account_changed");
      if (!data?.mapImageUrl) throw new Error("map-thumbnail/replace-missing-url");
      setResult({ kind: "done", mapImageUrl: data.mapImageUrl });
      setCapturing(false);
    } catch (error) {
      fail(error, phase);
    }
  }, [activityId, ensureAppCheckReady, fail, functions, polyline, revision, segmentEffortCount, services]);

  function start() {
    handled.current = false;
    setResult(null);
    setCapturing(true);
  }

  return <Stack gap="var(--space-2)">
    {/* 설명 옆 새로고침 아이콘 — 한 줄을 통째로 차지하던 큰 버튼을 줄였다. */}
    <Stack direction="row" align="center" gap="var(--space-2)">
      <Text variant="bodySmall" style={{ flex: 1, minWidth: 0 }}>{t("mapThumbnail.explanation")}</Text>
      <IconButton variant="ghost" size="sm" loading={capturing} disabled={capturing || revision.kind === "invalid"} onClick={start}
        aria-label={t("mapThumbnail.replace")} title={t("mapThumbnail.replace")} icon={<RefreshCw size={ICON_SIZE.sm} />} />
    </Stack>
    {result && <Text role="status">{t(`mapThumbnail.${result.kind}`)}</Text>}
    {result?.kind === "done" && <img src={storageDisplayUrl(result.mapImageUrl)} alt={t("mapThumbnail.preview")} className="w-full rounded-[var(--r-md)]" />}
    {capturing && <div ref={captureRef} aria-hidden="true" data-testid="map-thumbnail-replace-capture" style={{
      position: "fixed", top: 0, left: 0, width: MAP_THUMBNAIL_VIEWPORT_WIDTH, height: MAP_THUMBNAIL_VIEWPORT_HEIGHT,
      opacity: 0, pointerEvents: "none", overflow: "hidden",
    }}>
      <Suspense fallback={null}>
        <RouteMap polyline={polyline} height="w-full h-full" fitPadding={16} interactive={false} rounded={false}
          preserveDrawingBuffer captureMercator pixelRatio={MAP_THUMBNAIL_PIXEL_RATIO} onLoad={handleMapLoad} />
      </Suspense>
    </div>}
  </Stack>;
}
