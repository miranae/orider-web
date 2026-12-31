import { reportWebVerificationRefusal } from "./webVerificationSignal";
import { isApprovedQaAppCheckUser } from "./qaAppCheckIdentity";
import { getStageQaAppCheckSession, hasStageQaAppCheckGrant } from "./stageQaAppCheck";
import { deleteApp, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, initializeAuth, inMemoryPersistence, GoogleAuthProvider, connectAuthEmulator, signInWithEmailAndPassword, signOut, type Auth } from "firebase/auth";
import { initializeFirestore, memoryLocalCache, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator, type Firestore } from "firebase/firestore";
import { getStorage, connectStorageEmulator, type FirebaseStorage } from "firebase/storage";
import { getFunctions, connectFunctionsEmulator, type Functions } from "firebase/functions";
import {
  getToken,
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from "firebase/app-check";
import { isFunctionsGatewayRuntime, assertIsolatedStageRuntime, getRuntimeConfig, isEmulatorRuntime } from "./runtimeConfig";

let app: FirebaseApp;
let _auth: Auth;
let _firestore: Firestore;
let _storage: FirebaseStorage;
let _functions: Functions;
let appCheck: AppCheck | null = null;
let appCheckPromise: Promise<void> | null = null;
let appCheckRefreshPromise: Promise<void> | null = null;

const APP_CHECK_TOKEN_TIMEOUT_MS = 12_000;

function withAppCheckTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = globalThis.setTimeout(() => {
      reject(new Error("app-check/token-timeout"));
    }, APP_CHECK_TOKEN_TIMEOUT_MS);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timeoutId);
        resolve(value);
      },
      (error) => {
        globalThis.clearTimeout(timeoutId);
        reportWebVerificationRefusal(error);
        reject(error);
      },
    );
  });
}

/** main.tsx에서 렌더링 전 호출. Hosting site별 runtime-config.json 기반 config 사용. */
export async function initFirebase(options: { isolatedEmulatorSession?: boolean } = {}) {
  const runtimeConfig = getRuntimeConfig();
  assertIsolatedStageRuntime(runtimeConfig);
  // Explicit local review sessions must not change the account or Firestore primary
  // connection of another already-open tab. Normal app persistence stays unchanged.
  const isolated = options.isolatedEmulatorSession === true;
  if (isolated && !(import.meta.env.DEV && isEmulatorRuntime()
    && ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname)
    && /^demo-[a-z0-9-]+$/.test(runtimeConfig.firebaseProjectId ?? ""))) {
    throw new Error("firebase/isolated-session-requires-local-demo-emulators");
  }
  const config = {
    apiKey: runtimeConfig.firebaseApiKey,
    authDomain: runtimeConfig.firebaseAuthDomain,
    projectId: runtimeConfig.firebaseProjectId,
    storageBucket: runtimeConfig.firebaseStorageBucket,
    messagingSenderId: runtimeConfig.firebaseMessagingSenderId,
    appId: runtimeConfig.firebaseAppId,
  };

  // env 누락 시 SDK 의 모호한 "auth/invalid-api-key" 대신 명확한 에러로 즉시 실패.
  // 2026-05-13 사고 — env 없이 빌드된 번들이 프로덕션 배포되어 화이트스크린.
  // 빌드 단계 (web/scripts/check-env.mjs) 가 1차 방어, 이건 런타임 fail-fast 의 보강.
  const requiredKeys = ["apiKey", "authDomain", "projectId", "appId"] as const;
  const missing = requiredKeys.filter((k) => !config[k]);
  if (missing.length > 0) {
    throw new Error(
      `Firebase config 누락: ${missing.join(", ")}. ` +
        `runtime-config.json 또는 VITE_FIREBASE_* fallback 주입을 확인하세요.`,
    );
  }

  app = initializeApp(config);
  _auth = isolated ? initializeAuth(app, { persistence: inMemoryPersistence }) : getAuth(app);
  _firestore = initializeFirestore(app, {
    localCache: isolated ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    // 로컬 브라우저의 스트리밍 프록시 문제에만 명시적으로 사용한다. 배포 기본값은 유지한다.
    ...(import.meta.env.DEV && import.meta.env.VITE_FIRESTORE_FORCE_LONG_POLLING === "true"
      && ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname)
      ? { experimentalForceLongPolling: true } : {}),
  });
  _storage = getStorage(app);
  _functions = getFunctions(app, isFunctionsGatewayRuntime(runtimeConfig) ? runtimeConfig.firebaseFunctionsBase : runtimeConfig.firebaseFunctionsRegion || "us-central1");

  // Analytics(gtag.js ~421kB)는 더 이상 init 경로에서 로드하지 않는다 — 콜드 첫 로드 대역을
  // LCP/폰트 등 임계 리소스에 양보하기 위해 main.tsx 가 idle 시점에 initAnalytics() 로 지연
  // 초기화한다. init 전 발생한 이벤트는 analytics.ts 의 큐가 보관 → init 시 flush(드롭 0).

  if (isEmulatorRuntime()) {
    connectAuthEmulator(_auth, `http://localhost:${import.meta.env.VITE_AUTH_EMULATOR_PORT || '9099'}`, { disableWarnings: true });
    connectFirestoreEmulator(_firestore, 'localhost', Number(import.meta.env.VITE_FIRESTORE_EMULATOR_PORT || 8080));
    connectStorageEmulator(_storage, 'localhost', Number(import.meta.env.VITE_STORAGE_EMULATOR_PORT || 9199));
    connectFunctionsEmulator(_functions, 'localhost', Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001));
    // Expose login helper for E2E tests
    (window as any).__e2eSignIn = (email: string, pw: string) =>
      signInWithEmailAndPassword(_auth, email, pw);
  }
}

export { _auth as auth, _firestore as firestore, _storage as storage, _functions as functions };
export const googleProvider = new GoogleAuthProvider();

let isolatedAuthSeq = 0;
/**
 * 현재 로그인 세션을 건드리지 않는 일회용 Auth. 메모리에만 세션을 두고, 끝나면 로그아웃 후 앱을 지운다.
 * 다른 계정의 소유를 증명할 ID 토큰을 받을 때만 쓴다.
 */
export async function withIsolatedAuth<T>(work: (isolated: Auth) => Promise<T>): Promise<T> {
  if (!app) throw new Error("firebase/not-initialized");
  isolatedAuthSeq += 1;
  const secondary = initializeApp(app.options, `google-connect-${isolatedAuthSeq}`);
  try {
    const isolated = initializeAuth(secondary, { persistence: inMemoryPersistence });
    if (isEmulatorRuntime()) {
      connectAuthEmulator(isolated, `http://localhost:${import.meta.env.VITE_AUTH_EMULATOR_PORT || '9099'}`, { disableWarnings: true });
    }
    try {
      return await work(isolated);
    } finally {
      await signOut(isolated);
    }
  } finally {
    await deleteApp(secondary);
  }
}

/** 초기화된 FirebaseApp 반환 (initFirebase 전이면 undefined). analytics 지연 init 용. */
export function getFirebaseApp(): FirebaseApp | undefined {
  return app;
}

/**
 * App Check 초기화는 첫 공개 피드 로딩 이후로 분리한다.
 * Firestore 첫 read/LCP 경로에서 reCAPTCHA Enterprise + installations round-trip 이
 * 먼저 실행되면 피드 이미지 discovery 가 밀린다. Callable Functions 는 호출 전에
 * 이 promise 를 await 해서 enforceAppCheck 보안 경로를 유지한다.
 */
function ensureAppCheckReadyUnchecked(forceRefresh = false, requireToken = false): Promise<void> {
  // Only the existing authenticated QA identities skip the client readiness gate.
  // The server independently verifies Auth UID and all resource permissions.
  if (!requireToken && isApprovedQaAppCheckUser(_auth?.currentUser, app?.options.projectId)) return Promise.resolve();
  if (isEmulatorRuntime()) return Promise.resolve();
  if (forceRefresh && appCheckRefreshPromise) return appCheckRefreshPromise;
  if (!forceRefresh && appCheckPromise) return appCheckPromise;

  const readiness = Promise.resolve().then(async () => {
    const runtimeConfig = getRuntimeConfig();
    const appCheckSiteKey = runtimeConfig.appCheckRecaptchaSiteKey;
    if (!app) throw new Error("app-check/firebase-not-initialized");
    const qa = hasStageQaAppCheckGrant() ? getStageQaAppCheckSession(_auth) : null;
    if (!qa && !appCheckSiteKey) throw new Error("app-check/missing-site-key");
    // 공식 디버그 제공자는 명시적으로 등록한 로컬 개발 자격증명에만 사용한다.
    // DEV 분기는 배포 번들에서 제거되며 stage QA 제공자의 검증을 대체하지 않는다.
    if (import.meta.env.DEV && !qa && runtimeConfig.appEnvironment !== "stage"
      && ["localhost", "127.0.0.1", "[::1]"].includes(globalThis.location?.hostname)) {
      const debugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
      if (debugToken) {
        if (typeof debugToken !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(debugToken)) {
          throw new Error("app-check/invalid-local-debug-token");
        }
        (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
      }
    }
    appCheck ??= initializeAppCheck(app, {
      provider: qa?.provider ?? new ReCaptchaEnterpriseProvider(appCheckSiteKey!),
      isTokenAutoRefreshEnabled: !qa,
    });

    const tokenResult = await withAppCheckTimeout(getToken(appCheck, forceRefresh || qa?.forceInitialRefresh() === true));
    if (!tokenResult.token) throw new Error("app-check/empty-token");
  }).catch((err) => {
    if (forceRefresh) appCheckRefreshPromise = null;
    else appCheckPromise = null;
    throw err;
  });

  if (forceRefresh) {
    appCheckRefreshPromise = readiness.finally(() => {
      appCheckRefreshPromise = null;
    });
    return appCheckRefreshPromise;
  }
  appCheckPromise = readiness;
  return appCheckPromise;
}

/** QA는 SDK/readiness 캐시가 있어도 현재 Auth 및 짧은 세션을 먼저 확인한다. */
export function ensureAppCheckReady(forceRefresh = false): Promise<void> {
  if (!hasStageQaAppCheckGrant()) return ensureAppCheckReadyUnchecked(forceRefresh);
  return Promise.resolve().then(async () => {
    const qa = getStageQaAppCheckSession(_auth);
    await qa.validate();
    await ensureAppCheckReadyUnchecked(forceRefresh);
    await qa.validate();
  });
}

/** Authenticated REST APIs that enforce App Check use this short-lived token. */
export async function getAppCheckToken(forceRefresh = false): Promise<string | null> {
  if (isEmulatorRuntime()) return null;
  await ensureAppCheckReady(forceRefresh);
  // QA의 일부 callable은 Auth만으로 허용되지만, 토큰을 명시적으로 요구하는 소비자는 실제 제공자를 초기화한다.
  if (!appCheck) await ensureAppCheckReadyUnchecked(forceRefresh, true);
  if (!appCheck) throw new Error("app-check/not-initialized");
  const tokenResult = await withAppCheckTimeout(getToken(appCheck, forceRefresh));
  if (!tokenResult.token) throw new Error("app-check/empty-token");
  if (hasStageQaAppCheckGrant()) await getStageQaAppCheckSession(_auth).validate();
  return tokenResult.token;
}

export async function ensurePublicProfileAppCheckReady(): Promise<void> {
  if (isApprovedQaAppCheckUser(_auth?.currentUser, app?.options.projectId)) {
    await ensureAppCheckReady();
    return;
  }
  await getAppCheckToken(false);
}
