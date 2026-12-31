import { viewerSessionIdForEvent } from "../event/viewerPresence";
import { useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { getRuntimeConfig, isEmulatorRuntime } from "../../services/runtimeConfig";
import { logClientError } from "../../services/errorLogger";
import { watchWorldReadiness, type WorldErrorReporter } from "./worldReadiness";
import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { spectatorDiagnosticNow, spectatorViewDiagnostics } from "./spectatorViewDiagnostics";
import {
  courseLine, createRoomState, ROOM_VERSIONS, type ObserverCourse, type RoomFrameData, type RoomRow, type RoomState, type RoomStatus,
} from "../../vendor/world-observer";

export interface WorldEventMarker {
  id: string;
  uid?: string;
  /** `unknown` 은 이 화면이 모르는 종류다. */
  kind: "outdoor" | "virtual" | "unknown";
  /** GPS 좌표. 코스 위치만 있거나 위치를 모르면 null 이다. 그릴 좌표는 `placeWorldMarkers` 로 정한다. */
  lat: number | null;
  lon: number | null;
  /** 방 코스 길이에 대한 코스 위치 비율. 코스 위치가 없으면 null. */
  courseRatio?: number | null;
  speedMps?: number | null;
  heading?: number | null;
  /** `unknown` 은 상태를 모르는 것이다. 주행 중으로 보지 않는다. */
  status: "riding" | "paused" | "unknown";
  capturedAt: number;
  eventStatus?: "sos" | "off_course" | "lost_signal";
  distanceM?: number;
  bib?: number;
  power?: number;
  powerExpiresAtMs?: number;
  hr?: number;
  hrExpiresAtMs?: number;
  /** 순위가 있는 행의 코스 위치(m). 순위나 코스 위치가 없는 행은 null 이다. */
  progressM?: number | null;
  /** 서버가 정한 모임 관람 순위(g1-web#4798). 웹은 계산하지 않는다. */
  rank?: number | null;
  /** 격차는 같은 프레임의 서버 진행값 차다. */
  gapToLeaderM?: number | null;
  leaderGapExpiresAtMs?: number | null;
  gapToSelectedM?: number | null;
  selectedGapExpiresAtMs?: number | null;
}

export type PlacedWorldMarker = WorldEventMarker & { lat: number; lon: number };

/** 방 프레임 하나를 화면용으로 옮긴 것. */
export interface WorldEventFrame {
  eventId: string;
  revision: number;
  updatedAt: number;
  viewers: number;
  roster: { uid: string; state: string }[];
  markers: WorldEventMarker[];
  /** 선택 격차(`gapToSelectedM`)의 기준 참가자. */
  track?: string | null;
  /** 운영 월드가 이 소켓에서 화면 반영 진단 메시지를 처리한다. */
  spectatorDiagnostics?: boolean;
}

/** 센서 값을 마지막 측정 뒤 이 시간까지 보인다. */
const SENSOR_TTL_MS = 10_000;
const EVENT_STATUS: Partial<Record<RoomStatus, WorldEventMarker["eventStatus"]>> = { sos: "sos", off_route: "off_course", signal_lost: "lost_signal" };

function marker({ entry, person, capturedAtMs, gapToLeader, gapToSelected }: RoomRow, serverTimeMs: number, lengthM: number): WorldEventMarker {
  const { place, sensor } = person;
  const gps = place?.kind === "outdoor" ? place : null;
  const positionM = place?.kind === "course" ? place.positionM : null;
  const sensorExpiresAtMs = sensor ? serverTimeMs - sensor.ageMs + SENSOR_TTL_MS : 0;
  const eventStatus = EVENT_STATUS[person.status];
  return {
    id: entry.uid ?? entry.ref ?? `#${entry.number}`,
    ...(entry.uid ? { uid: entry.uid } : {}),
    ...(entry.bib ? { bib: entry.bib } : {}),
    kind: entry.kind === "dummy" ? "virtual" : entry.kind,
    lat: gps ? gps.lat : null,
    lon: gps ? gps.lon : null,
    courseRatio: positionM !== null && lengthM > 0 ? positionM / lengthM : null,
    speedMps: place ? person.speedMps : null,
    // 방위 0 은 값이 없는 것과 가릴 수 없어 없음으로 둔다.
    heading: gps?.headingDeg || null,
    status: person.status === "paused" || person.status === "unknown" ? person.status : "riding",
    capturedAt: capturedAtMs,
    ...(eventStatus ? { eventStatus } : {}),
    ...(gps && gps.distanceM > 0 ? { distanceM: gps.distanceM } : {}),
    ...(sensor && sensor.powerW !== null ? { power: sensor.powerW, powerExpiresAtMs: sensorExpiresAtMs } : {}),
    ...(sensor && sensor.heartRate > 0 ? { hr: sensor.heartRate, hrExpiresAtMs: sensorExpiresAtMs } : {}),
    progressM: person.rank > 0 ? positionM : null,
    rank: person.rank || null,
    gapToLeaderM: gapToLeader ? Math.max(0, gapToLeader.meters) : null,
    leaderGapExpiresAtMs: gapToLeader?.expiresAtMs ?? null,
    gapToSelectedM: gapToSelected?.meters ?? null,
    selectedGapExpiresAtMs: gapToSelected?.expiresAtMs ?? null,
  };
}

function toWorldFrame(room: RoomState, eventId: string, track: string | null): WorldEventFrame {
  const { serverTimeMs, seq } = room.frame!;
  const markers = room.rows(track).map((row) => marker(row, serverTimeMs, room.room!.lengthM));
  return {
    eventId, revision: seq, updatedAt: serverTimeMs, viewers: room.viewers, markers, track,
    spectatorDiagnostics: room.room!.spectatorDiagnostics,
    roster: markers.flatMap((m) => m.uid ? [{ uid: m.uid, state: m.eventStatus ?? m.status }] : []),
  };
}

/**
 * 코스 위치가 있는 마커는 화면의 코스 위에 놓고, 그 밖에는 GPS 좌표를 쓴다.
 * 좌표를 만들 수 없는 마커는 뺀다.
 */
export function placeWorldMarkers(markers: readonly WorldEventMarker[],
  course: Pick<ObserverCourse, "points" | "distanceM"> | null | undefined): PlacedWorldMarker[] {
  const line = course && course.points.length > 1 && course.distanceM > 0 ? courseLine(course) : null;
  return markers.flatMap((m) => {
    if (line && m.courseRatio != null) {
      const point = line.pointAt(m.courseRatio * course!.distanceM);
      return [{ ...m, lat: point.lat, lon: point.lng }];
    }
    return m.lat != null && m.lon != null ? [m as PlacedWorldMarker] : [];
  });
}

type SpectatorMapRender = ReturnType<typeof spectatorViewDiagnostics>["mapRendered"];

export interface SpectatorDiagnosticVisit {
  sessionId?: string;
  disconnectedAt: number | null;
  mapDisconnectedAt?: number | null;
  mapRendered: SpectatorMapRender | null;
}

const configuredPort = import.meta.env.VITE_ORIDER_LOCAL_WORLD_PORT;
const localPort = configuredPort === "19466" || configuredPort === "19486" || configuredPort === "19487" ? configuredPort : "18766";
const localEndpoint = `ws://127.0.0.1:${localPort}/events`;
const endpoint = import.meta.env.DEV && import.meta.env.VITE_ORIDER_LOCAL_WORLD === "1" ? localEndpoint : null;
export function isLocalWorldEventEnabled(): boolean {
  return endpoint !== null && isEmulatorRuntime() && getRuntimeConfig().firebaseProjectId?.startsWith("demo-") === true;
}
const productionEndpoint = "wss://world.orider.co.kr/events";
/** 프레임 없이 이어서 따르는 `move` 지시 상한. */
const MAX_MOVES = 3;
/** 서버의 `move` 지시에서 다시 연결할 주소를 만든다. `*.world.orider.co.kr` 한 단계 wss 호스트만 받고 경로는 그대로 둔다. */
function movedEndpoint(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const { protocol, hostname, port, username, password } = new URL(value);
  if (protocol !== "wss:" || port || username || password || !/^[a-z0-9-]+\.world\.orider\.co\.kr$/.test(hostname)) return null;
  return `wss://${hostname}${new URL(productionEndpoint).pathname}`;
}
/**
 * 운영 월드 `/events` 관전 구독(#1855). 꺼져 있으면 호출부는 기존 콜러블·Firestore 경로만 쓴다.
 * 운영 Firebase 프로젝트를 공유하는 스테이지(appEnvironment "stage", production-parity-stage·bundled-development 프로필)는
 * 운영 월드에 구독을 만들지 않는다.
 */
export function isProductionWorldEventEnabled(): boolean {
  const config = getRuntimeConfig();
  return config.firebaseProjectId === "miranae-orider-g1" && !isEmulatorRuntime() && config.worldEventViewsEnabled === true &&
    config.appEnvironment !== "stage" && config.deploymentProfile !== "production-parity-stage" && config.deploymentProfile !== "bundled-development";
}

/**
 * 운영 월드 `/events` 신호 전용 구독(g1-web#4214). 모임(meeting)·디스코드는 월드 운영 신호 수신
 * (WORLD_HOSTED_ACCOUNT_SIGNALS ↔ worldAccountSignalsEnabled), 관전 위치(spectator)는 별도 플래그로 연다.
 */
export function isProductionWorldSignalEnabled(topic?: "discord" | "spectator"): boolean {
  const config = getRuntimeConfig();
  return isProductionWorldEventEnabled() &&
    (topic === "spectator" ? config.worldSpectatorSignalsEnabled : config.worldAccountSignalsEnabled) === true;
}

/** 공식 실내 코스 관전 대상. `geometry`, `length`, `loop` 는 셋이 함께일 때만 방을 가리킨다(주행 바인딩과 같은 값). */
export interface CourseSpectateTarget { courseId: string; geometry?: string; length?: number; loop?: boolean }

/** 코스 관전에서 서버 메시지(4초 간격 heartbeat 포함)나 프레임이 이 시간 동안 없으면 끊긴 것으로 본다. */
export const COURSE_SILENCE_MS = 12_000;

interface EventState { scope: string; services: FirebaseServices; viewer: User | null; frame: WorldEventFrame }

interface MeetingSignal {
  v: 1;
  type: "event_signal";
  eventId: string;
  meetingVersion?: string | null;
  discordVersion?: string | null;
  spectatorVersion?: string | null;
  meetingPhase?: "OPEN" | "LIVE" | "FINISHED" | "CANCELLED";
}

interface SignalSubscription {
  topic?: "discord" | "spectator";
  changed: (version: string | null) => void;
  disconnected: (code: number) => void;
  phaseChanged?: (phase: NonNullable<MeetingSignal["meetingPhase"]>) => void;
}

export function useWorldEvent(
  subscription: string | CourseSpectateTarget | undefined, user: User | null | undefined, track?: string | null, signal?: SignalSubscription, allowGuest = false,
  production = false, spectatorVisit?: SpectatorDiagnosticVisit, onDenied?: (code: number) => void,
) {
  const services = useFirebaseServices();
  const signalOnly = signal !== undefined;
  const signalTopic = signal?.topic;
  // 코스 관전에서는 courseId 가 프레임의 eventId 자리를 쓴다.
  const course = typeof subscription === "object" ? subscription : undefined;
  const eventId = typeof subscription === "object" ? subscription.courseId : subscription;
  const isCourse = course !== undefined;
  const { geometry, length, loop } = course ?? {};
  const scope = JSON.stringify([eventId, user?.uid, signalOnly, signalTopic, allowGuest, isCourse, geometry, length, loop]);
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const deniedCurrent = useRef(onDenied);
  deniedCurrent.current = onDenied;
  const signalCurrent = useRef(signal);
  signalCurrent.current = signal;
  const trackCurrent = useRef(track ?? null);
  trackCurrent.current = track ?? null;
  const rebuildCurrent = useRef<(() => void) | null>(null);
  const [state, setState] = useState<EventState | null>(null);
  useEffect(() => {
    const url = production && user && (signalOnly ? isProductionWorldSignalEnabled(signalTopic) : isProductionWorldEventEnabled())
      ? productionEndpoint
      : isLocalWorldEventEnabled() ? endpoint : null;
    if (!url || !eventId || (!user && !allowGuest)) return;
    const event = eventId;
    const identity = user ?? null;
    const report: WorldErrorReporter = (source, error, context) =>
      logClientError(source, error, context, services, identity);
    const viewerSessionId = !identity && allowGuest ? viewerSessionIdForEvent(event) : undefined;
    const visit = url === productionEndpoint && identity && !signalOnly ? spectatorVisit : undefined;
    const diagnosticSessionId = visit ? (visit.sessionId ??= globalThis.crypto?.randomUUID?.()) : undefined;
    let disposed = false;
    let socket: WebSocket | undefined;
    let diagnostics: ReturnType<typeof spectatorViewDiagnostics> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let readinessGrace: ReturnType<typeof setTimeout> | undefined;
    let delayMs = 1000;
    let ready = false;
    let denied = false;
    let signalAccepted = false;
    let hasFrame = false;
    let refreshCredentials = false;
    let generation = 0;
    /** 지금 연결할 주소. `move` 지시를 따르는 동안만 `url` 과 다르다. */
    let target = url;
    let moves = 0;
    let stopWatching = () => {};
    let initial: ReturnType<typeof setTimeout> | undefined;
    let frameAtMs = 0;
    const stopDiagnostics = (flush = false) => {
      diagnostics?.stop(flush);
      diagnostics = undefined;
      if (visit) {
        visit.mapRendered = null;
        const now = spectatorDiagnosticNow();
        visit.disconnectedAt ??= now;
        visit.mapDisconnectedAt ??= now;
      }
    };
    const open = async () => {
      if (!ready || denied || disposed) return;
      const attempt = ++generation;
      try {
        // 운영 월드는 ID 토큰과 App Check 토큰을 함께 확인하고, 만료 시 4001로 닫으면 새 토큰으로 다시 연결한다.
        const refresh = refreshCredentials;
        refreshCredentials = false;
        const token = await identity?.getIdToken(refresh || undefined);
        const appCheck = url === productionEndpoint ? await services.getAppCheckToken(refresh || undefined) : undefined;
        if (url === productionEndpoint && !appCheck) throw new Error("World event App Check token unavailable");
        if (disposed || !ready || attempt !== generation) return;
        const connection = new WebSocket(target);
        let moveTo: string | null = null;
        connection.binaryType = "arraybuffer";
        socket = connection;
        const connectionDiagnostics = diagnosticSessionId && visit
          ? spectatorViewDiagnostics(event, connection, spectatorDiagnosticNow(), visit.disconnectedAt, visit.mapDisconnectedAt ?? null,
              () => { visit.mapDisconnectedAt = null; }) : undefined;
        diagnostics = connectionDiagnostics;
        if (visit) visit.mapRendered = connectionDiagnostics?.mapRendered ?? null;
        /** 모임·행사는 첫 프레임까지만, 코스 관전은 메시지가 올 때마다 다시 잰다. */
        const expectMessage = () => {
          clearTimeout(initial);
          initial = setTimeout(() => {
            if (socket !== connection) return;
            report("RideWorld.eventFirstFrame", new Error("World event first frame timed out"), { eventId: event });
            connection.close();
          }, isCourse ? COURSE_SILENCE_MS : 3000);
        };
        expectMessage();
        // 버린 메시지·행과 모르는 값은 연결마다 종류별로 한 번 기록한다. 연결은 그대로 쓴다.
        const room = createRoomState((kind, detail) =>
          report("RideWorld.roomMessage", new Error(`World room message ${kind}: ${detail}`), { eventId: event, kind }));
        const publish = () => {
          const frame = toWorldFrame(room, event, trackCurrent.current);
          setState({ scope, services, viewer: identity, frame });
          return frame;
        };
        const rebuild = () => { if (socket === connection && room.frame) publish(); };
        rebuildCurrent.current = rebuild;
        const subscribe = () => {
          if (disposed || socket !== connection || connection.readyState !== WebSocket.OPEN) return;
          try {
            connection.send(JSON.stringify(isCourse
              ? { v: 1, type: "event_subscribe", courseId: event, token, ...(appCheck ? { appCheck } : {}),
                ...(geometry !== undefined && length !== undefined && loop !== undefined ? { geometry, length, loop } : {}),
                room: ROOM_VERSIONS, move: [1], heartbeat: true }
              : { v: 1, type: "event_subscribe", eventId: event, token,
                ...(appCheck ? { appCheck } : {}), guest: !identity && allowGuest, viewerSessionId,
                spectatorDiagnosticSessionId: diagnosticSessionId, signalOnly, signalTopic,
                room: ROOM_VERSIONS, move: [1] }));
          } catch (error) {
            report("RideWorld.subscribeEvent", error, { eventId: event });
            connection.close();
          }
        };
        connection.addEventListener("open", subscribe);
        connection.addEventListener("error", () => {
          if (disposed || socket !== connection) return;
          report("RideWorld.eventTransport", new Error("World event WebSocket failed"), { eventId: event });
          connection.close();
        });
        connection.addEventListener("message", ({ data }) => {
          try {
            if (disposed || liveScope.current !== scope || socket !== connection) return;
            if (isCourse) expectMessage();
            if (typeof data !== "string") {
              const result = room.apply(data as RoomFrameData);
              // 다른 이벤트·코스의 방은 쓰지 않는다. 비워 두면 뒤따르는 이름표와 프레임도 무시된다.
              if (result === "room" && (isCourse ? room.room?.courseId : room.room?.eventId) !== event) room.reset();
              if (result !== "frame") return;
              if (!isCourse) clearTimeout(initial);
              frameAtMs = Date.now();
              hasFrame = true;
              moves = 0;
              delayMs = 1000;
              const frame = publish();
              connectionDiagnostics?.receive(frame, (data as ArrayBuffer).byteLength);
              if (visit && frame.spectatorDiagnostics === true) visit.disconnectedAt = null;
              return;
            }
            const parsed = JSON.parse(data) as MeetingSignal | { type: "move"; url?: unknown };
            if (parsed.type === "move") {
              // 실제 이동은 서버가 4008 로 닫을 때 한다.
              moveTo = url === productionEndpoint ? movedEndpoint(parsed.url) : null;
              if (!moveTo) report("RideWorld.eventMove", new Error("World event move rejected"), { eventId: event, url: parsed.url });
              return;
            }
            if (isCourse) {
              if ((parsed as { type: string }).type !== "event_heartbeat") return;
              hasFrame = true;
              moves = 0;
              delayMs = 1000;
              // 방이 비면 프레임 없이 heartbeat 만 온다. 마지막 위치를 남기지 않는다.
              if (Date.now() - frameAtMs >= COURSE_SILENCE_MS) setState(null);
              return;
            }
            const message = parsed as MeetingSignal;
            if (message.eventId !== event) return;
            if (message.v !== 1) throw new Error("Unsupported World event protocol version");
            if (message.type !== "event_signal") return;
            const version = signalTopic === "spectator" ? message.spectatorVersion
              : signalTopic === "discord" ? message.discordVersion : message.meetingVersion;
            const validPhase = message.meetingPhase !== undefined &&
              ["OPEN", "LIVE", "FINISHED", "CANCELLED"].includes(message.meetingPhase);
            if (version === null || typeof version === "string" && /^\d+:\d{1,9}$/.test(version)) {
              clearTimeout(initial);
              signalAccepted = true;
              hasFrame = true;
              moves = 0;
              (liveScope.current === scope ? signalCurrent.current : undefined)?.changed(version);
              delayMs = 1000;
            } else if (version !== undefined || !validPhase) {
              throw new Error("Invalid World event signal revision");
            }
            if (validPhase && message.meetingPhase) {
              clearTimeout(initial);
              hasFrame = true;
              moves = 0;
              delayMs = 1000;
              (liveScope.current === scope ? signalCurrent.current : undefined)?.phaseChanged?.(message.meetingPhase);
            }
          } catch (error) {
            report("RideWorld.decodeEvent", error, { eventId: event });
            if (socket === connection) connection.close();
          }
        });
        connection.addEventListener("close", ({ code }) => {
          if (disposed || socket !== connection) return;
          const move = code === 4008 ? moveTo : null;
          const follow = move !== null && moves < MAX_MOVES;
          if (move !== null && !follow) {
            moves = 0;
            report("RideWorld.eventMove", new Error("World event move limit reached"), { eventId: event, url: move });
          }
          if (!follow && (code !== 1000 || !hasFrame)) {
            report("RideWorld.eventClosed", new Error("World event socket closed"), { eventId: event, code });
          }
          socket = undefined;
          stopDiagnostics();
          hasFrame = false;
          clearTimeout(initial);
          if (rebuildCurrent.current === rebuild) rebuildCurrent.current = null;
          setState(null);
          denied = code === 4003 || code === 4004;
          if (denied && !signalOnly && liveScope.current === scope) deniedCurrent.current?.(code);
          if (code === 4001) refreshCredentials = true;
          if (signalAccepted || denied) (liveScope.current === scope ? signalCurrent.current : undefined)?.disconnected(code);
          signalAccepted = false;
          if (denied) return;
          if (follow) {
            moves++;
            watch(move);
          } else if (target !== url && code !== 4001) {
            returnHome();
          } else if (ready) {
            retry = setTimeout(() => void open(), delayMs);
            delayMs = Math.min(10000, delayMs * 2);
          }
        });
      } catch (error) {
        if (!disposed && attempt === generation) {
          if (signalAccepted) (liveScope.current === scope ? signalCurrent.current : undefined)?.disconnected(1013);
          signalAccepted = false;
          report("RideWorld.connectEvent", error, { eventId: event });
          if (target !== url) returnHome();
          else {
            if (ready) retry = setTimeout(() => void open(), delayMs);
            if (url === productionEndpoint) delayMs = Math.min(10000, delayMs * 2);
          }
        }
      }
    };
    const fallBack = () => {
      generation++;
      clearTimeout(retry);
      clearTimeout(initial);
      const connection = socket;
      socket = undefined;
      if (connection) stopDiagnostics(true);
      hasFrame = false;
      rebuildCurrent.current = null;
      connection?.close();
      setState(null);
      if (signalAccepted && !denied) (liveScope.current === scope ? signalCurrent.current : undefined)?.disconnected(1013);
      signalAccepted = false;
    };
    /** 옮긴 호스트가 실패하면 기본 호스트로 돌아간다. */
    const returnHome = () => {
      stopWatching();
      ready = false;
      target = url;
      clearTimeout(retry);
      retry = setTimeout(() => watch(url), delayMs);
      delayMs = Math.min(10000, delayMs * 2);
    };
    /** 준비 상태 확인은 연결할 호스트를 따라간다. */
    function watch(next: string) {
      stopWatching();
      clearTimeout(readinessGrace);
      target = next;
      ready = false;
      let active = true;
      let unsubscribe = () => {};
      stopWatching = () => { active = false; unsubscribe(); };
      unsubscribe = watchWorldReadiness(next, available => {
        if (!active) return;
        ready = available;
        clearTimeout(readinessGrace);
        if (available) {
          if (!socket) void open();
          return;
        }
        const giveUp = () => {
          fallBack();
          if (next !== url) returnHome();
        };
        // An established stream can outlive a transient readiness probe failure.
        if (socket && hasFrame) readinessGrace = setTimeout(giveUp, 2000);
        else giveUp();
      }, report);
      // 구독 중에 바로 알림을 받아 다른 주소로 바뀌었으면 여기서 해제한다.
      if (!active) unsubscribe();
    }
    watch(url);
    return () => {
      disposed = true;
      rebuildCurrent.current = null;
      stopWatching();
      clearTimeout(readinessGrace);
      clearTimeout(retry);
      clearTimeout(initial);
      if (socket) stopDiagnostics(true);
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
      // 해제한 구독의 프레임은 버린다. 남기면 같은 범위로 다시 구독할 때 이전 위치가 새 프레임처럼 돌아온다.
      setState(null);
    };
  }, [eventId, scope, isCourse, geometry, length, loop, signalOnly, signalTopic, user, allowGuest, services, production, spectatorVisit]);
  // 선택이 바뀌면 다음 프레임을 기다리지 않고 마지막 프레임의 선택 격차를 다시 낸다.
  useEffect(() => { rebuildCurrent.current?.(); }, [track]);
  return state?.scope === scope && state.services === services && state.viewer === (user ?? null) ? state.frame : null;
}

/** 화면 공통 상태 값. 위험·신호 상태(`eventStatus`)가 있으면 그쪽이 먼저다. */
export const WORLD_STATUS = { riding: "RIDING", paused: "STOPPED", unknown: "UNKNOWN" } as const;

export function worldLocation(marker: PlacedWorldMarker) {
  return {
    uid: marker.uid ?? marker.id,
    rideKind: marker.kind,
    lat: marker.lat,
    lng: marker.lon,
    speed: marker.speedMps == null ? null : marker.speedMps * 3.6,
    distance: marker.distanceM ?? null,
    status: marker.eventStatus?.toUpperCase() ?? WORLD_STATUS[marker.status],
    displayName: marker.kind === "virtual" ? "가상" : marker.kind === "outdoor" ? "실외" : "알 수 없음",
    bib: marker.bib ?? null,
    category: null,
    rank: null,
    overallRank: null,
    lastCp: null,
    geohash: null,
  };
}
