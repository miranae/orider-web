import { beforeEach, describe, expect, it, vi } from "vitest";
import { doc, getDoc, type Firestore } from "firebase/firestore";
import { getPublicUserProfiles } from "./publicProfiles";
import { captureError } from "./sentry";
import { logClientError } from "./errorLogger";

vi.mock("./sentry", () => ({ captureError: vi.fn() }));
vi.mock("./errorLogger", () => ({ logClientError: vi.fn() }));

describe("getPublicUserProfiles", () => {
  beforeEach(() => {
    vi.mocked(getDoc).mockReset();
  });

  it("keeps readable profiles when one public profile read is denied", async () => {
    vi.mocked(getDoc)
      .mockResolvedValueOnce({
        exists: () => true,
        data: () => ({ nickname: "Visible Rider", photoURL: "https://example.com/visible.jpg" }),
        id: "visible-user",
      } as Awaited<ReturnType<typeof getDoc>>)
      .mockRejectedValueOnce(Object.assign(new Error("Missing or insufficient permissions."), { code: "permission-denied" }));

    const profiles = await getPublicUserProfiles(["visible-user", "legacy-user"]);

    expect(profiles.get("visible-user")?.photoURL).toBe("https://example.com/visible.jpg");
    expect(profiles.has("legacy-user")).toBe(false);
  });

  it("still rejects unexpected profile read failures", async () => {
    const err = new Error("network down");
    vi.mocked(getDoc).mockRejectedValueOnce(err);

    await expect(getPublicUserProfiles(["user-1"])).rejects.toBe(err);
  });
});

it("reads profile batches from the explicitly injected Firestore instance", async () => {
  const database = { app: { name: "isolated" } } as unknown as Firestore;
  vi.mocked(getDoc).mockReset().mockResolvedValueOnce({ exists: () => true, id: "named-rider", data: () => ({ nickname: "Named rider" }) } as Awaited<ReturnType<typeof getDoc>>);
  const rows = await getPublicUserProfiles(["named-rider"], database);
  expect(rows.get("named-rider")?.nickname).toBe("Named rider");
  expect(doc).toHaveBeenLastCalledWith(database, "users_public", "named-rider");
});

it("uses one injected callable for a profile batch and never falls back on backend failure", async () => {
  const { setCallableResult, setCallableImplementation, mockCallableInvocations } = await import("../__tests__/mocks/firebase");
  const { httpsCallable } = await import("firebase/functions");
  const database = {} as Firestore;
  const services = { firestore: database, functions: {}, auth: { currentUser: { uid: "member" } }, ensurePublicProfileAppCheckReady: vi.fn() } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  vi.mocked(getDoc).mockClear();
  setCallableResult("getPublicUserProfiles", { data: { profiles: [{ id: "a", nickname: "A" }, { id: "b", nickname: "B" }] } });
  expect((await getPublicUserProfiles(["a", "a", "b"], database, services)).size).toBe(2);
  expect(mockCallableInvocations.at(-1)).toEqual({ name: "getPublicUserProfiles", data: { ids: ["a", "b"] } });
  expect(httpsCallable).toHaveBeenLastCalledWith(services.functions, "getPublicUserProfiles");
  expect(services.ensurePublicProfileAppCheckReady).toHaveBeenCalledOnce();
  expect(getDoc).not.toHaveBeenCalled();
  const failure = Object.assign(new Error("backend failed"), { code: "functions/unauthenticated" });
  setCallableImplementation("getPublicUserProfiles", () => { throw failure; });
  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toBe(failure);
  expect(getDoc).not.toHaveBeenCalled();
});

it("세션 승인이 App Check 대기 중·요청 중 철회되면 프로필 배치를 요청·반영하지 않는다 (#1944)", async () => {
  const { setCallableResult, setCallableImplementation, mockCallableInvocations } = await import("../__tests__/mocks/firebase");
  const database = {} as Firestore;
  let approved = true;
  const services = { firestore: database, functions: {}, auth: { currentUser: { uid: "member" } }, isSessionApproved: () => approved, ensurePublicProfileAppCheckReady: vi.fn(async () => { approved = false; }) } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  setCallableResult("getPublicUserProfiles", { data: { profiles: [{ id: "a", nickname: "A" }] } });
  const before = mockCallableInvocations.length;
  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toThrow("account_changed");
  expect(mockCallableInvocations.length).toBe(before);
  approved = true;
  vi.mocked(services.ensurePublicProfileAppCheckReady).mockImplementation(async () => {});
  setCallableImplementation("getPublicUserProfiles", () => { approved = false; return { data: { profiles: [{ id: "a", nickname: "A" }] } }; });
  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toThrow("account_changed");
});

it("preserves successful legacy roster reads when another profile fails", async () => {
  vi.mocked(getDoc).mockReset()
    .mockResolvedValueOnce({ exists: () => true, id: "visible", data: () => ({ nickname: "Visible" }) } as Awaited<ReturnType<typeof getDoc>>)
    .mockRejectedValueOnce(new Error("network failed"));
  const onReadError = vi.fn();
  const result = await getPublicUserProfiles(["visible", "failed"], undefined, undefined, { onReadError });
  expect(result.get("visible")?.nickname).toBe("Visible");
  expect(result.has("failed")).toBe(false);
  expect(onReadError).toHaveBeenCalledWith("failed", expect.any(Error));
});

it.each(["functions/not-found", "functions/unimplemented"])("skips Firestore when the batch fails with %s after approval is revoked", async code => {
  const { setCallableImplementation } = await import("../__tests__/mocks/firebase");
  const database = {} as Firestore;
  let approved = true;
  const services = { firestore: database, functions: {}, auth: { currentUser: { uid: "member" } }, isSessionApproved: () => approved, ensurePublicProfileAppCheckReady: vi.fn() } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  vi.mocked(getDoc).mockClear();
  setCallableImplementation("getPublicUserProfiles", () => {
    approved = false;
    throw Object.assign(new Error("batch missing"), { code });
  });

  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toThrow("account_changed");
  expect(getDoc).not.toHaveBeenCalled();
});

it("checks approval before using the cached Firestore fallback and after its reads", async () => {
  const { setCallableImplementation, mockCallableInvocations } = await import("../__tests__/mocks/firebase");
  const database = {} as Firestore;
  let approved = true;
  const services = { firestore: database, functions: {}, auth: { currentUser: { uid: "member" } }, isSessionApproved: () => approved, ensurePublicProfileAppCheckReady: vi.fn() } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  const profile = { exists: () => true, id: "a", data: () => ({ nickname: "A" }) } as Awaited<ReturnType<typeof getDoc>>;
  setCallableImplementation("getPublicUserProfiles", () => {
    throw Object.assign(new Error("batch missing"), { code: "functions/not-found" });
  });
  vi.mocked(getDoc).mockReset().mockResolvedValueOnce(profile);
  expect((await getPublicUserProfiles(["a"], database, services)).get("a")?.nickname).toBe("A");

  const batchCalls = mockCallableInvocations.length;
  vi.mocked(getDoc).mockClear();
  approved = false;
  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toThrow("account_changed");
  expect(getDoc).not.toHaveBeenCalled();

  approved = true;
  vi.mocked(getDoc).mockImplementationOnce(async () => { approved = false; return profile; });
  await expect(getPublicUserProfiles(["a"], database, services)).rejects.toThrow("account_changed");
  expect(getDoc).toHaveBeenCalledTimes(1);
  expect(mockCallableInvocations).toHaveLength(batchCalls);
});

it("stops at the first unverified chunk and retries the entire lookup after recovery", async () => {
  const { setCallableImplementation, mockCallableInvocations } = await import("../__tests__/mocks/firebase");
  const database = {} as Firestore;
  const verify = vi.fn(async () => {});
  const services = { firestore: database, functions: {}, auth: { currentUser: {} },
    ensurePublicProfileAppCheckReady: verify } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  const ids = Array.from({ length: 51 }, (_, index) => `rider-${index}`);
  const failure = Object.assign(new Error("synthetic-token and synthetic-account"), { code: "appCheck/fetch-network-error" });
  setCallableImplementation("getPublicUserProfiles", ({ ids: chunk }: { ids: string[] }) =>
    ({ data: { profiles: chunk.map(id => ({ id, nickname: id })) } }));
  verify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);
  vi.mocked(getDoc).mockClear();
  vi.mocked(captureError).mockClear();
  vi.mocked(logClientError).mockClear();
  const priorCalls = mockCallableInvocations.length;

  await expect(getPublicUserProfiles(ids, database, services)).rejects.toMatchObject({
    code: "public-profile/app-check", reason: "network", retryable: true,
  });
  expect(mockCallableInvocations).toHaveLength(priorCalls + 1);
  expect(getDoc).not.toHaveBeenCalled();
  expect(logClientError).not.toHaveBeenCalled();
  expect(captureError).toHaveBeenCalledOnce();
  const [reported, context] = vi.mocked(captureError).mock.calls[0]!;
  expect(reported).toBeInstanceOf(Error);
  expect((reported as Error).stack).not.toContain("synthetic-");
  expect(reported).not.toHaveProperty("cause");
  expect(context).toEqual({ tags: { source: "publicProfiles.appCheck", reason: "network", retryable: "true", surface: "web" } });

  await expect(getPublicUserProfiles(ids, database, services)).resolves.toHaveProperty("size", 51);
  expect(mockCallableInvocations).toHaveLength(priorCalls + 3);
  expect(verify).toHaveBeenCalledTimes(4);
});

it.each(["switch", "logout", "revoke"])("prioritizes a session %s over a token failure", async change => {
  const { mockCallableInvocations } = await import("../__tests__/mocks/firebase");
  const database = {} as Firestore;
  const auth: { currentUser: object | null } = { currentUser: {} };
  let approved = true;
  const verify = async () => {
    if (change === "switch") auth.currentUser = {};
    if (change === "logout") auth.currentUser = null;
    if (change === "revoke") approved = false;
    throw new Error("provider unavailable");
  };
  const services = { firestore: database, functions: {}, auth, isSessionApproved: () => approved,
    ensurePublicProfileAppCheckReady: verify } as unknown as import("../contexts/FirebaseServicesContext").FirebaseServices;
  const before = mockCallableInvocations.length;
  vi.mocked(captureError).mockClear();
  await expect(getPublicUserProfiles(["rider"], database, services)).rejects.toThrow("account_changed");
  expect(mockCallableInvocations).toHaveLength(before);
  expect(captureError).not.toHaveBeenCalled();
});
