import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PHOTO_REVALIDATE_AFTER_MS } from "../../hooks/useNativeActivityPhoto";
import { NativeActivityPhotoImage } from "./NativeActivityPhotoImage";

const mock = vi.hoisted(() => ({ load: vi.fn(), authorize: vi.fn(), create: vi.fn(), revoke: vi.fn() }));
vi.mock("../../services/nativeActivityPhoto", () => ({
  loadNativeActivityPhoto: mock.load,
  authorizeNativeActivityPhoto: mock.authorize,
}));
vi.mock("../../services/errorLogger", () => ({ logClientError: vi.fn() }));

let photoSequence = 0;
let photo: { activityId: string; photoId: string };
beforeEach(() => {
  photo = { activityId: "ride", photoId: `photo-${++photoSequence}` };
  mock.load.mockReset().mockResolvedValue(new Blob(["image"]));
  mock.authorize.mockReset().mockResolvedValue(undefined);
  mock.create.mockReset().mockImplementation(() => `blob:photo-${mock.create.mock.calls.length}`);
  mock.revoke.mockReset();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = mock.create;
    static revokeObjectURL = mock.revoke;
  });
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps a missing photo retryable without revoking activity access", async () => {
  const revoke = vi.fn();
  mock.load.mockRejectedValueOnce({ code: "functions/not-found" });
  render(<NativeActivityPhotoImage nativePhoto={photo} retryable onAccessRevoked={revoke} alt="Ride photo" />);
  const retry = await screen.findByRole("button", { name: "다시 시도" });
  expect(screen.getByRole("status").closest("[data-photo-state]")).toHaveAttribute("data-photo-state", "error");
  fireEvent.click(retry);
  expect(await screen.findByRole("img", { name: "Ride photo" })).toHaveAttribute("src", "blob:photo-1");
  expect(mock.load).toHaveBeenCalledTimes(2);
  expect(revoke).not.toHaveBeenCalled();
});
it("notifies the activity consumer when photo access is forbidden", async () => {
  const revoke = vi.fn();
  mock.load.mockRejectedValueOnce({ code: "functions/permission-denied" });
  render(<NativeActivityPhotoImage nativePhoto={photo} onAccessRevoked={revoke} alt="Ride photo" />);
  await waitFor(() => expect(revoke).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

function mockViewport() {
  let target: Element | null = null;
  let callback: IntersectionObserverCallback;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(onChange: IntersectionObserverCallback) { callback = onChange; }
    observe(element: Element) { target = element; }
    disconnect() { target = null; }
  });
  return (isIntersecting: boolean) => {
    if (target) act(() => callback([{ target, isIntersecting } as IntersectionObserverEntry], {} as IntersectionObserver));
  };
}

it("reuses a downloaded photo when it re-enters the viewport", async () => {
  const intersect = mockViewport();
  render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" />);
  expect(mock.load).not.toHaveBeenCalled();
  intersect(true);
  const image = await screen.findByRole("img");
  intersect(false);
  intersect(true);
  expect(screen.getByRole("img")).toBe(image);
  expect(mock.load).toHaveBeenCalledTimes(1);
  expect(mock.authorize).not.toHaveBeenCalled();
});

it("reuses the same feed photo through viewport re-entry and remount", async () => {
  const intersect = mockViewport();
  const view = render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" retainOnScroll />);
  expect(mock.load).not.toHaveBeenCalled();

  intersect(true);
  const image = await screen.findByRole("img", { name: "Ride photo" });
  fireEvent.load(image);
  intersect(false);
  expect(screen.getByRole("img")).toBe(image);
  intersect(true);
  expect(screen.getByRole("img")).toBe(image);
  expect(mock.load).toHaveBeenCalledTimes(1);
  expect(mock.authorize).not.toHaveBeenCalled();
  expect(mock.revoke).not.toHaveBeenCalled();

  view.unmount();
  render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" retainOnScroll />);
  expect(await screen.findByRole("img")).toHaveAttribute("src", "blob:photo-1");
  expect(mock.load).toHaveBeenCalledTimes(1);
  expect(mock.authorize).not.toHaveBeenCalled();
});

it("reuses a valid cached feed photo after returning to the tab", async () => {
  const intersect = mockViewport();
  render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" retainOnScroll />);
  intersect(true);
  fireEvent.load(await screen.findByRole("img"));

  const setVisibility = (state: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
  };
  setVisibility("hidden");
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(mock.revoke).not.toHaveBeenCalled();

  setVisibility("visible");
  intersect(false);
  expect(mock.load).toHaveBeenCalledTimes(1);
  intersect(true);
  expect(await screen.findByRole("img")).toHaveAttribute("src", "blob:photo-1");
  expect(mock.load).toHaveBeenCalledTimes(1);
  expect(mock.authorize).not.toHaveBeenCalled();
});

it.each(["download", "decode"])("retries a failed feed photo %s on viewport re-entry", async failure => {
  if (failure === "download") mock.load.mockRejectedValueOnce(new Error("Photo download failed"));
  const intersect = mockViewport();
  const view = render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" retainOnScroll />);
  intersect(true);
  if (failure === "decode") fireEvent.error(await screen.findByRole("img"));
  await waitFor(() => expect(view.container.querySelector("[data-photo-state]")).toHaveAttribute("data-photo-state", "error"));
  expect(mock.load).toHaveBeenCalledTimes(1);

  intersect(false);
  expect(mock.load).toHaveBeenCalledTimes(1);
  intersect(true);
  expect(await screen.findByRole("img")).toHaveAttribute("src", failure === "download" ? "blob:photo-1" : "blob:photo-2");
  expect(mock.load).toHaveBeenCalledTimes(2);
});

it("waits for an explicit retry when a cached photo is no longer valid", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const intersect = mockViewport();
  render(<NativeActivityPhotoImage nativePhoto={photo} alt="Ride photo" retainOnScroll retryable />);
  intersect(true);
  fireEvent.load(await screen.findByRole("img"));

  now.mockReturnValue(1_000_000 + PHOTO_REVALIDATE_AFTER_MS);
  await act(async () => window.dispatchEvent(new Event("focus")));
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(mock.load).toHaveBeenCalledTimes(1);
  expect(mock.authorize).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  expect(await screen.findByRole("img")).toHaveAttribute("src", "blob:photo-1");
  expect(mock.authorize).toHaveBeenCalledTimes(1);
  expect(mock.load).toHaveBeenCalledTimes(1);
});
