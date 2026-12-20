import { useEffect, useState } from "react";
import { LARA_CAFE_ID, laraArticleUrl } from "@shared/laraMeetingSource";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import { logClientError } from "../../services/errorLogger";
import { firebaseDiagnosticCode } from "../../utils/firebaseErrors";
import { getClubMeetingSourceDraft, type MeetingSourceResponse } from "../../services/clubMeetingSource";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { Button, Stack, Text } from "../../theme/components";
import type { State } from "./domain";
import MeetingForm from "./MeetingForm";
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
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{ attempt: number; response: MeetingSourceResponse }>();
  const [failure, setFailure] = useState<number>();
  const refresh = () => setAttempt(value => value + 1);
  const url = laraArticleUrl(articleId);

  useEffect(() => {
    let active = true;
    const viewer = services.auth.currentUser;
    void getClubMeetingSourceDraft({ groupId, url }, services).then(response => {
      if (active) setResolved({ attempt, response });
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
  }, [attempt, groupId, services, url]);

  const response = resolved?.response;
  const existingId = response?.result === "existing" ? response.eventId : undefined;
  useEffect(() => {
    if (existingId) navigate(`/club/${groupId}/meetings/${existingId}`, { replace: true });
  }, [existingId, groupId, navigate]);

  const label = (ko: string, en: string) => english ? en : ko;
  if (failure === attempt || response?.result === "unavailable" || response?.result === "selection_required") {
    const title = response?.result === "unavailable" && response.reason === "ACCESS_DENIED"
      ? label("활성 클럽 회원만 원문을 확인할 수 있어요.", "Only active club members can check the source.")
      : label("변환할 원문을 확인하지 못했어요.", "Could not verify the source");
    return <ErrorState title={title} onRetry={refresh} />;
  }
  if (existingId) return <Button onClick={() => navigate(`/club/${groupId}/meetings/${existingId}`, { replace: true })}>
    {label("모임 보기", "View meeting")}
  </Button>;
  if (response?.result !== "draft") return <LoadingSkeleton kind="list" count={2} />;

  const stale = response.freshness === "stale" || response.warnings.includes("STALE_CACHE");
  const { checkedAt, fields } = response.snapshot;
  const checked = new Intl.DateTimeFormat(english ? "en" : "ko", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul",
  }).format(new Date(checkedAt));
  const draftNamespace = `source:${encodeURIComponent(uid)}.${encodeURIComponent(groupId)}.lara:${LARA_CAFE_ID}:${articleId}`;
  return <Stack>
    <Stack>
      <a href={response.source.url} target="_blank" rel="noopener noreferrer">{label("카페 원문 열기", "Open cafe post")}</a>
      {response.warnings.includes("LIST_ONLY") && <Text as="p">{label("카페 일정 목록에서 확인한 정보입니다.", "Source details come from the cafe schedule.")}</Text>}
      <Text as="p" variant="caption">{label("원문 확인", "Source checked")} · {checked} KST</Text>
      {stale && <Text as="p" role="status">{label("이전 조회 결과입니다. 최신 원문을 다시 확인해주세요.", "This source is out of date. Check it again.")}</Text>}
      {fields.scheduleStatus === "cancellation_reported" &&
        <Text as="p" role="status">{label("원문에 취소로 표시된 모임입니다.", "The source reports this meeting as cancelled.")}</Text>}
      <Text as="p">{fields.reservationStatus === "closed" ? label("외부 모집 마감", "External registration closed")
        : fields.reservationStatus === "open" ? label("외부 모집 중", "External registration open")
          : label("외부 모집 상태 미확인", "External registration status unconfirmed")}</Text>
      <Button variant="secondary" loading={resolved?.attempt !== attempt} onClick={refresh}>
        {label("원문 다시 확인", "Check source again")}
      </Button>
    </Stack>
    <MeetingForm state={state} initial={meetingFromSource(response, kindId)}
      draftNamespace={draftNamespace} english={english} onClose={onClose}
      conversion={{ source: response, selectedDate }}
      onSave={() => { throw new Error("Source conversion saving is unavailable"); }}
    />
  </Stack>;
}
