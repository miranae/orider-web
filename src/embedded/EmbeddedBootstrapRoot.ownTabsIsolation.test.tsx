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

const isolated = vi.hoisted(() => ({
  auth: { currentUser: { uid: "owner-1", isAnonymous: false } as { uid: string; isAnonymous: boolean } | null, authStateReady: vi.fn().mockResolvedValue(undefined) },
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
  isolated.auth.currentUser = { uid: "owner-1", isAnonymous: false };
  simulateLogin({ uid: "owner-1" });
  setDocData("users/owner-1", { ...createMockProfile(), nickname: "owner" });
  setDocData("users_public/owner-1", { ...createMockProfile(), id: "owner-1", nickname: "owner" });
  setCollectionDocs("friends/owner-1/users", [{ id: "friend-1", nickname: "친구 하나", profileImage: null, friendCode: "F1" }]);
  setCollectionDocs("subscribers/owner-1/users", [{ id: "sub-1" }]);
  setCallableResult("getPublicUserProfiles", { data: { profiles: [{ id: "sub-1", nickname: "구독자 하나", photoURL: null }] } });
  setCallableResult("getPublicSegmentMetadata", { data: { items: [], cursor: null, hasMore: false } });
  setCollectionDocs("users/owner-1/bikeProfiles", [{ id: "road", name: "로드", updatedAt: 200 }]);
});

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
