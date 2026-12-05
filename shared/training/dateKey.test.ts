import { describe, expect, it } from "vitest";
import {
  addFitnessDateKeyDays,
  fitnessDateKey,
  fitnessDateKeyEarliestMs,
  fitnessDateKeyFor,
  fitnessDateKeyTimezoneAt,
  fitnessLocalDateKey,
  fitnessTodayKey,
  normalizeFitnessDateKeyBasis,
  UTC_FITNESS_DATE_KEY_BASIS,
} from "./dateKey";
import { validFitnessLoadSnapshotProof } from "./fitnessLoadLifecycle";

// UTC→KST 전환: 새 시간대의 다음 자정 2026-10-11 00:00 KST = 2026-10-10T15:00Z
const CUT = Date.parse("2026-10-10T15:00:00.000Z");
const KST_BASIS = { segments: [{ fromMs: null, tz: "UTC" }, { fromMs: CUT, tz: "Asia/Seoul" }] };

describe("fitnessDateKeyFor", () => {
  it("basis 가 없거나 깨졌으면 기존 UTC 날짜와 같다", () => {
    for (const ms of [0, Date.parse("2026-10-17T16:00:00.000Z"), Date.parse("2026-03-08T06:59:59.999Z")]) {
      const utc = new Date(ms).toISOString().slice(0, 10);
      expect(fitnessDateKeyFor(ms)).toBe(utc);
      expect(fitnessDateKeyFor(ms, undefined)).toBe(utc);
      expect(fitnessDateKeyFor(ms, null)).toBe(utc);
      expect(fitnessDateKeyFor(ms, { segments: [] })).toBe(utc);
      expect(fitnessDateKeyFor(ms, { segments: [{ fromMs: null, tz: "Not/AZone" }] })).toBe(utc);
      expect(fitnessDateKeyFor(ms, { segments: [{ fromMs: 10, tz: "UTC" }, { fromMs: 5, tz: "Asia/Seoul" }] })).toBe(utc);
    }
    expect(normalizeFitnessDateKeyBasis(undefined)).toBe(UTC_FITNESS_DATE_KEY_BASIS);
  });

  it("전환 경계 직전은 UTC, 직후는 KST 키 — 15시간짜리 하루 뒤 날짜가 이어진다", () => {
    expect(fitnessDateKeyFor(CUT - 1, KST_BASIS)).toBe("2026-10-10");
    expect(fitnessDateKeyFor(CUT, KST_BASIS)).toBe("2026-10-11");
    // 전환일 2026-10-10 은 UTC 00:00 ~ 15:00 (15시간)
    expect(fitnessDateKeyFor(Date.parse("2026-10-10T00:00:00.000Z"), KST_BASIS)).toBe("2026-10-10");
    expect(fitnessDateKeyFor(Date.parse("2026-10-09T23:59:59.999Z"), KST_BASIS)).toBe("2026-10-09");
    expect(fitnessDateKeyTimezoneAt(CUT - 1, KST_BASIS)).toBe("UTC");
    expect(fitnessDateKeyTimezoneAt(CUT, KST_BASIS)).toBe("Asia/Seoul");
  });

  it("KST 01:00(UTC 전날 16:00) 의 오늘 키는 KST 날짜", () => {
    const now = Date.parse("2026-10-17T16:00:00.000Z");
    expect(fitnessTodayKey(now, KST_BASIS)).toBe("2026-10-18");
    expect(fitnessTodayKey(now)).toBe("2026-10-17");
  });

  it("America/New_York DST 시작·종료일(23·25시간) 경계", () => {
    const ny = { segments: [{ fromMs: null, tz: "America/New_York" }] };
    // 2026-03-08: 00:00 EST = 05:00Z, 다음 자정 00:00 EDT = 2026-03-09T04:00Z (23시간)
    expect(fitnessDateKeyFor(Date.parse("2026-03-08T04:59:59.999Z"), ny)).toBe("2026-03-07");
    expect(fitnessDateKeyFor(Date.parse("2026-03-08T05:00:00.000Z"), ny)).toBe("2026-03-08");
    expect(fitnessDateKeyFor(Date.parse("2026-03-09T03:59:59.999Z"), ny)).toBe("2026-03-08");
    expect(fitnessDateKeyFor(Date.parse("2026-03-09T04:00:00.000Z"), ny)).toBe("2026-03-09");
    // 2026-11-01: 00:00 EDT = 04:00Z, 다음 자정 00:00 EST = 2026-11-02T05:00Z (25시간)
    expect(fitnessDateKeyFor(Date.parse("2026-11-01T03:59:59.999Z"), ny)).toBe("2026-10-31");
    expect(fitnessDateKeyFor(Date.parse("2026-11-01T04:00:00.000Z"), ny)).toBe("2026-11-01");
    expect(fitnessDateKeyFor(Date.parse("2026-11-02T04:59:59.999Z"), ny)).toBe("2026-11-01");
    expect(fitnessDateKeyFor(Date.parse("2026-11-02T05:00:00.000Z"), ny)).toBe("2026-11-02");
  });

  it("첫 구간보다 이른 순간은 첫 구간 시간대", () => {
    const pruned = { segments: [{ fromMs: CUT, tz: "Asia/Seoul" }] };
    // 2026-10-09T20:00Z = KST 2026-10-10 05:00 (UTC 로는 10-09)
    expect(fitnessDateKeyFor(Date.parse("2026-10-09T20:00:00.000Z"), pruned)).toBe("2026-10-10");
  });

  it("달력 산술은 날짜 문자열 기준", () => {
    expect(addFitnessDateKeyDays("2026-03-09", -1)).toBe("2026-03-08");
    expect(addFitnessDateKeyDays("2026-11-01", 1)).toBe("2026-11-02");
    expect(addFitnessDateKeyDays("2026-10-18", -13)).toBe("2026-10-05");
  });
});

describe("validFitnessLoadSnapshotProof dateKeyBasis", () => {
  const proof = (asOf: number, coverageEndDate: string, dateKeyBasis?: unknown) => ({
    inputRevision: 1,
    inputDigest: "a".repeat(64),
    asOf,
    inputReadTime: { seconds: Math.floor(asOf / 1000), nanoseconds: (asOf % 1000) * 1_000_000 },
    coverageStartDate: coverageEndDate,
    coverageEndDate,
    points: [{ date: coverageEndDate, dailyLoad: 0, status: "final", quality: "zero" }],
    ...(dateKeyBasis === undefined ? {} : { dateKeyBasis }),
  });
  const asOf = Date.parse("2026-10-17T16:00:00.000Z");

  it("basis 없음 — 기존처럼 UTC(asOf) 와 일치해야 한다", () => {
    expect(validFitnessLoadSnapshotProof(proof(asOf, "2026-10-17"))).toBe(true);
    expect(validFitnessLoadSnapshotProof(proof(asOf, "2026-10-18"))).toBe(false);
  });

  it("KST basis — coverageEndDate 는 KST(asOf)", () => {
    expect(validFitnessLoadSnapshotProof(proof(asOf, "2026-10-18", KST_BASIS))).toBe(true);
    expect(validFitnessLoadSnapshotProof(proof(asOf, "2026-10-17", KST_BASIS))).toBe(false);
  });
});

describe("fitnessDateKey (#539 클라/서버 단일 규약)", () => {
  it("UTC YYYY-MM-DD — 서버 정본 utcKey 와 동일", () => {
    const ms = Date.UTC(2026, 5, 21, 5, 30); // 2026-06-21 05:30 UTC
    expect(fitnessDateKey(ms)).toBe("2026-06-21");
    // 서버 정본 규약(new Date(ms).toISOString().slice(0,10)) 과 글자 단위 일치
    expect(fitnessDateKey(ms)).toBe(new Date(ms).toISOString().slice(0, 10));
  });

  it("UTC 자정 직전/직후 경계", () => {
    expect(fitnessDateKey(Date.UTC(2026, 5, 21, 23, 59))).toBe("2026-06-21");
    expect(fitnessDateKey(Date.UTC(2026, 5, 22, 0, 0))).toBe("2026-06-22");
  });

  it("KST 이른 아침(=전날 UTC)도 정본과 동일하게 전날 버킷", () => {
    // 2026-06-21 06:00 KST = 2026-06-20 21:00 UTC → UTC 규약상 06-20
    const kstEarlyMorning = Date.UTC(2026, 5, 20, 21, 0);
    expect(fitnessDateKey(kstEarlyMorning)).toBe("2026-06-20");
  });
});

describe("dateKeyBasis — 사용자 시간대 날짜키 구간 (#3252)", () => {
  // 2026-10-18 15:00Z = 2026-10-19 00:00 KST 에 KST 구간 시작
  const cut = Date.UTC(2026, 9, 18, 15, 0);
  const basis = { segments: [{ fromMs: null, tz: "UTC" }, { fromMs: cut, tz: "Asia/Seoul" }] };

  it("필드 없음·형식 깨짐은 UTC 로 본다", () => {
    const ms = Date.UTC(2026, 9, 18, 20, 0);
    expect(fitnessDateKeyFor(ms, undefined)).toBe("2026-10-18");
    expect(normalizeFitnessDateKeyBasis(undefined)).toEqual(UTC_FITNESS_DATE_KEY_BASIS);
    for (const broken of [{}, { segments: [] }, { segments: [{ fromMs: null, tz: "Not/AZone" }] },
      { segments: [{ fromMs: null, tz: "UTC" }, { fromMs: null, tz: "Asia/Seoul" }] },
      { segments: [{ fromMs: null, tz: "UTC" }, { fromMs: 5, tz: "Asia/Seoul" }, { fromMs: 5, tz: "UTC" }] }]) {
      expect(normalizeFitnessDateKeyBasis(broken)).toEqual(UTC_FITNESS_DATE_KEY_BASIS);
    }
  });

  it("첫 구간 fromMs 가 숫자여도 그보다 이른 순간은 첫 구간 시간대로 본다(웹 규칙과 같다)", () => {
    const pruned = { segments: [{ fromMs: cut, tz: "Asia/Seoul" }] };
    expect(normalizeFitnessDateKeyBasis(pruned)).toEqual({ segments: [{ fromMs: null, tz: "Asia/Seoul" }] });
    expect(fitnessDateKeyFor(cut - 3_600_000, pruned)).toBe("2026-10-18"); // 14:00Z = KST 23:00
  });

  it("전환 직전(UTC 14:59)은 UTC 키, 직후(15:00)는 KST 키 — 15시간짜리 하루 뒤 날짜가 이어진다", () => {
    expect(fitnessDateKeyFor(cut - 60_000, basis)).toBe("2026-10-18");
    expect(fitnessDateKeyFor(cut, basis)).toBe("2026-10-19");
    expect(fitnessDateKeyFor(Date.UTC(2026, 9, 18, 0, 0), basis)).toBe("2026-10-18");
    // 전환 뒤 KST 01:00 의 오늘 키는 KST 날짜
    expect(fitnessTodayKey(Date.UTC(2026, 9, 19, 16, 0), basis)).toBe("2026-10-20");
  });

  it("DST — America/New_York 의 23·25시간 날", () => {
    const ny = { segments: [{ fromMs: null, tz: "America/New_York" }] };
    // 2026-03-08 02:00 EST → 03:00 EDT. 그날 00:00 EST = 05:00Z, 다음날 00:00 EDT = 04:00Z(+1일)
    expect(fitnessDateKeyFor(Date.UTC(2026, 2, 8, 4, 59), ny)).toBe("2026-03-07");
    expect(fitnessDateKeyFor(Date.UTC(2026, 2, 8, 5, 0), ny)).toBe("2026-03-08");
    expect(fitnessDateKeyFor(Date.UTC(2026, 2, 9, 3, 59), ny)).toBe("2026-03-08");
    expect(fitnessDateKeyFor(Date.UTC(2026, 2, 9, 4, 0), ny)).toBe("2026-03-09");
    // 2026-11-01 02:00 EDT → 01:00 EST. 그날 00:00 EDT = 04:00Z, 다음날 00:00 EST = 05:00Z(+1일)
    expect(fitnessDateKeyFor(Date.UTC(2026, 10, 2, 4, 59), ny)).toBe("2026-11-01");
    expect(fitnessDateKeyFor(Date.UTC(2026, 10, 2, 5, 0), ny)).toBe("2026-11-02");
  });

  it("달력 산술과 조회 하한", () => {
    expect(addFitnessDateKeyDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addFitnessDateKeyDays("2026-12-31", 1)).toBe("2027-01-01");
    // 어떤 시간대(UTC+14 까지)의 현지 날짜도 이 하한보다 일찍 시작하지 않는다
    const lower = fitnessDateKeyEarliestMs("2026-10-18");
    expect(fitnessLocalDateKey(lower, "Pacific/Kiritimati")).toBe("2026-10-18");
    expect(fitnessLocalDateKey(lower - 1, "Pacific/Kiritimati")).toBe("2026-10-17");
  });
});
