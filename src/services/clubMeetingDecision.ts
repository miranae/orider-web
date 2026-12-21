export type DepartureAction = "set" | "clear" | "proceed" | "pending" | "rescheduleDecision" | "cancel";
export type DepartureDecision = {
  version: number;
  decision: "undecided" | "pending" | "proceed" | "cancelled";
  nextDecisionAtMs: number | null;
  needsRecheck: boolean;
  allowedActions: DepartureAction[];
  delegate?: { uid: string; expiresAtMs: number; allowCancel: boolean } | null;
};

export type DepartureChange =
  | { action: "set"; delegateUid: string; allowCancel: boolean }
  | { action: "clear" | "proceed" }
  | { action: "pending" | "rescheduleDecision"; nextDecisionAtMs: number }
  | { action: "cancel"; reason: string };

export type DepartureRequest = DepartureChange & { eventId: string; requestId: string; expectedVersion: number };
export type DepartureReceipt = { eventId: string; version: number };
export type DelegatedMeetingCursor = { eventId: string; expiresAtMs: number };
export type DelegatedMeeting = DelegatedMeetingCursor & { title: string };
export type DelegatedMeetingPage = { meetings: DelegatedMeeting[]; nextCursor: DelegatedMeetingCursor | null };

export function isDepartureVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isDepartureDecision(value: DepartureDecision | null | undefined): value is DepartureDecision {
  const delegate = value?.delegate;
  return !!value && isDepartureVersion(value.version)
    && ["undecided", "pending", "proceed", "cancelled"].includes(value.decision)
    && (value.nextDecisionAtMs === null || Number.isSafeInteger(value.nextDecisionAtMs))
    && typeof value.needsRecheck === "boolean"
    && Array.isArray(value.allowedActions)
    && (delegate == null || (typeof delegate.uid === "string" && Number.isSafeInteger(delegate.expiresAtMs)
      && typeof delegate.allowCancel === "boolean"));
}
