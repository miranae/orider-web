# 지도 썸네일은 처음 쓰는 한 곳에서 웹 렌더러로 한 번 만든다

- 상태: accepted
- 날짜: 2026-12-04
- 결정: 제품 책임자
- 관련: #2119, miranae/orider-g1-web#4366·#4287(서버 사전 렌더, 닫음), miranae/orider-g1-app#4534, `docs/product-invariants.md` P10, 서버 ADR [공개 범위](https://github.com/miranae/orider-g1-web/blob/dev/docs/adr/2026-12-04-activity-detail-full-visibility.md)

## 배경
정본 썸네일을 만드는 곳이 데스크톱 웹뿐이라, 앱으로만 활동을 보는 사용자의 썸네일이 대부분 비어 있었다(누락 80~100%).

## 결정
썸네일은 처음 쓰는 클라이언트 한 곳에서 웹 렌더러로 한 번 만든다. 규칙은 [`docs/product-invariants.md`](../product-invariants.md) P10 에만 적는다.
앱이 숨긴 웹뷰로 여는 웹 썸네일 화면은 `?view=thumbnail` 이다.

## 기각한 대안
- 서버 사전 렌더(헤드리스 브라우저 포함) — miranae/orider-g1-web#4287 에서 닫음.
- 지도 이미지 API(Static API) — 2026-05 폐기, 다시 도입하지 않는다.
- 앱 네이티브 지도로 정본 생성 — 플랫폼마다 그림이 달라진다.

## 결과
누락 썸네일은 "처음 쓰는 곳(앱 홈 포함)이 웹뷰로 만든다"는 방향으로 고친다. 앱은 웹뷰를 띄우는 비용을 감수한다.
