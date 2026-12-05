import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, symlinkSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { IsolationError, reviewProviderBatches, claudeJsonSchema, claudeModelArgs, reviewerOrder, parseReview, reviewBinding, reviewWithFallback, runChild, validateSelfReview } from "./merge-review.mjs";

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "merge-review-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = reviewBinding({ pr: 42, head: "a".repeat(40), base: "b".repeat(40), baseRef: "dev", reviewFrom: "b".repeat(40), scope: "blockers-only" }, "real diff\n", "review prompt and diff");
  return { root, binding, diff: "real diff\n", input: "review prompt and diff", evidenceDir: join(root, "evidence") };
}
const result = (verdict, code = 0) => ({ code, stdout: JSON.stringify({ verdict, findings: verdict === "BLOCK" ? "BLOCKER src/file.ts:1 broken" : "결함 없음" }) });
const unavailable = () => ({ code: 1, reason: "auth_unavailable", stdout: "" });
const report = binding => ({ binding, reviewer: "current-agent", reviewedAt: "2026-10-24T00:00:00Z", findings: "정확한 diff의 변경/호출 경로와 회귀를 검토했고 결함 없음", verdict: "PASS" });

test("Codex PASS ends review without calling Claude", async t => {
  const f = fixture(t), calls = [];
  const actual = await reviewWithFallback({ ...f, providers: [
    { name: "codex", run: async () => { calls.push("codex"); return result("PASS"); } },
    { name: "claude", run: async () => { calls.push("claude"); return result("PASS"); } },
  ] });
  assert.equal(actual.provider, "codex"); assert.equal(actual.state, "PASS"); assert.deepEqual(calls, ["codex"]);
});

test("valid BLOCK is terminal even if Codex exits nonzero, including later self-review attempts", async t => {
  const f = fixture(t), calls = [];
  const providers = [
    { name: "codex", run: async () => { calls.push("codex"); return result("BLOCK", 42); } },
    { name: "claude", run: async () => { calls.push("claude"); return result("PASS"); } },
  ];
  assert.equal((await reviewWithFallback({ ...f, providers })).state, "BLOCK");
  const selfReviewFile = join(f.root, "self.json"); writeFileSync(selfReviewFile, JSON.stringify(report(f.binding)));
  assert.equal((await reviewWithFallback({ ...f, selfReviewFile, providers })).state, "BLOCK");
  assert.deepEqual(calls, ["codex"]);
});

test("Codex unavailable uses Claude structured output; Claude nonzero BLOCK is terminal", async t => {
  for (const [verdict, code] of [["PASS", 0], ["BLOCK", 1]]) {
    const f = fixture(t);
    const actual = await reviewWithFallback({ ...f, providers: [
      { name: "codex", run: async () => unavailable() },
      { name: "claude", run: async () => ({ code, stdout: JSON.stringify({ structured_output: JSON.parse(result(verdict).stdout) }) }) },
    ] });
    assert.equal(actual.provider, "claude"); assert.equal(actual.state, verdict);
  }
});

test("switching reviewers logs the failed provider, reason and failed batches; success logs nothing", async t => {
  const f = fixture(t), logs = [];
  const log = message => logs.push(message);
  const actual = await reviewWithFallback({ ...f, log, providers: [
    { name: "claude", run: async () => ({ code: 1, reason: "batch_unavailable", stdout: "", batches: [{ index: 1, state: "PASS" }, { index: 2, state: "unavailable", reason: "timeout" }, { index: 3, state: "skipped", reason: "earlier_block" }] }) },
    { name: "codex", run: async () => result("PASS") },
  ] });
  assert.equal(actual.provider, "codex");
  assert.deepEqual(logs, ["리뷰어 전환: claude → codex (claude 실패(batch_unavailable) — 배치 2/3 timeout, 3/3 skipped)"]);
  const quiet = fixture(t), none = [];
  await reviewWithFallback({ ...quiet, log: message => none.push(message), providers: [{ name: "claude", run: async () => result("PASS") }] });
  assert.deepEqual(none, []);
  const both = fixture(t), all = [];
  await reviewWithFallback({ ...both, log: message => all.push(message), providers: ["claude", "codex"].map(name => ({ name, run: async () => unavailable() })) });
  assert.deepEqual(all, ["리뷰어 전환: claude → codex (claude 실패(auth_unavailable))", "리뷰어 모두 실패: 마지막 codex 실패(auth_unavailable)"]);
});

test("a concurrent late PASS cannot overwrite an earlier same-input BLOCK", async t => {
  const f = fixture(t);
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  const slow = reviewWithFallback({ ...f, providers: [{ name: "codex", run: () => waiting }] });
  const blocked = await reviewWithFallback({ ...f, providers: [{ name: "codex", run: async () => result("BLOCK") }] });
  release(result("PASS"));
  assert.equal(blocked.state, "BLOCK"); assert.equal((await slow).state, "BLOCK");
  assert.equal(JSON.parse(readFileSync(join(f.evidenceDir, "report.json"), "utf8")).state, "BLOCK");
});

test("an interrupted provider cannot pass from a partial PASS response", async t => {
  const f = fixture(t);
  const actual = await reviewWithFallback({ ...f, providers: [
    { name: "codex", run: async () => ({ ...result("PASS"), reason: "timeout" }) },
    { name: "claude", run: async () => result("PASS") },
  ] });
  assert.equal(actual.provider, "claude");
});

test("both providers unavailable persist pending evidence, then exact self review resumes without rerunning CLIs", async t => {
  const f = fixture(t); let calls = 0;
  const providers = ["codex", "claude"].map(name => ({ name, run: async () => { calls++; return unavailable(); } }));
  const pending = await reviewWithFallback({ ...f, providers });
  assert.equal(pending.state, "needs-self-review"); assert.equal(calls, 2);
  assert.equal(readFileSync(join(f.evidenceDir, "diff.patch"), "utf8"), f.diff);
  const value = JSON.parse(readFileSync(pending.template, "utf8"));
  assert.equal(value.verdict, "PENDING"); assert.equal(value.reviewer, "");
  writeFileSync(pending.template, JSON.stringify(report(f.binding)));
  const actual = await reviewWithFallback({ ...f, providers, selfReviewFile: pending.template });
  assert.equal(actual.provider, "self"); assert.equal(actual.state, "PASS"); assert.equal(calls, 2);
});

test("self review rejects changed PR/head/base/from/digest/scope and missing actual reviewer evidence", t => {
  const f = fixture(t);
  for (const key of ["pr", "head", "base", "reviewFrom", "baseRef", "diffSha256", "inputSha256", "scope"]) {
    assert.throws(() => validateSelfReview(report({ ...f.binding, [key]: "tampered" }), f.binding));
  }
  for (const change of [{ reviewer: "" }, { findings: "" }, { verdict: "PENDING" }, { reviewedAt: "" }, { extra: true }]) {
    assert.throws(() => validateSelfReview({ ...report(f.binding), ...change }, f.binding));
  }
  assert.equal(validateSelfReview({ ...report(f.binding), verdict: "BLOCK" }, f.binding).verdict, "BLOCK");
});

test("invalid structured responses fall back but isolation failures never do", async t => {
  for (const output of ["", "not json", '{"verdict":"PASS"}', result("PASS").stdout + "trailing", '{"verdict":"PASS","findings":"ok","extra":true}']) {
    const f = fixture(t);
    const actual = await reviewWithFallback({ ...f, providers: [
      { name: "codex", run: async () => ({ code: 0, stdout: output }) },
      { name: "claude", run: async () => unavailable() },
    ] });
    assert.equal(actual.state, "needs-self-review");
  }
  assert.equal(parseReview(JSON.stringify({ is_error: true, structured_output: JSON.parse(result("PASS").stdout) }), "claude"), null);
  let fallback = false;
  await assert.rejects(reviewWithFallback({ ...fixture(t), providers: [
    { name: "codex", run: async () => { throw new IsolationError("probe failed"); } },
    { name: "claude", run: async () => { fallback = true; return result("PASS"); } },
  ] }), IsolationError);
  assert.equal(fallback, false);
});

test("evidence symlinks cannot overwrite external files or redirect the evidence directory", async t => {
  for (const leaf of ["report.json", "diff.patch", "input.txt", "self-review.json"]) {
    const f = fixture(t); mkdirSync(f.evidenceDir);
    const sentinel = join(f.root, "sentinel"); writeFileSync(sentinel, "keep");
    symlinkSync(sentinel, join(f.evidenceDir, leaf));
    await assert.rejects(reviewWithFallback({ ...f, providers: ["codex", "claude"].map(name => ({ name, run: async () => unavailable() })) }), IsolationError);
    assert.equal(readFileSync(sentinel, "utf8"), "keep");
  }
  const f = fixture(t), other = join(f.root, "other"); mkdirSync(other); symlinkSync(other, f.evidenceDir);
  await assert.rejects(reviewWithFallback({ ...f, providers: [] }), IsolationError);
});

test("timeout kills the provider process group and its child", async () => {
  // Keep the fixture's startup cheaper than a pair of Node processes on a busy runner.
  const source = "sleep 60 & child=$!; printf '%s\\n' \"$child\"; wait \"$child\"";
  const actual = await runChild("/bin/sh", ["-c", source], { timeoutMs: 2000 });
  assert.equal(actual.reason, "timeout"); assert.notEqual(actual.code, 0);
  const pid = Number(actual.stdout.trim()); assert.ok(pid > 0);
  // 종료된 자식도 OS가 회수할 때까지 잠시 zombie 상태로 보일 수 있다.
  const check = await runChild("/bin/ps", ["-o", "stat=", "-p", String(pid)], { timeoutMs: 2000 });
  assert.equal(check.reason, "exit");
  assert.ok(!check.stdout.trim() || check.stdout.trim().startsWith("Z"), check.stdout);
});

test("Claude schema drops only the draft 2020-12 declaration the CLI rejects", () => {
  const source = readFileSync(new URL("./codex-review-output.schema.json", import.meta.url), "utf8");
  const { $schema, ...rest } = JSON.parse(source);
  assert.ok($schema);
  assert.deepEqual(JSON.parse(claudeJsonSchema(source)), rest);
});

test("the finding severity controls Codex, Claude and self review verdicts", async t => {
  const cases = [
    ["MAJOR src/page.ts:1 undefined Firebase", "BLOCK", "PASS"],
    ["- **MAJOR** src/page.ts:1 pagination fails", "BLOCK", "PASS"],
    ["### [MAJOR] src/page.ts:1 broken", "PASS", "PASS"],
    ["1. BLOCKER src/page.ts:1 account leak", "PASS", "BLOCK"],
    ["MAJOR src/page.ts:1 broken\n- [**BLOCKER**] src/page.ts:2 account leak", "PASS", "BLOCK"],
    ["BLOCKER(src/auth.ts:42) permission bypass\nMAJOR src/page.ts:7 pagination fails", "BLOCK", "BLOCK"],
    ["> 1. **[BLOCKER]** src/auth.ts:42 permission bypass\nMAJOR src/page.ts:7 pagination fails", "BLOCK", "BLOCK"],
    ["MAJOR: src/page.ts:7 pagination fails\n- [x] BLOCKER: src/auth.ts:42 permission bypass", "PASS", "BLOCK"],
    ["MAJOR: src/page.ts:7 pagination fails\n(P0) BLOCKER: src/auth.ts:42 permission bypass", "BLOCK", "BLOCK"],
    ["MAJOR: src/page.ts:7 pagination fails\nP0: src/auth.ts:42 permission bypass", "BLOCK", "BLOCK"],
    ["MAJOR: src/page.ts:7 pagination fails\nMINOR: src/helper.ts:8 stale comment", "BLOCK", "PASS"],
    ["MAJOR: src/page.ts:7 pagination fails\rBLOCKER: src/auth.ts:42 permission bypass", "BLOCK", "BLOCK"],
    ["__BLOCKER__ src/auth.ts:42 permission bypass", "PASS", "BLOCK"],
    ["BLOCKER는 없습니다.", "PASS", "PASS"],
  ];
  for (const [findings, verdict, expected] of cases) {
    const response = { verdict, findings };
    assert.deepEqual(parseReview(JSON.stringify(response)), { findings, verdict: expected });
    assert.equal(parseReview(JSON.stringify({ structured_output: response }), "claude").verdict, expected);
    const f = fixture(t);
    assert.equal(validateSelfReview({ ...report(f.binding), ...response }, f.binding).verdict, expected);
    const result = await reviewWithFallback({ ...f, providers: [
      { name: "codex", run: async () => ({ code: 0, stdout: JSON.stringify(response) }) },
      { name: "claude", run: async () => assert.fail("a valid review needs no fallback") },
    ] });
    assert.equal(result.state, expected);
  }
});

test("review evidence binds dependency context and prompt policy as well as the diff", t => {
  const f = fixture(t), request = { pr: 42, head: "a", base: "b", scope: "blockers-only" };
  const first = reviewBinding(request, "same diff", "policy and dependency source A");
  const next = reviewBinding(request, "same diff", "policy and dependency source B");
  assert.equal(first.diffSha256, next.diffSha256);
  assert.notEqual(first.inputSha256, next.inputSha256);
  assert.throws(() => validateSelfReview(report(first), next));
});


test("every batch must pass and concurrency stays bounded", async () => {
  let active = 0, maximum = 0;
  const seen = [];
  const actual = await reviewProviderBatches(["a", "b", "c"], "codex", async (input, index) => {
    active++; maximum = Math.max(maximum, active); seen.push([input, index]);
    await new Promise(resolve => setTimeout(resolve, 5)); active--; return result("PASS");
  });
  assert.equal(parseReview(actual.stdout).verdict, "PASS");
  assert.equal(actual.batches.length, 3); assert.equal(maximum, 2); assert.equal(seen.length, 3);
});

test("a batch BLOCKER blocks the entire review even beside an unavailable batch, without Claude override", async t => {
  const f = fixture(t); let claude = false;
  const actual = await reviewWithFallback({ ...f, providers: [
    { name: "codex", run: () => reviewProviderBatches(["a", "b", "c"], "codex", async (_input, index) => index === 0 ? unavailable() : index === 1 ? { code: 0, stdout: JSON.stringify({ verdict: "PASS", findings: "BLOCKER src/helper.ts:1 account data exposed" }) } : result("PASS")) },
    { name: "claude", run: async () => { claude = true; return result("PASS"); } },
  ] });
  assert.equal(actual.state, "BLOCK"); assert.equal(claude, false);
  assert.equal(actual.attempts[0].batches.length, 3);
});

test("an unavailable batch cannot turn partial PASS into a complete PASS", async t => {
  const f = fixture(t);
  const providers = ["codex", "claude"].map(name => ({ name, run: () => reviewProviderBatches(["a", "b"], name, async (_input, index) => index ? unavailable() : result("PASS")) }));
  const actual = await reviewWithFallback({ ...f, providers });
  assert.equal(actual.state, "needs-self-review");
  assert.equal(actual.attempts.length, 2);
});

test("batch isolation failures are fatal and stop scheduling additional inputs", async () => {
  let calls = 0;
  await assert.rejects(reviewProviderBatches(["a", "b", "c", "d"], "codex", async () => {
    calls++; throw new IsolationError("denied");
  }), IsolationError);
  assert.ok(calls <= 2);
});


test("successful review retains the exact versioned input for later audits", async t => {
  const f = fixture(t);
  const actual = await reviewWithFallback({ ...f, providers: [{ name: "codex", run: async () => result("PASS") }] });
  assert.equal(actual.state, "PASS");
  assert.equal(readFileSync(join(f.evidenceDir, `input-${f.binding.inputSha256}.txt`), "utf8"), f.input);
});

test("MERGE_PR_REVIEWER picks the first reviewer, keeps the other as fallback, and rejects unknown values", () => {
  for (const env of [{}, { MERGE_PR_REVIEWER: "" }, { MERGE_PR_REVIEWER: "auto" }, { MERGE_PR_REVIEWER: "codex" }]) assert.deepEqual(reviewerOrder(env), ["codex", "claude"]);
  assert.deepEqual(reviewerOrder({ MERGE_PR_REVIEWER: "claude" }), ["claude", "codex"]);
  assert.throws(() => reviewerOrder({ MERGE_PR_REVIEWER: "gemini" }), IsolationError);
});

test("MERGE_PR_CLAUDE_MODEL becomes a --model argument; a value that is not a model name makes Claude unavailable", () => {
  assert.deepEqual(claudeModelArgs({}), []);
  assert.deepEqual(claudeModelArgs({ MERGE_PR_CLAUDE_MODEL: "" }), []);
  assert.deepEqual(claudeModelArgs({ MERGE_PR_CLAUDE_MODEL: "claude-fable-5-2" }), ["--model", "claude-fable-5-2"]);
  for (const value of ["--tools x", "a b", "$(id)", "모델"]) assert.equal(claudeModelArgs({ MERGE_PR_CLAUDE_MODEL: value }), null);
});

test("Claude-first order: Claude PASS ends review without calling Codex, and self review resumes even if the order changes", async t => {
  const first = fixture(t); let codexCalls = 0;
  const passed = await reviewWithFallback({ ...first, providers: [
    { name: "claude", run: async () => ({ code: 0, stdout: JSON.stringify({ structured_output: { verdict: "PASS", findings: "결함 없음" } }) }) },
    { name: "codex", run: async () => { codexCalls++; return result("PASS"); } }] });
  assert.equal(passed.provider, "claude"); assert.equal(passed.state, "PASS"); assert.equal(codexCalls, 0);

  const f = fixture(t); let calls = 0;
  const ordered = names => names.map(name => ({ name, run: async () => { calls++; return unavailable(); } }));
  const pending = await reviewWithFallback({ ...f, providers: ordered(["claude", "codex"]) });
  assert.equal(pending.state, "needs-self-review"); assert.equal(calls, 2);
  writeFileSync(pending.template, JSON.stringify(report(f.binding)));
  const actual = await reviewWithFallback({ ...f, providers: ordered(["codex", "claude"]), selfReviewFile: pending.template });
  assert.equal(actual.provider, "self"); assert.equal(actual.state, "PASS"); assert.equal(calls, 2);
});
