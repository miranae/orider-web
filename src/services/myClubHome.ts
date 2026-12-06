import { httpsCallable } from "firebase/functions";
import type { User } from "firebase/auth";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";

export type MyClubHome = { state: "no_club" } | {
  state: "ok";
  clubs: Array<{ groupId: string; name: string; avatarUrl?: string | null }>;
  selectedGroupId: string;
  selection: "manual" | "upcoming" | "recent" | "first";
  nextMeeting: { eventId: string; title: string; startTime: number; indoor: boolean; status: "OPEN" | "LIVE"; registered: boolean } | null;
  latestFinished: { eventId: string; title: string; endTime: number; resultReady: boolean } | null;
  unread: { posts: number; meetings: number };
};

export type MyClubSeenScope = "posts" | "meetings";
type MyClubUpdate = { action: "select"; groupId: string | null }
  | { action: "seen"; groupId: string; scope: MyClubSeenScope };

async function call<Request, Response>(services: FirebaseServices, viewer: User, name: string, data: Request) {
  const assertSession = () => {
    if (services.auth.currentUser !== viewer || viewer.isAnonymous || services.isSessionApproved?.(viewer) === false) {
      throw new Error("account_changed");
    }
  };
  await services.ensureAppCheckReady();
  assertSession();
  const response = await httpsCallable<Request, Response>(services.functions, name)(data);
  assertSession();
  return response.data;
}

function isMissingCallable(error: unknown) {
  if (typeof error !== "object" || error === null) return false;
  // The SDK converts a gateway HTTP 404 into functions/not-found even if its
  // response body is the gateway's non-callable unknown-bundle-function JSON.
  return ("code" in error && error.code === "functions/not-found")
    || ("message" in error && error.message === "unknown-bundle-function");
}

export async function getMyClubHome(services: FirebaseServices, viewer: User): Promise<MyClubHome | null> {
  try {
    const summary = await call<undefined, MyClubHome>(services, viewer, "getMyClubHome", undefined);
    if (summary?.state !== "ok" && summary?.state !== "no_club") {
      throw new Error("my-club-home/invalid-response");
    }
    return summary;
  } catch (error) {
    if (isMissingCallable(error)) return null;
    throw error;
  }
}

export async function updateMyClubHome(services: FirebaseServices, viewer: User, update: MyClubUpdate) {
  await call<MyClubUpdate, unknown>(services, viewer, "updateMyClubHome", update);
}
