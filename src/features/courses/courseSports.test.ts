import { describe, expect, it } from "vitest";
import { COURSE_DETAIL_FIELDS } from "./courseDetailAsset";
import { COURSE_LIST_FIELDS } from "./courseListRest";
import { courseFromSnapshotData } from "./courseSnapshot";
import {
  applyViewerSport, courseSportChoice, courseSportsForChoice, courseSportsFromData, isOtherSportCourse, viewerHidesOtherSports,
} from "./courseSports";

describe("코스 종목 태그 읽기·쓰기 (#2230)", () => {
  it("목록·상세가 받는 필드에 sports 가 있다 — 빠지면 모든 코스가 '둘 다'로 보여 거르기가 조용히 안 된다", () => {
    expect(COURSE_LIST_FIELDS).toContain("sports");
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

describe("보는 사람 종목으로 거르기", () => {
  const both = { id: "both", sports: null };
  const runOnly = { id: "run", sports: ["run" as const] };
  const bikeOnly = { id: "bike", sports: ["bike" as const] };
  const courses = [both, runOnly, bikeOnly];

  it("러너는 '자전거만', 라이더는 '러닝만'을 숨기고, 둘 다는 누구에게나 보인다", () => {
    expect(applyViewerSport(courses, "run", false)).toEqual({ courses: [both, runOnly], hiddenCount: 1 });
    expect(applyViewerSport(courses, "bike", false)).toEqual({ courses: [both, bikeOnly], hiddenCount: 1 });
    expect(isOtherSportCourse(null, "run")).toBe(false);
  });

  it("철인3종·수영은 아무것도 숨기지 않는다", () => {
    for (const viewer of ["tri", "swim"] as const) {
      expect(applyViewerSport(courses, viewer, false)).toEqual({ courses, hiddenCount: 0 });
      expect(viewerHidesOtherSports(viewer)).toBe(false);
    }
  });

  it("'다른 종목 코스도 보기'를 켜면 모두 보이고 숨긴 수는 0", () => {
    expect(applyViewerSport(courses, "run", true)).toEqual({ courses, hiddenCount: 0 });
  });
});
