import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  directorRiders, direct, createPlayback, loadObserverPacks, loadObserverScene, pendingPackBytes, planObserverPacks,
  type MountObserverScene, type ObserverAssets, type ObserverPlan, type ObserverViewMode, type Playback, type PlaybackInput, type Shot,
} from "../../vendor/world-observer";
import type { ObserverCourse, ObserverPackHost, ObserverPreferences, ObserverRider, PositionSource } from "./props";
import { frameNow } from "./frameNow";

/** 지금 쓰는 라이더·자전거 팩 */
const RIDER = {packId: "rider-male-block", file: "rider-male-lod1.glb"};
const BIKE = {packId: "road-bike-block", file: "road-bike-lod1.glb"};
const NARROW_PX = 640;
const preferMap = () => Boolean((navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) || window.innerWidth < NARROW_PX;
/** 3D 준비가 일시 오류로 실패했을 때 다시 시도하는 간격 */
const PLAN_RETRY_MS = [3_000, 10_000, 30_000, 60_000];
const SAFE_CODE = /^observer-[a-z0-9]+\/[a-z0-9-]+$/;

interface Options {
  enabled: boolean;
  /** 주행 중이라 자동 중계를 돌린다. */
  live: boolean;
  course: ObserverCourse | null;
  /** 받은 그대로의 위치 표본. 같은 내용이면 같은 배열을 넘긴다. */
  samples: readonly PlaybackInput[];
  /** 서버 기준 현재 시각 */
  serverNowMs: number;
  positionSource?: PositionSource;
  /** 기본 재생기 대신 쓸 재생기(행사 스냅샷). 같은 함수를 계속 넘긴다. */
  makePlayback?: (course: ObserverCourse | null) => Playback;
  /** 화면 표시 규칙과 검색·팔로우 조건을 거친 주행자. 자동 중계는 이 안에서 고른다. */
  riders: readonly ObserverRider[];
  preferences: ObserverPreferences;
  onChange: (patch: Partial<ObserverPreferences>) => void;
  /** 3D 팩 공급처. null 이면 3D 를 제공하지 않는다. */
  packs: ObserverPackHost | null;
  loadScene?: () => Promise<MountObserverScene>;
  /** 고정 코드만 넘긴다(원래 메시지에는 서명 URL 이 섞일 수 있다). */
  onError: (code: string) => void;
}

export function useObserver({enabled, live, course, samples, serverNowMs, positionSource = "fallback", makePlayback, riders, preferences, onChange, packs, loadScene, onError}: Options) {
  const courseKey = course?.courseId ?? "";
  const playback = useMemo(() => makePlayback ? makePlayback(course) : createPlayback(course, {strictPresence: true}), [courseKey, makePlayback]);
  // 같은 표본을 다시 넣어도 결과가 같아 렌더 중에 넣는다. 지도·장면이 첫 프레임부터 읽는다.
  useMemo(() => {
    playback.push(enabled ? samples : [], serverNowMs, Date.now(), positionSource);
  }, [playback, enabled, samples, serverNowMs, positionSource]);

  const auto = preferences.auto ?? preferences.mapMode !== "rider";
  const storedView = preferences.view ?? "drone";
  const [shot, setShot] = useState<Shot | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const running = enabled && auto && live;
  const latest = useRef({riders, samples, course});
  latest.current = {riders, samples, course};
  useEffect(() => {
    if (!running) { setShot(null); return; }
    const tick = () => {
      // 화면에 고른 조건을 거친 사람 안에서만 고른다. 결승까지 남은 거리는 모듈이 코스로 판단한다.
      const {riders: shown, samples: inputs, course: line} = latest.current;
      const courseM = new Map(inputs.map(input => [input.uid, input.courseM]));
      const known = new Set(shown.map(r => r.uid));
      const candidates = directorRiders(
        // 서버 1위 행이 없으면 선두 격차가 비므로 접전은 진행값(courseM)으로 판단한다.
        shown.map(r => ({uid: r.uid, rank: r.rank, gapToLeaderM: r.gapToLeaderM, courseM: courseM.get(r.uid) ?? null, progressM: courseM.get(r.uid) ?? null,
          sampledAtMs: 0, lat: 0, lng: 0, speedMps: null, status: "RIDING" as const})),
        playback.sample(frameNow()).filter(p => known.has(p.uid)), line);
      setShot(previous => direct(previous, candidates, Date.now()));
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [running, playback, samples, riders.map(r => r.uid).join()]);

  const autoUid = running && riders.some(r => r.uid === shot?.uid) ? shot!.uid : null;
  const view: ObserverViewMode = autoUid ? shot!.view : storedView;
  // 3D 는 늘 누군가를 비춘다. 고른 사람이 없으면 화면에 있는 첫 주행자다.
  const watchedUid = autoUid ?? preferences.selectedUid ??
    (enabled ? riders.find(r => r.position && r.status !== "LOST_SIGNAL")?.uid ?? null : null);
  /** 사람이 고르면 자동 중계를 끄고 지금 시점을 이어 간다. */
  const manual = useCallback((patch: Partial<ObserverPreferences> = {}) => {
    setPaused(false);
    onChange({auto: false, view, ...patch});
  }, [onChange, view]);
  const setAuto = (value: boolean, patch: Partial<ObserverPreferences> = {}) => { setPaused(false); onChange({...patch, auto: value, view}); };
  /** 화면을 끌거나 확대했을 때. 움직일 때마다 불리므로 한 번만 저장하고, 보던 사람을 이어서 고른다. */
  const userCamera = useCallback(() => {
    if (pausedRef.current) return;
    pausedRef.current = true;
    setPaused(true);
    onChange({auto: false, view, ...(autoUid ? {selectedUid: autoUid, mapMode: "rider" as const} : {})});
  }, [onChange, view, autoUid]);

  // --- 3D ---
  const report = useCallback((code: string, error?: unknown) => {
    onError(error instanceof Error && SAFE_CODE.test(error.message) ? error.message : code);
  }, [onError]);
  const env = enabled ? packs : null;
  const eligible = env !== null && Boolean(course) && typeof WebGL2RenderingContext !== "undefined";
  // 계획과 받은 팩은 코스에 묶는다. 코스가 바뀌면 옛 배경을 올리지 않는다.
  const [plan, setPlan] = useState<{courseKey: string; plan: ObserverPlan; pending: number} | null>(null);
  const [loaded, setLoaded] = useState<{courseKey: string; assets: ObserverAssets} | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [preferredMap] = useState(preferMap);

  useEffect(() => {
    setPlan(null);
    setLoaded(null);
    setFailed(false);
    if (!env || !eligible) return;
    let current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const prepare = (attempt: number) => void (async () => {
      const backdropAssetId = await env.backdropAssetId();
      if (!backdropAssetId) return;
      const found = await planObserverPacks(env.env, {userKey: env.userKey, backdropAssetId, rider: RIDER, bike: BIKE});
      if (!found) return;
      const pending = await pendingPackBytes(env.env, found);
      if (current) setPlan({courseKey, plan: found, pending});
    })().catch(error => {
      if (!current) return;
      if (attempt === 0) report("observer-3d/plan", error);
      if (attempt < PLAN_RETRY_MS.length) retry = setTimeout(() => prepare(attempt + 1), PLAN_RETRY_MS[attempt]);
    });
    prepare(0);
    return () => { current = false; clearTimeout(retry); };
  }, [env, eligible, courseKey, report]);

  const active = plan?.courseKey === courseKey ? plan : null;
  const assets = loaded?.courseKey === courseKey ? loaded.assets : null;
  const stage = preferences.stage ?? (preferredMap ? "map" : "3d");
  const offered = eligible && active !== null;
  const wants3d = offered && stage === "3d" && !failed;
  const loading = useRef<string | null>(null);
  const wanted = useRef(courseKey);
  wanted.current = courseKey;
  useEffect(() => {
    if (!wants3d || assets || !env || !active || loading.current === active.courseKey) return;
    const key = active.courseKey;
    loading.current = key;
    setProgress(0);
    // 지도로 바꿔도 받던 팩은 끝까지 받아 캐시한다.
    void loadObserverPacks(env.env, active.plan, ratio => { if (wanted.current === key) setProgress(ratio); })
      .then(result => {
        if (wanted.current !== key) return;
        setLoaded({courseKey: key, assets: result});
        setPlan(old => old && {...old, pending: 0});
      })
      .catch(error => { if (wanted.current === key) { setFailed(true); report("observer-3d/load", error); } })
      .finally(() => {
        if (loading.current === key) loading.current = null;
        if (wanted.current === key) setProgress(null);
      });
  }, [wants3d, assets, env, active, report]);

  const toggleStage = () => {
    setPaused(false);
    const next = wants3d ? "map" : "3d";
    setFailed(false);
    onChange({stage: next});
  };
  const sceneFailed = useCallback((code: string, error?: unknown) => { setFailed(true); report(code, error); }, [report]);

  return {
    enabled, playback, auto, autoUid, watchedUid, view, paused, manual, setAuto, userCamera,
    offered, wants3d, assets: wants3d ? assets : null, progress: wants3d ? progress : null, failed, toggleStage, sceneFailed,
    attribution: active?.plan.attribution ?? "", pendingBytes: active?.pending ?? 0,
    loadScene: loadScene ?? loadObserverScene,
  };
}
export type Observer = ReturnType<typeof useObserver>;
