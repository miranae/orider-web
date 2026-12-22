// 시·도(17개)의 영문 표기. 서버 역지오코딩 결과에 두 가지 표기가 섞여 들어온다(#2477).
const KO_PROVINCES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["서울", ["Seoul", "Seoul Special City"]],
  ["부산", ["Busan"]],
  ["대구", ["Daegu"]],
  ["인천", ["Incheon"]],
  ["광주", ["Gwangju"]],
  ["대전", ["Daejeon"]],
  ["울산", ["Ulsan"]],
  ["세종", ["Sejong", "Sejong-si"]],
  ["경기도", ["Gyeonggi", "Gyeonggi-do"]],
  ["강원특별자치도", ["Gangwon", "Gangwon-do", "Gangwon State"]],
  ["충청북도", ["North Chungcheong", "Chungcheongbuk", "Chungcheongbuk-do"]],
  ["충청남도", ["South Chungcheong", "Chungcheongnam", "Chungcheongnam-do"]],
  ["전북특별자치도", ["North Jeolla", "Jeollabuk", "Jeollabuk-do", "Jeonbuk", "Jeonbuk State"]],
  ["전라남도", ["South Jeolla", "Jeollanam", "Jeollanam-do"]],
  ["경상북도", ["North Gyeongsang", "Gyeongsangbuk", "Gyeongsangbuk-do"]],
  ["경상남도", ["South Gyeongsang", "Gyeongsangnam", "Gyeongsangnam-do"]],
  ["제주특별자치도", ["Jeju", "Jeju-do"]],
];

const KO_PROVINCE_NAMES = new Map(KO_PROVINCES.flatMap(([ko, names]) => names.map((name) => [name, ko] as const)));

const KO_CITY_NAMES: Record<string, string> = {
  "Danyang-gun": "단양군",
};

const HANGUL = /[가-힣]/;

function normalizeKey(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function localizeRegionName(value: string | undefined | null, language: string): string {
  if (!value) return "";
  const trimmed = normalizeKey(value);
  if (!language.toLowerCase().startsWith("ko")) return trimmed;
  return KO_PROVINCE_NAMES.get(trimmed) ?? KO_CITY_NAMES[trimmed] ?? trimmed;
}

/**
 * 표시 전용 — 저장값과 필터 키는 원문을 그대로 쓴다.
 * 한국어 화면에서 시·도를 알아봤는데 하위 지명을 옮길 수 없으면 시·도만 보인다.
 * 시·도를 알 수 없는 지명(해외 등)은 원문을 유지한다.
 */
export function formatSegmentRegion(
  city: string | undefined,
  state: string | undefined,
  language: string,
): string {
  const korean = language.toLowerCase().startsWith("ko");
  const province = localizeRegionName(state, language);
  let locality = localizeRegionName(city, language);
  if (korean) {
    // "Gwangju" 는 광역시와 경기도 광주시가 겹친다 — 경기도 아래의 도시 자리면 광주시다.
    if (province === "경기도" && city && normalizeKey(city) === "Gwangju") locality = "광주시";
    if (HANGUL.test(province) && !HANGUL.test(locality)) locality = "";
  }
  const parts = [locality, province].filter(Boolean);
  return Array.from(new Set(parts)).join(korean ? " · " : ", ");
}
