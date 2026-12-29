import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const bash = "/bin/bash";
const script = fileURLToPath(new URL("./merge-pr.sh", import.meta.url));
const execFileAsync = promisify(execFile);
const pinned = { MERGE_PR_EXPECTED_HEAD_SHA: "pinned-head" };
const check = "--check-args";
const accept = "--accept-review-blockers";

function makeFixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "merge-pr-check-args-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const emptyPath = join(cwd, "empty-bin");
  const stubPath = join(cwd, "stub-bin");
  const home = join(cwd, "home");
  const temp = join(cwd, "tmp");
  const calls = join(cwd, "command-calls");
  for (const path of [emptyPath, stubPath, home, temp]) mkdirSync(path);
  writeFileSync(calls, "");
  writeFileSync(join(temp, "existing-result"), "기존 게이트 결과\n");

  for (const command of ["git", "gh", "realpath", "flock", "mkdir", "mktemp", "node", "npm", "rm"]) {
    const outcome = command === "realpath" ? 'printf "%s/%s\\n" "$PWD" "$1"\n' : "exit 87\n";
    writeFileSync(
      join(stubPath, command),
      '#!/bin/bash\nprintf "%s %s\\n" "${0##*/}" "$*" >> "$COMMAND_CALLS"\n' + outcome,
      { mode: 0o755 },
    );
  }

  const options = (path, env = {}) => ({
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: { PATH: path, HOME: home, TMPDIR: temp, COMMAND_CALLS: calls, ...env },
  });
  const run = (args, path, env) => {
    const result = spawnSync(bash, [script, ...args], options(path, env));
    assert.ifError(result.error);
    return result;
  };
  const snapshot = () => readdirSync(cwd, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return [path, entry.isDirectory() ? null : readFileSync(path)];
    })
    .sort(([left], [right]) => left.localeCompare(right));

  return { calls, emptyPath, stubPath, options, run, snapshot };
}

function assertSilent({ stdout, stderr }) {
  assert.equal(stdout, "");
  assert.equal(stderr, "");
}

function assertArgumentError(result, reason) {
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, reason);
  assert.match(result.stderr, /^사용법: scripts\/merge-pr\.sh/m);
}

const validCases = [
  [[check, "123"]],
  [[check, "123", "--no-merge", "--keep-worktree"]],
  [[check, "123", "--keep-worktree", "--no-review"]],
  [[check, "123", "--no-merge", "--keep-worktree", "--no-review"]],
  [["--no-merge", "123", check]],
  [[check, "123", accept, "456", "--keep-worktree"], pinned],
  [[check, "123", accept, "456", "--keep-worktree", "--no-merge"], pinned],
  [[check, "123", "--self-review-file", "relative.json"]],
  [["--self-review-file", "relative.json", "123", check]],
  [[check, "123", "--review-since", "HEAD~1"]],
  [[check, "123", "--test-file", "one.test.ts", "--test-file", "two.test.ts"]],
  [[check, "123", "--no-merge", "--keep-worktree", "--prebuild"]],
];

const invalidCases = [
  [[check], /PR 번호가 필요/],
  ...["0", "01", "123abc"].map((number) => [[check, number], /잘못된 PR 번호/]),
  [[check, "-1"], /알 수 없는 인자/],
  [[check, "123", "456"], /PR 번호는 하나만/],
  [["--unknown", "123", check], /알 수 없는 인자/],
  [[check, "123", "--no-merge=true"], /알 수 없는 인자/],
  ...[[], ["0"], ["abc"], ["456,789"], ["456", accept, "789"]].map((values) => [
    [check, "123", accept, ...values], /후속 이슈 번호 하나/, pinned,
  ]),
  [[check, "123", accept, "456"], /MERGE_PR_EXPECTED_HEAD_SHA/],
  [[check, "123", accept, "456"], /MERGE_PR_EXPECTED_HEAD_SHA/, { MERGE_PR_EXPECTED_HEAD_SHA: "" }],
  [[check, "123", accept, "456", "--no-review"], /AI 리뷰 실행이 필요/, pinned],
  [[check, "123", "--no-review", accept, "456"], /AI 리뷰 실행이 필요/, pinned],
  ...["--test-file", "--self-review-file", "--review-since"].flatMap((option) =>
    [[], [""], ["--no-merge"]].map((values) => [[check, "123", option, ...values], /값이 필요|경로가 필요/])),
  [["123", "--self-review-file", check], /경로가 필요/],
  [["123", "--review-since", check], /REF 값이 필요/],
  [[check, "123", "--prebuild"], /--no-merge 와 함께/],
  [[check, "123", "--no-merge", "--prebuild", accept, "456"], /--no-merge 와 함께/, pinned],
];

for (const pathKind of ["emptyPath", "stubPath"]) {
  test(`validates arguments without side effects (${pathKind})`, (t) => {
    const fixture = makeFixture(t);
    const before = fixture.snapshot();

    for (const [args, env] of validCases) {
      const result = fixture.run(args, fixture[pathKind], env);
      assert.equal(result.status, 0, `${JSON.stringify(args)}: ${result.stderr}`);
      assertSilent(result);
      assert.deepEqual(fixture.snapshot(), before, JSON.stringify(args));
    }

    for (const [args, reason, env] of invalidCases) {
      assertArgumentError(fixture.run(args, fixture[pathKind], env), reason);
      assert.deepEqual(fixture.snapshot(), before, JSON.stringify(args));
    }
  });
}

test("a corrected invocation can validate concurrently without shared state", async (t) => {
  const fixture = makeFixture(t);
  const before = fixture.snapshot();
  const args = [check, "123", accept, "456"];
  assertArgumentError(fixture.run(args, fixture.stubPath), /MERGE_PR_EXPECTED_HEAD_SHA/);

  const options = fixture.options(fixture.stubPath, pinned);
  const results = await Promise.all([
    execFileAsync(bash, [script, ...args], options),
    execFileAsync(bash, [script, ...args], options),
  ]);
  for (const result of results) assertSilent(result);
  assert.deepEqual(fixture.snapshot(), before);
});

test("regular invocations reach repository setup with existing argument behavior", (t) => {
  const fixture = makeFixture(t);
  for (const [args, precedingCalls] of [
    [["123", "--no-merge"], ""],
    [["--no-merge"], ""],
    [["123", accept, "456,789"], ""],
    [["123", "--self-review-file", "relative.json"], "realpath relative.json\n"],
  ]) {
    writeFileSync(fixture.calls, "");
    const result = fixture.run(args, fixture.stubPath);
    assert.equal(result.status, 87, result.stderr);
    assert.equal(readFileSync(fixture.calls, "utf8"), precedingCalls + "git rev-parse --show-toplevel\n");
  }
});

test("pre-check runs only ESLint and typecheck; tests move to the merge round", () => {
  const source = readFileSync(new URL("./merge-pr.sh", import.meta.url), "utf8");
  const pattern = new RegExp(source.match(/^PREBUILD_STEPS='(.+)'$/m)?.[1] ?? "^$");
  for (const step of ["ESLint budget", "TypeScript typecheck"]) assert.ok(pattern.test(step), step);
  for (const step of ["embedded Firebase isolation", "targeted Vitest", "test:contracts", "full Vitest", "build", "e2e"]) {
    assert.ok(!pattern.test(step), step);
  }
});

test("--check-approval exits 0 or 3 only when every lookup succeeded", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "merge-pr-check-approval-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, "git"), `#!/bin/bash
case "$1 $2" in
  "rev-parse --show-toplevel") echo "$PWD" ;;
  "rev-parse --abbrev-ref") echo topic ;;
  "diff --name-only") echo "$CHANGED" ;;
  *) exit 87 ;;
esac
`, { mode: 0o755 });
  // 실패한 gh api 는 오류 본문을 stdout 에도 낸다.
  writeFileSync(join(cwd, "gh"), `#!/bin/bash
reply() {
  [[ "$1" == 404 || "$1" == 502 ]] || { echo "$1"; return 0; }
  echo '{"message":"error"}'
  echo "gh: error (HTTP $1)" >&2
  exit 1
}
case "$*" in
  *baseRefOid*) echo "B H" ;;
  *"--json author"*) echo author ;;
  *collaborators/author/*) reply "$AUTHOR" ;;
  *collaborators/reviewer/*) reply "$APPROVER" ;;
  *"--paginate"*) reply "$REVIEWS" ;;
  *) exit 87 ;;
esac
`, { mode: 0o755 });
  const run = (env) => spawnSync(bash, [script, "--check-approval", "123"], {
    cwd,
    encoding: "utf8",
    timeout: 120_000,
    env: {
      PATH: `${cwd}:/usr/bin:/bin`, CHANGED: "docs/product-invariants.md",
      AUTHOR: "write", APPROVER: "admin", REVIEWS: "", ...env,
    },
  });
  const approved = "reviewer\tAPPROVED\tH";

  for (const [name, env, status] of [
    ["no principle change", { CHANGED: "src/app.ts" }, 0],
    ["admin author", { AUTHOR: "admin" }, 0],
    ["admin approval on head", { REVIEWS: approved }, 0],
    ["no approval", {}, 3],
    ["approval on old head", { REVIEWS: "reviewer\tAPPROVED\tOLD" }, 3],
    ["author is not a collaborator", { AUTHOR: "404" }, 3],
    ["approver is not a collaborator", { REVIEWS: approved, APPROVER: "404" }, 3],
    ["inherited INVARIANTS_CHANGED", { CHANGED: "src/app.ts", INVARIANTS_CHANGED: "x" }, 0],
  ]) {
    const result = run(env);
    assert.equal(result.status, status, `${name}: ${result.stderr}`);
  }

  for (const [name, env] of [
    ["reviews lookup", { REVIEWS: "502" }],
    ["author permission lookup", { AUTHOR: "502" }],
    ["approver permission lookup", { REVIEWS: approved, APPROVER: "502" }],
  ]) {
    const result = run(env);
    assert.equal(result.status, 1, `${name}: ${result.stderr}`);
  }
});
