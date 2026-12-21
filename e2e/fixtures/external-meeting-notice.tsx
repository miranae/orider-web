import { initializeApp } from "firebase/app";
import { getFunctions } from "firebase/functions";
import i18next from "i18next";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { FirebaseServicesProvider, type FirebaseServices } from "../../src/contexts/FirebaseServicesContext";
import { ThemeProvider } from "../../src/contexts/ThemeContext";
import { OriderThemeProvider } from "../../src/theme";
import MyExternalNoticesPage from "../../src/pages/group/MyExternalNoticesPage";
import PublicExternalNoticePage from "../../src/pages/group/PublicExternalNoticePage";
import GroupEventsPage from "../../src/pages/group/GroupEventsPage";
import groupEn from "../../src/i18n/resources/en/group.json";
import groupKo from "../../src/i18n/resources/ko/group.json";
import { services } from "./club-meeting-entry-hooks";
import "../../src/index.css";
import "../../src/theme/generated.css";
import "../../src/theme/components/components.css";
import "../../src/pages/group/ClubSurface.css";

const app = initializeApp({ projectId: "demo-external-notice", apiKey: "fixture-key", appId: "fixture-app" });
const functions = getFunctions(app, `${location.origin}/notice-contract`);
const publicPage = /^\/(ko|en)\/external-notices\//.test(location.pathname);
const testServices = { ...services, functions, auth: { ...services.auth, currentUser: publicPage ? null : services.auth.currentUser } };
const lang = location.pathname.startsWith("/ko/") ? "ko" : "en";
await i18next.init({ lng: lang, resources: { en: { group: groupEn }, ko: { group: groupKo } }, interpolation: { escapeValue: false } });
createRoot(document.getElementById("root")!).render(
  <ThemeProvider><OriderThemeProvider><FirebaseServicesProvider services={testServices as unknown as FirebaseServices}>
    <I18nextProvider i18n={i18next}><BrowserRouter><div className="site-shell site-shell--padded"><Routes>
      <Route path="/:lang/club/:groupId/events" element={<GroupEventsPage />} />
      <Route path="/:lang/club/:groupId/external-notices" element={<MyExternalNoticesPage mode="list" />} />
      <Route path="/:lang/club/:groupId/external-notices/new" element={<MyExternalNoticesPage mode="new" />} />
      <Route path="/:lang/club/:groupId/external-notices/:noticeId/edit" element={<MyExternalNoticesPage mode="edit" />} />
      <Route path="/:lang/club/:groupId/external-notices/:noticeId/departure" element={<MyExternalNoticesPage mode="departure" />} />
      <Route path="/:lang/external-notices/:noticeId" element={<PublicExternalNoticePage />} />
    </Routes></div></BrowserRouter></I18nextProvider>
  </FirebaseServicesProvider></OriderThemeProvider></ThemeProvider>,
);
