import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { httpsCallable } from "firebase/functions";
import * as runtimeConfig from "./runtimeConfig";
import { captureError } from "./sentry";
import * as sentry from "./sentry";
import { mockCallableInvocations } from "../__tests__/mocks/firebase";
import { __resetClientErrorDedupeForTests, logClientError } from "./errorLogger";
import { ensureAppCheckReady, getAppCheckToken } from "./firebase";

// Global cache setup already imports the logger, so spy on its existing binding.
vi.spyOn(sentry, "captureError").mockImplementation(() => undefined);

// 기존 SDK 전송 검증은 로컬 에뮬레이터 경로를 사용한다. 운영 HTTP 전송은 별도로 검증한다.
beforeEach(() => vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ useEmulators: true }));
afterEach(() => { if (vi.isMockFunction(runtimeConfig.getRuntimeConfig)) runtimeConfig.getRuntimeConfig.mockRestore(); });

describe("logClientError", () => {
  beforeEach(() => {
    __resetClientErrorDedupeForTests();
    vi.mocked(captureError).mockClear();
    vi.mocked(ensureAppCheckReady).mockReset().mockResolvedValue(undefined);
  });

  it("keeps Sentry diagnostics without touching uninitialized injected Firebase services", () => {
    const services = { auth: undefined, functions: undefined, ensureAppCheckReady: vi.fn() } as unknown as FirebaseServices;
    expect(() => logClientError("fixture.mapbox", new Error("mapbox_http_failure_401"), {}, services)).not.toThrow();
    expect(captureError).toHaveBeenCalledOnce();
    expect(services.ensureAppCheckReady).not.toHaveBeenCalled();
    expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(0);
  });

  it("reports a refused feed token without requesting another token for backup", async () => {
    logClientError("useActivities.verificationRefused", new Error("app-check-refused"), {phase: "first"});
    await Promise.resolve();
    expect(captureError).toHaveBeenCalledOnce();
    expect(ensureAppCheckReady).not.toHaveBeenCalled();
    expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(0);
  });

  it("stage retains deduplicated Sentry diagnostics without a server backup request", async () => {
    const runtime = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ ...runtimeConfig.getRuntimeConfig(), appEnvironment: "stage" });
    try {
      logClientError("stage.failure", new Error("stage error"));
      logClientError("stage.failure", new Error("stage error"));
      await Promise.resolve();
      expect(captureError).toHaveBeenCalledTimes(1);
      expect(ensureAppCheckReady).not.toHaveBeenCalled();
      expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(0);
    } finally { runtime.mockRestore(); }
  });

  it("keeps diagnostics while App Check is missing and resumes backups after recovery", async () => {
    vi.useFakeTimers();
    const runtime = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ appEnvironment: "production", useEmulators: false });
    const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ result: { success: true } }));
    const services = { functions: { app: { options: { projectId: "production-project" } } }, auth: { currentUser: null },
      getAppCheckToken, ensureAppCheckReady } as unknown as FirebaseServices;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(getAppCheckToken).mockResolvedValueOnce(null);
    try {
      logClientError("token.missing", Error("missing"), {}, services);
      await vi.advanceTimersByTimeAsync(0);
      logClientError("another.source", Error("same session"), {}, services);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(post).not.toHaveBeenCalled();
      expect(captureError).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      logClientError("token.recovered", Error("recovered"), {}, services);
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledOnce();
      expect(post.mock.calls[0]?.[1]?.headers).toEqual({ "Content-Type": "application/json", "X-Firebase-AppCheck": "test-app-check-token" });
    } finally { post.mockRestore(); runtime.mockRestore(); warn.mockRestore(); vi.useRealTimers(); }
  });

  it("backs off a rejected production POST for the affected viewer and uses the new viewer's credentials", async () => {
    vi.useFakeTimers();
    const config = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ appEnvironment: "production", firebaseFunctionsRegion: "asia-northeast3" });
    const post = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockImplementation(async () => Response.json({ result: { success: true } }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const a = { uid: "a", getIdToken: async () => "auth-a" }, b = { uid: "b", getIdToken: async () => "auth-b" };
    const service = { auth: { currentUser: a }, functions: { app: { options: { projectId: "production-project" } } },
      getAppCheckToken: async () => "verified-app-check" };
    const log = (source: string) => logClientError(source, Error(source), {}, service as unknown as FirebaseServices);
    try {
      log("first");
      await vi.advanceTimersByTimeAsync(0);
      log("other-source");
      service.auth.currentUser = b; log("new-viewer");
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(2);
      expect(post.mock.calls[0]?.[1]?.headers).toMatchObject({ "X-Firebase-AppCheck": "verified-app-check", Authorization: "Bearer auth-a" });
      expect(post.mock.calls[1]?.[1]?.headers).toMatchObject({ "X-Firebase-AppCheck": "verified-app-check", Authorization: "Bearer auth-b" });
      await vi.advanceTimersByTimeAsync(60_000);
      service.auth.currentUser = a; log("recovered");
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(3);
    } finally { config.mockRestore(); warn.mockRestore(); post.mockRestore(); vi.useRealTimers(); }
  });

  it("does not spend the hourly POST allowance on failed token acquisition", async () => {
    vi.useFakeTimers();
    vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ appEnvironment: "production" });
    const post = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ result: { success: true } }));
    const readToken = vi.fn().mockResolvedValue(null);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const service = { functions: { app: { options: { projectId: "test-project" } } }, auth: { currentUser: null }, getAppCheckToken: readToken } as unknown as FirebaseServices;
    try {
      for (let attempt = 0; attempt < 20; attempt++) {
        logClientError("missing", Error(String(attempt)), {}, service);
        await vi.advanceTimersByTimeAsync(60_000);
      }
      expect(readToken).toHaveBeenCalledTimes(20);
      expect(post).not.toHaveBeenCalled();
      readToken.mockResolvedValue("recovered");
      logClientError("valid", Error("recovered"), {}, service);
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledOnce();
    } finally { warn.mockRestore(); post.mockRestore(); vi.useRealTimers(); }
  });

  it("limits simultaneous distinct backups to the server budget while preserving Sentry reports", async () => {
    for (let i = 0; i < 50; i++) logClientError("burst", Error(String(i)));
    await vi.waitFor(() => expect(mockCallableInvocations.filter(call => call.name === "logClientError")).toHaveLength(5));
    expect(captureError).toHaveBeenCalledTimes(50);
  });

  it("keeps a new sign-in's first error when Firebase reuses the same User object", async () => {
    let finishOldAppCheck!: () => void;
    const user = { uid: "owner", metadata: { lastSignInTime: "old" } };
    const appCheck = vi.fn().mockResolvedValue(undefined)
      .mockReturnValueOnce(new Promise<void>(resolve => { finishOldAppCheck = resolve; }));
    const services = { auth: { currentUser: user }, functions: {}, getAppCheckToken: vi.fn().mockResolvedValue("test-token"), ensureAppCheckReady: appCheck } as unknown as FirebaseServices;
    const error = new Error("map image failed");
    logClientError("map.image.signed-in", error, {}, services);
    user.metadata.lastSignInTime = "new";
    logClientError("map.image.signed-in", error, {}, services);
    finishOldAppCheck();

    expect(captureError).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(1));
  });

  it("sends an identical immediate error only once", async () => {
    const error = new Error("INTERNAL ASSERTION FAILED: Unexpected state");

    for (let i = 0; i < 20; i += 1) {
      logClientError("useActivities.initialLoad.first", error, { attempt: i });
    }

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(ensureAppCheckReady).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(1);
    });
  });

  it("does not merge different sources", async () => {
    const error = new Error("same message");

    logClientError("source.a", error);
    logClientError("source.b", error);

    expect(captureError).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => {
      expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(2);
    });
  });

  it("waits for App Check without blocking the caller before invoking the callable", async () => {
    let resolveReady!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValueOnce(new Promise<void>((resolve) => { resolveReady = resolve; }));

    logClientError("source.pending", new Error("pending"));

    expect(captureError).toHaveBeenCalledTimes(1);
    expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(0);

    resolveReady();
    await vi.waitFor(() => {
      expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(1);
    });
  });

  it("keeps Sentry-only logging when App Check readiness rejects", async () => {
    vi.mocked(ensureAppCheckReady).mockRejectedValueOnce(new Error("app-check/token-timeout"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    logClientError("source.rejected", new Error("rejected"));

    expect(captureError).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(ensureAppCheckReady).toHaveBeenCalledOnce());
    await Promise.resolve();
    expect(mockCallableInvocations.filter(({ name }) => name === "logClientError")).toHaveLength(0);
    expect(warnSpy).toHaveBeenCalledOnce();
    warnSpy.mockRestore();
  });
});


it("uses injected logging transport and drops a stale SDK user after AppCheck", async () => {
  let ready!: () => void;
  const services = { auth: { currentUser: { uid: "owner" } }, functions: { app: { name: "named" } }, getAppCheckToken: vi.fn().mockResolvedValue("test-token"),
    ensureAppCheckReady: vi.fn(() => new Promise<void>(resolve => { ready = resolve; })) } as unknown as FirebaseServices;
  logClientError("named.pending", new Error("pending"), {}, services);
  services.auth.currentUser = { ...services.auth.currentUser! };
  ready(); await Promise.resolve(); await Promise.resolve();
  expect(httpsCallable).not.toHaveBeenCalledWith(services.functions, "logClientError");
  vi.mocked(services.ensureAppCheckReady).mockResolvedValue(undefined);
  logClientError("named.current", new Error("current"), {}, services);
  await vi.waitFor(() => expect(httpsCallable).toHaveBeenCalledWith(services.functions, "logClientError"));
});

it("keeps contextual diagnostics when a request's auth session ended before it failed", () => {
  const services = { auth: { currentUser: { uid: "new" } }, functions: {}, ensureAppCheckReady: vi.fn() } as unknown as FirebaseServices;
  const viewer = { uid: "old" } as FirebaseServices["auth"]["currentUser"];
  const error = new Error("course read failed");
  logClientError("course.oldSession", error, { courseId: "course" }, services, viewer);
  expect(captureError).toHaveBeenCalledWith(error, { tags: { source: "course.oldSession" }, extra: { courseId: "course" } });
  expect(services.ensureAppCheckReady).not.toHaveBeenCalled();
});

it("keeps diagnostics but skips the old callable when its request scope expires during App Check", async () => {
  let resolveReady!: () => void;
  const services = { auth: { currentUser: { uid: "owner" } }, functions: { app: { name: "old-map" } },
    ensureAppCheckReady: vi.fn(() => new Promise<void>(resolve => { resolveReady = resolve; })) } as unknown as FirebaseServices;
  let current = true;
  logClientError("map.superseded", new Error("map failure"), {}, services, services.auth.currentUser, "", () => current);
  current = false;
  resolveReady();
  await Promise.resolve();
  await Promise.resolve();
  expect(captureError).toHaveBeenCalled();
  expect(httpsCallable).not.toHaveBeenCalledWith(services.functions, "logClientError");
});

it("does not suppress the first identical error from a new injected app", () => {
  __resetClientErrorDedupeForTests();
  vi.mocked(captureError).mockClear();
  const first = { auth: { currentUser: null }, functions: {}, ensureAppCheckReady: vi.fn() } as unknown as FirebaseServices;
  const next = { ...first, functions: {} as FirebaseServices["functions"], ensureAppCheckReady: vi.fn() };
  const error = new Error("same map failure");
  logClientError("map.sdk", error, {}, first, null, "", () => false);
  logClientError("map.sdk", error, {}, next, null, "", () => true);
  expect(captureError).toHaveBeenCalledTimes(2);
  expect(first.ensureAppCheckReady).not.toHaveBeenCalled();
  expect(next.ensureAppCheckReady).toHaveBeenCalledOnce();
});

it("uses only the approved viewer's token for the embedded backup when Sentry is unconfigured", async () => {
  __resetClientErrorDedupeForTests();
  vi.mocked(captureError).mockClear();
  const viewer = { uid: "embedded", getIdToken: vi.fn().mockResolvedValue("approved-token") };
  const services = { auth: { currentUser: viewer }, functions: { app: { options: { projectId: "test-project" } } },
    ensureAppCheckReady: vi.fn().mockResolvedValue(undefined),
    getAppCheckToken: vi.fn().mockResolvedValue("embed-appcheck"),
    isSessionApproved: () => true } as unknown as FirebaseServices;
  const config = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({
    appEnvironment: "production", firebaseFunctionsRegion: "asia-northeast3",
  });
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ result: { success: true } }));
  try {
    logClientError("embedded.approved", new Error("pending"), {}, services, services.auth.currentUser);
    await vi.waitFor(() => expect(post).toHaveBeenCalledWith(
      "https://asia-northeast3-test-project.cloudfunctions.net/logClientError",
      expect.objectContaining({ headers: {
        "Content-Type": "application/json", "X-Firebase-AppCheck": "embed-appcheck", Authorization: "Bearer approved-token",
      } }),
    ));
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(httpsCallable).not.toHaveBeenCalledWith(services.functions, "logClientError");
  } finally { config.mockRestore(); post.mockRestore(); }
});

it("retains approved-session diagnostics when approval is revoked during token acquisition", async () => {
  __resetClientErrorDedupeForTests();
  vi.mocked(captureError).mockClear();
  let resolveToken!: (token: string) => void;
  const viewer = { uid: "embedded", getIdToken: vi.fn(() => new Promise<string>(resolve => { resolveToken = resolve; })) };
  let approved = true;
  const services = { auth: { currentUser: viewer }, functions: { app: { options: { projectId: "test-project" } } },
    getAppCheckToken: vi.fn().mockResolvedValue("embed-appcheck"),
    isSessionApproved: () => approved } as unknown as FirebaseServices;
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 200 }));
  try {
    logClientError("embedded.revoked", new Error("pending"), {}, services, services.auth.currentUser);
    await vi.waitFor(() => expect(viewer.getIdToken).toHaveBeenCalledOnce());
    approved = false;
    const replacement = { uid: "embedded", getIdToken: vi.fn() };
    services.auth.currentUser = replacement as never;
    resolveToken("previous-token");
    await Promise.resolve();
    await Promise.resolve();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    expect(replacement.getIdToken).not.toHaveBeenCalled();
  } finally { post.mockRestore(); }
});

it.each([
  { phase: "app-check", status: undefined },
  { phase: "http", status: 403 },
  { phase: "body", status: 200 },
] as const)("reports $phase failures of the embedded backup without logging credentials", async ({ phase, status }) => {
  __resetClientErrorDedupeForTests();
  const appCheck = vi.fn().mockResolvedValue("app-check-token");
  if (phase === "app-check") appCheck.mockRejectedValue(new Error("private-token-error"));
  const services = { auth: { currentUser: null }, functions: { app: { options: { projectId: "test-project" } } },
    getAppCheckToken: appCheck, isSessionApproved: () => true } as unknown as FirebaseServices;
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: { status: "FAILED" } }, { status: status ?? 403 }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    logClientError("embedded.test", new Error("initial failure"), {}, services, null);
    const diagnostic = { source: "embedded.test", phase, status };
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("[errorLogger] 서버 에러 로깅 실패:", diagnostic));
    expect(captureError).toHaveBeenCalledWith(new Error("embedded-error-backup-failed"), {
      tags: { source: "errorLogger.embeddedBackup" }, extra: diagnostic,
    });
    expect(post).toHaveBeenCalledTimes(phase === "app-check" ? 0 : 1);
  } finally { post.mockRestore(); warn.mockRestore(); }
});

it("bounds a stalled embedded backup and records its timeout", async () => {
  vi.useFakeTimers();
  __resetClientErrorDedupeForTests();
  const services = { auth: { currentUser: null }, functions: { app: { options: { projectId: "test-project" } } },
    getAppCheckToken: vi.fn().mockResolvedValue("app-check"), isSessionApproved: () => true } as unknown as FirebaseServices;
  const post = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    logClientError("embedded.stalled", new Error("initial failure"), {}, services, null);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(post).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith("[errorLogger] 서버 에러 로깅 실패:", {
      source: "embedded.stalled", phase: "timeout", status: undefined,
    });
  } finally { vi.useRealTimers(); post.mockRestore(); warn.mockRestore(); }
});

it.each([
  { source: "embedded.authChangeCacheReset", message: "embedded-cache-reset-failed", context: undefined },
  { source: "embedded.bridgeSend", message: "embedded-bridge/send-failed", context: { type: "bootstrap.ready" } },
  { source: "embedded.accountIsolation.release", message: "embedded-account-isolation-release-failed", context: undefined },
  { source: "embedded.activityRead", message: "embedded-callable-read-failed", context: { route: "getActivityDiscovery", phase: "http", status: 403 } },
])("sends a fixed $source diagnostic without borrowing an unapproved viewer's credentials", async ({ source, message, context }) => {
  __resetClientErrorDedupeForTests();
  const lateViewer = { uid: "unapproved", getIdToken: vi.fn() };
  const services = { auth: { currentUser: lateViewer }, functions: { app: { options: { projectId: "test-project" } } },
    getAppCheckToken: vi.fn().mockResolvedValue("app-check"), isSessionApproved: () => false } as unknown as FirebaseServices;
  const post = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ result: { success: true } }));
  try {
    logClientError(source, new Error("private application data"), { ...context, viewer: "unapproved" }, services);
    await vi.waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]?.[1]).toMatchObject({
      headers: { "Content-Type": "application/json", "X-Firebase-AppCheck": "app-check" },
      body: JSON.stringify({ data: { source, message, context } }),
    });
    expect(post.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Authorization");
    expect(lateViewer.getIdToken).not.toHaveBeenCalled();
  } finally { post.mockRestore(); }
});

it.each([false, true])("posts only anonymous year-read data (embedded=%s)", async (embedded) => {
  __resetClientErrorDedupeForTests();
  vi.mocked(captureError).mockClear();
  const runtime = vi.spyOn(runtimeConfig, "getRuntimeConfig").mockReturnValue({ appEnvironment: "production" });
  const post = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ result: { success: true } }));
  const getIdToken = vi.fn();
  const services = {
    auth: { currentUser: { uid: "synthetic-owner", getIdToken } },
    functions: { app: { options: { projectId: "production-project" } } },
    isSessionApproved: embedded ? () => true : undefined,
    getAppCheckToken: async () => "app-check-fixture",
  } as unknown as FirebaseServices;
  const report = (attempt: string) => logClientError("useYearActivities.load", Error("private query message"), {
    uid: "synthetic-owner", docId: "synthetic-doc", activity: "synthetic-activity", location: "range",
    outcome: "firestore", code: "failed-precondition", elapsedMs: 5, completed: 0, requests: 1,
    documents: "0", runtime: embedded ? "embed" : "web", authMatches: true, attempt,
  }, services, undefined, attempt);
  try {
    report("initial");
    report("initial");
    report("retry");
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const request = post.mock.calls[1]?.[1];
    expect(request?.headers).toEqual({ "Content-Type": "application/json", "X-Firebase-AppCheck": "app-check-fixture" });
    expect(request?.credentials).toBe("omit");
    expect(JSON.parse(String(request?.body))).toEqual({ data: {
      source: "useYearActivities.load", message: "year-read-failed", context: {
        location: "range", outcome: "firestore", code: "failed-precondition", elapsedMs: 5, completed: 0,
        requests: 1, documents: "0", runtime: embedded ? "embed" : "web", attempt: "retry", authMatches: true,
      },
    } });
    expect(getIdToken).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  } finally { post.mockRestore(); runtime.mockRestore(); }
});
