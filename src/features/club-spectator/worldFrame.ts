import { placeWorldMarkers, type PlacedWorldMarker, type WorldEventFrame, type WorldEventMarker } from "../ride-world/useWorldEvent";
import type { MeetingSpectatorSnapshot, SpectatorRider } from "./types";

type ServerProgress = Pick<SpectatorRider, "progressM" | "gapToLeaderM" | "leaderGapExpiresAtMs" | "gapToSelectedM" | "selectedGapExpiresAtMs">;
const progressKeys = ["progressM", "gapToLeaderM", "leaderGapExpiresAtMs", "gapToSelectedM", "selectedGapExpiresAtMs"] as const;

/** 마커에 서버 계산 진행·격차(g1-web#4005) 5개 필드가 모두 숫자 또는 null로 있으면 그 값을 그대로 돌려준다. */
function serverProgress(marker: WorldEventMarker): ServerProgress | null {
  if (!progressKeys.every(key => marker[key] === null || typeof marker[key] === "number" && Number.isFinite(marker[key]))) return null;
  if (typeof marker.gapToLeaderM === "number" && marker.gapToLeaderM < 0) return null;
  return {progressM: marker.progressM!, gapToLeaderM: marker.gapToLeaderM!, leaderGapExpiresAtMs: marker.leaderGapExpiresAtMs!,
    gapToSelectedM: marker.gapToSelectedM!, selectedGapExpiresAtMs: marker.selectedGapExpiresAtMs!};
}

/** 이 화면에 반영할 수 있는 마커인지 확인한다. 명단 밖 계정·다른 코스·잘못된 값·미래 시각은 버린다. 코스 없는 야외 모임도 받는다(#4215). */
function acceptable(snapshot: MeetingSpectatorSnapshot, names: Map<string, string>, rows: Map<string, SpectatorRider>, marker: PlacedWorldMarker, now: number) {
  const uid = marker.uid;
  if (!uid) return false;
  const prior = rows.get(uid);
  return (prior ? prior.courseId === (snapshot.course?.courseId ?? null) : names.has(uid)) &&
    Number.isFinite(marker.lat) && Number.isFinite(marker.lon) && Number.isFinite(marker.capturedAt) && marker.capturedAt <= now + 2000;
}

/** 명단에서 주행 중(RIDING)인 참가자 집합. */
const ridingUids = (snapshot: MeetingSpectatorSnapshot) => new Set(snapshot.participants?.filter(p => p.status === "RIDING").map(p => p.uid) ?? []);

/** 서버 진행·격차를 반영한다. 선택 격차는 프레임의 track이 화면의 선택 대상과 같을 때만 쓴다. */
function withProgress(row: SpectatorRider, server: ServerProgress, selectedMatches: boolean): SpectatorRider {
  return {...row, progressM: server.progressM, gapToLeaderM: server.gapToLeaderM, leaderGapExpiresAtMs: server.leaderGapExpiresAtMs,
    ...(selectedMatches ? {gapToSelectedM: server.gapToSelectedM, selectedGapExpiresAtMs: server.selectedGapExpiresAtMs} : {})};
}

const sameProgress = (a: SpectatorRider, b: SpectatorRider) => progressKeys.every(key => a[key] === b[key]);

/**
 * 월드(Redis) 위치·진행·격차를 받은 즉시 반영한다(P11 Redis 실시간 경로 예외).
 * 위치·속도·파워는 더 최신 표본일 때만 옮긴다. 화면 위치보다 오래된 표본은 위치도 진행도 되돌리지 않는다.
 * 진행·격차는 P6(다시 계산하지 않음): 명단의 주행(RIDING) 참가자 마커에 서버 진행 필드가 있으면 그대로 쓴다.
 * 코스 없는 야외 모임은 위치·속도·파워·상태만 옮기고 진행·격차는 없음(null)으로 둔다(#4215).
 * 순위는 표본 시각과 무관하게 현재 프레임의 서버 값만 쓴다. 마커나 값이 없으면 비운다.
 * 월드가 정상일 때만 호출한다(장애·정지·미연결 시 호출하지 않음).
 */
export function applyWorldFrame(snapshot: MeetingSpectatorSnapshot, frame: WorldEventFrame, now: number): MeetingSpectatorSnapshot {
  const course = snapshot.course;
  if (frame.eventId !== snapshot.eventId) return snapshot;
  const names = new Map(snapshot.participants?.map(p => [p.uid, p.displayName]) ?? []);
  const rows = new Map(snapshot.locations.map(r => [r.uid, r]));
  const riding = ridingUids(snapshot);
  const selectedMatches = (frame.track ?? null) === snapshot.selectedUid;
  let changed = false;
  for (const marker of placeWorldMarkers(frame.markers, course)) {
    if (!acceptable(snapshot, names, rows, marker, now)) continue;
    const uid = marker.uid!;
    const prior = rows.get(uid);
    // 화면 위치보다 오래된 표본은 위치도 진행도 되돌리지 않는다.
    if (prior && prior.sampledAtMs > marker.capturedAt) continue;
    const powerLive = typeof marker.power === "number" && typeof marker.powerExpiresAtMs === "number" && marker.powerExpiresAtMs > now;
    const ended = prior?.status === "FINISHED" || prior?.status === "DNF";
    const server = course && riding.has(uid) ? serverProgress(marker) : null;
    const status = ended ? prior.status : marker.eventStatus === "lost_signal" ? "LOST_SIGNAL" : marker.status === "paused" ? "STOPPED" : "RIDING";
    // 같은 표본에도 정차/재출발과 서버 격차가 바뀔 수 있다. 좌표는 그대로 둔다.
    // 더 최신 표본이면 위치·속도·파워·상태를 옮기고 진행·격차는 직전 값을 남겼다가 서버 필드가 있으면 덮는다.
    let row: SpectatorRider = prior && prior.sampledAtMs === marker.capturedAt ? {...prior, status} : {
      uid, displayName: prior?.displayName ?? names.get(uid) ?? "회원", courseId: course?.courseId ?? null,
      lat: marker.lat, lng: marker.lon, sampledAtMs: marker.capturedAt, progressM: prior?.progressM ?? null,
      speedMps: typeof marker.speedMps === "number" && marker.speedMps >= 0 && marker.speedMps <= 100 ? marker.speedMps : null,
      powerWatts: powerLive ? marker.power! : null, powerExpiresAtMs: powerLive ? marker.powerExpiresAtMs! : null,
      gapToLeaderM: prior?.gapToLeaderM ?? null, leaderGapExpiresAtMs: prior?.leaderGapExpiresAtMs ?? null,
      gapToSelectedM: prior?.gapToSelectedM ?? null, selectedGapExpiresAtMs: prior?.selectedGapExpiresAtMs ?? null,
      status,
      ...(typeof marker.heading === "number" && Number.isFinite(marker.heading) ? {heading: marker.heading} : {}),
    };
    if (server) row = withProgress(row, server, selectedMatches);
    if (prior && row.sampledAtMs === prior.sampledAtMs && row.status === prior.status && sameProgress(prior, row)) continue;
    rows.set(uid, row);
    changed = true;
  }
  const ranks = new Map(frame.markers.map(m => [m.uid, m.rank]));
  for (const [uid, row] of rows) {
    const rank = course && riding.has(uid) ? ranks.get(uid) ?? null : null;
    if ((row.rank ?? null) === rank) continue;
    rows.set(uid, {...row, rank});
    changed = true;
  }
  return changed ? {...snapshot, locations: [...rows.values()]} : snapshot;
}

/**
 * 콜러블→월드 전환 순간에 호출한다. 출처 단일화: 월드 정상 중 진행·격차는 월드 값만 쓰므로
 * 콜러블에서 받은 순위·진행·격차를 지우고 이후 월드 프레임이 채우게 한다. 완주·DNF는 콜러블이 최종 권한이라 둔다.
 */
export function enterWorldMode(snapshot: MeetingSpectatorSnapshot): MeetingSpectatorSnapshot {
  let changed = false;
  const locations = snapshot.locations.map(row => {
    if (row.status === "FINISHED" || row.status === "DNF" || row.rank == null && progressKeys.every(key => row[key] === null)) return row;
    changed = true;
    return {...row, rank: null, progressM: null, gapToLeaderM: null, leaderGapExpiresAtMs: null, gapToSelectedM: null, selectedGapExpiresAtMs: null};
  });
  return changed ? {...snapshot, locations} : snapshot;
}

/**
 * 가이드 전용 보기(g1-web#4685)의 화면 값. 동의 철회·권한 회수는 마커가 빠지는 것으로만 알 수 있으므로 좌표를
 * 누적하지 않고, 주행 중 모임의 현재 월드 프레임(빈 마커 포함)에서 매번 새로 만든다. 프레임이 없으면 장애 회차 좌표 중 현재 명단의 것만 쓴다.
 * 월드 명단에 `lost_signal` 로 남은 사람은 동의가 유효한 수신 지연이고, 철회한 사람은 명단에서도 빠진다.
 */
export function guideSnapshot(snapshot: MeetingSpectatorSnapshot, frame: WorldEventFrame | null, fallback: SpectatorRider[] | null, now: number): MeetingSpectatorSnapshot {
  const base = {...snapshot, locations: []};
  if (snapshot.status !== "LIVE") return base;
  if (!frame || frame.eventId !== snapshot.eventId) {
    const consented = new Set(snapshot.participants?.map(p => p.uid));
    return {...base, locations: fallback?.filter(row => consented.has(row.uid)) ?? []};
  }
  const delayed = new Set(frame.roster.filter(row => row.state === "lost_signal").map(row => row.uid));
  const ended = new Map(snapshot.participants?.flatMap(p => p.status === "FINISHED" || p.status === "DNF" ? [[p.uid, p.status] as const] : []));
  return {...base,
    participants: snapshot.participants?.map(p => delayed.has(p.uid) ? {...p, signalDelayed: true} : p),
    // 빈 행에서 만든 마커는 주행 중이 되므로 명단의 종료 상태를 덮는다.
    locations: applyWorldFrame(base, frame, now).locations.map(row => ({...row, status: ended.get(row.uid) ?? row.status})),
  };
}

/** 선택 기준은 상대 격차에만 적용한다. 위치는 같은 모임의 주행자 마커가 있으면 사용할 수 있다. */
export function worldFrameCoversRiders(snapshot: MeetingSpectatorSnapshot | null, frame: WorldEventFrame | null): boolean {
  if (!snapshot || !frame || frame.eventId !== snapshot.eventId) return false;
  const riding = ridingUids(snapshot);
  return placeWorldMarkers(frame.markers, snapshot.course).some(m => m.uid != null && riding.has(m.uid));
}

/**
 * 월드가 정상일 때 회원 전용 API 결과를 합친다. 명단·이름·완주·DNF 상태는 새 결과를 쓴다.
 * 완주·DNF가 아닌 참가자의 위치·진행·격차는 월드의 최신 값을 유지한다.
 * 월드 장애(worldHealthy=false)면 새 결과를 그대로 쓴다(콜러블이 단독 출처).
 * 전환 순간(월드→콜러블)에는 새 결과로 한 번 덮어쓰고, 복구(콜러블→월드)는 applyWorldFrame이 처리한다.
 */
export function retainWorldPositions(previous: MeetingSpectatorSnapshot | null, next: MeetingSpectatorSnapshot, worldHealthy = false): MeetingSpectatorSnapshot {
  if (!previous || !worldHealthy || previous.eventId !== next.eventId || previous.course?.courseId !== next.course?.courseId) return next;
  const old = new Map(previous.locations.map(r => [r.uid, r]));
  return {...next, locations: next.locations.map(r => {
    const prior = old.get(r.uid);
    // 완주·DNF는 콜러블이 최종 권한이다.
    if (r.status === "FINISHED" || r.status === "DNF") return r;
    // 월드 정상 중 새로 들어온 참가자도 진행·격차는 월드 값만 쓴다(마커가 오기 전까지 비워 둔다, 출처 단일화).
    if (!prior) return {...r, rank: null, progressM: null, gapToLeaderM: null, leaderGapExpiresAtMs: null, gapToSelectedM: null, selectedGapExpiresAtMs: null};
    // 나머지는 월드의 위치·진행·격차를 유지하고 명단(displayName)만 콜러블에서 가져온다.
    return {...r, lat: prior.lat, lng: prior.lng, heading: prior.heading, sampledAtMs: prior.sampledAtMs, speedMps: prior.speedMps,
      powerWatts: prior.powerWatts, powerExpiresAtMs: prior.powerExpiresAtMs, status: prior.status,
      rank: prior.rank, progressM: prior.progressM, gapToLeaderM: prior.gapToLeaderM, leaderGapExpiresAtMs: prior.leaderGapExpiresAtMs,
      gapToSelectedM: previous.selectedUid === next.selectedUid ? prior.gapToSelectedM : null,
      selectedGapExpiresAtMs: previous.selectedUid === next.selectedUid ? prior.selectedGapExpiresAtMs : null};
  })};
}
