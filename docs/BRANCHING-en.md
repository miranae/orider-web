# Branching Model

Orider Web uses an integration branch, `dev`, and a protected production branch, `main`. Every change enters through a Pull Request to `dev`, `dev` is promoted to `main` through a promotion PR, and production deploys are cut from version tags. The Korean version is [BRANCHING.md](BRANCHING.md).

```text
fork/topic branch ──┐
                    ├─ pull request ── review/merge gate ── squash ── dev ── promotion PR ── main ── tag v* ── protected deploy
maintainer/topic ───┘
```

## Rules

- Feature and fix PRs target `dev` (`gh pr create --base dev`).
- `main` only accepts promotion PRs from `dev` (or a fixed snapshot of it, `promote/snapshot-*`) and urgent `hotfix/*` PRs; `main-promote-guard.yml` rejects any other head.
- `main` is protected; merging to `main` does not deploy production automatically.
- Version tags matching `v*` deploy Firebase Hosting through a protected GitHub Environment and create GitHub Release notes.
- Maintainers do not push directly to `dev` or `main`.
- Keep topic branches short-lived and scoped to one feature, bug, documentation update, or refactor.
- External contributors should branch from a fork. Maintainers may branch in the main repository, but still open PRs.
- Prefer squash merge for normal PRs so public history stays readable.

## Branch Names

Use lowercase, hyphen-separated names:

| Prefix | Use for | Example |
|---|---|---|
| `feat/` | User-facing features | `feat/activity-splits-chart` |
| `fix/` | Bugs and regressions | `fix/mobile-tab-overflow` |
| `hotfix/` | Urgent minimal fixes branched from `main`, allowed to target `main` directly | `hotfix/remove-app-install-banner` |
| `docs/` | Documentation and contributor setup | `docs/readme-structure` |
| `test/` | Test-only changes | `test/activity-detail-e2e` |
| `refactor/` | Internal cleanup without behavior changes | `refactor/route-hooks` |
| `ci/` | GitHub Actions and release automation | `ci/pr-only-checks` |
| `chore/` | Maintenance | `chore/update-deps` |
| `security/` | Private or coordinated security fixes | `security/harden-profile-reads` |
| `style/` | Formatting, copy style, or non-functional UI polish | `style/readme-language` |
| `perf/` | Performance-only changes | `perf/lazy-route-chunks` |
| `build/` | Build tooling and dependency plumbing | `build/vite-config` |

These are the prefixes `pr-gate.yml` accepts; the part after the prefix uses lowercase letters, digits, and hyphens only (`<prefix>/[a-z0-9][a-z0-9-]*`). Good branch names describe the user or maintenance goal, not the implementation detail only. Fork PR branch names are not rejected.

## Contributor Flow

1. Sync with `dev` (`hotfix/*` branches start from `main`).
2. Create a topic branch, for example `docs/readme-structure`.
3. Open the PR against `dev`, keep it focused, and explain the review route, locale, viewport, or data state when relevant.
4. Signing commits with `git commit -s` for DCO is recommended.
5. Run the smallest relevant checks before requesting review.
6. Let checks and review finish before merge.

A `hotfix/*` branch cut from `origin/main` may open a PR directly to `main` for a minimal change that production needs immediately. Hotfixes still pass the full merge gate, and after the merge `main` is merged back into `dev` so the change is not lost in the next promotion (the local merge gate does this automatically).

## PR Gates

Which GitHub checks run depends on the PR target:

| Check | Runs on | What it enforces |
|---|---|---|
| `DCO` | PRs to `dev` and `main` | Every commit has a `Signed-off-by:` line (use `git commit -s`). Recommended, does not block merging. |
| `PR metadata` | PRs to `main` | Conventional Commit-style title, branch prefix, no committed env/secret/build-output files. |
| `CI / check` | PRs to `main` | `lint:budget`, `quality:budget`, `check:i18n`, `check:deploy-config`, `npm test`, and production build with placeholder public config. Docs-only PRs skip npm work but still report success. |
| `Require dev or hotfix head` | PRs to `main` | The head is `dev`, `promote/snapshot-*`, or `hotfix/*`. |

For PRs to `dev`, maintainers verify `lint:budget`, embed isolation tests, Vitest suites affected by the change, `test:contracts`, and type checking in the merge gate (`scripts/merge-pr.sh`) instead of GitHub CI. `quality:budget`, full tests, and the build run over the accumulated changes on the promotion PR.

These gates are intentionally fork-safe: they do not use repository secrets, deploy, or run privileged `pull_request_target` code.

## Maintainer Merge Flow

Maintainers should use the local merge gate instead of calling `gh pr merge` directly:

```bash
scripts/merge-pr.sh <PR_NUMBER>
```

The script runs the local checks for the PR target (see PR Gates above; PRs to `main` get lint/quality/full tests/build), local AI code review, GitHub checks, and GitHub `reviewDecision` inspection before squash merging. When using `--no-review` to avoid duplicate review, follow the evidence and reuse requirements in the promotion timing policy below.

```bash
scripts/merge-pr.sh <PR_NUMBER> --no-merge
scripts/merge-pr.sh <PR_NUMBER> --require-github-review
```

For forks:

```bash
git checkout dev
git pull upstream dev
git checkout -b fix/mobile-tab-overflow
```

For maintainer branches in this repository:

```bash
git fetch origin
git checkout -b docs/readme-structure origin/dev
```

## Keeping Branches Current

For small contributor PRs, prefer rebasing onto current `dev` before review if the branch diverges:

```bash
git fetch upstream
git rebase upstream/dev
```

Use a merge commit only when the branch is large enough that preserving an integration point is clearer than rewriting local commits. Never force-push another contributor's branch without agreement.

## Main Promotion Timing Policy

1. Compare the candidate with current `main` before opening the PR. Record the changes in scope, what a failure would affect, and which checks are needed. Use the fixed snapshot flow for routine promotions and the existing isolated flow when other changes are outside the approved scope. If a preflight is needed, use a read-only check for the affected contract and check for duplication before adding it to the default deployment path.
2. Run focused local checks, then open the promotion PR to start required CI. Run independent review and validation concurrently with CI. Fix only merge-blocking review findings and record the rest. When the web merge gate confirms a successful GitHub `check` for the same head, reuse its lint, test, and build results.
3. If logs and change scope indicate a transient failure or an existing flaky test, rerun only the failed CI jobs once for the same commit. If the retry fails or the change caused the failure, diagnose it and fix the blocker. Required checks must pass before merging.
4. After the retry, reuse completed review and validation only if the full PR base and head SHAs and check inputs are unchanged. Record review scope, PASS evidence, and the successful CI run in the PR, then finish through the standard merge gate. A change to the base, head, or check inputs requires fresh evidence for the affected review and checks.
5. Record elapsed time from request to final verification and the durations of scope and preparation, review, CI including queues and retries, merge, and `dev` synchronization. Count overlapping time once in the total. When deployment is requested, record deployment preparation through live verification separately.

## Releases and Hotfixes

Production deploys come from version tags on `main`; there are no separate release branches for routine web releases. Create tags with `scripts/release-tag.sh` — it prints the full release diff (every commit since the last tag) and requires confirmation before pushing, so unreviewed changes cannot ride along with an unrelated deploy. When the deploy workflow finishes, whether it succeeded or failed, `prod-smoke.yml` checks the anonymous landing pages and public feed and runs a mobile-viewport smoke check against production. Separately from tag deploys, `promote-hosting.yml` is a manual workflow that publishes an artifact already verified on development Hosting without rebuilding it; it runs only from `main` and uses the same `production` environment. Urgent production fixes still use a PR and a follow-up tag:

```text
hotfix/production-issue -> PR -> required checks -> main -> tag v* -> deploy
```

If a rollback is needed, prefer a revert PR against `main` from a `hotfix/*` branch so the public history records the decision.

## Security Branches

Use `security/` only for coordinated fixes that should not expose vulnerability details in public PR text. Do not include secrets, exploit steps, private user data, or sensitive backend paths in public discussion. Report vulnerabilities through [SECURITY.md](../SECURITY-en.md).

### CodeQL merge policy

CodeQL scanning stays enabled but is non-blocking in `scripts/merge-pr.sh` (as is `DCO`). Only checks identified through GitHub’s official app and a matching head/check-suite CodeQL workflow are excluded. Other failed or unknown checks, conflicts, protection rules, and head changes still block merging. The default waits for ordinary checks; `--no-wait` still rejects pending ordinary checks.
