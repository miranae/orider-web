import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VoiceRoomPage from "./VoiceRoomPage";

const auth = vi.hoisted(() => ({
  user: { uid: "u1", isAnonymous: false, getIdToken: async () => "id-token" },
  loading: false,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => auth }));
const services = vi.hoisted(() => ({
  auth: { app: { options: { projectId: "miranae-orider-g1" } } },
  getAppCheckToken: async () => "app-check-token",
  firestore: {},
}));
const courses = vi.hoisted(() => ({ getDoc: vi.fn() }));
vi.mock("firebase/firestore", async importOriginal => ({
  ...await importOriginal<typeof import("firebase/firestore")>(),
  doc: (_db: unknown, _path: string, id: string) => id,
  getDoc: courses.getDoc,
}));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => services }));
vi.mock("../services/runtimeConfig", async importOriginal => ({
  ...await importOriginal<typeof import("../services/runtimeConfig")>(), isEmulatorRuntime: () => false,
}));

const show = (query = "") => render(<MemoryRouter initialEntries={[`/ko/voice-room${query}`]}><VoiceRoomPage /></MemoryRouter>);
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
const respond = (body: unknown, overview: object = { voiceStatus: "ok", courses: [] }) =>
  vi.fn(async (url: string) => reply(url.endsWith("/overview") ? overview : body));
const joinUrl = "https://discord.com/channels/1/2";
const room = (overrides: object) => ({
  voiceStatus: "ok", linked: true, riderCount: 0, voiceCount: 0, channel: null, self: { inVoice: false, muted: false, deafened: false },
  riders: [], otherVoiceCount: 0, joinUrl, ...overrides,
});
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const setVisibility = (value: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
};

describe("VoiceRoomPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    services.auth.app.options.projectId = "miranae-orider-g1";
  });
  afterEach(() => {
    setVisibility("visible");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("보이는 동안에만 5초마다 ID 토큰으로 조회한다", async () => {
    const fetcher = respond(room({
      channel: { name: "남산" },
      self: { inVoice: true, muted: true, deafened: false },
      riders: [
        { name: "라이더A", self: true, voice: { joinedAt: Date.now() - 3 * 60_000, muted: true, deafened: false } },
        { name: "라이더B", self: false, voice: null },
      ],
      riderCount: 2, voiceCount: 1, otherVoiceCount: 2,
    }));
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    expect(fetcher).toHaveBeenCalledWith("https://world.orider.co.kr/course-riders",
      expect.objectContaining({ headers: { Authorization: "Bearer id-token", "X-Firebase-AppCheck": "app-check-token" } }));
    expect(screen.getByRole("heading", { name: "남산" })).toBeInTheDocument();
    expect(screen.getByText("라이더 2명 · 음성 1명")).toBeInTheDocument();
    expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
    expect(screen.getByText("음성 참여 · 3분")).toBeInTheDocument();
    expect(screen.getByText("음성 미참여")).toBeInTheDocument();
    expect(screen.getByText("목록에 없는 음성 참여 2명")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "마이크 꺼짐" })).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Discord 열기" })).toHaveAttribute("href", joinUrl);

    await advance(5_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    setVisibility("hidden");
    await advance(30_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    setVisibility("visible");
    await advance(0);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("음성에 없으면 참여 버튼을 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({ riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] })));
    show();
    await advance(0);
    expect(screen.getByRole("link", { name: "Discord에서 음성 참여" })).toHaveAttribute("href", joinUrl);
  });

  it("달리는 방이 없으면 읽을 수 있는 코스만 현황으로 보이고, 누르면 그 방으로 갔다가 돌아온다", async () => {
    courses.getDoc.mockImplementation(async (id: string) => {
      if (id === "secret") throw Object.assign(new Error("denied"), { code: "permission-denied" });
      return { data: () => ({ name: id === "namsan" ? "남산" : "북악", deletedAt: null }) };
    });
    const item = (courseId: string, voiceCount: number | null) =>
      ({ courseId, geometry: `g-${courseId}`, length: 1200, loop: false, riderCount: 3, voiceCount });
    const fetcher = respond(room({ joinUrl: null }), { voiceStatus: "ok", courses: [item("namsan", 1), item("secret", 0), item("bugak", null)] });
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    expect(screen.getByRole("heading", { name: "전체 코스 현황" })).toBeInTheDocument();
    expect(screen.getAllByRole("link").map(link => link.textContent)).toEqual(["남산지금 3명 · 음성 1명›", "북악지금 3명›"]);
    await advance(5_000);
    expect(courses.getDoc).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByRole("link", { name: /남산/ }));
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://world.orider.co.kr/course-riders?course=namsan&geometry=g-namsan&length=1200&loop=false", expect.anything());
    fireEvent.click(screen.getByRole("link", { name: /전체 코스 현황/ }));
    await advance(0);
    expect(screen.getByRole("link", { name: /북악/ })).toBeInTheDocument();
  });

  it("타는 코스가 없으면 빈 안내를 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({})));
    show();
    await advance(0);
    expect(screen.getByText("지금 타는 사람이 있는 코스가 없습니다")).toBeInTheDocument();
    expect(screen.getByText(/위치를 공개하면/)).toBeInTheDocument();
  });

  it("Discord 미연동이면 라이더 이름과 계정 설정 링크만 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({ voiceStatus: "unlinked", linked: false, voiceCount: null, riderCount: 1, joinUrl: null, riders: [{ name: "라이더B", self: false, voice: null }] })));
    show();
    await advance(0);
    expect(screen.getByRole("link", { name: "Discord 연결하러 가기" }).getAttribute("href")).toContain("/settings/account");
    expect(screen.getByText("라이더B")).toBeInTheDocument();
    expect(screen.queryByText("음성 미참여")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Discord에서/ })).not.toBeInTheDocument();
  });

  it("코스를 받으면 주행 전 라이더 수와 목록, 참여 버튼을 보인다", async () => {
    const fetcher = respond(room({ riderCount: 1, voiceCount: 1, riders: [{ name: "라이더B", self: false, voice: { joinedAt: null, muted: false, deafened: false } }] }));
    vi.stubGlobal("fetch", fetcher);
    show("?course=namsan_1");
    await advance(0);
    expect(fetcher).toHaveBeenCalledWith("https://world.orider.co.kr/course-riders?course=namsan_1", expect.anything());
    expect(screen.getByText("지금 타는 사람 1명 · 음성 1명")).toBeInTheDocument();
    expect(screen.getByText("라이더B")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Discord에서 음성 참여" })).toBeInTheDocument();
  });

  it("경로 정보 셋이 모두 있을 때만 함께 보낸다", async () => {
    const fetcher = respond(room({}));
    vi.stubGlobal("fetch", fetcher);
    const first = show("?course=namsan_1&geometry=abc&length=1200&loop=false&utm=x");
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith(
      "https://world.orider.co.kr/course-riders?course=namsan_1&geometry=abc&length=1200&loop=false", expect.anything());
    first.unmount();
    show("?course=namsan_1&geometry=abc");
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith("https://world.orider.co.kr/course-riders?course=namsan_1", expect.anything());
  });

  it("음성 상태를 알 수 없으면 연동 안내 없이 목록만 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({
      voiceStatus: "unavailable", voiceCount: null, riderCount: 1, joinUrl: null,
      riders: [{ name: "라이더B", self: false, voice: null }],
    })));
    show();
    await advance(0);
    expect(screen.getByText("라이더 1명")).toBeInTheDocument();
    expect(screen.getByText("라이더B")).toBeInTheDocument();
    expect(screen.queryByText(/음성/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("코스에 아무도 없으면 빈 안내를 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({})));
    show("?course=namsan_1");
    await advance(0);
    expect(screen.getByText("지금 이 코스를 타는 사람이 없습니다")).toBeInTheDocument();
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

  it("월드 서버가 없는 프로젝트면 사용 불가를 보이고 조회하지 않는다", () => {
    services.auth.app.options.projectId = "orider-dev";
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    show();
    expect(screen.getByText("지금은 코스 라이더를 볼 수 없습니다.")).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
