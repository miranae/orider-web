import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ActivityOverviewPresentation } from "@shared/types/activity-overview";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import { savedActivityMetricsState } from "../../../services/savedActivityMetrics";
import { ActivityAnalysisSummary } from "./ActivityAnalysisSummary";

function presentation(
  power: NonNullable<ActivityOverviewPresentation["availability"]>["power"],
  heartRate: NonNullable<ActivityOverviewPresentation["availability"]>["heartRate"],
  session: Partial<ActivityOverviewPresentation["session"]>,
): ActivityOverviewPresentation {
  return {
    coachSentence: "꾸준한 지구력 라이딩이었어요.",
    availability: { power, heartRate, personal: "unavailable", records: "not_applicable" },
    session: { discipline: "bike", movingSec: 1200, ...session },
  };
}

describe("cycling analysis summary", () => {
  it("keeps the summary in place before the first load result and hides provisional load", () => {
    const serverMetrics = savedActivityMetricsState({
      inputPending: true, inputCoverage: "pending", sectionReadiness: { sections: { load: { status: "pending" } } },
    });
    const view = renderWithProviders(<ActivityAnalysisSummary isOwner serverMetrics={serverMetrics} />);
    expect(within(screen.getByTestId("K22-7")).getByRole("status")).toHaveTextContent(/계산하고 있어요/);
    view.rerender(<ActivityAnalysisSummary isOwner serverMetrics={serverMetrics} averageHeartRate={135}
      presentation={presentation("available", "available", { load: 62, normalizedPowerW: 190, intensityFactor: 0.74 })} />);
    const summary = within(screen.getByTestId("K22-7"));
    expect(summary.queryByText("62")).not.toBeInTheDocument();
    expect(summary.queryByLabelText(/IF/)).not.toBeInTheDocument();
    expect(summary.getByText("135")).toBeVisible();
  });

  it("shows dated reference load while a fresh revision is pending", () => {
    const serverMetrics = savedActivityMetricsState({
      computedAt: Date.UTC(2026, 11, 12, 8, 51), inputPending: true, inputCoverage: "pending",
      savedInputCoverage: "partial_terminal", sectionReadiness: { sections: { load: { status: "partial_terminal" } } },
      pendingSectionReadiness: { sections: { load: { status: "pending" } } },
    });
    renderWithProviders(<ActivityAnalysisSummary isOwner={false} serverMetrics={serverMetrics}
      presentation={presentation("available", "available", { load: 62 })} />);
    const summary = within(screen.getByTestId("K22-7"));
    expect(summary.getByText("62")).toBeVisible();
    expect(summary.getByText("참고")).toBeVisible();
    expect(summary.getByText(/이전 분석 · .+ 기준/)).toBeVisible();
    expect(summary.getByRole("status")).toBeVisible();
  });

  it("shows stored power and sensor readings for a measured ride", () => {
    const ride = presentation("available", "available", { load: 62, loadKind: "tss", normalizedPowerW: 190, intensityFactor: 0.74 });
    renderWithProviders(<ActivityAnalysisSummary presentation={ride} isOwner averageHeartRate={135} averageCadence={89} />);
    expect(screen.getByRole("heading", { name: ride.coachSentence })).toBeVisible();
    expect(screen.getByText("135")).toBeVisible();
    expect(screen.getByText("89")).toBeVisible();
    expect(screen.getByLabelText(/IF 0\.74/)).toBeVisible();
    expect(screen.queryByTestId("K22-14")).not.toBeInTheDocument();
  });

  it("pairs the stored estimated-power TSS with an owner-only FTP link", () => {
    const ride = presentation("estimated", "available", { load: 61, loadKind: "tss", loadSource: "estimated_power", normalizedPowerW: 103, intensityFactor: 0.71 });
    const view = renderWithProviders(<ActivityAnalysisSummary presentation={ride} isOwner workKj={147} averageHeartRate={135} />);
    expect(screen.getByRole("link", { name: /추정 파워/ })).toHaveAttribute("href", expect.stringContaining("focus=ftp"));
    expect(screen.getByText("61")).toBeVisible();
    expect(screen.getByText("147")).toBeVisible();
    expect(screen.queryByText("135")).not.toBeInTheDocument();
    expect(screen.getByLabelText(/IF 0\.71/)).toBeVisible();
    view.rerender(<ActivityAnalysisSummary presentation={ride} isOwner={false} />);
    expect(screen.getByTestId("K22-14")).toHaveTextContent(/이 라이더의 활동/);
    expect(within(screen.getByTestId("K22-14")).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText("147")).not.toBeInTheDocument();
  });

  it.each([["load", "반영 훈련 부하"], ["tss", "hrTSS"]] as const)("uses the saved heart-rate load kind %s and links to max HR", (loadKind, label) => {
    const ride = presentation("not_applicable", "available", { load: 32, loadSource: "trimp", loadKind });
    renderWithProviders(<ActivityAnalysisSummary presentation={ride} isOwner averageHeartRate={125} />);
    expect(screen.getByRole("link", { name: /심박/ })).toHaveAttribute("href", expect.stringContaining("focus=max-hr"));
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText("125")).toBeVisible();
    expect(screen.queryByLabelText(/IF/)).not.toBeInTheDocument();
  });

  it("keeps the stored IF for older rides with no sensor availability or NP", () => {
    renderWithProviders(<ActivityAnalysisSummary presentation={{ session: { discipline: "bike", intensityFactor: 0.65 } }} isOwner />);
    expect(screen.getByLabelText(/IF 0\.65/)).toBeVisible();
  });

  it("shows distance and speed for time-only load without power metrics", () => {
    const ride = presentation("not_applicable", "unavailable", { load: 27, loadSource: "time", distanceKm: 12.5 });
    renderWithProviders(<ActivityAnalysisSummary presentation={ride} isOwner={false} averageHeartRate={132} averageSpeedKph={18.2} />);
    expect(screen.getByText("12.50")).toBeVisible();
    expect(screen.getByText("km", { exact: true })).toBeVisible();
    expect(screen.getByText("20:00")).toBeVisible();
    expect(screen.getByText("18.2")).toBeVisible();
    expect(screen.getByText("km/h", { exact: true })).toBeVisible();
    expect(screen.queryByText("132")).not.toBeInTheDocument();
    expect(screen.getByTestId("K22-14")).toHaveTextContent(/이동 시간/);
    expect(screen.queryByLabelText(/IF/)).not.toBeInTheDocument();
  });
});
