import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { LocalizedLink } from "../../components/LocalizedLink";
import { clubMeetingAuthoring } from "../../services/clubMeetings";
import { logClientError } from "../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { Alert, Button, Stack } from "../../theme/components";
import { useClubMeetingsApi } from "./useClubMeetingsApi";
import { IndoorFollowUpCourseChanged, indoorFollowUpSource, normalizeIndoorFollowUp, validateFollowUpCourse, type ReadIndoorConversionAccess } from "./indoorFollowUp";
import {
  newIndoorFollowUpRequest, updateIndoorFollowUpRequest, type IndoorFollowUpRequest,
} from "./indoorFollowUpRequest";
import { applyCourseRoute, type OfficialRouteCheck } from "./indoorCourseCatalog";
import MeetingForm from "./MeetingForm";
import { newIndoorFollowUp } from "./meetingCopy";
import { draftScope, readDraft, writeDraft } from "./meetingDrafts";
import { clearCourse } from "./meetingCoursePlan";
import { meetingErrorMessage } from "./meetingMessages";
import { isMeetingStartNotFuture, meetingDateTimeLabel, SERVER_START_NOT_FUTURE_MESSAGE } from "./meetingSchedule";
import type { Meeting } from "./domain";

type Props = Pick<ComponentProps<typeof MeetingForm>, "state" | "onClose" | "english"> & {
  uid: string;
  groupId: string;
  eventId: string;
  source: NonNullable<ReturnType<typeof indoorFollowUpSource>>;
  readConversion: ReadIndoorConversionAccess;
  onOpen: (eventId: string) => void;
};

export default function IndoorFollowUpForm({ uid, groupId, eventId, source, readConversion, onOpen, ...form }: Props) {
  const { t, i18n } = useTranslation("clubMeeting");
  const { createClubMeeting, getClubMeetingSnapshot } = useClubMeetingsApi();
  const services = useFirebaseServices();
  const { auth } = services;
  const scope = [uid, groupId, eventId, "indoor"].map(encodeURIComponent).join(".");
  const [request, setRequest] = useState<IndoorFollowUpRequest>();
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const running = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void updateIndoorFollowUpRequest(scope, existing => existing ?? newIndoorFollowUpRequest()).then(
      value => { if (current) setRequest(value); },
      failure => {
        if (!current) return;
        logClientError("IndoorFollowUpForm.restoreRequest", new Error("Indoor request recovery failed"),
          { code: firebaseDiagnosticCode(failure) }, services, viewer);
        setError(t("indoorFollowUp.storage"));
      },
    );
    return () => { current = false; };
  }, [scope, attempt, t, services]);

  const perform = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : t("indoorFollowUp.storage"));
    } finally {
      running.current = false;
      if (active.current) setBusy(false);
    }
  };

  const prepareSave = async (current: IndoorFollowUpRequest, candidate?: Meeting, originalCourseId?: string) => {
    const viewer = auth.currentUser;
    const checkViewer = () => {
      if (!active.current || !viewer || viewer.uid !== uid || auth.currentUser !== viewer) {
        throw new Error(t("indoorFollowUp.unavailable"));
      }
    };
    const persist = async (update: (existing: IndoorFollowUpRequest) => IndoorFollowUpRequest) => {
      try {
        return await updateIndoorFollowUpRequest(scope, existing => {
          if (existing?.id !== current.id) throw new Error(t("indoorFollowUp.conflict"));
          return update(existing);
        });
      } catch (failure) {
        if (failure instanceof Error && failure.message === t("indoorFollowUp.conflict")) throw failure;
        logClientError("IndoorFollowUpForm.persist", new Error("Indoor request storage failed"),
          { code: firebaseDiagnosticCode(failure) }, services, viewer);
        throw new Error(t("indoorFollowUp.storage"));
      }
    };

    checkViewer();
    const latest = await persist(existing => existing);
    checkViewer();
    if (latest.eventId) {
      if (candidate && JSON.stringify(latest.meeting) !== JSON.stringify(candidate)) {
        throw new Error(t("indoorFollowUp.conflict"));
      }
      setRequest(latest);
      onOpen(latest.eventId);
      return;
    }

    let fresh: Awaited<ReturnType<typeof getClubMeetingSnapshot>>;
    try {
      fresh = await getClubMeetingSnapshot(eventId);
    } catch (failure) {
      logClientError("IndoorFollowUpForm.checkSource", new Error("Indoor source lookup failed"),
        { code: firebaseDiagnosticCode(failure) }, services, viewer);
      throw new Error(meetingErrorMessage(failure, Boolean(form.english)));
    }
    checkViewer();
    const verified = indoorFollowUpSource(fresh, groupId, eventId, true, readConversion);
    if (!verified || verified.provider !== source.provider) throw new Error(t("indoorFollowUp.unavailable"));

    const meeting = candidate ?? latest.meeting;
    if (!meeting) throw new Error(t("indoorFollowUp.storage"));
    const id = meeting.courseSource?.kind === "builtin" ? meeting.courseSource.id : undefined;
    const originalId = candidate ? originalCourseId : latest.originalCourseId;
    if (originalId && verified.builtinCourseId !== originalId) {
      throw new IndoorFollowUpCourseChanged(t("indoorFollowUp.courseChanged"));
    }
    let checked: Meeting;
    try {
      checked = (await validateFollowUpCourse(meeting, id, services)).meeting;
    } catch (failure) {
      logClientError("IndoorFollowUpForm.checkCourse", new Error("Indoor course lookup failed"),
        { code: firebaseDiagnosticCode(failure) }, services, viewer);
      throw new Error(t("journey.courseRetry"));
    }
    if (!checked.courseSource || checked.courseTrack !== meeting.courseTrack) {
      throw new IndoorFollowUpCourseChanged(t("indoorFollowUp.courseChanged"));
    }
    if (candidate) {
      try {
        // Validate locally before reserving an immutable payload in IndexedDB.
        clubMeetingAuthoring(checked);
        if (isMeetingStartNotFuture(checked.date, checked.time)) {
          throw Object.assign(new Error(SERVER_START_NOT_FUTURE_MESSAGE), { code: "functions/invalid-argument" });
        }
      } catch (failure) {
        throw new Error(meetingErrorMessage(failure, Boolean(form.english)));
      }
    }
    checkViewer();

    const submission = await persist(existing => {
      if (existing.meeting && candidate && JSON.stringify(existing.meeting) !== JSON.stringify(checked)) {
        throw new Error(t("indoorFollowUp.conflict"));
      }
      if (existing.eventId) return existing;
      return { ...existing, meeting: existing.meeting ?? checked, originalCourseId: originalId,
        attempts: (existing.attempts ?? 0) + 1 };
    });
    checkViewer();
    if (submission.eventId) {
      setRequest(submission);
      onOpen(submission.eventId);
      return;
    }

    setError("");
    setRequest(submission);
    let result: { eventId: string };
    try {
      result = await createClubMeeting(groupId, submission.meeting ?? checked, submission.id);
    } catch (failure) {
      const code = firebaseDiagnosticCode(failure);
      logClientError("IndoorFollowUpForm.create", new Error("Indoor meeting creation failed"), { code }, services, viewer);
      const message = meetingErrorMessage(failure, Boolean(form.english));
      const submittedMeeting = submission.meeting ?? checked;
      // The server checks the start time before looking up an existing request.
      const possiblyCreated = submission.attempts !== 1 && (
        (failure as { message?: string } | null)?.message === SERVER_START_NOT_FUTURE_MESSAGE ||
        isMeetingStartNotFuture(submittedMeeting.date, submittedMeeting.time)
      );
      if ((code === "invalid-argument" || code === "functions/invalid-argument") && !possiblyCreated) {
        const next = await persist(existing => {
          // A prior or concurrent send may already have created the meeting.
          if (existing.eventId || existing.attempts !== submission.attempts) return existing;
          const reset = newIndoorFollowUpRequest();
          const suffix = draftScope(newIndoorFollowUp(""), false);
          const prior = readDraft(`${scope}.${existing.id}.${suffix}`);
          const [duration, ...description] = submittedMeeting.description.split("\n\n");
          const minutes = duration?.match(/\d+/)?.[0];
          const hasDuration = minutes && duration === t("indoorFollowUp.durationText", { count: Number(minutes) });
          const fallback = hasDuration ? { ...submittedMeeting, description: description.join("\n\n") } : submittedMeeting;
          writeDraft(`${scope}.${reset.id}.${suffix}`, prior.meeting ?? fallback, undefined, undefined,
            prior.meeting ? prior.indoorMinutes : hasDuration ? minutes : undefined,
            prior.meeting ? prior.originalIndoorCourseId : existing.originalCourseId);
          return reset;
        });
        if (active.current && auth.currentUser === viewer) {
          setRequest(next);
          if (next.eventId) {
            onOpen(next.eventId);
            return;
          }
        }
      }
      throw new Error(message);
    }
    const complete = await persist(existing => ({ ...existing, eventId: result.eventId }));
    if (active.current && auth.currentUser === viewer) {
      setRequest(complete);
      onOpen(result.eventId);
    }
  };

  if (!request) return error
    ? <ErrorState title={error} onRetry={() => { setError(""); retry(value => value + 1); }} />
    : <LoadingSkeleton kind="list" count={3} />;

  if (request.eventId) return <Stack>
    <Alert variant="success">{t("clubMeetingPageCopy.created")}</Alert>
    <Button variant="primary" onClick={() => onOpen(request.eventId!)}>{t("indoorFollowUp.open")}</Button>
    <Button loading={busy} onClick={() => void perform(async () => {
      const next = await updateIndoorFollowUpRequest(scope, current =>
        current && current.id !== request.id ? current : newIndoorFollowUpRequest());
      if (active.current) setRequest(next);
    })}>{t("indoorFollowUp.next")}</Button>
    {error && <Alert variant="danger">{error}</Alert>}
  </Stack>;

  if (request.meeting) return <Stack>
    <h2>{request.meeting.title}</h2>
    <p>{meetingDateTimeLabel(request.meeting.date, request.meeting.time, i18n.language)} · {request.meeting.courseSource?.name}</p>
    <p>{t("indoorFollowUp.pending")}</p>
    <LocalizedLink to={`/club/${groupId}/events`}>{t("clubMeetingPageCopy.meetings")}</LocalizedLink>
    {error && <Alert variant="danger">{error}</Alert>}
    <Button variant="primary" loading={busy} onClick={() => void perform(() => prepareSave(request))}>
      {t("indoorFollowUp.retrySave")}
    </Button>
  </Stack>;

  return <Stack>
    <Alert variant="info">
      {source.title} · {meetingDateTimeLabel(source.date, source.time, i18n.language)} · {t(`indoorFollowUp.status.${source.status}`)}
      <br />{t("indoorFollowUp.independent")}
    </Alert>
    {error && <Alert variant="danger">{error}</Alert>}
    <IndoorCourseDraft key={request.id} {...form}
      title={t("indoorFollowUp.title", { title: source.title }).slice(0, 300)}
      builtinCourseId={source.builtinCourseId}
      previousCourse={source.previousCourse}
      draftNamespace={`${scope}.${request.id}`}
      onSave={(meeting, _revision, originalCourseId) => prepareSave(request, meeting, originalCourseId)} />
  </Stack>;
}

function IndoorCourseDraft({ title, builtinCourseId, previousCourse, draftNamespace, ...form }: Pick<
  ComponentProps<typeof MeetingForm>, "state" | "english" | "onClose" | "onSave"
> & { title: string; builtinCourseId?: string; previousCourse?: Meeting; draftNamespace: string }) {
  const { t } = useTranslation("clubMeeting");
  const services = useFirebaseServices();
  const [seed] = useState(() => {
    const initial = newIndoorFollowUp(title);
    const recovered = readDraft(`${draftNamespace}.${draftScope(initial, false)}`);
    const previous = previousCourse?.courseSource?.id === builtinCourseId && previousCourse
      ? { ...applyCourseRoute(initial, previousCourse), courseReady: true } : undefined;
    const meeting = recovered.meeting ? normalizeIndoorFollowUp(recovered.meeting) : previous ?? initial;
    const originalId = recovered.meeting ? recovered.originalIndoorCourseId : builtinCourseId;
    const selectedId = meeting.courseSource?.kind === "builtin" ? meeting.courseSource.id : undefined;
    const id = originalId
      ? (originalId === builtinCourseId ? originalId : undefined)
      : selectedId;
    return { meeting, id, originalId, previous };
  });
  const [checked, setChecked] = useState<OfficialRouteCheck>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    const viewer = services.auth.currentUser;
    void validateFollowUpCourse(seed.meeting, seed.id, services, seed.previous).then(
      value => { if (current) setChecked(value); },
      failure => {
        if (!current) return;
        logClientError("IndoorCourseDraft.load", new Error("Indoor course lookup failed"),
          { code: firebaseDiagnosticCode(failure) }, services, viewer);
        setFailed(true);
      },
    );
    return () => { current = false; };
  }, [seed, attempt, services]);
  if (!checked) return failed ? <Stack>
    <ErrorState title={t("journey.courseRetry")} onRetry={() => { setFailed(false); retry(value => value + 1); }} />
    <Button onClick={() => setChecked({ meeting: clearCourse(seed.meeting) })}>{t("journey.skipCourse")}</Button>
  </Stack> : <LoadingSkeleton kind="list" count={3} />;
  return <MeetingForm {...form} initial={checked.meeting} draftNamespace={draftNamespace} indoorFollowUp
    routeChoice={checked.choice} routeCompareFailed={checked.compareFailed}
    initialOriginalCourseId={checked.meeting.courseSource?.id === seed.originalId ? seed.originalId : undefined} />;
}
