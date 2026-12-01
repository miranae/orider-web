/**
 * 서버가 보낸 충분도 블록(`shared/types/sufficiency.ts`)의 모양 검증.
 *
 * 블록은 **읽기만** 한다 — 상태를 다시 판정하거나 요건을 더하지 않는다(기획 C2.11.3).
 * 여기서 하는 일은 "약속한 모양인가"뿐이고, 모양이 틀리면 블록을 버리고 기존 화면을 그대로
 * 보여 준다(블록이 없는 사용자와 같은 경로). 쓸 수 있는 것은 쓰고 모르는 부분만 버린다 —
 * 모르는 기능·상태·기준 같은 블록 뼈대가 틀리면 그 블록만, 모르는 요건·행동 코드·배제 사유는 그 부분만 뺀다.
 * 서버가 카탈로그를 먼저 늘려도 블록이 통째로 사라지지 않게. 뺀 부분이 있어도 서버가 준
 * `state`·`remainingRequirementCount` 는 그대로 둔다(다시 계산하지 않는다).
 */
import { logClientError } from "./errorLogger";
import type {
  SufficiencyActionCode, SufficiencyBlock, SufficiencyExclusionReason, SufficiencyGuarantee,
  SufficiencyRequirement, SufficiencyRequirementKind, SufficiencySet, SufficiencyState,
} from "@shared/types/sufficiency";

const STATES: SufficiencyState[] = ["open", "low_evidence", "locked", "processing", "delayed", "not_applicable"];
const GUARANTEES: SufficiencyGuarantee[] = ["sufficient", "minimum", "unpredictable"];
const KINDS: SufficiencyRequirementKind[] = ["input", "count", "channel", "period", "quality", "eligibility", "freshness", "self_report"];
const EXCLUSIONS: SufficiencyExclusionReason[] = ["virtual_power", "metrics_pending"];
export const KNOWN_SUFFICIENCY_ACTIONS: SufficiencyActionCode[] = ["input_weight", "confirm_weight", "connect_power_meter",
  "record_power_ride", "ride_effort_3_20min", "ride_long_1h", "ride_varied_efforts", "wait_analysis",
  "record_activity", "keep_recording"];
/** 웹이 문구를 가진 기능·요건. 여기 없는 것은 그 블록만 표시하지 않는다. */
export const KNOWN_SUFFICIENCY_FEATURES = ["power_model", "ftp_estimate", "vo2max", "rider_profile", "load_history", "power_curve", "training_zones"] as const;
const KNOWN_REQUIREMENTS = ["measured_power_activities", "effort_3_20min_points", "cp_fit", "long_rides_1h", "curve_fit",
  "estimate_agreement", "weight", "power_5min_or_cp", "vo2max_plausible", "classification_confidence",
  "load_days", "load_history_period", "load_quality", "power_curve_points", "zone_samples", "vo2max_months"];
const UNITS = ["activity", "point", "ride_1h", "kg", "day", "month", "second"];

const object = (value: unknown): Record<string, unknown> | null =>
  value != null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const count = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 100_000;
const time = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

function amount(value: unknown): boolean {
  const row = object(value);
  return row != null && typeof row.value === "number" && Number.isFinite(row.value) && row.value >= 0
    && UNITS.includes(row.unit as string);
}

/** 요건 하나를 복사해 정리한다. 요건 자체가 틀리면 null(그 요건만 버림), 배제 항목만 틀리면 그 항목만 뺀다. */
function requirement(value: unknown, trim: { count: number }): SufficiencyRequirement | null {
  const row = object(value);
  if (!row || !KNOWN_REQUIREMENTS.includes(row.requirementId as string) || !KINDS.includes(row.kind as SufficiencyRequirementKind)
      || (row.satisfaction !== "met" && row.satisfaction !== "not_met")
      || !GUARANTEES.includes(row.guarantee as SufficiencyGuarantee)) return null;
  // 품질 조건에 수치가 실려 오면 계약 위반이다 — 내부 지표를 사용자에게 보이지 않는다(그 요건만 버린다).
  if (row.guarantee === "unpredictable" && ("target" in row || "current" in row)) return null;
  if ("target" in row && !amount(row.target)) return null;
  if ("current" in row && !amount(row.current)) return null;
  const copy: Record<string, unknown> = { ...row };
  if ("excluded" in row) {
    if (!Array.isArray(row.excluded)) {
      delete copy.excluded;
      trim.count += 1;
    } else {
      const kept = row.excluded.filter(item => {
        const ex = object(item);
        return ex != null && EXCLUSIONS.includes(ex.reason as SufficiencyExclusionReason) && count(ex.count) && ex.count > 0;
      });
      trim.count += row.excluded.length - kept.length;
      if (kept.length > 0 || row.excluded.length === 0) copy.excluded = kept;
      else delete copy.excluded;
    }
  }
  return copy as unknown as SufficiencyRequirement;
}

/**
 * 블록 자체가 틀리면 null(블록을 버림). 요건·행동 코드·배제 항목만 틀리면 그 부분만 빼고 블록은 둔다.
 * `state`·`remainingRequirementCount` 는 서버 값 그대로 — 부분을 버려도 다시 계산하지 않는다.
 */
function block(value: unknown): { block: SufficiencyBlock; trimmed: number } | null {
  const row = object(value);
  if (!row || !(KNOWN_SUFFICIENCY_FEATURES as readonly string[]).includes(row.featureId as string)
      || typeof row.viewId !== "string" || !["bike", "run", "swim"].includes(row.discipline as string)
      || !STATES.includes(row.state as SufficiencyState) || !Array.isArray(row.requirements)
      || !count(row.remainingRequirementCount)) return null;
  const source = object(row.source);
  if (!source || (source.basis !== "measured" && source.basis !== "profile" && source.basis !== "estimated") || !Array.isArray(source.assumedInputs)
      || source.assumedInputs.some(item => typeof item !== "string")) return null;
  const trim = { count: 0 };
  const requirements = row.requirements.map(item => requirement(item, trim)).filter((item): item is SufficiencyRequirement => item != null);
  trim.count += row.requirements.length - requirements.length;
  const action = object(row.nextAction);
  const nextAction = action && KNOWN_SUFFICIENCY_ACTIONS.includes(action.code as SufficiencyActionCode) ? action : null;
  if (row.nextAction !== null && nextAction == null) trim.count += 1;
  return { block: { ...row, requirements, nextAction } as unknown as SufficiencyBlock, trimmed: trim.count };
}

/**
 * 모양이 맞으면 블록 묶음을, 아니면 null. 개별 블록이 틀리면 그 블록만 뺀다.
 * `dropped` 는 버린 블록 수, `trimmed` 는 블록은 두고 뺀 부분(요건·행동·배제 항목) 수 — 호출부가 로그로 남긴다.
 */
export function parseSufficiencySet(input: unknown): { set: SufficiencySet; dropped: number; trimmed: number } | null {
  const raw = object(input);
  if (!raw || raw.schemaVersion !== 1 || typeof raw.catalogVersion !== "string" || typeof raw.ownerOutput !== "string"
      || typeof raw.subjectKey !== "string" || !/^[a-f0-9]{32}$/u.test(raw.subjectKey)
      || !time(raw.asOf) || !time(raw.computedAt) || !(raw.staleAfter === null || time(raw.staleAfter))
      || typeof raw.digest !== "string" || !Array.isArray(raw.blocks)) return null;
  if (raw.nextUpdateAt != null && !time(raw.nextUpdateAt)) return null;
  const parsed = raw.blocks.map(block).filter((item): item is NonNullable<ReturnType<typeof block>> => item != null);
  const blocks = parsed.map(item => item.block);
  return { set: { ...(raw as unknown as SufficiencySet), blocks }, dropped: raw.blocks.length - blocks.length,
    trimmed: parsed.reduce((sum, item) => sum + item.trimmed, 0) };
}

/**
 * 소유 산출물 문서의 `sufficiency` 필드를 읽는다. 필드가 없으면(도입 전 문서) null — 호출부는
 * 기존 표시를 쓴다. 모양이 틀리거나 블록을 버렸으면 `${scope}.*` 로 남긴다.
 */
export function readSufficiencyField(raw: unknown, uid: string, scope: string): SufficiencySet | null {
  const value = raw != null && typeof raw === "object" ? (raw as { sufficiency?: unknown }).sufficiency : undefined;
  if (value === undefined) return null;
  const parsed = parseSufficiencySet(value);
  if (!parsed) {
    logClientError(`${scope}.invalidSufficiency`, new Error("INVALID_SUFFICIENCY_SET"), { uid });
    return null;
  }
  if (parsed.dropped > 0) {
    logClientError(`${scope}.droppedSufficiencyBlocks`, new Error(String(parsed.dropped)), { uid });
  }
  if (parsed.trimmed > 0) {
    logClientError(`${scope}.trimmedSufficiencyParts`, new Error(String(parsed.trimmed)), { uid });
  }
  return parsed.set;
}

/**
 * 읽기 쪽에 허용된 **유일한 시간 규칙**: owner 가 적은 만료 시각이 지났으면 「지연」으로 본다.
 * 그 밖의 상태 판정은 하지 않는다(기획 RESULT §1.4 검토 B).
 */
export function displayedSufficiencyState(set: SufficiencySet, block: SufficiencyBlock, nowMs: number): SufficiencyState {
  if (block.state === "not_applicable") return block.state;
  return set.staleAfter != null && nowMs > set.staleAfter ? "delayed" : block.state;
}
