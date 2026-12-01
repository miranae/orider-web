import { encodePolyline } from "../../utils/polyline";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import {
  mockCallableInvocations,
  setCallableImplementation,
} from "../../__tests__/mocks/firebase";
import PublicActivityRouteThumbnail, { CanonicalActivityRouteThumbnail as ActivityRouteThumbnail } from "./ActivityRouteThumbnail";
import type { PublicActivityMap } from "../../services/publicActivityMaps";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import type { Map as MapboxMap } from "mapbox-gl";

const thumbnailAnalytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("../../services/analytics", async importOriginal => ({
  ...(await importOriginal<typeof import("../../services/analytics")>()), track: thumbnailAnalytics.track,
}));

const liveMaps = vi.hoisted(() => ({ maps: {} as Record<string, PublicActivityMap | null>, failed: false }));
const mapSubscription = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/usePublicActivityMaps", () => ({ usePublicActivityMaps: (ids: string[], enabled: boolean, options?: { deferInitialLoad?: boolean }) => {
  mapSubscription(ids, enabled, options); return liveMaps;
} }));

const routeMapControl = vi.hoisted(() => ({
  delayNextCapture: false,
  delayedOnLoad: null as (() => void) | null,
  liveCanvas: false,
  liveFallback: false,
  projectionForCapture: false,
  liveMounts: 0,
  parts: undefined as [number, number][][] | undefined,
}));

vi.mock("../RouteMap", async () => {
  const React = await import("react");
  return {
    default: function RouteMapMock({
      onLoad,
      onFallback,
      pixelRatio,
      routeParts,
    }: {
      onLoad?: (map?: MapboxMap) => void;
      onFallback?: () => void;
      pixelRatio?: number;
      routeParts?: [number, number][][];
    }) {
      routeMapControl.parts = routeParts;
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
          if (routeMapControl.liveFallback) onFallback?.();
          else if (routeMapControl.liveCanvas) onLoad?.(map);
          return;
        }
        if (routeMapControl.delayNextCapture) {
          routeMapControl.delayNextCapture = false;
          routeMapControl.delayedOnLoad = onLoad ?? null;
          return;
        }
        onLoad?.(map);
      }, [onFallback, onLoad, pixelRatio, preserveDrawingBuffer]);
      return preserveDrawingBuffer
        ? <canvas ref={canvasRef} data-testid="capture-map" />
        : <div data-testid="route-map">{routeMapControl.liveCanvas && <canvas ref={canvasRef} data-testid="live-canvas" />}</div>;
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

  it("renders transferred track pieces independently and never publishes a joined canonical image", async () => {
    const parts: [number, number][][] = [[[37,127],[37.01,127.01]], [[38,128],[38.01,128.01]]];
    liveMaps.maps[baseProps.activityId] = { activityId: baseProps.activityId, revision: "gap-1", privacyEnabled: false,
      contentRevision: 2, contentSelectedRevision: 2,
      mapPreview: { encodedPolyline: null, encodedPolylineParts: parts.map(encodePolyline), imageUrl: null } };
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} />,
      {authenticated:true, user:{uid:baseProps.userId}});
    await waitFor(() => expect(view.getByTestId("route-map")).toBeInTheDocument());
    expect(routeMapControl.parts).toEqual(parts);
    expect(thumbnailInvocations()).toHaveLength(0);
    expect(view.queryByTestId("capture-map")).not.toBeInTheDocument();
  });

  it.each([{}, { contentRevision: 1, contentSelectedRevision: 1 }])("publishes with the live route head instead of missing/stale card revisions: %j", async cardRevisions => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "live-5-2", privacyEnabled: false,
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
    { existingImage: false, privacyEnabled: false, calls: 2 },
    { existingImage: true, privacyEnabled: false, calls: 0 },
    { existingImage: false, privacyEnabled: true, calls: 0 },
  ])("reuses canonical publication without rendering a second detail map: %j", async ({ existingImage, privacyEnabled, calls }) => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "detail-1", privacyEnabled,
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

  it("signals the host only once a canonical wide URL is available", async () => {
    installSuccessfulCoordinator();
    let complete: (() => void) | undefined;
    setCallableImplementation("finalizeActivityMapThumbnailUpload", () => new Promise(resolve => {
      complete = () => resolve({ data: { mapImageUrl: storageUrl(wideFileName) } });
    }));
    const onSettled = vi.fn();
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "embedded-map-1", privacyEnabled: false,
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(complete).toBeDefined());
    expect(onSettled).not.toHaveBeenCalled();
    await act(async () => complete?.());
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  });

  it("draws the authorized medal into the image before publishing the canonical thumbnail", async () => {
    routeMapControl.projectionForCapture = true;
    installSuccessfulCoordinator();
    const fillText = vi.fn();
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillText,
    } as unknown as CanvasRenderingContext2D);
    setCallableImplementation("getActivityPublicStreams", () => ({ data: {
      activityId: baseProps.activityId, state: "available", mapMedals: [{ id: "effort", segmentId: "published-segment", kind: "pr", rank: 2 }],
    } }));
    setCallableImplementation("getPublicSegmentMetadata", () => ({ data: { items: [
      { id: "published-segment", status: "active", startLatlng: [37.56675, 126.9785] },
    ] } }));
    try {
      renderWithProviders(<ActivityRouteThumbnail {...baseProps} contentRevision={1} contentSelectedRevision={1} captureOnly segmentEffortCount={3} />,
        { authenticated: true, user: { uid: baseProps.userId } });
      await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
      expect(fillText.mock.calls[0]?.[0]).toBe("2");
      expect(fillText.mock.calls[0]?.[1]).toBeGreaterThan(0);
      expect(fillText.mock.calls[0]?.[2]).toBeGreaterThan(0);
      expect(mockCallableInvocations).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: "getPublicSegmentMetadata", data: { ids: ["published-segment"], publicOnly: true } }),
        expect.objectContaining({ name: "finalizeActivityMapThumbnailUpload", data: expect.objectContaining({ mapProjection: expect.stringMatching(/;medals$/) }) }),
      ]));
    } finally {
      canvas.mockRestore();
    }
  });

  it("does not publish a thumbnail when segment medals cannot be loaded", async () => {
    routeMapControl.projectionForCapture = true;
    installSuccessfulCoordinator();
    setCallableImplementation("getActivityPublicStreams", () => { throw new Error("temporary stream failure"); });
    const onSettled = vi.fn();
    renderWithProviders(<ActivityRouteThumbnail {...baseProps} contentRevision={1} contentSelectedRevision={1}
      captureOnly segmentEffortCount={1} onSettled={onSettled} />, { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(mockCallableInvocations.some(({ name }) => name === "getActivityPublicStreams")).toBe(true);
    expect(thumbnailInvocations()).toHaveLength(0);
  });

  it("records a visible live map while background capture is still pending", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    thumbnailAnalytics.track.mockClear();
    routeMapControl.liveCanvas = true;
    routeMapControl.delayNextCapture = true;
    const props = { ...baseProps, activityId: "live-first-activity" };
    liveMaps.maps[props.activityId] = {
      activityId: props.activityId, revision: "live-first", privacyEnabled: false,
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

  it.each([
    { name: "server has no route", privacy: false },
    { name: "map privacy is enabled", privacy: true },
  ])("settles the host without publishing when $name", async ({ privacy }) => {
    installSuccessfulCoordinator();
    liveMaps.maps[baseProps.activityId] = privacy ? {
      activityId: baseProps.activityId, revision: "private-1", privacyEnabled: true,
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    } : null;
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
      activityId: baseProps.activityId, revision: "embedded-map-2", privacyEnabled: false,
      contentRevision: 1, contentSelectedRevision: 1,
      mapPreview: { encodedPolyline: baseProps.polyline, imageUrl: null },
    };
    const onSettled = vi.fn();
    renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} onSettled={onSettled} />,
      { authenticated: true, user: { uid: baseProps.userId } });
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
  });

  it("keeps a published wide image when the same revision's preview hash changes", async () => {
    const oldImage = storageUrl("activity-123.r1.route-v2-05b5fd248435068c.webp");
    liveMaps.maps[baseProps.activityId] = {
      activityId: baseProps.activityId, revision: "projection-updated", privacyEnabled: false,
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
        activityId: baseProps.activityId, revision: "projection-updated", privacyEnabled: false,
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
      activityId: baseProps.activityId, revision: "old-server", privacyEnabled: false,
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
      activityId: baseProps.activityId, revision: "live-3-1", privacyEnabled: false,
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

  it("releases the public map subscription when a previously visible card leaves the viewport", () => {
    let observeVisibility!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof observeVisibility) { observeVisibility = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      renderWithProviders(<PublicActivityRouteThumbnail {...baseProps} />);
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], false, expect.anything());
      act(() => observeVisibility([{ isIntersecting: true }]));
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], true, expect.anything());
      act(() => observeVisibility([{ isIntersecting: false }]));
      expect(mapSubscription).toHaveBeenLastCalledWith([baseProps.activityId], false, expect.anything());
    } finally { vi.unstubAllGlobals(); }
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

describe("ActivityRouteThumbnail feed preview without a live lookup", () => {
  const LIVE_FAILED = /확인하지 못했습니다|could not be verified/;
  const LIVE_UNAVAILABLE = /확인된 공개 경로가 없습니다|No currently verified public route/;
  const feedProps = { ...baseProps, contentRevision: 3, contentSelectedRevision: 1, feedPreviewApproval: { uid: null } };
  const signedInFeedProps = { ...feedProps, feedPreviewApproval: { uid: "viewer-789" } };
  const liveEnabled = () => mapSubscription.mock.calls.some(([, enabled, options]) => enabled === true && !options?.deferInitialLoad);
  const liveMap = (activityId: string, imageUrl: string | null = null): PublicActivityMap => ({
    activityId, revision: `live-${activityId}`, privacyEnabled: false, contentRevision: 3, contentSelectedRevision: 1,
    mapPreview: { encodedPolyline: baseProps.polyline, imageUrl },
  });
  beforeEach(() => {
    liveMaps.maps = {};
    liveMaps.failed = false;
    mapSubscription.mockClear();
    thumbnailAnalytics.track.mockClear();
    routeMapControl.liveCanvas = false;
    routeMapControl.liveFallback = false;
    routeMapControl.liveMounts = 0;
  });
  afterEach(() => { resetRuntimeConfigForTests(); vi.restoreAllMocks(); });

  it("shows the stored wide image from feed data without an initial public map lookup", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(2560);
    installSuccessfulCoordinator();
    const onSettled = vi.fn();
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} mapImageUrl={storageUrl(wideFileName)} onSettled={onSettled} />,
      { authenticated: true, user: { uid: "viewer-789" } });
    await waitFor(() => expect(view.container.querySelector(`img[src="${storageUrl(wideFileName)}"]`)).toHaveStyle({ opacity: "1" }));
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledExactlyOnceWith("activity_map_thumbnail", expect.objectContaining({
      outcome: "stored", reason: "stored_image", previewMs: expect.any(Number),
    })));
    expect(mapSubscription).toHaveBeenCalled();
    expect(liveEnabled()).toBe(false);
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(mockCallableInvocations.some(({ name }) => name === "getActivityPublicMaps")).toBe(false);
    expect(thumbnailInvocations()).toEqual([]);
  });

  it("uses only the square image for a square card", async () => {
    const square = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} layout="mobile" shape="square"
      mapImageUrl={storageUrl(wideFileName)} squareImageUrl={storageUrl(squareFileName)} />, { authenticated: false });
    await waitFor(() => expect(square.container.querySelector(`img[src="${storageUrl(squareFileName)}"]`)).toBeInTheDocument());
    expect(square.container.querySelector(`img[src="${storageUrl(wideFileName)}"]`)).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(false);
    square.unmount();
    // 정사각 이미지가 없으면 wide 이미지로 건너뛰지 않고 지금처럼 공개 지도를 조회한다.
    const wideOnly = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} layout="mobile" shape="square"
      mapImageUrl={storageUrl(wideFileName)} />, { authenticated: false });
    await waitFor(() => expect(liveEnabled()).toBe(true));
    expect(wideOnly.container.querySelector(`img[src="${storageUrl(wideFileName)}"]`)).not.toBeInTheDocument();
  });

  it("falls back to the live lookup when the feed image fails to load", async () => {
    installSuccessfulCoordinator();
    const onSettled = vi.fn();
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} mapImageUrl={storageUrl(wideFileName)} onSettled={onSettled} />,
      { authenticated: true, user: { uid: "viewer-789" } });
    const image = await waitFor(() => {
      const element = view.container.querySelector<HTMLImageElement>(`img[src="${storageUrl(wideFileName)}"]`);
      expect(element).toBeInTheDocument();
      return element!;
    });
    expect(liveEnabled()).toBe(false);
    onSettled.mockClear();
    fireEvent.error(image);
    await waitFor(() => expect(liveEnabled()).toBe(true));
    // 실시간 확인 전에는 받은 경로만 그리고 캡처·완료 신호는 없다.
    await waitFor(() => expect(view.getByTestId("route-map")).toBeInTheDocument());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(thumbnailInvocations()).toEqual([]);
    expect(onSettled).not.toHaveBeenCalled();
    liveMaps.maps[feedProps.activityId] = liveMap(feedProps.activityId);
    view.rerender(<PublicActivityRouteThumbnail {...feedProps} mapImageUrl={storageUrl(wideFileName)} onSettled={onSettled} />);
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
  });

  it("falls back to the live lookup when the feed image is not the canonical file for this route", async () => {
    const otherRevision = storageUrl("activity-123.r2.route-v2-05b5fd248435068c.webp");
    const onSettled = vi.fn();
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} mapImageUrl={otherRevision} onSettled={onSettled} />,
      { authenticated: false });
    await waitFor(() => expect(liveEnabled()).toBe(true));
    expect(view.container.querySelector(`img[src="${otherRevision}"]`)).not.toBeInTheDocument();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(onSettled).not.toHaveBeenCalled();
  });

  it("draws the feed route while the live map loads, then hands over to the authorised live map for capture", async () => {
    resetRuntimeConfigForTests({ activityThumbnailSampleRate: 1 });
    routeMapControl.liveCanvas = true;
    let n = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback: BlobCallback) { callback(new Blob(["x"], { type: "image/webp" })); });
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:feed-${++n}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    installSuccessfulCoordinator();
    const props = { ...signedInFeedProps, activityId: "feed-preview-handover" };
    const onSettled = vi.fn();
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...props} onSettled={onSettled} />,
      { authenticated: true, user: { uid: "viewer-789" } });
    await waitFor(() => expect(view.container.querySelector("img[src^='blob:feed-']")).toBeInTheDocument());
    expect(view.container.querySelector("[data-map-thumbnail-skeleton]")).not.toBeInTheDocument();
    expect(liveEnabled()).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(thumbnailInvocations()).toEqual([]);
    expect(view.queryByTestId("capture-map")).not.toBeInTheDocument();
    expect(onSettled).not.toHaveBeenCalled();
    expect(thumbnailAnalytics.track).not.toHaveBeenCalled();
    liveMaps.maps[props.activityId] = liveMap(props.activityId);
    view.rerender(<PublicActivityRouteThumbnail {...props} onSettled={onSettled} />);
    // 같은 경로·리비전이면 실시간 지도는 받은 경로로 그린 화면을 그대로 이어 쓰고 다시 그리지 않는다.
    expect(view.container.querySelector("img[src^='blob:feed-']")).toBeInTheDocument();
    await waitFor(() => expect(thumbnailInvocations()).toHaveLength(2));
    expect(routeMapControl.liveMounts).toBe(1);
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(thumbnailAnalytics.track).toHaveBeenCalledExactlyOnceWith("activity_map_thumbnail", expect.objectContaining({ outcome: "live" })));
  });

  it("keeps the feed route on a rate-limited lookup and settles the host only after the failure delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      liveMaps.failed = true;
      const onSettled = vi.fn();
      const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} onSettled={onSettled} />,
        { authenticated: true, user: { uid: "viewer-789" } });
      await waitFor(() => expect(view.getByTestId("route-map")).toBeInTheDocument());
      expect(view.queryByRole("status")).not.toBeInTheDocument();
      expect(view.container.textContent).not.toMatch(LIVE_FAILED);
      await act(async () => { vi.advanceTimersByTime(5_000); });
      expect(onSettled).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(8_000); });
      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(thumbnailInvocations()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets a definite unavailable answer override the feed route", async () => {
    liveMaps.maps[feedProps.activityId] = null;
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} />, { authenticated: false });
    expect(await view.findByRole("status")).toHaveTextContent(LIVE_UNAVAILABLE);
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
  });

  it("keeps the latest protected route from replacing itself with the old feed image when scrolling", async () => {
    const url = storageUrl(wideFileName);
    const props = { ...feedProps, mapImageUrl: url };
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...props} />, { authenticated: false });
    await waitFor(() => expect(view.container.querySelector(`img[src="${url}"]`)).toBeInTheDocument());
    liveMaps.maps[props.activityId] = {
      ...liveMap(props.activityId),
      privacyEnabled: true,
      mapPreview: { encodedPolyline: "37.5667,126.9784;37.5668,126.9786", imageUrl: null },
    };
    view.rerender(<PublicActivityRouteThumbnail {...props} />);
    await waitFor(() => expect(view.getByTestId("route-map")).toBeInTheDocument());
    expect(view.container.querySelector(`img[src="${url}"]`)).not.toBeInTheDocument();
    liveMaps.maps = {};
    view.rerender(<PublicActivityRouteThumbnail {...props} />);
    expect(view.getByTestId("route-map")).toBeInTheDocument();
    expect(view.container.querySelector(`img[src="${url}"]`)).not.toBeInTheDocument();
  });

  it("remembers a definitive denial when the visible subscription drops its result", async () => {
    liveMaps.maps[feedProps.activityId] = null;
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} />, { authenticated: false });
    expect(await view.findByRole("status")).toHaveTextContent(LIVE_UNAVAILABLE);
    liveMaps.maps = {};
    view.rerender(<PublicActivityRouteThumbnail {...feedProps} />);
    expect(view.getByRole("status")).toHaveTextContent(LIVE_UNAVAILABLE);
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
  });

  it("does not show a cached feed preview authorized for another viewer", async () => {
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...signedInFeedProps} mapImageUrl={storageUrl(wideFileName)} />,
      { authenticated: true, user: { uid: "different-viewer" } });
    await waitFor(() => expect(liveEnabled()).toBe(true));
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
  });

  it("keeps the verified-only path for hidden-endpoint activities", async () => {
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} mapImageUrl={storageUrl(wideFileName)} mapPrivacyEnabled />,
      { authenticated: false });
    expect(liveEnabled()).toBe(true);
    expect(view.container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
    expect(view.queryByTestId("route-map")).not.toBeInTheDocument();
    liveMaps.failed = true;
    view.rerender(<PublicActivityRouteThumbnail {...feedProps} mapImageUrl={storageUrl(wideFileName)} mapPrivacyEnabled />);
    expect(await view.findByRole("status")).toHaveTextContent(LIVE_FAILED);
    expect(view.container.querySelector("img")).not.toBeInTheDocument();
  });

  it("keeps today's texts when the feed has nothing to draw", async () => {
    const view = renderWithProviders(<PublicActivityRouteThumbnail {...feedProps} polyline="" />, { authenticated: false });
    expect(liveEnabled()).toBe(true);
    expect(view.container.querySelector("[data-map-thumbnail-skeleton]")).toBeInTheDocument();
    liveMaps.failed = true;
    view.rerender(<PublicActivityRouteThumbnail {...feedProps} polyline="" />);
    expect(await view.findByRole("status")).toHaveTextContent(LIVE_FAILED);
  });
});
