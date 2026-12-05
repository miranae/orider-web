import { announceActivityContentChange } from "./activityContentChanged";
import { FirebaseError } from "firebase/app";
import { httpsCallable } from "firebase/functions";
import type { FirebaseServices } from "../contexts/FirebaseServicesContext";
// eslint-disable-next-line design-system/no-firebase-singleton-in-embed -- 일반 웹 상세 화면에서 쓰는 기본 클라이언트.
import { ensureAppCheckReady, functions } from "./firebase";

export type ActivitySocialErrorKind =
  | "auth"
  | "app_check"
  | "access"
  | "missing"
  | "rate_limited"
  | "invalid"
  | "unknown";

export class ActivitySocialMutationError extends Error {
  constructor(readonly kind: ActivitySocialErrorKind, readonly cause: unknown) {
    super(`Activity social mutation failed: ${kind}`);
    this.name = "ActivitySocialMutationError";
  }
}

export function classifyActivitySocialError(error: unknown): ActivitySocialErrorKind {
  if (!(error instanceof FirebaseError)) return "unknown";
  const message = error.message.toLowerCase();
  if (message.includes("app check") || message.includes("appcheck")) return "app_check";
  if (error.code === "functions/unauthenticated") return "auth";
  if (error.code === "functions/permission-denied" || error.code === "functions/failed-precondition") return "access";
  if (error.code === "functions/not-found") return "missing";
  if (error.code === "functions/resource-exhausted") return "rate_limited";
  if (error.code === "functions/invalid-argument") return "invalid";
  return "unknown";
}

type CallableName = "setActivityKudos" | "postActivityComment" | "editActivityComment" | "deleteActivityComment" | "reportActivitySocialContent" | "setActivityCommentHidden";
type Invoke = <TInput, TOutput>(name: CallableName, payload: TInput) => Promise<TOutput>;
type CallableServices = Pick<FirebaseServices, "functions" | "ensureAppCheckReady">;

async function invokeCallable<TInput, TOutput>(services: CallableServices, name: CallableName, payload: TInput): Promise<TOutput> {
  try {
    await services.ensureAppCheckReady();
    const callable = httpsCallable<TInput, TOutput>(services.functions, name);
    return (await callable(payload)).data;
  } catch (error) {
    throw new ActivitySocialMutationError(classifyActivitySocialError(error), error);
  }
}

const webServices: CallableServices = {
  ensureAppCheckReady,
  get functions() { return functions; },
};

export function createActivitySocialMutationClient(invoke: Invoke = (name, payload) => invokeCallable(webServices, name, payload)) {
  return {
    setKudos: (activityId: string, enabled: boolean) =>
      invoke<{ activityId: string; enabled: boolean }, { enabled: boolean }>("setActivityKudos", { activityId, enabled }),
    postComment: (activityId: string, text: string, parentId: string | null = null) =>
      invoke<{ activityId: string; text: string; parentId: string | null }, { commentId: string }>(
        "postActivityComment", { activityId, text, parentId },
      ),
    editComment: (activityId: string, commentId: string, text: string) =>
      invoke<{ activityId: string; commentId: string; text: string }, { commentId: string; text: string }>(
        "editActivityComment", { activityId, commentId, text },
      ).then(result => { announceActivityContentChange(activityId); return result; }),
    reportComment: (activityId: string, commentId: string, note: string) =>
      invoke<{ activityId: string; commentId: string; reason: "other"; note: string }, { reportId: string; status: string; duplicate: boolean }>(
        "reportActivitySocialContent", { activityId, commentId, reason: "other", note },
      ),
    setCommentHidden: (activityId: string, commentId: string, hidden: boolean) =>
      invoke<{ activityId: string; commentId: string; hidden: boolean }, { changed: boolean; restored: boolean }>(
        "setActivityCommentHidden", { activityId, commentId, hidden },
      ).then(result => { announceActivityContentChange(activityId); return result; }),
    deleteComment: (activityId: string, commentId: string) =>
      invoke<{ activityId: string; commentId: string }, { deleted: boolean }>(
        "deleteActivityComment", { activityId, commentId },
      ).then(result => { announceActivityContentChange(activityId); return result; }),
  };
}

export function createActivitySocialMutationClientForServices(services: CallableServices) {
  return createActivitySocialMutationClient((name, payload) => invokeCallable(services, name, payload));
}

export const activitySocialMutations = createActivitySocialMutationClient();

export function activitySocialErrorMessageKey(error: unknown): string {
  const kind = error instanceof ActivitySocialMutationError ? error.kind : classifyActivitySocialError(error);
  return `socialErrors.${kind}`;
}
