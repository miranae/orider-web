import type { MeetingVenue } from "./domain";

/** 새 모임을 열 때 미리 골라 둘, 이 회원이 마지막으로 누른 선택. 회원마다 따로 둔다. */
export type MeetingChoices = {
  venue?: MeetingVenue;
  courseMode?: "saved-course" | "gpx" | "segments";
  kindId?: string;
};
const key = (uid: string) => `orider.club-preparation.choices.v1.${encodeURIComponent(uid)}`;

export function readMeetingChoices(uid?: string): MeetingChoices {
  if (!uid) return {};
  try {
    const data = JSON.parse(localStorage.getItem(key(uid)) ?? "{}") as Record<string, unknown> | null;
    const choices: MeetingChoices = {};
    if (data?.venue === "indoor" || data?.venue === "outdoor") choices.venue = data.venue;
    if (data?.courseMode === "saved-course" || data?.courseMode === "gpx" || data?.courseMode === "segments")
      choices.courseMode = data.courseMode;
    if (typeof data?.kindId === "string") choices.kindId = data.kindId;
    return choices;
  } catch {
    return {};
  }
}

/** 편의 기능이라 저장소를 쓸 수 없어도 작성은 막지 않는다(초안 저장 실패는 작성 화면이 따로 알린다). */
export function rememberMeetingChoice(uid: string | undefined, choice: MeetingChoices): void {
  if (!uid) return;
  try {
    localStorage.setItem(key(uid), JSON.stringify({ ...readMeetingChoices(uid), ...choice }));
  } catch {
    // 위 설명 참고.
  }
}
