import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RetainedPageContext } from "../contexts/RetainedPageContext";
import { resetRuntimeConfigForTests } from "../services/runtimeConfig";
import VoiceRoomPage from "./VoiceRoomPage";

const auth = vi.hoisted(() => ({
  user: { uid: "u1", isAnonymous: false, getIdToken: async () => "id-token" },
  loading: false,
}));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => auth }));
const services = vi.hoisted(() => ({
  auth: { app: { options: { projectId: "miranae-orider-g1" } }, currentUser: { uid: "u1" } },
  getAppCheckToken: async () => "app-check-token",
}));
/** 호스트가 세션을 바꾸면 임베드는 새 services 객체를 준다. */
const session = vi.hoisted(() => ({ services: null as null | object }));
const logged = vi.hoisted(() => vi.fn());
const spectate = vi.hoisted(() => vi.fn());
vi.mock("../features/voice-room/CourseSpectateMap", () => ({
  default: (props: { courseId: string }) => { spectate(props); return <div data-testid="course-map">{props.courseId}</div>; },
}));
vi.mock("../services/errorLogger", () => ({ logClientError: logged }));
const catalog = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../features/club-preparation/indoorCourseCatalog", async importOriginal => ({
  ...await importOriginal<typeof import("../features/club-preparation/indoorCourseCatalog")>(),
  loadIndoorCatalog: catalog.load,
}));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => session.services ?? services }));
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
const refresh = async () => {
  fireEvent.click(screen.getByRole("button", { name: "새로고침" }));
  await advance(0);
};
const setVisibility = (value: DocumentVisibilityState) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
};

describe("VoiceRoomPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    services.auth.app.options.projectId = "miranae-orider-g1";
    session.services = null;
    logged.mockReset();
    spectate.mockReset();
    catalog.load.mockReset().mockResolvedValue({ courses: [], unlisted: new Set(), reachable: true });
  });
  afterEach(() => {
    resetRuntimeConfigForTests();
    setVisibility("visible");
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("들어올 때, 다시 보일 때, 새로고침할 때만 ID 토큰으로 조회한다", async () => {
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

    await advance(60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    expect(fetcher).toHaveBeenCalledTimes(1);
    setVisibility("visible");
    await advance(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await refresh();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("음성에 없으면 참여 버튼을 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({ riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] })));
    show();
    await advance(0);
    expect(screen.getByRole("link", { name: "Discord에서 음성 참여" })).toHaveAttribute("href", joinUrl);
  });

  const official = (id: string, name: string) => ({
    id: `builtin_${id}`, contentId: id, name, names: { ko: name, en: name },
    descriptions: { ko: `${name} 설명`, en: name }, headlines: { ko: `${name} 한 줄`, en: name },
    ...(id === "namsan" ? { coverUrl: "https://example.test/namsan.webp" } : {}),
  });
  const item = (courseId: string, riderCount: number, voiceCount: number | null, geometry = "g") =>
    ({ courseId, geometry, length: 1200, loop: false, riderCount, voiceCount });
  const rows = () => screen.getAllByRole("link").map(link => link.textContent);

  it("공식 코스를 인원 순으로 10개까지 보이고, 라이딩 필터와 코스 방 이동을 지원한다", async () => {
    const filler = Array.from({ length: 9 }, (_, index) => official(`c${index}`, `코스${index}`));
    catalog.load.mockResolvedValue({
      courses: [official("hangang", "한강"), official("namsan", "남산"), official("bukak", "북악"), ...filler],
      unlisted: new Set(), reachable: true,
    });
    const fetcher = respond(room({ joinUrl: null }), { voiceStatus: "ok", courses: [
      item("builtin_namsan", 2, 1), item("builtin_namsan", 1, 0, "h"), item("builtin_bukak", 4, 2), item("builtin_bukak", 1, null, "h"),
      item("user-course", 9, 0),
    ] });
    vi.stubGlobal("fetch", fetcher);
    const view = show();
    await advance(0);
    expect(screen.getByRole("heading", { name: "코스 현황" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "전체" })).toHaveAttribute("aria-selected", "true");
    expect(rows()).toHaveLength(10);
    expect(rows().slice(0, 3)).toEqual([
      "북악북악 한 줄지금 5명›", "남산남산 한 줄지금 3명 · 음성 1명›", "한강한강 한 줄지금 0명 · 음성 0명›",
    ]);
    expect(view.container.querySelector("img")).toHaveAttribute("src", "https://example.test/namsan.webp");

    fireEvent.click(screen.getByRole("tab", { name: "라이딩" }));
    expect(rows()).toHaveLength(2);

    fireEvent.click(screen.getByRole("link", { name: /남산/ }));
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith("https://world.orider.co.kr/course-riders?course=builtin_namsan", expect.anything());
    fireEvent.click(screen.getByRole("link", { name: /코스 현황/ }));
    await advance(0);
    expect(screen.getByRole("tab", { name: "라이딩" })).toHaveAttribute("aria-selected", "true");
  });

  it("다시 조회에 실패하면 이전 현황과 음성 수를 남기지 않는다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("hangang", "한강")], unlisted: new Set(), reachable: true });
    let down = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => down ? { ok: false, status: 503 }
      : reply(url.endsWith("/overview") ? { voiceStatus: "ok", courses: [] } : room({ joinUrl: null }))));
    show();
    await advance(0);
    expect(screen.getByText("지금 0명 · 음성 0명")).toBeInTheDocument();
    down = true;
    await refresh();
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    expect(screen.queryByText(/지금 0명/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("코스 목록을 못 읽었으면 새로고침에서 다시 읽고, 읽은 뒤에는 다시 읽지 않는다", async () => {
    const listed = (name: string, reachable: boolean) =>
      ({ courses: [official(name === "한강" ? "hangang" : "namsan", name)], unlisted: new Set(), reachable });
    catalog.load.mockResolvedValueOnce(listed("한강", false)).mockResolvedValue(listed("남산", true));
    vi.stubGlobal("fetch", respond(room({ joinUrl: null })));
    show();
    await advance(0);
    await advance(60_000);
    expect(screen.getByRole("link", { name: /한강/ })).toBeInTheDocument();
    expect(catalog.load).toHaveBeenCalledTimes(1);
    await refresh();
    expect(screen.getByRole("link", { name: /남산/ })).toBeInTheDocument();
    await refresh();
    expect(catalog.load).toHaveBeenCalledTimes(2);
  });

  it("라이딩 필터에 타는 코스가 없으면 빈 안내를 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({})));
    show();
    await advance(0);
    fireEvent.click(screen.getByRole("tab", { name: "라이딩" }));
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

  it("지도를 그리지 못해도 라이더 목록과 참여 버튼은 남는다", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    spectate.mockImplementation(() => { throw new Error("chunk"); });
    vi.stubGlobal("fetch", respond(room({ riderCount: 1, voiceCount: 0, riders: [{ name: "라이더B", self: false, voice: null }] })));
    show("?course=builtin_namsan");
    await advance(0);
    expect(spectate).toHaveBeenCalled();
    expect(screen.getByText("라이더B")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Discord에서 음성 참여" })).toBeInTheDocument();
    consoleError.mockRestore();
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

  const riderA = { riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] };

  it("조회에 실패하면 스스로 다시 시도하지 않고, 새로고침으로 다시 받는다", async () => {
    let down = true;
    const fetcher = vi.fn(async () => down ? { ok: false, status: 503 } : reply(room(riderA)));
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    await advance(60_000);
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    down = false;
    await refresh();
    expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
    expect(screen.queryByText(/가져오지 못했습니다/)).not.toBeInTheDocument();
  });

  it("응답이 없으면 요청을 끊고 실패로 안내한다", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    show();
    await advance(0);
    expect(screen.getByRole("button", { name: "새로고침" })).toBeDisabled();
    await advance(10_000);
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();
    expect(logged).toHaveBeenCalledWith("voiceRoom.poll", expect.any(Error), { route: "room", step: "timeout", status: undefined },
      services, services.auth.currentUser);
  });

  it("토큰 발급이 끝나지 않아도 제한 시간 뒤 새로고침할 수 있다", async () => {
    const getIdToken = auth.user.getIdToken;
    auth.user.getIdToken = () => new Promise<string>(() => {});
    const fetcher = respond(room(riderA));
    vi.stubGlobal("fetch", fetcher);
    try {
      show();
      await advance(10_000);
      expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      auth.user.getIdToken = getIdToken;
    }
    await refresh();
    expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
  });

  it("이어지는 실패는 단계와 상태를 한 번만 남기고, 성공 뒤 다시 실패하면 또 남긴다", async () => {
    let status = 503;
    vi.stubGlobal("fetch", vi.fn(async () => status === 200 ? reply(room(riderA)) : { ok: false, status }));
    show();
    await advance(0);
    await refresh();
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0]).toEqual(["voiceRoom.poll", expect.any(Error), { route: "room", step: "http", status: 503 }, services, services.auth.currentUser]);
    status = 200;
    await refresh();
    status = 500;
    await refresh();
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it("세션이 바뀌면 이어지던 실패도 다시 남긴다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 503 })));
    const tree = () => <MemoryRouter initialEntries={["/ko/voice-room"]}><VoiceRoomPage /></MemoryRouter>;
    const view = render(tree());
    await advance(0);
    await refresh();
    expect(logged).toHaveBeenCalledTimes(1);
    session.services = { ...services };
    view.rerender(tree());
    await advance(0);
    expect(logged).toHaveBeenCalledTimes(2);
  });

  it.each([401, 403, 503])("다시 조회가 %i 이면 받아 둔 라이더와 Discord 링크를 버린다", async failure => {
    let status = 200;
    vi.stubGlobal("fetch", vi.fn(async () => status === 200 ? reply(room(riderA)) : { ok: false, status }));
    show();
    await advance(0);
    expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
    status = failure;
    await refresh();
    expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
  });

  it("현황 조회가 권한 거절이면 방금 받은 방의 Discord 링크도 보이지 않는다", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/overview") ? { ok: false, status: 403 } : reply(room({}))));
    show();
    await advance(0);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
  });

  it("방이 비었다는 응답 뒤 현황 조회가 실패해도 이전 방을 되살리지 않는다", async () => {
    let riding = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/overview") ? { ok: false, status: 503 }
      : reply(room(riding ? riderA : {}))));
    show();
    await advance(0);
    riding = false;
    await refresh();
    expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    expect(screen.getByText("라이더 0명 · 음성 0명")).toBeInTheDocument();
    expect(logged).toHaveBeenCalledWith("voiceRoom.poll", expect.any(Error), { route: "overview", step: "http", status: 503 }, services, services.auth.currentUser);
  });

  it("다른 탭으로 가 가려진 화면은 조회하지 않고, 다시 보이면 한 번 조회한다", async () => {
    const fetcher = respond(room(riderA));
    vi.stubGlobal("fetch", fetcher);
    const tree = (visible: boolean) => <MemoryRouter initialEntries={["/ko/voice-room"]}>
      <RetainedPageContext.Provider value={visible}><VoiceRoomPage /></RetainedPageContext.Provider>
    </MemoryRouter>;
    const view = render(tree(true));
    await advance(0);
    view.rerender(tree(false));
    await advance(60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
    view.rerender(tree(true));
    await advance(0);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  describe("임베드 세션", () => {
    const riding = () => respond(room({ riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] }));
    const embedded = (approved: () => boolean, overrides: object = {}) =>
      ({ ...services, scope: "embedded", isSessionApproved: approved, ...overrides });

    it("토큰을 받는 동안 승인이 거둬지면 요청하지 않는다", async () => {
      let approved = true;
      session.services = embedded(() => approved, {
        getAppCheckToken: async () => { approved = false; return "app-check-token"; },
      });
      const fetcher = riding();
      vi.stubGlobal("fetch", fetcher);
      show();
      await advance(0);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("응답을 받는 동안 계정이 바뀌면 화면에 싣지 않는다", async () => {
      const auth = { ...services.auth, currentUser: { uid: "u1" } };
      session.services = embedded(() => true, { auth });
      const fetcher = riding();
      vi.stubGlobal("fetch", vi.fn(async (url: string) => { auth.currentUser = { uid: "u2" }; return fetcher(url); }));
      show();
      await advance(0);
      expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
      expect(logged).not.toHaveBeenCalled();
    });

    it("세션이 새로 열리면 이전 세션의 라이더를 보이지 않는다", async () => {
      session.services = embedded(() => true);
      vi.stubGlobal("fetch", riding());
      const tree = () => <MemoryRouter initialEntries={["/ko/voice-room"]}><VoiceRoomPage /></MemoryRouter>;
      const view = render(tree());
      await advance(0);
      expect(screen.getByText("라이더A (나)")).toBeInTheDocument();
      vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
      session.services = embedded(() => true);
      view.rerender(tree());
      expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
    });
  });

  const showLive = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/:lang/explore/courses/live" element={<VoiceRoomPage />} />
    <Route path="/:lang/explore/courses/live/:courseId" element={<VoiceRoomPage />} />
  </Routes></MemoryRouter>);

  it("실시간 탭에서는 코스 주소로 이동하고 지도를 함께 보인다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("namsan", "남산")], unlisted: new Set(), reachable: true });
    const fetcher = respond(room({ joinUrl: null }), { voiceStatus: "ok", courses: [item("builtin_namsan", 1, 0)] });
    vi.stubGlobal("fetch", fetcher);
    showLive("/ko/explore/courses/live");
    await advance(0);
    expect(screen.queryByTestId("course-map")).not.toBeInTheDocument();
    const row = screen.getByRole("link", { name: /남산/ });
    expect(row).toHaveAttribute("href", "/ko/explore/courses/live/builtin_namsan");
    fireEvent.click(row);
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith("https://world.orider.co.kr/course-riders?course=builtin_namsan", expect.anything());
    expect(screen.getByTestId("course-map")).toHaveTextContent("builtin_namsan");
    expect(screen.getByRole("link", { name: /지금 달리는 코스/ })).toHaveAttribute("href", "/ko/explore/courses/live");
  });

  it("실시간 탭에서는 달리는 방이 있어도 전체 현황을 보인다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("namsan", "남산")], unlisted: new Set(), reachable: true });
    const fetcher = respond(room({ riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }], }),
      { voiceStatus: "ok", courses: [item("builtin_namsan", 3, 0)] });
    vi.stubGlobal("fetch", fetcher);
    showLive("/ko/explore/courses/live");
    await advance(0);
    expect(fetcher).toHaveBeenCalledWith("https://world.orider.co.kr/course-riders/overview", expect.anything());
    expect(screen.getByRole("heading", { name: "지금 달리는 코스" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /남산/ })).toHaveTextContent("지금 3명");
    expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Discord/ })).not.toBeInTheDocument();
  });

  it("실시간 탭에서 현황을 못 받으면 본인 방 대신 오류를 보인다", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("/overview") ? { ok: false, status: 503 }
      : reply(room({ channel: { name: "남산" }, riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] }))));
    showLive("/ko/explore/courses/live");
    await advance(0);
    expect(screen.getByText(/가져오지 못했습니다/)).toBeInTheDocument();
    expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "남산" })).not.toBeInTheDocument();
    expect(screen.queryByText(/라이더 1명/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Discord/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "새로고침" })).toBeInTheDocument();
  });

  it("실시간 탭은 타는 사람이 있는 코스만 먼저 보이고 전체로 바꿀 수 있다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("namsan", "남산"), official("bukak", "북악")], unlisted: new Set(), reachable: true });
    vi.stubGlobal("fetch", respond(room({}), { voiceStatus: "ok", courses: [item("builtin_namsan", 2, 0)] }));
    showLive("/ko/explore/courses/live");
    await advance(0);
    expect(screen.getByRole("tab", { name: "라이딩" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("link", { name: /남산/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /북악/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "전체" }));
    expect(screen.getByRole("link", { name: /북악/ })).toBeInTheDocument();
  });

  it("앱 탐색의 실시간 탭은 코스를 드나들어도 그 탭에 머문다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("namsan", "남산")], unlisted: new Set(), reachable: true });
    vi.stubGlobal("fetch", respond(room({ joinUrl: null }), { voiceStatus: "ok", courses: [item("builtin_namsan", 1, 0)] }));
    render(<MemoryRouter initialEntries={["/ko/embed/explore?hubPage=live"]}><VoiceRoomPage inAppExplore /></MemoryRouter>);
    await advance(0);
    const row = screen.getByRole("link", { name: /남산/ });
    expect(row).toHaveAttribute("href", "/ko/embed/explore?hubPage=live&course=builtin_namsan");
    fireEvent.click(row);
    await advance(0);
    expect(screen.getByTestId("course-map")).toHaveTextContent("builtin_namsan");
    // 실내 순위는 앱 임베드가 없어 링크를 두지 않는다.
    expect(screen.queryByRole("link", { name: /순위/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /지금 달리는 코스/ })).toHaveAttribute("href", "/ko/embed/explore?hubPage=live");
  });

  it("주행 중에도 코스 상세에서 코스 현황으로 돌아가면 전체 목록을 보인다", async () => {
    catalog.load.mockResolvedValue({ courses: [official("namsan", "남산")], unlisted: new Set(), reachable: true });
    const fetcher = respond(room({ riderCount: 1, riders: [{ name: "라이더A", self: true, voice: null }] }),
      { voiceStatus: "ok", courses: [item("builtin_namsan", 3, 0)] });
    vi.stubGlobal("fetch", fetcher);
    show("?course=builtin_namsan");
    await advance(0);
    fireEvent.click(screen.getByRole("link", { name: /코스 현황/ }));
    await advance(0);
    expect(fetcher).toHaveBeenLastCalledWith("https://world.orider.co.kr/course-riders/overview", expect.anything());
    expect(screen.getByRole("heading", { name: "코스 현황" })).toBeInTheDocument();
    expect(screen.queryByText("라이더A (나)")).not.toBeInTheDocument();
  });

  it("운영 프로젝트를 쓰는 스테이지는 운영 월드에 묻지 않는다", async () => {
    resetRuntimeConfigForTests({ appEnvironment: "stage" });
    const fetcher = respond(room({}));
    vi.stubGlobal("fetch", fetcher);
    show();
    await advance(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("임베드와 같은 course 쿼리에서도 방 정보와 함께 지도를 보인다", async () => {
    vi.stubGlobal("fetch", respond(room({})));
    const geometry = "a".repeat(64);
    show(`?course=builtin_namsan&geometry=${geometry}&length=1200&loop=true`);
    await advance(0);
    expect(spectate).toHaveBeenLastCalledWith(expect.objectContaining({ courseId: "builtin_namsan", geometry, length: 1200, loop: true }));
    await refresh();
    expect(spectate).toHaveBeenLastCalledWith(expect.objectContaining({ attempt: 1 }));
  });

  it("공식 실내 코스가 아니면 지도를 붙이지 않는다", async () => {
    vi.stubGlobal("fetch", respond(room({})));
    show("?course=namsan_1");
    await advance(0);
    expect(spectate).not.toHaveBeenCalled();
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
