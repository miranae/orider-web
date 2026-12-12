/** 같은 사람의 두 번째 이후 기록에 쓰는 명도 차이(검정·흰색 쪽으로 섞는 비율). */
const SHADE_STEPS = [0, -0.3, 0.3, -0.5, 0.5] as const;

function shade(hex: string, amount: number): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match || amount === 0) return hex;
  const target = amount < 0 ? 0 : 255;
  const weight = Math.abs(amount);
  const channels = [0, 2, 4].map(offset => parseInt(match[1]!.slice(offset, offset + 2), 16));
  return `#${channels.map(channel => Math.round(channel + (target - channel) * weight).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * 사람(userId) 단위로 팔레트 색을 주고, 같은 사람의 기록은 같은 색 계열에서 명도만 달리한다.
 * 사람 순서는 각 사람의 가장 작은 기록 id, 사람 안의 기록 순서는 기록 id 로 정해
 * 새로고침·선택 변경과 무관하게 색이 고정된다. 사람 수가 팔레트보다 많을 때만 순환한다.
 * 지도·차트 선은 CSS 색 함수를 해석하지 못하므로 실제 hex 값을 돌려준다.
 */
export function groupRideRecordColors(activities: readonly { id: string; userId?: string | null }[], palette: readonly string[]): Map<string, string> {
  const people = new Map<string, string[]>();
  for (const activity of activities) {
    const person = typeof activity.userId === "string" && activity.userId.trim() ? `user:${activity.userId}` : `activity:${activity.id}`;
    people.set(person, [...(people.get(person) ?? []), activity.id]);
  }
  const ordered = [...people.values()].map(ids => [...ids].sort((a, b) => a.localeCompare(b))).sort((a, b) => a[0]!.localeCompare(b[0]!));
  const colors = new Map<string, string>();
  ordered.forEach((ids, personIndex) => {
    const base = palette[personIndex % palette.length]!;
    ids.forEach((id, recordIndex) => colors.set(id, shade(base, SHADE_STEPS[recordIndex % SHADE_STEPS.length]!)));
  });
  return colors;
}
