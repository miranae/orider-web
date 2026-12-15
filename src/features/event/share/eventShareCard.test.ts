import { describe, expect, it, vi } from "vitest";
import { wrapTitle } from "./eventShareCard";

/** 글자 폭 = 글자 수 × 글꼴 크기의 절반인 가짜 캔버스. */
function fakeContext() {
  const ctx = { font: "800 64px X", measureText: (text: string) => ({ width: Array.from(text).length * Number(/(\d+)px/.exec(ctx.font)![1]) * 0.5 }) };
  return ctx as unknown as CanvasRenderingContext2D;
}

describe("event share card title (#2166)", () => {
  it("keeps a short name on one line at full size", () => {
    expect(wrapTitle(fakeContext(), "설악 그란폰도", 800, 64, 944)).toEqual({ size: 64, lines: ["설악 그란폰도"] });
  });

  it("breaks a long name at spaces into two lines before shrinking", () => {
    const { size, lines } = wrapTitle(fakeContext(), "제12회 대한민국 국토종주 자전거길 인증 그란폰도 챔피언십", 800, 64, 944);
    expect(size).toBe(64);
    expect(lines).toHaveLength(2);
    expect(lines.join(" ")).toBe("제12회 대한민국 국토종주 자전거길 인증 그란폰도 챔피언십");
    expect(lines[1]).toBe("챔피언십");
  });

  it("splits text without spaces by character and ends with an ellipsis when even the smallest size overflows", () => {
    const { size, lines } = wrapTitle(fakeContext(), "あ".repeat(200), 800, 64, 944);
    expect(size).toBe(38);
    expect(lines).toHaveLength(2);
    expect(lines[1]!.endsWith("…")).toBe(true);
    for (const line of lines) expect(Array.from(line).length * 38 * 0.5).toBeLessThanOrEqual(944);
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
