const mocks = vi.hoisted(() => ({ ready: vi.fn(), callable: vi.fn(), invoke: vi.fn() }));
vi.mock("./firebase", () => ({ functions: {}, ensureAppCheckReady: mocks.ready }));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.callable }));
vi.mock("./errorLogger", () => ({ logClientError: vi.fn() }));
import { completeSocialAuth, consumeSocialAuthState, currentReturnTo, listSocialLinks, socialRedirectUri, startSocialAuth, unlinkSocial, SOCIAL_CALLBACK_PATH } from "./socialAuth";

describe("socialAuth helpers", () => {
  afterEach(() => { window.history.replaceState(null, "", "/"); });

  it("strips the language prefix so the callback can re-apply the current language", () => {
    window.history.replaceState(null, "", "/ko/activity/abc?tab=analysis#laps");
    expect(currentReturnTo()).toBe("/activity/abc?tab=analysis#laps");
    window.history.replaceState(null, "", "/en");
    expect(currentReturnTo()).toBe("/");
    window.history.replaceState(null, "", "/korea-ride");
    expect(currentReturnTo()).toBe("/korea-ride");
  });

  it.each(["/auth/social/callback", "/ko/auth/social/callback?retry=1#again", "/en/auth/social/callback", "/en/auth/social/callback/?retry=1", "/ko/auth/social/%63allback"])("does not return a login retry to its callback: %s", path => {
    window.history.replaceState(null, "", path);
    expect(currentReturnTo()).toBe("/");
  });

  it("uses a language-free callback path on the current origin", () => {
    expect(socialRedirectUri()).toBe(`${window.location.origin}${SOCIAL_CALLBACK_PATH}`);
    expect(SOCIAL_CALLBACK_PATH).toBe("/auth/social/callback");
  });
});

describe("socialAuth callable readiness", () => {
  beforeEach(() => {
    mocks.ready.mockReset().mockResolvedValue(undefined);
    mocks.callable.mockReset().mockReturnValue(mocks.invoke);
    mocks.invoke.mockReset();
  });

  it.each([
    ["complete", () => completeSocialAuth("code", "state"), "socialAuthComplete", { code: "code", state: "state" }, { mode: "link", provider: "naver", returnTo: "/settings/account" }],
    ["list", () => listSocialLinks(), "socialAuthListLinks", undefined, { links: [] }],
    ["unlink", () => unlinkSocial("kakao"), "socialAuthUnlink", { provider: "kakao" }, { unlinked: true }],
  ] as const)("waits for App Check before %s", async (_label, invoke, name, payload, data) => {
    let ready!: () => void;
    mocks.ready.mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
    mocks.invoke.mockResolvedValue({ data });
    const result = invoke();
    expect(mocks.callable).not.toHaveBeenCalled();
    ready();
    await result;
    expect(mocks.callable).toHaveBeenCalledWith({}, name);
    if (payload === undefined) expect(mocks.invoke).toHaveBeenCalledWith();
    else expect(mocks.invoke).toHaveBeenCalledWith(payload);
  });

  it("does not start OAuth when App Check fails", async () => {
    const error = new Error("app-check/token-timeout");
    mocks.ready.mockRejectedValue(error);
    await expect(startSocialAuth("naver", "login")).rejects.toBe(error);
    expect(mocks.callable).not.toHaveBeenCalled();
  });
});

describe("OAuth browser state binding", () => {
  const stateKey = "orider.social-auth.state.v1";
  const contextKey = "orider.social-auth.context.v1";
  afterEach(() => {
    sessionStorage.removeItem(stateKey);
    sessionStorage.removeItem(contextKey);
    vi.unstubAllGlobals();
  });

  it("saves the server-issued state in this tab before leaving for the provider", async () => {
    const assign = vi.fn(() => expect(sessionStorage.getItem(stateKey)).toBe("expected-state"));
    vi.stubGlobal("window", { location: { origin: "http://localhost:5173", assign } });
    mocks.ready.mockResolvedValue(undefined);
    mocks.callable.mockReturnValue(mocks.invoke);
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://nid.naver.com/oauth2.0/authorize?state=expected-state" } });
    await startSocialAuth("naver", "login", "/settings/account?tab=login#naver");
    expect(assign).toHaveBeenCalledOnce();
    expect(consumeSocialAuthState("expected-state")).toEqual({
      context: { provider: "naver", mode: "login", returnTo: "/settings/account?tab=login#naver" },
    });
    expect(consumeSocialAuthState("expected-state")).toBeNull();
  });

  it.each(["login", "link", "reauth"] as const)("replaces explicit callback destinations before starting %s", async mode => {
    vi.stubGlobal("window", { location: { origin: "https://orider-dev.web.app", assign: vi.fn() } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://www.strava.com/oauth/authorize", state: "expected-state" } });
    await startSocialAuth("strava", mode, "/en/auth/social/callback?retry=1#again");
    expect(mocks.invoke).toHaveBeenLastCalledWith(expect.objectContaining({ mode, returnTo: "/" }));
  });

  it.each(["link", "reauth"] as const)("preserves explicit account destinations for %s", async mode => {
    vi.stubGlobal("window", { location: { origin: "https://orider-dev.web.app", assign: vi.fn() } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://www.strava.com/oauth/authorize", state: "expected-state" } });
    await startSocialAuth("strava", mode, "/settings/account?tab=login#strava");
    expect(mocks.invoke).toHaveBeenLastCalledWith(expect.objectContaining({ mode, returnTo: "/settings/account?tab=login#strava" }));
  });

  it("stores the canonical state instead of the Strava proxy transport envelope", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { origin: "https://orider.co.kr", assign } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://www.strava.com/oauth/authorize?state=https%3A%2F%2Forider.co.kr%7Ccanonical-state&scope=read", state: "canonical-state" } });
    await startSocialAuth("strava", "login", "/");
    expect(consumeSocialAuthState("https://orider.co.kr|canonical-state")).toBeNull();
    expect(consumeSocialAuthState("canonical-state")).toEqual({ context: { provider: "strava", mode: "login", returnTo: "/" } });
    expect(mocks.invoke).toHaveBeenCalledWith({ provider: "strava", mode: "login", redirectUri: "https://orider.co.kr/auth/social/callback", returnTo: "/" });
  });

  it("rejects unsolicited, missing, or another tab's state without consuming the valid request", () => {
    expect(consumeSocialAuthState("other-tab-state")).toBeNull();
    sessionStorage.setItem(stateKey, "expected-state");
    expect(consumeSocialAuthState(null)).toBeNull();
    expect(consumeSocialAuthState("attacker-state")).toBeNull();
    expect(sessionStorage.getItem(stateKey)).toBe("expected-state");
    expect(consumeSocialAuthState("expected-state")).toEqual({ context: null });
  });

  it.each(["{", '{"state":"other","provider":"strava","mode":"login"}', '{"state":"expected-state","provider":"google","mode":"login"}', '{"state":"expected-state","provider":"strava","mode":"other"}'])("consumes valid state even if stored context is unusable: %s", raw => {
    sessionStorage.setItem(stateKey, "expected-state");
    sessionStorage.setItem(contextKey, raw);
    expect(consumeSocialAuthState("expected-state")).toEqual({ context: null });
    expect(consumeSocialAuthState("expected-state")).toBeNull();
    expect(sessionStorage.getItem(contextKey)).toBeNull();
  });

  it("replaces a cancelled request with a new provider and normalized return path", async () => {
    vi.stubGlobal("window", { location: { origin: "https://orider.co.kr", assign: vi.fn() } });
    mocks.invoke
      .mockResolvedValueOnce({ data: { authorizeUrl: "https://provider.invalid", state: "strava-state" } })
      .mockResolvedValueOnce({ data: { authorizeUrl: "https://provider.invalid", state: "kakao-state" } });
    await startSocialAuth("strava", "login", "/activity/a");
    expect(consumeSocialAuthState("strava-state")?.context?.provider).toBe("strava");
    await startSocialAuth("kakao", "login", "https://external.invalid");
    expect(consumeSocialAuthState("strava-state")).toBeNull();
    expect(consumeSocialAuthState("kakao-state")).toEqual({ context: { provider: "kakao", mode: "login", returnTo: "/" } });
  });

  it("does not leave usable state when writing the context fails", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { origin: "https://orider.co.kr", assign } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://provider.invalid", state: "expected-state" } });
    const setItem = Storage.prototype.setItem;
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === contextKey) throw new Error("storage full");
      setItem.call(this, key, value);
    });
    try {
      await expect(startSocialAuth("strava", "login", "/")).rejects.toThrow("storage full");
      expect(assign).not.toHaveBeenCalled();
      expect(consumeSocialAuthState("expected-state")).toBeNull();
    } finally {
      storage.mockRestore();
    }
  });

  it("discards the request when it cannot bind a meeting invite", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { origin: "https://orider.co.kr", assign } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://provider.invalid", state: "expected-state" } });
    await expect(startSocialAuth("kakao", "login", "/club/fixture/meetings/ride", false, "unknown"))
      .rejects.toThrow("social-auth/meeting-context-unavailable");
    expect(assign).not.toHaveBeenCalled();
    expect(consumeSocialAuthState("expected-state")).toBeNull();
    expect(sessionStorage.getItem(contextKey)).toBeNull();
  });

  it("does not navigate if the provider URL omits state", async () => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { origin: "http://localhost:5173", assign } });
    mocks.invoke.mockResolvedValue({ data: { authorizeUrl: "https://kauth.kakao.com/oauth/authorize" } });
    await expect(startSocialAuth("kakao", "login", "/")).rejects.toThrow("social-auth/missing-state");
    expect(assign).not.toHaveBeenCalled();
  });
});
