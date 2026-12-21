import { useState, useEffect, useCallback, useRef } from "react";
import { debugLog, logClientError } from "../services/errorLogger";
import type { Activity } from "@shared/types";
import { useFirebaseServices, type FirebaseServices } from "../contexts/FirebaseServicesContext";
import { createYearReadSession, readRecapYears, readYearActivities, type YearReadSession } from "./yearActivitiesRead";

import { classifyYearReadFailure, yearReadDocumentBand, type YearReadLocation, type YearReadObserver } from "../services/yearReadDiagnostics";

function startYearRead<T>(
  stage: "calendar" | "load", session: YearReadSession, services: FirebaseServices, retry: boolean,
  read: (cancelled: () => boolean, observe: YearReadObserver, endpointError: (endpoint: "earliest" | "latest") => void) => Promise<T>,
  onSuccess: (value: T) => void, onFailure: () => void,
) {
  const source = `useYearActivities.${stage}`;
  const started = performance.now();
  let location: YearReadLocation = "processing";
  let requests = 0;
  let completed = 0;
  let documents = 0;
  let settled = false;
  const cancelled = () => settled || session.owner !== session.auth.currentUser;
  const observe: YearReadObserver = (position, event, count = 0) => {
    if (event === "request") {
      location = position;
      requests++;
    } else {
      location = "processing";
      completed++;
      documents += count;
    }
  };
  const finish = () => {
    settled = true;
    clearTimeout(timer);
    return {
      location, requests, completed, documents: yearReadDocumentBand(documents),
      elapsedMs: Math.round(performance.now() - started),
      runtime: services.scope === "embedded" ? "embed" : "web",
      attempt: retry ? "retry" : "initial",
      authMatches: session.auth.currentUser?.uid === session.uid,
    };
  };
  const fail = (error: unknown, timedOut = false) => {
    if (cancelled()) return;
    if (error instanceof Error && error.message === "year-read-cancelled") return;
    const context = { ...finish(), ...classifyYearReadFailure(error, timedOut) };
    onFailure();
    debugLog(source, context);
    logClientError(source, new Error("year-read-failed"), context, services, undefined,
      `${context.attempt}:${context.location}:${context.outcome}:${"code" in context ? context.code : ""}`);
  };
  const timer = setTimeout(() => fail(undefined, true), 12_000);
  void read(cancelled, observe, endpoint => { if (!cancelled()) location = endpoint; }).then(value => {
    if (cancelled()) return;
    const context = finish();
    onSuccess(value);
    debugLog(source, { ...context, outcome: "success" });
  }, fail).finally(() => clearTimeout(timer));
  return () => { settled = true; clearTimeout(timer); };
}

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
  const [loadRetry, setLoadRetry] = useState<{ session: YearReadSession; year: number }>();
  const [calendarRetry, setCalendarRetry] = useState<{ session: YearReadSession }>();
  const retry = useCallback(() => {
    if (calendar.session === session && calendar.uid === uid && calendar.error) setCalendarRetry({ session });
    else setLoadRetry({ session, year });
  }, [calendar.uid, calendar.session, calendar.error, uid, session, year]);

  useEffect(() => {
    if (!uid) {
      setCalendar({ session, uid, years: [], loading: false, error: false });
      return;
    }
    setCalendar({ session, uid, years: [], loading: true, error: false });
    return startYearRead("calendar", session, services, calendarRetry?.session === session,
      (cancelled, observe, endpointError) => readRecapYears(uid, cancelled, session, endpointError, observe),
      (loaded) => setCalendar({ session, uid, years: loaded, loading: false, error: false }),
      () => setCalendar({ session, uid, years: [], loading: false, error: true }),
    );
  }, [uid, calendarRetry, session]);

  const calendarReady = calendar.session === session && calendar.uid === uid && !calendar.loading && !calendar.error;
  useEffect(() => {
    if (!uid || !calendarReady) return;
    setState({ session, uid, year, activities: [], loading: true, error: false });
    return startYearRead("load", session, services, loadRetry?.session === session && loadRetry.year === year,
      (cancelled, observe) => readYearActivities(uid, year, cancelled, undefined, session, observe),
      (activities) => setState({ session, uid, year, activities, loading: false, error: false }),
      () => setState({ session, uid, year, activities: [], loading: false, error: true }),
    );
  }, [uid, year, calendarReady, loadRetry, session]);

  const current = state.session === session && state.uid === uid && state.year === year;
  const error = !!uid && ((calendar.session === session && calendar.uid === uid && calendar.error) || (current && state.error));
  const loading = !!uid && !error && (!calendarReady || !current || state.loading);
  return { year, years, activities: uid && current && !loading && !error ? state.activities : [], loading, error, retry };
}
