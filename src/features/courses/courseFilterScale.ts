import type { Discipline } from "../../utils/disciplineFilter";

export type RunDistancePresetId = "5k" | "10k" | "half" | "full";

export interface RunDistancePreset {
  id: RunDistancePresetId;
  minKm: number;
  maxKm: number;
}

/**
 * 코스 탐색 필터의 입력 범위. 코스는 종목 공용이라(코스 추천 종목 결정 D5-18) 코스 값은 그대로 두고,
 * 보는 사람의 종목에 맞춰 슬라이더 범위·단위와 빠른 선택만 바꾼다(#2201).
 * 슬라이더 끝 값은 "상한 없음"이다.
 */
export interface CourseFilterScale {
  id: "bike" | "run";
  distanceMaxKm: number;
  distanceStepKm: number;
  elevationMaxM: number;
  elevationStepM: number;
  distancePresets: readonly RunDistancePreset[];
}

const BIKE_SCALE: CourseFilterScale = {
  id: "bike",
  distanceMaxKm: 200,
  distanceStepKm: 5,
  elevationMaxM: 3000,
  elevationStepM: 100,
  distancePresets: [],
};

/** 공식 거리(5 · 10 · 21.0975 · 42.195km)를 감싸는 범위. 실제 코스는 대회 거리와 딱 맞지 않는다. */
const RUN_SCALE: CourseFilterScale = {
  id: "run",
  distanceMaxKm: 50,
  distanceStepKm: 1,
  elevationMaxM: 1000,
  elevationStepM: 50,
  distancePresets: [
    { id: "5k", minKm: 4, maxKm: 6 },
    { id: "10k", minKm: 8, maxKm: 12 },
    { id: "half", minKm: 19, maxKm: 23 },
    { id: "full", minKm: 40, maxKm: 44 },
  ],
};

/** 러닝만 러닝 범위를 쓴다. 철인3종·수영은 지금처럼 자전거 범위다. */
export function courseFilterScale(sport: Discipline): CourseFilterScale {
  return sport === "run" ? RUN_SCALE : BIKE_SCALE;
}
