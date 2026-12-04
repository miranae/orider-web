import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/AuthContext";
import LoadingSkeleton from "../../components/redesign/states/LoadingSkeleton";
import { Text } from "../../theme/components";
import "../../components/settings/gear-page.css";
import { isEmbeddableAthleteId, ownProfileTabForSubpath, type OwnProfileTab } from "../hubNavigation";
import OwnProfileTabRow from "./OwnProfileTabRow";
import EmbeddedSurfaceState from "./EmbeddedSurfaceState";
import HubSurfaceFrame, { type HubSurfaceProps } from "./HubSurfaceFrame";

const AthletePage = lazy(() => import("../../pages/AthletePage"));
const YearRecapPage = lazy(() => import("../../pages/YearRecapPage"));
const TrainingLogPage = lazy(() => import("../../pages/TrainingLogPage"));
const FriendsPage = lazy(() => import("../../pages/FriendsPage"));
const PaneEquipment = lazy(() => import("../../components/settings/PaneEquipment").then(module => ({ default: module.PaneEquipment })));

/**
 * 선수 프로필 임베드 첫 화면과 내 프로필 탭(`/{tab}`)을 한 라우트에서 그린다 — 탭을 바꿔도 프로필(머리·탭 줄)이
 * 다시 마운트되지 않고 아래 내용만 바뀐다(#2076). 내 프로필이면 웹의 `/athlete/me` 해석과 같게 넘긴다 —
 * 임베드 밖 `/athlete/me` 로 다시 가지 않게 한다.
 */
function AthleteProfileEntry() {
  const { lang, userId, "*": subpath } = useParams();
  const { user } = useAuth();
  const { t } = useTranslation("common");
  // 예약 경로(`me`)·잘못된 ID 는 열지 않는다 — 앱은 남의 uid 만 넘긴다.
  if (!isEmbeddableAthleteId(userId)) return <EmbeddedSurfaceState title={t("nav.profile")} message={t("embeddedStatus.profileNotFound")} />;
  const own = !!user && !user.isAnonymous && user.uid === userId;
  const tab = ownProfileTabForSubpath(subpath);
  // 모르는 하위 경로, 또는 소유자가 아닌데 내 프로필 탭(게스트·다른 선수) — 프로필 첫 화면으로 돌린다. 내 데이터는 그리지 않는다.
  if (tab === null || (tab !== "profile" && !own)) {
    return <Navigate replace to={`/${lang ?? "ko"}/embed/athlete/${encodeURIComponent(userId)}`} />;
  }
  if (!own) return <AthletePage />;
  return <AthletePage meUserId={userId} ownTabs={{
    active: tab,
    nav: <OwnProfileTabRow userId={userId} active={tab} />,
    // 탭마다 경계를 새로 만든다 — 같은 경계면 전환(transition) 중 이전 탭이 청크 도착까지 그대로 남는다.
    content: tab === "profile" ? null : <Suspense key={tab} fallback={<LoadingSkeleton kind="card" />}><OwnProfileTabContent tab={tab} /></Suspense>,
  }} />;
}

/** 내 프로필 탭 내용 — 웹 `/athlete/me/{tab}` 과 같은 화면을 그린다. 쿼리(`?import=1`·`?view=` 등)는 각 화면이 읽는다. */
function OwnProfileTabContent({ tab }: { tab: Exclude<OwnProfileTab, "profile"> }) {
  switch (tab) {
    // 탭 줄이 이미 「운동일지」다 — 제목과 코치 「계획 · 기록」 하위 탭 없이 활동 기록만 보인다.
    case "activities": return <TrainingLogPage recordsOnly />;
    case "records": return <YearRecapPage />;
    case "friends": return <FriendsPage hideTitle />;
    case "gear": return <OwnGearPage />;
  }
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
 * 내 프로필이면 머리 아래 탭 줄(프로필·운동일지·연간 기록·친구·장비)이 같은 임베드 안에서 아래 내용만 바꾼다(#2076).
 * 프로필 밖 링크(활동·다른 선수·클럽 등)는 `navigation.openNative` 로 앱에 넘긴다(hubNavigation).
 * 뒤로가기·닫기는 앱 화면이 맡는다.
 */
export default function AthleteProfileSurface(props: HubSurfaceProps) {
  const { t } = useTranslation("common");
  return (
    <HubSurfaceFrame {...props} title={t("nav.profile")} testId="embedded-athlete-profile">
      <Routes>
        <Route path="*" element={<AthleteProfileEntry />} />
      </Routes>
    </HubSurfaceFrame>
  );
}
