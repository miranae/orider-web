import { createElement } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { setCallableResult } from "../__tests__/mocks/firebase";
import DashboardPage from "./DashboardPage";
import { ORIDER_APP_STORE_URL, ORIDER_PLAY_STORE_URL } from "../constants/appStoreLinks";

vi.mock("../hooks/useMobile", () => ({ useMobile: () => false }));
vi.mock("../utils/yearRecapSeason", () => ({ isYearRecapSeason: () => false }));

describe("Strava empty-state settings links", () => {

  it("keeps the home Strava connection in guidance and the existing-record import in the empty feed", async () => {
    setCallableResult("getActivityDiscovery", { data: {
      items: [], nextCursor: null, exhausted: true, scannedCount: 0, totalCount: null,
      expiresAt: Date.now() + 600_000, order: "startTime_desc", includesUndated: false,
      consistency: "current_authorized_seek_pages",
    } });
    const { container } = renderWithProviders(createElement(DashboardPage), {
      route: "/ko/", authenticated: true, profile: { stravaConnected: false, onboardingStep: "done" },
    });
    const importLink = await screen.findByText("기존 기록 가져오기", { selector: "a" });
    expect(importLink).toHaveRole("link");
    expect(importLink).toHaveAccessibleName("기존 기록 가져오기");
    expect(importLink).toBeVisible();
    expect(importLink).toHaveAttribute("href", "/ko/athlete/me/activities?import=1");
    await waitFor(() => expect(container.querySelector('[data-home-slot="guidance"]')).not.toBeNull());
    const guidance = container.querySelector('[data-home-slot="guidance"]');
    expect(guidance).not.toBeNull();
    // 대시보드 전체를 getByRole 로 훑으면 게이트 부하에서 5초를 넘겨, 글자로 찾고 역할·이름은 찾은 요소에서 확인한다.
    const linkByText = (text: string, scope = screen.getByText.bind(screen)) => {
      const link = scope(text).closest("a")!;
      expect(link).toHaveRole("link");
      expect(link).toHaveAccessibleName(text);
      return link;
    };
    expect(linkByText("Strava 연결", within(guidance as HTMLElement).getByText)).toHaveAttribute("href", "/ko/settings/connections");
    expect(linkByText("Google Play")).toHaveAttribute("href", ORIDER_PLAY_STORE_URL);
    expect(linkByText("App Store")).toHaveAttribute("href", ORIDER_APP_STORE_URL);
  });
});
