import { collection, doc } from "firebase/firestore";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { auth, firestore, functions, initFirebase } from "../services/firebase";
import { setCollectionDocs, setDocData, simulateLogin, simulateLogout } from "../__tests__/mocks/firebase";
import { createMockProfile } from "../__tests__/fixtures/mockData";
import type { EmbeddedBridge, HostBridgeEnvelope } from "./bridge";
import EmbeddedBootstrapRoot from "./EmbeddedBootstrapRoot";

const isolated = vi.hoisted(() => ({
  auth: { currentUser: { uid: "owner-1", isAnonymous: false } as { uid: string; isAnonymous: boolean } | null, authStateReady: vi.fn().mockResolvedValue(undefined) },
  firestore: { instance: "embedded-only" }, functions: { app: { name: "embedded-only", options: { projectId: "embedded-project" } } },
  ordinaryInit: vi.fn(),
}));
// 일반 Firebase 앱을 없애 임베드 주입 누락(싱글턴 사용)이 그대로 드러나게 한다(#2066).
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
// 프로필 첫 화면만 가볍게 바꾼다 — 장비 화면(PaneEquipment)과 탭 줄은 실제 구현이다.
vi.mock("../pages/AthletePage", () => ({ default: ({ meUserId }: { meUserId?: string }) => <div data-testid="athlete-page" data-me={meUserId ?? ""} /> }));
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: vi.fn().mockResolvedValue(undefined) }));

function mount(path: string) {
  const listeners = new Set<(message: HostBridgeEnvelope) => void>();
  const send = vi.fn();
  const bridge: EmbeddedBridge = { send, subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, dispose: vi.fn() };
  const emit = (type: HostBridgeEnvelope["type"], payload: unknown) => act(async () => {
    for (const listener of listeners) listener({ version: 1, type, payload });
  });
  render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/:lang/embed/athlete/:userId/*" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="athlete-profile" />} />
  </Routes></MemoryRouter>);
  return { send, emit };
}

const session = { theme: { mode: "light" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } };

beforeEach(() => {
  isolated.auth.currentUser = { uid: "owner-1", isAnonymous: false };
});

it("renders the real gear page inside my profile embed with only the isolated Firebase app", async () => {
  simulateLogin({ uid: "owner-1" });
  setDocData("users/owner-1", { ...createMockProfile(), nickname: "owner" });
  setCollectionDocs("users/owner-1/bikeProfiles", [{ id: "road", name: "로드", updatedAt: 100 }]);
  const { send, emit } = mount("/ko/embed/athlete/owner-1/gear");
  const collectionCalls = vi.mocked(collection).mock.calls.length;
  const docCalls = vi.mocked(doc).mock.calls.length;
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  // 인증 인계 전에는 장비를 그리지 않는다.
  expect(screen.queryByTestId("P4-1")).toBeNull();
  expect(screen.queryByRole("link", { name: "장비" })).toBeNull();
  await emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 });
  await waitFor(() => expect(send).toHaveBeenCalledWith("auth.state", { uid: "owner-1" }, undefined));
  await emit("host.sessionAccepted", session);
  const card = await screen.findByTestId("P4-1", {}, { timeout: 5000 });
  expect(within(card).getByText("로드")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 1, name: "장비" })).toBeInTheDocument();
  expect(card.closest(".gear-page")).not.toBeNull();

  // 자전거 목록·장비 키트·러닝화 읽기가 모두 임베드 전용 Firestore 로 간다.
  await waitFor(() => {
    const paths = vi.mocked(collection).mock.calls.slice(collectionCalls).map(([, ...segments]) => segments.join("/"));
    expect(paths).toEqual(expect.arrayContaining(["users/owner-1/bikeProfiles", "users/owner-1/gear", "activities"]));
  });
  for (const [instance, ...segments] of vi.mocked(collection).mock.calls.slice(collectionCalls)) expect(instance, segments.join("/")).toBe(isolated.firestore);
  const docReads = vi.mocked(doc).mock.calls.slice(docCalls).filter(([, ...segments]) => segments[0] === "users" && segments[1] === "owner-1");
  expect(docReads.some(([, ...segments]) => segments.join("/") === "users/owner-1/bikeProfileMeta/state")).toBe(true);
  for (const [instance, ...segments] of docReads) expect(instance, segments.join("/")).toBe(isolated.firestore);
  expect(auth).toBeUndefined(); expect(firestore).toBeUndefined(); expect(functions).toBeUndefined();
  expect(initFirebase).not.toHaveBeenCalled();
  expect(screen.getByTestId("embedded-athlete-profile")).toBeInTheDocument();
  expect(send.mock.calls.some(([type]) => type === "surface.error")).toBe(false);

  // 앱에는 WebView 뒤로 가기가 없다 — 실제 탭 줄(「장비」 활성)로 임베드 안에서 오가고, 운동일지만 앱 화면으로 넘긴다.
  expect(screen.getByRole("link", { name: "장비" })).toHaveAttribute("aria-current", "page");
  fireEvent.click(screen.getByRole("link", { name: "운동일지" }));
  expect(send).toHaveBeenCalledWith("navigation.openNative", { path: "/ko/athlete/me/activities" }, undefined);
  fireEvent.click(screen.getByRole("link", { name: "프로필" }));
  expect((await screen.findByTestId("athlete-page")).getAttribute("data-me")).toBe("owner-1");
  expect(screen.queryByTestId("P4-1")).toBeNull();
  expect(send.mock.calls.filter(([type]) => type === "navigation.openNative")).toHaveLength(1);
  expect(send.mock.calls.some(([type]) => type === "navigation.openExternal")).toBe(false);
}, 15000);

it("does not render gear for a signed-out viewer", async () => {
  simulateLogout();
  isolated.auth.currentUser = null;
  const { send, emit } = mount("/ko/embed/athlete/owner-1/gear");
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  expect(screen.queryByTestId("P4-1")).toBeNull();
  await emit("host.authorize", { contractVersion: 1 });
  await emit("host.sessionAccepted", session);
  expect((await screen.findByTestId("athlete-page", {}, { timeout: 5000 })).getAttribute("data-me")).toBe("");
  expect(screen.queryByTestId("P4-1")).toBeNull();
  expect(screen.queryByTestId("P4.guest")).toBeNull();
  expect(screen.queryByRole("link", { name: "장비" })).toBeNull();
}, 15000);

it("does not render gear on another rider's profile embed", async () => {
  simulateLogin({ uid: "owner-1" });
  setCollectionDocs("users/owner-1/bikeProfiles", [{ id: "road", name: "로드", updatedAt: 100 }]);
  const { send, emit } = mount("/ko/embed/athlete/rider-2/gear");
  await waitFor(() => expect(send.mock.calls.some(([type]) => type === "bootstrap.ready")).toBe(true));
  await emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 });
  await emit("host.sessionAccepted", session);
  expect((await screen.findByTestId("athlete-page", {}, { timeout: 5000 })).getAttribute("data-me")).toBe("");
  expect(screen.queryByTestId("P4-1")).toBeNull();
  expect(screen.queryByRole("link", { name: "장비" })).toBeNull();
}, 15000);
