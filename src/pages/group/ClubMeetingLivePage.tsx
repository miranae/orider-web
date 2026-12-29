import { useEmbeddedBackTo, useEmbeddedMode, useHostWebBack } from "../../embedded/EmbeddedNavigationContext";
import MeetingDiscord from "../../features/club-preparation/MeetingDiscord";
import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { Button } from "../../theme/components";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import { useMeetingSpectator } from "../../features/club-spectator/useMeetingSpectator";
import { useSpectatorPreferences } from "../../features/club-spectator/preferences";
import MeetingSpectatorView from "../../features/club-spectator/MeetingSpectatorView";
import { resetObserverPacks } from "../../vendor/world-observer";

export default function ClubMeetingLivePage() {
  const embedded = useEmbeddedMode();
  const backTo = useEmbeddedBackTo();
  // 관전 화면은 클럽 상세·이벤트 상세 두 임베드에서 쓴다. 호스트가 뒤로를 맡으면 웹 줄을 숨긴다(#2715).
  const clubHostBack = useHostWebBack("clubs");
  const eventHostBack = useHostWebBack("event");
  const {groupId, meetingId} = useParams();
  const {user, loading, signIn} = useAuth();
  // 로그아웃·계정 전환 때 계정별로 메모리에 둔 3D 팩을 버린다. 관전 화면은 먼저 사라지므로 여기서 본다.
  const viewerUid = useRef(user?.uid);
  useEffect(() => {
    if (viewerUid.current && viewerUid.current !== user?.uid) resetObserverPacks();
    viewerUid.current = user?.uid;
  }, [user?.uid]);
  const {i18n} = useTranslation();
  const en = i18n.language.startsWith("en");
  const preferences = useSpectatorPreferences(user?.uid, groupId, meetingId);
  const live = useMeetingSpectator(groupId, meetingId, user?.uid, preferences.value.selectedUid);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  // 서버·Firestore 거절 코드로 회원 전용 안내와 일시 오류(다시 시도)를 나눈다(#1955). 접두사(functions/·firestore/)는 떼고 본다.
  const errorCode = live.error && typeof live.error === "object" && "code" in live.error ? String(live.error.code).replace(/^(functions|firestore)\//, "") : "";
  if (loading) return <LoadingSkeleton kind="list" count={3} />;
  if (!user) return <EmptyState title={en ? "Sign in to watch this club meeting." : "로그인하고 클럽 모임을 관전하세요."} actions={[{label: en ? "Sign in" : "로그인", onClick: () => void signIn()}]} />;
  const meetingPath = `/club/${groupId}/meetings/${meetingId}`;
  return <main className="site-shell club-live-page">
    {!clubHostBack && !eventHostBack && <Link to={meetingPath} replace={embedded || undefined}
      onClick={event => { if (backTo(meetingPath)) event.preventDefault(); }}>← {en ? "Meeting" : "모임 상세"}</Link>}
    {live.loading && <LoadingSkeleton kind="list" count={3} />}
    {live.error != null && !live.data && (errorCode === "permission-denied"
      ? <ErrorState title={en ? "Only club members can watch this meeting." : "클럽 회원만 볼 수 있어요."}
        description={en ? "Join the club to watch its meetings live." : "클럽에 가입하면 모임을 실시간으로 볼 수 있어요."} resolve={{to: `/club/${groupId}`}} />
      : errorCode === "not-found"
        ? <ErrorState title={en ? "This meeting could not be found." : "모임을 찾을 수 없어요."} description={en ? "It may have been deleted." : "삭제된 모임일 수 있어요."} resolve={{to: `/club/${groupId}`}} />
        : <ErrorState title={en ? "Could not load live positions." : "관전 정보를 불러오지 못했어요."}
          description={en ? "The connection may be unstable. Please try again shortly." : "연결이 불안정할 수 있어요. 잠시 후 다시 시도해주세요."} onRetry={live.reload} />)}
    {live.error != null && live.data && <p role="status">{en ? "Connection interrupted. Showing the last received positions." : "연결이 불안정해요. 마지막으로 받은 위치를 표시하고 있어요."} <Button variant="secondary" onClick={live.reload}>{en ? "Retry" : "다시 시도"}</Button></p>}
    {live.data && meetingId && <MeetingDiscord key={`${user.uid}/${meetingId}/voice`} eventId={meetingId} groupId={groupId!} uid={user.uid} en={en} ended={!["OPEN", "LIVE"].includes(live.data.status)} />}
    {live.data && <MeetingSpectatorView key={`${user.uid}/${meetingId}`} snapshot={live.data} preferences={preferences.value} onPreferencesChange={preferences.update} now={live.data.serverNowMs + Math.max(0, now - live.receivedAt)} receivedAt={live.receivedAt} locationSource={live.locationSource} positionSource={live.positionSource} guideAccessEnded={live.guideAccessEnded} en={en} onParticipantSamplesRendered={live.onParticipantSamplesRendered} participantSamplesConnection={live.participantSamplesConnection} />}
  </main>;
}
