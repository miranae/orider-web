const locations = ["earliest", "latest", "range", "duration", "crossing", "identity", "processing"] as const;
export type YearReadLocation = typeof locations[number];
export type YearReadObserver = (location: YearReadLocation, event: "request" | "complete", documents?: number) => void;

const firestoreCodes = [
  "aborted", "already-exists", "cancelled", "data-loss", "deadline-exceeded", "failed-precondition",
  "internal", "invalid-argument", "not-found", "out-of-range", "permission-denied", "resource-exhausted",
  "unauthenticated", "unavailable", "unimplemented", "unknown",
] as const;
const validationCodes = [
  "year-read-owner-mismatch", "year-read-inventory-changed", "year-read-cursor-stalled",
  "year-read-invalid-calendar", "year-read-invalid-window", "year-read-invalid-duration-bound", "year-read-invalid-interval",
] as const;
const budgetCode = "year-read-budget-exceeded";
const outcomes = ["success", "firestore", "timeout", "budget", "validation", "unexpected"] as const;
const documentBands = ["0", "1-10", "11-250", "251-1000", "1001+"] as const;

export function classifyYearReadFailure(error: unknown, timedOut: boolean) {
  if (timedOut) return { outcome: "timeout" } as const;
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const firestoreCode = firestoreCodes.find(value => value === code || `firestore/${value}` === code);
  if (firestoreCode) return { outcome: "firestore", code: firestoreCode } as const;
  const message = error instanceof Error ? error.message : undefined;
  if (message === budgetCode) return { outcome: "budget", code: budgetCode } as const;
  const validationCode = validationCodes.find(value => value === message);
  return validationCode ? { outcome: "validation", code: validationCode } as const : { outcome: "unexpected" } as const;
}

export function yearReadDocumentBand(count: number) {
  if (count === 0) return documentBands[0];
  if (count <= 10) return documentBands[1];
  if (count <= 250) return documentBands[2];
  if (count <= 1000) return documentBands[3];
  return documentBands[4];
}

export function sanitizeYearReadContext(context?: Record<string, unknown>) {
  const number = (value: unknown, maximum: number) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum ? value : undefined;
  return {
    location: locations.find(value => value === context?.location),
    outcome: outcomes.find(value => value === context?.outcome),
    code: [...firestoreCodes, ...validationCodes, budgetCode].find(value => value === context?.code),
    elapsedMs: number(context?.elapsedMs, Number.MAX_SAFE_INTEGER),
    requests: number(context?.requests, 1200),
    completed: number(context?.completed, 1200),
    documents: documentBands.find(value => value === context?.documents),
    runtime: ["web", "embed"].find(value => value === context?.runtime),
    attempt: ["initial", "retry"].find(value => value === context?.attempt),
    authMatches: typeof context?.authMatches === "boolean" ? context.authMatches : undefined,
  };
}
