import { describe, expect, it } from 'vitest';
import { createSeed, type Meeting } from './domain';
import { COURSE_START_PLACE, courseStartPlaceText, kakaoMapUrl, meetingPlaceTarget, meetingPlaceText, missingCourseStartLocation, naverMapUrl, placeAtCourseStart, placeSearchText } from './meetingPlaceMap';

const PIN = '모임 집결 장소';
const withCourse: Meeting = {
  ...createSeed().meetings[2]!,
  venue: 'outdoor',
  courseSource: { kind: 'gpx', name: '한 바퀴' },
  courseTrack: { fileName: 'ride.gpx', distanceKm: 1, points: [{ lat: 37.5117, lon: 126.9946 }, { lat: 37.512, lon: 126.995 }] },
};
const namedStart: Meeting = { ...withCourse, courseCheckpoints: [{ name: '반포 세빛섬', source: 'gpx', distanceKm: 0, lat: 37.5117, lon: 126.9946 }] };
const path = (text: string) => encodeURIComponent(text);

describe('집결 장소 지도 링크', () => {
  it('코스 출발점 이름이면 카카오맵은 그 자리에 핀을 찍고 네이버 지도는 이름으로 찾는다', () => {
    const target = meetingPlaceTarget({ ...namedStart, place: '반포 세빛섬' })!;
    expect(kakaoMapUrl(target, PIN)).toBe(`https://map.kakao.com/link/map/${path('반포 세빛섬')},37.5117,126.9946`);
    expect(naverMapUrl(target)).toBe(`https://map.naver.com/p/search/${path('반포 세빛섬')}`);
  });

  it('이름 없는 출발 지점의 고정 문구 「코스 출발 지점」은 카카오맵 핀으로만 연다', () => {
    expect(courseStartPlaceText(withCourse)).toBe('코스 출발 지점');
    expect(courseStartPlaceText(namedStart)).toBe('반포 세빛섬');
    const target = meetingPlaceTarget({ ...withCourse, place: '코스 출발 지점' })!;
    expect(kakaoMapUrl(target, PIN)).toBe(`https://map.kakao.com/link/map/${path(PIN)},37.5117,126.9946`);
    expect(naverMapUrl(target)).toBeUndefined();
    expect(placeAtCourseStart({ ...namedStart, place: '반포 세빛섬' })).toBe(true);
    expect(placeAtCourseStart({ ...namedStart, place: '사당역 4번 출구' })).toBe(false);
    // 위치를 모르는 코스에서는 출발 지점 그 자리로 볼 수 없다.
    expect(placeAtCourseStart({ ...withCourse, courseTrack: undefined, place: '코스 출발 지점' })).toBe(false);
  });

  it('주최자가 직접 적은 곳은 코스 출발점과 다를 수 있어 적은 이름으로 찾는다', () => {
    const target = meetingPlaceTarget({ ...namedStart, place: '사당역 4번 출구' })!;
    expect(kakaoMapUrl(target, PIN)).toBe(`https://map.kakao.com/link/search/${path('사당역 4번 출구')}`);
    expect(naverMapUrl(target)).toBe(`https://map.naver.com/p/search/${path('사당역 4번 출구')}`);
  });

  const meetingTranslations = import.meta.glob<Record<string, string>>('../../i18n/resources/*/clubMeeting.json', {
    eager: true,
    import: 'default',
  });
  it.each(Object.values(meetingTranslations).map(messages => messages[COURSE_START_PLACE]))(
    '다른 작성 언어로 저장된 출발점 “%s”도 같은 좌표에서 연다',
    (place) => {
      expect(meetingPlaceTarget({ ...withCourse, place })).toEqual({ point: { lat: 37.5117, lon: 126.9946 } });
      expect(missingCourseStartLocation({ ...withCourse, place })).toBe(false);
      expect(missingCourseStartLocation({ ...withCourse, place: ` ${place} `, courseTrack: undefined })).toBe(true);
    },
  );

  it('예전 모임에 남은 좌표 글자는 카카오맵 핀으로만 연다', () => {
    const target = meetingPlaceTarget({ ...withCourse, place: '37.51170, 126.99460' })!;
    expect(kakaoMapUrl(target, PIN)).toBe(`https://map.kakao.com/link/map/${path(PIN)},37.5117,126.9946`);
    expect(naverMapUrl(target)).toBeUndefined();
  });

  it('예전 모임에 남은 좌표 글자는 숫자 대신 출발 지점 이름이나 지도에 표시된 장소로 보여 준다', () => {
    const saved = '37.51170, 126.99460';
    expect(meetingPlaceText({ ...withCourse, place: saved })).toBe('코스 출발 지점');
    expect(meetingPlaceText({ ...namedStart, place: saved })).toBe('반포 세빛섬');
    // 저장할 때 소수점 다섯 자리로 줄어 실제 출발 지점과 조금 어긋난다.
    const precise = { ...withCourse.courseTrack!, points: [{ lat: 37.511704, lon: 126.994596 }, { lat: 37.512, lon: 126.995 }] };
    expect(meetingPlaceText({ ...withCourse, courseTrack: precise, place: saved })).toBe('코스 출발 지점');
    expect(meetingPlaceText({ ...withCourse, place: '37.60000, 127.10000' })).toBe('지도에 표시된 장소');
    expect(meetingPlaceText({ ...withCourse, courseTrack: undefined, place: saved })).toBe('지도에 표시된 장소');
  });

  it('이름으로 적은 곳과 지도 링크가 없는 합류 지점의 좌표는 적은 그대로 보여 준다', () => {
    const meeting = { ...withCourse, place: '사당역 4번 출구' };
    expect(meetingPlaceText(meeting)).toBe('사당역 4번 출구');
    expect(meetingPlaceText(meeting, '37.51170, 126.99460')).toBe('코스 출발 지점');
    expect(meetingPlaceText(meeting, '37.60000, 127.10000')).toBe('37.60000, 127.10000');
  });

  it('이름의 쉼표와 빗금은 링크를 나누지 않게 띄어 쓴다', () => {
    const target = meetingPlaceTarget({ ...withCourse, place: '세빛섬, 편의점/카페' })!;
    expect(naverMapUrl(target)).toBe(`https://map.naver.com/p/search/${path('세빛섬 편의점 카페')}`);
  });

  it('실내 모임과 빈 장소는 지도를 열지 않는다', () => {
    expect(meetingPlaceTarget({ ...namedStart, venue: 'indoor', place: '앱 실내 라이딩' })).toBeUndefined();
    expect(meetingPlaceTarget({ ...namedStart, place: '  ' })).toBeUndefined();
  });
  it('검색할 때만 끝에 붙은 위치 말과 괄호 속 설명을 빼고, 핀 이름과 화면 글자는 그대로 둔다', () => {
    expect(placeSearchText('안중근의사기념관 출입구2 앞')).toBe('안중근의사기념관 출입구2');
    expect(placeSearchText('반포한강공원 세빛섬앞')).toBe('반포한강공원 세빛섬');
    expect(placeSearchText('사당역 4번 출구 근처에서')).toBe('사당역 4번 출구');
    expect(placeSearchText('반포한강공원 (주차장 쪽) 건너편')).toBe('반포한강공원');
    expect(placeSearchText('세빛섬')).toBe('세빛섬');
    // 다 빼면 한 글자 이하만 남는 이름은 그대로 찾는다.
    expect(placeSearchText('역 앞')).toBe('역 앞');
    expect(placeSearchText('앞')).toBe('앞');
    const typed = { ...withCourse, place: '세빛섬 앞' };
    expect(kakaoMapUrl(meetingPlaceTarget(typed)!, PIN)).toBe(`https://map.kakao.com/link/search/${encodeURIComponent('세빛섬')}`);
    expect(naverMapUrl(meetingPlaceTarget(typed)!)).toBe(`https://map.naver.com/p/search/${encodeURIComponent('세빛섬')}`);
    expect(kakaoMapUrl({ name: '세빛섬 앞', point: { lat: 37.5117, lon: 126.9946 } }, PIN))
      .toBe(`https://map.kakao.com/link/map/${encodeURIComponent('세빛섬 앞')},37.5117,126.9946`);
  });
});
