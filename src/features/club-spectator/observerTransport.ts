/** 옵저버 3D 팩의 Firebase 연결: 모임 코스 조회, 배경 이름, 콜러블 호출. */
import { connectFunctionsEmulator, getFunctions, httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { createClubMeetingsApi } from "../../services/clubMeetings";
import { getRuntimeConfig, isEmulatorRuntime, isFunctionsGatewayRuntime } from "../../services/runtimeConfig";
import { loadIndoorCourseBackdrop } from "../club-preparation/indoorCourseCatalog";
import { cacheStorageCache } from "../../vendor/world-observer";
import type { ObserverPackHost } from "../observer/props";

/** 임베드 화면은 승인된 콜러블 목록에 팩 함수가 없어 3D 를 제공하지 않는다. */
export function observerPackEnv(services: FirebaseServices, eventId: string): ObserverPackHost | null {
  const viewer = services.auth?.currentUser;
  if (!viewer || services.scope === "embedded") return null;
  const call = async (name: "getIndoorAssetPackCatalog" | "getIndoorAssetPackDownload", data: object) => {
    await services.ensureAppCheckReady();
    if (services.auth.currentUser !== viewer) throw new Error("account_changed");
    const functions = isFunctionsGatewayRuntime(getRuntimeConfig())
      ? services.functions : getFunctions(services.functions.app, "asia-northeast3");
    if (isEmulatorRuntime() && functions !== services.functions) {
      try { connectFunctionsEmulator(functions, "localhost", Number(import.meta.env.VITE_FUNCTIONS_EMULATOR_PORT || 5001)); }
      catch { /* 이미 연결된 인스턴스 */ }
    }
    return (await httpsCallable(functions, name)(data)).data;
  };
  return {
    userKey: viewer.uid,
    async backdropAssetId() {
      const {meeting} = await createClubMeetingsApi(services).getClubMeetingSnapshot(eventId);
      const courseId = meeting.courseSource?.kind === "builtin" ? meeting.courseSource.id : null;
      return courseId ? loadIndoorCourseBackdrop(services, courseId) : null;
    },
    env: {
      // 모델 팩(라이더·자전거)은 종류를 적지 않아도 함께 온다.
      listPacks: () => call("getIndoorAssetPackCatalog", {kinds: ["backdrop"]}),
      downloadUrl: (packId, version) => call("getIndoorAssetPackDownload", {packId, version}),
      fetch: (...args) => fetch(...args),
      cache: typeof caches === "undefined" ? null : cacheStorageCache(caches, location.origin),
    },
  };
}
