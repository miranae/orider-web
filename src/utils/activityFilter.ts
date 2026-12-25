/**
 * 활동 목록 표시 필터 — 측정 오류·우발 기록으로 보이는 trivial 활동 숨김.
 *
 * 모바일 프로필 점검에서 발견: 거리 0.1km / 시간 1초 등 우발 기록이 카드로 그대로 노출됨
 * (사용자가 의도하지 않은 측정 또는 앱이 잠깐 켜진 흔적). 보수적 임계로 명백한 cruft 만 컷.
 *
 * 임계는 `activitySanity` 를 따른다: 1분 미만, 자전거·러닝·수영은 100m 미만도 숨긴다.
 *
 * 향후 UI 토글로 ON/OFF 노출 가능 (localStorage 설정 키). 지금은 항상 필터.
 */
import type { Activity } from "@shared/types";
import { isMicroRecord } from "./activitySanity";

export function isTrivialActivity(a: Activity): boolean {
  return isMicroRecord(a);
}

export function filterOutTrivial<T extends Activity>(activities: T[]): T[] {
  return activities.filter((a) => !isTrivialActivity(a));
}
