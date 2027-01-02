#!/usr/bin/env bash
# 머지한 dev에서 마지막 정상 커밋 이후 변경을 PR 조회 없이 검사한다.
# PR과 머지 후 검사에 같은 파일 목록을 적용한다.
gate_scope() {
  local changed="$1" tier="$2" branch="$3"
  local gate='^(\.github/workflows/ci\.yml|gate\.toml|scripts/((merge-pr|post-merge-check|start-promotion-snapshot|test-dev-pr-flow|test-merge-pr-codex-review)\.sh|(merge-check-policy|merge-gate-report)(\.test)?\.mjs|(merge-gate-ci-reuse|start-promotion-snapshot|merge-pr-check-args|merge-pr-review-range|test-script-forwarding)\.test\.mjs))$'
  local docs='^docs/|\.md$|^LICENSE$|^\.gitignore$|^\.gitattributes$'
  local path has_gate=0 has_product=0
  while IFS= read -r path; do
    if [[ "$path" =~ $gate ]]; then
      has_gate=1
    elif [[ "$tier" == full || ! "$path" =~ $docs ]]; then
      has_product=1
    fi
  done <<<"$changed"
  if [[ "$has_gate" == 1 ]]; then
    local python=python3
    if command -v python3.12 >/dev/null; then python=python3.12; fi
    "$python" -I - <<'PYTHON' || return 1
import tomllib
with open("gate.toml", "rb") as source:
    config = tomllib.load(source)
if config != dict(schema=1, prefix="FE", base="dev", check="scripts/merge-pr.sh", post="scripts/post-merge-check.sh") or type(config["schema"]) is not int:
    raise SystemExit("gate.toml 값 불일치")
PYTHON
    if [[ "$has_product" == 0 ]] && {
      [[ "$tier" == feature && "$branch" != sync/* && "$branch" != promote/* && "$branch" != main ]] ||
      [[ "$tier" == full && ( "$branch" == dev || "$branch" == promote/snapshot-* ) ]]
    }; then
      echo gate
      return
    fi
  fi
  echo product
}

check_review_fixture() {
  if grep -Fxq scripts/test-merge-pr-codex-review.sh <<<"$1"; then
    bash scripts/test-merge-pr-codex-review.sh
  fi
}

run_gate_contracts() {
  local script
  for script in scripts/{merge-pr,post-merge-check,start-promotion-snapshot,test-merge-pr-codex-review}.sh; do
    bash -n "$script" || return 1
  done
  bash scripts/test-dev-pr-flow.sh || return 1
  node --test scripts/{merge-check-policy,merge-gate-ci-reuse,start-promotion-snapshot,merge-gate-report,merge-pr-check-args,merge-pr-review-range,test-script-forwarding}.test.mjs
}

[[ "${BASH_SOURCE[0]}" == "$0" ]] || return 0
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# == 2 && "$1" =~ ^[0-9a-f]{40}$ && "$2" =~ ^[0-9a-f]{40}$ &&
   "$(git rev-parse HEAD)" == "$2" ]] || { echo "사용법: $0 <last_good_sha> <checkout_sha>" >&2; exit 2; }
git merge-base --is-ancestor "$1" "$2" || exit 2
changed="$(git diff --name-only --no-renames "$1" "$2" --)" || exit 2
# 직전 정상 dev, 병합된 토픽, 현재 dev가 같은 트리인 이력 병합만 재사용한다.
if [[ -z "$changed" && -z "${ORIDER_GATE_NO_CACHE:-}" ]]; then
  parents="$(git show -s --format=%P "$2")" || exit 2
  if [[ "$parents" =~ ^$1[[:space:]][0-9a-f]{40}$ ]]; then
    previous="$(git rev-parse "$1^{tree}")" || exit 2
    current="$(git rev-parse "$2^{tree}")" || exit 2
    topic="$(git rev-parse "$2^2^{tree}")" || exit 2
    if [[ "$previous" == "$current" && "$current" == "$topic" ]]; then
      echo "이력 병합 — 직전 정상 dev와 동일한 트리로 사후 검사 재사용"
      exit 0
    fi
  fi
fi
scope="$(gate_scope "$changed" feature post-merge)" || exit 1
check_review_fixture "$changed" || exit 1
if [[ "$scope" == gate ]]; then
  run_gate_contracts || exit 1
  exit 0
fi
[[ -d node_modules ]] && command -v npm >/dev/null && command -v npx >/dev/null || exit 2
# 사후 통합 테스트는 매번 실행하고, 동일 트리의 독립 검사만 재사용한다.
post_check() {
  local engine="${ORIDER_POST_GATE_PYTHON:-}" result
  if [[ -x "$engine" && -z "${ORIDER_GATE_NO_CACHE:-}" ]] &&
     result="$("$engine" -I -m orider_gate.stage post "$last_good" "$checkout" "$@")" &&
     [[ "$result" == hit ]]; then
    printf '사후 검사 재사용: %s\n' "$*"
    return 0
  fi
  "$@"
}
last_good="$1"
checkout="$2"
post_check npm run lint:budget || exit 1
npm run test:embed-isolation || exit 1
npm run test:vitest -- --changed "$1" --passWithNoTests || exit 1
npm run test:contracts || exit 1
post_check npx tsc -b --pretty false || exit 1
