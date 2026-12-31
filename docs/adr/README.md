# ADR — 아키텍처·정책 결정 기록

정책·설계 결정 하나를 파일 하나로 남긴다. 결정이 바뀌어도 옛 기록은 지우지 않고 상태를 바꾼다.
같은 체계를 앱(`miranae/orider-g1-app`)·서버(`miranae/orider-g1-web`)·웹(`miranae/orider-web`)이 쓴다
(miranae/orider-doc#69).

## 언제 쓰나

- 사용자나 담당자가 정책·설계를 결정하거나 바꿀 때, 그 변경을 담은 PR(또는 문서 PR)에 ADR 을 추가한다.
- 정책·설계를 판단하기 전에 이 폴더에서 `accepted` 를 먼저 확인한다. 세션 메모리·인계 문서·이슈 댓글보다 여기가 우선한다.
- 버그 수정·리팩토링처럼 결정이 없는 변경에는 쓰지 않는다.

## 어디에 두나

- 저장소마다 `docs/adr/`.
- 여러 저장소에 걸친 결정은 **계약을 소유한 저장소에 하나만** 두고 다른 저장소는 링크만 둔다
  (wire 계약·서버 규칙은 서버, 앱 화면·기기 동작은 앱, 웹 렌더링은 웹).

## 파일 이름

`YYYY-MM-DD-<영문-slug>.md` — 결정한 날짜와 짧은 이름. 동시에 열리는 PR 이 많아 일련번호는 충돌하므로 쓰지 않는다.

## 상태

| 상태 | 뜻 |
|---|---|
| `proposed` | 제안됨, 아직 결정 전 |
| `accepted` | 결정됨, 지금 유효 |
| `superseded by <파일>` | 다른 결정으로 대체됨. 옛 파일은 남긴다 |
| `rejected` | 검토했으나 채택하지 않음 |

결정을 바꿀 때는 새 ADR 을 쓰고, 옛 ADR 의 상태를 `superseded by` 로 바꾼다. 범위만 조금 넓히거나 좁히면 원래 ADR 에 `## 개정 (YYYY-MM-DD)` 절을 덧붙인다.

## 템플릿

```markdown
# <결정 제목>

- 상태: accepted
- 날짜: YYYY-MM-DD
- 결정: <역할 — 예: 제품 책임자>
- 관련: <이슈·PR·다른 ADR>

## 배경
왜 정해야 했나.

## 결정
무엇을 하기로 했나 한두 문장. 지켜야 할 규칙은 `docs/product-invariants.md` 에 쓰고 여기서는 링크한다.

## 기각한 대안
- <대안> — <한 줄 이유>

## 결과
얻는 것, 감수할 것, 남은 한계.
```

## 다른 문서와의 관계

- 규칙(지금 지키는 것)은 `docs/product-invariants.md` 에만 쓴다.
- 이유·이력(왜·언제·무엇을 대체했나)은 ADR 에만 쓴다. ADR 은 규칙 문장을 되풀이하지 않고 원칙 문서의 해당 항목을 링크한다.
- 머지 게이트(`scripts/merge-pr.sh`)의 AI 리뷰어는 base 판의 원칙 문서와 base 판의 `accepted` ADR 을 읽는다. PR 이 고친 ADR 은 그 PR 의 리뷰에 쓰이지 않는다.

## 목록 (웹 저장소)

| 날짜 | 결정 | 상태 |
|---|---|---|
| 2026-12-04 | [지도 썸네일은 처음 쓰는 한 곳에서 웹 렌더러로 한 번 만든다](2026-12-04-map-thumbnail-first-client-web-renderer.md) | accepted |
| 2026-12-04 | [피드 카드 지도는 권한을 다시 확인하지 않는다](2026-12-04-feed-map-no-recheck.md) | accepted |
| 2026-12-08 | [홈 피드와 활동 검색은 화면 복귀 시 받은 목록을 복원한다](2026-12-08-retain-home-activity-lists.md) | accepted |
| 2026-12-22 | [용어 설명은 주변 글자색과 점선 밑줄로 표시한다](2026-12-22-glossary-term-appearance.md) | accepted |
| 2026-12-22 | [데이터 이상 기록은 합계에서 제외한다](2026-12-22-exclude-abnormal-records-from-totals.md) | superseded by 2026-12-24-count-distanceless-workouts.md |
| 2026-12-24 | [거리를 재지 않는 종목은 시간만 보고 합계와 목록에 남긴다](2026-12-24-count-distanceless-workouts.md) | accepted |
| 2026-12-31 | [앱 코치 화면에서도 볼 종목을 고른다](2026-12-31-coach-sport-choice-in-coach.md) | accepted |

다른 저장소: 서버 [`docs/adr/`](https://github.com/miranae/orider-g1-web/tree/dev/docs/adr) — 공개 범위([2026-12-04-activity-detail-full-visibility](https://github.com/miranae/orider-g1-web/blob/dev/docs/adr/2026-12-04-activity-detail-full-visibility.md)), 실내 동료 지표, 월드 정책. 앱 [`docs/adr/`](https://github.com/miranae/orider-g1-app/tree/dev/docs/adr) — 머지는 봇([2026-12-03-merge-via-bot](https://github.com/miranae/orider-g1-app/blob/dev/docs/adr/2026-12-03-merge-via-bot.md), 웹에도 적용).
