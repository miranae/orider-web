import { FirebaseError } from "firebase/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import {
  ActivitySocialMutationError,
  activitySocialErrorMessageKey,
  classifyActivitySocialError,
  createActivitySocialMutationClient,
  createActivitySocialMutationClientForServices,
} from "./activitySocialMutations";

describe("activity social mutation client", () => {
  it("uses canonical callable names and exact payloads", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    const client = createActivitySocialMutationClient(invoke);
    await client.setKudos("a1", true);
    await client.postComment("a1", "hello", "parent");
    await client.editComment("a1", "c1", "edited");
    await client.deleteComment("a1", "c1");
    await client.reportComment("a1", "c2", "privacy issue");
    await client.setCommentHidden("a1", "c2", true);
    await client.setCommentHidden("a1", "c2", false);
    expect(invoke.mock.calls).toEqual([
      ["setActivityKudos", { activityId: "a1", enabled: true }],
      ["postActivityComment", { activityId: "a1", text: "hello", parentId: "parent" }],
      ["editActivityComment", { activityId: "a1", commentId: "c1", text: "edited" }],
      ["deleteActivityComment", { activityId: "a1", commentId: "c1" }],
      ["reportActivitySocialContent", { activityId: "a1", commentId: "c2", reason: "other", note: "privacy issue" }],
      ["setActivityCommentHidden", { activityId: "a1", commentId: "c2", hidden: true }],
      ["setActivityCommentHidden", { activityId: "a1", commentId: "c2", hidden: false }],
    ]);
  });

  it.each([
    ["functions/unauthenticated", "auth"],
    ["functions/permission-denied", "access"],
    ["functions/not-found", "missing"],
    ["functions/resource-exhausted", "rate_limited"],
    ["functions/invalid-argument", "invalid"],
  ])("normalizes %s", (code, expected) => {
    expect(classifyActivitySocialError(new FirebaseError(code, "failed"))).toBe(expected);
  });

  it("distinguishes App Check failures and returns an i18n key", () => {
    const error = new FirebaseError("functions/unauthenticated", "App Check token rejected");
    expect(classifyActivitySocialError(error)).toBe("app_check");
    expect(activitySocialErrorMessageKey(error)).toBe("socialErrors.app_check");
  });
});

describe("embedded activity social mutations", () => {
  afterEach(() => vi.unstubAllGlobals());

  function embeddedServices() {
    let approved = true;
    let resolveToken!: (token: string) => void;
    const viewer = { isAnonymous: false, getIdToken: vi.fn(() => new Promise<string>(resolve => { resolveToken = resolve; })) };
    const services = {
      scope: "embedded",
      isSessionApproved: (user: unknown) => approved && user === viewer,
      auth: { currentUser: viewer },
      firestore: {},
      functions: { app: { options: { projectId: "demo" } } },
      ensureAppCheckReady: vi.fn(),
      getAppCheckToken: vi.fn().mockResolvedValue("app-check"),
    } as unknown as FirebaseServices;
    return { services, viewer, revoke: () => { approved = false; }, resolveToken: (token: string) => resolveToken(token) };
  }

  it("sends the approved viewer's token through the gateway", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ result: { enabled: true } }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const { services, viewer, resolveToken } = embeddedServices();
    const pending = createActivitySocialMutationClientForServices(services).setKudos("a1", true);
    await vi.waitFor(() => expect(viewer.getIdToken).toHaveBeenCalled());
    resolveToken("viewer-token");
    await expect(pending).resolves.toEqual({ enabled: true });
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toMatch(/\/setActivityKudos$/);
    expect(init.headers).toMatchObject({ Authorization: "Bearer viewer-token", "X-Firebase-AppCheck": "app-check" });
    expect(JSON.parse(init.body)).toEqual({ data: { activityId: "a1", enabled: true } });
  });

  it("does not send when the host revokes approval while the ID token is pending", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { services, viewer, revoke, resolveToken } = embeddedServices();
    const pending = createActivitySocialMutationClientForServices(services).postComment("a1", "hello");
    await vi.waitFor(() => expect(viewer.getIdToken).toHaveBeenCalled());
    revoke();
    resolveToken("stale-token");
    await expect(pending).rejects.toBeInstanceOf(ActivitySocialMutationError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("classifies gateway callable errors", () => {
    const error = Object.assign(new Error("embedded-callable-failed"), { code: "functions/unauthenticated" });
    expect(classifyActivitySocialError(error)).toBe("auth");
  });
});
