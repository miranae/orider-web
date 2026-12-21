import { useTranslation } from "react-i18next";
import { DateTimePicker, Field, Input, type DateTimeValue } from "../../theme/components";
import { mt } from "./meetingText";
import {
  addMeetingDays,
  isMeetingStartNotFuture,
  meetingDayLabel,
  meetingTimeLabel,
  meetingToday,
} from "./meetingSchedule";

/** 처음 보여 줄 시각이 이미 지났으면 다음 날을 먼저 보여준다. */
const firstOpenDate = (time: string) => {
  const today = meetingToday();
  return isMeetingStartNotFuture(today, time) ? addMeetingDays(today, 1) : today;
};

/**
 * 모임 일시·합류 시각 칸. 모양과 고르는 창은 공통 `DateTimePicker` 가 맡고,
 * 여기서는 한국 날짜 기준 「오늘」, 지난 시각 검사, 문구만 정한다.
 * `date` 를 주면(빈 문자열 포함) 날짜와 시각을 함께, 주지 않으면 시각만 고른다.
 */
export default function MeetingDateTimePicker({ id, label, date, time, error, direct, onChange }: {
  id: string;
  label: string;
  date?: string;
  time: string;
  error?: string;
  /** Direct date-and-time entry for forms whose contract permits past dates. */
  direct?: boolean;
  onChange: (value: DateTimeValue) => void;
}) {
  const { t, i18n } = useTranslation("common");
  const locale = i18n.language || "ko";
  const am = t("time.am");
  const pm = t("time.pm");
  if (direct) return (
    <Field htmlFor={id} label={label} error={error}>
      <Input id={id} type="datetime-local" invalid={!!error}
        value={date && time ? `${date}T${time}` : ""}
        onChange={event => {
          const [nextDate = "", nextTime = ""] = event.target.value.split("T");
          onChange({ date: nextDate, time: nextTime });
        }} />
    </Field>
  );
  return (
    <DateTimePicker
      id={id}
      label={label}
      date={date}
      time={time}
      error={error}
      placeholder={date === undefined ? t("field.timePlaceholder") : mt("날짜와 시각을 선택해주세요.")}
      locale={locale}
      today={meetingToday()}
      defaultDate={firstOpenDate(time || "08:00")}
      formatDay={(day) => meetingDayLabel(day, locale)}
      formatTime={(value) => meetingTimeLabel(value, am, pm, locale)}
      validate={(value) => (value.date && isMeetingStartNotFuture(value.date, value.time) ? mt("이미 지난 시각이에요.") : undefined)}
      labels={{
        am,
        pm,
        period: mt("오전·오후"),
        hour: t("time.hour"),
        minute: t("time.minute"),
        time: t("field.selectTimeAria"),
        dates: mt("날짜"),
        previousDates: mt("이전 날짜"),
        nextDates: mt("다음 날짜"),
        calendar: t("field.selectDateAria"),
        previousMonth: t("field.prevMonth"),
        nextMonth: t("field.nextMonth"),
        close: mt("닫기"),
        confirm: mt("정하기"),
      }}
      onChange={onChange}
    />
  );
}
