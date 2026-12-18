/**
 * canonical 계약 사본 드리프트 가드 (#884 — 에픽 miranae/orider-g1-app#2237).
 *
 * `shared/types/canonical.ts` 는 **사본**이다. 원본은 `orider-g1-web/shared/types/canonical.ts`.
 * 두 저장소의 `shared/` 는 게이트 없이 손 미러링되고 있어(#889) 한쪽만 고치면 조용히
 * 갈라진다.
 *
 * 저장소 경계를 넘어 원본을 읽을 수 없으므로, **계약의 wire 값과 불변식 앵커를 여기에
 * 고정**한다. 사본이 갈라지면 이 목록과 어긋나 FAIL 한다. 값을 바꾸려면 양 저장소를
 * 함께 고쳐야 하고, 그게 이 가드의 목적이다.
 *
 * app 저장소도 같은 방식을 쓴다(`scripts/check-parity-contract.py` 의
 * `check_canonical_contract_mirror`) — 세 저장소가 같은 계약을 들고 있고, 각자
 * 자기 사본을 지킨다.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../shared/types/canonical.ts', import.meta.url));
const DISPLAY_CONTRACT = fileURLToPath(new URL('../shared/types/canonicalDisplay.ts', import.meta.url));

const STATUS_WIRE = ['canonical', 'stale', 'processing', 'failed', 'unavailable'];
const PERIOD_RULE_WIRE = ['rolling', 'calendar'];
const PERIOD_UNIT_WIRE = ['day', 'week', 'month', 'year'];
const ENVELOPE_FIELDS = [
  'schemaVersion', 'algorithmVersion', 'status', 'computedAt',
  'inputRevision', 'inputDigest', 'period', 'data', 'error',
];

function main() {
  let source;
  try {
    source = readFileSync(CONTRACT, 'utf8');
  } catch {
    console.error(`canonical 계약 사본이 없다: ${CONTRACT}`);
    process.exit(1);
  }

  const errors = [];
  // BE/WEB는 같은 accepted-load와 modern PMC 증거 순수 계약을 사용한다.
  for (const [file, expected] of [
    ['analysis/activityDuration.ts', '0d6572746ec3a85d9cdded34a06a77d51a28e4f8151d25a101b2efe3ce20d2bc'],
    ['analysis/stravaRecord.ts', '0b26b416efba6d87ac2db3615339d159faf44ce618e326685422e4196575c57d'],
    ['analysis/activityPresentation.ts', '3a28b2083c8cdee47597c8e948a26c64a7bfc53018d6af589553a01d65efce29'],
    ['training/activityStatsEligibility.ts', 'ca4ca327765cf7d3841e92168775a87f97c786ee009301b99206d52af943b581'],
    ['training/physicalRideEvidence.fixture.json', '9af4d9021447b1049b37f82dec9edc51216f07437b1f6830a15c1b179afaf93f'],
    ['training/physicalRideEvidence.ts', '49172ee603a27165a777b07d519cf83ab7419a96fc5e55911d3a2ff0d2f353f3'],
    ['training/activityLoad.ts', '4bf4343c2c66be877c5ffbf78e1d2cc8f98c1610d2ce5356e0a624abe7e1649b'],
    // Server #4399 (fb855f9b8) and profile validation from #4404 (68a5a0071).
    ['training/metabolism.ts', '1d4033dab912328063e3699d560337683ca6deb96a010db0071f352d0949bf1d'],
    ['training/activity-calories-profile.ts', '7acd8791de1722579cfe3684aa46fdfb5e8689ff63d1a91857feda4fe00794cf'],
    ['training/__fixtures__/activityCalories.golden.json', '847df5e8bee0836204647f0622193afa267971dcb6bf33183dabbc6fffb058da'],
    ['training/planMetrics.ts', '954ff82007acf63420fd345512502a3fea3bae1af5818ffb8a6d00909a2f9ac6'],
    ['training/acceptedActivityLoad.ts', 'adbda691510764099c7ce529992a29a8ce9748d7e9984b4960a9a55aed498e43'],
    ['training/effectiveExecutionPrescription.ts', 'cac6fc75f2e0168feeb229492501b7d14e92ac66f30e71a853cb4bc5f4345ad4'],
    ['training/fitnessLoadLifecycle.ts', '553c8cdcf73a6e43184d426ceda810f1997e1cd5aa748ecd68bbe3cc33c13014'],
    ['training/dateKey.ts', '183d97c472f55f0e7a7867b3f1f1f842243cd26ed600bc3f8095c534fe3b2199'],
  ]) {
    const mirrored = readFileSync(fileURLToPath(new URL(`../shared/${file}`, import.meta.url)), 'utf8');
    if (createHash('sha256').update(mirrored).digest('hex') !== expected) errors.push(`공용 훈련 계약 드리프트: ${file}`);
  }


  for (const wire of STATUS_WIRE) {
    if (!source.includes(`"${wire}"`)) errors.push(`status wire 값 "${wire}" 이 없다`);
  }
  for (const wire of [...PERIOD_RULE_WIRE, ...PERIOD_UNIT_WIRE]) {
    if (!source.includes(`"${wire}"`)) errors.push(`period wire 값 "${wire}" 이 없다`);
  }
  for (const field of ENVELOPE_FIELDS) {
    if (!new RegExp(`\\b${field}\\s*[?:]`).test(source)) {
      errors.push(`봉투 필드 "${field}" 이 없다`);
    }
  }

  // 계약의 핵심 불변식이 사본에도 있어야 한다. 없으면 사본이 서버 응답을 검증하지 못하고,
  // 계약을 어긴 응답을 그대로 그리게 된다 — 이 에픽이 고친 문제가 그대로 돌아온다.
  if (!source.includes('0 으로 대체하지 않는다')) {
    errors.push("'0 대체 금지' 불변식이 없다");
  }
  if (!source.includes('validateCanonicalEnvelope')) {
    errors.push('validateCanonicalEnvelope 가 없다');
  }
  if (!source.includes('canonicalStatusFromLegacy')) {
    errors.push('canonicalStatusFromLegacy(기존 어휘 매핑)가 없다');
  }
  // 사본임을 잊고 여기서 원본처럼 고치는 것을 막는다.
  if (!source.includes('이 파일은 사본이다')) {
    errors.push('사본 표기가 없다 — 원본이 orider-g1-web 임을 파일에 남겨야 한다');
  }

  // ── 표시 규칙: 앱 `CanonicalConsumption.kt` 와 손으로 맞춘 사본이다.
  //
  // 언어가 달라 코드를 공유할 수 없다. 표가 갈라지면 같은 계정·같은 기간에서 웹과 앱이
  // 다른 화면을 보여주고, 그건 사용자가 발견하기 전까지 아무도 모른다.
  const display = readFileSync(DISPLAY_CONTRACT, 'utf8');
  // (상태, 캐시유무) → 화면. 오른쪽 값이 바뀌면 앱 쪽도 같이 바꿔야 한다.
  const DISPLAY_RULES = [
    ['case "canonical":', 'return "value";'],
    ['case "stale":', 'return "value_with_stale_hint";'],
    // 계산 중 + 캐시 있음은 낡은 값을 보여주는 편이 빈 화면보다 낫다.
    ['case "processing":', 'hasCachedValue ? "value_with_stale_hint" : "loading"'],
    // 실패는 캐시가 있어도 알린다 — 앱과 같은 규칙. 여기만 완화하면 웹만 조용히 낡은
    // 값을 최신처럼 그린다.
    ['case "failed":', 'return "error";'],
    ['case "unavailable":', 'return "empty";'],
  ];
  for (const [label, rule] of DISPLAY_RULES) {
    if (!display.includes(label) || !display.includes(rule)) {
      errors.push(`표시 규칙 드리프트: ${label} 의 결과가 앱과 다르다 (${rule})`);
    }
  }
  if (!display.includes('CanonicalConsumption.kt')) {
    errors.push('표시 규칙의 원본(앱 CanonicalConsumption.kt) 표기가 없다');
  }

  // overview wire 의미도 미러가 보존해야 한다 — 표시값만 맞아도 추정/잠정이 빠지면 계약 드리프트다.
  // miranae/orider-g1-web#4552: 추정 파워 TSS의 출처를 추가한 dev 머지본.
  const overview = readFileSync(new URL('../shared/types/activity-overview.ts', import.meta.url), 'utf8');
  if (createHash('sha256').update(overview).digest('hex') !== '65849a2a016be9534baa34e07f1af8df170455cae26b4761ac15bac7459a3b23') errors.push('overview 전체 계약 mirror가 backend 합의본과 다르다');
  if (!/power:\s*[^;]*"estimated"/.test(overview)) errors.push('overview power estimated 의미가 없다');
  if (!/ftpVerificationRequired\?:\s*boolean/.test(overview)) errors.push('overview FTP 확인 필요 의미가 없다');

  const defaultSummary = readFileSync(new URL('../shared/types/activity-default-summary.ts', import.meta.url), 'utf8');
  if (createHash('sha256').update(defaultSummary).digest('hex') !== '9f3b4e10202ca06a970d3dd881b46e37ac940ab1cc966db27aedb3b17ca9f0e3') errors.push('저장 활동 요약 계약 mirror가 backend 합의본과 다르다');

  if (errors.length > 0) {
    console.error(`canonical 계약 사본 드리프트 ${errors.length}건:`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log('canonical 계약 사본: PASS');
}

main();
