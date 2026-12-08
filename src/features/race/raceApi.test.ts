import { describe, expect, it } from "vitest";
import { filterRaces, formatRaceDate, formatRaceDistance, parseRaceItem, sortRacesByDate, type RaceItem } from "./raceApi";

const base = {
  id: "r1", name: "예시 하프 마라톤", sports: ["run"], startDate: "2027-04-11", endDate: null,
  regions: ["경기도", "안산시"], venue: null, distances: [{ label: "하프", distanceKm: 21.0975 }],
  registrationOpenDate: null, registrationCloseDate: null, registrationOpenTime: null, registrationCloseTime: null,
  officialUrl: "https://example.com/race", lastVerifiedAt: 1, status: "open",
};

describe("parseRaceItem", () => {
  it("필수 칸이 없거나 모르는 상태면 버린다", () => {
    expect(parseRaceItem(base)?.id).toBe("r1");
    expect(parseRaceItem({ ...base, officialUrl: undefined })).toBeNull();
    expect(parseRaceItem({ ...base, status: "maybe" })).toBeNull();
    expect(parseRaceItem(null)).toBeNull();
  });

  it("모양이 어긋난 칸은 버리고 나머지는 지킨다", () => {
    const item = parseRaceItem({ ...base, sports: ["run", "swim"], regions: ["경기도", 3], distances: [{ label: "10K", distanceKm: "10" }, { distanceKm: 5 }] });
    expect(item?.sports).toEqual(["run"]);
    expect(item?.regions).toEqual(["경기도"]);
    expect(item?.distances).toEqual([{ label: "10K", distanceKm: null }]);
  });
});

describe("목록 거르기·정렬", () => {
  const races = [
    { ...base, id: "a", startDate: "2027-05-01", status: "closing_soon", regions: ["강원특별자치도"] },
    { ...base, id: "b", startDate: "2027-04-11", status: "open" },
    { ...base, id: "c", startDate: "2027-04-11", name: "가 대회", status: "upcoming" },
  ] as RaceItem[];

  it("상태와 시·도로 거른다", () => {
    expect(filterRaces(races, "ALL", "ALL").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(filterRaces(races, "closing_soon", "ALL").map((r) => r.id)).toEqual(["a"]);
    expect(filterRaces(races, "ALL", "경기도").map((r) => r.id)).toEqual(["b", "c"]);
  });

  it("대회일 순, 같은 날은 이름 순", () => {
    expect(sortRacesByDate(races).map((r) => r.id)).toEqual(["c", "b", "a"]);
  });
});

describe("표시", () => {
  it("거리는 소수 한 자리까지", () => {
    expect(formatRaceDistance(21.0975)).toBe("21.1");
    expect(formatRaceDistance(42.195)).toBe("42.2");
    expect(formatRaceDistance(10)).toBe("10");
  });

  it("KST 날짜 문자열은 시간대와 무관하게 같은 날로 보인다", () => {
    expect(formatRaceDate("2027-04-11", "en-US", { year: "numeric", month: "2-digit", day: "2-digit" })).toBe("04/11/2027");
  });
});
