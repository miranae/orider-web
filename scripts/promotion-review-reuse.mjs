import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const policyFiles = [
  "scripts/merge-pr.sh", "scripts/promotion-review-reuse.mjs",
  "scripts/codex-review.sb", "scripts/codex-review-output.schema.json",
  "scripts/review-context.mjs", "scripts/promotion-review-input.mjs", "scripts/review-policy.mjs", "scripts/merge-review.mjs",
  "scripts/lib/review-source-batches.mjs", "scripts/lib/partition-review-patch.mjs",
];

export function createPromotionReviewReuse(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }).trim();
  const digest = (...inputs) => createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
  const resolve = ref => git("rev-parse", "--verify", "--end-of-options", ref);
  const tree = ref => resolve(`${ref}^{tree}`);
  const commit = ref => resolve(`${ref}^{commit}`);
  const optional = callback => { try { return callback(); } catch { return null; } };
  const scopeAllowed = scope => ["blockers-only", "all-findings"].includes(scope);
  const policy = (base, scope) => digest(scope, optional(() => resolve(`${base}:docs/product-invariants.md`)),
    policyFiles.map(path => optional(() => git("hash-object", "--no-filters", path))));
  const refFor = (before, after, contract) => `refs/orider-review-passes/v1/${digest(before, after, contract)}`;

  function record({ base, from, head, scope, provider }) {
    if (!scopeAllowed(scope) || !["codex", "claude"].includes(provider)) return false;
    const baseOid = commit(base), fromOid = commit(from), headOid = commit(head);
    const before = tree(baseOid), after = tree(headOid);
    if (before === after || tree(fromOid) !== before || tree(git("merge-base", baseOid, headOid)) !== before
      || tree(git("merge-base", fromOid, headOid)) !== before) return false;
    const contract = policy(baseOid, scope);
    const ref = refFor(before, after, contract);
    // A private local ref keeps the reviewed head reachable across worktrees.
    git("update-ref", ref, headOid);
    return true;
  }

  function plan({ base, head, scope }) {
    if (!scopeAllowed(scope)) return null;
    const baseOid = commit(base), headOid = commit(head);
    const before = tree(baseOid);
    const contract = policy(baseOid, scope);
    const history = git("log", "--first-parent", "-n", "257", "--format=%H %T", headOid)
      .split("\n").map(line => line.split(" "));
    const start = history.findIndex(([, candidateTree]) => candidateTree === before);
    if (start < 2) return null;
    let previous = before;
    let reviewedThrough = null;
    // Keep the final candidate delta in the promotion review, even when every
    // feature review exists. The final review also receives the full change map.
    for (const [candidate, candidateTree] of history.slice(1, start).reverse()) {
      if (candidateTree !== previous) {
        const reviewedHead = optional(() => resolve(refFor(previous, candidateTree, contract)));
        if (!reviewedHead || !oid.test(reviewedHead) || tree(reviewedHead) !== candidateTree) break;
      }
      reviewedThrough = candidate;
      previous = candidateTree;
    }
    return reviewedThrough && previous !== before ? reviewedThrough : null;
  }

  return { record, plan };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [command, base, head, scope, from, provider] = process.argv.slice(2);
  const reuse = createPromotionReviewReuse(process.cwd());
  if (command === "record") reuse.record({ base, from, head, scope, provider });
  else if (command === "plan") process.stdout.write(reuse.plan({ base, head, scope }) ?? "");
  else throw new Error("Expected record or plan");
}
