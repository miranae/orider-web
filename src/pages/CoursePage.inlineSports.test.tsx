import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
vi.mock("firebase/auth", () => ({
  getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
  onAuthStateChanged: (_auth: unknown, callback: () => void) => { callback(); return () => {}; },
}));
const courseReadState = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock("../features/courses/courseDetailAsset", async () => {
  const { doc, onSnapshot } = await import("firebase/firestore");
  return { subscribeCourseDetail: (services: { firestore: Parameters<typeof doc>[0] }, id: string, onData: (value: unknown) => void, onError: (error: Error) => void) =>
    courseReadState.error ? (queueMicrotask(() => onError(courseReadState.error!)), () => {}) :
      onSnapshot(doc(services.firestore, "courses", id), (snapshot) => onData(snapshot.exists() ? { id, ...snapshot.data() } : null), onError) };
});
// 계정 전환 테스트용 — 렌더마다 새 객체를 주면 user 를 의존하는 효과가 매번 다시 돈다. uid 별로 같은 값을 준다.
const authState = vi.hoisted(() => {
  const values = new Map<string, unknown>();
  const signIn = () => {};
  return { uid: "owner", value(uid: string) {
    if (!values.has(uid)) values.set(uid, { user: { uid }, profile: { weightKg: 70, ftp: 250, isAdmin: uid === "admin" }, loading: false, profileLoading: false, signIn });
    return values.get(uid);
  } };
});
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => authState.value(authState.uid) }));
import { setDocData, setCallableImplementation, simulateLogin } from "../__tests__/mocks/firebase";
vi.mock("react-router-dom", async (importOriginal) => ({ ...(await importOriginal<typeof import("react-router-dom")>()), useParams: () => ({ courseId: "course-climb", lang: "ko" }) }));
vi.mock("../hooks/useGear", () => ({ useGear: () => ({ items: [], loading: false }) }));
vi.mock("../hooks/usePdc", () => ({ usePdc: () => ({ pdc: null, status: "ready" }) }));
vi.mock("../hooks/useCourseAnalysis", () => ({ useCourseAnalysis: () => ({ envelope: null }), courseAnalysisNoteKey: vi.fn() }));
vi.mock("./LabPage", () => ({ default: () => <div>Preparation calculator</div> }));
vi.mock("../features/courses/CourseRidePlanSection", () => ({ CourseRidePlanSection: () => null }));
vi.mock("@shared/sim/climbPrediction", () => ({ predictClimb: () => ({ totalSec: 744, sustainablePowerW: 280, wattsPerKg: 4.12, source: "pdc" }), formatClimbDuration: () => "12:24" }));
vi.mock("../components/RouteMap", () => ({
  default: ({ markerPosition }: { markerPosition?: [number, number] | null }) =>
    markerPosition ? <output data-testid="course-map-marker">{JSON.stringify(markerPosition)}</output> : null,
}));
vi.mock("../features/courses/CourseStageProfile", () => ({
  CourseStageProfile: ({ onHoverIndex }: { onHoverIndex: (index: number) => void }) =>
    <button onMouseEnter={() => onHoverIndex(1)}>Hover midpoint</button>,
}));
import CoursePage from "./CoursePage";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import { ToastProvider } from "../contexts/ToastContext";
import { DialogProvider } from "../contexts/DialogContext";
import i18n from "i18next";
import courseKo from "../i18n/resources/ko/course.json";
import appSiteAssociationRaw from "../../public/.well-known/apple-app-site-association?raw";

// 종목 태그(#2230): 상세의 연필·편집 탭(인라인 편집)에서도 종목을 바꿀 수 있어야 한다 — 별도 편집 화면에만 있으면
// 기존 편집 동선에서 못 고친다(PR #2237 리뷰).
describe("course inline edit sport tag (#2230)", () => {
  beforeEach(() => { courseReadState.error = null; void i18n.changeLanguage("ko"); authState.uid = "owner"; simulateLogin({ uid: "owner" }); });

  function renderOwnCourse(sports?: string[]) {
    setDocData("courses/course-climb", {
      name: "Climbing course", description: "", creatorId: "owner", creatorNickname: "Me", source: "orider",
      polyline: "", distance: 10000, elevationGain: 400, averageGrade: 4, maximumGrade: 8,
      regions: [], tags: [], climbs: [], photos: [], createdAt: 1, likeCount: 0, viewCount: 0,
      ...(sports ? { sports } : {}),
    });
    render(<DialogProvider><ToastProvider><MemoryRouter initialEntries={["/ko/course/course-climb"]}><CoursePage /></MemoryRouter></ToastProvider></DialogProvider>);
  }

  it("연필로 열면 저장된 종목이 골라져 있고, 바꿔 저장하면 sports 를 함께 보낸다", async () => {
    const calls: unknown[] = [];
    setCallableImplementation("updateMyCourse", (data) => { calls.push(data); return { data: { ok: true } }; });
    renderOwnCourse(["bike"]);
    await screen.findByText("Climbing course");
    fireEvent.click(screen.getAllByRole("button", { name: courseKo["button.edit"] })[0]!);

    const group = await screen.findByRole("combobox", { name: courseKo["edit.sports"] });
    expect(group).toHaveValue("bike");
    fireEvent.change(group, { target: { value: "run" } });
    fireEvent.click(screen.getByRole("button", { name: courseKo["button.save"] }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ courseId: "course-climb", name: "Climbing course", sports: ["run"] });
  });

  it("태그가 없는 코스는 '둘 다'로 열리고, 그대로 저장하면 sports: null(칸 지움)을 보낸다", async () => {
    const calls: unknown[] = [];
    setCallableImplementation("updateMyCourse", (data) => { calls.push(data); return { data: { ok: true } }; });
    renderOwnCourse();
    await screen.findByText("Climbing course");
    fireEvent.click(screen.getAllByRole("button", { name: courseKo["button.edit"] })[0]!);

    const group = await screen.findByRole("combobox", { name: courseKo["edit.sports"] });
    expect(group).toHaveValue("both");
    fireEvent.click(screen.getByRole("button", { name: courseKo["button.save"] }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ sports: null });
  });
});

describe("앱 안 코스 상세", () => {
  beforeEach(() => {
    void i18n.changeLanguage("ko"); simulateLogin({ uid: "owner" });
    setDocData("courses/course-climb", {
      name: "Climbing course", description: "", creatorId: "owner", creatorNickname: "Me", source: "orider",
      polyline: "", distance: 10000, elevationGain: 400, averageGrade: 4, maximumGrade: 8,
      regions: [], tags: [], climbs: [], photos: [], createdAt: 1, likeCount: 0, viewCount: 0,
    });
    window.history.replaceState(null, "", "/ko/embed/courses/course-climb?contractVersion=1");
  });
  afterEach(() => { window.history.replaceState(null, "", "/"); });

  it("GPX 는 외부 브라우저로 열고 공유에는 일반 코스 주소를 쓴다", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<EmbeddedNavigationContext.Provider value={() => {}}><DialogProvider><ToastProvider>
      <MemoryRouter initialEntries={["/ko/embed/courses/course-climb"]}><CoursePage /></MemoryRouter>
    </ToastProvider></DialogProvider></EmbeddedNavigationContext.Provider>);
    const gpx = await screen.findByRole("link", { name: courseKo["button.exportInBrowser"] });
    expect(gpx).toHaveAttribute("data-embedded-open-external");
    const gpxPath = new URL(gpx.getAttribute("href")!).pathname;
    expect(gpxPath).toBe("/ko/courses/course-climb");
    // 앱 링크 등록 경로에 걸리면 브라우저가 아니라 앱이 다시 받는다(Android 도 코스 경로는 같다).
    const { applinks } = JSON.parse(appSiteAssociationRaw) as { applinks: { details: { paths: string[] }[] } };
    const appLinkPaths = applinks.details.flatMap((detail) => detail.paths);
    expect(appLinkPaths.filter((pattern) => gpxPath.startsWith(pattern.replace(/\*$/, "")))).toEqual([]);
    expect(screen.queryByRole("button", { name: courseKo["button.export"] })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: courseKo["button.share"] }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    expect(writeText.mock.calls[0]![0]).toContain("/ko/course/course-climb");
    expect(writeText.mock.calls[0]![0]).not.toContain("/embed/");
  });
});
