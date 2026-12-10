import { describe, expect, it } from "vitest";
import { COURSE_DETAIL_FIELDS } from "./courseDetailAsset";
import { courseFromSnapshotData } from "./courseSnapshot";
import {
  applyCourseSportFilter, courseFilterScaleSport, courseSportChoice, courseSportsForChoice, courseSportsFromData, defaultCourseSportFilter,
  isOtherSportCourse,
} from "./courseSports";

describe("코스 종목 태그 읽기·쓰기 (#2230)", () => {
  // 목록은 서버 listPublicCourses 가 sports 를 실어 준다(g1-web CATALOG_FIELDS). 여기서는 상세 필드와 읽기만 본다.
  it("상세가 받는 필드에 sports 가 있고 목록 행의 sports 를 읽는다 — 빠지면 모든 코스가 '둘 다'로 보여 거르기가 조용히 안 된다", () => {
    expect(COURSE_DETAIL_FIELDS).toContain("sports");
    expect(courseFromSnapshotData("c1", { sports: ["bike"] }).sports).toEqual(["bike"]);
  });

  it("서버 정규화와 같게 읽는다 — 허용 값만, 남는 게 없거나 둘 다면 null", () => {
    expect(courseSportsFromData(["run"])).toEqual(["run"]);
    expect(courseSportsFromData(["bike", "swim"])).toEqual(["bike"]);
    expect(courseSportsFromData(["bike", "run"])).toBeNull();
    expect(courseSportsFromData([])).toBeNull();
    expect(courseSportsFromData(["tri"])).toBeNull();
    expect(courseSportsFromData("run")).toBeNull();
    expect(courseSportsFromData(undefined)).toBeNull();
  });

  it("선택 ↔ 저장 값 — '둘 다'는 null", () => {
    expect(courseSportsForChoice("both")).toBeNull();
    expect(courseSportsForChoice("run")).toEqual(["run"]);
    expect(courseSportsForChoice("bike")).toEqual(["bike"]);
    expect(courseSportChoice(null)).toBe("both");
    expect(courseSportChoice(["bike"])).toBe("bike");
  });
});

describe("목록의 종목 거르기", () => {
  const both = { id: "both", sports: null };
  const runOnly = { id: "run", sports: ["run" as const] };
  const bikeOnly = { id: "bike", sports: ["bike" as const] };
  const courses = [both, runOnly, bikeOnly];

  it("처음 선택은 보는 사람의 종목 — 철인3종·수영은 '전체'", () => {
    expect(defaultCourseSportFilter("run")).toBe("run");
    expect(defaultCourseSportFilter("bike")).toBe("bike");
    expect(defaultCourseSportFilter("tri")).toBe("all");
    expect(defaultCourseSportFilter("swim")).toBe("all");
    // 종목을 모르면(비로그인·sport 없음) 자전거 폴백 대신 "전체" — P9.
    expect(defaultCourseSportFilter(null)).toBe("all");
  });

  it("'러닝'은 '자전거만'을, '자전거'는 '러닝만'을 빼고, 둘 다는 늘 남는다", () => {
    expect(applyCourseSportFilter(courses, "run")).toEqual({ courses: [both, runOnly], hiddenCount: 1 });
    expect(applyCourseSportFilter(courses, "bike")).toEqual({ courses: [both, bikeOnly], hiddenCount: 1 });
    expect(isOtherSportCourse(null, "run")).toBe(false);
  });

  it("'전체'는 아무것도 빼지 않는다", () => {
    expect(applyCourseSportFilter(courses, "all")).toEqual({ courses, hiddenCount: 0 });
  });

  it("거리·고도 범위는 고른 종목을 따르고, '전체'면 보는 사람의 종목", () => {
    expect(courseFilterScaleSport("bike", "run")).toBe("bike");
    expect(courseFilterScaleSport("run", "bike")).toBe("run");
    expect(courseFilterScaleSport("all", "run")).toBe("run");
    expect(courseFilterScaleSport("all", "tri")).toBe("tri");
  });
});
