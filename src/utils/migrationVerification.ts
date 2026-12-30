import type { MigrationVerification } from "../hooks/useStrava";

/**
 * 구 서버의 stravaMigrationVerify는 한 번에 50건 한 쪽만 확인하고 nextPage를 준다.
 * 이어서 확인할 수 있도록 누적 결과를 보관한다. 전체를 한 번에 확인하는 서버는
 * nextPage를 남기지 않으므로 항상 인자 없이 호출한다.
 */
export interface VerificationProgress {
  result: MigrationVerification;
  /** 마지막으로 요청한 쪽. 인자 없이 호출했으면 없다. */
  page?: number;
  /** 마지막 쪽을 제외한 누적 결과 */
  base?: MigrationVerification;
  savedAt: number;
}

// 서버의 복구는 마지막으로 확인한 쪽의 누락분만 대상이므로, 누락이 남으면 같은 쪽을 다시 본다.
export function nextVerificationRequest(progress: VerificationProgress | null): Pick<VerificationProgress, "page" | "base"> {
  if (!progress) return {};
  const { result, page, base } = progress;
  if (result.missingActivityCount > 0) return { page, base };
  return result.nextPage != null ? { page: result.nextPage, base: result } : {};
}

export function excludedActivities(result: MigrationVerification): number {
  // 이전 서버 응답은 복구 대상에 포함되지 않은 활동 수를 따로 주지 않는다.
  return Math.max(
    result.excludedActivityCount ?? 0,
    result.totalStrava - result.totalImported - result.missingActivityCount,
  );
}

export function accumulateVerification(
  base: MigrationVerification | undefined,
  page: MigrationVerification,
): MigrationVerification {
  if (!base) return page;
  return {
    ...page,
    totalStrava: base.totalStrava + page.totalStrava,
    totalImported: base.totalImported + page.totalImported,
    excludedActivityCount: excludedActivities(base) + excludedActivities(page),
  };
}

const storageKey = (uid: string) => `orider.stravaVerification.${uid}`;
// 서버의 재개 유효 시간과 같다. 오래된 결과에 새 조회를 섞지 않는다.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function loadVerificationProgress(uid: string): VerificationProgress | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(uid)) ?? "null") as VerificationProgress | null;
    return saved?.result && Date.now() - saved.savedAt < MAX_AGE_MS ? saved : null;
  } catch {
    return null;
  }
}

export function saveVerificationProgress(uid: string, progress: VerificationProgress): void {
  try {
    const { result, page } = progress;
    const resumable = result.nextPage != null || (page != null && result.missingActivityCount > 0);
    if (resumable) localStorage.setItem(storageKey(uid), JSON.stringify(progress));
    else localStorage.removeItem(storageKey(uid));
  } catch {
    // 저장소를 쓸 수 없으면 현재 화면에서만 이어서 확인한다.
  }
}
