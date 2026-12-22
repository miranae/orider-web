# 용어 설명은 주변 글자색과 점선 밑줄로 표시한다

- 상태: accepted
- 날짜: 2026-12-22
- 결정: 제품 책임자(이슈 #2518 승인)
- 관련: [#2518](https://github.com/miranae/orider-web/issues/2518)

## 배경

설명이 붙은 용어만 accent 색이어서 링크·활성 탭과 구분되지 않았고, 설명 버튼인지 알기 어려웠다.

## 결정

`InfoTip` 글자 트리거의 기본 모양은 주변 글자색 + 점선 밑줄이다. 표현 규칙은 [디자인 시스템 README](../../src/theme/components/README.md)를 따른다.

## 기각한 대안

- 화면마다 `tone`을 지정. 새 사용처가 다시 accent 색이 된다.
- `GlossaryText`만 변경. 대부분의 용어가 `InfoTip`을 직접 쓴다.

## 결과

용어와 링크가 색으로 구분된다. 누름 영역은 기존 `ds-tap-target`이 유지한다.
