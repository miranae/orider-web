# Linear release synchronization

A production squash is synchronized by applying its exact parent-to-commit delta to current origin/dev. The helper creates a single-parent, DCO-signed topic commit and a draft dev PR. It never directly pushes dev or changes protection/check/review policy.

After main merges, release completion stops with status 3 while a backport PR is pending. Review and merge that PR through scripts/merge-pr.sh, then run `node scripts/sync-main-to-dev.mjs <exact-production-squash-sha>`. Do not rerun the already merged main PR. Only after synchronization returns success should the official tag/deployment proceed.

Already present deltas (including ordinary promotions) need no backport. This checks content, not main ancestry; protected squash histories intentionally stay linear. A conflicting delta stops without changing dev. Concurrent advances remain in the dev-target PR and are subject to the normal merge gate. Retrying reuses the deterministic sync/main-SHA topic PR; a failed or closed PR is not silently replaced. No force push, administrator override, branch protection edit or required-check bypass is supported.

Snapshot ancestry synchronization requires pre-promotion main to be reflected in dev. Normally merging main into dev must leave the dev tree unchanged. If that merge conflicts (dev edited a hotfix line again), each main commit not in dev needs a backport in dev history: a `Production-Commit: <sha>` line (keep it in the squash message) or an identical patch. A clean merge that changes the dev tree is always rejected.

After a snapshot promotion, `merge-pr.sh` skips the `sync/promotion-*` PR when `git merge-tree --write-tree dev main` equals the dev tree (the same check as the promotion engine's `aligned`) and logs why. The next snapshot links main's history itself (`pin --align-fe`, used by both the bot and `scripts/start-promotion-snapshot.sh`). Snapshot fixes and main-only changes are still synchronized.

If dev edits promoted lines again, a later alignment can conflict and the pin fails. Link the latest promotion then, merge the PR through `scripts/merge-pr.sh`, and request the promotion again: `node scripts/sync-main-to-dev.mjs --snapshot-ancestry <latest-main-sha> <head-sha-of-that-promotion-PR>`.

The same command works when hotfixes landed on main after that promotion: pass the hotfix main SHA and the promotion PR head. Each hotfix must already be in dev (backport it first with `node scripts/sync-main-to-dev.mjs <hotfix-squash-sha>`, or merge a reviewed dev PR with a `Production-Commit: <sha>` line). If dev edited a hotfix line again, that line or an identical patch is the evidence; a hotfix that is missing or reverted on dev is rejected.

Run `node --test scripts/sync-main-to-dev.test.mjs` and `bash scripts/test-dev-pr-flow.sh` before release-tool changes.
