import { afterEach, expect, it, vi } from "vitest";
import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
import { callExternalNotice } from "./externalMeetingNotices";

vi.mock("firebase/functions", () => ({ httpsCallable: vi.fn() }));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const notices = { auth: { currentUser: null }, functions: {} } as FirebaseServices;
const noticeId = "a".repeat(43);

it("makes no callable request with the feature off", async () => {
  vi.stubEnv("VITE_EXTERNAL_MEETING_NOTICES_ENABLED", "false");
  await expect(callExternalNotice(notices, "getPublicExternalNotice", { noticeId })).rejects.toThrow();
  expect(httpsCallable).not.toHaveBeenCalled();
});

it("permits anonymous public lookup while blocking management and invalid IDs", async () => {
  vi.stubEnv("VITE_EXTERNAL_MEETING_NOTICES_ENABLED", "true");
  const request = vi.fn().mockResolvedValue({ data: { decision: "cancelled", cancelledAtMs: 1810000000000 } });
  vi.mocked(httpsCallable).mockReturnValue(request);
  await expect(callExternalNotice(notices, "getMyExternalNotice", { noticeId })).rejects.toThrow();
  await expect(callExternalNotice(notices, "getPublicExternalNotice", { noticeId: "invalid" })).rejects.toThrow();
  await expect(callExternalNotice(notices, "getPublicExternalNotice", { noticeId })).resolves.toMatchObject({ decision: "cancelled" });
  expect(httpsCallable).toHaveBeenCalledExactlyOnceWith(notices.functions, "getPublicExternalNotice", { timeout: 15000 });
  expect(request).toHaveBeenCalledExactlyOnceWith({ noticeId });
});

it("keeps departure calls off while the existing external notice feature is enabled", async () => {
  vi.stubEnv("VITE_EXTERNAL_MEETING_NOTICES_ENABLED", "true");
  vi.stubEnv("VITE_EXTERNAL_NOTICE_DEPARTURE_ENABLED", "");
  const author = { ...notices, auth: { currentUser: { uid: "author", isAnonymous: false } },
    ensureAppCheckReady: vi.fn() } as unknown as FirebaseServices;
  await expect(callExternalNotice(author, "getExternalNoticeDeparture", { noticeId })).rejects.toThrow();
  await expect(callExternalNotice(author, "listMyDelegatedExternalNotices", { groupId: "club" })).rejects.toThrow();
  expect(httpsCallable).not.toHaveBeenCalled();
});
