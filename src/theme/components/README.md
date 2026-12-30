# 디자인 시스템 컴포넌트 (마이그레이션 가이드)

`src/theme/` 가 단일 디자인 시스템. 앱(KMP) 의 `OriderTheme` 패턴 — 토큰을 컴포넌트가 내부에서만 소비, 사용처에서 색/사이즈 직접 지정 불가.

실제 React 컴포넌트 카탈로그: [디자인 시스템 컨트롤](/design-system-controls.html) · [카탈로그 소스](../../dev/designSystemControls.tsx). 새 사용 예는 이 정본에 추가한다.

## 레이어

```
src/theme/
├── tokens/                    토큰 인터페이스 (colors / dimens / typography)
├── themes/                    DEFAULT_THEME / APP_PARITY_THEME
├── OriderTheme.ts             테마 인터페이스
├── OriderThemeProvider.tsx    <html> CSS 변수 주입
└── components/                ← 여기. 모든 UI 프리미티브
    ├── Button.tsx             7 variant × 3 size × loading / icon / block
    ├── Card.tsx               default/flat/inset/bare
    ├── Chip.tsx               default/accent/success/warning/danger
    ├── Input.tsx              Input / Textarea / Select / Field
    ├── Switch.tsx             토큰 색 + 18px 슬라이더
    ├── Stack.tsx              inline `display:flex; gap` 대체
    ├── Stat.tsx               라벨 + 큰 수치 + 단위 + 변화량
    ├── Alert.tsx              info/success/warning/danger + 기본 아이콘
    ├── Progress.tsx           0..1 / 0..100 자동 + variant
    ├── ProgressRows.tsx       이름·막대·값 줄 목록(존별 시간 등), 비율 0..1
    ├── Spinner.tsx            끝을 모르는 진행 표시 sm 12 / lg 36 (장식, 이름은 호출자)
    ├── Toast.tsx              결과 알림 띠 + ToastViewport(화면 아래 가운데 고정)
    ├── Chart.tsx              ChartFrame / Header / Legend / Tooltip / Grid·Axis
    ├── ComboChart · ComparisonChart · DistributionStrip · AnalysisPresentation   비교·분포·구간 표현
    ├── ChartRangeControls · ControlToolbar · ToggleControls · MapControls        차트·지도 조작부
    ├── Section · List · DataTable · Disclosure                                   내용 구조
    ├── Checkbox · RadioGroup · DropdownSelect · DateTimePicker · ImageChoiceGrid  선택 입력
    ├── IconButton · Text · TooltipContent · MediaViewer                          아이콘 버튼·글자·설명·미디어
    └── components.css         모든 ds-* 스타일 (외부 import 금지)
```

## 사용 예

```tsx
import { Button, Card, Stat, Stack, Chip, Text } from '@/theme';
// 또는: import { Button } from '@/theme/components';

<Card title="이번 주" sub="WEEK 21">
  <Stack gap="var(--dim-section-gap)">
    <Stat
      label="총 거리"
      value={235}
      unit="km"
      delta={{ value: '+18%', direction: 'up' }}
    />
    <Stack direction="row" gap={8}>
      <Chip variant="accent" dot>연결됨</Chip>
      <Button variant="primary">상세 보기</Button>
    </Stack>
  </Stack>
</Card>
```

## 버튼 선택 기준

| variant | 사용할 때 |
|---|---|
| `primary` | 화면의 주요 확정·제출 행동 |
| `secondary` | 주요 행동을 보조하는 일반 행동 |
| `neutral` | 브랜드 강조 없이 중립 표면으로 구분하는 보조 행동. 16px 그림과 native `aria-pressed`/`aria-expanded`의 accent 상태를 지원 |
| `ghost` | 낮은 위계의 도구·탐색 행동 |
| `outline` | 외곽선으로 구분·강조할 행동 |
| `danger` | 삭제처럼 파괴적인 행동 |
| `discord` | Discord 연결·로그인 행동 |

### 버튼 크기·위치 기준

- 화면·카드·양식·대화상자의 글자 버튼은 높이 44px — `size`를 주지 않는다(기본 `md`). 화면 머리의 주 동작(찾기·만들기·초대)도 같다.
- 목록·표의 행 안 동작과, 거르기·기간 전환처럼 나란히 놓인 선택 버튼은 `size="sm" touchHeight`를 쓴다. 모양은 작아도 조작 높이는 44px이다. 32px 높이의 글자 버튼은 남기지 않는다.
- 추가 버튼은 줄 오른쪽에 둔다. 삭제·내보내기는 테두리 없는 `ghost`를 쓰고, 되돌릴 수 없는 최종 확정에만 `danger`를 쓴다. 위험 색을 인라인으로 입히지 않는다.
- 닫기·화살표 같은 아이콘 버튼은 이 기준의 대상이 아니다(`IconButton`).
- `primary`는 화면의 주 동작에만 쓴다. 선택 상태는 `ToggleButton selected`나 `variant="neutral"` + `aria-pressed`로 나타낸다.

`fit="heading"`은 `h2` 같은 제목 요소 안에 두는 펼침 제목입니다. 글자는 제목을 따르고 전체 폭을 쓰며, `aria-expanded`와 펼침 그림은 호출자가 줍니다.

`block align="start"`는 긴 목록 항목 버튼의 전체 폭, 줄바꿈과 시작 정렬을 함께 제공합니다. 페이지 CSS로 버튼의 정렬·줄바꿈을 덮어쓰지 않습니다.

`wrap`은 내용 너비를 유지하는 동작 버튼이 좁은 영역에서 여러 줄로 늘어나게 합니다. `sm`·`md`·`lg`의 최소 높이와 공통 터치 영역을 유지하며, `<Button wrap>`과 링크의 `buttonClass({ wrap: true })`에서 함께 사용합니다. 전체 폭이 필요한 목록 항목은 `block`을 사용합니다.

`DropdownSelect iconOnly`는 아래 화살표 아이콘만 보이는 바탕 없는 선택(카드 머리의 보조 선택, 예: 내 클럽의 클럽 바꾸기)입니다. 이름은 `label`이 읽기용 이름으로 맡고, 목록은 트리거 오른쪽 끝에 맞춰 열립니다. 선택 상자 글자를 페이지 CSS로 숨기지 않습니다.

`flush="start" | "end"`는 바탕 없는(`ghost`) 버튼의 글자를 카드 글자선에 맞춥니다. 크기별 안쪽 여백만큼 그 쪽으로 당기므로, 카드 머리 오른쪽 링크(`컨디션 보기 →`)는 `end`, 본문 왼쪽 첫 링크(`분석 보기 →`)는 `start`를 씁니다. 페이지 CSS로 버튼 margin 을 음수로 당기지 않습니다.

`touchHeight`는 `sm` 버튼의 모양(글자·안쪽 여백)은 두고 조작 높이만 44px(`--dim-button-height`)로 올립니다. 휴대폰 목록 머리(찾기·만들기)나 목록 행의 주 동작처럼 작게 보여야 하지만 손가락으로 누르는 버튼에 쓰고, 링크는 `buttonClass({ touchHeight: true })`를 씁니다. 페이지 CSS로 `.ds-btn` 높이를 덮어쓰지 않습니다.

`floating`은 `iconOnly` 버튼을 원형으로 만들고 떠 있는 그림자를 줍니다(글쓰기 같은 화면 위 주 동작). 고정 위치(`position: fixed`, 안전 영역 여백)는 감싸는 기능 CSS가 정하고, 모양을 위해 페이지에서 `border-radius`·`box-shadow`를 덮어쓰지 않습니다.

영상·지도 위에 겹친 화면(중계)의 버튼은 `onMedia`로 밝은 글자색을 씁니다(`Button`·`IconButton`). 어두운 팔레트 토큰은 감싸는 오버레이가 줍니다. 이름표처럼 글 높이만큼 낮은 버튼은 `fit="tag"`(선택하면 테두리), 지도 출처 같은 작은 글은 `fit="caption"`입니다. 반투명 목록판의 머리는 `row="head"`, 높이가 정해진 줄은 `row="item"`(`aria-pressed`면 바탕·왼쪽 띠)입니다. 카탈로그의 「영상·지도 위 버튼」에서 확인할 수 있습니다. 화면 CSS는 위치·격자·폭만 정합니다.

`discord`는 디스코드 로그인용 Blurple 버튼입니다. `leadingIcon={<DiscordLogo />}`와 함께 사용하며, `loading`·`disabled`·포커스는 공통 버튼 상태를 따릅니다.

선택된 지표·축 상태는 `ToggleButton selected`로 표현한다. 연속된 도구 묶음은
`ControlToolbar` 안의 `ToolbarButton`을 사용한다. 선택 상태나 툴바 모양을 만들기 위해
페이지에서 `Button`의 색·테두리·크기를 덮어쓰지 않는다.

## 설명이 있는 단일 선택

`RadioGroup`은 제목이 있는 native radio 그룹입니다. 각 옵션의 이름과 설명을 연결하고 전체 행을 누를 수 있게 하며, 좁은 화면에서는 설명을 줄바꿈합니다. 방향키와 Home·End로 이동할 수 있습니다. 화면은 선택지, 현재 값, 선택 후 동작을 넘기고 읽기 전용 현재 값이나 도움말은 `intro`에 표시합니다. 카탈로그의 선택 컨트롤에서 실제 선택 동작을 확인할 수 있습니다.

## Link 등 비-button 요소 (router 호환)

`<button>` 가 아닌 요소에 버튼 스타일을 입혀야 할 때 (React Router `<Link>` 등):

```tsx
import { buttonClass } from '@/theme';

<Link to="/event/create" className={buttonClass({ variant: 'primary', size: 'sm' })}>
  새 이벤트
</Link>
```

직접 className 조립이 아니라 `buttonClass()` 호출이므로 lint 통과 + 토큰 일관성 유지.

## 상태·피드백 규칙

- 폼 검증 실패는 `Input`, `Textarea`, `Select`의 `invalid` prop을 사용한다. 컴포넌트가 `aria-invalid=true`를 함께 연결한다.
- 제출·저장처럼 중복 실행되면 안 되는 액션은 `disabled`만 두지 말고 `Button loading` 또는 `IconButton loading`을 사용한다.
- 버튼 밖의 진행 표시는 `Spinner`를 쓴다. `size="lg"`(36px)는 아바타처럼 대상 위를 덮는 진행 표시(아바타 지름의 약 50%)에 쓰고, 색은 currentColor라 덮개 위에서는 호출자가 글자색을 정한다. 스피너는 장식이므로 "업로드 중…" 같은 상태 이름은 감싼 컨트롤의 `aria-label`이나 `role="status"`로 전달한다.
- 로딩 피드백은 레이아웃을 유지해야 하면 `LoadingSkeleton`, 짧은 인라인 대기는 버튼 스피너를 쓴다.
- 스켈레톤 높이가 실제 콘텐츠와 다르면 `minHeight`를 넘겨 로드 완료 시 레이아웃 이동을 줄인다.
- 결과 알림은 `useToast().showToast(message, type)`로 띄우고, 모양은 공용 `Toast`/`ToastViewport`가 정한다. 모바일·데스크톱 모두 화면 아래 가운데, 하단 탭 막대·고정 작업 막대(`.mobile-form-actions--fixed`) 위에 뜬다. 의미 색으로 채운 띠(모서리 `--r-md`)에 왼쪽 의미 아이콘(성공 원 안 체크, 실패 경고 삼각형, 정보 i)과 오른쪽 닫기 ×를 둔다. 실패 아이콘에 ×를 쓰지 않는다. 색은 테마 토큰 `--toast-success-bg`·`--toast-error-bg`·`--toast-info-bg`·`--toast-fg`(design-tokens/orider.tokens.json, 앱과 같은 값)로, 라이트는 짙은 의미 색 + 흰 글자, 다크는 라이트보다 어두운 컨테이너 + 흰 글자이며 둘 다 글자 대비 4.5:1 이상이다. 문구는 최대 2줄, 한국어 어절 단위 줄바꿈, 폭은 화면 폭 − 좌우 여백(넓은 화면 상한 480px). 화면마다 알림 위치·색을 따로 정하지 않는다.
- 에러 토스트는 성공/정보보다 길게 유지되며 닫기 버튼을 제공한다. 사용자가 반드시 읽어야 하는 오류는 토스트만 쓰지 말고 화면 내 `ErrorState`도 함께 둔다.
- 공용 확인 대화상자(`useDialog().confirm`)는 기본으로 제목·아이콘이 있는 `Alert` 배너 안에 본문을 보인다. 한 문장으로 충분한 확인(예: "프로필 사진을 삭제할까요?")은 `plain: true`로 제목·아이콘·배너 없이 본문과 버튼만 보인다. 본문이 대화상자 이름이 되며, 파괴적 동작은 `destructive`와 동사 `confirmLabel`("삭제")을 함께 넘겨 빨강은 그 버튼에만 둔다.
- 클릭 가능한 `Card`와 `Chip`은 직접 role/tabIndex를 붙이지 않아도 `onClick` 또는 `selectable` prop으로 키보드 실행이 보강된다.

## 날짜·시각 고르기

`DateTimePicker`는 날짜·시각 칸과 고르는 창(휴대폰은 아래에서, 넓은 화면은 가운데)입니다. `date`를 주면(빈 문자열 포함) 한 주 날짜 띠·한 달 달력·시계판으로 날짜와 시각을, 주지 않으면 시계판으로 시각만 고르며 「정하기」(`labels.confirm`)를 눌러야 `onChange`가 불립니다. 고를 수 있는 첫 날(`today`), 처음 고를 날(`defaultDate`), 표기(`formatDay`·`formatTime`), 정할 수 없는 값의 이유(`validate`), 문구(`labels`)와 저장은 호출 기능이 정합니다. 칸·날짜 버튼·시계판 모양을 기능 CSS로 따로 만들지 않습니다. 카탈로그의 「날짜·시각 고르기」에서 확인할 수 있습니다.

## 목록 행

`List`·`ListRow`는 카드 안 세로 목록(일정·모임·결과 링크)의 공통 모양입니다. 행은 날짜 칸(`date`) · 한 줄 제목 · 한 줄 정보(`meta`, 시각·장소·상태를 ` · `로 연결) · 상태 칩(`trailing`) · 화살표(`chevron`)로 고정하고, 누를 수 있는 행은 `<li><Link className={listActionClass()}>` 로 감쌉니다. 개수가 늘 수 있는 목록은 `maxVisibleRows`로 그 행 수까지 늘리고 넘치면 목록 안에서 스크롤합니다 — 스크롤 막대는 숨기고 더 있는 쪽 가장자리를 흐리며, 멈출 때 행 경계에 맞춥니다. 목록마다 행 모양·구분선·스크롤 막대를 페이지 CSS로 따로 만들지 않습니다. 카탈로그의 「목록 행」에서 확인할 수 있습니다.

## 목록 메타

모든 항목이 같은 값인 메타는 항목마다 보이지 않는다(예: 지금 종목과 같은 종목 칩). 다른 값일 때만 보여 반복과 줄 밀림을 없앤다.

## 긴 정보 태그

`<Chip wrap>`은 긴 문장을 부모의 가용 너비 안에서 줄바꿈한다. 내용은 생략하지 않으며 색·글자·선택 상태·키보드 동작은 기존 Chip과 같다. 기본 Chip은 한 줄 표시를 유지한다. 사용처가 `.ds-chip`의 너비나 white-space를 다시 정의하지 않고 이 옵션을 사용한다. 실물 카탈로그의 카드·섹션 영역에 좁은 부모 안의 긴 안내 예시가 있다.

## 마이그레이션 매핑

### 폐기됨 (rd2-*)

| 기존 | 신규 | 자동 codemod |
|---|---|---|
| `<button className="rd2-btn">` | `<Button variant="secondary">` | ✅ `scripts/codemod-rd2-btn.mjs` |
| `<button className="rd2-btn rd2-btn--primary">` | `<Button variant="primary">` | ✅ |
| `<button className="rd2-btn rd2-btn--ghost rd2-btn--sm">` | `<Button variant="ghost" size="sm">` | ✅ |
| `<input className="rd2-input">` | `<Input>` | (수동) |

### Deprecated (rd-*, lint warn)

| 기존 | 신규 | codemod |
|---|---|---|
| `<button className="rd-btn rd-btn--primary">` | `<Button variant="primary">` | ✅ `scripts/codemod-rd.mjs` (순수 className 한정) |
| `<span className="rd-chip">` | `<Chip>` | ✅ |
| `<div className="rd-card">` | `<Card>` 또는 `<Card variant="bare">` | ❌ (padding 차이, 수동) |

> `rd-card` 는 padding 없음, `<Card>` 는 기본 padding 16px. 일괄 치환 시 레이아웃 폭증 — 사이트별 판단.

### Tailwind 우회 (codemod 처리됨)

| 기존 | 신규 | 자동 codemod |
|---|---|---|
| `className="rounded-md"` | `className="rounded-[var(--r-md)]"` | ✅ `scripts/codemod-rounded.mjs` |
| `className="rounded"` | `className="rounded-[var(--r-sm)]"` | ✅ |
| `className="text-xs"` (~800건) | `className="text-[var(--fs-xs)]"` | ✅ `scripts/codemod-tailwind-bypass.mjs` |
| `className="text-white"` | `className="text-[var(--ink-0)]"` | ✅ |
| `style={{ color: '#FC5200' }}` | `style={{ color: 'var(--accent)' }}` | ✅ (알려진 hex 매핑) |
| `<Text variant="caption">` | 신규 코드는 컴포넌트 사용 권장 | — |

## ESLint 강제

`eslint.config.js` 의 `design-system` 플러그인:

- `no-token-bypass-classname` — 위 우회 패턴을 className 안에서 발견 시 **warn**
- `no-hex-color-in-jsx-style` — JSX `style={{}}` 안 hex 발견 시 **warn**

```bash
npm run lint          # warn 만 있어도 통과
npm run lint:budget   # warn 0건이어야 통과 (CI·머지 게이트)
npm run lint:report   # 카운트 확인용
```

규칙 수준은 `warn`이지만 `lint:budget`이 경고를 0건까지만 허용하므로 새 위반은 CI와 머지 게이트에서 실패한다. `no-numeric-icon-size`는 `error`다.

### 마이그레이션 당시 잔존 lint warn (≈63건, 현재 기준은 0건)

전면 codemod 직후 남았던 카테고리:

| 카테고리 | 건수 | 사유 |
|---|---:|---|
| 혼합 rd-* (template literal `${...}` 안) | 17 | `<button className={\`rd-btn ${cond ? 'x' : ''}\`}>` 패턴 — codemod 가 동적 부분 보존 어려움. 수동. |
| 특수 hex (chart-specific) | 8 | `#fff3e0`, 차트 라이브러리 직접 호출용 등 — 토큰화 가치 낮음 |
| 기존 `react-hooks/rules-of-hooks` | 16 | 디자인과 별개 진짜 버그 — 별도 PR |
| 기타 (no-empty 등) | ≈22 | TypeScript-eslint 일반 룰 |

이번 마이그레이션 효과: **1,561 → 63 warnings (-96%)**.

## 새 컴포넌트 추가 가이드

차트는 `ChartFrame` 안에 `ChartHeader`, `ChartLegend`, `ChartTooltip`을 조합하고 SVG 격자는 `ChartGridLine`, 기준축은 `ChartAxisLine`을 사용한다. 데이터 path와 상호작용은 기능 컴포넌트가 소유한다.

1. `src/theme/components/{Name}.tsx` — 토큰만 소비
2. `components.css` 에 `ds-{name}` 스타일 (모든 색·치수는 `var(--*)` 만)
3. `components/index.ts` 에 export
4. `{Name}.test.tsx` 에 variant/prop 케이스 추가
5. 실물 React 카탈로그 [`/design-system-controls.html`](/design-system-controls.html)의 정본 [src/dev/designSystemControls.tsx](../../dev/designSystemControls.tsx)에 사용 예 추가

## 안티 패턴 (절대 금지)

```tsx
// ❌ 컴포넌트 안에서 hex 직접 사용
<Button style={{ background: '#FC5200' }}>x</Button>

// ❌ 컴포넌트 prop 우회를 위해 className 직접 조립
<Button className="bg-red-500">x</Button>

// ❌ ds-* 클래스를 컴포넌트 밖에서 사용
<div className="ds-btn ds-btn--primary">x</div>

// ✅ 항상 variant prop 으로
<Button variant="danger">x</Button>
```

## 앱 (Compose) 과의 정합

| 앱 (`shared/theme/`) | 웹 (`src/theme/`) |
|---|---|
| `OriderColorTokens.kt` | `tokens/colors.ts` + `themes/*.ts` |
| `OriderTheme` 인터페이스 | `OriderTheme.ts` |
| Compose `Button(...)` (테마 자동) | `<Button variant=... />` (props) |
| `LocalOriderTheme.current.colors.accent` | `useOriderTheme().variant.colors.accent` |

대원칙 동일: **사용처에서 토큰을 만지지 않는다.**

## 지도·차트 컨트롤

표현의 정본은 `ControlToolbar.tsx`, `ToggleControls.tsx`, `MapControls.tsx`,
`Chart.tsx`와 `components.css`다. 페이지에서 `.ds-btn`/`.ds-chart*`를 덮어쓰거나
버튼에 색·높이·폰트를 직접 주지 않는다. `Button`은 6개 variant·3개 size를 제공하며, 기본 variant는 그대로다.

```tsx
import {
  ControlToolbar, ToolbarGroup, ToolbarButton,
  ToggleControls, ToggleButton, MapResizeControls, MapNavigation, MapControlButton,
  ChartLane, ChartPlot, ChartRangeCaption, ChartValue,
} from '@/theme/components';

<ControlToolbar aria-label="차트 구간">
  <ToolbarGroup>
    <ToolbarButton iconOnly aria-label="확대" onClick={zoomIn}>+</ToolbarButton>
    <ToolbarButton iconOnly aria-label="축소" disabled={atFullRange} onClick={zoomOut}>−</ToolbarButton>
  </ToolbarGroup>
  <ToolbarButton aria-pressed={selecting} onClick={toggleSelection}>구간 선택</ToolbarButton>
</ControlToolbar>
<ToggleControls variant="metric" aria-label="표시 지표">
  <ToggleButton selected={powerVisible} showCheck onClick={togglePower}>파워</ToggleButton>
</ToggleControls>
<MapResizeControls expanded={expanded} controlsId={mapId}
  expandLabel="지도 크게 보기" collapseLabel="지도 기본 크기로 보기" onToggle={toggleSize} />
<MapNavigation aria-label="지도 위치">
  <MapControlButton iconOnly aria-label="전체 경로" onClick={fitRoute}>↗</MapControlButton>
</MapNavigation>
<ChartLane title="파워" unit="W" aria-label="파워 차트">
  <ChartPlot gesture={selecting ? 'none' : 'pan-y'} empty={noSamples ? '표본 없음' : undefined}>
    {canvas}
  </ChartPlot>
</ChartLane>
<ChartRangeCaption>{visibleRangeLabel}</ChartRangeCaption>
<ChartValue primary={instantValue ?? '—'} secondary={`평균 ${observedMean ?? '—'}`} />
```

- `ToolbarButton`은 ghost 기반 독립 44px 타깃이다. `ToolbarGroup separator`는 기본값이 `true`다.
  `disabled`, `aria-pressed`, ref·native 이벤트를 그대로 전달한다.
- `ToggleControls variant="metric"`은 44px 체크 토글, `variant="axis"`는 하나의 중립 배경 위에 선택된 면을 올려 보이며
  모든 항목에 실제 44px 이상 타깃을 제공한다. `ToggleButton`은 `selected`를 자동 변경하지 않는다.
  단일 선택/복수 선택 여부와 상태 전이는 호출자가 결정한다. `ToggleNote`는 선택 행의 보조 설명이다.
- `ToggleControls variant="axis" density="short"`는 짧은 종목명에 사용합니다. 버튼 높이는 최소 30px이고 터치 영역은 44px이므로 위아래에 최소 7px을 확보합니다.
- 조밀한 터치 표면: 정보가 주인공인 화면(코치)의 셸에 `ds-touch-compact` 클래스를 붙이면 그 안의 `variant="axis"`
  전환이 휴대폰(터치·767px 이하)에서 줄 높이 자동·위아래 8px·버튼 30px로 낮아진다. 머리·묶음 바로 아래 첫 줄은
  `ToggleControls flushTouch`로 그 표면의 휴대폰 위아래 여백을 없앤다. 데스크톱과 다른 화면의 터치 높이는 그대로이며,
  페이지 CSS로 `.ds-toggle-controls--axis`·`.ds-toggle-button`을 덮어쓰지 않는다.
- `ToolbarButton`·`ToggleButton`·`MapControlButton`은 `className`, `style`, `variant`, `size`, `dense`를
  외부 API에서 제외한다. 레이아웃이 필요한 경우 부모 wrapper를 사용한다.
- `MapResizeControls`는 좌상단·우하단의 같은 `//` 액션을 제공한다. `openFromPreview`는 접힌 미리보기 전체를 지도 열기 버튼의 터치 영역으로 사용한다. 지도 영역 높이와 카메라 상태는
  포함하지 않는다. `MapControlButton`은 `aria-label` 필수이며 기본 title도 그 이름을 쓴다.
  `MapNavigation`은 기본 우상단 세로 배치이며 `orientation="horizontal"`도 지원한다.
- `MapMedalButton`은 경로 위 성과의 표식과 선택 상태를 표시한다. 위치와 선택 동작은 호출자가 전달한다.
- `ChartHeader size="compact"`는 시스템 글꼴의 subtitle 위계, `ChartLegend marker="dot"`는 기록별 색 점 범례다.
  기본 헤더와 선 범례의 기존 호출은 바뀌지 않는다.
- `ChartLane subdued`는 배경 레인의 낮은 위계, `ChartPlot tone="background"`는 72px 높이다.
  기본 metric plot은 144px다. 높이·색은 DS가 소유하고 `gesture`만 입력 정책을 전달한다.
  plot ref·pointer handler·canvas는 그대로 유지하며 빈 데이터 판정은 호출자가 한다.
- `ChartRangeCaption`은 기본 `aria-live="polite"`다. 커서 이동마다 값을 넣지 말고 viewport 변경만 알린다.
  `ChartValue`는 주 값과 작은 회색 보조값만 배치하며 단위 변환·평균 계산을 하지 않는다.

### Canvas·표시 밀도 계약

순수 정본은 `src/theme/charts/chartPresentation.ts`이며 component barrel에서도 재노출한다.
React 없는 표시 알고리즘은 순수 정본을 직접 import한다.

| 상수 | 계약 |
|---|---|
| `CHART_PRESENTATION` | metric 144px / background 72px / y축 54px / 선 opacity .8 / 배경선 .18 / 파워·속도 tension 0 / fill 없음 |
| `CHART_PRESENTATION_DENSITY` | 9px당 1점 목표 / conservative 최대 240점 / 최소 4점 / 경계 교점 2개 예약 / 폭 변화 7px 이상 재집계 |

표시 평균은 공통 bin의 **표본 산술평균**이다. 시각·거리 축, 원본 domain, 유효 표본·공백 판단,
선택 지점의 원본 순간값, 관측 시간으로 가중한 표 평균, 지도 카메라·범위 연동은 기능 계층의 책임이다.
범위가 충분히 좁으면 원본 상세로 돌아가며, 결측·역행·단절을 넘어 연결하거나 실제 0을 누락으로 바꾸지 않는다.

### 툴팁과 고정 비교 영역

용어 설명은 홈 화면과 같은 `InfoTip`을 사용한다. 글자 트리거는 주변 글자색과 점선 밑줄을
기본으로 하며 링크·활성 탭과 같은 accent 색을 쓰지 않는다. 막대처럼 글자가 아닌 트리거만
`tone="accent"`로 기존 24px 상자를 유지한다. `ChartTooltip placement="start|center|end"`는 호출자가 전달한 좌표에 대한 가로 정렬을 선택한다. 생략하면 기존 정렬을 유지한다. 공통 툴팁은 화면 너비 안에서 줄바꿈하며, 경계 판단과 좌표는 기능 계층이 소유한다. `ChartTooltip`은 기존 `pointer-events: none`인 임시 비대화형 설명 용도다.
스크롤·클릭하거나 계속 읽어야 하는 수치 비교에는 사용하지 않는다. 선택 수치는 고정 표 안의
`ChartValue`로 유지하고, pointerleave만으로 비교 영역을 unmount하지 않는다.

현재 밀도 정책(9px / conservative 최대240점)은 파워·속도 선에만 적용한다. 심박수는 원본 흐름을 유지한다.
같이한 활동의 파워·속도는 lane의 `samplingPolicy="preserve-runs"`를 명시한다. 같은 bin에
결측이 섞여도 정상 연속 구간의 평균을 남기며, 실제 공백은 연결하지 않는다. 한 bin 안의 짧은
연속 구간은 실제 시작·끝 좌표를 남긴다. 이 모드의 240은 평균 bin 예산이며, 경계와 짧은 구간
표시용 구조점은 별도다(상한 binCount + 3 × runCount + 양끝 교점 2). 정상 단조 좌표 입력에서는 원본 가시점과 필요한 경계 교점(최대2) 이하다. 유효하지 않은
좌표나 역행 입력에는 기존 단절 경계점이 추가된다. 총점 hard240을 보장하는 모드로 설명하지 않는다. 다른 소비자의
기본 `conservative` 동작은 유지한다.
차트의 구간별 표본 산술평균, 선택 지점의 원본 순간값, 표의 회색 관측 시간 가중 평균은 서로
다른 값이므로 화면의 짧은 안내와 `InfoTip`에서 그 차이를 설명한다.


### 소유권 검사와 기존 예외

[저장소 규칙](../../../AGENTS.md)의 버튼·지도·차트 소유권 규칙을 따른다.
[`scripts/check-design-system-ownership.mjs`](../../../scripts/check-design-system-ownership.mjs)는
DS 밖 CSS에서 `.ds-btn`, `.ds-chart*`, `.ds-toolbar*`, `.ds-map*`, `.ds-toggle*`, `.ds-control*`, `.ds-section*`, `.ds-data-table*`, `.ds-combo-chart*`, `.ds-segment-timeline*`, `.ds-reference-gauge*`, `.ds-before-after*`를
명시한 선택자의 신규·변경된 스타일 재정의를 검사하며 `npm run quality:budget`에 포함된다.
인라인 스타일, 간접 선택자 등 모든 우회를 자동으로 보장하는 검사는 아니므로 코드 검수에서도
공통 프리미티브의 표현 소유권을 확인한다.

기존 타 화면의 100개 규칙은 [동결 baseline](../../../scripts/design-system-ownership-baseline.json)에
기록된 기존 예외다. 이는 새 페이지 스타일을 허용하는 목록이 아니며, 검사 실패를 통과시키려고
규칙을 추가하거나 baseline을 확장하지 않는다. 새 표현은 DS의 의미 있는 prop·variant와 실물
카탈로그에 반영하고 소비자는 해당 API를 사용한다.


### 공통 비교 차트 렌더러

`ComparisonChart`는 실제 동호회 화면과 실물 카탈로그가 공유하는 같은 Canvas 렌더러다.
제품 adapter는 검증된 시간·거리 좌표, null 공백, 유효 domain을 준비한다. 카탈로그는 명시된
fixture 좌표를 준비하며 별도 가짜 SVG 차트를 그리지 않는다.

- `lanes`: `{ id, label, unit, series, subdued?, beginAtZero?, sampled?, tension? }` 배열.
  `series`는 `{ id, label, color, points, borderDash? }`이며 `points`는 읽기 전용 `{ x, y: number|null }`다.
  색은 Canvas에 유효한 실제 색 값이어야 한다. 파워·속도는 `sampled: true`, `tension: 0`을 쓴다.
- `domain`, `minSpan`, `axisKey`는 원본 전체 범위·최소 확대 폭·축 식별자다. 축이 바뀌면 확대를
  복원한다. 같은 축에서 기록을 숨기면 남은 domain 안으로 현재 범위를 제한한다.
- `colors`는 `ChartColorTokens`의 `grid`, `gridAxis`, `gridLabel`이다. 앱은 theme context에서,
  카탈로그는 같은 테마의 미리보기 variant에서 전달하며 렌더러 자체는 provider를 요구하지 않는다.
- `formatTick?`, `rangeLabel(start,end)`, `labels`로 지역화한다. labels 키는
  `controls`, `selectRange`, `selectRangeShort`, `panRange`, `panHint`, `panUnavailable`, `reset`, `rangeHint`, `empty`다.
  도구와 현재 구간(`rangeLabel`)은 한 줄에 놓인다. `panUnavailable`은 이동 버튼이 비활성일 때 버튼 `title`로만 쓰고
  화면 문장으로 보이지 않는다. `rangeHint`·`panHint`는 선택·이동 모드가 켜졌을 때만 보인다.
  `description?`은 표본 평균 설명 같은 공통 도움말 슬롯이다.
- `selectedCoordinate`, `onHoverCoordinate`, `onViewportChange(range,fullRange)`는 실제 공통 x좌표를 쓴다.
  null viewport는 전체 범위이며 키보드 원본 표본 선택·고정 비교 표·지도 연결은 소비자가 계속 소유한다.
- 렌더러는 공통 축·커서, 명시적 드래그 확대, 44px 확대/복원 버튼, 폭별 표시 집계와 결측 상태를
  함께 제공한다. 커서 이동은 재집계·재파싱하지 않고 그리기만 갱신한다. 페이지 스크롤 휠을 가로채지 않는다.

기본 서체는 `--font-sans`의 Apple 시스템 글꼴 우선 스택, 수치는 `--font-mono`의 시스템 monospace다.
실제 SF 글꼴 파일을 배포하지 않는다. 단일 선택은 공통 선택 면으로, 복수 지표는 체크 표시로,
동작은 툴바로 구분한다. 배경 데이터 선의 alpha만 낮추고 축·단위·제목의 읽기 대비는 유지한다.

비교 기록의 색은 `theme/charts/comparisonSeriesColors.ts`의 `getComparisonSeriesColors(mode)`를
사용한다. 정본은 manifest의 `--chart-series-1..8` 라이트·다크 팔레트다. 같은 기록 index의
색을 지도·범례·표·차트에 공유하며, 주요 선은 alpha .8 합성 후 실제 중립 배경 대비 3:1 이상을
검사한다. 배경 고도·숨긴 구간의 낮은 alpha는 보조 표현이며 주요 데이터 선 기준과 구분한다.


## 카드·섹션·표·혼합 차트 예제

`Section`은 제목·설명·행동으로 콘텐츠 계층을 만든다. `headingLevel`(2/3/4)은 실제 문서 계층과 시각 위계를 함께 결정한다.
2는 title, 3은 subtitle, 4는 body-medium 토큰을 사용한다. 바깥을 장식하는 Card로 Section 전체를 다시 감싸지 않는다. 독립된 묶음에 표면이
필요하면 Card를 사용한다. `default`는 기본 표면, `flat`은 조용한 배경 묶음, `inset`은 안쪽
보조 정보, `bare`는 기본 표면·테두리를 유지한 채 padding만 0으로 만든 프레임이다.
`bare`를 투명하거나 표면이 없는 컨테이너로 해석하지 않는다. edge-to-edge 콘텐츠와 자식이 소유한
캡션 여백을 배치할 때 사용하며, 카드를 연속 중첩하지 않는다.

`DataTable<Row>`는 native caption·thead·tbody·scope를 유지한다. `columns`의
`{ id, header, cell, align?, rowHeader?, sortDirection? }`, `rows`, `rowKey`, `caption`을 전달한다.
수치는 `align="end"`, 이름은 `rowHeader: true`로 명시하고 실제 0과 결측(—)을 구분한다.
첫 열은 기본 sticky이며 좁은 폭에서는 표 내부의 명명된 region만 가로 스크롤한다.
짧은 값이 많은 표는 `density="compact"`로 열 최소 폭과 좌우 여백을 줄일 수 있다.
`loading`/`loadingLabel`/`emptyLabel`은 native caption·열 제목을 유지하고, 가로로 긴 표의
바깥에서 현재 보이는 프레임 폭에 맞춰 상태를 표시한다. 상태는 표의 접근성 설명과 연결한다. 정렬은 소비자가 원본
row 순서를 실제로 변경하고 해당 열의 `sortDirection`(`ascending`/`descending`/`none`)을 제공한다.
행을 선택하는 표는 `selectedRowKey`로 행을 강조하고, `onRowSelect`로 셀 클릭을 처리한다.
이름 칸에는 같은 선택 동작과 `aria-pressed`를 가진 Button을 제공해 키보드로도 선택한다.
표 헤더의 정렬 행동은 공통 Button을 사용한다. DS에 별도 정렬·페이지네이션 프레임워크를 넣지 않는다.

`ComboChart`는 같은 x축의 막대와 선을 **한 Canvas**에 그린다. 기존 `ComparisonChart`의
동일 지표·여러 기록 비교와 용도가 다르다. 파워 막대와 심박수 선처럼 다른 지표 두 개를 쓸 때는
`axes.left/right`의 명시적인 `label`·`unit`과 `series[].axis`를 연결한다. 양쪽 y축의 단위와
범위가 다르므로 선 높이를 직접 비교하거나 인과관계를 주장하지 않는다. 예제는 fixture임을 표시한다.

- `series`는 `{ id, label, color, mark:'bar'|'line', axis:'left'|'right', points }` 배열이다.
  좌표는 준비된 `{x,y:number|null}`이며 결측·공백의 null을 유지한다. 선은 fill 없이 tension 0,
  막대는 실제 0을 그대로 받는다. 시각·거리 변환이나 원본 평균 계산은 소비자가 소유한다.
- `domain`, `xLabel`, `formatX?`, `colors`로 범위·단위·공통 테마를 제공한다.
  `axes`는 최대 두 축이며 각 축의 `beginAtZero?`도 명시할 수 있다.
- `visibleSeries`, `onToggleSeries`는 제어된 범례 상태다. 범례는 막대/선 모양과 이름·단위를
  색과 함께 표시한다. 색은 해당 혼합 차트의 **지표**를 뜻하며 기록별 비교 차트의 색 의미와 구분한다.
- `selectedCoordinate`, `onSelectCoordinate`로 원본 공통 x좌표를 선택한다. 포인터·터치·방향키·
  Home/End/Escape를 제공한다. 표본을 만들지 않고 유한한 원본 x좌표를 탐색한다. 기존 좌표의 결측값도 선택해 —로 읽을 수 있다.
- `labels`는 `chart`, `legend`, `empty`, `keyboardHint`다. 선택 값은 차트 밖 고정
  DataTable/ChartValue에 표시한다. 포인터가 밖으로 나가도 선택 값 영역을 제거하지 않는다.
- Chart.js 등록은 실제 ComboChart 렌더 시 한 번만 수행한다. Button만 쓰는 페이지를 위해
  barrel import 시점에 혼합 차트 엔진을 등록하지 않는다. 선택 커서는 재파싱 없이 draw만 갱신한다.


## 준비된 분석 데이터의 공통 표현

`Section.headingId`는 문서 내 탐색에 필요한 고정 제목 anchor를 지정한다. 지정하지 않으면
자동 고유 id를 만들며, section의 접근성 이름과 실제 제목을 연결한다.

- `SegmentTimeline`은 `rows[{id,label,buckets[{id,label,weight,segments[{weight,color?}]}]}]`를
  받아 준비된 가중치 비율을 그린다. 시간 정렬·존 판정·지속시간 계산은 adapter의 책임이다.
  bucket의 `label`에 구간·존 구성·결측 의미를 담아 색만으로 정보를 전달하지 않는다. null 색은
  결측 표현이고 0 가중치는 보존한다. 전체 이름은 `aria-label`, 추가 안내는 `accessibleHint`다. 전체 timeline 하나만 Tab 초점을 받으며
  좌우/Home/End와 구간 클릭·탭으로 인접한 고정 readout을 갱신한다. 포인터가 떠나도 선택 내용은 유지한다.
- `ReferenceGauge`는 `value`, `domain`, `bands[{from,to,color?,active?}]`,
  `ticks[{value,label,compact?}]`, 선택적 `reference:{value,label}`와 `outsideLabel`을 받는다.
  읽기 전용 `role="img"`이며 편집 가능한 slider가 아니다. `aria-label`에 실제 값·단위·기준을
  제공한다. 범위 밖 값은 위치만 끝에 제한하며 실제 값은 바꾸지 않는다. 유효하지 않은 값이나
  domain에는 marker를 그리지 않고 결측을 0으로 만들지 않는다. 좁은 폭에서는 compact 눈금
  문구만 남기되 모든 눈금 위치는 유지한다.
- `BeforeAfterPlot`은 `rows[{id,label,ariaLabel,from,to,values,shadeBelowReference?}]`,
  공통 `domain`, 선택적 `reference`, `beforeLabel`/`afterLabel`을 받는다. 같은 단위의 준비된
  전·후 값만 공유 축에 배치하며 변화량·평가·범위 여백은 계산하지 않는다. 각 행 `ariaLabel`에
  실제 전·후 값을 제공하고 `values`에 읽을 수 있는 숫자를 유지한다. 빈 원/채운 원으로 색 외의
  구분을 제공하고 점이 가까우면 halo로 두 값의 존재를 보존한다. 입력 컨트롤은 제공하지 않는다.

세 primitive는 표현과 generic geometry만 소유한다. 권한·서비스 상태·원본 표본·단위 변환·
IF/FTP·fitness·zone 계산은 feature adapter에 남긴다. 메타데이터는 기존 Card/Chip/Text/Stack을
조합하며 도움말은 InfoTip의 기본 모양(주변 글자색 + 점선 밑줄)을 사용한다.


### 은은한 컨트롤 표면

버튼의 filled/tinted/outline 표면과 선택된 toggle·toolbar, 지도 제어 묶음은 같은 정본
`--control-sheen-*`·`--control-edge-highlight`·`--control-depth-shadow` 토큰으로 약한 수직
명암과 안쪽 edge를 공유한다. Apple에서 영감을 받은 웹 표현이며 native Liquid Glass의 재현을
뜻하지 않는다. 일반 plain 버튼은 투명한 위계를 유지하고 disabled에서는 sheen·그림자를 끈다.
pressed는 안쪽 명암으로 반응하며 focus outline·접근성 이름·터치 크기는 유지한다.

`SegmentTimeline` row의 선택적 `surface: 'sheen'`은 각 유효 segment **내부**에만 같은 존색의
명암을 더한다. 파워 존 adapter가 사용하며 기본값은 plain이다. 결측은 sheen을 적용하지 않고,
존 경계·범례 색·숫자·가중치·폭은 바꾸거나 존 사이를 보간하지 않는다.

실제 활동의 통합 파워 존 표 막대·ZoneTimeBar, 구간 분석 파워 존과 fallback ZoneDistributionChart도
`theme/charts/zoneSurface.ts`의 같은 표면 표현을 opt-in한다. Canvas는 기존 막대 내부에 토큰
명암만 합성하며 기존 data·색·범례를 변경하지 않는다. 심박 존은 자동 적용하지 않는다.

기본(default)·앱 패리티 테마의 일반 크기 버튼 텍스트는 sheen·hover·pressed 합성 후에도 4.5:1 대비를
유지하도록 채움 배경과
텍스트를 control 전용 토큰으로 분리한다. `--control-primary-fill`·`--control-danger-fill`은
밝은 모드에서 현재 `--accent`/`--color-error`와 black을 sRGB로 혼합한 더 진한 배경이며,
어두운 모드에서는 현재 테마의 기존 색을 그대로 참조한다. 특정 테마의 teal을 다른 테마에 강제하지 않는다.
`--control-accent-text`는 secondary/outline의 tinted hover까지 고려한 텍스트다. 전역 accent·
오류색·존색은 바꾸지 않는다. 새 테마는 해당 accent/error/foreground 조합으로 별도 대비 검증한다.
`--control-danger-fg`는 어두운 모드에서 현재 foreground에 black을 혼합해 위험 버튼의
브랜드 배경을 유지하면서 텍스트 대비를 확보한다.
disabled의 약한 대비는 실행 불가 상태에만 사용한다.

DataTable의 `rowHeaderWidth="compact"`는 짧은 기록명과 많은 지표를 나란히 비교할 때 이름 열을
desktop 224px(token 조합)로 제한한다. 기본값은 기존 28%이며 좁은 폭의 sticky 열 112px는
두 옵션 모두 유지한다. 주변 Section에 시각 제목이 이미 있으면 `captionVisibility="screen-reader"`로
caption의 반복만 숨길 수 있다. native caption과 표·가로 스크롤 region의 접근성 이름은 유지한다.

`SeriesLabel color={recordColor}`는 텍스트 잉크를 유지한 채 이름 밑줄로 기록 색을 표현한다.
선택 컨트롤·활동 링크·범례에서 같은 이름 표시를 재사용한다. `ChartLegend marker="underline"`은
같은 primitive를 사용하며, 기존 line/dot 기본 표현은 바꾸지 않는다. 밑줄 자체는 클릭 의미가
아니며 선택 상태와 navigation 의미는 각각 ToggleButton과 Link가 계속 제공한다.

ComparisonChart lane의 `lineWeight="readable"`은 주요 선을 공통
`CHART_PRESENTATION.readableLineWidth`(2px)로 표시하는 opt-in이다. 기본 두께 1.5px와
배경 고도 1px/.18은 유지한다. 같이한 활동의 분리된 지표 lane은 이 옵션과 실선을 사용하며,
다른 소비자의 기본 두께·기존 dash 의미는 변경하지 않는다.

`Checkbox`는 native checkbox 상태·Space 키 동작과 44px label 클릭 영역을 제공한다.
접근성 이름은 필수이며 옆의 navigation 링크는 label 밖에 둔다. DataTable의
`rowHeaderWidth="selectable"`은 앞 선택칸을 둔 이름 열에 desktop224px/mobile144px를 사용한다.
ComparisonChart의 선택적 `beforePlot` 슬롯은 toolbar·범위·설명 뒤, 첫 lane 바로 앞에
범례 같은 prepared presentation을 배치한다. 데이터 개수나 계산은 변경하지 않는다.

Checkbox의 선택적 `color`는 준비된 기록 색을 native `accent-color`로 연결한다. 생략하면
기존 공통 accent가 유지된다. 같이한 활동은 표 checkbox와 범례 dot으로 기록을 구분하고
상단 선택과 활동 링크의 이름은 일반 잉크로 유지한다. `ChartLegend align="end"`는
범례를 오른쪽 정렬하는 opt-in이며 기본 정렬은 바꾸지 않는다.

ComparisonChart 도구는 `구간 선택 / 구간 이동 / 초기화` 세 가지다. 기본은 표본 inspection이며
구간 선택 후에도 inspection으로 돌아온다. 이동은 확대된 범위에서 명시적으로 켜며, 시작
domain·plot 폭·pointer 위치를 고정해 누적 이동량을 계산한다. 경계에서는 폭을 유지한다.
이동 버튼에 초점을 두면 좌우키로 범위 폭의 25%, Home/End로 양끝에 이동한다. Escape는
진행 중 동작을 취소하고 inspection으로 돌아가되 확대 범위는 유지한다. 초기화는 전체 범위와
기본 모드를 복원한다. 터치는 선택/이동 모드에서만 가로 드래그를 캡처하고 기본 세로 스크롤을 유지한다.

`ChartRangeControls`는 세 도구의 공통 presentation이다. `mode`(inspect/select/pan),
`canPan`, `canReset`, 지역화 `labels`, `onModeChange`, `onReset`, 선택적 `onPanKeyDown`을
받는다. 버튼 크기·선택·disabled·키보드 전달은 공통화하고 gesture/domain/취소 계산은
소비자에 남긴다. ComparisonChart와 카탈로그의 준비된 구간 예시가 같은 툴바를 사용한다.

pan은 시작 시 실제 Y축을 현재 표시 기록의 전체 원본 finite값까지 포괄하는 nice범위로
한 번 확장해 고정한다. 이동 중 새 peak가 들어와도 잘리지 않는다. 입력series·축·plot폭이
바뀌면 고정을 폐기한다. 표시 집계는 global origin과 고정 bin폭의 전체 bin을 사용하고 양끝
한 bin을 더 읽는다. 겹치는 절대 bin의 표본 평균은 이동·release에 따라 바뀌지 않는다.
같은 span에서는 모드 해제 뒤에도 grid를 유지한다. 기본 sampler 호출은 기존 동작을 유지한다.
grid의 평균 bin 예산은 기존 상한에서 교차 경계·overscan을 예약하며, 실제 gap/run 양끝과
희소 연속선의 화면 밖 edge는 추가된다. 전체 출력점의 hard240 상한을 뜻하지 않는다.
pointer 이동은 rAF당 최신 좌표만 처리하고 up은 마지막 좌표를 flush, 취소·초기화·축 변경은
예약을 해제한다. 원본 표본·0·결측·표의 관측 시간 가중 평균은 바꾸지 않는다.

차트 도구 주변 설명에는 `InfoTip activation="click"`을 사용해 hover나 단순 focus가
도구를 가리지 않게 한다. 클릭·Enter·Space로 열고 재클릭·외부 클릭·Escape로 닫는다.
모든 InfoTip은 클릭·탭·Enter/Space로만 연다. hover/focus는 설명을 자동으로 열지 않는다. 구간 선택 중에는 모든 lane의 plot 안에
semantic accent 16% 음영과 2px 양끝선을 그리며 취소·선택 완료 후 제거한다.

1024px 미만 화면과 coarse pointer의 `Input`·`Select`는 최소48px 조작 높이를 사용한다. 768px 미만 화면과 coarse pointer의 본문 입력 글자는 최소16px로 iOS의 자동 확대를 피하며, Textarea의 기본 최소80px 높이는 유지한다. 짧은 댓글 작성기는 `compact`를 선택해 한 줄·표준 버튼과 동일한 최소 높이로 시작할 수 있으며, 기본 세로 드래그 크기 조절을 유지한다. 사용처에서 높이·글자를 다시 덮어쓰지 않는다.

`SegmentTimeline presentation="distribution"`은 바깥 제목과 고정 값 영역이 이미 있는 비대화형 분포에 사용한다. 동일한 준비된 구간 비율을 전체 폭으로 그리고 행 이름은 스크린리더용으로 유지한다. 전체 그림의 `aria-label`은 호출자가 정확한 구성과 미관측 상태를 제공한다. 키보드 선택·구간 클릭·기본 선택값 설명은 추가하지 않는다. 생략 시 기존 타임라인의 선택·고정 설명은 유지된다.

`Section actionsLayout="responsive"`는 긴 제목과 상태 배지가 함께 있는 경우 좁은 화면(48rem 이하)에서 제목 다음 줄에 동작/상태를 배치한다. 기본 `inline` 정렬은 유지된다. 제목 글자 크기를 줄이거나 feature CSS로 헤더를 재정의하지 않는다.

`ToggleButton selected`는 일반 버튼에서 `aria-pressed`, `role="tab"`에서는 `aria-selected`만 제공한다. 선택 상태의 표면과 sheen은 두 역할에서 같고, 탭의 roving focus·키보드 탐색·연결 대상은 소비자가 소유한다.

`Select variant="filter"`는 즉시 적용되는 조회 조건에 사용하는 native 선택 컨트롤이다. 중립 배경과 둥근 선택 면을 쓰며 일반 폼 Select는 유지한다. 자세한 토큰·상태·모바일 규칙은 [Native filter selection](../README.md#native-filter-selection)을 참고한다. 인접한 필터는 `Field` 제목으로 구분한다.

`IconButton iconSize="large"`는 버튼 크기(기본 44px 터치 영역)를 유지한 채 그림만 HIG 막대 아이콘 크기(22px, `ICON_SIZE.lg`)로 키운다. 아바타 옆 사진 삭제처럼 넓은 여백에 홀로 놓인 보조 동작에 쓰고, 색은 ghost 기본(보조 글자색)을 유지한다.

`IconButton size="compact"`는 보조 도구용 36px 표면과 18px 그림을 사용하며 기존 44px 최소 터치 영역을 유지한다. 기본 ghost 표현은 중립 배경이다. `indicator`는 작은 accent 점만 추가한다. 적용된 조건은 호출자가 `aria-label`에 포함하고, 패널의 열림 상태는 `aria-expanded`로 전달한다. 기존 sm/md/lg 크기는 바뀌지 않는다.

## MediaViewer

`MediaViewer`는 전체 화면 사진 확인용 dialog입니다. dark theme 토큰, 44px 컨트롤, 커서 중심 휠 확대·이동(브라우저 Ctrl/Cmd 확대는 유지), 기본 배율 좌우 스와이프, 키보드·포커스·스크롤 잠금을 제공합니다. 사진 ID별로 배율·이동을 초기화합니다. 호출 화면은 실제 읽은 목록의 순서·전체 개수·이전/다음·부분 목록 불러오기·삭제 권한을 관리합니다. 일반 `Modal`의 모양이나 동작은 바꾸지 않습니다.

분석 선택 구간과 이전/다음/오늘 도구는 `DropdownSelect touchTarget`과 `ControlToolbar layout="navigation"`을 함께 사용한다. 두 컨트롤은 같은 44px 기준이며 좁은 화면에서는 도구가 다음 줄 전체 폭을 사용한다.

공통 InfoTip은 모든 입력 장치에서 클릭·탭·Enter/Space로만 열고 닫는다. hover나 focus만으로는 열리지 않으며 포커스 표시는 유지한다.
설명은 본문을 밀지 않는 viewport 제한 포털로 표시하며 한 번에 하나만 연다.
명시적 닫기와 Escape는 트리거로 포커스를 돌려주고, 바깥 누르기·본문 스크롤·탐색 시 닫힌다.
고정한 설명에서 Tab으로 닫기 버튼에 접근할 수 있으며 긴 설명의 닫기는 스크롤 중에도 남는다.
제목이 있는 설명은 같은 표면의 헤더에서 제목과 닫기를 나란히 표시한다. 제목 없는 설명도 닫기를 표면 안쪽 우측 상단에 두고 본문과 겹치지 않게 공간을 확보한다. 긴 본문만 스크롤하며 닫기 버튼은 스크롤 영역과 `role="tooltip"` 텍스트 바깥에 남는다. Tab은 용어 → 닫기 → 본문 스크롤 영역 순서로 이동하며, 본문은 키보드로도 스크롤할 수 있다. 닫기 없는 차트의 `TooltipContent`는 기존 표현을 유지한다.
차트의 데이터 선택/수치 툴팁은 해당 차트의 선택 동작을 유지한다.

## 활동 분석: 다른 페이지에 적용할 읽기 순서

`ActivityPage`의 분석 탭은 다음 조합의 실제 사용처입니다. 데이터 조회·권한·계산은 기능 레이어에 유지합니다.

1. **요약**: 한 문장의 활동 해석과 서로 다른 핵심 지표를 `Card` + `Stat`로 먼저 보여 줍니다. 상세 본문에서 같은 요약을 반복하지 않습니다.
2. **탐색**: 지도와 센서 차트는 기록의 위치·시간을 찾는 작업 공간입니다. 목차 링크는 실제 존재하는 섹션만 가리키며 고정 헤더에 제목이 가리지 않아야 합니다.
3. **비교**: 같은 지표의 기간별 비교는 `ToggleControls variant="axis"`로 기준을 바꿉니다. 비교별 차트를 세로로 쌓지 않습니다. 축·색·플롯 높이는 같게 유지하고, 선택한 시간의 현재값·기준값을 차트 아래에도 남깁니다.
4. **근거**: 핵심 분포와 결과는 펼쳐 두고, 큰 표·파생 지표·계산 방법은 `Disclosure`에 둡니다. 누락값을 0으로 보이게 하거나 비교 기간·실측 여부를 숨기지 않습니다.

`Disclosure`는 native `details`/`summary`의 키보드 동작을 사용합니다. `title`은 무엇을 확인할 수 있는지, 선택적인 `description`은 포함된 정보의 범위를 씁니다. 요약 안에는 버튼이나 링크를 중첩하지 않습니다. 기본은 닫힘이며 열림이 꼭 필요한 경우 `open`을 사용합니다. `variant`는 본문 흐름 안의 근거용 `inline`(기본, 위 구분선)과, 화면 아래 별도 관리 도구 묶음용 `panel`(구분선 없이 채운 요약 면·제목 크기 레이블) 중에서 고릅니다. 기능 CSS에서 `.ds-disclosure__*`를 덮어쓰지 않습니다. 자식은 마운트 상태를 유지하므로 비싼 조회의 지연 실행은 기능에서 별도로 관리해야 합니다.

검수는 점수 대신 다음 관측을 남깁니다: 실제 데이터 출처와 기준일, 390px/데스크톱에서 가로 넘침 없음, 비교 전환 시 하나의 차트, 시간 선택과 수치·출처의 동기화, 닫힌 상세의 재접근, 빈 값·권한 없는 데이터의 처리. 화면 사진은 민감한 활동 정보를 제외한 합성 예시만 저장소에 커밋합니다.

처음 방문한 사용자를 위한 분석에서는 `Stat description`으로 수치의 단위·기준·의미를 함께 제공합니다. 파워 비교는 활동 목적과 최고 기록 비교의 한계를 설명하며 훈련 성패나 체력 저하로 단정하지 않습니다. 지도·센서 탐색은 핵심 분석 앞에서 기본 접힘이며, 펼침 버튼과 목차·최고 노력 위치 찾기로 다시 열 수 있습니다. 모바일과 데스크톱 모두 같은 데이터와 읽기 순서를 유지하고 공간만 조정합니다.

시간별 파워·속도 곡선의 공통 외형은 `theme/charts/durationCurvePresentation.ts`가 소유합니다. 현재 계열은 얇은 실선과 옅은 면으로, 비교 계열은 점선으로 표시합니다. 세로 격자와 기본 점의 강조를 줄이고, 선택한 표본에는 툴팁을 유지합니다. 측정 지점 사이를 직선으로 연결하며 시간축·단위·결측·기록 판단은 기능 레이어가 관리합니다.

활동 요약처럼 설명이 있는 수치는 `Stat layout="responsive"`를 사용하면 좁은 화면에서 라벨·수치를 같은 행에 두고 설명을 다음 행 전체 폭으로 읽을 수 있습니다. 페이지는 Stat 내부를 덮어쓰지 않고 수치 묶음의 열 수만 정합니다.

`ToggleControls variant="axis" layout="field"`는 Input/Select 옆의 레이블이 있는 선택 항목에 사용한다. 외부 여백 없이 36px 높이로 정렬하며, 기본 차트 축 컨트롤의 32px 표시는 유지한다.

`DistributionStrip` displays caller-supplied category weights as a single strip. Segment and legend triggers share hover/focus/tap explanations, with Escape/outside-tap dismissal. The title and right-aligned legend share one header row. `unlabelled` weights reserve passive strip space without a label or tooltip. Zero categories remain in the legend, missing categories should be omitted by the caller. The activity reading catalogue demonstrates Seiler and FTP distributions with synthetic data.

Interactive `Card` consumers can pass `aria-pressed` for single-choice lists. The shared selected state uses an accent border and soft surface; keep the selected value and callbacks in the feature. The Coach condition catalogue demonstrates this with activity contribution selection.

`Input`의 `leadingIcon`은 장식용 왼쪽 아이콘과 입력 여백을 함께 제공합니다. `textAlign="end"`로 안내 문구와 입력 글자를 오른쪽에 정렬할 수 있으며, `endAction`과 함께 사용할 수 있습니다.

차트에서 선택한 구간의 상세를 따로 표시한다면 `SegmentTimeline presentation="overview"`로 전체 타임라인만 표시합니다. 존 이름과 보조기기용 구간 설명은 유지합니다.
