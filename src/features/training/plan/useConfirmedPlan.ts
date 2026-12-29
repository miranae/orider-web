import { useState } from "react";

/**
 * 계획이 한 번 서버에서 확인된 뒤에는, 같은 목표를 다시 확인하는 동안(운동 저장 등)에도 확인된 것으로 본다.
 * 계획 문서 저장은 활동을 바꾸지 않으므로 부하 비교는 읽은 활동을 두고 새 계획값만 다시 계산한다.
 * 계정·종목·목표가 바뀌면 다시 확인될 때까지 false 다. 날짜 변경은 부하 비교 조회 키가 처리한다.
 */
export function useConfirmedPlan(uid: string | undefined, discipline: string, goalId: string | undefined, confirmed: boolean): boolean {
  const key = JSON.stringify([uid, discipline, goalId]);
  const [confirmedKey, setConfirmedKey] = useState(confirmed ? key : null);
  const next = confirmed ? key : confirmedKey === key ? key : null;
  if (next !== confirmedKey) setConfirmedKey(next);
  return next === key;
}
