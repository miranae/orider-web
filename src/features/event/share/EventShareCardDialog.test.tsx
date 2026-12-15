import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDoc } from "firebase/firestore";
import { renderWithProviders } from "../../../__tests__/utils/renderWithProviders";
import { setDocData } from "../../../__tests__/mocks/firebase";
import { EmbeddedNavigationContext } from "../../../embedded/EmbeddedNavigationContext";
import { EmbeddedShareImageContext } from "../../../embedded/shareImage";
import EventShareCardDialog from "./EventShareCardDialog";
import type { EventShareCard } from "./eventShareCard";

const mocks = vi.hoisted(() => ({ draw: vi.fn(), loadBackground: vi.fn(), shareEventImage: vi.fn(), download: vi.fn() }));

vi.mock("./eventShareCard", () => ({ drawEventShareCard: mocks.draw, shareEventImage: mocks.shareEventImage }));
vi.mock("../../activity/share/activityShareCard", () => ({
  canvasToPng: vi.fn(async () => new Blob(["card"], { type: "image/png" })),
  downloadShareCard: mocks.download,
}));
vi.mock("../../../components/recap/recapBackgrounds", async (original) => ({
  ...await original<typeof import("../../../components/recap/recapBackgrounds")>(),
  loadRecapBackground: mocks.loadBackground,
}));

const card: EventShareCard = {
  kind: "finished", badge: "완주", eventName: "설악 그란폰도", riderName: "라이더", date: "2027. 5. 16.",
  result: "3:42:15", rank: "종합 12위", metrics: [{ label: "거리", value: "112.4 km" }],
};
const presetImage = { width: 10, height: 10 } as unknown as HTMLImageElement;

type HostShare = (blob: Blob, uid: string, isCurrent: () => boolean) => Promise<void>;
function show(options: { hostShare?: HostShare | null; embedded?: boolean; courseId?: string; value?: EventShareCard } = {}) {
  const { hostShare = null, embedded = hostShare !== null, courseId, value = card } = options;
  return renderWithProviders(
    <EmbeddedNavigationContext.Provider value={embedded ? () => undefined : null}>
      <EmbeddedShareImageContext.Provider value={hostShare}>
        <EventShareCardDialog card={value} courseId={courseId} uid="test-uid" eventId="ev" onClose={() => undefined} />
      </EmbeddedShareImageContext.Provider>
    </EmbeddedNavigationContext.Provider>,
    { authenticated: true },
  );
}

beforeEach(() => {
  mocks.draw.mockReset().mockImplementation(async () => document.createElement("canvas"));
  mocks.loadBackground.mockReset().mockResolvedValue(presetImage);
  mocks.shareEventImage.mockReset().mockResolvedValue("shared");
  mocks.download.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:card");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("EventShareCardDialog (#2166)", () => {
  it("previews before exporting and only offers saving where files cannot be shared", async () => {
    show();
    expect(screen.getByRole("dialog", { name: "완주 카드 공유" })).toBeInTheDocument();
    const save = await screen.findByRole("button", { name: "이미지 저장" });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.getByRole("img", { name: /설악 그란폰도/ })).toHaveAttribute("src", "blob:card");
    expect(screen.queryByRole("button", { name: "공유하기" })).not.toBeInTheDocument();
    expect(mocks.download).not.toHaveBeenCalled();
    fireEvent.click(save);
    expect(mocks.download).toHaveBeenCalledWith(expect.any(Blob), "orider-finished-square.png");
  });

  it("redraws for the story ratio and the plain background", async () => {
    show();
    await waitFor(() => expect(mocks.draw).toHaveBeenCalledWith(expect.objectContaining({ eventName: "설악 그란폰도" }), "square", presetImage, expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "스토리 9:16" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(expect.anything(), "story", presetImage, expect.anything()));
    fireEvent.click(screen.getByRole("button", { name: "기본" }));
    await waitFor(() => expect(mocks.draw).toHaveBeenLastCalledWith(expect.anything(), "story", null, expect.anything()));
    await waitFor(() => expect(screen.getByRole("button", { name: "이미지 저장" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "이미지 저장" }));
    expect(mocks.download).toHaveBeenLastCalledWith(expect.any(Blob), "orider-finished-story.png");
  });

  it("sends the card through the app share sheet inside the app and hides saving", async () => {
    const hostShare = vi.fn(async () => undefined);
    show({ hostShare });
    const share = await screen.findByRole("button", { name: "공유하기" });
    await waitFor(() => expect(share).toBeEnabled());
    expect(screen.queryByRole("button", { name: "이미지 저장" })).not.toBeInTheDocument();
    fireEvent.click(share);
    await waitFor(() => expect(hostShare).toHaveBeenCalledWith(expect.any(Blob), "test-uid", expect.any(Function)));
    expect(mocks.shareEventImage).not.toHaveBeenCalled();
  });

  it("reads the single linked course route once when the screen has none", async () => {
    setDocData("courses/course-1", { polyline: "_p~iF~ps|U_ulLnnqC_mqNvxq`@" });
    show({ courseId: "course-1" });
    await waitFor(() => expect(mocks.draw).toHaveBeenCalled());
    const drawn = mocks.draw.mock.calls[0]![0] as EventShareCard;
    expect(drawn.route).toHaveLength(3);
    expect(drawn.route![0]![0]).toBeCloseTo(38.5, 4);
    expect(vi.mocked(getDoc)).toHaveBeenCalledTimes(1);
  });

  it("still draws the card when the course route cannot be read", async () => {
    vi.mocked(getDoc).mockRejectedValueOnce(new Error("offline"));
    show({ courseId: "missing" });
    await waitFor(() => expect(mocks.draw).toHaveBeenCalledWith(expect.objectContaining({ route: undefined }), "square", presetImage, expect.anything()));
  });
});
