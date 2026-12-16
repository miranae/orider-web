import "./GroupWeekPage.css";
import { useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { useGroup, useGroupMemberRole } from "../../hooks/useGroup";
import { useGroupWeekRanking } from "../../hooks/useGroupWeekRanking";
import { useGroupRideStats } from "../../hooks/useGroupRides";
import { canManageGroup } from "../../features/group/groupPermissions";
import GroupSubNav from "../../components/group/GroupSubNav";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { EmptyState, ErrorState, LoadingSkeleton } from "../../components/redesign";
import { Button, Card } from "../../theme/components";
import { useMobile } from "../../hooks/useMobile";
import GroupRideList from "../../components/group/GroupRideList";

// 서버 group-stats의 mondayStartKst 집계와 동일한 기간을 표시한다.
export function groupWeekRange(now = Date.now()) {
  const offset = 9 * 60 * 60 * 1000;
  const kst = new Date(now + offset);
  const daysSinceMonday = (kst.getUTCDay() + 6) % 7;
  const start = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate() - daysSinceMonday) - offset;
  return { monday: new Date(start), sunday: new Date(start + 6 * 24 * 60 * 60 * 1000) };
}

type Metric = "distance" | "time" | "elevation";
export default function GroupWeekPage() {
  const { t, i18n } = useTranslation("group");
  const { groupId } = useParams();
  const { user } = useAuth();
  const { role, loading: roleLoading, error: roleError, retry: roleRetry } = useGroupMemberRole(groupId, user?.uid);
  const accessKey = `${user?.uid ?? ""}:${role ?? ""}`;
  const { group, loading: groupLoading, error: groupError, retry: groupRetry } = useGroup(groupId, accessKey);
  const rideStats = useGroupRideStats(role ? groupId : undefined, accessKey);
  const { weeklyStats, aggregationStatus, loading, error, retry } = rideStats;
  // 휴대폰 활동 탭: 이번 주 요약(모든 종목) 아래 공동 기록(자전거 클럽)을 함께 둔다. 같은 응답 하나로 그린다.
  const mobile = useMobile();
  const [metric, setMetric] = useState<Metric>("distance");
  const ranking = useGroupWeekRanking(role ? groupId : undefined, metric, accessKey);
  if (groupLoading || roleLoading) return <LoadingSkeleton kind="list" count={5} />;
  if (groupError || roleError) return <ErrorState title={t("error.loadFailed")} onRetry={groupError ? groupRetry : roleRetry} />;
  if (!group) return <EmptyState title={t("empty.groupNotFound")} />;
  if (!role) return <Navigate to=".." relative="path" replace />;
  const { monday, sunday } = groupWeekRange();
  const fmt = (value: number, key: Metric) => key === "distance" ? `${(value / 1000).toFixed(1)} km` : key === "elevation" ? `${Math.round(value)} m` : `${Math.floor(value / 3600000)}h ${Math.floor(value % 3600000 / 60000)}m`;
  const rows = ranking.entries;
  const max = rows[0]?.[metric] ?? 0;
  const rankingStatus = ranking.aggregationStatus ?? "ready";
  const showRanking = (weeklyStats?.activeMembers ?? 0) > 0
    || (aggregationStatus?.activeMembers !== undefined && aggregationStatus.activeMembers !== "ready")
    || rankingStatus !== "ready";
  const cycling = (group.sports ?? [group.discipline ?? "bike"]).includes("bike");
  const weekInProgress = aggregationStatus?.week !== undefined && aggregationStatus.week !== "ready";
  const membersInProgress = aggregationStatus?.activeMembers !== undefined && aggregationStatus.activeMembers !== "ready";
  const inProgress = t("aggregation.inProgress");
  const weekValue = (value: number | undefined, metric?: Metric) => {
    if (weekInProgress) return inProgress;
    if (value === undefined && aggregationStatus) return "—";
    return metric ? fmt(value ?? 0, metric) : value ?? 0;
  };
  const tiles: Array<[string, string | number]> = [
    [t("week.metricLabels.distance"), weekValue(weeklyStats?.totalDistance, "distance")],
    [t("week.activeMembers"), membersInProgress ? inProgress : weeklyStats?.activeMembers === undefined && aggregationStatus
      ? "—" : `${weeklyStats?.activeMembers ?? 0} / ${group.memberCount}`],
    [t("week.rideCount"), weekValue(weeklyStats?.rideCount)],
  ];
  if (!mobile) tiles.push(
    [t("week.metricLabels.time"), weekValue(weeklyStats?.totalTime, "time")],
    [t("week.metricLabels.elevation"), weekValue(weeklyStats?.totalElevation, "elevation")],
  );
  const header = <header data-testid="C5-0"><h2 data-testid="C5-0-1" className="club-card-title">{t("subNav.week")} · {monday.toLocaleDateString(i18n.language, { timeZone: "Asia/Seoul" })} – {sunday.toLocaleDateString(i18n.language, { timeZone: "Asia/Seoul" })}</h2>
    <p data-testid="C5-0-3">{t("week.source")}</p></header>;
  const rankingSection = <section data-testid="C5-2"><div className="flex flex-wrap gap-2">{(["distance", "time", "elevation"] as const).map(key => <Button data-testid="C5-2-1" key={key} size="sm" touchHeight variant="neutral" aria-pressed={key === metric} onClick={() => setMetric(key)}>{t(`week.metricLabels.${key}`)}</Button>)}</div>
    {!ranking.loading && !ranking.error && rankingStatus !== "ready" && <p role="status">{t(rankingStatus === "partial" ? "aggregation.provisionalRanking" : "aggregation.inProgress")}</p>}
    {!showRanking ? <div data-testid="C5-2-3"><EmptyState title={t("week.empty")} /></div> : ranking.loading ? <LoadingSkeleton kind="list" count={5} /> : ranking.error ? <ErrorState title={t("week.loadFailed")} onRetry={ranking.retry} /> : rankingStatus !== "pending" && rows.map(stats => <Card key={stats.userId} className="space-y-2"><Link data-testid="C5-2-2" to={`/athlete/${stats.userId}`}>{stats.nickname}{stats.userId === user?.uid ? ` ${t("dashboard.meIndicator")}` : ""}</Link><p className="font-mono text-[length:var(--ft-body-medium-size)]">{fmt(stats[metric], metric)}</p><progress value={stats[metric]} max={max || 1} aria-label={`${stats.nickname} · ${t(`week.metricLabels.${metric}`)}`} className="club-week-progress" /></Card>)}
    {showRanking && ranking.moreError && <ErrorState title={t("week.loadFailed")} onRetry={() => { void ranking.loadMore(); }} />}
    {showRanking && ranking.hasMore && <Button variant="secondary" disabled={ranking.loadingMore} onClick={() => { void ranking.loadMore(); }}>{t("week.loadMore")}</Button>}
    </section>;

  if (mobile) {
    // 휴대폰 활동: 이번 주 요약과 공동 기록이 각자 자리에서 실패·다시 시도한다 — 한쪽 실패가 화면 전체를 덮지 않는다.
    return <div className="space-y-4">
      <GroupSubNav group={group} isCreator={canManageGroup(group, user?.uid, role)} compact />
      {header}
      <section data-testid="C5-1">{loading ? <LoadingSkeleton kind="list" count={1} />
        : error ? <ErrorState title={t("week.loadFailed")} onRetry={retry} compact />
        : weeklyStats || aggregationStatus ? <div data-testid="C5-1-1" className="club-week-tiles grid grid-cols-3 gap-3">
          {tiles.map(([label, value]) => <Card key={label}><p className="text-[length:var(--ft-body-medium-size)]">{label}</p><strong className="font-mono text-[length:var(--ft-title-size)]">{value}</strong></Card>)}
        </div>
        : <div className="flex flex-wrap items-center gap-2"><p role="status">{t("week.unavailable")}</p><Button variant="secondary" data-testid="C5-1-2" onClick={retry}>{t("invite.retry")}</Button></div>}</section>
      {!loading && !error && rankingSection}
      {cycling && <section data-testid="C5-3" aria-labelledby="club-week-rides" className="space-y-3">
        <h2 id="club-week-rides" className="club-card-title">{t("subNav.rides")}</h2>
        {/* 공동 기록 화면(GroupRidesContent)과 같은 오류 처리: 첫 조회 실패는 이 자리에서 다시 시도, 다음 쪽 실패는 목록 안에서. */}
        {loading && rideStats.rides.length === 0 ? <LoadingSkeleton kind="list" count={3} />
          : error ? <ErrorState title={t(error === "unavailable" ? "error.rideStatsUnavailable" : "error.rideStatsLoadFailed")} description={t("error.rideStatsRetry")} onRetry={retry} compact />
          : <GroupRideList stats={rideStats} showScope={false} />}
      </section>}
    </div>;
  }

  return <div className="space-y-4">
    <GroupSubNav group={group} isCreator={canManageGroup(group, user?.uid, role)} />
    {loading ? <LoadingSkeleton kind="list" count={5} /> : error ? <ErrorState title={t("week.loadFailed")} onRetry={retry} /> : <>
    {header}
    <section data-testid="C5-1">{weeklyStats || aggregationStatus ? <div data-testid="C5-1-1" className="grid grid-cols-2 md:grid-cols-5 gap-3">
      {tiles.map(([label, value]) => <Card key={label}><p className="text-[length:var(--ft-body-medium-size)]">{label}</p><strong className="font-mono text-[length:var(--ft-title-size)]">{value}</strong></Card>)}
    </div> : <p role="status">{t("week.unavailable")}</p>}</section>
    {rankingSection}
    </>}
  </div>;
}
