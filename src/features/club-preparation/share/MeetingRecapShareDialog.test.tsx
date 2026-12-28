import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getStorage, ref } from "firebase/storage";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import { EmbeddedNavigationContext } from "../../../embedded/EmbeddedNavigationContext";
import { createEmbeddedShareImage, EmbeddedShareImageContext } from "../../../embedded/shareImage";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { MeetingRecordings } from "../MeetingAftercare";
import type { ClubMeetingRecap } from "../../../services/clubMeetings";
import MeetingRecapShareDialog from "./MeetingRecapShareDialog";

const mocks = vi.hoisted(() => ({
  draw: vi.fn(),
  getClubMeetingRecap: vi.fn(),
  loadBackground: vi.fn(),
  shareEventImage: vi.fn(),
  download: vi.fn(),
}));

vi.mock("../useClubMeetingsApi", () => ({
  useClubMeetingsApi: () => ({ getClubMeetingRecap: mocks.getClubMeetingRecap }),
}));
vi.mock("./meetingRecapCard", () => ({ drawMeetingRecapCard: mocks.draw }));
vi.mock("../../activity/share/activityShareCard", () => ({
  canvasToPng: vi.fn(async () => new Blob(["card"], { type: "image/png" })),
  downloadShareCard: mocks.download,
}));
vi.mock("../../event/share/eventShareCard", () => ({ shareEventImage: mocks.shareEventImage }));
vi.mock("../../../components/recap/recapBackgrounds", async (original) => ({
  ...await original<typeof import("../../../components/recap/recapBackgrounds")>(),
  loadRecapBackground: mocks.loadBackground,
}));

const recap: ClubMeetingRecap = {
  state: "ready", resultRevision: 1, club: { name: "Club", logo: null },
  meeting: { title: "Sunday ride", date: "2026-12-06" }, verifiedCount: 3,
  publicRiders: [], nameOnlyRiders: [], hiddenCount: 0,
};
const presetImage = { width: 10, height: 10 } as unknown as HTMLImageElement;
const devicePhoto = { width: 20, height: 20, close: vi.fn() } as unknown as ImageBitmap;

type HostShare = (blob: Blob, uid: string, isCurrent: () => boolean) => Promise<void>;
function show(hostShare: HostShare | null = null, embedded = hostShare !== null) {
  return renderWithProviders(
    <EmbeddedNavigationContext.Provider value={embedded ? () => undefined : null}>
      <EmbeddedShareImageContext.Provider value={hostShare}>
        <MeetingRecapShareDialog eventId="meeting-b" recap={recap} uid="test-uid" onClose={() => undefined} />
      </EmbeddedShareImageContext.Provider>
    </EmbeddedNavigationContext.Provider>,
    { authenticated: true },
  );
}

function pickFile(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => {
  mocks.draw.mockReset().mockImplementation(async () => document.createElement("canvas"));
  mocks.loadBackground.mockReset().mockResolvedValue(presetImage);
  mocks.shareEventImage.mockReset().mockResolvedValue("shared");
  mocks.download.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:card");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("createImageBitmap", vi.fn(async () => devicePhoto));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("MeetingRecapShareDialog", () => {
  it("파일 공유를 못 하는 기기에서는 공유하기를 숨기고 이미지 저장만 둔다", async () => {
    show();
    const save = await screen.findByRole("button", { name: "이미지 저장" });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument();
    fireEvent.click(save);
    expect(mocks.download).toHaveBeenCalledWith(expect.any(Blob), "orider-crew-square.png");
  });

  it("첫 기본 사진으로 시작하고, 단색을 고르면 사진 없이 다시 그려 앱 공유 창으로 보낸다", async () => {
    const hostShare = vi.fn(async () => undefined);
    show(hostShare);
    await waitFor(() => expect(mocks.draw).toHaveBeenCalledWith(recap, expect.anything(), "square", presetImage, expect.anything()));
    expect(mocks.loadBackground).toHaveBeenCalledWith("/images/recap-backgrounds/countryside-road.webp");
    fireEvent.click(screen.getByRole("button", { name: "기본" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(recap, expect.anything(), "square", null, expect.anything()));
    const share = await screen.findByRole("button", { name: "공유하기" });
    await waitFor(() => expect(share).toBeEnabled());
    fireEvent.click(share);
    await waitFor(() => expect(hostShare).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), "test-uid", expect.any(Function), { cardKind: "crew", eventId: "meeting-b" }));
  });

  it("shares B once when A's preview lookup finishes after moving within the club", async () => {
    const meetingB = { ...recap, meeting: { ...recap.meeting, title: "Meeting B" } };
    const latePreview = Promise.withResolvers<ClubMeetingRecap>();
    mocks.getClubMeetingRecap.mockReset()
      .mockResolvedValueOnce(recap)
      .mockReturnValueOnce(latePreview.promise)
      .mockResolvedValue(meetingB);
    const send = vi.fn();
    function Recordings({ eventId }: { eventId: string }) {
      const services = useFirebaseServices();
      const share = createEmbeddedShareImage(
        ["host.shareImage.v1", "host.shareImageContext.v1"],
        { ...services, isSessionApproved: () => true },
        () => getStorage(),
        { send },
      );
      return <EmbeddedNavigationContext.Provider value={() => undefined}>
        <EmbeddedShareImageContext.Provider value={share}>
          <MeetingRecordings groupId="same-club" eventId={eventId} uid="test-uid" allowShare />
        </EmbeddedShareImageContext.Provider>
      </EmbeddedNavigationContext.Provider>;
    }

    const { rerender } = renderWithProviders(<Recordings eventId="meeting-a" />, { authenticated: true });
    fireEvent.click(await screen.findByRole("button", { name: "크루 카드 공유" }));
    expect(mocks.getClubMeetingRecap).toHaveBeenNthCalledWith(2, "meeting-a");
    rerender(<Recordings eventId="meeting-b" />);
    fireEvent.click(screen.getByRole("button", { name: "크루 카드 공유" }));
    const share = await screen.findByRole("button", { name: "공유하기" });
    await act(async () => latePreview.resolve(recap));
    await waitFor(() => expect(share).toBeEnabled());
    expect(mocks.draw).toHaveBeenLastCalledWith(meetingB, expect.anything(), "square", presetImage, expect.anything());

    fireEvent.click(share);
    await waitFor(() => expect(send).toHaveBeenCalledExactlyOnceWith("share.image", {
      storagePath: vi.mocked(ref).mock.lastCall?.[1], cardKind: "crew", eventId: "meeting-b",
    }));
  });

  it("모임 변경 신호로 결과를 다시 읽어도 열린 대화상자와 고른 비율·사진을 유지한다", async () => {
    mocks.getClubMeetingRecap.mockReset().mockResolvedValue(recap);
    const recordings = (refreshKey: string) => <MeetingRecordings groupId="same-club" eventId="meeting-b" uid="test-uid" allowShare refreshKey={refreshKey} />;
    const { rerender } = renderWithProviders(recordings("1:0"), { authenticated: true });
    fireEvent.click(await screen.findByRole("button", { name: "크루 카드 공유" }));
    fireEvent.click(await screen.findByRole("button", { name: "스토리 9:16" }));
    pickFile(new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await screen.findByRole("button", { name: "내 사진" });

    mocks.getClubMeetingRecap.mockResolvedValue({ state: "processing" });
    const reads = mocks.getClubMeetingRecap.mock.calls.length;
    await act(async () => rerender(recordings("2:0")));

    expect(mocks.getClubMeetingRecap).toHaveBeenCalledTimes(reads + 1);
    expect(screen.getByRole("button", { name: "스토리 9:16" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "내 사진" })).toHaveAttribute("aria-pressed", "true");
  });

  it("앱 안에서는 기기 사진 카드도 앱 공유 창으로 보내고, 동작하지 않는 이미지 저장은 숨긴다", async () => {
    const hostShare = vi.fn(async () => undefined);
    show(hostShare);
    await screen.findByRole("button", { name: "공유하기" });
    expect(screen.queryByRole("button", { name: "이미지 저장" })).not.toBeInTheDocument();
    expect(screen.getByText(/나만 읽을 수 있는 곳에 잠시 올렸다가/)).toBeInTheDocument();
    pickFile(new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(recap, expect.anything(), "square", devicePhoto, expect.anything()));
    expect(await screen.findByRole("button", { name: "내 사진" })).toHaveAttribute("aria-pressed", "true");
    const share = screen.getByRole("button", { name: "공유하기" });
    await waitFor(() => expect(share).toBeEnabled());
    fireEvent.click(share);
    await waitFor(() => expect(hostShare).toHaveBeenCalledOnce());
  });

  it("앱 공유가 실패하면 다운로드로 넘기지 않고 다시 시도하라고 알린다", async () => {
    const hostShare = vi.fn(async () => { throw new Error("upload"); });
    show(hostShare);
    const share = await screen.findByRole("button", { name: "공유하기" });
    await waitFor(() => expect(share).toBeEnabled());
    fireEvent.click(share);
    expect(await screen.findByText("앱 공유 창을 열지 못했어요. 다시 시도해 주세요.")).toBeInTheDocument();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it("앱 공유를 지원하지 않는 옛 앱에서는 업데이트를 안내하고 내보내기 버튼을 두지 않는다", async () => {
    show(null, true);
    expect(await screen.findByText(/앱을 최신 버전으로 업데이트하면/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "이미지 저장" })).not.toBeInTheDocument();
  });

  it("사진 오류를 종류별로 알린다", async () => {
    show();
    await screen.findByRole("button", { name: "이미지 저장" });
    pickFile(new File(["x"], "doc.pdf", { type: "application/pdf" }));
    expect(await screen.findByText("사진 파일만 고를 수 있어요.")).toBeInTheDocument();
    vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("decode"); }));
    pickFile(new File(["x"], "me.heic", { type: "image/heic" }));
    expect(await screen.findByText("이 사진을 열지 못했어요. JPG·PNG 사진을 골라 주세요.")).toBeInTheDocument();
  });

  it("기본 배경을 못 불러오면 단색으로 그리고 안내한다", async () => {
    mocks.loadBackground.mockResolvedValue(null);
    show();
    await screen.findByRole("button", { name: "이미지 저장" });
    fireEvent.click(screen.getByRole("button", { name: "기본 사진 2" }));
    expect(await screen.findByText(/배경 사진을 불러오지 못/)).toBeInTheDocument();
  });
});
