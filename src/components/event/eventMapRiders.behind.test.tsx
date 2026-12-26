import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createLabelPlacer } from "../../vendor/world-observer";
import BroadcastRiders from "./eventMapRiders";

const host = document.createElement("div");
const handlers = new Map<string, () => void>();
let cameraY = 0.6;
const map = {
  getCanvasContainer: () => host, getContainer: () => host, getPitch: () => 60, getBearing: () => 0,
  getFreeCameraOptions: () => ({ position: { x: 0.5, y: cameraY } }),
  project: () => ({ x: 200, y: 200 }), triggerRepaint: () => {},
  on: (name: string, run: () => void) => handlers.set(name, run), off: (name: string) => handlers.delete(name),
};
vi.mock("react-map-gl/mapbox", () => ({ useMap: () => ({ current: { getMap: () => map } }) }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("카메라 뒤로 간 주행자는 이름표까지 숨기고, 앞에 오면 다시 보인다", () => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  vi.spyOn(host, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(host, "clientHeight", "get").mockReturnValue(400);
  const rider = { uid: "a", displayName: "가", lat: 0, lng: 0, status: "RIDING", rank: 1 } as never;
  const view = {
    sample: () => new Map(), placer: createLabelPlacer(), progress: null,
    renderRider: () => <div className="observer-pin" data-lane="0"><i /><div className="event-map-nickname">가</div></div>,
  } as never;
  render(<BroadcastRiders locations={[rider]} selectedUid={null} view={view} onPick={() => {}} />);
  const label = () => host.querySelector(".event-map-nickname")!;
  const draw = (y: number) => { cameraY = y; act(() => handlers.get("render")!()); };
  draw(0.6);
  expect(label().hasAttribute("data-shown")).toBe(true);
  draw(0.4);
  expect(label().hasAttribute("data-shown")).toBe(false);
  draw(0.6);
  expect(label().hasAttribute("data-shown")).toBe(true);
  cleanup();
  expect(handlers.size).toBe(0);
});
