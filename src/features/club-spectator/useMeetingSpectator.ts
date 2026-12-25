import { useEffect, useMemo, useRef, useState } from "react";
import { isLocalWorldEventEnabled, isProductionWorldEventEnabled, isProductionWorldSignalEnabled, useWorldEvent, type SpectatorDiagnosticVisit, type WorldEventFrame } from "../ride-world/useWorldEvent";
import type { RenderedPositionSample } from "../../components/event/EventMap";
import { doc, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { debugLog, logClientError } from "../../services/errorLogger";
import { retainNewerSamples } from "./presentation";
import { applyWorldFrame, enterWorldMode, guideSnapshot, retainWorldPositions, worldFrameCoversRiders } from "./worldFrame";
import { useMeetingOutage } from "./useMeetingOutage";
import type { MeetingSpectatorSnapshot } from "./types";

/** 월드 프레임이 이 시간 동안 새로 오지 않으면 연결·준비 상태와 무관하게 위치 변경 신호·콜러블로 따라잡는다. */
export const WORLD_FRAME_STALL_MS = 5000;
/** 주행 중 모임에서 월드 프레임 없이 이 시간이 지나면 "연결 중"을 "연결 실패"로 바꿔 보인다(첫 프레임 3초 + 재연결 1·2초 백오프 여유). */
export const WORLD_CONNECT_GRACE_MS = 10000;
/** 관람 위치 출처 상태(#1952). 정상이면 화면 배너를 숨긴다. */
export type SpectatorLocationSource = "connecting" | "failed" | "outage" | "normal";

interface State { scope: string; data: MeetingSpectatorSnapshot | null; receivedAt: number; loading: boolean; error: unknown }
/** 값은 회원 전용 API로 재검증하고 Firestore는 변경 신호로만 구독한다. */
export function useMeetingSpectator(groupId: string | undefined, eventId: string | undefined, uid: string | undefined, selectedUid: string | null = null) {
  const services = useFirebaseServices();
  const scope = `${uid ?? ""}/${groupId ?? ""}/${eventId ?? ""}`;
  const selectedRef = useRef(selectedUid);
  selectedRef.current = selectedUid;
  const previousSelection = useRef(selectedUid);
  const refreshSelection = useRef<() => void>(() => {});
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<State>({scope, data: null, receivedAt: 0, loading: true, error: null});
  const activeState = state.scope === scope ? state : {data: null, loading: !!uid, error: null, receivedAt: 0};
  // 운영 플래그가 켜지면 월드 위치와 서버 계산 진행·격차를 바로 반영한다. 프레임이 보이는 주행자를 모두 담는 동안에만
  // 위치 변경 신호(=반복 콜러블)를 멈추고, 프레임이 빠지거나 멈추거나 끊기면 신호를 다시 열어 콜러블로 따라잡는다(P11).
  const worldViews = isProductionWorldEventEnabled();
  const spectatorSignal = useRef<(code?: number) => void>(() => {});
  // 이 화면에서 가이드 보기를 받은 적이 있는 범위. 지정이 해제됐는지 알리는 데만 쓴다.
  const guideScope = useRef<string | null>(null);
  const spectatorVisit = useMemo<SpectatorDiagnosticVisit>(() => ({disconnectedAt: null, mapRendered: null}), [scope]);
  // 권한 거부(4003)·Firestore 전용(4004)으로 데이터가 지워졌다가 다시 LIVE가 돼도
  // 같은 화면에서 위치 소켓과 재조회가 반복되지 않도록 명시적 재시도까지 대체 경로를 쓴다.
  const [deniedScope, setDeniedScope] = useState<string | null>(null);
  useEffect(() => setDeniedScope(null), [scope]);
  // 가이드 권한·동의 명단이 바뀌면 그 전의 장애 응답(accessEpoch)을 버리고, 가이드 보기가 끝나면 그 전의 월드 구독(worldEpoch)도
  // 닫았다가 다시 연다(#2536). delta는 이전 마커를 이어받으므로 프레임 비교로는 철회 전 좌표를 거를 수 없다.
  // 마지막으로 수락한 응답과 비교한다 — 신호·오류로 화면 데이터를 지운 뒤에도 변화를 놓치지 않는다.
  const acceptedAccess = useRef<{scope: string; key: string | null} | null>(null);
  const [accessEpoch, setAccessEpoch] = useState(0);
  const [worldEpoch, setWorldEpoch] = useState(0);
  const [openedEpoch, setOpenedEpoch] = useState(0);
  useEffect(() => setOpenedEpoch(worldEpoch), [worldEpoch]);
  const world = useWorldEvent(activeState.data?.status === "LIVE" && deniedScope !== scope && openedEpoch === worldEpoch ? eventId : undefined,
    uid === services.auth.currentUser?.uid ? services.auth.currentUser : null, selectedUid, undefined, undefined, undefined, false, worldViews, spectatorVisit,
    code => { setDeniedScope(scope); spectatorSignal.current(code); });
  const worldActive = world !== null;
  const worldViewsRef = useRef(worldViews);
  worldViewsRef.current = worldViews;
  // 정지 판정은 새 위치 표본(마커 표본 시각·진행·격차 변경)이 온 시각 기준이다. 시청자 수·명단만 바뀐 delta는 세지 않는다.
  const sampleKey = worldViews && world ? JSON.stringify([world.eventId, world.markers.map(m => [m.id, m.capturedAt, m.progressM, m.gapToLeaderM, m.gapToSelectedM])]) : null;
  const diagnostics = world?.spectatorDiagnostics === true ? spectatorVisit.mapRendered : null;
  const [stalledSamples, setStalledSamples] = useState<string | null>(null);
  useEffect(() => {
    if (sampleKey === null) return;
    const timer = setTimeout(() => setStalledSamples(sampleKey), WORLD_FRAME_STALL_MS);
    return () => clearTimeout(timer);
  }, [sampleKey]);
  // 팔로우 대상이 바뀌어도 같은 모임의 위치는 계속 쓴다. 선택 격차만 구독의 선택 기준을 확인한다.
  const worldCovers = worldViews && world !== null && stalledSamples !== sampleKey &&
    worldFrameCoversRiders(activeState.data, world);
  const worldCoversRef = useRef(worldCovers);
  worldCoversRef.current = worldCovers;
  const coveredWorld = useRef<WorldEventFrame | null>(null);
  coveredWorld.current = worldCovers ? world : null;
  const syncLocationSignal = useRef<() => void>(() => {});
  // 관전 위치 변경 신호: 로컬 실험실 또는 운영 월드(g1-web#4214). 서버가 Redis 발행 성공 시 신호 문서를 쓰지 않기 때문이다.
  const spectatorRedis = import.meta.env.VITE_ORIDER_LOCAL_SPECTATOR_REDIS === "1" && isLocalWorldEventEnabled() ||
    isProductionWorldSignalEnabled("spectator");
  const rosterSignal = useRef<() => void>(() => {});
  const viewer = uid === services.auth.currentUser?.uid ? services.auth.currentUser : null;
  const liveSignal = useRef<() => void>(() => {});
  useWorldEvent(activeState.data?.status === "OPEN" ? eventId : undefined, viewer, undefined, undefined, {
    // The meeting topic carries phase changes. The spectator topic carries location revisions.
    changed: () => {},
    disconnected: code => { if (code === 4003) spectatorSignal.current(code); },
    phaseChanged: phase => { if (phase === "LIVE") liveSignal.current(); },
  }, undefined, false, true);
  useWorldEvent(spectatorRedis && !worldCovers ? eventId : undefined, viewer, undefined, undefined, {
    topic: "spectator",
    // 월드 위치 구독이 정상일 때는 중복 신호 소켓을 닫고 위치 소켓에서 직접 권한 철회를 받는다.
    changed: () => { if (!worldCoversRef.current) spectatorSignal.current(); },
    disconnected: code => spectatorSignal.current(code),
  }, undefined, false, true);
  useEffect(() => {
    let disposed = false, inFlight = false, queued = false, blocked = false, generation = 0;
    let lastReadAt = 0, recoveryAttempts = 0;
    let recovery: ReturnType<typeof setTimeout> | undefined;
    let stops: (() => void)[] = [];
    let stopLocationSignal: (() => void) | undefined;
    const readySubscriptions = new Set<string>();
    let scheduled: ReturnType<typeof setTimeout> | undefined;
    let locationOnly = false;
    let snapshotStatus: MeetingSpectatorSnapshot["status"] | undefined;
    let venue: MeetingSpectatorSnapshot["venue"];
    let liveRefresh = false;
    let liveReadGeneration: number | undefined;
    const viewer = services.auth.currentUser;
    const eventPath = `events/${eventId}`;
    const current = () => !disposed && services.auth.currentUser === viewer && viewer?.uid === uid;
    const clear = (error: unknown = null, loading = false) => setState({scope, data: null, receivedAt: 0, loading, error});
    const stop = () => { stopLocationSignal?.(); stopLocationSignal = undefined; stops.forEach(unsubscribe => unsubscribe()); stops = []; readySubscriptions.clear(); clearTimeout(scheduled); scheduled = undefined; clearTimeout(recovery); recovery = undefined; };
    setState(old => old.scope === scope && old.data ? {...old, error: null} : {scope, data: null, receivedAt: 0, loading: !!uid, error: null});
    if (!uid || !groupId || !eventId || !viewer || viewer.uid !== uid) return;
    const fail = (error: unknown) => {
      if (!current()) return;
      const code = error && typeof error === "object" && "code" in error ? String(error.code).replace(/^(functions|firestore)\//, "") : "";
      const temporary = ["unavailable", "deadline-exceeded", "internal", "network-request-failed"].includes(code);
      generation++; queued = false; stop();
      liveRefresh = false;
      if (temporary) {
        // 가이드 보기는 권한을 다시 확인하지 못하면 마지막 위치와 명단을 남기지 않는다. 데이터가 없으면 월드 구독도 끊긴다.
        setState(old => old.scope === scope && !old.data?.guideView ? {...old, loading: false, error} : {scope, data: null, receivedAt: 0, loading: false, error});
        // Failure-driven, bounded recovery; live updates still come exclusively from change signals.
        if (recoveryAttempts < 3 && !document.hidden) {
          recovery = setTimeout(() => { recovery = undefined; void start(); }, 1000 * 2 ** recoveryAttempts++);
        }
      } else { blocked = true; clear(error); }
      logClientError("ClubMeetingSpectator.read", error, {eventId}, services, viewer);
    };
    const load = async () => {
      if (document.hidden || !current() || blocked) return;
      if (inFlight) { queued = true; return; }
      clearTimeout(scheduled); scheduled = undefined;
      inFlight = true;
      const readForLive = liveRefresh;
      liveRefresh = false;
      lastReadAt = Date.now();
      const ticket = generation;
      if (readForLive) liveReadGeneration = ticket;
      const requestedUid = selectedRef.current;
      try {
        await services.ensureAppCheckReady();
        if (!current() || ticket !== generation) return;
        if (readForLive) debugLog("ClubMeetingSpectator.liveRefresh", {eventId, stage: "read-started"});
        const result = await httpsCallable<{eventId: string; selectedUid: string | null}, MeetingSpectatorSnapshot>(services.functions, "getClubMeetingSpectator", {timeout: 15000})({eventId, selectedUid: requestedUid});
        if (!current() || ticket !== generation || document.hidden || blocked) return;
        if (selectedRef.current !== requestedUid) { queued = true; return; }
        const data = {...result.data, venue: venue ?? result.data.venue};
        if (data.eventId !== eventId || data.groupId !== groupId || data.selectedUid !== requestedUid || !Number.isFinite(data.serverNowMs) || !Array.isArray(data.locations)) throw new Error("invalid_spectator_response");
        snapshotStatus = data.status;
        if (readForLive) debugLog("ClubMeetingSpectator.liveRefresh", {eventId, stage: "read-completed", status: data.status});
        if (readySubscriptions.size === (locationSignalOff() ? 3 : 4)) recoveryAttempts = 0;
        const accessKey = data.guideView ? JSON.stringify((data.participants?.map(p => p.uid) ?? []).sort()) : null;
        const accepted = acceptedAccess.current?.scope === scope ? acceptedAccess.current : null;
        acceptedAccess.current = {scope, key: accessKey};
        if (accepted && accepted.key !== accessKey) setAccessEpoch(v => v + 1);
        if (accepted && accepted.key !== null && accessKey === null) { setWorldEpoch(v => v + 1); coveredWorld.current = null; }
        // 커버 중에는 주행 참가자의 월드 진행·격차를 남기고, 폴백 중에는 콜러블 값을 쓴다.
        const frame = data.status === "LIVE" && worldFrameCoversRiders(data, coveredWorld.current) ? coveredWorld.current : null;
        const receivedAt = Date.now();
        if (data.guideView) guideScope.current = scope;
        setState(old => {
          // 가이드 보기는 좌표를 저장하지 않는다. 화면 값은 렌더 때 현재 출처에서 만든다.
          if (data.guideView) return {scope, data: {...data, locations: []}, receivedAt, loading: false, error: null};
          const previous = old.scope === scope ? old.data : null;
          // 일반 관전 응답의 위치 배열은 비어 있을 수 있다. 검증한 새 명단에 최신 월드 프레임을 바로 적용한다.
          const merged = worldViewsRef.current
            ? retainWorldPositions(previous, data, frame !== null)
            : retainNewerSamples(previous, data);
          const latest = frame ? applyWorldFrame(merged, frame, data.serverNowMs) : merged;
          return {scope, data: latest, receivedAt, loading: false, error: null};
        });
      } catch (error) {
        if (current() && ticket === generation) fail(error);
      } finally {
        inFlight = false;
        liveReadGeneration = undefined;
        if (liveRefresh) { queued = false; void load(); }
        else if (queued && current() && !document.hidden && !blocked) { queued = false; signal(); }
      }
    };
    const signal = (sensitive = false, location = false) => {
      if (!current() || document.hidden || blocked) return;
      if (sensitive) { generation++; clear(null, true); }
      // 권한·명단 확인은 위치 신호와 합쳐져도 반드시 수행한다. 위치만 기다리는 동안 월드가 복구되면 생략한다.
      locationOnly = location && (scheduled === undefined || locationOnly);
      // 변경 신호가 계속 와도 타이머를 미루지 않는다. 최대 5초 창에서 한 번만 재조회한다.
      if (scheduled === undefined) scheduled = setTimeout(() => {
        scheduled = undefined;
        if (!locationOnly || !worldCoversRef.current) void load();
      }, Math.max(100, 5000 - (Date.now() - lastReadAt)));
    };
    const refreshLive = (source: "world" | "firestore") => {
      if (!current() || document.hidden || blocked || snapshotStatus !== "OPEN" || liveReadGeneration === generation) return;
      if (!liveRefresh) debugLog("ClubMeetingSpectator.liveRefresh", {eventId, stage: "phase-changed", phase: "LIVE", source});
      liveRefresh = true;
      clearTimeout(scheduled);
      scheduled = undefined;
      queued = false;
      if (!inFlight) void load();
    };
    liveSignal.current = () => refreshLive("world");
    rosterSignal.current = () => signal();
    spectatorSignal.current = code => {
      if (code === 4003 || code === 4004) signal(true);
      else if (!worldCoversRef.current) signal(false, true);
    };
    // 월드 프레임이 보이는 주행자를 모두 담으면 위치 변경 신호 구독을 쉰다. 관전 Redis 신호가 붙어 있어도 신호 문서는
    // 계속 듣는다 — 발행 실패 시 서버가 문서에 대신 쓴다(g1-web#4214). 두 신호가 겹쳐도 5초 창에서 한 번만 읽는다.
    // 명단·권한 신호(event·group·member)는 계속 구독해 콜러블로 다시 확인한다.
    const locationSignalOff = () => worldCoversRef.current;
    const syncSignal = () => {
      const path = `events/${eventId}/spectator_signals/latest`;
      if (locationSignalOff()) {
        stopLocationSignal?.();
        stopLocationSignal = undefined;
        readySubscriptions.delete(path);
      } else if (!stopLocationSignal && stops.length && current() && !blocked && !document.hidden) {
        try {
          stopLocationSignal = onSnapshot(doc(services.firestore, path), () => {
            readySubscriptions.add(path);
            signal(false, true);
          }, fail);
        } catch (error) { fail(error); }
      }
    };
    syncLocationSignal.current = syncSignal;
    let starting: number | null = null;
    const start = async () => {
      if (starting === generation || stops.length) return;
      clearTimeout(recovery); recovery = undefined;
      starting = generation;
      const ticket = generation;
      try {
        await services.ensureAppCheckReady();
        if (!current() || document.hidden || blocked || ticket !== generation) return;
        // 신호 문서에는 위치가 없다. 권한·모임 상태가 바뀌어도 기존 조회로 다시 확인한다.
        const paths = [
          {path: eventPath, sensitive: true},
          {path: `groups/${groupId}`, sensitive: true},
          {path: `groups/${groupId}/members/${uid}`, sensitive: true},
        ];
        for (const {path, sensitive} of paths) {
          if (blocked || ticket !== generation) break;
          const unsubscribe = onSnapshot(doc(services.firestore, path), snapshot => {
            if (!current()) return;
            const isEvent = path === eventPath;
            const info = isEvent ? snapshot?.data()?.info : undefined;
            if (isEvent) {
              venue = info?.venue === "indoor" || info?.venue === "outdoor" ? info.venue : undefined;
            }
            readySubscriptions.add(path);
            signal(sensitive);
            if (info?.status === "LIVE") refreshLive("firestore");
          }, fail);
          if (blocked || ticket !== generation) unsubscribe(); else stops.push(unsubscribe);
        }
        syncSignal();
        // 최초 권한 확인은 구독 직후 도착하는 초기 스냅샷들과 같은 창에서 한 번만 수행한다.
        if (worldViewsRef.current && !lastReadAt) signal();
        else void load();
      } catch (error) { if (ticket === generation) fail(error); }
      finally { if (starting === ticket) starting = null; }
    };
    refreshSelection.current = () => {
      if (snapshotStatus === "LIVE" && coveredWorld.current && !inFlight) {
        // 선택 변경은 월드가 track 재구독으로 처리한다. 확인 전에는 이전 대상의 격차를 숨긴다.
        const selectedUid = selectedRef.current;
        setState(old => old.scope !== scope || !old.data ? old : {...old, data: {...old.data, selectedUid,
          locations: old.data.locations.map(row => ({...row, gapToSelectedM: null, selectedGapExpiresAtMs: null}))}});
      } else { lastReadAt = 0; void load(); }
    };
    void start();
    const visible = () => { recoveryAttempts = 0; lastReadAt = 0; generation++; queued = false; liveRefresh = false; stop(); clear(null, !document.hidden && !blocked); if (!document.hidden && !blocked) void start(); };
    const focus = () => { if (!document.hidden && !blocked) { recoveryAttempts = 0; if (!stops.length) void start(); else void load(); } };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", focus);
    window.addEventListener("online", focus);
    return () => { disposed = true; liveSignal.current = () => {}; spectatorSignal.current = () => {}; rosterSignal.current = () => {}; syncLocationSignal.current = () => {}; stop(); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", focus); window.removeEventListener("online", focus); };
  }, [services, scope, groupId, eventId, uid, retry, spectatorRedis, viewer]);
  useEffect(() => { syncLocationSignal.current(); if (world && !worldViews) spectatorSignal.current(); }, [world, worldActive, worldViews]);
  const previousCovers = useRef(worldCovers);
  useEffect(() => {
    if (previousCovers.current === worldCovers) return;
    previousCovers.current = worldCovers;
    syncLocationSignal.current();
    // 월드가 빠지면(누락·정지·끊김) 다시 연 신호를 기다리지 않고 콜러블로 따라잡는다.
    if (!worldCovers) spectatorSignal.current();
  }, [worldCovers]);
  // 위치 신호를 쉬는 동안 명단 상태(완주·이탈·합류)가 바뀌면 콜러블로 한 번 다시 확인한다(5초 창에 묶인다).
  // 마커가 전달하는 정차/재출발은 명단 변경이 아니다. 순서가 바뀌어도 같은 참가자 집합은 다시 읽지 않는다.
  const roster = worldViews ? world?.roster : undefined;
  const rosterKey = useMemo(() => roster ? JSON.stringify(roster.map(({uid, state}) =>
    [uid, state === "paused" ? "riding" : state] as const).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : null, [roster]);
  const previousRoster = useRef({scope, rosterKey});
  useEffect(() => {
    // 짧은 재연결 중 명단 변경을 놓치지 않도록 마지막으로 수신한 명단과 비교한다.
    if (rosterKey === null) return;
    const previous = previousRoster.current;
    previousRoster.current = {scope, rosterKey};
    if (previous.scope === scope && previous.rosterKey !== null && previous.rosterKey !== rosterKey) rosterSignal.current();
  }, [rosterKey, scope]);
  useEffect(() => {
    if (previousSelection.current !== selectedUid) {
      previousSelection.current = selectedUid;
      refreshSelection.current();
    }
  }, [selectedUid]);
  const appliedWorld = useRef(false);
  useEffect(() => {
    // 가이드 보기는 커버 여부와 무관하게 서버 기준 시각만 옮긴다. 좌표는 저장하지 않는다.
    if (worldViews && world) setState(old => {
      if (old.scope !== scope || !old.data?.guideView || old.data.eventId !== world.eventId) return old;
      const now = Date.now();
      return {...old, data: {...old.data, serverNowMs: old.data.serverNowMs + Math.max(0, now - old.receivedAt)}, receivedAt: now};
    });
    if (!worldViews || !world || !worldCovers) { appliedWorld.current = false; return; }
    const entering = !appliedWorld.current;
    appliedWorld.current = true;
    const now = Date.now();
    setState(old => {
      if (old.scope !== scope || !old.data || old.data.guideView) return old;
      // 화면 시각은 serverNowMs + 경과 시간이므로 둘을 함께 옮겨 서버 기준 시각이 되돌아가지 않게 한다.
      const serverNowMs = old.data.serverNowMs + Math.max(0, now - old.receivedAt);
      // 월드가 정상일 때만 반영한다. 커버로 바뀌면 콜러블 진행·격차를 지우고 최신 프레임으로 즉시 덮는다(P11, 출처 단일화).
      const data = applyWorldFrame(entering ? enterWorldMode(old.data) : old.data, world, serverNowMs);
      return data === old.data ? old : {...old, data: {...data, serverNowMs}, receivedAt: now};
    });
  }, [world, worldViews, worldCovers, scope]);
  // 월드 전체 장애(#4203) 동안에는 서버가 확정한 장애 회차의 좌표로 위치만 덮는다(#4215). 월드 프레임이 돌아오면 바로 빠진다.
  const outageResponse = useMeetingOutage(worldViews && world === null && activeState.data?.status === "LIVE", groupId, eventId, viewer, selectedUid, undefined, accessEpoch);
  // 장애 응답의 권한이 화면과 다르면 좌표를 쓰지 않고 일반 조회로 먼저 확인한다(#2536).
  const outage = outageResponse && !!outageResponse.data.guideView === !!activeState.data?.guideView ? outageResponse : null;
  const outageAccessChanged = outageResponse !== null && outage === null;
  useEffect(() => { if (outageAccessChanged) rosterSignal.current(); }, [outageAccessChanged]);
  // 위치 출처 상태: 운영 월드 관전이 켜진 주행 중 모임만 판정한다. 월드 프레임이 있으면 정상, 서버가 장애 회차를 확정했으면
  // 대체 경로, 프레임이 아직 없으면 유예 시간 동안 연결 중·그 뒤로 연결 실패다. 프레임이 돌아오면 바로 정상으로 돌아간다.
  const awaitingWorld = worldViews && activeState.data?.status === "LIVE" && world === null;
  const [connectTimedOut, setConnectTimedOut] = useState(false);
  useEffect(() => {
    setConnectTimedOut(false);
    if (!awaitingWorld) return;
    const timer = setTimeout(() => {
      debugLog("ClubMeetingSpectator.worldSubscribe", {eventId, outcome: "timed-out"});
      setConnectTimedOut(true);
    }, WORLD_CONNECT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [awaitingWorld, eventId, scope]);
  useEffect(() => {
    if (worldViews && worldActive && activeState.data?.status === "LIVE") {
      debugLog("ClubMeetingSpectator.worldSubscribe", {eventId, outcome: "first-frame"});
    }
  }, [activeState.data?.status, eventId, scope, worldActive, worldViews]);
  const locationSource: SpectatorLocationSource = !awaitingWorld ? "normal" : outage ? "outage" : connectTimedOut ? "failed" : "connecting";
  const sourced = outage && activeState.data ? {...activeState, receivedAt: outage.receivedAt,
    data: {...activeState.data, serverNowMs: outage.data.serverNowMs, locations: outage.data.locations}} : activeState;
  const guideData = useMemo(() => activeState.data?.guideView
    ? guideSnapshot(activeState.data, worldViews ? world : null, outage?.data.locations ?? null,
      activeState.data.serverNowMs + Math.max(0, Date.now() - activeState.receivedAt))
    : null, [activeState.data, activeState.receivedAt, world, worldViews, outage]);
  const shown = guideData ? {...sourced, data: {...guideData, serverNowMs: sourced.data!.serverNowMs}} : sourced;
  const guideAccessEnded = guideScope.current === scope && !!activeState.data && !activeState.data.guideView &&
    (activeState.data.status === "OPEN" || activeState.data.status === "LIVE") && !activeState.data.participants?.some(p => p.uid === uid);
  // 위치·진행값의 월드 전환은 새 표본을 기다린다. 화면에 그려진 표본의 진단은 현재 소켓 프레임과 따로 대조한다.
  const shownWorldFrame = worldViews && !outage ? world : null;
  const participantSamplesConnection = shownWorldFrame ? diagnostics ?? undefined : undefined;
  const onParticipantSamplesRendered = shownWorldFrame && participantSamplesConnection
    ? (samples: RenderedPositionSample[]) => {
      if (spectatorVisit.mapRendered === participantSamplesConnection) participantSamplesConnection(shownWorldFrame, samples);
    } : undefined;
  // locationSource 의 "normal" 은 멈춘 월드 프레임도 포함하므로 실제로 화면을 덮는 프레임으로 판단한다.
  const positionSource: "world" | "fallback" = worldCovers && !outage ? "world" : "fallback";
  return { ...shown, guideAccessEnded, locationSource, positionSource, onParticipantSamplesRendered, participantSamplesConnection,
    reload: () => { setDeniedScope(null); setRetry(v => v + 1); } };
}
