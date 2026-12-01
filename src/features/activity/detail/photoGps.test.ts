import { describe, expect, it } from "vitest";
import { extractTakenAtTextFromFile } from "./photoGps";

/** 테스트 환경의 File 은 arrayBuffer 를 주지 않아, 읽기에 쓰는 slice().arrayBuffer() 만 가진 대역을 쓴다. */
const fileOf = (bytes: Uint8Array) => ({ slice: (start: number, end: number) => ({ arrayBuffer: async () => bytes.slice(start, end).buffer }) }) as unknown as File;

/** JPEG + EXIF(APP1) 을 손으로 조립한다: IFD0 → ExifIFD 포인터 → DateTimeOriginal(·OffsetTimeOriginal). */
function jpegWithExif(dateTime: string | null, offsetTime: string | null, littleEndian = true) {
  const tiff = new DataView(new ArrayBuffer(256));
  const s16 = (o: number, v: number) => tiff.setUint16(o, v, littleEndian);
  const s32 = (o: number, v: number) => tiff.setUint32(o, v, littleEndian);
  const text = (o: number, value: string) => { for (let i = 0; i < value.length; i += 1) tiff.setUint8(o + i, value.charCodeAt(i)); };
  s16(0, littleEndian ? 0x4949 : 0x4D4D); s16(2, 42); s32(4, 8);
  s16(8, 1); s16(10, 0x8769); s16(12, 4); s32(14, 1); s32(18, 26); s32(22, 0);           // IFD0: ExifIFD → 26
  const tags = [dateTime ? [0x9003, dateTime] : null, offsetTime ? [0x9011, offsetTime] : null].filter(Boolean) as [number, string][];
  s16(26, tags.length);
  let data = 26 + 2 + tags.length * 12 + 4;
  tags.forEach(([tag, value], index) => {
    const entry = 28 + index * 12;
    s16(entry, tag); s16(entry + 2, 2); s32(entry + 4, value.length + 1); s32(entry + 8, data);
    text(data, value); data += value.length + 1;
  });
  const bytes = new Uint8Array(2 + 2 + 2 + 6 + 256);
  const head = new DataView(bytes.buffer);
  head.setUint16(0, 0xFFD8); head.setUint16(2, 0xFFE1); head.setUint16(4, 2 + 6 + 256);
  head.setUint32(6, 0x45786966); head.setUint16(10, 0);
  bytes.set(new Uint8Array(tiff.buffer), 12);
  return fileOf(bytes);
}

describe("EXIF 촬영 시각 읽기", () => {
  it("촬영 시각과 시간대를 읽는다", async () => {
    expect(await extractTakenAtTextFromFile(jpegWithExif("2026:11:28 19:30:00", "+09:00")))
      .toEqual({ dateTimeOriginal: "2026:11:28 19:30:00", offsetTime: "+09:00" });
    expect(await extractTakenAtTextFromFile(jpegWithExif("2026:11:28 19:30:00", "+09:00", false)))
      .toEqual({ dateTimeOriginal: "2026:11:28 19:30:00", offsetTime: "+09:00" });
  });
  it("시간대가 없으면 시각만 돌려준다", async () => {
    expect(await extractTakenAtTextFromFile(jpegWithExif("2026:11:28 19:30:00", null)))
      .toEqual({ dateTimeOriginal: "2026:11:28 19:30:00", offsetTime: null });
  });
  it("촬영 시각이 없거나 JPEG 가 아니면 null", async () => {
    expect(await extractTakenAtTextFromFile(jpegWithExif(null, "+09:00"))).toBeNull();
    expect(await extractTakenAtTextFromFile(fileOf(new Uint8Array([1, 2, 3, 4])))).toBeNull();
  });
});
