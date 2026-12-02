# Merge review fallback / 머지 리뷰 대체 경로

`scripts/merge-pr.sh` tries **Codex → Claude → recorded self-review**. A valid
`BLOCK` stops the automatic review gate. Another reviewer cannot override it. Missing
executables/authentication, transport failures, timeouts and unusable responses
advance to the next provider. Tests, type checks, GitHub checks and commit/base
freshness checks still apply. No provider failure is converted into an automatic
`PASS`.

리뷰어 순서와 Claude 모델은 환경 변수로 바꿀 수 있습니다. `MERGE_PR_REVIEWER=claude`면
**Claude → Codex → 자체 리뷰** 순서가 되고, 비우거나 `auto`·`codex`면 위 기본 순서입니다.
`MERGE_PR_CLAUDE_MODEL=<모델>`은 Claude 리뷰어에 `--model`로 전달되며 비우면 CLI 기본 모델입니다.
모델 이름 형식이 아니면 Claude를 쓸 수 없는 것으로 보고 다음 리뷰어로 넘어갑니다.
두 변수 모두 앱·서버 저장소의 `merge-pr.sh`와 같은 이름입니다. 대체 규칙과 `BLOCK`의 종결성은 그대로입니다.

코드 리뷰는 **BLOCKER만 차단**합니다. 발견한 MAJOR는 권고 사항으로 남기며
`--all-findings`는 MINOR 보고를 추가합니다. Codex·Claude·자체 리뷰는 모두
동일한 심각도 기준을 적용합니다. 구조화된 BLOCKER 항목은 모순된
`PASS`도 `BLOCK`으로 바꿉니다. 의존성 문맥을 검토한 기존 PASS 기준점은
재사용합니다. 증분 리뷰 기준점은 `refs/codex-review-v2/pr-*`에 기록합니다.

리뷰 입력에는 정확한 diff와 함께 **커밋된 head의 관련 소스**를 제공합니다.
변경한 런타임 모듈의 모든 import(기존 local helper 포함), 서비스·인증 로직의 전이 의존성,
변경 모듈의 모든 런타임 소비자(변경한 export 이름으로 걸러내지 않음)와 그 데이터·인증 helper, 재수출을 통한 실제 소비자, 일반/임베드 초기화와 전역 테스트 mock을 포함합니다. 비-UI 런타임 모듈은 폴더에 관계없이 전이 의존성을 확장하며, 호출부의 무관한 UI 경로는 확장 경계로 표시합니다. 문맥에 포함된 모든 파일이 임베드 경로인 것은 아닙니다. 각 파일에 head의 실제 lint 대상 여부(`embeddedReachable`)와 정적 런타임 import 목록(`runtimeDependencies`)을 명시합니다. barrel의 런타임 재수출도 추적합니다(타입 전용 재수출은 제외). UI 전개는 기본 2단계이며 그 이후
경계는 manifest에 표시합니다. 모든 코드를 검토했다는 뜻은 아닙니다.
변경 테스트의 실제 실행 대상, 테스트 지원 모듈, 전역 Firebase mock과 그 하위 구현, 부트스트랩의 데이터·인증 의존성도 확장합니다. 실제 `.test`/`.spec` 실행 파일만 재귀 의존 대상에서 제외하며 `__tests__` 폴더 자체는 제외하지 않습니다. 파일별 SHA-256과 전체 입력 SHA-256을 기록합니다. 단일 입력 상한을 넘으면 호출부와 의존성의 양쪽 소스를 함께 제공하는 배치로 나누며, 모든 소스와 각 import 연결이 적어도 한 배치에서 함께 검토되도록 검증합니다. 변경 테스트와 그 import 대상, 정적 `vi.mock`/`doMock`이 가리는 실제 구현도 같은 배치 연결 검증에 포함합니다. 모든 배치가 PASS여야 통과합니다. 한 배치의 BLOCKER는 다른 배치의 PASS나 실행 실패로 덮을 수 없습니다. 각 CLI의 동시 요청은 최대 2개이며 BLOCK 후 새 배치를 시작하지 않습니다. 단일 연결·부트스트랩 자체가 상한을 넘거나 24개 배치/총 20 MB를 넘으면 PR 분할을 요구하며 소스를 조용히 자르지 않습니다. tracked blob만 읽으며 작업트리의 `.env`,
외부 symlink, node_modules 소스는 모델에 제공하지 않습니다.

feature→dev도 ESLint와 임베드 격리 회귀 테스트를 항상 실행한 뒤 변경 영향
Vitest·스크립트 계약·타입 검사를 실행합니다. 임베드 격리 테스트는 실제
bootstrap→선수 프로필→서비스 조회·추가 페이지를 실행하면서 일반 Firebase
싱글턴은 undefined로 둡니다. 페이지 전체를 mock하는 라우팅 테스트와 별개입니다.
ESLint 도달 범위는 AST의 런타임 import/export/dynamic import와 alias를 따르며
CI와 로컬 lint 모두 최신 목록인지 검사합니다. `./firebase`, 확장자, namespace,
재수출과 동적 import도 검사합니다. 일반 웹 기본값을 함께 제공하는 공유 서비스의
import 예외는 명시적으로 남기되, 그 예외가 임베드 호출의 안전성을 증명하지는
않습니다. 리뷰에서는 실제 서비스 전달과 계정·앱 교체 경로까지 확인해야 합니다.

## 저장소 관리자가 승인하는 배포 리뷰 예외

배포 시간이 늘거나 동일한 검사가 반복되는 변경을 요구하는 배포 도구 리뷰 지적은 저장소 관리자가 개별 PR에서 수용할 수 있습니다. 배포 준비·게시·복구의 책임과 이미 실행되는 검증을 확인한 뒤, PR에 승인자, 대상 head SHA, 수용한 지적, 추가 검증을 생략한 이유를 기록합니다. 승인한 코드가 바뀌면 적용 범위를 다시 확인하고 새로운 head를 기록합니다.

승인 내용을 기록한 뒤 공식 머지 게이트를 `--no-review`로 실행합니다. 기존 리뷰 판정은 보존하고 린트, 타입 검사, 테스트, GitHub 필수 검사, 보호 브랜치 규칙을 적용합니다. 이 예외는 승인한 배포 도구 지적에 한정됩니다. 인증·권한·개인정보와 별개의 코드 결함은 기존 블로커 기준을 따릅니다.

## When both CLIs are unavailable / 두 CLI를 사용할 수 없을 때

The gate pauses for an actual review of the exact input. The working agent or
author must inspect the saved input and record findings; filling the template
without reviewing the diff is not a review.

두 CLI가 모두 실패하면 다음 파일을 보존하고 머지를 중단합니다. 위치는 일반
작업트리가 아닌 Git common directory의 `merge-reviews/pr-<PR>/<head>/`입니다.

- `report.json`: 제공자별 실패 이유와 현재 상태(배치별 판정 포함)
- `input.txt`, `diff.patch`: 대체 리뷰가 필요한 정확한 입력(여러 배치는 JSON의 `reviewBatches` 배열)
- `input-<SHA256>.txt`, `diff-<SHA256>.patch`: PASS/BLOCK을 포함한 모든 판정의 정확한 입력 보존본
- `self-review.json`: 작성할 결과 양식

양식의 `binding`은 그대로 유지하고, 실제 검토 후 아래 네 필드를 작성합니다.
다음은 수정할 필드만 보여 주는 예시입니다.

```json
{
  "reviewer": "Actual reviewer name or agent",
  "reviewedAt": "2026-10-24T00:00:00+09:00",
  "findings": "Actual findings, or why no blocking defect was found",
  "verdict": "PASS"
}
```

실제 파일에는 생성된 `binding` 객체도 포함돼 있어야 합니다. `verdict`는 `PASS`
또는 `BLOCK`입니다.

```sh
scripts/merge-pr.sh <PR> --self-review-file /absolute/path/to/self-review.json
```

PR 번호·head·base·리뷰 시작 커밋·리뷰 범위·diff SHA-256·전체 입력 SHA-256이 모두 일치해야 결과를
수용합니다. 코드나 base가 바뀌면 다시 검토해야 합니다. 같은 입력에 대한 기존
`BLOCK`은 셀프리뷰 파일로 바꿀 수 없습니다. 셀프리뷰의 `PASS`는 독립 AI 리뷰의
증분 검토 기준점으로 기록하지 않습니다.

## Isolation and credentials / 격리와 인증

Both CLI reviewers receive only the prepared review input in a temporary,
restricted environment. Tools, MCP integrations and project hooks are disabled;
the existing macOS sandbox confines file access and process execution. A failed
isolation check stops the gate rather than selecting a weaker reviewer.

Codex는 기존 인증 파일의 격리 복사본을 사용합니다. Claude는 기존 API key/OAuth
환경 값 또는 로그인된 자격 증명을 사용하며, 필요한 macOS 키체인 값은 부모
프로세스에서 메모리로만 읽습니다. 토큰과 원본 CLI 오류 출력은 리뷰 기록에
저장하지 않습니다. 새 로그인이나 키 발급은 이 스크립트가 수행하지 않습니다.

The review records contain code diffs and must remain local. Do not attach them
to public PRs if they include private source or identifiers.
