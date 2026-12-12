import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import { EmbeddedShareImageContext } from "../../../embedded/shareImage";
import type { ClubMeetingRecap } from "../../../services/clubMeetings";
import MeetingRecapShareDialog from "./MeetingRecapShareDialog";

const mocks = vi.hoisted(() => ({
  draw: vi.fn(),
  loadBackground: vi.fn(),
  shareEventImage: vi.fn(),
  download: vi.fn(),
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

function show(hostShare: ((blob: Blob, uid: string, isCurrent: () => boolean) => Promise<void>) | null = null) {
  return renderWithProviders(
    <EmbeddedShareImageContext.Provider value={hostShare}>
      <MeetingRecapShareDialog recap={recap} uid="test-uid" onClose={() => undefined} />
    </EmbeddedShareImageContext.Provider>,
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

  it("기본 배경 사진을 고르면 그 사진으로 다시 그리고 앱 공유 창으로 보낸다", async () => {
    const hostShare = vi.fn(async () => undefined);
    show(hostShare);
    await waitFor(() => expect(mocks.draw).toHaveBeenCalledWith(recap, expect.anything(), "square", null, expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "기본 사진 1" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(recap, expect.anything(), "square", presetImage, expect.anything()));
    const share = await screen.findByRole("button", { name: "공유하기" });
    await waitFor(() => expect(share).toBeEnabled());
    fireEvent.click(share);
    await waitFor(() => expect(hostShare).toHaveBeenCalledWith(expect.any(Blob), "test-uid", expect.any(Function)));
  });

  it("기기 사진이 들어간 카드는 앱 전달 저장소로 올리지 않는다", async () => {
    const hostShare = vi.fn(async () => undefined);
    show(hostShare);
    await screen.findByRole("button", { name: "공유하기" });
    pickFile(new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(recap, expect.anything(), "square", devicePhoto, expect.anything()));
    expect(await screen.findByRole("button", { name: "내 사진" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument());
    expect(hostShare).not.toHaveBeenCalled();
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
