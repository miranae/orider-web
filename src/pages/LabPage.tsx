import ParentLink from "../components/ParentLink";
/**
 * LabPage ('실험실') — 코스/세그먼트 시뮬레이터 (#287).
 *
 * 체중·장비(CdA/Crr/효율)·능력(PDC)으로 코스의 예상 소요시간·필요파워·PR 을 예측한다.
 * 물리 모델은 `@shared/sim/courseSim` 의 순수 함수에 위임 — 이 페이지는 입력 수집/표시만 담당.
 *
 * 3 모드:
 *  ① power      — 일정 파워 → 예상 시간/평속
 *  ② targetTime — 목표 시간 → 필요 평균 파워
 *  ③ pr         — PDC(CP/W') 기반 PR 예측
 *
 * 베타: 바람/드래프팅/가감속 미반영 — 정확도 미보장 (배너 고지).
 */
import { useSignInResolve } from "../hooks/useSignInResolve";
import GlossaryProvider from "../components/common/GlossaryProvider";
import InfoTip from "../components/InfoTip";
import GlossaryText from "../components/common/GlossaryText";
import "../features/courses/course-review.css";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  getDoc,
} from "firebase/firestore";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { isVisibleCourseDocData } from "../features/courses/courseVisibility";
import { useAuth } from "../contexts/AuthContext";
import { ErrorState, Resolvable } from "../components/redesign";
import { logClientError } from "../services/errorLogger";
import { executeFirestoreSessionRecovery, firestoreRecoveryLogContext, prepareFirestoreSessionRecovery } from "../utils/firestoreSessionRecovery";
import { useGear } from "../hooks/useGear";
import { usePdc } from "../hooks/usePdc";
import {
  Alert,
  Button,
  Card,
  Field,
  Input,
  Select,
  Stack,
  Stat,
  Text,
} from "../theme/components";
import {
  simulateCourse,
  requiredPowerForTime,
  predictPR,
  DEFAULT_CDA,
  DEFAULT_CRR,
  DEFAULT_ETA,
  type SimSegment,
} from "@shared/sim/courseSim";

interface CourseLite {
  id: string;
  name: string;
  distance: number;
  elevationGain: number;
  elevationProfile?: { d: number; e: number }[];
}

type SimMode = "power" | "targetTime" | "pr";

/**
 * 코스 고도 프로파일(누적거리 d, 고도 e)을 시뮬레이션 구간(거리/경사)으로 변환.
 * 인접 샘플 간 Δ거리/Δ고도로 grade(=Δe/Δd)를 구한다.
 */
function profileToSegments(profile: { d: number; e: number }[]): SimSegment[] {
  if (!profile || profile.length < 2) return [];
  const segs: SimSegment[] = [];
  for (let i = 1; i < profile.length; i++) {
    const cur = profile[i]!;
    const prev = profile[i - 1]!;
    const dDist = cur.d - prev.d;
    if (!(dDist > 0)) continue;
    const dEle = cur.e - prev.e;
    segs.push({ distanceM: dDist, grade: dEle / dDist });
  }
  return segs;
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "--";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "h:mm:ss" 또는 "mm:ss" 문자열 → 초. 파싱 실패 시 NaN. */
function parseDuration(str: string): number {
  const parts = str.split(":").map((p) => Number(p.trim()));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return NaN;
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!;
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!;
  if (parts.length === 1) return parts[0]!;
  return NaN;
}

/** 칸을 비웠을 때 계산에 들어가는 값. */
const DEFAULT_RIDER_KG = 70;
const DEFAULT_BIKE_KG = 8;

/** PR 예측에 필요한 PDC(CP/W') 가 없다는 문구를 누르면 파워 기록을 들여오는 연결 화면으로 간다. */
const PR_MISSING_FIX = { to: "/settings/connections" };

export default function LabPage({ presetCourseId, embedded = false }: { presetCourseId?: string; embedded?: boolean } = {}) {
  const fieldPrefix = useId();
  const { t } = useTranslation("lab");
  const { t: courseT } = useTranslation("course");
  const { user, profile } = useAuth();
  const signInResolve = useSignInResolve();
  const uid = user?.uid ?? null;
  const [searchParams] = useSearchParams();
  // 코스 상세 임베드(#3235)에서도 그려진다 — 싱글턴 대신 주입된 인스턴스(#847).
  const services = useFirebaseServices();
  const { firestore } = services;

  // ── 코스 목록 (내 코스) + URL courseId 직접 로드 ──────────────────────
  const [myCourses, setCourses] = useState<CourseLite[]>([]);
  // URL 로 직접 읽은 코스는 내 코스 목록과 따로 둔다 — 목록이 교체돼도 다시 읽지 않는다(#2710).
  const [urlCourse, setUrlCourse] = useState<{ uid: string | null; firestore: typeof firestore; course: CourseLite } | null>(null);
  const [selectedId, setSelectedId] = useState<string>("");
  const [failedCourseId, setFailedCourseId] = useState<string | null>(null);
  const [courseRetry, setCourseRetry] = useState(0);
  const [missingCourseId, setMissingCourseId] = useState<string | null>(null);
  const appliedUrlCourseIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!uid || embedded) {
      setCourses(current => current.length ? [] : current);
      return;
    }
    const q = query(
      collection(firestore, "courses"),
      where("creatorId", "==", uid),
      where("deletedAt", "==", null),
    );
    const unsub = onSnapshot(q, (snap) => {
      setCourses(
        snap.docs
          .map((d) => ({ id: d.id, data: d.data() }))
          .filter((item) => isVisibleCourseDocData(item.data))
          .map((item) => ({
            id: item.id,
            name: item.data.name ?? "",
            distance: item.data.distance ?? 0,
            elevationGain: item.data.elevationGain ?? 0,
            elevationProfile: item.data.elevationProfile,
          })),
      );
    });
    return () => unsub();
  }, [firestore, uid, embedded]);

  // URL ?courseId= 우선 — 내 코스 아니어도 직접 로드해 옵션에 추가.
  const urlCourseId = presetCourseId ?? searchParams.get("courseId");
  const directCourse = urlCourse && urlCourse.uid === uid && urlCourse.firestore === firestore && urlCourse.course.id === urlCourseId
    ? urlCourse.course : null;
  const isMyCourse = myCourses.some((c) => c.id === urlCourseId);
  const courses = useMemo(
    () => directCourse && !isMyCourse ? [directCourse, ...myCourses] : myCourses,
    [directCourse, isMyCourse, myCourses],
  );
  const hasDirectCourse = directCourse !== null;
  useEffect(() => {
    if (!urlCourseId) return;
    if (isMyCourse) {
      // 내 코스 목록이 정본이다. 목록에서 빠지면(삭제 등) 다시 읽어 확인한다.
      setUrlCourse(null);
      if (appliedUrlCourseIdRef.current === urlCourseId) return;
      appliedUrlCourseIdRef.current = urlCourseId;
      setSelectedId(urlCourseId);
      return;
    }
    if (hasDirectCourse) return;
    let cancelled = false;
    const viewer = services.auth.currentUser;
    const isCurrent = () => !cancelled && services.auth.currentUser === viewer;
    getDoc(doc(firestore, "courses", urlCourseId)).then((snap) => {
      if (!isCurrent()) return;
      const data = snap.data();
      if (!data || !isVisibleCourseDocData(data)) {
        setMissingCourseId(urlCourseId);
        return;
      }
      setFailedCourseId(null);
      if (appliedUrlCourseIdRef.current !== urlCourseId) {
        appliedUrlCourseIdRef.current = urlCourseId;
        setSelectedId(urlCourseId);
      }
      setUrlCourse({ uid, firestore, course: {
        id: urlCourseId,
        name: data.name ?? "",
        distance: data.distance ?? 0,
        elevationGain: data.elevationGain ?? 0,
        elevationProfile: data.elevationProfile,
      } });
    }).catch(error => {
      const current = isCurrent();
      const recovery = prepareFirestoreSessionRecovery(error);
      logClientError("LabPage.loadCourse", error, { courseId: urlCourseId, ...firestoreRecoveryLogContext(recovery) }, services, viewer, current ? "" : "superseded");
      executeFirestoreSessionRecovery(recovery);
      if (current) setFailedCourseId(urlCourseId);
    });
    return () => {
      cancelled = true;
    };
  }, [firestore, services, urlCourseId, isMyCourse, hasDirectCourse, courseRetry, uid]);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selectedId) ?? null,
    [courses, selectedId],
  );

  const segments = useMemo(
    () => profileToSegments(selectedCourse?.elevationProfile ?? []),
    [selectedCourse],
  );

  // ── 장비 (기본 바이크에서 cda/crr/eta 자동) ────────────────────────────
  const { items: gearItems } = useGear(uid);
  const defaultBike = useMemo(
    () =>
      gearItems.find((g) => g.type === "bike" && g.isDefault) ??
      gearItems.find((g) => g.type === "bike") ??
      null,
    [gearItems],
  );

  // ── 능력 (PDC) ─────────────────────────────────────────────────────────
  const pdcState = usePdc(uid);
  const cp = pdcState.pdc?.cp?.value ?? pdcState.pdc?.pdcModel?.cpEst ?? 0;
  const wPrime =
    pdcState.pdc?.cp?.wPrime ?? pdcState.pdc?.pdcModel?.frc ?? 0;

  // ── 파라미터 (장비/프로필 기본 + 수동 오버라이드) ─────────────────────
  const [riderKg, setRiderKg] = useState<string>("");
  const [cda, setCda] = useState<string>("");
  const [crr, setCrr] = useState<string>("");
  const [eta, setEta] = useState<string>("");
  const [powerW, setPowerW] = useState<string>("220");
  const [targetTime, setTargetTime] = useState<string>("");
  const [mode, setMode] = useState<SimMode>("power");

  // 프로필 체중 기본값 주입 (사용자가 비웠다면).
  useEffect(() => {
    if (profile?.weightKg && riderKg === "") {
      setRiderKg(String(profile.weightKg));
    }
  }, [profile?.weightKg, riderKg]);

  // 기본 바이크에서 cda/crr/eta 기본값 주입.
  useEffect(() => {
    if (!defaultBike) return;
    if (cda === "" && defaultBike.cda != null) setCda(String(defaultBike.cda));
    if (crr === "" && defaultBike.crr != null) setCrr(String(defaultBike.crr));
    if (eta === "" && defaultBike.drivetrainEfficiency != null)
      setEta(String(defaultBike.drivetrainEfficiency));
  }, [defaultBike, cda, crr, eta]);

  // 수치 파싱 (빈 값/오타는 기본값).
  const riderFallback = profile?.weightKg || DEFAULT_RIDER_KG;
  const riderMass = Number(riderKg) || riderFallback;
  const bikeMass = defaultBike?.weightKg ?? DEFAULT_BIKE_KG;
  const massKg = riderMass + bikeMass;
  const cdaNum = Number(cda) || DEFAULT_CDA;
  const crrNum = Number(crr) || DEFAULT_CRR;
  const etaNum = Number(eta) || DEFAULT_ETA;
  const physParams = { massKg, cda: cdaNum, crr: crrNum, eta: etaNum };

  // ── 결과 계산 ──────────────────────────────────────────────────────────
  const result = useMemo(() => {
    if (segments.length === 0) return null;

    if (mode === "power") {
      const p = Number(powerW);
      if (!(p > 0)) return null;
      const sim = simulateCourse(segments, { ...physParams, powerW: p });
      return {
        kind: "power" as const,
        totalSec: sim.totalSec,
        avgSpeedKmh: sim.avgSpeedKmh,
        powerW: p,
      };
    }

    if (mode === "targetTime") {
      const tSec = parseDuration(targetTime);
      if (!Number.isFinite(tSec) || tSec <= 0) return null;
      const reqP = requiredPowerForTime(segments, tSec, physParams);
      const sim = simulateCourse(segments, { ...physParams, powerW: reqP });
      return {
        kind: "targetTime" as const,
        totalSec: sim.totalSec,
        avgSpeedKmh: sim.avgSpeedKmh,
        powerW: reqP,
        targetSec: tSec,
      };
    }

    // pr
    if (!(cp > 0)) return { kind: "pr-missing" as const };
    const pr = predictPR(segments, cp, wPrime, physParams);
    return {
      kind: "pr" as const,
      totalSec: pr.totalSec,
      avgSpeedKmh: pr.avgSpeedKmh,
      powerW: pr.sustainablePowerW,
    };
  }, [segments, mode, powerW, targetTime, cp, wPrime, physParams]);

  // 프로필·기본 장비 값이 있는 칸은 비워도 그 값이 다시 채워지므로 기본값 안내를 두지 않는다.
  const fieldHint = (id: string, text: string, fallback: number | null) => (
    <span id={id}>
      {text}
      {fallback != null && <span className="block">{t("params.blankUsesDefault", { value: fallback })}</span>}
    </span>
  );

  const urlCourseFailed = !!urlCourseId && failedCourseId === urlCourseId;
  const urlCourseMissing = !!urlCourseId && missingCourseId === urlCourseId;
  const urlCourseLoading = !!urlCourseId && !urlCourseFailed && !urlCourseMissing
    && !courses.some((course) => course.id === urlCourseId);
  // 결과가 아직 없을 때, 그 자리에 이유와 다음 행동을 둔다. 읽기 실패는 위의 ErrorState 가 알린다.
  const pendingResult = !selectedCourse
    ? urlCourseLoading
      ? t("result.loadingCourse")
      : urlCourseMissing
        ? t("result.courseUnavailable")
        : urlCourseFailed && embedded ? null : t("result.pickCourse")
    : segments.length === 0
      ? `${t("course.noProfile")}${embedded ? "" : ` ${t("result.pickAnother")}`}`
      : result ? null : t("result.needInput");

  if (!uid) {
    return (
      <div style={{ maxWidth: 720, margin: "0 auto", padding: "var(--space-4)" }}>
        <Alert variant="info" title={t("loginRequired.title")}>
          <Resolvable resolve={signInResolve}>{t("loginRequired.body")}</Resolvable>
        </Alert>
      </div>
    );
  }

  return (
<GlossaryProvider scopeKey={`course-calculator:${selectedId}:${mode}`}>
    <div className={embedded ? "course-prepare-embedded" : undefined} data-testid={embedded ? "course-prepare-calculator" : undefined} style={{ maxWidth: embedded ? "100%" : 760, margin: "0 auto", padding: embedded ? 0 : "var(--space-4)" }}>
      <Stack gap="var(--space-4)">
        {!embedded && <ParentLink to="/explore/courses" label={t("common:nav.courses")} />}
        {!embedded && <div>
          <Text as="h1" variant="title">
            {t("title")}
          </Text>
          <Text as="p" tone="secondary">
            {t("subtitle")}
          </Text>
        </div>}

        <div className={embedded ? "course-simulation-notice" : undefined}><Alert variant="warning" title={t("beta.title")}>
          {t("beta.body")}
        </Alert></div>
        {failedCourseId && failedCourseId === urlCourseId && !courses.some(course => course.id === urlCourseId) && (
          <ErrorState compact title={courseT("error.loadFailed")} onRetry={() => {
            setFailedCourseId(null);
            setCourseRetry(attempt => attempt + 1);
          }} />
        )}

        {/* 코스 선택 */}
        {!embedded && <Card title={t("course.title")}>
          <Field label={t("course.select")}>
            <Select
              disabled={embedded}
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
            >
              <option value="">{t("course.placeholder")}</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name || c.id}
                </option>
              ))}
            </Select>
          </Field>
          {courses.length === 0 && (
            <div className="flex flex-wrap" style={{ gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
              <Link to="/course/create" style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--r-md)", background: "var(--lime)", color: "var(--primary-fg)", fontSize: "var(--fs-sm)", fontWeight: 600 }}>
                {t("course.createLink")}
              </Link>
              <Link to="/explore/courses" style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--r-md)", border: "1px solid var(--line-soft)", color: "var(--ink-1)", fontSize: "var(--fs-sm)", fontWeight: 600 }}>
                {t("course.exploreLink")}
              </Link>
            </div>
          )}
          {selectedCourse && (
            <div
              style={{
                display: "flex",
                gap: "var(--space-4)",
                marginTop: "var(--space-2)",
              }}
            >
              <Stat
                label={t("course.distance")}
                value={(selectedCourse.distance / 1000).toFixed(1)}
                unit="km"
              />
              <Stat
                label={t("course.elevation")}
                value={Math.round(selectedCourse.elevationGain)}
                unit="m"
              />
              <Stat label={t("course.segments")} value={segments.length} />
            </div>
          )}
        </Card>}

        {/* 파라미터 */}
        <details className={embedded ? "course-simulation-parameters" : undefined} open={embedded ? undefined : true}>
          <summary hidden={!embedded}>{courseT("prepare.parameters")}</summary>
        <Card title={embedded ? undefined : t("params.title")}>
          <Stack gap="var(--space-3)">
            <div className={embedded ? "course-simulation-grid" : undefined}
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "var(--space-3)",
              }}
            >
              <Field htmlFor={`${fieldPrefix}-rider`} label={t("params.riderKg")} hint={fieldHint(`${fieldPrefix}-rider-hint`, t("params.riderKgHint"), profile?.weightKg ? null : DEFAULT_RIDER_KG)}>
                <Input id={`${fieldPrefix}-rider`} aria-describedby={`${fieldPrefix}-rider-hint`}
                  type="number"
                  mono
                  value={riderKg}
                  onChange={(e) => setRiderKg(e.target.value)}
                  placeholder={String(riderFallback)}
                />
              </Field>
              <Field htmlFor={`${fieldPrefix}-bike`}
                label={t("params.bikeKg")}
                hint={<span id={`${fieldPrefix}-bike-hint`}>{defaultBike
                    ? t("params.bikeKgFrom", { name: defaultBike.name })
                    : t("params.bikeKgDefault")}</span>}
              >
                <Input id={`${fieldPrefix}-bike`} aria-describedby={`${fieldPrefix}-bike-hint`} type="number" mono value={String(bikeMass)} disabled />
              </Field>
              <Field htmlFor={`${fieldPrefix}-cda`} label={embedded ? <InfoTip title={courseT("prepare.cdaTitle")} content={t("params.cdaHint")}>{t("params.cda")}</InfoTip> : t("params.cda")} hint={fieldHint(`${fieldPrefix}-cda-hint`, t("params.cdaHint"), defaultBike?.cda != null ? null : DEFAULT_CDA)}>
                <Input id={`${fieldPrefix}-cda`} aria-label={t("params.cda")} aria-describedby={`${fieldPrefix}-cda-hint`}
                  type="number"
                  step="0.01"
                  mono
                  value={cda}
                  onChange={(e) => setCda(e.target.value)}
                  placeholder={String(DEFAULT_CDA)}
                />
              </Field>
              <Field htmlFor={`${fieldPrefix}-crr`} label={embedded ? <InfoTip title={courseT("prepare.crrTitle")} content={t("params.crrHint")}>{t("params.crr")}</InfoTip> : t("params.crr")} hint={fieldHint(`${fieldPrefix}-crr-hint`, t("params.crrHint"), defaultBike?.crr != null ? null : DEFAULT_CRR)}>
                <Input id={`${fieldPrefix}-crr`} aria-label={t("params.crr")} aria-describedby={`${fieldPrefix}-crr-hint`}
                  type="number"
                  step="0.001"
                  mono
                  value={crr}
                  onChange={(e) => setCrr(e.target.value)}
                  placeholder={String(DEFAULT_CRR)}
                />
              </Field>
              <Field htmlFor={`${fieldPrefix}-eta`} label={embedded ? <InfoTip title={courseT("prepare.etaTitle")} content={t("params.etaHint")}>{t("params.eta")}</InfoTip> : t("params.eta")} hint={fieldHint(`${fieldPrefix}-eta-hint`, t("params.etaHint"), defaultBike?.drivetrainEfficiency != null ? null : DEFAULT_ETA)}>
                <Input id={`${fieldPrefix}-eta`} aria-label={t("params.eta")} aria-describedby={`${fieldPrefix}-eta-hint`}
                  type="number"
                  step="0.01"
                  mono
                  value={eta}
                  onChange={(e) => setEta(e.target.value)}
                  placeholder={String(DEFAULT_ETA)}
                />
              </Field>
            </div>
          </Stack>
        </Card></details>

        {/* 모드 + 입력 */}
        <Card className={embedded ? "course-simulation-mode" : undefined} title={embedded ? courseT("prepare.prediction") : t("mode.title")}>
          <Stack gap="var(--space-3)">
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              {(["power", "targetTime", "pr"] as SimMode[]).map((m) => (
                <Button
                  key={m}
                  variant={mode === m ? "primary" : "secondary"}
                  size="sm"
                  onClick={() => setMode(m)}
                >
                  {embedded && m === "pr" ? courseT("prepare.bestEffort") : t(`mode.${m}`)}
                </Button>
              ))}
            </div>

            {mode === "power" && (
              <Field htmlFor={`${fieldPrefix}-power`} label={t("mode.powerInput")} hint={<span id={`${fieldPrefix}-power-hint`}>{t("mode.powerHint")}</span>}>
                <Input id={`${fieldPrefix}-power`} aria-describedby={`${fieldPrefix}-power-hint`}
                  type="number"
                  mono
                  value={powerW}
                  onChange={(e) => setPowerW(e.target.value)}
                  placeholder={t("mode.powerExample")}
                />
              </Field>
            )}

            {mode === "targetTime" && (
              <Field htmlFor={`${fieldPrefix}-target-time`}
                label={t("mode.targetTimeInput")}
                hint={<span id={`${fieldPrefix}-target-time-hint`}>{t("mode.targetTimeHint")}</span>}
              >
                <Input id={`${fieldPrefix}-target-time`} aria-describedby={`${fieldPrefix}-target-time-hint`}
                  type="text"
                  mono
                  value={targetTime}
                  onChange={(e) => setTargetTime(e.target.value)}
                  placeholder={t("mode.targetTimeExample")}
                />
              </Field>
            )}

            {mode === "pr" && (!embedded || cp > 0) && (
              <Text as="p" tone="secondary">
                {embedded ? <GlossaryText>{cp > 0 ? t("mode.prReady", { cp: Math.round(cp), wPrime: Math.round(wPrime) }) : t("mode.prMissing")}</GlossaryText> : cp > 0 ? t("mode.prReady", { cp: Math.round(cp), wPrime: Math.round(wPrime) }) : <Resolvable resolve={PR_MISSING_FIX}>{t("mode.prMissing")}</Resolvable>}
              </Text>
            )}
          </Stack>
        </Card>

        {/* 결과 */}
        {(pendingResult || (selectedCourse && segments.length > 0 && result)) && (
          <Card className={embedded ? "course-simulation-result" : undefined} title={embedded ? courseT("prepare.result") : t("result.title")}>
            {pendingResult || !result ? <Text as="p" role="status" tone="secondary">{pendingResult}</Text> : <>
            {embedded && <Text as="p" variant="body" style={{ marginBottom: "var(--space-3)" }}>{courseT("prepare.assumptions", { rider: riderMass, bike: bikeMass })}{!defaultBike ? ` · ${courseT("prepare.defaultEquipment")}` : ""}</Text>}
            {result.kind === "pr-missing" ? (
              <Alert variant="info">{embedded ? <><GlossaryText>{t("mode.prMissing")}</GlossaryText><Link to="/coach/condition?sport=bike#thresholds" className="block mt-2 underline">{courseT("prepare.trainingSettings")}</Link></> : <Resolvable resolve={PR_MISSING_FIX}>{t("mode.prMissing")}</Resolvable>}</Alert>
            ) : (
              <div className={embedded ? "course-simulation-grid" : undefined}
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr 1fr",
                  gap: "var(--space-4)",
                }}
              >
                <Stat
                  label={embedded ? courseT("prepare.time") : t("result.time")}
                  value={fmtDuration(result.totalSec)}
                />
                <Stat
                  label={embedded ? courseT("prepare.speed") : t("result.avgSpeed")}
                  value={result.avgSpeedKmh.toFixed(1)}
                  unit="km/h"
                />
                <Stat
                  label={
                    result.kind === "targetTime"
                      ? t("result.requiredPower")
                      : embedded ? courseT("prepare.power") : t("result.power")
                  }
                  value={Math.round(result.powerW)}
                  unit="W"
                />
              </div>
            )}
            {!embedded && <Text as="p" variant="bodySmall" tone="secondary" style={{ marginTop: "var(--space-3)" }}>
              {t("result.disclaimer")}
            </Text>}
            </>}
          </Card>
        )}
      </Stack>
    </div></GlossaryProvider>
  );
}
