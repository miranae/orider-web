import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ObserverPackHost, ObserverRider } from "./props";
import { useObserver } from "./useObserver";

const packs = vi.hoisted(() => ({load: vi.fn()}));
vi.mock("../../vendor/world-observer", async importOriginal => ({
  ...await importOriginal<object>(),
  planObserverPacks: async () => ({files: [], bytes: 1, attribution: ""}),
  pendingPackBytes: async () => 0,
  loadObserverPacks: packs.load,
}));
afterEach(() => vi.unstubAllGlobals());

const rider: ObserverRider = {uid: "a", name: "가", rank: 1, status: "RIDING", position: {lat: 37.5, lng: 127}, speedMps: 8, gapToLeaderM: 0, powerWatts: null};
const course = (courseId: string) => ({courseId, name: courseId, distanceM: 1000, points: [{lat: 37.5, lon: 127}, {lat: 37.509, lon: 127}]});
const base = () => ({enabled: true, live: true, course: course("one"), serverNowMs: Date.now(),
  samples: [{uid: "a", lat: 37.5, lng: 127, sampledAtMs: Date.now(), speedMps: 8, status: "RIDING" as const, courseM: 10}],
  riders: [rider], preferences: {selectedUid: null, mapMode: "course" as const}, onChange: vi.fn(), packs: null, onError: vi.fn()});

it("자동 중계 중에 화면을 끌면 보던 사람을 고른 채 한 번만 저장한다", async () => {
  const options = base();
  const {result} = renderHook(() => useObserver(options));
  await waitFor(() => expect(result.current.autoUid).toBe("a"));
  act(() => { result.current.userCamera(); result.current.userCamera(); });
  act(() => result.current.userCamera());
  expect(options.onChange).toHaveBeenCalledTimes(1);
  expect(options.onChange.mock.calls[0]![0]).toMatchObject({auto: false, selectedUid: "a", mapMode: "rider"});
});

it("받는 동안 코스가 바뀌면 옛 배경을 올리지 않는다", async () => {
  vi.stubGlobal("WebGL2RenderingContext", class {});
  vi.stubGlobal("innerWidth", 1280);
  let finish!: (assets: unknown) => void;
  packs.load.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockImplementation(() => new Promise(() => {}));
  const options = {...base(), packs: {env: {}, userKey: "u", backdropAssetId: async () => "b"} as unknown as ObserverPackHost};
  const {result, rerender} = renderHook((courseId: string) => useObserver({...options, course: course(courseId)}), {initialProps: "one"});
  await waitFor(() => expect(packs.load).toHaveBeenCalledTimes(1));
  rerender("two");
  await act(async () => finish({backdrop: new ArrayBuffer(1)}));
  expect(result.current.assets).toBeNull();
  await waitFor(() => expect(packs.load).toHaveBeenCalledTimes(2));
});
