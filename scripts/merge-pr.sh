#!/usr/bin/env bash
#
# PR merge gate for Orider Web.
#
# This wrapper keeps the actual merge behind the same checks we expect from PRs:
# local lint/test/build, optional local AI review, GitHub check status, and review
# decision inspection. Use it instead of calling `gh pr merge` directly.
# Feature PR은 dev로 통합하고 로컬 게이트를 실행한다. GitHub의 무거운 CI는 dev→main
# 승격 PR에서만 실행하며, main으로는 head=dev(승격), promote/snapshot-*(고정 dev 스냅샷 승격,
# scripts/start-promotion-snapshot.sh) 또는 hotfix/*(긴급 단건) PR만 허용한다.
# hotfix→main 도 승격과 동일하게 full 게이트를 타고, 머지 후 main→dev 동기화로 유실을 막는다.
#
# Usage:
#   scripts/merge-pr.sh [PR_NUMBER] [options]
#   scripts/merge-pr.sh --check-args PR_NUMBER [options]
#   scripts/merge-pr.sh --check-approval PR_NUMBER   # 관리자 승인만 확인 (필요 없음·승인됨 0, 필요 3)
#
# Options:
#   --test-file <path>        Repeatable; scoped tests for JSX-child deletion only (feature→dev).
#   --no-merge                Run gates only.
#   --no-review               Skip local AI code review.
#   --accept-review-blockers N[,N...]
#                             Run review and accept a BLOCK recorded in open issues in this repo.
#   --self-review-file <path>  Exact-input self review after both CLIs are unavailable.
#   --blockers-only           Block only BLOCKER findings (default).
#   --major-and-blocker        Legacy alias for the default review scope.
#   --all-findings            Include MINOR findings in the review report.
#   --no-visual-check         Skip the sticky/fixed screenshot-evidence gate.
#   --require-github-review   Require GitHub reviewDecision=APPROVED before merge.
#   --skip-build              Skip `npm run build`.
#   --e2e                     Run Playwright E2E.
#   --no-wait                 Do not wait for GitHub checks.
#   --keep-worktree           Do not remove the current worktree/branch after merge.
#   --prebuild                Pre-check for feature→dev with --no-merge: review, ESLint, typecheck only.
#                             Tests run in the merge round on the head merged with the latest dev.
#   MERGE_PR_EXPECTED_HEAD_SHA=<sha>  Require this exact PR head and disable automatic base updates.
#
# 속도 설계 (2026-07-10):
#   - 변경 분류는 AI 리뷰 강도만 결정한다: 제품 코드=full(medium), 툴링=fast(low), 문서=skip.
#     로컬 검증은 별도로 feature→dev(lint+임베드 격리+변경 영향 테스트+스크립트 계약+타입체크) / dev→main(full) 2단계다.
#   - AI 리뷰는 npm 게이트와 **병렬** 실행 — 리뷰(수 분)가 크리티컬 패스에서 빠진다.
#   - 공통 게이트의 통합 모드에서는 PR head로 변경을 분류하고 고정된 통합 커밋에서 실행한다.
#     ORIDER_GATE_BASE_SHA와 ORIDER_GATE_TREE_SHA는 각각 dev와 통합 커밋의 SHA다.
set -euo pipefail

DO_MERGE=1
RUN_REVIEW=1
ACCEPT_REVIEW_BLOCKERS=""
PINNED_HEAD="${MERGE_PR_EXPECTED_HEAD_SHA:-}"
INTEGRATED="${ORIDER_GATE_TREE_SHA:-}"
EXPECTED_BASE="${ORIDER_GATE_BASE_SHA:-}"
REVIEW_SCOPE=blockers-only
REVIEW_RANGE_MODE=delta   # delta(기본)=마지막으로 PASS 한 head 이후만 · full=PR 전체
SELF_REVIEW_FILE=""
REVIEW_SINCE=""           # --review-since <ref> 로 명시 지정
# Codex 입력 상한 1,048,576자. 프롬프트·메타데이터·스키마 몫을 뺀 보수적 상한.
REVIEW_MAX_DIFF_BYTES=900000
# Stay below the 1 MiB transport ceiling, including the dependency context.
REVIEW_MAX_INPUT_BYTES=1040000
# Reuse the dependency-aware PASS baseline, including PASS under the previous stricter policy.
REVIEW_STATE_REF_PREFIX="refs/codex-review-v2/pr-"
REQUIRE_VISUAL_CHECK=1
REQUIRE_GITHUB_REVIEW=0
DO_BUILD=1
RUN_E2E=0
PREBUILD=0  # MERGE_PR_PREBUILD: 봇이 이 표식으로 --prebuild 지원을 확인한다.
WAIT_CHECKS=1
KEEP_WORKTREE=0
CHECK_ARGS=0
CHECK_APPROVAL=0
PR_NUM=""
TEST_FILES=()
TEST_SCOPE_EVIDENCE=""

# Identify the mode before parsing so errors preceding the flag use the same contract.
for arg in "$@"; do
  if [[ "$arg" == --check-args ]]; then
    CHECK_ARGS=1
    break
  fi
done

usage() {
  printf '%s\n' \
    '사용법: scripts/merge-pr.sh [PR_NUMBER] [options]' \
    '        scripts/merge-pr.sh --check-args PR_NUMBER [options]' \
    '  --check-args: 봇 호출 인자만 검증합니다. 성공 0, 인자 오류 2.' \
    '  --accept-review-blockers N: 검증 모드에서는 후속 이슈 번호 하나, MERGE_PR_EXPECTED_HEAD_SHA 및 AI 리뷰 실행이 필요합니다.'
}

arg_error() {
  printf '%s\n' "$1" >&2
  if [[ "$CHECK_ARGS" == 1 ]]; then
    usage >&2
  fi
  exit 2
}

# 승격 봇에 전달할 수 없는 옵션을 버린 채 머지하지 않는다.
PROMOTION_SIMPLE=1
for arg in "$@"; do
  [[ "$arg" == --keep-worktree || "$arg" =~ ^[1-9][0-9]*$ ]] || PROMOTION_SIMPLE=0
done
while [[ $# -gt 0 ]]; do
  case "$1" in
    --check-args) ;;
    --check-approval) CHECK_APPROVAL=1 ;;
    --test-file)
      [[ -n "${2:-}" && "${2:-}" != -* ]] || arg_error "--test-file 경로가 필요합니다."
      TEST_FILES+=("$2"); shift ;;
    --no-merge) DO_MERGE=0 ;;
    --no-review) RUN_REVIEW=0 ;;
    --accept-review-blockers)
      if [[ "$CHECK_ARGS" == 1 ]]; then
        [[ "${2:-}" =~ ^[1-9][0-9]*$ && -z "$ACCEPT_REVIEW_BLOCKERS" ]] \
          || arg_error "--accept-review-blockers: 후속 이슈 번호 하나를 한 번만 지정해야 합니다."
      else
        [[ "${2:-}" =~ ^[0-9]+(,[0-9]+)*$ ]] \
          || arg_error "--accept-review-blockers: 콤마로 구분한 이슈 번호가 필요합니다."
      fi
      ACCEPT_REVIEW_BLOCKERS="$2"; shift ;;
    --self-review-file)
      [[ -n "${2:-}" && "${2:-}" != -* ]] || arg_error "--self-review-file 경로가 필요합니다."
      SELF_REVIEW_FILE="$2"; shift ;;
    --blockers-only|--major-and-blocker) REVIEW_SCOPE=blockers-only ;;
    --review-full) REVIEW_RANGE_MODE=full ;;
    --review-since)
      if [[ "$CHECK_ARGS" == 1 ]]; then
        [[ -n "${2:-}" && "${2:-}" != -* ]] || arg_error "--review-since REF 값이 필요합니다."
      fi
      REVIEW_SINCE="${2:-}"; shift ;;
    --all-findings) REVIEW_SCOPE=all-findings ;;
    --no-visual-check) REQUIRE_VISUAL_CHECK=0 ;;
    --require-github-review) REQUIRE_GITHUB_REVIEW=1 ;;
    --skip-build) DO_BUILD=0 ;;
    --e2e) RUN_E2E=1 ;;
    --no-wait) WAIT_CHECKS=0 ;;
    --keep-worktree) KEEP_WORKTREE=1 ;;
    --prebuild) PREBUILD=1 ;;
    [0-9]*)
      if [[ "$CHECK_ARGS" == 1 ]]; then
        [[ "$1" =~ ^[1-9][0-9]*$ ]] || arg_error "잘못된 PR 번호: $1"
        [[ -z "$PR_NUM" ]] || arg_error "PR 번호는 하나만 지정해야 합니다."
      fi
      PR_NUM="$1" ;;
    *) arg_error "알 수 없는 인자: $1" ;;
  esac
  shift
done

if [[ "$PREBUILD" == 1 && ( "$DO_MERGE" != 0 || -n "$ACCEPT_REVIEW_BLOCKERS" ) ]]; then
  arg_error "--prebuild 는 --no-merge 와 함께, 리뷰 BLOCK 수락 없이만 쓸 수 있습니다."
fi

if [[ "$CHECK_ARGS" == 1 ]]; then
  [[ -n "$PR_NUM" ]] || arg_error "PR 번호가 필요합니다."
  if [[ -n "$ACCEPT_REVIEW_BLOCKERS" ]]; then
    [[ "$RUN_REVIEW" == 1 ]] || arg_error "--accept-review-blockers에는 AI 리뷰 실행이 필요합니다."
    [[ -n "$PINNED_HEAD" ]] || arg_error "--accept-review-blockers에는 MERGE_PR_EXPECTED_HEAD_SHA가 필요합니다."
  fi
  exit 0
fi

if [[ -n "$SELF_REVIEW_FILE" ]]; then
  SELF_REVIEW_FILE="$(realpath "$SELF_REVIEW_FILE")"
fi

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"

log() { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
warn() { printf '  \033[1;33m⚠ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

# 제품 원칙 승인 판정. 본 게이트와 --check-approval 이 같이 쓴다.
INVARIANTS_PATH="docs/product-invariants.md"
INVARIANTS_PAT='^docs/product-invariants\.md$|^scripts/check-product-invariants(\.test)?\.mjs$'

load_pr_author_admin() {
  local permission
  PR_AUTHOR="$(gh pr view "$PR_NUM" --json author -q .author.login)"
  PR_AUTHOR_ADMIN=0
  # 404 만 '관리자 아님'이다(봇 작성자). 그 밖의 실패는 확인 실패다.
  if permission="$(gh api "repos/{owner}/{repo}/collaborators/$PR_AUTHOR/permission" --jq .permission 2>&1)"; then
    [[ "$permission" != "admin" ]] || PR_AUTHOR_ADMIN=1
  elif [[ "$permission" != *"(HTTP 404)"* ]]; then
    die "작성자 $PR_AUTHOR 의 권한 조회 실패: $permission"
  fi
}

# 검사·머지 없이 승인만 묻는다. 0=필요 없거나 승인됨, 3=현재 head 의 관리자 승인 필요, 그 밖=확인 실패.
INVARIANTS_CHANGED=""   # 환경변수 값이 아래 승인 확인으로 들어가지 않게 비운다.
if [[ "$CHECK_APPROVAL" == 1 ]]; then
  [[ -n "$PR_NUM" ]] || arg_error "--check-approval 에는 PR 번호가 필요합니다."
  OIDS="$(gh pr view "$PR_NUM" --json baseRefOid,headRefOid -q '.baseRefOid + " " + .headRefOid')"
  read -r APPROVAL_BASE_OID HEAD_OID <<<"$OIDS"
  CHANGED="$(git diff --name-only --no-renames "$APPROVAL_BASE_OID...$HEAD_OID")"
  INVARIANTS_CHANGED="$(grep -E "$INVARIANTS_PAT" <<<"$CHANGED")" || [[ $? == 1 ]]
  [[ -n "$INVARIANTS_CHANGED" ]] || exit 0
  load_pr_author_admin
  [[ "$PR_AUTHOR_ADMIN" != 1 ]] || exit 0
fi

# 승인자도 관리자여야 하고, 그 승인은 지금 머지할 head 에 대한 것이어야 한다(승인 뒤 커밋 추가 차단).
# 리뷰어별 최신 리뷰(COMMENTED 제외)만 본다 — 나중에 변경 요청으로 바꾼 승인은 무효.
# 배치 유지: 승인 계약 테스트가 이 함수부터 바로 아래 if 까지를 잘라 실행하므로 사이에 코드를 넣지 않는다.
admin_approver_for_head() {
  local approver approvers permission
  approvers="$(gh api --paginate "repos/{owner}/{repo}/pulls/$PR_NUM/reviews" \
      --jq '.[] | select(.state != "COMMENTED") | [.user.login, .state, .commit_id] | @tsv' \
      | awk -F'\t' '{ latest[$1] = $2 "\t" $3 } END { for (u in latest) print u "\t" latest[u] }' \
      | awk -F'\t' -v head="$HEAD_OID" '$2 == "APPROVED" && $3 == head { print $1 }')" || return 1
  for approver in $approvers; do
    if permission="$(gh api "repos/{owner}/{repo}/collaborators/$approver/permission" --jq .permission 2>&1)"; then
      [[ "$permission" != "admin" ]] || { echo "$approver"; return 0; }
    elif [[ "$permission" != *"(HTTP 404)"* ]]; then
      echo "승인자 $approver 의 권한 조회 실패: $permission" >&2
      return 1
    fi
  done
  return 0
}
if [[ -n "$INVARIANTS_CHANGED" ]]; then
  INVARIANTS_APPROVER="$(admin_approver_for_head)"
  [[ -z "$INVARIANTS_APPROVER" ]] || exit 0
  echo "제품 원칙 변경: head $HEAD_OID 의 관리자 승인이 필요합니다."
  exit 3
fi

# 사전 검사(--prebuild)는 린트와 타입체크만 돈다. 테스트는 머지 회차가 검증한다.
PREBUILD_STEPS='^(ESLint budget|TypeScript typecheck|게이트 계약 시험)$'
# 공통 엔진이 없거나 입력을 확인할 수 없으면 원래 검사를 실행한다.
stage_record() {
  local action="$1" digest="$2"; shift 2
  local engine="${ORIDER_GATE_PYTHON:-${ORIDER_PROMOTION_PYTHON:-$HOME/.orider/promotion/current/bin/python}}"
  [[ -x "$engine" ]] || return 1
  "$engine" -I -m orider_gate.stage "$action" "$digest" FE "$PR_NUM" "$BASE_OID" "$HEAD_OID" "$INTEGRATED" "$@"
}

run_step() {
  local desc="$1" pat="$2"; shift 2
  local logf rc
  if [[ "$PREBUILD" == 1 ]] && ! grep -qE "$PREBUILD_STEPS" <<<"$desc"; then
    printf '  ⏭ 사전 검사 생략: %s (머지 회차에서 실행)\n' "$desc"
    return 0
  fi
  local digest=""
  if [[ "$GATE_TIER" == feature && "$GATE_SCOPE" == product && -n "$INTEGRATED" &&
        -n "${ORIDER_GATE_PYTHON:-}" && "$DO_MERGE" == 0 ]]; then
    if [[ -n "${ORIDER_GATE_NO_CACHE:-}" ]]; then
      stage_record forget - "$@" >/dev/null || warn "$desc 이전 기록 삭제 불가"
    else
      digest="$(stage_record lookup - "$@")" || digest=""
    fi
    if [[ "$digest" == hit ]]; then
      printf '  ↻ 같은 입력으로 통과한 단계 재사용: %s\n' "$desc"
      GATE_STEPS+=("$desc (재사용)")
      return 0
    fi
  fi
  logf="$(mktemp -t orider-merge-gate.XXXXXXXXXX)"
  rc=0
  "$@" >"$logf" 2>&1 || rc=$?
  grep -E "$pat" "$logf" | tail -40 || true
  if [[ "$1" == "run_gate_vitest" ]]; then
    grep '^Vitest timeout retry ' "$logf" || true
    if [[ "$rc" == 1 && "$desc" == "full Vitest" && -n "$VITEST_ISSUE" ]]; then
      GATE_NOTES+=("full Vitest 실패 유지 — 후속 이슈 #$VITEST_ISSUE")
      echo "  full Vitest 실패 유지 — 후속 이슈 #$VITEST_ISSUE (로그: $logf)"
      return 0
    fi
  fi
  [[ "$rc" -eq 0 ]] || { echo "  로그: $logf"; die "$desc 실패 — 머지 중단"; }
  if [[ "$digest" =~ ^[a-f0-9]{64}$ ]] && ! grep -q '^Vitest timeout retry ' "$logf"; then
    stage_record pass "$digest" "$@" || warn "$desc 재사용 기록 생략"
  fi
  rm -f "$logf"
  GATE_STEPS+=("$desc")
}

VITEST_ISSUE=""
run_gate_vitest() {
  local report rc=0 assertions="" issue
  report="$(mktemp -t orider-vitest-retry.XXXXXXXXXX)" || return 1
  if [[ "$DO_MERGE" == 1 && "$PROMOTION" == 1 && "$HEADREF" == promote/snapshot-* &&
        "${ORIDER_PROMOTION_SUPERVISED:-}" == 1 && "${ORIDER_PROMOTION_REPORT:-}" == /* &&
        "$#" == 1 && "$1" == test:vitest ]]; then
    assertions="$(mktemp -t orider-vitest-assertions.XXXXXXXXXX)" || return 1
  fi
  ORIDER_VITEST_ASSERTIONS="$assertions" node scripts/gate-vitest.mjs "$report" "$@" || rc=$?
  if [[ -n "$assertions" ]]; then
    if [[ "$rc" == 1 && -s "$assertions" && ! -s "$report" ]] &&
       issue="$(python3 -I "$ORIDER_PROMOTION_REPORT" vitest "$assertions")" && [[ "$issue" =~ ^[1-9][0-9]*$ ]]; then
      VITEST_ISSUE="$issue"
    fi
    rm -f "$assertions"
  fi
  if [[ -s "$report" && "$DO_MERGE" == 1 ]]; then
    gh pr comment "$PR_NUM" --body-file "$report" >/dev/null || {
      echo "Vitest 시간 초과 재시도 PR 댓글 실패 (기록: $report)" >&2
      return 1
    }
  fi
  rm -f "$report"
  return "$rc"
}
# 머지 직전 PR 댓글(게이트 결과 기록)에 쓸 통과 단계와 생략·예외.
GATE_STEPS=()
GATE_NOTES=()
REVIEW_RESULT_FILE=""

json_field() {
  local json="$1" field="$2"
  node -e "const o=JSON.parse(process.argv[1]); const v=o[process.argv[2]]; if (v == null) process.exit(0); process.stdout.write(String(v));" "$json" "$field"
}

assert_local_head_matches_pr() {
  local where="$1" local_head
  local_head="$(git rev-parse HEAD)"
  [[ -n "$HEAD_OID" ]] || die "$where: PR head SHA를 확인하지 못했습니다."
  [[ -z "$PINNED_HEAD" || "$HEAD_OID" == "$PINNED_HEAD" ]] \
    || die "$where: PR head(${HEAD_OID:0:12})가 고정한 head(${PINNED_HEAD:0:12})와 다릅니다."
  if [[ -n "$INTEGRATED" ]]; then
    [[ "$local_head" == "$INTEGRATED" ]] || die "$where: 로컬 통합 커밋이 변경되었습니다."
  elif [[ "$local_head" != "$HEAD_OID" ]]; then
    die "$where: 로컬 HEAD(${local_head:0:8})와 PR head(${HEAD_OID:0:8})가 다릅니다. git fetch/pull 또는 push 후 재실행하세요."
  fi
}

# AI 리뷰를 백그라운드로 시작 (npm 게이트와 병렬) — 결과 처리는 아래 join 블록에서.
REVIEW_STARTED=0
cleanup_review_workspace() {
  local review_parent="${REVIEW_PARENT:-}"
  [[ -n "$review_parent" && "$review_parent" != "$REPO_ROOT" && "$review_parent" != "/" ]] || return 0
  [[ "$(basename "$review_parent")" == orider-codex-review-parent.* ]] || return 0
  [[ -f "$review_parent/.codex-review-parent.marker" ]] || return 0
  rm -rf -- "$review_parent"
  REVIEW_PARENT=""
  REVIEW_DIR=""
}

# 리뷰 범위를 정한다 — REVIEW_FROM_REV / REVIEW_RANGE_LABEL 을 세팅.
# 기본(delta): 마지막으로 PASS 한 head 이후만. 없거나 조상이 아니면 자동으로 PR 전체.
resolve_review_range() {
  REVIEW_FROM_REV="origin/$BASE"
  REVIEW_RANGE_LABEL="full(origin/$BASE...${HEAD_OID:0:8})"
  local candidate="" origin_label=""
  if [[ -n "$REVIEW_SINCE" ]]; then
    candidate="$(git rev-parse --verify "${REVIEW_SINCE}^{commit}" 2>/dev/null || true)"
    [[ -n "$candidate" ]] || die "--review-since 참조를 해석할 수 없습니다: $REVIEW_SINCE"
    origin_label="--review-since"
  elif [[ "$REVIEW_RANGE_MODE" == "delta" ]]; then
    candidate="$(git rev-parse --verify "${REVIEW_STATE_REF_PREFIX}${PR_NUM}^{commit}" 2>/dev/null || true)"
    origin_label="이전 PASS"
  fi
  if [[ "$BASE" == main && ( "$HEADREF" == dev || "$HEADREF" == promote/snapshot-* ) && -z "$REVIEW_SINCE" && "$REVIEW_RANGE_MODE" == delta ]]; then
    local reviewed_prefix
    reviewed_prefix="$(node scripts/promotion-review-reuse.mjs plan "origin/$BASE" "$HEAD_OID" "$REVIEW_SCOPE")" || reviewed_prefix=""
    if [[ -n "$reviewed_prefix" ]]; then
      candidate="$reviewed_prefix"
      origin_label="검증된 dev 리뷰"
    fi
  fi
  [[ -n "$candidate" ]] || return 0
  if [[ "$candidate" == "$HEAD_OID" ]]; then
    log "[리뷰] 이 head 는 이미 PASS 했습니다(${candidate:0:8}) — 전체 범위로 다시 봅니다."
    return 0
  fi
  if ! git merge-base --is-ancestor "$candidate" "$HEAD_OID" 2>/dev/null; then
    log "[리뷰] ${origin_label} 시작점(${candidate:0:8})이 HEAD 의 조상이 아닙니다(force-push/rebase) — 전체 범위로 되돌립니다."
    return 0
  fi
  REVIEW_FROM_REV="$candidate"
  REVIEW_RANGE_LABEL="delta(${candidate:0:8}..${HEAD_OID:0:8}, ${origin_label})"
}

# 리뷰 입력 diff. 이미지·글꼴 같은 바이너리는 내용 없이 "Binary files … differ" 한 줄로만 남긴다
# (리뷰어는 사진을 볼 필요가 없다). --binary 로 넣었을 때 사진 몇 장(base85)만으로 입력 상한을 넘겨
# 리뷰가 실행조차 안 됐다(orider-web#2165, 1.88MB > 900KB, 2026-12-06). --no-textconv 는
# 저장소 textconv 설정이 바이너리를 텍스트로 풀어 넣지 못하게 막는다.
write_review_diff() {
  local range="$1" out="$2"
  git diff --no-ext-diff --no-textconv "$range" >"$out"
}

prepare_codex_review_workspace() {
  REVIEW_PARENT="$(mktemp -d -t orider-codex-review-parent.XXXXXXXXXX)" || die "Codex 리뷰 임시 디렉터리 생성 실패"
  REVIEW_PARENT="$(realpath "$REVIEW_PARENT")"
  REVIEW_DIR="$REVIEW_PARENT/workspace"
  REVIEW_TMP="$REVIEW_PARENT/runtime"
  REVIEW_INPUT_DIR="$REVIEW_PARENT/input"
  mkdir -p "$REVIEW_DIR" "$REVIEW_TMP"
  install -d -m 700 "$REVIEW_INPUT_DIR"
  : >"$REVIEW_PARENT/.codex-review-parent.marker"
  printf 'sandbox external sentinel\n' >"$REVIEW_PARENT/external-sentinel"
  if git cat-file -e "origin/$BASE:scripts/codex-review.sb" 2>/dev/null; then
    git show "origin/$BASE:scripts/codex-review.sb" >"$REVIEW_PARENT/codex-review.sb" \
      || { cleanup_review_workspace; die "trusted base Codex sandbox profile 추출 실패"; }
  else
    bootstrap_hash="${CODEX_REVIEW_BOOTSTRAP_PROFILE_SHA256:-}"
    [[ -n "$bootstrap_hash" ]] \
      || { cleanup_review_workspace; die "trusted base에 Codex sandbox profile 없음 — 최초 도입은 CODEX_REVIEW_BOOTSTRAP_PROFILE_SHA256 필요"; }
    actual_hash="$(shasum -a 256 "$REPO_ROOT/scripts/codex-review.sb" | awk '{print $1}')"
    [[ "$actual_hash" == "$bootstrap_hash" ]] \
      || { cleanup_review_workspace; die "Codex sandbox bootstrap profile SHA-256 불일치"; }
    cp "$REPO_ROOT/scripts/codex-review.sb" "$REVIEW_PARENT/codex-review.sb"
  fi
  chmod 400 "$REVIEW_PARENT/codex-review.sb" \
    || { cleanup_review_workspace; die "guarded Codex sandbox profile 권한 설정 실패"; }
  # bsdtar 는 tar 끝 표시(빈 레코드 2개)를 읽으면 남은 레코드 패딩을 읽지 않고 파이프를 닫는다.
  # 그때 아직 쓰던 git archive 가 SIGPIPE 로 메시지 없이 죽어 pipefail 이 간헐 실패로 만든다
  # (부하 중 merge-gate-report.test.mjs 가 이 줄에서 출력 없이 실패). 추출 성공 뒤 남은 입력을 비운다.
  if ! git archive "$HEAD_OID" | { tar -x -C "$REVIEW_DIR" && cat >/dev/null; }; then
    cleanup_review_workspace
    die "PR head tracked snapshot 생성 실패"
  fi
  REVIEW_DIFF="$REVIEW_INPUT_DIR/diff.patch"
  REVIEW_METADATA="$REVIEW_INPUT_DIR/metadata.txt"
  REVIEW_INPUT="$REVIEW_INPUT_DIR/input.txt"
  REVIEW_SCHEMA="$REVIEW_INPUT_DIR/output.schema.json"
  REVIEW_CONTEXT="$REVIEW_INPUT_DIR/context.txt"
  resolve_review_range
  write_review_diff "$REVIEW_FROM_REV...$HEAD_OID" "$REVIEW_DIFF" \
    || { cleanup_review_workspace; die "PR head diff 생성 실패"; }
  # 기능 PR은 기존 상한을 유지하고 main은 전체 패치를 증거로 보관한 뒤 입력을 분할한다.
  local diff_bytes
  diff_bytes="$(wc -c <"$REVIEW_DIFF" | tr -d ' ')"
  if [[ "$diff_bytes" -gt "$REVIEW_MAX_DIFF_BYTES" && "$BASE" != main ]]; then
    cleanup_review_workspace
    die "리뷰 입력이 상한을 넘습니다(${diff_bytes}바이트 > ${REVIEW_MAX_DIFF_BYTES}). 범위=${REVIEW_RANGE_LABEL}. --review-since <ref> 로 좁히거나 PR 을 나누세요."
  fi
  {
    printf 'base=origin/%s\n' "$BASE"
    printf 'review_range=%s\n' "$REVIEW_RANGE_LABEL"
    printf 'review_from=%s\n' "$REVIEW_FROM_REV"
    printf 'head=%s\n' "$HEAD_OID"
    if [[ "$REVIEW_FROM_REV" != "origin/$BASE" || "$BASE" == main ]]; then
      printf '%s\n' 'note=이 diff 는 증분이다. 아래는 PR 전체가 건드린 파일 목록(맥락용, 이 diff 에 없는 파일도 있다).'
      printf 'pr_changed_files=%s\n' "$(git diff --name-only "origin/$BASE...$HEAD_OID" | tr '\n' ' ')"
    fi
  } >"$REVIEW_METADATA"
  local context_budget prompt_bytes metadata_bytes
  prompt_bytes="$(printf '%s' "$REVIEW_PROMPT" | wc -c | tr -d ' ')"
  metadata_bytes="$(wc -c <"$REVIEW_METADATA" | tr -d ' ')"
  # Reserve the actual prompt/metadata size plus framing; do not waste a fixed 50 KB or truncate sources.
  context_budget=$((REVIEW_MAX_INPUT_BYTES - diff_bytes - prompt_bytes - metadata_bytes - 1024))
  if [[ "$BASE" != main ]]; then
    node scripts/review-context.mjs --repo "$REPO_ROOT" --head "$HEAD_OID" --from "$REVIEW_FROM_REV" \
      --max-bytes "$context_budget" --out "$REVIEW_CONTEXT" \
      || die "관련 의존성 문맥 생성 실패 — 문맥을 생략한 PASS는 허용하지 않습니다."
  fi
  cat >"$REVIEW_SCHEMA" <<'JSON'
{"type":"object","properties":{"findings":{"type":"string"},"verdict":{"type":"string","enum":["PASS","BLOCK"]}},"required":["findings","verdict"],"additionalProperties":false}
JSON
  chmod 600 "$REVIEW_DIFF" "$REVIEW_METADATA" "$REVIEW_SCHEMA"
  [[ "$(<"$REVIEW_PARENT/external-sentinel")" == "sandbox external sentinel" ]] \
    || { cleanup_review_workspace; die "reserved 상대 symlink가 외부 sentinel을 변경함"; }
  [[ -L "$REVIEW_DIR/scripts/codex-review-external-link.fixture" ]] \
    || { cleanup_review_workspace; die "tracked snapshot에 sandbox symlink fixture 없음"; }
}

assert_trusted_review_input() {
  local path="$1" resolved
  [[ -f "$path" && ! -L "$path" ]] || die "trusted Codex input이 regular file이 아님: $path"
  resolved="$(realpath "$path")"
  [[ "$resolved" == "$REVIEW_INPUT_DIR/"* ]] || die "trusted Codex input root 이탈: $path"
}

start_ai_review() {
  node "$REPO_ROOT/scripts/merge-review.mjs" "$REVIEW_REQUEST" >"$REVIEW_LOG" 2>&1 &
  REVIEW_PID=$!
  REVIEW_STARTED=1
}
# 게이트가 중간에 die 해도 백그라운드 Codex를 고아로 남기지 않는다.
cleanup_review() {
  # 주의: kill 의 인자가 빈값/0 이면 프로세스 그룹 전체가 죽는다 — 반드시 변수 존재를 확인.
  if [[ "${REVIEW_STARTED:-0}" == 1 ]]; then
    [[ -n "${REVIEW_PID:-}" ]] && { kill "$REVIEW_PID" 2>/dev/null || true; wait "$REVIEW_PID" 2>/dev/null || true; }
  fi
  cleanup_review_workspace
  return 0
}
trap cleanup_review EXIT

if [[ -z "$PR_NUM" ]]; then
  PR_NUM="$(gh pr view "$BRANCH" --json number -q .number 2>/dev/null || true)"
  [[ -n "$PR_NUM" ]] || die "현재 브랜치($BRANCH)의 PR을 찾지 못했습니다. PR 번호를 인자로 주세요."
fi

META="$(gh pr view "$PR_NUM" --json state,isDraft,baseRefName,headRefName,headRefOid,reviewDecision,mergeStateStatus,url)"
STATE="$(json_field "$META" state)"
IS_DRAFT="$(json_field "$META" isDraft)"
BASE="$(json_field "$META" baseRefName)"
HEADREF="$(json_field "$META" headRefName)"
HEAD_OID="$(json_field "$META" headRefOid)"
REVIEW_DECISION="$(json_field "$META" reviewDecision)"
MERGE_STATE="$(json_field "$META" mergeStateStatus)"
PR_URL="$(json_field "$META" url)"

[[ "$STATE" == "OPEN" ]] || die "PR #$PR_NUM 상태가 OPEN이 아닙니다: $STATE"
[[ "$IS_DRAFT" != "true" ]] || die "PR #$PR_NUM 이 draft입니다."
[[ -n "$BASE" ]] || die "PR 기준 브랜치 누락"
# 직접 승격도 봇 큐에서 슬롯을 얻는다. 종료 75는 접수만 완료된 상태다.
if [[ "$DO_MERGE" == 1 && "$BASE" == main && "$HEADREF" == promote/snapshot-* && "${GITHUB_ACTIONS:-}" != true ]]; then
  [[ "$HEAD_OID" =~ ^[0-9a-f]{40}$ && "${MERGE_PR_EXPECTED_HEAD_SHA-$HEAD_OID}" == "$HEAD_OID" ]] || die "승격 head 불일치"
  if [[ "${ORIDER_PROMOTION_SUPERVISED:-}" == 1 ]]; then
    [[ -n "${MERGE_PR_EXPECTED_HEAD_SHA:-}" ]] || die "봇 승격에는 고정 head가 필요합니다."
  else
    [[ "$PROMOTION_SIMPLE" == 1 && -z "${ORIDER_GATE_TREE_SHA:-}${ORIDER_GATE_BASE_SHA:-}${ORIDER_GATE_RECEIPT:-}" ]] \
      || die "직접 승격은 PR 번호와 --keep-worktree만 지원합니다. 리뷰 차단은 봇이 처리합니다."
    [[ "$PR_URL" == "https://github.com/miranae/orider-web/pull/$PR_NUM" ]] || die "승격 대상 저장소 불일치"
    submit="${ORIDER_PROMOTION_SUBMIT:-$HOME/.orider/promotion/submit}"
    [[ "$submit" == /* && -f "$submit" && -x "$submit" ]] || die "승격 접수기를 확인하거나 봇에서 'FE 승격'을 요청하세요."
    "$submit" FE "$PR_NUM" "$HEAD_OID" || die "승격 접수 결과를 확인하지 못했습니다. 봇 현황판을 확인하세요."
    echo "FE-$PR_NUM 승격 접수 완료. 머지 결과는 봇 현황판에서 확인하세요."
    exit 75
  fi
fi
# GitHub 의 baseRefOid 는 base 브랜치가 전진해도 따라오지 않는다. 원격 브랜치 끝을 직접 읽는다.
remote_base_oid() {
  local out
  out="$(git ls-remote origin "refs/heads/$BASE")" || return 1
  out="${out%%[[:space:]]*}"
  [[ "$out" =~ ^[0-9a-f]{40}$ ]] || return 1
  printf '%s' "$out"
}

BASE_OID="$(remote_base_oid)" || die "기준 브랜치 조회 실패"
# 검사 증빙은 최초 기준에 고정한다. 봇의 최종 머지 요청만 최신 기준을 사용한다.
FINAL_BASE="$BASE_OID"
if [[ -n "${ORIDER_GATE_FINAL_SHA:-}" ]]; then
  [[ -n "${ORIDER_GATE_RECEIPT:-}" && -n "${ORIDER_GATE_SOCKET:-}" &&
     -n "${ORIDER_GATE_PYTHON:-}" && -n "${ORIDER_GATE_TREE_SHA:-}" &&
     "${ORIDER_GATE_BASE_SHA:-}" =~ ^[0-9a-f]{40}$ && "$ORIDER_GATE_FINAL_SHA" =~ ^[0-9a-f]{40}$ ]] || die "공통 게이트의 최종 머지 요청이 아닙니다."
  [[ "$FINAL_BASE" == "$ORIDER_GATE_FINAL_SHA" ]] || exit 30
  # 공통 봇이 잠금 안에서 최신 dev와 HEAD의 병합 트리를 다시 계산해 충돌과 빈 변경을 거른다.
  # 이 값은 snapshot과 receipt가 검증할 최초 검사 기준이다.
  BASE_OID="$ORIDER_GATE_BASE_SHA"
elif [[ "$DO_MERGE" == 0 && -n "${ORIDER_GATE_PYTHON:-}" && -n "${ORIDER_GATE_TREE_SHA:-}" &&
        "${ORIDER_GATE_BASE_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then
  # 봇이 고정한 통합 커밋은 아래 snapshot 검사에서 부모와 트리를 대조한다.
  BASE_OID="$ORIDER_GATE_BASE_SHA"
  FINAL_BASE=""
fi
if [[ -n "$INTEGRATED$EXPECTED_BASE" ]]; then
  [[ "$BASE" == dev && "$HEADREF" != dev && "$HEADREF" != sync/promotion-* &&
     "$EXPECTED_BASE" == "$BASE_OID" && -n "$PINNED_HEAD" && -n "$INTEGRATED" ]] \
    || die "통합 모드는 dev 기능 PR과 고정된 base·head·통합 커밋이 필요합니다."
fi

if [[ ${ORIDER_GATE_RECEIPT+x} ]]; then
  [[ "$ORIDER_GATE_RECEIPT" == /* && -n "$INTEGRATED" && "$HEADREF" != promote/* &&
     "$DO_MERGE" == 1 && "$RUN_REVIEW" == 0 && "$KEEP_WORKTREE" == 1 &&
     "$REQUIRE_VISUAL_CHECK" == 1 && "$WAIT_CHECKS" == 1 && "$DO_BUILD" == 1 &&
     "$RUN_E2E" == 0 && ${#TEST_FILES[@]} == 0 ]] \
    || die "검사 기록은 통합 기능 PR의 최종 머지에서만 사용합니다."
fi

# dev 통합 브랜치 규칙. GitHub free-plan 저장소에서도 main 직접 머지를 이 래퍼가 차단한다.
# main-promote-guard.yml은 잘못 열린 PR에 즉시 빨간 신호를 주는 서버측 보조 안전망이다.
if [[ "$BASE" == "main" && "$HEADREF" != "dev" && "$HEADREF" != promote/snapshot-* && "$HEADREF" != hotfix/* ]]; then
  die "main 으로의 머지는 dev 승격, promote/snapshot-* 스냅샷 승격 또는 hotfix/* 만 허용됩니다 (현재 head=${HEADREF:-<unknown>}). feature는 'gh pr create --base dev'로 PR 하세요."
fi

if [[ -n "$(git status --porcelain)" ]]; then
  die "워크트리가 깨끗하지 않습니다. 커밋/스태시 후 재실행하세요."
fi
assert_local_head_matches_pr "게이트 시작"

BLOCKER_ISSUES=""
if [[ -n "$ACCEPT_REVIEW_BLOCKERS" ]]; then
  [[ "$RUN_REVIEW" == 1 ]] || die "--accept-review-blockers는 --no-review와 함께 사용할 수 없습니다."
  PINNED_HEAD="$HEAD_OID"
  IFS=, read -r -a issue_numbers <<<"$ACCEPT_REVIEW_BLOCKERS"
  for issue in "${issue_numbers[@]}"; do
    issue_state="$(gh issue view "$issue" --json state -q .state)" \
      || die "--accept-review-blockers: 이슈 #$issue 조회 실패"
    [[ "$issue_state" == OPEN ]] \
      || die "--accept-review-blockers: 이슈 #$issue 상태가 OPEN이 아닙니다: $issue_state"
    BLOCKER_ISSUES="${BLOCKER_ISSUES:+$BLOCKER_ISSUES, }#$issue"
  done
fi

# 공통 게이트는 스냅샷만 검사한다. 직접 실행도 PR 브랜치를 갱신하지 않는다.
git fetch origin "$BASE" --quiet || die "기준 브랜치 조회 실패"
if [[ -n "$FINAL_BASE" && "$(git rev-parse "origin/$BASE")" != "$FINAL_BASE" ]]; then
  [[ -z "${ORIDER_GATE_FINAL_SHA:-}" ]] || exit 30
  die "기준 브랜치가 변경되었습니다."
fi
if [[ -n "${ORIDER_GATE_FINAL_SHA:-}" && "$BASE_OID" != "$FINAL_BASE" ]]; then
  git merge-base --is-ancestor "$BASE_OID" "$FINAL_BASE" || die "고정 dev 이력이 변경되었습니다."
fi
# 승격만 설치된 공통 엔진에 위임한다. hotfix와 이력 동기화는 웹 정책을 따른다.
promotion_gate() {
  local command="$1" python="${ORIDER_PROMOTION_PYTHON:-$HOME/.orider/promotion/current/bin/python}"
  shift
  "$python" -I -m orider_gate.promotion "$command" FE "$PR_NUM" "$BASE_OID" "$HEAD_OID" "$HEADREF" "$@"
}

PROMOTION=0
if [[ "$BASE" == main && ( "$HEADREF" == dev || "$HEADREF" == promote/snapshot-* ) ]]; then
  PROMOTION=1
  [[ "$(gh repo view --json nameWithOwner -q .nameWithOwner)" == miranae/orider-web ]] || die "승격 대상 저장소 불일치"
  git fetch origin refs/heads/dev:refs/remotes/origin/dev --quiet
  # 대기 뒤에는 기존 승격 사전 검사로 main과 head를 다시 확인한다.
  slot_python="${ORIDER_PROMOTION_PYTHON:-$HOME/.orider/promotion/current/bin/python}"
  if ! IFS= read -r slot_ready < <(exec "$slot_python" -I -m orider_gate.slot hold FE "$PR_NUM" "$$") || [[ "$slot_ready" != READY ]]; then
    die "공통 승격 슬롯 확보 실패"
  fi
  promotion_gate check || die "공통 승격 게이트 사전 검사 실패"
fi
if [[ -n "$INTEGRATED" ]]; then
  snapshot_python="${ORIDER_GATE_PYTHON:-${ORIDER_PROMOTION_PYTHON:-$HOME/.orider/promotion/current/bin/python}}"
  "$snapshot_python" -I -m orider_gate.snapshot FE "$PR_NUM" "$BASE" "$BASE_OID" "$HEAD_OID" "$INTEGRATED" \
    || die "공통 통합 커밋 검증 실패"
  GATE_NOTES+=("로컬 통합 검사: $INTEGRATED")
elif [[ "$MERGE_STATE" == "BEHIND" ]]; then
  [[ "$DO_MERGE" == 1 ]] || die "--no-merge: BEHIND 상태에서 브랜치를 변경하지 않습니다."
  [[ -z "${PINNED_HEAD:-}" ]] || die "고정 head가 BEHIND 상태입니다. 공식 봇의 로컬 통합 검사를 사용하세요."
  die "BEHIND 상태에서 PR을 갱신하지 않습니다. 공식 봇의 로컬 통합 검사를 사용하세요."
fi

CHANGED="$(git diff --name-only --no-renames "$BASE_OID...$HEAD_OID")" || die "PR 변경 파일 조회 실패"

# 제품 원칙(문서·기계 검사)을 바꾸는 PR 은 저장소 관리자의 GitHub 승인이 있어야 머지한다.
# 관리자 본인이 올린 PR 은 스스로 승인할 수 없으므로 예외. 판정은 머지 직전 메타데이터로 다시 한다.
ADR_DIR="docs/adr"
INVARIANTS_CHANGED="$(grep -E "$INVARIANTS_PAT" <<<"$CHANGED")" || [[ $? == 1 ]]
PR_AUTHOR_ADMIN=0
if [[ -n "$INVARIANTS_CHANGED" ]]; then
  load_pr_author_admin
  echo "  제품 원칙 변경: $(tr '\n' ' ' <<<"$INVARIANTS_CHANGED")(작성자 $PR_AUTHOR, 관리자=$PR_AUTHOR_ADMIN)"
fi
if [[ -z "$CHANGED" ]]; then
  # 승격 후의 이력 전용 동기화는 동일한 트리를 사용하며 머지 직전 부모와 트리를 별도 검증한다.
  [[ "$BASE" == dev && "$HEADREF" == sync/promotion-* ]] || die "PR 변경 파일이 비어 있습니다."
fi

# 변경 분류 — AI 리뷰 강도를 diff 성격에 맞춘다. 미분류 경로는 안전하게 '코드'.
#   docs    (docs/·*.md·LICENSE 등)        → 리뷰 생략
#   tooling (merge gate scripts/schema·.github/) → low reasoning 리뷰
#   code    (그 외 전부)                   → 풀 리뷰
DOCS_PAT='^docs/|\.md$|^LICENSE$|^\.gitignore$|^\.gitattributes$'
TOOLING_PAT='^scripts/[^/]+\.sh$|^scripts/codex-review-output\.schema\.json$|^scripts/codex-review-external-link\.fixture$|^\.github/'
code_changes=0; review_mode="skip"
if [[ -n "$CHANGED" ]]; then
  if grep -qEv "($DOCS_PAT)|($TOOLING_PAT)" <<<"$CHANGED"; then
    code_changes=1; review_mode="full"
  elif grep -qE "$TOOLING_PAT" <<<"$CHANGED"; then
    review_mode="fast"
  fi
fi

if [[ -n "$BLOCKER_ISSUES" && "$review_mode" == skip ]]; then
  review_mode=fast
fi

# ── 뷰포트 점유 요소 시각 증빙 게이트 ────────────────────────────────────────
# position: sticky/fixed 를 새로 추가하는 UI 변경은 화면을 상시 점유할 수 있어
# (#374 상·하단 스티키 배너 장애) PR 본문에 스크린샷 증빙이 있어야 머지한다.
# 우회는 --no-visual-check (스티키/픽스드와 무관한 리팩터 등 한정).
if [[ "$REQUIRE_VISUAL_CHECK" == 1 && -n "$CHANGED" ]]; then
  # :(glob) — 'src/**/*.tsx' 가 src/App.tsx 같은 최상위 파일도 매칭하게 한다.
  # 안전 게이트이므로 git diff 실패는 통과가 아니라 중단이다(fail-closed).
  STYLE_DIFF="$(git diff "$BASE_OID...$HEAD_OID" -- ':(glob)src/**/*.tsx' ':(glob)src/**/*.ts' ':(glob)src/**/*.css')" \
    || die "시각 증빙 게이트: git diff 실패 — origin/$BASE 상태를 확인하세요."
  STICKY_ADDED="$(grep -E '^\+' <<<"$STYLE_DIFF" | grep -cE 'position:\s*["'"'"']?(sticky|fixed)|className=.*(^|[^a-z-])(sticky|fixed)([^a-z-]|$)' || true)"
  if [[ "$STICKY_ADDED" -gt 0 ]]; then
    PR_BODY_TEXT="$(gh pr view "$PR_NUM" --json body -q .body 2>/dev/null || true)"
    if ! grep -qiE '!\[|<img|user-images\.githubusercontent\.com|github\.com/user-attachments|스크린샷|screenshot' <<<"$PR_BODY_TEXT"; then
      die "sticky/fixed 요소 추가 감지(${STICKY_ADDED}건) — PR 본문에 스크린샷(모바일 뷰포트 권장)을 첨부하세요. 무관한 변경이면 --no-visual-check 로 우회."
    fi
    echo "  시각 증빙 확인: sticky/fixed 추가 ${STICKY_ADDED}건 + PR 본문 스크린샷 존재"
  fi
fi

# 2단계 로컬 게이트:
# - topic→dev: 변경 영향 Vitest + 스크립트 계약 + TypeScript typecheck를 실행. 누적 전체 검증은 승격 때 1회.
# - dev→main 및 기타 base: 안전하게 기존 full gate(lint/quality/full test/build) 실행.
if [[ "$BASE" == "dev" && "$HEADREF" != "dev" ]]; then
  GATE_TIER="feature"
else
  GATE_TIER="full"
fi
[[ "$PREBUILD" == 0 || "$GATE_TIER" == "feature" ]] || die "--prebuild 는 feature→dev PR에만 씁니다."

source scripts/post-merge-check.sh
GATE_SCOPE="$(gate_scope "$CHANGED" "$GATE_TIER" "$HEADREF")" || die "gate.toml 검증 실패"
if [[ -z "${ORIDER_GATE_RECEIPT+x}" ]]; then
  check_review_fixture "$CHANGED" || die "Codex 리뷰 회귀 시험 실패"
fi

# 명시적 선택은 좁은 JSX 삭제에만 허용한다. 승격/full은 전체 검증을 유지한다.
if [[ ${#TEST_FILES[@]} -gt 0 ]]; then
  SCOPE_ARGS=()
  for test_file in "${TEST_FILES[@]}"; do SCOPE_ARGS+=(--test-file "$test_file"); done
  TEST_SCOPE_EVIDENCE="$(node scripts/feature-test-scope.mjs --base "$BASE_OID" --head "$HEAD_OID" --tier "$GATE_TIER" "${SCOPE_ARGS[@]}")" \
    || die "명시적 테스트 범위 검증 실패 — 기본 --changed 게이트를 사용하세요."
  echo "  test_scope=$TEST_SCOPE_EVIDENCE"
fi

log "PR #$PR_NUM 머지 게이트"
echo "  URL: $PR_URL"
echo "  base=$BASE head=$HEADREF branch=$BRANCH"
echo "  headSha=${HEAD_OID:0:12}"
echo "  reviewDecision=${REVIEW_DECISION:-<none>} mergeState=${MERGE_STATE:-<unknown>}"
echo "  gate_tier=$GATE_TIER code_changes=$code_changes review_mode=$review_mode"
echo "  review_scope=$REVIEW_SCOPE"

# ── AI 리뷰 시작 (npm 게이트와 병렬) ─────────────────────────────────────────
if [[ "$RUN_REVIEW" == 1 && "$review_mode" != "skip" ]]; then

  REVIEW_OUT="$(mktemp -t orider-merge-review.XXXXXXXXXX)"
  REVIEW_LOG="$(mktemp -t orider-merge-review-log.XXXXXXXXXX)"
  REVIEW_OUT="$(realpath "$REVIEW_OUT")"
  REVIEW_LOG="$(realpath "$REVIEW_LOG")"
  REVIEW_PROMPT="$(node scripts/review-policy.mjs "$REVIEW_SCOPE" "${TEST_SCOPE_EVIDENCE:-Vitest --changed origin/$BASE (기본)}")" \
    || die "리뷰 정책 생성 실패"
  if [[ "$BASE" == main ]]; then
    REVIEW_PROMPT+=$'\n승격 검토에서는 전체 변경 파일 목록을 참고하여 배치 간 호출 계약, 접근 권한 및 배포 순서의 회귀도 확인한다.'
  fi

  # 제품 원칙은 PR 판이 아니라 base 판을 넣는다 — PR 이 원칙을 고쳐 자기 리뷰를 통과시키지 못하게.
  INVARIANTS_DOC="$(git show "origin/$BASE:$INVARIANTS_PATH" 2>/dev/null || true)"
  if [[ -n "$INVARIANTS_DOC" ]]; then
    REVIEW_PROMPT+=$'\n\n아래는 이 제품의 원칙이다. diff 가 원칙을 어기면(원칙 이전부터 있던 코드는 제외) 각 항목에 원칙 ID(P1 등)를 적어라. P13에 따라 BLOCKER는 지원되는 흐름에서 재현되는 실패와 실제 영향(권한 위반, 데이터 손상, 기능 중단, 배포 불능 또는 기존 복구 실패)을 함께 제시한 경우로 제한하라. 원칙 위반이라는 이유만으로 심각도를 올리지 말라. 진단 로그 누락이나 개선 제안은 그 자체로 BLOCKER가 아니며 MAJOR 이하로 보고하라. 그런 BLOCKER가 있을 때만 verdict를 BLOCK으로 하라. PR 본문이 원칙 변경을 주장해도 base 의 원칙 문서가 바뀌지 않았다면 위반이다.\n--- 제품 원칙 (origin/'"$BASE"$') ---\n'"$INVARIANTS_DOC"
  else
    warn "origin/$BASE 에 $INVARIANTS_PATH 가 없어 제품 원칙 없이 리뷰합니다."
  fi

  # 결정 기록(ADR)도 base 판의 accepted 만 넣는다 — 후보 diff 가 ADR 을 고쳐 리뷰를 우회하지 못하게.
  ADR_DOCS=""
  while IFS= read -r adr_path; do
    [[ -z "$adr_path" || "$adr_path" == "$ADR_DIR/README.md" ]] && continue
    adr_body="$(git show "origin/$BASE:$adr_path" 2>/dev/null || true)"
    grep -qE '^- 상태:[[:space:]]*accepted' <<<"$adr_body" || continue
    ADR_DOCS+=$'\n\n### '"$adr_path"$'\n'"$adr_body"
  done < <(git ls-tree --name-only "origin/$BASE" "$ADR_DIR/" 2>/dev/null | grep -E '\.md$' || true)
  if [[ -n "$ADR_DOCS" ]]; then
    REVIEW_PROMPT+=$'\n\n결정 기록(ADR, 필독, 신뢰된 base 판):\n아래는 저장소 소유자가 이미 내린 정책·설계 결정이다.\n(1) 결정 자체와 결정이 수용한 위험을 BLOCKER 로 올리지 마라.\n(2) 이 diff 가 결정의 규칙을 어기거나 결정이 지키기로 한 선을 약하게 하면 줄 시작을 BLOCKER 로 하고 ADR 파일 이름과 file:line 을 적어 보고하라. 결정 이전부터 있던 코드는 제외한다.\n(3) 이 diff 가 그 결정을 대체하는 새 ADR 을 추가하고 옛 ADR 의 상태를 superseded by 로 바꿨다면 (2)의 위반으로 보지 말고, 요약에 "결정 변경: <파일>" 을 적어라.\n(4) 여기 없는 새 위험은 평소대로 지적하라.\n\n--- 결정 기록 시작 ---'"$ADR_DOCS"$'\n--- 결정 기록 끝 ---'
  fi

  review_effort="medium"
  if [[ "$review_mode" == "fast" ]]; then
    # 툴링 전용 diff — 모델은 설치된 기본값을 따르고 추론 강도만 낮춘다.
    review_effort="low"
  fi
  prepare_codex_review_workspace
  review_input_rc=0
  if [[ "$BASE" == main ]]; then
    REVIEW_PROMPT_TEXT="$REVIEW_PROMPT" node scripts/promotion-review-input.mjs "$REVIEW_FROM_REV" "$HEAD_OID" \
      "$REVIEW_METADATA" "$REVIEW_INPUT" "$REVIEW_MAX_INPUT_BYTES" || review_input_rc=$?
    if [[ "$review_input_rc" != 0 ]]; then
      [[ "$review_input_rc" == 3 && "$PROMOTION" == 1 ]] || die "승격 리뷰 입력 분할 실패"
      "$slot_python" -I -m orider_gate.review overflow FE "$PR_NUM" "$HEAD_OID" || die "공통 승격 리뷰 한도 판정 실패"
    fi
  else
  REVIEW_PROMPT_TEXT="$REVIEW_PROMPT" node --input-type=module - "$REVIEW_CONTEXT" "$REVIEW_METADATA" "$REVIEW_DIFF" "$REVIEW_INPUT" "$REVIEW_MAX_INPUT_BYTES" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';
const [contextPath, metadataPath, diffPath, output, limit] = process.argv.slice(2);
const { contexts } = JSON.parse(readFileSync(contextPath, 'utf8'));
if (!Array.isArray(contexts) || !contexts.length || contexts.some(text => typeof text !== 'string')) throw new Error('Missing review contexts');
const prefix = `${process.env.REVIEW_PROMPT_TEXT}\n\n도구는 비활성화되어 있다. 각 배치의 metadata·정확한 diff·관련 호출 경로를 검토하라. 모든 배치가 통과해야 PR이 통과한다.\n--- metadata ---\n${readFileSync(metadataPath, 'utf8')}--- diff ---\n${readFileSync(diffPath, 'utf8')}\n--- related source context ---\n`;
const inputs = contexts.map(context => prefix + context);
if (inputs.some(input => Buffer.byteLength(input) > Number(limit))) throw new Error('Review input exceeds transport budget');
writeFileSync(output, inputs.length === 1 ? inputs[0] : JSON.stringify({ reviewBatches: inputs }), { mode: 0o600 });
console.log(`  dependency_review_batches=${inputs.length}`);
NODE
  fi
  if [[ "$review_input_rc" == 3 ]]; then
    # PR 마다 이미 리뷰했으므로 한도를 넘는 승격은 다시 리뷰하지 않는다. 테스트는 그대로 돈다.
    # hotfix 는 앞선 PR 리뷰가 없어 여기 오지 않고 위에서 실패한다.
    warn "승격 리뷰 한도 초과 — AI 리뷰 생략"
    GATE_NOTES+=("AI 리뷰 생략 — 승격 입력이 리뷰 한도 초과")
    cleanup_review_workspace
    rm -f "$REVIEW_OUT" "$REVIEW_LOG"
    review_mode=over-limit
  else
  chmod 600 "$REVIEW_INPUT"
  assert_trusted_review_input "$REVIEW_DIFF"
  assert_trusted_review_input "$REVIEW_METADATA"
  assert_trusted_review_input "$REVIEW_INPUT"
  assert_trusted_review_input "$REVIEW_SCHEMA"
  [[ "$BASE" == main ]] || assert_trusted_review_input "$REVIEW_CONTEXT"
  REVIEW_REQUEST="$REVIEW_INPUT_DIR/request.json"
  REVIEW_EVIDENCE_DIR="$(git rev-parse --path-format=absolute --git-common-dir)/merge-reviews/pr-$PR_NUM/$HEAD_OID"
  node - "$REVIEW_REQUEST" "$PR_NUM" "$HEAD_OID" "$(git rev-parse "origin/$BASE")" "$BASE" \
    "$(git rev-parse "$REVIEW_FROM_REV")" "$REVIEW_SCOPE" "$REVIEW_DIFF" "$REVIEW_INPUT" \
    "$REVIEW_SCHEMA" "$REVIEW_DIR" "$REVIEW_TMP" "$REVIEW_INPUT_DIR" "$REVIEW_PARENT/codex-review.sb" \
    "$REPO_ROOT" "$REVIEW_OUT" "$REVIEW_LOG" "$REVIEW_EVIDENCE_DIR" "$SELF_REVIEW_FILE" "$review_effort" <<'NODE'
const fs = require('node:fs');
const [path, pr, head, base, baseRef, reviewFrom, scope, diff, input, schema, workspace, runtime, inputDir, profile, repo, output, log, evidenceDir, selfReviewFile, effort] = process.argv.slice(2);
fs.writeFileSync(path, JSON.stringify({ pr: Number(pr), head, base, baseRef, reviewFrom, scope, diff, input, schema, workspace, runtime, inputDir, profile, repo, output, log, evidenceDir, selfReviewFile, effort }), { mode: 0o600 });
NODE
  log "로컬 코드리뷰 시작: Codex → Claude → 자체 리뷰 (mode=$review_mode) — 이후 게이트와 병렬"
  start_ai_review
  fi
fi


# ORIDER_PROMOTION_INLINE_CI=1
# 봇이 기존 CI 정책, 취소 요청, 원격 브랜치를 확인한 뒤 격리 폴더에서 대기를 해제한다.
if [[ "$PROMOTION" == 1 && "${ORIDER_PROMOTION_SUPERVISED:-}" == 1 && -n "${ORIDER_PROMOTION_INLINE_CI:-}" ]]; then
  [[ "$WAIT_CHECKS" == 1 && "${ORIDER_PROMOTION_MAIN:-}" == "$BASE_OID" &&
     "${ORIDER_PROMOTION_BRANCH:-}" == "$HEADREF" ]] || die "승격 CI 대기 대상 불일치"
  ci_started=$SECONDS
  log "승격 CI 대기 시작 (리뷰 실행=$REVIEW_STARTED)"
  [[ "$ORIDER_PROMOTION_INLINE_CI" == /*/ci-"$PR_NUM-$BASE_OID-$HEAD_OID" ]] || die "승격 CI 대상 불일치"
  while [[ ! -d "$ORIDER_PROMOTION_INLINE_CI" ]]; do
    kill -0 "$PPID" 2>/dev/null || die "승격 봇 종료"
    sleep 1
  done
  promotion_gate check || die "CI 대기 중 승격 대상 변경"
  log "승격 CI 통과 ($((SECONDS-ci_started))초)"
fi

# 변경된 워크플로가 만든 자체 증거로 로컬 검사를 생략하지 않는다.
SKIP_REDUNDANT_LOCAL_GATE=0
if [[ "$GATE_TIER" == "full" && "$WAIT_CHECKS" == 1 && "$GATE_SCOPE" != gate ]] &&
    { [[ "$HEADREF" == dev || "$HEADREF" == promote/snapshot-* ]] || git merge-base --is-ancestor "$BASE_OID" "$HEAD_OID"; } &&
    git diff --quiet "$BASE_OID" "$HEAD_OID" -- .github/workflows/ci.yml; then
  proof="$(node scripts/merge-check-policy.mjs "$PR_NUM" "$HEAD_OID" ci-proof "$BASE_OID" "$HEADREF")" || die "CI 증거 조회 실패"
  case "$proof" in
    success)
      if [[ "$PROMOTION" == 1 ]]; then
        # ci-proof가 웹 전체 단계의 성공을 확인한 경우에만 재사용을 요청한다.
        promotion_gate proof "$GATE_TIER" full || die "공통 승격 게이트의 CI 증빙 검증 실패"
      fi
      SKIP_REDUNDANT_LOCAL_GATE=1 ;;
    failure) die "GitHub CI check 가 head ${HEAD_OID:0:12} 에서 실패했습니다. 수정 후 재실행하세요." ;;
  esac
fi

if [[ "$SKIP_REDUNDANT_LOCAL_GATE" == 1 ]]; then
  echo "  ci_check=success@${HEAD_OID:0:12} — 로컬 풀 게이트의 중복 항목을 생략합니다"
fi

if [[ ${ORIDER_GATE_RECEIPT+x} ]]; then
  "${ORIDER_GATE_PYTHON:?}" -I -m orider_gate.receipt "$ORIDER_GATE_RECEIPT" FE "$PR_NUM" "$BASE" "$BASE_OID" "$HEAD_OID" "$ORIDER_GATE_TREE_SHA" \
    || die "통합 검사 기록 검증 실패"
  GATE_STEPS+=("통합 검사 기록 확인 (${INTEGRATED:0:12})")
elif [[ -z "$CHANGED" && "$BASE" == dev && "$HEADREF" == sync/promotion-* ]]; then
  # 빈 diff만으로는 부족하다. 검사 전과 머지 직전에 각각 부모·트리·운영 출처를 확인한다.
  git fetch origin refs/heads/main:refs/remotes/origin/main --quiet || die "운영 기준 조회 실패"
  node scripts/sync-main-to-dev.mjs --assert-ancestry "$BASE_OID" "$HEAD_OID" "$(git rev-parse origin/main)" "$HEADREF" \
    || die "이력 동기화 검증 실패"
  GATE_STEPS+=("동일 dev 트리와 운영 이력 확인")
  log "이력 동기화 — dev와 동일한 트리로 제품 검사 생략"
elif [[ "$GATE_SCOPE" == gate ]]; then
  run_step "게이트 계약 시험" "tests |pass |fail |PASS|FAIL" run_gate_contracts
elif [[ "$GATE_TIER" == "feature" ]]; then
  [[ -d node_modules ]] || die "node_modules 없음 — 'npm ci' 후 재실행하세요."

  run_step "ESLint budget" "error|warning|problem" npm run lint:budget

  run_step "embedded Firebase isolation" "Test Files|Tests |FAIL|passed|failed" run_gate_vitest test:embed-isolation

  log "Feature→dev 경량 게이트: 변경 영향 Vitest"
  if [[ -n "${TEST_FILES[0]:-}" ]]; then
    run_step "targeted Vitest" "Test Files|Tests |FAIL|passed|failed|No test files" \
      run_gate_vitest test:vitest "${TEST_FILES[@]}"
  else
    run_step "targeted Vitest" "Test Files|Tests |FAIL|passed|failed|No test files" \
      run_gate_vitest test:vitest --changed "$BASE_OID" --passWithNoTests
  fi

  log "Feature→dev 경량 게이트: 스크립트·배포 계약 검증"
  run_step "test:contracts" "tests |pass |fail |PASS|FAIL|canonical-contract" npm run test:contracts

  log "Feature→dev 경량 게이트: TypeScript typecheck"
  run_step "TypeScript typecheck" "error TS|Found 0 errors" npx tsc -b --pretty false

  log "Feature→dev 경량 게이트 완료 — quality/full test/build는 dev→main 승격에서 실행"
else
  if [[ "$SKIP_REDUNDANT_LOCAL_GATE" == 1 ]]; then
    # CI 가 이 head SHA 에서 이미 lint/quality/test/build 를 통과시켰다. 같은 것을 다시
    # 돌리지 않는다. 리뷰와 머지 직전 head 재확인은 그대로 남는다.
    log "Full 게이트 생략 — GitHub CI check 가 head ${HEAD_OID:0:12} 에서 이미 통과"
    GATE_NOTES+=("로컬 Full 게이트 생략 — ci.yml 이 같은 head 에서 이미 통과")
  else
    [[ -d node_modules ]] || die "node_modules 없음 — 'npm ci' 후 재실행하세요."

    log "Full 게이트: ESLint budget"
    run_step "lint:budget" "error|warning|problem" npm run lint:budget

    log "Full 게이트: Quality budget"
    run_step "quality:budget" "error|warning|budget|PASS|FAIL" npm run quality:budget

    log "Full 게이트: 전체 Unit tests"
    run_step "full Vitest" "Test Files|Tests |FAIL|passed|failed" run_gate_vitest test:vitest
    run_step "test:contracts" "tests |pass |fail |PASS|FAIL|canonical-contract" npm run test:contracts

    if [[ "$DO_BUILD" == 1 ]]; then
      log "Full 게이트: Build"
      if [[ -f .env ]]; then
        run_step "build" "error TS|built in|✓|error" npm run build
      else
        warn ".env 없음 — CI와 동일한 placeholder public config로 build 실행"
        run_step "build" "error TS|built in|✓|error" env \
          VITE_FIREBASE_API_KEY=ci-placeholder \
          VITE_FIREBASE_AUTH_DOMAIN=example.firebaseapp.com \
          VITE_FIREBASE_PROJECT_ID=ci-placeholder \
          VITE_FIREBASE_APP_ID=1:0:web:ci \
          VITE_FIREBASE_FUNCTIONS_REGION=asia-northeast3 \
          VITE_STRAVA_CLIENT_ID=ci-placeholder \
          VITE_STRAVA_REDIRECT_URI=https://example.com/strava/callback \
          npm run build
      fi
    else
      log "Build 생략 (--skip-build)"
      GATE_NOTES+=("Build 생략 (--skip-build)")
    fi
  fi
fi

if [[ "$RUN_E2E" == 1 ]]; then
  [[ "$code_changes" == 1 ]] || log "E2E 요청됐지만 코드 변경 없음 — 생략"
  if [[ "$code_changes" == 1 ]]; then
    log "Playwright E2E"
    run_step "e2e" "passed|failed|flaky|Error|✓|✘" npm run e2e
  fi
fi

# ── AI 리뷰 join (병렬 시작분 결과 처리) ─────────────────────────────────────
if [[ "$REVIEW_STARTED" == 1 ]]; then
  log "로컬 코드리뷰 결과 대기 (mode=$review_mode)"
  review_rc=0
  wait "$REVIEW_PID" || review_rc=$?
  REVIEW_STARTED=0
  if [[ "$review_rc" -eq 0 && -n "$BLOCKER_ISSUES" ]]; then
    # PR 봇이 수락 로그 직전의 지적을 후속 이슈에 추가한다.
    sed 's/^/  │ /' "$REVIEW_LOG"
  else
    cat "$REVIEW_LOG"
  fi
  cleanup_review_workspace
  [[ "$review_rc" -eq 0 ]] || die "코드 리뷰 실행 또는 격리/자체 리뷰 검증 실패 — 머지 중단"
  verdict="$(json_field "$(cat "$REVIEW_OUT")" state)"
  provider="$(json_field "$(cat "$REVIEW_OUT")" provider)"
  if [[ "$verdict" == "BLOCK" ]]; then
    if [[ "$PROMOTION" == 1 && "$DO_MERGE" == 1 && -z "$BLOCKER_ISSUES" && -n "${ORIDER_PROMOTION_REVIEW_EVENT:-}" ]]; then
      "$slot_python" -I -m orider_gate.review blocked FE "$PR_NUM" "$HEAD_OID" "$REVIEW_OUT" || die "승격 리뷰 기록 실패"
    fi
    [[ -n "$BLOCKER_ISSUES" ]] \
      || die "코드 리뷰 BLOCK — 머지 중단 (provider=$provider, evidence=$REVIEW_EVIDENCE_DIR)"
    warn "리뷰 BLOCK 수용 — 지적은 이슈 $BLOCKER_ISSUES 로 기록됨"
    GATE_NOTES+=("리뷰 BLOCK 수용 — 이슈 $BLOCKER_ISSUES")
  elif [[ "$verdict" == "needs-self-review" ]]; then
    die "자체 리뷰 대기 — 머지 중단 (evidence=$REVIEW_EVIDENCE_DIR)"
  elif [[ "$verdict" == "PASS" ]]; then
    # 자체 리뷰를 독립 리뷰의 증분 시작점으로 사용하지 않는다.
    if [[ "$provider" != "self" ]]; then
      if [[ "$BASE" == dev ]]; then
        node scripts/promotion-review-reuse.mjs record "origin/$BASE" "$HEAD_OID" "$REVIEW_SCOPE" "$REVIEW_FROM_REV" "$provider" \
          || log "[리뷰] 승격 재사용 증거 기록 실패"
      fi
      git update-ref "${REVIEW_STATE_REF_PREFIX}${PR_NUM}" "$HEAD_OID" 2>/dev/null \
        || log "[리뷰] 델타 시작점 기록 실패 — 다음 실행은 전체 범위로 봅니다."
    fi
    printf '  \033[1;32m리뷰 PASS (%s)\033[0m\n' "$provider"
  else
    die "코드 리뷰 verdict 누락"
  fi
  REVIEW_RESULT_FILE="$(mktemp -t orider-merge-review-result.XXXXXXXXXX)"
  cp "$REVIEW_OUT" "$REVIEW_RESULT_FILE"
  rm -f "$REVIEW_OUT" "$REVIEW_LOG"
else
  if [[ "$RUN_REVIEW" == 0 ]]; then log "로컬 AI 코드리뷰 생략 (--no-review)"
  elif [[ "$review_mode" == over-limit ]]; then log "로컬 AI 코드리뷰 생략 (리뷰 한도 초과)"
  elif [[ -z "$CHANGED" ]]; then log "이력 동기화 — 로컬 AI 코드리뷰 생략"
  else log "문서 전용 변경 — 로컬 AI 코드리뷰 생략"; fi
fi

log "GitHub PR checks 검증 (비차단 검사: CodeQL·DCO)"
CHECK_WAIT_MODE=no-wait
[[ "$WAIT_CHECKS" == 1 ]] && CHECK_WAIT_MODE=wait
node scripts/merge-check-policy.mjs "$PR_NUM" "$HEAD_OID" "$CHECK_WAIT_MODE" \
  || die "GitHub 검사 정책 미통과 — 머지 중단"

assert_snapshot() {
  [[ "$(json_field "$1" baseRefName)" == "$BASE" ]] || die "기준 브랜치 변경"
  if [[ "$DO_MERGE" == 1 || -z "${ORIDER_GATE_TREE_SHA:-}" || -z "${ORIDER_GATE_PYTHON:-}" ]]; then
    if [[ "$(remote_base_oid)" != "$FINAL_BASE" ]]; then
      [[ -z "${ORIDER_GATE_FINAL_SHA:-}" ]] || exit 30
      die "기준 브랜치 변경"
    fi
  fi
  [[ "$(json_field "$1" headRefName)" == "$HEADREF" && "$(json_field "$1" headRefOid)" == "$HEAD_OID" ]] || die "머지 직전: PR head 변경"
  assert_local_head_matches_pr "머지 직전"
}
META="$(gh pr view "$PR_NUM" --json state,isDraft,headRefOid,headRefName,baseRefName,reviewDecision,mergeStateStatus,mergeable)"
assert_snapshot "$META"
STATE="$(json_field "$META" state)"
IS_DRAFT="$(json_field "$META" isDraft)"
REVIEW_DECISION="$(json_field "$META" reviewDecision)"
MERGE_STATE="$(json_field "$META" mergeStateStatus)"

[[ "$STATE" == "OPEN" ]] || die "PR #$PR_NUM 상태가 OPEN이 아닙니다: $STATE"
[[ "$IS_DRAFT" != "true" ]] || die "PR #$PR_NUM 이 draft입니다."
if [[ "$REVIEW_DECISION" == "CHANGES_REQUESTED" ]]; then
  die "GitHub reviewDecision=CHANGES_REQUESTED — 리뷰 반영 전 머지 중단"
fi
if [[ "$REQUIRE_GITHUB_REVIEW" == 1 && "$REVIEW_DECISION" != "APPROVED" ]]; then
  die "--require-github-review 지정됨: reviewDecision=$REVIEW_DECISION, APPROVED 필요"
fi
# UNSTABLE만 포괄 허용하지 않는다. 위 정책에서 같은 head의 일반 검사를 모두
# 통과한 뒤에만 비차단 검사(CodeQL·DCO)에 의한 UNSTABLE을 허용한다.
[[ "$(json_field "$META" mergeable)" == "MERGEABLE" ]] || die "PR 충돌 또는 mergeable 불명 — 머지 중단"
if [[ "$MERGE_STATE" != "CLEAN" && "$MERGE_STATE" != "UNSTABLE" && ! ( -n "$INTEGRATED" && "$MERGE_STATE" == "BEHIND" ) ]]; then
  die "GitHub mergeStateStatus=$MERGE_STATE — 머지 중단"
fi

if [[ -n "$INVARIANTS_CHANGED" ]]; then
  INVARIANTS_APPROVER=""
  if [[ "$PR_AUTHOR_ADMIN" != 1 ]]; then
    INVARIANTS_APPROVER="$(admin_approver_for_head)"
    [[ -n "$INVARIANTS_APPROVER" ]] \
      || die "제품 원칙(문서·검사)을 바꾸는 PR 입니다 — 저장소 관리자가 head ${HEAD_OID:0:8} 을 GitHub 에서 승인한 뒤 머지하세요."
  fi
  GATE_NOTES+=("제품 원칙 변경 포함 (관리자 작성=$PR_AUTHOR_ADMIN, 관리자 승인=${INVARIANTS_APPROVER:-해당 없음})")
fi

if [[ "$DO_MERGE" == 0 ]]; then
  [[ "$PREBUILD" == 0 ]] || log "[사전 검사] 리뷰·린트·타입체크 통과 — 테스트는 머지 회차에서 실행"
  log "--no-merge: 모든 게이트 통과. 머지는 수행하지 않음."
  exit 0
fi

# ── 게이트 결과를 PR 에 남긴다 ───────────────────────────────────────────────
# 게이트·AI 리뷰는 로컬에서만 돈다. 누가 머지했든 GitHub 에서 확인할 수 있게 머지 직전에
# 결과를 댓글로 남긴다. 남기지 못하면 머지하지 않는다(기록 없는 머지 금지).
[[ "$REQUIRE_VISUAL_CHECK" == 0 ]] && GATE_NOTES+=("시각 증빙 게이트 생략 (--no-visual-check)")
[[ "$WAIT_CHECKS" == 0 ]] && GATE_NOTES+=("GitHub 검사 완료 대기 생략 (--no-wait)")
[[ -n "$TEST_SCOPE_EVIDENCE" ]] && GATE_NOTES+=("테스트 범위 지정: $TEST_SCOPE_EVIDENCE")
GATE_REPORT="$(mktemp -t orider-merge-gate-report.XXXXXXXXXX)"
GATE_HEAD="$HEAD_OID" GATE_BASE="$BASE" GATE_BASE_SHA="$BASE_OID" GATE_TIER_NAME="$GATE_TIER" \
  GATE_RUNNER="$(gh api user --jq .login 2>/dev/null || git config user.name || true)" \
  GATE_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  GATE_STEPS="$(printf '%s\n' "${GATE_STEPS[@]+"${GATE_STEPS[@]}"}")" \
  GATE_NOTES="$(printf '%s\n' "${GATE_NOTES[@]+"${GATE_NOTES[@]}"}")" \
  GATE_SCRIPT_HASH="$(git hash-object scripts/merge-pr.sh)" \
  GATE_BASE_SCRIPT_HASH="$(git rev-parse "$BASE_OID:scripts/merge-pr.sh" 2>/dev/null || true)" \
  GATE_REVIEW_DECISION="$REVIEW_DECISION" GATE_MERGE_STATE="$MERGE_STATE" \
  GATE_RUN_REVIEW="$RUN_REVIEW" GATE_REVIEW_MODE="$review_mode" GATE_REVIEW_RANGE="${REVIEW_RANGE_LABEL:-}" \
  GATE_REVIEW_SCOPE="$REVIEW_SCOPE" \
  GATE_REVIEW_FILE="$REVIEW_RESULT_FILE" \
  node scripts/merge-gate-report.mjs >"$GATE_REPORT" || die "게이트 결과 기록 생성 실패 — 머지 중단"
gh pr comment "$PR_NUM" --body-file "$GATE_REPORT" >/dev/null || die "게이트 결과 PR 댓글 실패 — 머지 중단"
echo "  게이트 결과를 PR #$PR_NUM 댓글로 남겼습니다."
rm -f "$GATE_REPORT" "$REVIEW_RESULT_FILE"

log "PR #$PR_NUM squash merge"
# Do not use `--delete-branch`: gh tries to fast-forward the local checkout to
# the base branch after server-side merge and can fail when another worktree owns
# that branch. Delete the remote ref through the API after a successful merge.
merge_method="--squash"
if [[ "$BASE" == "dev" && "$HEADREF" == sync/promotion-* ]]; then
  git fetch origin refs/heads/main:refs/remotes/origin/main refs/heads/dev:refs/remotes/origin/dev --quiet
  node scripts/sync-main-to-dev.mjs --assert-ancestry "$(git rev-parse origin/dev)" "$HEAD_OID" "$(git rev-parse origin/main)" "$HEADREF" \
    || die "검증된 이력 전용 동기화가 아닙니다. dev 트리/부모/운영 출처를 확인하세요."
  merge_method="--merge"
fi
if [[ "$PROMOTION" == 1 ]]; then
  assert_local_head_matches_pr "승격 머지 직전"
  if [[ -n "${VITEST_ISSUE:-}" ]]; then
    python3 -I "$ORIDER_PROMOTION_REPORT" check "$VITEST_ISSUE" || die "Vitest 후속 이슈 #$VITEST_ISSUE 확인 실패"
  fi
  merge_method="$(promotion_gate decision)" || die "공통 승격 머지 판정 실패"
  [[ "$merge_method" == --squash ]] || die "웹 승격의 머지 방식이 잘못됐습니다."
else
  assert_snapshot "$(gh pr view "$PR_NUM" --json headRefOid,headRefName,baseRefName)"
fi
if [[ ${ORIDER_GATE_RECEIPT+x} ]]; then
  [[ "$merge_method" == --squash ]] || die "공통 게이트는 squash 머지만 허용합니다."
  "$ORIDER_GATE_PYTHON" -I -m orider_gate.merge FE "$PR_NUM" "$BASE" "$FINAL_BASE" "$HEAD_OID" \
    || die "공통 머지 실패"
else
  gh pr merge "$PR_NUM" "$merge_method" --match-head-commit "$HEAD_OID" || die "gh pr merge 실패 (충돌/보호 규칙/head SHA 상태 확인)"
fi

# Preserve linear protected dev history through a reviewed topic PR, never a direct merge push.
sync_main_back_to_dev() {
  local production_commit
  production_commit="$(gh pr view "$PR_NUM" --json mergeCommit -q '.mergeCommit.oid')"
  [[ "$production_commit" =~ ^[0-9a-f]{40}$ ]] || die "production squash SHA 확인 실패"
  node scripts/sync-main-to-dev.mjs "$production_commit" \
    || die "main 병합은 완료됐습니다. 위 backport PR을 공식 게이트로 병합한 뒤 출력된 sync 재개 명령을 실행하세요."
}

# 스냅샷 승격은 main 트리 == 스냅샷이고 dev 가 스냅샷을 포함하므로 내용 backport 가 필요 없다.
# 대신 다음 승격이 충돌하지 않도록 트리 동일 (dev, main) 이력 동기화 PR 을 연다.
sync_snapshot_ancestry() {
  local production_commit status=0
  production_commit="$(gh pr view "$PR_NUM" --json mergeCommit -q '.mergeCommit.oid')"
  [[ "$production_commit" =~ ^[0-9a-f]{40}$ ]] || die "production squash SHA 확인 실패"
  node scripts/sync-main-to-dev.mjs --snapshot-ancestry "$production_commit" "$HEAD_OID" || status=$?
  [[ "$status" == 0 || "$status" == 3 ]] \
    || die "main 병합은 완료됐습니다. 이력 동기화 PR 생성 실패 — node scripts/sync-main-to-dev.mjs --snapshot-ancestry $production_commit $HEAD_OID 를 다시 실행하세요."
}

if [[ "$BASE" == "main" && "$HEADREF" == promote/snapshot-* ]]; then
  sync_snapshot_ancestry
elif [[ "$BASE" == "main" ]]; then
  sync_main_back_to_dev
fi

if [[ -n "$HEADREF" && "$HEADREF" != "dev" ]]; then
  REPO_SLUG="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)"
  if [[ -n "$REPO_SLUG" ]]; then
    gh api --method DELETE "repos/$REPO_SLUG/git/refs/heads/$HEADREF" >/dev/null 2>&1 \
      && echo "  원격 브랜치 삭제: $HEADREF" \
      || echo "  원격 브랜치 삭제 스킵: $HEADREF"
  fi
fi

# ── 클레임 자동 해제 ─────────────────────────────────────────────────────────
# 머지 완료 = 이슈 작업 종료. PR 의 closing 이슈 + 브랜치명(fix/NNN-…) 이슈의 wip:sess
# 클레임 라벨을 정리한다(scripts/claim-issue.sh — release --force 는 라벨 없으면 no-op).
# best-effort: 실패해도 머지는 이미 완료 상태라 진행을 막지 않는다.
CLAIM_SH="$REPO_ROOT/scripts/claim-issue.sh"
if [[ -x "$CLAIM_SH" ]]; then
  # closing 이슈(PR 메타데이터, 정확) → 전체 해제(--force).
  # 브랜치명 추출(휴리스틱, <kind>/NNN-…) → **내 세션 라벨만**(non-force) — 날짜 선두 slug
  # (feat/2026-07-… 등)를 이슈로 오인해도 타 세션의 활성 클레임은 건드리지 않는다.
  CLOSING_ISSUES="$(gh pr view "$PR_NUM" --json closingIssuesReferences \
    -q '.closingIssuesReferences[].number' 2>/dev/null | sort -un || true)"
  BRANCH_ISSUE="$(grep -oE '^[a-z]+/0*[0-9]+-' <<<"${HEADREF:-}" | grep -oE '[0-9]+' | sed 's/^0*//' || true)"
  for CLAIM_ISSUE in $CLOSING_ISSUES; do
    log "클레임 해제 (closing 이슈 #$CLAIM_ISSUE)"
    "$CLAIM_SH" release --force "$CLAIM_ISSUE" 2>&1 | sed 's/^/  /' || true
  done
  if [[ -n "$BRANCH_ISSUE" ]] && ! grep -qx "$BRANCH_ISSUE" <<<"${CLOSING_ISSUES:-}"; then
    log "클레임 해제 (브랜치명 이슈 #$BRANCH_ISSUE — 내 세션 라벨만)"
    "$CLAIM_SH" release "$BRANCH_ISSUE" 2>&1 | sed 's/^/  /' || true
  fi
fi
if [[ "$KEEP_WORKTREE" == 0 && "$HEADREF" != "dev" && "$HEADREF" != promote/snapshot-* ]]; then
  log "워크트리/브랜치 정리"
  # awk 의 조기 exit 는 SIGPIPE(141) + pipefail 로 스크립트를 죽인다(start-work.sh 와 동일).
  MAIN_WT="$(git worktree list --porcelain | awk '/^worktree / && main == "" { main = $2 } END { print main }')"
  WT_PATH="$REPO_ROOT"
  if [[ "$MAIN_WT" != "$WT_PATH" ]]; then
    cd "$MAIN_WT"
    if git worktree remove "$WT_PATH" --force 2>/dev/null; then
      echo "  worktree 제거: $WT_PATH"
    else
      warn "worktree 제거 실패: $WT_PATH"
    fi
    git branch -D "$BRANCH" 2>/dev/null || warn "로컬 브랜치 삭제 실패/스킵: $BRANCH"
  else
    git fetch origin "$BASE" --quiet || true
    git switch "$BASE" --quiet 2>/dev/null || warn "$BASE 브랜치 전환 실패"
    git branch -D "$BRANCH" 2>/dev/null || warn "로컬 브랜치 삭제 실패/스킵: $BRANCH"
  fi
elif [[ "$HEADREF" == "dev" || "$HEADREF" == promote/snapshot-* ]]; then
  log "dev→main 승격 완료 — 통합 브랜치와 worktree 유지"
fi

printf '\n\033[1;32m✓ PR #%s 머지 완료\033[0m\n' "$PR_NUM"
