import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useActivityNarrativeHistory } from "../../hooks/useActivityNarrativeHistory";
import NarrativeComparisonGrounding from "./NarrativeComparisonGrounding";
import { captureActivityNarrativeSession } from "../../services/activityNarrativeSession";
import { ChartLine, RefreshCw } from "lucide-react";
import { getRuntimeConfig } from "../../services/runtimeConfig";
/**
 * AI 라이딩 분석 카드 (활동 개요).
 *
 * 요약(항상) + 컴팩트 타임라인 바(존 색·기온) + 구간별 코칭(접기/펼치기, 기본 펼침).
 * 비용 들인 LLM 결과를 첫 화면에 노출 — 세부 탭에 숨기지 않는다.
 *
 * 설계: docs/architecture/RIDE_SEGMENT_NARRATIVE.md
 */
import { useEffect, useState, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Card, Text, Button, IconButton } from "../../theme/components";

/** 구간당 메달(🏅/🏆) 기본 노출 상한 — 한 구간이 수십 개 세그먼트에 매칭되면 메달 벽이 생겨 가독성 저하. */
const MEDAL_LIMIT = 5;
import { useActivityNarrativeWithOptions, type NarrativeSegment, type Prescription, type NarrativeLang } from "../../hooks/useActivityNarrative";
import { useActivityNarrativePeek, invalidateActivityNarrativePeekCache } from "../../hooks/useActivityNarrativePeek";
import { useAuth } from "../../contexts/AuthContext";
import {
  appCheckThrottleRetryAfterMs,
  claimActivityNarrativeAppCheckThrottleRecovery,
} from "../../services/activityNarrativeApi";
import { ICON_SIZE } from "../../theme/tokens/icon";

const TERRAIN_ICON: Record<string, string> = { climb: "🔼", descent: "🔽", flat: "➡️" };
type AnalysisSport = "ride" | "run";

/** i18n.language → 서버 슬롯 언어. en* → en, 그 외 → ko. */
function narrativeLangFrom(i18nLang: string | undefined): NarrativeLang {
  return i18nLang?.startsWith("en") ? "en" : "ko";
}

function savedNarrativeTime(value: number | null, lang: NarrativeLang): string {
  if (value === null || !Number.isFinite(new Date(value).getTime())) return "—";
  return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ko-KR", { dateStyle: "medium", timeStyle: "short" }).format(value);
}

function zoneNum(zone: string | null): number {
  return zone ? Number(zone.replace("Z", "")) || 0 : 0;
}

function zoneVar(zone: string | null): string {
  const n = zoneNum(zone);
  return n >= 1 && n <= 5 ? `var(--zone-${n})` : "var(--line-soft)";
}

function isAuthenticationError(error: string | null): boolean {
  return error != null && /unauthenticated|auth/i.test(error);
}

function formatRunPace(kmh: number): string {
  if (!Number.isFinite(kmh) || kmh <= 0) return "-";
  const minPerKm = 60 / kmh;
  const mins = Math.floor(minPerKm);
  const secs = Math.round((minPerKm - mins) * 60);
  return `${mins}'${secs.toString().padStart(2, "0")}"`;
}

function sportHeaderKey(sport: AnalysisSport): string {
  return sport === "run" ? "ai.headerRun" : "ai.header";
}

function RunAnalysisPreview({ t }: { t: (key: string) => string }) {
  const items = [
    { key: "pace", tone: "var(--aqua)" },
    { key: "drift", tone: "var(--rose)" },
    { key: "terrain", tone: "var(--lime)" },
  ];
  return (
    <div className="mt-4 grid gap-2 sm:grid-cols-3">
      {items.map((item) => (
        <div
          key={item.key}
          className="rounded-[var(--r-md)] p-3"
          style={{
            background: `color-mix(in srgb, ${item.tone} 8%, transparent)`,
            border: `1px solid color-mix(in srgb, ${item.tone} 28%, var(--line-soft))`,
          }}
        >
          <div className="text-[length:var(--fs-xs)] font-semibold" style={{ color: item.tone }}>
            {t(`ai.runPreview.${item.key}.title`)}
          </div>
          <Text variant="caption" tone="secondary" as="p" className="mt-1">
            {t(`ai.runPreview.${item.key}.desc`)}
          </Text>
        </div>
      ))}
    </div>
  );
}

function FlagChip({ flag, t }: { flag: string; t: (key: string) => string }) {
  return (
    <span
      className="inline-flex items-center px-2 py-0.5 text-[length:var(--fs-xs)] font-medium rounded-[var(--r-lg)]"
      style={{ background: "color-mix(in srgb, var(--lime) 12%, transparent)", color: "var(--lime)" }}
    >
      {t(`ai.flag.${flag}`) !== `ai.flag.${flag}` ? t(`ai.flag.${flag}`) : flag}
    </span>
  );
}

/** 코치 처방 블록 — 진단(구간) 뒤에 오는 "그래서 다음엔" 행동 권고. 결정적 산출(LLM 미경유). */
function PrescriptionBlock({ items, t }: { items: Prescription[]; t: (key: string) => string }) {
  return (
    <div className="mt-5 pt-4" style={{ borderTop: "1px solid var(--line-soft)" }}>
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[length:var(--fs-sm)] font-semibold" style={{ color: "var(--ink-1)" }}>{t("ai.prescription")}</span>
      </div>
      <div className="flex flex-col gap-2">
        {items.map((p, i) => (
          <div
            key={`${p.theme}-${i}`}
            className="flex flex-col gap-0.5 p-3 rounded-[var(--r-lg)]"
            style={{ background: "color-mix(in srgb, var(--lime) 8%, transparent)" }}
          >
            <div className="flex items-center gap-2">
              <span className="text-[length:var(--fs-sm)] font-semibold" style={{ color: "var(--ink-1)" }}>{p.title}</span>
              {p.horizon === "week" && (
                <span
                  className="inline-flex items-center px-1.5 py-0.5 text-[length:var(--fs-xs)] font-medium rounded-[var(--r-sm)]"
                  style={{ background: "var(--line-soft)", color: "var(--ink-3)" }}
                >
                  {t("ai.thisWeek")}
                </span>
              )}
            </div>
            <Text variant="body" tone="secondary" as="p">{p.detail}</Text>
          </div>
        ))}
      </div>
    </div>
  );
}

const finiteNonnegative = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

function SegmentRow({ seg, sport, t }: { seg: NarrativeSegment; sport: AnalysisSport; t: (key: string, opts?: Record<string, unknown>) => string }) {
  const [showAllEfforts, setShowAllEfforts] = useState(false);
  // 메달이 상한을 넘으면 의미 있는 것부터 노출되도록 우선순위 정렬:
  // PR(🏆) > KOM/PR 순위 보유 > 시도 이력 보유 > 일반 매칭. 동점은 원래 순서 유지(안정 정렬).
  const sortedEfforts = useMemo(() => {
    const score = (e: NarrativeSegment["efforts"][number]) =>
      (e.isPR ? 4 : 0) +
      (e.komRank != null ? 2 : 0) +
      (e.prRank != null ? 2 : 0) +
      (e.attemptNo != null ? 1 : 0);
    return seg.efforts.map((e, i) => ({ e, i }))
      .sort((a, b) => score(b.e) - score(a.e) || a.i - b.i)
      .map((x) => x.e);
  }, [seg.efforts]);
  const overLimit = sortedEfforts.length > MEDAL_LIMIT;
  const visibleEfforts = showAllEfforts ? sortedEfforts : sortedEfforts.slice(0, MEDAL_LIMIT);

  return (
    <div className="flex flex-col gap-1 py-3" style={{ borderTop: "1px solid var(--line-soft)" }}>
      <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
        <span className="text-[length:var(--fs-sm)] font-semibold" style={{ color: "var(--ink-1)" }}>
          {TERRAIN_ICON[seg.terrain]} {seg.fromKm}–{seg.toKm}km
        </span>
        {seg.zone && (
          <span
            className="inline-flex items-center px-1.5 py-0.5 text-[length:var(--fs-xs)] font-bold rounded-[var(--r-sm)]"
            style={{ background: zoneVar(seg.zone), color: "var(--bg-0)" }}
          >
            {seg.zone}
          </span>
        )}
        <Text variant="caption" tone="tertiary" mono>
          {[
            finiteNonnegative(seg.avgSpeedKmh) && (sport !== "run" || seg.avgSpeedKmh > 0)
              ? sport === "run" ? `${formatRunPace(seg.avgSpeedKmh)}/km` : `${seg.avgSpeedKmh}km/h` : "",
            finiteNonnegative(seg.avgPowerW) ? `${seg.avgPowerW}W` : "",
            finiteNonnegative(seg.avgHr) && seg.avgHr > 0 ? `HR${seg.avgHr}` : "",
            sport === "run" && finiteNonnegative(seg.avgCadence) && seg.avgCadence > 0 ? `${seg.avgCadence}spm` : "",
            typeof seg.avgTempC === "number" && Number.isFinite(seg.avgTempC) ? `${seg.avgTempC}°` : "",
            ["head", "tail", "cross"].includes(seg.relWind) ? t(`ai.wind.${seg.relWind}`) : "",
          ].filter(Boolean).join(" · ")}
        </Text>
      </div>
      {seg.flags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {seg.flags.map((f) => <FlagChip key={f} flag={f} t={t} />)}
        </div>
      )}
      {seg.efforts.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {visibleEfforts.map((e) => {
            const rank = [
              e.komRank != null ? t("ai.effort.komRank", { n: e.komRank }) : "",
              e.prRank != null ? t("ai.effort.prRank", { n: e.prRank }) : "",
            ].filter(Boolean).join(" · ");
            // 이력: N번째 · 개인최고 대비
            let hist = "";
            if (e.attemptNo != null) {
              const parts = [t("ai.effort.attemptNo", { n: e.attemptNo })];
              if (e.deltaVsBestSec != null) {
                if (e.deltaVsBestSec < 0) parts.push(t("ai.effort.bestUnder", { n: -e.deltaVsBestSec }));
                else if (e.deltaVsBestSec > 0) parts.push(t("ai.effort.overBest", { n: e.deltaVsBestSec }));
                else parts.push(t("ai.effort.tie"));
              } else parts.push(t("ai.effort.firstRecord"));
              hist = parts.join(" · ");
            }
            return (
              <span
                key={e.name}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[length:var(--fs-xs)] font-medium rounded-[var(--r-lg)]"
                style={{ background: "color-mix(in srgb, var(--zone-4) 18%, transparent)", color: "var(--ink-1)" }}
              >
                {e.isPR ? "🏆" : "🏅"} {e.name}{rank ? ` · ${rank}` : ""}{hist ? ` · ${hist}` : ""}
              </span>
            );
          })}
          {overLimit && (
            <button
              type="button"
              onClick={() => setShowAllEfforts((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[length:var(--fs-xs)] font-medium rounded-[var(--r-lg)]"
              style={{ background: "var(--bg-2)", color: "var(--ink-3)", border: "1px solid var(--line-soft)", cursor: "pointer" }}
            >
              {showAllEfforts ? t("ai.effort.collapse") : t("ai.effort.more", { count: sortedEfforts.length - MEDAL_LIMIT })}
            </button>
          )}
        </div>
      )}
      {seg.narrative && (
        <Text variant="body" tone="secondary" as="p">{seg.narrative}</Text>
      )}
    </div>
  );
}

interface Props {
  activityId: string | null;
  /** 지원 종목 활동 + 스트림 준비 시에만 호출 */
  enabled: boolean;
  sport?: AnalysisSport;
  isActivityOwner?: boolean;
  /** 활동 문서에 비정규화된 AI 요약. 상세 캐시 miss 시 fallback으로 보여준다. */
  summaryPreview?: string | null;
  summaryPreviewEn?: string | null;
}

export default function AiRideAnalysisCard({ activityId, enabled, sport = "ride", summaryPreview, summaryPreviewEn, isActivityOwner = false }: Props) {
  const { t, i18n } = useTranslation("activity");
  const lang = narrativeLangFrom(i18n.language);
  const header = <><ChartLine size={ICON_SIZE.md} aria-hidden="true" style={{ display: "inline", marginInlineEnd: "var(--space-2)", verticalAlign: "text-bottom" }} />{t(sportHeaderKey(sport)).replace(/^🤖\s*/u, "")}</>;
  const previewSummary = lang === "en" ? (summaryPreviewEn || summaryPreview) : (summaryPreview || summaryPreviewEn);
  const { user, signIn } = useAuth();
  const narrativeServices = useFirebaseServices();
  // 저장된 활동 분석은 현재 활동 ACL로 읽고, 새 생성은 소유자의 명시적 조작으로만 요청한다.
  const narrativeEnabled = enabled && getRuntimeConfig().appEnvironment !== "stage";
  const canGenerate = isActivityOwner && !!user && !user.isAnonymous;
  const peek = useActivityNarrativePeek(activityId, narrativeEnabled, lang);
  // 2단계: 사용자가 "분석 시작"을 눌렀을 때만 full 생성 호출.
  //   인증된 소유자의 명시적 조작만 생성 요청으로 이어진다.
  const scope = `${activityId}:${lang}:${user?.uid ?? "anonymous"}:${captureActivityNarrativeSession(narrativeServices).key}`;
  const [triggerScope, setTriggerScope] = useState<string | null>(null);
  const triggerFull = triggerScope === scope;
  const setTriggerFull = (trigger: boolean) => setTriggerScope(trigger ? scope : null);
  const [forceRefresh, setForceRefresh] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const full = useActivityNarrativeWithOptions(activityId, narrativeEnabled && triggerFull && canGenerate, lang, forceRefresh, refreshKey);
  const [expanded, setExpanded] = useState(true);
  const [appCheckRecoveryAttempted, setAppCheckRecoveryAttempted] = useState(false);
  const appCheckThrottled = appCheckThrottleRetryAfterMs(full.error) != null;

  useEffect(() => {
    if (!appCheckThrottled || appCheckRecoveryAttempted) return;
    setAppCheckRecoveryAttempted(true);
    if (claimActivityNarrativeAppCheckThrottleRecovery(window.sessionStorage)) window.location.reload();
  }, [appCheckRecoveryAttempted, appCheckThrottled]);

  const retryFullAnalysis = () => {
    if (!canGenerate) return;
    if (activityId) invalidateActivityNarrativePeekCache(activityId, lang);
    setForceRefresh(true);
    setRefreshKey((v) => v + 1);
    setTriggerFull(false);
    window.setTimeout(() => setTriggerFull(true), 0);
  };

  const history = useActivityNarrativeHistory(activityId, lang, narrativeEnabled && !full.accessRevoked);
  const data = !peek.accessRevoked && !full.accessRevoked && !history.accessRevoked ? history.selected?.narrative ?? full.data ?? peek.data : null;
  const historyControls = <div className="flex flex-wrap gap-2 mb-3">
    <Button size="sm" variant="ghost" loading={history.busy} onClick={() => { void history.load(); }}>{t("ai.history.open")}</Button>
    {history.selected && <Button size="sm" variant="ghost" onClick={history.clear}>{t("ai.history.current")}</Button>}
    {history.selected && <Text variant="caption" role="status">{t("ai.history.viewing")}</Text>}
    {history.failed && <Text variant="caption" tone="danger" role="alert">{t("ai.history.failed")}</Text>}
    {history.list?.items.map(row => <Button key={row.revisionId} size="sm" variant="outline" disabled={history.busy} onClick={() => { void history.load(row.revisionId); }}>
      {t("ai.history.entry", { version: row.version ?? "—", time: savedNarrativeTime(row.generatedAt, lang) })}
    </Button>)}
    {history.list?.items.length === 0 && <Text variant="caption">{t("ai.history.empty")}</Text>}
    {history.list?.nextCursor && <Button size="sm" variant="ghost" disabled={history.busy} onClick={() => { void history.load(undefined, history.list!.nextCursor!); }}>{t("ai.history.more")}</Button>}
  </div>;

  if (!narrativeEnabled) return null;
  if (peek.accessRevoked || history.accessRevoked) return <Card>{historyControls}</Card>;

  // peek 로딩 중 (첫 열람, 빠름)
  if (peek.loading && !data) {
    return (
      <Card>
        {historyControls}
        <div className="flex items-center gap-2">
          <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
        </div>
        <div className="mt-3 flex items-center gap-2 text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)" }}>
          <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          {t("ai.checking")}
        </div>
      </Card>
    );
  }

  // peek miss: 아직 분석 없음 → "분석 시작" 버튼 또는 생성 중 스피너.
  // 소유자의 캐시가 없을 때만 명시적 생성 또는 기존 소유자 요약을 표시한다.
  if (peek.cacheMiss && !triggerFull && !data) {
    if (previewSummary) {
      return (
        <Card>
        {historyControls}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
            {/* 요약만 있는 상태의 상세 분석 다시 불러오기는 헤더 아이콘 버튼으로 둔다. */}
            {canGenerate ? (
              <IconButton size="sm" variant="ghost" className="ml-auto"
                aria-label={t("ai.refreshDetailBtn")} title={t("ai.refreshDetailBtn")} icon={<RefreshCw size={ICON_SIZE.sm} />}
                onClick={() => {
                  if (activityId) invalidateActivityNarrativePeekCache(activityId, lang);
                  setForceRefresh(false);
                  setTriggerFull(true);
                }}
              />
            ) : null}
          </div>
          <Text variant="body" tone="primary" as="p" className="mt-3">{previewSummary}</Text>
          <Text variant="caption" tone="tertiary" as="p" className="mt-2">
            {t("ai.previewOnlyHint")}
          </Text>
          {sport === "run" && <RunAnalysisPreview t={t} />}
        </Card>
      );
    }
    return (
      <Card>
        {historyControls}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
          {canGenerate ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (activityId) invalidateActivityNarrativePeekCache(activityId, lang);
                setForceRefresh(false);
                setTriggerFull(true);
              }}
            >
              {t("ai.startBtn")}
            </Button>
          ) : null}
        </div>
        <Text variant="caption" tone="tertiary" as="p" className="mt-2">
          {canGenerate ? t(sport === "run" ? "ai.waitHintRun" : "ai.waitHint") : t("ai.history.empty")}
        </Text>
        {sport === "run" && <RunAnalysisPreview t={t} />}
      </Card>
    );
  }

  // full 생성 중 (버튼 클릭 후)
  if (triggerFull && full.loading && !data) {
    return (
      <Card>
        {historyControls}
        <div className="flex items-center gap-2">
          <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
        </div>
        <div className="mt-3 flex items-center gap-2 text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)" }}>
          <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          {t("ai.analyzing")}
        </div>
      </Card>
    );
  }

  // 사용할 데이터: peek hit 결과 또는 full 생성 결과
  const error = full.error;
  const authError = isAuthenticationError(error);
  const restartAfterAppCheckThrottle = () => window.location.reload();

  if (error && !data) {
    if (previewSummary) {
      return (
        <Card>
        {historyControls}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
            {authError ? (
              <Button size="sm" variant="secondary" onClick={() => signIn()}>
                {t("ai.loginBtn")}
              </Button>
            ) : appCheckThrottled ? (
              appCheckRecoveryAttempted ? (
                <Button size="sm" variant="secondary" onClick={restartAfterAppCheckThrottle}>
                  {t("ai.appCheckRestartBtn")}
                </Button>
              ) : null
            ) : (
              <Button size="sm" variant="secondary" onClick={retryFullAnalysis}>
                {t("ai.retryBtn")}
              </Button>
            )}
          </div>
          {!authError && !appCheckThrottled && (
            <Text variant="caption" tone="danger" as="p" className="mt-2">
              {t("ai.errorPrefix", { error })}
            </Text>
          )}
          <Text variant="body" tone="primary" as="p" className="mt-3">{previewSummary}</Text>
          <Text variant="caption" tone="tertiary" as="p" className="mt-2">
            {appCheckThrottled
              ? t("ai.appCheckRecovery")
              : authError ? t("ai.previewAuthHint") : t("ai.previewOnlyHint")}
          </Text>
        </Card>
      );
    }

    return (
      <Card>
        {historyControls}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
          {appCheckThrottled ? (
            appCheckRecoveryAttempted ? (
              <Button size="sm" variant="secondary" onClick={restartAfterAppCheckThrottle}>
                {t("ai.appCheckRestartBtn")}
              </Button>
            ) : null
          ) : (
            <Button size="sm" variant="secondary" onClick={retryFullAnalysis}>
              {t("ai.retryBtn")}
            </Button>
          )}
        </div>
        <Text variant="caption" tone={appCheckThrottled ? "tertiary" : "danger"} as="p" className="mt-2">
          {appCheckThrottled ? t("ai.appCheckRecovery") : t("ai.errorPrefix", { error })}
        </Text>
      </Card>
    );
  }

  // 구간 분석이 없어도 저장된 요약은 독립적인 결과로 보존한다.
  if (!data) return <Card>{historyControls}</Card>;

  const { overall } = data;
  const generatedDate = Number.isFinite(data.generatedAt) && data.generatedAt > 0
    ? new Date(data.generatedAt) : null;
  const generatedAt = generatedDate && Number.isFinite(generatedDate.getTime()) ? generatedDate : null;
  // 분석은 생성 당시의 스냅샷 — 안내는 상단의 소유자 버튼 하나뿐(배지 중복 제거), 본문·처방은 그대로 둔다.
  // 서버 계약: null 은 "안내 없음". 필드 자체가 없는(구 서버) 응답만 stale 로 폴백한다.
  const reanalysis = data.reanalysisAvailable !== undefined ? data.reanalysisAvailable : (data.stale ? "inputs_changed" : null);
  const ownerReanalysis = isActivityOwner ? reanalysis : null;
  const reanalyzeLabel = t(ownerReanalysis === "analyst_updated" ? "ai.reanalyzeWithNewAnalystBtn" : ownerReanalysis === "inputs_changed" ? "ai.refreshAnalysisBtn" : "ai.reanalyzeBtn");
  const analystVersion = data.narrativeVersion ? data.narrativeVersion.replace(/^rsn-/, "") : "";
  const coachedSegments = data.segments.filter((segment) => segment.narrative !== "");
  const tempBadge =
    overall.tempStartC != null && overall.tempEndC != null
      ? `🌡️ ${overall.tempStartC}→${overall.tempEndC}° (${overall.tempSource === "device" ? t("ai.temp.device") : t("ai.temp.forecast")})`
      : null;
  const validTimeline = data.segments.length > 0 && data.segments.every((segment) => finiteNonnegative(segment.fromKm)
    && finiteNonnegative(segment.toKm) && segment.toKm >= segment.fromKm);
  const timelineStartKm = validTimeline ? Math.min(...data.segments.map((segment) => segment.fromKm)) : null;
  const totalKm = finiteNonnegative(overall.totalDistanceKm) ? overall.totalDistanceKm
    : validTimeline ? Math.max(...data.segments.map((segment) => segment.toKm)) : null;

  return (
    <Card>
        {historyControls}
      {/* 헤더 */}
      <div className="flex items-center flex-wrap gap-2 mb-3">
        <Text as="h2" variant="subtitle" weight={600}>{header}</Text>
        {tempBadge && <Text variant="caption" tone="tertiary">{tempBadge}</Text>}
        {data.isVirtualPower && <Text variant="caption" tone="tertiary">{t("ai.virtualPower")}</Text>}
        {canGenerate && !history.selected && (
          <IconButton size="sm" variant="ghost" className="ml-auto" onClick={retryFullAnalysis} disabled={full.loading}
            aria-label={reanalyzeLabel} title={reanalyzeLabel} icon={<RefreshCw size={ICON_SIZE.sm} />} />
        )}
      </div>
      {/* 다시 분석 사유는 버튼 문구 대신 헤더 아래 작은 안내로 둔다 — 사유가 있을 때만. */}
      {canGenerate && !history.selected && ownerReanalysis && (
        <Text variant="caption" tone="tertiary" as="p" className="mb-3">
          {t(ownerReanalysis === "analyst_updated" ? "ai.reanalysisReason.analystUpdated" : "ai.reanalysisReason.inputsChanged")}
        </Text>
      )}

      {(generatedAt || analystVersion || ownerReanalysis) && (
        <div className="flex items-center flex-wrap gap-2 mb-3">
          {(generatedAt || analystVersion) && (
            <Text variant="caption" tone="tertiary" as="p">
              {generatedAt && (
                <>
                  {t("ai.generatedAt")} {" "}
                  <time dateTime={generatedAt.toISOString()}>
                    {new Intl.DateTimeFormat(lang === "en" ? "en-US" : "ko-KR", { dateStyle: "medium", timeStyle: "short" }).format(generatedAt)}
                  </time>
                </>
              )}
              {analystVersion && <>{generatedAt ? " · " : ""}{t("ai.analystVersion", { version: analystVersion })}</>}
            </Text>
          )}
        </div>
      )}
      {!history.selected && triggerFull && full.loading && (
        <p role="status" className="mb-3 text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)" }}>
          {t("ai.refreshingHint")}
        </p>
      )}
      {!history.selected && error && (
        <div className="mb-3">
          <p role="alert" className="text-[length:var(--fs-sm)]" style={{ color: "var(--color-error)" }}>
            {t("ai.refreshFailedHint")}
          </p>
          <Button size="sm" variant="secondary" onClick={authError ? () => signIn() : appCheckThrottled ? restartAfterAppCheckThrottle : retryFullAnalysis}>
            {t(authError ? "ai.loginBtn" : appCheckThrottled ? "ai.appCheckRestartBtn" : "ai.retryBtn")}
          </Button>
        </div>
      )}

      <Text variant="body" tone="primary" as="p">{data.summary}</Text>

      <NarrativeComparisonGrounding grounding={data.comparisonGrounding} generatedAt={data.generatedAt} />

      {/* 전체 플래그 */}
      {overall.flags.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {/* stop_heavy 는 AI 해석 입력용 서버 플래그 — 요약 본문에 녹아 있으므로 칩으로 따로 그리지 않는다. */}
          {overall.flags.filter((f) => f !== "stop_heavy").map((f) => <FlagChip key={f} flag={f} t={t} />)}
        </div>
      )}

      {/* 컴팩트 타임라인 바 (존 색, 거리 비례). 구버전 결손은 저장된 구간 경계만 사용한다. */}
      {validTimeline && totalKm != null && <><div className="flex w-full mt-4 rounded-[var(--r-sm)] overflow-hidden" style={{ height: "10px" }}>
        {data.segments.map((s) => (
          <div
            key={`${s.fromKm}-${s.toKm}`}
            title={`${s.fromKm}–${s.toKm}km ${s.zone ?? ""} ${s.avgTempC != null ? s.avgTempC + "°" : ""}`}
            style={{ flexGrow: Math.max(0.001, s.toKm - s.fromKm), background: zoneVar(s.zone) }}
          />
        ))}
      </div>
      <div className="flex justify-between mt-1">
        <Text variant="caption" tone="tertiary" mono>{timelineStartKm}km</Text>
        <Text variant="caption" tone="tertiary" mono>{totalKm}km</Text>
      </div></>}

      {/* 구간별 코칭 (접기/펼치기, 기본 펼침). 빈 내러티브 구간은 타임라인에만 유지. */}
      {coachedSegments.length > 0 && (
        <>
          <div className="flex items-center justify-between mt-4">
            <Text variant="eyebrow" tone="tertiary">{t("ai.segmentAnalysis", { count: coachedSegments.length })}</Text>
            <Button size="sm" variant="ghost" onClick={() => setExpanded((v) => !v)}>
              {expanded ? t("ai.collapse") : t("ai.expand")}
            </Button>
          </div>
          {expanded && (
            <div className="mt-1">
              {coachedSegments.map((s) => <SegmentRow key={`${s.fromKm}-${s.toKm}`} seg={s} sport={sport} t={t} />)}
            </div>
          )}
        </>
      )}

      {/* 코치 처방 (진단 뒤 행동 권고). 구버전 캐시(rsn-v9)는 미포함 → 조용히 숨김 */}
      {data.prescriptions && data.prescriptions.length > 0 && (
        <PrescriptionBlock items={data.prescriptions} t={t} />
      )}
    </Card>
  );
}
