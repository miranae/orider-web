import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { load } from "js-yaml";
import { fullCiProof, previousSuite } from "./merge-check-policy.mjs";
import { isJsxDeletionOnly, validateScope } from "./feature-test-scope.mjs";

const script = readFileSync("scripts/merge-pr.sh", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const packageScripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;

test("feature gate forwards changed flags only to Vitest while the full test chain stays complete", () => {
  assert.equal(packageScripts["test:vitest"], "NODE_OPTIONS=--no-experimental-webstorage vitest run");
  assert.equal(packageScripts.test, "npm run test:vitest && npm run test:contracts");
  assert.equal(packageScripts["test:contracts"], ["test:production-hosting-evidence", "test:merge-gate-ci-reuse",
    "test:social-callable-contract", "test:runtime-config-writer", "test:canonical-deploy-env", "test:deploy-config",
    "test:dco", "test:merge-pr-review-range", "test:merge-pr-check-args", "test:promotion-review-reuse", "test:promotion-snapshot", "test:script-tests-wired", "test:quality-alert-count",
    "check:canonical-contract", "test:test-script-forwarding", "test:merge-check-policy", "test:merge-review", "test:merge-gate-report", "check:product-invariants", "test:product-invariants", "test:linear-backport", "test:production-monitor", "test:review-context", "test:eslint-embedded-firebase", "test:bundled-stage", "test:bundled-production", "test:bundled-promotion", "test:world-observer-vendor"].map(name => `npm run ${name}`).join(" && "));
  const targeted = [...script.matchAll(/run_step "targeted Vitest"[^\n]*\\\n\s*([^\n]+)/gu)].map(match => match[1]).find(command => command.includes("--changed"));
  assert.ok(targeted, "the feature gate must have a targeted test command");
  assert.match(targeted, /^run_gate_vitest test:vitest --changed "\$BASE_OID" --passWithNoTests$/u);
  assert.match(script, /run_step "full Vitest"[^\n]* run_gate_vitest test:vitest\n\s*run_step "test:contracts"[^\n]* npm run test:contracts\n/u);
  const dir = mkdtempSync(join(tmpdir(), "merge-gate-vitest-"));
  try {
    const bin = join(dir, "node_modules", ".bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { "test:vitest": packageScripts["test:vitest"] } }));
    const vitest = join(bin, "vitest");
    writeFileSync(vitest, `#!/usr/bin/env node\nconsole.log('FORWARDED=' + JSON.stringify({ args: process.argv.slice(2), nodeOptions: process.env.NODE_OPTIONS }));\n`);
    chmodSync(vitest, 0o755);
    const output = execFileSync("bash", ["-c", `set -e\nBASE_OID=0123456789012345678901234567890123456789\nrun_step() { shift 2; "$@"; }\nrun_gate_vitest() { local script="$1"; shift; npm run "$script" -- "$@"; }\nrun_step "targeted Vitest" "output" ${targeted}`], { cwd: dir, encoding: "utf8" });
    const forwarded = JSON.parse(output.match(/^FORWARDED=(.+)$/mu)?.[1] ?? "null");
    assert.deepEqual(forwarded, { args: ["run", "--changed", "0123456789012345678901234567890123456789", "--passWithNoTests"], nodeOptions: "--no-experimental-webstorage" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// 로컬 풀 게이트가 도는 항목을 CI 가 전부 돌지 않으면, 생략은 검증 구멍이 된다.
test("every command the local full gate skips is covered by the CI check job", () => {
  const localCommands = [...script.matchAll(/npm run ([a-z:-]+)/gu)].map((m) => m[1]);
  const gated = ["lint:budget", "quality:budget", "build"].filter((name) => localCommands.includes(name));
  assert.deepEqual(gated, ["lint:budget", "quality:budget", "build"],
    "the local gate must still be the thing we are reasoning about");
  for (const command of [...gated, ]) {
    assert.ok(ci.includes(`npm run ${command}`), `CI must also run ${command}`);
  }
  assert.ok(/^\s+- run: npm test$/mu.test(ci), "CI must run the full unit suite");
});

test("CI pins the checkout, runs gate contracts and only skips product jobs for a declared scope", () => {
  const workflow = load(ci);
  assert.deepEqual(workflow.on.pull_request.branches, ["main"]);
  const steps = workflow.jobs.check.steps;
  const checkout = steps.find(step => step.uses?.startsWith("actions/checkout@"));
  assert.deepEqual(checkout.with, { "fetch-depth": 0 });
  const verify = steps.find(step => step.name?.startsWith("Verify snapshot "));
  assert.ok(verify.run.includes('test "$(git show -s --format=%P HEAD)" = "$BASE_SHA $HEAD_SHA"'));
  assert.ok(verify.run.includes('test "$(git rev-parse "HEAD^{tree}")" = "$(git rev-parse "$HEAD_SHA^{tree}")"'));
  const changes = steps.find(step => step.id === "changes");
  assert.ok(changes.run.includes("git diff --name-only --no-renames"));
  assert.ok(changes.run.includes('gate_scope "$(cat /tmp/changed-files)" full "$GITHUB_HEAD_REF"'));
  const suite = steps.find(step => step.run === "npm test");
  assert.equal(suite.if, "steps.changes.outputs.docs_only != 'true' && steps.changes.outputs.gate_only != 'true' && steps.reuse.outputs.hit != 'true'");
  assert.equal(suite["continue-on-error"], undefined);
  const reuse = steps.find(step => step.id === "reuse");
  assert.equal(reuse.name, "Check test inputs ${{ steps.runtime.outputs.key }}");
  assert.ok(reuse.if.includes("github.event.pull_request.head.repo.id == github.event.repository.id"));
  assert.equal(workflow.permissions.actions, "read");
  const gate = steps.find(step => step.name === "Gate contracts");
  assert.equal(gate.if, "steps.changes.outputs.gate_only == 'true'");
  assert.match(gate.run, /^run_gate_contracts$/mu);
  for (const command of ["npm run lint:budget", "npm run quality:budget", "npm run check:i18n",
    "npm run check:deploy-config", "npm run build"]) {
    const step = steps.find(step => step.run === command);
    assert.equal(step.if, "steps.changes.outputs.docs_only != 'true' && steps.changes.outputs.gate_only != 'true'");
    assert.equal(step["continue-on-error"], undefined);
  }
});

function ciFixture() {
  const head = "a".repeat(40), base = "b".repeat(40);
  const run = { id: 17, run_attempt: 2, path: ".github/workflows/ci.yml", event: "pull_request",
    repository: { id: 3 }, head_repository: { id: 3 }, head_branch: "dev", head_sha: head, status: "completed", conclusion: "success" };
  const steps = [`Verify snapshot 31 ${base} ${head}`, "Run npm ci", "Run npm run lint:budget", "Run npm run quality:budget",
    "Run npm run check:i18n", "Run npm run check:deploy-config", "Run npm test", "Build (placeholder env — 시크릿 없음, 포크 안전)"]
    .map(name => ({ name, status: "completed", conclusion: "success" }));
  const job = { name: "check", run_id: run.id, run_attempt: 2, head_sha: head, status: "completed", conclusion: "success", steps };
  const calls = [];
  const previous = { ...job, run_attempt: 1, conclusion: "failure", steps: [] };
  const query = endpoint => {
    calls.push(endpoint);
    if (endpoint.includes("/attempts/1/jobs?")) return { jobs: [previous] };
    return endpoint.includes("/jobs?") ? { jobs: [job] } : { workflow_runs: [run] };
  };
  const prove = (pause = () => {}) => fullCiProof("31", head, base, "dev", { query, pause });
  return { run, job, prove, calls, head, previous };
}

test("only the same workflow, snapshot, attempt and complete product steps permit reuse", async () => {
  const f = ciFixture();
  assert.equal(await f.prove(), "success");
  assert.ok(f.calls[0].includes(`/workflows/ci.yml/runs?head_sha=${f.head}`));
  assert.ok(f.calls[1].includes("/runs/17/attempts/2/jobs"));
  assert.ok(ci.includes("Verify snapshot ${{ github.event.number }} ${{ github.event.pull_request.base.sha }} ${{ github.event.pull_request.head.sha }}"));
  assert.ok(ci.includes("git show -s --format=%P HEAD"));
  assert.match(script, /git diff --quiet "\$BASE_OID" "\$HEAD_OID" -- \.github\/workflows\/ci\.yml/u);
  assert.match(script, /failure\)\s*die/u);
  for (const patch of [{ head_sha: "old" }, { head_branch: "other" }, { event: "push" },
    { head_repository: { id: 4 } }, { path: ".github/workflows/other.yml" }, { run_attempt: 3 }]) {
    const x = ciFixture();
    Object.assign(x.run, patch);
    assert.equal(await x.prove(), "local");
  }
  for (const step of f.job.steps) {
    step.conclusion = "skipped";
    assert.equal(await f.prove(), "local");
    step.conclusion = "success";
  }
  f.job.steps[0].name = f.job.steps[0].name.replace("b".repeat(40), "c".repeat(40));
  assert.equal(await f.prove(), "local");
});

test("CI reruns reuse only the preceding attempt's complete test suite on identical inputs", async () => {
  const key = "c".repeat(64);
  const f = ciFixture();
  const step = name => ({ name, status: "completed", conclusion: "success" });
  const suite = f.job.steps.find(s => s.name === "Run npm test");
  const inputs = step(`Check test inputs ${key}`);
  f.job.steps.splice(f.job.steps.indexOf(suite), 0, inputs);
  f.previous.steps = structuredClone(f.job.steps);
  f.previous.steps.at(-1).conclusion = "failure";
  suite.conclusion = "skipped";
  assert.equal(await f.prove(), "success");
  assert.match(f.calls.at(-1), /runs\/17\/attempts\/1\/jobs/u);
  inputs.conclusion = "skipped";
  assert.equal(await f.prove(), "local");
  inputs.conclusion = "success";
  suite.conclusion = "failure";
  assert.equal(await f.prove(), "local");
  suite.conclusion = "skipped";
  const original = structuredClone(f.previous);
  for (const patch of [{ run_id: 18 }, { run_attempt: 2 }, { head_sha: "other" }, { name: "other" },
    { status: "in_progress" }, { conclusion: "success" }, { steps: [] }]) {
    Object.assign(f.previous, original, patch);
    assert.equal(await f.prove(), "local");
  }
  Object.assign(f.previous, original);
  for (const prior of f.previous.steps.filter(s => /^(Verify snapshot |Run npm ci|Run npm test|Check test inputs )/u.test(s.name))) {
    prior.conclusion = "skipped";
    assert.equal(await f.prove(), "local");
    prior.conclusion = "success";
    const name = prior.name;
    prior.name += "changed";
    assert.equal(await f.prove(), "local");
    prior.name = name;
  }
  assert.equal(previousSuite(17, 2, "31", "b".repeat(40), f.head, key, () => { throw Error("offline"); }), false);
  for (const [attempt, input] of [[1, key], [2, ""], [2, "bad"]]) {
    let calls = 0;
    assert.equal(previousSuite(17, attempt, "31", "b".repeat(40), f.head, input, () => { calls++; }), false);
    assert.equal(calls, 0);
  }
});

test("pending CI is awaited with a limit, failed CI blocks and missing proof falls back", async () => {
  const f = ciFixture();
  f.run.status = "queued";
  assert.equal(await f.prove(), "local");
  assert.ok(f.calls.length > 1 && f.calls.length <= 31);
  assert.equal(await f.prove(() => { f.run.status = "completed"; }), "success");
  f.run.conclusion = "failure";
  assert.equal(await f.prove(), "failure");
  for (const query of [() => ({ workflow_runs: [] }), () => { throw Error("offline"); }]) {
    assert.equal(await fullCiProof("31", f.head, "b".repeat(40), "dev", { query }), "local");
  }
});

test("a failed evidence lookup is reported on stderr, absent evidence is not", t => {
  const errors = t.mock.method(console, "error", () => {});
  const lookup = query => previousSuite(17, 2, "31", "b".repeat(40), "a".repeat(40), "c".repeat(64), query);
  assert.equal(lookup(() => ({ jobs: [] })), false);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(lookup(() => { throw Object.assign(new Error("secret body"), { status: 1 }); }), false);
  assert.equal(errors.mock.callCount(), 1);
  const [line] = errors.mock.calls[0].arguments;
  assert.match(line, /run=17 attempt=1 종료 코드 1/u);
  assert.doesNotMatch(line, /secret body/u);
});

// feature→dev 경량 게이트는 CI 를 기다리지 않으므로 재사용 대상이 아니다.
test("the skip never applies to the feature gate or to --no-wait runs", () => {
  const decision = script.slice(script.indexOf("SKIP_REDUNDANT_LOCAL_GATE=0"),
    script.indexOf('if [[ "$SKIP_REDUNDANT_LOCAL_GATE"'));
  assert.match(decision, /GATE_TIER" == "full"/u);
  assert.match(decision, /WAIT_CHECKS" == 1/u);
});

test("the script still parses", () => {
  execFileSync("bash", ["-n", "scripts/merge-pr.sh"]);
});

// JSX 삭제 전용 테스트 선택 회귀: 기존 계약 suite에 포함해 npm test 연결을 유지한다.
const before = `import { run } from './service'; export function Button({ ready }) {
 const handler = () => run('safe');
 return <div><button onClick={() => run('strava')}>Strava</button><span>{ready && 'Ready'}</span></div>;
}`;
const after = before.replace("<button onClick={() => run('strava')}>Strava</button>", "");

test("기존 JSX 자식 element 삭제만 허용한다", () => {
  assert.equal(isJsxDeletionOnly(before, after), true);
  assert.equal(isJsxDeletionOnly(after, before), false);
  assert.equal(isJsxDeletionOnly(before, before), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("'safe'", "'danger'")), false);
  assert.equal(isJsxDeletionOnly(before, before.replace("'strava'", "'other'")), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("./service", "./other")), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("{ ready }", "{ ready, extra }")), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("ready &&", "!ready &&")), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("<span>", "<span onClick={handler}>")), false);
  assert.equal(isJsxDeletionOnly(before, "broken ("), false);
  assert.equal(isJsxDeletionOnly(`/** @jsxImportSource react */\n${before}`, `/** @jsxImportSource other */\n${after}`), false);
  assert.equal(isJsxDeletionOnly(before, `/** @jsxRuntime classic */\n${after}`), false);
  assert.equal(isJsxDeletionOnly(before.replace("ready &&", "!ready &&"), after.replace("ready &&", "~ready &&")), false);
  assert.equal(isJsxDeletionOnly(before, after.replace("const handler", "let handler")), false);
  assert.equal(isJsxDeletionOnly(before.replace("Ready", "Ready  now"), after.replace("Ready", "Ready now")), false);
});

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "feature-test-scope-"));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  const write = (file, text) => { mkdirSync(dirname(join(cwd, file)), { recursive: true }); writeFileSync(join(cwd, file), text); };
  git("init", "-q"); git("config", "user.email", "test@example.com"); git("config", "user.name", "Test");
  write("tsconfig.json", JSON.stringify({ compilerOptions: { jsx: "react-jsx", moduleResolution: "bundler", baseUrl: ".", paths: { "@/*": ["src/*"] } } }));
  write("src/components/Button.tsx", before);
  write("src/components/Button.test.tsx", "test('button', () => {});");
  write("src/contexts/Auth.tsx", "import { Button } from '@/components/Button'; export const Auth = () => <Button />;");
  write("src/contexts/Auth.test.tsx", "test('auth', () => {});");
  write("src/components/Card.tsx", "export { Button } from './Button';");
  write("src/components/Card.test.tsx", "test('card', () => {});");
  write("src/pages/Unrelated.tsx", "import { Auth } from '../contexts/Auth'; export const Page = () => <Auth />;");
  git("add", "."); git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  write("src/components/Button.tsx", after);
  git("add", "."); git("commit", "-qm", "hide button");
  const tests = ["src/components/Button.test.tsx", "src/components/Card.test.tsx", "src/contexts/Auth.test.tsx"];
  const validate = (overrides = {}) => validateScope({ cwd, base, head: "HEAD", tier: "feature", tests, ...overrides });
  const commit = () => { git("add", "."); git("commit", "-qm", "change"); };
  return { cwd, write, git, base, tests, validate, commit, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test("변경 컴포넌트와 직접 소비자 테스트만 필수, context 경유 무관 테스트는 제외", () => {
  const f = fixture();
  try {
    const result = f.validate();
    assert.deepEqual(result.tests, [...f.tests].sort());
    assert.equal(result.base, f.base);
    assert.equal(result.head, f.git("rev-parse", "HEAD"));
    assert.throws(() => f.validate({ tests: f.tests.slice(0, 1) }), /필수 테스트 누락/);
    assert.throws(() => f.validate({ tests: [...f.tests, "../outside.test.tsx"] }), /유효하지 않은/);
    assert.throws(() => f.validate({ tier: "full" }), /feature→dev/);
  } finally { f.cleanup(); }
});

test("changed test도 필수, 혼재하는 hook/설정 변경은 거부", () => {
  const f = fixture();
  try {
    f.write("src/pages/Unrelated.test.tsx", "test('extra', () => {});"); f.commit();
    assert.throws(() => f.validate(), /필수 테스트 누락.*Unrelated/);
    assert.equal(f.validate({ tests: [...f.tests, "src/pages/Unrelated.test.tsx"] }).tests.length, 4);
    f.write("src/hooks/useState.ts", "export const state = 1;"); f.commit();
    assert.throws(() => f.validate(), /기존 --changed/);
  } finally { f.cleanup(); }
});

test("직접 consumer 테스트 부재/handler 변경/컴포넌트 파일삭제는 fail closed", () => {
  for (const mutation of ["missing-test", "handler", "delete"]) {
    const f = fixture();
    try {
      if (mutation === "missing-test") f.git("rm", "src/contexts/Auth.test.tsx");
      if (mutation === "handler") f.write("src/components/Button.tsx", after.replace("'safe'", "'other'"));
      if (mutation === "delete") f.git("rm", "src/components/Button.tsx");
      f.commit();
      assert.throws(() => f.validate());
    } finally { f.cleanup(); }
  }
});

const mergeScript = readFileSync(new URL("./merge-pr.sh", import.meta.url), "utf8");
test("wrapper는 정확한 PR head의 범위를 검증하며 기본/full 게이트를 유지한다", () => {
  assert.match(mergeScript, /--head "\$HEAD_OID" --tier "\$GATE_TIER"/);
  assert.match(mergeScript, /test_scope=\$TEST_SCOPE_EVIDENCE/);
  assert.match(mergeScript, /node scripts\/review-policy\.mjs "\$REVIEW_SCOPE" "\$\{TEST_SCOPE_EVIDENCE/);
  execFileSync("bash", ["-n", "scripts/merge-pr.sh"]);
});

test("명시적 파일은 Vitest에 전달하고 기존 changed 및 계약 게이트도 유지한다", () => {
  const feature = mergeScript.slice(mergeScript.indexOf('if [[ "$GATE_TIER" == "feature" ]]; then\n  [[ -d node_modules ]]'));
  assert.match(feature, /run_gate_vitest test:vitest "\$\{TEST_FILES\[@\]\}"/);
  assert.match(feature, /run_gate_vitest test:vitest --changed "\$BASE_OID" --passWithNoTests/);
  assert.match(feature, /npm run test:contracts/);
  assert.ok(feature.indexOf('"${TEST_FILES[@]}"') < feature.indexOf('--passWithNoTests'));
});


test("behind heads never trigger a local merge or push", () => {
  const guard = script.split('elif [[ "$MERGE_STATE" == "BEHIND" ]]; then')[1]?.split("\nfi")[0];
  assert.ok(guard);
  assert.doesNotMatch(guard, /git\s+(?:merge|push)\b/);
  for (const head of ["main", "dev", "fix/topic", "promote/snapshot-123"]) {
    assert.throws(() => execFileSync("bash", ["-c",
      `DO_MERGE=1; HEADREF="$TARGET_HEAD"; die() { exit 17; }; ${guard}`],
      { env: { ...process.env, TARGET_HEAD: head, PINNED_HEAD: "" } }), { status: 17 });
  }
});

test("the common promotion gate must accept the live snapshot and full CI proof before reuse", t => {
  const root = mkdtempSync(join(tmpdir(), "promotion-adapter-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const python = join(root, "python");
  writeFileSync(python, `#!/usr/bin/env bash
set -eu
if [[ "$3" == orider_gate.slot ]]; then
  [[ "$*" == "-I -m orider_gate.slot hold FE 31 $PPID" ]] || exit 1
  [[ "$REJECT" != missing ]] || exit 1
  if [[ "$REJECT" == hold ]]; then echo DENIED; else echo READY; fi
  exit 0
fi
echo "$*"
[[ "$4" != "$REJECT" ]]
`, { mode: 0o755 });
  const preflight = script.slice(script.indexOf("promotion_gate()"), script.indexOf('if [[ -n "$INTEGRATED" ]]', script.indexOf("promotion_gate()")));
  const reuse = script.slice(script.indexOf("SKIP_REDUNDANT_LOCAL_GATE=0"), script.indexOf('if [[ "$SKIP_REDUNDANT_LOCAL_GATE"'));
  const run = (branch, status, reject = "") => execFileSync("bash", ["-euc", `
die() { exit 17; }
git() { return 0; }
gh() { echo miranae/orider-web; }
node() { echo "$CI_RESULT"; }
BASE=main; PR_NUM=31; BASE_OID=base; HEAD_OID=head
GATE_TIER=full; GATE_SCOPE=product; WAIT_CHECKS=1
${preflight}
${reuse}
echo skip="$SKIP_REDUNDANT_LOCAL_GATE"
`], { encoding: "utf8", env: { ...process.env, ORIDER_PROMOTION_PYTHON: python, HEADREF: branch, CI_RESULT: status, REJECT: reject } });
  for (const branch of ["dev", "promote/snapshot-test"]) {
    const check = `-I -m orider_gate.promotion check FE 31 base head ${branch}\n`;
    const proof = `-I -m orider_gate.promotion proof FE 31 base head ${branch} full full\n`;
    assert.equal(run(branch, "success"), check + proof + "skip=1\n");
    assert.equal(run(branch, "local"), check + "skip=0\n");
    assert.throws(() => run(branch, "success", "hold"), { status: 17 });
    assert.throws(() => run(branch, "success", "missing"), { status: 17 });
    assert.throws(() => run(branch, "success", "check"), { status: 17 });
    assert.throws(() => run(branch, "success", "proof"), { status: 17 });
    assert.throws(() => run(branch, "failure"), { status: 17 });
  }
  assert.equal(run("hotfix/fix", "success", "hold"), "skip=1\n");
  assert.ok(script.lastIndexOf("promotion_gate decision") > script.indexOf("gh pr comment"));
});

test("supervised review starts before the CI barrier and proof remains mandatory", t => {
  const dir = mkdtempSync(join(tmpdir(), "promotion-ci-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ready = join(dir, "ci-31-base-head");
  mkdirSync(ready);
  const start = script.indexOf("  start_ai_review\n");
  const barrier = script.indexOf("# ORIDER_PROMOTION_INLINE_CI=1");
  const proof = script.indexOf("SKIP_REDUNDANT_LOCAL_GATE=0");
  assert.ok(start > 0 && start < barrier && barrier < proof && proof < script.indexOf('run_step "게이트 계약 시험"'));
  const run = (signal, result, expectedMain = "base") => execFileSync("bash", ["-euc", `
die() { exit 17; }
log() { :; }
promotion_gate() { echo "$*"; return "$CI_RC"; }
PR_NUM=31; HEAD_OID=head; BASE_OID=base; HEADREF=promote/snapshot-a
PROMOTION=1; WAIT_CHECKS=1; REVIEW_STARTED=1; ORIDER_PROMOTION_SUPERVISED=1
ORIDER_PROMOTION_BRANCH=$HEADREF
${script.slice(barrier, proof)}
`], { encoding: "utf8", env: { ...process.env, ORIDER_PROMOTION_INLINE_CI: signal, CI_RC: result, ORIDER_PROMOTION_MAIN: expectedMain } });
  assert.equal(run(ready, "0"), "check\n");
  assert.equal(run("", "0"), "");
  assert.throws(() => run(dir, "0"), { status: 17 });
  assert.throws(() => run(ready, "1"), { status: 17 });
  assert.throws(() => run(ready, "0", "moved"), { status: 17 });
});
