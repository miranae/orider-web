import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../contexts/AuthContext";
import { logClientError } from "../services/errorLogger";
import { isHandoffBlocked, readScreenLoginRequest, signInScreen } from "../services/screenLogin";
import { isSignInCancelled } from "../utils/signInCancelled";
import { Alert, Button, Card, Spinner, Stack, Text } from "../theme/components";

/** PC 화면 로그인 확인(`/:lang/screen-login`). 누르기 전에는 아무것도 넘기지 않는다. */
export default function ScreenLoginPage() {
  const { t } = useTranslation("auth");
  const [params] = useSearchParams();
  const request = readScreenLoginRequest(params);
  const { user, profile, loading, signIn, logout } = useAuth();
  const [checked, setChecked] = useState<{ uid: string; blocked: boolean } | null>(null);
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
    setErrorKey(null);
    if (!user) return;
    let active = true;
    isHandoffBlocked(user).then(
      (blocked) => { if (active) setChecked({ uid: user.uid, blocked }); },
      (error: unknown) => {
        logClientError("ScreenLoginPage.session", error);
        if (active) setErrorKey("screenLogin.failed");
      },
    );
    return () => { active = false; };
  }, [user]);

  const confirm = async () => {
    if (!request || !user) return;
    setBusy(true);
    setErrorKey(null);
    try {
      await signInScreen(request, user.uid);
      // 페이지 이동 중 — busy 유지
    } catch (error) {
      logClientError("ScreenLoginPage.confirm", error);
      const code = (error as { code?: string } | null)?.code;
      setErrorKey(code === "functions/failed-precondition" ? "screenLogin.reauth"
        : code === "functions/permission-denied" ? "screenLogin.blocked" : "screenLogin.failed");
      setBusy(false);
    }
  };

  const switchAccount = async () => {
    try {
      await logout();
      openSignIn();
    } catch (error) {
      logClientError("ScreenLoginPage.logout", error);
      setErrorKey("screenLogin.failed");
    }
  };

  const session = user && checked?.uid === user.uid ? checked : null;
  const account = [...new Set([profile?.nickname || user?.displayName, user?.email].filter(Boolean))].join(" · ");

  return (
    <main data-testid="A3-1" className="mx-auto max-w-sm p-4">
      <Card>
        <Stack gap="var(--space-3)">
          <Text as="h1" variant="pageTitle" tone="primary">{title}</Text>
          {!request ? (
            <Alert data-testid="A3-1-5">{t("screenLogin.invalid")}</Alert>
          ) : loading || (user && !session && !errorKey) ? (
            <Spinner />
          ) : !user ? (
            <>
              <Text as="p" variant="body">{t("screenLogin.signedOut")}</Text>
              <Button data-testid="A3-1-1" variant="primary" size="lg" block onClick={openSignIn}>{t("screenLogin.signIn")}</Button>
            </>
          ) : (
            <>
              {session?.blocked ? (
                <Alert variant="warning" data-testid="A3-1-4">{t("screenLogin.blocked")}</Alert>
              ) : (
                <>
                  <Stack gap="var(--space-1)">
                    <Text as="p" variant="bodySmall" tone="tertiary">{t("screenLogin.account")}</Text>
                    <Text as="p" variant="bodyLarge" tone="primary">{account || t("screenLogin.unnamed")}</Text>
                  </Stack>
                  <Text as="p" variant="body">{t("screenLogin.description")}</Text>
                  <Button data-testid="A3-1-2" variant="primary" size="lg" block loading={busy} disabled={busy || !session}
                    onClick={() => { void confirm(); }}>{t("screenLogin.confirm")}</Button>
                </>
              )}
              {errorKey && <Alert variant="warning">{t(errorKey)}</Alert>}
              <Button data-testid="A3-1-3" variant="secondary" block disabled={busy}
                onClick={() => { void switchAccount(); }}>{t("screenLogin.other")}</Button>
            </>
          )}
        </Stack>
      </Card>
    </main>
  );
}
