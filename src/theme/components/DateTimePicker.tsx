import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, X } from 'lucide-react';
import { useTrainingDialog } from '../../components/training/useTrainingDialog';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { ICON_SIZE } from '../tokens/icon';
import './DateTimePicker.css';

/** `date` 가 있으면(빈 문자열 포함) 날짜와 시각을, 없으면 시각만 고른다. 날짜는 YYYY-MM-DD, 시각은 HH:mm. */
export interface DateTimeValue { date?: string; time: string }

export interface DateTimePickerLabels {
  am: string;
  pm: string;
  /** 오전·오후 묶음 이름 */
  period: string;
  hour: string;
  minute: string;
  /** 시·분 칸 묶음 이름 */
  time: string;
  /** 한 주 날짜 띠 이름 */
  dates: string;
  previousDates: string;
  nextDates: string;
  /** 한 달 달력 이름 */
  calendar: string;
  previousMonth: string;
  nextMonth: string;
  close: string;
  confirm: string;
}

export interface DateTimePickerProps {
  id: string;
  /** 고르는 창 제목 */
  label: string;
  date?: string;
  time: string;
  /** 칸 아래 검증 문구 */
  error?: string;
  /** 값이 비었을 때 칸 문구 */
  placeholder: string;
  locale: string;
  /** 고를 수 있는 첫 날(YYYY-MM-DD). 날짜 띠·달력이 이 날부터 시작한다. */
  today: string;
  /** 날짜가 비었을 때 처음 고를 날. 기본은 `today`. */
  defaultDate?: string;
  /** 시각이 비었을 때 처음 보일 시각. */
  defaultTime?: string;
  formatDay: (date: string) => string;
  formatTime: (time: string) => string;
  /** 바뀐 값이 정할 수 없으면 그 이유. 저장된 값을 그대로 두면 다시 검사하지 않는다. */
  validate?: (value: Required<DateTimeValue>) => string | undefined;
  labels: DateTimePickerLabels;
  onChange: (value: DateTimeValue) => void;
}

const DAY_MS = 86_400_000;
const PAGE_DAYS = 7;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const dayRange = (start: string, count: number) => Array.from({ length: count }, (_, index) => addDays(start, index));
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const formatUtc = (locale: string, options: Intl.DateTimeFormatOptions, day: string) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
const pad = (value: number) => String(value).padStart(2, '0');

const DIAL_STEPS = Array.from({ length: 12 }, (_, index) => index);
/** 12시 방향에서 시계 방향으로 turn(0~1) 만큼 돈 자리(시계판 크기에 대한 %). */
const dialPoint = (turn: number) => ({ x: 50 + 40 * Math.sin(turn * 2 * Math.PI), y: 50 - 40 * Math.cos(turn * 2 * Math.PI) });

/** 시계판. 시를 누르면 바로 분으로 넘어가 두 번에 끝난다. */
function TimeDial({ time, locale, labels, onChange }: { time: string; locale: string; labels: DateTimePickerLabels; onChange: (time: string) => void }) {
  const [mode, setMode] = useState<'hour' | 'minute'>('hour');
  const hour = Number(time.slice(0, 2));
  const minute = Number(time.slice(3));
  const byHour = mode === 'hour';
  const update = (nextHour: number, nextMinute: number) => onChange(`${pad(nextHour)}:${pad(nextMinute)}`);
  const periods = (
    <div key="period" className="ds-dial__group" role="group" aria-label={labels.period}>
      {[labels.am, labels.pm].map((name, half) => (
        <button key={name} type="button" className="ds-dial__choice" aria-pressed={(hour < 12 ? 0 : 1) === half}
          onClick={() => update((hour % 12) + half * 12, minute)}>{name}</button>
      ))}
    </div>
  );
  const fields = (
    <div key="fields" className="ds-dial__group" role="group" aria-label={labels.time}>
      <button type="button" className="ds-dial__choice" aria-pressed={byHour} data-dialog-initial-focus
        aria-label={`${labels.hour} ${hour % 12 || 12}`} onClick={() => setMode('hour')}>{hour % 12 || 12}</button>
      <span aria-hidden="true">:</span>
      {/* 5분 단위가 아닌 저장된 분(예: 06:37)도 시계판에서 새로 고르기 전까지 그대로 둔다. */}
      <button type="button" className="ds-dial__choice" aria-pressed={!byHour}
        aria-label={`${labels.minute} ${pad(minute)}`} onClick={() => setMode('minute')}>{pad(minute)}</button>
    </div>
  );
  const hand = dialPoint(byHour ? (hour % 12) / 12 : minute / 60);
  return (
    <div className="ds-dial">
      <div className="ds-dial__fields">
        {/^(en|es|pt)/.test(locale) ? [fields, periods] : [periods, fields]}
      </div>
      <div className="ds-dial__face" role="group" aria-label={byHour ? labels.hour : labels.minute}>
        <svg viewBox="0 0 100 100" aria-hidden="true"><line x1="50" y1="50" x2={hand.x} y2={hand.y} /><circle cx="50" cy="50" r="1.5" /></svg>
        {DIAL_STEPS.map((step) => {
          const { x, y } = dialPoint(step / 12);
          return (
            <button key={step} type="button" className="ds-dial__number" style={{ left: `${x}%`, top: `${y}%` }}
              aria-pressed={byHour ? hour % 12 === step : minute === step * 5}
              onClick={() => {
                if (byHour) { update(step + (hour < 12 ? 0 : 12), minute); setMode('minute'); }
                else update(hour, step * 5);
              }}>
              {byHour ? step || 12 : pad(step * 5)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 한 달 달력. `today` 이전 날은 고를 수 없다. */
function MonthCalendar({ date, today, locale, labels, formatDay, onSelect }: {
  date: string; today: string; locale: string; labels: DateTimePickerLabels; formatDay: (date: string) => string; onSelect: (date: string) => void;
}) {
  const [month, setMonth] = useState(date.slice(0, 7));
  const first = `${month}-01`;
  const start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  const nextMonth = addDays(first, 31).slice(0, 7);
  const prevMonth = addDays(first, -1).slice(0, 7);
  return (
    <div className="ds-calendar" role="group" aria-label={labels.calendar}>
      <div className="ds-calendar__heading">
        <IconButton type="button" size="sm" variant="ghost" aria-label={labels.previousMonth} disabled={month <= today.slice(0, 7)}
          icon={<ChevronLeft size={ICON_SIZE.md} />} onClick={() => setMonth(prevMonth)} />
        <strong aria-live="polite">{formatUtc(locale, { year: 'numeric', month: 'long' }, first)}</strong>
        <IconButton type="button" size="sm" variant="ghost" aria-label={labels.nextMonth}
          icon={<ChevronRight size={ICON_SIZE.md} />} onClick={() => setMonth(nextMonth)} />
      </div>
      <div className="ds-calendar__grid">
        {dayRange(start, 7).map((day) => <small key={day} aria-hidden="true">{formatUtc(locale, { weekday: 'narrow' }, day)}</small>)}
        {Array.from({ length: dayDiff(start, first) }, (_, index) => <span key={index} />)}
        {dayRange(first, dayDiff(first, `${nextMonth}-01`)).map((day) => (
          <button key={day} type="button" className="ds-datetime__day" disabled={day < today} aria-pressed={day === date}
            aria-label={formatDay(day)} onClick={() => onSelect(day)}>{Number(day.slice(8))}</button>
        ))}
      </div>
    </div>
  );
}

/** 날짜 띠(있을 때) + 시계판을 담은 창. 확정 버튼을 눌러야 값이 바뀐다. */
function PickerSheet({ title, value, props, onClose }: { title: string; value: DateTimeValue; props: DateTimePickerProps; onClose: () => void }) {
  const { today, locale, labels, formatDay, formatTime, validate, onChange } = props;
  const defaultTime = props.defaultTime ?? '08:00';
  const titleId = useId();
  const withDate = value.date !== undefined;
  const [date, setDate] = useState(() => value.date || props.defaultDate || today);
  const [time, setTime] = useState(value.time || defaultTime);
  // 오늘부터 한 주씩 끊는다 — 고른 날이 든 주를 먼저 연다.
  const weekOf = (day: string) => addDays(today, Math.max(0, Math.floor(dayDiff(today, day) / PAGE_DAYS)) * PAGE_DAYS);
  const [page, setPage] = useState(() => weekOf(date));
  const [calendarOpen, setCalendarOpen] = useState(false);
  const dateButton = useRef<HTMLButtonElement>(null);
  const ref = useTrainingDialog<HTMLDivElement>(onClose, false);
  const unchanged = date === value.date && time === value.time;
  const problem = unchanged ? undefined : validate?.({ date: withDate ? date : '', time });
  return createPortal(
    <div className="ds-datetime"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="ds-datetime__sheet">
        <div className="ds-datetime__heading">
          <div>
            <h2 id={titleId}>{title}</h2>
            <div className="ds-datetime__summary">
              {withDate && (
                <button ref={dateButton} type="button" className="ds-datetime__date" aria-expanded={calendarOpen}
                  onClick={() => setCalendarOpen(!calendarOpen)}>
                  {formatDay(date)} <ChevronDown size={ICON_SIZE.md} aria-hidden="true" />
                </button>
              )}
              <span aria-live="polite">{formatTime(time)}</span>
            </div>
          </div>
          <IconButton type="button" size="sm" variant="ghost" aria-label={labels.close} icon={<X size={ICON_SIZE.md} />} onClick={onClose} />
        </div>
        {withDate && !calendarOpen && (
          <div className="ds-datetime__days" role="group" aria-label={labels.dates}>
            <IconButton type="button" size="sm" variant="ghost" aria-label={labels.previousDates} disabled={page <= today}
              icon={<ChevronLeft size={ICON_SIZE.md} />} onClick={() => setPage(addDays(page, -PAGE_DAYS))} />
            {dayRange(page, PAGE_DAYS).map((day) => (
              <button key={day} type="button" className="ds-datetime__day" aria-pressed={day === date}
                aria-label={formatDay(day)} onClick={() => setDate(day)}>
                <small>{formatUtc(locale, { weekday: 'narrow' }, day)}</small>
                {Number(day.slice(8))}
              </button>
            ))}
            <IconButton type="button" size="sm" variant="ghost" aria-label={labels.nextDates}
              icon={<ChevronRight size={ICON_SIZE.md} />} onClick={() => setPage(addDays(page, PAGE_DAYS))} />
          </div>
        )}
        {calendarOpen
          ? <MonthCalendar date={date} today={today} locale={locale} labels={labels} formatDay={formatDay} onSelect={(day) => {
              setDate(day);
              setPage(weekOf(day));
              setCalendarOpen(false);
              dateButton.current?.focus();
            }} />
          : <TimeDial time={time} locale={locale} labels={labels} onChange={setTime} />}
        {problem && <p className="ds-datetime__error" role="status">{problem}</p>}
        <Button type="button" variant="primary" disabled={problem !== undefined}
          onClick={() => { onChange(withDate ? { date, time } : { time }); onClose(); }}>
          {labels.confirm}
        </Button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 날짜·시각 칸. 누르면 휴대폰은 아래에서, 넓은 화면은 가운데에 고르는 창이 뜬다.
 * 고를 수 있는 첫 날, 표기, 검증 규칙과 값 저장은 호출하는 기능이 정한다.
 */
export function DateTimePicker(props: DateTimePickerProps) {
  const { id, label, date, time, error, placeholder, locale, today, formatDay, formatTime } = props;
  const valueId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const empty = !time || date === '';
  const text = empty ? placeholder : date ? `${formatDay(date)} ${formatTime(time)}` : formatTime(time);
  const days = date && !empty ? dayDiff(today, date) : -1;
  const Icon = date === undefined ? Clock3 : CalendarDays;
  return (
    <>
      <button id={id} type="button" className="ds-datetime-trigger" aria-haspopup="dialog" aria-expanded={open}
        aria-describedby={error ? `${valueId} ${errorId}` : valueId} aria-invalid={error ? true : undefined} data-empty={empty || undefined}
        onClick={() => setOpen(true)}>
        <span id={valueId}>
          {text}
          {days >= 0 && <small>{new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')}</small>}
        </span>
        <Icon size={ICON_SIZE.md} aria-hidden="true" />
      </button>
      {error && <span id={errorId} className="ds-field__error">{error}</span>}
      {open && <PickerSheet title={label} value={{ date, time }} props={props} onClose={() => setOpen(false)} />}
    </>
  );
}
