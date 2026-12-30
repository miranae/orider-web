import { forwardRef, type HTMLAttributes } from 'react';
import { Check } from 'lucide-react';
import { Button, type ButtonProps } from './Button';
import { cn } from './cn';

export interface ToggleControlsProps extends HTMLAttributes<HTMLDivElement> { variant?: 'metric' | 'axis'; density?: 'default' | 'compact' | 'short'; layout?: 'flow' | 'field'; /** 부모 폭을 균등 칸으로 채운다(화면 전환 줄). */ stretch?: boolean; /** 조밀한 터치 표면(.ds-touch-compact)의 휴대폰 화면에서 위아래 여백을 없앤다 — 머리·묶음 바로 아래 첫 줄. */ flushTouch?: boolean }
export function ToggleControls({ variant = 'metric', density = 'default', layout = 'flow', stretch = false, flushTouch = false, className, role = 'group', ...props }: ToggleControlsProps) {
  return <div role={role} className={cn('ds-toggle-controls', `ds-toggle-controls--${variant}`, density !== 'default' && `ds-toggle-controls--${density}`, layout === 'field' && 'ds-toggle-controls--field', stretch && 'ds-toggle-controls--stretch', flushTouch && 'ds-toggle-controls--flush-touch', className)} {...props} />;
}

export interface ToggleButtonProps extends Omit<ButtonProps, 'variant' | 'size' | 'dense' | 'className' | 'style' | 'aria-pressed' | 'aria-selected'> {
  selected: boolean;
  showCheck?: boolean;
}
export const ToggleButton = forwardRef<HTMLButtonElement, ToggleButtonProps>(function ToggleButton({ selected, showCheck = false, children, role, ...props }, ref) {
  return <Button ref={ref} variant="ghost" size="sm" className="ds-toggle-button" {...props} role={role} aria-pressed={role === 'tab' ? undefined : selected} aria-selected={role === 'tab' ? selected : undefined}>
    {showCheck && <Check className="ds-toggle-button__check" aria-hidden="true" style={{ visibility: selected ? 'visible' : 'hidden' }} />}{children}
  </Button>;
});

export function ToggleNote({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={cn('ds-toggle-note', className)} {...props} />;
}
