import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasToPng, drawActivityShareCard, downloadShareCard } from "./activityShareCard";
import { saveAs } from "file-saver";

vi.mock("file-saver", () => ({ saveAs: vi.fn() }));

beforeEach(() => { stubPath2D(); });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function context() {
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    font: "",
    fillRect: vi.fn(),
    roundRect: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn(() => ({ width: 100 })),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    fillRectStyles: [] as string[],
    fillTextStyles: [] as string[],
  };
  ctx.fillRect.mockImplementation(() => ctx.fillRectStyles.push(ctx.fillStyle));
  ctx.fillText.mockImplementation(() => ctx.fillTextStyles.push(ctx.fillStyle));
  return ctx as unknown as CanvasRenderingContext2D & { fillRectStyles: string[]; fillTextStyles: string[] };
}

function stubPath2D() {
  const paths: string[] = [];
  vi.stubGlobal("Path2D", class {
    constructor(path: string) { paths.push(path); }
  });
  return paths;
}

describe("drawActivityShareCard privacy", () => {
  it("does not load a route image when privacy filtering disables it", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    const image = vi.spyOn(globalThis, "Image");

    await drawActivityShareCard({
      title: "Private ride", athlete: "Rider", sport: "Ride", date: "Today",
      distance: "10 km", duration: "30:00", elevation: "100 m",
      distanceLabel: "Distance", durationLabel: "Time", elevationLabel: "Elevation",
      elevationProfileLabel: "Elevation profile",
      performanceLabel: "Ride performance",
      footer: "O-Rider", backgroundImageUrl: "https://example.com/precise-route.png",
      includeRouteImage: false,
    });

    expect(image).not.toHaveBeenCalled();
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("bounds every user-provided text field to its drawing column", async () => {
    const ctx = context();
    vi.mocked(ctx.measureText).mockImplementation((text) => ({ width: String(text).length * 20 }) as TextMetrics);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    const long = "x".repeat(200);
    await drawActivityShareCard({
      title: long, athlete: long, sport: long, date: long,
      distance: long, duration: long, elevation: long,
      distanceLabel: long, durationLabel: long, elevationLabel: long,
      elevationProfileLabel: long, performanceLabel: long, footer: long, includeRouteImage: false,
    });
    const drawn = vi.mocked(ctx.fillText).mock.calls.map(([text]) => String(text));
    expect(drawn.filter((text) => text.includes("…")).length).toBeGreaterThanOrEqual(9);
    expect(drawn.every((text) => text === "O·RIDER" || text.includes("orider.co.kr") || text.length < long.length)).toBe(true);
  });

  it("uses the established Safari-safe file saver", () => {
    const blob = new Blob(["png"], { type: "image/png" });
    downloadShareCard(blob, "ride.png");
    expect(saveAs).toHaveBeenCalledWith(blob, "ride.png");
  });

  it("draws a finite filled elevation profile and preserves its final point", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    const elevationProfile = Array.from({ length: 500 }, (_, index) => ({ distance: index * 10, elevation: 100 + Math.sin(index / 10) * 30 }));
    elevationProfile.splice(120, 0, { distance: Number.NaN, elevation: 999 });
    await drawActivityShareCard({ ...cardInput(), elevationProfile });
    const lineCalls = vi.mocked(ctx.lineTo).mock.calls;
    const coordinates = lineCalls.flat();
    const chartLineCalls = lineCalls;
    expect(ctx.fill).toHaveBeenCalledTimes(3);
    expect(coordinates.every(Number.isFinite)).toBe(true);
    expect(chartLineCalls.some(([x]) => x === 332)).toBe(true);
    expect(chartLineCalls.every(([x, y]) => Number(x) >= 32 && Number(x) <= 332 && Number(y) >= 510 && Number(y) <= 562)).toBe(true);
    expect(ctx.stroke).toHaveBeenCalledTimes(2);
    expect(ctx.strokeStyle).toBe("#4FD5D1");
    expect(ctx.lineWidth).toBe(2.5);
    expect(ctx.fillText).toHaveBeenCalledWith("Elevation profile · Elevation 100 m", 332, 500);
    const overlayCall = vi.mocked(ctx.fillRect).mock.calls.findIndex(([x, y, width, height]) =>
      x === 24 && y === 484 && width === 316 && height === 92,
    );
    expect(overlayCall).toBeGreaterThanOrEqual(0);
    expect(ctx.fillRectStyles[overlayCall]).toBe("rgba(0,0,0,.10)");
    expect(ctx.fillRect).toHaveBeenCalledWith(32, 568, 300, 1);
  });

  it("handles a flat elevation profile without invalid coordinates", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    await drawActivityShareCard({ ...cardInput(), elevationProfile: [{ distance: 0, elevation: 120 }, { distance: 1_000, elevation: 120 }] });
    expect(vi.mocked(ctx.lineTo).mock.calls.flat().every(Number.isFinite)).toBe(true);
    expect(vi.mocked(ctx.lineTo).mock.calls.some(([, y]) => y === 536)).toBe(true);
  });

  it("renders compact activity weather on the map", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    await drawActivityShareCard({
      ...cardInput(),
      weather: { temperature: 25, feelsLike: 29.8, humidity: 89, windSpeed: 1.5, windDirection: 90, weatherCode: 1 },
    });
    const labels = vi.mocked(ctx.fillText).mock.calls.map(([text]) => String(text));
    expect(labels).toContain("☀︎ 25°C  ·  ≈ 30°C");
    expect(labels).toContain("RH 89%  ·  E 1.5 m/s");
    expect(ctx.fillText).toHaveBeenCalledWith("☀︎ 25°C  ·  ≈ 30°C", 1056, 34);
    expect(ctx.fillText).toHaveBeenCalledWith("RH 89%  ·  E 1.5 m/s", 1056, 49);
  });

  it("places the Orider lockup at the top left", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    await drawActivityShareCard(cardInput());
    expect(ctx.fillText).toHaveBeenCalledWith("O·RIDER", 44, 37);
    expect(ctx.roundRect).toHaveBeenCalledWith(24, 24, 14, 14, 14 * 0.22);
    expect(ctx.translate).toHaveBeenCalledWith(24, 24);
    // The source path uses a 288-unit grid inside the favicon's 100-unit viewBox.
    const [[scaleX, scaleY]] = vi.mocked(ctx.scale).mock.calls;
    expect(scaleX * 288).toBeCloseTo(14);
    expect(scaleY).toBe(scaleX);
    expect(ctx.fill).toHaveBeenCalledWith(expect.any(Path2D), "evenodd");
    const activityLineCall = vi.mocked(ctx.fillText).mock.calls.findIndex(([text]) => text === "Ride · Today");
    expect(ctx.fillTextStyles[activityLineCall]).toBe("#FFFFFF");
  });

  it("draws a fresh RouteMap canvas once without a map-wide shade overlay", async () => {
    const ctx = context();
    const paths = stubPath2D();
    const routeCanvas = document.createElement("canvas");
    routeCanvas.width = 2160;
    routeCanvas.height = 1200;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    const image = vi.spyOn(globalThis, "Image");
    const canvas = await drawActivityShareCard({ ...cardInput(), includeRouteImage: true, routeCanvas });
    expect(canvas.height).toBe(600);
    expect(ctx.drawImage).toHaveBeenCalledOnce();
    expect(ctx.drawImage).toHaveBeenCalledWith(routeCanvas, 0, 0, 1080, 600);
    expect(image).not.toHaveBeenCalled();
    expect(ctx.createLinearGradient).not.toHaveBeenCalled();
    expect(paths).toHaveLength(3);
    expect(ctx.translate).toHaveBeenCalledWith(774, 563);
    expect(ctx.scale).toHaveBeenCalledWith(53 / 88, 53 / 88);
    expect(ctx.fillText).toHaveBeenCalledWith("© Mapbox · © OpenStreetMap", 1056, 574);
  });

  it("adds map attribution when the non-static fallback image is used", async () => {
    const ctx = context();
    const paths = stubPath2D();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    class FallbackImage {
      crossOrigin = ""; naturalWidth = 1080; naturalHeight = 600;
      onload: (() => void) | null = null; onerror: (() => void) | null = null; private value = "";
      set src(value: string) {
        this.value = value;
        if (value) queueMicrotask(() => value.includes("static") ? this.onerror?.() : this.onload?.());
      }
      get src() { return this.value; }
    }
    vi.stubGlobal("Image", FallbackImage);
    await drawActivityShareCard({
      ...cardInput(), includeRouteImage: true,
      backgroundImageUrl: "https://example.com/canvas-map.png",
    });
    expect(ctx.drawImage).toHaveBeenCalledOnce();
    expect(paths).toHaveLength(3);
    expect(ctx.fillText).toHaveBeenCalledWith("© Mapbox · © OpenStreetMap", 1056, 574);
  });

  it("keeps activity text inside the right rail and groups profile text with its chart", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    await drawActivityShareCard({
      ...cardInput(),
      elevationProfile: [{ distance: 0, elevation: 115 }, { distance: 1_000, elevation: 229 }],
      performanceMetrics: Array.from({ length: 6 }, (_, index) => ({ label: `Metric ${index}`, value: String(index) })),
    });
    const localProfileText = "Elevation profile · Elevation 100 m";
    expect(vi.mocked(ctx.fillText).mock.calls.every(([text, x]) =>
      text === "O·RIDER" ? x === 44 : text === localProfileText ? x === 332 : Number(x) >= 756,
    )).toBe(true);
    const labels = vi.mocked(ctx.fillText).mock.calls.map(([text]) => String(text));
    expect(labels.filter((text) => text === "100 m")).toHaveLength(0);
    expect(labels.filter((text) => text === "Elevation")).toHaveLength(0);
    expect(labels.filter((text) => text === localProfileText)).toHaveLength(1);
    expect(ctx.textAlign).toBe("right");
  });

  it("does not render an empty elevation section or duplicate the footer", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    await drawActivityShareCard({ ...cardInput(), elevationProfile: [] });
    const labels = vi.mocked(ctx.fillText).mock.calls.map(([text]) => text);
    expect(labels).not.toContain("Elevation profile");
    expect(labels.filter((text) => text === "O-Rider")).toHaveLength(1);
    expect(ctx.fillRect).not.toHaveBeenCalledWith(24, 484, 316, 92);
  });

  it("stops waiting for a route image after the timeout", async () => {
    vi.useFakeTimers();
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    class PendingImage { crossOrigin = ""; onload: (() => void) | null = null; onerror: (() => void) | null = null; src = ""; }
    vi.stubGlobal("Image", PendingImage);
    const drawing = drawActivityShareCard({ ...cardInput(), includeRouteImage: true, backgroundImageUrl: "https://example.com/map.png" });
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(drawing).resolves.toBeInstanceOf(HTMLCanvasElement);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it("settles route image loading when generation is aborted", async () => {
    const ctx = context();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx);
    class PendingImage { crossOrigin = ""; onload: (() => void) | null = null; onerror: (() => void) | null = null; src = ""; }
    vi.stubGlobal("Image", PendingImage);
    const controller = new AbortController();
    const drawing = drawActivityShareCard({ ...cardInput(), includeRouteImage: true, backgroundImageUrl: "https://example.com/map.png" }, controller.signal);
    controller.abort();
    await expect(drawing).resolves.toBeInstanceOf(HTMLCanvasElement);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });
});

function cardInput() {
  return {
    title: "Ride", athlete: "Rider", sport: "Ride", date: "Today",
    distance: "10 km", duration: "30:00", elevation: "100 m",
    distanceLabel: "Distance", durationLabel: "Time", elevationLabel: "Elevation",
    elevationProfileLabel: "Elevation profile",
    performanceLabel: "Ride performance",
    footer: "O-Rider", includeRouteImage: false,
  };
}


describe("canvasToPng", () => {
  it("finishes a missing encoding callback and ignores its late result", async () => {
    vi.useFakeTimers();
    const canvas = document.createElement("canvas");
    let finish!: BlobCallback;
    vi.spyOn(canvas, "toBlob").mockImplementation(callback => { finish = callback; });
    const result = canvasToPng(canvas);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await result).toBeNull();
    finish(new Blob(["late"], { type: "image/png" }));
    expect(await result).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels encoding promptly on unmount and clears its timer", async () => {
    vi.useFakeTimers();
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toBlob").mockImplementation(() => {});
    const controller = new AbortController();
    const result = canvasToPng(canvas, controller.signal);
    controller.abort();
    expect(await result).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves a successful PNG and clears its timer", async () => {
    vi.useFakeTimers();
    const blob = new Blob(["png"], { type: "image/png" });
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "toBlob").mockImplementation(callback => { callback(blob); });
    expect(await canvasToPng(canvas)).toBe(blob);
    expect(vi.getTimerCount()).toBe(0);
  });
});
