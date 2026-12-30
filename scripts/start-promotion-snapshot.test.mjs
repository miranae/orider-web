import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const script = resolve("scripts/start-promotion-snapshot.sh");

// 임시 origin 과 가짜 gh 로 스크립트를 돌려 PR 본문을 돌려준다. `history` 가 main·dev 이력을 만든다.
function promotionBody(history, rejectPin = false) {
  const root = mkdtempSync(join(tmpdir(), "promotion-snapshot-"));
  try {
    const work = join(root, "work");
    const env = {
      ...process.env, ORIDER_PROMOTION_PYTHON: join(root, "python"),
      GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
      PATH: `${root}:${process.env.PATH}`, BODY_FILE: join(root, "body"),
    };
    const git = (...args) => execFileSync("git", ["-C", work, ...args], { env, encoding: "utf8" }).trim();
    execFileSync("git", ["init", "--bare", "-q", join(root, "origin.git")], { env });
    execFileSync("git", ["init", "-q", "-b", "main", work], { env });
    git("remote", "add", "origin", join(root, "origin.git"));
    let count = 0;
    const commit = subject => {
      writeFileSync(join(work, "file"), String(count++));
      git("add", "file");
      git("commit", "-q", "-m", subject);
      return git("rev-parse", "HEAD");
    };
    history({ git, commit });
    git("push", "-q", "origin", "main", "dev");
    writeFileSync(join(root, "gh"), `#!/usr/bin/env bash
case "$1 $2" in
  "pr create") while [[ $# -gt 0 ]]; do [[ $1 == --body ]] && printf '%s' "$2" > "$BODY_FILE"; shift; done; echo https://example.invalid/pr/1 ;;
  *) echo 1 ;;
esac
`);
    chmodSync(join(root, "gh"), 0o755);
    writeFileSync(env.ORIDER_PROMOTION_PYTHON, `#!/usr/bin/env bash
set -eu
[[ "$*" == "-I -m orider_gate.promotion pin FE $(git rev-parse origin/dev) $(git rev-parse origin/main) --align-fe" ]]
echo "promote/snapshot-20261230t010000z-\${6:0:8} $6"
exit ${rejectPin ? 5 : 0}
`, { mode: 0o755 });
    const start = () => execFileSync("bash", [script], { cwd: work, env, stdio: "pipe" });
    if (rejectPin) {
      assert.throws(start, { status: 5 });
      assert.throws(() => readFileSync(env.BODY_FILE), { code: "ENOENT" });
      return;
    }
    start();
    return readFileSync(env.BODY_FILE, "utf8");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("lists only the changes made after the previously promoted dev commit", () => {
  const body = promotionBody(({ git, commit }) => {
    commit("chore: root");
    git("switch", "-q", "-c", "dev");
    const promoted = commit("feat: already promoted (#1)");
    git("switch", "-q", "main");
    git("merge", "-q", "--squash", "dev");
    git("commit", "-q", "-m", `chore(release): dev 스냅샷 ${promoted.slice(0, 8)} 승격 (#2)`);
    git("switch", "-q", "dev");
    git("merge", "-q", "--no-ff", "-m", "chore: sync", "main");
    commit("fix: next change (#3)");
  });
  assert.match(body, /- fix: next change \(#3\)/);
  assert.doesNotMatch(body, /already promoted/);
});

test("keeps the body within the pull request limit", () => {
  const body = promotionBody(({ git, commit }) => {
    commit("chore: root");
    git("switch", "-q", "-c", "dev");
    for (let index = 0; index < 3; index++) commit(`feat: ${"x".repeat(30000)} (#${index})`);
  });
  assert.ok(body.length < 65536);
  assert.match(body, /- 외 2건/);
});

test("a rejected pin cannot create a promotion PR", () => {
  promotionBody(({ git, commit }) => {
    commit("chore: root");
    git("switch", "-q", "-c", "dev");
    commit("feat: add data (#4)");
  }, true);
});
