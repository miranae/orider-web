import i18n from "i18next";
import enRecap from "../i18n/resources/en/recap.json";
import enCommon from "../i18n/resources/en/common.json";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { FirebaseServicesProvider, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { EmbeddedNavigationContext } from "../embedded/EmbeddedNavigationContext";
import { EmbeddedShareImageContext, MAX_SHARE_IMAGE_BYTES } from "../embedded/shareImage";
import { MemoryRouter } from "react-router-dom";
import type { ContextType } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockActivity, createMockSummary } from "../__tests__/fixtures/mockData";
const mocks = vi.hoisted(() => ({ user: { uid: "owner" }, activities: [] as import("@shared/types").Activity[], error: false, retry: vi.fn(), lifetimeRead: vi.fn(async () => [] as import("@shared/types").Activity[]), draw: vi.fn((_recap: unknown, _labels: unknown, _ratio: unknown) => ({})), encode: vi.fn<() => Promise<Blob>>(), save: vi.fn() }));
vi.mock("../hooks/yearActivitiesRead", () => ({ readLifetimeActivities: mocks.lifetimeRead, createYearReadSession: (uid: string) => ({ uid }), YEAR_READ_BUDGET: {} }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.user, profile: { nickname: "Owner" } }) }));
vi.mock("../hooks/useYearActivities", () => ({ useYearActivities: (_uid: string, selectedYear?: number) => ({ year: selectedYear ?? 2025, years: [2025, 2024], activities: mocks.activities, loading: false, error: mocks.error, retry: mocks.retry }) }));
vi.mock("../hooks/useRunRecords", () => ({ useRunRecords: () => ({ run: undefined }) }));
vi.mock("../hooks/useMilestones", () => ({ useMilestones: () => ({ achieved: new Map(), loading: false, markCelebrated: vi.fn() }) }));
vi.mock("../components/fitness/LifetimeMilestonesGrid", () => ({ default: ({scopeLabel}: {scopeLabel: string}) => <p data-testid="lifetime-scope">{scopeLabel}</p> }));
vi.mock("../components/recap/recapShareCanvas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/recap/recapShareCanvas")>()),
  drawRecapShareCard: mocks.draw,
  canvasToPngBlob: mocks.encode,
  loadRecapShareFonts: async () => undefined,
}));
// 기본 배경은 같은 출처 사진 — jsdom 은 이미지를 디코드하지 못하므로 그림 하나로 대신한다.
vi.mock("../components/recap/recapBackgrounds", async (importOriginal) => ({ ...(await importOriginal<typeof import("../components/recap/recapBackgrounds")>()), loadRecapBackground: vi.fn(async (src: string) => ({ src, width: 2880, height: 1920 })) }));
vi.mock("../features/activity/share/activityShareCard", () => ({
  loadShareCardImage: vi.fn(async () => ({ naturalWidth: 1000, naturalHeight: 298 })),
}));
vi.mock("file-saver", () => ({ saveAs: mocks.save }));
import YearRecapPage from "./YearRecapPage";
function show(query = "", services?: FirebaseServices, hostShare: ContextType<typeof EmbeddedShareImageContext> = null) {
  mocks.draw.mockClear();
  mocks.activities = [
    createMockActivity({ type: "Ride", startTime: Date.UTC(2025, 1, 1), summary: createMockSummary({ distance: 10000 }) }),
    createMockActivity({ type: "Run", startTime: Date.UTC(2025, 1, 2), summary: createMockSummary({ distance: 5000, averageSpeed: 10, maxSpeed: 15 }) }),
    createMockActivity({ type: "Swim", startTime: Date.UTC(2025, 1, 3), summary: createMockSummary({ distance: 1000, averageSpeed: 3, maxSpeed: 4 }) }),
  ];
  const page = <YearRecapPage />;
  const surface = services ? (
    <FirebaseServicesProvider services={services}>
      <EmbeddedNavigationContext.Provider value={vi.fn()}>
        <EmbeddedShareImageContext.Provider value={hostShare}>{page}</EmbeddedShareImageContext.Provider>
      </EmbeddedNavigationContext.Provider>
    </FirebaseServicesProvider>
  ) : page;
  return render(<MemoryRouter initialEntries={[`/ko/athlete/me/records?year=2025${query}`]}>{surface}</MemoryRouter>);
}
function embeddedServices(isSessionApproved = () => true) {
  return { scope: "embedded", auth: { currentUser: mocks.user }, isSessionApproved } as unknown as FirebaseServices;
}
async function sharedRecap() {
  fireEvent.click(within(screen.getByTestId("P2-4-2")).getByRole("button", { name: "공유 카드 만들기" }));
  await waitFor(() => expect(mocks.draw).toHaveBeenCalled());
  return mocks.draw.mock.calls[0]![0] as unknown as { totalDistanceMeters: number; totalCount: number; breakdown: Array<{ discipline: string }> };
}
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:recap");
  URL.revokeObjectURL = vi.fn();
  mocks.error = false; mocks.retry.mockClear(); mocks.lifetimeRead.mockReset().mockResolvedValue([]);
  mocks.encode.mockReset().mockResolvedValue(new Blob(["image"], { type: "image/png" }));
  mocks.save.mockClear();
});

it("does not export the recap when the app revokes approval during encoding", async () => {
  let approved = true;
  const hostShare = vi.fn();
  let finishEncoding!: (blob: Blob) => void;
  mocks.encode.mockImplementationOnce(() => new Promise(resolve => { finishEncoding = resolve; }));
  show("", embeddedServices(() => approved), hostShare);
  await sharedRecap();
  approved = false;
  await act(async () => finishEncoding(new Blob(["private recap"], { type: "image/png" })));
  const share = screen.getByRole("button", { name: "공유하기" });
  expect(share).toBeDisabled();
  fireEvent.click(share);
  expect(hostShare).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(screen.queryByRole("img", { name: /공유 카드 미리보기/ })).not.toBeInTheDocument();
});

describe("embedded recap export", () => {
  it("offers only host share and sends the rendered PNG with a preset or device photo", async () => {
    const hostShare = vi.fn().mockResolvedValue(undefined);
    const devicePhoto = new File(["original"], "ride.jpg", { type: "image/jpeg" });
    const photoCard = new Blob(["card with photo"], { type: "image/png" });
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
    try {
      show("", embeddedServices(), hostShare);
      await sharedRecap();
      const share = screen.getByRole("button", { name: "공유하기" });
      await waitFor(() => expect(share).toBeEnabled());
      expect(screen.queryByRole("button", { name: "이미지 저장" })).not.toBeInTheDocument();
      expect(screen.getByText(/카드 이미지만.*자동으로 지워요/)).toBeInTheDocument();
      fireEvent.click(share);
      await waitFor(() => expect(share).toBeEnabled());
      expect(hostShare).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), "owner", expect.any(Function));

      mocks.encode.mockResolvedValueOnce(photoCard);
      fireEvent.change(screen.getByTestId("P2-4-3-3-file"), { target: { files: [devicePhoto] } });
      await screen.findByRole("button", { name: "내 사진", pressed: true });
      await waitFor(() => expect(share).toBeEnabled());
      fireEvent.click(share);
      await waitFor(() => expect(hostShare).toHaveBeenNthCalledWith(2, photoCard, "owner", expect.any(Function)));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("offers a retry after host share fails without downloading or invoking web share", async () => {
    const hostShare = vi.fn().mockRejectedValueOnce(new Error("host unavailable")).mockResolvedValue(undefined);
    const webShare = vi.fn();
    Object.assign(navigator, { share: webShare, canShare: () => true });
    try {
      show("", embeddedServices(), hostShare);
      await sharedRecap();
      const share = screen.getByRole("button", { name: "공유하기" });
      await waitFor(() => expect(share).toBeEnabled());
      fireEvent.click(share);
      expect(await screen.findByRole("alert")).toHaveTextContent(/다시 시도/);
      fireEvent.click(share);
      await waitFor(() => expect(hostShare).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(webShare).not.toHaveBeenCalled();
      expect(mocks.save).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("resizes a card at the exclusive host size limit before sharing", async () => {
    const hostShare = vi.fn().mockResolvedValue(undefined);
    const limitPng = new Blob([new Uint8Array(MAX_SHARE_IMAGE_BYTES)], { type: "image/png" });
    const smallerPng = new Blob(["resized card"], { type: "image/png" });
    const bitmap = { width: 1080, height: 1080, close: vi.fn() };
    const drawImage = vi.fn();
    const decode = vi.fn(async () => bitmap);
    vi.stubGlobal("createImageBitmap", decode);
    const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const encode = vi.spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementationOnce(callback => callback(limitPng))
      .mockImplementationOnce(callback => callback(smallerPng));
    try {
      mocks.encode.mockResolvedValueOnce(limitPng);
      show("", embeddedServices(), hostShare);
      await sharedRecap();
      const share = screen.getByRole("button", { name: "공유하기" });
      await waitFor(() => expect(share).toBeEnabled());
      fireEvent.click(share);
      await waitFor(() => expect(hostShare).toHaveBeenCalledExactlyOnceWith(smallerPng, "owner", expect.any(Function)));
      expect(decode).toHaveBeenCalledWith(limitPng);
      expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 540, 540);
      expect(bitmap.close).toHaveBeenCalledOnce();
    } finally {
      encode.mockRestore();
      context.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("shows an update notice and no export controls in an older app", async () => {
    show("", embeddedServices());
    await sharedRecap();
    await screen.findByRole("img", { name: /공유 카드 미리보기/ });
    expect(screen.getByRole("alert")).toHaveTextContent(/업데이트/);
    expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "이미지 저장" })).not.toBeInTheDocument();
  });
});

describe("recap share preview (#2161)", () => {
  it("previews the card before saving and names the action after what it does", async () => {
    show("&sport=run");
    await sharedRecap();
    expect(await screen.findByRole("img", { name: "2025 연말결산 공유 카드 미리보기" })).toHaveAttribute("src", "blob:recap");
    const [, labels, ratio, background] = mocks.draw.mock.calls[0] as unknown as [unknown, { sport: string | null; countUnit: string }, string, { src: string }];
    expect(ratio).toBe("square");
    expect(labels.sport).toBe("러닝·걷기·하이킹");
    expect(labels.countUnit).toBe("회");
    expect(background.src).toBe("/images/recap-backgrounds/countryside-road.webp");
    expect(mocks.save).not.toHaveBeenCalled();
    // jsdom 에는 파일 공유가 없다 — 공유 버튼 대신 저장만 보인다.
    expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "이미지 저장" }));
    expect(mocks.save).toHaveBeenCalledWith(expect.any(Blob), "orider-recap-2025-square.png");
  });

  it("redraws the story ratio with the chosen default background", async () => {
    show();
    await sharedRecap();
    expect((mocks.draw.mock.calls[0] as unknown as [unknown, { sport: string | null }])[1].sport).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "스토리 9:16" }));
    fireEvent.click(screen.getByRole("button", { name: "기본 사진 3" }));
    await waitFor(() => {
      const last = mocks.draw.mock.calls.at(-1) as unknown as [unknown, unknown, string, { src: string }];
      expect(last[2]).toBe("story");
      expect(last[3].src).toBe("/images/recap-backgrounds/dusk-climb.webp");
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "이미지 저장" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "이미지 저장" }));
    expect(mocks.save).toHaveBeenCalledWith(expect.any(Blob), "orider-recap-2025-story.png");
  });

  it("tells the user when sharing fails instead of only logging it", async () => {
    const share = vi.fn(async () => { throw new Error("share failed"); });
    Object.assign(navigator, { share, canShare: () => true });
    try {
      show();
      await sharedRecap();
      const button = await screen.findByRole("button", { name: "공유하기" });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      expect(await screen.findByTestId("P2-4-3-5")).toHaveTextContent("공유하지 못했어요");
      expect(share).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("keeps the dialog quiet when the user closes the share sheet", async () => {
    const share = vi.fn(async () => { throw new DOMException("closed", "AbortError"); });
    Object.assign(navigator, { share, canShare: () => true });
    try {
      show();
      await sharedRecap();
      const button = await screen.findByRole("button", { name: "공유하기" });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() => expect(share).toHaveBeenCalledOnce());
      expect(screen.queryByTestId("P2-4-3-5")).not.toBeInTheDocument();
    } finally {
      Reflect.deleteProperty(navigator, "share");
      Reflect.deleteProperty(navigator, "canShare");
    }
  });

  it("draws a device photo from a bitmap without turning the file into an image URL", async () => {
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
    try {
      show();
      await sharedRecap();
      fireEvent.change(screen.getByTestId("P2-4-3-3-file"), { target: { files: [new File(["jpg"], "ride.jpg", { type: "image/jpeg" })] } });
      expect(await screen.findByRole("button", { name: "내 사진", pressed: true })).toBeInTheDocument();
      await waitFor(() => expect((mocks.draw.mock.calls.at(-1) as unknown as unknown[])[3]).toBe(bitmap));
      expect(URL.createObjectURL).not.toHaveBeenCalledWith(expect.any(File));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects a non-image file from the device without changing the background", async () => {
    show();
    await sharedRecap();
    const calls = mocks.draw.mock.calls.length;
    fireEvent.change(screen.getByTestId("P2-4-3-3-file"), { target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] } });
    expect(await screen.findByTestId("P2-4-3-5")).toHaveTextContent("사진 파일만 고를 수 있어요.");
    expect(mocks.draw.mock.calls.length).toBe(calls);
  });
});

describe("annual recap sport scope", () => {
  it.each(["", "&sport=tri"])("includes running and swimming in default/all totals and sharing %s", async query => {
    show(query);
    expect(screen.getByText("2025년 나의 활동")).toBeInTheDocument();
    expect(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /통합/ })).toHaveAttribute("aria-selected", "true");
    const recap = await sharedRecap();
    expect(recap.totalDistanceMeters).toBe(16000);
    expect(recap.totalCount).toBe(3);
  });
  it("filters to running and returns to all through the visible tab", async () => {
    show("&sport=run");
    expect((await sharedRecap()).totalDistanceMeters).toBe(5000);
    fireEvent.click(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /통합/ }));
    mocks.draw.mockClear();
    expect((await sharedRecap()).totalDistanceMeters).toBe(16000);
  });
});

it("keeps lifetime distances in a separate unopened disclosure", () => {
  show("&sport=run");
  const header = screen.getByRole("heading", {name: "연간 기록"});
  const running = screen.getByText("전체 기간 러닝 개인기록과 배지");
  expect(header.compareDocumentPosition(running) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(running.closest("details")).not.toHaveAttribute("open");
  expect(screen.getByText("전체 기간 거리 기록").closest("details")).not.toHaveAttribute("open");
  expect(screen.queryByTestId("lifetime-scope")).not.toBeInTheDocument();
});

it("renders English sport activity counts from the recap namespace without leaking a translation key", async () => {
  i18n.addResourceBundle("en", "recap", enRecap);
  i18n.addResourceBundle("en", "common", enCommon);
  await i18n.changeLanguage("en");
  try {
    show();
    expect(screen.getAllByText(/1 activity ·/)).toHaveLength(3);
    expect(document.body.textContent).not.toContain("activityCount");
  } finally { await i18n.changeLanguage("ko"); }
});

it("shows a retryable read error instead of an empty year or share actions", () => {
  mocks.error = true;
  show();
  expect(screen.getByRole("alert")).toHaveTextContent("연간 기록을 불러오지 못했습니다");
  expect(screen.queryByTestId("P2.emptyYear")).not.toBeInTheDocument();
  expect(screen.queryByTestId("P2-4-2")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  expect(mocks.retry).toHaveBeenCalledOnce();
});

it("selects another calendar year through the dropdown without changing the sport", () => {
  show("&sport=run");
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name: "2024" }));
  expect(screen.getByText("2024년 나의 활동")).toBeInTheDocument();
  expect(within(screen.getByTestId("P2-0-1")).getByRole("tab", { name: /러닝/ })).toHaveAttribute("aria-selected", "true");
});

it("loads lifetime distances only on explicit disclosure opening and reuses them after changing year", async () => {
  show("&sport=run");
  expect(mocks.lifetimeRead).not.toHaveBeenCalled();
  const details = screen.getByText("전체 기간 거리 기록").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(screen.getByTestId("lifetime-scope")).toHaveTextContent("러닝·걷기·하이킹"));
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name: "2024" }));
  expect(mocks.lifetimeRead).toHaveBeenCalledTimes(1);
});

it("shows retry instead of lifetime achievements when the manual read is incomplete", async () => {
  mocks.lifetimeRead.mockRejectedValueOnce(new Error("year-read-budget-exceeded"));
  show();
  const details = screen.getByText("전체 기간 거리 기록").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(within(details).getByRole("alert")).toBeInTheDocument());
  expect(screen.queryByTestId("lifetime-scope")).not.toBeInTheDocument();
  fireEvent.click(within(details).getByRole("button", { name: "다시 시도" }));
  await waitFor(() => expect(screen.getByTestId("lifetime-scope")).toBeInTheDocument());
});

// 빈 해의 안내 문구 자체를 누르면 활동 가져오기 창으로 — 버튼을 새로 두지 않는다.
it("links the empty-year guidance to the activity import window", () => {
  mocks.activities = [];
  render(<MemoryRouter initialEntries={["/ko/athlete/me/records?year=2025"]}><YearRecapPage /></MemoryRouter>);
  const empty = screen.getByTestId("P2.emptyYear");
  expect(within(empty).getByRole("link", { name: "활동을 기록하면 연간 기록이 채워집니다." })).toHaveAttribute("href", "/ko/athlete/me/activities?import=1");
  expect(within(empty).queryByRole("button")).toBeNull();
});
