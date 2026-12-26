import { useId, useState } from "react";
import { Button, Checkbox, Field, Input, Select, Stack, Text, Textarea } from "../../theme/components";
import type { MeetingSourceDraft } from "../../services/clubMeetingSource";
import { isMeetingStartNotFuture } from "./meetingSchedule";
import type { Meeting } from "./domain";
import { meetingSourceCandidates } from "./meetingSourceCandidates";

export function MeetingSourceFields({ source, selectedDate, english, draft, apply }: {
  source: MeetingSourceDraft;
  selectedDate?: string;
  english: boolean;
  draft: Meeting;
  apply: (change: Partial<Meeting>) => void;
}) {
  const label = (ko: string, en: string) => english ? en : ko;
  const [pasted, setPasted] = useState("");
  const pasteId = useId();
  const { fields } = source.snapshot;
  const candidates = meetingSourceCandidates(pasted);
  const sourceDates = [...new Set(fields.dates)];
  const orderedDates = sourceDates.slice().sort((a, b) => Number(b === selectedDate) - Number(a === selectedDate));
  const adopt = (change: Partial<Meeting>) => {
    const place = change.place ?? draft.place;
    const time = change.time ?? draft.time;
    apply({ ...change, joins: draft.joins.map((join, index) => index ? join : { ...join, place, time }) });
  };
  const suggestions = <T extends string | number>(name: string, values: T[], choose: (value: T) => void) => (
    <div>
      <Text as="p" variant="caption" tone="secondary">{name}</Text>
      {values.length ? values.map(value =>
        <Button key={value} size="sm" variant="secondary" wrap onClick={() => choose(value)}>{value}</Button>,
      ) : <Text as="p" variant="caption">{label("미확인", "Unconfirmed")}</Text>}
    </div>
  );
  return <Stack>
    {selectedDate && !sourceDates.includes(selectedDate) && <Text as="p" role="status">
      {label("일정에서 고른 날짜가 최신 원문에 없습니다. 개최 날짜를 확인해주세요.", "The selected date no longer appears in the source. Check the meeting date.")}
    </Text>}
    {sourceDates.length > 0 && suggestions(
      label("원문의 개최 날짜 후보 (한국 시간)", "Source date candidates (KST)"),
      orderedDates,
      date => adopt({ date }),
    )}
    <Field htmlFor={pasteId} label={label("원문 본문 붙여넣기", "Paste the source text")}
      hint={label("후보 중 필요한 값만 선택하세요. 붙여 넣은 글은 저장되지 않습니다.", "Choose the values to use. Pasted text is kept only on this screen.")}>
      <Textarea id={pasteId} value={pasted} maxLength={20_000} rows={4} onChange={event => setPasted(event.target.value)} />
    </Field>
    {pasted && <>
      {suggestions(label("집결 시각", "Meeting time"), candidates.times, time => adopt({ time }))}
      {suggestions(label("집결 장소", "Meeting place"), candidates.places, place => adopt({ place }))}
      {suggestions(label("원문 거리 (km)", "Source distance (km)"), candidates.distances, distanceKm => apply({ distanceKm }))}
      {suggestions(label("평균 속도", "Average speed"), candidates.speeds, pace => apply({ pace }))}
      {suggestions(label("정원", "Capacity"), candidates.capacities, capacity => apply({ capacity }))}
    </>}
  </Stack>;
}

export function MeetingSourceReview({ source, english, direct, onDirectChange, confirmed, onConfirm, onCapacity, draft }: {
  source: MeetingSourceDraft;
  english: boolean;
  direct: boolean;
  confirmed: boolean;
  onConfirm: (checked: boolean) => void;
  onCapacity: (capacity: number) => void;
  onDirectChange: (direct: boolean) => void;
  draft: Meeting;
}) {
  const label = (ko: string, en: string) => english ? en : ko;
  const modeId = useId();
  const checkId = useId();
  const directConfirmation = label("같은 회차에 외부 접수를 받지 않는 것을 확인했습니다.", "I confirmed this departure is not accepting external registrations.");
  const capacityId = useId();
  const { reservationStatus, scheduleStatus } = source.snapshot.fields;
  const past = isMeetingStartNotFuture(draft.date, draft.time);
  return <Stack>
    {source.source.kind === "tour08" ? <Text as="p">{label("외부 모집 유지", "Keep external registration")}</Text> :
    <Field htmlFor={modeId} label={label("참가 신청 방식", "Registration method")}>
      <Select id={modeId} value={direct ? "direct" : "external"} onChange={event => onDirectChange(event.target.value === "direct")}>
        <option value="external">{label("외부 모집 유지", "Keep external registration")}</option>
        <option value="direct" disabled={reservationStatus === "open"}>{label("오라이더에서 직접 모집", "Register in O-Rider")}</option>
      </Select>
    </Field>}
    {direct && <><Field htmlFor={capacityId} label={label("정원", "Capacity")}>
      <Input id={capacityId} type="number" min={1} max={200} value={draft.capacity || ""} onChange={event => onCapacity(Number(event.target.value))} />
    </Field><label htmlFor={checkId}><Checkbox id={checkId} aria-label={directConfirmation} checked={confirmed}
      onChange={event => onConfirm(event.target.checked)} />{" "}
      {directConfirmation}
    </label></>}
    {scheduleStatus === "cancellation_reported" && <Text as="p">{label("원문에 취소가 표시돼 있어요.", "The source reports this meeting as cancelled.")}</Text>}
    {reservationStatus === "closed" && <Text as="p">{label("외부 모집 마감", "External registration closed")}</Text>}
    {reservationStatus === "unknown" && <Text as="p">{label("외부 모집 상태 미확인", "External registration status unconfirmed")}</Text>}
    {past && <Text as="p">{label("출발 시각이 지난 모임입니다.", "The start time has passed.")}</Text>}
    {!direct && !past && reservationStatus === "open" && scheduleStatus !== "cancellation_reported" &&
      <a href={source.source.url} target="_blank" rel="noopener noreferrer">{label("외부 신청처", "External registration")}</a>}
    <a href={source.source.url} target="_blank" rel="noopener noreferrer">{label("원문 보기", "View source")}</a>
    <Text as="p" variant="bodySmall">{label("공개 범위 · 클럽 회원", "Visibility · Club members")}</Text>
    {(!draft.place || !draft.time || !draft.date || (direct && !draft.capacity)) &&
      <Text as="p" variant="bodySmall" tone="secondary">{label("미정 항목을 확인해주세요.", "Check any unconfirmed fields.")}</Text>}

  </Stack>;
}
