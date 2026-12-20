import type { Meeting } from "./domain";

export type IndoorFollowUpRequest = { id: string; meeting?: Meeting; originalCourseId?: string; attempts?: number; eventId?: string };

type UpdateRequest = (current: IndoorFollowUpRequest | undefined) => IndoorFollowUpRequest;

// A single read/write transaction serializes first submission and completion across tabs.
// The exact first payload survives a reload or an uncertain callable response.
export async function updateIndoorFollowUpRequest(scope: string, update: UpdateRequest): Promise<IndoorFollowUpRequest> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("orider.indoor-follow-up", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("requests");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("requests", "readwrite");
      const store = tx.objectStore("requests");
      const request = store.get(scope);
      let result: IndoorFollowUpRequest;
      let error: unknown;
      request.onsuccess = () => {
        try {
          result = update(request.result);
          if (result !== request.result) store.put(result, scope);
        } catch (failure) {
          error = failure;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(error ?? tx.error ?? new Error("indoor-follow-up/storage"));
    });
  } finally {
    db.close();
  }
}

export function newIndoorFollowUpRequest(): IndoorFollowUpRequest {
  return { id: crypto.randomUUID() };
}
