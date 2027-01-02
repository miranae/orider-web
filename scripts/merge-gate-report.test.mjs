import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MARKER, renderGateReport } from "./merge-gate-report.mjs";

const base = {
  head: "a".repeat(40), base: "dev", baseSha: "b".repeat(40), tier: "feature", runner: "leeyonghwan", at: "2026-10-31T00:00:00Z",
  steps: "targeted Vitest\ntest:contracts\nTypeScript typecheck\n", notes: "", scriptHash: "c".repeat(40), baseScriptHash: "c".repeat(40),
  reviewDecision: "APPROVED", mergeState: "CLEAN", runReview: true, reviewMode: "full", rangeLabel: "full(origin/dev...aaaaaaaa)", scope: "blockers-only",
};
const claudePass = JSON.stringify({ state: "PASS", provider: "claude", findings: "결함 없음", attempts: [{ provider: "codex", state: "unavailable", reason: "auth_unavailable" }, { provider: "claude", state: "PASS" }] });

test("records the head, runner, passed steps and the reviewer that actually ran", () => {
  const body = renderGateReport({ ...base, reviewJson: claudePass });
  assert.ok(body.startsWith(MARKER));
  assert.match(body, new RegExp(`head \`${"a".repeat(40)}\``));
  assert.match(body, /@leeyonghwan/);
  for (const step of ["targeted Vitest", "test:contracts", "TypeScript typecheck"]) assert.match(body, new RegExp(`✅ ${step}`));
  assert.match(body, /AI 리뷰: \*\*PASS\*\* — 리뷰어 `claude`/);
  assert.match(body, /codex=unavailable\(auth_unavailable\), claude=PASS/);
  assert.match(body, /`origin\/dev` 판과 동일/);
});

test("makes a skipped review and a modified gate script visible", () => {
  const body = renderGateReport({ ...base, runReview: false, scriptHash: "d".repeat(40), notes: "Build 생략 (--skip-build)" });
  assert.match(body, /AI 리뷰: \*\*생략\*\* \(`--no-review`\)/);
  assert.match(body, /\*\*origin\/dev 판과 다름\*\*/);
  assert.match(body, /⚠️ Build 생략 \(--skip-build\)/);
});

test("names the self reviewer and keeps long findings inside a closed code block", () => {
  const findings = "MAJOR src/a.ts:1 ```x```\n" + "y".repeat(5000);
  const body = renderGateReport({ ...base, reviewJson: JSON.stringify({ state: "PASS", provider: "self", reviewer: "moon", findings, attempts: [] }) });
  assert.match(body, /리뷰어 `self` \(moon\)/);
  assert.match(body, /자 생략\)/);
  assert.equal(body.split("```").length, 3, "findings must not break out of the code block");
});

test("the CLI reads the review result file and environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "merge-gate-report-"));
  try {
    const file = join(dir, "review.json"); writeFileSync(file, claudePass);
    const out = execFileSync("node", ["scripts/merge-gate-report.mjs"], { encoding: "utf8", env: { ...process.env,
      GATE_HEAD: "a".repeat(40), GATE_BASE: "dev", GATE_BASE_SHA: "b".repeat(40), GATE_TIER_NAME: "feature", GATE_RUNNER: "r", GATE_AT: "t",
      GATE_STEPS: "targeted Vitest\n", GATE_NOTES: "\n", GATE_SCRIPT_HASH: "c", GATE_BASE_SCRIPT_HASH: "c", GATE_RUN_REVIEW: "1",
      GATE_REVIEW_MODE: "full", GATE_REVIEW_RANGE: "full", GATE_REVIEW_SCOPE: "blockers-only", GATE_REVIEW_FILE: file } });
    assert.match(out, /리뷰어 `claude`/);
    assert.match(out, /✅ targeted Vitest/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("merge-pr.sh posts the report before merging and refuses to merge without it", () => {
  const script = readFileSync("scripts/merge-pr.sh", "utf8");
  const comment = script.indexOf('gh pr comment "$PR_NUM" --body-file "$GATE_REPORT"');
  const merge = script.indexOf('gh pr merge "$PR_NUM"');
  const noMerge = script.indexOf('log "--no-merge: 모든 게이트 통과');
  assert.ok(comment > 0 && merge > comment && comment > noMerge, "the report is posted after the --no-merge exit and right before the merge");
  assert.match(script, /gh pr comment "\$PR_NUM" --body-file "\$GATE_REPORT" >\/dev\/null \|\| die /);
  assert.match(script, /node scripts\/merge-gate-report\.mjs >"\$GATE_REPORT" \|\| die /);
  assert.match(script, /GATE_STEPS\+=\("\$desc"\)/, "every passed run_step is recorded");
  assert.match(script, /cp "\$REVIEW_OUT" "\$REVIEW_RESULT_FILE"/, "the review result survives until the report");
});

test("a review record that cannot be read fails the report instead of showing no result", () => {
  const input = { head: "a".repeat(40), base: "dev", baseSha: "b".repeat(40), tier: "t", runner: "r", at: "t", steps: "", notes: "",
    scriptHash: "c", baseScriptHash: "c", reviewDecision: "", mergeState: "CLEAN", runReview: true, reviewMode: "full", rangeLabel: "", scope: "blockers-only" };
  assert.throws(() => renderGateReport({ ...input, reviewJson: "{broken" }));
  assert.throws(() => renderGateReport({ ...input, reviewJson: "[]" }), /리뷰 기록 형식/u);
  assert.match(renderGateReport({ ...input, reviewJson: "" }), /AI 리뷰: \*\*결과 없음\*\*/u);
});

test("review transfer is bound to an open issue, the reviewed head and the remaining gates", t => {
  const dir = mkdtempSync(join(tmpdir(), "merge-review-transfer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  mkdirSync(join(repo, "node_modules"));
  mkdirSync(join(dir, "bin"));
  const write = (file, content) => writeFileSync(join(repo, "scripts", file), content);
  const git = (...args) => execFileSync("git", ["-c", "user.name=Gate Test", "-c", "user.email=gate@example.test",
    "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
  writeFileSync(join(repo, "gate.toml"), readFileSync("gate.toml"));
  write("test-merge-pr-codex-review.sh", "exit 0");
  write("test-dev-pr-flow.sh", "exit 0");
  write("codex-review.sb", "sandbox fixture");
  symlinkSync("../../external-sentinel", join(repo, "scripts", "codex-review-external-link.fixture"));
  git("init", "-q", "-b", "fixture");
  git("add", ".");
  git("commit", "-qm", "base");
  git("branch", "dev");
  git("remote", "add", "origin", ".");
  git("fetch", "-q", "origin", "dev");
  write("merge-pr.sh", readFileSync(new URL("./merge-pr.sh", import.meta.url)));
  write("post-merge-check.sh", readFileSync(new URL("./post-merge-check.sh", import.meta.url)));
  write("merge-gate-report.mjs", readFileSync(new URL("./merge-gate-report.mjs", import.meta.url)));
  write("review-policy.mjs", 'console.log("test review policy");');
  write("review-context.mjs", `import { writeFileSync } from "node:fs";
writeFileSync(process.argv.at(-1), JSON.stringify({ contexts: [""] }));`);
  write("merge-review.mjs", `import { readFileSync, writeFileSync } from "node:fs";
const request = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (request.head !== process.env.TEST_HEAD) process.exit(1);
const findings = "BLOCKER test finding";
writeFileSync(request.output, JSON.stringify({ state: "BLOCK", provider: "mock", findings }));
console.log(findings);`);
  write("gate-vitest.mjs", `import { writeFileSync } from "node:fs";
if (process.env.TEST_FAILURE === "vitest") process.exit(1);
if (process.env.TEST_FAILURE === "retry") writeFileSync(process.argv[2], "retry");`);
  write("merge-check-policy.mjs", 'if (process.env.TEST_FAILURE === "checks") process.exit(1);');
  git("add", ".");
  git("commit", "-qm", "gate under test");
  const head = git("rev-parse", "HEAD");
  // 실제 GitHub 의 baseRefOid 는 base 브랜치가 전진해도 옛 값에 머문다.
  const staleBase = "b".repeat(40);
  const other = "a".repeat(40);
  const stub = (name, body) => writeFileSync(join(dir, "bin", name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  // The gate uses macOS mktemp -t prefixes. Give the fixture portable templates.
  stub("mktemp", `if [[ "$1" == -d ]]; then
  command -p mktemp -d "$TEST_TMP/$3.XXXXXX"
else
  command -p mktemp "$TEST_TMP/$2.XXXXXX"
fi`);
  stub("git", `if [[ "$TEST_FAILURE" == diff && "$1" == diff && "$2" == --name-only ]]; then exit 2; fi
if [[ "$TEST_FAILURE" == contract && "$1" == diff && "$2" == --name-only ]]; then echo gate.toml; exit 0; fi
exec "$TEST_GIT" "$@"`);
  stub("npm", "exit 0");
  stub("npx", "exit 0");
  stub("gh", `case "$1 $2" in
  "issue view") [[ "$3" == 7 || "$3" == 8 ]] && echo OPEN || echo CLOSED ;;
  "pr view")
    oid="$TEST_HEAD"
    if [[ "$5" == *mergeable* && "$TEST_FAILURE" == base ]]; then "$TEST_GIT" update-ref refs/heads/dev "$TEST_HEAD"; fi
    if [[ "$5" == *mergeable* && "$TEST_FAILURE" == changed ]]; then oid="$TEST_OTHER"; fi
    printf '{"state":"OPEN","isDraft":false,"baseRefName":"dev","baseRefOid":"%s","headRefName":"feat/test","headRefOid":"%s","mergeStateStatus":"%s","mergeable":"MERGEABLE"}\\n' "$TEST_STALE_BASE" "$oid" "$TEST_MERGE_STATE"
    ;;
  "api user") echo mock ;;
  "pr comment") cp "$5" "$TEST_REPORT" ;;
  "pr merge") printf '%s\\n' "$@" >"$TEST_MERGE_CALL"; exit 1 ;;
  *) exit 1 ;;
esac`);
  stub("snapshot", `[[ "$*" == "-I -m orider_gate.snapshot FE 1 dev $ORIDER_GATE_BASE_SHA $TEST_HEAD $ORIDER_GATE_TREE_SHA" ]] || exit 1
if [[ "$TEST_HEAD" == "$ORIDER_GATE_TREE_SHA" ]]; then
  git merge-base --is-ancestor "$ORIDER_GATE_BASE_SHA" "$TEST_HEAD"
else
  [[ "$(git merge-tree --write-tree "$ORIDER_GATE_BASE_SHA" "$TEST_HEAD")" == "$(git rev-parse HEAD^{tree})" ]]
fi`);
  const report = join(dir, "report");
  const mergeCall = join(dir, "merge-call");
  const accept = ["--accept-review-blockers", "7,8"];
  const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  const run = (flags, { expected = head, failure = "", mergeState = "CLEAN", tree = "", pinned = "", receipt, common = false } = {}) => {
    // Each run executes the whole gate script and spawns many git/node processes. With several gates running
    // on one machine that exceeds 20s without hanging, so this limit only guards against a real hang.
    const { status, stdout, stderr, error } = spawnSync("bash", ["scripts/merge-pr.sh", "1", ...flags], {
      cwd: repo, encoding: "utf8", timeout: 120_000,
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, MERGE_PR_EXPECTED_HEAD_SHA: expected,
        ORIDER_PROMOTION_PYTHON: join(dir, "bin", "snapshot"), ORIDER_GATE_RECEIPT: receipt, ORIDER_GATE_PYTHON: receipt || common ? join(dir, "bin", "verify") : undefined,
        ORIDER_GATE_TREE_SHA: tree, ORIDER_GATE_BASE_SHA: pinned, TEST_GIT: realGit, TEST_STALE_BASE: staleBase,
        TEST_HEAD: head, TEST_OTHER: other, TEST_FAILURE: failure, TEST_MERGE_STATE: mergeState,
        TEST_REPORT: report, TEST_MERGE_CALL: mergeCall, TEST_TMP: dir },
    });
    assert.ifError(error);
    return { status, output: stdout + stderr };
  };

  const failedContract = run(["--no-merge", "--no-review"], { failure: "contract" });
  assert.notEqual(failedContract.status, 0);
  assert.match(failedContract.output, /게이트 계약 시험 실패/);
  const dryRun = run([...accept, "--no-merge"]);
  assert.equal(dryRun.status, 0, dryRun.output);
  assert.match(dryRun.output, /BLOCKER test finding/);
  assert.match(dryRun.output, /리뷰 BLOCK 수용.*#7, #8/);
  assert.throws(() => readFileSync(report), { code: "ENOENT" });
  for (const [flags, options, error] of [
    [accept, { expected: other }, /게이트 시작: PR head/],
    [accept, { mergeState: "BEHIND" }, /고정 head가 BEHIND/],
    [["--accept-review-blockers", "7,9"], {}, /이슈 #9 상태가 OPEN이 아닙니다/],
    [["--accept-review-blockers", "7,"], {}, /콤마로 구분한 이슈 번호/],
    [[...accept, "--no-review"], {}, /--no-review와 함께 사용할 수 없습니다/],
    [["--no-merge", "--no-review"], { mergeState: "BEHIND", expected: "" }, /--no-merge: BEHIND/],
    [accept, { failure: "base" }, /기준 브랜치 변경/],
    [accept, { failure: "diff" }, /변경 파일 조회 실패/],
    [accept, { failure: "changed" }, /머지 직전: PR head/],
    [accept, { failure: "vitest" }, /embedded Firebase isolation 실패/],
    [accept, { failure: "checks" }, /GitHub 검사 정책 미통과/],
    [[], { expected: "" }, /코드 리뷰 BLOCK — 머지 중단/],
  ]) {
    const dev = git("rev-parse", "dev");
    const result = run(flags, options);
    git("update-ref", "refs/heads/dev", dev);
    assert.notEqual(result.status, 0, result.output);
    assert.match(result.output, error);
    assert.throws(() => readFileSync(mergeCall), { code: "ENOENT" });
  }

  const checkOnly = ["--no-merge", "--no-review"];
  const pinned = git("rev-parse", "dev");
  const retry = run(checkOnly, { tree: head, pinned, failure: "retry" });
  assert.equal(retry.status, 0, retry.output);
  assert.throws(() => readFileSync(report), { code: "ENOENT" });

  const mockedMerge = run(accept);
  assert.match(mockedMerge.output, /gh pr merge 실패/);
  assert.match(readFileSync(report, "utf8"), /리뷰 BLOCK 수용.*#7, #8/);
  assert.match(readFileSync(report, "utf8"), /AI 리뷰: \*\*BLOCK\*\*/);
  assert.deepEqual(readFileSync(mergeCall, "utf8").trim().split("\n"),
    ["pr", "merge", "1", "--squash", "--match-head-commit", head]);

  // dev가 전진해도 PR을 갱신하지 않고 합쳐진 트리만 검사한다.
  git("switch", "-q", "dev");
  write("base-only.mjs", "export default 1;");
  git("add", ".");
  git("commit", "-qm", "base advanced");
  const newBase = git("rev-parse", "HEAD");
  git("switch", "--detach", "-q");
  git("merge", "-q", "--no-ff", "--no-edit", head);
  const tree = git("rev-parse", "HEAD");
  const args = { tree, pinned: newBase, mergeState: "BEHIND" };
  const integrated = run(checkOnly, args);
  assert.equal(integrated.status, 0, integrated.output);
  assert.equal(git("rev-parse", "fixture"), head);
  assert.equal(git("rev-parse", "dev"), newBase);
  assert.match(run(checkOnly, { ...args, pinned }).output, /고정된 base/);
  rmSync(mergeCall);
  const merged = run(["--no-review", "--keep-worktree"], args);
  assert.match(merged.output, /gh pr merge 실패/);
  assert.equal(readFileSync(mergeCall, "utf8").trim().split("\n").at(-1), head);
  rmSync(mergeCall);
  rmSync(report);
  const final = ["--no-review", "--keep-worktree"];
  stub("verify", `case "$*" in
  "-I -m orider_gate.snapshot FE 1 dev $ORIDER_GATE_BASE_SHA $TEST_HEAD $ORIDER_GATE_TREE_SHA") [[ "$TEST_FAILURE" != snapshot ]] ;;
  "-I -m orider_gate.receipt /valid FE 1 dev $ORIDER_GATE_BASE_SHA $TEST_HEAD $ORIDER_GATE_TREE_SHA") exit 0 ;;
  "-I -m orider_gate.merge FE 1 dev $ORIDER_GATE_BASE_SHA $TEST_HEAD") touch "$TEST_TMP/delegated"; exit 1 ;;
  *) exit 2 ;;
esac`);
  assert.match(run(checkOnly, { ...args, common: true, failure: "snapshot" }).output, /공통 통합 커밋 검증 실패/);
  for (const [flags, options, error] of [
    [final, { receipt: "/invalid" }, /기록 검증 실패/],
    [[...final, "--no-wait"], { receipt: "/valid" }, /최종 머지/],
    [checkOnly, { receipt: "/valid" }, /최종 머지/],
    [final, { receipt: "/valid", failure: "checks" }, /GitHub 검사 정책 미통과/],
  ]) {
    const rejected = run(flags, { ...args, ...options });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.output, error);
    assert.throws(() => readFileSync(mergeCall), { code: "ENOENT" });
    assert.throws(() => readFileSync(report), { code: "ENOENT" });
  }
  const reused = run(final, { ...args, receipt: "/valid", failure: "vitest" });
  assert.notEqual(reused.status, 0);
  assert.match(reused.output, /공통 머지 실패/);
  assert.equal(readFileSync(join(dir, "delegated"), "utf8"), "");
  assert.match(readFileSync(report, "utf8"), /통합 검사 기록 확인/);
  assert.throws(() => readFileSync(mergeCall), { code: "ENOENT" });
  const calls = join(dir, "post-checks");
  stub("npm", 'echo "$*" >>"$TEST_CALLS"; [[ "$2" != "$TEST_STOP" ]]');
  stub("npx", 'echo "$*" >>"$TEST_CALLS"');
  const post = (checkout, stop = "", extra = {}) => spawnSync("bash", ["scripts/post-merge-check.sh", newBase, checkout], {
    cwd: repo, encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}`, TEST_GIT: realGit, TEST_CALLS: calls, TEST_STOP: stop, ORIDER_POST_GATE_PYTHON: "", ...extra },
  });
  assert.equal(post(head).status, 2);
  assert.throws(() => readFileSync(calls), { code: "ENOENT" });
  assert.equal(post(tree, "test:embed-isolation").status, 1);
  assert.equal(readFileSync(calls, "utf8"), "run lint:budget\nrun test:embed-isolation\n");
  rmSync(calls);
  assert.equal(post(tree).status, 0);
  assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), [
    "run lint:budget", "run test:embed-isolation", `run test:vitest -- --changed ${newBase} --passWithNoTests`,
    "run test:contracts", "tsc -b --pretty false",
  ]);
  stub("post-proof", '[[ "$*" == "-I -m orider_gate.stage post $EXPECTED_BASE $EXPECTED_HEAD npm run lint:budget" ]] && echo hit || exit 1');
  const evidence = {
    ORIDER_POST_GATE_PYTHON: join(dir, "bin", "post-proof"), ORIDER_GATE_NO_CACHE: "",
    EXPECTED_BASE: newBase, EXPECTED_HEAD: tree,
  };
  rmSync(calls);
  assert.equal(post(tree, "", evidence).status, 0);
  assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), [
    "run test:embed-isolation", `run test:vitest -- --changed ${newBase} --passWithNoTests`,
    "run test:contracts", "tsc -b --pretty false",
  ]);
  rmSync(calls);
  assert.equal(post(tree, "lint:budget", { ...evidence, ORIDER_GATE_NO_CACHE: "1" }).status, 1);
  assert.equal(readFileSync(calls, "utf8"), "run lint:budget\n");
  write("forged.mjs", "export default 1;");
  git("add", ".");
  git("commit", "--amend", "--no-edit", "-q");
  assert.match(run(checkOnly, { ...args, tree: git("rev-parse", "HEAD") }).output, /공통 통합 커밋 검증 실패/);
});

test("gate-only changes use gate contracts, mixed and hotfix changes keep the product checks", t => {
  const dir = mkdtempSync(join(tmpdir(), "gate-scope-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = readFileSync("gate.toml", "utf8");
  writeFileSync(join(dir, "post-merge-check.sh"), readFileSync(new URL("./post-merge-check.sh", import.meta.url)));
  const scope = (changes, tier = "feature", branch = "feature") => execFileSync("bash", [
    "-c", 'source ./post-merge-check.sh; gate_scope "$1" "$2" "$3"', "bash", changes, tier, branch,
  ], { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  const files = ["AGENTS.md", "gate.toml", "scripts/merge-check-policy.mjs", "scripts/merge-check-policy.test.mjs",
    "scripts/merge-gate-ci-reuse.test.mjs", "scripts/merge-gate-report.test.mjs", "scripts/merge-pr.sh",
    "scripts/start-promotion-snapshot.sh", "scripts/start-promotion-snapshot.test.mjs",
    "scripts/post-merge-check.sh", "scripts/test-merge-pr-codex-review.sh", "scripts/test-script-forwarding.test.mjs"].join("\n");
  const file = join(dir, "gate.toml");
  writeFileSync(file, config);
  assert.equal(scope(files), "gate");
  assert.equal(scope("gate.toml"), "gate");
  assert.equal(scope("scripts/merge-pr.sh\nREADME.md"), "gate");
  assert.equal(scope("scripts/merge-pr.sh\nLICENSE"), "gate");
  for (const path of ["LICENSE-handler.ts", "src/app.ts", "scripts/deploy.sh", "package.json", ".github/workflows/deploy.yml"]) {
    assert.equal(scope(files + "\n" + path), "product");
  }
  const onlyGate = files.split("\n").slice(1).concat(".github/workflows/ci.yml").join("\n");
  assert.equal(scope(onlyGate), "gate");
  assert.equal(scope(".github/workflows/ci.yml"), "gate");
  for (const branch of ["dev", "promote/snapshot-test"]) {
    assert.equal(scope(onlyGate, "full", branch), "gate");
    assert.equal(scope(files, "full", branch), "product");
    assert.equal(scope(onlyGate + "\nsrc/main.ts", "full", branch), "product");
  }
  assert.equal(scope(onlyGate, "full", "hotfix/test"), "product");
  assert.equal(scope(files, "feature", "sync/promotion-test"), "product");
  for (const invalid of ["bad toml", config.replace("FE", "WD"), config.replace("dev", "main"),
    config.replace("schema = 1", "schema = true"), config.replace(/post = .*/u, "")]) {
    writeFileSync(file, invalid);
    assert.throws(() => scope(files));
    assert.throws(() => scope("gate.toml\nsrc/app.ts"));
  }
});

test("integrated feature retries reuse only successful steps and fail closed on cache errors", t => {
  const dir = mkdtempSync(join(tmpdir(), "step-retry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const engine = join(dir, "engine");
  const key = "a".repeat(64);
  writeFileSync(engine, `#!/usr/bin/env bash
set -eu
[[ "$1 $2 $3" == "-I -m orider_gate.stage" && "$6" == FE ]] || exit 2
case "$4" in
  forget) rm -f "$ROOT/step-\${!#}" ;;
  lookup) if [[ -f "$ROOT/step-\${!#}" ]]; then echo hit; else echo ${key}; fi ;;
  pass) [[ "$5" == ${key} ]] && touch "$ROOT/step-\${!#}" ;;
  *) exit 2 ;;
esac`, { mode: 0o755 });
  const script = readFileSync("scripts/merge-pr.sh", "utf8");
  const body = script.slice(script.indexOf("PREBUILD_STEPS="), script.indexOf("\nrun_gate_vitest()"));
  const run = opts => spawnSync("bash", ["-c", `
    set -eu
    die() { exit 1; }
    warn() { echo "$*"; }
    mktemp() { command mktemp "$ROOT/log.XXXXXX"; }
    npm() { echo "$2" >>"$ROOT/calls"; [[ "$2" != "$FAIL" ]]; }
    PREBUILD=0 GATE_TIER=feature GATE_SCOPE=product INTEGRATED=tree DO_MERGE=0
    PR_NUM=1 BASE_OID=base HEAD_OID=head
    ${body}
    run_step lint ok npm run lint:budget
    run_step contracts ok npm run test:contracts
  `], { encoding: "utf8", env: { ...process.env, ORIDER_GATE_NO_CACHE: "", ORIDER_GATE_PYTHON: engine,
    ORIDER_PROMOTION_PYTHON: engine, ROOT: dir, FAIL: "", ...opts } });
  const failed = run({ FAIL: "test:contracts" });
  assert.equal(failed.status, 1, failed.stderr);
  const retry = run({ ORIDER_PROMOTION_PYTHON: "/nonexistent" });
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(retry.stdout, /재사용: lint/);
  assert.equal(run({ ORIDER_GATE_NO_CACHE: "1" }).status, 0);
  assert.equal(run({ ORIDER_GATE_PYTHON: "/nonexistent" }).status, 0);
  assert.deepEqual(readFileSync(join(dir, "calls"), "utf8").trim().split("\n"), [
    "lint:budget", "test:contracts", "test:contracts", "lint:budget", "test:contracts", "lint:budget", "test:contracts",
  ]);
});

test("tree-identical promotion sync checks both parents and GitHub without product dependencies", t => {
  const dir = mkdtempSync(join(tmpdir(), "ancestry-gate-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, "repo");
  mkdirSync(join(repo, "scripts"), { recursive: true });
  for (const file of ["merge-pr.sh", "post-merge-check.sh", "sync-main-to-dev.mjs"]) {
    writeFileSync(join(repo, "scripts", file), readFileSync(new URL(file, import.meta.url)));
  }
  writeFileSync(join(repo, "scripts/merge-check-policy.mjs"), "process.exit(Number(process.env.CHECK_RC))");
  const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=a@example.test",
    "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "dev");
  git("remote", "add", "origin", ".");
  git("add", ".");
  git("commit", "-qm", "dev");
  const dev = git("rev-parse", "HEAD");
  const tree = git("rev-parse", "HEAD^{tree}");
  const main = git("commit-tree", tree, "-m", "main");
  git("branch", "main", main);
  const branch = `sync/promotion-${main.slice(0,12)}`;
  const topic = git("commit-tree", tree, "-p", dev, "-p", main, "-m", `Production-Commit: ${main}`);
  git("switch", "-q", "-c", branch, topic);
  writeFileSync(join(dir, "gh"), '#!/bin/sh\n[ "$1 $2" = "pr view" ] || exit 1\necho "$META"\n', { mode: 0o755 });
  const run = (args, env = {}) => spawnSync("bash", args, { cwd: repo, encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ORIDER_GATE_NO_CACHE: "",
      // 봇 게이트의 통합 모드 환경이 안쪽 스크립트에 새지 않게 지운다.
      ORIDER_GATE_TREE_SHA: undefined, ORIDER_GATE_BASE_SHA: undefined, ORIDER_GATE_PYTHON: undefined,
      ORIDER_GATE_RECEIPT: undefined, ORIDER_GATE_FINAL_SHA: undefined, ORIDER_GATE_SOCKET: undefined,
      MERGE_PR_EXPECTED_HEAD_SHA: undefined, ...env } });
  const check = (head, rc = 0) => run(["scripts/merge-pr.sh", "1", "--no-merge"], {
    CHECK_RC: String(rc), MERGE_PR_EXPECTED_HEAD_SHA: head,
    META: JSON.stringify({ state: "OPEN", isDraft: false, headRefName: branch, headRefOid: head,
      baseRefName: "dev", mergeStateStatus: "CLEAN", mergeable: "MERGEABLE" }),
  });
  const ok = check(topic);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /동일한 트리로 제품 검사 생략/);
  assert.notEqual(check(topic, 1).status, 0);
  git("commit", "--allow-empty", "-qm", "same files but wrong parents");
  assert.notEqual(check(git("rev-parse", "HEAD")).status, 0);
  const merged = git("commit-tree", tree, "-p", dev, "-p", topic, "-m", "merge ancestry");
  git("switch", "-q", "--detach", merged);
  const post = ["scripts/post-merge-check.sh", dev, merged];
  assert.equal(run(post).status, 0);
  assert.equal(run(post, { ORIDER_GATE_NO_CACHE: "1" }).status, 2);
});
