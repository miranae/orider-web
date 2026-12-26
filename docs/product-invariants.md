# 제품 원칙 (Product invariants)

PR 하나로 깨지기 쉬운 제품 결정을 모은 문서입니다. 머지 게이트(`scripts/merge-pr.sh`)는 이 문서의 **base 브랜치 판**을 AI 리뷰 입력에 넣고, 원칙을 어기는 변경을 BLOCK 하게 합니다. 기계로 확인할 수 있는 원칙은 `npm run check:product-invariants` 가 함께 검사합니다.

This file lists product decisions that a single PR can silently break. The merge gate feeds the base-branch copy of this file to the AI reviewer and blocks violations; rules marked **[검사]** are also enforced by `npm run check:product-invariants`.

**원칙을 바꾸려면** 이 문서와 `scripts/check-product-invariants.mjs`(허용 목록 포함)를 고치는 PR 을 올립니다. 이 파일들을 바꾼 PR 은 저장소 관리자의 GitHub 승인(APPROVED)이 있어야 머지됩니다. 기능 PR 안에서 원칙을 슬쩍 바꾸지 마세요.

---

## 개인정보·권한 (Privacy & authority)

### P1. 활동 공개 범위가 활동 세부내용 전체의 공개 범위를 정한다 **[검사]**
활동을 볼 수 있는 사람은 `visibility`로 정하며, 공개 범위상 접근이 허용된 클라이언트에게는 그 활동의 세부내용 전체를 공개합니다 — 경로·위치·지도·시작·끝 지점, 사진·메모, 그리고 분석 전체(심박·파워·훈련 지표(TSS·IF)·케이던스·칼로리와 분석에 쓰인 개인 기준값(FTP·최대 심박 설정·LTHR), 이를 포함한 생성 문장·저장 분석 이력)까지입니다. 항목별로 세분화한 공개 설정은 두지 않습니다(2026-12-04 사용자 확정 — 2026-11-23 분석 확대 결정(miranae/orider-g1-web#3967·miranae/orider-web#1821)을 활동 세부내용 전체로 넓힘. 그 이전 결정 2026-11-13 miranae/orider-g1-app#3348 을 대체).

- 「분석 전체」에는 개인 기준값(FTP·최대 심박 설정·LTHR·역치 페이스)과 그것으로 계산한 값이 모두 포함됩니다 — FTP 대비 값(IF·존·파워 커브의 FTP 비율), 체중으로 나눈 값(W/kg, `contextSnapshot.weightKg`), 존 경계, 페달링·최고 노력·W'·부하까지입니다(2026-11-24 사용자 결정). 클라이언트는 받은 분석 필드를 소유자 여부로 다시 거르지 않습니다. 소유자 전용 동작(수정·공개 범위·사진·내보내기·삭제·업로드·재분석·FTP 결정·AI 분석 생성 등), 소유자가 자기 공유 이미지에 고르는 공유 카드 개인정보 선택, 센서 품질 억제는 그대로 둡니다.
- 세부내용 일부(경로·위치·분석·기준값 등)를 숨기고 싶은 사용자는 활동 공개 범위를 좁힙니다(비공개·친구 공개).
- 지도 보호(`activityMapPrivacyV1`, 시작·끝 근처 경로 숨김)와 주소 보호도 항목별 설정이므로 폐지합니다(2026-12-04 사용자 결정). 새 코드에서 읽거나 쓰지 않으며, 남은 화면·필드·처리는 제거 대상입니다.
- 서버는 비소유자 상세·스트림·피드·탐색·개요·분석 이력 응답을 활동 접근 권한으로만 거릅니다. 접근이 허용된 뷰어(공개 활동이면 비로그인 포함)에게는 분석 전체를 반환합니다. 소유자 본인 응답과 저장된 분석 원본·이력은 유지합니다. 경로·위치도 접근이 허용된 뷰어에게는 숨김 처리 없이 반환합니다.
- 웹·iOS·Android는 같은 규칙을 따릅니다. 남은 항목별 공개 설정 화면은 제거 대상입니다.
- 폐지한 `hideHr`·`hidePower` 필드는 다시 읽거나 쓰지 않습니다.
- **웹 홈 피드의 지도 미리보기**는 현재 뷰어의 피드 조회 시점에 서버가 승인한 응답을 같은 로그인 세션에서 사용합니다(2026-12-02 사용자 결정). **피드에 보이는 활동이면 지도도 볼 수 있으므로**, 피드 카드는 지도를 그리기 위해 접근 권한을 다시 확인하지 않습니다(2026-12-04 사용자 결정, miranae/orider-web#2106). 저장된 썸네일이 있으면 그대로, 없으면 피드가 준 경로를 지도 타일 위에 그리고, 피드가 준 리비전이 있으면 기존 썸네일 발행 경로로 생성합니다. 피드가 갱신될 때 다음 값을 반영하며, 갱신 전까지 이전 응답(공개 범위 변경 전 경로 포함)이 보일 수 있습니다 — 이는 허용된 지연입니다. 피드 승인과 현재 세션이 다른 카드, 홈 피드 이외 화면은 기존 지도 검증 경로를 유지합니다. 원본 GPS 경계는 유지합니다.

*Visibility selects the audience, and anyone allowed to see an activity also sees its full analysis, including personal thresholds and every value derived from them — FTP-relative values, weight-derived values (W/kg, `contextSnapshot.weightKg`), zone boundaries, pedaling, peak efforts, W' and load (policy change 2026-11-23, extended 2026-11-24); there are no per-field public-data settings and clients do not re-filter analysis fields by ownership. Owner-only actions, the owner's share-card privacy choices, owner responses and saved originals remain intact. Since 2026-12-04 the same rule covers every activity detail — route, location, map, photos, notes — and map privacy (start/end hiding) is removed; narrow the visibility to hide anything.*

전체 누적 요약은 별도 공개 계약입니다(2026-11-18 사용자 확정, miranae/orider-web#1725). 비로그인·타인·친구·본인에게 비공개 활동까지 포함한 전체 활동 수·누적 거리·누적 운동시간·누적 상승고도를 동일하게 제공합니다. 이 네 항목과 준비 상태·버전·항목별 결측 정보만 공개하며, 활동이 한 건뿐인 경우에도 같은 정책을 적용합니다. 활동 목록·개별 상세·시간·위치·경로·사진·메모·민감 지표의 기존 권한은 유지합니다. 계정 삭제·차단 제한을 우회하지 않습니다. 상세 공개 범위를 누적 요약의 집계 조건으로 사용하거나 활동 공개 설정을 바꾸도록 요구하지 않습니다.

*Whole-history cumulative count, distance, exercise duration and elevation are public for every viewer, including private activities and single-activity accounts. Only these totals and readiness/version/completeness metadata are public; individual activity access and account/block restrictions still apply.*


이슈 #1725의 기존 계정 일괄 백필·초기화·통계 원장 보정은 2026-11-18 사용자의 명시적 지시에 따라 제외합니다. 정본 집계가 아직 없거나 준비/복구 중이면 수치를0으로 만들지 않고 pending/failed 상태를 제공합니다. 이는 공개 범위에 따른 집계 차등이 아니며, 기존 계정의 미준비 상태 자체를 공개 정책 위반으로 간주해 백필을 요구하지 않습니다. 공개 조회에서 초기화를 시작하지 않습니다.

*For #1725, existing-account bulk backfill, initialization and ledger repair are explicitly excluded by the user. Missing/unready canonical aggregates may return pending/failed without numbers; this readiness state is not an audience-based privacy restriction. Public reads must not start initialization.*

### P1a. 같은 뷰어의 서버 승인 응답을 유효 기간 안에 재사용한다

웹에서 최초 서버 조회가 승인한 활동 공개 범위는 활동 전체에 적용됩니다. 같은 Firebase UID가 같은 활동과 조회 조건에서 받은 유효한 응답은 로그인 시각이나 SDK 사용자 객체가 재로그인으로 바뀌어도 재사용할 수 있습니다. 화면 복귀, 스크롤, 확대, 탭 포커스와 변경 신호 재연결은 새 조회를 시작하는 이유가 아닙니다. 응답 유효 기간은 연장하지 않습니다.

다른 UID·활동·조회 조건에는 기존 승인을 적용하지 않습니다. 다음 실제 서버 조회에서 새로운 공개 범위를 적용하고, 서버의 명시적인 활동 접근 거부를 받으면 현재 뷰어에게 해당 활동 데이터를 표시하지 않습니다. 자료 종류나 화면마다 별도 공개 범위 또는 재확인 조건을 두지 않습니다.

*Reuse a server-authorized activity response for the same Firebase UID, activity, and query within its original lifetime, including after reauthentication changes the login timestamp or SDK user object. Navigation, scrolling, tab focus, and reconnecting the change-signal stream do not trigger a repeat read. Apply updated access on the next actual server read, and remove activity data on explicit denial. Activity visibility is a single decision for the entire activity.*

### P2. 기본값: 프로필 공개, 활동 나만 보기, 월드 위치 공개
프로필은 설정하지 않았으면 공개입니다. 활동은 기본 「나만 보기」입니다. 기본값을 바꾸는 변경(초기값, 미설정 해석, 폴백)은 원칙 변경입니다.

**월드 위치는 기본 공개입니다(2026-11-29 사용자 결정).** 오라이더 월드는 실외(오프라인) 주행과 실내(온라인·가상 코스) 주행을 한 화면에서 서로 확인하는 곳입니다. 주행 중인 라이더의 실시간 위치는 기본적으로 모두에게 보입니다 — 세계 지도, 모임·이벤트 관전, 실내 동료 화면 모두입니다.

- 위치 공개 범위(`users/{uid}.locationVisibility`)가 없으면 공개(`everyone`)로 해석합니다. 서버(월드·Functions·rules)·iOS·Android·웹이 같은 기본값을 씁니다. 주행 중 위치 공유 켜짐도 기본값입니다.
- 노출을 줄이는 것은 **솔로 주행**에서 본인이 고른 범위뿐입니다. 「비공개」(`private`)는 고립된 솔로 주행을 위한 선택으로, 솔로 주행 위치를 누구에게도 보내지 않습니다. 「친구 공개」(`friends`)는 솔로 주행 위치를 친구에게만 보냅니다.
- **비공개는 솔로 주행에서만 가능합니다.** 모임·이벤트(그룹 주행)에 참가해 주행하는 동안에는 공개 범위 설정과 관계없이 세계 지도를 포함해 모두에게 보입니다.
- 운영자(모임·이벤트 주최자·호스트·관리자) 화면은 안전 관리를 위해 항상 참가자 전원의 위치를 봅니다.
- 차단 관계, 팀 범위, 모임·이벤트 자격, 계정 삭제 같은 기존 권한 경계는 그대로 지킵니다.
- 미설정을 비공개로 해석하거나, 노출을 줄이는 새 기본값·폴백·게이트를 추가하는 변경은 원칙 위반입니다.

*Profiles default to public; activities default to private ("only me"). Live world location defaults to public: O-Rider World shows outdoor and indoor (virtual) rides together, so a moving rider is visible to everyone — world map, meeting/event spectating and indoor peers. A missing `locationVisibility` means `everyone` on every surface (server, iOS, Android, web), and location sharing during a ride is on by default. Only the rider's own choice narrows exposure, and only for solo rides: `private` (isolated solo riding) is sent to no one and `friends` to friends only. Privacy is solo-only: while riding in a meeting or event (group ride) the rider is visible to everyone, including the world map, regardless of the setting. Operators always see all participants for safety. Blocks, team scope, meeting/event eligibility and account deletion still apply. Treating "unset" as private, or adding defaults, fallbacks or gates that reduce exposure, violates this invariant.*

### P3. 권한은 서버와 Firestore rules 가 강제한다
웹 화면은 보안 경계가 아닙니다. 버튼을 숨기거나 화면에서 거르는 것으로 권한을 대신하지 않습니다. 권한이 필요한 동작은 서버(callable·rules)가 막아야 하고, 화면 처리는 표시만 맞춥니다.
*The frontend is not a security boundary; authorization lives in Cloud Functions and Firestore rules.*

### P4. 사용자 설정은 계정(uid)별로 저장한다 **[검사]**
사용자 취향·초안·캐시를 `localStorage` 에 둘 때는 키에 uid 를 넣습니다. 계정에 묶이지 않은 키는 계정 전환이나 위임 로그인 세션에서 다른 사람의 값이 섞입니다. 계정과 무관한 값(언어·테마 등)만 예외입니다.
*Browser storage keys for user preferences must be namespaced by uid.*

### P5. 위임 로그인 토큰은 `#impersonateToken=` 으로만 받는다 **[검사]**
관리자 위임 로그인 토큰은 URL fragment(`#` 뒤)로만 받습니다. 쿼리(`?impersonateToken=`)로 온 토큰은 거부합니다. 쿼리는 서버 로그·Referer 로 새기 때문입니다. 웹·서버·운영자 웹 3개 저장소가 함께 지키는 계약입니다.
*Impersonation tokens are accepted only from the URL fragment, never from the query string.*

## 수치·분석 (Metrics & analysis)

### P6. 지표는 서버 정본 하나만 쓴다
파생 지표(TSS·NP·존·체력 등)는 서버(metrics 또는 presentation)가 한 곳에서 계산합니다. 화면은 읽기만 합니다. 값이 없으면 화면에서 추정하거나 다시 계산하지 말고 비워 둡니다.

**예외 — 실내 동료 실시간 지표:** 실내 모임 동료 실시간 지표(원래 파워, 사용자가 입력한 체중, 기기 데이터 필드의 파워존·심박존, 심박, 케이던스)는 보내는 기기가 계산한 값을 서버가 그대로 전달합니다. **실시간 공유·표시 전용**이며 기록·순위·분석에 저장하거나 쓰지 않습니다. 저장되는 파생 지표는 계속 서버가 계산합니다.
*Derived metrics are computed once on the server; the UI only reads them and leaves gaps empty. Exception: live indoor-meeting peer metrics (raw power, user-entered weight, the device data-field power and HR zones, HR and cadence) are computed on the sender's device and relayed by the server as-is; they are for live sharing and display only and are never stored or used for records, rankings or analysis. Stored derived metrics remain server-computed.*

**예외 — 본인 주행 중 파워 지표:** 본인 화면의 주행 중 표시(주행 데이터필드, 실내 일시정지 요약 카드)에 한해 기기에서 계산한 NP·IF·TSS를 보여 줄 수 있습니다(2026-12-25 관리자 결정). 값이 없으면 뺍니다. 저장 후 분석과 기록은 계속 서버 정본만 씁니다.
*Exception: the rider's own in-ride display (ride data fields and the indoor pause summary card) may show NP, IF and TSS computed on the device (admin decision, 2026-12-25). Missing values are left out. Post-ride analysis and records keep using only the server values.*

### P7. 분석 결과는 스냅샷이다
AI 분석 등 저장된 분석 결과는 데이터나 분석기 판이 바뀌어도 가리거나 지우지 않습니다. 「다시 분석할 수 있음」 안내만 붙입니다. 다시 분석해도 이전 결과의 이력은 남깁니다.
타인에게 반환하는 공개 응답은 P1의 활동 접근 권한 기준을 적용하며 저장된 원본·이력은 변경하지 않습니다.

*Stored analyses are snapshots: never hide or delete them when inputs change; offer re-analysis and keep history.*

### P8. 비공개 활동도 순위에는 반영한다
로컬 레전드 같은 순위는 비공개 활동도 집계에 넣고, 표시만 가립니다. 비공개로 바꿨다고 순위에서 빼지 않습니다.
*Private activities still count toward rankings; only their display is hidden.*

### P9. 러닝을 라이딩보다 낮은 등급으로 다루지 않는다
라이딩과 러닝은 같은 베타입니다. 러닝만 기능을 빼거나 뒤로 미루거나 낮은 품질로 두지 않습니다.
*Running is a first-class sport, equal to cycling.*

## 구조 (Architecture)

### P10. 활동 지도 썸네일은 처음 쓰는 한 곳에서 웹 렌더러로 한 번 만든다 **[검사]**
활동 지도 썸네일은 그 활동의 썸네일을 처음 쓰게 되는 클라이언트 한 곳에서 한 번 만들고, 서버가 정본으로 저장합니다. 이후 모든 클라이언트(웹·iOS·Android)는 그 정본을 씁니다(2026-12-04 사용자 확정).

- 렌더러는 웹 하나입니다. 웹은 직접, 앱(iOS·Android)은 숨긴 웹뷰로 웹 썸네일 화면을 열어 만듭니다. 앱 네이티브 지도(MapKit 등)로 만든 이미지는 정본으로 올리지 않습니다.
- 썸네일에는 지도 + 경로 + 마커(시작·끝 지점, 구간 메달, 사진 위치)를 넣습니다.
- 서버가 미리 렌더하지 않습니다(헤드리스 브라우저 포함). 지도 이미지 API(Static API)로 만드는 방식은 2026-05 폐기했고 다시 도입하지 않습니다.
- 정본 교체(다시 만들기)는 활동 주인만 합니다.

*Activity map thumbnails are rendered once, by the web renderer, at the first client that uses them (apps use a hidden web view); they show map + route + markers (start/end, segment medals, photo locations). No server pre-rendering and no static map image APIs.*

### P11. 변경은 신호로 알리고, 값은 기존 조회로 다시 받는다

**웹의 승인된 활동 데이터 예외(P1a):** 변경 신호용 연결이 끊기거나 다시 붙는 것만으로 유효한 콘텐츠를 다시 조회하지 않습니다. 실제 변경 신호와 권한 거부는 반영하고, 이후 새 조회에서는 서버 권한을 적용합니다. 이 예외는 이미 받은 활동 데이터에 적용합니다.

*For already-authorized web activity data, a signal-stream disconnect or reconnect alone does not trigger a repeat read. Apply actual change and access-denied signals and enforce server authorization on new reads.*

다른 화면·사용자의 변경은 신호(시퀀스 번호 등)로 알리고, 값은 기존 조회로 다시 읽습니다. 모든 경우를 이벤트 내용으로 덮어쓰거나 주기적 폴링으로 대신하지 않습니다.

**웹 홈 피드 지도 미리보기:** P1의 범위에서는 피드 응답 갱신 시점에 새 값을 반영합니다. 피드 카드는 화면에 들어올 때 지도 신호를 구독하거나 접근 권한을 다시 조회하지 않습니다(2026-12-04). *Web home-feed map previews use the server-authorized feed snapshot for the same viewer session and update with the feed; a card shown in the feed may show its map without re-verifying access (2026-12-04). Cards for start/end-protected activities, mismatched sessions and other map surfaces follow their existing verification paths.*

**예외 — Redis 실시간 경로:** Redis와 이를 쓰는 월드 서버(WebSocket·SSE) 경로에서는 신호와 데이터를 구분하지 않습니다. 이 경로로 받은 변경 값(위치·프레임·상태·알림 내용 등)은 다시 조회하지 않고 바로 반영해도 됩니다. 서버는 구독자마다 권한을 확인한 값만 보내고, 순번이 건너뛰거나 다시 연결하면 최신 snapshot으로 맞춥니다. 이 경로가 실패하면 기존 Firestore·API 경로로 자동 복귀합니다(짧은 순단 허용). 주기적 폴링 금지는 이 경로에도 그대로 적용합니다.

**서버 장애와 개별 연결 끊김의 구분:** 위의 자동 복귀는 서버 쪽 장애(Redis 발행 실패·차단기 열림·Redis 비활성, 그리고 월드 서버 접속 불가 — 핸드셰이크가 한 번도 성공하지 못한 채 연속 실패가 30초 넘게 이어지는 경우)일 때의 규칙이며, 이때 서버는 Firestore 신호 쓰기를 다시 시작합니다. Redis가 정상이면 서버는 같은 변경의 Firestore 신호 문서 쓰기를 생략할 수 있습니다. 연결된 뒤 끊긴 개별 클라이언트는 재연결로만 회복하고, 재연결에 성공하면 최신 snapshot을 받거나 기존 조회를 한 번 다시 해 놓친 변경을 채웁니다. 끊긴 동안(WebSocket이 계속 막힌 환경 포함) 그 클라이언트의 갱신 공백은 허용하며, 화면을 다시 열거나 새로고침하면 회복합니다. 이 공백을 메우려고 주기적 조회나 클라이언트별 Firestore 신호 쓰기를 추가하지 않습니다.
**모임 위치 전체 장애 예외(g1-web#4203).** 월드 정상·부분 단절·공통 상태 미확인 시 모임의 동료 좌표는 연결된 월드에서 받습니다. 서버가 공통 전체 장애 회차를 확인한 동안에 한해 활성 HUD와 관전 화면(웹 관전 포함, g1-web#4215)은 같은 폴러로 4초 이상 간격을 두고 최신 실제 측정만 조회합니다. 계정·모임·회차·수명·현재 자격을 확인하며 복구 즉시 폴링과 보간을 중단합니다. 구버전 앱은 회차와 원본 측정 시각을 보내지 않으므로 주행 기록과 체크포인트·명단은 유지하되 동료 프레임을 받거나 폴백 좌표를 갱신하지 않습니다. 신호 버전만으로는 새 회차나 위치의 측정 시각을 입증할 수 없습니다. Android·iOS 모두 이 계약을 지원하는 릴리스로 갱신해야 장애 좌표를 표시할 수 있습니다.
*Use change signals as triggers, then re-read through the normal query; don't push full state or poll. Exception: on Redis-backed realtime paths (the world server's WebSocket/SSE) signals and data are not distinguished — values received there may be applied directly, provided the server sends only per-subscriber authorized values and resyncs on sequence gaps or reconnects, with automatic fallback to the normal Firestore/API path. No polling in either case. Fallback applies to server-side failure (Redis publish failure, open breaker, Redis disabled, or the world server being unreachable — no successful handshake for over 30 seconds of consecutive attempts), where the server resumes Firestore signal writes; while Redis is healthy the server may skip Firestore signal-document writes. An individual client's disconnect is recovered only by reconnecting and re-reading once (snapshot or normal query) on success; the gap while disconnected (including persistently blocked WebSockets) is accepted and recovers on reopen/refresh — do not add polling or per-client Firestore signal writes to cover it.*

### P12. 부작용이 있는 새 코드는 실패를 남긴다
외부 호출·Firebase IO·캐시 갱신처럼 부작용이 있는 새 코드는 실패를 `logClientError` 등으로 기록합니다. 빈 `catch {}` 로 삼키지 않습니다.
*New side-effecting code must log failures (e.g. `logClientError`); no silent catches.*

### P13. 기본 검증과 복구로 배포를 안정적으로 유지한다

- 정상 배포에서는 대상 환경과 검증한 커밋·산출물을 확인하고, 게시 결과와 핵심 경로의 동작을 확인합니다. 기존 실패 로그와 이전 정상 버전 복구 수단을 사용합니다.
- 이미 검증한 산출물과 증거를 재사용합니다. 기본 흐름에 중복 빌드·검증, 파일별 추가·변경·삭제 재확인, 대기, 승인, 다음 배포 차단을 추가하려면 그 단계가 막는 장애를 제시해야 합니다. 플랫폼이 산출물 전체를 버전으로 게시하면 파일 목록은 게시 단위로 다룹니다.
- 배포 리뷰에서 수정이나 추가 검사를 머지 조건으로 삼으려면 지원되는 작업 흐름에서 재현되는 실패와 실제 영향을 제시합니다. 대상 환경이나 산출물 오류, 배포 불능, 서비스 장애, 데이터 손상, 권한 위반, 기존 복구 수단의 실패가 해당합니다. 기존 확인으로 잡히는 경우에는 같은 검증을 추가하지 않습니다.
- 운영자가 수용한 짧은 전환 순단이나, 현재 서비스를 계속 제공하면서 기존 후보로 다시 실행할 수 있는 실패는 그 자체로 머지를 차단하지 않습니다. 정상 개발·배포가 느려지는 변경은 기본 경로에 넣기 전에 효과와 비용을 따로 검토합니다.

*Keep the normal release path short. Verify the target, reviewed artifact and critical live behavior, and retain the existing recovery path. Reuse build and test evidence. Require a reproducible failure and concrete impact before adding a blocking release control. Accepted brief transition interruptions and recoverable failures that preserve the live release do not block a merge on their own.*

### P15. 주기적 조회를 만들지 않고, 검색·목록 1회 비용은 데이터가 늘어도 일정하게 둔다
- 타이머·폴링·일정 간격 새로고침·서버 일정 실행으로 조회를 대신하지 않습니다. 실시간 구독도 새로 만들지 않습니다. 변경은 P11처럼 신호로 받고 값은 다시 조회합니다. 기존 예외(P11의 Redis 경로, 모임 위치 전체 장애 폴러)는 그대로 둡니다.
- 검색·목록 1회(또는 「더 보기」 1회)에 읽는 문서 수는 한 페이지 상한으로 고정합니다. 컬렉션을 전부 읽거나 많이 읽은 뒤 거르지 않습니다. 정적 파일을 통째로 받아 거르는 방식도 새로 만들지 않습니다. 조건은 색인 질의로 겁니다.
- 거른 뒤 결과가 모자라도 다음 페이지를 자동으로 더 읽지 않습니다. 짧은 페이지를 그대로 보여 주고, 다음 페이지는 사용자가 「더 보기」를 누를 때만 읽습니다.
- 입력하는 대로 서버를 부르지 않습니다. 제출할 때, 또는 입력이 멈춘 뒤 1회만 부릅니다. 이미 받은 목록을 화면에서 거르는 것은 괜찮습니다.
- 쓰기 트리거는 감시하는 필드가 바뀐 경우에만 일하고, 결과가 같으면 쓰지 않습니다.
- 결정 기록: 서버 ADR [2026-12-08-no-polling-bounded-search-cost](https://github.com/miranae/orider-g1-web/blob/dev/docs/adr/2026-12-08-no-polling-bounded-search-cost.md). 이 원칙 전부터 있던 사례(세그먼트 `overview.json` 통째 받기 등)는 고칠 때 이 원칙을 따릅니다.

*No periodic reads: no timers, polling, interval refresh, scheduled jobs or new realtime listeners as a substitute for queries (existing P11 exceptions stay). A single search/list request (or one "load more") reads at most one page regardless of data size: no read-everything-then-filter, no whole static files, no auto-fetching further pages to fill a filtered result — show the short page and fetch more only on user action. Don't call the server on every keystroke (submit, or once after typing pauses). Write triggers act only when watched fields change and skip identical writes.*

## 범위 (Scope)

### P14. 접근성은 일반 사용자 1만 명 전까지 범위 밖이다
스크린리더(VoiceOver·TalkBack) 레이블 같은 접근성 작업은 일반 사용자가 1만 명을 넘을 때까지 진행하지 않습니다(2026-11-22 결정). 접근성을 기능의 수용 조건·작업 범위·리뷰 BLOCKER 로 두지 않고, 발견한 갭은 보류 이슈(예: miranae/orider-g1-app#3824)에 모읍니다. 기준을 넘으면 앱·웹 전체 접근성 정비로 함께 다룹니다. 이미 있는 접근성 레이블은 지우지 않습니다.
*Accessibility work is out of scope until 10,000 general users: not an acceptance criterion, work item or review blocker. Keep existing labels.*
