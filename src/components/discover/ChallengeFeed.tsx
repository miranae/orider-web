/**
 * ChallengeFeed — 공개 프론트엔드용 Discover 카드.
 *
 * 개인화 세그먼트 예측과 챌린지 생성 로직은 서버/비공개 코드 경계 안에 둔다.
 * 공개 클라이언트는 정적 overview와 공개 코스 메타데이터만 사용해 탐색용 카드를 렌더링한다.
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Mountain, Route as RouteIcon, Trophy } from "lucide-react";
import { logClientError } from "../../services/errorLogger";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { MONTHLY_CHALLENGE_TIERS, useMonthlyChallenge, type MonthlyChallengeTier } from "../../hooks/useMonthlyChallenge";
import { useCourseCatalog } from "../../features/courses/useCourseCatalog";
import { LocalizedLink as Link } from "../LocalizedLink";
import { Button, Card, Chip, Text } from "../../theme/components";
import { fetchStaticJson } from "../../utils/staticJson";
import { segmentTileUrl } from "../../utils/segmentTiles";
import { formatSegmentRegion } from "../../utils/regionName";
import { localeTag } from "../../utils/localeDate";
import { ICON_SIZE } from "../../theme/tokens/icon";

interface OverviewSeg {
  id: string;
  name: string;
  distance: number;
  averageGrade: number;
  climbCategory: number;
  city?: string;
  state?: string;
}

const km = (m: number) => (m / 1000).toFixed(1);
// "2026-12" 를 Date 문자열로 넘기면 UTC 로 읽혀 음수 시간대에서 전달이 된다 — 숫자로 나눠 UTC 로 형식화한다.
const monthName = (monthKey: string) => {
  const [year, month] = monthKey.split("-").map(Number);
  return new Intl.DateTimeFormat(localeTag(), { month: "long", timeZone: "UTC" }).format(Date.UTC(year!, month! - 1, 1));
};
const catLabel = (c: number) => (c >= 5 ? "HC" : c >= 1 ? `Cat ${c}` : "");

export default function ChallengeFeed({ part = "all" }: { part?: "all" | "monthly" | "courses" }) {
  const { t } = useTranslation("common");
  const { user } = useAuth();
  const { showToast } = useToast();
  const monthly = useMonthlyChallenge(part === "all" || part === "monthly" ? user?.uid : undefined);
  const [segments, setSegments] = useState<OverviewSeg[] | null>(null);
  const catalog = useCourseCatalog("popular", undefined, 4, part !== "monthly");
  const courses = catalog.loading ? null : catalog.courses;

  useEffect(() => {
    if (part !== "all") return;
    let cancelled = false;
    fetchStaticJson<{ segments: OverviewSeg[] }>(segmentTileUrl("overview.json"))
      .then((data) => { if (!cancelled) setSegments(data.segments); })
      .catch((err) => {
        logClientError("ChallengeFeed.overview", err, {});
        if (!cancelled) setSegments([]);
      });
    return () => { cancelled = true; };
  }, [part]);

  const notable = useMemo(() => {
    if (!segments) return null;
    return segments
      .filter((segment) => segment.climbCategory >= 1)
      .sort((a, b) => b.climbCategory - a.climbCategory || b.distance - a.distance || a.id.localeCompare(b.id))
      .slice(0, 4);
  }, [segments]);

  return (
    <div className="space-y-5">
      {user && part !== "courses" && (
        <section data-testid="E4-1" aria-labelledby="personal-monthly-challenge-title">
          <SectionHeader icon={Trophy} title={t("discover.challenge.monthlyTitle")} />
          <Card padding="none" className="p-4!">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="personal-monthly-challenge-title" className="font-semibold" style={{ color: "var(--ink-0)" }}>
                  {t("discover.challenge.monthlyHeading", { month: monthName(monthly.monthKey) })}
                </h3>
                <Text as="p" variant="body" tone="tertiary">{t("discover.challenge.monthlyDescription")}</Text>
              </div>
              {monthly.participation && <Chip>{t("discover.challenge.joined")}</Chip>}
            </div>
            {monthly.loading ? (
              <Text as="p" variant="body" tone="tertiary" style={{ marginTop: "var(--space-3)" }}>{t("discover.challenge.loading")}</Text>
            ) : monthly.participation && monthly.error ? (
              <Text as="p" variant="body" tone="tertiary" style={{ marginTop: "var(--space-3)" }}>{t("common:error.title")}</Text>
            ) : monthly.participation && monthly.progress ? (
              <div className="mt-4">
                <div data-testid="E4-1-2" className="flex justify-between text-[length:var(--fs-sm)]" style={{ color: "var(--ink-2)" }}>
                  <span>{monthly.progress.distanceKm.toLocaleString(undefined, { maximumFractionDigits: 1 })} km</span>
                  <span>{monthly.participation.tierKm.toLocaleString()} km</span>
                </div>
                <div
                  role="progressbar"
                  aria-label={t("discover.challenge.monthlyProgressLabel")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(monthly.progress.percent)}
                  className="h-2 mt-2 overflow-hidden rounded-full"
                  style={{ background: "var(--bg-3)" }}
                >
                  <div className="h-full rounded-full" style={{ width: `${monthly.progress.percent}%`, background: "var(--lime)" }} />
                </div>
                <Text as="p" variant="body" tone={monthly.progress.completed ? "accent" : "tertiary"} style={{ marginTop: "var(--space-2)" }}>
                  {monthly.progress.completed
                    ? t("discover.challenge.monthlyCompleted")
                    : t("discover.challenge.monthlyRemaining", { distance: monthly.progress.remainingKm.toLocaleString(undefined, { maximumFractionDigits: 1 }) })}
                </Text>
              </div>
            ) : (
              <>
              <Text as="p" variant="body" data-testid="monthly-preview" style={{ marginTop: "var(--space-3)" }}>
                {[
                  monthly.distanceKm === null ? null : t("discover.challenge.monthlySoFar", { distance: monthly.distanceKm.toLocaleString(undefined, { maximumFractionDigits: 1 }) }),
                  t("discover.challenge.monthlyDaysLeft", { days: monthly.daysLeft }),
                ].filter(Boolean).join(" · ")}
              </Text>
              <div className="flex flex-wrap gap-2 mt-4">
                {MONTHLY_CHALLENGE_TIERS.map((tier) => (
                  <Button data-testid="E4-1-1"
                    key={tier}
                    variant="secondary"
                    size="md"
                    disabled={monthly.joining}
                    onClick={() => {
                      void monthly.join(tier as MonthlyChallengeTier)
                        .then(() => showToast(t("discover.challenge.joinSuccess", { tier })))
                        .catch((err) => {
                          logClientError("ChallengeFeed.monthlyJoin", err, { tier, monthKey: monthly.monthKey });
                          showToast(t("discover.challenge.joinFailed"), "error");
                        });
                    }}
                  >
                    {t("discover.challenge.joinTier", { tier })}
                  </Button>
                ))}
              </div>
              </>
            )}
          </Card>
        </section>
      )}

      {part === "all" && <FallbackSegments segments={notable} />}

      {part !== "monthly" && courses && courses.length > 0 && (
        <section data-testid="E1-2">
          <SectionHeader icon={RouteIcon} title={t("discover.challenge.popularCourses")} />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {courses.map((course) => (
              <Link data-testid="E1-2-1" key={course.id} to={`/course/${course.id}`}>
                <Card padding="none" className="p-3! h-full hover:border-[var(--lime)]/50 transition-colors">
                  <span className="font-semibold text-[length:var(--fs-sm)] truncate" style={{ color: "var(--ink-0)" }}>{course.name}</span>
                  <div className="text-[length:var(--fs-xs)] mt-0.5" style={{ color: "var(--ink-3)" }}>
                    {km(course.distance)}km · ↑{Math.round(course.elevationGain)}m
                  </div>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function SectionHeader({ icon: Icon, title }: { icon: typeof Mountain; title: string }) {
  return (
    <div className="flex items-center gap-1.5 mb-2">
      <Icon size={ICON_SIZE.sm} style={{ color: "var(--lime)" }} />
      <Text as="h2" variant="title">{title}</Text>
    </div>
  );
}

function FallbackSegments({ segments }: { segments: OverviewSeg[] | null }) {
  const { t, i18n } = useTranslation("common");
  if (!segments || segments.length === 0) return null;
  return (
    <section>
      <SectionHeader icon={Mountain} title={t("discover.challenge.notable")} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {segments.map((segment) => {
          const region = formatSegmentRegion(segment.city, segment.state, i18n.language);
          return (
          <Link key={segment.id} to={`/segment/${segment.id}`}>
            <Card padding="none" className="p-3! h-full hover:border-[var(--lime)]/50 transition-colors">
              <div className="flex items-center gap-2">
                {catLabel(segment.climbCategory) && (
                  <span className="text-[length:var(--fs-xs)] px-1.5 py-0.5 rounded-[var(--r-sm)] font-bold" style={{ background: "var(--bg-3)", color: "var(--lime)" }}>
                    {catLabel(segment.climbCategory)}
                  </span>
                )}
                <span className="font-semibold text-[length:var(--fs-sm)] truncate" style={{ color: "var(--ink-0)" }}>{segment.name}</span>
              </div>
              <div className="text-[length:var(--fs-xs)] mt-0.5" style={{ color: "var(--ink-3)" }}>
                {km(segment.distance)}km · {Number.isFinite(segment.averageGrade) ? segment.averageGrade.toFixed(1) : "0.0"}%{region ? ` · ${region}` : ""}
              </div>
            </Card>
          </Link>
          );
        })}
      </div>
    </section>
  );
}
