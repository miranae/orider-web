# 디자인 시스템 (Web)

실물 React 카탈로그: [디자인 시스템 컨트롤](/design-system-controls.html) · [소스](../dev/designSystemControls.tsx) · [컴포넌트 사용 가이드](components/README.md).

앱(KMP `shared/theme`) 의 토큰·테마 인터페이스·런타임 교체 구조를 웹에 포팅한 모듈.

이 manifest는 #372 Phase 1의 **웹 canonical/export contract**다. 현재 생성 대상은
웹 TypeScript/CSS뿐이며, KMP `Orider*Tokens.kt`는 아직 앱 저장소가 소유한다.
따라서 이 단계만으로 앱↔웹 단일 진실원이 완성된 것은 아니다. Kotlin 생성 경로와
cross-repo 배포/버전 계약은 후속 작업으로 남겨 둔다.

## 시각 기준 — Apple HIG + ORider 브랜드

웹 공통 컴포넌트는 [Apple Human Interface Guidelines](https://developer.apple.com/kr/design/human-interface-guidelines/)를 기본으로 삼고, 강조색에는 ORider 브랜드 컬러를 적용한다. 원칙만 인용하는 수준을 넘어 서체, 버튼 형태, 선택 면, 중립 표면과 간격을 같은 기준으로 맞춘다. 네이티브 플랫폼 구현이나 Apple 인증을 뜻하지 않는다.

- 서체는 Apple 시스템 서체를 우선하는 시스템 스택을 사용한다. 다른 운영체제에서는 해당 시스템 서체로 대체하며 Apple 폰트 파일을 배포하지 않는다.
- 주요 행동은 채운 버튼, 보조 행동은 절제된 색 면, 낮은 위계 도구는 plain 표현으로 구별한다. 인접한 대안의 크기를 달리해 위계를 만들지 않는다.
- 단일 선택은 일관된 선택 면의 segmented control, 다중 지표 선택은 체크가 있는 토글, 즉시 실행 명령은 툴바로 구분한다.
- 지도 카메라는 한 조작 면에 묶고, 지도 영역 확대는 좌상단·우하단 `//`로 제공한다. 차트의 데이터와 읽기 영역보다 조작부가 강하게 보이지 않도록 한다.
- 색만으로 상태를 표현하지 않고, 누름·포커스·비활성·처리 중 상태를 공통 구현한다. 작은 화면에서도 조작 영역과 긴 레이블을 확보한다.
- 차트는 데이터 선을 우선하고 축·단위·범위·고정 값 표가 해석을 돕게 한다. 서로 다른 단위는 정렬된 레인으로 나눈다.

### 글자·아이콘 크기 — 휴대폰은 iOS, 데스크톱은 M3

크기는 화면 모드에 따라 두 벌이다. 휴대폰·태블릿은 애플 iOS 텍스트 스타일(`HIG_TEXT_SIZE`, Dynamic Type Large, px = pt), 데스크톱은 구글 Material 3 단계를 쓴다.

- **데스크톱 모드** = `DESKTOP_TYPE_MEDIA` — 화면 폭 1024px 이상 **이고** 마우스(`hover: hover`·`pointer: fine`). 홈이 3칸 배치로 바뀌는 지점과 같다.
- **휴대폰 모드** = 그 밖 전부. 넓어도 터치 기기(iPad 가로 등)는 휴대폰 모드다 — 애플도 iPad 본문을 17pt 로 둔다.
- 왜 두 벌인가: 애플은 Mac 에서 iOS 크기를 그대로 쓰지 않는다(본문 17→13pt, Mac Catalyst 는 화면 전체 77%). 웹에서 13 은 작아 데스크톱은 M3(본문 16)를 따른다.

| `--fs-*` | 휴대폰 (iOS) | 데스크톱 (M3) | `<Text variant>` |
|---|---|---|---|
| `2xs` | 12 Caption 1 | 12 Body S | `caption` |
| `xs` | 13 Footnote | 12 Label M | `label`, `status`, `eyebrow` |
| `sm` | 15 Subheadline | 14 Body M | `bodySmall` |
| `base` | 16 Callout | 15 | — (새 코드에서 쓰지 않음) |
| `md` | 17 Body / Headline | 16 Body L | `body`, `bodyMedium`, `bodyLarge`, `subtitle`(600) |
| `lg` | 20 Title 3 | 18 | — |
| `xl` | 22 Title 2 | 22 Title L | `title` |
| `2xl` | 28 Title 1 | 24 Headline S | — |
| `3xl` | 34 Large Title | 28 Headline M | `pageTitle` |

- 휴대폰 값은 Provider 가 `<html>` 인라인으로, 데스크톱 값은 `DESKTOP_FONT_SIZE_MAP` 으로 만든 미디어 쿼리 스타일(`#orider-desktop-type-scale`)로 넣는다. 화면 폭·입력 방식이 바뀌면 CSS 가 즉시 고른다. 데이터 수치(`data*`)와 앱 임베드(`legacy`)는 두 벌로 나누지 않는다.
- 화면 코드는 모드를 몰라도 된다 — 단계 이름(`variant`, `--fs-*`)만 쓰면 모드에 맞는 크기가 나온다. 숫자 크기나 다른 단계 값을 덮어쓰면 모드를 따라가지 않는다.

### 글자 단계 사용 기준

단계는 화면이 아니라 **글자의 역할**로 고른다. 같은 역할이면 어느 탭에서든 같은 단계다. 크기는 휴대폰 / 데스크톱 순.

| 역할 | `<Text variant>` | 크기 | 예 |
|---|---|---|---|
| 페이지 제목 (화면당 하나) | `pageTitle` | 34 / 28 | 대화 내역, 클럽, 게시판 |
| 큰 구역 제목·한 줄 판정 | `title` | 22 / 22 | 프로필 이름, 컨디션 "회복 여유" |
| 카드·구역 제목, 피드 작성자 | `subtitle` | 17 / 16 (600) | 저장된 대화, 이번 달, 작성자 이름 |
| **본문 (기본값)** | `body` | 17 / 16 | 목록 항목 제목, 카드 설명, 피드·활동 메모, 코치 질문·답변, 빈 상태 안내 |
| 본문 안 강조 | `bodyMedium` | 17 / 16 (500) | 오늘 운동 이름, 설정 항목 이름 |
| 보조 설명 | `bodySmall` | 15 / 14 | 페이지 제목 아래 설명, 목록 항목의 부제, 빈 상태 설명 |
| 폼 라벨 | `label` | 13 / 12 | 이어 묻기, 친구 코드 |
| 지표 이름 (수치 위 라벨) | `eyebrow` | 13 / 12 | 이동거리, 획득고도, FTP, 진행 중 |
| 시각·단위·출처 | `caption` | 12 / 12 | 오후 5:01, km, 데이터 기준 |
| 입력칸 글자 | (컴포넌트 기본) | 17 / 16 | Input·Textarea. 768px 미만은 최소 16(iOS 자동 확대 방지), 덮어쓰지 않는다 |

- **망설여지면 `body` 다.** `bodySmall` 은 바로 위에 더 큰 주 글자가 있는 보조 글자에만 쓴다.
- **강조는 크기가 아니라 굵기로.** `bodyMedium`·`subtitle` 은 본문과 같은 크기라 튀지 않는다.
- **단계 크기를 덮어쓰지 않는다.** CSS `font-size`, 인라인 `fontSize`, `<Text size>` 로 단계와 다른 크기를 주면 같은 단계가 화면마다 달라지고 데스크톱 모드도 따라가지 않는다. 크기가 다르면 맞는 단계로 바꾼다.
- **16px(`--fs-base`)은 대응 단계가 없다.** 제목·이름·수치는 `--fs-md`, 설명은 `--fs-sm` 을 쓴다.

- `--fs-*` 와 `--ft-*` 는 Provider 가 `FONT_SIZE_RAMP`·`DEFAULT_TYPOGRAPHY` 로 주입하고, `orider.tokens.json` 의 정적 `--fs-*`(하이드레이션 전 기본값)는 같은 값이어야 한다 (`designTokens.test.ts` 가 검사). CSS 에 `font-size: 13px` 같은 숫자를 쓰지 않는다.
- 아이콘은 `tokens/icon.ts` 의 `ICON_SIZE`(xs 13 · sm 15 · md 17 · lg 22 · xl 28)를 쓴다 — 곁의 글자 단계와 같은 값, 상단 막대·툴바·하단 탭은 `lg`. 숫자 `size` 는 ESLint `design-system/no-numeric-icon-size` 가 막는다. `<Button leadingIcon>` 안 아이콘은 버튼 글자 크기(`1em`)를 따른다.
- 데이터 수치(`data*`)는 HIG 스타일이 없어 앱 비례를 유지한다. 최소 12px(#401)이라 Caption 2(11)는 쓰지 않는다.

### 글자 단계 사용 기준

단계는 화면이 아니라 **글자의 역할**로 고른다. 같은 역할이면 어느 탭에서든 같은 단계다.

| 역할 | `<Text variant>` | 크기 | 예 |
|---|---|---|---|
| 페이지 제목 (화면당 하나) | `pageTitle` | 34 | 대화 내역, 클럽, 게시판 |
| 큰 구역 제목·강조 문장 | `title` | 22 | 프로필 이름, 컨디션 한 줄 판정 |
| 카드·구역 제목 | `subtitle` | 17 (600) | 저장된 대화, 이번 달, 내 일정 |
| 목록 항목 제목 | `bodySmall` | 15 | 대화 제목, 게시글 제목, 클럽 이름 |
| 카드·피드·대화 본문 | `bodySmall` | 15 | 코치 질문·답변, 피드 메모, 카드 설명, 빈 상태 안내 |
| 읽기 전용 긴 글 (화면의 주인공인 본문) | `body` | 17 | 게시글 상세 본문, 설명서 본문 |
| 강조 한 줄 (본문 단계 안에서 굵게) | `bodyMedium` | 17 (500) | 오늘 운동 이름, 설정 항목 이름 |
| 입력칸 글자 | (컴포넌트 기본) | 17 | Input·Textarea — 16px 미만은 iOS 자동 확대, 덮어쓰지 않는다 |
| 폼 라벨·짧은 메타 | `label` | 13 | 이어 묻기, 친구 코드 |
| 지표 이름 (수치 위 라벨) | `eyebrow` | 13 | 이동거리, 획득고도, FTP |
| 시각·단위·보조 설명 | `caption` | 12 | 2026. 12. 6. 오후 5:01, km, 데이터 기준 |

- **본문 기본값은 `bodySmall`(15)이다.** `body`(17)는 화면 대부분을 차지하는 긴 글을 읽는 화면에만 쓴다. 목록·카드·피드처럼 여러 항목이 나란히 놓이면 15를 쓴다.
- **단계 크기를 CSS 로 덮어쓰지 않는다.** `.ds-text--eyebrow { font-size: var(--ft-body-size) }` 처럼 단계 이름과 다른 크기를 주면 같은 단계가 화면마다 달라진다. 크기가 다르면 맞는 단계로 바꾼다.
- **16px(`--fs-base`, Callout)은 대응 단계가 없다.** 새 코드에서 글자 크기로 쓰지 않는다 — 15(`bodySmall`)나 17(`body`) 중 역할에 맞는 쪽을 쓴다.
- **반복되는 메타는 뺀다.** 모든 항목이 같은 값(예: 종목 필터와 같은 종목 칩)이면 항목마다 보이지 않고, 다른 값일 때만 보인다.

구체적인 선택·조합과 상태는 [실물 카탈로그](/design-system-controls.html), 컴포넌트 API는 [사용 가이드](components/README.md)가 정본이다. 새 화면에서 개별적인 버튼·지도·차트 표현을 다시 만들지 않는다.

## 레이어

```
../../design-tokens/orider.tokens.json — 웹 런타임 값의 단일 진실원
generated.ts/css — manifest에서 생성된 TS 값·Provider 매핑·FOUC CSS
tokens/        — 공개 타입과 수동 typography/app-parity 확장
OriderTheme.ts — 테마 인터페이스 (id, label, scheme.light/dark, dimens, typography)
themes/        — 구현체
  defaultTheme.ts   — generated scheme을 기존 OriderTheme API로 노출
  appParityTheme.ts — 앱 OLED 다크 + Strava Orange
OriderThemeProvider.tsx — Context + <html> inline CSS 변수 주입
```

## 사용

```tsx
import { useOriderTheme } from '@/theme';

function MyComp() {
  const { theme, variant, setThemeId, availableThemes } = useOriderTheme();
  return (
    <div style={{ background: variant.colors.surface, padding: theme.dimens.cardPadding }}>
      <h2 style={{ fontSize: theme.typography.title.size }}>{theme.label}</h2>
      <select value={theme.id} onChange={(e) => setThemeId(e.target.value)}>
        {availableThemes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
    </div>
  );
}
```

CSS 에서는 기존 `var(--bg-0)`, `var(--lime)` 등을 그대로 사용 — provider 가
선택된 테마/모드에 맞춰 `<html style>` 로 변수 값을 덮어쓴다.

확장 토큰:
- `--dim-card-padding`, `--dim-item-gap`, `--dim-section-gap` 등 (앱 의미 단위)
- `--ft-{kebab}-size|weight|line-height|letter-spacing` (모든 typography 키)
- `--chart-speed|altitude|cadence|heart-rate|power|grid-label`

## 새 테마 추가

1. `themes/myTheme.ts` 에 `OriderTheme` 구현체 작성 (`scheme.light` + `scheme.dark` 둘 다 필수)
2. `themes/index.ts` `THEMES` 레지스트리에 등록
3. 끝. `availableThemes` 자동 노출, 설정 UI 변경 불필요.

## 앱 (KMP) 과의 정합

| 앱 | 웹 |
|---|---|
| `OriderColorTokens.kt` | `tokens/colors.ts` (interface only) + `themes/*.ts` |
| `OriderDimensTokens.kt` | `tokens/dimens.ts` (`DEFAULT_DIMENS`, `APP_PARITY_DIMENS`) |
| `OriderTypeTokens.kt` | `tokens/typography.ts` (`DEFAULT_TYPOGRAPHY`, `APP_PARITY_TYPOGRAPHY`) |
| `OriderTheme.kt` (interface) | `OriderTheme.ts` |
| `LocalOriderTheme` (CompositionLocal) | `useOriderTheme()` (React Context) |
| `DefaultOriderTheme.kt` | `themes/defaultTheme.ts` |
| `HighContrastOriderTheme.kt` | `themes/appParityTheme.ts` (네이밍 다름 — 웹은 앱 패리티가 첫 대안) |

## 주의

- 기본 테마 값은 `design-tokens/orider.tokens.json`에서만 수정하고
  `npm run gen:design-tokens`을 실행. `generated.css`가 React mount 전 FOUC 기본값을 제공한다.
- `npm run check:design-tokens`은 산출물이 manifest와 다르면 실패한다.
- 지도 트랙/계획 경로 색은 브랜드 accent와 별개인 `functionalColors.map`에서 관리한다.
- Chart.js 등 비-React 코드: `readVariantFromDom()` 또는 `getComputedStyle(document.documentElement)` 로 조회.

## 지도·차트 표현 소유권

지도 크기/위치 컨트롤, 차트 툴바·토글·레인·범위 캡션·두 줄 값은
`src/theme/components`의 공통 프리미티브를 사용한다. 컴포넌트 API와 마이그레이션 예는
[components/README.md](components/README.md#지도차트-컨트롤)에 있다.

Canvas 선 표현과 표시 밀도 상수는 React에 의존하지 않는
`src/theme/charts/chartPresentation.ts`가 소유한다. 기능 페이지는 원본 데이터·권한·시계·축 domain·
관측 평균·지도 카메라를 계속 소유하고, 화면 CSS에서 DS 내부 선택자를 덮어쓰지 않는다.

## 카드·섹션·표·복합 차트의 역할

- `Section`은 하나의 주제와 제목·설명·동작을 연결한다. 섹션 전체를 다시 카드로 감싸지 않고, 정렬과 주제 간격으로 큰 흐름을 드러낸다.
- `Card`는 관련 내용에 별도 표면이 필요한 경우 사용한다. 내부의 하위 관계는 여백과 정렬로 표현하고 카드를 중첩하지 않는다. `default`·`flat`·`inset`·`bare`의 선택과 실제 조합은 카탈로그를 따른다.
- `DataTable`은 정확한 수치 비교를 맡는다. 열 이름·단위, 숫자 정렬, 0과 미수신의 구분, 정렬 상태, 로딩과 빈 상태를 보존한다. 좁은 화면에서는 정보를 생략하지 않고 표 영역 안에서 가로로 탐색한다.
- `ComboChart`는 같은 시간축에서 다른 종류의 표시를 조합한다. 막대와 선, 각 단위 축과 범례를 명시하고 축은 최대 두 개로 제한한다. 서로 다른 단위의 높이를 직접 비교하거나 인과관계를 뜻하는 설명을 붙이지 않는다. 정확한 선택값은 고정된 읽기 영역에 남긴다. 여러 사람의 동일 지표를 비교할 때는 `ComparisonChart`를 사용한다.

참고: Apple HIG [Boxes](https://developer.apple.com/design/human-interface-guidelines/boxes), [Lists and tables](https://developer.apple.com/design/human-interface-guidelines/lists-and-tables), [Charts](https://developer.apple.com/design/human-interface-guidelines/charts).

### Native filter selection

`Select variant="filter"` provides a compact neutral filter surface (`bg-2`, `ink-1`, `r-lg`) while retaining the native picker, keyboard behavior and accessible label. Use `Field` captions to distinguish adjacent filters. Its left/right padding uses `space-2`/`space-5`; hover uses `bg-3`, keyboard focus has an accent outline, and invalid state retains its error border. Default `Select` styling remains unchanged. The shared 48px mobile/coarse-pointer minimum height and mobile 16px input guard also apply to this variant.

`Input endAction={<IconButton type="submit" aria-label="Search" … />}` places an optional action inside the trailing edge of the input. The input retains its native attributes, form name and forwarded ref; reserved padding keeps text clear of the action. The slot maintains a 48px input surface around the standard 44px IconButton target. Callers own disabled/empty state and submission; Enter and button submission should perform the same action.

### Sport pictograms

`SportIcon` uses the original Google Material Symbols Rounded cycling, running and swimming pictograms on every screen, including Home. Home maps MTB/indoor cycling to cycling and trekking to running while retaining subtype names and accessibility labels. Pictograms are decorative inside labelled sport containers. The retired custom artwork, source images and crop mapping are preserved under `docs/archive/2026-10-21-home-sport-icons/`. The live catalogue shows the default icons at 18/24/32px.
