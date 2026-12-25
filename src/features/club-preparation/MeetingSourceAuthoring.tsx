import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { LARA_CAFE_ID, laraArticleUrl } from "@shared/laraMeetingSource";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useLocation } from "react-router-dom";
import { rememberLaraMeeting } from "./meetingRegistration";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import { logClientError } from "../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { getClubMeetingSourceDraft, type CreateMeetingFromSourceRequest, type MeetingSourceResponse } from "../../services/clubMeetingSource";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { Button, Stack, Text } from "../../theme/components";
import type { Meeting, State } from "./domain";
import MeetingForm from "./MeetingForm";
import { useClubMeetingsApi } from "./useClubMeetingsApi";
import { clubMeetingAuthoring } from "../../services/clubMeetings";
import {
  draftScope, draftVersion, finishSourceSubmission, forgetSourceCancellation, preserveSourceSubmission, readSourceCancellation,
  readSourceSubmission, recoverySourceDraftNamespace, rememberSourceCancellation, sourceMeetingDraftNamespace,
} from "./meetingDrafts";
import { sourceSubmissionFailure, type SourceSubmission } from "./meetingSourceSubmission";
import { newClubMeeting } from "./meetingCopy";
import { meetingFromSource } from "./meetingSourceCandidates";

export default function MeetingSourceAuthoring({ groupId, uid, articleId, selectedDate, kindId, state, english, onClose }: {
  groupId: string;
  uid: string;
  articleId: string;
  selectedDate?: string;
  kindId: string;
  state: State;
  english: boolean;
  onClose: () => void;
}) {
  const services = useFirebaseServices();
  const navigate = useLocalizedNavigate();
  const cafeReturn = useLocation().state?.cafeReturn;
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{ attempt: number; response: MeetingSourceResponse }>();
  const [failure, setFailure] = useState<number>();
  const refresh = () => setAttempt(value => value + 1);
  const url = laraArticleUrl(articleId);

  useEffect(() => {
    let active = true;
    const viewer = services.auth.currentUser;
    void getClubMeetingSourceDraft({ groupId, url }, services).then(response => {
      if (active && services.auth.currentUser === viewer && viewer?.uid === uid) setResolved({ attempt, response });
    }).catch((error: unknown) => {
      if (!active || services.auth.currentUser !== viewer) return;
      setFailure(attempt);
      if (error instanceof Error && error.message === "account_changed") return;
      const code = error instanceof Error && error.message === "meeting_source_mismatch"
        ? "source-mismatch" : error instanceof Error && error.name === "ZodError"
          ? "invalid-response" : firebaseDiagnosticCode(error);
      logClientError("MeetingSourceAuthoring.load", new Error("Meeting source lookup failed"), { groupId, code }, services, viewer);
    });
    return () => { active = false; };
  }, [attempt, groupId, services, uid, url]);

  const response = resolved?.response;
  const sourceKey = `lara:${LARA_CAFE_ID}:${articleId}`;
  const complete = useCallback((eventId: string, existing: boolean) => {
    rememberLaraMeeting(uid, groupId, articleId, eventId);
    navigate(`/club/${groupId}/meetings/${eventId}`, { replace: true, state: { cafeReturn, sourceMeetingExisting: existing } });
  }, [articleId, cafeReturn, groupId, navigate, uid]);
  return <ResolvedMeetingSource groupId={groupId} uid={uid} state={state} english={english}
    onClose={onClose} onComplete={complete} refresh={refresh} response={response}
    selectedDate={selectedDate} url={url} sourceKey={sourceKey} loading={resolved?.attempt !== attempt}
    failed={failure === attempt} initial={response?.result === "draft" ? meetingFromSource(response, kindId) : undefined} />;
}

export function sourceDraftNamespace(uid: string, groupId: string, sourceKey: string) {
  return `source:${encodeURIComponent(uid)}.${encodeURIComponent(groupId)}.${sourceKey}`;
}

export function recoverSourceSubmission(uid: string, groupId: string, url: string, sourceKey: string, selNum?: string) {
  const namespace = sourceDraftNamespace(uid, groupId, sourceKey);
  try {
    const record = readSourceSubmission(namespace);
    if (record?.request.groupId === groupId && record.request.url === url &&
        record.scope === `${sourceMeetingDraftNamespace(namespace, record.request.selectedDate)}.${draftScope(newClubMeeting(), false)}` &&
        record.request.sourceKey === sourceKey && record.request.selNum === selNum &&
        (!selNum || record.request.registrationMode === "external") &&
        /^[\w-]{1,128}$/.test(record.request.requestId)) return record;
  } catch { /* A new submission still requires writable storage. */ }
}

export function ResolvedMeetingSource({
  groupId, uid, state, english, onClose, onComplete, refresh, response, selectedDate, url,
  sourceKey, selNum, loading, failed, initial, scheduleNote, returnAt, onRejected,
}: {
  groupId: string;
  uid: string;
  state: State;
  english: boolean;
  onClose: () => void;
  onComplete: (eventId: string, existing: boolean) => void;
  refresh: () => void;
  response?: MeetingSourceResponse;
  selectedDate?: string;
  url: string;
  sourceKey: string;
  selNum?: string;
  loading?: boolean;
  failed?: boolean;
  initial?: Meeting;
  scheduleNote?: string;
  returnAt?: string;
  onRejected?: () => void;
}) {
  const services = useFirebaseServices();
  const baseNamespace = sourceDraftNamespace(uid, groupId, sourceKey);
  const { createClubMeetingFromSource } = useClubMeetingsApi();
  const formScope = draftScope(newClubMeeting(), false);
  const [pending, setPending] = useState(() => recoverSourceSubmission(uid, groupId, url, sourceKey, selNum));
  const [cancelledDate, setCancelledDate] = useState(() => {
    try { return readSourceCancellation(baseNamespace); } catch { return undefined; }
  });
  const [denied, setDenied] = useState(false);
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // 취소 차단은 그 뒤 새로 받은 최신 원문에 취소 표시가 없을 때만 푼다. 거부 당시의 원문은 다시 판단하지 않는다(#2437).
  useEffect(() => {
    if (response?.result !== "draft" || response.freshness !== "fresh" || response.warnings.includes("STALE_CACHE") ||
      response.snapshot.fields.scheduleStatus) return;
    setCancelledDate(undefined);
    try {
      forgetSourceCancellation(baseNamespace);
    } catch { /* The current screen follows the latest source even without storage. */ }
  }, [baseNamespace, response]);
  const existingId = response?.result === "existing" ? response.eventId : undefined;
  useEffect(() => {
    const viewer = services.auth.currentUser;
    if (!existingId || viewer?.uid !== uid || services.isSessionApproved?.(viewer) === false) return;
    try {
      if (pending) finishSourceSubmission(baseNamespace, pending, true);
    } catch { /* Existing links do not require local storage. */ }
    onComplete(existingId, true);
  }, [baseNamespace, existingId, onComplete, pending, services, uid]);

  const label = (ko: string, en: string) => english ? en : ko;
  const [draftNamespace] = useState(() => recoverySourceDraftNamespace(baseNamespace, formScope, selectedDate));

  const transmit = async (submission: SourceSubmission) => {
    if (inFlight.current) return;
    const viewer = services.auth.currentUser;
    if (viewer?.uid !== uid || viewer.isAnonymous) throw new Error("account_changed");
    const current = () => active.current && services.auth.currentUser === viewer && services.isSessionApproved?.(viewer) !== false;
    inFlight.current = true;
    setSending(true);
    try {
      const result = await createClubMeetingFromSource(submission.request);
      if (!current()) return;
      try {
        finishSourceSubmission(baseNamespace, submission, true);
      } catch { /* The receipt still resolves to the same meeting on retry. */ }
      onComplete(result.eventId, result.result === "existing");
    } catch (error) {
      if (!current()) return;
      const failure = sourceSubmissionFailure(error);
      if (failure === "uncertain") {
        setPending(submission);
        return;
      }
      if (failure === "cancelled") setCancelledDate(submission.request.selectedDate);
      if (failure === "denied") setDenied(true);
      setPending(undefined);
      try {
        if (failure === "cancelled") rememberSourceCancellation(baseNamespace, submission.request.selectedDate);
        finishSourceSubmission(baseNamespace, submission, false);
      } catch { /* Keep the current screen blocked if local storage is unavailable. */ }
      if (failure === "cancelled") throw new Error(label("원문에 취소가 표시되었습니다.", "The source was marked cancelled."));
      if (failure === "rejected" && onRejected) {
        logClientError("MeetingSourceAuthoring.save", new Error("Meeting source submission rejected"), {
          code: firebaseDiagnosticCode(error),
        }, services, viewer);
        onRejected();
        return;
      }
      if (failure === "rejected") throw new Error(label(
        "원문과 입력값 또는 외부 접수 상태가 바뀌었습니다. 확인 후 다시 저장해주세요.",
        "Check the source, registration status and meeting details before saving again.",
      ));
    } finally {
      inFlight.current = false;
      if (current()) setSending(false);
    }
  };
  if (denied || response?.result === "unavailable" && response.reason === "ACCESS_DENIED") return <ErrorState title={label("모임을 만들 권한을 확인할 수 없어요.", "Meeting creation access could not be verified.")} />;
  if (pending && !existingId) return <Stack>
    <Text as="p" role="status">{label("저장 결과를 확인하지 못했어요. 같은 요청으로 결과를 다시 확인할 수 있어요.", "The save result is unknown. Retry the same request to check the result.")}</Text>
    <Button loading={sending} disabled={sending} onClick={() => void transmit(pending).catch(() => refresh())}>{label("저장 결과 확인", "Check save result")}</Button>
    <Button disabled={sending} variant="secondary" onClick={onClose}>{label("닫고 나중에 계속", "Close and continue later")}</Button>
  </Stack>;
  if (failed || response?.result === "unavailable" || response?.result === "selection_required") {
    const title = label("변환할 원문을 확인하지 못했어요.", "Could not verify the source");
    return <ErrorState title={title} onRetry={refresh} />;
  }
  if (existingId) return <Button onClick={() => onComplete(existingId, true)}>
    {label("모임 보기", "View meeting")}
  </Button>;
  if (response?.result !== "draft" || !initial) return <LoadingSkeleton kind="list" count={2} />;

  const stale = response.freshness === "stale" || response.warnings.includes("STALE_CACHE");
  const { checkedAt, fields } = response.snapshot;
  const checked = new Intl.DateTimeFormat(english ? "en" : "ko", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
  }).format(new Date(checkedAt));
  return <Stack>
    <Stack>
      <a href={response.source.url} target="_blank" rel="noopener noreferrer">{selNum ? label("여행공방 원문 열기", "Open Tour08 source") : label("카페 원문 열기", "Open cafe post")}</a>
      {response.warnings.includes("LIST_ONLY") && <Text as="p">{label("카페 일정 목록에서 확인한 정보입니다.", "Source details come from the cafe schedule.")}</Text>}
      <Text as="p" variant="caption">{label("원문 확인", "Source checked")} · {checked} KST</Text>
      {stale && <Text as="p" role="status">{label("이전 조회 결과입니다. 최신 원문을 다시 확인해주세요.", "This source is out of date. Check it again.")}</Text>}
      {fields.scheduleStatus === "cancellation_reported" &&
        <Text as="p" role="status">{label("원문에 취소로 표시된 모임입니다.", "The source reports this meeting as cancelled.")}</Text>}
      <Text as="p">{fields.reservationStatus === "closed" ? label("외부 모집 마감", "External registration closed")
        : fields.reservationStatus === "open" ? label("외부 모집 중", "External registration open")
          : label("외부 모집 상태 미확인", "External registration status unconfirmed")}</Text>
      <Button variant="secondary" loading={loading} onClick={refresh}>
        {label("원문 다시 확인", "Check source again")}
      </Button>
    </Stack>
    {cancelledDate && <Text as="p" role="alert">{cancelledDate} · {label("저장 전에 원문에 취소가 표시되어 모임을 만들 수 없어요.", "The source was marked cancelled before saving. The meeting was not created.")}</Text>}
    <MeetingForm state={state} initial={initial}
      draftNamespace={draftNamespace} english={english} onClose={onClose}
      conversion={{ source: response, selectedDate, articleNamespace: baseNamespace, cancelledDate, blocked: stale || loading, scheduleNote, returnAt, save: async (meeting, direct) => {
        if (services.auth.currentUser?.uid !== uid) return;
        direct = !selNum && direct;
        const scope = `${sourceMeetingDraftNamespace(baseNamespace, meeting.date)}.${formScope}`;
        const request: CreateMeetingFromSourceRequest = {
          groupId, url: response.source.url, sourceKey, ...(selNum ? { selNum } : {}),
          requestId: crypto.randomUUID(), selectedDate: meeting.date,
          meeting: clubMeetingAuthoring(meeting, !direct),
          ...(direct ? { registrationMode: "direct", confirmNoExternalRegistration: true } : { registrationMode: "external" }),
        };
        let submission: SourceSubmission;
        try {
          submission = { request, draftVersion: draftVersion(scope), scope };
          const existing = preserveSourceSubmission(baseNamespace, submission);
          if (existing) {
            setPending(existing);
            return;
          }
        } catch {
          throw new Error(label("초안 저장 공간을 확인한 뒤 다시 시도해주세요.", "Check browser storage and try again."));
        }
        await transmit(submission);
      } }}
      onSave={async () => { throw new Error("meeting_source_required"); }}
    />
  </Stack>;
}
