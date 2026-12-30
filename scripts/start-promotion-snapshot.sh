#!/usr/bin/env bash
# dev 커밋 하나를 승격 브랜치로 고정하고 main 승격 PR을 연다(orider-g1-app 과 같은 방식).
# 고정 뒤 dev 가 움직여도 이 PR 은 따라가지 않으므로 게이트가 head 변경으로 다시 시작되지 않는다.
#
# 사용법: scripts/start-promotion-snapshot.sh [DEV_SHA]
#   승격 엔진은 ~/.orider/promotion/current/bin/python 또는 ORIDER_PROMOTION_PYTHON에 설치한다.
#   DEV_SHA 생략 시 지금의 origin/dev. 지정하면 origin/dev 에 포함된 커밋이어야 한다.
set -euo pipefail

[[ $# -le 1 ]] || { echo "사용법: $0 [DEV_SHA]" >&2; exit 2; }
repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
repo=miranae/orider-web
git fetch origin +refs/heads/dev:refs/remotes/origin/dev +refs/heads/main:refs/remotes/origin/main --quiet

dev_sha="$(git rev-parse "${1:-origin/dev}^{commit}")"
main_sha="$(git rev-parse 'origin/main^{commit}')"
# 공통 엔진이 dev 소속·이력 동기화·트리 차이를 확인한 뒤 고정 브랜치를 만든다.
python="${ORIDER_PROMOTION_PYTHON:-$HOME/.orider/promotion/current/bin/python}"
# --align-fe: dev 에 이미 내용이 있는 main 이력은 스냅샷에서 연결한다(동기화 PR 불필요).
pinned="$("$python" -I -m orider_gate.promotion pin FE "$dev_sha" "$main_sha" --align-fe)"
read -r snapshot head_sha <<<"$pinned"
[[ "$snapshot" == promote/snapshot-* && "$head_sha" =~ ^[0-9a-f]{40}$ && "$pinned" != *$'\n'* ]] \
  || { echo "공통 게이트의 스냅샷 이름이 잘못됐습니다." >&2; exit 1; }

# main 은 squash 승격이라 origin/main..dev 에는 과거 전체 이력이 들어간다. 직전 승격 제목의 dev SHA 이후만 나열한다.
previous="$(git log -1 --format=%s --grep='dev 스냅샷 [0-9a-f]\{8,40\} 승격' "$main_sha" | sed -nE 's/.*dev 스냅샷 ([0-9a-f]{8,40}) 승격.*/\1/p')"
base="$main_sha"
if [[ -n "$previous" ]] && git merge-base --is-ancestor "$previous" "$dev_sha" 2>/dev/null; then base="$previous"; fi
changes="$(git log --first-parent --no-merges --format='- %s' "$base..$dev_sha" | grep -E '\(#[0-9]+\)$' || true)"
# PR 본문 상한(65536자)을 넘지 않게 목록을 자른다.
changes="$(printf '%s' "$changes" | awk -v max=60000 '{ used += length($0) + 1; if (used > max) rest++; else print } END { if (rest) printf "- 외 %d건\n", rest }')"
body="$(printf '승격 시작 시점의 dev 커밋 %s 를 고정했습니다. 이후 dev 변경은 이 PR에 포함되지 않습니다.\n\n## 포함된 변경\n%s\n' "$dev_sha" "${changes:-- (PR 번호 없는 커밋만)}")"
pr_url="$(gh pr create --repo "$repo" --base main --head "$snapshot" \
  --title "chore(release): dev 스냅샷 ${dev_sha:0:8} 승격" --body "$body")"
printf '승격 스냅샷: %s\n커밋: %s\nPR: %s\n' "$snapshot" "$dev_sha" "$pr_url"
printf 'GitHub 검사가 끝나면: scripts/merge-pr.sh %s\n' "$(gh pr view "$pr_url" --repo "$repo" --json number -q .number)"
