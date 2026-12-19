import { beforeEach, expect, it, vi } from "vitest";
import type { Auth } from "firebase/auth";
import type { FirebaseStorage } from "firebase/storage";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { logClientError } from "../services/errorLogger";
import { createEmbeddedShareImage, HOST_SHARE_IMAGE_CAPABILITY, HOST_SHARE_IMAGE_CONTEXT_CAPABILITY } from "./shareImage";

const storage = vi.hoisted(() => ({ ref: vi.fn(), uploadBytes: vi.fn(), deleteObject: vi.fn() }));
vi.mock("firebase/storage", () => storage);
vi.mock("../services/errorLogger", () => ({ logClientError: vi.fn() }));

function fixture(capabilities = [HOST_SHARE_IMAGE_CAPABILITY]) {
  const viewer = { uid: "rider", isAnonymous: false };
  const auth = { currentUser: viewer } as Auth;
  const approved = vi.fn(() => true);
  const services = { auth, ensureAppCheckReady: vi.fn().mockResolvedValue(undefined), isSessionApproved: approved } as unknown as FirebaseServices;
  const instance = {} as FirebaseStorage;
  const getStorage = vi.fn(() => instance);
  const send = vi.fn();
  return { share: createEmbeddedShareImage(capabilities, services, getStorage, { send }), instance, getStorage, send, approved };
}

beforeEach(() => {
  vi.resetAllMocks();
  storage.ref.mockImplementation((_instance: unknown, path: string) => ({ fullPath: path }));
  storage.uploadBytes.mockResolvedValue({});
  storage.deleteObject.mockResolvedValue(undefined);
});

it.each([[], [HOST_SHARE_IMAGE_CONTEXT_CAPABILITY]].map(capabilities => ({ capabilities })))("requires the base share capability with $capabilities", ({ capabilities }) => {
  const { share, getStorage, send } = fixture(capabilities);
  expect(share).toBeNull();
  expect(getStorage).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("uploads a PNG to the authenticated rider’s private path before sending only that path", async () => {
  const { share, instance, send } = fixture();
  const png = new Blob(["demo"], { type: "image/png" });
  await share!(png, "rider", () => true);
  const path: unknown = storage.ref.mock.calls[0]?.[1];
  expect(path).toMatch(/^share_cards\/rider\/[A-Za-z0-9_-]{16,64}\.png$/);
  expect(storage.ref).toHaveBeenCalledWith(instance, path);
  expect(storage.uploadBytes).toHaveBeenCalledWith({ fullPath: path }, png, { contentType: "image/png" });
  expect(send).toHaveBeenCalledExactlyOnceWith("share.image", { storagePath: path });
  expect(storage.uploadBytes.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]!);
});

const contextCapabilities = [HOST_SHARE_IMAGE_CAPABILITY, HOST_SHARE_IMAGE_CONTEXT_CAPABILITY];
const crew = { cardKind: "crew", eventId: "meeting-b" } as const;
const png = new Blob(["demo"], { type: "image/png" });

it.each([
  { name: "accepted crew", capabilities: contextCapabilities, context: crew, fields: crew },
  { name: "legacy crew", capabilities: [HOST_SHARE_IMAGE_CAPABILITY], context: crew, fields: {} },
  { name: "ordinary card", capabilities: contextCapabilities, context: undefined, fields: {} },
  { name: "blank event ID", capabilities: contextCapabilities, context: { ...crew, eventId: " " }, fields: {} },
])("sends the exact payload for $name", async ({ capabilities, context, fields }) => {
  const { share, send } = fixture(capabilities);
  await share!(png, "rider", () => true, context);
  expect(send).toHaveBeenCalledExactlyOnceWith("share.image", { storagePath: storage.ref.mock.calls[0]?.[1], ...fields });
});

it("discards the upload if the card becomes stale before handoff", async () => {
  const { share, send } = fixture(contextCapabilities);
  const isCurrent = vi.fn(() => true);
  storage.uploadBytes.mockImplementationOnce(async () => { isCurrent.mockReturnValue(false); });
  await expect(share!(png, "rider", isCurrent, crew)).rejects.toThrow("share-image/session");
  expect(storage.deleteObject).toHaveBeenCalledExactlyOnceWith(storage.uploadBytes.mock.calls[0]?.[0]);
  expect(send).not.toHaveBeenCalled();
});

it("only sends again on an explicit retry, using a fresh path", async () => {
  const { share, send } = fixture(contextCapabilities);
  send.mockImplementationOnce(() => { throw new Error("Bridge unavailable"); });
  await expect(share!(png, "rider", () => true, crew)).rejects.toThrow("Bridge unavailable");
  const firstPath: unknown = storage.ref.mock.calls[0]?.[1];
  expect(send).toHaveBeenCalledExactlyOnceWith("share.image", { storagePath: firstPath, ...crew });
  expect(storage.deleteObject).toHaveBeenCalledExactlyOnceWith(storage.uploadBytes.mock.calls[0]?.[0]);

  await share!(png, "rider", () => true, crew);
  const retryPath: unknown = storage.ref.mock.calls[1]?.[1];
  expect(retryPath).not.toEqual(firstPath);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith("share.image", { storagePath: retryPath, ...crew });
});

it("cleans up an uploaded image when host approval is revoked before handoff", async () => {
  const { share, send, approved } = fixture();
  storage.uploadBytes.mockImplementationOnce(async () => { approved.mockReturnValue(false); });
  await expect(share!(new Blob(["demo"], { type: "image/png" }), "rider", () => true)).rejects.toThrow();
  expect(storage.deleteObject).toHaveBeenCalledWith(storage.uploadBytes.mock.calls[0]?.[0]);
  expect(send).not.toHaveBeenCalled();
});

it("records a cleanup failure without including the private storage path", async () => {
  const { share, send } = fixture();
  send.mockImplementationOnce(() => { throw new Error("Bridge unavailable"); });
  storage.deleteObject.mockRejectedValueOnce(Object.assign(new Error("share_cards/rider/private.png"), { code: "storage/unauthorized" }));
  await expect(share!(new Blob(["demo"], { type: "image/png" }), "rider", () => true)).rejects.toThrow("Bridge unavailable");
  expect(logClientError).toHaveBeenCalledExactlyOnceWith(
    "embedded.shareImage.cleanup", new Error("Temporary share image cleanup failed"),
    { code: "storage/unauthorized" }, expect.any(Object), expect.objectContaining({ uid: "rider" }),
  );
});

it("accepts cards just under 6MB and rejects 6MB without uploading", async () => {
  const sized = (bytes: number) => ({ type: "image/png", size: bytes }) as Blob;
  const { share, send } = fixture();
  await share!(sized(6 * 1024 * 1024 - 1), "rider", () => true);
  expect(send).toHaveBeenCalledOnce();
  storage.uploadBytes.mockClear();
  await expect(share!(sized(6 * 1024 * 1024), "rider", () => true)).rejects.toThrow("share-image/invalid-file");
  expect(storage.uploadBytes).not.toHaveBeenCalled();
});
