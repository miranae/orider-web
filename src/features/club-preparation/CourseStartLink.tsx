import { ExternalLink, Flag } from "lucide-react";
import { buttonClass } from "../../theme/components/Button";
import { ICON_SIZE } from "../../theme/tokens/icon";
import type { Meeting } from "./domain";
import { courseStartPlace, courseStartPoint } from "./meetingCoursePlan";
import { COURSE_START_PLACE, kakaoMapUrl } from "./meetingPlaceMap";
import { mt } from "./meetingText";

/**
 * 코스가 시작하는 자리. 집결 장소 칸이 아니라 코스 칸에 둔다 — 집결 장소 아래 지도 버튼(모이는 곳을 찾는 버튼)과
 * 섞이면 어느 버튼이 무엇을 여는지 헷갈린다(2026-12-15 모임 만들기 점검). 위치를 아는 실외 코스에서만 보인다.
 */
export default function CourseStartLink({ meeting }: { meeting: Meeting }) {
  const start = courseStartPoint(meeting);
  if (!start) return null;
  const name = courseStartPlace(meeting);
  return (
    <p className="cp-course-start">
      <Flag size={ICON_SIZE.sm} aria-hidden="true" />
      <span>
        {mt("출발 지점")}
        {name && <> · <strong>{name}</strong></>}
      </span>
      <a
        className={buttonClass({ variant: "secondary", size: "sm" })}
        href={kakaoMapUrl({ name: name || undefined, point: start }, mt(COURSE_START_PLACE))}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${mt("출발 지점")} ${mt("카카오맵에서 보기")}`}
      >
        {mt("카카오맵에서 보기")}
        <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
      </a>
    </p>
  );
}
