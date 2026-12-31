import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen } from "@testing-library/react";
import type { User } from "firebase/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import { RetainedPageContext } from "../../contexts/RetainedPageContext";
import CourseSpectateMap from "./CourseSpectateMap";

const services = vi.hoisted(() => ({ firestore: {}, auth: { currentUser: null } }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => services }));
const world = vi.hoisted(() => ({ subscribe: vi.fn(), frame: null as unknown, deny: (_code: number) => {} }));
vi.mock("../ride-world/useWorldEvent", async importOriginal => ({
  ...await importOriginal<typeof import("../ride-world/useWorldEvent")>(),
  useWorldEvent: (target: unknown, ...rest: unknown[]) => {
    world.subscribe(target, ...rest);
    world.deny = rest[6] as (code: number) => void;
    return target ? world.frame : null;
  },
}));
const catalog = vi.hoisted(() => ({ load: vi.fn(), plan: vi.fn() }));
vi.mock("../club-preparation/indoorCourseCatalog", async importOriginal => ({
  ...await importOriginal<typeof import("../club-preparation/indoorCourseCatalog")>(),
  loadIndoorCatalog: catalog.load, loadIndoorCoursePlan: catalog.plan,
}));
const profiles = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../services/publicProfiles", () => ({ getPublicUserProfiles: profiles.get }));
const map = vi.hoisted(() => ({ props: null as null | { locations: { lat: number; lng: number; displayName: string }[]; courseLatlngs: unknown[] } }));
vi.mock("../../components/event/EventMap", () => ({ default: (props: NonNullable<typeof map.props>) => { map.props = props; return <div data-testid="map" />; } }));

const viewer = { uid: "me" } as User;
const marker = (uid: string, courseRatio: number) =>
  ({ id: uid, uid, kind: "virtual", lat: null, lon: null, courseRatio, status: "riding", capturedAt: 0 });
const element = (visible = true) => <RetainedPageContext.Provider value={visible}>
  <CourseSpectateMap courseId="builtin_namsan" viewer={viewer} />
</RetainedPageContext.Provider>;
const settle = () => act(async () => {});

beforeEach(() => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  map.props = null;
  world.subscribe.mockClear();
  world.frame = { markers: [marker("me", 0), marker("other", 0.5)] };
  catalog.load.mockReset().mockResolvedValue({ courses: [], unlisted: new Set(), reachable: true });
  catalog.plan.mockReset().mockResolvedValue({ track: { distanceKm: 2, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127 }] } });
  profiles.get.mockReset().mockResolvedValue(new Map([["other", { nickname: "라이더B" }]]));
});

describe("CourseSpectateMap", () => {
  it("코스 경로 위에 코스 위치 비율대로 라이더를 놓고 이름을 붙인다", async () => {
    render(element());
    await settle();
    expect(screen.getByRole("region", { name: "남산 순환로 라이더 위치 지도" })).toBeInTheDocument();
    expect(world.subscribe.mock.lastCall![0]).toEqual({ courseId: "builtin_namsan" });
    expect(world.subscribe.mock.lastCall![5]).toBe(true);
    expect(map.props!.courseLatlngs).toEqual([[[37, 127], [37.01, 127]]]);
    expect(map.props!.locations.map(location => location.displayName)).toEqual(["라이더 (나)", "라이더B"]);
    expect(map.props!.locations[1]!.lat).toBeCloseTo(37.005, 4);
    expect(profiles.get).toHaveBeenCalledWith(["me", "other"], services.firestore, services);
  });

  it("경로를 못 읽으면 지도 없이 두고 구독하지 않는다", async () => {
    catalog.plan.mockRejectedValue(new Error("offline"));
    render(element());
    await settle();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    expect(world.subscribe.mock.calls.every(([target]) => target === undefined)).toBe(true);
  });

  it("관전 월드를 쓰지 않는 구성에서는 지도를 그리지 않는다", async () => {
    resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1" });
    render(element());
    await settle();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
  });

  it("가려지면 구독을 닫고, 거절된 지도는 다시 보일 때 새로 시도한다", async () => {
    const view = render(element());
    await settle();
    act(() => world.deny(4003));
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    view.rerender(element(false));
    expect(world.subscribe.mock.lastCall![0]).toBeUndefined();
    view.rerender(element(true));
    await settle();
    expect(screen.getByTestId("map")).toBeInTheDocument();
  });
});

/** 앱 웹뷰의 `/embed/voice-room` 도 같은 호스팅 헤더를 받는다. */
describe.each(["firebase.json", "firebase.stage.json"])("%s CSP", file => {
  it("임베드 코스 지도가 쓰는 월드·지도 출처를 허용한다", () => {
    const config = JSON.parse(readFileSync(resolve(process.cwd(), file), "utf8")) as
      { hosting: { headers: { source: string; headers: { key: string; value: string }[] }[] } };
    const csp = config.hosting.headers.find(rule => rule.source === "**")!.headers
      .find(header => header.key === "Content-Security-Policy")!.value;
    const sources = new Map(csp.split(";").map(part => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
    expect(sources.get("connect-src")).toEqual(expect.arrayContaining(
      ["wss://world.orider.co.kr", "https://world.orider.co.kr", "https://api.mapbox.com", "https://events.mapbox.com", "https://*.tiles.mapbox.com"]));
    expect(sources.get("worker-src")).toContain("blob:");
    expect(sources.get("img-src")).toContain("blob:");
  });
});
