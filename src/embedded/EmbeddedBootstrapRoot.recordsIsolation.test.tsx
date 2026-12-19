import type { ReactNode } from "react";
import { collection, getDocs } from "firebase/firestore";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { auth, firestore, functions, initFirebase } from "../services/firebase";
import { setCollectionDocs, setDocData, simulateLogin } from "../__tests__/mocks/firebase";
import { createMockActivity, createMockProfile } from "../__tests__/fixtures/mockData";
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

// jsdom has no image decoder or canvas encoder. Keep the actual dialog and its preview lifecycle.
vi.mock("../features/activity/share/activityShareCard", async original => ({
  ...await original<object>(), loadShareCardImage: async () => null,
}));
vi.mock("../components/recap/recapBackgrounds", async original => ({
  ...await original<object>(), loadRecapBackground: async () => null,
}));
vi.mock("../components/recap/recapShareCanvas", async original => ({
  ...await original<object>(), loadRecapShareFonts: async () => undefined,
  drawRecapShareCard: vi.fn(), canvasToPngBlob: async () => new Blob(["synthetic"], { type: "image/png" }),
}));

it.each([false, true])("renders the real year recap using the isolated Firebase app (with activities=%s)", async (withActivities) => {
  if (withActivities) {
    const startTime = new Date(2026, 6, 2, 12).getTime();
    setCollectionDocs("activities", [{ ...createMockActivity({ userId: "owner-1", startTime, endTime: startTime + 3600_000 }), deletedAt: null }]);
    const firestoreRead = vi.mocked(getDocs).getMockImplementation()!;
    vi.mocked(getDocs).mockImplementationOnce(failActivityRead);
    async function failActivityRead(request: Parameters<typeof getDocs>[0]) {
      if ((request as unknown as { path: string }).path === "activities") {
        throw Object.assign(new Error("synthetic read failure"), { code: "unavailable" });
      }
      vi.mocked(getDocs).mockImplementationOnce(failActivityRead);
      return firestoreRead(request);
    }
  }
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
  if (withActivities) {
    fireEvent.click(await screen.findByRole("button", { name: "다시 시도" }));
    const share = await screen.findByRole("button", { name: "공유 카드 만들기" });
    // jsdom does not supply Blob URL methods.
    const blobUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic-preview");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      fireEvent.click(share);
      expect(await screen.findByRole("img", { name: /2026.*공유 카드 미리보기/ })).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    } finally {
      blobUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  } else {
    expect(await screen.findByTestId("P2.emptyYear")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  }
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
