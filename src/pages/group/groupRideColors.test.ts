import { describe, expect, it } from "vitest";
import { getPersonSeriesColors } from "../../theme/charts/comparisonSeriesColors";
import { contrastRatio, groupRideRecordColors, MIN_RECORD_CONTRAST } from "./groupRideColors";

const palette = getPersonSeriesColors("light");

describe("group ride record colors", () => {
  it("gives each person a different palette color and shades one person's records within the same hue", () => {
    const colors = groupRideRecordColors([
      { id: "b-1", userId: "kim" }, { id: "a-1", userId: "lee" }, { id: "c-1", userId: "kim" }, { id: "d-1", userId: "park" },
    ], palette);
    expect(colors.get("a-1")).not.toBe(colors.get("b-1"));
    expect(colors.get("b-1")).not.toBe(colors.get("d-1"));
    const second = colors.get("c-1")!;
    expect(second).not.toBe(colors.get("b-1"));
    // 같은 사람은 같은 색 계열: 채널 비율(색상)이 유지되고 명도만 바뀐다(검정 쪽으로 섞음).
    const channels = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
    const [r, g, b] = channels(colors.get("b-1")!), [r2, g2, b2] = channels(second);
    expect(r2!).toBeLessThan(r! + 1); expect(g2!).toBeLessThan(g! + 1); expect(b2!).toBeLessThan(b! + 1);
    expect(r2! + g2! + b2!).toBeLessThan(r! + g! + b!);
  });

  it("stays stable across input order and selection subsets, and cycles only beyond the palette", () => {
    const records = Array.from({ length: palette.length + 1 }, (_, index) => ({ id: `r${String(index).padStart(2, "0")}`, userId: `u${index}` }));
    const forward = groupRideRecordColors(records, palette);
    const reversed = groupRideRecordColors([...records].reverse(), palette);
    expect([...reversed.entries()].sort()).toEqual([...forward.entries()].sort());
    expect(new Set(records.slice(0, palette.length).map(record => forward.get(record.id))).size).toBe(palette.length);
    expect(forward.get(records[palette.length]!.id)).toBe(forward.get(records[0]!.id));
  });

  it("treats records without a user id as separate people", () => {
    const colors = groupRideRecordColors([{ id: "x", userId: " " }, { id: "y", userId: null }], palette);
    expect(colors.get("x")).not.toBe(colors.get("y"));
  });

  it.each([["light", "#FFFFFF"], ["dark", "#1C1C1E"]] as const)("%s 테마에서 한 사람의 기록 5개가 모두 바탕과 3:1 이상 대비되고 서로 다르다", (mode, background) => {
    const records = Array.from({ length: 5 }, (_, index) => ({ id: `r${index}`, userId: "same" }));
    for (const personPalette of [getPersonSeriesColors(mode)]) for (const base of personPalette) {
      const colors = groupRideRecordColors(records, [base], mode);
      const values = records.map(record => colors.get(record.id)!);
      values.forEach(value => expect(contrastRatio(value, background)).toBeGreaterThanOrEqual(MIN_RECORD_CONTRAST));
      expect(new Set(values).size).toBe(5);
    }
  });
});
