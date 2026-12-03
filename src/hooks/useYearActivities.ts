import { useState, useEffect, useCallback, useRef } from "react";
import { logClientError } from "../services/errorLogger";
import type { Activity } from "@shared/types";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { createYearReadSession, readRecapYears, readYearActivities } from "./yearActivitiesRead";

/** 연도 목록은 계정별 point query 두 번, 활동은 선택한 로컬 연도만 조회한다. */
// 주입된 서비스(임베드는 임베드 전용 Firebase 앱)로 읽는다 — 일반 웹 싱글턴은 임베드에서 비어 있다(#2041).
export function useYearActivities(uid: string | null | undefined, selectedYear?: number) {
  const services = useFirebaseServices();
  const { auth } = services;
  const sessionRef = useRef(createYearReadSession(uid ?? "", services));
  if (sessionRef.current.uid !== (uid ?? "") || sessionRef.current.owner !== auth.currentUser || sessionRef.current.auth !== auth || sessionRef.current.firestore !== services.firestore || !sessionRef.current.valid) {
    sessionRef.current.valid = false;
    sessionRef.current = createYearReadSession(uid ?? "", services);
  }
  const session = sessionRef.current;
  useEffect(() => {
    if (sessionRef.current === session && session.owner === auth.currentUser) session.valid = true;
    return () => { session.valid = false; };
  }, [session]);
  const [calendar, setCalendar] = useState<{ session: typeof session; uid: typeof uid; years: number[]; loading: boolean; error: boolean }>({ session, uid, years: [], loading: !!uid, error: false });
  const years = calendar.session === session && calendar.uid === uid ? calendar.years : [];
  const year = selectedYear ?? years[0] ?? new Date().getFullYear();
  const [state, setState] = useState<{ session: typeof session; uid: typeof uid; year: number; activities: Activity[]; loading: boolean; error: boolean }>({ session, uid, year, activities: [], loading: !!uid, error: false });
  const [retryGeneration, setRetryGeneration] = useState(0);
  const [calendarRetry, setCalendarRetry] = useState(0);
  const retry = useCallback(() => {
    if (calendar.session === session && calendar.uid === uid && calendar.error) setCalendarRetry((generation) => generation + 1);
    setRetryGeneration((generation) => generation + 1);
  }, [calendar.uid, calendar.session, calendar.error, uid, session]);

  useEffect(() => {
    if (!uid) {
      setCalendar({ session, uid, years: [], loading: false, error: false });
      return;
    }
    let cancelled = false;
    setCalendar({ session, uid, years: [], loading: true, error: false });
    const fail = (err: unknown) => {
      if (cancelled) return;
      cancelled = true;
      setCalendar({ session, uid, years: [], loading: false, error: true });
      logClientError("useYearActivities.calendar", err, { uid }, services);
    };
    const timer = globalThis.setTimeout(() => fail(new Error("year-calendar-read-timeout")), 12_000);
    void readRecapYears(uid, () => cancelled, session).then((loaded) => {
      if (!cancelled) setCalendar({ session, uid, years: loaded, loading: false, error: false });
    }, fail).finally(() => globalThis.clearTimeout(timer));
    return () => { cancelled = true; globalThis.clearTimeout(timer); };
  }, [uid, calendarRetry, session]);

  const calendarReady = calendar.session === session && calendar.uid === uid && !calendar.loading && !calendar.error;
  const ready = calendarReady;
  useEffect(() => {
    if (!uid || !ready) return;
    let cancelled = false;
    setState({ session, uid, year, activities: [], loading: true, error: false });
    const fail = (err: unknown) => {
      if (cancelled) return;
      cancelled = true;
      setState({ session, uid, year, activities: [], loading: false, error: true });
      logClientError("useYearActivities.load", err, { uid, year }, services);
    };
    const timer = globalThis.setTimeout(() => fail(new Error("year-activities-read-timeout")), 12_000);
    void readYearActivities(uid, year, () => cancelled, undefined, session).then((activities) => {
      if (!cancelled) setState({ session, uid, year, activities, loading: false, error: false });
    }, fail).finally(() => globalThis.clearTimeout(timer));
    return () => { cancelled = true; globalThis.clearTimeout(timer); };
  }, [uid, year, ready, retryGeneration, session]);

  const current = state.session === session && state.uid === uid && state.year === year;
  const error = !!uid && ((calendar.session === session && calendar.uid === uid && calendar.error) || (current && state.error));
  const loading = !!uid && !error && (!calendarReady || !current || state.loading);
  return { year, years, activities: uid && current && !loading && !error ? state.activities : [], loading, error, retry };
}
