/** 행사 화면의 운영 월드 연결 조건(#2577). 로그인 사용자가 중계 보기를 켜고 탭을 보는 동안만 연다. */
import { useCallback, useEffect, useState } from "react";

export function useEventWorldAccess(watching: boolean, eventId: string | undefined, uid: string | undefined) {
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const changed = () => setVisible(!document.hidden);
    changed();
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  // 서버가 거절한 행사·계정은 이 화면에서 다시 붙지 않는다(상한 초과 때 한꺼번에 다시 몰리지 않게).
  const scope = JSON.stringify([eventId, uid]);
  const [denied, setDenied] = useState<readonly string[]>([]);
  const onDenied = useCallback(() => setDenied(old => [...old, scope]), [scope]);
  return { production: uid !== undefined && watching && visible && !denied.includes(scope), onDenied };
}
