// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '../../__tests__/utils/renderWithProviders';
import { newClubMeeting } from './meetingCopy';
import HostPreparationChecklist, { preparationFollowUps } from './HostPreparationChecklist';
import type { Registration } from './domain';
const person = (memberId: string, status: Registration['status'], joinId?: string): Registration => ({memberId, status, joinId, order: 1, payment: 'unpaid', refundDue: 0, refunded: 0, outbound: '', inbound: ''});
describe('주최자가 챙길 현재 회원', () => {
  it('취소자를 공지 추적에서 제외하고 여러 미확인 공지에 중복된 회원은 한 명으로 센다', () => {
    const meeting = newClubMeeting();
    meeting.registrations = [person('joined', 'joined', 'main'), person('waiter', 'waiting'), person('cancelled', 'cancelled')];
    meeting.notices = [
      {id: 'one', title: '코스 변경', body: '', targets: ['joined', 'waiter', 'cancelled'], confirmed: ['waiter'], at: 1},
      {id: 'two', title: '준비물', body: '', targets: ['joined', 'waiter', 'cancelled'], confirmed: [], at: 2},
    ];
    expect(preparationFollowUps(meeting)).toEqual({
      unconfirmed: ['joined', 'waiter'], unsetTravel: [], offers: [], unassignedCount: undefined,
    });
    meeting.registrations[1]!.status = 'cancelled';
    expect(preparationFollowUps(meeting).unconfirmed).toEqual(['joined']);
  });
  it('만료 시각이 현재보다 늦은 유효한 자리 제안만 센다', () => {
    const meeting = newClubMeeting();
    meeting.date = '2030-01-01';
    meeting.registrations = [
      { ...person('active', 'offered'), offerUntil: 101 },
      { ...person('boundary', 'offered'), offerUntil: 100 },
      { ...person('expired', 'offered'), offerUntil: 99 },
      { ...person('invalid', 'offered'), offerUntil: Infinity },
      person('missing', 'offered'),
      { ...person('waiting', 'waiting'), offerUntil: 101 },
    ];
    // 서버는 남의 제안 기한을 주지 않는다. 기한이 없는 제안은 출발 전까지 유효 제안으로 센다.
    expect(preparationFollowUps(meeting, 100).offers).toEqual([{ memberId: 'active', until: 101 }, { memberId: 'missing' }]);
    expect(preparationFollowUps(meeting, 101).offers).toEqual([{ memberId: 'missing' }]);
    expect(preparationFollowUps(meeting, Date.parse('2030-01-02T00:00:00+09:00')).offers).toEqual([]);
  });
  it('최종 마감 상태의 기존 제안은 출발 시각까지만 예약한다', () => {
    const meeting = { ...newClubMeeting(), date: '2030-01-01', time: '08:00', replacementPaused: true };
    const departure = Date.parse('2030-01-01T08:00:00+09:00');
    meeting.registrations = [{ ...person('active', 'offered'), offerUntil: departure + 60_000 }];
    expect(preparationFollowUps(meeting, departure - 1).offers).toEqual([{ memberId: 'active', until: departure }]);
    expect(preparationFollowUps(meeting, departure).offers).toEqual([]);
  });
  it('삭제된 합류지를 선택한 참석자는 미정으로 잡고 대기자는 합류 미정에 세지 않는다', () => {
    const meeting = newClubMeeting();
    meeting.registrations = [person('valid', 'joined', 'main'), person('deleted-point', 'joined', 'removed'), person('unset', 'joined'), person('waiting', 'waiting')];
    expect(preparationFollowUps(meeting).unsetTravel).toEqual(['deleted-point', 'unset']);
  });
});

it('클립보드 사용이 거부되면 현재 미확인 명단을 직접 복사할 수 있게 제공한다', async () => {
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: vi.fn().mockRejectedValue(new Error('denied'))}});
  const meeting = newClubMeeting();
  meeting.title = '가을 라이딩';
  meeting.registrations = [person('current', 'joined'), person('cancelled', 'cancelled')];
  meeting.notices = [{id: 'notice', title: '출발 변경', body: '새 장소', targets: ['current', 'cancelled'], confirmed: [], at: 1}];
  const members = [{id: 'current', name: '현재회원'}, {id: 'cancelled', name: '취소회원'}];
  const view = renderWithProviders(<HostPreparationChecklist meeting={meeting} members={members} followUps={preparationFollowUps(meeting)} />);
  const copyButton = screen.getByRole('button', {name: '공지 미확인 명단 복사'});
  // 복사는 「공지 확인 필요」 줄 옆 아이콘 전용 버튼이다.
  expect(copyButton.className).toContain('ds-btn--icon-only');
  expect(copyButton).toHaveAttribute('title', '공지 미확인 명단 복사');
  expect(copyButton.closest('.cp-heading-with-edit')?.querySelector('p')?.textContent).toContain('공지 확인 필요');
  fireEvent.click(copyButton);
  const fallback = await screen.findByRole('textbox', {name: '복사용 공지 미확인 명단'});
  expect(fallback).toHaveValue('가을 라이딩\n출발 변경: 현재회원');
  meeting.registrations[0]!.status = 'cancelled';
  view.rerender(<HostPreparationChecklist meeting={meeting} members={members} followUps={preparationFollowUps(meeting)} />);
  expect(fallback).toHaveValue('가을 라이딩');
});
