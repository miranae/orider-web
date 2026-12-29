import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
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

test("large patches are partitioned instead of being repeated in every batch", t => {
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
  for (const name of ["a.md", "b.md"]) writeFileSync(join(cwd, name), `${name} line\n`.repeat(25_000));
  const head = commit();
  const script = fileURLToPath(new URL("./promotion-review-input.mjs", import.meta.url));
  execFileSync(process.execPath, [script, from, head, "metadata", "out.json", "1040000"], {
    cwd, env: { ...process.env, REVIEW_PROMPT_TEXT: "p" }, stdio: "ignore",
  });
  const { reviewBatches } = JSON.parse(readFileSync(join(cwd, "out.json"), "utf8"));
  assert.ok(reviewBatches.length >= 2);
  for (const batch of reviewBatches) {
    assert.ok(!(batch.includes("+a.md line") && batch.includes("+b.md line")));
  }
});
