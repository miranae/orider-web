import { useEffect, useState, type ComponentProps } from "react";
import EventMap, { type ChaseCamera } from "../../components/event/EventMap";
import { Button } from "../../theme/components";
import { jerseyCss, laneFor } from "../../vendor/world-observer";
import { STAGE_THEME } from "./stageTheme";
import type { Observer } from "./useObserver";

/**
 * 지도의 점을 재생기 위치로 옮겨 중계 모양으로 그리고 따라간다.
 * observer 가 꺼져 있으면(가이드 보기 등) 받은 그대로 그린다.
 */
export default function ObserverMap({observer, courseDistanceM, ...props}: Omit<ComponentProps<typeof EventMap>, "chaseCamera" | "broadcast"> & {observer: Observer; courseDistanceM: number | null}) {
  const playback = observer.enabled ? observer.playback : null;
  const [, setFrame] = useState(0);
  useEffect(() => {
    if (!playback) return;
    const read = () => playback.sample(Date.now()).map(r => `${r.uid}:${r.lat.toFixed(6)},${r.lng.toFixed(6)}`).join("|");
    let previous = read();
    const timer = setInterval(() => {
      const next = read();
      if (next !== previous) { previous = next; setFrame(value => value + 1); }
    }, 100);
    return () => clearInterval(timer);
  }, [playback]);
  if (!playback) return <EventMap {...props} />;
  const target = props.selectedUid;
  const positions = new Map(playback.sample(Date.now()).map(r => [r.uid, r]));
  const locations = props.locations.map(location => {
    const position = positions.get(location.uid);
    return position ? {...location, lat: position.lat, lng: position.lng} : location;
  });
  const chaseCamera: ChaseCamera | undefined = target !== null || observer.paused ? {
    view: observer.view === "drone" ? "drone" : "chase",
    sample: () => {
      if (observer.paused) return null;
      // 신호가 끊겨 재생에서 빠지면 마지막으로 받은 자리를 비춘다.
      const last = props.locations.find(r => r.uid === target);
      return playback.sample(Date.now()).find(r => r.uid === target) ?? (last ? {lat: last.lat, lng: last.lng, bearingDeg: null} : null);
    },
    onUserGesture: observer.userCamera,
  } : undefined;
  const courseM = target ? positions.get(target)?.courseM ?? null : null;
  return <EventMap {...props} locations={locations} chaseCamera={chaseCamera} broadcast={{
    progress: courseM !== null && courseDistanceM ? courseM / courseDistanceM : null,
    renderRider: (location, selected) => <div className="observer-pin" style={STAGE_THEME} data-status={location.status} data-lane={laneFor(location.uid)}>
      <i className={selected ? "is-watched" : undefined} style={{background: jerseyCss(location.uid)}} aria-hidden="true" />
      <div className="event-map-nickname observer-tag" data-selected={selected}>
        <Button size="sm" variant="ghost" dense aria-pressed={selected} onClick={event => {
          event.stopPropagation();
          props.onSelectParticipant(location.uid);
        }}><span className="observer-label"><i style={{background: jerseyCss(location.uid)}} aria-hidden="true" />{location.displayName}</span></Button>
      </div>
    </div>,
  }} />;
}
