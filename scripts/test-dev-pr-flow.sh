#!/usr/bin/env bash
# dev 통합/승격 흐름의 핵심 정적 계약. 스크립트나 workflow 변경 시 함께 실행한다.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_contains() {
  local file="$1" pattern="$2" message="$3"
  grep -Eq -- "$pattern" "$file" || fail "$message ($file)"
}

assert_contains scripts/start-work.sh 'BASE="\$\{BASE:-dev\}"' \
  'start-work default base must be dev'
assert_contains scripts/start-work.sh 'gh pr create -B \$BASE' \
  'start-work guidance must create the PR against the selected base'
assert_contains scripts/merge-pr.sh '\[\[ "\$BASE" == "main" && "\$HEADREF" != "dev" && "\$HEADREF" != promote/snapshot-\* && "\$HEADREF" != hotfix/\* \]\]' \
  'merge gate must reject heads targeting main other than dev, snapshots or hotfix/*'
assert_contains scripts/merge-pr.sh 'node scripts/merge-check-policy.mjs' \
  'all PR merges must retain exact-head GitHub check validation'
assert_contains scripts/merge-pr.sh 'BASE.*== "dev".*HEADREF.*!= "dev"' \
  'feature gate must be selected only for topic PRs targeting dev'
assert_contains scripts/merge-pr.sh 'run_gate_vitest test:vitest --changed "\$BASE_OID" --passWithNoTests' \
  'feature gate must run changed-file Vitest with no-test allowance'
assert_contains scripts/merge-pr.sh 'npx tsc -b --pretty false' \
  'feature gate must run TypeScript typecheck'
feature_gate="$(sed -n '/if \[\[ "\$GATE_TIER" == "feature" \]\]; then/,/^else$/p' scripts/merge-pr.sh)"
grep -Fq 'npm run lint:budget' <<<"$feature_gate" || fail 'feature gate must run lint'
for forbidden in 'npm run quality:budget' 'run_step "full Vitest"' 'npm run build'; do
  grep -Fq "$forbidden" <<<"$feature_gate" \
    && fail "feature gate must not execute full-gate command: $forbidden"
done
assert_contains scripts/merge-pr.sh 'Full 게이트: ESLint budget' \
  'promotion and non-dev bases must retain full lint gate'
assert_contains scripts/merge-pr.sh 'Full 게이트: Quality budget' \
  'promotion and non-dev bases must retain full quality gate'
assert_contains scripts/merge-pr.sh 'Full 게이트: 전체 Unit tests' \
  'promotion and non-dev bases must retain full test gate'
assert_contains scripts/merge-pr.sh 'Full 게이트: Build' \
  'promotion and non-dev bases must retain full build gate'
# Execute the actual merge-method block with side effects stubbed. The spelling of
# the final gh invocation must not determine whether the policy passes.
merge_block="$(sed -n '/^merge_method="--squash"$/,/^# Preserve linear/p' scripts/merge-pr.sh)"
[[ -n "$merge_block" ]] || fail 'merge method block missing'
run_merge_policy() {
  BASE="$1" HEADREF="$2" VALIDATION_RC="$3" MERGE_BLOCK="$merge_block" bash <<'BASH'
set -euo pipefail
PR_NUM=1; HEAD_OID=fixture; PROMOTION=0
if [[ "$BASE" == main && ( "$HEADREF" == dev || "$HEADREF" == promote/snapshot-* ) ]]; then
  PROMOTION=1
fi
unset ORIDER_GATE_RECEIPT
 assert_snapshot() { :; }
 assert_local_head_matches_pr() { :; }
 promotion_gate() {
   [[ "$1" == decision ]] || exit 2
   case "$VALIDATION_RC" in
     0) echo --squash ;;
     1) echo --squash; return 1 ;;
     2) echo --merge ;;
   esac
 }
 git() { return 0; }
 node() { return "$VALIDATION_RC"; }
 gh() { printf '%s\n' "$*"; }
 die() { exit 1; }
eval "$MERGE_BLOCK"
BASH
}
[[ "$(run_merge_policy main dev 0)" == 'pr merge 1 --squash --match-head-commit fixture' ]] \
  || fail 'ordinary promotions must use squash'
[[ "$(run_merge_policy main promote/snapshot-fixture 0)" == 'pr merge 1 --squash --match-head-commit fixture' ]] \
  || fail 'snapshot promotions must use squash'
[[ "$(run_merge_policy dev fix/topic 0)" == 'pr merge 1 --squash --match-head-commit fixture' ]] \
  || fail 'ordinary feature PRs must use squash'
[[ "$(run_merge_policy dev sync/promotion-fixture 0)" == 'pr merge 1 --merge --match-head-commit fixture' ]] \
  || fail 'validated ancestry sync must use merge'
[[ "$(run_merge_policy main hotfix/urgent 1)" == 'pr merge 1 --squash --match-head-commit fixture' ]] \
  || fail 'hotfixes must retain their own merge policy'
for rc in 1 2; do
  if run_merge_policy main promote/snapshot-fixture "$rc"; then
    fail 'rejected or invalid promotion decisions must stop before gh merge'
  fi
done
if run_merge_policy dev sync/promotion-fixture 1; then
  fail 'invalid ancestry must stop before gh merge'
fi
assert_contains scripts/merge-pr.sh 'HEADREF.*!= "dev"' \
  'merge cleanup must preserve the dev integration branch'
assert_contains scripts/merge-pr.sh 'sync_main_back_to_dev' \
  'squash promotion must synchronize main back into dev'
assert_contains scripts/merge-pr.sh 'node scripts/sync-main-to-dev.mjs' \
  'production sync must use the reviewed linear backport workflow'
assert_contains scripts/sync-main-to-dev.mjs "'--draft', '--base', 'dev'" \
  'backport must start as a dev-target draft PR'
# 재시도는 보호 브랜치가 아닌 검증된 sync/promotion 토픽만 관측한 SHA에 한해 교체할 수 있다.
assert_contains scripts/sync-main-to-dev.mjs 'const branch = `sync/promotion-' 'sync must target a dedicated topic'
if sed 's/--force-with-lease=refs\/heads\/${prepared.branch}:${remote}//' scripts/sync-main-to-dev.mjs |
    grep -Eq 'git (merge origin/main|push[^#]*HEAD:dev)|--admin|--force'; then
  fail 'sync must not bypass protected branches'
fi
node --test scripts/sync-main-to-dev.test.mjs || fail 'linear backport behavior tests failed'

for workflow in ci.yml pr-gate.yml main-promote-guard.yml; do
  assert_contains ".github/workflows/$workflow" 'branches: \[main\]' \
    "$workflow must run only for PRs targeting main"
done
# DCO is cheap and must catch unsigned commits before they reach shared dev history.
assert_contains .github/workflows/dco.yml 'branches: \[main, dev\]' \
  'DCO must run for PRs targeting both main and dev'

assert_contains .github/workflows/dco.yml 'git rebase -i origin/\$base_ref' \
  'DCO repair guidance must use the PR actual base branch'
assert_contains .github/workflows/main-promote-guard.yml 'case "\$GITHUB_HEAD_REF" in' \
  'promotion guard must branch on the PR head ref'
assert_contains .github/workflows/main-promote-guard.yml 'hotfix/\*\)' \
  'promotion guard must accept hotfix/* heads targeting main'
assert_contains scripts/merge-pr.sh 'if \[\[ "\$BASE" == "main" \]\]; then' \
  'hotfix and promotion merges must both synchronize main back into dev'
assert_contains .github/workflows/pr-gate.yml '\|hotfix\|' \
  'PR metadata gate must accept hotfix/* branch names'
assert_contains .github/workflows/pr-gate.yml 'BASE_REF.*main.*HEAD_REF.*dev' \
  'PR metadata gate must accept the dev to main promotion branch'
if sed -n '/dev → main promotion branch accepted/,/^[[:space:]]*fi$/p' \
  .github/workflows/pr-gate.yml | grep -Eq 'exit 0'; then
  fail 'dev promotion branch exception must not exit before remaining metadata checks'
fi
assert_contains .github/workflows/pr-gate.yml 'name: Check changed-file risk' \
  'PR metadata workflow must retain changed-file risk validation'
assert_contains .github/workflows/deploy-stage.yml '^  workflow_dispatch:' \
  'stage deploy must run only on manual dispatch'
if grep -Eq '^  push:' .github/workflows/deploy-stage.yml; then
  fail 'dev merges must not deploy stage automatically'
fi
assert_contains .github/workflows/deploy-stage.yml "github.event_name == 'workflow_dispatch'.*refs/heads/main.*refs/heads/dev" \
  'stage deploy must restrict dispatch to main and dev'

# 재발 방지 계약 (#374 스티키 배너 장애)
assert_contains scripts/merge-pr.sh 'REQUIRE_VISUAL_CHECK' \
  'local merge gate must require screenshot evidence for new sticky/fixed elements'
assert_contains .github/workflows/pr-gate.yml 'Require screenshot for new sticky/fixed elements' \
  'PR gate must require screenshot evidence for sticky/fixed additions on non-dev main PRs'
assert_contains scripts/release-tag.sh 'Release diff' \
  'release tagging must surface the full diff going to production'
assert_contains .github/workflows/prod-smoke.yml 'workflow_run' \
  'production smoke must chain off the production deploy workflow'
assert_contains playwright.prod.config.ts 'e2e/prod-smoke' \
  'production smoke config must target the prod-smoke spec directory'

echo 'PASS: dev PR flow contracts'
