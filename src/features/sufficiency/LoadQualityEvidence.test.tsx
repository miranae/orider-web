import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../__tests__/utils/renderWithProviders';
import { sufficiencyBlock, sufficiencySet } from './__fixtures__';
import LoadQualityEvidence from './LoadQualityEvidence';

describe('independent update and quality evidence', () => {
  it('shows history progress before the saved assessment without replacing quality with progress', () => {
    const block = sufficiencyBlock({ featureId: 'load_history', state: 'low_evidence', nextAction: null, requirements: [{ requirementId: 'load_quality', kind: 'quality', satisfaction: 'not_met', guarantee: 'unpredictable' }] });
    renderWithProviders(<LoadQualityEvidence set={sufficiencySet([block])} block={block} testId="quality" points={[{ date: '2026-10-15', ctl: null, atl: null, tsb: null, dailyLoad: 0, calculationStatus: 'pending' }]} />);
    expect(screen.getByRole('status')).toHaveTextContent('훈련 부하 반영 대기');
    const details = screen.getByText('데이터 품질').closest('summary')!;
    expect(details.parentElement).not.toHaveAttribute('open');
    // 부하 품질은 「낮은 근거」 판정이 아니라 「일부 추정」 상태다(#2031).
    expect(details).toHaveTextContent('일부 추정');
    expect(details).not.toHaveTextContent('낮은 근거');
    fireEvent.click(details);
    const evidence = screen.getByTestId('quality');
    expect(evidence).toHaveTextContent('기준');
    expect(screen.getByTestId('quality-review')).toHaveTextContent('기록별 부하 확인');
    // 서버 평가 규칙 설명 3문단과 채운 요건은 두지 않는다 — 기준 날짜와 확인 버튼만(못 채운 다른 요건은 남는다).
    expect(evidence).not.toHaveTextContent('추정값 또는 서로 다른 산정 방식');
    expect(evidence).not.toHaveTextContent('완료 기준이 제공되지 않아요');
    expect(evidence).not.toHaveTextContent('원인 날짜가 제공되지 않습니다');
    expect(screen.queryByTestId('quality-requirement')).not.toBeInTheDocument();
    expect(screen.getByRole('status').compareDocumentPosition(evidence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidence).not.toHaveTextContent('남은 요건');
  });
  it('keeps the low-evidence chip when only the history period is short', () => {
    // 기간 부족만이면 추정 부하가 아니다 — 요약 칩도 안쪽과 같은 「낮은 근거」(#2031 리뷰 M1).
    const block = sufficiencyBlock({ featureId: 'load_history', state: 'low_evidence', nextAction: null, requirements: [{ requirementId: 'load_history_period', kind: 'period', satisfaction: 'not_met', guarantee: 'sufficient', current: { value: 10, unit: 'day' }, target: { value: 42, unit: 'day' } }] });
    renderWithProviders(<LoadQualityEvidence set={sufficiencySet([block])} block={block} testId="period" points={[]} />);
    const details = screen.getByText('데이터 품질').closest('summary')!;
    expect(details).toHaveTextContent('낮은 근거');
    expect(details).not.toHaveTextContent('일부 추정');
  });
});
