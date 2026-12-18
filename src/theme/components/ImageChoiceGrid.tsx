import type { ReactNode } from 'react';
import { cn } from './cn';

export interface ImageChoice {
  id: string;
  /** 접근성 이름 (썸네일만 보이므로 필수) */
  label: string;
  /** 썸네일 주소 — 같은 출처의 정적 이미지. 없으면 icon 과 label 을 그린다. */
  src?: string;
  icon?: ReactNode;
}

export interface ImageChoiceGridProps {
  /** 묶음 이름 (role="group" 의 aria-label) */
  label: string;
  choices: readonly ImageChoice[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  /** 마지막 칸에 두는 추가 행동 (예: 내 사진 고르기) */
  addAction?: { label: string; icon?: ReactNode; onClick: () => void };
  className?: string;
}

/**
 * 썸네일 하나를 고르는 격자 (예: 공유 카드 배경).
 * 선택은 aria-pressed 로 알리고, 선택·포커스·비활성 모양은 여기서만 정한다.
 * 기능 코드는 목록·선택값·콜백만 넘긴다.
 */
export function ImageChoiceGrid({ label, choices, value, onChange, disabled = false, addAction, className }: ImageChoiceGridProps) {
  return (
    <div role="group" aria-label={label} className={cn('ds-image-choice-grid', className)}>
      {choices.map((choice) => (
        <button key={choice.id} type="button" className="ds-image-choice" aria-pressed={value === choice.id} aria-label={choice.label}
          disabled={disabled} onClick={() => onChange(choice.id)}>
          {choice.src
            ? <img src={choice.src} alt="" loading="lazy" />
            : <span className="ds-image-choice__fallback">{choice.icon}<span aria-hidden="true">{choice.label}</span></span>}
        </button>
      ))}
      {addAction && (
        <button type="button" className="ds-image-choice ds-image-choice--add" disabled={disabled} onClick={addAction.onClick}>
          <span className="ds-image-choice__fallback">{addAction.icon}<span>{addAction.label}</span></span>
        </button>
      )}
    </div>
  );
}
