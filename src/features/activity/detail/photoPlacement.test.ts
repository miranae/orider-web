import { describe, expect, it } from "vitest";
import { exifTakenAtMs, locatePhotoByTime, normalizePhotoLocation, photoTrackFromStreams } from "./photoPlacement";

const start = 1_796_000_000_000;
const track = photoTrackFromStreams(start, [0, 60, 600], [[37.5, 127.0], [37.51, 127.01], [37.52, 127.02]]);

describe("사진 위치 꼴", () => {
  it("배열과 { lat, lon } 맵을 모두 좌표로 읽는다", () => {
    expect(normalizePhotoLocation([37.5, 127])).toEqual([37.5, 127]);
    expect(normalizePhotoLocation({ lat: 37.5, lon: 127 })).toEqual([37.5, 127]);
  });
  it("깨진 값은 버린다", () => {
    expect(normalizePhotoLocation(null)).toBeNull();
    expect(normalizePhotoLocation({ lat: "37.5", lon: 127 })).toBeNull();
    expect(normalizePhotoLocation({ lat: 91, lon: 127 })).toBeNull();
    expect(normalizePhotoLocation([0, 0])).toBeNull();
    expect(normalizePhotoLocation({ lat: 0, lon: 0 })).toBeNull();
  });
});

describe("찍은 시각으로 사진 자리 찾기", () => {
  it("찍은 시각에 가장 가까운 경로 점을 고른다", () => {
    expect(locatePhotoByTime(start + 70_000, track)).toEqual([37.51, 127.01]);
    expect(locatePhotoByTime(start + 400_000, track)).toEqual([37.52, 127.02]);
  });
  it.each([1, 1000])("절대시각 단위 %i로 기록된 위치를 보존한다", (divisor) => {
    const absoluteTrack = photoTrackFromStreams(start, [(start + 30_000) / divisor, (start + 90_000) / divisor], [[37.5, 127], [37.51, 127.01]]);
    expect(absoluteTrack.map(point => point.timeMs)).toEqual([start + 30_000, start + 90_000]);
    expect(locatePhotoByTime(start + 80_000, absoluteTrack)).toEqual([37.51, 127.01]);
  });
  it("주행 시간대 밖에서 찍은 사진은 자리를 만들지 않는다", () => {
    expect(locatePhotoByTime(start - 121_000, track)).toBeNull();
    expect(locatePhotoByTime(start + 600_000 + 121_000, track)).toBeNull();
    expect(locatePhotoByTime(null, track)).toBeNull();
    expect(locatePhotoByTime(start, [])).toBeNull();
  });
  it("출발 직전과 도착 직후 두 분까지는 주행 중 사진으로 본다", () => {
    expect(locatePhotoByTime(start - 119_000, track)).toEqual([37.5, 127.0]);
    expect(locatePhotoByTime(start + 600_000 + 119_000, track)).toEqual([37.52, 127.02]);
  });
  it("좌표가 빈 표본과 시작 시각이 없는 기록은 경로로 쓰지 않는다", () => {
    expect(photoTrackFromStreams(start, [0, 1, 2], [[37.5, 127], null, [0, 0]])).toHaveLength(1);
    expect(photoTrackFromStreams(undefined, [0], [[37.5, 127]])).toEqual([]);
    expect(photoTrackFromStreams(start, undefined, [[37.5, 127]])).toEqual([]);
  });
});

describe("EXIF 촬영 시각", () => {
  it("사진의 시간대를 먼저 쓰고 없으면 기기 시간대를 쓴다", () => {
    const expected = Date.UTC(2026, 10, 28, 10, 30, 0);
    expect(exifTakenAtMs("2026:11:28 19:30:00", "+09:00")).toBe(expected);
    expect(exifTakenAtMs("2026:11:28 05:30:00", "-05:00")).toBe(expected);
  });
  it("명시 시간대가 없으면 촬영 날짜의 로컬 시각을 적용한다", () => {
    expect(exifTakenAtMs("2026:07:15 12:00:00", null)).toBe(new Date(2026, 6, 15, 12).getTime());
    expect(exifTakenAtMs("2026:12:15 12:00:00", null)).toBe(new Date(2026, 11, 15, 12).getTime());
  });
  it("형식이 다른 값은 버린다", () => {
    expect(exifTakenAtMs(null, null)).toBeNull();
    expect(exifTakenAtMs("2026-11-28 19:30:00", null)).toBeNull();
    expect(exifTakenAtMs("2026:13:28 19:30:00", null)).toBeNull();
  });
});
