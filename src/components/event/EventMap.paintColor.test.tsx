import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EventMap from "./EventMap";
import { THEME_CHANGE_EVENT_NAME } from "../../contexts/ThemeContext";

const paints: Array<Record<string, unknown>> = [];

vi.mock("react-map-gl/mapbox", async () => ({
  default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Source: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
  Layer: ({ paint }: { paint?: Record<string, unknown> }) => {
    if (paint) paints.push(paint);
    return null;
  },
  Marker: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Popup: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  useMap: () => ({ current: null }),
}));
vi.mock("../../utils/mapbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/mapbox")>()),
  getMapboxToken: () => "test",
  applyKoreaCyclingStyle: vi.fn(),
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

function renderMap() {
  return render(
    <EventMap
      locations={[]}
      selectedUid={null}
      onSelectParticipant={() => {}}
      courseLatlngs={[[[37.5, 127.0], [37.6, 127.1]]]}
    />,
  );
}

afterEach(() => {
  paints.length = 0;
  document.documentElement.style.removeProperty("--primary-fg");
});

describe("EventMap mapbox paint 색", () => {
  it("paint 에 CSS 변수 문자열을 넘기지 않는다", () => {
    document.documentElement.style.setProperty("--primary-fg", "#111111");
    renderMap();
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) {
      for (const value of Object.values(paint)) {
        expect(String(value)).not.toMatch(/var\(/);
      }
    }
    expect(paints.some((p) => p["line-color"] === "#111111")).toBe(true);
  });

  it("테마 전환 뒤 계산된 색으로 갱신한다", () => {
    document.documentElement.style.setProperty("--primary-fg", "#111111");
    renderMap();
    paints.length = 0;
    document.documentElement.style.setProperty("--primary-fg", "#eeeeee");
    act(() => { window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT_NAME, { detail: { resolved: "dark" } })); });
    expect(paints.some((p) => p["line-color"] === "#eeeeee")).toBe(true);
  });
});
