import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Field, Input, Stack, Textarea } from "../../theme";
import type { Tour08Draft, Tour08Schedule } from "./tour08Source";

const scheduleFields = [
  ["trainDeparture", "datetime-local"],
  ["trainArrival", "datetime-local"],
  ["rideStart", "datetime-local"],
  ["rideStartPlace", "text"],
  ["rideReturn", "datetime-local"],
  ["regroupPlace", "text"],
  ["returnTrain", "datetime-local"],
  ["courseCandidate", "text"],
] as const;

export function Tour08ScheduleReview({ draft, schedule, onChange, error }: {
  draft?: Tour08Draft;
  schedule: Tour08Schedule;
  onChange: (field: keyof Tour08Schedule, value: string) => void;
  error?: "requiredSchedule" | "returnOrder";
}) {
  const { t, i18n } = useTranslation("clubMeeting", { keyPrefix: "tour08" });
  const id = useId();
  const fields = draft?.snapshot.fields;
  return (
    <Stack>
      {draft ? (
        <Stack>
          <strong>{fields?.title}</strong>
          <div>{t("departureSummary", { date: fields?.dates?.[0], number: draft.source.selNum })}</div>
          <div>{t(`reservation.${fields?.reservationStatus ?? "unknown"}`)}</div>
          {fields?.meetingPlace && <div>{t("providerMeetingPlace", { place: fields.meetingPlace })}</div>}
          {fields?.courseSummary && fields.courseSummary !== schedule.courseCandidate && (
            <div>{t("providerCourse", { course: fields.courseSummary })}</div>
          )}
          <div>{t("checkedAt", { date: new Date(draft.snapshot.checkedAt).toLocaleString(i18n.language, { timeZone: "Asia/Seoul" }) })}</div>
          {(draft.warnings.length > 0 || fields?.scheduleStatus === "cancellation_reported") && <Alert variant="warning">{t("providerWarning")}</Alert>}
          <a href={draft.source.url} target="_blank" rel="noreferrer">{t("externalBooking")}</a>
        </Stack>
      ) : (
        <>
          <Alert variant="warning">{t("unverified")}</Alert>
          <Field label={t("departureDate")} htmlFor={id + "-date"}>
            <Input id={id + "-date"} type="date" value={schedule.departureDate} onChange={(event) => onChange("departureDate", event.target.value)} />
          </Field>
        </>
      )}
      <Field label={t("timetable")} htmlFor={id + "-timetable"}>
        <Textarea id={id + "-timetable"} rows={4} maxLength={4000} value={schedule.timetable} onChange={(event) => onChange("timetable", event.target.value)} />
      </Field>
      <div>{t("seoulTime")}</div>
      {scheduleFields.map(([field, type]) => (
        <Field key={field} label={t(field)} htmlFor={id + field}>
          <Input id={id + field} type={type} maxLength={300} value={schedule[field]}
            onChange={(event) => onChange(field, event.target.value)} />
        </Field>
      ))}
      {error && <Alert variant="danger">{t(error)}</Alert>}
    </Stack>
  );
}
