/**
 * 같은 사람의 두 번째 이후 기록은 배경에서 멀어지는 쪽으로만 명도를 바꾼다(라이트는 진하게, 다크는 밝게).
 * 배경 쪽으로 옅게 하면 칩의 색 점과 지도 선이 바탕에 묻힌다.
 */
const SHADE_STEPS = [0, 0.22, 0.4, 0.55, 0.68] as const;
/** 카드 바탕(--bg-1)과 견줘 색 점·선이 읽히는 최소 대비(WCAG 비텍스트 3:1). */
export const MIN_RECORD_CONTRAST = 3;
const CARD_BACKGROUND = { light: "#FFFFFF", dark: "#1C1C1E" } as const;

function channels(hex: string): number[] {
  return [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
}

function mix(hex: string, target: number, weight: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex) || weight === 0) return hex;
  return `#${channels(hex).map(channel => Math.round(channel + (target - channel) * weight).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(value => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** 배경과 대비가 부족하면 배경 반대쪽으로 조금씩 더 옮겨 최소 대비를 맞춘다. */
function readable(hex: string, mode: "light" | "dark"): string {
  const target = mode === "light" ? 0 : 255;
  let color = hex;
  for (let weight = 0.05; contrastRatio(color, CARD_BACKGROUND[mode]) < MIN_RECORD_CONTRAST && weight <= 1; weight += 0.05) color = mix(hex, target, weight);
  return color;
}

/**
 * 사람(userId) 단위로 팔레트 색을 주고, 같은 사람의 기록은 같은 색 계열에서 명도만 달리한다.
 * 사람 순서는 각 사람의 가장 작은 기록 id, 사람 안의 기록 순서는 기록 id 로 정해
 * 새로고침·선택 변경과 무관하게 색이 고정된다. 사람 수가 팔레트보다 많을 때만 순환한다.
 * 지도·차트 선은 CSS 색 함수를 해석하지 못하므로 실제 hex 값을 돌려준다.
 */
export function groupRideRecordColors(activities: readonly { id: string; userId?: string | null }[], palette: readonly string[], mode: "light" | "dark" = "light"): Map<string, string> {
  const people = new Map<string, string[]>();
  for (const activity of activities) {
    const person = typeof activity.userId === "string" && activity.userId.trim() ? `user:${activity.userId}` : `activity:${activity.id}`;
    people.set(person, [...(people.get(person) ?? []), activity.id]);
  }
  const ordered = [...people.values()].map(ids => [...ids].sort((a, b) => a.localeCompare(b))).sort((a, b) => a[0]!.localeCompare(b[0]!));
  const colors = new Map<string, string>();
  ordered.forEach((ids, personIndex) => {
    const base = palette[personIndex % palette.length]!;
    ids.forEach((id, recordIndex) => colors.set(id, readable(mix(base, mode === "light" ? 0 : 255, SHADE_STEPS[recordIndex % SHADE_STEPS.length]!), mode)));
  });
  return colors;
}
