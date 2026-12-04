import { useState } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { RideStoryPhotoPicker } from "./RideStoryPhotoPicker";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { setCollectionDocs } from "../../__tests__/mocks/firebase";

const nativePhotos = vi.hoisted(() => ({ upload: vi.fn(), load: vi.fn() }));
vi.mock("../../services/nativeActivityPhoto", async importOriginal => ({
  ...await importOriginal<typeof import("../../services/nativeActivityPhoto")>(),
  uploadNativeActivityPhoto: nativePhotos.upload, loadNativeActivityPhoto: nativePhotos.load,
}));
beforeEach(() => { nativePhotos.upload.mockReset().mockResolvedValue({}); nativePhotos.load.mockReset().mockResolvedValue(new Blob(["photo"], { type: "image/webp" })); });

vi.mock("../../features/activity/detail/photoGps", () => ({
  extractGpsFromFile: vi.fn().mockResolvedValue(null),
}));

vi.mock("../../features/activity/detail/imageResize", () => ({
  resizeImageToWebp: vi.fn().mockResolvedValue(new Blob(["webp"], { type: "image/webp" })),
}));

describe("RideStoryPhotoPicker", () => {
  it("lets riders choose either the route poster or an uploaded activity photo", async () => {
    setCollectionDocs("activities", [
      {
        id: "ride-1",
        userId: "test-uid",
        name: "한강 야간 라이딩",
        type: "Ride",
        startTime: Date.now() - 86_400_000,
        summary: {
          distance: 42195,
          elevationGain: 320,
          ridingTimeMillis: 5_400_000,
        },
        thumbnailTrack: "37.51,127.01;37.52,127.04;37.5,127.08",
      },
    ]);
    setCollectionDocs("activity_photos/ride-1/photos", [
      { id: "photo-1", url: "https://example.com/ride-photo.jpg", deletedAt: null, createdAt: 1 },
    ]);

    renderWithProviders(
      <RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />,
      { authenticated: true },
    );

    expect(await screen.findByText("한강 야간 라이딩")).toBeInTheDocument();
    expect(screen.getByText("경로 미리보기")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "경로 미리보기" })).toBeInTheDocument();

    const routePosterButton = screen.getByRole("button", { name: /경로 포스터 선택/ });
    const photoButton = screen.getByRole("button", { name: /한강 야간 라이딩 사진 1/ });

    expect(photoButton).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(routePosterButton);
    await waitFor(() => expect(routePosterButton).toHaveAttribute("aria-pressed", "true"));

    fireEvent.click(photoButton);
    await waitFor(() => expect(photoButton).toHaveAttribute("aria-pressed", "true"));
  });

  // 앱이 특정 활동에서 「이 기록으로 만들기」를 열면(?activity=) 그 활동을 먼저 고른다(#3956).
  it("preselects the activity the app opened the studio from", async () => {
    const ride = (id: string, name: string, daysAgo: number) => ({
      id, userId: "test-uid", name, type: "Ride", startTime: Date.now() - daysAgo * 86_400_000,
      summary: { distance: 20000, elevationGain: 100, ridingTimeMillis: 3_600_000 },
      thumbnailTrack: "37.51,127.01;37.52,127.04",
    });
    setCollectionDocs("activities", [ride("ride-new", "최근 라이딩", 1), ride("ride-old", "지난주 라이딩", 6)]);
    setCollectionDocs("activity_photos/ride-new/photos", [{ id: "p1", url: "https://example.com/p.jpg", deletedAt: null, createdAt: 1 }]);
    setCollectionDocs("activity_photos/ride-old/photos", []);

    renderWithProviders(
      <RideStoryPhotoPicker open userId="test-uid" preferredActivityId="ride-old" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />,
      { authenticated: true },
    );
    expect(await screen.findByText("지난주 라이딩")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: /경로 포스터 선택/ });
    await waitFor(() => expect(buttons.filter(button => button.getAttribute("aria-pressed") === "true")).toHaveLength(1));
    expect(screen.getByRole("button", { name: /최근 라이딩 사진 1/ })).toHaveAttribute("aria-pressed", "false");
  });

  it("uploads a new photo from the picker and selects it for the story", async () => {
    setCollectionDocs("activities", [
      {
        id: "ride-2",
        userId: "test-uid",
        name: "남산 업힐",
        type: "Ride",
        startTime: Date.now() - 172_800_000,
        summary: {
          distance: 18000,
          elevationGain: 540,
          ridingTimeMillis: 3_600_000,
        },
        thumbnailTrack: "37.54,126.98;37.55,126.99;37.56,127",
      },
    ]);
    setCollectionDocs("activity_photos/ride-2/photos", []);

    renderWithProviders(
      <RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />,
      { authenticated: true },
    );

    expect(await screen.findByText("남산 업힐")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /사진 업로드/ })).toBeInTheDocument();

    const input = document.querySelector('input[type="file"]');
    expect(input).toBeTruthy();
    fireEvent.change(input!, {
      target: {
        files: [new File(["photo"], "ride.jpg", { type: "image/jpeg" })],
      },
    });

    const uploadedPhoto = await screen.findByRole("button", { name: /남산 업힐 사진 1/ });
    expect(uploadedPhoto).toHaveAttribute("aria-pressed", "true");
    expect(nativePhotos.upload).toHaveBeenCalledWith(expect.anything(),
      { activityId: "ride-2", photoId: expect.any(String) }, expect.any(Blob));
    expect(nativePhotos.upload.mock.calls[0]![2]).toMatchObject({ type: "image/webp" });
  });
});


it("uses the feed description and readable date/sport fallbacks instead of document IDs", async () => {
  const recentStart = Date.now() - 86_400_000;
  const fallbackDate = new Date(recentStart - 86_400_000).toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" });
  setCollectionDocs("activities", [
    { id: "orider_raw-id", userId: "test-uid", description: "출근길 라이딩", name: "orider_raw-id", type: "Ride", startTime: recentStart, summary: { distance: 12300, ridingTimeMillis: 9120000, elevationGain: 149 } },
    { id: "strava_raw-id", userId: "test-uid", name: "strava_raw-id", type: "Ride", startTime: recentStart - 86_400_000, summary: {} },
  ]);
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  expect(await screen.findByRole("heading", { name: "출근길 라이딩" })).toBeInTheDocument();
  expect(await screen.findByRole("heading", { name: `${fallbackDate} · 라이딩` })).toBeInTheDocument();
  expect(screen.queryByText(/orider_raw-id|strava_raw-id/)).toBeNull();
  const row = screen.getByRole("heading", { name: "출근길 라이딩" }).closest("section")!;
  expect(row).toHaveTextContent("이동거리 12.3 km · 활동시간 2시간 32분 · 상승고도 149 m");
  expect(screen.getByText("12.3 km").parentElement).toHaveClass("ride-story-metric");
  const send = screen.getByRole("button", { name: "이메일로 받기" });
  // #1925 — 두 칸 한 줄에서 줄바꿈되지 않게 아이콘 없이 글자만 둔다.
  expect(send.querySelector("svg")).toBeNull();
});

it("returns focus to its trigger when closed and supports Escape", async () => {
  setCollectionDocs("activities", []);
  function Harness() {
    const [open, setOpen] = useState(false);
    return <><button onClick={() => setOpen(true)}>사진 고르기</button><RideStoryPhotoPicker open={open} userId="test-uid" onClose={() => setOpen(false)} onSent={vi.fn()} onFailed={vi.fn()} /></>;
  }
  renderWithProviders(<Harness />, { authenticated: true });
  const trigger = screen.getByRole("button", { name: "사진 고르기" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(await screen.findByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(trigger).toHaveFocus();
});


it("keeps the portalled picker footer separate from its scrolling body and avoids duplicated fallback metadata", async () => {
  const recentStart = Date.now() - 86_400_000;
  const fallbackDate = new Date(recentStart).toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" });
  setCollectionDocs("activities", [{ id: "strava_single", userId: "test-uid", type: "Ride", startTime: recentStart, summary: {} }]);
  setCollectionDocs("activity_photos/strava_single/photos", [{ id: "one", url: "https://example.com/one.jpg", deletedAt: null, createdAt: 1 }]);
  const { container } = renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  const title = await screen.findByRole("heading", { name: `${fallbackDate} · 라이딩` });
  const dialog = screen.getByRole("dialog");
  expect(container).not.toContainElement(dialog);
  expect(dialog.closest(".ride-story-picker")).toBeInTheDocument();
  expect(title.closest("section")?.querySelector("p")).not.toHaveTextContent(fallbackDate);
  const footer = dialog.querySelector(".ride-story-picker-footer");
  expect(footer).toContainElement(screen.getByRole("button", { name: "이메일로 받기" }));
  // #1925 — 취소 없이 두 개만(닫기는 위 ✕).
  expect(footer?.querySelectorAll("button")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "취소" })).toBeNull();
  expect(dialog.querySelector(".ride-story-picker-scroll")).not.toContainElement(footer as HTMLElement);
});

it("only offers recent, completed, undeleted cycling activities accepted by the server", async () => {
  const now = Date.now();
  const base = { userId: "test-uid", type: "Ride", startTime: now - 86_400_000, summary: { distance: 42000 } };
  setCollectionDocs("activities", [
    { ...base, id: "run", name: "달리기 제외", type: "Run" },
    { ...base, id: "substring", name: "부분일치 제외", type: "Stride" },
    { ...base, id: "old", name: "90일 초과 제외", startTime: now - 91 * 86_400_000 },
    { ...base, id: "future", name: "미래 기록 제외", startTime: now + 86_400_000 },
    { ...base, id: "deleted", name: "삭제 표시 제외", isDeleted: true },
    { ...base, id: "deleted-at", name: "삭제 시각 제외", deletedAt: now },
    { ...base, id: "valid-older", name: "가상 라이딩", type: "VirtualRide", startTime: now - 3 * 86_400_000 },
    { ...base, id: "valid-newer", name: "최신 산악 라이딩", type: "MountainBikeRide" },
  ]);
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  expect(await screen.findByText("최신 산악 라이딩")).toBeInTheDocument();
  expect(screen.getByText("가상 라이딩")).toBeInTheDocument();
  for (const name of ["달리기 제외", "부분일치 제외", "90일 초과 제외", "미래 기록 제외", "삭제 표시 제외", "삭제 시각 제외"]) expect(screen.queryByText(name)).not.toBeInTheDocument();
  const titles = screen.getAllByRole("heading", { level: 3 });
  expect(titles.map((title) => title.textContent)).toEqual(["최신 산악 라이딩", "가상 라이딩"]);
});

// #1920 — 앱이 넘겨준 활동은 상위 12개 밖이어도 넣고, 대상이 아니면 다른 활동을 말없이 고르지 않는다.
it("keeps the app's activity even beyond the 12 most recent rides", async () => {
  const now = Date.now();
  setCollectionDocs("activities", Array.from({ length: 14 }, (_, index) => ({
    id: `ride-${index}`, userId: "test-uid", name: `라이딩 ${index}`, type: "Ride",
    startTime: now - (index + 1) * 86_400_000, summary: { distance: 20000 },
  })));
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" preferredActivityId="ride-13" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  expect(await screen.findByText("라이딩 13")).toBeInTheDocument();
  expect(screen.queryByText("라이딩 12")).not.toBeInTheDocument();
  const titles = screen.getAllByRole("heading", { level: 3 });
  expect(titles).toHaveLength(13);
  expect(titles[0]).toHaveTextContent("라이딩 13");
  // 맨 위 행의 경로 포스터가 눌린 것 — 기본 선택(가장 최근 활동)이 아니라 넘겨받은 활동이다.
  await waitFor(() => expect(screen.getAllByRole("button", { name: /경로 포스터 선택/ })
    .map(button => button.getAttribute("aria-pressed"))).toEqual(["true", ...Array(12).fill("false")]));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("says so instead of silently choosing another ride when the app's activity is not eligible", async () => {
  const now = Date.now();
  setCollectionDocs("activities", [
    { id: "run", userId: "test-uid", name: "달리기", type: "Run", startTime: now - 86_400_000, summary: { distance: 5000 } },
    { id: "ride", userId: "test-uid", name: "최근 라이딩", type: "Ride", startTime: now - 2 * 86_400_000, summary: { distance: 20000 } },
  ]);
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" preferredActivityId="run" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} onPreview={vi.fn()} />, { authenticated: true });
  expect(await screen.findByRole("status")).toBeInTheDocument();
  expect(screen.getByText("최근 라이딩")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /경로 포스터 선택/ })
    .filter(button => button.getAttribute("aria-pressed") === "true")).toHaveLength(0);
  expect(screen.getByRole("button", { name: "미리보기" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: /경로 포스터 선택/ }));
  expect(screen.getByRole("button", { name: "미리보기" })).toBeEnabled();
});

it("announces that the passed activity is unavailable even when there are no rides to choose", async () => {
  setCollectionDocs("activities", [{ id: "old-ride", userId: "test-uid", type: "Ride", startTime: Date.now() - 91 * 86_400_000 }]);
  renderWithProviders(
    <RideStoryPhotoPicker open userId="test-uid" preferredActivityId="old-ride" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} onPreview={vi.fn()} />,
    { authenticated: true },
  );

  expect(await screen.findByRole("status")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "최근 90일 안에 포스터로 만들 자전거 활동이 없습니다." })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "미리보기" })).toBeDisabled();
});

it("shows an honest empty state when no server-eligible cycling activity exists", async () => {
  setCollectionDocs("activities", [{ id: "run-only", userId: "test-uid", type: "Run", name: "달리기", startTime: Date.now() - 86_400_000 }]);
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  expect(await screen.findByText("최근 90일 안에 포스터로 만들 자전거 활동이 없습니다.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "이메일로 받기" })).toBeDisabled();
});

it.each(["permission-denied", "account_changed"])("does not select a photo when server upload rejects %s", async failure => {
  setCollectionDocs("activities", [{id:"failed-ride",userId:"test-uid",name:"업로드 실패 확인",type:"Ride",startTime:Date.now()-86400000,summary:{}}]);
  setCollectionDocs("activity_photos/failed-ride/photos", []);
  nativePhotos.upload.mockRejectedValue(new Error(failure));
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated:true });
  await screen.findByText("업로드 실패 확인");
  fireEvent.change(document.querySelector('input[type="file"]')!,{target:{files:[new File(["photo"],"ride.jpg",{type:"image/jpeg"})]}});
  await screen.findByText("사진을 업로드하지 못했습니다.");
  expect(nativePhotos.upload).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button",{name:/업로드 실패 확인 사진 1/})).toBeNull();
});

// 경고 문구 자체를 누르면 해소한다 — 버튼을 새로 덧붙이지 않는다.
it("sends the no-eligible-rides text to the activity import window", async () => {
  setCollectionDocs("activities", []);
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  const link = await screen.findByRole("link", { name: "최근 90일 안에 포스터로 만들 자전거 활동이 없습니다." });
  expect(link.getAttribute("href")).toBe("/ko/athlete/me/activities?import=1");
});

it("re-reads the photo list when its failure text is pressed and logs the failure", async () => {
  const { getDocs } = await import("firebase/firestore");
  const errorLogger = await import("../../services/errorLogger");
  const logged = vi.spyOn(errorLogger, "logClientError");
  setCollectionDocs("activities", [{ id: "retry-ride", userId: "test-uid", name: "다시 읽은 라이딩", type: "Ride", startTime: Date.now() - 86_400_000, summary: {} }]);
  setCollectionDocs("activity_photos/retry-ride/photos", []);
  vi.mocked(getDocs).mockRejectedValueOnce(new Error("offline"));
  renderWithProviders(<RideStoryPhotoPicker open userId="test-uid" onClose={vi.fn()} onSent={vi.fn()} onFailed={vi.fn()} />, { authenticated: true });
  const failure = (await screen.findAllByText("사진 목록을 불러오지 못했습니다")).map(node => node.closest("button")).find(Boolean)!;
  expect(logged).toHaveBeenCalledWith("RideStoryPhotoPicker.loadOptions", expect.any(Error), expect.anything());
  expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
  fireEvent.click(failure);
  expect(await screen.findByText("다시 읽은 라이딩")).toBeInTheDocument();
  logged.mockRestore();
});
