import { haversineMeters } from '../courseEngine/geo';
import type { CoursePoint, Meeting } from './domain';
import { courseStartPlace, courseStartPoint } from './meetingCoursePlan';
import { placeCoordinates } from './placeCoordinates';
import { mt } from './meetingText';

/**
 * 집결 장소를 지도 앱에서 여는 대상. 위치를 아는 곳(「코스 출발 지점에서 모여요」, 예전 모임에 남은 좌표 글자)은 그 자리에 핀을 찍고,
 * 주최자가 직접 적은 곳은 적은 이름으로 검색한다 — 직접 적은 곳은 코스 출발 지점과 다를 수 있다.
 * 이름이 없으면 네이버 지도는 열지 않는다(웹에서 좌표로 여는 공개 형식이 없다).
 */
export type MeetingPlaceTarget = { name?: string; point?: CoursePoint };

/**
 * 「코스 출발 지점에서 모여요」를 골랐는데 출발 지점에 붙은 이름이 없을 때 집결 장소에 넣는 고정 문구(번역 열쇠).
 * 실내 모임의 「앱 실내 라이딩」처럼 주최자 언어로 저장하므로, 저장에 사용한 언어와 관계없이 알아본다.
 * 서버는 집결 장소를 글로만 받아서, 이 문구와 출발 지점 이름으로 「출발 지점 그 자리」를 알아본다.
 */
export const COURSE_START_PLACE = '코스 출발 지점';

// 서버에는 번역된 문자열만 남는다. 이미 저장된 값은 번역을 바꾸더라도 이 목록에 보존한다.
const savedCourseStartPhrases = new Set([
  COURSE_START_PLACE,
  'Course start',
  'コースのスタート地点',
  '路線起點',
  'Início do percurso',
  'Inicio del recorrido',
]);

const isCourseStartPhrase = (place: string) => savedCourseStartPhrases.has(place) || place === mt(COURSE_START_PLACE);

export function missingCourseStartLocation(meeting: Meeting): boolean {
  return meeting.venue !== 'indoor' && isCourseStartPhrase(meeting.place.trim()) && !courseStartPoint(meeting);
}

/** 「코스 출발 지점에서 모여요」를 고르면 집결 장소에 넣는 글 — 출발 지점에 붙은 이름, 없으면 고정 문구. 위치를 모르는 코스는 빈 값. */
export function courseStartPlaceText(meeting: Meeting): string {
  return courseStartPoint(meeting) ? courseStartPlace(meeting) || mt(COURSE_START_PLACE) : '';
}

/** 집결 장소가 코스 출발 지점 그 자리인지 — 출발 지점에 붙은 이름이거나, 이름 없는 출발 지점의 고정 문구다. */
export function placeAtCourseStart(meeting: Meeting): boolean {
  if (meeting.venue === 'indoor' || !courseStartPoint(meeting)) return false;
  const place = meeting.place.trim();
  return !!place && (place === courseStartPlace(meeting) || isCourseStartPhrase(place));
}

// 좌표 글자는 소수점 다섯 자리로 저장했다 — 그만큼(1m 남짓) 어긋난 자리까지 같은 곳으로 본다.
const SAVED_COORDINATE_TOLERANCE_M = 2;

/**
 * 화면에 보이는 집결·합류 장소. 예전 모임에 남은 좌표 글자는 사람이 읽을 수 없어 출발 지점 이름이나 고정 문구로 바꿔 보인다. 저장된 값은 바꾸지 않는다.
 * 집결 장소도 출발 지점도 아닌 합류 지점은 지도 링크가 없어, 좌표를 감추면 위치를 알 길이 없으므로 적은 그대로 둔다.
 */
export function meetingPlaceText(meeting: Meeting, place = meeting.place): string {
  const point = placeCoordinates(place);
  if (!point) return place;
  const start = courseStartPoint(meeting);
  if (start && haversineMeters(start.lat, start.lon, point.lat, point.lon) <= SAVED_COORDINATE_TOLERANCE_M) return courseStartPlaceText(meeting);
  return place.trim() === meeting.place.trim() ? mt('지도에 표시된 장소') : place;
}

export function meetingPlaceTarget(meeting: Meeting): MeetingPlaceTarget | undefined {
  if (meeting.venue === 'indoor') return undefined;
  const place = meeting.place.trim();
  if (!place) return undefined;
  const point = placeCoordinates(place);
  if (point) return { point };
  const start = courseStartPoint(meeting);
  if (!start || !placeAtCourseStart(meeting)) return { name: place };
  return isCourseStartPhrase(place) ? { point: start } : { name: place, point: start };
}

// 지도 링크 경로 한 칸에 넣는 이름 — 쉼표는 카카오 링크에서 이름·위도·경도를 나누고, 빗금은 경로를 나눈다.
const pathText = (text: string) => encodeURIComponent(text.replace(/[,/\\]+/g, ' ').replace(/\s+/g, ' ').trim());

// 사람은 「세빛섬 앞」처럼 쓰지만 지도 앱은 끝에 이런 말이 붙으면 장소를 못 찾는다
// (카카오맵 확인 2026-12-15: 「안중근의사기념관 출입구2 앞」 결과 없음, 「반포한강공원 세빛섬 앞」은 버스 노선만 나옴).
const POSITION_WORD = /(?:앞쪽|뒤쪽|옆쪽|건너편|맞은편|근처|부근|인근|주변|앞|뒤|옆|쪽)(?:에서)?$/;

/**
 * 지도 앱에 넘기는 검색어. 화면에는 적은 그대로 보이고, 검색할 때만 괄호 속 설명과 끝에 붙은 위치 말(앞·근처…)을 뺀다.
 * 빼고 나서 한 글자 이하만 남으면 빼지 않는다.
 */
export function placeSearchText(name: string): string {
  let text = name.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  for (;;) {
    const next = text.replace(POSITION_WORD, '').trim();
    if (next === text || next.length < 2) break;
    text = next;
  }
  return text || name.trim();
}
const degrees = (value: number) => String(Number(value.toFixed(6)));

/** 카카오맵: 위치를 알면 그 자리에 이름 붙은 핀을, 모르면 이름 검색을 연다. */
export function kakaoMapUrl(target: MeetingPlaceTarget, pinName: string): string | undefined {
  if (target.point) {
    return `https://map.kakao.com/link/map/${pathText(target.name ?? pinName)},${degrees(target.point.lat)},${degrees(target.point.lon)}`;
  }
  return target.name ? `https://map.kakao.com/link/search/${pathText(placeSearchText(target.name))}` : undefined;
}

/** 네이버 지도: 웹에서 좌표로 핀을 여는 공개 형식이 없어 이름으로 검색한다. 이름 없이 좌표만 있는 곳은 열지 않는다. */
export function naverMapUrl(target: MeetingPlaceTarget): string | undefined {
  return target.name ? `https://map.naver.com/p/search/${pathText(placeSearchText(target.name))}` : undefined;
}
