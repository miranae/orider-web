/**
 * 월드 방 메시지 해석기와 방 상태. 바이너리 메시지 하나가 `ServerMessage`(프로토콜 버퍼) 하나이고
 * `room`, `roster`, `frame` 중 하나를 담는다. 방 메시지를 해석하는 곳은 이 파일뿐이다.
 */
import { BinaryReader } from "@bufbuild/protobuf/wire";
import { RiderKind, RiderStatus, ServerMessage, type Person, type RosterEntry as WireEntry } from "./wire/room";

/** 읽을 수 있는 버전. 호스트가 `event_subscribe` 의 `room` 에 그대로 넣는다. */
export const ROOM_VERSIONS: readonly number[] = [1];
const MAX_U16 = 0xffff;
const MAX_U24 = 0xff_ffff;
/** 격차 값을 믿는 시간. 두 사람 중 오래된 표본 기준이다. */
export const GAP_TTL_MS = 30_000;

/** `unknown`: 서버가 모름으로 보냈거나 이 버전이 모르는 값이다. 주행 중으로 보지 않는다. */
export type RoomStatus = "riding" | "paused" | "sos" | "off_route" | "signal_lost" | "unknown";
export type RoomRiderKind = "virtual" | "outdoor" | "dummy" | "unknown";
const STATUS: Partial<Record<number, RoomStatus>> = {
  [RiderStatus.RIDER_STATUS_RIDING]: "riding", [RiderStatus.RIDER_STATUS_PAUSED]: "paused", [RiderStatus.RIDER_STATUS_SOS]: "sos",
  [RiderStatus.RIDER_STATUS_OFF_ROUTE]: "off_route", [RiderStatus.RIDER_STATUS_SIGNAL_LOST]: "signal_lost",
};
const KIND: Partial<Record<number, RoomRiderKind>> = {
  [RiderKind.RIDER_KIND_VIRTUAL]: "virtual", [RiderKind.RIDER_KIND_OUTDOOR]: "outdoor", [RiderKind.RIDER_KIND_DUMMY]: "dummy",
};

/** 코스 위치와 위경도 중 하나다. */
export type RoomPlace =
  | {kind: "course"; positionM: number}
  /** `headingDeg`, `distanceM` 의 0 은 없음이다. */
  | {kind: "outdoor"; lat: number; lon: number; headingDeg: number; distanceM: number};
export interface RoomSensor {
  powerW: number | null; estimated: boolean; weightKg: number; cadence: number | null;
  /** 0 = 없음 */
  heartRate: number;
  powerZone: number; heartZone: number; ageMs: number;
}
export interface RoomPerson {
  number: number; forward: boolean; status: RoomStatus; outsider: boolean;
  /** null = 위치를 모른다. */
  place: RoomPlace | null;
  lateralM: number; speedMps: number; ageMs: number;
  /** 0 = 없음. 없으면 `progressM` 도 쓰지 않는다. */
  rank: number;
  progressM: number;
  sensor: RoomSensor | null;
}
/** `/events` 는 더미를 보내지 않으므로 더미 블록은 옮기지 않는다. */
export interface RoomFrame { epoch: number; seq: number; serverTimeMs: number; people: RoomPerson[] }
export interface RoomInfo {
  epoch: number; courseId: string; lengthM: number; loop: boolean; eventId?: string;
  /** 서버가 이 구독의 `event_view_diagnostic` 보고를 받는다. */
  spectatorDiagnostics?: true;
}
export interface RosterEntry {
  number: number; kind: RoomRiderKind; uid?: string; ref?: string; bib?: number; jersey?: string;
}
type RoomRoster = {
  epoch: number; full: boolean; set: RosterEntry[]; remove: number[]; viewers: number | undefined; spectatorCount: number | undefined;
};
export type RoomMessage = {type: "room"; room: RoomInfo} | {type: "roster"; roster: RoomRoster} | {type: "frame"; frame: RoomFrame};

/** `rejected`: 메시지 전체를 버렸다. `dropped-row`: 규격을 벗어난 행만 버렸다. 나머지 둘은 모르는 값을 `unknown` 으로 두었다. */
export type RoomProblemKind = "rejected" | "dropped-row" | "unknown-status" | "unknown-kind";
export type RoomProblemHandler = (kind: RoomProblemKind, detail: string) => void;
export class RoomFrameError extends Error {
  override name = "RoomFrameError";
}

export type RoomFrameData = ArrayBuffer | ArrayBufferView;
export const isRoomFrameData = (value: unknown): value is RoomFrameData =>
  ArrayBuffer.isView(value) || Object.prototype.toString.call(value) === "[object ArrayBuffer]";

/** 깨진 바이트, 알리지 않은 버전, 빈 내용, 사람 블록이 없는 프레임이면 메시지 전체를 버린다(throw). */
export function decodeRoomMessage(data: RoomFrameData, onProblem: RoomProblemHandler): RoomMessage {
  const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
  const {version, body} = parse(bytes);
  if (!ROOM_VERSIONS.includes(version)) throw new RoomFrameError(`unsupported version ${version}`);
  if (!body) throw new RoomFrameError("empty body");
  if (body.$case === "room") {
    const {epoch, courseId, lengthM, loop, eventId, spectatorDiagnostics} = body.value;
    return {type: "room", room: {epoch, courseId, lengthM: Number.isFinite(lengthM) && lengthM > 0 ? lengthM : 0, loop,
      ...(eventId ? {eventId} : {}), ...(spectatorDiagnostics ? {spectatorDiagnostics} : {})}};
  }
  if (body.$case === "roster") {
    const {epoch, full, add, update, remove, viewers, spectatorCount} = body.value;
    return {type: "roster", roster: {epoch, full, set: [...add, ...update].flatMap(entry => rosterEntry(entry, onProblem) ?? []),
      remove, viewers, spectatorCount}};
  }
  const {epoch, seq, serverTimeMs, people} = body.value;
  if (!people) throw new RoomFrameError("missing people");
  const seen = new Set<number>();
  return {type: "frame", frame: {epoch, seq, serverTimeMs, people: people.rows.flatMap(row => {
    const problem = rowProblem(row, seen);
    seen.add(row.number);
    if (problem) onProblem("dropped-row", problem);
    return problem ? [] : [person(row, onProblem)];
  })}};
}

function parse(bytes: Uint8Array): ServerMessage {
  const reader = new BinaryReader(bytes);
  let message: ServerMessage;
  try {
    message = ServerMessage.decode(reader);
  } catch (error) {
    throw new RoomFrameError(`malformed: ${error instanceof Error ? error.message : String(error)}`);
  }
  // 생성 코드는 0 태그를 만나면 오류 없이 끝낸다.
  if (reader.pos !== reader.len) throw new RoomFrameError("malformed: trailing bytes");
  return message;
}

const validNumber = (number: number) => number >= 1 && number <= MAX_U16;

function rowProblem(row: Person, seen: ReadonlySet<number>): string | null {
  const {number, place} = row;
  if (!validNumber(number)) return `number ${number}`;
  if (seen.has(number)) return `duplicate number ${number}`;
  if (place?.$case === "positionDm" && place.value > MAX_U24) return `position ${place.value}`;
  if (place?.$case === "outdoor" && (Math.abs(place.value.latE7) > 90e7 || Math.abs(place.value.lonE7) > 180e7)) return "coordinate";
  if (row.progressDm > MAX_U24) return `progress ${row.progressDm}`;
  if (row.speedCmps > MAX_U16) return `speed ${row.speedCmps}`;
  if (row.rank > MAX_U16) return `rank ${row.rank}`;
  return null;
}

function person(row: Person, onProblem: RoomProblemHandler): RoomPerson {
  const {place, sensor} = row;
  const status = STATUS[row.status];
  if (!status) onProblem("unknown-status", String(row.status));
  return {
    number: row.number, forward: !row.reverse, status: status ?? "unknown", outsider: row.outsider,
    place: !place ? null : place.$case === "positionDm" ? {kind: "course", positionM: place.value / 10}
      : {kind: "outdoor", lat: place.value.latE7 / 1e7, lon: place.value.lonE7 / 1e7,
        headingDeg: place.value.headingDeg < 360 ? place.value.headingDeg : 0, distanceM: place.value.distanceM},
    lateralM: row.lateralCm / 100, speedMps: row.speedCmps / 100, ageMs: row.ageMs, rank: row.rank, progressM: row.progressDm / 10,
    sensor: sensor ? {powerW: sensor.powerW ?? null, estimated: sensor.powerEstimated, weightKg: sensor.weightHg / 10,
      cadence: sensor.cadenceRpm ?? null, heartRate: sensor.heartRateBpm, powerZone: sensor.powerZone, heartZone: sensor.heartZone,
      ageMs: sensor.ageMs} : null,
  };
}

function rosterEntry({number, kind: wireKind, uid, ref, bib, jersey}: WireEntry, onProblem: RoomProblemHandler): RosterEntry | null {
  if (!validNumber(number)) {
    onProblem("dropped-row", `roster number ${number}`);
    return null;
  }
  const kind = KIND[wireKind];
  if (!kind) onProblem("unknown-kind", String(wireKind));
  return {number, kind: kind ?? "unknown", ...(uid ? {uid} : {}), ...(ref ? {ref} : {}), ...(bib ? {bib} : {}), ...(jersey ? {jersey} : {})};
}

export interface RoomGap { meters: number; expiresAtMs: number }
export interface RoomRow {
  entry: RosterEntry;
  person: RoomPerson;
  capturedAtMs: number;
  /** 같은 프레임의 진행값 차. 순위가 없는 행은 null 이다. 선두 격차는 1위 행이 없을 때도 null 이다. */
  gapToLeader: RoomGap | null;
  gapToSelected: RoomGap | null;
}
/** `frame`: 새 프레임을 반영했다. `room`: 방이 바뀌어 이전 상태를 모두 버렸다. `rejected`: 읽을 수 없어 버렸다. */
export type RoomMessageResult = "frame" | "room" | "roster" | "ignored" | "rejected";

/**
 * 연결 하나의 방 상태다. 받은 바이너리를 받은 순서대로 `apply` 에 넣는다. 읽을 수 없는 메시지는 버리고 연결은 그대로 쓴다.
 * `onProblem` 은 종류마다 처음 한 번만 부른다. 호스트가 기록한다.
 */
export function createRoomState(onProblem: RoomProblemHandler) {
  let room: RoomInfo | null = null;
  const roster = new Map<number, RosterEntry>();
  let frame: RoomFrame | null = null;
  let viewers = 0;
  let spectatorCount: number | null = null;
  const reported = new Set<RoomProblemKind>();
  const report: RoomProblemHandler = (kind, detail) => {
    if (reported.has(kind)) return;
    reported.add(kind);
    onProblem(kind, detail);
  };

  function reset() {
    room = null;
    roster.clear();
    frame = null;
    viewers = 0;
    spectatorCount = null;
  }

  return {
    apply(data: RoomFrameData): RoomMessageResult {
      let message: RoomMessage;
      try {
        message = decodeRoomMessage(data, report);
      } catch (error) {
        if (!(error instanceof RoomFrameError)) throw error;
        report("rejected", error.message);
        return "rejected";
      }
      if (message.type === "room") {
        reset();
        room = message.room;
        return "room";
      }
      if (message.type === "frame") {
        const next = message.frame;
        if (!room || next.epoch !== room.epoch || frame && next.seq <= frame.seq) return "ignored";
        frame = next;
        return "frame";
      }
      const change = message.roster;
      if (!room || change.epoch !== room.epoch) return "ignored";
      if (change.full) roster.clear();
      for (const entry of change.set) roster.set(entry.number, entry);
      for (const number of change.remove) roster.delete(number);
      // 없으면 직전 값을 둔다.
      viewers = change.viewers ?? viewers;
      spectatorCount = change.spectatorCount ?? spectatorCount;
      return "roster";
    },
    /** 마지막 프레임의 행. 이름표에 없는 번호는 뺀다. `selectedUid` 는 선택 격차의 기준이다. */
    rows(selectedUid?: string | null): RoomRow[] {
      if (!frame) return [];
      const at = frame.serverTimeMs;
      const known = frame.people.flatMap(person => {
        const entry = roster.get(person.number);
        return entry ? [{entry, person, capturedAtMs: at - person.ageMs}] : [];
      });
      const ranked = known.filter(r => r.person.rank > 0);
      // 선두는 서버의 1위다. 1위 행이 없다고 남은 사람을 선두로 삼지 않는다.
      const leader = ranked.find(r => r.person.rank === 1);
      const selected = selectedUid ? ranked.find(r => r.entry.uid === selectedUid) : undefined;
      const gap = (row: (typeof ranked)[number], to: (typeof ranked)[number] | undefined): RoomGap | null =>
        to && row.person.rank > 0 ? {meters: Math.round((to.person.progressM - row.person.progressM) * 10) / 10,
          expiresAtMs: Math.min(row.capturedAtMs, to.capturedAtMs) + GAP_TTL_MS} : null;
      return known.map(row => ({...row, gapToLeader: gap(row, leader), gapToSelected: gap(row, selected)}));
    },
    get room() { return room; },
    get frame() { return frame; },
    get viewers() { return viewers; },
    get spectatorCount() { return spectatorCount; },
    reset,
  };
}
export type RoomState = ReturnType<typeof createRoomState>;
