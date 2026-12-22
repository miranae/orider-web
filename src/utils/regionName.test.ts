import { describe, expect, it } from "vitest";
import { formatSegmentRegion, localizeRegionName } from "./regionName";

describe("regionName", () => {
  it("localizes known segment regions for Korean screens", () => {
    expect(localizeRegionName("Seoul", "ko")).toBe("서울");
    expect(localizeRegionName("North Chungcheong", "ko-KR")).toBe("충청북도");
    expect(formatSegmentRegion("Danyang-gun", "Chungcheongbuk-do", "ko")).toBe("단양군 · 충청북도");
  });

  it.each([
    [undefined, "South Jeolla", "전라남도"],
    [undefined, "Jeollanam-do", "전라남도"],
    ["Gwangui-myeon", "South Jeolla", "전라남도"],
    ["Gwangui-myeon", "충청북도", "충청북도"],
    ["Gwangju", "Gyeonggi-do", "광주시 · 경기도"],
    ["Buk-gu", "Gwangju", "광주"],
    ["Seoul", "Seoul", "서울"],
    ["Boulder", "Colorado", "Boulder · Colorado"],
    ["Gwangui-myeon", undefined, "Gwangui-myeon"],
    [undefined, undefined, ""],
  ])("formats %s / %s as %s on Korean screens", (city, state, expected) => {
    expect(formatSegmentRegion(city, state, "ko")).toBe(expected);
  });

  it("keeps source names for non-Korean screens", () => {
    expect(formatSegmentRegion("Danyang-gun", "Chungcheongbuk-do", "en")).toBe("Danyang-gun, Chungcheongbuk-do");
  });
});
