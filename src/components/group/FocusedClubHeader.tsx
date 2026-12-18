import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { clearFocusedClub, meetingAppLink, type FocusedClub } from "../../features/group/focusedClub";
import { appendMeetingInviteForExternalBrowser } from "../../features/group/meetingInviteEntry";
import { useGroup } from "../../hooks/useGroup";
import { useInPlaceSignIn } from "../../hooks/useInPlaceSignIn";
import { logClientError } from "../../services/errorLogger";
import { getPublicClub, PublicClubUnavailable } from "../../services/publicClubs";
import { Button, Text, buttonClass } from "../../theme/components";
import { LocalizedLink } from "../LocalizedLink";

export default function FocusedClubHeader({ focus }: { focus: FocusedClub }) {
  const { t } = useTranslation("clubMeeting");
  const { user, loading } = useAuth();
  const { login, pending, failed } = useInPlaceSignIn();
  const { lang } = useParams();
  const { groupId, meetingId } = focus;
  const uid = user?.isAnonymous ? undefined : user?.uid;
  const { group } = useGroup(uid ? groupId : undefined);
  const [publicName, setPublicName] = useState<string>();
  const agent = navigator.userAgent;
  const clubPath = `/club/${encodeURIComponent(groupId)}`;
  const meetingPath = meetingId ? `${clubPath}/meetings/${encodeURIComponent(meetingId)}` : null;
  const browserPath = meetingId ? `/${lang === "en" ? "en" : "ko"}/m/${encodeURIComponent(groupId)}/${encodeURIComponent(meetingId)}` : `/${lang ?? "ko"}${clubPath}`;
  const appLink = meetingId ? meetingAppLink(groupId, meetingId, agent) : null;

  useEffect(() => {
    if (uid) return;
    const controller = new AbortController();
    void getPublicClub(groupId, controller.signal).then(club => {
      if (!controller.signal.aborted) setPublicName(club.name);
    }).catch(error => {
      if (!controller.signal.aborted && !(error instanceof PublicClubUnavailable)) {
        logClientError("FocusedClubHeader.loadPublicClub", error, { groupId });
      }
    });
    return () => controller.abort();
  }, [groupId, uid]);

  const openExternalBrowser = () => {
    const destination = appendMeetingInviteForExternalBrowser(new URL(browserPath, window.location.origin));
    window.location.assign(`kakaotalk://web/openExternal?url=${encodeURIComponent(destination.href)}`);
  };

  const openApp = () => {
    if (!appLink) return;
    const fallback = appLink.fallback;
    if (fallback) {
      const stop = () => {
        window.clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("pagehide", stop);
      };
      const onVisibilityChange = () => { if (document.hidden) stop(); };
      const timer = window.setTimeout(() => {
        stop();
        if (!document.hidden) window.location.assign(fallback);
      }, 1800);
      document.addEventListener("visibilitychange", onVisibilityChange);
      window.addEventListener("pagehide", stop, { once: true });
    }
    window.location.assign(appLink.href);
  };

  return (
    <header className="shrink-0 border-b border-[var(--line)] bg-[var(--bg-1)]">
      <div className="site-shell site-shell--padded flex items-center justify-between gap-2 flex-wrap py-2">
        <LocalizedLink to={clubPath}>
          <Text as="span" variant="subtitle">{(uid ? group?.name : publicName) ?? t("focusedClub.club")}</Text>
        </LocalizedLink>
        <nav className="flex items-center flex-wrap gap-2" aria-label={t("focusedClub.club")}>
          {meetingPath && <LocalizedLink to={meetingPath} className={buttonClass({ variant: "ghost", size: "sm", touchHeight: true })}>{t("focusedClub.meeting")}</LocalizedLink>}
          {appLink && <Button variant="secondary" size="sm" touchHeight onClick={openApp}>{t("focusedClub.openApp")}</Button>}
          {/kakaotalk/i.test(agent) && (
            <Button variant="secondary" size="sm" touchHeight onClick={openExternalBrowser}>
              {t("focusedClub.openBrowser")}
            </Button>
          )}
          {!loading && !uid && <Button variant="secondary" size="sm" touchHeight loading={pending} onClick={() => void login()}>{t("focusedClub.signIn")}</Button>}
          <LocalizedLink to="/" onClick={clearFocusedClub} className={buttonClass({ variant: "ghost", size: "sm", touchHeight: true })}>{t("focusedClub.fullSite")}</LocalizedLink>
        </nav>
        {failed && <Text role="alert">{t("common:auth.loginFailed")}</Text>}
      </div>
    </header>
  );
}
