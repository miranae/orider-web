import DelegatedMeetingsPage from "../../src/pages/group/DelegatedMeetingsPage";
import type { CSSProperties, ReactNode } from "react";
import MobileTabBar from "../../src/components/mobile/MobileTabBar";
import { createRoot } from "react-dom/client";
import { EmbeddedLinkRouter } from "../../src/embedded/EmbeddedLinkRouter";
import { EmbeddedNavigationContext } from "../../src/embedded/EmbeddedNavigationContext";
import EventDetailSurface from "../../src/embedded/surfaces/EventDetailSurface";
import ClubDetailSurface from "../../src/embedded/surfaces/ClubDetailSurface";
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import { OriderThemeProvider } from "../../src/theme";
import { ThemeProvider } from "../../src/contexts/ThemeContext";
import { FirebaseServicesProvider, type FirebaseServices } from "../../src/contexts/FirebaseServicesContext";
import ClubHomePage from "../../src/pages/group/ClubHomePage";
import ClubMeetingPage from "../../src/pages/group/ClubMeetingPage";
import GroupCard from "../../src/components/group/GroupCard";
import { english, group, services } from "./club-meeting-entry-hooks";
import ko from "../../src/i18n/resources/ko/group.json";
import en from "../../src/i18n/resources/en/group.json";
import koEvent from "../../src/i18n/resources/ko/event.json";
import enEvent from "../../src/i18n/resources/en/event.json";
import koMeeting from "../../src/i18n/resources/ko/clubMeeting.json";
import enMeeting from "../../src/i18n/resources/en/clubMeeting.json";
import koCommon from "../../src/i18n/resources/ko/common.json";
import enCommon from "../../src/i18n/resources/en/common.json";
import "../../src/index.css";
import "../../src/theme/generated.css";
import "../../src/theme/components/components.css";
import "../../src/pages/group/ClubSurface.css";
import "../../src/embedded/embedded.css";
const lang = english ? "en" : "ko";
await i18next.init({ lng: lang, resources: { ko: { group: ko, event: koEvent, common: koCommon, clubMeeting: koMeeting }, en: { group: en, event: enEvent, common: enCommon, clubMeeting: enMeeting } }, interpolation: { escapeValue: false } });
function Position() { const l = useLocation(); return <output data-testid="flow-location" hidden>{l.pathname}</output>; }
function Clubs() { return <><h1>{english ? "My clubs" : "내 클럽"}</h1><GroupCard group={group} showMyRole /></>; }
function EmbeddedClubFixture() {
  const navigate = useNavigate();
  return <EmbeddedNavigationContext.Provider value={path => {
    const meeting = /^\/(ko|en)\/club\/fixture\/meetings\/(created)$/.exec(path);
    if (!meeting) throw new Error(`Unexpected host navigation: ${path}`);
    // The app opens the meeting's dedicated event surface after receiving the web path.
    navigate(`/${meeting[1]}/embed/event/meeting/fixture/${meeting[2]}`);
  }}>
    <EmbeddedLinkRouter><ClubDetailSurface retryKey={0} onReady={() => {}} onError={code => { throw new Error(code); }} /></EmbeddedLinkRouter>
  </EmbeddedNavigationContext.Provider>;
}
function EmbeddedEventFixture() {
  const navigate = useNavigate();
  return <EmbeddedNavigationContext.Provider value={path => {
    const meeting = /^\/(ko|en)\/club\/fixture\/meetings\/(created)$/.exec(path);
    if (!meeting) throw new Error(`Unexpected event host navigation: ${path}`);
    navigate(`/${meeting[1]}/embed/event/${meeting[2]}/meeting/fixture/${meeting[2]}`);
  }}>
    <EmbeddedLinkRouter><EventDetailSurface retryKey={0} onReady={() => {}} onError={code => { throw new Error(code); }} /></EmbeddedLinkRouter>
  </EmbeddedNavigationContext.Provider>;
}
const options = new URLSearchParams(location.search);
const embedded = options.has("embed");
function FixtureShell({ children }: { children: ReactNode }) {
  const shell = <div className="site-shell site-shell--padded">{children}</div>;
  if (embedded) {
    // The native bootstrap supplies the surface colors and bottom inset.
    const hostStyle = {
      "--orider-host-bg": "var(--bg-0)",
      "--orider-host-surface": "var(--bg-1)",
      "--orider-host-text-primary": "var(--ink-0)",
      "--orider-host-text-secondary": "var(--ink-2)",
      "--orider-host-accent": "var(--accent)",
      "--orider-host-safe-bottom": "34px",
    } as CSSProperties;
    return <div className="orider-embedded-root" style={hostStyle}>{shell}</div>;
  }
  if (!options.has("mobile-shell")) return shell;
  return (
    <div className="flex h-dvh flex-col">
      <main className="site-main relative z-0 flex-1 overflow-x-hidden overflow-y-auto">{shell}</main>
      <MobileTabBar active="club" />
    </div>
  );
}
const rootPath = embedded ? `/${lang}/embed/clubs/${group.id}` : `/${lang}/club/${group.id}`;
const convertedEmbedPath = options.has("converted") && embedded
  ? (options.has("event-embed") ? `/${lang}/embed/event/departure/meeting/fixture/departure` : `${rootPath}/meetings/departure`)
  : undefined;
const entryPath = convertedEmbedPath ?? (options.has("delegate-list") ? `/${lang}/meetings/delegated` : options.has("lara") ? rootPath : options.has("departure") ? (`/${lang}/club/fixture/meetings/` + (options.has("follow-up") ? "new?from=departure&purpose=indoor" : `departure${location.hash}`)) : options.has("past") ? `${rootPath}/meetings/past` : embedded ? `${rootPath}/meetings/new` : `/${lang}/clubs`);
const resume = options.get("resume");
history.replaceState({ idx: 0 }, "", resume?.startsWith(rootPath + "/meetings/") ? resume : entryPath);
createRoot(document.getElementById("root")!).render(
  <ThemeProvider><OriderThemeProvider><FirebaseServicesProvider services={services as unknown as FirebaseServices}>
    <I18nextProvider i18n={i18next}><BrowserRouter><FixtureShell><Position /><Routes>
      <Route path="/:lang/meetings/delegated/:meetingId?" element={<DelegatedMeetingsPage />} />
      <Route path="/:lang/clubs" element={<Clubs />} />
      <Route path="/:lang/club/:groupId" element={<ClubHomePage />} />
      <Route path="/:lang/club/:groupId/meetings/new" element={<ClubMeetingPage mode="new" />} />
      <Route path="/:lang/club/:groupId/meetings/:meetingId/edit" element={<ClubMeetingPage mode="edit" />} />
      <Route path="/:lang/club/:groupId/meetings/:meetingId" element={<ClubMeetingPage />}  />
      <Route path="/:lang/embed/clubs/:groupId/*" element={<EmbeddedClubFixture />} />
      <Route path="/:lang/embed/event/:eventId/*" element={<EmbeddedEventFixture />} />
      <Route path="/:lang/embed/event/meeting/:groupId/:meetingId" element={<ClubMeetingPage />} />
    </Routes></FixtureShell></BrowserRouter></I18nextProvider>
  </FirebaseServicesProvider></OriderThemeProvider></ThemeProvider>,
);
