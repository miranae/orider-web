import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BroadcastStyle, ChaseCameraControl } from "./eventMapBroadcast";

const target = vi.hoisted(() => ({
  isStyleLoaded: () => false, on: vi.fn(), off: vi.fn(), once: vi.fn(), getCanvasContainer: () => undefined,
  setTerrain: vi.fn(), setFog: vi.fn(), jumpTo: vi.fn(),
}));
vi.mock("react-map-gl/mapbox", () => ({useMap: () => ({current: {getMap: () => target}})}));
afterEach(cleanup);

it("중계 화면을 끄면 기울기·방향·지형·안개를 되돌린다", () => {
  const view = render(<><BroadcastStyle /><ChaseCameraControl camera={{view: "drone", sample: () => null, onUserGesture: () => {}}} /></>);
  view.unmount();
  expect(target.setTerrain).toHaveBeenCalledWith(null);
  expect(target.setFog).toHaveBeenCalledWith(null);
  expect(target.jumpTo).toHaveBeenCalledWith({pitch: 0, bearing: 0});
});
