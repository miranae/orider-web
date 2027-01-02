import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, render, screen } from "@testing-library/react";
import { Activity, useState } from "react";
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
const map = vi.hoisted(() => ({ mounts: 0, props: null as null | {
  locations: { uid: string; lat: number; lng: number; rideKind?: string }[]; courseLatlngs: unknown[]; participantDisplay: string;
} }));
vi.mock("../../components/event/EventMap", () => ({ default: function MockEventMap(props: NonNullable<typeof map.props>) {
  useState(() => ++map.mounts);
  map.props = props;
  return <div data-testid="map" />;
} }));

const viewer = { uid: "me" } as User;
// 관전 프레임의 행은 계정 ID 없이 임의 값만 갖는다.
const marker = (id: string, courseRatio: number) =>
  ({ id, kind: "virtual", lat: null, lon: null, courseRatio, status: "riding", capturedAt: 0 });
const element = (visible = true, attempt = 0) => <RetainedPageContext.Provider value={visible}>
  <CourseSpectateMap courseId="builtin_namsan" viewer={viewer} attempt={attempt} />
</RetainedPageContext.Provider>;
const settle = () => act(async () => {});

beforeEach(() => {
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  map.props = null;
  world.subscribe.mockClear();
  world.frame = { markers: [marker("anon-a", 0), marker("anon-b", 0.5)] };
  catalog.load.mockReset().mockResolvedValue({ courses: [], unlisted: new Set(), reachable: true });
  catalog.plan.mockReset().mockResolvedValue({ track: { distanceKm: 2, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127 }] } });
});

describe("CourseSpectateMap", () => {
  it("코스 경로 위에 코스 위치 비율대로 이름 없는 점을 놓는다", async () => {
    render(element());
    await settle();
    expect(screen.getByRole("region", { name: "남산 순환로 라이더 위치 지도" })).toBeInTheDocument();
    expect(world.subscribe.mock.lastCall![0]).toEqual({ courseId: "builtin_namsan" });
    expect(world.subscribe.mock.lastCall![5]).toBe(true);
    expect(map.props!.courseLatlngs).toEqual([[[37, 127], [37.01, 127]]]);
    expect(map.props!.participantDisplay).toBe("none");
    expect(map.props!.locations.map(location => [location.uid, location.rideKind])).toEqual([["anon-a", undefined], ["anon-b", undefined]]);
    expect(map.props!.locations[1]!.lat).toBeCloseTo(37.005, 4);
  });

  it("숨겼다 다시 보이면 지도를 새로 만들어 코스에 다시 맞춘다", async () => {
    const hidden = (mode: "visible" | "hidden") => <Activity mode={mode}>{element()}</Activity>;
    const view = render(hidden("visible"));
    await settle();
    const first = map.mounts;
    view.rerender(hidden("hidden"));
    await settle();
    view.rerender(hidden("visible"));
    await settle();
    expect(map.mounts).toBeGreaterThan(first);
    expect(screen.getByTestId("map")).toBeInTheDocument();
  });

  it("경로를 못 읽으면 지도 없이 두고 구독하지 않는다", async () => {
    catalog.plan.mockRejectedValue(new Error("offline"));
    render(element());
    await settle();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    expect(world.subscribe.mock.calls.every(([target]) => target === undefined)).toBe(true);
  });

  it("경로를 못 읽었으면 새로고침과 다시 보일 때 다시 읽고, 읽은 뒤에는 다시 읽지 않는다", async () => {
    const plan = { track: { distanceKm: 2, points: [{ lat: 37, lon: 127 }, { lat: 37.01, lon: 127 }] } };
    catalog.plan.mockReset().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline")).mockResolvedValue(plan);
    const view = render(element());
    await settle();
    expect(catalog.plan).toHaveBeenCalledTimes(1);
    view.rerender(element(true, 1));
    await settle();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    view.rerender(element(false, 1));
    view.rerender(element(true, 1));
    await settle();
    expect(screen.getByTestId("map")).toBeInTheDocument();
    view.rerender(element(true, 2));
    view.rerender(element(false, 2));
    view.rerender(element(true, 2));
    await settle();
    expect(catalog.plan).toHaveBeenCalledTimes(3);
  });

  it("관전 월드를 쓰지 않는 구성에서는 지도를 그리지 않는다", async () => {
    resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1" });
    render(element());
    await settle();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
  });

  it("거절된 뒤 다른 방으로 바꾸면 다시 시도한다", async () => {
    const room = (geometry: string) => <CourseSpectateMap courseId="builtin_namsan" geometry={geometry} length={2000} loop viewer={viewer} />;
    const view = render(room("a"));
    await settle();
    act(() => world.deny(4003));
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
    view.rerender(room("b"));
    await settle();
    expect(screen.getByTestId("map")).toBeInTheDocument();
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

  it("거절된 뒤 새로고침하면 구독을 닫았다가 한 번 다시 연다", async () => {
    const view = render(element());
    await settle();
    act(() => world.deny(4003));
    // 구독 대상을 비워야 같은 코스라도 새 연결이 열린다.
    expect(world.subscribe.mock.lastCall![0]).toBeUndefined();
    world.subscribe.mockClear();
    view.rerender(element(true, 1));
    await settle();
    expect(world.subscribe.mock.lastCall![0]).toEqual({ courseId: "builtin_namsan" });
    expect(screen.getByTestId("map")).toBeInTheDocument();
    act(() => world.deny(4003));
    await settle();
    expect(world.subscribe.mock.lastCall![0]).toBeUndefined();
    expect(screen.queryByTestId("map")).not.toBeInTheDocument();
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
