import { describe, expect, it, vi } from "vitest";
import { drawEventShareCard } from "./eventShareCard";

describe("event share card", () => {
  it("renders the completion identity and result", () => {
    const fillText = vi.fn();
    const gradient = { addColorStop: vi.fn() };
    const ctx = { canvas: { width: 1080, height: 608 }, createLinearGradient: () => gradient, fillRect: vi.fn(), fillText } as unknown as CanvasRenderingContext2D;
    drawEventShareCard(ctx, { eventName: "서울 그란폰도", riderName: "라이더", date: "2026. 7. 12.", kind: "finished", result: "4:12:09", rank: "Overall #12" });
    expect(fillText).toHaveBeenCalledWith("FINISHER", 64, 190);
    expect(fillText).toHaveBeenCalledWith("4:12:09", 64, 445);
  });
});

it("downloads a PNG when the browser rejects file sharing", async () => {
  const { shareEventImage } = await import("./eventShareCard");
  const file = new File(["demo"], "crew.png", { type: "image/png" });
  const share = vi.fn();
  const createUrl = vi.fn(() => "blob:demo");
  const revokeUrl = vi.fn();
  vi.stubGlobal("navigator", { share, canShare: () => false });
  vi.stubGlobal("URL", { createObjectURL: createUrl, revokeObjectURL: revokeUrl });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    await expect(shareEventImage(file, "Crew")).resolves.toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(createUrl).toHaveBeenCalledWith(file);
    expect(click.mock.instances[0]?.download).toBe(file.name);
    expect(revokeUrl).toHaveBeenCalledWith("blob:demo");
  } finally {
    click.mockRestore();
    vi.unstubAllGlobals();
  }
});
