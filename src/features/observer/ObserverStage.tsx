import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Box as BoxIcon, LocateFixed, Map as MapIcon, Maximize, Minimize } from "lucide-react";
import type { RenderedPositionSample } from "../../components/event/EventMap";
import { Button, IconButton, Progress, ToggleButton, ToggleControls } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import {
  createLabelPlacer, createNoticeTracker, jerseyCss, placeLabels, posesFrom, ObserverSceneError,
  type Box, type ObserverLabel, type ObserverRoad, type ObserverScene, type ObserverViewMode, type PlaybackRider, type RaceNotice,
} from "../../vendor/world-observer";
import { frameNow } from "./frameNow";
import { ElevationStrip, RouteMap } from "./Minimap";
import type { ObserverCourse, ObserverRider, ObserverText } from "./props";
import RankBoard from "./RankBoard";
import RiderBar from "./RiderBar";
import { STAGE_THEME } from "./stageTheme";
import type { Observer } from "./useObserver";
import "./observer.css";

const IDLE_MS = 3000;
const NOTICE_GAP_MS = 1000;
const NOTICE_SHOW_MS = 5000;
const VIEW_KEYS: Record<string, ObserverViewMode> = {"1": "drone", "2": "chase", "3": "firstPerson"};

interface Props {
  observer: Observer;
  /** 명단 전체(화면에 보일 순서대로) */
  riders: readonly ObserverRider[];
  course: ObserverCourse | null;
  /** 코스 위 순위·격차를 비교하는 화면 */
  compare: boolean;
  showPower: boolean;
  phase: "before" | "live";
  onWatch: (uid: string) => void;
  connected: boolean;
  connection?: object;
  /** 3D 장면에 실제로 그려진 위치 표본을 알린다(지도는 EventMap 이 알린다). */
  onParticipantSamplesRendered?: (samples: RenderedPositionSample[]) => void;
  /** 지도가 누군가를 따라가고 있다. */
  following: boolean;
  onShowCourse: () => void;
  text: ObserverText;
  mapClassName?: string;
  /** false 면 완주 알림을 내지 않는다(결과 확정 전에는 도착 순서를 드러내지 않는다). */
  announceFinish?: boolean;
  /** 순위를 띠로 줄여도 SOS·코스 이탈은 따로 보인다(운영 화면). */
  showAlerts?: boolean;
  /** 지도 */
  children: ReactNode;
}

/** 옵저버 화면. enabled 가 아니면 지도만 그대로 담는다. 지도의 트리 위치는 두 경우가 같아 다시 만들지 않는다. */
export default function ObserverStage({observer, riders, course, compare, showPower, phase, onWatch, connected, connection, onParticipantSamplesRendered, following, onShowCourse, text, mapClassName = "", announceFinish = true, showAlerts = false, children}: Props) {
  const {enabled, watchedUid} = observer;
  const root = useRef<HTMLDivElement>(null);
  const [road, setRoad] = useState<ObserverRoad | null>(null);
  const [sceneReady, setReady] = useState(false);
  const ready = sceneReady && !!observer.assets;
  const {playback, view, auto} = observer;
  const [frame, setFrame] = useState<PlaybackRider[]>(() => playback.sample(frameNow()));
  const [stageSize, setStageSize] = useState({width: 0, height: 0});
  const [fullCredit, setFullCredit] = useState(false);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [notice, setNotice] = useState<RaceNotice | null>(null);
  const tracker = useRef(createNoticeTracker());
  const queue = useRef<RaceNotice[]>([]);
  const shownAt = useRef(0);
  const latest = useRef({riders, connected});
  latest.current = {riders, connected};

  useEffect(() => { tracker.current = createNoticeTracker(); queue.current = []; setNotice(null); }, [connection]);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      const now = Date.now();
      const sampled = playback.sample(frameNow());
      setFrame(sampled);
      const {riders: current, connected: live} = latest.current;
      queue.current.push(...tracker.current.update(current, now, live && sampled.some(r => !r.delayed))
        .filter(n => announceFinish || n.kind !== "finish"));
      if (queue.current.length && now - shownAt.current >= NOTICE_GAP_MS) {
        shownAt.current = now;
        setNotice(queue.current.shift()!);
      } else if (now - shownAt.current >= NOTICE_SHOW_MS) setNotice(null);
    }, 250);
    return () => clearInterval(timer);
  }, [playback, enabled, announceFinish]);

  // --- 조작 흐림 ---
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(idleTimer.current); }, [wake]);

  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [root]);
  useEffect(() => {
    const element = root.current;
    if (!enabled || !element || typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver(() => setStageSize({width: element.clientWidth, height: element.clientHeight}));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, [enabled]);
  const narrow = stageSize.width > 0 && stageSize.width < 640;
  // 좁거나 낮은 무대(가로 휴대폰)는 순위를 띠로 줄인다.
  const compact = narrow || (stageSize.height > 0 && stageSize.height < 500);
  const toggleFullscreen = () => {
    if (!document.fullscreenEnabled) return;
    const work = document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen().then(() => root.current?.focus());
    // 브라우저가 거절하면 화면을 그대로 둔다.
    void work?.catch(() => {});
  };

  const names = new Map(riders.map(p => [p.uid, p.name]));
  const byUid = new Map(frame.map(r => [r.uid, r]));
  const onStage = riders.filter(p => byUid.has(p.uid));
  const watched = riders.find(p => p.uid === watchedUid);
  /** 주행 중이면 상태를 적지 않는다. */
  const statusOf = (p: ObserverRider) => {
    // 신호가 끊겨 화면에서 빠진 사람도 목록에는 이유를 남긴다.
    const playing = byUid.get(p.uid);
    const silent = playing?.delayed || (!playing && byUid.size > 0 && !!p.position);
    const state = silent && p.status === "RIDING" ? "LOST_SIGNAL" : p.status;
    return state === "RIDING" ? null : text.status(state);
  };
  const gap = (meters: number | null) => meters === null ? "—" : `${meters >= 0 ? "+" : "−"}${Math.abs(meters).toFixed(0)} m`;
  const step = (direction: 1 | -1) => {
    const list = onStage.length ? onStage : riders;
    if (!list.length) return;
    const at = list.findIndex(p => p.uid === watchedUid);
    onWatch(list[at < 0 ? 0 : (at + direction + list.length) % list.length]!.uid);
  };
  // 자동 중계를 꺼도 지금 보던 사람을 계속 따라간다.
  const keep = watchedUid ? {selectedUid: watchedUid, mapMode: "rider" as const} : {};
  const toggleAuto = () => observer.setAuto(!auto, auto ? keep : {});
  const chooseView = (next: ObserverViewMode) => {
    if (next === "firstPerson" && !ready) return;
    observer.manual({view: next, ...keep});
  };

  const onKeyDown = (event: KeyboardEvent) => {
    wake();
    const target = event.target as HTMLElement;
    if (event.altKey || event.ctrlKey || event.metaKey || target.closest("input, textarea, select, [contenteditable=true]")) return;
    const key = event.key;
    const action = key === "ArrowLeft" ? () => step(-1) : key === "ArrowRight" ? () => step(1)
      : VIEW_KEYS[key] ? () => chooseView(VIEW_KEYS[key]!)
      : key === "a" || key === "A" ? toggleAuto
      : key === "f" || key === "F" ? toggleFullscreen
      : (key === "m" || key === "M") && observer.offered ? observer.toggleStage : null;
    if (!action) return;
    event.preventDefault();
    // 지도 자체의 방향키 이동이 함께 일어나지 않게 막는다.
    event.stopPropagation();
    action();
  };

  const gapOf = (p: ObserverRider) => p.rank === 1 ? text.leader : gap(p.gapToLeaderM);
  const views: ObserverViewMode[] = ready ? ["drone", "chase", "firstPerson"] : ["drone", "chase"];
  const size = observer.pendingBytes ? ` ${(observer.pendingBytes / 1_000_000).toFixed(1)}MB` : "";
  const stageLabel = observer.wants3d ? text.toMap : text.to3d;
  const title = course ? `${course.name} · ${(course.distanceM / 1000).toFixed(1)} km` : text.mapTitle;
  const noticeText = notice && text.notice(notice.kind, names.get(notice.uid) ?? "", names.get(notice.otherUid ?? "") ?? "");
  // 보고 있는 사람이 화면에서 빠지면 까닭을 알리고 낡은 속도는 비운다.
  const gone = !!watched?.position && frame.length > 0 && !byUid.has(watched.uid) && watched.status === "RIDING";
  const banner = phase === "before" ? text.beforeStart : !frame.length ? text.noRiders : gone ? text.lost : null;

  const stageProps = enabled ? {className: `observer-stage${idle ? " is-idle" : ""}`, role: "region", "aria-label": text.stage,
    tabIndex: 0, "data-observer-stage": true, onKeyDownCapture: onKeyDown, onPointerMove: wake, onPointerDown: wake} : {};
  return <div ref={root} {...stageProps}>
    {/* 3D 를 받고 여는 동안에는 지도를 보여 준다. */}
    {!ready && <div className={`observer-layer ${mapClassName}`}>{children}</div>}
    {enabled && observer.assets && <SceneLayer fullscreen={fullscreen} observer={observer} riders={riders} distanceM={course?.distanceM ?? 0} canvasLabel={text.canvas} onWatch={onWatch}
      ready={ready} setReady={setReady} setRoad={setRoad} connection={connection} onRendered={onParticipantSamplesRendered} />}

    {enabled && <h2 className="sr-only">{course?.name ?? title}</h2>}
    {enabled && <div className={`observer-hud${compact ? " is-compact" : ""}`} style={STAGE_THEME}>
      <div className="observer-top">
        <RankBoard title={title} label={text.rankBoard} watchedUid={watchedUid} onWatch={onWatch} narrow={compact} height={stageSize.height}
          rows={riders.map(p => ({uid: p.uid, rank: p.rank, name: p.name, gap: compare ? gapOf(p) : "", status: statusOf(p), alert: p.status === "SOS" || p.status === "OFF_COURSE" ? p.status : undefined}))} />

        <div className="observer-center">
          <div aria-live="polite" data-observer-id="OB-1-8">
            {noticeText && <span className="observer-pill" data-observer-panel><Button size="sm" variant="ghost" onMedia wrap onClick={() => onWatch(notice!.uid)}>{noticeText}</Button></span>}
          </div>
          {showAlerts && compact && riders.filter(p => p.status === "SOS" || p.status === "OFF_COURSE").slice(0, 3).map(p =>
            <span key={p.uid} className="observer-pill observer-alert" data-alert={p.status} data-observer-panel>
              <Button size="sm" variant="ghost" onMedia onClick={() => onWatch(p.uid)}>{`${text.status(p.status)} · ${p.name}`}</Button>
            </span>)}
          {banner && <p className="observer-pill" data-observer-panel role="status">{banner}</p>}
          {observer.progress !== null && <div className="observer-pill" data-observer-panel role="status">
            {text.loading3d(Math.round(observer.progress * 100))}
            <Progress size="sm" value={observer.progress} aria-label={text.loadingLabel} />
          </div>}
          {observer.failed && <p className="observer-pill" data-observer-panel role="status">{text.failed3d}</p>}
        </div>

        <div className="observer-controls observer-fade" data-observer-panel>
          <span data-observer-id="OB-1-6" className={`observer-auto${auto ? " is-on" : ""}`}>
            <Button size="sm" variant="ghost" onMedia={auto} aria-pressed={auto} title={`${text.auto} (A)`} onClick={toggleAuto}>{text.auto}</Button>
          </span>
          <span data-observer-id="OB-1-5">
            <ToggleControls variant="axis" density="compact" aria-label={text.views}>
              {views.map((mode, index) => <ToggleButton key={mode} title={`${text.viewName[mode]} (${index + 1})`}
                selected={view === mode && (ready || following)} onClick={() => chooseView(mode)}>{text.viewName[mode]}</ToggleButton>)}
            </ToggleControls>
          </span>
          {observer.offered && <span data-observer-id="OB-1-11">
            <Button size="sm" variant="ghost" onMedia aria-label={`${stageLabel}${size && !observer.wants3d ? ` (${size.trim()})` : ""}`} title={`${stageLabel} (M)`}
              leadingIcon={observer.wants3d ? <MapIcon size={ICON_SIZE.sm} /> : <BoxIcon size={ICON_SIZE.sm} />} onClick={observer.toggleStage}>
              {observer.wants3d ? null : `3D${size}`}</Button></span>}
          {!ready && course && <IconButton size="sm" onMedia aria-label={text.showCourse} title={text.showCourse}
            icon={<LocateFixed size={ICON_SIZE.sm} />} onClick={onShowCourse} />}
          {document.fullscreenEnabled && <span data-observer-id="OB-1-12"><IconButton size="sm" onMedia
            aria-label={fullscreen ? text.exitFullscreen : text.fullscreen}
            title={`${fullscreen ? text.exitFullscreen : text.fullscreen} (F)`}
            icon={fullscreen ? <Minimize size={ICON_SIZE.sm} /> : <Maximize size={ICON_SIZE.sm} />} onClick={toggleFullscreen} /></span>}
        </div>
      </div>

      <div className="observer-bottom">
        <div className="observer-attribution">
          {ready && observer.attribution && (observer.attribution.length > 40 ? <Button size="sm" variant="ghost" onMedia fit="caption" wrap dense aria-expanded={fullCredit} onClick={() => setFullCredit(open => !open)}>
            {fullCredit ? observer.attribution : observer.attribution.includes("OpenStreetMap") ? text.creditOsm : `${observer.attribution.slice(0, 24)}…`}
          </Button> : <small>{observer.attribution}</small>)}
        </div>
        <RiderBar onStep={step} text={text} rider={watched ? {uid: watched.uid, name: watched.name, rank: compare || watched.rank !== null ? watched.rank : undefined,
          speedMps: gone ? null : watched.speedMps, gap: compare ? gapOf(watched) : null,
          power: showPower ? watched.powerWatts : null,
          heartRate: watched.heartRate ?? null,
          status: byUid.has(watched.uid) || watched.position ? statusOf(watched) : text.lost} : null} />
        <div className="observer-minimap" data-observer-id="OB-1-7" data-observer-panel>
          {/* 지도 위의 코스 그림은 겹쳐 보여 3D 에서만 그린다. */}
          {!narrow && ready && <RouteMap road={road} course={course} riders={frame} watchedUid={watchedUid} label={text.minimap} />}
        </div>
      </div>
      <ElevationStrip road={road} course={course} riders={frame} watchedUid={watchedUid} label={text.elevation} />
    </div>}
  </div>;
}

type SceneProps = Pick<Props, "observer" | "riders" | "onWatch"> & {
  distanceM: number;
  canvasLabel: string;
  ready: boolean;
  setReady: (ready: boolean) => void;
  setRoad: (road: ObserverRoad) => void;
  /** 전체 화면이면 휠과 세로 끌기를 장면이 받는다. */
  fullscreen: boolean;
  connection?: object;
  onRendered?: (samples: RenderedPositionSample[]) => void;
};

/** 3D 장면(OB-1-1)과 이름표(OB-1-9). 이름표는 React 렌더 없이 옮긴다. */
function SceneLayer({observer, riders, distanceM, canvasLabel, onWatch, ready, setReady, setRoad, fullscreen, connection, onRendered}: SceneProps) {
  const {watchedUid} = observer;
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ObserverScene | null>(null);
  const labels = useRef(new Map<string, HTMLSpanElement>());
  const latest = useRef({observer, riders, watchedUid, fullscreen, ready, connection, onRendered});
  latest.current = {observer, riders, watchedUid, fullscreen, ready, connection, onRendered};
  const {assets, playback, view} = observer;

  // 오버레이 자리는 가끔만 잰다. 이름표는 그 아래에 두지 않는다.
  const panels = useRef<{at: number; boxes: Box[]}>({at: 0, boxes: []});
  const [placer] = useState(() => createLabelPlacer({reducedMotion: () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches}));
  const place = useCallback((list: readonly ObserverLabel[]) => {
    const element = host.current;
    const stageElement = element?.closest("[data-observer-stage]");
    if (!element || !stageElement) return;
    const now = performance.now();
    if (now - panels.current.at > 500) {
      const origin = element.getBoundingClientRect();
      panels.current = {at: now, boxes: [...stageElement.querySelectorAll("[data-observer-panel]")].map(panel => {
        const r = panel.getBoundingClientRect();
        return {left: r.left - origin.left, right: r.right - origin.left, top: r.top - origin.top, bottom: r.bottom - origin.top};
      }).filter(box => box.right > box.left && box.bottom > box.top)};
    }
    const sizes = new Map<string, {width: number; height: number}>();
    for (const [uid, label] of labels.current) sizes.set(uid, {width: label.offsetWidth, height: label.offsetHeight});
    // 순위는 서버 값 순서대로 받는다. 거리로 자리를 다투지 않는다.
    const order = new Map(latest.current.riders.map((p, index) => [p.uid, index]));
    const spots = placeLabels(placer, list, uid => sizes.get(uid) ?? null, {width: element.clientWidth, height: element.clientHeight},
      panels.current.boxes, latest.current.watchedUid, now, uid => order.get(uid) ?? order.size);
    const anchors = new Map(list.map(item => [item.uid, item]));
    for (const [uid, label] of labels.current) {
      const spot = spots.get(uid);
      label.toggleAttribute("data-shown", !!spot?.shown);
      if (!spot) continue;
      label.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
      label.toggleAttribute("data-far", spot.far);
      label.toggleAttribute("data-pointer", spot.pointer);
      const anchor = anchors.get(uid);
      label.style.setProperty("--lead-color", jerseyCss(uid));
      if (spot.pointer || !anchor) continue;
      // 옆으로 비켜난 이름표는 누구 것인지 선으로 잇는다.
      const size = sizes.get(uid)!;
      const left = Math.min(Math.max(anchor.x - spot.x, 0), size.width);
      const top = Math.min(Math.max(anchor.y - spot.y, 0), size.height);
      const dx = anchor.x - spot.x - left;
      // 머리 위 기준점보다 조금 아래, 몸통을 가리킨다.
      const dy = anchor.y + element.clientHeight * 0.4 / Math.max(1, anchor.distanceM) - spot.y - top;
      label.style.setProperty("--lead-left", `${left}px`);
      label.style.setProperty("--lead-top", `${top}px`);
      label.style.setProperty("--lead-length", `${Math.hypot(dx, dy)}px`);
      label.style.setProperty("--lead-angle", `${Math.atan2(dy, dx)}rad`);
    }
  }, []);

  // 그려진 표본의 진단. EventMap 처럼 같은 표본 묶음은 한 번만, 100ms 이상 간격으로 알린다.
  const report = useRef<{connection?: object; key: string; retryAt: number; pending: {key: string; samples: RenderedPositionSample[]} | null}>(
    {key: "", retryAt: 0, pending: null});
  /** onLabels 는 그리기 직전에 불린다. 앞 호출에서 잡아 둔 표본은 그 사이에 그려졌으므로 지금 알린다. */
  const reportDrawn = useCallback((list: readonly ObserverLabel[]) => {
    const {ready: shown, riders: current, connection: socket, onRendered: notify} = latest.current;
    if (report.current.connection !== socket) report.current = {connection: socket, key: "", retryAt: 0, pending: null};
    const state = report.current;
    const previous = state.pending;
    state.pending = null;
    if (!shown || !notify) return;
    const now = performance.now();
    if (previous && previous.key !== state.key && now >= state.retryAt) {
      state.key = previous.key;
      state.retryAt = now + 100;
      notify(previous.samples);
    }
    const sampled = current.flatMap(p => p.sampledAtMs === undefined ? [] : [{uid: p.uid, sampledAtMs: p.sampledAtMs}]);
    const key = JSON.stringify(sampled);
    if (key === state.key) return;
    const drawn = new Set(list.map(item => item.uid));
    const samples = sampled.filter(sample => drawn.has(sample.uid));
    if (samples.length) state.pending = {key, samples};
  }, []);

  useEffect(() => {
    if (!assets || !host.current) return;
    let disposed = false;
    const abort = new AbortController();
    let mounted: ObserverScene | null = null;
    const element = host.current;
    void observer.loadScene()
      .then(mount => disposed ? null : mount(element, {
        assets, courseDistanceM: distanceM, canvasLabel,
        sample: () => posesFrom(playback.sample(frameNow())),
        signal: abort.signal, captureWheel: latest.current.fullscreen,
        onLabels: list => { place(list); reportDrawn(list); },
        onPick: uid => onWatchRef.current(uid),
        onUserCamera: () => latest.current.observer.userCamera(),
        onLost: reason => latest.current.observer.sceneFailed(`observer-3d/${reason}`),
      }))
      .then(result => {
        if (!result) return;
        if (disposed) { result.dispose(); return; }
        mounted = result;
        scene.current = result;
        setRoad(result.road);
        setReady(true);
      })
      .catch(error => {
        if (!disposed) latest.current.observer.sceneFailed(error instanceof ObserverSceneError ? `observer-scene/${error.code}` : "observer-3d/mount", error);
      });
    return () => {
      disposed = true;
      abort.abort();
      scene.current = null;
      setReady(false);
      mounted?.dispose();
    };
  }, [assets, distanceM, playback]);
  const onWatchRef = useRef(onWatch);
  onWatchRef.current = onWatch;

  useEffect(() => { if (ready) scene.current?.setTarget(watchedUid); }, [ready, watchedUid]);
  useEffect(() => { if (ready) scene.current?.setView(view); }, [ready, view]);
  useEffect(() => { if (ready) scene.current?.setCaptureWheel(fullscreen); }, [ready, fullscreen]);
  // 고른 사람을 다시 누르면 끌어 둔 시점을 되돌린다.
  useEffect(() => { if (ready && !observer.paused) scene.current?.resetCamera(); }, [observer.paused]);

  return <div className={`observer-layer observer-scene${ready ? "" : " is-pending"}`} data-observer-id="OB-1-1">
    <div ref={host} className="observer-canvas" />
    <div className="observer-labels" data-observer-id="OB-1-9" style={STAGE_THEME}>
      {riders.map(p => <span key={p.uid} ref={element => { if (element) labels.current.set(p.uid, element); else labels.current.delete(p.uid); }}>
        <Button size="sm" variant="ghost" onMedia fit="tag" dense aria-pressed={p.uid === watchedUid} onClick={() => onWatch(p.uid)}>
          <span className="observer-label"><i style={{background: jerseyCss(p.uid)}} aria-hidden="true" />{p.name}</span>
        </Button>
      </span>)}
    </div>
  </div>;
}
