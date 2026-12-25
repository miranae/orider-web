/**
 * 중계 화면의 주행자 점과 이름표. Marker 대신 한 겹에 그리고, 지도를 그릴 때마다 같은 카메라로 자리를 옮긴다.
 * 프레임마다 React 렌더나 배치 계산(layout)을 하지 않는다. 크기와 오버레이 자리는 바뀔 때만 잰다.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/mapbox";
import type { Box, LabelRequest } from "../../vendor/world-observer/labels";
import type { BroadcastView } from "./eventMapBroadcast";
import type { LocationData } from "./EventMap";

/** 누르는 자리(점 포함) 한 변의 절반 */
const HALF = 10;
const DOT_PX = 16;
const LABEL_GAP = 4;
/** 카메라가 이만큼 기울면 뒤쪽 지점은 화면에 있을 수 없다. */
const BEHIND_PITCH = 20;

interface Size { width: number; height: number }
export interface SpreadDot { uid: string; x: number; y: number; lane: number }

/** 가까운 점을 차선 순서대로 옆으로 편다. 멀어질수록 조금씩 줄어 갑자기 튀지 않는다. */
export function spreadDots(dots: readonly SpreadDot[]): Map<string, number> {
  return new Map(dots.map(dot => [dot.uid, dots.reduce((shift, other) => {
    if (other === dot) return shift;
    const weight = Math.max(0, 1 - Math.hypot(other.x - dot.x, other.y - dot.y) / DOT_PX);
    const side = Math.sign(dot.lane - other.lane) || (dot.uid < other.uid ? -1 : 1);
    return shift + side * weight * DOT_PX / 2;
  }, 0)]));
}

/** 이름표 자리 후보. 점 위, 오른쪽, 왼쪽, 아래 순이고 다 막히면 한 칸씩 쌓는다. */
function spotsFor({ width, height }: Size) {
  const near = HALF + LABEL_GAP, row = height + LABEL_GAP;
  const centre = -width / 2, middle = -height / 2;
  const above = -near - height;
  return [
    { dx: centre, dy: above }, { dx: near, dy: middle }, { dx: -near - width, dy: middle }, { dx: centre, dy: near },
    { dx: near, dy: middle + row }, { dx: near, dy: middle - row }, { dx: -near - width, dy: middle + row }, { dx: -near - width, dy: middle - row },
    { dx: centre, dy: above - row }, { dx: centre, dy: near + row }, { dx: near, dy: middle + 2 * row }, { dx: near, dy: middle - 2 * row },
  ];
}

const mercator = (lng: number, lat: number) => ({
  x: (lng + 180) / 360,
  y: (1 - Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) / Math.PI) / 2,
});

export default function BroadcastRiders({ locations, selectedUid, view, onPick }: {
  locations: readonly LocationData[];
  selectedUid: string | null;
  view: BroadcastView;
  onPick: (location: LocationData) => void;
}) {
  const { current: map } = useMap();
  const [host, setHost] = useState<HTMLElement | null>(null);
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const sizes = useRef(new WeakMap<Element, Size>());
  const watcher = useRef<ResizeObserver | null>(null);
  const redraw = useRef<() => void>(() => {});
  const latest = useRef({ locations, selectedUid, view });
  latest.current = { locations, selectedUid, view };

  useEffect(() => setHost(map?.getMap().getCanvasContainer?.() ?? null), [map]);

  useEffect(() => {
    if (!map || !host) return;
    const target = map.getMap();
    let stage: Size = { width: 0, height: 0 };
    let panels: Box[] = [];
    let positions = latest.current.view.sample();
    let key = "";
    let renderedAt = 0;
    const write = (element: HTMLElement, property: "transform" | "translate" | "visibility", value: string) => {
      if (element.style.getPropertyValue(property) !== value) element.style.setProperty(property, value);
    };

    const draw = () => {
      const { locations: riders, selectedUid: watched, view: current } = latest.current;
      const pitch = target.getPitch?.() ?? 0;
      const camera = pitch > BEHIND_PITCH ? target.getFreeCameraOptions?.().position : undefined;
      const bearing = (target.getBearing?.() ?? 0) * Math.PI / 180;
      const placed = riders.flatMap(location => {
        const node = nodes.current.get(location.uid);
        if (!node) return [];
        const at = positions.get(location.uid) ?? location;
        const merc = camera ? mercator(at.lng, at.lat) : null;
        const behind = !!merc && (merc.x - camera!.x) * Math.sin(bearing) - (merc.y - camera!.y) * Math.cos(bearing) <= 0;
        write(node, "visibility", behind ? "hidden" : "");
        if (behind) {
          // 이름표는 스스로 visible 이라 부모만 숨기면 화면에 남는다.
          node.querySelector(".event-map-nickname")?.removeAttribute("data-shown");
          return [];
        }
        const point = target.project([at.lng, at.lat]);
        const pin = node.firstElementChild as HTMLElement | null;
        return [{
          node, location, x: point.x, y: point.y, uid: location.uid, lane: Number(pin?.dataset.lane ?? 0),
          inside: point.x > -HALF && point.y > -HALF && point.x < stage.width + HALF && point.y < stage.height + HALF,
        }];
      });
      const shifts = spreadDots(placed.filter(rider => rider.inside));
      // 고른 사람이 먼저, 그다음은 서버 순위 순이다. 거리로 자리를 다투지 않는다.
      const order = [...placed].sort((a, b) => Number(b.uid === watched) - Number(a.uid === watched)
        || (a.location.rank ?? Infinity) - (b.location.rank ?? Infinity) || (a.uid < b.uid ? -1 : 1));
      const blocked: Box[] = [...panels, ...placed.map(rider => {
        const x = rider.x + (shifts.get(rider.uid) ?? 0);
        return { left: x - HALF, right: x + HALF, top: rider.y - HALF, bottom: rider.y + HALF };
      })];
      const requests: LabelRequest[] = [];
      for (const rider of order) {
        const label = rider.node.querySelector(".event-map-nickname");
        const size = label && sizes.current.get(label);
        if (!rider.inside || !size?.width) continue;
        requests.push({ uid: rider.uid, x: rider.x + (shifts.get(rider.uid) ?? 0), y: rider.y, ...size, spots: spotsFor(size), keep: rider.uid === watched });
      }
      const spots = current.placer.place(requests, { stage, blocked, nowMs: performance.now(), clamp: true });
      for (const rider of placed) {
        const shift = shifts.get(rider.uid) ?? 0;
        write(rider.node, "transform", `translate(${rider.x - HALF}px, ${rider.y - HALF}px)`);
        const dot = rider.node.querySelector<HTMLElement>(".observer-pin > i");
        if (dot) write(dot, "translate", shift ? `${shift}px 0px` : "none");
        const label = rider.node.querySelector<HTMLElement>(".event-map-nickname");
        if (!label) continue;
        const spot = spots.get(rider.uid);
        const size = sizes.current.get(label) ?? { width: 0, height: 0 };
        const x = spot?.x ?? rider.x + shift - size.width / 2;
        const y = spot?.y ?? rider.y - HALF - LABEL_GAP - size.height;
        write(label, "translate", `${x - rider.x + HALF}px ${y - rider.y + HALF}px`);
        label.toggleAttribute("data-shown", spot?.shown ?? true);
        label.dataset.place = !spot || spot.slot === 0 ? "above" : "side";
      }
    };
    redraw.current = draw;

    const measure = () => {
      const container = target.getContainer();
      const origin = container.getBoundingClientRect();
      stage = { width: container.clientWidth, height: container.clientHeight };
      panels = Array.from(container.closest("[data-observer-stage]")?.querySelectorAll("[data-observer-panel]") ?? [])
        .map(panel => panel.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0)
        .map(box => ({ left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top }));
    };
    const rendered = () => { positions = latest.current.view.sample(); renderedAt = performance.now(); draw(); };
    let frame = 0;
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      positions = latest.current.view.sample();
      let next = "";
      for (const [uid, at] of positions) next += `${uid}:${at.lat},${at.lng};`;
      // 사람이 움직였으면 지도를 다시 그리게 하고, 그때 같은 카메라로 옮긴다.
      if (next !== key) { key = next; target.triggerRepaint?.(); }
      // 지도가 쉬는 동안에도 이름표의 기다림 시간은 흐른다.
      if (time - renderedAt > 100) draw();
    };
    measure();
    const timer = setInterval(measure, 500);
    target.on("resize", measure);
    target.on("render", rendered);
    draw();
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      target.off("resize", measure);
      target.off("render", rendered);
      redraw.current = () => {};
    };
  }, [map, host]);

  useLayoutEffect(() => {
    watcher.current ??= typeof ResizeObserver === "undefined" ? null : new ResizeObserver(entries => {
      for (const { target } of entries) {
        const label = target as HTMLElement;
        sizes.current.set(label, { width: label.offsetWidth, height: label.offsetHeight });
      }
    });
    for (const node of nodes.current.values()) {
      const label = node.querySelector<HTMLElement>(".event-map-nickname");
      if (!label || sizes.current.has(label)) continue;
      sizes.current.set(label, { width: label.offsetWidth, height: label.offsetHeight });
      watcher.current?.observe(label);
    }
    // 새로 생긴 점이 왼쪽 위에 잠깐 보이지 않게 바로 옮긴다.
    redraw.current();
  });
  useEffect(() => () => watcher.current?.disconnect(), []);

  if (!host) return null;
  return createPortal(locations.map(location => <div key={location.uid} className="observer-map-rider" data-selected={location.uid === selectedUid}
    ref={element => { if (element) nodes.current.set(location.uid, element); else nodes.current.delete(location.uid); }}
    onClick={event => {
      event.stopPropagation();
      if (event.target instanceof Element && event.target.closest('button, [role="button"]')) return;
      onPick(location);
    }}>
    {view.renderRider(location, location.uid === selectedUid)}
  </div>), host);
}
