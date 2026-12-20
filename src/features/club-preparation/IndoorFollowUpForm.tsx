import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { Alert, Button, Stack } from "../../theme/components";
import { useClubMeetingsApi } from "./useClubMeetingsApi";
import { IndoorFollowUpCourseChanged, indoorFollowUpSource, normalizeIndoorFollowUp, validateFollowUpCourse, type ReadIndoorConversionAccess } from "./indoorFollowUp";
import {
  newIndoorFollowUpRequest, updateIndoorFollowUpRequest, type IndoorFollowUpRequest,
} from "./indoorFollowUpRequest";
import MeetingForm from "./MeetingForm";
import { newIndoorFollowUp } from "./meetingCopy";
import { draftScope, readDraft } from "./meetingDrafts";
import { clearCourse } from "./meetingCoursePlan";
import { meetingErrorMessage } from "./meetingMessages";
import { meetingDateTimeLabel } from "./meetingSchedule";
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
  const { auth } = useFirebaseServices();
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
    void updateIndoorFollowUpRequest(scope, existing => existing ?? newIndoorFollowUpRequest()).then(
      value => { if (current) setRequest(value); },
      () => { if (current) setError(t("indoorFollowUp.storage")); },
    );
    return () => { current = false; };
  }, [scope, attempt, t]);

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
        throw new Error(failure instanceof Error && failure.message === t("indoorFollowUp.conflict")
          ? failure.message : t("indoorFollowUp.storage"));
      }
    };

    checkViewer();
    const latest = await persist(existing => existing);
    checkViewer();
    if (latest.eventId) {
      setRequest(latest);
      onOpen(latest.eventId);
      return;
    }

    let fresh: Awaited<ReturnType<typeof getClubMeetingSnapshot>>;
    try {
      fresh = await getClubMeetingSnapshot(eventId);
    } catch (failure) {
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
      checked = await validateFollowUpCourse(meeting, id);
    } catch {
      throw new Error(t("journey.courseRetry"));
    }
    if (!checked.courseSource || checked.courseTrack !== meeting.courseTrack) {
      throw new IndoorFollowUpCourseChanged(t("indoorFollowUp.courseChanged"));
    }
    checkViewer();

    const submission = await persist(existing => {
      if (existing.eventId) return existing;
      if (existing.meeting && candidate && JSON.stringify(existing.meeting) !== JSON.stringify(checked)) {
        throw new Error(t("indoorFollowUp.conflict"));
      }
      return existing.meeting ? existing : { id: current.id, meeting: checked, originalCourseId };
    });
    checkViewer();
    if (submission.eventId) {
      setRequest(submission);
      onOpen(submission.eventId);
      return;
    }

    setRequest(submission);
    let result: { eventId: string };
    try {
      result = await createClubMeeting(groupId, submission.meeting ?? checked, submission.id);
    } catch (failure) {
      throw new Error(meetingErrorMessage(failure, Boolean(form.english)));
    }
    const complete = await persist(existing => ({ id: existing.id, eventId: result.eventId }));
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
    <IndoorCourseDraft key={request.id} {...form}
      title={t("indoorFollowUp.title", { title: source.title }).slice(0, 300)}
      builtinCourseId={source.builtinCourseId}
      draftNamespace={`${scope}.${request.id}`}
      onSave={async (meeting, _revision, originalCourseId) => {
        try {
          await prepareSave(request, meeting, originalCourseId);
        } catch (failure) {
          if (active.current) setError(failure instanceof Error ? failure.message : t("indoorFollowUp.storage"));
          throw failure;
        }
      }} />
  </Stack>;
}

function IndoorCourseDraft({ title, builtinCourseId, draftNamespace, ...form }: Pick<
  ComponentProps<typeof MeetingForm>, "state" | "english" | "onClose" | "onSave"
> & { title: string; builtinCourseId?: string; draftNamespace: string }) {
  const { t } = useTranslation("clubMeeting");
  const [seed] = useState(() => {
    const initial = newIndoorFollowUp(title);
    const recovered = readDraft(`${draftNamespace}.${draftScope(initial, false)}`);
    const meeting = recovered.meeting ? normalizeIndoorFollowUp(recovered.meeting) : initial;
    const originalId = recovered.meeting ? recovered.originalIndoorCourseId : builtinCourseId;
    const selectedId = meeting.courseSource?.kind === "builtin" ? meeting.courseSource.id : undefined;
    const id = originalId
      ? (originalId === builtinCourseId ? originalId : undefined)
      : selectedId;
    return { meeting, id, originalId };
  });
  const [initial, setInitial] = useState<Meeting>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let current = true;
    void validateFollowUpCourse(seed.meeting, seed.id).then(
      value => { if (current) setInitial(value); },
      () => { if (current) setFailed(true); },
    );
    return () => { current = false; };
  }, [seed, attempt]);
  if (!initial) return failed ? <Stack>
    <ErrorState title={t("journey.courseRetry")} onRetry={() => { setFailed(false); retry(value => value + 1); }} />
    <Button onClick={() => setInitial(clearCourse(seed.meeting))}>{t("journey.skipCourse")}</Button>
  </Stack> : <LoadingSkeleton kind="list" count={3} />;
  return <MeetingForm {...form} initial={initial} draftNamespace={draftNamespace} indoorFollowUp
    initialOriginalCourseId={initial.courseSource?.id === seed.originalId ? seed.originalId : undefined} />;
}
