import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import DateField from "../../components/redesign/DateField";
import { useTrainingDialog } from "../../components/training/useTrainingDialog";
import { Button } from "../../theme/components/Button";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { mt } from "./meetingText";
import {
  addMeetingDays,
  isMeetingStartNotFuture,
  meetingDayLabel,
  meetingDaysFromToday,
  meetingTimeLabel,
  meetingToday,
  minuteChoices,
} from "./meetingSchedule";
import "./meetingDateTimePicker.css";

/** 휠에서 고르기 좋은 시각이 이미 지났으면 다음 날을 먼저 보여준다. */
const firstOpenDate = (time: string) => {
  const today = meetingToday();
  return isMeetingStartNotFuture(today, time) ? addMeetingDays(today, 1) : today;
};
const pad = (value: number) => String(value).padStart(2, "0");
const STRIP_DAYS = 14;

/** 세로 휠 한 열. 밀기·마우스 휠은 브라우저 스크롤 스냅에 맡기고, 누르기·방향키는 해당 줄로 바로 옮긴다. */
function WheelColumn({ label, options, index, onIndex, initialFocus = false }: {
  label: string;
  options: string[];
  index: number;
  onIndex: (index: number) => void;
  initialFocus?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const rowHeight = () => ref.current?.querySelector<HTMLElement>("[role='option']")?.offsetHeight ?? 0;
  // 값이 휠 밖(누르기·방향키·열기)에서 바뀌었을 때만 그 줄로 옮긴다. 미는 중에는 이미 그 줄이라 건드리지 않는다.
  useLayoutEffect(() => {
    const node = ref.current;
    const height = rowHeight();
    if (!node || !height) return;
    if (Math.round(node.scrollTop / height) !== index) node.scrollTop = index * height;
  }, [index]);
  const select = (next: number) => onIndex(Math.max(0, Math.min(options.length - 1, next)));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: options.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(next);
  };
  return (
    <div
      ref={ref}
      className="cp-wheel__column"
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${id}-${index}`}
      tabIndex={0}
      data-dialog-initial-focus={initialFocus || undefined}
      onKeyDown={onKeyDown}
      onScroll={(event) => {
        const height = rowHeight();
        if (!height) return;
        const next = Math.max(0, Math.min(options.length - 1, Math.round(event.currentTarget.scrollTop / height)));
        if (next !== index) onIndex(next);
      }}
    >
      {options.map((option, position) => (
        <div
          key={option}
          id={`${id}-${position}`}
          role="option"
          aria-selected={position === index}
          className="cp-wheel__option"
          onClick={() => select(position)}
        >
          {option}
        </div>
      ))}
    </div>
  );
}

/** 두 열이 잇따라 움직여도 서로 덮어쓰지 않게, 바뀐 부분만 최신 시각에 얹는다. */
type TimeUpdate = (hour: number, minute: number) => [hour: number, minute: number];

function TimeWheel({ time, onUpdate }: { time: string; onUpdate: (update: TimeUpdate) => void }) {
  const { t, i18n } = useTranslation("common");
  const hour = Number(time.slice(0, 2));
  const minute = Number(time.slice(3));
  // 5분 단위에 없는 저장된 분(예: 06:37)은 열려 있는 동안 계속 고를 수 있게 둔다.
  const [minutes] = useState(() => minuteChoices(minute));
  const half = hour < 12 ? 0 : 1;
  const period = (
    <WheelColumn key="period" label={mt("오전·오후")} options={[t("time.am"), t("time.pm")]} index={half}
      onIndex={(next) => onUpdate((h, m) => [(h % 12) + next * 12, m])} />
  );
  // 시는 화면에 적힌 차례(12, 1, 2 … 11)대로 둔다 — 12시가 그 반나절의 처음이다.
  const columns = [
    <WheelColumn key="hour" initialFocus label={t("time.hour")} options={["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]}
      index={hour % 12} onIndex={(next) => onUpdate((h, m) => [next + (h < 12 ? 0 : 12), m])} />,
    <WheelColumn key="minute" label={t("time.minute")} options={minutes.map(pad)}
      index={Math.max(0, minutes.indexOf(minute))} onIndex={(next) => onUpdate((h) => [h, minutes[next]!])} />,
  ];
  return (
    <div className="cp-wheel">
      {i18n.language?.startsWith("en") || i18n.language?.startsWith("es") || i18n.language?.startsWith("pt")
        ? [...columns, period]
        : [period, ...columns]}
    </div>
  );
}

interface PickerValue { date?: string; time: string }

/** 날짜 띠(있을 때) + 시각 휠을 담은 창. 「정하기」를 눌러야 값이 바뀐다. */
function PickerSheet({ title, value, onConfirm, onClose }: {
  title: string;
  value: PickerValue;
  onConfirm: (value: PickerValue) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("common");
  const titleId = useId();
  const withDate = value.date !== undefined;
  const [date, setDate] = useState(() => value.date || firstOpenDate(value.time || "08:00"));
  const [time, setTime] = useState(value.time || "08:00");
  const ref = useTrainingDialog<HTMLDivElement>(onClose, false);
  const daysRef = useRef<HTMLDivElement>(null);
  // 고른 날이 날짜 띠 밖에 있으면 보이게 옮긴다.
  useEffect(() => {
    const strip = daysRef.current;
    const day = strip?.querySelector<HTMLElement>("[aria-pressed='true']");
    if (!strip || !day) return;
    const offset = day.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    if (offset < 0 || offset + day.offsetWidth > strip.clientWidth)
      strip.scrollLeft += offset - (strip.clientWidth - day.offsetWidth) / 2;
  }, [date]);
  // 달력을 닫으려고 바깥을 누른 것이면 창까지 닫지 않는다.
  const calendarWasOpen = useRef(false);
  const unchanged = date === value.date && time === value.time;
  const past = withDate && !unchanged && isMeetingStartNotFuture(date, time);
  const locale = i18n.language || "ko";
  const timeText = meetingTimeLabel(time, t("time.am"), t("time.pm"), locale);
  return createPortal(
    <div className="cp-picker"
      onPointerDown={() => { calendarWasOpen.current = !!ref.current?.querySelector("[aria-expanded='true']"); }}
      onClick={(event) => { if (event.target === event.currentTarget && !calendarWasOpen.current) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="cp-picker__sheet">
        <div className="cp-picker__heading">
          <h2 id={titleId}>{title}</h2>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>{mt("닫기")}</Button>
        </div>
        <p className="cp-picker__summary" aria-live="polite">
          <strong>{withDate ? `${meetingDayLabel(date, locale)} ${timeText}` : timeText}</strong>
        </p>
        {withDate && (
          <>
            <div ref={daysRef} className="cp-picker__days" role="group" aria-label={mt("날짜")}>
              {meetingDaysFromToday(STRIP_DAYS).map((day) => (
                <button key={day} type="button" className="cp-picker__day" aria-pressed={day === date}
                  aria-label={meetingDayLabel(day, locale)} onClick={() => setDate(day)}>
                  <span>{new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))}</span>
                  <strong>{Number(day.slice(8))}</strong>
                </button>
              ))}
            </div>
            <DateField portal presets={false} icon={<CalendarDays size={ICON_SIZE.md} aria-hidden="true" />}
              min={meetingToday()} value={date} onChange={setDate} />
          </>
        )}
        <TimeWheel time={time} onUpdate={(update) => setTime((current) => {
          const [hour, minute] = update(Number(current.slice(0, 2)), Number(current.slice(3)));
          return `${pad(hour)}:${pad(minute)}`;
        })} />
        {past && <p className="cp-picker__error" role="status">{mt("이미 지난 시각이에요.")}</p>}
        <Button type="button" variant="primary" disabled={past}
          onClick={() => { onConfirm(withDate ? { date, time } : { time }); onClose(); }}>
          {mt("정하기")}
        </Button>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 모임 일시·합류 시각 칸. 누르면 고르는 창이 열린다.
 * `date` 를 주면(빈 문자열 포함) 날짜와 시각을 함께, 주지 않으면 시각만 고른다.
 */
export default function MeetingDateTimePicker({ id, label, date, time, error, onChange }: {
  id: string;
  label: string;
  date?: string;
  time: string;
  error?: string;
  onChange: (value: PickerValue) => void;
}) {
  const { t, i18n } = useTranslation("common");
  const valueId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const locale = i18n.language || "ko";
  const timeText = meetingTimeLabel(time, t("time.am"), t("time.pm"), locale);
  const empty = !time || date === "";
  const text = empty ? (date === undefined ? t("field.timePlaceholder") : mt("날짜와 시각을 선택해주세요.")) : date ? `${meetingDayLabel(date, locale)} ${timeText}` : timeText;
  const days = date && !empty ? Math.round((Date.parse(date) - Date.parse(meetingToday())) / 86_400_000) : -1;
  const Icon = date === undefined ? Clock3 : CalendarDays;
  return (
    <>
      <button id={id} type="button" className="cp-picker-trigger" aria-haspopup="dialog" aria-expanded={open}
        aria-describedby={error ? `${valueId} ${errorId}` : valueId} aria-invalid={error ? true : undefined} data-empty={empty || undefined}
        onClick={() => setOpen(true)}>
        <span id={valueId}>
          {text}
          {days >= 0 && <small>{new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day")}</small>}
        </span>
        <Icon size={ICON_SIZE.md} aria-hidden="true" />
      </button>
      {error && <span id={errorId} className="ds-field__error">{error}</span>}
      {open && <PickerSheet title={label} value={{ date, time }} onConfirm={onChange} onClose={() => setOpen(false)} />}
    </>
  );
}
