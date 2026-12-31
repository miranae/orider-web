import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { EmbeddedBridge, HostBridgeEnvelope } from "./bridge";
import EmbeddedBootstrapRoot from "./EmbeddedBootstrapRoot";

vi.mock("@tanstack/react-query", () => ({
  QueryClient: class { clear() {} },
  QueryClientProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./embeddedFirebase", () => {
  const auth = { currentUser: { uid: "owner-1" }, authStateReady: async () => {} };
  return {
    initEmbeddedFirebase: () => ({ app: {}, auth, firestore: {}, functions: {} }),
    ensureEmbeddedAppCheckReady: async () => {},
    getEmbeddedAppCheckToken: async () => "embedded-app-check",
    embeddedAccountReady: () => true,
    embeddedAuthPersistsSession: () => false,
    embeddedFirestoreOwnerUid: () => null,
    getEmbeddedFirestore: () => ({}),
    isolateEmbeddedAccount: async () => ({}),
  };
});
vi.mock("../services/appHandoff", () => ({ consumeAppHandoffCode: async () => {} }));
vi.mock("../pages/VoiceRoomPage", async () => {
  const { LocalizedLink } = await import("../components/LocalizedLink");
  const { Link, useSearchParams } = await import("react-router-dom");
  return {
    default: function Page() {
      const [params] = useSearchParams();
      return <>
      <Link to={{ search: "?course=namsan" }}>room</Link>
      <span>course:{params.get("course")}</span>
      <a href="https://discord.com/channels/1/2" target="_blank" rel="noreferrer">join</a>
      <LocalizedLink to="/settings/account">connect</LocalizedLink>
    </>;
    },
  };
});

describe("음성방 임베드 링크", () => {
  it("Discord 참여와 계정 연결을 웹뷰 이동 없이 호스트에 보낸다", async () => {
    const listeners = new Set<(message: HostBridgeEnvelope) => void>();
    const send = vi.fn();
    const bridge: EmbeddedBridge = {
      send,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      dispose: vi.fn(),
    };
    const emit = (type: HostBridgeEnvelope["type"], payload: unknown) =>
      listeners.forEach(listener => listener({ version: 1, type, payload }));
    render(<MemoryRouter initialEntries={["/ko/embed/voice-room"]}><Routes>
      <Route path="/:lang/embed/voice-room" element={<EmbeddedBootstrapRoot bridgeFactory={() => bridge} surfaceKind="voice-room" />} />
    </Routes></MemoryRouter>);
    await act(async () => emit("host.authorize", { expectedUid: "owner-1", contractVersion: 1 }));
    await act(async () => emit("host.sessionAccepted", { theme: { mode: "dark" }, locale: "ko", safeInsets: { top: 0, bottom: 0 } }));

    fireEvent.click(await screen.findByRole("link", { name: "room" }));
    expect(await screen.findByText("course:namsan")).toBeInTheDocument();
    expect(send).not.toHaveBeenCalledWith("navigation.openNative", expect.anything(), undefined);
    expect(send).not.toHaveBeenCalledWith("navigation.openExternal", expect.anything(), undefined);

    // fireEvent 는 기본 동작이 막히면 false 를 돌려준다.
    expect(fireEvent.click(await screen.findByRole("link", { name: "join" }))).toBe(false);
    expect(send).toHaveBeenCalledWith("navigation.openExternal", { url: "https://discord.com/channels/1/2" }, undefined);
    expect(fireEvent.click(screen.getByRole("link", { name: "connect" }))).toBe(false);
    expect(send).toHaveBeenCalledWith("navigation.openNative", { path: "/ko/settings/account" }, undefined);
  });
});
