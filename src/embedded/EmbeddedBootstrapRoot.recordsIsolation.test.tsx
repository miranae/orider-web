import type { ReactNode } from "react";
import { collection } from "firebase/firestore";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { auth, firestore, functions, initFirebase } from "../services/firebase";
import { setDocData, simulateLogin } from "../__tests__/mocks/firebase";
import { createMockProfile } from "../__tests__/fixtures/mockData";
import type { EmbeddedBridge, HostBridgeEnvelope } from "./bridge";
import EmbeddedBootstrapRoot from "./EmbeddedBootstrapRoot";

const isolated = vi.hoisted(() => ({
  auth: { currentUser: { uid: "owner-1", isAnonymous: false } as { uid: string; isAnonymous: boolean } | null, authStateReady: vi.fn().mockResolvedValue(undefined) },
  firestore: { instance: "embedded-only" }, functions: { app: { name: "embedded-only", options: { projectId: "embedded-project" } } },
  ordinaryInit: vi.fn(),
}));
// 일반 Firebase 앱을 없애 임베드 주입 누락(싱글턴 사용)이 그대로 드러나게 한다(#2041).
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
// 프로필 첫 화면만 가볍게 바꾼다 — 기록 화면(YearRecapPage)과 탭 줄은 실제 구현이다.
// 내 프로필이면 실제 AthletePage 처럼 탭 줄(ownTabs.nav)과 프로필이 아닌 탭의 내용(ownTabs.content)을 그린다(#2076).
vi.mock("../pages/AthletePage", () => ({ default: ({ meUserId, ownTabs }: { meUserId?: string; ownTabs?: { active: string; nav: ReactNode; content: ReactNode } }) => (
  <div data-testid="athlete-page" data-me={meUserId ?? ""} data-tab={ownTabs?.active ?? ""}>{ownTabs?.nav}{ownTabs?.active !== "profile" && ownTabs?.content}</div>
) }));
vi.mock("../pages/TrainingLogPage", () => ({ default: () => <div data-testid="training-log-page" /> }));
vi.mock("../pages/FriendsPage", () => ({ default: () => <div data-testid="friends-page" /> }));
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: vi.fn().mockResolvedValue(undefined) }));

it("renders the real year recap inside my profile embed with only the isolated Firebase app", async () => {
  simulateLogin({ uid: "owner-1" });
  setDocData("users/owner-1", { ...createMockProfile(), nickname: "owner" });
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const send = vi.fn();
  const bridge: EmbeddedBridge = { send, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, dispose: vi.fn() };
  const emit = (type: HostBridgeEnvelope["type"], payload: unknown) => act(async () => {
    for (const listener of listeners) listener({ version: 1, type, payload });
  });
  const collectionCalls = vi.mocked(collection).mock.calls.length;
  render(<MemoryRouter initialEntries={["/ko/embed/athlete/owner-1/records"]}><Routes>
    <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
  </Routes></MemoryRouter>);
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  // 인증 인계 전에는 기록을 그리지 않는다.
  expect(screen.queryByTestId("P2-4-1")).toBeNull();
  await emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 });
  await waitFor(() => expect(send).toHaveBeenCalledWith("auth.state", { uid: "owner-1" }, undefined));
  await emit("host.sessionAccepted", { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } });
  expect(await screen.findByTestId("P2-4-1", {}, { timeout: 5000 })).toBeInTheDocument();
  await waitFor(() => expect(vi.mocked(collection).mock.calls.slice(collectionCalls).some(([, path]) => path === "activities")).toBe(true));
  const reads = vi.mocked(collection).mock.calls.slice(collectionCalls);
  for (const [instance, ...segments] of reads) expect(instance, segments.join("/")).toBe(isolated.firestore);
  expect(auth).toBeUndefined(); expect(firestore).toBeUndefined(); expect(functions).toBeUndefined();
  expect(initFirebase).not.toHaveBeenCalled();
  expect(screen.getByTestId("embedded-athlete-profile")).toBeInTheDocument();
  expect(send.mock.calls.some(([type]) => type === "surface.error")).toBe(false);

  // 실제 탭 줄로 임베드 안에서 오간다 — 운동일지도 앱 화면으로 넘기지 않고 제자리 탭으로 연다(#2076).
  expect(screen.getByRole("link", { name: "연간 기록" })).toHaveAttribute("aria-current", "page");
  fireEvent.click(screen.getByRole("link", { name: "운동일지" }));
  expect(await screen.findByTestId("training-log-page")).toBeInTheDocument();
  expect(screen.queryByTestId("P2-4-1")).toBeNull();
  fireEvent.click(screen.getByRole("link", { name: "프로필" }));
  expect((await screen.findByTestId("athlete-page")).getAttribute("data-me")).toBe("owner-1");
  await waitFor(() => expect(screen.getByTestId("athlete-page").getAttribute("data-tab")).toBe("profile"));
  expect(screen.queryByTestId("P2-4-1")).toBeNull();
  expect(send.mock.calls.some(([type]) => type === "navigation.openNative" || type === "navigation.openExternal")).toBe(false);
}, 15000);
