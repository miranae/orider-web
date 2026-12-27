/** 월드 방 프레임(버전 2) 시험 메시지. 배치는 사람 16B(실외 30B)·센서 10B 행이다. */
export interface TestPerson {
  number: number; status?: number; positionM?: number; progressM?: number; rank?: number; speedMps?: number; ageMs?: number;
  lat?: number; lon?: number; headingDeg?: number; distanceM?: number;
}
export interface TestSensor { number: number; powerW?: number; heartRate?: number; ageMs?: number }

export function roomFrame({ epoch = 1, seq = 1, serverTimeMs = Date.now(), outdoor = false, people = [] as TestPerson[],
  sensors = [] as TestSensor[] } = {}): ArrayBuffer {
  const personSize = outdoor ? 30 : 16;
  const buffer = new ArrayBuffer(16 + 8 + people.length * personSize + 8 + sensors.length * 10);
  const view = new DataView(buffer);
  const u24 = (at: number, value: number) => { view.setUint16(at, value & 0xffff, true); view.setUint8(at + 2, value >>> 16); };
  view.setUint8(0, 2);
  view.setUint8(1, 2);
  view.setUint32(2, epoch, true);
  view.setUint32(6, seq, true);
  u24(10, serverTimeMs % 0x100_0000);
  u24(13, Math.floor(serverTimeMs / 0x100_0000));
  let at = 16;
  view.setUint8(at, outdoor ? 2 : 1);
  view.setUint16(at + 2, people.length, true);
  at += 8;
  for (const p of people) {
    view.setUint16(at, p.number, true);
    view.setUint8(at + 2, 1 | (p.status ?? 0) << 1 | 16);
    u24(at + 3, Math.round((p.positionM ?? 0) * 10));
    view.setUint16(at + 7, Math.round((p.speedMps ?? 0) * 100), true);
    view.setUint16(at + 9, p.ageMs ?? 0, true);
    u24(at + 11, Math.round((p.progressM ?? 0) * 10));
    view.setUint16(at + 14, p.rank ?? 0, true);
    if (outdoor) {
      view.setInt32(at + 16, Math.round((p.lat ?? 0) * 1e7), true);
      view.setInt32(at + 20, Math.round((p.lon ?? 0) * 1e7), true);
      view.setUint8(at + 24, Math.round((p.headingDeg ?? 0) * 256 / 360) % 256);
      u24(at + 25, p.distanceM ?? 0);
    }
    at += personSize;
  }
  view.setUint8(at, 3);
  view.setUint16(at + 2, sensors.length, true);
  at += 8;
  for (const s of sensors) {
    view.setUint16(at, s.number, true);
    view.setUint16(at + 2, s.powerW ?? 0xffff, true);
    view.setUint8(at + 6, 0xff);
    view.setUint8(at + 7, s.heartRate ?? 0);
    view.setUint8(at + 9, (s.ageMs ?? 0) / 20);
    at += 10;
  }
  return buffer;
}

export const roomMessage = (eventId: string, epoch = 1) => ({ type: "room", v: 2, epoch, eventId, courseId: "course",
  lengthM: 10_000, loop: false, frameIntervalMs: 300, botIntervalMs: 1000, botKeyframeIntervalMs: 10_000, self: null });
export const rosterMessage = (add: { i: number; kind?: string; uid?: string; bib?: number }[], epoch = 1) => ({
  type: "roster", v: 2, epoch, full: true, add: add.map((entry) => ({ kind: "virtual", ...entry })), update: [], remove: [], viewers: 1 });
