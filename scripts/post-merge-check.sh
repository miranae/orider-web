#!/usr/bin/env bash
# 머지한 dev에서 마지막 정상 커밋 이후 변경을 PR 조회 없이 검사한다.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# == 2 && "$1" =~ ^[0-9a-f]{40}$ && "$2" =~ ^[0-9a-f]{40}$ &&
   "$(git rev-parse HEAD)" == "$2" ]] || { echo "사용법: $0 <last_good_sha> <checkout_sha>" >&2; exit 2; }
git merge-base --is-ancestor "$1" "$2" || exit 2
[[ -d node_modules ]] && command -v npm >/dev/null && command -v npx >/dev/null || exit 2
npm run lint:budget || exit 1
npm run test:embed-isolation || exit 1
npm run test:vitest -- --changed "$1" --passWithNoTests || exit 1
npm run test:contracts || exit 1
npx tsc -b --pretty false || exit 1
