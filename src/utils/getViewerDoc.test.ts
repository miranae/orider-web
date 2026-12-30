import { getDoc, getDocFromServer, type DocumentReference } from "firebase/firestore";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getViewerDoc } from "./getViewerDoc";

const ref = {} as DocumentReference;
const snapshot = (userId: string, fromCache: boolean) => ({ exists: () => true, data: () => ({ userId }), metadata: { fromCache } }) as never;

describe("getViewerDoc", () => {
  beforeEach(() => { vi.mocked(getDoc).mockReset(); vi.mocked(getDocFromServer).mockReset(); });

  it.each(["viewer-b", undefined])("does not return another account's cached document to %s", async viewer => {
    vi.mocked(getDoc).mockResolvedValue(snapshot("owner-a", true));
    vi.mocked(getDocFromServer).mockRejectedValue({ code: "permission-denied" });
    await expect(getViewerDoc(ref, viewer)).rejects.toEqual({ code: "permission-denied" });
  });

  it.each([["viewer-b", "owner-a", false], ["owner-a", "owner-a", true]])("uses the first response for %s", async (viewer, owner, fromCache) => {
    const first = snapshot(owner, fromCache);
    vi.mocked(getDoc).mockResolvedValue(first);
    await expect(getViewerDoc(ref, viewer)).resolves.toBe(first);
    expect(getDocFromServer).not.toHaveBeenCalled();
  });
});
