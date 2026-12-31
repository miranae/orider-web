/**
 * PC 화면 로그인 — 로그인한 웹 세션을 일회용 코드로 PC 화면(큰 화면 앱)에 넘긴다.
 *
 * PC 화면이 `/screen-login?state=…[&to=…]` 로 보내면, 사용자가 확인한 뒤
 * `webHandoffCreateCode` 로 코드를 만들어 `<PC 화면>/#handoff=…&state=…` 로 돌려보낸다.
 */
import type { User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, ensureAppCheckReady, functions } from "./firebase";

/** 코드를 보낼 수 있는 곳은 이 둘뿐이다. 주소의 값은 고르는 데만 쓰고 그대로 쓰지 않는다. */
const SCREEN_ORIGINS = ["https://screen.orider.co.kr", "https://miranae-orider-g1-screen.web.app"] as const;
const STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
// base64url 32바이트 = 43자
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface ScreenLoginRequest {
  state: string;
  origin: (typeof SCREEN_ORIGINS)[number];
}

export function readScreenLoginRequest(params: URLSearchParams): ScreenLoginRequest | null {
  const state = params.get("state");
  if (!state || !STATE_PATTERN.test(state)) return null;
  const to = params.get("to");
  return { state, origin: SCREEN_ORIGINS.find((origin) => origin === to) ?? SCREEN_ORIGINS[0] };
}

/** 익명·위임 로그인 세션은 코드를 만들 수 없다(서버도 거절한다). */
export async function isHandoffBlocked(user: User): Promise<boolean> {
  if (user.isAnonymous) return true;
  const { claims } = await user.getIdTokenResult();
  return claims.impersonated === true || claims.impersonatedBy != null || claims.oriderWear === true;
}

/** 화면에 보인 계정(uid)의 코드를 만들어 PC 화면으로 돌아간다. */
export async function signInScreen(
  { state, origin }: ScreenLoginRequest,
  uid: string,
  replace: (url: string) => void = (url) => window.location.replace(url),
): Promise<void> {
  const user = auth.currentUser;
  if (!user || user.uid !== uid) throw new Error("screen-login/account-changed");
  // Callable SDK가 토큰 발급 오류를 삼켜 무인증 요청을 보내지 않도록 먼저 확인한다.
  await user.getIdToken();
  await ensureAppCheckReady();
  if (auth.currentUser !== user) throw new Error("screen-login/account-changed");
  const { data } = await httpsCallable<void, { code: string }>(functions, "webHandoffCreateCode")();
  if (auth.currentUser !== user) throw new Error("screen-login/account-changed");
  if (!CODE_PATTERN.test(data.code)) throw new Error("screen-login/invalid-code");
  replace(`${origin}/#handoff=${data.code}&state=${state}`);
}
