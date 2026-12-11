import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTrainingDialog } from "../../components/training/useTrainingDialog";
import { Button, IconButton } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { mt } from "./meetingText";
import {
  addMeetingDays,
  isMeetingStartNotFuture,
  meetingDayLabel,
  meetingDays,
  meetingTimeLabel,
  meetingToday,
} from "./meetingSchedule";
import "./meetingDateTimePicker.css";

/** 처음 보여 줄 시각이 이미 지났으면 다음 날을 먼저 보여준다. */
const firstOpenDate = (time: string) => {
  const today = meetingToday();
  return isMeetingStartNotFuture(today, time) ? addMeetingDays(today, 1) : today;
};
const pad = (value: number) => String(value).padStart(2, "0");
const PAGE_DAYS = 7;

const DIAL_STEPS = Array.from({ length: 12 }, (_, index) => index);
/** 12시 방향에서 시계 방향으로 turn(0~1) 만큼 돈 자리(시계판 크기에 대한 %). */
const dialPoint = (turn: number) => ({ x: 50 + 40 * Math.sin(turn * 2 * Math.PI), y: 50 - 40 * Math.cos(turn * 2 * Math.PI) });

/** 시계판. 시를 누르면 바로 분으로 넘어가 두 번에 끝난다. */
function TimeDial({ time, onChange }: { time: string; onChange: (time: string) => void }) {
  const { t, i18n } = useTranslation("common");
  const [mode, setMode] = useState<"hour" | "minute">("hour");
  const hour = Number(time.slice(0, 2));
  const minute = Number(time.slice(3));
  const byHour = mode === "hour";
  const update = (nextHour: number, nextMinute: number) => onChange(`${pad(nextHour)}:${pad(nextMinute)}`);
  const periods = (
    <div key="period" className="cp-dial__group" role="group" aria-label={mt("오전·오후")}>
      {[t("time.am"), t("time.pm")].map((name, half) => (
        <button key={name} type="button" className="cp-dial__choice" aria-pressed={(hour < 12 ? 0 : 1) === half}
          onClick={() => update((hour % 12) + half * 12, minute)}>{name}</button>
      ))}
    </div>
  );
  const fields = (
    <div key="fields" className="cp-dial__group" role="group" aria-label={t("field.selectTimeAria")}>
      <button type="button" className="cp-dial__choice" aria-pressed={byHour} data-dialog-initial-focus
        aria-label={`${t("time.hour")} ${hour % 12 || 12}`} onClick={() => setMode("hour")}>{hour % 12 || 12}</button>
      <span aria-hidden="true">:</span>
      {/* 5분 단위가 아닌 저장된 분(예: 06:37)도 시계판에서 새로 고르기 전까지 그대로 둔다. */}
      <button type="button" className="cp-dial__choice" aria-pressed={!byHour}
        aria-label={`${t("time.minute")} ${pad(minute)}`} onClick={() => setMode("minute")}>{pad(minute)}</button>
    </div>
  );
  const hand = dialPoint(byHour ? (hour % 12) / 12 : minute / 60);
  return (
    <div className="cp-dial">
      <div className="cp-dial__fields">
        {/^(en|es|pt)/.test(i18n.language ?? "") ? [fields, periods] : [periods, fields]}
      </div>
      <div className="cp-dial__face" role="group" aria-label={t(byHour ? "time.hour" : "time.minute")}>
        <svg viewBox="0 0 100 100" aria-hidden="true"><line x1="50" y1="50" x2={hand.x} y2={hand.y} /><circle cx="50" cy="50" r="1.5" /></svg>
        {DIAL_STEPS.map((step) => {
          const { x, y } = dialPoint(step / 12);
          return (
            <button key={step} type="button" className="cp-dial__number" style={{ left: `${x}%`, top: `${y}%` }}
              aria-pressed={byHour ? hour % 12 === step : minute === step * 5}
              onClick={() => {
                if (byHour) { update(step + (hour < 12 ? 0 : 12), minute); setMode("minute"); }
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

interface PickerValue { date?: string; time: string }

/** 날짜 띠(있을 때) + 시계판을 담은 창. 「정하기」를 눌러야 값이 바뀐다. */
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
  const [page, setPage] = useState(() => {
    // 오늘부터 한 주씩 끊는다 — 고른 날이 든 주를 먼저 연다.
    const ahead = Math.max(0, Math.floor((Date.parse(date) - Date.parse(meetingToday())) / 86_400_000 / PAGE_DAYS));
    return addMeetingDays(meetingToday(), ahead * PAGE_DAYS);
  });
  const ref = useTrainingDialog<HTMLDivElement>(onClose, false);
  const unchanged = date === value.date && time === value.time;
  const past = withDate && !unchanged && isMeetingStartNotFuture(date, time);
  const locale = i18n.language || "ko";
  const timeText = meetingTimeLabel(time, t("time.am"), t("time.pm"), locale);
  return createPortal(
    <div className="cp-picker"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className="cp-picker__sheet">
        <div className="cp-picker__heading">
          <div>
            <h2 id={titleId}>{title}</h2>
            <p className="cp-picker__summary" aria-live="polite">
              {withDate ? `${meetingDayLabel(date, locale)} ${timeText}` : timeText}
            </p>
          </div>
          <IconButton type="button" size="sm" variant="ghost" aria-label={mt("닫기")} icon={<X size={ICON_SIZE.md} />} onClick={onClose} />
        </div>
        {withDate && (
          <div className="cp-picker__days" role="group" aria-label={mt("날짜")}>
            <IconButton type="button" size="sm" variant="ghost" aria-label={mt("이전 날짜")} disabled={page <= meetingToday()}
              icon={<ChevronLeft size={ICON_SIZE.md} />} onClick={() => setPage(addMeetingDays(page, -PAGE_DAYS))} />
            {meetingDays(page, PAGE_DAYS).map((day) => (
              <button key={day} type="button" className="cp-picker__day" aria-pressed={day === date}
                aria-label={meetingDayLabel(day, locale)} onClick={() => setDate(day)}>
                <small>{new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))}</small>
                {Number(day.slice(8))}
              </button>
            ))}
            <IconButton type="button" size="sm" variant="ghost" aria-label={mt("다음 날짜")}
              icon={<ChevronRight size={ICON_SIZE.md} />} onClick={() => setPage(addMeetingDays(page, PAGE_DAYS))} />
          </div>
        )}
        <TimeDial time={time} onChange={setTime} />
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
