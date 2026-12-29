import { useEffect } from "react";
import type { User } from "firebase/auth";
import type { FirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { getRuntimeConfig } from "../../services/runtimeConfig";
import { accountWorldEndpoint, accountWorldExpiresAt, accountWorldSubscription } from "./accountWorldSignal";
import { followWorldSignal } from "./followWorldSignal";

export type FriendListKind = "friends" | "incoming" | "sent";

export function useFriendListSignal(
  services: FirebaseServices,
  user: User | null,
  onChange: (list: FriendListKind, revision: string | null) => void,
  refreshInitial = true,
) {
  const endpoint = accountWorldEndpoint("friend-list",
    services.firestore.app?.options?.projectId ?? getRuntimeConfig().firebaseProjectId);

  useEffect(() => {
    if (!endpoint || !user || user.isAnonymous) return;
    const seen = new Map<FriendListKind, string | null>();
    return followWorldSignal(endpoint,
      async () => {
        if (services.isSessionApproved?.(user) === false) throw new Error("Friend list session approval expired");
        const subscription = await accountWorldSubscription(endpoint, "friend-list", user, services.getAppCheckToken);
        if (services.isSessionApproved?.(user) === false) throw new Error("Friend list session approval expired");
        return subscription;
      },
      (data) => {
        const frame = data as { v?: number; type?: string; list?: FriendListKind; revision?: string | null } | null;
        if (frame?.v !== 1 || frame.type !== "friend-list_signal" ||
            (frame.list !== "friends" && frame.list !== "incoming" && frame.list !== "sent") ||
            (frame.revision !== null && (typeof frame.revision !== "string" || !/^\d{10}:\d{9}$/.test(frame.revision)))) return false;
        const previous = seen.get(frame.list);
        if (frame.revision !== previous) {
          seen.set(frame.list, frame.revision);
          // A nonempty first revision may include a change made while the initial page was loading.
          // The read carries no server time to compare with the revision, so the re-read stays (#2710).
          if ((previous !== undefined || refreshInitial && frame.revision !== null) && services.isSessionApproved?.(user) !== false) {
            onChange(frame.list, frame.revision);
          }
        }
        return true;
      },
      () => {},
      (source, error, context) => logClientError(source, error, context, services, user),
      endpoint.startsWith("wss:") ? accountWorldExpiresAt : undefined,
    );
  }, [endpoint, onChange, refreshInitial, services, user]);
}
