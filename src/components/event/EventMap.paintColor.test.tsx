import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventMap from "./EventMap";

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

// jsdom 에는 canvas 가 없어 oklch → rgb 래스터화를 흉내낸다(oklch 문자열은 그대로 못 읽는 색).
const OKLCH_TO_RGB: Record<string, [number, number, number]> = {
  "oklch(0.18 0.03 192)": [10, 30, 28],
  "oklch(0.99 0.005 90)": [252, 252, 250],
};
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => {
    let fill = "";
    return {
      set fillStyle(v: string) { fill = v; },
      get fillStyle() { return fill; },
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => ({ data: [...(OKLCH_TO_RGB[fill] ?? [0, 0, 0]), 255] }),
    };
  }) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  paints.length = 0;
  document.documentElement.style.removeProperty("--primary-fg");
});

describe("EventMap mapbox paint 색", () => {
  it("paint 에 CSS 변수 문자열을 넘기지 않는다", () => {
    document.documentElement.style.setProperty("--primary-fg", "oklch(0.18 0.03 192)");
    renderMap();
    expect(paints.length).toBeGreaterThan(0);
    for (const paint of paints) {
      for (const value of Object.values(paint)) {
        expect(String(value)).not.toMatch(/var\(/);
      }
    }
    expect(paints.some((p) => p["line-color"] === "rgba(10, 30, 28, 1.000)")).toBe(true);
    for (const paint of paints.filter((p) => p["line-color"])) expect(String(paint["line-color"])).toMatch(/^(rgba?|hsla?|#)/);
  });

  it("테마 전환 뒤 계산된 색으로 갱신한다", async () => {
    document.documentElement.style.setProperty("--primary-fg", "oklch(0.18 0.03 192)");
    renderMap();
    paints.length = 0;
    document.documentElement.style.setProperty("--primary-fg", "oklch(0.99 0.005 90)");
    await waitFor(() => expect(paints.some((p) => p["line-color"] === "rgba(252, 252, 250, 1.000)")).toBe(true));
  });
});

it("일반 이벤트 지도는 선택한 주행자의 속도와 거리를 팝업으로 표시한다", () => {
  const props = {
    locations: [{
      uid: "rider", displayName: "주행자", lat: 37.5, lng: 127, speed: 24, distance: 2500, status: "RIDING",
      bib: null, category: null, rank: null, overallRank: null, lastCp: null, geohash: null,
    }],
    onSelectParticipant: vi.fn(),
  };
  const view = render(<EventMap {...props} selectedUid={null} />);
  expect(screen.queryByText("24.0 km/h")).not.toBeInTheDocument();
  view.rerender(<EventMap {...props} selectedUid="rider" />);
  expect(screen.getByText("24.0 km/h")).toBeInTheDocument();
  expect(screen.getByText("2.5 km")).toBeInTheDocument();
});
