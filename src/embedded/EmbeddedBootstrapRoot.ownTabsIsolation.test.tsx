import { collection, doc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { auth, firestore, functions, initFirebase } from "../services/firebase";
import { mockCallableInvocations, setCallableResult, setCollectionDocs, setDocData, simulateLogin, simulateLogout } from "../__tests__/mocks/firebase";
import { createMockProfile } from "../__tests__/fixtures/mockData";
import type { EmbeddedBridge, HostBridgeEnvelope } from "./bridge";
import EmbeddedBootstrapRoot from "./EmbeddedBootstrapRoot";
import { readFileSync } from "node:fs";
import { ThemeProvider } from "../contexts/ThemeContext";
import { OriderThemeProvider } from "../theme";
import { track, trackEmbedded } from "../services/analytics";
// 표면과 탭이 lazy 로 여는 실제 페이지를 수집 단계에서 미리 변환해 둔다. 게이트 부하에서는 첫 테스트의 findBy(8초)가
// 선수 페이지를 변환하는 중에 끝났다. lazy()·Suspense 경로는 그대로 타고, 캐시된 모듈로 풀린다.
import "./surfaces/AthleteProfileSurface";
import "../pages/AthletePage";
import "../pages/TrainingLogPage";
import "../pages/YearRecapPage";
import "../pages/FriendsPage";
import "../components/settings/PaneEquipment";

const isolated = vi.hoisted(() => ({
  auth: { currentUser: null as { uid: string; isAnonymous: boolean; getIdToken?: () => Promise<string> } | null, authStateReady: vi.fn().mockResolvedValue(undefined) },
  firestore: { instance: "embedded-only" }, functions: { app: { name: "embedded-only", options: { projectId: "embedded-project" } } },
  ordinaryInit: vi.fn(),
}));
// 일반 Firebase 앱을 없애 임베드 주입 누락(싱글턴 사용)이 그대로 드러나게 한다(#2076).
vi.mock("../services/firebase", async importOriginal => ({
  ...await importOriginal<object>(), auth: undefined, firestore: undefined, functions: undefined,
  initFirebase: isolated.ordinaryInit,
}));
vi.mock("./embeddedFirebase", () => ({
  initEmbeddedFirebase: () => ({ app: {}, auth: isolated.auth, firestore: isolated.firestore, functions: isolated.functions }),
  ensureEmbeddedAppCheckReady: vi.fn().mockResolvedValue(undefined), getEmbeddedAppCheckToken: vi.fn().mockResolvedValue("embedded-token"),
  embeddedAccountReady: () => true, embeddedAuthPersistsSession: () => false,
  embeddedFirestoreOwnerUid: () => "owner-1", getEmbeddedFirestore: () => isolated.firestore,
  isolateEmbeddedAccount: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: vi.fn().mockResolvedValue(undefined) }));
// 구독자·구독 보기는 구독 기능이 켜진 배포에서만 열린다 — 이 테스트에서는 켠다.
// 친구 쓰기 분석이 임베드 전용 analytics 로 가는지 본다(일반 웹 큐에 쌓이지 않음).
vi.mock("../services/analytics", async importOriginal => ({
  ...await importOriginal<object>(), track: vi.fn(), trackEmbedded: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../config/activitySubscriptions", () => ({ ACTIVITY_SUBSCRIPTIONS_ENABLED: true, activitySubscriptionsBackendReady: () => true }));

/** 지금 주소(탭·쿼리)를 화면에 남겨 탭 전환이 임베드 URL 에 남는지 본다. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function mount(path: string) {
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const send = vi.fn();
  const bridge: EmbeddedBridge = { send, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, dispose: vi.fn() };
  const emit = (type: HostBridgeEnvelope["type"], payload: unknown) => act(async () => {
    for (const listener of listeners) listener({ version: 1, type, payload });
  });
  // 실제 진입(AppRoot)과 같게 테마 공급자만 위에 둔다 — 임베드는 일반 웹 인증·토스트 공급자를 쓰지 않는다.
  render(<MemoryRouter initialEntries={[path]}><ThemeProvider hostControlled><OriderThemeProvider><Routes>
    <Route path="/:lang/embed/athlete/:userId/*" element={<><EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" /><LocationProbe /></>} />
  </Routes></OriderThemeProvider></ThemeProvider></MemoryRouter>);
  return { send, emit };
}

const session = { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } };
const leftEmbed = (send: ReturnType<typeof vi.fn>) => send.mock.calls.filter(([type]) => type === "navigation.openNative" || type === "navigation.openExternal");
const location = () => screen.getByTestId("location").textContent;
const tabRow = () => screen.getByTestId("P0-3");
const tab = (name: string) => within(tabRow()).getByRole("link", { name });

async function signIn(path: string) {
  const mounted = mount(path);
  await waitFor(() => expect(mounted.send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  await mounted.emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 });
  await waitFor(() => expect(mounted.send).toHaveBeenCalledWith("auth.state", { uid: "owner-1" }, undefined));
  await mounted.emit("host.sessionAccepted", session);
  return mounted;
}

beforeEach(() => {
  isolated.auth.currentUser = { uid: "owner-1", isAnonymous: false, getIdToken: async () => "approved-test-user" };
  simulateLogin({ uid: "owner-1" });
  setDocData("users/owner-1", { ...createMockProfile(), nickname: "owner" });
  setDocData("users_public/owner-1", { ...createMockProfile(), id: "owner-1", nickname: "owner" });
  setCollectionDocs("friends/owner-1/users", [{ id: "friend-1", nickname: "친구 하나", profileImage: null, friendCode: "F1" }]);
  setCollectionDocs("subscribers/owner-1/users", [{ id: "sub-1" }]);
  setCallableResult("getPublicUserProfiles", { data: { profiles: [{ id: "sub-1", nickname: "구독자 하나", photoURL: null }] } });
  setCallableResult("getPublicSegmentMetadata", { data: { items: [], cursor: null, hasMore: false } });
  setCollectionDocs("users/owner-1/bikeProfiles", [{ id: "road", name: "로드", updatedAt: 200 }]);
});
afterEach(() => vi.unstubAllGlobals());

it("switches my profile tabs in place under the header with only the isolated Firebase app", async () => {
  const docCalls = vi.mocked(doc).mock.calls.length, collectionCalls = vi.mocked(collection).mock.calls.length;
  const { send } = await signIn("/ko/embed/athlete/owner-1");
  const header = await screen.findByTestId("P0-0", {}, { timeout: 8000 });
  expect(within(header).getByRole("heading", { level: 1, name: "owner" })).toBeInTheDocument();

  // 탭 줄은 프로필 머리 바로 아래 — 「최근 활동」 위 중간이 아니다. 첫 화면은 「프로필」 탭이 밑줄(활성)이다.
  const row = tabRow();
  expect(row).toHaveClass("athlete-own-tabs");
  expect(header.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.compareDocumentPosition(screen.getByTestId("P0-2")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByTestId("P0-3")).toHaveLength(1);
  expect(tab("프로필")).toHaveAttribute("aria-current", "page");
  expect(tab("프로필").getAttribute("style")).toContain("var(--lime)");
  expect(tab("운동일지")).not.toHaveAttribute("aria-current");
  // 프로필 안 하위 앵커(개요·활동·활동 사진·주요 성과)는 「프로필」 탭 내용에 남는다.
  expect(within(screen.getByTestId("P0-2")).getByRole("tab", { name: "개요" })).toBeInTheDocument();

  // 탭마다 아래 내용만 바뀌고 머리·탭 줄은 같은 요소로 남는다. 앱 화면·바깥 브라우저로 넘기지 않는다.
  const steps: [string, string, string][] = [
    ["운동일지", "P1-H", "/ko/embed/athlete/owner-1/activities"],
    ["연간 기록", "P2-4-1", "/ko/embed/athlete/owner-1/records"],
    ["친구", "P3-0", "/ko/embed/athlete/owner-1/friends"],
    ["장비", "P4-1", "/ko/embed/athlete/owner-1/gear"],
  ];
  for (const [name, testId, path] of steps) {
    fireEvent.click(tab(name));
    expect(await screen.findByTestId(testId, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(location()).toBe(path);
    expect(tab(name)).toHaveAttribute("aria-current", "page");
    expect(tab("프로필")).not.toHaveAttribute("aria-current");
    expect(screen.getByTestId("P0-0")).toBe(header);
    expect(tabRow()).toBe(row);
    // 프로필 내용은 상태째 숨긴다.
    expect(screen.getByTestId("P0-2").closest("[hidden]")).not.toBeNull();
  }
  fireEvent.click(tab("프로필"));
  await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1"));
  expect(screen.getByTestId("P0-2").closest("[hidden]")).toBeNull();
  expect(screen.queryByTestId("P4-1")).toBeNull();
  expect(tab("프로필")).toHaveAttribute("aria-current", "page");
  expect(screen.getByTestId("P0-0")).toBe(header);
  expect(leftEmbed(send)).toEqual([]);
  expect(send.mock.calls.some(([type]) => type === "surface.error")).toBe(false);

  // 모든 읽기·쓰기 인스턴스는 임베드 전용이다.
  expect(auth).toBeUndefined(); expect(firestore).toBeUndefined(); expect(functions).toBeUndefined();
  expect(initFirebase).not.toHaveBeenCalled();
  const reads = [...vi.mocked(doc).mock.calls.slice(docCalls), ...vi.mocked(collection).mock.calls.slice(collectionCalls)];
  expect(reads.map(([, ...segments]) => segments.join("/"))).toEqual(expect.arrayContaining(["friends/owner-1/users", "users/owner-1/bikeProfiles", "activities"]));
  for (const [instance, ...segments] of reads) expect(instance, segments.join("/")).toBe(isolated.firestore);
  for (const [instance, name] of vi.mocked(httpsCallable).mock.calls) expect(instance, String(name)).toBe(isolated.functions);
  // 화면 오류도 없었다(오류 기록 callable 이 불리지 않았다).
  expect(mockCallableInvocations.filter(call => call.name === "logClientError")).toEqual([]);
}, 60000);

it("opens the tab in-profile links point to, keeping their query", async () => {
  const { send } = await signIn("/ko/embed/athlete/owner-1");
  await screen.findByTestId("P0-0", {}, { timeout: 8000 });

  // 「친구」 카드의 「전체보기」 → 친구 탭.
  fireEvent.click(within(await screen.findByTestId("P0-4")).getByRole("link", { name: "전체보기" }));
  expect(await screen.findByTestId("P3-0", {}, { timeout: 8000 })).toBeInTheDocument();
  expect(location()).toBe("/ko/embed/athlete/owner-1/friends");
  expect(tab("친구")).toHaveAttribute("aria-current", "page");

  // 프로필로 돌아와 「최근 활동」 위 「전체보기」 → 운동일지 탭.
  fireEvent.click(tab("프로필"));
  const recent = await screen.findByTestId("P0-2-1");
  fireEvent.click(within(recent).getByRole("link", { name: /전체보기/ }));
  expect(await screen.findByTestId("P1-H", {}, { timeout: 8000 })).toBeInTheDocument();
  expect(location()).toBe("/ko/embed/athlete/owner-1/activities");
  expect(tab("운동일지")).toHaveAttribute("aria-current", "page");
  expectRecordsOnlyLog();

  // 활동이 없을 때의 「아직 활동 내역이 없어요」(`?import=1`) → 운동일지 탭에서 가져오기 창이 열린다.
  fireEvent.click(tab("프로필"));
  await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1"));
  const empty = await screen.findByRole("link", { name: /아직 활동/ }, { timeout: 8000 });
  expect(empty.getAttribute("href")).toBe("/ko/embed/athlete/owner-1/activities?import=1");
  fireEvent.click(empty);
  // 운동일지가 `import=1` 을 읽어 활동 업로드 창을 연다.
  expect(await screen.findByTestId("P1-3", {}, { timeout: 8000 })).toHaveAttribute("role", "dialog");
  expectRecordsOnlyLog();
  expect(location()).toMatch(/^\/ko\/embed\/athlete\/owner-1\/activities(?:\?|$)/);
  expect(tab("운동일지")).toHaveAttribute("aria-current", "page");
  expect(leftEmbed(send)).toEqual([]);
}, 60000);

it("opens a training log search result through native navigation exactly once", async () => {
  setCollectionDocs("activities", [{
    id: "training-search-ride", userId: "owner-1", type: "Ride", description: "오전 순환 운동",
    startTime: Date.parse("2026-11-02T09:00:00+09:00"), deletedAt: null,
    summary: { distance: 5000, ridingTimeMillis: 900000 },
  }]);
  const { send } = await signIn("/ko/embed/athlete/owner-1/activities?date=2026-11-02");
  const field = await screen.findByTestId("P1-1-2", {}, { timeout: 8000 });
  fireEvent.change(field, { target: { value: "순환" } });
  const result = await within(screen.getByTestId("P1-4")).findByRole("link", { name: /오전 순환 운동/ });
  fireEvent.click(result);
  expect(leftEmbed(send)).toEqual([["navigation.openNative", { path: "/ko/activity/training-search-ride" }, undefined]]);
}, 30000);

/** 운동일지 탭은 제목 「기록」과 코치 「계획 · 기록」 하위 탭 없이 활동 기록만 보인다 — 「계획」(앱 계획 화면)으로 가는 길이 없다. */
function expectRecordsOnlyLog() {
  const panel = screen.getByTestId("P0-3-panel");
  expect(within(panel).queryByRole("heading", { level: 1 })).toBeNull();
  expect(within(panel).queryByRole("link", { name: /^계획/ })).toBeNull();
  expect(within(panel).queryByRole("tab", { name: /^계획/ })).toBeNull();
  expect(within(panel).queryByText(/활성 계획/)).toBeNull();
  // 종목 필터는 남는다.
  expect(within(screen.getByTestId("P1-H")).getByText("전체")).toBeInTheDocument();
}

it("restores the tab and its query from the embed URL on reload", async () => {
  const { send } = await signIn("/ko/embed/athlete/owner-1/activities?sport=bike&date=2026-11-02&day=2026-11-02&detail=record-day");
  expect(await screen.findByTestId("P1-H", {}, { timeout: 8000 })).toBeInTheDocument();
  expect(tab("운동일지")).toHaveAttribute("aria-current", "page");
  expectRecordsOnlyLog();
  // 기록일 상세(`detail=record-day`)를 운동일지가 그대로 읽는다.
  expect((await screen.findAllByText(/2026-11-02/, {}, { timeout: 8000 })).length).toBeGreaterThan(0);
  expect(location()).toContain("detail=record-day");
  expect(leftEmbed(send)).toEqual([]);
}, 30000);

it("opens the friends tab with the subscriber view from the URL", async () => {
  const { send } = await signIn("/ko/embed/athlete/owner-1/friends?view=subscribers");
  expect(await screen.findByTestId("P3-0", {}, { timeout: 8000 })).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "구독자" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByText("구독자 하나", {}, { timeout: 8000 })).toBeInTheDocument();
  // 친구 화면 안의 보기 전환도 임베드 URL 에 남는다.
  fireEvent.click(screen.getByRole("tab", { name: "구독 중" }));
  await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1/friends?view=subscriptions"));
  expect(tab("친구")).toHaveAttribute("aria-current", "page");
  expect(leftEmbed(send)).toEqual([]);
}, 30000);

it.each(["approved", "revoked"])("only submits a friend addition and tracks it while %s", async approval => {
  vi.mocked(trackEmbedded).mockClear();
  const fetchMock = vi.fn(async (_url: string, _request: RequestInit) => Response.json({ result: { success: true, friendId: "new-friend", friendNickname: "새 친구" } }));
  vi.stubGlobal("fetch", fetchMock);
  const { send, emit } = await signIn("/ko/embed/athlete/owner-1/friends");
  const page = await screen.findByTestId("P3-0", {}, { timeout: 8000 });
  // 탭 줄이 이미 「친구」라 큰 제목은 숨긴다.
  expect(within(page).queryByRole("heading", { level: 1 })).toBeNull();
  let finishToken: ((token: string) => void) | undefined;
  if (approval === "revoked") {
    isolated.auth.currentUser!.getIdToken = () => new Promise(resolve => { finishToken = resolve; });
  }
  fireEvent.change(within(page).getByTestId("P3-3-1"), { target: { value: "ORD1234" } });
  fireEvent.click(within(page).getByRole("button", { name: "추가" }));
  const additions = () => fetchMock.mock.calls.filter(([url]) => url.endsWith("/addFriendByCode"));
  if (approval === "revoked") {
    await waitFor(() => expect(finishToken).toBeDefined());
    await emit("host.sessionRejected", { reason: "expired" });
    await act(async () => finishToken!("old-test-user"));
    expect(additions()).toHaveLength(0);
    expect(trackEmbedded).not.toHaveBeenCalled();
    return;
  }
  await waitFor(() => expect(additions()).toHaveLength(1));
  const [url, request] = additions()[0]!;
  expect(url).toContain("embedded-project");
  expect(request.headers).toEqual(expect.objectContaining({ Authorization: "Bearer approved-test-user", "X-Firebase-AppCheck": "embedded-token" }));
  expect(JSON.parse(String(request.body))).toEqual({ data: { friendCode: "ORD1234" } });
  await waitFor(() => expect(trackEmbedded).toHaveBeenCalledWith(isolated.functions.app, "friend_add_by_code", expect.objectContaining({ via: "manual" })));
  // 분석 이벤트에 내 uid 가 든 경로를 남기지 않는다.
  expect(JSON.stringify(vi.mocked(trackEmbedded).mock.calls)).not.toContain("owner-1");
  expect(vi.mocked(track).mock.calls.some(([name]) => String(name).startsWith("friend_"))).toBe(false);
  expect(auth).toBeUndefined(); expect(firestore).toBeUndefined(); expect(functions).toBeUndefined();
  expect(leftEmbed(send)).toEqual([]);
}, 30000);

it("lets only the tab row move the document on a tab switch, even after the 운동일지 sport query changed", async () => {
  // 문서 스크롤을 흉내 낸다 — 탭 줄 위 표식의 아래 끝(탭 줄 제자리)은 문서 300px.
  const STICK_AT = 300;
  let y = 0;
  const scrollTo = vi.fn((_x: number, next: number) => { y = Math.max(0, next); });
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(window, "scrollTo").mockImplementation(scrollTo as unknown as typeof window.scrollTo);
  const rect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (!this.classList.contains("athlete-own-tabs__marker")) return rect.call(this);
    return { top: STICK_AT - 12 - y, bottom: STICK_AT - y, left: 0, right: 0, width: 0, height: 12, x: 0, y: STICK_AT - 12 - y, toJSON: () => ({}) } as DOMRect;
  });
  const scrollWindow = (next: number) => act(() => { y = next; window.dispatchEvent(new Event("scroll")); });
  const frame = () => act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
  try {
    await signIn("/ko/embed/athlete/owner-1");
    await screen.findByTestId("P0-0", {}, { timeout: 8000 });
    // 프로필을 머리 아래까지 내려 읽다가 운동일지로.
    scrollWindow(1500);
    fireEvent.click(tab("운동일지"));
    await screen.findByTestId("P1-H", {}, { timeout: 8000 });
    await frame();
    expect(y).toBe(STICK_AT);
    // 운동일지에서 종목(?sport)을 바꾸고 아래로 읽는다.
    fireEvent.click(within(screen.getByTestId("P1-H")).getByRole("button", { name: /사이클/ }));
    await waitFor(() => expect(location()).toContain("sport=bike"));
    await frame();
    scrollWindow(900);
    // 다른 탭으로 — 종목 쿼리는 운동일지 것이라 남지 않고, 최종 위치는 탭 줄 제자리다(표면 스크롤 보존이 덮어쓰지 않는다).
    fireEvent.click(tab("연간 기록"));
    await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1/records"));
    await frame(); await frame();
    expect(y).toBe(STICK_AT);
    expect(scrollTo).not.toHaveBeenCalledWith(0, 1500);
    // 붙은 채 「프로필」로 돌아오면 프로필에서 보던 위치로 돌아간다.
    scrollWindow(700);
    fireEvent.click(tab("프로필"));
    await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1"));
    await frame();
    expect(y).toBe(1500);
  } finally {
    vi.restoreAllMocks();
  }
}, 60000);

it("keeps the tab row sticky at the top of the app viewport", () => {
  const embeddedCss = readFileSync("src/embedded/embedded.css", "utf8");
  expect(embeddedCss).toMatch(/\.athlete-own-tabs\s*\{[^}]*position:\s*sticky;[^}]*top:\s*var\(--orider-host-safe-top/);
});

it("does not render owner tabs before the auth handoff or for a signed-out viewer", async () => {
  simulateLogout();
  isolated.auth.currentUser = null;
  const { send, emit } = mount("/ko/embed/athlete/owner-1/friends?view=subscribers");
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  expect(screen.queryByTestId("P0-3")).toBeNull();
  expect(screen.queryByTestId("P3-0")).toBeNull();
  await emit("host.authorize", { contractVersion: 1 });
  await emit("host.sessionAccepted", session);
  await waitFor(() => expect(location()).toBe("/ko/embed/athlete/owner-1"), { timeout: 8000 });
  await screen.findByTestId("embedded-athlete-profile");
  expect(screen.queryByTestId("P0-3")).toBeNull();
  expect(screen.queryByTestId("P3-0")).toBeNull();
  expect(screen.queryByTestId("P1-H")).toBeNull();
  expect(screen.queryByText("친구 하나")).toBeNull();
}, 30000);

it("does not render owner tabs on another rider's profile embed", async () => {
  setDocData("users_public/rider-2", { ...createMockProfile(), id: "rider-2", nickname: "rider two", profilePublic: true });
  await signIn("/ko/embed/athlete/rider-2/activities?import=1");
  await waitFor(() => expect(location()).toBe("/ko/embed/athlete/rider-2"), { timeout: 8000 });
  await screen.findByTestId("embedded-athlete-profile");
  expect(screen.queryByTestId("P0-3")).toBeNull();
  expect(screen.queryByTestId("P1-H")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByText("친구 하나")).toBeNull();
}, 30000);
