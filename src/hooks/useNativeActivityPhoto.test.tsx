import { logClientError } from "../services/errorLogger";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PHOTO_REVALIDATE_AFTER_MS, useNativeActivityPhoto } from "./useNativeActivityPhoto";
import { revokeCachedNativeActivityPhoto } from "../services/nativeActivityPhotoCache";
const mocks = vi.hoisted(() => ({ uid: "owner", services: { auth: { currentUser: { uid: "owner" } } }, load: vi.fn(), authorize: vi.fn(), create: vi.fn(), revoke: vi.fn() }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: () => ({ user: { uid: mocks.uid } }) }));
vi.mock("../contexts/FirebaseServicesContext", () => ({ useFirebaseServices: () => mocks.services }));
vi.mock("../services/nativeActivityPhoto", () => ({ loadNativeActivityPhoto: mocks.load, authorizeNativeActivityPhoto: mocks.authorize }));
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn() }));
const photo = { activityId: "ride", photoId: "photo" };
beforeEach(() => {
  vi.mocked(logClientError).mockClear();
  mocks.uid = "owner"; mocks.services = { auth: { currentUser: { uid: mocks.uid } } }; mocks.authorize.mockReset().mockResolvedValue(undefined); mocks.load.mockReset().mockResolvedValue(new Blob(["image"]));
  mocks.create.mockReset().mockImplementation(() => `blob:local-${mocks.create.mock.calls.length}`); mocks.revoke.mockReset();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: mocks.create, revokeObjectURL: mocks.revoke }));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it("defers the first read and shares the settled photo with viewport re-entry and a modal", async () => {
  const tile = renderHook(enabled => useNativeActivityPhoto(photo, enabled), { initialProps: false });
  expect(mocks.load).not.toHaveBeenCalled();
  tile.rerender(true);
  await waitFor(() => expect(tile.result.current.url).toBe("blob:local-1"));
  tile.rerender(false);
  expect(tile.result.current.url).toBe("blob:local-1");
  tile.rerender(true);
  const modal = renderHook(() => useNativeActivityPhoto(photo));
  expect(modal.result.current.url).toBe("blob:local-1");
  modal.unmount();
  tile.unmount();
  const revisit = renderHook(() => useNativeActivityPhoto(photo));
  expect(revisit.result.current.url).toBe("blob:local-1");
  expect(mocks.load).toHaveBeenCalledTimes(1);
  expect(mocks.authorize).not.toHaveBeenCalled();
  expect(mocks.revoke).not.toHaveBeenCalled();
});

it("discards a response from an earlier account even after switching back", async () => {
  let previous!: (blob: Blob) => void;
  mocks.load.mockReturnValueOnce(new Promise<Blob>(resolve => { previous = resolve; }));
  const view = renderHook(() => useNativeActivityPhoto(photo));
  mocks.uid = "other";
  view.rerender();
  mocks.uid = "owner";
  view.rerender();
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  await act(async () => previous(new Blob(["old"])));
  expect(view.result.current.url).toBe("blob:local-1");
  expect(mocks.create).toHaveBeenCalledTimes(1);
});

it.each(["services", "photo"])("does not display a response from another %s scope", async field => {
  let previous!: (blob: Blob) => void;
  mocks.load.mockReturnValueOnce(new Promise<Blob>(resolve => { previous = resolve; }));
  const view = renderHook(value => useNativeActivityPhoto(value), { initialProps: photo });
  if (field === "services") mocks.services = { auth: { currentUser: { uid: mocks.uid } } };
  view.rerender(field === "photo" ? { ...photo, photoId: "other" } : photo);
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  await act(async () => previous(new Blob(["old"])));
  expect(view.result.current.url).toBe("blob:local-1");
});

function visibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
}

it("masks and restores a recently authorized photo on tab changes without a new request", async () => {
  const view = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  visibility("hidden");
  expect(view.result.current.url).toBeNull();
  visibility("visible");
  expect(view.result.current.url).toBe("blob:local-1");
  expect(mocks.load).toHaveBeenCalledTimes(1);
  expect(mocks.authorize).not.toHaveBeenCalled();
  expect(mocks.revoke).not.toHaveBeenCalled();
});

it("drops known revoked access across the tile and modal without loading again", async () => {
  const tile = renderHook(() => useNativeActivityPhoto(photo));
  const modal = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(modal.result.current.url).toBe("blob:local-1"));
  act(() => revokeCachedNativeActivityPhoto(mocks.services as Parameters<typeof revokeCachedNativeActivityPhoto>[0], photo.activityId));
  expect(tile.result.current.url).toBeNull();
  expect(modal.result.current.url).toBeNull();
  expect(modal.result.current.error).toEqual({ code: "functions/permission-denied" });
  expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith("blob:local-1");
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("reports a native photo retry that fails before the image is available", async () => {
  const initialError = Object.assign(new Error("App Check unavailable"), { code: "functions/unavailable" });
  mocks.load.mockRejectedValueOnce(initialError);
  const r = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(r.result.current.error).toBe(initialError));

  const error = Object.assign(new Error("native photo not found"), { code: "functions/not-found" });
  mocks.load.mockRejectedValueOnce(error);
  act(() => r.result.current.retry());
  await waitFor(() => expect(r.result.current.error).toBe(error));
  expect(logClientError).toHaveBeenCalledTimes(2);
  expect(logClientError).toHaveBeenLastCalledWith("useNativeActivityPhoto.load", error, photo, mocks.services, mocks.services.auth.currentUser, "", expect.any(Function));
});

it("reports a failed first photo request without exposing stale bytes", async () => {
  const error = new Error("App Check unavailable");
  mocks.load.mockRejectedValueOnce(error);
  const { result } = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(result.current.error).toBe(error));
  expect(result.current.url).toBeNull();
  expect(logClientError).toHaveBeenCalledWith("useNativeActivityPhoto.load", error, photo, mocks.services, mocks.services.auth.currentUser, "", expect.any(Function));
});

it("does not poll authorization while the photo stays on screen", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "setInterval"] });
  try {
    const r = renderHook(() => useNativeActivityPhoto(photo));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(r.result.current.url).toBe("blob:local-1");
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(r.result.current.url).toBe("blob:local-1");
  } finally { vi.useRealTimers(); }
});
it("requires an explicit retry for expired authorization and renews without fetching the bytes", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const view = renderHook(enabled => useNativeActivityPhoto(photo, enabled), { initialProps: true });
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  now.mockReturnValue(1_000_000 + PHOTO_REVALIDATE_AFTER_MS);
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(mocks.authorize).not.toHaveBeenCalled();

  visibility("hidden");
  visibility("visible");
  view.rerender(false);
  view.rerender(true);
  expect(view.result.current.url).toBeNull();
  expect(mocks.authorize).not.toHaveBeenCalled();
  act(() => view.result.current.retry());
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  expect(mocks.authorize).toHaveBeenCalledTimes(1);
  expect(mocks.load).toHaveBeenCalledTimes(1);
  expect(mocks.revoke).not.toHaveBeenCalled();
});

it("discards expired bytes if the explicit access-only check denies permission", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const view = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(view.result.current.url).toBe("blob:local-1"));
  now.mockReturnValue(1_000_000 + PHOTO_REVALIDATE_AFTER_MS);
  visibility("hidden");
  visibility("visible");
  mocks.authorize.mockRejectedValueOnce({ code: "functions/permission-denied" });
  act(() => view.result.current.retry());
  await waitFor(() => expect(view.result.current.error).toEqual({ code: "functions/permission-denied" }));
  expect(view.result.current.url).toBeNull();
  expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith("blob:local-1");
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

it("purges cached bytes on an unauthenticated response and supports explicit recovery", async () => {
  const cached = renderHook(() => useNativeActivityPhoto(photo));
  await waitFor(() => expect(cached.result.current.url).toBe("blob:local-1"));

  mocks.load.mockRejectedValueOnce({ code: "functions/unauthenticated" });
  const next = renderHook(() => useNativeActivityPhoto({ ...photo, photoId: "other" }));
  await waitFor(() => expect(next.result.current.error).toEqual({ code: "functions/unauthenticated" }));
  expect(cached.result.current.url).toBeNull();
  expect(mocks.revoke).toHaveBeenCalledExactlyOnceWith("blob:local-1");
  expect(mocks.load).toHaveBeenCalledTimes(2);

  visibility("hidden");
  visibility("visible");
  expect(mocks.load).toHaveBeenCalledTimes(2);
  act(() => next.result.current.retry());
  await waitFor(() => expect(next.result.current.url).toBe("blob:local-2"));
  expect(mocks.load).toHaveBeenCalledTimes(3);
});
