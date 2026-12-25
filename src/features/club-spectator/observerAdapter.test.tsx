import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../__tests__/utils/renderWithProviders";
import { spectatorFixture } from "./fixtures";
import MeetingSpectatorView from "./MeetingSpectatorView";
import type { ObserverPackHost } from "../observer/props";

const map = vi.hoisted(() => ({props: vi.fn()}));
vi.mock("../../components/event/EventMap", () => ({default: (props: {locations: unknown[]}) => { map.props(props); return <div data-testid="map" />; }}));
vi.mock("../../vendor/world-observer", async importOriginal => ({
  ...await importOriginal<object>(),
  planObserverPacks: async () => ({files: [], bytes: 1_000_000, attribution: "OSM"}),
  pendingPackBytes: async () => 0,
  loadObserverPacks: async () => ({backdrop: new ArrayBuffer(1), rider: new ArrayBuffer(1), bike: new ArrayBuffer(1)}),
}));

beforeEach(() => { vi.stubGlobal("WebGL2RenderingContext", class {}); vi.stubGlobal("innerWidth", 1280); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const view = (patch = {}, deps = {}) => {
  const now = Date.now();
  return renderWithProviders(<MeetingSpectatorView snapshot={{...spectatorFixture(now), venue: "indoor", ...patch}} now={now} receivedAt={now}
    en={false} observerDeps={{env: {env: {}, userKey: "u", backdropAssetId: async () => "b"} as unknown as ObserverPackHost, ...deps}} />);
};
const table = (name: string) => screen.getByRole("table").querySelector(`[aria-pressed="true"]`)?.textContent === name;

it("무대에 초점이 있을 때만 키로 사람·시점·자동 중계를 바꾼다", () => {
  view({}, {env: null});
  const stage = screen.getByRole("region", {name: "옵저버 화면"});
  const auto = screen.getByRole("button", {name: "자동 중계"});
  expect(auto).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(screen.getByRole("textbox"), {key: "a"});
  expect(auto).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(stage, {key: "ArrowRight"});
  expect(auto).toHaveAttribute("aria-pressed", "false");
  const first = screen.getByRole("table").querySelector(`[aria-pressed="true"]`)!.textContent!;
  fireEvent.keyDown(stage, {key: "ArrowRight"});
  expect(table(first)).toBe(false);
  fireEvent.keyDown(stage, {key: "ArrowLeft"});
  expect(table(first)).toBe(true);
  fireEvent.keyDown(stage, {key: "1"});
  expect(screen.getByRole("button", {name: "드론"})).toHaveAttribute("aria-pressed", "true");
  fireEvent.keyDown(stage, {key: "a"});
  expect(auto).toHaveAttribute("aria-pressed", "true");
});

it("3D 장면을 열지 못하면 지도를 그대로 두고 한 번 알린다", async () => {
  const mount = vi.fn().mockRejectedValue(new Error("no webgl"));
  view({}, {loadScene: async () => mount});
  await waitFor(() => expect(screen.getByText("3D 화면을 열지 못해 지도로 보여 드려요.")).toBeInTheDocument());
  expect(mount).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("map")).toBeInTheDocument();
});

it("가이드 보기는 옵저버 조작 없이 지도와 표만 보인다", () => {
  view({guideView: true});
  expect(screen.queryByRole("region", {name: "옵저버 화면"})).not.toBeInTheDocument();
  expect(document.querySelector("[data-observer-id]")).toBeNull();
  expect(screen.getByTestId("map").closest(".club-live-map")).not.toBeNull();
  expect(map.props.mock.lastCall![0].chaseCamera).toBeUndefined();
  expect(map.props.mock.lastCall![0].broadcast).toBeUndefined();
});
