import { Progress } from './Progress';

export interface ProgressRow {
  id: string;
  label: string;
  /** 0..1 비율. 분모 계산은 호출자가 한다. */
  ratio: number;
  detail: string;
  'aria-label': string;
}

/** 이름 · 막대 · 값을 한 줄에 두는 비율 목록(존별 시간 등). */
export function ProgressRows({ items }: { items: readonly ProgressRow[] }) {
  return <div className="ds-progress-rows">
    {items.map(item => <div key={item.id} className="ds-progress-rows__row">
      <span>{item.label}</span>
      {/* Progress 는 1 초과를 % 로 보므로 비율 범위로 자른다. */}
      <Progress aria-label={item['aria-label']} value={Math.max(0, Math.min(1, item.ratio))} />
      <span>{item.detail}</span>
    </div>)}
  </div>;
}
