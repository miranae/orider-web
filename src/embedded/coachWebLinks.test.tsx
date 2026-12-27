import { screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCollectionDocs, setDocData } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { FirebaseServicesProvider, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { auth, firestore, functions } from "../services/firebase";
import { EmbeddedNavigationContext } from "./EmbeddedNavigationContext";
import FitnessSurface from "./surfaces/FitnessSurface";
import PlanSurface from "./surfaces/PlanSurface";

const plan = vi.hoisted(() => ({ goal: null as Record<string, unknown> | null }));
vi.mock("../hooks/usePlanModel", () => ({ usePlanModel: () => ({ user: { uid: "test-uid" }, goal: plan.goal, discipline: "bike", loading: false,
  loadError: null, freshLoaded: true, goalMatchesDiscipline: true, progress: 0, weeks: [], daysLeft: 30, goalDate: null,
  retryLoad: vi.fn(), refreshPlanWeeks: vi.fn(async () => undefined) }) }));
vi.mock("../contexts/DialogContext", () => ({ useDialog: () => ({ confirm: vi.fn() }) }));

const services: FirebaseServices = {
  scope: "embedded", isSessionApproved: () => true, auth, firestore, functions,
  ensureAppCheckReady: async () => undefined, ensurePublicProfileAppCheckReady: async () => undefined, getAppCheckToken: async () => "app-check",
};

/** 앱 호스트가 여는 코치 표면과 같은 문맥 — `embedded` prop 은 앱에서 넘기지 않는다. */
function openInApp(surface: ReactElement, route: string) {
  return renderWithProviders(<FirebaseServicesProvider services={services}>
    <EmbeddedNavigationContext.Provider value={vi.fn()}>{surface}</EmbeddedNavigationContext.Provider>
  </FirebaseServicesProvider>, { authenticated: true, route });
}
const fitness = (query: string) => openInApp(<FitnessSurface onReady={vi.fn()} retryKey={0} />, `/ko/embed/fitness?${query}`);

/** 앱이 앱 화면으로 바꾸지 못해 외부 브라우저로 여는 주소. */
const webOnlyLinks = (root: HTMLElement) => within(root).queryAllByRole("link").map(link => link.getAttribute("href") ?? "")
  .filter(href => /\/settings\/|\/athlete\/me\/records|#thresholds/.test(href));

beforeEach(() => {
  plan.goal = null;
  setDocData("users/test-uid/fitness/activity_window", { version: 1, windowDays: 90, maxEntries: 768, generation: 1, updatedAt: Date.now(), truncated: false, entries: [] });
});

describe("앱 코치 임베드는 웹 설정·기록 화면으로 나가는 링크를 두지 않는다", () => {
  it("러닝 분석은 준비 안내를 글로 남기고 버튼을 두지 않는다", async () => {
    const { container } = fitness("page=analysis&sport=run");
    const card = await screen.findByTestId("K5-4");
    expect(webOnlyLinks(container)).toEqual([]);
    expect(card).toHaveTextContent("러닝 분석 준비");
    expect(card).toHaveTextContent("기록을 연결하고 훈련 기준을 설정해 주세요.");
  });

  it("사이클 FTP 재평가는 앱 안에서 여는 활동 기록 버튼만 남긴다", async () => {
    fitness("page=analysis&sport=bike&detail=ftp-decision");
    const detail = await waitFor(() => { const found = document.getElementById("ftp-decision"); expect(found).not.toBeNull(); return found!; });
    expect(await within(detail).findByRole("link", { name: "파워 존 분석용 활동 추가" })).toHaveAttribute("href", expect.stringContaining("/ko/embed/fitness?page=records"));
    expect(webOnlyLinks(document.body)).toEqual([]);
  });

  it("활동 기록의 부하 미확인 문구는 글자로 남는다", async () => {
    const now = Date.now();
    setCollectionDocs("activities", [{ id: "ride-1", userId: "test-uid", startTime: now - 60_000, endTime: now, type: "Ride", description: "Ride", visibility: "everyone", createdAt: now, summary: { distance: 12000 } }]);
    const { container } = fitness("page=records&sport=bike");
    expect((await screen.findAllByText(/부하 미확인 \d+건/)).length).toBeGreaterThan(0);
    expect(webOnlyLinks(container)).toEqual([]);
  });

  it("활동 가져오기 창의 연동 안내는 글자로 남는다", async () => {
    fitness("page=records&sport=bike&import=1");
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("연동은 설정에서 관리하세요.");
    expect(webOnlyLinks(dialog)).toEqual([]);
  });

  it("목표의 가정값 안내는 입력 링크 없이 근거만 보인다", async () => {
    plan.goal = { id: "goal", title: "Goal", eventType: "completion", discipline: "bike", assumedBaseline: true };
    const { container } = openInApp(<PlanSurface onReady={vi.fn()} retryKey={0} />, "/ko/embed/plan?page=goals&sport=bike");
    expect(await screen.findByTestId("goal-input-source")).toHaveTextContent("가정값 시작값");
    expect(webOnlyLinks(container)).toEqual([]);
  });
});
