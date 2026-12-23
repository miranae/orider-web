import { ensureAppCheckReady } from "./firebase";
import { authCallable } from "./authCallables";
import { logClientError } from "./errorLogger";
import { stripLangPrefix } from "../i18n/detector";
import { bindMeetingInviteSocialState, cancelMeetingInviteSocialLogin } from "../features/group/meetingInviteEntry";
import { socialAuthReturnTo } from "../utils/socialAuthReturnTo";

/**
 * 네이버·카카오·Strava 로그인/계정 연결 (서버 custom token 흐름).
 *
 * Firebase Auth 가 이 제공자들을 지원하지 않아 서버(`socialAuthStart`/`socialAuthComplete`)가
 * OAuth code 를 교환하고 custom token 을 준다. 동의 화면은 전체 페이지 이동이라
 * 돌아올 경로(returnTo)는 서버 state 에 실어 보낸다.
 */
export type SocialProvider = "naver" | "kakao" | "strava" | "discord";
export type SocialMode = "login" | "link" | "reauth";

export const SOCIAL_PROVIDERS: readonly SocialProvider[] = ["naver", "kakao", "strava", "discord"];
/** 언어 접두 없는 경로 — LocaleRedirect 가 쿼리를 보존해 /:lang/auth/social/callback 으로 보낸다. */
export const SOCIAL_CALLBACK_PATH = "/auth/social/callback";
const pendingStateKey = "orider.social-auth.state.v1";
const pendingContextKey = "orider.social-auth.context.v1";

export type SocialAuthContext = {
  provider: SocialProvider;
  mode: SocialMode;
  returnTo: string | null;
};

function consumeSocialAuthContext(state: string): SocialAuthContext | null {
  try {
    const raw = sessionStorage.getItem(pendingContextKey);
    if (!raw) return null;
    sessionStorage.removeItem(pendingContextKey);
    const context = JSON.parse(raw) as { state?: unknown; provider?: SocialProvider; mode?: unknown; returnTo?: unknown } | null;
    if (context?.state !== state || !context.provider || !SOCIAL_PROVIDERS.includes(context.provider)) return null;
    const { provider, mode, returnTo } = context;
    if (mode !== "login" && mode !== "link" && mode !== "reauth") return null;
    return { provider, mode, returnTo: typeof returnTo === "string" ? returnTo : null };
  } catch {
    return null;
  }
}

/** 이 탭에서 시작한 OAuth 요청만 허용한다. 다른 브라우저가 발급받은 콜백의 세션 주입을 막는다. */
export function consumeSocialAuthState(state: string | null): { context: SocialAuthContext | null } | null {
  if (!state) return null;
  try {
    if (sessionStorage.getItem(pendingStateKey) !== state) return null;
    sessionStorage.removeItem(pendingStateKey);
  } catch {
    return null;
  }
  return { context: consumeSocialAuthContext(state) };
}

export type SocialCompleteResult =
  | { mode: "login"; provider: SocialProvider; token: string; isNewUser: boolean; returnTo: string; stravaSyncReauthRequired?: boolean }
  | { mode: "link"; provider: SocialProvider; returnTo: string; stravaSyncReauthRequired?: boolean };

export function socialRedirectUri(): string {
  return `${window.location.origin}${SOCIAL_CALLBACK_PATH}`;
}

/** /ko/activity/1 → /activity/1. 서버는 언어 접두 없는 경로를 받고, 콜백이 현재 언어로 붙인다. */
export function currentReturnTo(): string {
  const { pathname, search, hash } = window.location;
  const stripped = stripLangPrefix(pathname) || "/";
  return socialAuthReturnTo(`${stripped}${search}${hash}`);
}

/** 동의 화면으로 이동. 성공 시 페이지를 떠나므로 resolve 되지 않는다. */
export async function startSocialAuth(provider: SocialProvider, mode: SocialMode, returnTo = currentReturnTo(), connectExisting = false, meetingRequestId?: string): Promise<void> {
  let state: string | null = null;
  try {
    await ensureAppCheckReady();
    const start = authCallable<
      { provider: SocialProvider; mode: SocialMode; redirectUri: string; returnTo: string; connectExisting?: true },
      { authorizeUrl: string; state?: string }
    >("socialAuthStart");
    const safeReturnTo = socialAuthReturnTo(returnTo);
    const { data } = await start({ provider, mode, redirectUri: socialRedirectUri(), returnTo: safeReturnTo, ...(connectExisting ? { connectExisting: true as const } : {}) });
    state = data.state ?? new URL(data.authorizeUrl).searchParams.get("state");
    if (!state) throw new Error("social-auth/missing-state");
    // 저장소를 사용할 수 없으면 이동하지 않는다. 콜백에서 브라우저 일치를 확인할 수 없기 때문이다.
    sessionStorage.setItem(pendingStateKey, state);
    sessionStorage.setItem(pendingContextKey, JSON.stringify({ state, provider, mode, returnTo: safeReturnTo }));
    if (mode === "login" && meetingRequestId && !bindMeetingInviteSocialState(meetingRequestId, state, safeReturnTo)) {
      throw new Error("social-auth/meeting-context-unavailable");
    }
    window.location.assign(data.authorizeUrl);
  } catch (err) {
    consumeSocialAuthState(state);
    if (mode === "login" && meetingRequestId && state) cancelMeetingInviteSocialLogin(state);
    logClientError("socialAuth.start", err, { provider, mode });
    throw err;
  }
}

export async function completeSocialAuth(code: string, state: string): Promise<SocialCompleteResult> {
  await ensureAppCheckReady();
  const complete = authCallable<{ code: string; state: string }, SocialCompleteResult>("socialAuthComplete");
  const { data } = await complete({ code, state });
  return data;
}

export async function listSocialLinks(): Promise<Array<{ provider: SocialProvider; linkedAt: number | null }>> {
  await ensureAppCheckReady();
  const list = authCallable<void, { links: Array<{ provider: SocialProvider; linkedAt: number | null }> }>("socialAuthListLinks");
  const { data } = await list();
  return data.links;
}

export async function unlinkSocial(provider: SocialProvider): Promise<boolean> {
  await ensureAppCheckReady();
  const unlink = authCallable<{ provider: SocialProvider }, { unlinked: boolean }>("socialAuthUnlink");
  const { data } = await unlink({ provider });
  return data.unlinked;
}
