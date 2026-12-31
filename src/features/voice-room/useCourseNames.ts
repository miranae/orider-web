import { useEffect, useRef, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { isVisibleCourseDocData } from "../courses/courseVisibility";

/**
 * 보는 사람 권한으로 코스 이름을 읽는다. 값이 null 이면 읽을 수 없는 코스, 없으면 아직 읽는 중이다.
 * 일시 오류는 담아 두지 않아 다음 조회 결과가 올 때 다시 읽는다.
 */
export function useCourseNames(uid: string | undefined, courses: ReadonlyArray<{ courseId: string }> | undefined) {
  const { firestore } = useFirebaseServices();
  const cache = useRef(new Map<string, string | null>());
  const pending = useRef(new Set<string>());
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!uid) return;
    for (const { courseId } of courses ?? []) {
      const key = `${uid}:${courseId}`;
      if (cache.current.has(key) || pending.current.has(key)) continue;
      pending.current.add(key);
      const settle = (name: string | null) => {
        cache.current.set(key, name);
        setVersion(version => version + 1);
      };
      void Promise.resolve()
        .then(() => getDoc(doc(firestore, "courses", courseId)))
        .then(snapshot => {
          const data = snapshot.data();
          settle(data && isVisibleCourseDocData(data) && typeof data.name === "string" && data.name ? data.name : null);
        })
        .catch((error: unknown) => {
          if ((error as { code?: string }).code === "permission-denied") settle(null);
          else logClientError("voiceRoom.courseName", error, { courseId });
        })
        .finally(() => pending.current.delete(key));
    }
  }, [uid, courses, firestore]);

  return (courseId: string) => cache.current.get(`${uid}:${courseId}`);
}
