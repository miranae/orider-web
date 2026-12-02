import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import { RouteTabNav } from "../../components/TabNav";
import LoadingSkeleton from "../../components/redesign/states/LoadingSkeleton";
import { Text } from "../../theme/components";
import "../../components/settings/gear-page.css";
import { isEmbeddableAthleteId } from "../hubNavigation";
import EmbeddedSurfaceState from "./EmbeddedSurfaceState";
import HubSurfaceFrame, { type HubSurfaceProps } from "./HubSurfaceFrame";

const AthletePage = lazy(() => import("../../pages/AthletePage"));
const YearRecapPage = lazy(() => import("../../pages/YearRecapPage"));
const PaneEquipment = lazy(() => import("../../components/settings/PaneEquipment").then(module => ({ default: module.PaneEquipment })));

/** 모르는 하위 경로는 프로필 첫 화면으로 돌린다. 언어·선수는 바깥 라우트 값이다. */
function AthleteProfileRedirect() {
  const { lang, userId } = useParams();
  return <Navigate replace to={`/${lang ?? "ko"}/embed/athlete/${encodeURIComponent(userId ?? "")}`} />;
}

/** 내 프로필이면 웹의 `/athlete/me` 해석과 같게 넘긴다 — 임베드 밖 `/athlete/me` 로 다시 가지 않게 한다. */
function AthleteProfileIndex() {
  const { userId } = useParams();
  const { user } = useAuth();
  const { t } = useTranslation("common");
  // 예약 경로(`me`)·잘못된 ID 는 열지 않는다 — 앱은 남의 uid 만 넘긴다.
  if (!isEmbeddableAthleteId(userId)) return <EmbeddedSurfaceState title={t("nav.profile")} message={t("embeddedStatus.profileNotFound")} />;
  const own = !!user && !user.isAnonymous && user.uid === userId;
  return <AthletePage meUserId={own ? userId : undefined} />;
}

type OwnProfileSubpage = "records" | "gear";

/**
 * 내 프로필의 웹 전용 하위 화면(「연간 기록」 `/athlete/me/records`·「장비」 `/athlete/me/gear`).
 * 앱에 대응 화면이 없어 같은 임베드 안에서 그린다(#2041·#2066).
 * 소유자(로그인 uid == 경로 uid)만 연다 — 남의 프로필이면 프로필 첫 화면으로 돌린다.
 */
function OwnProfileSubpageFrame({ active, children }: { active: OwnProfileSubpage; children: ReactNode }) {
  const { lang, userId } = useParams();
  const { user } = useAuth();
  const { t } = useTranslation("athlete");
  const own = isEmbeddableAthleteId(userId) && !!user && !user.isAnonymous && user.uid === userId;
  if (!own) return <Navigate replace to={`/${lang ?? "ko"}/embed/athlete/${encodeURIComponent(userId ?? "")}`} />;
  return <>
    {/* 앱에는 WebView 뒤로 가기가 없어 프로필로 돌아갈 길을 화면에 둔다 — 내 프로필과 같은 탭 줄(현재 화면 활성).
        프로필·기록·장비는 이 임베드 안에서, 운동일지·친구는 앱 화면으로 연다(hubNavigation). */}
    <div data-testid="P0-3" className="embedded-own-tabs"><RouteTabNav tabs={[
      { to: "/athlete/me", label: t("self.overview"), end: true },
      ...(["activities", "records", "friends", "gear"] as const).map(target => ({
        to: `/athlete/me/${target}`, label: t(`self.${target}`), specId: "P0-3-1",
        ...(target === active ? { activePaths: [`/embed/athlete/${userId}/${target}`] } : {}),
      })),
    ]} /></div>
    {children}
  </>;
}

/** 내 프로필 「장비」 — 웹 `/athlete/me/gear` 의 장비 패널을 프로필과 같은 폭으로 그린다(#2066). */
function OwnGearPage() {
  const { t } = useTranslation("settings");
  // 허브 표면이 이미 <main> 이라 겹치지 않게 section 으로 둔다.
  return (
    <section className="gear-page space-y-4">
      <Text as="h1" variant="pageTitle">{t("nav.equipmentLabel")}</Text>
      <Suspense fallback={<LoadingSkeleton kind="card" />}><PaneEquipment /></Suspense>
    </section>
  );
}

/**
 * 앱 선수 프로필: 웹 선수 프로필(`/athlete/:userId`)을 그대로 그린다 — 친구 요청·구독 버튼 포함.
 * 프로필 밖 링크(활동·다른 선수·클럽 등)는 `navigation.openNative` 로 앱에 넘긴다(hubNavigation).
 * 뒤로가기·닫기는 앱 화면이 맡는다.
 */
export default function AthleteProfileSurface(props: HubSurfaceProps) {
  const { t } = useTranslation("common");
  return (
    <HubSurfaceFrame {...props} title={t("nav.profile")} testId="embedded-athlete-profile">
      <Routes>
        <Route index element={<AthleteProfileIndex />} />
        <Route path="records" element={<OwnProfileSubpageFrame active="records"><YearRecapPage /></OwnProfileSubpageFrame>} />
        <Route path="gear" element={<OwnProfileSubpageFrame active="gear"><OwnGearPage /></OwnProfileSubpageFrame>} />
        <Route path="*" element={<AthleteProfileRedirect />} />
      </Routes>
    </HubSurfaceFrame>
  );
}
