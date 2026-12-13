/**
 * 공유 카드 기본 배경 사진 묶음 (#2161) — 연간 기록 카드와 모임 크루 카드가 함께 쓴다.
 *
 * 모두 CC0 사진이며 출처·라이선스는 public/images/recap-backgrounds/SOURCES.md 에 기록한다.
 * 캔버스가 오염되지 않도록(toBlob 실패) 반드시 웹과 같은 출처(public/)에서 불러온다.
 */
export interface RecapBackground {
  id: string;
  /** 카드 배경 (세로 960px — 카드는 위쪽 1080×880 까지만 그린다) */
  src: string;
  /** 고르기 목록용 썸네일 */
  thumb: string;
}

const IDS = [
  "countryside-road", "alpine-road", "dusk-climb", "above-the-clouds", "two-riders-blur", "top-down",
  // 강변·호숫가·해변 (2026-12-12 추가)
  "riverside-path", "dike-path", "lakeside-dusk", "beach-ride", "beach-boardwalk", "seaside-sunset",
] as const;

export const RECAP_BACKGROUNDS: readonly RecapBackground[] = IDS.map((id) => ({
  id,
  src: `/images/recap-backgrounds/${id}.webp`,
  thumb: `/images/recap-backgrounds/${id}-thumb.webp`,
}));

/** 고르지 않았을 때 쓰는 기본 배경 */
export const DEFAULT_RECAP_BACKGROUND = RECAP_BACKGROUNDS[0]!;

/** 이미지를 불러와 디코드까지 마친다. 실패하면 null (단색 배경으로 그리도록). */
export async function loadRecapBackground(src: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  try {
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  }
}
