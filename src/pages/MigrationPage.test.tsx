import { AuthContextProvider, type AuthContextValue } from "../contexts/AuthContext";
import { setCallableImplementation, setCallableResult } from "../__tests__/mocks/firebase";
import { createMockProfile } from "../__tests__/fixtures/mockData";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import MigrationPage, { calculateMigrationProgressPercent } from "./MigrationPage";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";

describe("MigrationPage", () => {
  it("calculates partial migration progress without NaN", () => {
    expect(calculateMigrationProgressPercent({
      totalActivities: 100,
      currentPage: 1,
    })).toBe(0);
  });

  it("shows landing step for unauthenticated users", async () => {
    renderWithProviders(<MigrationPage />, { authenticated: false });
    await waitFor(() => {
      const content = document.body.textContent ?? "";
      expect(
        content.includes("Strava") || content.includes("가져오기"),
      ).toBeTruthy();
    });
  });

  it("shows migration steps for authenticated user without Strava", async () => {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: { stravaConnected: false },
    });
    await waitFor(() => {
      // Landing step should be shown
      const content = document.body.textContent ?? "";
      expect(content.includes("Strava") || content.includes("연동")).toBeTruthy();
    });
  });

  it("shows scope selection for new Strava-connected user", async () => {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: { stravaConnected: true },
    });
    await waitFor(() => {
      // Should show landing step since no migration started
      const content = document.body.textContent ?? "";
      expect(
        content.includes("가져오기") ||
        content.includes("복사") ||
        content.includes("Strava"),
      ).toBeTruthy();
    });
  });

  it("shows progress step when migration is running", async () => {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: {
        stravaConnected: true,
        migration: {
          status: "RUNNING",
          scope: { period: "recent_90", includePhotos: false, includeSegments: false },
          progress: {
            totalActivities: 100,
            importedActivities: 50,
            skippedActivities: 0,
            currentPage: 1,
            totalPages: 5,
            phase: "activities",
            totalStreams: 0,
            fetchedStreams: 0,
            failedStreams: 0,
            startedAt: Date.now() - 60000,
            updatedAt: Date.now(),
            queuePosition: null,
            waitUntil: null,
            estimatedMinutes: 5,
          },
          report: null,
        },
      },
    });
    await waitFor(() => {
      const content = document.body.textContent ?? "";
      expect(
        content.includes("진행") || content.includes("50") || content.includes("활동"),
      ).toBeTruthy();
    });
  });

  it("does not render NaN progress for partial progress documents", async () => {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: {
        stravaConnected: true,
        migration: {
          status: "RUNNING",
          scope: { period: "recent_90", includePhotos: false, includeSegments: false },
          progress: {
            totalActivities: 100,
            currentPage: 1,
            totalPages: 5,
            phase: "activities",
            totalStreams: 0,
            fetchedStreams: 0,
            failedStreams: 0,
            startedAt: Date.now() - 60000,
            updatedAt: Date.now(),
            queuePosition: null,
            waitUntil: null,
            estimatedMinutes: 5,
          },
          report: null,
        },
      },
    });

    await waitFor(() => {
      expect(document.body.textContent ?? "").not.toContain("NaN");
    });
  });

  it.each([
    [2, true],
    [0, false],
    [undefined, false],
  ])("shows the other-account exclusion count only when positive (%s)", async (otherAccountStreams, shown) => {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: {
        stravaConnected: true,
        migration: {
          status: "RUNNING",
          progress: {
            totalActivities: 10, importedActivities: 5, skippedActivities: 0, currentPage: 1,
            startedAt: Date.now(), updatedAt: Date.now(), queuePosition: null, waitUntil: null,
            otherAccountStreams,
          },
          report: null,
        },
      },
    });
    await screen.findByRole("button", { name: "취소하기" });
    expect(screen.queryByText(/다른 계정에 있음/) !== null).toBe(shown);
    if (shown) expect(screen.getByText("다른 계정에 있음 2건")).toBeInTheDocument();
  });

  function renderReport(withReport = true) {
    renderWithProviders(<MigrationPage />, {
      authenticated: true,
      profile: {
        stravaConnected: true,
        migration: {
          status: "DONE",
          scope: { period: "all", includePhotos: false, includeSegments: false },
          progress: null,
          report: withReport ? {
            totalActivities: 200,
            totalDistance: 5000000,
            totalTime: 360000000,
            totalElevation: 30000,
            totalCalories: 150000,
            totalPhotos: 0,
            totalSegmentEfforts: 0,
            totalStreams: 200,
            earliestActivity: Date.now() - 365 * 86400000,
            latestActivity: Date.now() - 86400000,
            topRoutes: [],
          } : null,
        },
      },
    });
  }

  it("does not offer to import excluded activities or report a match", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 1, totalImported: 0, missingActivityCount: 0, excludedActivityCount: 1,
    } });
    renderReport();
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    expect(await screen.findByText(/활동 1개는 자동으로/)).toBeInTheDocument();
    expect(screen.queryByText(/완벽하게 일치/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "누락된 활동 가져오기" })).not.toBeInTheDocument();
  });

  it("shows O-Rider-only activities without offering a repair or deletion", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 1, totalImported: 2, missingActivityCount: 0, localOnlyActivityCount: 1,
    } });
    renderReport();
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    expect(await screen.findByText(/O-Rider에만 있는 활동 1개/)).toBeInTheDocument();
    expect(screen.queryByText(/완벽하게 일치|자동으로 가져올 수 없습니다/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "누락된 활동 가져오기" })).not.toBeInTheDocument();
  });

  it("keeps the local-only count after importing a different missing activity", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 2, totalImported: 2, missingActivityCount: 1, localOnlyActivityCount: 1,
    } });
    setCallableResult("stravaMigrationFix", { data: { activitiesImported: 1 } });
    renderReport();
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    expect(await screen.findByText(/O-Rider에만 있는 활동 1개/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "누락된 활동 가져오기" }));
    expect(await screen.findByText("3개")).toBeInTheDocument();
    expect(screen.getByText(/O-Rider에만 있는 활동 1개/)).toBeInTheDocument();
    expect(screen.queryByText(/완벽하게 일치/)).not.toBeInTheDocument();
  });

  it("retains legacy exclusions and counts skipped imports after a partial fix", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 5, totalImported: 2, missingActivityCount: 2,
    } });
    setCallableResult("stravaMigrationFix", { data: { activitiesImported: 1 } });
    renderReport(false);
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    expect(await screen.findByText(/활동 1개는 자동으로/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "누락된 활동 가져오기" }));
    expect(await screen.findByText(/활동 2개는 자동으로/)).toBeInTheDocument();
    expect(screen.getByText("3개")).toBeInTheDocument();
    expect(screen.queryByText(/완벽하게 일치/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "누락된 활동 가져오기" })).not.toBeInTheDocument();
  });

  it.each([true, false])("continues checking page by page and offers import only at the end (report available: %s)", async (withReport) => {
    const verify = vi.fn().mockResolvedValue({ data: {
      totalStrava: 50, totalImported: 49, missingActivityCount: 1, nextPage: 2,
    } });
    setCallableImplementation("stravaMigrationVerify", verify);
    renderReport(withReport);
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    const resume = await screen.findByRole("button", { name: "이어서 확인" });
    expect(screen.getByText(/일부만 확인/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "누락된 활동 가져오기" })).not.toBeInTheDocument();
    expect(verify).toHaveBeenCalledTimes(1);
    verify.mockResolvedValue({ data: {
      totalStrava: 51, totalImported: 50, missingActivityCount: 1, nextPage: null,
    } });
    fireEvent.click(resume);
    expect(await screen.findByRole("button", { name: "누락된 활동 가져오기" })).toBeInTheDocument();
    expect(screen.queryByText(/일부만 확인/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "이어서 확인" })).not.toBeInTheDocument();
  });

  it("offers to continue importing instead of showing an error when activities remain", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 300, totalImported: 0, missingActivityCount: 300, nextPage: null,
    } });
    const fix = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("server notice"), { code: "functions/resource-exhausted" }))
      .mockResolvedValue({ data: { activitiesImported: 300 } });
    setCallableImplementation("stravaMigrationFix", fix);
    renderReport();
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 가져오기" }));
    const resume = await screen.findByRole("button", { name: "계속 가져오기" });
    expect(screen.queryByText("server notice")).not.toBeInTheDocument();
    expect(fix).toHaveBeenCalledTimes(1);
    fireEvent.click(resume);
    expect(await screen.findByText(/완벽하게 일치/)).toBeInTheDocument();
  });

  it.each([true, false])("keeps the previous result when rechecking fails (report available: %s)", async (withReport) => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 3, totalImported: 2, missingActivityCount: 1,
    } });
    setCallableResult("stravaMigrationFix", { data: { activitiesImported: 0 } });
    renderReport(withReport);
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 가져오기" }));
    expect(await screen.findByText(/활동 1개는 자동으로/)).toBeInTheDocument();
    let reject!: (reason: Error) => void;
    const response = new Promise((_, fail) => { reject = fail; });
    setCallableImplementation("stravaMigrationVerify", () => response);
    fireEvent.click(screen.getByRole("button", { name: "누락된 활동 확인" }));
    expect(screen.getByRole("button", { name: "확인 중..." })).toBeDisabled();
    await act(async () => {
      reject(new Error("rate limited"));
      await response.catch(() => {});
    });
    expect(screen.getByText(/활동 1개는 자동으로/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "누락된 활동 확인" })).toBeEnabled();
  });

  it("shows a match after all missing activities were imported", async () => {
    setCallableResult("stravaMigrationVerify", { data: {
      totalStrava: 3, totalImported: 2, missingActivityCount: 1, excludedActivityCount: 0,
    } });
    setCallableResult("stravaMigrationFix", { data: { activitiesImported: 1 } });
    renderReport();
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 가져오기" }));
    expect(await screen.findByText(/완벽하게 일치/)).toBeInTheDocument();
  });

  it("discards pending verification results when the account changes", async () => {
    const session: AuthContextValue = {
      user: { uid: "first" } as AuthContextValue["user"],
      profile: createMockProfile({ stravaConnected: true, migration: { status: "DONE", progress: null, report: null } }),
      loading: false, profileLoading: false, signIn: vi.fn(), logout: vi.fn(),
    };
    let resolve!: (value: unknown) => void;
    const response = new Promise((done) => { resolve = done; });
    setCallableImplementation("stravaMigrationVerify", () => response);
    const page = () => <AuthContextProvider value={{ ...session }}><MigrationPage /></AuthContextProvider>;
    const view = renderWithProviders(page(), { authenticated: true });
    fireEvent.click(await screen.findByRole("button", { name: "누락된 활동 확인" }));
    expect(screen.getByRole("button", { name: "확인 중..." })).toBeDisabled();
    session.user = { uid: "second" } as AuthContextValue["user"];
    view.rerender(page());
    await act(async () => {
      resolve({ data: { totalStrava: 5, totalImported: 3, missingActivityCount: 2 } });
      await response;
    });
    expect(screen.getByRole("button", { name: "누락된 활동 확인" })).toBeEnabled();
    expect(screen.queryByText("누락 데이터 확인")).not.toBeInTheDocument();
  });

  it("shows report step when migration is done", async () => {
    renderReport();
    await waitFor(() => {
      const content = document.body.textContent ?? "";
      expect(content.includes("200") || content.includes("완료")).toBeTruthy();
    });
  });
});


it("distinguishes a pending profile from an unavailable profile and recovers when it arrives", async () => {
  const session: AuthContextValue = {
    user: { uid: "test-uid" } as AuthContextValue["user"], profile: null, loading: false,
    profileLoading: true, signIn: vi.fn(), logout: vi.fn(),
  };
  const page = () => <AuthContextProvider value={{ ...session }}><MigrationPage /></AuthContextProvider>;
  const view = renderWithProviders(page(), { authenticated: true });
  expect(screen.getByRole("status", { name: "불러오는 중" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Strava 활동 가져오기" })).not.toBeInTheDocument();
  session.profileLoading = false;
  view.rerender(page());
  expect(screen.getByRole("alert")).toHaveTextContent("프로필을 불러오지 못했어요");
  expect(screen.getByRole("button", { name: "다시 시도" })).toBeInTheDocument();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  session.profile = createMockProfile({ stravaConnected: false });
  view.rerender(page());
  expect(await screen.findByRole("button", { name: "Strava 연결하기" })).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
