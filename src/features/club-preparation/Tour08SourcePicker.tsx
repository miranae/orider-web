import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import type {
  ClubMeetingSourceResult, ExistingClubMeetingSource, GetClubMeetingSourceDraft,
} from "../../services/clubMeetingSourceContract";
import { Alert, Button, Field, Input, Select, Stack } from "../../theme";
import { Tour08ScheduleReview } from "./Tour08ScheduleReview";
import { readTour08Recovery, selectTour08Departure, writeTour08Recovery } from "./tour08Recovery";
import {
  emptyTour08Schedule, matchesTour08Draft, parseTour08Source, reviewTour08Schedule,
  type Tour08Draft, type Tour08Review, type Tour08Selection,
} from "./tour08Source";

interface Tour08SourcePickerProps {
  userId: string;
  groupId: string;
  getSourceDraft: GetClubMeetingSourceDraft;
  onReview: (review: Tour08Review) => void;
  onExisting: (meeting: ExistingClubMeetingSource, selection: Tour08Selection) => void;
  onCancel: () => void;
}

type DepartureList = Extract<ClubMeetingSourceResult, { result: "selection_required" }>;
type LookupIssue = { message: string; retry: boolean; manual: boolean };

function lookupIssue(error: unknown): LookupIssue {
  const failure = error as { code?: string; details?: { reason?: string }; message?: string } | null;
  switch (failure?.code) {
    case "functions/unauthenticated":
    case "functions/permission-denied":
      return { message: "membership", retry: true, manual: false };
    case "functions/invalid-argument":
      return { message: "invalidSelection", retry: false, manual: false };
    case "functions/failed-precondition":
      if (failure.details?.reason !== "SOURCE_REFRESH_REQUIRED") {
        return { message: "linkConflict", retry: false, manual: false };
      }
      break;
  }
  if (failure?.message === "account_changed") return { message: "membership", retry: false, manual: false };
  return { message: "lookupFailed", retry: true, manual: true };
}

export function Tour08SourcePicker(props: Tour08SourcePickerProps) {
  return <Picker key={JSON.stringify([props.userId, props.groupId])} {...props} />;
}

function Picker({ userId, groupId, getSourceDraft, onReview, onExisting, onCancel }: Tour08SourcePickerProps) {
  const { t, i18n } = useTranslation("clubMeeting", { keyPrefix: "tour08" });
  const id = useId();
  const services = useFirebaseServices();
  const [initial] = useState(() => readTour08Recovery(userId, groupId));
  const [recovery, setRecovery] = useState(initial.recovery);
  const [storageFailed, setStorageFailed] = useState(!!initial.readError);
  const [departures, setDepartures] = useState<DepartureList>();
  const [draft, setDraft] = useState<Tour08Draft>();
  const [issue, setIssue] = useState<LookupIssue>();
  const [manual, setManual] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reviewError, setReviewError] = useState<"requiredSchedule" | "returnOrder">();
  const request = useRef(0);
  useLayoutEffect(() => () => { request.current++; }, []);
  useEffect(() => {
    if (initial.readError) {
      logClientError("Tour08SourcePicker.readDraft", new Error("Tour08 draft storage read failed"),
        { errorName: initial.readError }, services);
    }
  }, [initial.readError, services]);
  useEffect(() => {
    if (initial.readError && recovery === initial.recovery) return;
    try {
      writeTour08Recovery(userId, groupId, recovery);
      setStorageFailed(false);
    } catch (failure) {
      logClientError("Tour08SourcePicker.writeDraft", new Error("Tour08 draft storage write failed"),
        { errorName: failure instanceof Error ? failure.name : "UnknownError" }, services);
      setStorageFailed(true);
    }
  }, [recovery, initial, userId, groupId, services]);

  const product = parseTour08Source(recovery.url);
  const selected = product?.selNum ?? recovery.selected;
  const selection = product && { ...product, selNum: selected || undefined };
  const editsKey = selection && `${selection.goodsNum}:${selected}`;
  const scheduleFields = draft?.snapshot.fields;
  const schedule = {
    ...emptyTour08Schedule,
    departureDate: departures?.departures.find((departure) => departure.selNum === selected)?.date ?? "",
    courseCandidate: scheduleFields?.courseSummary ?? "",
    ...(editsKey ? recovery.edits[editsKey] : undefined),
    ...(scheduleFields?.dates?.[0] ? { departureDate: scheduleFields.dates[0] } : {}),
  };

  function resetReview() {
    request.current++;
    setDraft(undefined);
    setIssue(undefined);
    setManual(false);
    setLoading(false);
    setReviewError(undefined);
  }

  async function lookup(target: Tour08Selection | undefined) {
    if (!target) {
      setIssue({ message: "invalidUrl", retry: false, manual: false });
      return;
    }
    if (product?.selNum) {
      // Commit edits when the explicit URL is submitted, after its departure number is complete.
      setRecovery(previous => selectTour08Departure(
        { ...previous, url: target.url }, previous.url, previous.selected,
      ));
    }
    const current = ++request.current;
    const viewer = services.auth?.currentUser;
    setLoading(true);
    setIssue(undefined);
    setDraft(undefined);
    let result: ClubMeetingSourceResult;
    try {
      result = await getSourceDraft({
        groupId, url: target.url, ...(target.selNum ? { selNum: target.selNum } : {}),
      });
    } catch (error) {
      if (request.current === current) {
        const next = lookupIssue(error);
        logClientError("Tour08SourcePicker.lookup", new Error("Tour08 source lookup failed"),
          { reason: next.message }, services, viewer);
        setIssue(next);
        if (!next.manual) setManual(false);
        setLoading(false);
      }
      return;
    }
    if (request.current !== current) return;
    setLoading(false);
    if (result.result === "unavailable") {
      logClientError("Tour08SourcePicker.lookup", new Error("Tour08 source unavailable"),
        { reason: result.reason }, services, viewer);
      setIssue({ message: `unavailable.${result.reason}`, retry: result.retryable, manual: result.manualCompletion });
      if (!result.manualCompletion) setManual(false);
      return;
    }
    if (result.result === "selection_required" && !target.selNum && result.source.kind === "tour08"
      && result.source.goodsNum === target.goodsNum && result.source.url === target.url) {
      setDepartures(result);
      setRecovery(previous => ({
        ...previous,
        selected: result.departures.some(departure => departure.selNum === previous.selected) ? previous.selected : "",
      }));
      setManual(false);
      if (!result.departures.length) setIssue({ message: "emptyDepartures", retry: true, manual: true });
      return;
    }
    if (result.result === "existing" && target.selNum && result.eventId) {
      setManual(false);
      onExisting(result, target);
      return;
    }
    if (result.result === "draft" && matchesTour08Draft(result, target)) {
      setDraft(result);
      setManual(false);
      return;
    }
    logClientError("Tour08SourcePicker.lookup", new Error("Tour08 source response did not match the selection"),
      undefined, services, viewer);
    setIssue({ message: "invalidSelection", retry: true, manual: true });
  }

  function continueReview() {
    if (!draft) return;
    const reviewed = reviewTour08Schedule(schedule);
    if (reviewed.error) {
      setReviewError(reviewed.error);
      return;
    }
    onReview({ draft, schedule: reviewed.schedule });
  }

  return (
    <Stack>
      <Field label={t("url")} htmlFor={id + "-url"}>
        <Input id={id + "-url"} type="url" maxLength={2048} value={recovery.url}
          invalid={issue?.message === "invalidUrl"} onChange={(event) => {
            resetReview();
            setDepartures(undefined);
            const url = event.target.value;
            setRecovery(previous => ({ ...previous, url, selected: "" }));
          }} />
      </Field>
      {!draft && !manual && departures && (
        <>
          <strong>{departures.title}</strong>
          <div>{t("checkedAt", { date: new Date(departures.checkedAt).toLocaleString(i18n.language, { timeZone: "Asia/Seoul" }) })}</div>
          <Field label={t("departure")} htmlFor={id + "-departure"}>
            <Select id={id + "-departure"} value={selected} onChange={(event) => {
              resetReview();
              const departure = event.target.value;
              setRecovery(previous => selectTour08Departure(previous, previous.url, departure));
            }}>
              <option value="">{t("selectDeparture")}</option>
              {departures.departures.map((departure) => (
                <option key={departure.selNum} value={departure.selNum}>
                  {t("departureOption", { date: departure.date, number: departure.selNum, status: t(`reservation.${departure.reservationStatus}`) })}
                </option>
              ))}
            </Select>
          </Field>
        </>
      )}
      {issue && <Alert variant="warning">{t(issue.message)}</Alert>}
      {storageFailed && <Alert variant="warning">{t("storageFailed")}</Alert>}
      {(draft || manual) && <Tour08ScheduleReview draft={draft} schedule={schedule} error={reviewError}
        onChange={(field, value) => {
          if (!editsKey) return;
          setRecovery(previous => ({ ...previous, edits: {
            ...previous.edits, [editsKey]: { ...previous.edits[editsKey], [field]: value },
          } }));
          setReviewError(undefined);
        }} />}
      <Stack direction="row" wrap>
        {draft && <Button type="button" variant="primary" onClick={continueReview}>{t("continueReview")}</Button>}
        {!draft && (!issue || issue.retry) && (
          <Button type="button" variant="primary" loading={loading} disabled={!!departures?.departures.length && !selected}
            onClick={() => void lookup(selection)}>
            {t(issue || manual ? "retry" : departures ? "confirmDeparture" : "lookup")}
          </Button>
        )}
        {issue?.manual && !manual &&
          <Button type="button" variant="secondary" onClick={() => setManual(true)}>{t("manual")}</Button>}
        {(draft || manual || departures || issue) &&
          <Button type="button" variant="ghost" onClick={() => {
            const wasReviewing = !!draft || manual;
            resetReview();
            if (!wasReviewing) setDepartures(undefined);
          }}>{t("back")}</Button>}
        <Button type="button" variant="ghost" onClick={() => { resetReview(); onCancel(); }}>{t("cancel")}</Button>
      </Stack>
    </Stack>
  );
}
