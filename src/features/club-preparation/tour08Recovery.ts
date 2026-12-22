import { readTour08Draft, writeTour08Draft } from "./meetingDrafts";
import { emptyTour08Schedule, parseTour08Source, type Tour08Schedule } from "./tour08Source";

type Tour08Edits = Partial<Tour08Schedule>;
export type Tour08Recovery = {
  url: string;
  selected: string;
  edits: Record<string, Tour08Edits>;
};

export function readTour08Recovery(uid: string, groupId: string): { recovery: Tour08Recovery; readError?: string } {
  const empty: Tour08Recovery = { url: "", selected: "", edits: {} };
  try {
    const value = JSON.parse(readTour08Draft(uid, groupId) ?? "null");
    if (value === null) return { recovery: empty };
    if (typeof value.url !== "string" || typeof value.selected !== "string"
      || !value.edits || typeof value.edits !== "object") return { recovery: empty, readError: "InvalidDraft" };
    const edits = Object.fromEntries(Object.entries(value.edits).map(([id, stored]) => [
      id,
      Object.fromEntries(Object.keys(emptyTour08Schedule).flatMap((field) => {
        const fieldValue = (stored as Record<string, unknown> | null)?.[field];
        return typeof fieldValue === "string" ? [[field, fieldValue]] : [];
      })),
    ]));
    return { recovery: { url: value.url, selected: value.selected, edits } };
  } catch (failure) {
    return { recovery: empty, readError: failure instanceof Error ? failure.name : "UnknownError" };
  }
}

export function writeTour08Recovery(uid: string, groupId: string, recovery: Tour08Recovery) {
  writeTour08Draft(uid, groupId, JSON.stringify(recovery));
}

export function selectTour08Departure(previous: Tour08Recovery, url: string, selected: string): Tour08Recovery {
  const oldProduct = parseTour08Source(previous.url);
  const product = parseTour08Source(url);
  const departure = product?.selNum ?? selected;
  const next = { ...previous, url, selected };
  if (!product || oldProduct?.goodsNum !== product.goodsNum || oldProduct.selNum || previous.selected || !departure) {
    return next;
  }

  const draftKey = `${product.goodsNum}:`;
  const departureKey = `${draftKey}${departure}`;
  const { [draftKey]: manual, ...edits } = previous.edits;
  if (!manual || previous.edits[departureKey]) return next;
  return { ...next, edits: { ...edits, [departureKey]: manual } };
}
