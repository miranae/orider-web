import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from './cn';
import { ICON_SIZE } from '../tokens/icon';

export interface ListProps extends HTMLAttributes<HTMLUListElement> {
  /**
   * 이 행 수까지 늘어나고, 넘치면 목록 안에서 스크롤한다. 스크롤 막대 대신 더 있는 쪽 가장자리를 흐리게 하고,
   * 멈출 때 행 경계에 맞춘다. 이때 행 높이는 제목 한 줄 + 정보 한 줄로 고정된다(스크롤하지 않는 목록은 내용 높이, 최소 44px).
   */
  maxVisibleRows?: number;
}

/**
 * 구분선으로 나눈 세로 목록(`<li>` 자식). 행 안쪽 여백만큼 바깥으로 넓혀 글자선은 주변 글과 맞고,
 * 누를 수 있는 행(`listActionClass`)의 눌림 배경은 글자 바깥까지 닿는다.
 *
 * @example
 * <List maxVisibleRows={5}>
 *   {rows.map(row => <li key={row.id}><Link className={listActionClass()} to={row.href}>
 *     <ListRow date={{ month: '12월', day: '11' }} title={row.title} meta="목 07:00 · 실외" chevron />
 *   </Link></li>)}
 * </List>
 */
export function List({ maxVisibleRows, className, style, onScroll, children, ...rest }: ListProps) {
  const ref = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ above: false, below: false });
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const above = el.scrollTop > 1;
    const below = el.scrollTop + el.clientHeight < el.scrollHeight - 1;
    setEdges(previous => previous.above === above && previous.below === below ? previous : { above, below });
  }, []);
  useLayoutEffect(() => {
    if (!maxVisibleRows) return;
    update();
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [maxVisibleRows, update, children]);
  const scrollStyle = maxVisibleRows ? { ...style, '--ds-list-max-rows': maxVisibleRows } as CSSProperties : style;
  return (
    <ul ref={ref} {...rest} style={scrollStyle}
      className={cn('ds-list', maxVisibleRows && 'ds-list--scroll', edges.above && 'ds-list--more-above', edges.below && 'ds-list--more-below', className)}
      onScroll={event => { if (maxVisibleRows) update(); onScroll?.(event); }}>
      {children}
    </ul>
  );
}

/** `List` 행을 링크·버튼으로 누를 수 있게 하는 클래스 — router `Link` 처럼 컴포넌트를 직접 줄 수 없는 곳에서 쓴다. */
export function listActionClass(className?: string): string {
  return cn('ds-list__action', className);
}

export interface ListRowProps {
  /** 한 줄 제목(넘치면 말줄임). */
  title: ReactNode;
  /** 제목 아래 한 줄 정보 — 시각·장소·상태를 ` · ` 로 잇는다(넘치면 말줄임). */
  meta?: ReactNode;
  /** 앞쪽 날짜 칸 — 일정 목록에서 날짜를 먼저 훑게 한다. */
  date?: { month: string; day: string };
  /** 오른쪽 끝 요소(상태 칩 등). */
  trailing?: ReactNode;
  /** 다른 화면으로 가는 행이면 오른쪽 화살표. */
  chevron?: boolean;
  className?: string;
}

/** `List` 의 한 행 내용. 글자 크기는 body(제목)·caption(정보) 단계를 따른다. */
export function ListRow({ title, meta, date, trailing, chevron, className }: ListRowProps) {
  return (
    <span className={cn('ds-list-row', className)}>
      {date && <span className="ds-list-row__date"><span className="ds-list-row__date-month">{date.month}</span><span className="ds-list-row__date-day">{date.day}</span></span>}
      <span className="ds-list-row__body">
        <span className="ds-list-row__title">{title}</span>
        {meta && <span className="ds-list-row__meta">{meta}</span>}
      </span>
      {trailing && <span className="ds-list-row__trailing">{trailing}</span>}
      {chevron && <ChevronRight className="ds-list-row__chevron" size={ICON_SIZE.sm} aria-hidden="true" />}
    </span>
  );
}
