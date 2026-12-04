import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../contexts/LocaleContext", () => ({ useLocale: () => ({ units: "metric" }) }));
import { track } from "../services/analytics";
import { clearPublicActivityDetails } from "../services/publicActivityDetailCache";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
vi.mock("../services/analytics", () => ({ track: vi.fn() }));
import ActivityDetailRoute from "./ActivityDetailRoute";
const mocks = vi.hoisted(() => ({ load: vi.fn(), getDocs: vi.fn(), uid: "viewer", enabled: true, auth: { currentUser: { uid: "viewer" } }, owner: vi.fn(), ownerProps: vi.fn() }));
vi.mock("../services/runtimeConfig", () => ({ getRuntimeConfig: () => ({ publicActivityDetailEnabled: mocks.enabled }) }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: mocks.auth.currentUser, loading: false }) }));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => services }));
const services = { auth: mocks.auth, firestore: {} };
vi.mock("../services/publicActivityDetail", () => ({ isPublicActivityAccessError: (error: { code?: string }) => ["functions/permission-denied", "functions/not-found", "functions/failed-precondition"].includes(error.code ?? ""), createPublicActivityClient: () => ({ load: mocks.load }) }));
vi.mock("firebase/firestore", () => ({ collection: vi.fn(), doc: vi.fn(), onSnapshot: (_: unknown, _options: unknown, next: (snapshot: unknown) => void) => {
  next({ data: () => ({ seq: 1 }), metadata: { fromCache: false } });
  return () => {};
}, documentId: () => "__name__", getDocs: mocks.getDocs, query: vi.fn(), where: vi.fn(), limit: vi.fn() }));
vi.mock("./ActivityPage", () => ({ default: (props: { initialOwnerActivity?: unknown; detailMeasurement?: (outcome: string) => void; publicAccess?: { detailMeasurement?: (outcome: string) => void } }) => {
  if (props.publicAccess) return <div>public detail<button onClick={() => props.publicAccess?.detailMeasurement?.("success")}>body painted</button></div>;
  mocks.owner(); mocks.ownerProps(props); return <div>owner analysis</div>;
} }));
function route() { return <MemoryRouter initialEntries={["/activity/native"]}><Routes><Route path="/activity/:activityId" element={<ActivityDetailRoute />} /></Routes></MemoryRouter>; }
afterEach(cleanup);
beforeEach(() => { clearPublicActivityDetails(services as unknown as FirebaseServices); vi.clearAllMocks(); mocks.load.mockReset(); mocks.enabled = true; mocks.uid = "viewer"; mocks.auth.currentUser = { uid: "viewer" }; mocks.getDocs.mockResolvedValue({ docs: [] }); });
describe("activity route public/owner boundary", () => {
  it("preserves the full existing activity page and avoids the new API while rollout is off", async () => {
    mocks.enabled = false;
    render(route());
    expect(await screen.findByText("owner analysis")).toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it("never mounts owner data hooks for another person's activity", async () => {
    mocks.load.mockResolvedValue({ activity: { id: "native", userId: "owner" } });
    render(route());
    expect(await screen.findByText("public detail")).toBeInTheDocument();
    expect(mocks.owner).not.toHaveBeenCalled();
    expect(mocks.getDocs).not.toHaveBeenCalled();
  });
  it("preserves the existing owner analysis page", async () => {
    mocks.load.mockResolvedValue({ activity: { id: "native", userId: "viewer" } });
    render(route());
    expect(await screen.findByText("owner analysis")).toBeInTheDocument();
  });
  it("keeps owner analysis available before the new callable is deployed", async () => {
    mocks.load.mockRejectedValue(new Error("not deployed"));
    mocks.getDocs.mockResolvedValue({ docs: [{ id: "native", data: () => ({ userId: "viewer" }) }] });
    render(route());
    expect(await screen.findByText("owner analysis")).toBeInTheDocument();
  });
  it("fails closed when fallback cannot prove current ownership", async () => {
    mocks.load.mockRejectedValue(new Error("permission denied"));
    mocks.getDocs.mockResolvedValue({ docs: [{ id: "native", data: () => ({ userId: "owner" }) }] });
    render(route());
    await screen.findByRole("alert");
    expect(mocks.owner).not.toHaveBeenCalled();
  });
  it("does not mount an old owner result after account change", async () => {
    let resolve!: (data: unknown) => void;
    mocks.load.mockReturnValueOnce(new Promise(r => { resolve = r; })).mockRejectedValue(new Error("denied"));
    const view = render(route());
    mocks.uid = "next"; mocks.auth.currentUser.uid = "next";
    view.rerender(route());
    await act(async () => resolve({ activity: { id: "native", userId: "viewer" } }));
    expect(mocks.owner).not.toHaveBeenCalled();
  });
});

it("clears the previous owner surface immediately for a new session with the same uid", async () => {
  mocks.load.mockResolvedValueOnce({ activity: { id: "native", userId: "viewer" } }).mockReturnValueOnce(new Promise(() => {}));
  const view = render(route());
  expect(await screen.findByText("owner analysis")).toBeInTheDocument();
  mocks.auth.currentUser = { uid: "viewer" };
  view.rerender(route());
  expect(screen.queryByText("owner analysis")).not.toBeInTheDocument();
});

it.each(["permission-denied", "not-found", "failed-precondition", "unauthenticated"])("does not bypass authoritative %s with a raw owner fallback", async code => {
  mocks.load.mockRejectedValue({ code: `functions/${code}` });
  mocks.getDocs.mockResolvedValue({ docs: [{ id: "native", data: () => ({ userId: "viewer" }) }] });
  render(route());
  await screen.findByRole("alert");
  expect(mocks.getDocs).not.toHaveBeenCalled();
  expect(mocks.owner).not.toHaveBeenCalled();
});

it("starts before transport and waits for presented detail rather than the first response", async () => {
 let resolve!: (value: unknown) => void;
 mocks.load.mockReturnValueOnce(new Promise(r => { resolve = r; }));
 const view = render(route());
 expect(track).not.toHaveBeenCalled();
 await act(async () => resolve({activity:{id:"native",userId:"owner"}}));
 await screen.findByText("public detail");
 expect(track).not.toHaveBeenCalled();
 fireEvent.click(screen.getByText("body painted"));
 fireEvent.click(screen.getByText("body painted"));
 view.unmount();
 expect(track).toHaveBeenCalledTimes(1);
 expect(track).toHaveBeenCalledWith("activity_detail_ready", expect.objectContaining({outcome:"success"}));
});
it("records denied first requests and creates a new attempt on retry", async () => {
 mocks.load.mockRejectedValueOnce({code:"functions/permission-denied"}).mockResolvedValueOnce({activity:{id:"native",userId:"owner"}});
 render(route()); await screen.findByRole("alert");
 expect(track).toHaveBeenCalledWith("activity_detail_ready",expect.objectContaining({outcome:"access_denied"}));
 fireEvent.click(screen.getByRole("button"));
 await screen.findByText("public detail"); fireEvent.click(screen.getByText("body painted"));
 expect(track).toHaveBeenCalledTimes(2);
});
it("cancels a different viewer’s old request and never counts its late response", async () => {
 let resolve!: (value: unknown) => void;
 mocks.load.mockReturnValueOnce(new Promise(r => { resolve = r; })).mockReturnValueOnce(new Promise(() => {}));
 const view=render(route()); mocks.auth.currentUser={uid:"different-viewer"}; view.rerender(route());
 await act(async () => resolve({activity:{id:"native",userId:"owner"}}));
 expect(screen.queryByText("public detail")).not.toBeInTheDocument();
 expect(track).toHaveBeenCalledTimes(1);
 expect(track).toHaveBeenCalledWith("activity_detail_ready",expect.objectContaining({outcome:"cancelled"}));
 view.unmount(); expect(track).toHaveBeenCalledTimes(2);
});

it("keeps pending access in the detail layout and mounts no owner actions", () => {
 mocks.load.mockReturnValueOnce(new Promise(() => {}));
 render(route());
 expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
 expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
 expect(document.querySelector(".orider-embedded-state")).toBeNull();
 expect(mocks.owner).not.toHaveBeenCalled();
});
it("hands the authorized owner projection to a display-only bootstrap", async () => {
 const activity = { id: "native", userId: "viewer", description: "Ready overview", summary: { distance: 12000 } };
 mocks.load.mockResolvedValueOnce({ activity });
 render(route());
 await screen.findByText("owner analysis");
 expect(mocks.ownerProps).toHaveBeenCalledWith(expect.objectContaining({ initialOwnerActivity: activity }));
 expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("reuses a fresh authorization when the same detail is reopened", async () => {
  mocks.load.mockResolvedValue({ activity: { id: "native", userId: "owner" } });
  const first = render(route());
  await screen.findByText("public detail");
  first.unmount();
  render(route());
  await screen.findByText("public detail");
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("requires authorization again after an activity changed while the detail was closed", async () => {
  mocks.load.mockResolvedValue({ activity: { id: "native", userId: "owner" } });
  const first = render(route());
  await screen.findByText("public detail");
  first.unmount();
  fireEvent(window, new CustomEvent("orider:activity-content-changed", { detail: { activityId: "native" } }));
  mocks.load.mockRejectedValue({ code: "functions/permission-denied" });
  render(route());
  await screen.findByRole("alert");
  expect(mocks.load).toHaveBeenCalledTimes(2);
});
