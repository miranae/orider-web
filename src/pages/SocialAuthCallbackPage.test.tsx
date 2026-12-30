import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  loading: false, params: new URLSearchParams(), complete: vi.fn(), signIn: vi.fn(),
  ownerUid: "target" as string | null, appSignIn: vi.fn(), start: vi.fn(), navigate: vi.fn(), toast: vi.fn(), track: vi.fn(), consumeState: vi.fn(),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("react-router-dom", () => ({ useSearchParams: () => [mocks.params], useInRouterContext: () => false }));
vi.mock("../hooks/useLocalizedNavigate", () => ({ useLocalizedNavigate: () => mocks.navigate }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ loading: mocks.loading, signIn: mocks.appSignIn }) }));
vi.mock("../contexts/ToastContext", () => ({ useToast: () => ({ showToast: mocks.toast }) }));
vi.mock("firebase/auth", () => ({ signInWithCustomToken: mocks.signIn }));
vi.mock("../services/firebase", () => ({ auth: { name: "auth", get currentUser() { return mocks.ownerUid ? { uid: mocks.ownerUid } : null; } } }));
vi.mock("../services/socialAuth", () => ({ startSocialAuth: mocks.start, completeSocialAuth: mocks.complete, consumeSocialAuthState: mocks.consumeState }));
vi.mock("../services/analytics", () => ({ track: mocks.track }));
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn() }));
import { bindMeetingInviteSocialState, meetingSession, saveMeetingSession } from "../features/group/meetingInviteEntry";
import SocialAuthCallbackPage, { socialAuthErrorKey, socialAuthErrorResolution } from "./SocialAuthCallbackPage";

describe("socialAuthErrorKey", () => {
  it("maps server error codes to localized keys", () => {
    expect(socialAuthErrorKey("functions/already-exists")).toBe("socialCallback.error.alreadyLinked");
    expect(socialAuthErrorKey("functions/failed-precondition")).toBe("socialCallback.error.providerInUse");
    expect(socialAuthErrorKey("functions/not-found")).toBe("socialCallback.error.expired");
    expect(socialAuthErrorKey("functions/deadline-exceeded")).toBe("socialCallback.error.expired");
    expect(socialAuthErrorKey("functions/permission-denied")).toBe("socialCallback.error.denied");
    expect(socialAuthErrorKey(undefined)).toBe("socialCallback.error.generic");
    expect(socialAuthErrorKey("functions/failed-precondition", "strava-existing-account-link-required")).toBe("socialCallback.error.existingStravaAccount");
    expect(socialAuthErrorKey("functions/failed-precondition", "strava-owner-conflict")).toBe("socialCallback.error.alreadyLinked");
    expect(socialAuthErrorKey("functions/failed-precondition", "strava-sync-reauth-required")).toBe("socialCallback.error.stravaSyncReauth");
    expect(socialAuthErrorKey("functions/failed-precondition", "social-account-recovery-required")).toBe("socialCallback.error.accountRecovery");
    expect(socialAuthErrorKey("functions/unavailable", "social-account-recovery-required")).toBe("socialCallback.error.generic");
  });
});

describe("SocialAuthCallbackPage", () => {
  beforeEach(() => {
    mocks.loading = false;
    mocks.ownerUid = null;
    mocks.appSignIn.mockClear();
    mocks.params = new URLSearchParams("code=provider-code&state=opaque-state");
    mocks.complete.mockReset(); mocks.start.mockReset().mockResolvedValue(undefined);
    mocks.consumeState.mockReset().mockReturnValue({ context: null });
    mocks.signIn.mockReset().mockResolvedValue(undefined);
    mocks.navigate.mockReset();
    mocks.toast.mockReset();
    mocks.track.mockReset();
  });

  it("binds a verified Strava callback to this tab's exact invite and defers onboarding", async () => {
    const returnTo = "/club/fixture/meetings/ride";
    saveMeetingSession({ groupId: "fixture", meetingId: "ride", at: Date.now(), requestId: "request", loginPending: true });
    bindMeetingInviteSocialState("request", "opaque-state", returnTo);
    mocks.ownerUid = "target";
    mocks.signIn.mockResolvedValue({ user: { uid: "target", isAnonymous: false } });
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: true, returnTo });
    try {
      render(<SocialAuthCallbackPage />);
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(returnTo, { replace: true }));
      expect(meetingSession("fixture", "ride")).toMatchObject({ uid: "target", requestId: "request" });
      expect(meetingSession("fixture", "ride")?.socialState).toBeUndefined();
    } finally {
      saveMeetingSession(null);
    }
  });

  it("removes callback credentials immediately while auth is still restoring", () => {
    mocks.loading = true;
    window.history.replaceState(null, "", "/auth/social/callback?code=provider-code&state=opaque-state");
    render(<SocialAuthCallbackPage />);
    expect(window.location.search).toBe("");
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("returns a cancelled invite login to the original meeting with the credential available for retry", async () => {
    const returnTo = "/club/fixture/meetings/ride";
    mocks.params = new URLSearchParams("error=access_denied&state=opaque-state");
    mocks.consumeState.mockReturnValue({ context: { provider: "strava", mode: "login", returnTo: "/" } });
    saveMeetingSession({ groupId: "fixture", meetingId: "ride", at: Date.now(), requestId: "request",
      loginPending: true, code: "ABCD2345" });
    bindMeetingInviteSocialState("request", "opaque-state", returnTo);
    try {
      render(<SocialAuthCallbackPage />);
      await waitFor(() => expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(returnTo, { replace: true }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(meetingSession("fixture", "ride")?.code).toBe("ABCD2345");
      expect(meetingSession("fixture", "ride")?.requestId).toBeUndefined();
      expect(meetingSession("fixture", "ride")?.loginPending).toBeUndefined();
      expect(meetingSession("fixture", "ride")?.socialState).toBeUndefined();
    } finally {
      saveMeetingSession(null);
    }
  });

  it("waits for the restored session and exchanges only once in StrictMode", async () => {
    mocks.loading = true;
    mocks.complete.mockResolvedValue({ mode: "login", provider: "naver", token: "custom-token", isNewUser: true, returnTo: "/activity/a?tab=analysis#laps" });
    const { rerender } = render(<StrictMode><SocialAuthCallbackPage /></StrictMode>);
    expect(mocks.complete).not.toHaveBeenCalled();
    mocks.loading = false;
    rerender(<StrictMode><SocialAuthCallbackPage /></StrictMode>);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/activity/a?tab=analysis#laps", { replace: true }));
    expect(mocks.consumeState).toHaveBeenCalledExactlyOnceWith("opaque-state");
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith("provider-code", "opaque-state");
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ name: "auth" }), "custom-token");
    expect(mocks.track).toHaveBeenCalledWith("sign_up", { method: "naver" });
  });

  it.each(["/auth/social/callback", "/ko/auth/social/callback?retry=1#again", "/en/auth/social/callback/", "/ko/auth/social/%63allback"])("leaves the callback after successful login instead of returning to %s", async returnTo => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: false, returnTo });
    render(<StrictMode><SocialAuthCallbackPage /></StrictMode>);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true }));
    expect(mocks.signIn).toHaveBeenCalledOnce();
  });

  it("returns an existing account to settings after linking without replacing its session", async () => {
    mocks.complete.mockResolvedValue({ mode: "link", provider: "kakao", returnTo: "/settings/account" });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/settings/account", { replace: true }));
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith("socialCallback.linked", "success");
  });

  it.each(["error=access_denied&state=s", "state=s"])("does not exchange cancelled or incomplete responses: %s", async (query) => {
    mocks.params = new URLSearchParams(query);
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(query.startsWith("error=") ? "socialCallback.error.cancelled" : "socialCallback.error.generic");
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it.each([
    ["strava", "error=access_denied"],
    ["kakao", "error=access_denied&error_description=User+denied+access"],
  ])("quietly returns after a confirmed %s login cancellation", (provider, query) => {
    const returnTo = "/activity/a?tab=analysis#laps";
    mocks.params = new URLSearchParams(query + "&state=opaque-state");
    mocks.consumeState.mockReturnValue({ context: { provider, mode: "login", returnTo } });
    mocks.loading = true;
    const { rerender } = render(<StrictMode><SocialAuthCallbackPage /></StrictMode>);
    expect(mocks.consumeState).not.toHaveBeenCalled();
    mocks.loading = false;
    rerender(<StrictMode><SocialAuthCallbackPage /></StrictMode>);
    expect(mocks.consumeState).toHaveBeenCalledExactlyOnceWith("opaque-state");
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(returnTo, { replace: true });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    for (const action of [mocks.complete, mocks.signIn, mocks.appSignIn, mocks.toast, mocks.track]) {
      expect(action).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["kakao", "login", "access_denied"],
    ["kakao", "login", "access_denied&error_description=Age+restriction&provider=strava"],
    ["kakao", "login", "access_denied&error_description=User+denied+access+to+age+data"],
    ["kakao", "login", "access_denied&error_description=User+denied+access&error_description=other"],
    ["strava", "login", "temporarily_unavailable"],
    ["strava", "login", "access_denied&code=provider-code"],
    ["strava", "login", "access_denied&error=access_denied"],
    ["naver", "login", "access_denied"],
    ["discord", "login", "access_denied"],
    ["strava", "link", "access_denied"],
    ["strava", "reauth", "access_denied"],
  ])("keeps the %s %s error UI for %s", (provider, mode, error) => {
    mocks.params = new URLSearchParams("state=opaque-state&error=" + error);
    mocks.consumeState.mockReturnValue({ context: { provider, mode, returnTo: "/" } });
    render(<SocialAuthCallbackPage />);
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "socialCallback.error.cancelled" })).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it.each([null, "//external.invalid", "https://external.invalid", "/ko/auth/social/callback"])("returns to home after confirmed cancellation when the start path is %s", returnTo => {
    mocks.params = new URLSearchParams("state=opaque-state&error=access_denied");
    mocks.consumeState.mockReturnValue({ context: { provider: "strava", mode: "login", returnTo } });
    render(<SocialAuthCallbackPage />);
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith("/", { replace: true });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the denied error for an unverified cancellation", () => {
    mocks.params = new URLSearchParams("state=opaque-state&error=access_denied");
    mocks.consumeState.mockReturnValue(null);
    render(<SocialAuthCallbackPage />);
    expect(screen.getByRole("alert")).toHaveTextContent("socialCallback.error.denied");
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.complete).not.toHaveBeenCalled();
  });

  it("signs in with a new callback after returning from cancellation", async () => {
    const returnTo = "/activity/a?tab=analysis#laps";
    mocks.params = new URLSearchParams("state=cancelled-state&error=access_denied");
    mocks.consumeState.mockReturnValueOnce({ context: { provider: "strava", mode: "login", returnTo } });
    const { unmount } = render(<SocialAuthCallbackPage />);
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(returnTo, { replace: true });
    expect(mocks.complete).not.toHaveBeenCalled();
    unmount();

    mocks.params = new URLSearchParams("state=new-state&code=new-code");
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: false, returnTo });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledTimes(2));
    expect(mocks.complete).toHaveBeenCalledExactlyOnceWith("new-code", "new-state");
    expect(mocks.signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: "auth" }), "custom-token");
  });

  it("rejects an unsolicited callback before exchanging the code", async () => {
    mocks.consumeState.mockReturnValue(null);
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.denied");
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("completes Strava login while separately explaining activity reauthorization", async () => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: false, returnTo: "/", stravaSyncReauthRequired: true });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true }));
    expect(mocks.signIn).toHaveBeenCalledWith(expect.objectContaining({ name: "auth" }), "custom-token");
    // 원래 화면으로 돌아가도 알림 문구를 누르면 Strava 연결 화면으로 간다.
    expect(mocks.toast).toHaveBeenCalledWith("socialCallback.stravaSyncReauth", "info", { resolve: { to: "/settings/connections" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("returns a new Strava signup straight to the PC screen login page", async () => {
    const returnTo = "/screen-login?state=abcdefgh12345678";
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: true, returnTo });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith(returnTo, { replace: true }));
  });

  it("sends only new Strava signup through onboarding before import guidance and preserves the original destination", async () => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: true, returnTo: "/group/abc?tab=rides#today" });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    const target = new URL(mocks.navigate.mock.calls[0][0], "https://orider.invalid");
    expect(target.pathname).toBe("/onboarding");
    expect(target.searchParams.get("stravaSignup")).toBe("1");
    const guidance = new URL(target.searchParams.get("returnTo")!, target.origin);
    expect(guidance.pathname).toBe("/settings/connections");
    expect(guidance.searchParams.get("returnTo")).toBe("/group/abc?tab=rides#today");
  });

  it.each(["https://evil.invalid", "/settings/connections?stravaSignup=1&returnTo=%2Fplan", "/%73ettings/connections?stravaSignup=1&returnTo=%2Fplan"])("does not nest unsafe or repeated signup destinations: %s", async returnTo => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: true, returnTo });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    const target = new URL(mocks.navigate.mock.calls[0][0], "https://orider.invalid");
    const guidance = new URL(target.searchParams.get("returnTo")!, target.origin);
    expect(guidance.searchParams.get("returnTo")).toBe("/");
  });

  it("removes a callback destination from new Strava signup guidance", async () => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "strava", token: "custom-token", isNewUser: true, returnTo: "/en/auth/social/callback?retry=1" });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalled());
    const onboarding = new URL(mocks.navigate.mock.calls[0][0], "https://orider.invalid");
    const guidance = new URL(onboarding.searchParams.get("returnTo")!, onboarding.origin);
    expect(guidance.searchParams.get("returnTo")).toBe("/");
  });

  it("leaves the callback after linking if the server returns that processing route", async () => {
    mocks.complete.mockResolvedValue({ mode: "link", provider: "strava", returnTo: "/ko/auth/social/callback#again" });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true }));
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("keeps explicit Strava linking on its original settings destination", async () => {
    mocks.complete.mockResolvedValue({ mode: "link", provider: "strava", returnTo: "/settings/account" });
    render(<SocialAuthCallbackPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/settings/account", { replace: true }));
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("blocks unopted-in legacy Strava accounts with explicit account-link guidance", async () => {
    mocks.complete.mockRejectedValue({ code: "functions/failed-precondition", details: { reason: "strava-existing-account-link-required" } });
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.existingStravaAccount");
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("explains account recovery without signing in or rendering the server message", async () => {
    mocks.complete.mockRejectedValue({ code: "functions/failed-precondition", details: { reason: "social-account-recovery-required" }, message: "private server diagnostic" });
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.accountRecovery");
    expect(screen.queryByText("private server diagnostic")).not.toBeInTheDocument();
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("keeps a failed custom-token sign-in on the error screen", async () => {
    mocks.complete.mockResolvedValue({ mode: "login", provider: "kakao", token: "custom-token", isNewUser: false, returnTo: "/" });
    mocks.signIn.mockRejectedValue({ code: "auth/invalid-custom-token" });
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.generic");
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });
});


describe("existing social account confirmation", () => {
  beforeEach(() => {
    mocks.ownerUid = "target"; mocks.loading = false; mocks.params = new URLSearchParams("code=code&state=state");
    mocks.consumeState.mockReturnValue({ context: null }); mocks.start.mockReset().mockResolvedValue(undefined);
    mocks.navigate.mockReset(); mocks.signIn.mockReset();
    mocks.complete.mockRejectedValue({ code: "functions/already-exists", details: { reason: "social-account-connect-confirmation", provider: "naver", returnTo: "/settings/account" } });
  });
  it("waits for consent before starting another OAuth request bound to the current account", async () => {
    render(<SocialAuthCallbackPage />);
    const confirm = await screen.findByRole("button", { name: "socialCallback.connectExisting.confirm" });
    expect(mocks.start).not.toHaveBeenCalled(); expect(mocks.signIn).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.start).toHaveBeenCalledWith("naver", "link", "/settings/account", true));
  });
  it("offers the same confirmation for an empty Strava signup and restarts Strava linking with consent", async () => {
    mocks.complete.mockRejectedValue({ code: "functions/already-exists", details: { reason: "social-account-connect-confirmation", provider: "strava", returnTo: "/settings/account" } });
    render(<SocialAuthCallbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: "socialCallback.connectExisting.confirm" }));
    await waitFor(() => expect(mocks.start).toHaveBeenCalledWith("strava", "link", "/settings/account", true));
  });
  it("cancels without changing accounts or starting OAuth", async () => {
    render(<SocialAuthCallbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: "socialCallback.connectExisting.cancel" }));
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith("/settings/account", { replace: true });
  });
  it("explains data conflicts without suggesting the accounts were linked", async () => {
    mocks.complete.mockRejectedValue({ code: "functions/failed-precondition", details: { reason: "social-account-data-conflict" } });
    render(<SocialAuthCallbackPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.accountDataConflict");
    expect(mocks.start).not.toHaveBeenCalled(); expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

it("does not move a login method if the active account changes on the confirmation screen", async () => {
  mocks.loading = false; mocks.ownerUid = "target"; mocks.params = new URLSearchParams("code=code&state=state");
  mocks.consumeState.mockReturnValue({ context: null }); mocks.start.mockReset();
  mocks.complete.mockRejectedValue({ code: "functions/already-exists", details: { reason: "social-account-connect-confirmation", provider: "naver" } });
  render(<SocialAuthCallbackPage />);
  const button = await screen.findByRole("button", { name: "socialCallback.connectExisting.confirm" });
  mocks.ownerUid = "other"; fireEvent.click(button);
  expect(await screen.findByRole("alert")).toHaveTextContent("socialCallback.error.denied");
  expect(mocks.start).not.toHaveBeenCalled(); mocks.ownerUid = "target";
});

describe("social sign-in failure resolutions", () => {
  beforeEach(() => {
    mocks.loading = false; mocks.ownerUid = "target"; mocks.params = new URLSearchParams("code=code&state=state");
    mocks.consumeState.mockReset().mockReturnValue({ context: null }); mocks.navigate.mockReset(); mocks.appSignIn.mockReset().mockResolvedValue(undefined);
  });
  it("maps every shown failure to a resolution", () => {
    expect(socialAuthErrorResolution("socialCallback.error.existingStravaAccount")).toEqual({ to: "/settings/account?focus=social-links" });
    expect(socialAuthErrorResolution("socialCallback.error.providerInUse")).toEqual({ to: "/settings/account?focus=social-links" });
    expect(socialAuthErrorResolution("socialCallback.error.stravaSyncReauth")).toEqual({ to: "/settings/connections" });
    expect(socialAuthErrorResolution("socialCallback.error.accountRecovery")).toEqual({ to: "/community/board?type=inquiry" });
    expect(socialAuthErrorResolution("socialCallback.error.accountDataConflict")).toEqual({ to: "/community/board?type=inquiry" });
    for (const key of ["expired", "denied", "cancelled", "generic"]) expect(socialAuthErrorResolution(`socialCallback.error.${key}`)).toBe("retry");
  });
  it.each([
    [{ code: "functions/failed-precondition", details: { reason: "strava-existing-account-link-required" } }, "socialCallback.error.existingStravaAccount", "/settings/account?focus=social-links"],
    [{ code: "functions/failed-precondition" }, "socialCallback.error.providerInUse", "/settings/account?focus=social-links"],
    [{ code: "functions/failed-precondition", details: { reason: "social-account-recovery-required" } }, "socialCallback.error.accountRecovery", "/community/board?type=inquiry"],
    [{ code: "functions/failed-precondition", details: { reason: "social-account-data-conflict" } }, "socialCallback.error.accountDataConflict", "/community/board?type=inquiry"],
  ])("sends the failure message itself to the place that resolves it", async (error, message, path) => {
    mocks.complete.mockRejectedValue(error);
    render(<SocialAuthCallbackPage />);
    const alert = await screen.findByRole("alert");
    fireEvent.click(within(alert).getByRole("button", { name: message }));
    expect(mocks.navigate).toHaveBeenCalledWith(path, { replace: true });
    // 기존 홈 버튼 외에 새 버튼이 생기지 않는다.
    expect(screen.getAllByRole("button").filter((b) => !alert.contains(b)).map((b) => b.textContent)).toEqual(["goHome"]);
  });
  it("retries an expired link from the signed-in sign-in methods card", async () => {
    mocks.complete.mockRejectedValue({ code: "functions/not-found" });
    render(<SocialAuthCallbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: "socialCallback.error.expired" }));
    expect(mocks.navigate).toHaveBeenCalledWith("/settings/account?focus=social-links", { replace: true });
    expect(mocks.appSignIn).not.toHaveBeenCalled();
  });
  it("reopens sign-in for a signed-out visitor whose request expired", async () => {
    mocks.ownerUid = null;
    mocks.complete.mockRejectedValue({ code: "functions/deadline-exceeded" });
    render(<SocialAuthCallbackPage />);
    fireEvent.click(await screen.findByRole("button", { name: "socialCallback.error.expired" }));
    await waitFor(() => expect(mocks.appSignIn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true }));
  });
});
