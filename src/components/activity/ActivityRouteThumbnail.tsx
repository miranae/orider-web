import { decodeTrack } from "../../utils/polyline";
import { Text } from "../../theme/components";
import { usePublicActivityMaps } from "../../hooks/usePublicActivityMaps";
import type { FeedMapPreviewApproval } from "../../services/activityDiscovery";
import type { Map as MapboxMap } from "mapbox-gl";
import { captureThumbnailProjection } from "../../utils/mapThumbnailProjection";
import { drawMapThumbnailMedals } from "../../utils/mapThumbnailMedals";
import { drawMapThumbnailPhotos } from "../../utils/mapThumbnailPhotos";
import { createPublicActivityClient } from "../../services/publicActivityDetail";
import { pinMedalsToDisplayedRoute } from "../../features/activity/detail/segmentMapPlacements";
import { routeTrackSlots } from "../../utils/routeGeometry";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { httpsCallable } from "firebase/functions";
import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";

type CallableServices = Pick<FirebaseServices, "functions" | "ensureAppCheckReady">;
import { logClientError } from "../../services/errorLogger";
import { lazyWithRetry as lazy } from "../../utils/lazyWithRetry";
import { LocalizedLink as Link } from "../LocalizedLink";
import { createActivityThumbnailTelemetry, type ActivityThumbnailTelemetry, type ThumbnailReason } from "./activityThumbnailTelemetry";

const RouteMap = lazy(() => import("../RouteMap"));

function MapThumbnailSkeleton() {
  // 자리표시자는 그려지는 지도 위를 덮는다(RouteMap loadingPlaceholder). 바깥은 불투명하게 두고 깜빡임은 안쪽에만 —
  // 바깥에 animate-pulse(불투명도 1↔0.5)를 걸면 아래 지도가 반쯤 비쳐 흐리게 서서히 나타나 보였다.
  return <div data-map-thumbnail-skeleton className="w-full h-full bg-[var(--bg-1)]" aria-hidden="true"><div className="w-full h-full animate-pulse bg-[var(--bg-2)]" /></div>;
}

export const MAP_THUMBNAIL_RENDER_VERSION = "route-v2";
export const MAP_THUMBNAIL_WIDTH = 2560;
export const MAP_THUMBNAIL_HEIGHT = 914;
export const MAP_THUMBNAIL_VIEWPORT_WIDTH = 1280;
export const MAP_THUMBNAIL_VIEWPORT_HEIGHT = 457;
export const MAP_THUMBNAIL_PIXEL_RATIO = 2;
export const MAP_THUMBNAIL_SQUARE_SIZE = 1200;
export const MAP_THUMBNAIL_SQUARE_VIEWPORT_SIZE = 600;
export type MapThumbnailVariant = "wide" | "square";
export interface MapThumbnailDimensions {
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
  /** 정본 파일 이름의 렌더 버전 뒤 표식. wide 는 `route-v2-`, square 는 `route-v2-sq-`. */
  fileInfix: string;
}
export const MAP_THUMBNAIL_DIMENSIONS: Record<MapThumbnailVariant, MapThumbnailDimensions> = {
  wide: {
    width: MAP_THUMBNAIL_WIDTH,
    height: MAP_THUMBNAIL_HEIGHT,
    viewportWidth: MAP_THUMBNAIL_VIEWPORT_WIDTH,
    viewportHeight: MAP_THUMBNAIL_VIEWPORT_HEIGHT,
    fileInfix: `${MAP_THUMBNAIL_RENDER_VERSION}-`,
  },
  square: {
    width: MAP_THUMBNAIL_SQUARE_SIZE,
    height: MAP_THUMBNAIL_SQUARE_SIZE,
    viewportWidth: MAP_THUMBNAIL_SQUARE_VIEWPORT_SIZE,
    viewportHeight: MAP_THUMBNAIL_SQUARE_VIEWPORT_SIZE,
    fileInfix: `${MAP_THUMBNAIL_RENDER_VERSION}-sq-`,
  },
};
const MAP_THUMBNAIL_MAX_BYTES = 1024 * 1024;
const MAP_THUMBNAIL_CAPTURE_TIMEOUT_MS = 20_000;
/** 공개 지도 조회는 5초 뒤 다시 시도한다. 두 번 넘게 실패가 이어지면 썸네일을 포기한다. */
const MAP_LOOKUP_FAILURE_SETTLE_MS = 12_000;
const MAP_THUMBNAIL_IMAGE_WAIT_MS = 8_000;
const MAP_THUMBNAIL_PROCESS_TIMEOUT_MS = 30_000;
const MAP_THUMBNAIL_WEBP_QUALITIES = [0.85, 0.78, 0.7, 0.62, 0.52, 0.4, 0.28, 0.16];
type MapThumbnailPhase = "capture" | "encode" | "prepare" | "finalize";
interface CaptureSlot {
  token: symbol;
  identity: string;
}

let activeCaptureToken: symbol | null = null;
const waitingCaptureTokens: symbol[] = [];
const captureCallbacks = new Map<symbol, () => void>();
let webpCaptureSupported: boolean | null = null;

function disableWebpCapture() {
  webpCaptureSupported = false;
  // 이미 대기 중인 카드도 같은 unsupported 인코딩을 반복하지 않게 즉시 큐에서 제거한다.
  waitingCaptureTokens.splice(0, waitingCaptureTokens.length);
  captureCallbacks.clear();
}

function advanceCaptureQueue() {
  if (activeCaptureToken) return;
  while (waitingCaptureTokens.length > 0) {
    const token = waitingCaptureTokens.shift()!;
    const callback = captureCallbacks.get(token);
    if (!callback) continue;
    activeCaptureToken = token;
    callback();
    return;
  }
}

function requestCaptureSlot(token: symbol, callback: () => void): () => void {
  captureCallbacks.set(token, callback);
  if (activeCaptureToken !== token && !waitingCaptureTokens.includes(token)) {
    waitingCaptureTokens.push(token);
  }
  advanceCaptureQueue();
  return () => releaseCaptureSlot(token);
}

function releaseCaptureSlot(token: symbol) {
  captureCallbacks.delete(token);
  const waitingIndex = waitingCaptureTokens.indexOf(token);
  if (waitingIndex >= 0) waitingCaptureTokens.splice(waitingIndex, 1);
  if (activeCaptureToken === token) activeCaptureToken = null;
  advanceCaptureQueue();
}

interface ActivityRouteThumbnailProps {
  allowCapture?: boolean;
  captureOnly?: boolean;
  /** 정본 URL을 확보했거나 이번 화면에서 더 만들 수 없다고 판단되면 호출된다(앱 임베드 완료 신호). */
  onSettled?: () => void;
  serverPublishedImage?: boolean;
  activityId: string;
  segmentEffortCount?: number;
  photoCount?: number;
  userId: string;
  polyline: string;
  encodedPolylineParts?: string[];
  mapImageUrl?: string | null;
  /** 정사각 정본 이미지(`activities/{id}.mapImageSquareUrl`). square 표시에서만 쓴다. */
  squareImageUrl?: string | null;
  visibility: "everyone" | "friends" | "followers" | "private";
  contentRevision?: number | null;
  contentSelectedRevision?: number | null;
  priority?: boolean;
  layout?: "desktop" | "mobile";
  /** Disable the legacy mobile side bleed when media already owns its full card inset. */
  mobileFullBleed?: boolean;
  /** square 는 wide 와 다른 정사각 정본(`route-v2-sq-`)을 쓰고 발행한다. wide 정본 키는 절대 쓰지 않는다. */
  shape?: "wide" | "square";
  /** 표시 모양 외의 정본도 같은 공개 경로에서 발행한다. */
  publishBothShapes?: boolean;
  /** false 면 화면 밖이다. 데이터는 유지하고 Mapbox 지도만 내린다(WebGL 컨텍스트 반환). */
  onScreen?: boolean;
  /** The home feed's authorized discovery response supplied this preview. */
  feedPreviewApproval?: FeedMapPreviewApproval;
}

const ROUTE_SNAPSHOT_LIMIT = 50;
let routeSnapshotOwner: string | null = null;
const routeSnapshots = new Map<string, string>();

/**
 * 실시간 지도를 한 번 그린 결과를 세션 메모리(blob URL)에 둔다. 키는 검증된 공개 경로·revision 이라
 * 공개 상태가 바뀌면 다른 키가 되어 다시 그린다. 계정이 바뀌면 전부 버린다.
 */
function readRouteSnapshot(owner: string, key: string): string | null {
  if (routeSnapshotOwner !== owner) return null;
  const url = routeSnapshots.get(key);
  if (!url) return null;
  routeSnapshots.delete(key); routeSnapshots.set(key, url);
  return url;
}

function storeRouteSnapshot(owner: string, activityId: string, key: string, url: string) {
  if (routeSnapshotOwner !== owner) {
    routeSnapshots.forEach(stale => URL.revokeObjectURL(stale));
    routeSnapshots.clear();
    routeSnapshotOwner = owner;
  }
  for (const [existingKey, existingUrl] of routeSnapshots) {
    if (existingKey.startsWith(`${activityId}:`) && existingKey !== key) { URL.revokeObjectURL(existingUrl); routeSnapshots.delete(existingKey); }
  }
  routeSnapshots.set(key, url);
  while (routeSnapshots.size > ROUTE_SNAPSHOT_LIMIT) {
    const [oldestKey, oldestUrl] = routeSnapshots.entries().next().value as [string, string];
    URL.revokeObjectURL(oldestUrl); routeSnapshots.delete(oldestKey);
  }
}

/**
 * 현재 경로와 렌더 버전으로 만든 canonical 캡처만 이미지로 재사용한다. 그 외에는
 * 로그인 여부와 무관하게 같은 RouteMap을 표시한다. 활동을 볼 수 있는 첫 viewer가
 * 고정 해상도 WebP를 저장하고, 잘못된 이미지는 주인이 지운다.
 */
export default function ActivityRouteThumbnail(props: ActivityRouteThumbnailProps) {
  // Re-evaluate the SDK session on auth changes even when the public map hook is unmounted.
  useAuth();
  const services = useFirebaseServices();
  const embedded = services.scope === "embedded";
  const telemetry = useMemo(() => createActivityThumbnailTelemetry(
    props.shape ?? "wide",
    props.captureOnly ? "detail_capture" : embedded ? "embed" : props.layout === "mobile" ? "mobile_feed" : "card",
    embedded ? services.firestore.app : undefined,
  ), [embedded, props.activityId, props.captureOnly, props.layout, props.shape, services]);
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!host.current) return;
    const markSeen = () => {
      if (telemetry.start()) telemetry.begin("previewMs");
    };
    if (typeof IntersectionObserver === "undefined") { setVisible(true); markSeen(); return; }
    const observer = new IntersectionObserver(([entry]) => {
      const intersecting = !!entry?.isIntersecting;
      setVisible(intersecting);
      if (intersecting) markSeen();
    }, { rootMargin: "0px" });
    observer.observe(host.current); return () => observer.disconnect();
  }, [telemetry]);
  // 피드가 이 뷰어 기준으로 이미 확인해 보낸 미리보기. 표시 모양에 맞는 저장 이미지만 본다(정본 컴포넌트와 같은 규칙).
  // 상세 캡처는 실시간 공개 지도만 쓴다.
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const approval = props.feedPreviewApproval;
  const feedPreviewAllowed = approval?.uid === (viewer?.uid ?? null) && approval.signedInAt === signedInAt
    && services.isSessionApproved?.(viewer) !== false && !props.captureOnly;
  const feedImageUrl = props.shape === "square" ? props.squareImageUrl : props.mapImageUrl;
  const hasFeedPreview = !!(feedImageUrl || props.polyline || props.encodedPolylineParts?.length);
  const feedWithoutRoute = feedPreviewAllowed && !hasFeedPreview;
  const { onSettled } = props;
  useEffect(() => {
    if ((feedPreviewAllowed && visible) || feedWithoutRoute) telemetry.end("previewMs");
    if (feedWithoutRoute) telemetry.finish("fallback", "no_route");
  }, [feedPreviewAllowed, feedWithoutRoute, visible, telemetry]);
  useEffect(() => {
    if (feedWithoutRoute) onSettled?.();
  }, [feedWithoutRoute, onSettled]);

  const captureFeedThumbnail = resolveActivityMapThumbnailRevision(props.contentRevision, props.contentSelectedRevision).kind === "managed"
    || (!!props.encodedPolylineParts?.length && props.contentRevision === null && props.contentSelectedRevision === null);
  return <div ref={host} aria-hidden={props.captureOnly ? true : undefined}
    className={props.captureOnly ? "absolute inset-0 pointer-events-none" : undefined}>
    {feedPreviewAllowed
      ? hasFeedPreview
        ? <ActivityRouteThumbnailPublication {...props} onScreen={visible}
          allowCapture={captureFeedThumbnail} feedApproved telemetry={telemetry} />
        : <MapUnavailableNotice />
      : <VerifiedActivityRouteThumbnail {...props} onScreen={visible} telemetry={telemetry} />}
  </div>;
}

function MapUnavailableNotice({ failed = false }: { failed?: boolean }) {
  const { t } = useTranslation("activity");
  return <Text as="div" variant="bodySmall" tone="secondary" role="status" style={{ padding: "var(--dim-item-gap)" }}>
    {t(failed ? "mapPreview.liveFailed" : "mapPreview.liveUnavailable")}
  </Text>;
}

function VerifiedActivityRouteThumbnail(props: ActivityRouteThumbnailProps & { onScreen: boolean; telemetry: ActivityThumbnailTelemetry }) {
  const { activityId, onScreen, telemetry } = props;
  const [seenActivityId, setSeenActivityId] = useState<string | null>(null);
  useEffect(() => {
    if (onScreen) setSeenActivityId(activityId);
  }, [activityId, onScreen]);
  // Keep verification and its revocation signals for the mounted card. Mapbox still follows the viewport.
  const { maps, failed } = usePublicActivityMaps([activityId], onScreen || seenActivityId === activityId, onScreen);
  const map = maps[activityId];
  const mapResolved = Object.prototype.hasOwnProperty.call(maps, activityId);
  const hasRoute = !!(map && (map.mapPreview.encodedPolyline || map.mapPreview.encodedPolylineParts?.length
    || (props.shape === "square" ? map.mapPreview.squareImageUrl : map.mapPreview.imageUrl)));
  const { onSettled } = props;
  // 조회 실패는 잠시 뒤 다시 시도하므로 완료로 보지 않는다. 서버가 경로 없음을 확정했을 때만 알린다.
  const settledWithoutRoute = !hasRoute && mapResolved;
  useEffect(() => {
    if (map || settledWithoutRoute) telemetry.end("previewMs");
    if (settledWithoutRoute) {
      telemetry.finish("fallback", "no_route");
    } else if (failed && !hasRoute) {
      const timeout = globalThis.setTimeout(() => {
        telemetry.end("previewMs");
        telemetry.finish("fallback", "preview_failed");
      }, MAP_LOOKUP_FAILURE_SETTLE_MS);
      return () => globalThis.clearTimeout(timeout);
    }
  }, [map, settledWithoutRoute, failed, hasRoute, telemetry]);
  useEffect(() => {
    if (settledWithoutRoute) { onSettled?.(); return; }
    if (!failed || hasRoute || !onSettled) return;
    // 실패가 재시도 뒤에도 이어지면 앱이 다음 카드로 넘어가도록 완료를 알린다.
    const timeoutId = globalThis.setTimeout(onSettled, MAP_LOOKUP_FAILURE_SETTLE_MS);
    return () => globalThis.clearTimeout(timeoutId);
  }, [settledWithoutRoute, failed, hasRoute, onSettled]);
  if (map && hasRoute) {
    return <ActivityRouteThumbnailPublication {...props} key={map.revision}
      serverPublishedImage polyline={map.mapPreview.encodedPolyline ?? ""}
      encodedPolylineParts={map.mapPreview.encodedPolylineParts} mapImageUrl={map.mapPreview.imageUrl}
      squareImageUrl={map.mapPreview.squareImageUrl}
      contentRevision={map.contentRevision} contentSelectedRevision={map.contentSelectedRevision}
      allowCapture={map.contentRevision !== undefined && map.contentSelectedRevision !== undefined} />;
  }
  if (props.captureOnly) return null;
  if (failed || mapResolved) return <MapUnavailableNotice failed={failed} />;
  return <div className={props.shape === "square" ? "aspect-square" : "aspect-[var(--feed-thumb-aspect)]"} aria-hidden="true"><MapThumbnailSkeleton /></div>;
}

type CanonicalActivityRouteThumbnailProps = ActivityRouteThumbnailProps & {
  telemetry?: ActivityThumbnailTelemetry;
  feedApproved?: boolean;
  markerRead?: ReturnType<ReturnType<typeof createPublicActivityClient>["createMapMarkerRead"]>;
};

function ActivityRouteThumbnailPublication(props: CanonicalActivityRouteThumbnailProps) {
  const { shape = "wide", onSettled, publishBothShapes, allowCapture, encodedPolylineParts, polyline,
    feedApproved, mapImageUrl, squareImageUrl, activityId, contentRevision, contentSelectedRevision,
    photoCount, segmentEffortCount } = props;
  const services = useFirebaseServices();
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const route = encodedPolylineParts?.join("\0") ?? polyline;
  const markerRead = useMemo(
    () => createPublicActivityClient(services).createMapMarkerRead(activityId),
    [services, viewer, signedInAt, activityId, contentRevision, contentSelectedRevision, route, photoCount, segmentEffortCount],
  );
  const primaryImageUrl = shape === "wide" ? mapImageUrl : squareImageUrl;
  const companionImageUrl = shape === "wide" ? squareImageUrl : mapImageUrl;
  const publishCompanion = publishBothShapes && allowCapture && !!(polyline || encodedPolylineParts?.length)
    && !(feedApproved && !encodedPolylineParts && companionImageUrl);
  const [primarySettled, setPrimarySettled] = useState(false);
  const [companionSettled, setCompanionSettled] = useState(false);
  const settlePrimary = useCallback(() => setPrimarySettled(true), []);
  const settleCompanion = useCallback(() => setCompanionSettled(true), []);
  useEffect(() => {
    if (publishCompanion && primarySettled && companionSettled) onSettled?.();
  }, [publishCompanion, primarySettled, companionSettled, onSettled]);

  return <>
    <CanonicalActivityRouteThumbnail {...props} markerRead={markerRead}
      allowCapture={allowCapture && !(feedApproved && !encodedPolylineParts && primaryImageUrl)}
      onSettled={publishCompanion && onSettled ? settlePrimary : onSettled} />
    {publishCompanion && <CanonicalActivityRouteThumbnail {...props} shape={shape === "wide" ? "square" : "wide"}
      markerRead={markerRead} captureOnly telemetry={undefined} onSettled={onSettled ? settleCompanion : undefined} />}
  </>;
}

export function CanonicalActivityRouteThumbnail({
  allowCapture = true,
  captureOnly = false,
  serverPublishedImage = false,
  onSettled,
  activityId,
  segmentEffortCount,
  photoCount,
  userId,
  polyline,
  encodedPolylineParts,
  mapImageUrl,
  squareImageUrl,
  visibility,
  contentRevision,
  contentSelectedRevision,
  priority = false,
  layout = "desktop",
  mobileFullBleed = true,
  shape = "wide",
  onScreen = true,
  telemetry,
  feedApproved = false,
  markerRead,
}: CanonicalActivityRouteThumbnailProps) {
  const { t } = useTranslation("activity");
  const { user } = useAuth();
  // 임베드는 별도 Firebase app 을 쓴다 — 싱글턴 대신 주입된 서비스(#847).
  const services = useFirebaseServices();
  const containerRef = useRef<HTMLDivElement>(null);
  const captureRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  // 앱이 백그라운드로 가면(숨은 웹뷰) WebGL 그리기가 멈춰 검정 캔버스가 찍힌다 — 보일 때만 캡처한다(#2306).
  const pageVisible = usePageVisible();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const variant: MapThumbnailVariant = shape === "square" ? "square" : "wide";
  const dimensions = MAP_THUMBNAIL_DIMENSIONS[variant];
  // 표시 모양에 맞는 정본만 받는다. square 에 wide 이미지를, wide 에 square 이미지를 쓰지 않는다.
  const storedImageUrl = variant === "square" ? squareImageUrl : mapImageUrl;
  const routeParts = useMemo(() => encodedPolylineParts?.map(part => decodeTrack(part, 200)), [encodedPolylineParts]);
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null);
  const [timedOutImageUrl, setTimedOutImageUrl] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(storedImageUrl ?? null);
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null);
  const [captureSlot, setCaptureSlot] = useState<CaptureSlot | null>(null);
  const [captureEndedIdentity, setCaptureEndedIdentity] = useState<string | null>(null);
  const captureResult = useRef<{ identity: string; outcome: "captured" | "failed"; reason?: ThumbnailReason } | null>(null);
  const [derivedKey, setDerivedKey] = useState<CanonicalMapThumbnailKey | null>(null);
  const [resolvedKeyIdentity, setResolvedKeyIdentity] = useState<string | null>(null);
  const captured = useRef(false);
  const mounted = useRef(true);
  const activeCanonicalKey = useRef("");
  const revisionState = useMemo(
    () => resolveActivityMapThumbnailRevision(contentRevision, contentSelectedRevision),
    [contentRevision, contentSelectedRevision],
  );
  const revisionIdentity = revisionState.kind === "managed"
    ? `managed:${revisionState.headRevision}:${revisionState.selectedRevision}`
    : revisionState.kind;

  const routeSource = encodedPolylineParts?.length
    ? `parts\0${JSON.stringify(encodedPolylineParts.map(part => part.trim()))}`
    : polyline.trim();
  const multipart = !!encodedPolylineParts?.length;
  const keyIdentity = `${activityId}:${routeSource}:${revisionIdentity}`;
  const currentViewer = services.auth.currentUser;
  const signedInAt = currentViewer?.metadata?.lastSignInTime;
  const markers = useMemo(
    () => markerRead ?? createPublicActivityClient(services).createMapMarkerRead(activityId),
    [markerRead, services, currentViewer, signedInAt, activityId, keyIdentity, segmentEffortCount, photoCount],
  );
  const snapshotOwner = user?.uid ?? "anonymous";
  const liveHost = useRef<HTMLDivElement>(null);
  const liveScope = useMemo(() => ({ keyIdentity, services, currentViewer, signedInAt }), [keyIdentity, services, currentViewer, signedInAt]);
  const activeLiveScope = useRef(liveScope);
  activeLiveScope.current = liveScope;
  const [liveResult, setLiveResult] = useState<{ key: string; outcome: "live" | "fallback" } | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(() => readRouteSnapshot(snapshotOwner, keyIdentity));
  const [loadedSnapshotUrl, setLoadedSnapshotUrl] = useState<string | null>(null);
  useEffect(() => { setSnapshotUrl(readRouteSnapshot(snapshotOwner, keyIdentity)); }, [snapshotOwner, keyIdentity]);
  const handleLiveMapLoad = useCallback(async (map?: MapboxMap) => {
    if (telemetry?.active()) telemetry.end("liveMapMs");
    setLiveResult({ key: keyIdentity, outcome: "live" });
    const host = liveHost.current;
    const canvas = host?.querySelector("canvas");
    if (!canvas) {
      if (encodedPolylineParts) setLiveResult({ key: keyIdentity, outcome: "fallback" });
      return;
    }
    const viewer = services.auth.currentUser;
    const stillCurrent = () => mounted.current && activeLiveScope.current === liveScope
      && liveHost.current === host && services.auth.currentUser === viewer && viewer?.metadata?.lastSignInTime === liveScope.signedInAt
      && services.isSessionApproved?.(viewer) !== false;
    try {
      let output = canvas;
      // Disconnected previews are local snapshots without a stored image.
      if (encodedPolylineParts && (segmentEffortCount ?? 0) > 0 && map) {
        const { width, height } = canvas;
        const projection = captureThumbnailProjection(map, canvas, { sourceX: 0, sourceY: 0, sourceWidth: width, sourceHeight: height });
        if (projection) {
          output = document.createElement("canvas");
          output.width = width;
          output.height = height;
          output.getContext("2d")?.drawImage(canvas, 0, 0);
          const medals = await markers.mapMedals().catch(error => {
            if (stillCurrent()) logClientError("ActivityRouteThumbnail.medals", error, { activityId }, services, viewer, "", stillCurrent);
            return [];
          });
          if (!stillCurrent()) return;
          drawMapThumbnailMedals(output, projection, pinMedalsToDisplayedRoute(medals, routeParts ?? [routeTrackSlots(polyline)]));
        }
      }
      output.toBlob(blob => {
        if (!stillCurrent()) return;
        if (!blob) {
          setLiveResult({ key: keyIdentity, outcome: "fallback" });
          return;
        }
        const url = URL.createObjectURL(blob);
        storeRouteSnapshot(snapshotOwner, activityId, keyIdentity, url);
        // 스냅샷으로 바꿔 Mapbox 지도(WebGL)를 바로 내린다.
        setSnapshotUrl(url);
      }, "image/webp", 0.85);
    } catch (error) {
      if (stillCurrent()) {
        setLiveResult({ key: keyIdentity, outcome: "fallback" });
        logClientError("ActivityRouteThumbnail.routeSnapshot", error, { activityId }, services, viewer, "", stillCurrent);
      }
    }
  }, [activityId, encodedPolylineParts, keyIdentity, liveScope, markers, polyline, routeParts, segmentEffortCount, services, snapshotOwner, telemetry]);
  const handleLiveFallback = useCallback(() => {
    if (telemetry?.active()) telemetry.end("liveMapMs");
    setLiveResult({ key: keyIdentity, outcome: "fallback" });
  }, [keyIdentity, telemetry]);
  const setLiveHost = useCallback((host: HTMLDivElement | null) => {
    liveHost.current = host;
    if (host) telemetry?.begin("liveMapMs");
  }, [telemetry]);
  const canonicalKey = derivedKey?.activityId === activityId
    && derivedKey.routeSource === routeSource
    && derivedKey.revisionIdentity === revisionIdentity
    && derivedKey.variant === variant
    ? derivedKey
    : null;
  const canonicalFileName = canonicalKey?.fileName ?? "";
  const canonicalVersion = canonicalKey?.sourceHash ?? "";
  const captureIdentity = `${canonicalFileName}:${canonicalVersion}:${revisionIdentity}`;
  activeCanonicalKey.current = captureIdentity;
  const publishedMultipart = !routeSource && (serverPublishedImage || feedApproved) && revisionState.kind !== "invalid"
    ? {
      activityId, variant,
      selectedRevision: revisionState.kind === "managed" ? revisionState.selectedRevision : undefined,
      allowVersioned: feedApproved && contentRevision === undefined && contentSelectedRevision === undefined,
    }
    : undefined;
  const canonicalImageUrl = isCanonicalMapThumbnailUrl(
    imageUrl,
    userId,
    canonicalFileName,
    services.firestore.app.options.storageBucket,
    // 서버가 승인한 같은 리비전의 가로 정본은 미리보기 단순화가 바뀌어도 재사용한다.
    !multipart && serverPublishedImage && variant === "wide" && revisionState.kind === "managed"
      ? `${activityId}.r${revisionState.selectedRevision}` : undefined,
    !multipart && feedApproved && revisionState.kind === "legacy" ? { activityId, variant } : undefined,
    publishedMultipart,
  ) && imageUrl !== failedImageUrl ? imageUrl : null;
  const imageLoaded = !!canonicalImageUrl && loadedImageUrl === canonicalImageUrl;
  const setImageRef = useCallback((image: HTMLImageElement | null) => {
    imageRef.current = image;
    // 캐시 이미지는 ref가 연결되기 전에 로딩이 끝날 수 있다.
    if (image) {
      telemetry?.begin("imageMs");
      setLoadedImageUrl(image.complete && image.naturalWidth > 0 ? canonicalImageUrl : null);
    }
  }, [canonicalImageUrl, telemetry]);

  useEffect(() => {
    if (!visible || !canonicalImageUrl || imageLoaded || timedOutImageUrl === canonicalImageUrl) return;
    const timeoutId = globalThis.setTimeout(() => setTimedOutImageUrl(canonicalImageUrl), MAP_THUMBNAIL_IMAGE_WAIT_MS);
    return () => globalThis.clearTimeout(timeoutId);
  }, [visible, canonicalImageUrl, imageLoaded, timedOutImageUrl]);

  useEffect(() => { setImageUrl(storedImageUrl ?? null); }, [storedImageUrl]);
  useEffect(() => {
    let cancelled = false;
    setDerivedKey(null);
    telemetry?.begin("keyMs");
    void deriveCanonicalMapThumbnailKey(activityId, routeSource, multipart, revisionState, variant).then((key) => {
      if (!cancelled) {
        telemetry?.end("keyMs");
        setDerivedKey(key);
        setResolvedKeyIdentity(keyIdentity);
      }
    }).catch((error) => {
      if (!cancelled) {
        telemetry?.end("keyMs");
        setResolvedKeyIdentity(keyIdentity);
        logClientError("ActivityRouteThumbnail.deriveKey", error, { activityId });
      }
    });
    return () => { cancelled = true; };
  }, [activityId, routeSource, multipart, revisionState, keyIdentity, variant, telemetry]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    captured.current = false;
  }, [canonicalFileName, canonicalVersion, revisionIdentity, user?.uid]);

  // 활동을 볼 수 있는 누구나 첫 썸네일을 발행한다(잘못된 이미지는 주인이 지운다).
  // 실제 접근 권한은 prepare/finalize callable이 최신 서버 상태로 최종 강제한다.
  const mayCapture = revisionState.kind !== "invalid" && (visibility === "everyone" || !!user);
  const needsCapture = allowCapture && mayCapture && webpCaptureSupported !== false && !!canonicalKey && !canonicalImageUrl;
  // 정본이 있거나, 키 계산이 끝났는데 캡처 대상이 아니거나, 이번 캡처 시도가 정본 없이 끝나면 완료로 본다.
  const segmentedPreviewReady = !encodedPolylineParts || captureOnly
    || (!!snapshotUrl && loadedSnapshotUrl === snapshotUrl)
    || (liveResult?.key === keyIdentity && liveResult.outcome === "fallback");
  const settled = !!canonicalImageUrl
    || (resolvedKeyIdentity === keyIdentity && !needsCapture && segmentedPreviewReady)
    || (needsCapture && captureEndedIdentity === captureIdentity && !captureSlot);
  useEffect(() => {
    if (!telemetry) return;
    const result = captureResult.current?.identity === captureIdentity ? captureResult.current : null;
    const imageTimedOut = !!canonicalImageUrl && timedOutImageUrl === canonicalImageUrl;
    const storedUrlFailed = !!failedImageUrl && failedImageUrl === storedImageUrl;
    if (canonicalImageUrl && (imageLoaded || captureOnly)) {
      telemetry.end("imageMs");
      const outcome = result?.outcome === "captured" ? "captured" : "stored";
      telemetry.finish(outcome, storedUrlFailed ? "stored_url_failed" : outcome === "stored" ? "stored_image"
        : storedImageUrl ? "key_mismatch" : "missing_image", storedUrlFailed);
      return;
    }
    if (imageTimedOut) telemetry.end("imageMs");
    if (!imageTimedOut && canonicalImageUrl) return;
    const liveOutcome = snapshotUrl ? "live" : liveResult?.key === keyIdentity ? liveResult.outcome : null;
    // Visible map rendering and hidden capture are concurrent. Capture completion
    // controls the host callback, while analytics records the first visible result.
    if (captureOnly ? !settled : !onScreen || !liveOutcome) return;
    const reason = result?.reason ?? (imageTimedOut ? "image_timeout" : storedUrlFailed ? "stored_url_failed"
      : failedImageUrl ? "captured_url_failed"
      : !allowCapture ? "capture_not_allowed"
        : webpCaptureSupported === false ? "webp_unsupported" : storedImageUrl ? "key_mismatch"
          : liveOutcome === "fallback" ? "map_unavailable" : "missing_image");
    telemetry.finish(liveOutcome ?? "fallback", reason, storedUrlFailed);
  }, [telemetry, captureIdentity, canonicalImageUrl, imageLoaded, captureOnly, failedImageUrl, timedOutImageUrl,
    settled, onScreen, snapshotUrl, liveResult, keyIdentity, allowCapture, storedImageUrl, captureEndedIdentity]);
  useEffect(() => {
    if (settled) onSettled?.();
  }, [settled, onSettled]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [canonicalImageUrl, needsCapture]);

  useEffect(() => {
    if (!(captureOnly ? onScreen : visible) || !pageVisible || !needsCapture || captured.current) return;
    const requestedSlot: CaptureSlot = {
      token: Symbol(captureIdentity),
      identity: captureIdentity,
    };
    const release = requestCaptureSlot(requestedSlot.token, () => {
      telemetry?.begin("mapMs");
      setCaptureSlot(requestedSlot);
    });
    return () => {
      release();
      setCaptureSlot((current) => current === requestedSlot ? null : current);
    };
  }, [captureOnly, onScreen, visible, pageVisible, needsCapture, canonicalFileName, canonicalVersion, captureIdentity, telemetry]);

  useEffect(() => {
    if (!captureSlot) return;
    const timeoutId = globalThis.setTimeout(() => {
      if (captured.current) return;
      captured.current = true;
      telemetry?.end("mapMs");
      captureResult.current = { identity: captureSlot.identity, outcome: "failed", reason: "capture_timeout" };
      releaseCaptureSlot(captureSlot.token);
      setCaptureSlot((current) => current === captureSlot ? null : current);
      setCaptureEndedIdentity(captureSlot.identity);
      logClientError("ActivityRouteThumbnail.captureMap", new Error("map-thumbnail/map-load-timeout"), { activityId, phase: "capture" }, services);
    }, MAP_THUMBNAIL_CAPTURE_TIMEOUT_MS);
    return () => globalThis.clearTimeout(timeoutId);
  }, [activityId, captureSlot, services, telemetry]);

  const handleMapLoad = useCallback(async (map?: MapboxMap) => {
    const ownedSlot = captureSlot;
    if (captured.current || !needsCapture || ownedSlot?.identity !== captureIdentity) return;
    const mapCanvas = captureRef.current?.querySelector("canvas");
    if (isDocumentHidden()) {
      // 숨은 문서에서는 찍지 않는다. 슬롯을 내려 지도를 치우고, 다시 보이면 새 슬롯으로 처음부터 찍는다.
      releaseCaptureSlot(ownedSlot.token);
      if (mounted.current) setCaptureSlot((current) => current === ownedSlot ? null : current);
      return;
    }
    captured.current = true;
    telemetry?.end("mapMs");
    telemetry?.begin("captureMs");

    const viewer = services.auth.currentUser;
    const stillCurrent = () => mounted.current && activeCanonicalKey.current === captureIdentity
      && activeLiveScope.current === liveScope && services.auth.currentUser === viewer
      && viewer?.metadata?.lastSignInTime === liveScope.signedInAt && services.isSessionApproved?.(viewer) !== false;
    let phase: MapThumbnailPhase = "capture";
    try {
      if (!mapCanvas) throw new Error("map-thumbnail/canvas-not-found");
      // 보이는 상태에서 WebGL 문맥을 잃으면 기다려도 돌아온다는 보장이 없다. 실패로 정착시켜 호스트가 다시 시도하게 한다.
      if (isMapCanvasContextLost(mapCanvas)) throw new Error("map-thumbnail/webgl-context-lost");
      const snapshot = copyCanonicalMapThumbnailCanvas(mapCanvas, dimensions);
      // 빈(한 가지 색) 캔버스는 정본으로 올리지 않는다 — 검정 썸네일이 남으면 다시 만들어지지 않는다(#2306).
      if (isBlankMapThumbnailCanvas(snapshot)) throw new Error("map-thumbnail/blank-capture");
      const projection = captureThumbnailProjection(map, mapCanvas,
        getCanonicalMapThumbnailCrop(mapCanvas.width, mapCanvas.height, dimensions));
      telemetry?.end("captureMs");

      // WebGL 픽셀 복사가 끝나는 즉시 다음 카드가 캡처할 수 있게 슬롯을 넘긴다.
      releaseCaptureSlot(ownedSlot.token);
      if (mounted.current) {
        setCaptureSlot((current) => current === ownedSlot ? null : current);
      }

      if (!stillCurrent()) return;
      let mapProjection = variant === "wide" ? projection : undefined;
      if ((segmentEffortCount ?? 0) > 0 || (photoCount ?? 0) > 0) {
        const { photoPositions, medals } = await markers.mapMarkers();
        if (!stillCurrent()) return;
        // Marker data augments this first image. It never changes the canonical key.
        if (photoPositions.length || medals.length) {
          if (!projection) throw new Error("map-thumbnail/marker-projection-missing");
          drawMapThumbnailPhotos(snapshot, projection, photoPositions);
          const placed = pinMedalsToDisplayedRoute(medals, routeParts ?? [routeTrackSlots(polyline)]);
          if (drawMapThumbnailMedals(snapshot, projection, placed) && mapProjection) mapProjection += ";medals";
        }
      }
      phase = "encode";
      telemetry?.begin("encodeMs");
      const blob = await withTimeout(
        createCanonicalMapThumbnailBlob(snapshot),
        MAP_THUMBNAIL_PROCESS_TIMEOUT_MS,
        "map-thumbnail/encode-timeout",
      );
      const imageBase64 = await blobToBase64(blob);
      telemetry?.end("encodeMs");

      phase = "prepare";
      telemetry?.begin("uploadMs");
      const expectedHeadRevision = revisionState.kind === "managed"
        ? revisionState.headRevision
        : undefined;
      // 앱이 임베드 세션을 거절하면 SDK 로그인이 남아 있어도 더 보내지 않는다.
      const prepared = await prepareActivityMapThumbnailUpload(
        services,
        activityId,
        canonicalFileName,
        expectedHeadRevision,
        variant,
        stillCurrent,
      );
      if (prepared.expectedFileName !== canonicalFileName) {
        throw new Error("map-thumbnail/stale-prepare");
      }
      if (expectedHeadRevision != null && prepared.expectedHeadRevision !== expectedHeadRevision) {
        throw new Error("map-thumbnail/stale-prepare");
      }

      if (!stillCurrent()) return;
      phase = "finalize";
      const finalized = await finalizeActivityMapThumbnailUpload(
        services,
        activityId,
        canonicalFileName,
        imageBase64,
        expectedHeadRevision,
        variant,
        stillCurrent,
        mapProjection,
      );
      if (!stillCurrent()) return;
      captureResult.current = { identity: captureIdentity, outcome: "captured" };
      setImageUrl(finalized.mapImageUrl);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message !== "account_changed" && shouldReportMapCaptureError(err)) {
        logClientError("ActivityRouteThumbnail.captureMap", err, { activityId, phase }, services, viewer, "", stillCurrent);
      }
      if (!stillCurrent()) return;
      const reason = message.includes("webp-unsupported") ? "webp_unsupported" : message.endsWith("-timeout") ? "capture_timeout"
        : message.includes("map-thumbnail/blank-capture") ? "capture_blank"
        : (phase === "prepare" || phase === "finalize") && !shouldReportMapCaptureError(err) ? "upload_rejected" : "capture_failed";
      captureResult.current = { identity: captureIdentity, outcome: "failed", reason };
    } finally {
      telemetry?.end("captureMs");
      telemetry?.end("encodeMs");
      telemetry?.end("uploadMs");
      releaseCaptureSlot(ownedSlot.token);
      if (mounted.current) {
        setCaptureSlot((current) => current === ownedSlot ? null : current);
        setCaptureEndedIdentity(captureIdentity);
      }
    }
  }, [activityId, canonicalFileName, captureIdentity, captureSlot, dimensions, liveScope, markers, needsCapture, photoCount, polyline, routeParts, revisionState, segmentEffortCount, services, variant, telemetry]);

  if (captureOnly) return captureSlot ? renderCaptureViewport() : null;

  const isMobile = layout === "mobile";
  const frameClassName = `block relative group overflow-hidden w-full ${shape === "square" ? "aspect-square" : "aspect-[var(--feed-thumb-aspect)]"}`;
  const frameStyle = { background: "var(--bg-2)" };
  const hoverDim = !isMobile && shape !== "square" && (
    <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
  );

  let content;
  const placeholder = <MapThumbnailSkeleton />;
  const feedRouteBeforeImage = feedApproved && !storedImageUrl;
  const feedPreviewOnly = feedApproved && (!!storedImageUrl || !!encodedPolylineParts);
  const liveRoute = !routeSource ? <MapUnavailableNotice /> : snapshotUrl ? (
    <img key={snapshotUrl} src={snapshotUrl} alt={isMobile ? "" : t("card.routeMapAlt")} className="w-full h-full object-cover"
      onLoad={() => setLoadedSnapshotUrl(snapshotUrl)} onError={handleLiveFallback} />
  ) : visible && onScreen && (feedRouteBeforeImage || resolvedKeyIdentity === keyIdentity) ? (
    <div ref={setLiveHost} className="w-full h-full">
      <Suspense fallback={placeholder}>
        <RouteMap
          key={feedRouteBeforeImage ? undefined : `${canonicalFileName}:${canonicalVersion}:live`}
          polyline={polyline}
          routeParts={routeParts}
          height="w-full h-full"
          fitPadding={16}
          interactive={false}
          rounded={false}
          showRouteEndpoints
          preserveDrawingBuffer
          captureMercator={!!encodedPolylineParts && (segmentEffortCount ?? 0) > 0}
          onLoad={handleLiveMapLoad}
          onFallback={handleLiveFallback}
          onPreviewReady={feedPreviewOnly ? handleLiveFallback : undefined}
          loadingPlaceholder={placeholder}
          previewOnly={feedPreviewOnly}
          fallbackImageUrl={feedApproved || multipart || mapImageUrl === failedImageUrl ? null : mapImageUrl}
        />
      </Suspense>
    </div>
  ) : placeholder;
  if (canonicalImageUrl) {
    content = (
      <>
        {!imageLoaded && <div key="route-preview" className="absolute inset-0">
          {feedRouteBeforeImage || timedOutImageUrl === canonicalImageUrl ? liveRoute : placeholder}
        </div>}
        <img
          key={canonicalImageUrl}
          ref={setImageRef}
          src={canonicalImageUrl}
          alt={isMobile ? "" : t("card.routeMapAlt")}
          className="relative w-full h-full object-cover"
          style={{ opacity: imageLoaded ? 1 : 0 }}
          onLoad={(event) => {
            if (event.currentTarget === imageRef.current) setLoadedImageUrl(canonicalImageUrl);
          }}
          onError={(event) => {
            if (event.currentTarget !== imageRef.current) return;
            telemetry?.end("imageMs");
            setLoadedImageUrl(null);
            setFailedImageUrl(canonicalImageUrl);
          }}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
        />
        {hoverDim}
      </>
    );
  } else {
    content = (
      <>
        {feedRouteBeforeImage ? <div key="route-preview" className="absolute inset-0">{liveRoute}</div> : liveRoute}
        {hoverDim}
      </>
    );
  }

  if (isMobile) {
    return (
      <>
        <div
          ref={containerRef}
          data-map-thumbnail-frame
          className={frameClassName}
          style={{ ...frameStyle, margin: mobileFullBleed ? "0 -16px 10px" : 0, width: mobileFullBleed ? "calc(100% + 32px)" : "100%" }}
        >
          {content}
        </div>
        {captureSlot && renderCaptureViewport()}
      </>
    );
  }

  return (
    <>
      <div ref={containerRef} className="px-4 pb-3">
        <Link
          to={`/activity/${activityId}`}
          data-map-thumbnail-frame
          className={`${frameClassName} rounded-[var(--r-md)]`}
          style={frameStyle}
        >
          {content}
        </Link>
      </div>
      {captureSlot && renderCaptureViewport()}
    </>
  );

  function renderCaptureViewport() {
    return (
      <div
        ref={captureRef}
        aria-hidden="true"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: dimensions.viewportWidth,
          height: dimensions.viewportHeight,
          opacity: 0,
          pointerEvents: "none",
          overflow: "hidden",
        }}
      >
        <Suspense fallback={null}>
          <RouteMap
            key={`${canonicalFileName}:${canonicalVersion}:capture`}
            polyline={polyline}
            routeParts={routeParts}
            height="w-full h-full"
            fitPadding={16}
            interactive={false}
            rounded={false}
            showRouteEndpoints
            preserveDrawingBuffer
            captureMercator
            pixelRatio={MAP_THUMBNAIL_PIXEL_RATIO}
            onLoad={handleMapLoad}
          />
        </Suspense>
      </div>
    );
  }
}

interface CanonicalMapThumbnailKey {
  activityId: string;
  routeSource: string;
  sourceHash: string;
  fileName: string;
  revisionIdentity: string;
  variant: MapThumbnailVariant;
}

export type ActivityMapThumbnailRevision =
  | { kind: "legacy" }
  | { kind: "managed"; headRevision: number; selectedRevision: number }
  | { kind: "invalid" };

export function resolveActivityMapThumbnailRevision(
  contentRevision: unknown,
  contentSelectedRevision: unknown,
): ActivityMapThumbnailRevision {
  const hasHead = contentRevision != null;
  const hasSelected = contentSelectedRevision != null;
  if (!hasHead && !hasSelected) return { kind: "legacy" };
  if (!Number.isSafeInteger(contentRevision)
    || !Number.isSafeInteger(contentSelectedRevision)
    || (contentRevision as number) < 0
    || (contentSelectedRevision as number) < 0
    || (contentSelectedRevision as number) > (contentRevision as number)) {
    return { kind: "invalid" };
  }
  return {
    kind: "managed",
    headRevision: contentRevision as number,
    selectedRevision: contentSelectedRevision as number,
  };
}

export async function getPolylineHash(polyline: string): Promise<string> {
  return hashMapThumbnailSource(polyline.trim());
}

async function hashMapThumbnailSource(routeSource: string): Promise<string> {
  const source = `${MAP_THUMBNAIL_RENDER_VERSION}\0${routeSource}`;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function getCanonicalMapThumbnailFileName(
  activityId: string,
  polyline: string,
  selectedRevision?: number,
): Promise<string> {
  const sourceHash = await getPolylineHash(polyline);
  const revisionSuffix = selectedRevision == null ? "" : `.r${selectedRevision}`;
  return `${activityId}${revisionSuffix}.${MAP_THUMBNAIL_RENDER_VERSION}-${sourceHash.slice(0, 16)}.webp`;
}

async function deriveCanonicalMapThumbnailKey(
  activityId: string,
  routeSource: string,
  multipart: boolean,
  revision: ActivityMapThumbnailRevision,
  variant: MapThumbnailVariant,
): Promise<CanonicalMapThumbnailKey | null> {
  if (revision.kind === "invalid" || !routeSource) return null;
  const sourceHash = await hashMapThumbnailSource(routeSource);
  const revisionIdentity = revision.kind === "managed"
    ? `managed:${revision.headRevision}:${revision.selectedRevision}`
    : revision.kind;
  const revisionSuffix = revision.kind === "managed" ? `.r${revision.selectedRevision}` : "";
  return {
    activityId,
    routeSource,
    sourceHash,
    fileName: `${activityId}${revisionSuffix}.${MAP_THUMBNAIL_DIMENSIONS[variant].fileInfix}${multipart ? "parts-" : ""}${sourceHash.slice(0, 16)}.webp`,
    revisionIdentity,
    variant,
  };
}

export function isCanonicalMapThumbnailUrl(
  url: string | null | undefined,
  userId: string,
  canonicalFileName: string,
  storageBucket: string | undefined,
  publishedRevisionStem?: string,
  approvedFeedPreview?: { activityId: string; variant: MapThumbnailVariant },
  publishedMultipart?: { activityId: string; selectedRevision?: number; variant: MapThumbnailVariant; allowVersioned?: boolean },
): boolean {
  if (!url || !userId || (!canonicalFileName && !publishedMultipart) || !storageBucket) return false;

  try {
    const parsed = new URL(url);
    if (!(
      parsed.protocol === "https:" &&
      parsed.hostname === "firebasestorage.googleapis.com" && !parsed.username && !parsed.password &&
      (parsed.port === "" || parsed.port === "443")
    )) return false;

    const pathMatch = parsed.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
    if (!pathMatch || decodeURIComponent(pathMatch[1]!) !== storageBucket) return false;
    const objectPath = decodeURIComponent(pathMatch[2]!);
    const prefix = `map_thumbnails/${userId}/`;
    if (!objectPath.startsWith(prefix)) return false;
    const fileName = objectPath.slice(prefix.length);
    if (fileName === canonicalFileName || isOwnerReplacementFileName(fileName, canonicalFileName)) return true;
    if (publishedMultipart) {
      const { activityId, selectedRevision, variant, allowVersioned } = publishedMultipart;
      const stem = selectedRevision == null ? activityId : `${activityId}.r${selectedRevision}`;
      if (!fileName.startsWith(stem)) return false;
      const suffix = fileName.slice(stem.length);
      const variantMarker = variant === "square" ? "sq-" : "";
      const revision = allowVersioned ? "(?:\\.r[0-9]+)?" : "";
      return new RegExp(`^${revision}(?:\\.g[0-9a-f]{12})?\\.route-v2-${variantMarker}parts-[0-9a-f]{16}\\.webp$`).test(suffix);
    }
    const feedPrefix = approvedFeedPreview && `${approvedFeedPreview.activityId}.r`;
    if (feedPrefix && fileName.startsWith(feedPrefix)) {
      const suffix = fileName.slice(feedPrefix.length);
      return approvedFeedPreview.variant === "square"
        ? /^[0-9]+(?:\.g[0-9a-f]{12})?\.route-v2-sq-[0-9a-f]{16}\.webp$/.test(suffix)
        : /^[0-9]+(?:\.g[0-9a-f]{12})?\.route-v2-[0-9a-f]{16}\.webp$/.test(suffix);
    }
    if (!publishedRevisionStem || !fileName.startsWith(publishedRevisionStem)) return false;
    return /^(?:\.g[0-9a-f]{12})?\.route-v2-[0-9a-f]{16}\.webp$/.test(fileName.slice(publishedRevisionStem.length));
  } catch {
    return false;
  }
}

/** 주인이 다시 만든 썸네일은 정본 이름에 `.g<12 hex>` 를 끼운 고유 이름을 쓴다(서버 replaceActivityMapThumbnail 과 같은 규칙). */
function isOwnerReplacementFileName(fileName: string, canonicalFileName: string): boolean {
  const marker = `.${MAP_THUMBNAIL_RENDER_VERSION}-`;
  const at = canonicalFileName.lastIndexOf(marker);
  if (at < 0) return false;
  const stem = canonicalFileName.slice(0, at), tail = canonicalFileName.slice(at);
  if (!fileName.startsWith(`${stem}.g`) || !fileName.endsWith(tail)) return false;
  return /^[0-9a-f]{12}$/.test(fileName.slice(stem.length + 2, fileName.length - tail.length));
}

interface CanonicalMapThumbnailCrop {
  sourceX: number;
  sourceY: number;
  sourceWidth: number;
  sourceHeight: number;
}

/**
 * Mapbox GL은 fractional CSS viewport를 올림한 뒤 DPR을 곱해 backing canvas를 만든다.
 * 캡처 DPR을 2로 낮추는 시도가 통하지 않는 기기(예: DPR 3 iOS Safari)도 있으므로,
 * canonical 종횡비를 유지한 중앙 영역을 잡아 고정 해상도로 축소한다.
 * 1 logical px 반올림을 넘는 종횡비 어긋남만 fail-closed한다.
 */
export function getCanonicalMapThumbnailCrop(
  canvasWidth: number,
  canvasHeight: number,
  dimensions: MapThumbnailDimensions = MAP_THUMBNAIL_DIMENSIONS.wide,
): CanonicalMapThumbnailCrop {
  if (
    !Number.isInteger(canvasWidth) ||
    !Number.isInteger(canvasHeight) ||
    canvasWidth < dimensions.width ||
    canvasHeight < dimensions.height
  ) {
    throw new Error(`map-thumbnail/canvas-too-small:${canvasWidth}x${canvasHeight}`);
  }

  // 실제 캡처 DPR — 두 축 모두를 덮는 정수 배율. 요청한 2를 무시하는 기기는 3(iOS)으로 잡힌다.
  const capturedPixelRatio = Math.floor(Math.min(
    canvasWidth / dimensions.viewportWidth,
    canvasHeight / dimensions.viewportHeight,
  ));
  const scale = capturedPixelRatio / MAP_THUMBNAIL_PIXEL_RATIO;
  const sourceWidth = dimensions.width * scale;
  const sourceHeight = dimensions.height * scale;
  const extraWidth = canvasWidth - sourceWidth;
  const extraHeight = canvasHeight - sourceHeight;
  // 남는 폭은 1 logical px 반올림(= DPR device px)까지만. 그 이상이면 다른 뷰포트에서 찍힌 캔버스다.
  if (extraWidth > capturedPixelRatio || extraHeight > capturedPixelRatio) {
    throw new Error(`map-thumbnail/canvas-size-invalid:${canvasWidth}x${canvasHeight}`);
  }

  return {
    sourceX: extraWidth / 2,
    sourceY: extraHeight / 2,
    sourceWidth,
    sourceHeight,
  };
}

/** 문서가 숨어 있으면(앱 백그라운드 등) 지도 캔버스를 찍지 않고 다시 보일 때까지 기다린다. */
export function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState !== "visible";
}

/** 지도 캔버스의 WebGL 문맥을 잃었는지 본다. 잃은 문맥의 버퍼는 검게 읽힌다. */
export function isMapCanvasContextLost(mapCanvas: HTMLCanvasElement): boolean {
  const gl = mapCanvas.getContext("webgl2") ?? mapCanvas.getContext("webgl");
  return gl?.isContextLost?.() === true;
}

const BLANK_CHANNEL_TOLERANCE = 6;
/**
 * 배경색과 다른 화소가 전체의 이 비율 이하이면 빈 캔버스로 본다. 축소 표본은 얇은 경로를 놓치므로
 * 원본 해상도 전체를 훑는다. 2560x914 에 1px 세로선 하나(0.04%)도 빈 것으로 보지 않는다.
 */
const BLANK_MAX_DIFFERENT_RATIO = 0.0001;

/** RGBA 화소 배열이 거의 한 색(검정·투명 포함)인지 본다. 첫 화소를 배경색으로 삼는다. */
export function isUniformPixelData(data: ArrayLike<number>): boolean {
  const total = Math.floor(data.length / 4);
  if (total === 0) return false;
  const channel = (index: number) => data[index] ?? 0;
  const firstTransparent = channel(3) <= BLANK_CHANNEL_TOLERANCE;
  const near = (index: number, offset: number) => Math.abs(channel(index + offset) - channel(offset)) <= BLANK_CHANNEL_TOLERANCE;
  const limit = Math.floor(total * BLANK_MAX_DIFFERENT_RATIO);
  let different = 0;
  for (let i = 0; i < total * 4; i += 4) {
    // 투명 화소끼리는 색 채널과 상관없이 같은 것으로 본다.
    if (firstTransparent && channel(i + 3) <= BLANK_CHANNEL_TOLERANCE) continue;
    if (near(i, 0) && near(i, 1) && near(i, 2) && near(i, 3)) continue;
    if (++different > limit) return false;
  }
  return true;
}

/** 업로드할 캔버스가 거의 한 색인지 본다. 화소를 읽을 수 없으면 빈 것으로 보지 않는다. */
export function isBlankMapThumbnailCanvas(output: HTMLCanvasElement): boolean {
  const { width, height } = output;
  if (width <= 0 || height <= 0) return false;
  let data: ArrayLike<number> | undefined;
  try {
    data = output.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, width, height).data;
  } catch (error) {
    // 읽기 실패는 검사 생략으로 남겨 운영 로그에서 정상 판정과 구분한다.
    logClientError("ActivityRouteThumbnail.blankCheckRead", error, { width, height });
    return false;
  }
  // 크기가 맞지 않으면(읽기 실패·모의 문맥) 판단하지 않는다.
  if (!data || data.length !== width * height * 4) return false;
  return isUniformPixelData(data);
}

export function copyCanonicalMapThumbnailCanvas(
  mapCanvas: HTMLCanvasElement,
  dimensions: MapThumbnailDimensions = MAP_THUMBNAIL_DIMENSIONS.wide,
): HTMLCanvasElement {
  const crop = getCanonicalMapThumbnailCrop(mapCanvas.width, mapCanvas.height, dimensions);
  const output = document.createElement("canvas");
  output.width = dimensions.width;
  output.height = dimensions.height;
  const context = output.getContext("2d");
  if (!context) throw new Error("map-thumbnail/canvas-context-unavailable");

  // DPR 3 캡처는 canonical 해상도로 축소되므로 다운스케일 품질을 명시한다.
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    mapCanvas,
    crop.sourceX,
    crop.sourceY,
    crop.sourceWidth,
    crop.sourceHeight,
    0,
    0,
    dimensions.width,
    dimensions.height,
  );
  return output;
}

export async function createCanonicalMapThumbnailBlob(output: HTMLCanvasElement): Promise<Blob> {
  for (const quality of MAP_THUMBNAIL_WEBP_QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/webp", quality));
    if (!blob) throw new Error("map-thumbnail/webp-encode-failed");
    if (blob.type !== "image/webp") {
      disableWebpCapture();
      throw new Error("map-thumbnail/webp-unsupported");
    }
    webpCaptureSupported = true;
    if (blob.size < MAP_THUMBNAIL_MAX_BYTES) return blob;
  }
  throw new Error("map-thumbnail/webp-too-large");
}

async function prepareActivityMapThumbnailUpload(
  services: CallableServices,
  activityId: string,
  expectedFileName: string,
  expectedHeadRevision?: number,
  variant: MapThumbnailVariant = "wide",
  canContinue?: () => boolean,
): Promise<{ expectedFileName: string; expectedHeadRevision?: number }> {
  return invokeMapThumbnailCoordinator<
    { activityId: string; expectedFileName: string; expectedHeadRevision?: number; variant?: "square"; clientBuild?: string },
    { expectedFileName: string; expectedHeadRevision?: number }
  >(services, "prepareActivityMapThumbnailUpload", {
    activityId,
    expectedFileName,
    ...(import.meta.env.VITE_ORIDER_WEB_BUILD ? { clientBuild: import.meta.env.VITE_ORIDER_WEB_BUILD } : {}),
    ...(expectedHeadRevision != null ? { expectedHeadRevision } : {}),
    // wide 요청은 이전과 같은 payload 를 유지한다(variant 생략 = wide).
    ...(variant === "square" ? { variant } : {}),
  }, canContinue);
}

async function finalizeActivityMapThumbnailUpload(
  services: CallableServices,
  activityId: string,
  expectedFileName: string,
  imageBase64: string,
  expectedHeadRevision?: number,
  variant: MapThumbnailVariant = "wide",
  canContinue?: () => boolean,
  mapProjection?: string,
): Promise<{ mapImageUrl: string }> {
  const data = await invokeMapThumbnailCoordinator<
    { activityId: string; expectedFileName: string; imageBase64: string; mapProjection?: string; expectedHeadRevision?: number; variant?: "square" },
    { mapImageUrl: string }
  >(services, "finalizeActivityMapThumbnailUpload", {
    activityId,
    expectedFileName,
    imageBase64,
    ...(mapProjection ? { mapProjection } : {}),
    ...(expectedHeadRevision != null ? { expectedHeadRevision } : {}),
    ...(variant === "square" ? { variant } : {}),
  }, canContinue);
  if (!data.mapImageUrl) throw new Error("map-thumbnail/finalize-missing-url");
  return data;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  if (blob.size >= MAP_THUMBNAIL_MAX_BYTES) throw new Error("map-thumbnail/blob-too-large");
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("map-thumbnail/blob-read-failed"));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function invokeMapThumbnailCoordinator<TInput, TOutput>(
  services: CallableServices,
  name: "prepareActivityMapThumbnailUpload" | "finalizeActivityMapThumbnailUpload",
  payload: TInput,
  canContinue?: () => boolean,
): Promise<TOutput> {
  return invokeMapThumbnailCoordinatorWithRetry(
    async (forceRefresh) => {
      // enforceAppCheck callable과 auth 직후 캡처가 경쟁하지 않도록 token 준비를 직접 보장한다.
      await services.ensureAppCheckReady(forceRefresh);
      if (canContinue && !canContinue()) throw new Error("map-thumbnail/stale-retry");
      const callable = httpsCallable<TInput, TOutput>(services.functions, name);
      return (await callable(payload)).data;
    },
    canContinue,
  );
}

export async function invokeMapThumbnailCoordinatorWithRetry<T>(
  operation: (forceAppCheckRefresh: boolean) => Promise<T>,
  canContinue: () => boolean = () => true,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await operation(attempt === 1);
    } catch (error) {
      lastError = error;
      // 화면이 내려갔거나(임베드 세션 거절 포함) 캡처 대상이 바뀌면 다시 시도하지 않는다.
      if (attempt > 0 || !isMapThumbnailCoordinatorRetryable(error) || !canContinue()) break;
    }
  }
  throw lastError;
}

export function isAppCheckRetryable(error: unknown): boolean {
  const code = getErrorCode(error)?.toLowerCase() ?? "";
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return code.includes("unauthenticated") ||
    code.includes("app-check") ||
    code.includes("appcheck") ||
    message.includes("app check") ||
    message.includes("appcheck") ||
    message.includes("app-check/token");
}

export function isMapThumbnailCoordinatorRetryable(error: unknown): boolean {
  if (isAppCheckRetryable(error)) return true;
  const code = getErrorCode(error)?.toLowerCase() ?? "";
  return code === "functions/internal"
    || code === "functions/unavailable"
    || code === "functions/deadline-exceeded";
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, errorCode: string): Promise<T> {
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeoutId = globalThis.setTimeout(() => reject(new Error(errorCode)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId !== undefined) globalThis.clearTimeout(timeoutId);
  }
}

export function shouldReportMapCaptureError(error: unknown): boolean {
  const code = getErrorCode(error)?.toLowerCase() ?? "";
  if (
    code === "storage/unauthorized" ||
    code === "permission-denied" ||
    code === "functions/permission-denied" ||
    code === "functions/failed-precondition" ||
    code === "functions/not-found"
  ) return false;

  const message = error instanceof Error ? error.message : String(error);
  return !(
    message.includes("map-thumbnail/stale-prepare") ||
    message.includes("map-thumbnail/webp-unsupported") ||
    message.includes("functions/permission-denied") ||
    message.includes("functions/failed-precondition") ||
    message.includes("functions/not-found") ||
    message.includes("storage/unauthorized") ||
    message.includes("does not have permission") ||
    message.includes("Missing or insufficient permissions")
  );
}

function getErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/** 문서 보임 상태 — 숨으면 지도 캡처를 미룬다(#2306). */
function usePageVisible(): boolean {
  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    // 첫 렌더와 리스너 등록 사이에 바뀐 상태를 놓치지 않는다.
    update();
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return pageVisible;
}
