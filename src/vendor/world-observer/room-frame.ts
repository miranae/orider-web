/**
 * 월드 `/events` 방 프레임(버전 2) 해석기와 방 상태. `room`·`roster` 는 JSON 텍스트, `frame` 은 바이너리다.
 * 정수는 모두 리틀 엔디언이며 메시지는 머리 16B 와 블록(머리 8B + 행)들이다.
 */

export const ROOM_FRAME_VERSION = 2;
const HEADER = 16;
const BLOCK_HEADER = 8;
/** 블록 종류별 행 크기: 1 사람, 2 실외 사람, 3 센서, 4 봇 */
const ROW_SIZE: Record<number, number> = {1: 16, 2: 30, 3: 10, 4: 8};
/** 격차 값을 믿는 시간. 두 사람 중 오래된 표본 기준이다. */
const GAP_TTL_MS = 30_000;

/** 0 주행, 1 정지, 2 SOS, 3 코스 이탈, 4 신호 끊김 */
export type RoomStatus = number;
export interface RoomPerson {
  number: number; forward: boolean; status: RoomStatus; valid: boolean; outsider: boolean;
  positionM: number; lateralM: number; speedMps: number; ageMs: number; progressM: number;
  /** 0 = 없음 */
  rank: number;
  /** 아래 네 값은 실외 블록에만 있다. 실내 블록은 0 이다. */
  lat: number; lon: number; headingDeg: number; distanceM: number;
}
export interface RoomSensor {
  number: number; powerW: number | null; estimated: boolean; weightKg: number; cadence: number | null;
  heartRate: number; powerZone: number; heartZone: number; ageMs: number;
}
export interface RoomBot {
  number: number; forward: boolean; status: RoomStatus; valid: boolean; positionM: number; speedMps: number; lateralM: number;
}
export interface RoomFrame {
  epoch: number; seq: number; serverTimeMs: number; outdoor: boolean;
  people: RoomPerson[]; sensors: RoomSensor[];
  bots: {partial: boolean; ageMs: number; rows: RoomBot[]} | null;
}
export class RoomFrameError extends Error {
  override name = "RoomFrameError";
}

export type RoomFrameData = ArrayBuffer | ArrayBufferView;
export const isRoomFrameData = (value: unknown): value is RoomFrameData =>
  ArrayBuffer.isView(value) || Object.prototype.toString.call(value) === "[object ArrayBuffer]";

/** 모르는 버전·블록, 잘림, 남는 바이트, 중복 블록, 사람·센서 블록 누락이면 메시지 전체를 버린다(throw). */
export function decodeRoomFrame(data: RoomFrameData): RoomFrame {
  const view = ArrayBuffer.isView(data) ? new DataView(data.buffer, data.byteOffset, data.byteLength) : new DataView(data);
  let at = 0;
  const need = (size: number) => {
    if (at + size > view.byteLength) throw new RoomFrameError("truncated");
  };
  const u8 = (offset: number) => view.getUint8(at + offset);
  const u16 = (offset: number) => view.getUint16(at + offset, true);
  const u24 = (offset: number) => u16(offset) + u8(offset + 2) * 0x1_0000;
  const flags = (offset: number) => {
    const value = u8(offset);
    return {forward: (value & 1) !== 0, status: (value >> 1) & 7, valid: (value & 16) !== 0, outsider: (value & 32) !== 0};
  };
  need(HEADER);
  if (u8(0) !== ROOM_FRAME_VERSION) throw new RoomFrameError(`unknown version ${u8(0)}`);
  const blocks = u8(1);
  const frame: RoomFrame = {
    epoch: view.getUint32(2, true), seq: view.getUint32(6, true), serverTimeMs: u24(10) + u24(13) * 0x100_0000,
    outdoor: false, people: [], sensors: [], bots: null,
  };
  at = HEADER;
  let people = false, sensors = false;
  for (let b = 0; b < blocks; b += 1) {
    need(BLOCK_HEADER);
    const kind = u8(0), flag = u8(1), count = u16(2), age = u16(4);
    const size = ROW_SIZE[kind];
    if (!size) throw new RoomFrameError(`unknown block kind ${kind}`);
    const duplicate = kind <= 2 ? people : kind === 3 ? sensors : frame.bots !== null;
    if (duplicate) throw new RoomFrameError(`duplicate block kind ${kind}`);
    if (kind <= 2) { people = true; frame.outdoor = kind === 2; }
    else if (kind === 3) sensors = true;
    else frame.bots = {partial: (flag & 1) !== 0, ageMs: age, rows: []};
    at += BLOCK_HEADER;
    need(count * size);
    for (let i = 0; i < count; i += 1, at += size) {
      if (kind <= 2) {
        const outdoor = kind === 2;
        frame.people.push({
          number: u16(0), ...flags(2), positionM: u24(3) / 10, lateralM: view.getInt8(at + 6) * 2 / 100,
          speedMps: u16(7) / 100, ageMs: u16(9), progressM: u24(11) / 10, rank: u16(14),
          lat: outdoor ? view.getInt32(at + 16, true) / 1e7 : 0, lon: outdoor ? view.getInt32(at + 20, true) / 1e7 : 0,
          headingDeg: outdoor ? u8(24) * 360 / 256 : 0, distanceM: outdoor ? u24(25) : 0,
        });
      } else if (kind === 3) {
        const power = u16(2);
        frame.sensors.push({
          number: u16(0), powerW: power === 0xffff ? null : power & 0x7fff, estimated: power !== 0xffff && (power & 0x8000) !== 0,
          weightKg: u16(4) / 10, cadence: u8(6) === 0xff ? null : u8(6), heartRate: u8(7),
          powerZone: u8(8) & 15, heartZone: u8(8) >> 4, ageMs: u8(9) * 20,
        });
      } else {
        const {forward, status, valid} = flags(7);
        frame.bots!.rows.push({number: u16(0), forward, status, valid, positionM: u24(2) / 10, speedMps: u8(5) / 10,
          lateralM: view.getInt8(at + 6) * 2 / 100});
      }
    }
  }
  if (!people || !sensors) throw new RoomFrameError("missing person or sensor block");
  if (at !== view.byteLength) throw new RoomFrameError("trailing bytes");
  return frame;
}

export interface RoomInfo {
  epoch: number; courseId: string; lengthM: number; loop: boolean; eventId?: string;
}
export interface RosterEntry {
  i: number; kind: string; uid?: string; ref?: string; bib?: number; jersey?: string;
}
export interface RoomGap { meters: number; expiresAtMs: number }
export interface RoomRow {
  entry: RosterEntry;
  person: RoomPerson;
  sensor: RoomSensor | null;
  capturedAtMs: number;
  /** 같은 프레임의 진행값 차. 순위가 없는 행은 null 이다. */
  gapToLeader: RoomGap | null;
  gapToSelected: RoomGap | null;
}
/** `frame`: 새 프레임을 반영했다. `room`: 방이 바뀌어 이전 상태를 모두 버렸다. */
export type RoomMessageResult = "frame" | "room" | "roster" | "ignored";

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
const entries = (value: unknown): RosterEntry[] => Array.isArray(value)
  ? value.filter((e): e is RosterEntry => Number.isInteger(record(e)?.i)) : [];

/**
 * 연결 하나의 방 상태다. 받은 JSON 객체와 바이너리를 받은 순서대로 `apply` 에 넣는다.
 * 지원하지 않는 버전의 `room`·`roster` 와 깨진 프레임은 throw 한다. 봇 블록은 읽기만 하고 상태에 두지 않는다
 * (`/events` 는 봇을 보내지 않는다).
 */
export function createRoomState() {
  let room: RoomInfo | null = null;
  const roster = new Map<number, RosterEntry>();
  let frame: RoomFrame | null = null;
  let viewers = 0;
  let spectatorCount: number | null = null;

  function reset() {
    room = null;
    roster.clear();
    frame = null;
    viewers = 0;
    spectatorCount = null;
  }

  return {
    apply(message: unknown): RoomMessageResult {
      if (isRoomFrameData(message)) {
        const next = decodeRoomFrame(message);
        if (!room || next.epoch !== room.epoch || frame && next.seq <= frame.seq) return "ignored";
        frame = next;
        return "frame";
      }
      const m = record(message);
      if (m?.type !== "room" && m?.type !== "roster") return "ignored";
      if (m.v !== ROOM_FRAME_VERSION) throw new RoomFrameError(`unsupported room protocol version ${String(m.v)}`);
      if (m.type === "room") {
        reset();
        room = {epoch: Number(m.epoch), courseId: typeof m.courseId === "string" ? m.courseId : "",
          lengthM: Number(m.lengthM) || 0, loop: m.loop === true,
          ...(typeof m.eventId === "string" ? {eventId: m.eventId} : {})};
        return "room";
      }
      if (!room || m.epoch !== room.epoch) return "ignored";
      if (m.full === true) roster.clear();
      for (const entry of [...entries(m.add), ...entries(m.update)]) roster.set(entry.i, entry);
      for (const number of Array.isArray(m.remove) ? m.remove : []) roster.delete(number as number);
      // 없으면 직전 값을 둔다.
      if (typeof m.viewers === "number") viewers = m.viewers;
      if (typeof m.spectatorCount === "number") spectatorCount = m.spectatorCount;
      return "roster";
    },
    /** 마지막 프레임의 행. 이름표에 없는 번호는 뺀다. `selectedUid` 는 선택 격차의 기준이다. */
    rows(selectedUid?: string | null): RoomRow[] {
      if (!frame) return [];
      const sensors = new Map(frame.sensors.map(s => [s.number, s]));
      const at = frame.serverTimeMs;
      const known = frame.people.flatMap(person => {
        const entry = roster.get(person.number);
        return entry ? [{entry, person, sensor: sensors.get(person.number) ?? null, capturedAtMs: at - person.ageMs}] : [];
      });
      const ranked = known.filter(r => r.person.rank > 0);
      const leader = ranked.reduce<(typeof ranked)[number] | undefined>(
        (best, r) => !best || r.person.progressM > best.person.progressM ? r : best, undefined);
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
