import { useEffect, useMemo, useRef, useState } from "react";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { isPublicActivityAccessError } from "../../../services/publicActivityDetail";
import { getCachedPublicActivitySubread, PublicActivitySubreadSuperseded, readPublicActivitySubread } from "../../../services/publicActivityDetailCache";
import type { ActivityPublicAccessState } from "./ActivityPublicAccess";

type PhotoList = Awaited<ReturnType<ActivityPublicAccessState["session"]["client"]["photos"]>>;

export function usePublicActivityPhotoInventory(access: ActivityPublicAccessState | undefined) {
  const services = useFirebaseServices();
  const receipt = access?.session.receipt;
  const client = access?.session.client;
  const activityId = access?.session.detail?.activity.id;
  const viewer = services.auth.currentUser;
  const signedInAt = viewer?.metadata?.lastSignInTime;
  const scope = useMemo(() => ({ receipt, client, activityId, services, viewer, signedInAt }), [receipt, client, activityId, services, viewer, signedInAt]);
  const currentScope = useRef<typeof scope | null>(scope);
  currentScope.current = scope;
  const pending = useRef<typeof scope | null>(null);
  const [state, setState] = useState<{ scope: typeof scope; result?: PhotoList; busy?: boolean; failed?: boolean }>();
  const current = state?.scope === scope ? state : undefined;
  const result = current?.result ?? getCachedPublicActivitySubread(services, receipt ?? undefined, "photos");
  // The endpoint returns one bounded list, not a cursor. A truncated response is terminal for this receipt.
  const canLoad = !!receipt && access?.session.detail?.activity.source === "orider"
    && access.session.detail.uploadedPhotosTruncated !== false && !result;

  useEffect(() => {
    currentScope.current = scope;
    return () => { if (currentScope.current === scope) currentScope.current = null; };
  }, [scope]);

  return {
    photos: result?.photos,
    canLoad,
    busy: !!current?.busy,
    failed: !!current?.failed,
    async load() {
      if (!canLoad || !access || !client || !activityId || pending.current === scope) return;
      const isCurrent = () => currentScope.current === scope && services.auth.currentUser === viewer
        && viewer?.metadata?.lastSignInTime === signedInAt && services.isSessionApproved?.(viewer) !== false;
      pending.current = scope;
      setState({ scope, busy: true });
      try {
        const data = await readPublicActivitySubread(services, receipt, "photos", () => client.photos(activityId));
        if (isCurrent()) setState({ scope, result: data });
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof PublicActivitySubreadSuperseded) setState({ scope });
        else if (isPublicActivityAccessError(error)) access.session.revokeAccess();
        else setState({ scope, failed: true });
      } finally {
        if (pending.current === scope) pending.current = null;
      }
    },
  };
}
