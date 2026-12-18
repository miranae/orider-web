# 관리자 웹과 공개 웹 중복 통합 사전 판정

| 기준 | 고정 커밋 |
| --- | --- |
| FE · `miranae/orider-web` · dev (2026-12-05) | `5fffa4d30a273b986c74f3c88503c4e0bec332ff` |
| AD · `miranae/orider-admin-web` · main (2026-12-04) | `838717c927ce4d365859a829c388bc8987252234` |

**추천은 (b) 공용 패키지입니다.** AD의 별도 진입점과 배포를 유지하고, 관리자 진입점에서도 참조하는 동일 구현 7쌍부터 공유합니다. 나머지 대형 화면은 AD 빌드에서의 사용 여부를 먼저 확인합니다. 복제된 일반 화면을 공용 모듈로 옮기면 AD가 이미 사용하지 않는 코드를 새 패키지의 유지 범위에 넣게 됩니다.

## 집계와 판정 기준

- 두 커밋의 `git ls-tree -r`에서 `src/` 아래의 추적 파일을 가져와 상대 경로가 같은 파일끼리 묶었습니다. `*.test.*`, `*.spec.*`, `__tests__/`, `__mocks__/`, `fixtures/`, `src/test/`는 제외했습니다. JSON, CSS, Markdown 및 SVG는 포함했습니다. 기준 커밋의 blob을 줄 단위로 읽어 빈 줄과 주석을 포함하고 마지막 개행이 없는 줄도 셌습니다.
- FE 1,514개, AD 338개에서 **294쌍 · AD 75,571줄 · 동일 blob 23쌍**을 재현했습니다. 이슈의 250쌍·약 6.5만 줄·동일 21쌍과 일치하는 원본 목록 또는 제외 규칙은 확인하지 못했습니다. 이슈에 예시로 나온 대형 파일은 모두 부록에 포함했습니다. 파일명만 쓰면 AD의 `src/admin/main.tsx`와 `src/main.tsx`가 같은 FE 파일에 대응합니다. 전자는 관리자 앱 진입점이고 FE의 `src/main.tsx`는 공개 앱 진입점이므로 이름만 같은 별도 파일로 집계 밖에 기록합니다.
- **같음**은 blob ID가 같습니다. **AD가 낡음**은 AD의 현재 blob이 해당 상대 경로의 FE 고정 커밋 이전 이력에 존재한다는 뜻입니다. 기능 우열이나 FE 버전 채택을 판정하지 않습니다. **관리자 기능 덧붙음**은 AD 커밋에서 관리자 배포·동작을 위한 변경을 확인한 경우입니다. **이름만 같고 다른 것**은 역할이 다른 경우에 쓰며, 집계 내에서 확정한 쌍은 없었습니다. 바이트가 다른데 우선순위나 선후관계를 입증할 수 없는 쌍은 **분기·방향 미확정**으로 남겼습니다.
- AD의 `admin.html → src/admin/main.tsx`에서 상대 경로 import, re-export, 리터럴 동적 import, CSS import를 정적으로 따라가면 부록의 64쌍에 닿습니다. `@shared`, 문자열로 구성한 경로, TypeScript 프로젝트 포함 범위, Vite 플러그인, 테스트, 별도 진입점 및 배포 산출물은 이 계산 밖입니다. 특히 `scripts/copy-locales.ts`가 전체 리소스를 `public/locales`로 복제하므로, 정적 참조 열이 ‘미확인’인 번역도 배포본에 포함될 수 있습니다. 이 표는 삭제 안전성이나 실제 청크 구성을 입증하지 않습니다.
- 같은 파일을 그대로 공급할 수 있는 최소 후보는 **23쌍·AD 1,442줄**입니다. 그중 관리자 진입점에서 참조를 확인한 **7쌍·241줄**을 1차 적용 대상으로 잡았습니다. 바이트가 다른 쌍은 관리자 차이를 제거하더라도 FE의 변경을 받아들여야 하는지 확인이 필요해 그대로 재사용할 수 있는 수에 포함하지 않았습니다.

| 분류 | 쌍 | AD 줄 | 같음 | 관리자 기능 덧붙음 | AD가 낡음 | 분기·방향 미확정 | 이름만 같고 다른 것 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 페이지 | 51 | 31,917 | 0 | 0 | 36 | 15 | 0 |
| 컴포넌트 | 104 | 22,572 | 7 | 0 | 90 | 7 | 0 |
| 훅 | 29 | 3,550 | 1 | 0 | 23 | 5 | 0 |
| 서비스·유틸 | 46 | 4,865 | 8 | 2 | 31 | 5 | 0 |
| i18n | 37 | 10,268 | 1 | 0 | 21 | 15 | 0 |
| 테마 | 27 | 2,399 | 6 | 0 | 21 | 0 | 0 |
| 합계 | 294 | 75,571 | 23 | 2 | 222 | 47 | 0 |

## 관리자 기능에서 보존할 차이

| 기능 | AD 기준의 화면·권한·데이터 경계 |
| --- | --- |
| 관리자 진입과 권한 | `src/admin/AdminApp.tsx`가 별도 `/:lang/admin/*` 라우트를 조립합니다. `AuthContext`는 ID 토큰의 `claims.admin === true`로 관리자 상태를 얻고 각 운영 화면이 이를 사용합니다. 헤더에는 운영자 식별 정보와 로그아웃이 있습니다. 서버 callable과 Firestore Rules의 권한 검증은 공유 UI와 별도로 유지해야 합니다. |
| 게시판 운영 | `AdminBoardPage`, `features/adminBoard/api.ts`. 게시물·문의·댓글·삭제·감사 화면에 비공개 여부, 검토 상태·사유·메모, 문의 담당 UID, 조치 주체와 대상 경로가 있습니다. `adminListBoardPosts`, `adminListInquiries`, `adminListBoardComments`, `adminListBoardReports`, `adminListBoardAuditLog`와 숨김·문의 처리·신고 해결 등 운영용 callable을 호출합니다. |
| 사진·세그먼트 검수 | `AdminPhotosPage`는 `course_photos`와 `segment_photos`에 `status`, `reviewedAt`, `reviewedBy`를 기록합니다. `AdminSegmentsPage`는 대기 세그먼트를 조회하고 `adminApproveSegment` / `adminRejectSegment`에 ID와 반려 사유를 전달합니다. |
| 운영 도구와 지표 | `AdminErrorsPage`는 `error_logs`를 조회하고 `AdminCostActivitiesPage`는 `adminGetOperationsMetrics`를 사용합니다. 마이그레이션 화면은 `strava_queue`의 상태와 이력을 조회하고 `stravaQueueEnqueue` / `stravaQueueCancel`, `adminBackfillUserStats`, `adminBackfillPowerRecords`를 호출합니다. 개인기록 재생에는 대상 이메일과 dry-run 확인이 있습니다. |
| 지원 접근 | AD는 대상 이메일을 `adminImpersonate`에 전달해 발급받은 토큰을 URL fragment로 넘깁니다. FE는 지원 세션을 받는 쪽이고 fragment 추출·보관과 실패 상태를 별도로 처리합니다. 양쪽의 `impersonation.ts` 및 배너는 같은 기능 흐름에 속하지만 각 앱의 호출·수신 책임을 보존해야 합니다. |
| Coach와 canonical 운영 | `AdminCoachQuotaPage`의 이메일 기준 사용량 조회·횟수 복구·예산 조정은 `adminGetCoachQuota`, `adminRestoreCoachQuota`, `adminAdjustCoachBudget`를 사용합니다. `AdminCanonicalRolloutPage`는 `adminGetCanonicalRolloutConfig` / `adminUpdateCanonicalRolloutConfig`로 단계적 적용과 중지를 제어합니다. 관리자 전용 i18n `admin` 네임스페이스도 이 경계에 속합니다. |
| Firebase 전송 환경 | AD `06e997b`가 `services/firebase.ts`, `vite-env.d.ts`에 `VITE_FUNCTIONS_TRANSPORT`의 legacy/개발/운영 프로필과 App Check 준비를 추가했습니다. FE에도 별도의 Firebase 초기화·전송 설정이 있으므로 SDK 생성이나 환경 변수를 파일 단위로 그대로 교체하면 각 앱의 전송 설정이 달라질 수 있습니다. |
| 별도로 갈라진 일반 화면 | AD `1a72663`은 복제된 Layout·TopNav·NotifSheet·알림 훅과 공통 문구에 권한 적용 알림함을 붙였습니다. AD는 `getWebNotifications`, App Check, 현재 사용자 확인과 `notification_signals` 구독을 사용합니다. AD `d2b4492`는 이벤트 종료·비가시 탭에서 스냅샷 갱신을 제한합니다. 두 경로 모두 관리자 진입점의 정적 탐색에서 확인되지 않았습니다. 일반 사용 기능의 독립 변경으로 취급하고 도달 범위를 추가 확인합니다. |

근거는 AD 기준 커밋의 `src/admin/`, `src/pages/Admin*.tsx`, `src/features/adminBoard/api.ts`, `src/contexts/AuthContext.tsx`, `src/services/firebase.ts`와 부록의 파일 이력입니다. 운영 Firebase 권한이나 실제 요청은 실행하지 않았습니다.

## 통합 방식 비교

현재 공개 웹은 `orider.co.kr`에 `dist/index.html`을 배포합니다. 관리자 웹은 `admin.orider.co.kr`에 별도 Firebase Hosting target `admin`(site `miranae-orider-g1-admin`)으로 `dist-admin/admin.html`을 배포합니다. 기준 근거는 두 저장소의 `.firebaserc`, `firebase.json`, 배포 workflow와 AD의 `vite.admin.config.ts`, `scripts/verify-admin-dist.mjs`입니다.

| 후보 | Hosting 및 도메인 | 권한과 공개 산출물 | CI 비용 |
| --- | --- | --- | --- |
| (a) FE 저장소에 관리자 라우트·빌드 대상 흡수 | 별도 HTML entry, 출력 디렉터리, Hosting target, 도메인 및 AD 배포 자격으로 기존 운영 경로를 유지 | 관리자 import를 별도 진입점으로 제한하고 FE 빌드의 직접·간접 청크, sourcemap, 정적 리소스에 관리자 화면·callable·문구가 포함되지 않는지 검사. 현재 AD 검사는 AD에 공개 번들이 들어오는 방향을 검사함 | 공유 변경은 한 PR에서 검토 가능. 두 빌드와 두 산출물 검사, 배포 권한 분리에 필요한 유지비가 생김. 경로 필터가 없으면 FE 변경마다 AD 검증도 수행 [추측] |
| (b) 두 앱이 공용 패키지 소비 **추천** | 기존 Hosting과 독립 artifact를 유지. 공용 변경은 버전을 올려 각 앱에서 순차 채택 | 공유 패키지 공개 export는 권한 없는 UI·훅·순수 로직으로 제한. AD 전용 페이지·데이터 조회·규칙·클라이언트 부트스트랩은 AD에 둠. 공개 artifact에서 AD 모듈·정적 리소스 미포함 확인 | 패키지 계약 검사와 버전 배포, FE·AD 소비 검증 추가. 영향 있는 패키지 버전에서 양쪽 검증을 실행하고 일반 변경은 기존 CI 유지 가능 [추측] |
| (c) 복제 구조 유지 및 동기화 검사 | 현행 배포와 도메인 유지 | 배포 경계는 현행 유지. Git blob·버전 차이와 허용한 분기만 검사 | 검사 실행 비용은 가장 작음 [추측]. 294쌍의 변경·예외 판단과 이중 수정은 지속. 현재 코드 삭제 이득 0줄 |

(b)는 대형 페이지와 운영 권한 동작을 건드리기 전에 동일 UI부터 검증할 수 있고, AD 배포 권한과 FE 배포 일정의 결합을 피할 수 있습니다. 패키지 호환성을 검증할 때는 두 소비자의 검증과 공개 artifact 경계 검사를 함께 둡니다. `shared/training`의 FE 58개·AD 31개와 BE 73개(서버 이슈 배경 수치)는 이 표에서 제외했습니다. FE·AD는 [BE-4384](https://github.com/miranae/orider-g1-web/issues/4384)가 정할 버전·입출력 계약의 소비자이며, 이 문서에서 해당 사본들의 통합 방식은 정하지 않습니다.

## 묶음별 판정과 순이득 추정

이득 순위는 동일 구현과 공통 줄 후보를 합한 상한 순입니다. 실행 순서는 동일 구현 7쌍, 테마·컴포넌트 공통 부분, 번역 키·서비스 계약 검토 순입니다. 번역의 상한이 가장 크지만 namespace와 운영 문구 경계를 확인해야 합니다.

| 순위 | 묶음 | 합치기 / 공통 부분만 / 보류 (쌍) | AD 줄 감소 후보 |
| ---: | --- | ---: | --- |
| 1 | i18n | 0 / 19 / 18 | 0~6,455 [추측] |
| 2 | 테마 | 6 / 19 / 2 | 205~1,547 [추측] |
| 3 | 서비스·유틸 | 0 / 9 / 37 | 0~700 [추측] |
| 4 | 컴포넌트 | 1 / 5 / 98 | 36~438 [추측] |
| 5 | 훅 | 0 / 1 / 28 | 0~37 [추측] |
| 6 | 페이지 | 0 / 0 / 51 | 0 |

감소 추정은 FE에 이미 있는 구현을 공용 패키지에서 한 번 유지하고 AD 복제 줄이 사라지는 경우의 소스 기준입니다. ‘공통 부분만’의 상한은 양쪽 파일에서 순서까지 일치하는 줄 수이며 주석·구문·빈 줄도 포함합니다. 실제 공용 코드와는 차이가 날 수 있고, 패키지 설정과 소비 어댑터 줄은 아직 산정하지 않아 실제 순감소는 더 작을 수 있습니다. ‘보류’는 이번 경로의 절감량을 0으로 계산했습니다. 큰 화면을 포함해 총 64,169 AD 줄에서 진입점 정적 참조가 확인되지 않았지만, 이 수를 예상 절감에 더하지 않았습니다.

### 후속 이슈 제목 초안

| 저장소 | 제목 |
| --- | --- |
| FE | `feat: 공용 UI 패키지에 테마·LocaleRoot 동일 구현 7쌍 공개` |
| AD | `refactor: 관리자 빌드에서 공용 UI 패키지를 사용하고 별도 Hosting 산출물 검증` |
| FE | `test: 공개 빌드의 JS·sourcemap·언어 리소스에서 관리자 모듈 제외 검증` |
| FE | `docs: FE·AD 공용 번역 키와 프레젠테이션 훅의 소비 계약 정의` |
| AD | `chore: 관리자 미참조 화면·훅·번역 사본의 빌드 및 배포 도달성 검증` |
| AD | `docs: 관리자 callable·지원 세션·Firebase 전송 프로필의 유지 경계 명세` |
| FE | `chore: BE-4384 공용 training 계약의 웹 소비 경로 검증` |
| AD | `chore: BE-4384 공용 training 계약의 관리자 소비 경로 검증` |

## 부록 · 전체 상대 경로 쌍

최신 변경은 각 기준 커밋에서 해당 경로를 마지막으로 변경한 AD / FE 커밋입니다. ‘AD가 낡음’ 행의 근거 열에는 현재 AD blob이 존재하는 FE 과거 커밋을 따로 적었습니다. ‘정적 참조’는 관리자 진입점 기준입니다.

### 페이지 (51쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/App.tsx` | 266 | 438 | 분기·방향 미확정 | 미확인 | `f4060790` / `66447f2e` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/main.tsx` | 136 | 188 | 분기·방향 미확정 | 미확인 | `f4060790` / `66d31a0f` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/ActivityPage.tsx` | 1,874 | 1,998 | AD가 낡음 | 미확인 | `f4060790` / `5fffa4d3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/AthletePage.tsx` | 819 | 1,603 | AD가 낡음 | 미확인 | `f4060790` / `5fffa4d3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/BoardPage.tsx` | 443 | 719 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/CommunityGuidelinesPage.tsx` | 69 | 95 | AD가 낡음 | 미확인 | `f4060790` / `cd6d29a3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/CoursePage.tsx` | 986 | 1,612 | AD가 낡음 | 미확인 | `f4060790` / `3edb3207` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/CoursesPage.tsx` | 726 | 589 | AD가 낡음 | 미확인 | `f4060790` / `3edb3207` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/CreateCoursePage.tsx` | 834 | 1,038 | AD가 낡음 | 미확인 | `f4060790` / `977d10d8` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/CreatePostPage.tsx` | 1,004 | 1,179 | 분기·방향 미확정 | 미확인 | `f4060790` / `f7830b28` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/CreateSegmentPage.tsx` | 620 | 807 | AD가 낡음 | 미확인 | `f4060790` / `f5072f7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/DashboardPage.tsx` | 824 | 637 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/EventCreatePage.tsx` | 1,232 | 1,339 | AD가 낡음 | 미확인 | `f4060790` / `cd978fba` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/EventsPage.tsx` | 812 | 1,156 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/ExplorePage.tsx` | 1,065 | 1,111 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/FitnessPage.tsx` | 1,593 | 1,344 | AD가 낡음 | 미확인 | `f4060790` / `58e42283` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/FriendInvitePage.tsx` | 160 | 281 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/FriendsPage.tsx` | 239 | 294 | AD가 낡음 | 미확인 | `f4060790` / `b40d4c04` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/GoalSetupPage.tsx` | 598 | 663 | AD가 낡음 | 미확인 | `f4060790` / `4ca95420` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/LabPage.tsx` | 492 | 549 | AD가 낡음 | 미확인 | `f4060790` / `40bd5b46` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/LeaderboardPage.tsx` | 263 | 152 | AD가 낡음 | 미확인 | `f4060790` / `cd978fba` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/MigrationPage.tsx` | 534 | 598 | 분기·방향 미확정 | 미확인 | `f4060790` / `40bd5b46` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/MyPage.tsx` | 112 | 117 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/OnboardingPage.tsx` | 246 | 346 | 분기·방향 미확정 | 미확인 | `f4060790` / `48e7c70b` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/PlanPage.tsx` | 1,164 | 348 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/PostDetailPage.tsx` | 347 | 483 | 분기·방향 미확정 | 미확인 | `f4060790` / `5fffa4d3` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/PrivacyPage.tsx` | 86 | 100 | AD가 낡음 | 미확인 | `f4060790` / `74a9748c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/SegmentPage.tsx` | 1,089 | 725 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/SettingsPage.tsx` | 141 | 144 | 분기·방향 미확정 | 미확인 | `f4060790` / `cad4c9cf` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/SocialPage.tsx` | 250 | 290 | AD가 낡음 | 미확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/StravaCallbackPage.tsx` | 132 | 367 | AD가 낡음 | 미확인 | `f4060790` / `27030113` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/StravaTermsPage.tsx` | 69 | 70 | AD가 낡음 | 미확인 | `f4060790` / `74a9748c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/TermsPage.tsx` | 72 | 73 | AD가 낡음 | 미확인 | `f4060790` / `74a9748c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/TrainingLogPage.tsx` | 696 | 957 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/activity/ActivityEditPage.tsx` | 464 | 452 | AD가 낡음 | 미확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/course/CourseEditPage.tsx` | 316 | 321 | AD가 낡음 | 미확인 | `f4060790` / `68d53365` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/event/EventDashboardPage.tsx` | 822 | 1,173 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/event/EventDetailPage.tsx` | 1,417 | 1,372 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/event/EventEditPage.tsx` | 1,313 | 1,193 | 분기·방향 미확정 | 미확인 | `f4060790` / `40bd5b46` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/event/EventLivePage.tsx` | 799 | 1,123 | 분기·방향 미확정 | 미확인 | `d2b44921` / `66d31a0f` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/event/EventParticipantsPage.tsx` | 1,120 | 1,133 | AD가 낡음 | 미확인 | `f4060790` / `40bd5b46` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/event/EventRegisterPage.tsx` | 1,242 | 1,312 | AD가 낡음 | 미확인 | `f4060790` / `f5072f7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/event/EventResultsPage.tsx` | 899 | 1,173 | AD가 낡음 | 미확인 | `f4060790` / `ea97ef48` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/fitness/TriFitnessView.tsx` | 1,140 | 655 | AD가 낡음 | 미확인 | `f4060790` / `69670e29` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupDashboardPage.tsx` | 420 | 645 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/pages/group/GroupLeaderboardPage.tsx` | 137 | 1 | AD가 낡음 | 미확인 | `f4060790` / `fb2769ec` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupMembersPage.tsx` | 475 | 812 | AD가 낡음 | 미확인 | `f4060790` / `cd978fba` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupRidePage.tsx` | 632 | 809 | AD가 낡음 | 미확인 | `f4060790` / `5fffa4d3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupRidesPage.tsx` | 78 | 88 | AD가 낡음 | 미확인 | `f4060790` / `73da5332` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupSettingsPage.tsx` | 440 | 481 | AD가 낡음 | 미확인 | `f4060790` / `cd978fba` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/pages/group/GroupsPage.tsx` | 210 | 499 | AD가 낡음 | 미확인 | `f4060790` / `3edb3207` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |

### 컴포넌트 (104쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/assets/icon.svg` | 12 | 12 | AD가 낡음 | 미확인 | `f4060790` / `66893d54` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ActivityCard.tsx` | 460 | 508 | AD가 낡음 | 미확인 | `f4060790` / `8f9a53c0` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/AnalysisTab.tsx` | 864 | 1,221 | AD가 낡음 | 미확인 | `f4060790` / `11e42341` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/Avatar.tsx` | 64 | 82 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ComparisonChart.tsx` | 88 | 92 | AD가 낡음 | 미확인 | `f4060790` / `b46da35d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/DailyLoadChart.tsx` | 90 | 97 | AD가 낡음 | 미확인 | `f4060790` / `40e9cb7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ElevationChart.tsx` | 469 | 795 | AD가 낡음 | 미확인 | `f4060790` / `40bd5b46` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ErrorBoundary.tsx` | 53 | 62 | AD가 낡음 | 확인 | `f4060790` / `4dda48ca` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/components/ExportTab.tsx` | 118 | 158 | AD가 낡음 | 미확인 | `f4060790` / `1887beb0` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/FitnessChart.tsx` | 464 | 695 | AD가 낡음 | 미확인 | `f4060790` / `d85929dc` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/FitnessSummary.tsx` | 67 | 67 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/HubSubNav.tsx` | 23 | 45 | AD가 낡음 | 미확인 | `f4060790` / `c99d7714` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ImpersonationBanner.tsx` | 52 | 132 | 분기·방향 미확정 | 미확인 | `f4060790` / `0daf96f1` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/InfoTip.tsx` | 105 | 212 | AD가 낡음 | 미확인 | `f4060790` / `3b94db92` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/LapTable.tsx` | 83 | 88 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/Layout.tsx` | 124 | 244 | 분기·방향 미확정 | 미확인 | `1a726638` / `7e896795` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/LeaderboardTable.tsx` | 103 | 103 | AD가 낡음 | 미확인 | `f4060790` / `ec061f31` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/LocalizedLink.tsx` | 14 | 22 | AD가 낡음 | 확인 | `f4060790` / `efb30687` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/components/MapPlaceholder.tsx` | 69 | 69 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/components/MetabolismCard.tsx` | 224 | 154 | AD가 낡음 | 미확인 | `f4060790` / `0a81532b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/Modal.tsx` | 34 | 47 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/PowerCurveChart.tsx` | 114 | 30 | AD가 낡음 | 미확인 | `f4060790` / `40e9cb7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/RouteMap.tsx` | 438 | 1,146 | AD가 낡음 | 확인 | `f4060790` / `ebf6bfd2` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/components/StatCard.tsx` | 28 | 28 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/components/TabNav.tsx` | 78 | 198 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/WeeklyChart.tsx` | 202 | 247 | AD가 낡음 | 미확인 | `f4060790` / `30d66719` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/WeeklySummary.tsx` | 103 | 106 | AD가 낡음 | 미확인 | `f4060790` / `283c4bfc` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/ZoneDistributionChart.tsx` | 104 | 131 | AD가 낡음 | 미확인 | `f4060790` / `d85929dc` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/ActivityAiSummary.tsx` | 30 | 32 | AD가 낡음 | 미확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/ActivitySocialFooter.tsx` | 231 | 274 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/AiRideAnalysisCard.tsx` | 326 | 593 | AD가 낡음 | 미확인 | `f4060790` / `8d58d271` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/KudosCommentsCard.tsx` | 186 | 230 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/RunDetailCards.tsx` | 460 | 504 | AD가 낡음 | 미확인 | `f4060790` / `aed63444` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/SegmentEffortsCard.tsx` | 202 | 213 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/ServerMetricsBanner.tsx` | 111 | 137 | AD가 낡음 | 미확인 | `f4060790` / `5e81c6bd` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/SwimDetailCards.tsx` | 449 | 449 | AD가 낡음 | 미확인 | `f4060790` / `abb832ce` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/activity/VirtualPowerBadge.tsx` | 31 | 34 | AD가 낡음 | 미확인 | `f4060790` / `52ef1b0e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/charts/CSSCurve.tsx` | 165 | 121 | AD가 낡음 | 미확인 | `f4060790` / `d5e9b340` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/charts/CriticalPaceCurve.tsx` | 164 | 131 | AD가 낡음 | 미확인 | `f4060790` / `aed63444` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/discover/ChallengeFeed.tsx` | 236 | 189 | 분기·방향 미확정 | 미확인 | `f4060790` / `a36eec7c` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/event/EventMap.tsx` | 436 | 604 | 분기·방향 미확정 | 미확인 | `f4060790` / `b0c551bd` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/event/Leaderboard.tsx` | 114 | 118 | AD가 낡음 | 미확인 | `f4060790` / `b46da35d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/event/ParticipantTable.tsx` | 225 | 230 | AD가 낡음 | 미확인 | `f4060790` / `0353ace3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/CreateGroupModal.tsx` | 444 | 440 | AD가 낡음 | 미확인 | `f4060790` / `157ae57d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/GroupCard.tsx` | 134 | 175 | AD가 낡음 | 미확인 | `f4060790` / `a75c09f5` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/GroupLeaderboardTable.tsx` | 97 | 97 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/components/group/GroupSubNav.tsx` | 40 | 143 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/InviteMemberModal.tsx` | 136 | 202 | AD가 낡음 | 미확인 | `f4060790` / `40cbbed4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/RideCard.tsx` | 56 | 62 | AD가 낡음 | 미확인 | `f4060790` / `b46da35d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/group/VisibilityToggle.tsx` | 34 | 35 | AD가 낡음 | 미확인 | `f4060790` / `b46da35d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/i18n/LanguageToggle.tsx` | 57 | 58 | AD가 낡음 | 확인 | `f4060790` / `0daf96f1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/components/i18n/LocaleRedirect.tsx` | 10 | 15 | AD가 낡음 | 확인 | `f4060790` / `b3089f25` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/components/i18n/LocaleRoot.tsx` | 36 | 36 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/components/mobile/ImportActivityModal.tsx` | 214 | 242 | AD가 낡음 | 미확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/MobileFeedPage.tsx` | 265 | 547 | 분기·방향 미확정 | 미확인 | `f4060790` / `3b94db92` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/mobile/MobileFitnessPage.tsx` | 652 | 1,213 | AD가 낡음 | 미확인 | `f4060790` / `58e42283` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/MobileLogPage.tsx` | 358 | 454 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/MobilePlanPage.tsx` | 317 | 124 | AD가 낡음 | 미확인 | `f4060790` / `06f1d4be` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/MobileSettingsPage.tsx` | 255 | 55 | AD가 낡음 | 미확인 | `f4060790` / `9b7902d3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/MobileTabBar.tsx` | 50 | 55 | AD가 낡음 | 미확인 | `f4060790` / `78ba6099` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/NotifSheet.tsx` | 89 | 121 | 분기·방향 미확정 | 미확인 | `1a726638` / `7e896795` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/mobile/SportFilterTabs.tsx` | 37 | 35 | AD가 낡음 | 미확인 | `f4060790` / `a5c347f1` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/mobile/WeekBars.tsx` | 123 | 123 | AD가 낡음 | 미확인 | `f4060790` / `a7b06b97` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/DateField.tsx` | 340 | 429 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/DisciplineBadge.tsx` | 26 | 31 | AD가 낡음 | 미확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/DisciplineTabs.tsx` | 118 | 130 | AD가 낡음 | 미확인 | `f4060790` / `66d31a0f` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/PageHeader.tsx` | 48 | 49 | AD가 낡음 | 미확인 | `f4060790` / `74a9748c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/SectionHeader.tsx` | 40 | 42 | AD가 낡음 | 미확인 | `f4060790` / `8e0cf266` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/StatBlock.tsx` | 69 | 74 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/TimeField.tsx` | 351 | 398 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/TopNav.tsx` | 801 | 626 | 분기·방향 미확정 | 미확인 | `1a726638` / `7e896795` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/components/redesign/index.ts` | 10 | 11 | AD가 낡음 | 미확인 | `f4060790` / `7d061b4e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/states/EmptyState.tsx` | 75 | 87 | AD가 낡음 | 미확인 | `f4060790` / `7d061b4e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/states/ErrorState.tsx` | 62 | 69 | AD가 낡음 | 미확인 | `f4060790` / `7d061b4e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/states/LoadingSkeleton.tsx` | 87 | 88 | AD가 낡음 | 미확인 | `f4060790` / `da684072` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/states/PermissionGate.tsx` | 45 | 54 | AD가 낡음 | 미확인 | `f4060790` / `7d061b4e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/redesign/states/index.ts` | 6 | 8 | AD가 낡음 | 미확인 | `f4060790` / `7d061b4e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/BackfillStatusCard.tsx` | 66 | 87 | AD가 낡음 | 미확인 | `f4060790` / `71d0af9b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/GearKitSection.tsx` | 535 | 507 | AD가 낡음 | 미확인 | `f4060790` / `aed63444` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/LayoutEditorCard.tsx` | 574 | 645 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneAccount.tsx` | 389 | 525 | AD가 낡음 | 미확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneApp.tsx` | 274 | 280 | AD가 낡음 | 미확인 | `f4060790` / `0daf96f1` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneConnections.tsx` | 251 | 294 | AD가 낡음 | 미확인 | `f4060790` / `9b7902d3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneDevice.tsx` | 1,299 | 1,405 | AD가 낡음 | 미확인 | `f4060790` / `08aec9f5` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneEquipment.tsx` | 627 | 800 | AD가 낡음 | 미확인 | `f4060790` / `cad4c9cf` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneHealthSources.tsx` | 319 | 321 | AD가 낡음 | 미확인 | `f4060790` / `579f4a22` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/PaneTraining.tsx` | 561 | 1 | AD가 낡음 | 미확인 | `f4060790` / `fb2769ec` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/ProfileHero.tsx` | 150 | 172 | AD가 낡음 | 미확인 | `f4060790` / `70df33f1` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/ThresholdSuggestionBanner.tsx` | 191 | 208 | AD가 낡음 | 미확인 | `f4060790` / `b46da35d` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/_primitives.tsx` | 340 | 262 | AD가 낡음 | 미확인 | `f4060790` / `8e0cf266` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/settings/dataFieldLabels.ts` | 248 | 248 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/components/settings/settings.css` | 114 | 314 | AD가 낡음 | 미확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/AdaptationBanner.tsx` | 142 | 125 | AD가 낡음 | 미확인 | `f4060790` / `efb30687` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/AdaptationSummary.tsx` | 116 | 114 | AD가 낡음 | 미확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/AddPlanSheet.tsx` | 315 | 399 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/AdjustedChip.tsx` | 41 | 41 | AD가 낡음 | 미확인 | `f4060790` / `ec061f31` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/GoalDetailsStep.tsx` | 528 | 465 | AD가 낡음 | 미확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/PlanPreviewStep.tsx` | 342 | 49 | AD가 낡음 | 미확인 | `f4060790` / `aed63444` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/RevalidatingIndicator.tsx` | 80 | 80 | AD가 낡음 | 미확인 | `f4060790` / `ec061f31` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/RunGoalSetupWizard.tsx` | 492 | 376 | AD가 낡음 | 미확인 | `f4060790` / `4ca95420` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/SwimGoalSetupWizard.tsx` | 520 | 525 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/WorkoutEditModal.tsx` | 541 | 608 | AD가 낡음 | 미확인 | `f4060790` / `08e2093e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/components/training/constants.ts` | 17 | 17 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/components/training/index.ts` | 5 | 5 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |

### 훅 (29쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/hooks/useActiveBikeProfile.ts` | 81 | 146 | AD가 낡음 | 미확인 | `f4060790` / `cad4c9cf` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useActivities.ts` | 441 | 953 | 분기·방향 미확정 | 미확인 | `f4060790` / `780268f7` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/hooks/useActivityMetrics.ts` | 155 | 195 | 분기·방향 미확정 | 미확인 | `f4060790` / `cf65ab5b` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/hooks/useActivityNarrative.ts` | 147 | 186 | AD가 낡음 | 미확인 | `f4060790` / `0bad5129` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useActivityNarrativePeek.ts` | 93 | 106 | AD가 낡음 | 미확인 | `f4060790` / `a1b376da` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useBackfillJob.ts` | 32 | 40 | AD가 낡음 | 미확인 | `f4060790` / `cad4c9cf` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useBikeProfiles.ts` | 99 | 111 | AD가 낡음 | 미확인 | `f4060790` / `814bd344` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useCourses.ts` | 87 | 47 | 분기·방향 미확정 | 미확인 | `f4060790` / `1483d581` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/hooks/useDefaultSport.ts` | 44 | 56 | AD가 낡음 | 미확인 | `f4060790` / `9b48f037` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useDeviceSettings.ts` | 328 | 326 | AD가 낡음 | 미확인 | `f4060790` / `890e27e2` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useExport.ts` | 516 | 545 | AD가 낡음 | 미확인 | `f4060790` / `bb45ecbe` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useFirestore.ts` | 104 | 139 | AD가 낡음 | 미확인 | `f4060790` / `e5360d2e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useFitnessTimeseries.ts` | 49 | 120 | AD가 낡음 | 미확인 | `f4060790` / `c012ab30` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useFreshTraining.ts` | 117 | 363 | AD가 낡음 | 미확인 | `f4060790` / `0840e89a` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useFriends.ts` | 162 | 268 | AD가 낡음 | 미확인 | `f4060790` / `71d0af9b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useGear.ts` | 69 | 84 | AD가 낡음 | 미확인 | `f4060790` / `bbaf1804` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useGlobalSearch.ts` | 29 | 30 | AD가 낡음 | 미확인 | `f4060790` / `ce26b4ef` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useGroup.ts` | 139 | 425 | AD가 낡음 | 미확인 | `f4060790` / `ea97ef48` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useGroupNextEvents.ts` | 91 | 156 | AD가 낡음 | 미확인 | `f4060790` / `ea97ef48` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useGroupRides.ts` | 83 | 194 | AD가 낡음 | 미확인 | `f4060790` / `a4bf7f28` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useHealthConnections.ts` | 54 | 55 | AD가 낡음 | 미확인 | `f4060790` / `c15246b4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useHealthPreferences.ts` | 75 | 76 | AD가 낡음 | 미확인 | `f4060790` / `c15246b4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useLocalizedNavigate.ts` | 43 | 64 | AD가 낡음 | 확인 | `f4060790` / `66447f2e` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/hooks/useMobile.ts` | 19 | 23 | AD가 낡음 | 미확인 | `f4060790` / `0d9dd4ed` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useNotificationInbox.ts` | 186 | 357 | 분기·방향 미확정 | 미확인 | `1a726638` / `0daf96f1` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/hooks/usePdc.ts` | 51 | 95 | AD가 낡음 | 미확인 | `f4060790` / `10c310b3` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/hooks/useSegmentCreator.ts` | 41 | 41 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/hooks/useStrava.ts` | 175 | 211 | 분기·방향 미확정 | 미확인 | `f4060790` / `0840e89a` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/hooks/useTrainingSummary.ts` | 40 | 41 | AD가 낡음 | 미확인 | `f4060790` / `c15246b4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |

### 서비스·유틸 (46쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/config/navHubs.ts` | 134 | 139 | 분기·방향 미확정 | 미확인 | `f4060790` / `66447f2e` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/contexts/AuthContext.tsx` | 195 | 256 | 분기·방향 미확정 | 확인 | `f4060790` / `3cbb6849` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/contexts/LocaleContext.tsx` | 100 | 159 | AD가 낡음 | 확인 | `f4060790` / `0daf96f1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/contexts/ThemeContext.tsx` | 114 | 129 | AD가 낡음 | 확인 | `f4060790` / `8e6157a4` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/contexts/ToastContext.tsx` | 80 | 103 | AD가 낡음 | 미확인 | `f4060790` / `70df33f1` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/features/board/useBoard.ts` | 317 | 422 | 분기·방향 미확정 | 미확인 | `f4060790` / `f1cbcac4` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/features/board/useBoardLike.ts` | 102 | 176 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/features/board/useComment.ts` | 68 | 59 | AD가 낡음 | 미확인 | `f4060790` / `f1cbcac4` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/services/analytics.ts` | 108 | 126 | AD가 낡음 | 확인 | `f4060790` / `588b803b` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/services/deviceSettingsClient.ts` | 344 | 344 | 같음 | 미확인 | `f4060790` / `3e26a644` | 동일 blob | 보류 |
| `src/services/errorLogger.ts` | 50 | 246 | AD가 낡음 | 확인 | `f4060790` / `4d457a8e` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/services/firebase.ts` | 126 | 214 | 관리자 기능 덧붙음 | 확인 | `06e997b4` / `4d457a8e` | 배포 프로필·App Check (AD 06e997b) | 보류 |
| `src/services/impersonation.ts` | 76 | 337 | 분기·방향 미확정 | 확인 | `f4060790` / `c68dde9a` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/services/routeTiming.ts` | 178 | 168 | AD가 낡음 | 미확인 | `f4060790` / `170bbd18` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/services/sentry.ts` | 70 | 126 | AD가 낡음 | 확인 | `f4060790` / `0840e89a` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/services/slowRequests.ts` | 193 | 304 | AD가 낡음 | 미확인 | `f4060790` / `8fb8e248` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/services/syncRiderMetrics.ts` | 124 | 164 | AD가 낡음 | 미확인 | `f4060790` / `c9222ab7` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/services/webVitals.ts` | 73 | 73 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/shared/deviceSettings/schema.ts` | 723 | 723 | 분기·방향 미확정 | 미확인 | `f4060790` / `9713fcf7` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/types/bikeProfile.ts` | 93 | 93 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/activityFilter.ts` | 26 | 26 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/activitySanity.ts` | 125 | 135 | AD가 낡음 | 확인 | `f4060790` / `9ef1a6e5` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/utils/activityTime.ts` | 65 | 29 | AD가 낡음 | 미확인 | `f4060790` / `fa3b3575` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/cohort.ts` | 27 | 27 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/dateUtils.ts` | 5 | 28 | AD가 낡음 | 미확인 | `f4060790` / `d85929dc` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/disciplineFilter.ts` | 66 | 73 | AD가 낡음 | 미확인 | `f4060790` / `c68dde9a` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/estimateTSS.ts` | 86 | 162 | AD가 낡음 | 미확인 | `f4060790` / `1f985359` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/event-time.ts` | 41 | 56 | AD가 낡음 | 미확인 | `f4060790` / `eeb22148` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/exportCsv.ts` | 27 | 27 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/exportFit.ts` | 245 | 254 | AD가 낡음 | 미확인 | `f4060790` / `1887beb0` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/exportGpx.ts` | 75 | 79 | AD가 낡음 | 미확인 | `f4060790` / `1887beb0` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/exportTcx.ts` | 98 | 104 | AD가 낡음 | 미확인 | `f4060790` / `1887beb0` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/fitnessMetrics.ts` | 100 | 99 | AD가 낡음 | 미확인 | `f4060790` / `db742be6` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/icsExport.ts` | 69 | 82 | AD가 낡음 | 미확인 | `f4060790` / `3e26a644` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/inviteCode.ts` | 9 | 9 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/lazyWithRetry.tsx` | 55 | 44 | AD가 낡음 | 미확인 | `f4060790` / `40bd5b46` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/localeDate.ts` | 12 | 21 | AD가 낡음 | 미확인 | `f4060790` / `0daf96f1` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/mapbox.ts` | 55 | 67 | AD가 낡음 | 확인 | `f4060790` / `504694ce` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/utils/polyline.ts` | 95 | 98 | AD가 낡음 | 확인 | `f4060790` / `a7b06b97` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/utils/sportType.ts` | 39 | 39 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/utils/streamTime.ts` | 29 | 32 | AD가 낡음 | 미확인 | `f4060790` / `ce26b4ef` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/timeAgo.ts` | 14 | 33 | AD가 낡음 | 미확인 | `f4060790` / `ce26b4ef` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/units.ts` | 65 | 65 | AD가 낡음 | 확인 | `f4060790` / `fc95122e` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/utils/virtualPower.ts` | 122 | 142 | AD가 낡음 | 미확인 | `f4060790` / `db8286d9` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/utils/workoutDiscipline.ts` | 19 | 22 | AD가 낡음 | 미확인 | `f4060790` / `a60f799e` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/vite-env.d.ts` | 28 | 49 | 관리자 기능 덧붙음 | 미확인 | `06e997b4` / `588b803b` | 배포 프로필·App Check (AD 06e997b) | 보류 |

### i18n (37쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/i18n/detector.ts` | 46 | 51 | AD가 낡음 | 확인 | `f4060790` / `0daf96f1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/glossary.md` | 58 | 58 | 같음 | 미확인 | `f4060790` / `9713fcf7` | 동일 blob | 보류 |
| `src/i18n/index.ts` | 111 | 118 | 분기·방향 미확정 | 확인 | `f4060790` / `0daf96f1` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/activity.json` | 729 | 3,077 | AD가 낡음 | 확인 | `f4060790` / `5fffa4d3` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/athlete.json` | 46 | 171 | AD가 낡음 | 미확인 | `f4060790` / `ec54bf15` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/en/auth.json` | 48 | 112 | AD가 낡음 | 확인 | `f4060790` / `51926e56` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/board.json` | 123 | 227 | 분기·방향 미확정 | 미확인 | `f4060790` / `5fffa4d3` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/common.json` | 231 | 631 | 분기·방향 미확정 | 확인 | `1a726638` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 공통 부분만 |
| `src/i18n/resources/en/course.json` | 126 | 325 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/dashboard.json` | 308 | 780 | AD가 낡음 | 확인 | `f4060790` / `06f1d4be` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/event.json` | 613 | 806 | 분기·방향 미확정 | 미확인 | `f4060790` / `92aeed48` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/fitness.json` | 380 | 1,459 | AD가 낡음 | 확인 | `f4060790` / `1db31168` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/friends.json` | 37 | 98 | AD가 낡음 | 미확인 | `f4060790` / `53286506` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/en/group.json` | 271 | 641 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/lab.json` | 43 | 45 | AD가 낡음 | 확인 | `f4060790` / `122b1086` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/legal.json` | 392 | 684 | AD가 낡음 | 확인 | `f4060790` / `fa3b3575` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/en/mypage.json` | 21 | 22 | AD가 낡음 | 미확인 | `f4060790` / `7b64353a` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/en/segment.json` | 172 | 376 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/en/settings.json` | 812 | 1,133 | 분기·방향 미확정 | 확인 | `f4060790` / `94f70834` | 이전 동일 blob 및 일방 선후관계 미확인 | 공통 부분만 |
| `src/i18n/resources/en/training.json` | 671 | 1,359 | AD가 낡음 | 확인 | `f4060790` / `9b9bb32e` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/activity.json` | 736 | 3,077 | AD가 낡음 | 확인 | `f4060790` / `5fffa4d3` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/athlete.json` | 46 | 171 | AD가 낡음 | 미확인 | `f4060790` / `ec54bf15` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/ko/auth.json` | 48 | 112 | AD가 낡음 | 확인 | `f4060790` / `51926e56` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/board.json` | 123 | 227 | 분기·방향 미확정 | 미확인 | `f4060790` / `5fffa4d3` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/ko/common.json` | 231 | 631 | 분기·방향 미확정 | 확인 | `1a726638` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 공통 부분만 |
| `src/i18n/resources/ko/course.json` | 126 | 325 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/ko/dashboard.json` | 308 | 780 | AD가 낡음 | 확인 | `f4060790` / `06f1d4be` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/event.json` | 613 | 802 | 분기·방향 미확정 | 미확인 | `f4060790` / `92aeed48` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/ko/fitness.json` | 380 | 1,459 | AD가 낡음 | 확인 | `f4060790` / `1db31168` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/friends.json` | 37 | 98 | AD가 낡음 | 미확인 | `f4060790` / `53286506` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/ko/group.json` | 271 | 639 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/ko/lab.json` | 43 | 45 | AD가 낡음 | 확인 | `f4060790` / `122b1086` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/legal.json` | 392 | 684 | AD가 낡음 | 확인 | `f4060790` / `fa3b3575` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/i18n/resources/ko/mypage.json` | 21 | 22 | AD가 낡음 | 미확인 | `f4060790` / `7b64353a` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/i18n/resources/ko/segment.json` | 172 | 374 | 분기·방향 미확정 | 미확인 | `f4060790` / `3edb3207` | 이전 동일 blob 및 일방 선후관계 미확인 | 보류 |
| `src/i18n/resources/ko/settings.json` | 812 | 1,133 | 분기·방향 미확정 | 확인 | `f4060790` / `94f70834` | 이전 동일 blob 및 일방 선후관계 미확인 | 공통 부분만 |
| `src/i18n/resources/ko/training.json` | 671 | 1,359 | AD가 낡음 | 확인 | `f4060790` / `9b9bb32e` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |

### 테마 (27쌍)

| 두 저장소 공통 경로 | AD 줄 | FE 줄 | 관계 | 정적 참조 | 최신 AD / FE | 근거 | 판정 |
| --- | ---: | ---: | --- | --- | --- | --- | --- |
| `src/index.css` | 310 | 164 | AD가 낡음 | 확인 | `f4060790` / `70df33f1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/OriderTheme.ts` | 37 | 37 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/OriderThemeProvider.tsx` | 235 | 190 | AD가 낡음 | 확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/README.md` | 65 | 137 | AD가 낡음 | 미확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/theme/components/Alert.tsx` | 50 | 50 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/components/Button.tsx` | 94 | 119 | AD가 낡음 | 확인 | `f4060790` / `976337b6` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Card.tsx` | 70 | 82 | AD가 낡음 | 확인 | `f4060790` / `d85929dc` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Chip.tsx` | 28 | 45 | AD가 낡음 | 확인 | `f4060790` / `9b7902d3` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/IconButton.tsx` | 34 | 43 | AD가 낡음 | 확인 | `f4060790` / `70df33f1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Input.tsx` | 78 | 89 | AD가 낡음 | 확인 | `f4060790` / `9926d719` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Progress.tsx` | 30 | 30 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/components/README.md` | 154 | 543 | AD가 낡음 | 미확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 보류 |
| `src/theme/components/Stack.tsx` | 48 | 48 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/components/Stat.tsx` | 49 | 55 | AD가 낡음 | 확인 | `f4060790` / `64d15722` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Switch.tsx` | 25 | 25 | AD가 낡음 | 확인 | `f4060790` / `ec061f31` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/Text.tsx` | 101 | 103 | AD가 낡음 | 확인 | `f4060790` / `845cfcc1` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/cn.ts` | 24 | 24 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/components/components.css` | 433 | 1,033 | AD가 낡음 | 확인 | `f4060790` / `7e899f30` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/components/index.ts` | 43 | 84 | AD가 낡음 | 확인 | `f4060790` / `94f70834` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/index.ts` | 8 | 8 | AD가 낡음 | 확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/themes/appParityTheme.ts` | 122 | 126 | AD가 낡음 | 확인 | `f4060790` / `06221497` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/themes/defaultTheme.ts` | 123 | 14 | AD가 낡음 | 확인 | `f4060790` / `a2fa4a6a` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/themes/index.ts` | 16 | 16 | 같음 | 확인 | `f4060790` / `9713fcf7` | 동일 blob | 합치기 |
| `src/theme/tokens/colors.ts` | 73 | 76 | AD가 낡음 | 확인 | `f4060790` / `06221497` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/tokens/dimens.ts` | 80 | 58 | AD가 낡음 | 확인 | `f4060790` / `a2fa4a6a` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/tokens/index.ts` | 3 | 4 | AD가 낡음 | 확인 | `f4060790` / `48e7c70b` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |
| `src/theme/tokens/typography.ts` | 66 | 135 | AD가 낡음 | 확인 | `f4060790` / `a36eec7c` | AD 현재 blob = FE 과거 `9713fcf` | 공통 부분만 |

## 조사 중 확인한 결함과 검증 공백

- AD의 `copy-locales.ts`는 관리자 진입점에서 사용하는 네임스페이스만 골라내지 않고 전체 리소스를 복제합니다. 오래된 공개 화면의 번역도 AD 배포 출력으로 들어갈 수 있습니다. 실제 산출물은 원본 설정에서 추론했으며 빌드로 확인하지 않았습니다.
- `verify-admin-dist.mjs`는 AD HTML이 공개 진입 번들을 참조하는지 확인합니다. 공개 FE 산출물에서 AD 코드나 문자열이 유입되지 않았음을 증명하는 역방향 검사는 이 AD 가드에서 확인할 수 없습니다. 두 앱 통합 시 필요한 검증 공백입니다.
