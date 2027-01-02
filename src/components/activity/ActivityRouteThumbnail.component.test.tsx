import { encodePolyline } from "../../utils/polyline";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import {
  mockCallableInvocations,
  setCallableImplementation,
} from "../../__tests__/mocks/firebase";
import PublicActivityRouteThumbnail, { CanonicalActivityRouteThumbnail as ActivityRouteThumbnail, isBlankMapThumbnailCanvas, isUniformPixelData } from "./ActivityRouteThumbnail";
import type { PublicActivityMap } from "../../services/publicActivityMaps";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import type { Map as MapboxMap } from "mapbox-gl";
import PublicActivitySurface from "../../embedded/surfaces/PublicActivitySurface";
import { MobileRouteThumbnail } from "../mobile/MobileFeedPage";
import { createMockActivity } from "../../__tests__/fixtures/mockData";
import { activityFeedSourceRevision } from "../../services/activityFeedContent";

const thumbnailAnalytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("../../services/analytics", async importOriginal => ({
  ...(await importOriginal<typeof import("../../services/analytics")>()), track: thumbnailAnalytics.track,
}));

const liveMaps = vi.hoisted(() => ({ maps: {} as Record<string, PublicActivityMap | null>, failed: false }));
const mapSubscription = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/usePublicActivityMaps", () => ({
  usePublicActivityMaps: (ids: string[], enabled: boolean) => {
    mapSubscription(ids, enabled);
    return enabled ? liveMaps : { maps: {}, failed: false };
  },
}));

const routeMapControl = vi.hoisted(() => ({
  delayNextCapture: false,
  delayedOnLoad: null as (() => void) | null,
  liveCanvas: false,
  liveFallback: false,
  previewOnly: false,
  projectionForCapture: false,
  captureEndpoints: false,
  liveMounts: 0,
  parts: undefined as [number, number][][] | undefined,
}));

vi.mock("../RouteMap", async () => {
  const React = await import("react");
  return {
    default: function RouteMapMock({
      onLoad,
      onFallback,
      onPreviewReady,
      pixelRatio,
      polyline,
      previewOnly,
      routeParts,
      showRouteEndpoints,
    }: {
      onLoad?: (map?: MapboxMap) => void;
      onFallback?: () => void;
      onPreviewReady?: () => void;
      pixelRatio?: number;
      polyline: string;
      previewOnly?: boolean;
      routeParts?: [number, number][][];
      showRouteEndpoints?: boolean;
    }) {
      routeMapControl.parts = routeParts;
      routeMapControl.previewOnly = previewOnly === true;
      // 업로드 캡처 뷰포트만 pixelRatio 를 고정한다. 실시간 지도는 세션 스냅샷용으로만 onLoad 를 받는다.
      const preserveDrawingBuffer = pixelRatio != null;
      const canvasRef = React.useRef<HTMLCanvasElement>(null);
      React.useEffect(() => {
        // Mapbox 처럼 캡처 뷰포트(CSS px) × pixelRatio 크기의 backing canvas 를 만든다.
        const canvas = canvasRef.current, viewport = canvas?.parentElement;
        if (canvas && viewport && pixelRatio) {
          canvas.width = parseFloat(viewport.style.width) * pixelRatio;
          canvas.height = parseFloat(viewport.style.height) * pixelRatio;
        }
        if (canvas && routeMapControl.projectionForCapture) {
          Object.defineProperties(canvas, {
            clientWidth: { value: canvas.width / (pixelRatio ?? 1), configurable: true },
            clientHeight: { value: canvas.height / (pixelRatio ?? 1), configurable: true },
          });
        }
        const map = routeMapControl.projectionForCapture ? {
          getProjection: () => ({ name: "mercator" }),
          getPitch: () => 0,
          getBearing: () => 0,
          unproject: ([x, y]: [number, number]) => ({
            lng: 126.97 + x * 0.00002,
            lat: 37.57 - y * 0.00002,
          }),
        } as unknown as MapboxMap : undefined;
        if (!preserveDrawingBuffer) {
          routeMapControl.liveMounts += 1;
          if (previewOnly) onPreviewReady?.();
          else if (routeMapControl.liveFallback) onFallback?.();
          else if (routeMapControl.liveCanvas) onLoad?.(map);
          return;
        }
        if (routeMapControl.delayNextCapture) {
          routeMapControl.delayNextCapture = false;
          routeMapControl.delayedOnLoad = onLoad ?? null;
          return;
        }
        routeMapControl.captureEndpoints = showRouteEndpoints === true;
        onLoad?.(map);
      }, [onFallback, onLoad, onPreviewReady, pixelRatio, preserveDrawingBuffer, previewOnly, showRouteEndpoints]);
      return preserveDrawingBuffer
        ? <canvas ref={canvasRef} data-testid="capture-map" />
        : <div data-testid="route-map" data-polyline={polyline}>{routeMapControl.liveCanvas && <canvas ref={canvasRef} data-testid="live-canvas" />}</div>;
    },
  };
});

const baseProps = {
  activityId: "activity-123",
  userId: "owner-456",
  polyline: "37.5665,126.9780;37.5670,126.9790",
  mapImageUrl: null,
  visibility: "everyone" as const,
};

const wideFileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
const multipartWideFileName = "activity-123.r1.route-v2-parts-8703faa00f33efc2.webp";
const multipartSquareFileName = "activity-123.r1.route-v2-sq-parts-8703faa00f33efc2.webp";
const multipartPoints: [number, number][][] = [[[37, 127], [37.01, 127.01]], [[38, 128], [38.01, 128.01]]];
const multipartPolylines = multipartPoints.map(encodePolyline);
const squareFileName = "activity-123.r1.route-v2-sq-fcfef7dfc9b21144.webp";
function storageUrl(fileName: string) {
  return `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(`map_thumbnails/${baseProps.userId}/${fileName}`)}?alt=media`;
}

function thumbnailInvocations() {
  return mockCallableInvocations.filter(({ name }) => name.includes("ActivityMapThumbnailUpload"));
}

function installSuccessfulCoordinator() {
  setCallableImplementation("prepareActivityMapThumbnailUpload", (data) => {
    const request = data as { expectedFileName: string; expectedHeadRevision?: number };
    return {
      data: {
        expectedFileName: request.expectedFileName,
        ...(request.expectedHeadRevision != null
          ? { expectedHeadRevision: request.expectedHeadRevision }
          : {}),
      },
    };
  });
  setCallableImplementation("finalizeActivityMapThumbnailUpload", () => ({
    data: { mapImageUrl: "https://example.test/canonical.webp" },
  }));
}

describe("ActivityRouteThumbnail revision capture contract", () => {
  beforeEach(() => {
    liveMaps.maps = {};
    routeMapControl.delayNextCapture = false;
    routeMapControl.delayedOnLoad = null;
    routeMapControl.liveCanvas = false;
    routeMapControl.liveFallback = false;
    routeMapControl.projectionForCapture = false;
    routeMapControl.captureEndpoints = false;
    routeMapControl.liveMounts = 0;
    routeMapControl.parts = undefined;
  });

  it("settles a segmented preview when the live map falls back without telemetry", async () => {
    routeMapControl.liveFallback = true;
    const onSettled = vi.fn();
    const part = encodePolyline([[37.56, 126.97], [37.57, 126.98]]);
    renderWithProviders(<ActivityRouteThumbnail {...baseProps} polyline="" encodedPolylineParts={[part]}
      allowCapture={false} onSettled={onSettled} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(thumbnailInvocations()).toHaveLength(0);
  });

  it("waits for the decorated split preview to load before notifying the host", async () => {
    routeMapControl.liveCanvas = true;
    routeMapControl.projectionForCapture = true;
    const activityId = "segmented-medal-readiness";
    const onSettled = vi.fn();
    let finishMedalRead: () => void = () => { throw new Error("medal read did not start"); };
    const request = vi.fn(() => new Promise(resolve => {
      finishMedalRead = () => resolve({ data: { activityId, state: "available", mapMedals: [] } });
    }));
    setCallableImplementation("getActivityPublicStreams", request);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const objectUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:segmented-medal-readiness");
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(callback => {
      callback(new Blob(["preview"], { type: "image/webp" }));
    });
    const part = encodePolyline([[37.5665, 126.978], [37.567, 126.979]]);
    try {
      const view = renderWithProviders(<ActivityRouteThumbnail {...baseProps} activityId={activityId} polyline=""
        encodedPolylineParts={[part]} segmentEffortCount={1} allowCapture={false} onSettled={onSettled} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      view.rerender(<ActivityRouteThumbnail {...baseProps} activityId={activityId} polyline=""
        encodedPolylineParts={[part]} segmentEffortCount={1} allowCapture={false} onScreen={false} onSettled={onSettled} />);
      expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
      view.rerender(<ActivityRouteThumbnail {...baseProps} activityId={activityId} polyline=""
        encodedPolylineParts={[part]} segmentEffortCount={1} allowCapture={false} onScreen onSettled={onSettled} />);
      await waitFor(() => expect(view.queryByTestId("route-map")).toBeInTheDocument());
      expect(request).toHaveBeenCalledTimes(1);
      expect(onSettled).not.toHaveBeenCalled();
      await act(async () => finishMedalRead());
      const image = await view.findByRole("img");
      expect(onSettled).not.toHaveBeenCalled();
      fireEvent.load(image);
      await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    } finally {
      canvas.mockRestore();
      objectUrl.mockRestore();
      toBlob.mockRestore();
    }
  });

  it("publishes both verified multipart shapes and waits for both before settling", async () => {
    installSuccessfulCoordinator();
    const markers = vi.fn(() => Promise.resolve({ data: { activityId: baseProps.activityId, state: "available", mapMedals: [] } }));
    setCallableImplementation("getActivityPublicStreams", markers);
    const complete = new Map<string, () => void>();
    setCallableImplementation("finalizeActivityMapThumbnailUpload", (data) => new Promise(resolve => {
      const { expectedFileName } = data as { expectedFileName: string };
      complete.set(expectedFileName, () => resolve({ data: { mapImageUrl: storageUrl(expectedFileName) } }));
    }));
    const onSettled = vi.fn();
    liveMaps.maps[baseProps.activityId] = { activityId: baseProps.activityId, revision: "gap-1",
      contentRevision: 2, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: null, encodedPolylineParts: multipartPolylines, imageUrl: storageUrl(wideFileName) } };
    const view = renderWithProviders(<PublicActivitySurface activityId={baseProps.activityId} thumbnailOnly retryKey={0}
      onReady={onSettled} onError={vi.fn()} initialDetail={{
        activity: { id: baseProps.activityId, userId: baseProps.userId, nickname: "Rider", profileImage: null,
          description: "", type: "Ride", startTime: 1, visibility: "everyone", kudosCount: 0, commentCount: 0,
          summary: {}, effectiveFacts: { status: "ready", metrics: null } },
        content: { status: "pending", activityId: baseProps.activityId, comments: [], totalPhotoCount: 1 }, viewerHasKudos: false,
        mapPreview: { encodedPolyline: null, encodedPolylineParts: multipartPolylines, imageUrl: null },
      }} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect([...complete.keys()].sort()).toEqual([multipartWideFileName, multipartSquareFileName].sort()));
    expect(routeMapControl.parts).toEqual(multipartPoints);
    expect(view.container.querySelector(`img[src="${storageUrl(wideFileName)}"]`)).not.toBeInTheDocument();
    expect(onSettled).not.toHaveBeenCalled();
    expect(markers).toHaveBeenCalledExactlyOnceWith({ activityId: baseProps.activityId, mapMedalsOnly: true });
    await act(async () => complete.get(multipartWideFileName)?.());
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => complete.get(multipartSquareFileName)?.());
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(thumbnailInvocations()).toHaveLength(4);
    for (const { data } of thumbnailInvocations()) expect(data).toMatchObject({ expectedHeadRevision: 2 });
  });

  it("reports an empty embedded preview as an error so the app can retry", async () => {
    const onReady = vi.fn(), onError = vi.fn();
    const thumbnailId = "embedded-empty-preview";
    renderWithProviders(<PublicActivitySurface activityId={thumbnailId} thumbnailOnly retryKey={0}
      onReady={onReady} onError={onError} initialDetail={{
        activity: { id: thumbnailId, userId: baseProps.userId, nickname: "Rider", profileImage: null,
          description: "", type: "Ride", startTime: 1, visibility: "everyone", kudosCount: 0, commentCount: 0,
          summary: {}, effectiveFacts: { status: "ready", metrics: null } },
        content: { status: "pending", activityId: thumbnailId, comments: [] }, viewerHasKudos: false,
        mapPreview: { encodedPolyline: null, imageUrl: null },
      }} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith("thumbnail_preview_empty"));
    expect(onReady).not.toHaveBeenCalled();
  });

  it("keeps the already verified embedded thumbnail mounted while a fresh tab is hidden and restored", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1200);
    const thumbnailId = "embedded-visibility-map";
    liveMaps.maps[thumbnailId] = {
      activityId: thumbnailId, revision: "unchanged",
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    try {
      const view = renderWithProviders(<PublicActivitySurface activityId={thumbnailId} thumbnailOnly retryKey={0}
        onReady={vi.fn()} onError={vi.fn()} initialDetail={{
          activity: { id: thumbnailId, userId: baseProps.userId, nickname: "Rider", profileImage: null,
            description: "", type: "Ride", startTime: 1, visibility: "everyone", kudosCount: 0, commentCount: 0,
            summary: {}, effectiveFacts: { status: "ready", metrics: null } },
          content: { status: "pending", activityId: thumbnailId, comments: [] }, viewerHasKudos: false,
          mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
        }} />, { authenticated: true, user: { uid: baseProps.userId } });
      const selector = "[data-map-thumbnail-frame]";
      await waitFor(() => expect(view.container.querySelector(selector)).toBeInTheDocument());
      const thumbnail = view.container.querySelector(selector);
      visibility.mockReturnValue("hidden");
      fireEvent(document, new Event("visibilitychange"));
      expect(view.container.querySelector(selector)).toBe(thumbnail);
      expect(thumbnail?.closest("[inert]")).not.toBeNull();
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      expect(view.container.querySelector(selector)).toBe(thumbnail);
      expect(thumbnail?.closest("[inert]")).toBeNull();
      expect(mockCallableInvocations.some(call => call.name === "getActivityPublicDetail")).toBe(false);
    } finally {
      visibility.mockRestore(); complete.mockRestore(); width.mockRestore();
    }
  });

  it.each([{}, { contentRevision: 1, contentSelectedRevision: 1 }])("publishes with the live route head instead of missing/stale card revisions: %j", async cardRevisions => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "live-5-2",
      contentRevision: 5, contentSelectedRevision: 2,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} {...cardRevisions} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    for (const call of thumbnailInvocations()) {
      expect(call.data).toMatchObject({ expectedHeadRevision: 5 });
      expect((call.data as { expectedFileName: string }).expectedFileName).toContain(".r2.");
    }
  });

  it.each([
    { existingImage: false, calls: 2 },
    { existingImage: true, calls: 0 },
  ])("reuses canonical publication without rendering a second detail map: %j", async ({ existingImage, calls }) => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "detail-1",
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: existingImage ? storageUrl(wideFileName) : null },
    };
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} captureOnly />,
      { authenticated: true, user: { uid: baseProps.userId } });
    if (calls > 0) await waitFor(() => expect(thumbnailInvocations()).toHaveLength(calls));
    else {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(thumbnailInvocations()).toHaveLength(0);
    }
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(view.queryByRole("img")).not.toBeInTheDocument();
  });

  it("signals the host only after both thumbnail publications settle", async () => {
    installSuccessfulCoordinator();
    const complete = new Map<string, () => void>();
    setCallableImplementation("finalizeActivityMapThumbnailUpload", (data) => new Promise(resolve => {
      const { expectedFileName } = data as { expectedFileName: string };
      complete.set(expectedFileName, () => resolve({ data: { mapImageUrl: storageUrl(expectedFileName) } }));
    }));
    const onSettled = vi.fn();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "embedded-map-1",
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} publishBothShapes onSettled={onSettled} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect([...complete.keys()].sort()).toEqual([squareFileName, wideFileName].sort()));
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => complete.get(wideFileName)?.());
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => complete.get(squareFileName)?.());
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  it.each(["wide", "square"] as const)("publishes a %s image with the authorized markers after the medal read completes", async shape => {
    routeMapControl.projectionForCapture = true;
    installSuccessfulCoordinator();
    const fillText = vi.fn();
    const fillRect = vi.fn();
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText, fillRect,
    } as unknown as CanvasRenderingContext2D);
    const response = { data: {
      activityId: baseProps.activityId, state: "available", mapMedals: [{ id: "effort", segmentId: "published-segment", kind: "pr", rank: 2 }],
      photoLocations: [
        { id: "photo", location: [37.568, 126.9805] },
        { id: "outside-frame", location: [42, 130] },
        { id: "invalid", location: [91, 126.98] },
      ],
    } };
    let finishMedalRead!: (value: typeof response) => void;
    const request = vi.fn(() => new Promise<typeof response>(resolve => { finishMedalRead = resolve; }));
    setCallableImplementation("getActivityPublicStreams", request);
    setCallableImplementation("getPublicSegmentMetadata", () => ({ data: { items: [
      { id: "published-segment", status: "active", startLatlng: [37.56675, 126.9785] },
    ] } }));
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "markers", privacyEnabled: false,
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    try {
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} shape={shape} captureOnly
        segmentEffortCount={shape === "wide" ? 3 : undefined} photoCount={2} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
      expect(routeMapControl.captureEndpoints).toBe(true);
      expect(thumbnailInvocations()).toHaveLength(0);
      finishMedalRead(response);
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
      expect(fillRect).toHaveBeenCalledTimes(2); // one in-frame camera glyph
      expect(fillText.mock.calls[0]?.[0]).toBe("2");
      expect(fillText.mock.calls[0]?.[1]).toBeGreaterThan(0);
      expect(fillText.mock.calls[0]?.[2]).toBeGreaterThan(0);
      expect(mockCallableInvocations).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "getPublicSegmentMetadata", data: { ids: ["published-segment"], publicOnly: true } }),
        expect.objectContaining({ name: "finalizeActivityMapThumbnailUpload", data: expect.objectContaining(shape === "wide"
          ? { expectedFileName: wideFileName, mapProjection: expect.stringMatching(/;medals$/) }
          : { expectedFileName: squareFileName, variant: "square" }) }),
      ]));
    } finally {
      canvas.mockRestore();
    }
  });

  it.each([
    { segmentEffortCount: 1, photoCount: 0, marker: "segment medals" },
    { segmentEffortCount: 0, photoCount: 1, marker: "photo locations" },
  ])("does not publish a thumbnail when $marker cannot be loaded", async ({ segmentEffortCount, photoCount }) => {
    routeMapControl.projectionForCapture = true;
    installSuccessfulCoordinator();
    setCallableImplementation("getActivityPublicStreams", () => { throw new Error("temporary stream failure"); });
    const onSettled = vi.fn();
    renderWithProviders(<ActivityRouteThumbnail {...baseProps} contentRevision={1} contentSelectedRevision={1}
      captureOnly segmentEffortCount={segmentEffortCount} photoCount={photoCount} onSettled={onSettled} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(mockCallableInvocations.some(({ name }) => name === "getActivityPublicStreams")).toBe(true);
    expect(thumbnailInvocations()).toHaveLength(0);
  });

  it("publishes with the legacy marker response when photo coordinates are absent", async () => {
    installSuccessfulCoordinator();
    const request = vi.fn(() => ({ data: { activityId: baseProps.activityId, state: "available", mapMedals: [] } }));
    setCallableImplementation("getActivityPublicStreams", request);
    renderWithProviders(<ActivityRouteThumbnail {...baseProps} contentRevision={1} contentSelectedRevision={1}
      captureOnly photoCount={1} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("records a visible live map while background capture is still pending", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    routeMapControl.liveCanvas = true;
    routeMapControl.delayNextCapture = true;
    const props = { ...baseProps, activityId: "live-first-activity" };
    liveMaps.maps[props.activityId] = {
      activityId: props.activityId, revision: "live-first",
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    try {
      renderWithProviders(<PublicActivityRouteThumbnail {...props} />, { authenticated: true, user: { uid: props.userId } });
      await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledExactlyOnceWith("activity_map_thumbnail", expect.objectContaining({
        outcome: "live", reason: "missing_image", liveMapMs: expect.any(Number),
      })));
      expect(thumbnailInvocations()).toHaveLength(0);
    } finally {
      resetRuntimeConfigForTests();
    }
  });

  it("settles the host without publishing when the server has no route", async () => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = null;
    const onSettled = vi.fn();
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(thumbnailInvocations()).toHaveLength(0);
  });

  it("settles the host after the public map lookup keeps failing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      liveMaps.failed = true;
      const onSettled = vi.fn();
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await act(async () => { vi.advanceTimersByTime(5_000); });
      expect(onSettled).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(8_000); });
      expect(onSettled).toHaveBeenCalledTimes(1);
    } finally {
      liveMaps.failed = false;
      vi.useRealTimers();
    }
  });

  it("settles the host when the capture attempt ends without a canonical image", async () => {
    installSuccessfulCoordinator();
    setCallableImplementation("finalizeActivityMapThumbnailUpload", () => Promise.reject(new Error("finalize failed")));
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "embedded-map-2",
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    const onSettled = vi.fn();
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  // #2306: 앱이 백그라운드에서 돌아오면 WebView 의 지도 캔버스가 검게 찍혀 정본으로 올라갔다.
  type Rgba = [number, number, number, number];
  /**
   * 모든 행이 같은 원본 해상도 화소. 한 행만 만들어 복사한다 — 화소마다(234만 번) 배열을 만들면
   * 부하가 걸린 실행에서 이 동기 작업만으로 waitFor 제한 시간을 넘긴다.
   */
  function repeatedRowPixels(pixel: (x: number, width: number) => Rgba, width: number, height: number) {
    const row = new Uint8ClampedArray(width * 4);
    for (let x = 0; x < width; x++) row.set(pixel(x, width), x * 4);
    const data = new Uint8ClampedArray(row.length * height);
    for (let y = 0; y < height; y++) data.set(row, y * row.length);
    return data;
  }
  function mockSampledPixels(pixel: (x: number, width: number) => Rgba, webglContextLost = false) {
    // 전역 setup 의 2D 문맥 모의를 그대로 쓰고, 업로드 캔버스 원본 해상도의 화소만 바꾼다.
    const base = document.createElement("canvas").getContext("2d") as unknown as Record<string, unknown>;
    const context = {
      ...base,
      getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: repeatedRowPixels(pixel, width, height) }),
    };
    return vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((kind: string) =>
      kind.startsWith("webgl") ? { isContextLost: () => webglContextLost } : context) as unknown as typeof HTMLCanvasElement.prototype.getContext);
  }
  const mapBackground: Rgba = [232, 236, 228, 255];
  const routeColour: Rgba = [252, 76, 2, 255];
  /** 단색 지도 바탕 위에 1px 남북 경로 하나만 지나가는 원본 화소. */
  const thinNorthSouthRoute = (x: number, width: number): Rgba => x === Math.floor(width / 2) ? routeColour : mapBackground;

  it("judges blank pixels at full resolution so a thin route on a 2560x914 canvas is kept", () => {
    const width = 2560, height = 914;
    const pixels = (pixel: (x: number, width: number) => Rgba) => repeatedRowPixels(pixel, width, height);
    expect(isUniformPixelData(pixels(thinNorthSouthRoute))).toBe(false);
    expect(isUniformPixelData(pixels(() => mapBackground))).toBe(true);
    expect(isUniformPixelData(pixels(() => [0, 0, 0, 255]))).toBe(true);
    expect(isUniformPixelData(pixels(() => [0, 0, 0, 0]))).toBe(true);
  });

  it("does not capture while the document is hidden and captures once it is visible again", async () => {
    installSuccessfulCoordinator();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const onSettled = vi.fn();
    try {
      renderWithProviders(<ActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
      expect(thumbnailInvocations()).toHaveLength(0);
      expect(onSettled).not.toHaveBeenCalled();
      visibility.mockReturnValue("visible");
      fireEvent(document, new Event("visibilitychange"));
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    } finally {
      visibility.mockRestore();
    }
  });

  it("captures when the document became visible between first render and listener registration", async () => {
    installSuccessfulCoordinator();
    // 첫 읽기(초기 상태)만 숨김, 이후는 보임 — 이벤트 없이 바뀐 경우.
    let reads = 0;
    const visibility = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (reads++ === 0 ? "hidden" : "visible"));
    try {
      renderWithProviders(<ActivityRouteThumbnail {...baseProps} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    } finally {
      visibility.mockRestore();
    }
  });

  it("treats an unreadable canvas as not blank instead of throwing", () => {
    const canvas = document.createElement("canvas");
    canvas.width = 4; canvas.height = 4;
    const getContext = vi.spyOn(canvas, "getContext").mockImplementation((() => ({
      getImageData: () => { throw new Error("SecurityError"); },
    })) as unknown as typeof canvas.getContext);
    try {
      expect(isBlankMapThumbnailCanvas(canvas)).toBe(false);
    } finally {
      getContext.mockRestore();
    }
  });

  it.each([
    { label: "black", pixel: (): Rgba => [0, 0, 0, 255] },
    { label: "transparent", pixel: (): Rgba => [0, 0, 0, 0] },
    { label: "single colour", pixel: (): Rgba => mapBackground },
  ])("does not upload a $label capture and reports capture_blank", async ({ pixel }) => {
    installSuccessfulCoordinator();
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    const canvas = mockSampledPixels(pixel);
    const onSettled = vi.fn();
    try {
      // 앱 썸네일 생성기와 같은 captureOnly 경로: 실패해도 정착시켜 앱이 나중에 다시 시도하게 한다.
      liveMaps.maps[baseProps.activityId] = {
        activityId: baseProps.activityId, revision: "blank-capture",
        contentRevision: 1, contentSelectedRevision: 1,
        mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
      };
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} captureOnly onSettled={onSettled} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      // 빈 캡처 판정은 원본 해상도(234만 화소)를 끝까지 동기로 훑어, 부하가 걸리면 기본 5초를 넘길 수 있다.
      await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1), { timeout: 15_000 });
      await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledWith("activity_map_thumbnail",
        expect.objectContaining({ reason: "capture_blank" })));
      expect(mockCallableInvocations.some(({ name }) => name === "finalizeActivityMapThumbnailUpload")).toBe(false);
    } finally {
      canvas.mockRestore();
      resetRuntimeConfigForTests();
    }
  }, 30_000);

  it("uploads a capture whose only detail is a thin north-south route", async () => {
    installSuccessfulCoordinator();
    const canvas = mockSampledPixels(thinNorthSouthRoute);
    try {
      renderWithProviders(<ActivityRouteThumbnail {...baseProps} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
      expect(thumbnailInvocations()[1]?.name).toBe("finalizeActivityMapThumbnailUpload");
    } finally {
      canvas.mockRestore();
    }
  });

  it("settles as a failed capture when the visible map loses its WebGL context", async () => {
    installSuccessfulCoordinator();
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    const canvas = mockSampledPixels(thinNorthSouthRoute, true);
    const onSettled = vi.fn();
    try {
      liveMaps.maps[baseProps.activityId] = {
        activityId: baseProps.activityId, revision: "context-lost",
        contentRevision: 1, contentSelectedRevision: 1,
        mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
      };
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} captureOnly onSettled={onSettled} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledWith("activity_map_thumbnail",
        expect.objectContaining({ reason: "capture_failed" })));
      expect(thumbnailInvocations()).toHaveLength(0);
    } finally {
      canvas.mockRestore();
      resetRuntimeConfigForTests();
    }
  });


  it("keeps a published wide image when the same revision's preview hash changes", async () => {
    const oldImage = storageUrl("activity-123.r1.route-v2-05b5fd248435068c.webp");
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "projection-updated",
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: oldImage },
    };
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} />);
    expect(await view.findByRole("img")).toHaveAttribute("src", oldImage);
    expect(thumbnailInvocations()).toHaveLength(0);
  });

  it.each(["activity-123.r2.route-v2-05b5fd248435068c.webp", "activity-123.r1.route-v2-sq-05b5fd248435068c.webp"])(
    "does not reuse a published image from another revision or shape: %s", async fileName => {
      installSuccessfulCoordinator();
      liveMaps.maps[baseProps.activityId] = {
        activityId: baseProps.activityId, revision: "projection-updated",
        contentRevision: 1, contentSelectedRevision: 1,
        mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: storageUrl(fileName) },
      };
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} />);
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    },
  );

  it("renders old-server live geometry without uploading with a guessed feed revision", async () => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "old-server",
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    const { queryByTestId } = renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} contentRevision={5} contentSelectedRevision={2} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    expect(queryByTestId("capture-map")).not.toBeInTheDocument();
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("fits a live square route without publishing a square image under the wide canonical key", async () => {
    installSuccessfulCoordinator();
    const { queryByTestId } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} layout="mobile" shape="square" contentRevision={1} contentSelectedRevision={1} />,
      { authenticated: true, user: { uid: baseProps.userId } },
    );
    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    // square 는 자기 정본(route-v2-sq-)으로만 발행한다. wide 정본 이름·wide 요청 모양은 쓰지 않는다.
    for (const call of thumbnailInvocations()) {
      expect(call.data).toMatchObject({ expectedFileName: squareFileName, variant: "square" });
      expect((call.data as { expectedFileName: string }).expectedFileName).not.toBe(wideFileName);
    }
  });

  it("shows a stored square canonical image from the public map without a live map or capture", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    installSuccessfulCoordinator();
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(1200);
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "live-3-1",
      contentRevision: 3, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null, squareImageUrl: storageUrl(squareFileName) },
    };
    try {
      const { container, queryByTestId } = renderWithProviders(
        <PublicActivityRouteThumbnail {...baseProps} layout="mobile" shape="square" />,
        { authenticated: true, user: { uid: baseProps.userId } },
      );
      await waitFor(() => expect(container.querySelector(`img[src="${storageUrl(squareFileName)}"]`)).toHaveStyle({ opacity: "1" }));
      expect(queryByTestId("route-map")).not.toBeInTheDocument();
      expect(queryByTestId("capture-map")).not.toBeInTheDocument();
      expect(thumbnailInvocations()).toEqual([]);
      await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledWith("activity_map_thumbnail", expect.objectContaining({
        outcome: "stored", reason: "stored_image", previewMs: expect.any(Number), imageMs: expect.any(Number),
      })));
    } finally {
      resetRuntimeConfigForTests();
      complete.mockRestore();
      width.mockRestore();
    }
  });

  it("ignores a stored square image whose file name is not the square canonical name", async () => {
    installSuccessfulCoordinator();
    const { container, queryByTestId } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} layout="mobile" shape="square" squareImageUrl={storageUrl(wideFileName)}
        mapImageUrl={storageUrl(wideFileName)} contentRevision={3} contentSelectedRevision={1} />,
      { authenticated: true, user: { uid: baseProps.userId } },
    );
    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    expect(container.querySelector(`img[src="${storageUrl(wideFileName)}"]`)).not.toBeInTheDocument();
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    expect(thumbnailInvocations()[0]?.data).toMatchObject({ expectedFileName: squareFileName, variant: "square" });
  });

  it("captures a 1200x1200 square image and publishes it with the square variant", async () => {
    const outputs: [number, number][] = [];
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback) {
      outputs.push([this.width, this.height]);
      callback(new Blob([""], { type: "image/webp" }));
    });
    installSuccessfulCoordinator();
    setCallableImplementation("finalizeActivityMapThumbnailUpload", () => ({ data: { mapImageUrl: storageUrl(squareFileName) } }));
    try {
      const { container, getByTestId } = renderWithProviders(
        <ActivityRouteThumbnail {...baseProps} layout="mobile" shape="square" contentRevision={3} contentSelectedRevision={1} />,
        { authenticated: false },
      );
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
      const [prepare, finalize] = thumbnailInvocations();
      expect(prepare).toEqual({
        name: "prepareActivityMapThumbnailUpload",
        data: { activityId: baseProps.activityId, expectedFileName: squareFileName, expectedHeadRevision: 3, variant: "square" },
      });
      expect(finalize).toEqual({
        name: "finalizeActivityMapThumbnailUpload",
        data: { activityId: baseProps.activityId, expectedFileName: squareFileName, imageBase64: "", expectedHeadRevision: 3, variant: "square" },
      });
      expect(outputs).toEqual([[1200, 1200]]);
      // 발행이 끝나면 저장된 정사각 이미지로 바뀐다.
      await waitFor(() => expect(container.querySelector(`img[src="${storageUrl(squareFileName)}"]`)).toBeInTheDocument());
      expect(() => getByTestId("capture-map")).toThrow();
    } finally {
      toBlob.mockRestore();
    }
  });

  it("shows a neutral skeleton for the priority card while the map is deferred", () => {
    const { container } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} priority layout="mobile" />,
      { authenticated: false },
    );
    expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
    expect(container.querySelector("svg path")).not.toBeInTheDocument();
  });

  it("displays cached canonical images immediately on mount and remount without a load event", async () => {
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const width = vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(2560);
    const fileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
    const mapImageUrl = `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(`map_thumbnails/${baseProps.userId}/${fileName}`)}?alt=media`;
    try {
      for (let mount = 0; mount < 2; mount++) {
        const { container, unmount, queryByTestId } = renderWithProviders(
          <ActivityRouteThumbnail {...baseProps} mapImageUrl={mapImageUrl} contentRevision={3} contentSelectedRevision={1} priority />,
          { authenticated: false },
        );
        await waitFor(() => expect(container.querySelector("img")).toHaveStyle({ opacity: "1" }));
        expect(container.querySelector("[data-map-thumbnail-skeleton]")).not.toBeInTheDocument();
        expect(queryByTestId("route-map")).not.toBeInTheDocument();
        unmount();
      }
    } finally {
      complete.mockRestore();
      width.mockRestore();
    }
  });

  it("does not transfer image readiness or stale events to a replacement URL", async () => {
    const fileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
    const firstUrl = `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(`map_thumbnails/${baseProps.userId}/${fileName}`)}?alt=media&token=first`;
    const nextUrl = firstUrl.replace("token=first", "token=next");
    const { container, rerender } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} mapImageUrl={firstUrl} contentRevision={3} contentSelectedRevision={1} priority />,
      { authenticated: false },
    );
    const firstImage = await waitFor(() => {
      const image = container.querySelector<HTMLImageElement>("img");
      expect(image).toHaveAttribute("src", firstUrl);
      return image!;
    });
    fireEvent.load(firstImage);
    expect(firstImage).toHaveStyle({ opacity: "1" });
    rerender(<ActivityRouteThumbnail {...baseProps} mapImageUrl={nextUrl} contentRevision={3} contentSelectedRevision={1} priority />);
    const nextImage = await waitFor(() => {
      const image = container.querySelector<HTMLImageElement>("img");
      expect(image).toHaveAttribute("src", nextUrl);
      return image!;
    });
    expect(nextImage).not.toBe(firstImage);
    fireEvent.load(firstImage);
    fireEvent.error(firstImage);
    expect(nextImage).toHaveStyle({ opacity: "0" });
    expect(container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
    fireEvent.load(nextImage);
    expect(nextImage).toHaveStyle({ opacity: "1" });
  });

  it("shows the live route and recaptures when a canonical image fails to load", async () => {
    installSuccessfulCoordinator();
    const fileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
    const mapImageUrl = `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(`map_thumbnails/${baseProps.userId}/${fileName}`)}?alt=media`;
    const { container, queryByTestId } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} mapImageUrl={mapImageUrl} contentRevision={3} contentSelectedRevision={1} priority />,
      { authenticated: false },
    );

    const image = await waitFor(() => {
      const element = container.querySelector<HTMLImageElement>(`img[src="${mapImageUrl}"]`);
      expect(element).toBeInTheDocument();
      return element!;
    });
    fireEvent.error(image);

    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    expect(container.querySelector(`img[src="${mapImageUrl}"]`)).not.toBeInTheDocument();
    // 주인이 지워 404 가 된 이미지는 다음 뷰어가 다시 캡처해 채운다.
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
  });

  it("shows the live route after a stalled image request and accepts a late image load", async () => {
    const fileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
    const mapImageUrl = `https://firebasestorage.googleapis.com/v0/b/test/o/${encodeURIComponent(`map_thumbnails/${baseProps.userId}/${fileName}`)}?alt=media`;
    // Resolve the native crypto digest using real timers before measuring the image deadline.
    // A single microtask does not guarantee crypto.subtle.digest has completed under suite load.
    const { container, queryByTestId, rerender } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} contentRevision={3} contentSelectedRevision={1} priority />,
      { authenticated: false },
    );
    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    vi.useFakeTimers();
    try {
      rerender(<ActivityRouteThumbnail {...baseProps} mapImageUrl={mapImageUrl} contentRevision={3} contentSelectedRevision={1} priority />);
      const image = container.querySelector<HTMLImageElement>(`img[src="${mapImageUrl}"]`);
      expect(image).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(7_999); });
      expect(queryByTestId("route-map")).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });
      await act(async () => { await Promise.resolve(); });
      expect(queryByTestId("route-map")).toBeInTheDocument();
      expect(image).toBeInTheDocument();
      fireEvent.load(image!);
      expect(queryByTestId("route-map")).not.toBeInTheDocument();
      expect(image).toHaveStyle({ opacity: "1" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the revision filename and sends one head revision to prepare and finalize for the owner", async () => {
    installSuccessfulCoordinator();

    renderWithProviders(
      <ActivityRouteThumbnail
        {...baseProps}
        contentRevision={3}
        contentSelectedRevision={1}
      />,
      { authenticated: true, user: { uid: baseProps.userId } },
    );

    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    const [prepare, finalize] = thumbnailInvocations();
    const expectedFileName = "activity-123.r1.route-v2-fcfef7dfc9b21144.webp";
    expect(prepare).toEqual({
      name: "prepareActivityMapThumbnailUpload",
      data: {
        activityId: baseProps.activityId,
        expectedFileName,
        expectedHeadRevision: 3,
      },
    });
    expect(finalize).toEqual({
      name: "finalizeActivityMapThumbnailUpload",
      data: {
        activityId: baseProps.activityId,
        expectedFileName,
        imageBase64: "",
        expectedHeadRevision: 3,
      },
    });
  });

  it.each([
    { label: "signed-out viewer", authenticated: false, uid: undefined },
    { label: "authenticated non-owner", authenticated: true, uid: "viewer-789" },
  ])("lets a $label publish the first managed thumbnail", async ({ authenticated, uid }) => {
    installSuccessfulCoordinator();

    renderWithProviders(
      <ActivityRouteThumbnail
        {...baseProps}
        contentRevision={3}
        contentSelectedRevision={1}
      />,
      { authenticated, user: uid ? { uid } : undefined },
    );

    // 누구나 첫 캡처를 올리고, 잘못된 이미지는 주인이 지운다(서버가 접근 권한을 최종 판정).
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    expect(thumbnailInvocations()[0]?.data).toMatchObject({ activityId: baseProps.activityId, expectedHeadRevision: 3 });
  });

  it.each([
    { contentRevision: 3, contentSelectedRevision: undefined },
    { contentRevision: undefined, contentSelectedRevision: 1 },
    { contentRevision: 0, contentSelectedRevision: 1 },
  ])("does not capture a partial or malformed revision pair: %o", async (revisionProps) => {
    installSuccessfulCoordinator();

    const { queryByTestId } = renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} {...revisionProps} />,
      { authenticated: true, user: { uid: baseProps.userId } },
    );

    await waitFor(() => expect(queryByTestId("route-map")).toBeInTheDocument());
    expect(queryByTestId("capture-map")).not.toBeInTheDocument();
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("preserves the legacy filename and payload", async () => {
    installSuccessfulCoordinator();

    renderWithProviders(
      <ActivityRouteThumbnail {...baseProps} />,
      { authenticated: false },
    );

    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    const expectedFileName = "activity-123.route-v2-fcfef7dfc9b21144.webp";
    expect(thumbnailInvocations()[0]?.data).toEqual({
      activityId: baseProps.activityId,
      expectedFileName,
    });
    expect(thumbnailInvocations()[1]?.data).toEqual({
      activityId: baseProps.activityId,
      expectedFileName,
      imageBase64: "",
    });
  });

  it("does not let a stale settlement release a newer head-only retry before its map loads", async () => {
    let releaseHeadThree: (() => void) | undefined;
    const headThreePending = new Promise<void>((resolve) => {
      releaseHeadThree = resolve;
    });
    setCallableImplementation("prepareActivityMapThumbnailUpload", async (data) => {
      const request = data as { expectedFileName: string; expectedHeadRevision: number };
      if (request.expectedHeadRevision === 3) await headThreePending;
      return {
        data: {
          expectedFileName: request.expectedFileName,
          expectedHeadRevision: request.expectedHeadRevision,
        },
      };
    });
    setCallableImplementation("finalizeActivityMapThumbnailUpload", () => ({
      data: { mapImageUrl: "https://example.test/canonical.webp" },
    }));

    const { rerender } = renderWithProviders(
      <ActivityRouteThumbnail
        {...baseProps}
        contentRevision={3}
        contentSelectedRevision={1}
      />,
      { authenticated: true, user: { uid: baseProps.userId } },
    );
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(1));

    routeMapControl.delayNextCapture = true;
    rerender(
      <ActivityRouteThumbnail
        {...baseProps}
        contentRevision={4}
        contentSelectedRevision={1}
      />,
    );
    await waitFor(() => {
      expect(routeMapControl.delayedOnLoad).not.toBeNull();
    });
    expect(thumbnailInvocations()).toHaveLength(1);

    releaseHeadThree?.();
    await act(async () => {
      await Promise.resolve();
    });
    expect(routeMapControl.delayedOnLoad).not.toBeNull();

    await act(async () => {
      routeMapControl.delayedOnLoad?.();
    });
    await waitFor(() => {
      const finalizeHeads = thumbnailInvocations()
        .filter(({ name }) => name === "finalizeActivityMapThumbnailUpload")
        .map(({ data }) => (data as { expectedHeadRevision?: number }).expectedHeadRevision);
      expect(finalizeHeads).toEqual([4]);
    });
  });
});

describe("ActivityRouteThumbnail session route snapshot", () => {
  beforeEach(() => {
    routeMapControl.liveCanvas = true;
    routeMapControl.liveMounts = 0;
    let n = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback: BlobCallback) { callback(new Blob(["x"], { type: "image/webp" })); });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:snapshot-${++n}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); routeMapControl.liveCanvas = false; });

  it("draws the live map once per route revision and reuses the snapshot on remount", async () => {
    const props = { ...baseProps, activityId: "snapshot-1", visibility: "private" as const, shape: "square" as const };
    const first = renderWithProviders(<ActivityRouteThumbnail {...props} />);
    await waitFor(() => expect(first.container.querySelector("img[src^='blob:snapshot-']")).toBeInTheDocument());
    expect(first.queryByTestId("route-map")).not.toBeInTheDocument();
    first.unmount();
    const second = renderWithProviders(<ActivityRouteThumbnail {...props} />);
    expect(second.container.querySelector("img[src^='blob:snapshot-']")).toBeInTheDocument();
    expect(routeMapControl.liveMounts).toBe(1);
    second.unmount();
    const changed = renderWithProviders(<ActivityRouteThumbnail {...props} polyline="37.5,126.9;37.6,127.0" />);
    await waitFor(() => expect(routeMapControl.liveMounts).toBe(2));
    changed.unmount();
  });

  it("keeps the visible card's map verification even after a long scroll round trip", () => {
    vi.useFakeTimers();
    let observeVisibility!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof observeVisibility) { observeVisibility = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      const view = renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} />);
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], false);
      act(() => observeVisibility([{ isIntersecting: true }]));
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], true);
      act(() => observeVisibility([{ isIntersecting: false }]));
      act(() => vi.advanceTimersByTime(60 * 60_000));
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], true);
      act(() => observeVisibility([{ isIntersecting: true }]));
      expect(mapSubscription.mock.calls.slice(-2)).toEqual([
        [[baseProps.activityId], true], [[baseProps.activityId], true],
      ]);
      view.unmount();
    } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
  });

  it("keeps the Mapbox map unmounted while the card is off screen", async () => {
    routeMapControl.liveCanvas = false;
    const props = { ...baseProps, activityId: "snapshot-2", visibility: "private" as const, shape: "square" as const };
    const view = renderWithProviders(<ActivityRouteThumbnail {...props} onScreen={false} />);
    await act(async () => {});
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    view.rerender(<ActivityRouteThumbnail {...props} onScreen />);
    await waitFor(() => expect(view.queryByTestId("route-map")).toBeInTheDocument());
  });
});

describe("ActivityRouteThumbnail server-approved home feed preview", () => {
  const feedProps = { ...baseProps, contentRevision: 3, contentSelectedRevision: 1, feedPreviewApproval: { uid: null } };
  const signedInFeedProps = { ...feedProps, feedPreviewApproval: { uid: "viewer-789" } };
  const liveEnabled = () => mapSubscription.mock.calls.some(([, enabled]) => enabled === true);

  beforeEach(() => {
    liveMaps.maps = {};
    liveMaps.failed = false;
    mapSubscription.mockClear();
    routeMapControl.liveCanvas = false;
    routeMapControl.liveFallback = false;
    routeMapControl.previewOnly = false;
  });
  afterEach(() => { resetRuntimeConfigForTests(); vi.restoreAllMocks(); });

  it.each([
    { photos: 1, stored: null, missing: [squareFileName, wideFileName] },
    { photos: 1, stored: squareFileName, missing: [wideFileName] },
    { photos: 0, stored: wideFileName, missing: [squareFileName] },
  ])("publishes the missing canonical shapes on mobile with $photos photos and stored image $stored", async ({ photos, stored, missing }) => {
    installSuccessfulCoordinator();
    setCallableImplementation("getActivityPublicStreams", () => ({ data: {
      activityId: baseProps.activityId, state: "available", mapMedals: [],
    } }));
    const selectedImage = photos ? squareFileName : wideFileName;
    const activity = {
      ...createMockActivity({
        id: baseProps.activityId, userId: baseProps.userId, thumbnailTrack: baseProps.polyline,
        visibility: "everyone", contentRevision: 3, contentSelectedRevision: 1, segmentEffortCount: 0,
        mapImageUrl: stored === wideFileName ? storageUrl(wideFileName) : null,
      }),
      squareMapImageUrl: stored === squareFileName ? storageUrl(squareFileName) : null,
      feedMapPreviewApproval: { uid: "viewer-789" },
    };
    const content = {
      version: 1 as const, sourceRevision: activityFeedSourceRevision(activity), revision: "feed-content",
      memo: null, memoTruncated: false, totalPhotoCount: photos,
      photos: photos ? [{ id: "photo", url: "https://example.test/photo.jpg", caption: null }] : [],
    };
    setCallableImplementation("finalizeActivityMapThumbnailUpload", (data) => {
      const { expectedFileName } = data as { expectedFileName: string };
      return { data: { mapImageUrl: storageUrl(expectedFileName) } };
    });
    const view = renderWithProviders(<MobileRouteThumbnail activity={activity} content={content} />,
      { authenticated: true, user: { uid: "viewer-789" } });
    for (const name of ["prepareActivityMapThumbnailUpload", "finalizeActivityMapThumbnailUpload"]) {
      const requests = () => thumbnailInvocations().filter(call => call.name === name).map(call => call.data);
      await waitFor(() => expect(requests()).toHaveLength(missing.length));
      expect(requests()).toEqual(expect.arrayContaining(missing.map(expectedFileName => expect.objectContaining({
        expectedFileName, expectedHeadRevision: 3,
        ...(expectedFileName === squareFileName ? { variant: "square" } : {}),
      }))));
    }
    await waitFor(() => expect(view.container.querySelector(`img[src="${storageUrl(selectedImage)}"]`)).toBeInTheDocument());
    const companion = photos ? wideFileName : squareFileName;
    expect(view.container.querySelector(`img[src="${storageUrl(companion)}"]`)).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
  });

  it("uses a stored thumbnail approved for the current viewer with no map lookup or capture", async () => {
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(2560);
    const url = storageUrl(wideFileName);
    const onSettled = vi.fn();
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} mapImageUrl={url} onSettled={onSettled} />,
      { authenticated: true, user: { uid: "viewer-789" } });
    await waitFor(() => expect(view.container.querySelector(`img[src="${url}"]`)).toHaveStyle({ opacity: "1" }));
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(liveEnabled()).toBe(false);
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("can use a server-supplied versioned thumbnail when the feed does not include the revision fields", async () => {
    const url = storageUrl(wideFileName);
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} contentRevision={undefined}
      contentSelectedRevision={undefined} mapImageUrl={url} />, { authenticated: false });
    await waitFor(() => expect(view.container.querySelector(`img[src="${url}"]`)).toBeInTheDocument());
    expect(liveEnabled()).toBe(false);
  });

  it("uses the matching square thumbnail if supplied", async () => {
    const wide = storageUrl(wideFileName);
    const square = storageUrl(squareFileName);
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} layout="mobile" shape="square"
      mapImageUrl={wide} squareImageUrl={square} />, { authenticated: false });
    await waitFor(() => expect(view.container.querySelector(`img[src="${square}"]`)).toBeInTheDocument());
    expect(view.container.querySelector(`img[src="${wide}"]`)).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
  });

  it("records a static preview when a stored image fails without making a live lookup", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    const url = storageUrl(wideFileName);
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} mapImageUrl={url} />, { authenticated: false });
    const image = await waitFor(() => {
      const result = view.container.querySelector(`img[src="${url}"]`);
      expect(result).toBeInTheDocument();
      return result!;
    });
    fireEvent.error(image);
    await waitFor(() => expect(view.getByTestId("route-map")).toBeInTheDocument());
    expect(routeMapControl.previewOnly).toBe(true);
    expect(view.container.querySelector(`img[src="${url}"]`)).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
    expect(thumbnailInvocations()).toEqual([]);
    await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledWith("activity_map_thumbnail", expect.objectContaining({
      outcome: "fallback", reason: "stored_url_failed", storedUrlFailed: 1,
    })));
  });

  it.each([
    { shape: "wide" as const, mapImageUrl: null, fileName: wideFileName },
    { shape: "square" as const, mapImageUrl: storageUrl(wideFileName), fileName: squareFileName },
  ])("publishes the missing $shape thumbnail on the first visible feed view", async ({ shape, mapImageUrl, fileName }) => {
    let observeCard: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private callback: typeof observeCard, private options?: IntersectionObserverInit) {}
      observe() {
        if (this.options?.rootMargin === "0px") observeCard = this.callback;
        else this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    });
    installSuccessfulCoordinator();
    const url = storageUrl(fileName);
    setCallableImplementation("finalizeActivityMapThumbnailUpload", () => ({ data: { mapImageUrl: url } }));
    try {
      const props = { ...signedInFeedProps, shape, mapImageUrl };
      const view = renderWithProviders(<PublicActivityRouteThumbnail {...props} />,
        { authenticated: true, user: { uid: "viewer-789" } });
      expect(mapSubscription).not.toHaveBeenCalled();
      expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
      expect(thumbnailInvocations()).toEqual([]);

      act(() => observeCard([{ isIntersecting: true }]));
      const liveRoute = await view.findByTestId("route-map");
      expect(liveRoute).toHaveAttribute("data-polyline", props.polyline);
      expect(routeMapControl.previewOnly).toBe(false);
      expect(mapSubscription).not.toHaveBeenCalled();

      await waitFor(() => expect(thumbnailInvocations().map(({ name, data }) => [name, data])).toEqual([
        ["prepareActivityMapThumbnailUpload", expect.objectContaining({ expectedFileName: fileName, expectedHeadRevision: 3 })],
        ["finalizeActivityMapThumbnailUpload", expect.objectContaining({ expectedFileName: fileName, expectedHeadRevision: 3 })],
      ]));
      const image = await waitFor(() => {
        const result = view.container.querySelector(`img[src="${url}"]`);
        expect(result).toBeInTheDocument();
        return result!;
      });
      expect(view.getByTestId("route-map")).toBe(liveRoute);
      fireEvent.load(image);
      await waitFor(() => expect(image).toHaveStyle({ opacity: "1" }));
      expect(view.queryByTestId("route-map")).not.toBeInTheDocument();

      act(() => observeCard([{ isIntersecting: false }]));
      act(() => observeCard([{ isIntersecting: true }]));
      await waitFor(() => expect(view.container.querySelector(`img[src="${url}"]`)).toBeInTheDocument());
      expect(thumbnailInvocations()).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { contentRevision: undefined, contentSelectedRevision: undefined },
    { contentRevision: 1, contentSelectedRevision: 2 },
  ])("renders the feed route on map tiles without publishing when the revisions are missing or invalid (%j)", async (revisions) => {
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} {...revisions} />,
      { authenticated: false });
    const route = await view.findByTestId("route-map");
    expect(route).toHaveAttribute("data-polyline", feedProps.polyline);
    expect(routeMapControl.previewOnly).toBe(false);
    expect(mapSubscription).not.toHaveBeenCalled();
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("publishes only the missing multipart shape from the mobile feed", async () => {
    installSuccessfulCoordinator();
    const activity = {
      ...createMockActivity({ id: baseProps.activityId, userId: baseProps.userId, thumbnailTrack: "",
        visibility: "everyone", contentRevision: 3, contentSelectedRevision: 1,
        segmentEffortCount: 0, photoCount: 0, mapImageUrl: storageUrl(multipartWideFileName) }),
      encodedPolylineParts: multipartPolylines,
      feedMapPreviewApproval: { uid: null },
    };
    const view = renderWithProviders(<MobileRouteThumbnail activity={activity} content={null} />, { authenticated: false });
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    for (const { data } of thumbnailInvocations()) expect(data).toMatchObject({
      expectedFileName: multipartSquareFileName, expectedHeadRevision: 3, variant: "square",
    });
    expect(routeMapControl.parts).toEqual(multipartPoints);
    expect(view.container.querySelector(`img[src="${storageUrl(multipartWideFileName)}"]`)).toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
  });

  it.each([
    { contentRevision: 3, contentSelectedRevision: 1 },
    { contentRevision: undefined, contentSelectedRevision: undefined },
  ])("reuses the stored multipart variant after the server omits geometry (%j)", async revisions => {
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} {...revisions} polyline=""
      mapImageUrl={storageUrl(multipartWideFileName)} squareImageUrl={storageUrl(multipartSquareFileName)}
      shape="square" publishBothShapes />, { authenticated: false });
    await waitFor(() => expect(view.container.querySelector(`img[src="${storageUrl(multipartSquareFileName)}"]`)).toBeInTheDocument());
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("requires live approval if the current viewer differs from the feed audience", async () => {
    const url = storageUrl(wideFileName);
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} mapImageUrl={url} />,
      { authenticated: true, user: { uid: "different-viewer" } });
    await waitFor(() => expect(liveEnabled()).toBe(true));
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
  });

  it("requires live verification without home-feed approval", async () => {
    const url = storageUrl(wideFileName);
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} feedPreviewApproval={undefined} mapImageUrl={url} />, { authenticated: false });
    await waitFor(() => expect(liveEnabled()).toBe(true));
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    liveMaps.maps[feedProps.activityId] = null;
    view.rerender(<PublicActivityRouteThumbnail {...feedProps} feedPreviewApproval={undefined} mapImageUrl={url} />);
    expect(await view.findByRole("status")).toHaveTextContent(/확인된 공개 경로가 없습니다|No currently verified public route/);
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
  });
});
