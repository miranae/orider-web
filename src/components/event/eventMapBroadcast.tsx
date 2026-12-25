/** 중계 화면용 지도: 위성 스타일·지형·안개와 진행 방향을 따라가는 카메라. */
import { useEffect, useRef, type ReactNode } from "react";
import { useMap } from "react-map-gl/mapbox";
import { applyKoreaCyclingStyle } from "../../utils/mapbox";
import { resolveMapboxColor } from "../../utils/cssColor";
import { DEFAULT_THEME } from "../../theme/themes";
import type { LabelPlacer } from "../../vendor/world-observer/labels";
import type { LocationData } from "./EventMap";

export const BROADCAST_STYLE = "mapbox://styles/mapbox/satellite-streets-v12";
const dark = DEFAULT_THEME.scheme.dark.colors;
/** Mapbox 는 oklch 를 읽지 못해 rgb 로 바꿔 넘긴다. */
export const broadcastRoute = () => ({
  casing: resolveMapboxColor(dark.textPrimary), line: resolveMapboxColor(dark.accent), travelled: resolveMapboxColor(dark.textQuaternary),
});
const TERRAIN_SOURCE = "event-map-terrain";

/** 있으면 지도를 중계 화면 모양으로 그린다. */
export interface BroadcastView {
  renderRider: (location: LocationData, selected: boolean) => ReactNode;
  /** 코스에서 지나온 비율(0..1). */
  progress: number | null;
  /** 지금 주행자 자리. 프레임마다 읽는다. 없는 사람은 받은 자리에 둔다. */
  sample: () => ReadonlyMap<string, { lat: number; lng: number }>;
  /** 이름표 자리 기억 */
  placer: LabelPlacer;
}

/** 진행 방향을 따라가는 기울인 카메라. 있으면 선택 위치로 날아가는 동작을 대신한다. */
export interface ChaseCamera {
  view: "drone" | "chase";
  /** 매 프레임 읽는다. null 이면 카메라를 그대로 둔다. */
  sample: () => { lat: number; lng: number; bearingDeg: number | null } | null;
  onUserGesture: () => void;
}

const CHASE_SHOT = { drone: { zoom: 16.7, pitch: 60 }, chase: { zoom: 18, pitch: 72 } } as const;

export function BroadcastStyle() {
  const { current: map } = useMap();
  useEffect(() => {
    if (!map) return;
    const target = map.getMap();
    const dress = () => {
      if (target.getSource(TERRAIN_SOURCE)) return;
      target.addSource(TERRAIN_SOURCE, { type: "raster-dem", url: "mapbox://mapbox.mapbox-terrain-dem-v1", tileSize: 512 });
      target.setTerrain({ source: TERRAIN_SOURCE, exaggeration: 1.3 });
      target.setFog({
        color: resolveMapboxColor(dark.textSecondary), "high-color": resolveMapboxColor(dark.info), "space-color": resolveMapboxColor(dark.background),
        "horizon-blend": 0.08, range: [1, 12],
      });
      // 영상이 먼저라 장소 이름은 숨기고 도로·지명 글자는 흐리게 둔다.
      for (const layer of target.getStyle()?.layers ?? []) {
        if (layer.type !== "symbol") continue;
        if (/poi|transit|airport/.test(layer.id)) target.setLayoutProperty(layer.id, "visibility", "none");
        else {
          target.setPaintProperty(layer.id, "text-opacity", 0.55);
          target.setPaintProperty(layer.id, "icon-opacity", 0.4);
        }
      }
    };
    const whenReady = () => { if (target.isStyleLoaded?.()) dress(); };
    whenReady();
    target.on("style.load", dress);
    target.on("idle", whenReady);
    return () => {
      target.off("style.load", dress);
      target.off("idle", whenReady);
      // 지도가 이미 지워졌으면 할 일이 없다.
      try {
        target.setTerrain(null);
        target.setFog(null);
      } catch { /* 지도 제거 뒤 */ }
      // 일반 지도로 돌아가면 한국어 라벨·자전거 길 강조를 다시 입힌다.
      target.once("style.load", () => applyKoreaCyclingStyle(target));
    };
  }, [map]);
  return null;
}

export function ChaseCameraControl({ camera }: { camera: ChaseCamera }) {
  const { current: map } = useMap();
  const latest = useRef(camera);
  latest.current = camera;

  useEffect(() => {
    if (!map) return;
    const target = map.getMap();
    // jumpTo 가 진행 중인 끌기를 끊으므로, 누르고 있는 동안은 따라가지 않는다.
    let down: { x: number; y: number } | null = null;
    const canvas = target.getCanvasContainer?.();
    const press = (event: PointerEvent) => { down = { x: event.clientX, y: event.clientY }; };
    const move = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) latest.current.onUserGesture();
    };
    const release = () => { down = null; };
    const wheel = () => latest.current.onUserGesture();
    canvas?.addEventListener("pointerdown", press);
    canvas?.addEventListener("wheel", wheel, { passive: true });
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);

    let frame = 0;
    let previous = performance.now();
    const follow = (time: number) => {
      frame = requestAnimationFrame(follow);
      const dt = Math.min(0.1, Math.max(0, (time - previous) / 1000));
      previous = time;
      const position = latest.current.sample();
      if (!position || down) return;
      const shot = CHASE_SHOT[latest.current.view];
      const center = target.getCenter();
      // 멀리 있는 대상은 바로 옮긴다.
      const far = Math.hypot(position.lat - center.lat, position.lng - center.lng) > 0.004;
      const k = 1 - Math.exp(-dt * 5);
      const bearing = target.getBearing();
      const turn = position.bearingDeg === null ? 0 : ((position.bearingDeg - bearing + 540) % 360) - 180;
      const lat = far ? position.lat : center.lat + (position.lat - center.lat) * k;
      const lng = far ? position.lng : center.lng + (position.lng - center.lng) * k;
      const zoom = target.getZoom() + (shot.zoom - target.getZoom()) * k;
      const pitch = target.getPitch() + (shot.pitch - target.getPitch()) * k;
      if (Math.abs(lat - center.lat) < 1e-7 && Math.abs(lng - center.lng) < 1e-7 && Math.abs(turn) < 0.1 &&
          Math.abs(shot.zoom - zoom) < 0.001 && Math.abs(shot.pitch - pitch) < 0.01) return;
      target.jumpTo({ center: [lng, lat], zoom, pitch, bearing: bearing + turn * k * 0.6 });
    };
    frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
      try { target.jumpTo({ pitch: 0, bearing: 0 }); } catch { /* 지도 제거 뒤 */ }
      canvas?.removeEventListener("pointerdown", press);
      canvas?.removeEventListener("wheel", wheel);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, [map]);
  return null;
}
