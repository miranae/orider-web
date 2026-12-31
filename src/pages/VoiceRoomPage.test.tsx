import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VoiceRoomPage from "./VoiceRoomPage";

const auth = vi.hoisted(() => ({
  user: { uid: "u1", isAnonymous: false, getIdToken: async () => "id-token" },
  loading: false,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => auth }));

const show = () => render(<MemoryRouter initialEntries={["/ko/voice-room"]}><VoiceRoomPage /></MemoryRouter>);
const respond = (body: unknown) => vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const setVisibility = (value: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
};

describe("VoiceRoomPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("VITE_VOICE_API_URL", "https://voice.example");
  });
  afterEach(() => {
    setVisibility("visible");
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("보이는 동안에만 5초마다 ID 토큰으로 조회한다", async () => {
    const fetcher = respond({
      linked: true,
      channel: { name: "남산" },
      members: [
        { name: "라이더A", joinedAt: Date.now() - 3 * 60_000, muted: true, deafened: false, self: true },
        { name: "라이더B", joinedAt: null, muted: false, deafened: false, self: false },
      ],
    });
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    expect(fetcher).toHaveBeenCalledWith("https://voice.example/v1/room",
      expect.objectContaining({ headers: { Authorization: "Bearer id-token" } }));
    expect(screen.getByText("라이더A")).toBeInTheDocument();
    expect(screen.getByText(/남산/)).toBeInTheDocument();
    expect(screen.getByText("3분째")).toBeInTheDocument();

    await advance(5_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    setVisibility("hidden");
    await advance(30_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    setVisibility("visible");
    await advance(0);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("Discord 미연동이면 계정 설정 링크를 보인다", async () => {
    vi.stubGlobal("fetch", respond({ linked: false, channel: null, members: [] }));
    show();
    await advance(0);
    expect(screen.getByRole("link", { name: "Discord 연결하러 가기" }).getAttribute("href")).toContain("/settings/account");
  });

  it("조회에 실패하면 안내하고 다시 시도한다", async () => {
    const fetcher = vi.fn(async () => ({ ok: false, status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    await advance(5_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("API 주소가 없으면 사용 불가를 보이고 조회하지 않는다", () => {
    vi.stubEnv("VITE_VOICE_API_URL", "");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    show();
    expect(screen.getByText("지금은 음성방을 사용할 수 없습니다.")).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
