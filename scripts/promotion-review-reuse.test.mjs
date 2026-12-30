import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Reporter from "./gate-vitest-reporter.mjs";
import { createPromotionReviewReuse } from "./promotion-review-reuse.mjs";

test("reuse only the contiguous independently reviewed tree transitions", t => {
  const cwd = mkdtempSync(join(tmpdir(), "orider-review-reuse-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const save = (path, value) => writeFileSync(join(cwd, path), value);
  const commit = message => {
    git("add", "-A");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  git("config", "user.name", "Test");
  git("config", "user.email", "review@example.invalid");
  mkdirSync(join(cwd, "docs"));
  mkdirSync(join(cwd, "scripts"));
  save("docs/product-invariants.md", "Policy A");
  save("scripts/merge-pr.sh", "review gate v1");
  const base = commit("base");
  save("activity", "reviewed");
  const feature = commit("feature head");
  git("commit", "--amend", "--quiet", "-m", "squash result");
  const squash = git("rev-parse", "HEAD");
  assert.notEqual(feature, squash);
  save("integration", "follow up");
  const head = commit("integration");
  const reuse = createPromotionReviewReuse(cwd);
  const options = { base, scope: "blockers-only" };
  const record = { ...options, from: base, head: feature };

  assert.equal(reuse.record({ ...record, provider: "self" }), false);
  assert.equal(reuse.record({ ...record, from: feature, provider: "codex" }), false);
  assert.equal(reuse.plan({ ...options, head }), null);
  assert.equal(reuse.record({ ...record, provider: "codex" }), true);
  assert.equal(reuse.plan({ ...options, head }), squash);
  assert.equal(reuse.plan({ ...options, head: squash }), null);
  assert.equal(reuse.plan({ ...options, head, scope: "all-findings" }), null);

  save("contract", "final change");
  const next = commit("next");
  assert.equal(reuse.plan({ ...options, head: next }), squash);
  assert.equal(reuse.record({ base: squash, from: squash, head, scope: options.scope, provider: "claude" }), true);
  assert.equal(reuse.plan({ ...options, head: next }), head);

  git("checkout", "--quiet", "--detach", base);
  save("activity", "changed during squash");
  const changed = commit("different merge tree");
  save("integration", "follow up");
  const changedHead = commit("different promotion");
  assert.notEqual(changed, squash);
  assert.equal(reuse.plan({ ...options, head: changedHead }), null);

  git("checkout", "--quiet", "--detach", base);
  save("docs/product-invariants.md", "Policy B");
  const newPolicy = commit("changed policy");
  assert.equal(reuse.plan({ ...options, base: newPolicy, head }), null);
  git("checkout", "--quiet", "--detach", head);
  save("scripts/merge-pr.sh", "review gate v2");
  assert.equal(reuse.plan({ ...options, head }), null);
});

test("promotion review input over the review limit exits 3", t => {
  const cwd = mkdtempSync(join(tmpdir(), "orider-review-input-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const commit = () => {
    git("add", "-A");
    git("-c", "user.name=Test", "-c", "user.email=review@example.invalid", "commit", "--quiet", "-m", "c");
    return git("rev-parse", "HEAD");
  };
  git("init", "--quiet");
  writeFileSync(join(cwd, "metadata"), "m");
  const from = commit();
  for (let i = 0; i < 100; i++) writeFileSync(join(cwd, `${i}.md`), "line\n".repeat(2_000));
  const head = commit();
  const script = fileURLToPath(new URL("./promotion-review-input.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, from, head, "metadata", "out.json", "145000"], {
    cwd, encoding: "utf8", env: { ...process.env, REVIEW_PROMPT_TEXT: "p" },
  });
  assert.equal(result.status, 3, result.stderr);
  assert.match(result.stderr, /Too many promotion review/);
});

test("only a promotion may skip review when input is over the limit", () => {
  const gate = fileURLToPath(new URL("./merge-pr.sh", import.meta.url));
  const block = readFileSync(gate, "utf8").match(/^ *review_input_rc=0\n *if \[\[ "\$BASE" == main \]\]; then\n([\s\S]*?)\n {2}else\n/m)?.[1];
  assert.ok(block, "분할기 판정 블록을 찾지 못했습니다");
  const run = (promotion, code, policy = 0) => spawnSync("bash", ["-c", `
    set -euo pipefail
    node() { return ${code}; }
    die() { echo "$*" >&2; exit 1; }
    REVIEW_PROMPT= REVIEW_FROM_REV= HEAD_OID= REVIEW_METADATA= REVIEW_INPUT= REVIEW_MAX_INPUT_BYTES=
    slot_python=policy
    PR_NUM=12 HEAD_OID=abc
    policy() { [[ "$*" == "-I -m orider_gate.review overflow FE 12 abc" ]] || exit 5; return ${policy}; }
    PROMOTION=${promotion}
    review_input_rc=0
    ${block}
    echo "rc=$review_input_rc"
  `], { encoding: "utf8" });

  assert.equal(run(1, 3, 1).status, 1);
  const skipped = run(1, 3);
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.stdout, "rc=3\n");
  for (const [promotion, code] of [[0, 3], [1, 1]]) {
    const failed = run(promotion, code);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /승격 리뷰 입력 분할 실패/);
  }
});

test("only a real unaccepted promotion BLOCK writes the bot event and still fails", () => {
  const gate = readFileSync(fileURLToPath(new URL("./merge-pr.sh", import.meta.url)), "utf8");
  const block = gate.match(/^  if \[\[ "\$verdict" == "BLOCK" \]\]; then\n([\s\S]*?)\n  elif /m)?.[1];
  assert.ok(block);
  for (const [promotion, merge, issue, event, recorded] of [
    [1, 1, "", "event", true], [0, 1, "", "event", false], [1, 0, "", "event", false],
    [1, 1, "123", "event", false], [1, 1, "", "", false],
  ]) {
    const result = spawnSync("bash", ["-c", `
      set -euo pipefail
      slot_python=policy PR_NUM=12 HEAD_OID=abc REVIEW_OUT=report provider=codex REVIEW_EVIDENCE_DIR=logs
      policy() { echo "$*"; }
      die() { exit 1; }
      warn() { :; }
      PROMOTION=${promotion} DO_MERGE=${merge} BLOCKER_ISSUES=${issue} ORIDER_PROMOTION_REVIEW_EVENT=${event}
      ${block}
    `], { encoding: "utf8" });
    assert.equal(result.status, issue ? 0 : 1, result.stderr);
    assert.equal(result.stdout, recorded ? "-I -m orider_gate.review blocked FE 12 abc report\n" : "");
  }
});

function failure(name, message = "expected true") {
  return { id: "1", fullName: "private title", result: () => ({ errors: [{ name, message }] }), diagnostic: () => null };
}

test("only isolated assertion failures are eligible for promotion", () => {
  const assertion = failure("AssertionError");
  const timeout = failure("Error", 'Test timed out in 10ms.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout".');
  const module = { moduleId: join(process.cwd(), "src/a.test.ts"), project: { name: "web" }, errors: () => [] };
  function run(tests, errors = [], suites = []) {
    const reporter = new Reporter();
    let output;
    reporter.write = value => { output = value; };
    reporter.onTestRunEnd([{ ...module, children: { allSuites: () => suites, allTests: () => tests } }], errors, "failed");
    return output;
  }
  assert.match(run([assertion]).assertions[0], /^src\/a\.test\.ts:[a-f0-9]{16}$/u);
  assert.equal(run([assertion, timeout]), undefined);
  assert.equal(run([assertion, failure("TypeError")]), undefined);
  assert.equal(run([assertion], ["unhandled"]), undefined);
  assert.equal(run([assertion], [], [{ errors: () => ["setup"] }]), undefined);
  assert.equal(run([timeout]).length, 1);
});

test("supervised full Vitest reports failure without recording a pass", t => {
  const dir = mkdtempSync(join(tmpdir(), "vitest-promotion-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = readFileSync(new URL("./merge-pr.sh", import.meta.url), "utf8");
  // macOS accepts bare -t prefixes, but GNU mktemp requires a template.
  writeFileSync(join(dir, "mktemp"), `#!/bin/bash
if [[ "$1" == -t && "$2" != *XXX* ]]; then
  echo "mktemp: too few X's in template '$2'" >&2
  exit 1
fi
command -p mktemp "$@"
`, { mode: 0o755 });
  writeFileSync(join(dir, "npm"), `#!/bin/sh
echo '{"assertions":["src/a.test.ts:1234"]}' > "$ORIDER_GATE_VITEST_RESULT"
exit 1
`, { mode: 0o755 });
  const report = join(dir, "report.py");
  writeFileSync(report, `import json,os,sys
assert sys.argv[1] == 'vitest'
assert json.load(open(sys.argv[2])) == {'assertions':['src/a.test.ts:1234']}
print(os.environ['ISSUE'])
`);
  const run = (issue, supervised) => spawnSync("bash", ["-c", `
set -eu
die() { exit 12; }
PREBUILD=0 GATE_TIER=full PROMOTION=1 HEADREF=promote/snapshot-test DO_MERGE=1
${script.slice(script.indexOf("run_step() {"), script.indexOf("json_field() {"))}
run_step "full Vitest" "FAIL" run_gate_vitest test:vitest
[[ \${#GATE_STEPS[@]} == 0 && \${GATE_NOTES[0]} == *'#42' ]]
`], { env: { ...process.env, TMPDIR: dir, PATH: dir + ":" + process.env.PATH,
    ORIDER_PROMOTION_REPORT: report, ORIDER_PROMOTION_SUPERVISED: supervised, ISSUE: issue }, encoding: "utf8" });
  const accepted = run("42", "1");
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(run("invalid", "1").status, 12);
  assert.equal(run("42", "0").status, 12);
});
