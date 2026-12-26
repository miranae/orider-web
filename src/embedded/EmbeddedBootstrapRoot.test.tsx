import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { doc, onSnapshot } from "firebase/firestore";
import { useEffect } from "react";
import { BrowserRouter, MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simulateTokenChange } from "../__tests__/mocks/firebase";
import i18n from "../i18n";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { HOST_THEME_CHANGE_EVENT } from "../contexts/ThemeContext";

import type { EmbeddedBridge, HostBridgeEnvelope, WebMessageType } from "./bridge";
import {
  clearTrainingSurfaceCache,
  getTrainingSurfaceCache,
  prepareTrainingSurfaceCacheOwner,
  setTrainingSurfaceCache,
} from "./trainingSurfaceCache";

const mocks = vi.hoisted(() => {
  const state = {
    currentUser: { uid: "owner-1" } as { uid: string } | null,
    persistentAuth: false,
    persistenceReadiness: null as Promise<boolean> | null,
    queryProviderMounts: vi.fn(),
    queryClientCreations: vi.fn(),
    surfaceHookMounts: vi.fn(),
    surfaceServices: vi.fn<(services: FirebaseServices) => void>(),
    fitnessSurfaceMounts: vi.fn(),
    planSurfaceMounts: vi.fn(),
    surfaceModuleLoads: vi.fn(),
    /** 실제 마운트/언마운트(렌더 횟수가 아니라 effect 기준). */
    surfaceLifecycle: vi.fn(),
    planRunStarter: undefined as unknown,
    planBackgroundRefreshKeys: [] as unknown[],
    logClientError: vi.fn(),
    analysisClosed: false,
    surfaceReadyCallbacks: {
      activityAnalysis: null as (() => void) | null,
      fitness: null as ((status?: "cached" | "fresh" | "error", contentComplete?: boolean) => void) | null,
      plan: null as ((status?: "cached" | "fresh" | "error") => void) | null,
    },
    consumeHandoff: vi.fn().mockResolvedValue(undefined),
    firestore: { instance: "initial" } as object,
    functions: {},
  };
  return {
    ...state,
    embeddedAuth: {
      get currentUser() { return state.currentUser; },
      authStateReady: vi.fn().mockResolvedValue(undefined),
    },
    setCurrentUser(user: { uid: string } | null) {
      state.currentUser = user;
    },
    // 계정 격리 가짜 구현 — 실제 terminate/재생성은 embeddedFirebase.test 가 검증한다.
    account: {
      owner: null as string | null,
      firestore: null as object | null,
      created: 0,
      terminate: vi.fn(),
      isolate: vi.fn(),
      gate: null as Promise<void> | null,
    },
  };
});

vi.mock("@tanstack/react-query", () => ({
  QueryClient: class {
    constructor() {
      mocks.queryClientCreations();
    }
  },
  QueryClientProvider: ({ children }: { children: React.ReactNode }) => {
    mocks.queryProviderMounts();
    return children;
  },
}));

vi.mock("./embeddedFirebase", () => ({
  initEmbeddedFirebase: () => ({
    app: {},
    auth: mocks.embeddedAuth,
    firestore: mocks.account.firestore ?? mocks.firestore,
    functions: mocks.functions,
  }),
  ensureEmbeddedAppCheckReady: vi.fn().mockResolvedValue(undefined),
  getEmbeddedAppCheckToken: vi.fn().mockResolvedValue("embedded-app-check"),
  embeddedAccountReady: (uid: string) => mocks.account.owner === null || mocks.account.owner === uid,
  embeddedAuthPersistsSession: () => mocks.persistenceReadiness ?? mocks.persistentAuth === true,
  embeddedFirestoreOwnerUid: () => mocks.account.owner,
  getEmbeddedFirestore: () => mocks.account.firestore ?? mocks.firestore,
  isolateEmbeddedAccount: (uid: string | null) => mocks.account.isolate(uid),
}));

function resetAccountIsolationMock() {
  mocks.account.owner = null;
  mocks.account.firestore = null;
  mocks.account.created = 0;
  mocks.account.gate = null;
  mocks.account.terminate.mockReset();
  mocks.account.isolate.mockReset();
  mocks.account.isolate.mockImplementation(async (uid: string | null) => {
    if (mocks.account.gate) await mocks.account.gate;
    if (mocks.account.owner === uid) return;
    const previous = mocks.account.owner;
    mocks.account.owner = uid;
    if (previous === null) return;
    mocks.account.terminate(mocks.account.firestore ?? mocks.firestore);
    mocks.account.created += 1;
    mocks.account.firestore = { instance: `recreated-${mocks.account.created}` };
  });
}

vi.mock("../services/errorLogger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/errorLogger")>()),
  logClientError: mocks.logClientError,
}));

vi.mock("../services/appHandoff", () => ({
  consumeAppHandoffCode: mocks.consumeHandoff,
}));

vi.mock("./surfaces/ActivityAnalysisSurface", () => ({
  default: function MockActivityAnalysisSurface({ onReady, onFirstContent, onError, retryKey }: import("./surfaces/ActivityAnalysisSurface").ActivityAnalysisSurfaceProps) {
    const services = useFirebaseServices();
    const closed = mocks.analysisClosed;
    useEffect(() => {
      if (closed) onError("streams_load_failed");
    }, [closed, onError, retryKey]);
    mocks.surfaceHookMounts();
    mocks.surfaceServices(services);
    mocks.surfaceReadyCallbacks.activityAnalysis = onReady;
    if (closed) return null;
    return <div data-testid="analysis-surface"><button onClick={() => onFirstContent?.(123)}>first analysis content</button></div>;
  },
}));

vi.mock("./surfaces/FitnessSurface", () => {
  mocks.surfaceModuleLoads("fitness");
  return {
    default: function MockFitnessSurface({ onReady, active }: {
      active?: boolean;
      onReady: (status?: "cached" | "fresh" | "error", contentComplete?: boolean) => void;
    }) {
      mocks.fitnessSurfaceMounts();
      mocks.surfaceReadyCallbacks.fitness = onReady;
      useEffect(() => {
        mocks.surfaceLifecycle("fitness", "mount");
        return () => mocks.surfaceLifecycle("fitness", "unmount");
      }, []);
      return <div data-testid="fitness-surface" data-active={String(active)}>
        <a href="#condition-load">Condition load shortcut</a>
        <section id="condition-load" data-testid="condition-load" />
      </div>;
    },
  };
});

vi.mock("./surfaces/PlanSurface", () => {
  mocks.surfaceModuleLoads("plan");
  return {
    default: function MockPlanSurface({ onReady, scheduledRunStarter, backgroundRefreshKey }: {
      onReady: (status?: "cached" | "fresh" | "error") => void;
      scheduledRunStarter?: unknown;
      backgroundRefreshKey?: number;
    }) {
      mocks.planSurfaceMounts();
      mocks.planBackgroundRefreshKeys.push(backgroundRefreshKey);
      mocks.planRunStarter = scheduledRunStarter;
      mocks.surfaceReadyCallbacks.plan = onReady;
      useEffect(() => {
        mocks.surfaceLifecycle("plan", "mount");
        return () => mocks.surfaceLifecycle("plan", "unmount");
      }, []);
      return <div data-testid="plan-surface" />;
    },
  };
});

import { startEmbeddedNavigationHistory } from "./navigationDepth";
import EmbeddedBootstrapRoot, { type EmbeddedSurfaceKind } from "./EmbeddedBootstrapRoot";

interface FakeBridge extends EmbeddedBridge {
  emit(message: HostBridgeEnvelope): void;
  sent: Array<{ type: WebMessageType; payload: unknown; requestId?: string }>;
}

function createFakeBridge(): FakeBridge {
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const sent: FakeBridge["sent"] = [];
  return {
    sent,
    send(type, payload, requestId) {
      sent.push({ type, payload, requestId });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: vi.fn(),
    emit(message) {
      listeners.forEach((listener) => listener(message));
    },
  };
}

function hostMessage(
  type: HostBridgeEnvelope["type"],
  payload: unknown,
  requestId?: string,
): HostBridgeEnvelope {
  return { version: 1, type, payload, requestId };
}

function acceptedPayload() {
  return {
    theme: { mode: "dark" },
    locale: "ko",
    safeInsets: { top: 12, bottom: 24 },
  };
}

function renderBootstrap(
  bridge: FakeBridge,
  path = "/ko/embed/activity/activity-1/analysis",
  surfaceKind: EmbeddedSurfaceKind = "activity-analysis",
) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path={surfaceKind === "activity-analysis"
            ? "/:lang/embed/activity/:activityId/analysis"
            : "*"}
          element={(
            <EmbeddedBootstrapRoot
              bridgeFactory={() => bridge}
              surfaceKind={surfaceKind}
            />
          )}
        />
      </Routes>
    </MemoryRouter>,
  );
}

describe("EmbeddedBootstrapRoot session gate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    clearTrainingSurfaceCache();
    resetAccountIsolationMock();
    vi.mocked(doc).mockClear();
    mocks.setCurrentUser({ uid: "owner-1" });
    mocks.queryProviderMounts.mockClear();
    mocks.queryClientCreations.mockClear();
    mocks.surfaceHookMounts.mockClear();
    mocks.surfaceServices.mockClear();
    mocks.fitnessSurfaceMounts.mockClear();
    mocks.planSurfaceMounts.mockClear();
    mocks.analysisClosed = false;
    mocks.surfaceLifecycle.mockClear();
    mocks.surfaceReadyCallbacks.activityAnalysis = null;
    mocks.surfaceReadyCallbacks.fitness = null;
    mocks.surfaceReadyCallbacks.plan = null;
    mocks.consumeHandoff.mockClear();
    mocks.logClientError.mockClear();
    mocks.persistenceReadiness = null;
    mocks.planBackgroundRefreshKeys.length = 0;
    vi.mocked(onSnapshot).mockClear();
  });

  it.each(["fitness", "plan"] as const)(
    "preloads the %s module before authorization without mounting data subscriptions",
    async (surfaceKind) => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, `/ko/embed/${surfaceKind}`, surfaceKind);

      await waitFor(() => expect(mocks.surfaceModuleLoads).toHaveBeenCalledWith(surfaceKind));
      expect(mocks.consumeHandoff).not.toHaveBeenCalled();
      expect(onSnapshot).not.toHaveBeenCalled();
      expect(mocks.queryProviderMounts).not.toHaveBeenCalled();
      expect(mocks.fitnessSurfaceMounts).not.toHaveBeenCalled();
      expect(mocks.planSurfaceMounts).not.toHaveBeenCalled();
    },
  );

  it("초기 인증 null은 디스크를 보존하고 실제 승인 후에만 복원한다", async () => {
    const scope = "12345678-1234-1234-1234-123456789abc";
    window.__ORIDER_TRAINING_CACHE_SCOPE__ = scope;
    const diskKey = "orider.trainingSurfaceCache.v2";
    const cacheKey = { uid: "owner-1", surface: "plan" as const, sport: "bike", locale: "ko" };
    const value = { goal: null, weeks: [] };
    const encoded = JSON.stringify({ schema: 2, uid: "owner-1", scope,
      entries: [{ key: cacheKey, expiresAt: Date.now() + 60_000, value }] });
    localStorage.setItem(diskKey, encoded);
    mocks.setCurrentUser(null);
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/plan", "plan");
    expect(localStorage.getItem(diskKey)).toBe(encoded);
    expect(getTrainingSurfaceCache(cacheKey)).toBeNull();
    mocks.setCurrentUser({ uid: "owner-1" });
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    expect(getTrainingSurfaceCache(cacheKey)).toBeNull();
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(getTrainingSurfaceCache(cacheKey)).toEqual(value);
    act(() => bridge.emit(hostMessage("host.logout", {})));
    expect(localStorage.getItem(diskKey)).toBeNull();
    delete window.__ORIDER_TRAINING_CACHE_SCOPE__;
  });

  it("테마만 바꾸면 인증과 표면 마운트를 유지한다", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    act(() => bridge.emit(hostMessage("host.themeChanged", { mode: "light" })));
    expect(screen.queryByTestId("analysis-surface")).not.toBeInTheDocument();
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    const surface = await screen.findByTestId("analysis-surface");
    const mounts = mocks.surfaceLifecycle.mock.calls.length;
    act(() => bridge.emit(hostMessage("host.themeChanged", { mode: "light" })));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.colorScheme).toBe("light");
    expect(screen.getByTestId("analysis-surface")).toBe(surface);
    expect(mocks.surfaceLifecycle.mock.calls).toHaveLength(mounts);
    act(() => bridge.emit(hostMessage("host.themeChanged", { mode: "invalid" })));
    expect(document.documentElement.dataset.theme).toBe("light");
    act(() => bridge.emit(hostMessage("host.themeChanged", { mode: "dark" })));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByTestId("analysis-surface")).toBe(surface);
  });

  it.each([false, true])("reapplies scoped host colors when entering and leaving live (startsLive=%s)", async startsLive => {
    const detailPath = "/ko/embed/clubs/club-1/meetings/meeting-1";
    const livePath = `${detailPath}/live`;
    const bridge = createFakeBridge();
    function Navigation() {
      const navigate = useNavigate();
      return <><button onClick={() => navigate(livePath)}>Enter live</button><button onClick={() => navigate(detailPath)}>Leave live</button></>;
    }
    const hostEvents: string[] = [];
    const themeEvents: string[] = [];
    const onHostTheme = (event: Event) => hostEvents.push((event as CustomEvent).detail.mode);
    const onTheme = (event: Event) => themeEvents.push((event as CustomEvent).detail.resolved);
    window.addEventListener(HOST_THEME_CHANGE_EVENT, onHostTheme);
    window.addEventListener("orider:themechange", onTheme);
    try {
      const { container } = render(<MemoryRouter initialEntries={[startsLive ? livePath : detailPath]}>
        <Navigation /><Routes><Route path="*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="fitness" />} /></Routes>
      </MemoryRouter>);
      await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
      const lightColors = { bg: "#ffffff", surface: "#eeeeee", textPrimary: "#111111", textSecondary: "#333333", accent: "#008888" };
      act(() => bridge.emit(hostMessage("host.sessionAccepted", { ...acceptedPayload(), theme: { mode: "light", colors: lightColors } })));
      const surface = await screen.findByTestId("fitness-surface");
      const root = container.querySelector<HTMLElement>(".orider-embedded-root")!;
      const mounts = mocks.surfaceLifecycle.mock.calls.length;
      const handoffs = mocks.consumeHandoff.mock.calls.length;
      if (!startsLive) expect(root.style.getPropertyValue("--orider-host-bg")).toBe(lightColors.bg);
      fireEvent.click(screen.getByRole("button", { name: "Enter live" }));
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(root.style.getPropertyValue("--orider-host-bg")).not.toBe(lightColors.bg);
      expect(hostEvents.at(-1)).toBe("dark");
      expect(themeEvents.at(-1)).toBe("dark");
      // A live host update retains its preference for the next non-live route.
      act(() => bridge.emit(hostMessage("host.themeChanged", { mode: "light", colors: lightColors })));
      expect(document.documentElement.dataset.theme).toBe("dark");
      fireEvent.click(screen.getByRole("button", { name: "Leave live" }));
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(root.style.getPropertyValue("--orider-host-bg")).toBe(lightColors.bg);
      expect(root.style.getPropertyValue("--orider-host-text-primary")).toBe(lightColors.textPrimary);
      expect(hostEvents.at(-1)).toBe("light");
      expect(themeEvents.at(-1)).toBe("light");
      expect(screen.getByTestId("fitness-surface")).toBe(surface);
      expect(mocks.surfaceLifecycle.mock.calls).toHaveLength(mounts);
      expect(mocks.consumeHandoff).toHaveBeenCalledTimes(handoffs);
    } finally {
      window.removeEventListener(HOST_THEME_CHANGE_EVENT, onHostTheme);
      window.removeEventListener("orider:themechange", onTheme);
    }
  });

  it("host.lifecycle는 표면 효과를 정지하고 잘못된 상태는 적용하지 않는다", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("analysis-surface")).toBeVisible();
    act(() => bridge.emit(hostMessage("host.lifecycle", { state: "background" })));
    expect(screen.getByTestId("analysis-surface")).not.toBeVisible();
    act(() => bridge.emit(hostMessage("host.lifecycle", { state: "invalid" })));
    expect(screen.getByTestId("analysis-surface")).not.toBeVisible();
    act(() => bridge.emit(hostMessage("host.lifecycle", { state: "foreground" })));
    expect(await screen.findByTestId("analysis-surface")).toBeVisible();
  });

  it("advertises shared login only when the web keeps the session in the host account store", async () => {
    mocks.persistentAuth = true;
    try {
      const bridge = createFakeBridge();
      renderBootstrap(bridge);
      const ready = bridge.sent.find((message: { type: string }) => message.type === "bootstrap.ready") as
        { payload: { capabilities: string[] } } | undefined;
      expect(ready?.payload.capabilities).toContain("embedded-persistent-auth-v1");
    } finally {
      mocks.persistentAuth = false;
    }
  });

  it.each([false, true])("영속 저장 검사가 끝난 뒤에만 실제 결과를 부트스트랩에 보낸다 %s", async (verified) => {
    let resolve!: (value: boolean) => void;
    mocks.persistenceReadiness = new Promise((done) => { resolve = done; });
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    expect(bridge.sent.find((message: { type: string }) => message.type === "bootstrap.ready")).toBeUndefined();
    await act(async () => resolve(verified));
    await waitFor(() => expect(bridge.sent.some((message: { type: string }) => message.type === "bootstrap.ready")).toBe(true));
    const ready = bridge.sent.find((message: { type: string }) => message.type === "bootstrap.ready") as { payload: { capabilities: string[] } };
    expect(ready.payload.capabilities.includes("embedded-persistent-auth-v1")).toBe(verified);
  });

  it("rejects the invite field before announcing capability support", async () => {
    let finishPersistence!: (value: boolean) => void;
    mocks.persistenceReadiness = new Promise(resolve => { finishPersistence = resolve; });
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/event/event/meeting/club/event", "event-detail");
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", { ...acceptedPayload(), invite: "ABCD2345" }, "session")));
    expect(bridge.sent).toContainEqual({
      type: "surface.error", payload: { code: "invalid_host_payload" }, requestId: "session",
    });
    expect(bridge.sent.some(message => message.type === "bootstrap.ready")).toBe(false);
    await act(async () => finishPersistence(false));
  });

  it("화면이 닫힌 뒤 끝난 저장 검사로 늦은 부트스트랩을 보내지 않는다", async () => {
    let resolve!: (value: boolean) => void;
    mocks.persistenceReadiness = new Promise((done) => { resolve = done; });
    const bridge = createFakeBridge();
    const view = renderBootstrap(bridge);
    view.unmount();
    await act(async () => resolve(true));
    expect(bridge.sent.some((message: { type: string }) => message.type === "bootstrap.ready")).toBe(false);
  });

  it("화면 종료 뒤의 검사 실패도 기록하되 부트스트랩을 보내지 않는다", async () => {
    let reject!: (error: Error) => void;
    mocks.persistenceReadiness = new Promise((_, failed) => { reject = failed; });
    const bridge = createFakeBridge();
    const view = renderBootstrap(bridge);
    view.unmount();
    await act(async () => reject(new Error("late-storage-failure")));
    expect(mocks.logClientError).toHaveBeenCalledWith("embedded.auth.persistence", expect.any(Error));
    expect(bridge.sent.some((message: { type: string }) => message.type === "bootstrap.ready")).toBe(false);
  });

  it("영속 저장 검사 실패를 기록하고 영속 기능 없이 부트스트랩한다", async () => {
    mocks.persistenceReadiness = Promise.reject(new Error("storage-denied"));
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    await waitFor(() => expect(mocks.logClientError).toHaveBeenCalledWith("embedded.auth.persistence", expect.any(Error)));
    const ready = bridge.sent.find((message: { type: string }) => message.type === "bootstrap.ready") as { payload: { capabilities: string[] } };
    expect(ready.payload.capabilities).not.toContain("embedded-persistent-auth-v1");
  });

  it("mounts no profile listener, React Query provider, or surface hook before sessionAccepted", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);

    expect(bridge.sent).toContainEqual({
      type: "bootstrap.ready",
      payload: {
        contractVersion: 1,
        capabilities: [
          "host.surfaceSelected",
          "hub-surface-selection-v1",
          "embedded-nav-depth-v1",
          "surface-selection-request-id-v1",
          "run-start-scheduled-v1",
          "host.courseRide.v1",
          "host.meetingRide.v1",
          "host.meetingInvite.v1", "host.meetingInviteBinding.v1",
          "club-detail-embed-v1",
          "course-detail-embed-v1",
          "segment-detail-embed-v1",
          "athlete-profile-embed-v1",
          "records-studio-embed-v1",
          "app-menu-embed-v1",
          "host.signInRequest.v1",
          "host.shareImage.v1", "host.shareImageContext.v1", "host.sportHeader.v1",
          "host.lifecycle",
          "host.themeChanged",
        ],
      },
      requestId: undefined,
    });
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(mocks.queryProviderMounts).not.toHaveBeenCalled();
    expect(mocks.surfaceHookMounts).not.toHaveBeenCalled();

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });

    await waitFor(() => expect(bridge.sent).toContainEqual({
      type: "auth.state",
      payload: { uid: "owner-1" },
      requestId: undefined,
    }));
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(mocks.queryProviderMounts).not.toHaveBeenCalled();
    expect(mocks.surfaceHookMounts).not.toHaveBeenCalled();

    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));

    await waitFor(() => expect(onSnapshot).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.queryProviderMounts).toHaveBeenCalled());
    expect(mocks.surfaceHookMounts).toHaveBeenCalled();
    expect(await screen.findByTestId("analysis-surface")).toBeInTheDocument();
    act(() => mocks.surfaceReadyCallbacks.activityAnalysis?.());
    expect(bridge.sent).toContainEqual({
      type: "surface.ready",
      payload: { activityId: "activity-1" },
      requestId: undefined,
    });
    expect(bridge.sent.some((message) => message.type === "telemetry.event")).toBe(false);
  });

  it("reports a closed analysis to the host and accepts retry after reopening", async () => {
    mocks.analysisClosed = true;
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));

    await waitFor(() => expect(bridge.sent.filter(message => message.type === "surface.error")).toEqual([
      { type: "surface.error", payload: { code: "streams_load_failed" }, requestId: undefined },
    ]));
    expect(screen.queryByTestId("analysis-surface")).not.toBeInTheDocument();

    mocks.analysisClosed = false;
    act(() => bridge.emit(hostMessage("host.retry", {}, "retry-analysis")));
    expect(await screen.findByTestId("analysis-surface")).toBeVisible();
    act(() => mocks.surfaceReadyCallbacks.activityAnalysis?.());
    expect(bridge.sent).toContainEqual({
      type: "surface.ready", payload: { activityId: "activity-1" }, requestId: undefined,
    });
  });

  it("keeps coach navigation within the accepted session and follows the native tab on reselection", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness?sport=bike", "fitness");
    await act(async () => { bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })); });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("fitness-surface");
    const handoffs = mocks.consumeHandoff.mock.calls.length;
    fireEvent.click(screen.getByRole("tab", { name: /^(계획\/기록|Plan \/ records|nav.planRecords)$/ }));
    await screen.findByTestId("plan-surface");
    fireEvent.click(screen.getByRole("tab", { name: /^(분석|Analysis|coachPages.analysis)$/ }));
    await screen.findByTestId("fitness-surface");
    expect(mocks.consumeHandoff).toHaveBeenCalledTimes(handoffs);
    expect(bridge.sent.some(message => message.type === "navigation.openNative")).toBe(false);
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "native-plan")));
    await screen.findByTestId("plan-surface");
    expect(mocks.consumeHandoff).toHaveBeenCalledTimes(handoffs);
  });

  it("waits for condition readiness after retapping from a previously ready plan", async () => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("fitness-surface");
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "opened")));
    fireEvent.click(screen.getByRole("tab", { name: /계획\/기록|Plan \/ records/ }));
    await screen.findByTestId("plan-surface");
    act(() => mocks.surfaceReadyCallbacks.plan?.("fresh", true));
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "retap")));
    await screen.findByTestId("fitness-surface");
    expect(bridge.sent.some(item => item.type === "surface.ready" && item.requestId === "retap")).toBe(false);
    act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
    expect(bridge.sent.some(item => item.type === "surface.ready" && item.requestId === "retap")).toBe(true);
  });

  it("TC-1-11 / TC-1-27: coach replaces three tabs and reports push, back and new-document depth", async () => {
    const path = "/ko/embed/fitness";
    window.history.replaceState({ idx: 8 }, "", `${path}?page=condition&decisionId=linked`);
    startEmbeddedNavigationHistory(window.history);
    const bridge = createFakeBridge();
    const depths = () => bridge.sent.filter(item => item.type === "navigation.depth").map(item => item.payload);
    function Detail() {
      const navigate = useNavigate();
      return <button onClick={() => navigate("?page=analysis&detail=decision")}>Open detail</button>;
    }
    const tree = (currentBridge: FakeBridge) => <BrowserRouter><Detail /><Routes>
      <Route path={path} element={<EmbeddedBootstrapRoot bridgeFactory={() => currentBridge} surfaceKind="fitness" />} />
    </Routes></BrowserRouter>;
    const accept = async (currentBridge: FakeBridge) => {
      await act(async () => currentBridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
      act(() => currentBridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    };

    const view = render(tree(bridge));
    expect(depths()).toEqual([]);
    await accept(bridge);
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "initial-selection")));
    expect(window.location.search).toBe("?page=condition&decisionId=linked");
    expect(depths()).toEqual([{ depth: 0 }]);
    const initialLength = window.history.length;
    const scroll = vi.fn();
    const load = await screen.findByTestId("condition-load");
    Object.defineProperty(load, "scrollIntoView", { value: scroll });
    fireEvent.click(screen.getByRole("link", { name: "Condition load shortcut" }));
    expect(scroll).toHaveBeenCalledOnce();
    expect(window.history.length).toBe(initialLength);
    expect(window.history.state.idx).toBe(0);
    expect(window.location.hash).toBe("#condition-load");
    for (const name of [/계획\/기록|Plan \/ records/, /목표|Goals/, /분석|Analysis/]) {
      fireEvent.click(await screen.findByRole("tab", { name }));
      expect(window.history.length).toBe(initialLength);
      expect(window.history.state.idx).toBe(0);
    }
    expect(depths()).toEqual(Array.from({ length: 5 }, () => ({ depth: 0 })));
    fireEvent.click(screen.getByText("Open detail"));
    expect(depths().at(-1)).toEqual({ depth: 1 });
    expect(window.history.length).toBe(initialLength + 1);
    act(() => window.history.back());
    await waitFor(() => expect(depths().at(-1)).toEqual({ depth: 0 }));
    expect(window.location.search).toBe("?page=analysis");
    act(() => window.history.forward());
    await waitFor(() => expect(depths().at(-1)).toEqual({ depth: 1 }));
    const scrollTop = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "retap-from-detail")));
    await waitFor(() => expect(window.location.search).toBe(""));
    expect(window.history.state.idx).toBe(0);
    expect(scrollTop).toHaveBeenLastCalledWith(0, 0);
    expect(depths().at(-1)).toEqual({ depth: 0 });
    fireEvent.click(screen.getByText("Open detail"));
    expect(depths().at(-1)).toEqual({ depth: 1 });

    view.unmount();
    startEmbeddedNavigationHistory(window.history);
    const freshBridge = createFakeBridge();
    const fresh = render(tree(freshBridge));
    await accept(freshBridge);
    expect(freshBridge.sent.filter(item => item.type === "navigation.depth")).toEqual([
      { type: "navigation.depth", payload: { depth: 0 }, requestId: undefined },
    ]);
    fresh.unmount();
    window.history.replaceState(null, "", "/");
  });

  it("코치 하위 페이지·종목별 스크롤 위치를 따로 기억해 탭을 떠났다 돌아오면 보던 화면의 위치로 되돌린다", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    const scrollY = (y: number) => {
      Object.defineProperty(window, "scrollY", { configurable: true, value: y });
      window.dispatchEvent(new Event("scroll"));
    };
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness?sport=tri&page=condition", "fitness");
    await act(async () => { bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })); });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("fitness-surface");
    scrollY(700);
    fireEvent.click(screen.getByRole("tab", { name: /^(분석|Analysis|coachPages.analysis)$/ }));
    await screen.findByTestId("fitness-surface");
    expect(scrollTo).not.toHaveBeenCalled();
    scrollY(200);
    // 앱 코치 탭을 떠났다(null) 같은 표면으로 돌아오면 떠날 때 보던 분석의 위치로 되돌린다.
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null })));
    scrollY(0);
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "reselect")));
    expect(scrollTo).toHaveBeenLastCalledWith(0, 200);
    // 컨디션으로 돌아가면 컨디션(통합)에서 보던 위치로 옮긴다.
    fireEvent.click(screen.getByRole("tab", { name: /^(컨디션|Condition|coachPages.condition)$/ }));
    await waitFor(() => expect(scrollTo).toHaveBeenLastCalledWith(0, 700));
    fireEvent.click(screen.getByRole("tab", { name: /^(분석|Analysis|coachPages.analysis)$/ }));
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "same-tab")));
    expect(screen.getByRole("tab", { name: /^(컨디션|Condition|coachPages.condition)$/ })).toHaveAttribute("aria-selected", "true");
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it.each([
    ["fitness", "/ko/embed/fitness?sport=run", "fitnessSurfaceMounts", "fitness-surface"],
    ["plan", "/ko/embed/plan?sport=swim", "planSurfaceMounts", "plan-surface"],
  ] as const)(
    "keeps %s unmounted until sessionAccepted and mounts only the selected surface",
    async (surfaceKind, path, mountKey, testId) => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, path, surfaceKind);

      expect(onSnapshot).not.toHaveBeenCalled();
      expect(mocks.queryProviderMounts).not.toHaveBeenCalled();
      expect(mocks.fitnessSurfaceMounts).not.toHaveBeenCalled();
      expect(mocks.planSurfaceMounts).not.toHaveBeenCalled();

      await act(async () => {
        bridge.emit(hostMessage("host.authorize", {
          expectedUid: "owner-1",
          contractVersion: 1,
        }));
      });
      await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "auth.state",
        payload: { uid: "owner-1" },
      })));
      expect(onSnapshot).not.toHaveBeenCalled();
      expect(mocks[mountKey]).not.toHaveBeenCalled();

      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      expect(await screen.findByTestId(testId)).toBeInTheDocument();
      expect(mocks[mountKey]).toHaveBeenCalledTimes(1);
      const otherMounts = surfaceKind === "fitness"
        ? mocks.planSurfaceMounts
        : mocks.fitnessSurfaceMounts;
      expect(otherMounts).not.toHaveBeenCalled();
      expect(mocks.surfaceHookMounts).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["fitness", "/ko/embed/fitness", "피트니스"],
    ["plan", "/ko/embed/plan", "운동 계획"],
  ] as const)("emits %s shellReady only after the authenticated shell is committed", async (
    surfaceKind,
    path,
    title,
  ) => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, path, surfaceKind);

    expect(screen.queryByRole("heading", { name: title })).not.toBeInTheDocument();
    expect(bridge.sent.some((message) => message.type === "surface.shellReady")).toBe(false);

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    expect(bridge.sent.some((message) => message.type === "surface.shellReady")).toBe(false);

    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "shell-flow")));

    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    await waitFor(() => expect(bridge.sent).toContainEqual({
      type: "surface.shellReady",
      payload: {},
      requestId: undefined,
    }));
    expect(bridge.sent).toContainEqual({
      type: "telemetry.event",
      payload: {
        name: "embedded_surface_loading",
        surface: surfaceKind,
        elapsedMs: expect.any(Number),
        loadState: "cold",
        milestone: "shell_visible",
      },
      requestId: "shell-flow",
    });
  });

  it("does not change the Activity Analysis ready contract", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.activityAnalysis).not.toBeNull());
    act(() => mocks.surfaceReadyCallbacks.activityAnalysis?.());

    expect(bridge.sent.some((message) => message.type === "surface.shellReady")).toBe(false);
    expect(bridge.sent).toContainEqual({
      type: "surface.ready",
      payload: { activityId: "activity-1" },
      requestId: undefined,
    });
  });

  it("rejects retained selection before sessionAccepted and on Activity Analysis", async () => {
    const trainingBridge = createFakeBridge();
    renderBootstrap(trainingBridge, "/ko/embed/fitness", "fitness");

    act(() => trainingBridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "early")));
    expect(trainingBridge.sent).toContainEqual({
      type: "surface.error",
      payload: { code: "invalid_host_state" },
      requestId: "early",
    });
    expect(mocks.planSurfaceMounts).not.toHaveBeenCalled();

    const analysisBridge = createFakeBridge();
    renderBootstrap(analysisBridge);
    await act(async () => {
      analysisBridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => analysisBridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("analysis-surface");
    act(() => analysisBridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "analysis")));

    expect(analysisBridge.sent).toContainEqual({
      type: "surface.error",
      payload: { code: "invalid_host_state" },
      requestId: "analysis",
    });
    expect(screen.getByTestId("analysis-surface")).toBeInTheDocument();
  });

  it("retains shared providers while mounting only the selected training surface", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    expect(mocks.queryClientCreations).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "select-plan")));
    expect(await screen.findByTestId("plan-surface")).toBeInTheDocument();
    expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument();
    expect(mocks.queryClientCreations).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(bridge.sent.some((message) => (
      message.type === "telemetry.event"
      && message.requestId === "select-plan"
      && (message.payload as { milestone?: string }).milestone === "session_accepted"
    ))).toBe(false);

    // 비활성(null)은 언마운트 대신 숨긴다.
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null })));
    await waitFor(() => expect(screen.getByTestId("plan-surface")).not.toBeVisible());
    expect(mocks.queryClientCreations).toHaveBeenCalledTimes(1);
    expect(onSnapshot).toHaveBeenCalledTimes(1);
  });

  it("host 언어를 표면 마운트 전에 적용해 언어 변경으로 표면이 다시 열리지 않는다", async () => {
    const previousLanguage = i18n.language;
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
    const languagesAtMount: string[] = [];
    mocks.fitnessSurfaceMounts.mockImplementation(() => {
      languagesAtMount.push(i18n.language);
    });
    // 언어 리소스 로드가 프로필 도착보다 늦는 경우를 재현한다 — 적용이 끝나기 전에는 마운트하지 않아야 한다.
    const changeLanguage = i18n.changeLanguage.bind(i18n);
    const delayedChange = vi.spyOn(i18n, "changeLanguage").mockImplementation((language) => (
      new Promise((resolve, reject) => {
        setTimeout(() => {
          changeLanguage(language).then(resolve, reject);
        }, 20);
      })
    ));
    try {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/en/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", {
          expectedUid: "owner-1",
          contractVersion: 1,
        }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", { ...acceptedPayload(), locale: "en" })));
      expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
      expect(languagesAtMount.length).toBeGreaterThan(0);
      expect(new Set(languagesAtMount)).toEqual(new Set(["en"]));
      expect(document.documentElement.lang).toBe("en");
      expect(delayedChange).toHaveBeenCalledWith("en");
    } finally {
      delayedChange.mockRestore();
      mocks.fitnessSurfaceMounts.mockReset();
      await act(async () => {
        await i18n.changeLanguage(previousLanguage);
      });
    }
  });

  it("host 언어 적용이 끝나지 않으면 제한 시간 뒤 표면을 열고 기록한다", async () => {
    const previousLanguage = i18n.language;
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
    const localeTimers: Array<() => void> = [];
    const realSetTimeout = window.setTimeout.bind(window);
    vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
      if (delay === 2500 && typeof handler === "function") {
        localeTimers.push(handler as () => void);
        return 0;
      }
      return realSetTimeout(handler, delay, ...args);
    }) as typeof window.setTimeout);
    const hangingChange = vi.spyOn(i18n, "changeLanguage").mockImplementation(() => new Promise(() => undefined));
    try {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/en/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", { ...acceptedPayload(), locale: "en" })));
      await waitFor(() => expect(localeTimers).toHaveLength(1));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument();
      expect(mocks.logClientError).not.toHaveBeenCalledWith(
        "embedded.initialLocale.timeout", expect.anything(), expect.anything(),
      );

      act(() => localeTimers[0]());

      expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
      expect(mocks.logClientError).toHaveBeenCalledWith(
        "embedded.initialLocale.timeout",
        expect.any(Error),
        { locale: "en", timeoutMs: 2500 },
      );
    } finally {
      hangingChange.mockRestore();
      await act(async () => {
        await i18n.changeLanguage(previousLanguage);
      });
    }
  });

  it.each([
    ["아무 계정도 쓰지 않은 새 인스턴스", null, "fresh_instance"],
    ["같은 계정이 쓰던 인스턴스", "owner-1", "same_account"],
  ] as const)("즉시 여는 경로의 격리 실패는 %s 를 phase 로 구분해 기록한다", async (_label, owner, phase) => {
    mocks.account.owner = owner;
    mocks.account.isolate.mockRejectedValueOnce(new Error("isolation failed"));
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    await waitFor(() => expect(mocks.logClientError).toHaveBeenCalledWith(
      "embedded.accountIsolation.accept",
      expect.any(Error),
      { phase, waited: false, uid: "owner-1" },
    ));
  });

  it("인계 결과 uid 가 다르면 학습 캐시와 함께 이전 계정 Firestore 해제도 요청한다", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    await waitFor(() => expect(mocks.account.owner).toBe("owner-1"));
    const initialFirestore = mocks.firestore;

    // 인계가 다른 계정으로 끝났다 — 표면은 내려가고 이전 계정 인스턴스를 바로 정리해야 한다.
    mocks.setCurrentUser({ uid: "someone-else" });
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    await waitFor(() => expect(bridge.sent).toContainEqual({
      type: "auth.state",
      payload: { uid: "someone-else" },
      requestId: undefined,
    }));
    await waitFor(() => expect(mocks.account.isolate).toHaveBeenLastCalledWith(null));
    expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.account.terminate).toHaveBeenCalledWith(initialFirestore));
    expect(mocks.account.owner).toBeNull();
  });

  it("로그아웃 뒤 다른 계정은 표면이 내려간 다음 terminate 된 Firestore 대신 새 인스턴스로 연다", async () => {
    const surfacePresentAtIsolation: boolean[] = [];
    const isolate = mocks.account.isolate.getMockImplementation()!;
    mocks.account.isolate.mockImplementation((uid: string | null) => {
      surfacePresentAtIsolation.push(screen.queryByTestId("fitness-surface") !== null);
      return isolate(uid);
    });
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    const initialFirestore = mocks.firestore;
    expect(vi.mocked(doc)).toHaveBeenCalledWith(initialFirestore, "users", "owner-1");

    await act(async () => bridge.emit(hostMessage("host.logout", {})));
    await waitFor(() => expect(mocks.account.terminate).toHaveBeenCalledTimes(1));
    expect(mocks.account.terminate).toHaveBeenCalledWith(initialFirestore);
    expect(mocks.account.isolate).toHaveBeenLastCalledWith(null);
    // 리스너가 닫힌 뒤(표면 언마운트 후)에 격리한다.
    expect(surfacePresentAtIsolation.at(-1)).toBe(false);

    vi.mocked(doc).mockClear();
    mocks.setCurrentUser({ uid: "owner-2" });
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-2", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    expect(mocks.account.terminate).toHaveBeenCalledTimes(1);
    const recreated = mocks.account.firestore;
    expect(recreated).not.toBeNull();
    expect(recreated).not.toBe(initialFirestore);
    const profileReads = vi.mocked(doc).mock.calls.filter(([, collectionName]) => collectionName === "users");
    expect(profileReads.length).toBeGreaterThan(0);
    expect(profileReads.every(([instance, , uid]) => instance === recreated && uid === "owner-2")).toBe(true);
  });

  it("로그아웃 없이 다른 계정으로 재승인하면 격리가 끝날 때까지 표면을 열지 않는다", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    await waitFor(() => expect(mocks.account.owner).toBe("owner-1"));
    const initialFirestore = mocks.firestore;

    let openGate: () => void = () => undefined;
    mocks.account.gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    vi.mocked(doc).mockClear();
    mocks.setCurrentUser({ uid: "owner-2" });
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-2", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument();
    expect(vi.mocked(doc).mock.calls.some(([, collectionName]) => collectionName === "users")).toBe(false);

    await act(async () => {
      openGate();
      await mocks.account.gate;
    });
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    expect(mocks.account.terminate).toHaveBeenCalledTimes(1);
    expect(mocks.account.terminate).toHaveBeenCalledWith(initialFirestore);
    const profileReads = vi.mocked(doc).mock.calls.filter(([, collectionName]) => collectionName === "users");
    expect(profileReads.length).toBeGreaterThan(0);
    expect(profileReads.every(([instance, , uid]) => instance === mocks.account.firestore && uid === "owner-2"))
      .toBe(true);
  });

  it("correlates shell readiness across fitness plan inactive and fitness selections without stale signals", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const bridge = createFakeBridge();
    const shellMessages = () => bridge.sent.filter((message) => message.type === "surface.shellReady");
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("fitness-surface");
    const initialFrame = frames.at(-1)!;
    act(() => initialFrame(performance.now()));
    expect(shellMessages()).toEqual([{ type: "surface.shellReady", payload: {}, requestId: undefined }]);

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "select-plan")));
    await screen.findByTestId("plan-surface");
    const planFrame = frames.at(-1)!;
    act(() => planFrame(performance.now()));
    expect(shellMessages()).toHaveLength(2);
    expect(shellMessages().at(-1)).toEqual({
      type: "surface.shellReady", payload: {}, requestId: "select-plan",
    });

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null })));
    await waitFor(() => expect(screen.getByTestId("plan-surface")).not.toBeVisible());
    act(() => planFrame(performance.now()));
    expect(shellMessages()).toHaveLength(2);

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-fitness")));
    await screen.findByTestId("fitness-surface");
    const fitnessFrame = frames.at(-1)!;
    act(() => {
      initialFrame(performance.now());
      planFrame(performance.now());
    });
    expect(shellMessages()).toHaveLength(2);
    act(() => fitnessFrame(performance.now()));
    expect(shellMessages()).toEqual([
      { type: "surface.shellReady", payload: {}, requestId: undefined },
      { type: "surface.shellReady", payload: {}, requestId: "select-plan" },
      { type: "surface.shellReady", payload: {}, requestId: "select-fitness" },
    ]);
  });

  it("rejects selection when Auth uid no longer matches the accepted session", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    const cacheKey = {
      uid: "owner-1",
      surface: "plan" as const,
      sport: "bike",
      locale: "ko",
    };
    prepareTrainingSurfaceCacheOwner("owner-1");
    setTrainingSurfaceCache(cacheKey, { goal: { id: "private-goal" } });

    mocks.setCurrentUser({ uid: "different-user" });
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "uid-race")));

    expect(bridge.sent).toContainEqual({
      type: "surface.error",
      payload: { code: "invalid_host_state" },
      requestId: "uid-race",
    });
    expect(screen.queryByTestId("plan-surface")).not.toBeInTheDocument();
    expect(getTrainingSurfaceCache(cacheKey)).toBeNull();
  });

  it.each(["host.logout", "host.sessionRejected"] as const)(
    "clears the in-memory training cache synchronously on %s",
    async (messageType) => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/plan", "plan");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", {
          expectedUid: "owner-1",
          contractVersion: 1,
        }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("plan-surface");
      const cacheKey = {
        uid: "owner-1",
        surface: "plan" as const,
        sport: "bike",
        locale: "ko",
      };
      setTrainingSurfaceCache(cacheKey, { goal: { id: "private-goal" } });

      act(() => bridge.emit(hostMessage(
        messageType,
        messageType === "host.logout" ? {} : { reason: "native_session_closed" },
      )));

      expect(getTrainingSurfaceCache(cacheKey)).toBeNull();
    },
  );

  it("drops late callbacks from an older selection generation", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "legacy-flow")));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.fitness).not.toBeNull());
    const staleFitnessReady = mocks.surfaceReadyCallbacks.fitness!;

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-flow")));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.plan).not.toBeNull());
    const messagesBeforeStaleCallback = bridge.sent.length;
    act(() => staleFitnessReady());
    expect(bridge.sent).toHaveLength(messagesBeforeStaleCallback);

    act(() => mocks.surfaceReadyCallbacks.plan?.());
    expect(bridge.sent).toContainEqual({
      type: "telemetry.event",
      payload: {
        name: "embedded_surface_loading",
        surface: "plan",
        elapsedMs: expect.any(Number),
        loadState: "cold",
        milestone: "fresh_complete",
      },
      requestId: "plan-flow",
    });

    const stalePlanReady = mocks.surfaceReadyCallbacks.plan!;
    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null })));
    const messagesBeforeNullCallback = bridge.sent.length;
    act(() => stalePlanReady());
    expect(bridge.sent).toHaveLength(messagesBeforeNullCallback);
  });

  it("drops a queued shell callback after the surface is deselected", async () => {
    let queuedFrame: FrameRequestCallback | null = null;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      queuedFrame = callback;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "fitness-flow")));
    expect(await screen.findByTestId("fitness-surface")).toBeInTheDocument();
    expect(queuedFrame).not.toBeNull();

    act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null })));
    const messagesBeforeStaleShell = bridge.sent.length;
    act(() => {
      if (queuedFrame) queuedFrame(performance.now());
    });

    expect(bridge.sent).toHaveLength(messagesBeforeStaleShell);
  });

  it("clamps fresh completion telemetry to the native elapsed upper bound", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "auth.state",
      payload: { uid: "owner-1" },
    })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "long-flow")));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.fitness).not.toBeNull());

    now.mockReturnValue(122_000);
    act(() => mocks.surfaceReadyCallbacks.fitness?.());

    expect(bridge.sent).toContainEqual({
      type: "telemetry.event",
      payload: {
        name: "embedded_surface_loading",
        surface: "fitness",
        elapsedMs: 120_000,
        loadState: "cold",
        milestone: "fresh_complete",
      },
      requestId: "long-flow",
    });
  });

  it("correlates cached content and background fresh completion to one selection request", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/plan", "plan");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "cache-flow")));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.plan).not.toBeNull());

    act(() => mocks.surfaceReadyCallbacks.plan?.("cached"));
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ loadState: "warm", milestone: "cache_hit" }),
      requestId: "cache-flow",
    }));
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ loadState: "warm", milestone: "cached_content" }),
      requestId: "cache-flow",
    }));

    act(() => mocks.surfaceReadyCallbacks.plan?.("fresh"));
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ loadState: "warm", milestone: "fresh_complete" }),
      requestId: "cache-flow",
    }));
  });

  it("echoes the retained selection request id for offline cached fitness readiness", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    act(() => bridge.emit(hostMessage(
      "host.surfaceSelected",
      { surface: "fitness" },
      "offline-cache-flow",
    )));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.fitness).not.toBeNull());

    act(() => mocks.surfaceReadyCallbacks.fitness?.("cached"));

    expect(bridge.sent).toContainEqual({
      type: "surface.ready",
      payload: {},
      requestId: "offline-cache-flow",
    });
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ milestone: "cached_content" }),
      requestId: "offline-cache-flow",
    }));
  });

  it.each([
    ["fitness", "/ko/embed/fitness?sport=run"],
    ["plan", "/ko/embed/plan?sport=swim"],
  ] as const)(
    "emits correlated cold loading milestones for %s without sensitive fields",
    async (surfaceKind, path) => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, path, surfaceKind);

      await act(async () => {
        bridge.emit(hostMessage("host.authorize", {
          expectedUid: "owner-1",
          contractVersion: 1,
        }));
      });
      await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "auth.state",
        payload: { uid: "owner-1" },
      })));

      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "tab-flow-1")));
      act(() => bridge.emit(hostMessage(
        "host.surfaceSelected",
        { surface: surfaceKind },
        "tab-flow-1",
      )));
      await waitFor(() => expect(mocks.surfaceReadyCallbacks[surfaceKind]).not.toBeNull());

      const acceptedTelemetry = bridge.sent.find((message) => (
        message.type === "telemetry.event"
        && (message.payload as { milestone?: string }).milestone === "session_accepted"
      ));
      expect(acceptedTelemetry).toEqual({
        type: "telemetry.event",
        payload: {
          name: "embedded_surface_loading",
          surface: surfaceKind,
          elapsedMs: 0,
          loadState: "cold",
          milestone: "session_accepted",
        },
        requestId: "tab-flow-1",
      });

      act(() => mocks.surfaceReadyCallbacks[surfaceKind]?.());

      const freshTelemetry = bridge.sent.find((message) => (
        message.type === "telemetry.event"
        && (message.payload as { milestone?: string }).milestone === "fresh_complete"
      ));
      expect(freshTelemetry).toEqual({
        type: "telemetry.event",
        payload: {
          name: "embedded_surface_loading",
          surface: surfaceKind,
          elapsedMs: expect.any(Number),
          loadState: "cold",
          milestone: "fresh_complete",
        },
        requestId: "tab-flow-1",
      });
      expect((freshTelemetry?.payload as { elapsedMs: number }).elapsedMs).toBeGreaterThanOrEqual(0);

      const freshIndex = bridge.sent.indexOf(freshTelemetry!);
      expect(bridge.sent[freshIndex + 1]).toEqual({
        type: "surface.ready",
        payload: {},
        requestId: "tab-flow-1",
      });
      act(() => mocks.surfaceReadyCallbacks[surfaceKind]?.());
      expect(bridge.sent.filter((message) => (
        message.type === "telemetry.event"
        && (message.payload as { milestone?: string }).milestone === "fresh_complete"
      ))).toHaveLength(1);
      expect(bridge.sent.filter((message) => message.type === "surface.ready")).toHaveLength(2);
      const telemetryJson = JSON.stringify([acceptedTelemetry, freshTelemetry]);
      expect(telemetryJson).not.toContain("owner-1");
      expect(telemetryJson).not.toContain("run");
      expect(telemetryJson).not.toContain("swim");
    },
  );

  it("reports Fitness base readiness before derived completion without overstating telemetry", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "auth.state",
      payload: { uid: "owner-1" },
    })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload(), "fitness-partial-1")));
    act(() => bridge.emit(hostMessage(
      "host.surfaceSelected",
      { surface: "fitness" },
      "fitness-partial-1",
    )));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.fitness).not.toBeNull());

    act(() => mocks.surfaceReadyCallbacks.fitness?.("cached", false));
    act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", false));

    expect(bridge.sent.filter((message) => message.type === "surface.ready")).toEqual([
      { type: "surface.ready", payload: {}, requestId: "fitness-partial-1" },
      { type: "surface.ready", payload: {}, requestId: "fitness-partial-1" },
    ]);
    expect(bridge.sent.some((message) => (
      message.type === "telemetry.event"
      && (message.payload as { milestone?: string }).milestone === "cache_hit"
    ))).toBe(true);
    expect(bridge.sent.some((message) => (
      message.type === "telemetry.event"
      && ["cached_content", "fresh_complete"].includes(
        (message.payload as { milestone?: string }).milestone ?? "",
      )
    ))).toBe(false);

    act(() => mocks.surfaceReadyCallbacks.fitness?.("cached", true));
    act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ milestone: "cached_content" }),
      requestId: "fitness-partial-1",
    }));
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "telemetry.event",
      payload: expect.objectContaining({ milestone: "fresh_complete" }),
      requestId: "fitness-partial-1",
    }));
  });

  it.each([
    ["fitness", "/ko/embed/fitness"],
    ["plan", "/ko/embed/plan"],
  ] as const)("keeps %s ready behavior without telemetry when sessionAccepted has no requestId", async (
    surfaceKind,
    path,
  ) => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, path, surfaceKind);

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "auth.state",
      payload: { uid: "owner-1" },
    })));

    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks[surfaceKind]).not.toBeNull());
    act(() => mocks.surfaceReadyCallbacks[surfaceKind]?.());

    expect(bridge.sent.some((message) => message.type === "telemetry.event")).toBe(false);
    expect(bridge.sent).toContainEqual({
      type: "surface.ready",
      payload: {},
      requestId: undefined,
    });
  });

  it("echoes the active retained selection request id on surface errors", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    act(() => bridge.emit(hostMessage(
      "host.surfaceSelected",
      { surface: "fitness" },
      "fitness-selection",
    )));
    await waitFor(() => expect(mocks.surfaceReadyCallbacks.fitness).not.toBeNull());

    act(() => mocks.surfaceReadyCallbacks.fitness?.("error"));

    expect(bridge.sent).toContainEqual({
      type: "surface.error",
      payload: { code: "surface_load_failed" },
      requestId: "fitness-selection",
    });
  });

  it("keeps every data surface unmounted when the current uid differs", async () => {
    mocks.setCurrentUser({ uid: "different-user" });
    const bridge = createFakeBridge();
    renderBootstrap(bridge);

    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    await waitFor(() => expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "auth.state",
      payload: { uid: "different-user" },
    })));
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));

    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "surface.error",
      payload: { code: "auth_uid_mismatch" },
    }));
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(mocks.queryProviderMounts).not.toHaveBeenCalled();
    expect(mocks.surfaceHookMounts).not.toHaveBeenCalled();
  });

  it("unmounts the accepted surface if embedded Auth changes uid", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    expect(await screen.findByTestId("analysis-surface")).toBeInTheDocument();

    act(() => {
      mocks.setCurrentUser({ uid: "different-user" });
      simulateTokenChange(mocks.embeddedAuth);
    });

    await waitFor(() => expect(screen.queryByTestId("analysis-surface")).not.toBeInTheDocument());
    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "surface.error",
      payload: { code: "auth_uid_changed" },
    }));
  });

  it("revokes the approval held by a mounted surface when the root unmounts", async () => {
    const bridge = createFakeBridge();
    const { unmount } = renderBootstrap(bridge);
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
    await screen.findByTestId("analysis-surface");

    const services = mocks.surfaceServices.mock.lastCall![0];
    const viewer = services.auth.currentUser;
    expect(services.isSessionApproved?.(viewer)).toBe(true);

    unmount();
    expect(services.auth.currentUser).toBe(viewer);
    expect(services.isSessionApproved?.(viewer)).toBe(false);
  });

  it("rejects unknown payload keys and arbitrary CSS values", async () => {
    const bridge = createFakeBridge();
    renderBootstrap(bridge);
    await act(async () => {
      bridge.emit(hostMessage("host.authorize", {
        expectedUid: "owner-1",
        contractVersion: 1,
      }));
    });
    act(() => bridge.emit(hostMessage("host.sessionAccepted", {
      ...acceptedPayload(),
      theme: { mode: "dark", colors: { bg: "red; background:url(https://bad)" } },
      extra: true,
    })));

    expect(bridge.sent).toContainEqual(expect.objectContaining({
      type: "surface.error",
      payload: { code: "invalid_host_payload" },
    }));
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(mocks.surfaceHookMounts).not.toHaveBeenCalled();
  });

  describe("scheduled run start negotiation", () => {
    async function acceptPlan(bridge: FakeBridge, payload: Record<string, unknown>) {
      renderBootstrap(bridge, "/ko/embed/plan", "plan");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", payload)));
      await waitFor(() => expect(mocks.planSurfaceMounts).toHaveBeenCalled());
    }

    it("withholds the run starter when the host does not advertise the capability", async () => {
      mocks.planRunStarter = undefined;
      const bridge = createFakeBridge();
      await acceptPlan(bridge, acceptedPayload());
      expect(mocks.planRunStarter).toBeNull();
    });

    it("rejects malformed host capability lists", async () => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/plan", "plan");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", {
        ...acceptedPayload(),
        capabilities: ["run-start-scheduled-v1", 7],
      })));
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "surface.error",
        payload: { code: "invalid_host_payload" },
      }));
      expect(mocks.planSurfaceMounts).not.toHaveBeenCalled();
    });

    it("sends run.startScheduled and resolves only on the echoed requestId", async () => {
      const bridge = createFakeBridge();
      await acceptPlan(bridge, { ...acceptedPayload(), capabilities: ["run-start-scheduled-v1"] });
      const starter = mocks.planRunStarter as { start(id: string): Promise<unknown> };
      expect(starter).toBeTruthy();

      let outcome: unknown;
      void starter.start("ss_abc123").then((value) => { outcome = value; });
      const request = bridge.sent.find((message) => message.type === "run.startScheduled");
      expect(request).toMatchObject({ payload: { scheduledSessionId: "ss_abc123" } });
      expect(request?.requestId).toEqual(expect.any(String));

      await act(async () => {
        bridge.emit(hostMessage("host.runStartResult", { accepted: false, reason: "busy" }, "other-request"));
      });
      expect(outcome).toBeUndefined();
      await act(async () => {
        bridge.emit(hostMessage("host.runStartResult", { accepted: false, reason: "ride-active" }, request?.requestId));
      });
      expect(outcome).toEqual({ accepted: false, reason: "ride-active" });
      expect(bridge.sent).not.toContainEqual(expect.objectContaining({ type: "surface.error" }));
    });

    it("reports malformed run start results as invalid host payloads", async () => {
      const bridge = createFakeBridge();
      await acceptPlan(bridge, { ...acceptedPayload(), capabilities: ["run-start-scheduled-v1"] });
      act(() => bridge.emit(hostMessage("host.runStartResult", { accepted: "yes" }, "req-1")));
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "surface.error",
        payload: { code: "invalid_host_payload" },
        requestId: "req-1",
      }));
    });
  });
  describe("retained training surface keep-alive", () => {
    const mountCount = (surface: "fitness" | "plan") => mocks.surfaceLifecycle.mock.calls
      .filter(([kind, event]) => kind === surface && event === "mount").length;
    const readyFor = (bridge: FakeBridge, requestId: string) => bridge.sent.filter((message) => (
      message.type === "surface.ready" && message.requestId === requestId
    ));

    async function acceptFitnessSession(bridge: FakeBridge) {
      renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      // 호스트는 sessionAccepted 직후 같은 표면 선택을 보낸다 — 첫 마운트를 다시 열지 않아야 한다.
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-1")));
      act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
      expect(readyFor(bridge, "select-1")).toHaveLength(1);
      expect(mountCount("fitness")).toBe(1);
    }

    it("같은 표면 재선택은 재마운트하지 않고 새 requestId 에 즉시 응답한다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);
      const profileListeners = vi.mocked(onSnapshot).mock.calls.length;

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));

      expect(readyFor(bridge, "select-2")).toHaveLength(1);
      expect(bridge.sent).toContainEqual({
        type: "telemetry.event",
        payload: {
          name: "embedded_surface_loading",
          surface: "fitness",
          elapsedMs: expect.any(Number),
          loadState: "warm",
          milestone: "fresh_complete",
        },
        requestId: "select-2",
      });
      expect(mocks.surfaceLifecycle).not.toHaveBeenCalledWith("fitness", "unmount");
      expect(mountCount("fitness")).toBe(1);
      expect(vi.mocked(onSnapshot).mock.calls.length).toBe(profileListeners);
      expect(screen.getByTestId("fitness-surface")).toBeVisible();
    });

    it("비활성(null) 뒤 같은 표면 재선택은 숨겼던 표면을 그대로 다시 보여 준다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      expect(screen.getByTestId("fitness-surface")).not.toBeVisible();
      expect(bridge.sent.filter((message) => message.requestId === "inactive")).toEqual([]);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      expect(screen.getByTestId("fitness-surface")).toBeVisible();
      expect(readyFor(bridge, "select-2")).toHaveLength(1);
      expect(mocks.surfaceLifecycle).not.toHaveBeenCalledWith("fitness", "unmount");
      expect(mountCount("fitness")).toBe(1);
    });

    it("숨긴 동안 끝난 로딩도 기억해 재선택 때 응답한다", async () => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-1")));
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
      expect(bridge.sent.filter((message) => message.type === "surface.ready")).toEqual([]);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      expect(readyFor(bridge, "select-2")).toHaveLength(1);
      expect(mountCount("fitness")).toBe(1);
    });

    it("아직 준비 전인 표면을 재선택하면 응답을 미루고 이후 준비를 새 requestId 로 보낸다", async () => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-1")));
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      expect(bridge.sent.filter((message) => message.type === "surface.ready")).toEqual([]);

      act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
      expect(readyFor(bridge, "select-1")).toEqual([]);
      expect(readyFor(bridge, "select-2")).toHaveLength(1);
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "telemetry.event",
        requestId: "select-2",
        payload: expect.objectContaining({ milestone: "fresh_complete", loadState: "cold" }),
      }));
      expect(mountCount("fitness")).toBe(1);
    });

    it("다른 표면 선택과 host.retry 는 지금처럼 다시 마운트한다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "select-plan")));
      await screen.findByTestId("plan-surface");
      expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument();
      expect(mountCount("plan")).toBe(1);
      expect(readyFor(bridge, "select-plan")).toEqual([]);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-fitness")));
      await screen.findByTestId("fitness-surface");
      expect(mountCount("fitness")).toBe(2);
      expect(readyFor(bridge, "select-fitness")).toEqual([]);
      act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
      expect(readyFor(bridge, "select-fitness")).toHaveLength(1);

      act(() => bridge.emit(hostMessage("host.retry", {})));
      await waitFor(() => expect(mountCount("fitness")).toBe(3));
      // 재시도한 인스턴스는 아직 준비를 알리지 않았으므로 재선택에 대신 응답하지 않는다.
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "after-retry")));
      expect(readyFor(bridge, "after-retry")).toEqual([]);
      expect(mountCount("fitness")).toBe(3);
    });

    it("오류를 알린 표면은 재선택 때 새로 마운트한다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);
      act(() => mocks.surfaceReadyCallbacks.fitness?.("error", true));

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      await waitFor(() => expect(mountCount("fitness")).toBe(2));
      expect(readyFor(bridge, "select-2")).toEqual([]);
    });

    it("30분 넘게 숨겨도 모델 캐시를 유지하고 같은 표면을 재사용한다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);
      const start = Date.now();
      const now = vi.spyOn(Date, "now").mockReturnValue(start);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      now.mockReturnValue(start + 30 * 60 * 1000);

      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      expect(mountCount("fitness")).toBe(1);

    });

    it("준비된 숨은 표면은 구독만 멈추고 다시 보이면 마운트 없이 재개한다", async () => {
      const bridge = createFakeBridge();
      const unsubscribe = vi.fn();
      const implementation = vi.mocked(onSnapshot).getMockImplementation()!;
      vi.mocked(onSnapshot).mockImplementationOnce(((...args: unknown[]) => {
        (implementation as (...parameters: unknown[]) => unknown)(...args);
        return unsubscribe;
      }) as typeof onSnapshot);
      await acceptFitnessSession(bridge);
      act(() => mocks.surfaceReadyCallbacks.fitness?.("fresh", true));
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      expect(screen.getByTestId("fitness-surface")).toHaveAttribute("data-active", "false");
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(mountCount("fitness")).toBe(1);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2")));
      expect(screen.getByTestId("fitness-surface")).toHaveAttribute("data-active", "true");
      expect(mountCount("fitness")).toBe(1);
    });

    it("준비 전 숨은 preload도 30초 상한 뒤 구독을 멈춘다", async () => {
      const warmupTimers: Array<() => void> = [];
      const realSetTimeout = window.setTimeout.bind(window);
      vi.spyOn(window, "setTimeout").mockImplementation(((handler: TimerHandler, delay?: number, ...args: unknown[]) => {
        if (delay === 30_000 && typeof handler === "function") {
          warmupTimers.push(handler as () => void);
          return 0;
        }
        return realSetTimeout(handler, delay, ...args);
      }) as typeof window.setTimeout);
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
      await act(async () => bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 })));
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      expect(screen.getByTestId("fitness-surface")).toHaveAttribute("data-active", "true");
      act(() => warmupTimers.at(-1)!());
      expect(screen.getByTestId("fitness-surface")).toHaveAttribute("data-active", "false");
      expect(mountCount("fitness")).toBe(1);
    });

    it("재선택 메시지와 커밋 사이에 도착한 준비도 새 requestId 에 정확히 한 번 응답한다", async () => {
      const bridge = createFakeBridge();
      renderBootstrap(bridge, "/ko/embed/fitness", "fitness");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-1")));
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      // 숨긴 상태에서 커밋된(선택 없음) 콜백을, 재선택 직후 커밋 전에 호출한다.
      const hiddenReady = mocks.surfaceReadyCallbacks.fitness!;
      act(() => {
        bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "select-2"));
        hiddenReady("fresh", true);
      });

      expect(readyFor(bridge, "select-2")).toHaveLength(1);
      expect(mountCount("fitness")).toBe(1);
    });

    async function acceptPlanSession(bridge: FakeBridge) {
      renderBootstrap(bridge, "/ko/embed/plan", "plan");
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("plan-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-1")));
      act(() => mocks.surfaceReadyCallbacks.plan?.("fresh"));
      expect(readyFor(bridge, "plan-1")).toHaveLength(1);
    }

    it("숨겼다 다시 보인 계획 표면은 재마운트 없이 백그라운드 갱신을 5분에 한 번만 요청한다", async () => {
      const start = Date.now();
      const now = vi.spyOn(Date, "now").mockReturnValue(start);
      const bridge = createFakeBridge();
      await acceptPlanSession(bridge);
      const lastRefreshKey = () => mocks.planBackgroundRefreshKeys.at(-1);
      const initialKey = lastRefreshKey();

      // 5분 안에 숨겼다 다시 보이면 갱신하지 않는다.
      now.mockReturnValue(start + 60_000);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive-1")));
      now.mockReturnValue(start + 4 * 60_000);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-2")));
      expect(readyFor(bridge, "plan-2")).toHaveLength(1);
      expect(lastRefreshKey()).toBe(initialKey);

      // 마지막으로 읽은 지 5분이 지나 다시 보이면 한 번 갱신한다.
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive-2")));
      now.mockReturnValue(start + 6 * 60_000);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-3")));
      expect(readyFor(bridge, "plan-3")).toHaveLength(1);
      await waitFor(() => expect(lastRefreshKey()).not.toBe(initialKey));
      const refreshedKey = lastRefreshKey();

      // 갱신 직후 다시 숨겼다 보이면 간격 안이라 또 요청하지 않는다.
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive-3")));
      now.mockReturnValue(start + 8 * 60_000);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-4")));
      expect(lastRefreshKey()).toBe(refreshedKey);
      expect(mountCount("plan")).toBe(1);
      expect(mocks.surfaceLifecycle).not.toHaveBeenCalledWith("plan", "unmount");
    });

    it("보이는 채 같은 계획 표면을 다시 골라도 백그라운드 갱신은 요청하지 않는다", async () => {
      const start = Date.now();
      const now = vi.spyOn(Date, "now").mockReturnValue(start);
      const bridge = createFakeBridge();
      await acceptPlanSession(bridge);
      const initialKey = mocks.planBackgroundRefreshKeys.at(-1);
      now.mockReturnValue(start + 10 * 60_000);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "plan" }, "plan-2")));
      expect(mocks.planBackgroundRefreshKeys.at(-1)).toBe(initialKey);
    });

    it("숨긴 표면도 로그아웃·uid 변경이면 언마운트한다", async () => {
      const bridge = createFakeBridge();
      await acceptFitnessSession(bridge);
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: null }, "inactive")));
      expect(screen.getByTestId("fitness-surface")).not.toBeVisible();

      act(() => {
        mocks.setCurrentUser({ uid: "different-user" });
        simulateTokenChange(mocks.embeddedAuth);
      });

      await waitFor(() => expect(screen.queryByTestId("fitness-surface")).not.toBeInTheDocument());
      expect(mocks.surfaceLifecycle).toHaveBeenCalledWith("fitness", "unmount");
      expect(bridge.sent).toContainEqual(expect.objectContaining({
        type: "surface.error",
        payload: { code: "auth_uid_changed" },
      }));
      // 새 세션의 같은 표면 선택은 이전 인스턴스 준비 상태로 응답하지 않는다.
      mocks.setCurrentUser({ uid: "owner-1" });
      await act(async () => {
        bridge.emit(hostMessage("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
      });
      act(() => bridge.emit(hostMessage("host.sessionAccepted", acceptedPayload())));
      await screen.findByTestId("fitness-surface");
      act(() => bridge.emit(hostMessage("host.surfaceSelected", { surface: "fitness" }, "new-session")));
      expect(readyFor(bridge, "new-session")).toEqual([]);
      expect(mountCount("fitness")).toBe(2);
    });
  });
});
