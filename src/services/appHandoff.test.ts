import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockAuth = vi.hoisted(() => ({
  currentUser: null as { uid: string } | null,
  authStateReady: vi.fn<() => Promise<void>>(),
}));

vi.mock("./firebase", () => ({ auth: mockAuth, functions: {}, ensureAppCheckReady: vi.fn() }));
vi.mock("./errorLogger", () => ({ debugLog: vi.fn(), logClientError: vi.fn() }));
vi.mock("./handoffRedeem", () => ({ redeemHandoffCode: vi.fn() }));
vi.mock("firebase/auth", () => ({ signInWithCustomToken: vi.fn(), signOut: vi.fn() }));


import { clearMeetingInvite, readMeetingInvite, stashMeetingInvite } from "../features/group/meetingInviteEntry";
import { signInWithCustomToken, signOut } from "firebase/auth";
import { redeemHandoffCode } from "./handoffRedeem";
import { debugLog } from "./errorLogger";
import { ensureAppCheckReady, functions } from "./firebase";
import {
  consumeAppHandoffCode,
  didHandoffFail,
  extractHandoffCode,
  HANDOFF_PARAM,
  stashHandoffCode,
} from "./appHandoff";

const VALID = "A".repeat(43);

function setPageUrl(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  mockAuth.currentUser = null;
  mockAuth.authStateReady.mockReset().mockResolvedValue();
  vi.mocked(ensureAppCheckReady).mockReset().mockResolvedValue();
  vi.mocked(signOut).mockReset().mockResolvedValue();
  vi.mocked(signInWithCustomToken).mockReset();
  vi.mocked(redeemHandoffCode).mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  didHandoffFail(); // 플래그 리셋
  clearMeetingInvite("club");
  setPageUrl("/");
});

describe("extractHandoffCode", () => {
  it("valid 코드를 반환하고 URL 에서 handoff 파라미터만 제거한다", () => {
    const replace = vi.fn();
    const code = extractHandoffCode(
      `https://orider.co.kr/ko/board?${HANDOFF_PARAM}=${VALID}&tab=all`,
      replace,
    );
    expect(code).toBe(VALID);
    expect(replace).toHaveBeenCalledWith("https://orider.co.kr/ko/board?tab=all");
  });

  it("fragment 코드를 우선하고 query·fragment 의 handoff 키만 모두 제거한다", () => {
    const replace = vi.fn();
    const fragmentCode = "B".repeat(43);
    const code = extractHandoffCode(
      `https://orider.co.kr/ko/board?handoff=${VALID}&tab=all` +
        `#section&handoff=${fragmentCode}&impersonateToken=tok-123`,
      replace,
    );

    expect(code).toBe(fragmentCode);
    expect(replace).toHaveBeenCalledWith(
      "https://orider.co.kr/ko/board?tab=all#section&impersonateToken=tok-123",
    );
  });

  it("fragment 의 위임 토큰과 다른 파라미터를 보존한다", () => {
    const replace = vi.fn();
    const code = extractHandoffCode(
      `https://orider.co.kr/ko/#impersonateToken=tok-123&handoff=${VALID}&view=summary`,
      replace,
    );

    expect(code).toBe(VALID);
    expect(replace).toHaveBeenCalledWith(
      "https://orider.co.kr/ko/#impersonateToken=tok-123&view=summary",
    );
  });

  it("코드가 없으면 null, URL 도 건드리지 않는다", () => {
    const replace = vi.fn();
    expect(extractHandoffCode("https://orider.co.kr/ko/board#training", replace)).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  });

  it("형식이 틀린 코드는 null 을 반환하되 파라미터는 제거한다", () => {
    const replace = vi.fn();
    expect(
      extractHandoffCode(`https://orider.co.kr/?${HANDOFF_PARAM}=short`, replace),
    ).toBeNull();
    expect(replace).toHaveBeenCalledWith("https://orider.co.kr/");
  });
});

describe("stash → consume", () => {
  it("keeps the compact invite and redeems the login code when both arrive in the fragment", async () => {
    setPageUrl(`/ko/m/club/event?mode=preview#invite=ABCD2345&section&handoff=${VALID}`);
    vi.mocked(redeemHandoffCode).mockResolvedValue("custom-token");

    stashMeetingInvite();
    expect(readMeetingInvite("club", "event")).toBe("ABCD-2345");
    expect(window.location.search).toBe("?mode=preview");
    expect(window.location.hash).toBe(`#section&handoff=${VALID}`);

    stashHandoffCode();
    await consumeAppHandoffCode();
    expect(window.location.hash).toBe("#section");
    expect(redeemHandoffCode).toHaveBeenCalledWith(functions, VALID);
    expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, "custom-token");
  });

  it("stash 는 URL 에서 코드를 동기 제거하고, consume 이 redeem→signIn 한다", async () => {
    setPageUrl(`/ko/board?${HANDOFF_PARAM}=${VALID}`);
    const redeem = vi.fn().mockResolvedValue({ data: { token: "custom-token" } });
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);

    stashHandoffCode();
    expect(window.location.search).toBe(""); // 코드가 즉시 URL 에서 사라짐

    await consumeAppHandoffCode();
    expect(mockAuth.authStateReady).toHaveBeenCalled();
    expect(ensureAppCheckReady).toHaveBeenCalled();
    expect(redeemHandoffCode).toHaveBeenCalledWith(functions, VALID);
    expect(redeem).toHaveBeenCalledWith({ code: VALID });
    expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, "custom-token");
    expect(didHandoffFail()).toBe(false);
  });

  it("고정 도메인을 호출할 때 주입된 임베드 Functions와 Auth를 유지한다", async () => {
    setPageUrl(`/#${HANDOFF_PARAM}=${VALID}`);
    const embeddedAuth = {
      currentUser: { uid: "previous-embedded-user" },
      authStateReady: vi.fn().mockResolvedValue(undefined),
    };
    const embeddedFunctions = { app: { name: "embedded" } };
    const embeddedAppCheck = vi.fn().mockResolvedValue(undefined);
    const redeem = vi.fn().mockResolvedValue({ data: { token: "embedded-token" } });
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);

    stashHandoffCode();
    await consumeAppHandoffCode({
      auth: embeddedAuth as never,
      functions: embeddedFunctions as never,
      ensureAppCheckReady: embeddedAppCheck,
    });

    expect(redeemHandoffCode).toHaveBeenCalledWith(
      embeddedFunctions,
      VALID,
    );
    expect(embeddedAppCheck).toHaveBeenCalled();
    expect(ensureAppCheckReady).not.toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledWith(embeddedAuth);
    expect(signInWithCustomToken).toHaveBeenCalledWith(embeddedAuth, "embedded-token");
    expect(didHandoffFail()).toBe(false);
  });

  it("App Check 획득 실패해도 redeem 을 진행한다(fail-open)", async () => {
    // 앱 WebView 는 reCAPTCHA Enterprise attestation 이 403 으로 거부되고 24시간
    // throttle 이 걸린다. 여기서 막으면 코드가 정상 발급돼도 임베드가 완성되지 않는다 (#2102).
    setPageUrl(`/#${HANDOFF_PARAM}=${VALID}`);
    vi.mocked(ensureAppCheckReady).mockRejectedValue(new Error("appCheck/initial-throttle"));
    const redeem = vi.fn().mockResolvedValue({ data: { token: "custom-token" } });
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);

    stashHandoffCode();
    await consumeAppHandoffCode();

    expect(redeem).toHaveBeenCalledWith({ code: VALID });
    expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, "custom-token");
    expect(didHandoffFail()).toBe(false);
  });

  it("지연 복원된 기존 세션을 로그아웃한 뒤 redeem 실패를 비로그인으로 계속한다", async () => {
    setPageUrl(`/#${HANDOFF_PARAM}=${VALID}`);
    let finishHydration!: () => void;
    mockAuth.authStateReady.mockImplementation(() => new Promise<void>((resolve) => {
      finishHydration = () => {
        mockAuth.currentUser = { uid: "existing-user" };
        resolve();
      };
    }));
    const redeem = vi.fn().mockRejectedValue(new Error("expired"));
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);

    stashHandoffCode();
    const consume = consumeAppHandoffCode();
    await vi.waitFor(() => expect(mockAuth.authStateReady).toHaveBeenCalled());
    expect(redeem).not.toHaveBeenCalled();

    finishHydration();
    await expect(consume).resolves.toBeUndefined();
    expect(signOut).toHaveBeenCalledWith(mockAuth);
    expect(redeem).toHaveBeenCalledWith({ code: VALID });
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(didHandoffFail()).toBe(true);
  });

  it("기존 세션 로그아웃 실패는 reject 하여 redeem 과 마운트 연속 실행을 막는다", async () => {
    setPageUrl(`/#${HANDOFF_PARAM}=${VALID}`);
    mockAuth.currentUser = { uid: "existing-user" };
    const signOutError = new Error("auth/network-request-failed");
    vi.mocked(signOut).mockRejectedValue(signOutError);
    const redeem = vi.fn();
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);
    const mount = vi.fn();

    stashHandoffCode();
    await expect(consumeAppHandoffCode().then(mount)).rejects.toBe(signOutError);
    expect(redeem).not.toHaveBeenCalled();
    expect(ensureAppCheckReady).not.toHaveBeenCalled();
    expect(mount).not.toHaveBeenCalled();
    expect(didHandoffFail()).toBe(false);
  });

  it("redeem 실패는 삼키고 didHandoffFail 플래그만 세운다 (마운트 진행 보장)", async () => {
    setPageUrl(`/?${HANDOFF_PARAM}=${VALID}`);
    vi.mocked(redeemHandoffCode).mockRejectedValue(new Error("expired"));

    stashHandoffCode();
    await expect(consumeAppHandoffCode()).resolves.toBeUndefined();
    expect(signInWithCustomToken).not.toHaveBeenCalled();
    expect(didHandoffFail()).toBe(true);
    expect(didHandoffFail()).toBe(false); // 1회 읽으면 리셋
  });

  it("5초를 넘는 App Check 준비도 완료되면 인계를 계속한다", async () => {
    vi.useFakeTimers();
    setPageUrl(`/?${HANDOFF_PARAM}=${VALID}`);
    let resolveAppCheck!: () => void;
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise<void>((resolve) => { resolveAppCheck = resolve; }));
    const redeem = vi.fn().mockResolvedValue({ data: { token: "custom-token" } });
    vi.mocked(redeemHandoffCode).mockImplementation(async (_source, code) => (await redeem({ code })).data.token);

    stashHandoffCode();
    const consume = consumeAppHandoffCode();
    await vi.advanceTimersByTimeAsync(5_001);
    resolveAppCheck();
    await consume;

    expect(redeem).toHaveBeenCalledWith({ code: VALID });
    expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, "custom-token");
    expect(didHandoffFail()).toBe(false);
  });

  it("App Check가 멈춰도 코드 교환과 로그인을 즉시 완료한다", async () => {
    vi.useFakeTimers();
    setPageUrl(`/?${HANDOFF_PARAM}=${VALID}`);
    vi.mocked(ensureAppCheckReady).mockReturnValue(new Promise(() => {})); // 영원히 pending
    vi.mocked(redeemHandoffCode).mockResolvedValue("custom-token");

    stashHandoffCode();
    const consume = consumeAppHandoffCode();
    await vi.advanceTimersByTimeAsync(0);
    await expect(consume).resolves.toBeUndefined();
    expect(signInWithCustomToken).toHaveBeenCalledWith(mockAuth, "custom-token");
    expect(didHandoffFail()).toBe(false);
    expect(JSON.stringify(vi.mocked(debugLog).mock.calls)).not.toContain(VALID);
    expect(JSON.stringify(vi.mocked(debugLog).mock.calls)).not.toContain("custom-token");
  });

  it("코드가 없으면 아무것도 하지 않는다", async () => {
    stashHandoffCode();
    await consumeAppHandoffCode();
    expect(ensureAppCheckReady).not.toHaveBeenCalled();
    expect(didHandoffFail()).toBe(false);
  });
});
