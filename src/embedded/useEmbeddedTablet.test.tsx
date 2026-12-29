import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EmbeddedNavigationContext } from "./EmbeddedNavigationContext";
import { useEmbeddedTablet } from "./useEmbeddedTablet";

afterEach(() => { vi.restoreAllMocks(); });

function viewport(width: number, height: number) {
  const changes = new EventTarget();
  vi.spyOn(window, "matchMedia").mockImplementation(query => {
    const bounds = /^\(min-width: (\d+)rem\) and \(min-height: (\d+)rem\)$/.exec(query);
    if (!bounds) throw new Error(`Unexpected tablet query: ${query}`);
    return {
      media: query,
      get matches() { return width >= Number(bounds[1]) * 16 && height >= Number(bounds[2]) * 16; },
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes),
    } as MediaQueryList;
  });
  return (w: number, h: number) => act(() => {
    width = w;
    height = h;
    changes.dispatchEvent(new Event("change"));
  });
}

function app({ children }: { children: ReactNode }) {
  return <EmbeddedNavigationContext.Provider value={vi.fn()}>{children}</EmbeddedNavigationContext.Provider>;
}

describe("useEmbeddedTablet", () => {
  it.each([[375, 667], [393, 852], [360, 800], [412, 915], [440, 956]])(
    "keeps the phone layout at %d × %d in both orientations",
    (width, height) => {
      const resize = viewport(width, height);
      const { result } = renderHook(useEmbeddedTablet, { wrapper: app });
      expect(result.current).toBe(false);
      resize(height, width);
      expect(result.current).toBe(false);
    },
  );

  it("restores the phone layout on either side of the embedded tablet boundary", () => {
    const resize = viewport(704, 512);
    const { result } = renderHook(useEmbeddedTablet, { wrapper: app });
    expect(result.current).toBe(true);
    resize(703, 512);
    expect(result.current).toBe(false);
    resize(820, 1180);
    expect(result.current).toBe(true);
    resize(915, 511);
    expect(result.current).toBe(false);
  });

  it("leaves a regular browser outside the tablet layout", () => {
    viewport(1180, 820);
    expect(renderHook(useEmbeddedTablet).result.current).toBe(false);
  });
});
