import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import type { YearRecap } from "../../utils/yearRecap";
import RecapShareDialog from "./RecapShareDialog";

const saveAs = vi.hoisted(() => vi.fn());
vi.mock("file-saver", () => ({ saveAs: (...args: unknown[]) => saveAs(...args) }));
vi.mock("../../services/errorLogger", () => ({ debugLog: vi.fn(), logClientError: vi.fn() }));
vi.mock("./recapShareCanvas", () => ({
  drawRecapShareCard: () => ({ width: 10, height: 10 }),
  canvasToPngBlob: async () => new Blob(["card"], { type: "image/png" }),
  loadRecapShareFonts: async () => undefined,
}));
vi.mock("./recapBackgrounds", () => ({
  DEFAULT_RECAP_BACKGROUND: { id: "plain", src: "plain.png", thumb: "plain-thumb.png" },
  RECAP_BACKGROUNDS: [{ id: "plain", src: "plain.png", thumb: "plain-thumb.png" }],
  loadRecapBackground: async () => null,
}));

const host = vi.hoisted(() => ({
  embedded: true,
  shareImage: null as null | ((blob: Blob, uid: string, isCurrent: () => boolean) => Promise<void>),
}));
vi.mock("../../embedded/EmbeddedNavigationContext", () => ({ useEmbeddedMode: () => host.embedded }));
vi.mock("../../embedded/shareImage", () => ({ useEmbeddedShareImage: () => host.shareImage }));

const services = {
  auth: { currentUser: { uid: "u1", isAnonymous: false } },
  isSessionApproved: () => true,
} as unknown as FirebaseServices;
const recap = { year: 2026 } as unknown as YearRecap;
const labels = { title: "2026 recap" } as never;

function renderDialog() {
  return render(
    <RecapShareDialog open onClose={() => {}} recap={recap} labels={labels} year={2026} canExport={() => true} services={services} />,
  );
}

function actions() {
  return within(screen.getByTestId("P2-4-3-4"));
}

/** 첫 버튼 = 공유(있을 때), 마지막 버튼 = 저장 */
async function enabledButton(index: 0 | -1) {
  await waitFor(() => expect(actions().getAllByRole("button").length).toBeGreaterThan(0));
  const buttons = actions().getAllByRole("button");
  const button = index === 0 ? buttons[0] : buttons[buttons.length - 1];
  await waitFor(() => expect(button).not.toBeDisabled());
  return button;
}

beforeEach(() => { host.embedded = true; host.shareImage = null; });
afterEach(() => { vi.clearAllMocks(); });

describe("year recap share card inside the app", () => {
  it("hides the browser download and shares through the host sheet", async () => {
    host.shareImage = vi.fn().mockResolvedValue(undefined);
    renderDialog();

    const share = await enabledButton(0);
    expect(actions().getAllByRole("button")).toHaveLength(1);
    fireEvent.click(share);

    await waitFor(() => expect(host.shareImage).toHaveBeenCalledWith(expect.any(Blob), "u1", expect.any(Function)));
    expect(saveAs).not.toHaveBeenCalled();
  });

  it("says the photo is uploaded briefly inside the app", async () => {
    host.shareImage = vi.fn().mockResolvedValue(undefined);
    renderDialog();
    expect(await screen.findByText(/잠깐 업로드/)).toBeInTheDocument();
  });

  it("shows only an update notice on an app without the share image capability", async () => {
    renderDialog();
    expect(screen.getByTestId("P2-4-3-6")).toBeInTheDocument();
    await waitFor(() => expect(actions().queryAllByRole("button")).toHaveLength(0));
  });

  it("does not download the card when the host share fails", async () => {
    host.shareImage = vi.fn().mockRejectedValue(new Error("share-image/invalid-file"));
    renderDialog();

    fireEvent.click(await enabledButton(0));
    expect(await screen.findByText(/앱 공유 창을 열지 못했어요/)).toBeInTheDocument();
    expect(saveAs).not.toHaveBeenCalled();
  });

  it("keeps the download in a normal browser session", async () => {
    host.embedded = false;
    renderDialog();
    const save = await enabledButton(-1);
    fireEvent.click(save);
    await waitFor(() => expect(saveAs).toHaveBeenCalled());
  });
});
