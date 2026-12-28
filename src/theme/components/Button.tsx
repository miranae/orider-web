import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

/**
 * 디자인 시스템 버튼 프리미티브.
 *
 * 앱 `RideTheme` 의 버튼 스타일 정합 — 토큰만 소비, 외부에서 색/사이즈 직지정 불가.
 * 레거시 `rd-btn`, `rd2-btn`, Tailwind 조립을 통합.
 *
 * @example
 * <Button variant="primary" size="lg">시작</Button>
 * <Button variant="ghost" leadingIcon={<Icon/>}>설정</Button>
 * <Button loading>업로드 중</Button>
 */
export type ButtonVariant = 'primary' | 'secondary' | 'neutral' | 'ghost' | 'outline' | 'danger' | 'discord';
export type ButtonSize = 'sm' | 'md' | 'lg';
/** 바탕 없는 버튼의 글자를 주변 글자선에 맞춘다 — 그 쪽 안쪽 여백만큼 바깥으로 당긴다. */
export type ButtonFlush = 'start' | 'end';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 로딩 스피너 표시 + disabled. */
  loading?: boolean;
  /** 전체 폭 점유. */
  block?: boolean;
  /** 내용 너비를 유지하며 좁은 영역에서 긴 레이블을 줄바꿈. */
  wrap?: boolean;
  /** 긴 레이블의 정렬 — block과 함께 쓰면 줄바꿈도 유지한다. */
  align?: 'center' | 'start';
  /** 아이콘 only — 정사각 padding. */
  iconOnly?: boolean;
  /** 작은 크기(sm)의 모양은 두고 조작 높이만 44px(--dim-button-height)로 — 휴대폰 목록 머리·행의 주 동작. */
  touchHeight?: boolean;
  /** 44px 히트 오버레이 옵트아웃 — 버튼이 44px 미만 간격으로 밀집한 툴바/그룹에서 사용 (#401). */
  dense?: boolean;
  /** 바탕 없는(ghost) 버튼의 글자를 카드 글자선에 맞춤 — 머리 오른쪽 링크는 'end', 본문 왼쪽 링크는 'start'. */
  flush?: ButtonFlush;
  /** 원형 + 떠 있는 그림자 — 화면 위에 띄우는 주 동작(FAB). 위치는 감싸는 기능 CSS 가 정한다. */
  floating?: boolean;
  /** 영상·지도 위에 놓인 버튼의 글자색(--ink-0). 어두운 팔레트는 감싸는 오버레이가 준다. */
  onMedia?: boolean;
  /** 주변 글에 맞추는 버튼. 'tag' 는 이름표(선택하면 테두리), 'caption' 은 출처 표시 같은 작은 글,
   * 'heading' 은 제목 요소 안의 펼침 제목(글자는 제목을 따르고 전체 폭, 조작 높이 44px). */
  fit?: 'tag' | 'caption' | 'heading';
  /** 목록판의 꽉 찬 줄. 'head' 는 판 머리(양끝 배치), 'item' 은 높이가 정해진 목록 줄(선택하면 바탕·왼쪽 띠). */
  row?: 'head' | 'item';
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  /** HTML type — 기본 'button' (form submit 사고 방지). */
  type?: 'button' | 'submit' | 'reset';
}

/**
 * 버튼 스타일 className 생성 헬퍼.
 *
 * `<button>` 가 아닌 요소(예: `<Link>`, `<a>`) 에 동일 비주얼을 입혀야 할 때 사용.
 * 가능하면 `<Button>` 컴포넌트를 직접 쓰고, 라우터 호환이 필요한 경우만 헬퍼 사용.
 *
 * @example
 * <Link to="/x" className={buttonClass({ variant: 'primary', size: 'sm' })}>이동</Link>
 */
export function buttonClass(opts: { variant?: ButtonVariant; size?: ButtonSize; iconOnly?: boolean; block?: boolean; wrap?: boolean; align?: 'center' | 'start'; touchHeight?: boolean; floating?: boolean; flush?: ButtonFlush; className?: string } = {}): string {
  const { variant = 'secondary', size = 'md', iconOnly, block, wrap, align, touchHeight, floating, flush, className } = opts;
  return [
    'ds-btn',
    `ds-btn--${variant}`,
    `ds-btn--${size}`,
    iconOnly && 'ds-btn--icon-only',
    block && 'ds-btn--block',
    wrap && 'ds-btn--wrap',
    align === 'start' && 'ds-btn--align-start',
    touchHeight && 'ds-btn--touch-height',
    floating && 'ds-btn--floating',
    flush && `ds-btn--flush-${flush}`,
    className,
  ].filter(Boolean).join(' ');
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading,
    block,
    wrap,
    align,
    iconOnly,
    dense,
    touchHeight,
    floating,
    flush,
    onMedia,
    fit,
    row,
    leadingIcon,
    trailingIcon,
    disabled,
    type = 'button',
    className,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      className={cn(
        'ds-btn',
        `ds-btn--${variant}`,
        `ds-btn--${size}`,
        block && 'ds-btn--block',
        wrap && 'ds-btn--wrap',
        align === 'start' && 'ds-btn--align-start',
        iconOnly && 'ds-btn--icon-only',
        dense && 'ds-btn--dense',
        touchHeight && 'ds-btn--touch-height',
        floating && 'ds-btn--floating',
        flush && `ds-btn--flush-${flush}`,
        onMedia && 'ds-btn--on-media',
        fit && `ds-btn--${fit}`,
        row && `ds-btn--row-${row}`,
        loading && 'ds-btn--loading',
        className,
      )}
      {...rest}
    >
      {loading && <span className="ds-btn__spinner" aria-hidden />}
      {!loading && leadingIcon && <span className="ds-btn__icon" aria-hidden>{leadingIcon}</span>}
      {children && (!loading || !iconOnly) && <span className="ds-btn__label">{children}</span>}
      {!loading && trailingIcon && <span className="ds-btn__icon" aria-hidden>{trailingIcon}</span>}
    </button>
  );
});
