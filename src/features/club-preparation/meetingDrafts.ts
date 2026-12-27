import type { SourceSubmission } from "./meetingSourceSubmission";
import { parseMeetingDraft, type Meeting } from "./domain";
const PREFIX = "orider.club-preparation.draft.v1.";
const LATEST = `${PREFIX}latest`;
type ReviewedStart = Pick<Meeting, "date" | "time" | "place">;

function readReviewedStart(data: unknown): ReviewedStart | undefined {
  if (!data || typeof data !== "object") return;
  const { date, time, place } = data as Partial<ReviewedStart>;
  if (typeof date === "string" && typeof time === "string" && typeof place === "string") {
    return { date, time, place };
  }
}
export function draftScope(meeting: Meeting, existing: boolean): string {
  return `${existing ? "edit" : "new"}-${meeting.id}`;
}
export function readDraft(scope: string): {
  meeting?: Meeting;
  baseRevision?: number;
  editBase?: Meeting;
  autoPlace?: string;
  indoorMinutes?: string;
  originalIndoorCourseId?: string;
  sourceDirect?: boolean;
  reviewedStart?: ReviewedStart;
  error?: string;
  errorName?: string;
} {
  try {
    const raw = localStorage.getItem(PREFIX + scope);
    if (!raw) return {};
    const data: unknown = JSON.parse(raw);
    const meeting = parseDraft(data);
    return {
      meeting,
      editBase: typeof data === "object" && data !== null && "draftEditBase" in data
        ? parseDraft(data.draftEditBase) : undefined,
      sourceDirect: scope.startsWith("source:") && typeof data === "object" && data !== null && "draftSourceDirect" in data ? data.draftSourceDirect === true : undefined,
      reviewedStart: data && typeof data === "object" && "draftReviewedStart" in data
        ? readReviewedStart(data.draftReviewedStart) : undefined,
      autoPlace: data && typeof data === "object" && "draftAutoPlace" in data
        && typeof data.draftAutoPlace === "string" && data.draftAutoPlace === meeting.place
        ? data.draftAutoPlace : undefined,
      indoorMinutes: typeof data === "object" && data !== null && "indoorMinutes" in data &&
        typeof data.indoorMinutes === "string" ? data.indoorMinutes : undefined,
      originalIndoorCourseId: typeof data === "object" && data !== null && "originalIndoorCourseId" in data &&
        typeof data.originalIndoorCourseId === "string" ? data.originalIndoorCourseId : undefined,
      baseRevision:
        typeof data === "object" &&
        data !== null &&
        "draftBaseRevision" in data &&
        typeof data.draftBaseRevision === "number"
          ? data.draftBaseRevision
          : undefined,
    };
  } catch (failure) {
    return {
      error:
        "저장된 초안을 복구하지 못했어요. 현재 내용으로 다시 작성하거나 초안을 지워주세요.",
      errorName: failure instanceof Error || failure instanceof DOMException ? failure.name : undefined,
    };
  }
}
export function writeDraft(
  scope: string,
  meeting: Meeting,
  baseRevision?: number,
  autoPlace?: string,
  indoorMinutes?: string,
  originalIndoorCourseId?: string,
  sourceDirect?: boolean,
  editBase?: Meeting,
  reviewedStart?: ReviewedStart,
): void {
  const clean = parseDraft({ ...meeting, registrations: [], notices: [] });
  localStorage.setItem(
    PREFIX + scope,
    JSON.stringify({
      ...clean,
      ...(editBase && { draftEditBase: parseDraft({ ...editBase, registrations: [], notices: [] }) }),
      ...(originalIndoorCourseId ? { originalIndoorCourseId } : {}),
      ...(indoorMinutes === undefined ? {} : { indoorMinutes }),
      ...(reviewedStart && { draftReviewedStart: reviewedStart }),
      ...(sourceDirect === undefined ? {} : { draftSourceDirect: sourceDirect }),
      ...(baseRevision === undefined
        ? {}
        : { draftBaseRevision: baseRevision }),
      ...(autoPlace && autoPlace === clean.place ? { draftAutoPlace: autoPlace } : {}),
    }),
  );
  if (!scope.startsWith("source:")) localStorage.setItem(LATEST, scope);
}
/** 저장될 내용이 같은지 본다. 비운 칸은 처음부터 없던 칸과 같게 본다. */
export function sameDraftContent(a: Meeting, b: Meeting): boolean {
  const content = (meeting: Meeting) => JSON.stringify(
    parseDraft({ ...meeting, courseInfoVersion: 1, registrations: [], notices: [] }),
    (_key, value: unknown) => value === "" || (Array.isArray(value) && !value.length) ? undefined : value,
  );
  return content(a) === content(b);
}
export function clearDraft(scope: string): void {
  localStorage.removeItem(PREFIX + scope);
  if (localStorage.getItem(LATEST) === scope) localStorage.removeItem(LATEST);
}
export function latestDraft(): {
  scope?: string;
  meeting?: Meeting;
  baseRevision?: number;
  error?: string;
} {
  try {
    const scope = localStorage.getItem(LATEST);
    if (!scope) return {};
    return { scope, ...readDraft(scope) };
  } catch {
    return {
      error:
        "초안 저장소를 읽지 못했어요. 새로 작성한 내용은 게시 전까지 이 화면에 유지됩니다.",
    };
  }
}

function tour08DraftKey(uid: string, groupId: string): string {
  return "orider.tour08-source.v1:" + JSON.stringify([uid, groupId]);
}

export function readTour08Draft(uid: string, groupId: string): string | null {
  if (!uid || !groupId) return null;
  return localStorage.getItem(tour08DraftKey(uid, groupId));
}

export function writeTour08Draft(uid: string, groupId: string, value: string): void {
  if (!uid || !groupId) return;
  localStorage.setItem(tour08DraftKey(uid, groupId), value);
}

function parseDraft(value: unknown): Meeting {
  if (!value || typeof value !== "object")
    throw new Error("초안 형식이 올바르지 않습니다.");
  const input = value as Record<string, unknown>;
  if ((input.capacity !== null && typeof input.capacity !== "number") || typeof input.fee !== "number")
    throw new Error("초안 수치를 확인해주세요.");
  for (const key of ["capacity", "fee", "distanceKm", "elevationGainM"]) {
    if (key === "capacity" && input[key] === null) continue;
    if (
      input[key] !== undefined &&
      (typeof input[key] !== "number" || !Number.isFinite(input[key]))
    )
      throw new Error("초안 수치 형식이 올바르지 않습니다.");
  }
  const validated = parseMeetingDraft({
    ...input,
    capacity: 1,
    fee: 0,
    distanceKm: undefined,
    elevationGainM: undefined,
  });
  return {
    ...validated,
    capacity: input.capacity as number | null,
    fee: input.fee as number,
    distanceKm: input.distanceKm as number | undefined,
    elevationGainM: input.elevationGainM as number | undefined,
  };
}

export function draftVersion(scope: string): string | null {
  return localStorage.getItem(PREFIX + scope);
}

function clearDraftVersion(scope: string, version: string | null): void {
  if (version !== null && draftVersion(scope) === version) clearDraft(scope);
}

export function sourceMeetingDraftNamespace(articleNamespace: string, date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${articleNamespace}.${date}` : articleNamespace;
}

export function recoverySourceDraftNamespace(articleNamespace: string, formScope: string, date?: string): string {
  try {
    const latest = localStorage.getItem(`${PREFIX}${articleNamespace}.latest`) ?? "";
    for (const candidate of [date, latest]) {
      if (!candidate) continue;
      const namespace = sourceMeetingDraftNamespace(articleNamespace, candidate);
      if (draftVersion(`${namespace}.${formScope}`) !== null) return namespace;
    }
  } catch { /* The legacy scope reports storage errors in the form. */ }
  return articleNamespace;
}

export function rememberSourceDraftDate(articleNamespace: string, date: string): void {
  localStorage.setItem(`${PREFIX}${articleNamespace}.latest`, date);
}

function sourceSubmissionKey(articleNamespace: string): string {
  return `${PREFIX}${articleNamespace}.submission`;
}

export function readSourceSubmission(articleNamespace: string): SourceSubmission | undefined {
  const raw = localStorage.getItem(sourceSubmissionKey(articleNamespace));
  if (raw) return JSON.parse(raw) as SourceSubmission;
}

/** One pending request per representative Lara article, including its selected date. */
export function preserveSourceSubmission(articleNamespace: string, submission: SourceSubmission): SourceSubmission | undefined {
  const pending = readSourceSubmission(articleNamespace);
  if (pending) return pending;
  localStorage.setItem(sourceSubmissionKey(articleNamespace), JSON.stringify(submission));
}

export function finishSourceSubmission(articleNamespace: string, submission: SourceSubmission, saved: boolean): void {
  const key = sourceSubmissionKey(articleNamespace);
  if (localStorage.getItem(key) !== JSON.stringify(submission)) return;
  localStorage.removeItem(key);
  if (saved) clearDraftVersion(submission.scope, submission.draftVersion);
}

export function readSourceCancellation(articleNamespace: string): string | undefined {
  return localStorage.getItem(`${PREFIX}${articleNamespace}.cancelled`) ?? undefined;
}

export function forgetSourceCancellation(articleNamespace: string): void {
  localStorage.removeItem(`${PREFIX}${articleNamespace}.cancelled`);
}

export function rememberSourceCancellation(articleNamespace: string, date: string): void {
  localStorage.setItem(`${PREFIX}${articleNamespace}.cancelled`, date);
}
