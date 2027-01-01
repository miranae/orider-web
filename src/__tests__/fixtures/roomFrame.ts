/** 월드 방 메시지(프로토콜 버퍼) 시험 자료. 웹에는 해석 코드만 있어 필드 번호대로 직접 쓴다. */
import { BinaryWriter } from "@bufbuild/protobuf/wire";
import samples from "./roomSamples.json";

export interface TestPerson {
  number: number;
  /** 1 주행, 2 정지, 3 SOS, 4 코스 이탈, 5 신호 끊김 */
  status?: number;
  /** 코스 위치. `outdoor` 와 둘 중 하나만 쓴다. */
  positionM?: number;
  outdoor?: { lat: number; lon: number; headingDeg?: number; distanceM?: number };
  progressM?: number; rank?: number; speedMps?: number; ageMs?: number;
  sensor?: { powerW?: number; heartRate?: number; ageMs?: number };
}
export interface TestRosterEntry { number: number; kind?: number; uid?: string; ref?: string; bib?: number }

const uint = (writer: BinaryWriter, field: number, value: number | undefined) =>
  value === undefined ? writer : writer.uint32(field << 3).uint32(Math.round(value));
const text = (writer: BinaryWriter, field: number, value: string | undefined) =>
  value === undefined ? writer : writer.uint32(field << 3 | 2).string(value);
const nested = (writer: BinaryWriter, field: number, write: (writer: BinaryWriter) => void) => {
  writer.uint32(field << 3 | 2).fork();
  write(writer);
  return writer.join();
};
/** body: 2 room, 3 roster, 4 frame */
function message(body: number, write: (writer: BinaryWriter) => void): ArrayBuffer {
  return nested(uint(new BinaryWriter(), 1, 1), body, write).finish().slice().buffer as ArrayBuffer;
}

export const roomFrame = ({ epoch = 1, seq = 1, serverTimeMs = Date.now(), people = [] as TestPerson[] } = {}) => message(4, (frame) => {
  uint(uint(frame, 1, epoch), 2, seq).uint32(3 << 3).uint64(serverTimeMs);
  nested(frame, 4, (rows) => {
    for (const p of people) nested(rows, 1, (row) => {
      uint(uint(row, 1, p.number), 2, p.status ?? 1);
      uint(row, 5, p.positionM === undefined ? undefined : p.positionM * 10);
      const { outdoor, sensor } = p;
      if (outdoor) nested(row, 6, (place) => {
        place.uint32(1 << 3 | 5).sfixed32(Math.round(outdoor.lat * 1e7)).uint32(2 << 3 | 5).sfixed32(Math.round(outdoor.lon * 1e7));
        uint(uint(place, 3, outdoor.headingDeg), 4, outdoor.distanceM);
      });
      uint(uint(uint(row, 8, (p.speedMps ?? 0) * 100), 9, p.ageMs), 10, (p.progressM ?? 0) * 10);
      if (sensor) nested(row, 11, (s) => { uint(uint(uint(s, 1, sensor.powerW), 5, sensor.heartRate), 8, sensor.ageMs); });
      uint(row, 15, p.rank);
    });
  });
});
export const roomMessage = (eventId: string, epoch = 1, spectatorDiagnostics = false, courseId = "course") => message(2, (room) => {
  text(uint(room, 1, epoch), 2, courseId).uint32(3 << 3 | 1).double(10_000);
  text(room, 10, eventId);
  uint(room, 13, spectatorDiagnostics ? 1 : undefined);
});
export const rosterMessage = (add: TestRosterEntry[], epoch = 1) => message(3, (roster) => {
  uint(uint(roster, 1, epoch), 2, 1);
  for (const { number, kind = 1, uid, ref, bib } of add) nested(roster, 3, (entry) => { uint(text(text(uint(uint(entry, 1, number), 2, kind), 3, uid), 4, ref), 5, bib); });
  uint(roster, 6, 1);
});

/** 월드 서버·앱과 함께 쓰는 시험 바이트의 사본 */
export const roomSample = (name: keyof typeof samples) =>
  Uint8Array.from(samples[name].match(/../g) ?? [], (byte) => parseInt(byte, 16)).buffer as ArrayBuffer;
