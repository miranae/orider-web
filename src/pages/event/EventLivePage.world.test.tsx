/** 공개 라이브의 운영 월드 연결(#2577). 실제 useWorldEvent 를 가짜 소켓으로 돌린다. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeConfigForTests } from "../../services/runtimeConfig";
import { roomFrame, roomMessage, rosterMessage } from "../../__tests__/fixtures/roomFrame";

const auth = vi.hoisted(() => ({ user: null as null | { uid: string; getIdToken: () => Promise<string> } }));
const t = vi.hoisted(() => (key: string) => key);
const heartbeat = vi.hoisted(() => vi.fn(async () => ({})));
const read = vi.hoisted(() => vi.fn());
const unsubscribeViewers = vi.hoisted(() => vi.fn());
const subscribe = vi.hoisted(() => vi.fn());
const observer = vi.hoisted(() => ({ frame: null as unknown, select: (_uid: string | null) => {} }));
const log = vi.hoisted(() => vi.fn());
vi.mock("react-router-dom", () => ({ useParams: () => ({ eventId: "event-1" }), useSearchParams: () => [new URLSearchParams()] }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t, i18n: { language: "ko" } }) }));
vi.mock("../../components/LocalizedLink", () => ({ LocalizedLink: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("../../hooks/useLocalizedNavigate", () => ({ useLocalizedNavigate: () => vi.fn() }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: auth.user, loading: false }) }));
vi.mock("../../contexts/DialogContext", () => ({ useDialog: () => ({ alert: vi.fn() }) }));
const services = vi.hoisted(() => ({ getAppCheckToken: async () => "app-check" }));
vi.mock("../../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => services }));
vi.mock("../../features/ride-world/worldReadiness", () => ({ watchWorldReadiness: (_url: string, ready: (value: boolean) => void) => { ready(true); return () => {}; } }));
vi.mock("../../services/firebase", () => ({ firestore: {}, functions: {}, ensureAppCheckReady: async () => {} }));
vi.mock("../../services/errorLogger", () => ({ logClientError: log }));
vi.mock("firebase/functions", () => ({ httpsCallable: () => heartbeat }));
vi.mock("firebase/firestore", () => ({ doc: (_db: unknown, ...path: string[]) => path.join("/"), getDoc: read, onSnapshot: subscribe }));
vi.mock("../../components/event/EventMap", () => ({ default: () => null }));
vi.mock("../../hooks/useProfileAvatarDisplayUrl", () => ({ useProfileAvatarDisplayUrl: () => null, useProfileAvatarLoadError: () => () => {} }));
vi.mock("../../features/event/observer/EventObserverMap", () => ({
  default: (props: { worldFrame: unknown; onSelectParticipant: (uid: string | null) => void }) => {
    observer.frame = props.worldFrame; observer.select = props.onSelectParticipant; return null;
  },
}));

import EventLivePage from "./EventLivePage";

class FakeSocket extends EventTarget {
  static instances: FakeSocket[] = [];
  static OPEN = 1; static CLOSING = 2;
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  constructor() { super(); FakeSocket.instances.push(this); }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  open() { this.readyState = 1; this.dispatchEvent(new Event("open")); }
  receive() {
    for (const data of [JSON.stringify(roomMessage("event-1")), JSON.stringify(rosterMessage([])), roomFrame()]) {
      this.dispatchEvent(new MessageEvent("message", { data }));
    }
  }
  close(code = 1000) { if (this.readyState >= 2) return; this.readyState = 3; this.dispatchEvent(Object.assign(new Event("close"), { code })); }
}
const member = (uid: string) => ({ uid, getIdToken: async () => "id" });
const rider = (uid: string, bib: number) => ({ uid, bib, lat: 37, lng: 127, speed: 20, distance: 1, status: "RIDING", displayName: uid });
const sockets = () => FakeSocket.instances;
const open = async () => fireEvent.click(await screen.findByRole("button", { name: "observer.open" }));
let hidden = false;

beforeEach(() => {
  auth.user = member("viewer-a"); hidden = false; observer.frame = null; FakeSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  resetRuntimeConfigForTests({ firebaseProjectId: "miranae-orider-g1", worldEventViewsEnabled: true });
  heartbeat.mockClear(); log.mockClear(); unsubscribeViewers.mockClear();
  subscribe.mockReset().mockImplementation(() => unsubscribeViewers);
  read.mockReset().mockImplementation(async (path: string) => path === "events/event-1"
    ? { exists: () => true, data: () => ({ info: { name: "Live fixture", status: "LIVE" } }) }
    : { exists: () => true, data: () => ({ timestamp: Date.now(), locations: [rider("one", 1), rider("two", 2)] }) });
});
afterEach(() => { Reflect.deleteProperty(document, "hidden"); vi.unstubAllGlobals(); resetRuntimeConfigForTests(); });

describe("public live world connection", () => {
  it("never connects for a signed-out visitor", async () => {
    auth.user = null;
    render(<EventLivePage />);
    await open();
    await act(async () => {});
    expect(sockets()).toHaveLength(0);
  });

  it("connects only while the broadcast view is shown and the tab is visible, keeping viewer presence", async () => {
    const view = render(<EventLivePage />);
    await screen.findByRole("button", { name: "observer.open" });
    await act(async () => {});
    expect(sockets()).toHaveLength(0);
    await open();
    await waitFor(() => expect(sockets()).toHaveLength(1));
    act(() => { sockets()[0]!.open(); sockets()[0]!.receive(); });
    expect(observer.frame).not.toBeNull();
    expect(unsubscribeViewers).not.toHaveBeenCalled();
    expect(heartbeat).not.toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    fireEvent.click(screen.getByRole("button", { name: "observer.close" }));
    expect(sockets()[0]!.readyState).toBe(3);
    await open();
    await waitFor(() => expect(sockets()).toHaveLength(2));
    act(() => { hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
    expect(sockets()[1]!.readyState).toBe(3);
    act(() => { hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(sockets()).toHaveLength(3));
    view.unmount();
    expect(sockets()[2]!.readyState).toBe(3);
  });

  it("keeps one subscription when another rider is picked in the broadcast view", async () => {
    render(<EventLivePage />);
    await open();
    await waitFor(() => expect(sockets()).toHaveLength(1));
    act(() => { sockets()[0]!.open(); sockets()[0]!.receive(); });
    act(() => observer.select("two"));
    act(() => observer.select("one"));
    expect(sockets()[0]!.sent).toHaveLength(1);
    expect(sockets()[0]!.sent[0]).not.toHaveProperty("trackBib");
  });

  it("stays on the snapshot without retrying after a refusal, without uid in the error context", async () => {
    render(<EventLivePage />);
    await open();
    await waitFor(() => expect(sockets()).toHaveLength(1));
    vi.useFakeTimers();
    try {
      act(() => { sockets()[0]!.open(); sockets()[0]!.close(4003); });
      act(() => { hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
      act(() => { hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    } finally { vi.useRealTimers(); }
    expect(sockets()).toHaveLength(1);
    expect(observer.frame).toBeNull();
    expect(JSON.stringify(log.mock.calls.map(([source, , context]) => [source, context]))).not.toContain("viewer-a");
  });

  it("drops the previous account's frame when the account changes", async () => {
    const view = render(<EventLivePage />);
    await open();
    await waitFor(() => expect(sockets()).toHaveLength(1));
    act(() => { sockets()[0]!.open(); sockets()[0]!.receive(); });
    auth.user = member("viewer-b");
    view.rerender(<EventLivePage />);
    expect(sockets()[0]!.readyState).toBe(3);
    expect(observer.frame).toBeNull();
    act(() => sockets()[0]!.receive());
    expect(observer.frame).toBeNull();
    await waitFor(() => expect(sockets()).toHaveLength(2));
  });
});
