import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getDoc } from "firebase/firestore";
import { auth } from "../services/firebase";
import { getCurrentUser, setCallableImplementation, setCallableResult, setDocData, mockCallableInvocations } from "../__tests__/mocks/firebase";
import { createMockActivity } from "../__tests__/fixtures/mockData";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import ActivityPage from "./ActivityPage";
import { resetRuntimeConfigForTests } from "../services/runtimeConfig";
vi.mock("../components/AnalysisTab", () => ({ default: ({ serverMetrics }: { serverMetrics: { metrics: { avgPower: number } | null } }) => <p>saved watts {serverMetrics.metrics?.avgPower}</p>, AnalysisLapTable: () => null }));
vi.mock("../hooks/useFitnessTimeseries", () => ({ useFitnessTimeseries: () => ({ timeseries: null, loaded: true }) }));
vi.mock("../hooks/usePdc", () => ({ usePdc: () => ({ status: "missing", pdc: null }) }));
vi.mock("../components/RouteMap", () => ({ default: () => <div /> }));
vi.mock("../components/ElevationChart", () => ({ default: () => <div /> }));
vi.mock("../components/activity/AiRideAnalysisCard", () => ({ default: () => <div /> }));
vi.mock("chart.js", async () => (await import("../__tests__/fixtures/activityChartRegistryMock")).activityChartRegistryMock);
vi.mock("react-router-dom", async importOriginal => ({ ...await importOriginal<typeof import("react-router-dom")>(), useParams: () => ({ activityId: "test-activity" }) }));
  it("recovers transient raw activity failure through the ACL detail without rereading raw activity", async () => {
    resetRuntimeConfigForTests({ publicActivityDetailEnabled: false });
    const original = vi.mocked(getDoc).getMockImplementation()!;
    vi.mocked(getDoc).mockImplementation((...args) => {
      if ((args[0] as { path?: string }).path === "activities/test-activity") return Promise.reject({ code: "unavailable" });
      return original(...args);
    });
    const activity = createMockActivity({ id: "test-activity", userId: "test-uid", description: "보존된 대체 조회 활동" });
    setCallableResult("getActivityPublicDetail", { data: { activity, viewerHasKudos: false, metrics: { version: 1, avgPower: 222 }, content: { activityId: activity.id, status: "ready", comments: [], photos: [] } } });
    try {
      renderWithProviders(<ActivityPage />, { authenticated: true });
      // The global SDK mock clones auth observer users; this case models real Firebase identity.
      Object.assign(auth, { currentUser: getCurrentUser() });
      await waitFor(() => expect(mockCallableInvocations.filter(call => call.name === "getActivityPublicDetail")).toHaveLength(1));
      // 화면 전체를 getByRole 로 훑으면 게이트 부하에서 5초를 넘겨, 글자·접근 이름으로 찾는다.
      const analysisTab = (await screen.findByText("분석", { selector: '[role="tab"], [role="tab"] *' })).closest('[role="tab"]')!;
      expect(screen.getByText("보존된 대체 조회 활동")).toBeInTheDocument();
      fireEvent.click(analysisTab);
      // 저장된 분석·새 분석은 분석 머리글의 아이콘 버튼으로 접혀 있다
      expect(screen.queryByLabelText("분석 상태 확인")).not.toBeInTheDocument();
      expect(screen.queryByText("분석 상태 확인")).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("저장된 분석과 새 분석"));
      expect(screen.getByText("분석 상태 확인").closest("button")).not.toBeNull();
      expect(screen.getByText("saved watts 222")).toBeInTheDocument();
      const revisionId = "a".repeat(64);
      setCallableImplementation("getActivityAnalysisHistory", input => ({ data: { items: [{ revisionId, calculatedAt: 1000, calculatorVersion: 1 }], nextCursor: null,
        selected: (input as { revisionId?: string }).revisionId ? { revisionId, metrics: { version: 1, avgPower: 111 } } : null } }));
      fireEvent.click(screen.getByRole("button", { name: "이전 분석 보기" }));
      fireEvent.click(await screen.findByRole("button", { name: /버전 1 ·/ }));
      await screen.findByText("saved watts 111");
      fireEvent.click(screen.getByRole("button", { name: "현재 분석으로 돌아가기" }));
      await screen.findByText("saved watts 222");
      expect(mockCallableInvocations.filter(call => call.name === "getActivityPublicDetail")).toHaveLength(1);
      expect(mockCallableInvocations.filter(call => /requestActivityReanalysis|refreshActivity/.test(call.name))).toHaveLength(0);
    } finally { vi.mocked(getDoc).mockImplementation(original); Object.assign(auth, { currentUser: undefined }); }
  });

it("로그인하지 않은 사람의 「권한이 없습니다」 문구를 누르면 로그인 창을 연다 — 로그인한 사람에겐 글자 그대로", async () => {
  resetRuntimeConfigForTests({ publicActivityDetailEnabled: false });
  const original = vi.mocked(getDoc).getMockImplementation()!;
  vi.mocked(getDoc).mockImplementation((...args) => {
    if ((args[0] as { path?: string }).path === "activities/test-activity") return Promise.reject({ code: "permission-denied" });
    return original(...args);
  });
  try {
    const view = renderWithProviders(<ActivityPage />);
    const message = await screen.findByRole("button", { name: /권한이 없습니다/ });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(message);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    view.unmount();

    renderWithProviders(<ActivityPage />, { authenticated: true });
    expect(await screen.findByText(/권한이 없습니다/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /권한이 없습니다/ })).not.toBeInTheDocument();
  } finally { vi.mocked(getDoc).mockImplementation(original); }
});


it.each(["ready", "denied"])("keeps the authorized owner overview display-only until the canonical read is %s", async outcome => {
  const activity = createMockActivity({ id: "test-activity", userId: "test-uid", description: "먼저 표시된 개요" });
  const initialOwnerActivity = { ...activity, effectiveFacts: { status: "ready", metrics: { distanceKm: 40, durationSec: 3500 } } } as import("../services/publicActivityDetail").PublicActivityDetail["activity"];
  setDocData("activities/test-activity", { ...activity, description: "확정된 전체 기록" });
  const original = vi.mocked(getDoc).getMockImplementation()!;
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const pending = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  vi.mocked(getDoc).mockImplementation((...args) => (args[0] as { path?: string }).path === "activities/test-activity"
    ? pending.then(() => original(...args)) : original(...args));
  try {
    renderWithProviders(<ActivityPage initialOwnerActivity={initialOwnerActivity} />, { authenticated: true });
    expect(await screen.findByText("먼저 표시된 개요")).toBeInTheDocument();
    expect(screen.getByText("40.0km")).toBeInTheDocument();
    expect(screen.getByText("58:20")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "분석" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    if (outcome === "ready") {
      await act(async () => resolve());
      expect(await screen.findByText("확정된 전체 기록")).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "분석" })).toBeInTheDocument();
    } else {
      await act(async () => reject({ code: "permission-denied" }));
      expect(await screen.findByText(/권한이 없습니다/)).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "분석" })).not.toBeInTheDocument();
    }
    expect(screen.queryByText("먼저 표시된 개요")).not.toBeInTheDocument();
  } finally { vi.mocked(getDoc).mockImplementation(original); }
});
