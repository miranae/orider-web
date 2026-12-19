import { ACTIVITY_METRICS_VERSION } from "@shared/types/activity-metrics";
import { encodePolyline } from "../../../utils/polyline";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../../../contexts/LocaleContext", () => ({ useLocale: () => ({ units: "metric" }) }));
import { ActivityPublicAccess } from "./ActivityPublicAccess";
import type { PublicActivityDetail } from "../../../services/publicActivityDetail";
import { PUBLIC_ACCESS_VERIFIED_TTL_MS } from "../../../hooks/usePublicActivitySession";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { clearPublicActivityDetails } from "../../../services/publicActivityDetailCache";
const state = vi.hoisted(() => ({ snapshots: vi.fn(), user: { uid: "viewer" } as { uid: string } | null, load: vi.fn(), signIn: vi.fn() }));
vi.mock("firebase/firestore", async importOriginal => ({
  ...await importOriginal<typeof import("firebase/firestore")>(),
  doc: (_: unknown, collection: string, id: string) => ({ path: `${collection}/${id}` }),
  onSnapshot: state.snapshots,
}));
function changeActivity(activityId = "a") {
  act(() => window.dispatchEvent(new CustomEvent("orider:activity-content-changed", { detail: { activityId } })));
}
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => ({ user: state.user, signIn: state.signIn }) }));
vi.mock("../../../services/publicActivityDetail", () => ({ createPublicActivityClient: () => ({ load: state.load }), isPublicActivityAccessError: (error: {code?: string}) => ["functions/permission-denied", "functions/not-found"].includes(error.code ?? "") }));
const detail = { activity: { id: "a", userId: "owner", source: "health_connect", groupId: "g", groupRideId: "ride", segmentEffortCount: 4, description: "기존 상세", summary: {}, activityRevision: "r1" }, viewerHasKudos: false, metrics: { schemaVersion: 3, status: "final", metrics: { version: 41, avgPower: 0 } }, content: { activityId: "a", status: "ready", comments: [] } } as unknown as PublicActivityDetail;
const options = { activityId: "a", retryKey: 0, onReady: () => {}, onError: () => {} };
function Probe() { return <MemoryRouter><ActivityPublicAccess {...options}>{({model}) => <output>{JSON.stringify({ source: model.activity?.source, group: model.activity?.groupRideId, count: model.activity?.segmentEffortCount, power: model.metrics.metrics?.avgPower })}</output>}</ActivityPublicAccess></MemoryRouter>; }
beforeEach(() => {
  const services = renderHook(useFirebaseServices);
  clearPublicActivityDetails(services.result.current);
  services.unmount();
  state.user = { uid: "viewer" }; state.signIn.mockReset(); state.load.mockReset().mockResolvedValue(detail);
  state.snapshots.mockReset().mockImplementation((_ref, _options, next) => {
    next({ data: () => ({ seq: 1 }), metadata: { fromCache: false } });
    return () => {};
  });
});
it("로그인하지 않은 사람의 접근 거부 문구를 누르면 로그인 창을 연다 — 새 버튼은 없다", async () => {
  state.user = null;
  state.load.mockRejectedValue({ code: "functions/permission-denied" });
  render(<Probe />);
  const message = await screen.findByRole("button", { name: /활동을 볼 수 없습니다/ });
  expect(screen.getAllByRole("button").map(button => button.textContent)).toEqual([message.textContent, "다시 시도"]);
  fireEvent.click(message);
  expect(state.signIn).toHaveBeenCalledTimes(1);
});
it("로그인한 사람의 접근 거부 문구는 글자 그대로다", async () => {
  state.load.mockRejectedValue({ code: "functions/permission-denied" });
  render(<Probe />);
  expect(await screen.findByText(/활동을 볼 수 없습니다/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /활동을 볼 수 없습니다/ })).not.toBeInTheDocument();
});
it("retains the server's source, group, segment count and measured zero in the shared model", async () => {
  render(<Probe />);
  expect(await screen.findByText('{"source":"health_connect","group":"ride","count":4,"power":0}')).toBeVisible();
});
it.each(["complete", "partial_terminal", undefined])("marks previous public averages as retained only with saved coverage %s", async coverage => {
  state.load.mockResolvedValue({ ...detail, metrics: {
    version: ACTIVITY_METRICS_VERSION, avgPower: 142, inputPending: true, inputCoverage: "pending", savedInputCoverage: coverage,
  } });
  render(<MemoryRouter><ActivityPublicAccess {...options}>{({ model }) => {
    const { status, metrics } = model.metrics;
    return <output>{JSON.stringify([status, metrics?.inputPending, metrics?.inputCoverage, metrics?.avgPower])}</output>;
  }}</ActivityPublicAccess></MemoryRouter>);
  expect(await screen.findByText(JSON.stringify([coverage === undefined ? "ready" : "stale", coverage === undefined, coverage ?? "pending", 142]))).toBeVisible();
});

it("masks the previous detail immediately on same-UID session replacement", async () => {
  const view = render(<Probe />);
  await screen.findByText(/health_connect/);
  let resolve!: (value: PublicActivityDetail) => void;
  state.load.mockReturnValue(new Promise(yes => { resolve = yes; }));
  state.user = { uid: "viewer" }; view.rerender(<Probe />);
  expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument();
  await act(async () => resolve(detail));
  expect(await screen.findByText(/health_connect/)).toBeVisible();
});
it("hides existing analysis during current-permission revalidation and removes it after denial", async () => {
  const activityRegistration = vi.spyOn(window, "addEventListener");
  render(<Probe />); await screen.findByText(/health_connect/);
  await waitFor(() => expect(activityRegistration).toHaveBeenCalledWith("orider:activity-content-changed", expect.any(Function)));
  state.load.mockRejectedValue({ code: "functions/permission-denied" });
  changeActivity();
  expect(screen.getByText(/health_connect/)).not.toBeVisible();
  await waitFor(() => expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument());
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it("preserves the authorized layout but blocks stale content during refresh, then restores it", async () => {
  const activityRegistration = vi.spyOn(window, "addEventListener");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 2400 } as DOMRect);
  render(<Probe />);
  const body = await screen.findByText(/health_connect/);
  await waitFor(() => expect(activityRegistration).toHaveBeenCalledWith("orider:activity-content-changed", expect.any(Function)));
  let resolve!: (value: PublicActivityDetail) => void;
  state.load.mockReturnValue(new Promise(yes => { resolve = yes; }));
  changeActivity();
  const shield = body.closest("[inert]");
  expect(shield).toHaveAttribute("aria-hidden", "true");
  expect(shield).toHaveStyle({ height: "2400px", opacity: "0", pointerEvents: "none", visibility: "hidden", overflow: "hidden" });
  expect(body).not.toBeVisible();
  await act(async () => resolve(detail));
  expect(body).toBeVisible();
  expect(body.closest("[inert]")).toBeNull();
  expect(shield).not.toHaveStyle({ height: "2400px" });
});
it("removes the preserved layout when current access is denied", async () => {
  const activityRegistration = vi.spyOn(window, "addEventListener");
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ height: 2400 } as DOMRect);
  render(<Probe />); await screen.findByText(/health_connect/);
  await waitFor(() => expect(activityRegistration).toHaveBeenCalledWith("orider:activity-content-changed", expect.any(Function)));
  state.load.mockRejectedValue({ code: "functions/permission-denied" });
  changeActivity();
  await waitFor(() => expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument());
  expect(document.querySelector("[inert]")).toBeNull();
  expect(document.querySelector('[style*="2400px"]')).toBeNull();
});
it("removes map geometry from the model while preserving only layout during revalidation", async () => {
  const activityRegistration = vi.spyOn(window, "addEventListener");
  const mapped = { ...detail, mapPreview: { encodedPolyline: "authorized-track", imageUrl: "https://example.test/map" } } as PublicActivityDetail;
  state.load.mockResolvedValue(mapped);
  render(<MemoryRouter><ActivityPublicAccess {...options}>{({ model }) => <output data-testid="map-model">{JSON.stringify({ track: model.activity?.thumbnailTrack, image: model.activity?.mapImageUrl })}</output>}</ActivityPublicAccess></MemoryRouter>);
  await waitFor(() => expect(screen.getByTestId("map-model")).toHaveTextContent("authorized-track"));
  await waitFor(() => expect(activityRegistration).toHaveBeenCalledWith("orider:activity-content-changed", expect.any(Function)));
  state.load.mockReturnValue(new Promise(() => {}));
  changeActivity();
  expect(screen.getByTestId("map-model")).toHaveTextContent('{"track":"","image":null}');
  expect(screen.getByTestId("map-model")).not.toBeVisible();
});

function tabClock() {
  const verifiedAt = 100_000;
  const now = vi.spyOn(Date, "now").mockReturnValue(verifiedAt);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  return {
    advance: (age: number) => now.mockReturnValue(verifiedAt + age),
    show: (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      fireEvent(document, new Event("visibilitychange"));
    },
  };
}

it("reuses verified detail on focus and a return just before expiry", async () => {
  const tab = tabClock();
  await act(async () => { render(<Probe />); });
  const body = screen.getByText(/health_connect/);
  fireEvent.focus(window);
  tab.show("hidden");
  expect(body).not.toBeVisible();
  tab.advance(PUBLIC_ACCESS_VERIFIED_TTL_MS - 1);
  tab.show("visible");
  expect(body).toBeVisible();
  expect(state.load).toHaveBeenCalledTimes(1);
});

it.each([0, 60_000])("rechecks once at TTL plus %i ms and restores updated detail", async offset => {
  const tab = tabClock();
  const initial = { ...detail, mapPreview: { encodedPolyline: "old-track", imageUrl: null } };
  const fresh = { ...detail, activity: { ...detail.activity, description: "갱신된 상세" },
    mapPreview: { encodedPolyline: "new-track", imageUrl: null } };
  let resolve!: (value: PublicActivityDetail) => void;
  state.load.mockResolvedValueOnce(initial).mockReturnValueOnce(new Promise(yes => { resolve = yes; }));
  await act(async () => {
    render(<MemoryRouter><ActivityPublicAccess {...options}>{({ model }) =>
      <div>{model.activity?.description}<span>{model.activity?.thumbnailTrack}</span></div>
    }</ActivityPublicAccess></MemoryRouter>);
  });
  const body = screen.getByText("기존 상세");
  expect(screen.getByText("old-track")).toBeVisible();

  tab.advance(PUBLIC_ACCESS_VERIFIED_TTL_MS + offset);
  fireEvent.focus(window);
  expect(state.load).toHaveBeenCalledTimes(1);
  tab.show("hidden");
  tab.show("visible");
  expect(body).not.toBeVisible();
  expect(screen.queryByText("old-track")).not.toBeInTheDocument();
  expect(screen.getByRole("status")).toBeVisible();
  expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();

  tab.show("visible");
  fireEvent.focus(window);
  tab.show("hidden");
  expect(state.load).toHaveBeenCalledTimes(2);
  await act(async () => resolve(fresh));
  expect(screen.getByText("갱신된 상세")).not.toBeVisible();
  tab.show("visible");
  expect(screen.getByText("갱신된 상세")).toBeVisible();
  expect(screen.getByText("new-track")).toBeVisible();
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(state.load).toHaveBeenCalledTimes(2);
});

it.each(["network error", "timeout"])("offers manual retry after a recheck %s", async failure => {
  const tab = tabClock();
  await act(async () => { render(<Probe />); });
  const body = screen.getByText(/health_connect/);
  if (failure === "timeout") {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.load.mockReturnValueOnce(new Promise(() => {}));
  } else {
    state.load.mockRejectedValueOnce(new Error("network unavailable"));
  }
  tab.show("hidden");
  tab.advance(PUBLIC_ACCESS_VERIFIED_TTL_MS);
  await act(async () => { tab.show("visible"); });
  if (failure === "timeout") {
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(1); });
    vi.useRealTimers();
  }
  const retry = screen.getByRole("button", { name: "다시 시도" });
  expect(screen.getByRole("alert")).toBeVisible();
  expect(body).not.toBeVisible();
  tab.show("hidden");
  tab.show("visible");
  expect(state.load).toHaveBeenCalledTimes(2);
  await act(async () => { fireEvent.click(retry); });
  expect(screen.getByText(/health_connect/)).toBeVisible();
  expect(state.load).toHaveBeenCalledTimes(3);
});

it("removes the old detail when the expired tab recheck is denied", async () => {
  const tab = tabClock();
  state.load.mockResolvedValueOnce(detail).mockRejectedValueOnce({ code: "functions/permission-denied" });
  await act(async () => { render(<Probe />); });
  tab.show("hidden");
  tab.advance(PUBLIC_ACCESS_VERIFIED_TTL_MS);
  await act(async () => { tab.show("visible"); });
  expect(screen.getByRole("alert")).toHaveTextContent(/활동을 볼 수 없습니다/);
  expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument();
  expect(state.load).toHaveBeenCalledTimes(2);
});

it("starts one revalidation for a changed remote revision and no read for the initial or repeated revision", async () => {
  render(<Probe />);
  await screen.findByText(/health_connect/);
  const onActivitySnapshot = state.snapshots.mock.calls.find(([ref]) => ref.path === "activity_map_signals/a")?.[2];
  expect(onActivitySnapshot).toBeTypeOf("function");
  const signal = (seq: number) => act(() => onActivitySnapshot({ metadata: { fromCache: false }, data: () => ({ seq }) }));
  signal(1);
  signal(1);
  changeActivity("another-activity");
  expect(state.load).toHaveBeenCalledTimes(1);
  signal(2);
  signal(2);
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByText(/health_connect/)).toBeVisible());
  expect(state.load).toHaveBeenCalledTimes(2);
});

it("does not reveal the previous account from a pending expired tab recheck", async () => {
 const tab = tabClock();
 const view = render(<Probe />); await screen.findByText(/health_connect/);
 await waitFor(() => expect(state.snapshots).toHaveBeenCalled());
 let old!: (value: PublicActivityDetail) => void;
 state.load.mockReturnValueOnce(new Promise(yes => { old = yes; })).mockReturnValue(new Promise(() => {}));
 tab.show("hidden");
 tab.advance(PUBLIC_ACCESS_VERIFIED_TTL_MS);
 tab.show("visible");
 expect(state.load).toHaveBeenCalledTimes(2);
 state.user = { uid: "another-viewer" }; view.rerender(<Probe />);
 expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument();
 await act(async () => old(detail));
 expect(screen.queryByText(/health_connect/)).not.toBeInTheDocument();
 expect(document.querySelector("[inert]")).toBeNull();
});

it("passes bounded disconnected detail geometry separately and drops it during ACL revalidation", async () => {
 const activityRegistration = vi.spyOn(window, "addEventListener");
 const parts: [number,number][][] = [[[37,127],[37.01,127.01]],[[38,128],[38.01,128.01]]];
 state.load.mockResolvedValue({ ...detail, mapPreview: { encodedPolyline:null, encodedPolylineParts:parts.map(encodePolyline), imageUrl:"https://example.test/stale-joined" } });
 render(<MemoryRouter><ActivityPublicAccess {...options}>{({model,routeParts}) => <output data-testid="segmented-model">{JSON.stringify({parts:routeParts,track:model.activity?.thumbnailTrack,image:model.activity?.mapImageUrl})}</output>}</ActivityPublicAccess></MemoryRouter>);
 await waitFor(() => expect(screen.getByTestId("segmented-model")).toHaveTextContent(JSON.stringify({parts,track:"",image:null})));
 await waitFor(() => expect(activityRegistration).toHaveBeenCalledWith("orider:activity-content-changed", expect.any(Function)));
 state.load.mockReturnValue(new Promise(() => {}));
 changeActivity();
 expect(screen.getByTestId("segmented-model")).toHaveTextContent('{"track":"","image":null}');
 expect(screen.getByTestId("segmented-model")).not.toBeVisible();
});
