// Synthetic account and documents in dedicated local emulators; no production access.
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, useSearchParams } from "react-router-dom";
import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator, signInWithEmailAndPassword } from "firebase/auth";
import { getFirestore, connectFirestoreEmulator, doc, setDoc } from "firebase/firestore";
import { getFunctions, connectFunctionsEmulator } from "firebase/functions";
import { I18nextProvider } from "react-i18next";
import i18next, { type ResourceLanguage } from "i18next";
import { AuthContextProvider } from "../../src/contexts/AuthContext";
import { FirebaseServicesProvider } from "../../src/contexts/FirebaseServicesContext";
import { LocaleProvider } from "../../src/contexts/LocaleContext";
import { ThemeProvider } from "../../src/contexts/ThemeContext";
import { ToastProvider } from "../../src/contexts/ToastContext";
import { DialogProvider } from "../../src/contexts/DialogContext";
import { OriderThemeProvider } from "../../src/theme";
import { EmbeddedCoachNavigation } from "../../src/embedded/EmbeddedCoachNavigation";
import FitnessSurface from "../../src/embedded/surfaces/FitnessSurface";
import PlanSurface from "../../src/embedded/surfaces/PlanSurface";
import { resetRuntimeConfigForTests } from "../../src/services/runtimeConfig";
import { planDayKey } from "../../shared/training/planDate";
import type { UserProfile } from "../../shared/types";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "@fontsource/jetbrains-mono/400.css";
import "../../src/index.css";
import "../../src/theme/generated.css";
import "../../src/theme/components/components.css";
import "../../src/embedded/embedded.css";
import "../../src/pages/coach/CoachSurface.css";

const resources = import.meta.glob("../../src/i18n/resources/ko/*.json", { eager: true, import: "default" });
await i18next.init({ lng: "ko", fallbackLng: "ko", resources: { ko: Object.fromEntries(Object.entries(resources).map(([path,value]) => [path.split("/").slice(-1)[0]!.replace(".json", ""), value])) as ResourceLanguage }, interpolation: { escapeValue: false } });
// ?analysisFixture=1 — 코치 분석 기간 비교를 로컬 함수 주소(15001)로 부른다. 응답은 Playwright 가 합성 데이터로 돌려준다.
const analysisFixture = new URLSearchParams(window.location.search).has("analysisFixture");
resetRuntimeConfigForTests(analysisFixture ? { useEmulators: true, firebaseProjectId: "demo-orider-coach-local", firebaseFunctionsRegion: "asia-northeast3",
  firebaseFunctionsBase: "http://127.0.0.1:15001/demo-orider-coach-local/asia-northeast3", trainingAnalysisPeriodsEnabled: true, activityAnalysisExpansionEnabled: true } : { useEmulators: true });
// 앱 호스트가 넘기는 다크 테마 색(EmbeddedBootstrapRoot 의 다크 기본값과 같다) — 없으면 강조색·보조 글자색이 비어 선이 안 보인다.
if (analysisFixture) {
  document.documentElement.setAttribute("data-theme", "dark");
  for (const [key, value] of Object.entries({ bg: "oklch(0.13 0.007 250)", surface: "oklch(0.18 0.008 250)", "text-primary": "oklch(0.97 0.003 250)", "text-secondary": "oklch(0.80 0.006 250)", accent: "oklch(0.78 0.120 192)", "safe-top": "0px", "safe-bottom": "0px" })) document.documentElement.style.setProperty(`--orider-host-${key}`, value);
}
const app = initializeApp({ apiKey: "fake-local-key", projectId: "demo-orider-coach-local", appId: "local-embedded-parity" }, "embedded-parity-fixture");
const auth = getAuth(app), firestore = getFirestore(app), functions = analysisFixture ? getFunctions(app, "asia-northeast3") : getFunctions(app);
connectAuthEmulator(auth, "http://127.0.0.1:19199", { disableWarnings: true });
connectFirestoreEmulator(firestore, "127.0.0.1", 18180);
connectFunctionsEmulator(functions, "127.0.0.1", 15001);
const fixtureEmail = new URLSearchParams(window.location.search).get("fixtureEmail");
if (!fixtureEmail?.endsWith("@example.invalid")) throw new Error("Synthetic emulator account required");
await signInWithEmailAndPassword(auth, fixtureEmail, "local-fixture-only-password");
const sessionUser = auth.currentUser;
if (!sessionUser) throw new Error("Emulator authentication did not establish a session");
const user = sessionUser;
const now = Date.now(), today = planDayKey(now), start = Date.parse(`${today}T00:00:00+09:00`);
const profile = { nickname: "로컬 검증", locale: "ko", units: "metric", timezone: "Asia/Seoul", ftp: 240, weightKg: 70, thresholdPace: 300, defaultVisibility: "private", createdAt: now - 90 * 86400000 } as unknown as UserProfile;
await setDoc(doc(firestore, "users", user.uid), profile);
const goalId = `fixture-goal-${user.uid}`;
await setDoc(doc(firestore, "goals", goalId), { userId: user.uid, discipline: "bike", goalType: "event", title: "가을 그란폰도 완주", courseName: "로컬 검증 코스", courseDist: 120, courseElev: 1000, eventType: "completion", eventDate: start + 30 * 86400000, targetDate: start + 30 * 86400000, weeklySessions: 4, status: "active", createdAt: now - 86400000, updatedAt: now, snapshot: { ftp: 240, weightKg: 70, ctl: 40 }, feasibility: { label: "on_track", computedAt: now } });
await setDoc(doc(firestore, "goals", goalId, "plan", "week-01"), { weekNumber: 1, phase: "base", startDate: start - 2 * 86400000, plannedTSS: 180, days: Array.from({ length: 7 }, (_, index) => ({ date: start + (index - 2) * 86400000, dayOfWeek: index, workout: index === 6 ? "rest" : "z2", plannedTSS: index === 6 ? 0 : 30, plannedDurationMin: index === 6 ? 0 : 45, completed: false, skipped: false })) });
await setDoc(doc(firestore, "users", user.uid, "fitness", "timeseries_bike"), { discipline: "bike", schemaVersion: 1, computedAt: now, startDate: new Date(now - 90 * 86400000).toISOString().slice(0, 10), endDate: new Date(now).toISOString().slice(0, 10), pointCount: 91, points: Array.from({ length: 91 }, (_, index) => ({ date: new Date(now - (90 - index) * 86400000).toISOString().slice(0, 10), ctl: 35 + index / 20, atl: 40 + index / 30, tsb: -5 + index / 60, dailyLoad: 40 })) });
await setDoc(doc(firestore, "users", user.uid, "fitness", "activity_window"), { version: 1, windowDays: 90, maxEntries: 768, entries: [], generation: 1, updatedAt: now, truncated: false });
for (let index = 0; index < 7; index++) await setDoc(doc(firestore, "activities", `fixture-${user.uid}-${index}`), { userId: user.uid, type: "Ride", description: `검증용 주행 ${index + 1}`, startTime: start - index * 86400000, endTime: start - index * 86400000 + 3600000, createdAt: now, deletedAt: null, visibility: "private", source: "orider", localSessionId: `fixture-${index}`, summary: { distance: 20000, ridingTimeMillis: 3600000, averagePower: 180, elevationGain: 100 }, photoCount: 0, commentCount: 0, kudosCount: 0 });
const services = { auth, firestore, functions, scope: "embedded" as const, ensureAppCheckReady: async () => {}, ensurePublicProfileAppCheckReady: async () => {}, getAppCheckToken: async () => null };
const authValue = { user, profile, profileLoading: false, loading: false, signIn: async () => {}, logout: async () => {} };
function Surface() {
  const [params] = useSearchParams();
  const plan = params.get("page") === "plan" || params.get("page") === "goals";
  return <main className="orider-embedded-root site-shell site-shell--padded py-6 coach-surface ds-touch-compact"><EmbeddedCoachNavigation defaultPage="condition" selectionKey={0} />{plan ? <PlanSurface retryKey={0} onReady={() => {}} /> : <FitnessSurface retryKey={0} onReady={() => {}} />}<output hidden data-testid="fixture-owner">{user.uid}</output></main>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18next}><ThemeProvider><OriderThemeProvider><FirebaseServicesProvider services={services}><AuthContextProvider value={authValue}><LocaleProvider userId={null} profile={profile}><ToastProvider><DialogProvider><BrowserRouter><Routes><Route path="/:lang/embed/fitness" element={<Surface />} /></Routes></BrowserRouter></DialogProvider></ToastProvider></LocaleProvider></AuthContextProvider></FirebaseServicesProvider></OriderThemeProvider></ThemeProvider></I18nextProvider>);
