import { ArrowRight, CircleUserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";
import { isHandoffBlocked, readScreenLoginRequest, signInScreen } from "../services/screenLogin";
import { isSignInCancelled } from "../utils/signInCancelled";
import { Alert, Button, Card, Spinner, Stack, Text } from "../theme/components";
import { ICON_SIZE } from "../theme/tokens/icon";
import icon from "../assets/icon.svg";
import "./ScreenLoginPage.css";

function screenLoginError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  if (code === "functions/failed-precondition" || code === "functions/unauthenticated"
    || code === "auth/user-token-expired" || code === "auth/invalid-user-token" || code === "auth/user-disabled") return "screenLogin.reauth";
  return code === "functions/permission-denied" ? "screenLogin.blocked" : "screenLogin.failed";
}

/** PC 화면 로그인 확인(`/:lang/screen-login`). 누르기 전에는 아무것도 넘기지 않는다. */
export default function ScreenLoginPage() {
  const { t } = useTranslation("auth");
  const [params] = useSearchParams();
  const request = readScreenLoginRequest(params);
  const { user, profile, loading, signIn, logout } = useAuth();
  const generation = useRef(0);
  const [checked, setChecked] = useState<{ user: typeof user; blocked: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [prompted, setPrompted] = useState(false);

  useEffect(() => {
    const element = document.createElement("meta");
    element.name = "robots";
    element.content = "noindex, nofollow";
    document.head.append(element);
    return () => element.remove();
  }, []);

  const title = t("screenLogin.title");
  useEffect(() => {
    document.title = `${title} | Orider`;
  }, [title]);

  const openSignIn = () => {
    void signIn().catch((error: unknown) => {
      if (!isSignInCancelled(error)) logClientError("ScreenLoginPage.signIn", error);
    });
  };

  // 로그인하지 않고 왔으면 로그인 창을 한 번 연다.
  const needsSignIn = request !== null && !loading && !user;
  useEffect(() => {
    if (!needsSignIn || prompted) return;
    setPrompted(true);
    openSignIn();
  }, [needsSignIn, prompted]);

  useEffect(() => {
    generation.current++;
    setBusy(false);
    setChecked(null);
    setErrorKey(null);
    if (!user) return;
    let active = true;
    isHandoffBlocked(user).then(
      (blocked) => { if (active) setChecked({ user, blocked }); },
      (error: unknown) => {
        logClientError("ScreenLoginPage.session", error);
        if (active) setErrorKey(screenLoginError(error));
      },
    );
    return () => { active = false; };
  }, [user]);

  const confirm = async () => {
    if (!request || !user) return;
    const current = generation.current;
    setBusy(true);
    setErrorKey(null);
    try {
      await signInScreen(request, user.uid);
      // 페이지 이동 중 — busy 유지
    } catch (error) {
      if (current !== generation.current) return;
      logClientError("ScreenLoginPage.confirm", error);
      setErrorKey(screenLoginError(error));
      setBusy(false);
    }
  };

  const switchAccount = async () => {
    const current = generation.current;
    try {
      await logout();
      openSignIn();
    } catch (error) {
      if (current !== generation.current) return;
      logClientError("ScreenLoginPage.logout", error);
      setErrorKey(previous => previous === "screenLogin.reauth" ? previous : "screenLogin.failed");
    }
  };

  const session = user && checked?.user === user ? checked : null;
  const name = profile?.nickname || user?.displayName || user?.email || t("screenLogin.unnamed");
  const arrow = <ArrowRight aria-hidden="true" size={ICON_SIZE.lg} />;

  return (
    <main data-testid="A3-1" className="screen-login">
      <div className="screen-login-scene">
        <div className="screen-login-brand">
          <img src={icon} alt="O-Rider" />
          <span aria-hidden="true" />
        </div>
        <p className="screen-login-ride">{t("screenLogin.ride")}</p>
        <Text as="p" variant="body" className="screen-login-hint">{t("screenLogin.rideHint")}</Text>
      </div>
      <div className="screen-login-panel">
        <svg className="screen-login-devices" viewBox="0 0 60 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M33 34H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h42a3 3 0 0 1 3 3v4M25 34v8m-8 0h16" />
          <rect x="39" y="17" width="18" height="27" rx="3" />
          <path d="M47 39h2M15 18a12 12 0 0 1 16 0m-12 4a6 6 0 0 1 8 0m-4 4h.01" />
        </svg>
        <Text as="h1" variant="pageTitle" tone="primary">{title}</Text>
        <Stack gap="var(--space-4)">
          {!request ? (
            <Alert data-testid="A3-1-5">{t("screenLogin.invalid")}</Alert>
          ) : loading || (user && !session && !errorKey) ? (
            <Spinner />
          ) : !user ? (
            <>
              <Text as="p" variant="body" tone="tertiary">{t("screenLogin.signedOut")}</Text>
              <Button data-testid="A3-1-1" variant="primary" size="lg" block wrap trailingIcon={arrow}
                onClick={openSignIn}>{t("screenLogin.signIn")}</Button>
            </>
          ) : (
            <>
              {session?.blocked ? (
                <Alert variant="warning" data-testid="A3-1-4">{t("screenLogin.blocked")}</Alert>
              ) : (
                <>
                  <Text as="p" variant="body" tone="tertiary">{t("screenLogin.description")}</Text>
                  <Card variant="inset">
                    <Stack direction="row" align="center" gap="var(--space-4)">
                      <CircleUserRound className="screen-login-avatar" size={ICON_SIZE.xl} aria-hidden="true" />
                      <Stack gap="var(--space-1)">
                        <Text variant="caption" tone="tertiary">{t("screenLogin.account")}</Text>
                        <Text variant="subtitle" tone="primary">{name}</Text>
                        {user.email && user.email !== name && <Text variant="bodySmall" tone="secondary">{user.email}</Text>}
                      </Stack>
                    </Stack>
                  </Card>
                  <Button data-testid="A3-1-2" variant="primary" size="lg" block wrap trailingIcon={arrow}
                    loading={busy} disabled={busy || !session || errorKey === "screenLogin.reauth"} onClick={() => { void confirm(); }}>{t("screenLogin.confirm")}</Button>
                </>
              )}
              {errorKey && <Alert variant="warning">{t(errorKey)}</Alert>}
              <Button data-testid="A3-1-3" variant="ghost" block wrap disabled={busy}
                onClick={() => { void switchAccount(); }}>{t("screenLogin.other")}</Button>
            </>
          )}
        </Stack>
      </div>
    </main>
  );
}
