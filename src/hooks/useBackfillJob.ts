import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";

export interface BackfillJob {
  status: "queued" | "running" | "done" | "failed";
  mode: "new" | "recalc-all";
  total: number;
  done: number;
  failed: number;
  pendingStreams: number;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  error?: string;
}

export function useBackfillJob(uid: string | null) {
  // 주입된 서비스(임베드는 임베드 전용 Firebase 앱)로 구독한다(#2066).
  const { firestore } = useFirebaseServices();
  const [job, setJob] = useState<BackfillJob | null>(null);
  useEffect(() => {
    if (!uid) {
      setJob(null);
      return;
    }
    const ref = doc(firestore, "users", uid, "jobs", "virtual_power_backfill");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setJob((snap.data() as BackfillJob | undefined) ?? null);
      },
      () => {
        setJob(null);
      },
    );
    return () => unsub();
  }, [uid, firestore]);
  return job;
}
