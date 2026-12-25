import { screen } from "@testing-library/react";
import type { TFunction } from "i18next";
import type { ActivityDiscoveryItem } from "@shared/activity-discovery";
import { stravaRecordOf } from "@shared/analysis/stravaRecord";
import { CompactActivityCard } from "./MobileFeedPage";
import { ActivityStatsGrid } from "../../features/activity/detail/ActivityStatsGrid";
import { resolveSummaryStripStats } from "../../features/activity/detail/summaryStripStats";
import { mapDiscoveryActivity } from "../../services/activityDiscovery";
import { savedActivityMetricsState } from "../../services/savedActivityMetrics";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";

vi.mock("../../services/analytics", () => ({ track: vi.fn() }));
vi.mock("../activity/ActivitySocialFooter", () => ({ default: () => null }));

/** 저장 지표와 recorded summary(Strava 제공자 값)가 서로 다른 활동 */
function item(source: "strava" | "orider", type: "Ride" | "Run"): ActivityDiscoveryItem {
  return {
    viewerHasKudos: false, presentationRevision: "a".repeat(64),
    activity: {
      id: "a1", userId: "owner", nickname: "Synthetic", profileImage: null, type, discipline: type === "Run" ? "run" : "bike", source,
      startTime: 1_000, endTime: 2_401_000, createdAt: 1_000, description: "활동", visibility: "everyone", photoCount: 0, kudosCount: 0, commentCount: 0, externalId: null,
      summary: { distance: 7_500, ridingTimeMillis: 1_912_000, averageSpeed: 14.1, maxSpeed: 30, elevationGain: 91 }, summarySource: "recorded",
      effectiveFacts: { source: "activity_metrics", status: "ready", inputRevision: "a", computedAt: 1, coverage: "complete", thresholdBasis: null, powerSource: null,
        metrics: { distanceKm: 7.5, durationSec: 2_400, movingTimeSec: 2_042, pauseTimeSec: 358, elevationGainM: 87, avgSpeedKph: 14.5, maxSpeedKph: 30 } },
    },
    content: { status: "pending" }, mapPreview: { imageUrl: null, encodedPolyline: null },
  };
}

it.each([["strava", "Ride"], ["strava", "Run"], ["orider", "Ride"]] as const)("%s %s 의 시간·속도·고도는 피드와 상세에서 같다", (source, type) => {
  const data = item(source, type);
  const activity = mapDiscoveryActivity(data);
  const feed = renderWithProviders(<CompactActivityCard activity={activity} />);
  const feedText = feed.container.textContent!;
  feed.unmount();

  // 상세의 입력: Strava 는 활동 문서의 제공자 원본, 그 밖은 저장 지표.
  const provider = source === "strava" ? stravaRecordOf({ source, stravaSummaryV1: { version: 1, distance: 7_500, moving_time: 1_912, elapsed_time: 2_400, average_speed: 14.1 / 3.6, total_elevation_gain: 91 } }) : null;
  const metrics = data.activity.effectiveFacts.metrics!;
  const stats = resolveSummaryStripStats(savedActivityMetricsState({ ...metrics, version: 999 }), {
    summary: activity.summary, stravaRecord: provider, avgPowerValue: null, avgSpeedFallbackKph: null, normalizedPowerValue: null, hasStreamPowerCandidate: false,
  });
  renderWithProviders(<ActivityStatsGrid stats={stats} summary={activity.summary} sport={type === "Run" ? "run" : "ride"} showElevation stravaRecord={provider}
    elapsedTimeMillis={2_400_000} movingTimeSec={provider ? provider.moving_time : metrics.movingTimeSec} pauseTimeSec={metrics.pauseTimeSec}
    displayAvgKph={stats.avgSpeedKph.value!} displayAvgImplausible={false} avgSpeedImplausible={false} maxSpeedImplausible={false}
    speedVal={value => value.toFixed(1)} speedUnit="km/h" elevVal={value => String(value)} elevUnit="m" t={((key: string) => key) as TFunction<"activity">} />);

  const expected = source === "strava"
    ? ["31:52", type === "Run" ? /4:15/ : /14\.1/, "91"]
    : ["34:02", /14\.5/, "87"];
  const detailText = screen.getByTestId("activity-stats-grid").textContent!;
  for (const value of expected) {
    expect(feedText).toMatch(value);
    expect(detailText).toMatch(value);
  }
});
