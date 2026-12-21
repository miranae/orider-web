import { z } from "zod";
import {
  reviewFields, type ManualField, type ReviewAction, type ReviewField, type SourceComparison, type SourceSelection,
} from "../../services/clubMeetingSourceReview";

export type ReviewChoices = Partial<Record<ReviewField, ReviewAction>>;
export type ManualValues = Partial<Record<ManualField, string>>;

const manualSchemas = {
  date: z.string().date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  returnAt: z.string().datetime({ local: true }).refine(value => z.string().date().safeParse(value.slice(0, 10)).success),
  meetingPlace: z.string().min(1).max(300),
  regroupPlace: z.string().min(1).max(300),
  courseSummary: z.string().min(1).max(12000),
};

export function manualReviewValue(field: ManualField, raw: string) {
  const text = raw.trim();
  if (!manualSchemas[field].safeParse(text).success) return;
  if (field !== "returnAt") return text;
  return text.length === 16 ? text + ":00+09:00" : text + "+09:00";
}

export function reviewPlan(comparison: SourceComparison, choices: ReviewChoices, manual: ManualValues, date: string) {
  const selections: SourceSelection[] = [];
  const applied: Partial<Record<ReviewField, string>> = {};
  let invalid = false;
  let checkedReturn: string | undefined;
  for (const field of reviewFields) {
    const action = choices[field];
    if (!action) continue;
    const item = comparison.items[field];
    const raw = manual[field as ManualField];
    let value: string | undefined;
    if (raw !== undefined && item.manualAllowed && comparison.manual.allowed) {
      const manualField = field as ManualField;
      value = manualReviewValue(manualField, raw);
      if (value) selections.push({ field: manualField, action, origin: "manual", value });
    } else if (item.allowedActions.includes(action) && item.candidate.confirmed) {
      const candidate = item.candidate.value;
      if (Array.isArray(candidate)) {
        if (field === "date" && candidate.includes(date)) {
          value = date;
          selections.push({ field, action, origin: "source", selectedDate: date });
        }
      } else if (candidate) {
        value = candidate;
        selections.push({ field, action, origin: "source" });
      }
    }
    if (value === undefined) invalid = true;
    else if (action === "apply") applied[field] = value;
    if (field === "returnAt") checkedReturn = value;
  }
  const { current: currentDate } = comparison.items.date;
  const { current: currentTime } = comparison.items.time;
  const before = `${currentDate}T${currentTime}:00+09:00`;
  const after = `${applied.date ?? currentDate}T${applied.time ?? currentTime}:00+09:00`;
  const returnAt = applied.returnAt ?? comparison.items.returnAt.current;
  // The server checks both the effective return and any return confirmed as a new baseline.
  const invalidReturn = (before !== after || checkedReturn !== undefined) &&
    [returnAt, checkedReturn].some(value => value && Date.parse(value) <= Date.parse(after));
  return { selections, applied, before, after, returnAt, invalidReturn, invalid };
}
