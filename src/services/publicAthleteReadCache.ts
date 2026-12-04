import type { FirebaseServices } from "../contexts/FirebaseServicesContext";

export const PUBLIC_ATHLETE_ACCESS_MS = 30_000;
const MAX_ENTRIES = 32;
type Actor = FirebaseServices["auth"]["currentUser"];
type Read<T> = { value: T; until: number };
type Cache = { actor: Actor; signedInAt?: string; epoch: number; entries: Map<string, Read<unknown>> };
let caches = new WeakMap<FirebaseServices, Cache>();
let epoch = 0;

if (typeof window !== "undefined") {
  const invalidate = () => { epoch++; };
  window.addEventListener("orider:activity-content-changed", invalidate);
  window.addEventListener("orider:activity-safety-changed", invalidate);
}

function entriesFor(services: FirebaseServices) {
  const actor = services.auth.currentUser;
  const signedInAt = actor?.metadata?.lastSignInTime;
  if (services.isSessionApproved?.(actor) === false) { caches.delete(services); return null; }
  let cache = caches.get(services);
  if (!cache || cache.actor !== actor || cache.signedInAt !== signedInAt || cache.epoch !== epoch) {
    cache = { actor, signedInAt, epoch, entries: new Map() };
    caches.set(services, cache);
  }
  return cache.entries;
}

export function getPublicAthleteRead<T>(services: FirebaseServices, key: string): Read<T> | null {
  const entries = entriesFor(services);
  const read = entries?.get(key);
  if (!entries || !read) return null;
  entries.delete(key);
  if (Date.now() >= read.until) return null;
  entries.set(key, read);
  return read as Read<T>;
}

export function savePublicAthleteRead<T>(services: FirebaseServices, key: string, value: T, until: number) {
  const entries = entriesFor(services);
  if (!entries || Date.now() >= until) return;
  entries.delete(key);
  entries.set(key, { value, until });
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}

export function removePublicAthleteRead(services: FirebaseServices, key: string) {
  entriesFor(services)?.delete(key);
}

export function discardPublicAthleteActivity(services: FirebaseServices, activityId: string) {
  const entries = caches.get(services)?.entries;
  if (!entries) return;
  for (const [key, read] of entries) {
    const value = read.value as { rows?: { id: string }[] } | null;
    if (!Array.isArray(value?.rows) || !value.rows.some(row => row.id === activityId)) continue;
    entries.set(key, { ...read, value: { ...value, rows: value.rows.filter(row => row.id !== activityId) } });
  }
}

export function invalidatePublicAthleteProfile(services: FirebaseServices, athleteId: string) {
  const entries = caches.get(services)?.entries;
  if (!entries) return;
  const prefix = `${JSON.stringify([athleteId]).slice(0, -1)},`;
  for (const key of entries.keys()) if (key.startsWith(prefix)) entries.delete(key);
}

export function resetPublicAthleteReadsForTests() { caches = new WeakMap(); }
