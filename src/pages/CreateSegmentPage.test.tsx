import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDocs } from "firebase/firestore";
import { Link, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockSignInWithPopup, resetAllMocks, setCallableImplementation, setCollectionDocs, setDocData } from "../__tests__/mocks/firebase";
import { renderWithProviders } from "../__tests__/utils/renderWithProviders";
import { LocaleRoot } from "../components/i18n/LocaleRoot";
import CreateSegmentPage from "./CreateSegmentPage";

describe("CreateSegmentPage", () => {
  beforeEach(() => {
    resetAllMocks();
    mockSignInWithPopup.mockClear();
  });

  it("shows a sign-in CTA instead of redirecting signed-out visitors", async () => {
    renderWithProviders(<CreateSegmentPage />, {
      authenticated: false,
      route: "/segment/create",
    });

    expect(await screen.findByText("로그인 후 세그먼트를 만들 수 있습니다")).toBeInTheDocument();
    expect(screen.getByText("내 활동에서 구간을 선택해야 하므로 먼저 로그인해 주세요.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "로그인" }));
    fireEvent.click(await screen.findByTestId("A1-1-1"));

    expect(mockSignInWithPopup).toHaveBeenCalledTimes(1);
  });

  it.each(["", "   ", undefined])("shows a meaningful picker title for blank description %s", async description => {
    setCollectionDocs("activities", [{ id: "unnamed", userId: "test-uid", deletedAt: null, description, startTime: 1700000000000, summary: {distance:1000,ridingTimeMillis:600000,elevationGain:20} }]);
    renderWithProviders(<CreateSegmentPage />, {authenticated:true,route:"/segment/create"});
    const title = await screen.findByText("이름 없는 활동");
    expect(title.closest("a")).toHaveAttribute("href","/ko/segment/create?activityId=unnamed");
  });

  it("lets signed-in users choose an activity when activityId is missing", async () => {
    setCollectionDocs("activities", [
      {
        id: "ride-1",
        userId: "test-uid",
        deletedAt: null,
        description: "남산 리커버리",
        startTime: new Date("2026-07-01T09:00:00Z").getTime(),
        summary: {
          distance: 12400,
          ridingTimeMillis: 2_400_000,
          elevationGain: 320,
        },
        thumbnailTrack: "",
      },
    ]);

    renderWithProviders(<CreateSegmentPage />, {
      authenticated: true,
      route: "/segment/create",
    });

    expect(await screen.findByText("세그먼트는 GPS 활동의 일부 구간으로 만듭니다. 먼저 기준이 될 활동을 선택하세요.")).toBeInTheDocument();
    const activityLink = await screen.findByText("남산 리커버리");

    expect(activityLink.closest("a")?.getAttribute("href")).toMatch(/\/segment\/create\?activityId=ride-1$/);
    expect(screen.queryByText("활동을 선택한 후 세그먼트를 만들 수 있습니다.")).not.toBeInTheDocument();
  });

  it("re-reads the activity picker when its failure message itself is tapped", async () => {
    setCollectionDocs("activities", [{ id: "ride-1", userId: "test-uid", deletedAt: null, description: "다시 읽은 활동", startTime: 1700000000000, summary: { distance: 1000, ridingTimeMillis: 600000, elevationGain: 20 } }]);
    vi.mocked(getDocs).mockRejectedValueOnce(new Error("offline"));
    renderWithProviders(<CreateSegmentPage />, { authenticated: true, route: "/segment/create" });
    const failure = await screen.findByText("활동 목록을 불러오지 못했습니다");
    expect(failure.closest("button")).not.toBeNull();
    fireEvent.click(failure);
    expect(await screen.findByText("다시 읽은 활동")).toBeInTheDocument();
  });

  it("reloads streams when the load-failure message is tapped, but keeps 'no GPS' as plain text", async () => {
    setDocData("activities/ride-1", { userId: "test-uid", description: "스트림 활동", startTime: 1700000000000 });
    let calls = 0;
    setCallableImplementation("getActivityStreamsForSegment", () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("boom"), { code: "functions/unavailable" });
      return { data: { latlng: [] } };
    });
    renderWithProviders(<CreateSegmentPage />, { authenticated: true, route: "/segment/create?activityId=ride-1" });
    const failure = await screen.findByText(/스트림 로드 실패/);
    expect(failure.closest("button")).not.toBeNull();
    fireEvent.click(failure);
    await waitFor(() => expect(calls).toBe(2));
    const noGps = await screen.findByText("이 활동에 GPS 데이터가 없습니다");
    expect(noGps.closest("button")).toBeNull();
  });

  describe("cancel returns to where the user came from", () => {
    const routes = (
      <Routes>
        <Route path="/:lang/activity/:id" element={<Link to="/ko/segment/create?activityId=ride-1">세그먼트 만들기</Link>} />
        <Route path="/:lang/segment/create" element={<CreateSegmentPage />} />
        <Route path="/:lang/explore/segments" element={<p>세그먼트 목록 화면</p>} />
      </Routes>
    );
    beforeEach(() => {
      setDocData("activities/ride-1", { userId: "test-uid", description: "스트림 활동", startTime: 1700000000000 });
      setCallableImplementation("getActivityStreamsForSegment", () => ({ data: { latlng: [] } }));
    });

    it("goes back to the activity detail it was opened from", async () => {
      renderWithProviders(routes, { authenticated: true, route: "/ko/activity/ride-1" });
      fireEvent.click(screen.getByRole("link", { name: "세그먼트 만들기" }));
      fireEvent.click(await screen.findByRole("button", { name: "취소" }));
      expect(await screen.findByRole("link", { name: "세그먼트 만들기" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "취소" })).toBeNull();
      expect(screen.queryByText("세그먼트 목록 화면")).toBeNull();
    });

    it("falls back to the segment list when opened directly by address", async () => {
      renderWithProviders(routes, { authenticated: true, route: "/ko/segment/create?activityId=ride-1" });
      fireEvent.click(await screen.findByRole("button", { name: "취소" }));
      expect(await screen.findByText("세그먼트 목록 화면")).toBeInTheDocument();
    });

    // App.tsx 처럼 LocaleRoot 를 거쳐야 접두어 없는 주소의 replace 리다이렉트가 재현된다.
    const localizedRoutes = (
      <Routes>
        <Route path="/:lang" element={<LocaleRoot />}>
          <Route path="activity/:id" element={<Link to="/ko/segment/create?activityId=ride-1">세그먼트 만들기</Link>} />
          <Route path="segment/create" element={<CreateSegmentPage />} />
          <Route path="explore/segments" element={<p>세그먼트 목록 화면</p>} />
          <Route path="*" element={null} />
        </Route>
      </Routes>
    );

    it.each(["/segment/create?activityId=ride-1", "/ko/segment/create?activityId=ride-1"])(
      "falls back to the segment list after entering by address %s",
      async route => {
        renderWithProviders(localizedRoutes, { authenticated: true, router: "browser", route });
        fireEvent.click(await screen.findByRole("button", { name: "취소" }));
        expect(await screen.findByText("세그먼트 목록 화면")).toBeInTheDocument();
      },
    );

    it("goes back to the in-app screen with browser history", async () => {
      renderWithProviders(localizedRoutes, { authenticated: true, router: "browser", route: "/activity/ride-1" });
      fireEvent.click(await screen.findByRole("link", { name: "세그먼트 만들기" }));
      fireEvent.click(await screen.findByRole("button", { name: "취소" }));
      expect(await screen.findByRole("link", { name: "세그먼트 만들기" })).toBeInTheDocument();
      expect(screen.queryByText("세그먼트 목록 화면")).toBeNull();
    });
  });

  it("disables activities without distance or route and still reaches older ones", async () => {
    const row = (id: string, over: Record<string, unknown> = {}) => ({ id, data: () => ({ description: id, startTime: 1700000000000, type: "ride", summary: { distance: 1000, elevationGain: 0 }, thumbnailTrack: "abc", ...over }) });
    const firstPage = Array.from({ length: 20 }, (_, i) => i % 2
      ? row(`거리없음-${i}`, { summary: { distance: 0 } })
      : row(`실내-${i}`, { type: "VirtualRide", thumbnailTrack: "" }));
    vi.mocked(getDocs)
      .mockResolvedValueOnce({ docs: firstPage } as never)
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ docs: [row("남산 라이딩")] } as never);
    renderWithProviders(<CreateSegmentPage />, { authenticated: true, route: "/segment/create" });

    expect((await screen.findByText("거리없음-1")).closest("a")).toBeNull();
    expect(screen.getByText("실내-0").closest("a")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "이전 활동 더 보기" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("이전 활동을 불러오지 못했습니다");
    expect(screen.getByText("거리없음-1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "이전 활동 더 보기" }));
    expect((await screen.findByText("남산 라이딩")).closest("a")).toHaveAttribute("href", "/ko/segment/create?activityId=%EB%82%A8%EC%82%B0%20%EB%9D%BC%EC%9D%B4%EB%94%A9");
    expect(screen.queryByRole("button", { name: "이전 활동 더 보기" })).toBeNull();
  });
});
