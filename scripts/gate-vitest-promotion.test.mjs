import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Reporter from "./gate-vitest-reporter.mjs";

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
