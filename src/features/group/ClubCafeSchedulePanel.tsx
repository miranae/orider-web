import { useFirebaseServices, type FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useEffect, useState } from "react";
import type { ClubCafeSchedule } from "@shared/clubCafeSchedule";
import { getClubCafeSchedule } from "../../services/clubCafeSchedule";
import { logClientError } from "../../services/errorLogger";
import { ErrorState, LoadingSkeleton } from "../../components/redesign";
import { useLocation, useSearchParams } from "react-router-dom";
import { laraArticleFromUrl } from "@shared/laraMeetingSource";
import { Button } from "../../theme/components";
import { useLocalizedNavigate } from "../../hooks/useLocalizedNavigate";
import MeetingSchedule, { readScheduleView } from "./MeetingSchedule";
export default function ClubCafeSchedulePanel({groupId, language, uid}: {groupId: string; language: string; uid?: string}) {
  const services = useFirebaseServices();
  const [result, setResult] = useState<{groupId: string; uid?: string; services: FirebaseServices; schedule: ClubCafeSchedule | null} | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setResult(null);
    if (groupId !== "club-lara") { setResult({ groupId, uid, services, schedule: null }); return; }
    getClubCafeSchedule(groupId, services).then(schedule => { if (!cancelled) setResult({groupId, uid, services, schedule}); }).catch(error => {
      logClientError("ClubCafeSchedule.load", error, {groupId}, services);
      if (!cancelled) setFailed(true);
    });
    return () => {cancelled = true;};
  }, [groupId, uid, attempt, services]);
  if (groupId !== "club-lara") return null;
  if (failed) return <ErrorState title={language.startsWith("en") ? "Could not load cafe schedules" : "카페 일정을 불러오지 못했어요."} onRetry={() => setAttempt(a => a + 1)} />;
  if (result?.groupId !== groupId || result.uid !== uid || result.services !== services) return <LoadingSkeleton kind="list" count={2} />;
  if (!result.schedule) return null;
  return uid ? <MemberSchedule groupId={groupId} schedule={result.schedule} language={language} />
    : <MeetingSchedule schedule={result.schedule} language={language} />;
}

function MemberSchedule({ groupId, schedule, language }: {
  groupId: string; schedule: ClubCafeSchedule; language: string;
}) {
  const navigate = useLocalizedNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  return <MeetingSchedule schedule={schedule} language={language} viewState={readScheduleView(params)}
    onViewChange={view => {
      const next = new URLSearchParams(params);
      next.set("cafeStyle", view.style);
      next.set("cafeView", view.view);
      next.set("cafeMonth", view.month);
      if (view.selected) next.set("cafeDate", view.selected);
      else next.delete("cafeDate");
      setParams(next, { replace: true, state: location.state, preventScrollReset: true });
    }}
    renderMeetingAction={(item, date, style) => {
      const id = laraArticleFromUrl(item.url);
      if (!id) return null;
      const query = new URLSearchParams({ laraArticle: id, sourceDate: date });
      if (style === "tour") query.set("sourceKind", "tour");
      if (style === "spontaneous") query.set("sourceKind", "flash");
      return <Button size="sm" touchHeight wrap variant="secondary" onClick={() => {
        navigate(`/club/${groupId}/meetings/new?${query}`, {
          state: { cafeReturn: location.pathname + location.search + location.hash },
        });
      }}>{language.startsWith("en") ? "Create an Orider meeting" : "오라이더 모임으로 만들기"}</Button>;
    }}
  />;
}
