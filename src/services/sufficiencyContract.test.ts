import { beforeEach, describe, expect, it, vi } from "vitest";
import { displayedSufficiencyState, parseSufficiencySet, readSufficiencyField } from "./sufficiencyContract";
import { logClientError } from "./errorLogger";
import { sufficiencyBlock, sufficiencySet } from "../features/sufficiency/__fixtures__";

vi.mock("./errorLogger", () => ({ logClientError: vi.fn() }));

describe("readSufficiencyField 로그", () => {
  beforeEach(() => { vi.mocked(logClientError).mockClear(); });

  it("버린 블록 수와 뺀 부분 수를 따로 남긴다", () => {
    const raw = { sufficiency: sufficiencySet([
      sufficiencyBlock({ featureId: "future_feature" as never }),
      sufficiencyBlock({ nextAction: { code: "future_action" as never } }),
    ]) };
    expect(readSufficiencyField(raw, "u1", "scope")?.blocks).toHaveLength(1);
    const calls = vi.mocked(logClientError).mock.calls.map(([name, error]) => [name, (error as Error).message]);
    expect(calls).toEqual([["scope.droppedSufficiencyBlocks", "1"], ["scope.trimmedSufficiencyParts", "1"]]);
  });

  it("버린 것이 없으면 로그가 없다", () => {
    readSufficiencyField({ sufficiency: sufficiencySet() }, "u1", "scope");
    expect(logClientError).not.toHaveBeenCalled();
  });
});

describe("parseSufficiencySet", () => {
  it("서버 모양을 그대로 받는다", () => {
    const parsed = parseSufficiencySet(sufficiencySet());
    expect(parsed?.dropped).toBe(0);
    expect(parsed?.trimmed).toBe(0);
    expect(parsed?.set.blocks[0]).toMatchObject({ featureId: "vo2max", state: "locked" });
  });

  it("모르는 기능은 그 블록만 버린다", () => {
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock(), sufficiencyBlock({ featureId: "future_feature" as never })]));
    expect(parsed?.set.blocks.map(block => block.featureId)).toEqual(["vo2max"]);
    expect(parsed?.dropped).toBe(1);
  });

  it.each([
    ["상태", { state: "future" }], ["종목", { discipline: "ski" }], ["viewId", { viewId: 3 }],
    ["requirements", { requirements: "none" }], ["남은 개수", { remainingRequirementCount: -1 }],
    ["source", { source: { basis: "guess", assumedInputs: [] } }],
  ])("블록 뼈대(%s)가 틀리면 블록 전체를 버린다", (_name, patch) => {
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock(patch as never), sufficiencyBlock()]));
    expect(parsed?.set.blocks).toHaveLength(1);
    expect(parsed?.dropped).toBe(1);
    expect(parsed?.trimmed).toBe(0);
  });

  it("모르는 행동 코드·모양이 틀린 행동은 nextAction 만 null 로 하고 블록은 둔다", () => {
    const parsed = parseSufficiencySet(sufficiencySet([
      sufficiencyBlock({ featureId: "power_model", nextAction: { code: "future_action" as never } }),
      sufficiencyBlock({ featureId: "ftp_estimate", nextAction: "input_weight" as never }),
      sufficiencyBlock({ featureId: "vo2max", nextAction: null }),
    ]));
    expect(parsed?.set.blocks.map(block => [block.featureId, block.nextAction])).toEqual([
      ["power_model", null], ["ftp_estimate", null], ["vo2max", null]]);
    expect(parsed?.dropped).toBe(0);
    expect(parsed?.trimmed).toBe(2);
  });

  it.each([
    ["requirementId", { requirementId: "future_req" }], ["kind", { kind: "future_kind" }],
    ["satisfaction", { satisfaction: "maybe" }], ["guarantee", { guarantee: "future" }],
    ["target 단위", { target: { value: 1, unit: "parsec" } }], ["current 값", { current: { value: -1, unit: "point" } }],
    ["수치가 실린 품질", { requirementId: "curve_fit", kind: "quality", guarantee: "unpredictable", current: { value: 0.91, unit: "point" } }],
  ])("요건의 %s 가 틀리면 그 요건만 버리고 블록·서버 값은 그대로 둔다", (_name, patch) => {
    const good = { requirementId: "weight", kind: "input", satisfaction: "not_met", guarantee: "sufficient" } as const;
    const bad = { requirementId: "power_5min_or_cp", kind: "count", satisfaction: "met", guarantee: "minimum", ...patch };
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock({
      requirements: [good, bad] as never, remainingRequirementCount: 2, state: "locked" })]));
    const block = parsed?.set.blocks[0];
    expect(block?.requirements).toEqual([good]);
    expect(block?.remainingRequirementCount).toBe(2);
    expect(block?.state).toBe("locked");
    expect(parsed?.dropped).toBe(0);
    expect(parsed?.trimmed).toBe(1);
  });

  it("모든 요건이 틀려도 블록은 남고 요건만 비며 상태·남은 개수는 서버 값이다", () => {
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock({
      requirements: [{ requirementId: "future_req" }] as never, remainingRequirementCount: 3 })]));
    expect(parsed?.set.blocks[0]).toMatchObject({ requirements: [], remainingRequirementCount: 3, state: "locked" });
  });

  it("배제 항목의 사유·개수가 틀리면 그 항목만 빼고 요건은 둔다", () => {
    const base = { requirementId: "measured_power_activities", kind: "count", satisfaction: "not_met", guarantee: "minimum" } as const;
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock({ requirements: [
      { ...base, excluded: [{ reason: "virtual_power", count: 2 }, { reason: "future_reason", count: 1 }, { reason: "metrics_pending", count: 0 }] },
      { ...base, requirementId: "cp_fit", excluded: [{ reason: "future_reason", count: 1 }] },
    ] as never })]));
    const [first, second] = parsed!.set.blocks[0]!.requirements;
    expect(first?.excluded).toEqual([{ reason: "virtual_power", count: 2 }]);
    expect(second).toBeDefined();
    expect("excluded" in second!).toBe(false);
    expect(parsed?.trimmed).toBe(3);
  });

  it("excluded 가 배열이 아니면 그 필드만 버린다", () => {
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock({ requirements: [
      { requirementId: "weight", kind: "input", satisfaction: "not_met", guarantee: "sufficient", excluded: "virtual_power" },
    ] as never })]));
    const row = parsed!.set.blocks[0]!.requirements[0]!;
    expect(row.requirementId).toBe("weight");
    expect("excluded" in row).toBe(false);
    expect(parsed?.trimmed).toBe(1);
  });

  it("모르는 추가 필드는 블록·요건 모두 그대로 통과한다", () => {
    const input = sufficiencySet([{ ...sufficiencyBlock(), loadQuality: { estimatedShare: 0.32 },
      requirements: [{ requirementId: "weight", kind: "input", satisfaction: "not_met", guarantee: "sufficient", hint: "x" }] } as never]);
    const block = parseSufficiencySet(input)?.set.blocks[0] as unknown as Record<string, unknown>;
    expect(block.loadQuality).toEqual({ estimatedShare: 0.32 });
    expect((block.requirements as Array<Record<string, unknown>>)[0]!.hint).toBe("x");
  });

  it("입력 객체를 바꾸지 않는다", () => {
    const input = sufficiencySet([sufficiencyBlock({ nextAction: { code: "future_action" as never }, requirements: [
      { requirementId: "future_req" }, { requirementId: "weight", kind: "input", satisfaction: "not_met", guarantee: "sufficient",
        excluded: [{ reason: "future_reason", count: 1 }] }] as never })]);
    const before = structuredClone(input);
    parseSufficiencySet(input);
    expect(input).toEqual(before);
  });

  it("품질 조건에 수치가 실려 오면 그 요건을 버린다(내부 지표 비노출)", () => {
    const parsed = parseSufficiencySet(sufficiencySet([sufficiencyBlock({ requirements: [
      { requirementId: "curve_fit", kind: "quality", satisfaction: "not_met", guarantee: "unpredictable",
        current: { value: 0.91, unit: "point" } },
    ] })]));
    expect(parsed?.set.blocks[0]?.requirements).toEqual([]);
    expect(JSON.stringify(parsed?.set)).not.toContain("0.91");
  });

  it("부하 이력 블록(일 단위 기간 요건)을 받는다", () => {
    const block = sufficiencyBlock({ featureId: "load_history", viewId: "form", state: "low_evidence",
      nextAction: { code: "keep_recording" }, requirements: [{ requirementId: "load_history_period", kind: "period",
        satisfaction: "not_met", guarantee: "sufficient", target: { value: 42, unit: "day" }, current: { value: 10, unit: "day" } }] });
    const parsed = parseSufficiencySet(sufficiencySet([block, sufficiencyBlock({ featureId: "load_history", viewId: "trend",
      state: "locked", nextAction: { code: "record_activity" }, requirements: [] })]));
    expect(parsed?.dropped).toBe(0);
    expect(parsed?.set.blocks.map(row => row.viewId)).toEqual(["form", "trend"]);
  });

  it("묶음 모양이 틀리면 null", () => {
    expect(parseSufficiencySet({ ...sufficiencySet(), schemaVersion: 2 })).toBeNull();
    expect(parseSufficiencySet({ ...sufficiencySet(), subjectKey: "raw-uid" })).toBeNull();
    expect(parseSufficiencySet(null)).toBeNull();
  });
});

describe("displayedSufficiencyState", () => {
  it("owner 가 적은 만료가 지났을 때만 지연으로 바꾼다", () => {
    const block = sufficiencyBlock();
    expect(displayedSufficiencyState(sufficiencySet([block]), block, Date.now())).toBe("locked");
    const set = sufficiencySet([block], { staleAfter: 1_000 });
    expect(displayedSufficiencyState(set, block, 999)).toBe("locked");
    expect(displayedSufficiencyState(set, block, 1_001)).toBe("delayed");
  });
});
