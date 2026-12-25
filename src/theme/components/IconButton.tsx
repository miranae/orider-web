import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import type { ButtonSize, ButtonVariant } from './Button';

/**
 * 아이콘 only 버튼 — 정사각, aria-label 필수.
 *
 * Button.iconOnly 와 동일 결과지만 사용 의도를 명확히 하고
 * TypeScript 가 aria-label 누락을 잡을 수 있도록 별도 컴포넌트.
 */
export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-label' | 'children'> {
  /** 접근성 — 스크린리더용 라벨. 필수. */
  'aria-label': string;
  variant?: ButtonVariant;
  size?: ButtonSize | 'compact';
  /** 적용 상태를 작은 점으로 표시한다. 상태 설명은 aria-label에 포함한다. */
  indicator?: boolean;
  /** 그림 크기. 'large' 는 HIG 막대 아이콘(22px, ICON_SIZE.lg) — 터치 영역은 그대로 둔다. */
  iconSize?: 'default' | 'large';
  /** 영상·지도 위에 놓인 버튼의 글자색(--ink-0). */
  onMedia?: boolean;
  icon: ReactNode;
  loading?: boolean;
  type?: 'button' | 'submit' | 'reset';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { variant = 'ghost', size = 'md', icon, indicator, iconSize = 'default', onMedia, loading, disabled, type = 'button', className, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      className={cn('ds-btn', `ds-btn--${variant}`, `ds-btn--${size}`, 'ds-btn--icon-only', iconSize === 'large' && 'ds-btn--icon-large', onMedia && 'ds-btn--on-media', loading && 'ds-btn--loading', className)}
      {...rest}
    >
      {loading ? <span className="ds-btn__spinner" aria-hidden /> : <span className="ds-btn__icon" aria-hidden>{icon}</span>}
      {indicator && !loading && <span className="ds-btn__indicator" aria-hidden />}
    </button>
  );
});
