import { initializeAnalytics, logEvent, setDefaultEventParameters } from "firebase/analytics";
import type { FirebaseApp } from "firebase/app";

const app = { name: "default" } as FirebaseApp;
vi.mock("./firebase", () => ({ getFirebaseApp: () => ({ name: "default" }) }));
vi.mock("./runtimeConfig", () => ({ isEmulatorRuntime: () => false }));
vi.mock("firebase/analytics", () => ({
  initializeAnalytics: vi.fn((app: FirebaseApp) => ({ app })),
  isSupported: vi.fn(async () => true),
  logEvent: vi.fn(),
  setDefaultEventParameters: vi.fn(),
  setUserId: vi.fn(),
  setUserProperties: vi.fn(),
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});
afterEach(() => history.replaceState(null, "", "/"));

it("sanitizes all queued and immediate events and initializes automatic events with origin only", async () => {
  const origin = location.origin;
  history.replaceState(null, "", "/ko/explore/athletes?keep=yes&%71=private-nickname&q=second");
  const { track, initAnalytics } = await import("./analytics");
  track("page_view", { page_path: "/ko/explore/athletes", page_location: location.href });
  track("any_event", { sample: 1, page_referrer: location.href });
  history.replaceState(null, "", "/ko/settings?tab=general");
  initAnalytics();
  expect(setDefaultEventParameters).toHaveBeenCalledWith({ page_location: origin, page_referrer: origin });
  expect(initializeAnalytics).toHaveBeenCalledWith(app, {
    config: { page_location: origin, page_referrer: origin, send_page_view: false },
  });
  expect(vi.mocked(logEvent).mock.calls.map(([, name, params]) => [name, params])).toEqual([
    ["page_view", { page_path: "/ko/explore/athletes", page_location: origin, page_referrer: origin }],
    ["any_event", { sample: 1, page_location: origin, page_referrer: origin }],
  ]);
  track("clean_route");
  expect(logEvent).toHaveBeenLastCalledWith(expect.anything(), "clean_route", {
    page_location: location.href, page_referrer: origin,
  });
  history.pushState(null, "", "/ko/clubs?q=another-private-nickname");
  track("immediate_event");
  expect(logEvent).toHaveBeenLastCalledWith(expect.anything(), "immediate_event", {
    page_location: origin, page_referrer: origin,
  });
});

it("removes callback credentials before the queue can outlive the callback URL", async () => {
  const origin = location.origin;
  history.replaceState(null, "", "/ko/strava/callback?%63ode=fixture-code&state=fixture-state");
  const { track, initAnalytics } = await import("./analytics");
  track("page_view", { page_path: "/ko/strava/callback" });
  history.replaceState(null, "", "/ko/settings");
  track("route_event", { page_referrer: origin + "/ko/connect#access_token=fixture-token" });
  initAnalytics();
  expect(vi.mocked(logEvent).mock.calls.map(([, name, params]) => [name, params])).toEqual([
    ["page_view", { page_path: "/ko/strava/callback", page_location: origin, page_referrer: origin }],
    ["route_event", { page_location: origin + "/ko/settings", page_referrer: origin }],
  ]);
});

it("redacts invitation parameters from landing and referrer URLs", async () => {
  const origin = location.origin;
  const { track, initAnalytics } = await import("./analytics");
  history.replaceState(null, "", "/ko/m/club/event?invite=fixture-invite");
  track("meeting_invite_view", { page_referrer: origin + "/ko/m/club/event#invite=fixture-referrer" });
  initAnalytics();
  expect(logEvent).toHaveBeenCalledExactlyOnceWith(expect.anything(), "meeting_invite_view", {
    page_location: origin, page_referrer: origin,
  });
});

it("captures the safe embedded address before asynchronous initialization", async () => {
  history.replaceState(null, "", "/ko/embed/explore?q=private-nickname");
  const { trackEmbedded } = await import("./analytics");
  const embedded = { name: "embedded" } as FirebaseApp;
  const pending = trackEmbedded(embedded, "embedded_event", { page_referrer: location.href });
  history.replaceState(null, "", "/ko/embed/explore?tab=courses");
  await pending;
  expect(logEvent).toHaveBeenCalledExactlyOnceWith({ app: embedded }, "embedded_event", {
    page_location: location.origin, page_referrer: location.origin,
  });
});
