import { useEffect, useId, useRef, useState } from "react";
import { logClientError } from "../../services/errorLogger";
import { FOCUS_TARGETS, focusTargetProps } from "../../services/focusTarget";
import { useTranslation } from "react-i18next";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { useAuth } from "../../contexts/AuthContext";
import { useLocale } from "../../contexts/LocaleContext";
import { useToast } from "../../contexts/ToastContext";
import { useDialog } from "../../contexts/DialogContext";
import { useBikeProfiles } from "../../hooks/useBikeProfiles";
import { firestore, functions } from "../../services/firebase";
import { syncRiderMetricsToDevices, syncRiderWeightToBikeProfiles } from "../../services/syncRiderMetrics";
import { Check } from "lucide-react";
import { Button, IconButton, Input, Select, Text, ToggleControls, ToggleButton } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { isProfileGender, isValidProfileBirthYear, type ProfileGender } from "@shared/training/activity-calories-profile";
import { SettingsCard, Field, FieldGrid } from "./_primitives";
import { Resolvable } from "../redesign/states/Resolvable";
import { formatBodyValue, parseBodyValue, type BodyUnit } from "./bodyMeasurements";

type BodyMetricsPatch = Partial<{ weightKg: number | null; birthYear: number | null; gender: ProfileGender | null }>;
const WEIGHT_RANGE_KG = { min: 25, max: 250 };

export function ProfileBodyEditor() {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const { units } = useLocale();
  const { showToast } = useToast();
  const dialog = useDialog();
  const { profiles } = useBikeProfiles(user?.uid ?? null);
  const fieldId = useId();
  const [metrics, setMetrics] = useState({ weightKg: "", birthYear: "", gender: "" });
  const { weightKg: weight, birthYear, gender } = metrics;
  const [height, setHeight] = useState("");
  const [unit, setUnit] = useState<BodyUnit>(units === "imperial" ? "imperial" : "metric");
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [invalidBirthYear, setInvalidBirthYear] = useState(false);
  const baseline = useRef({ metrics, height: "" });
  const revisions = useRef<Partial<Record<keyof BodyMetricsPatch, string | null>>>({});
  useEffect(() => { setUnit(units === "imperial" ? "imperial" : "metric"); }, [units]);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setLoaded(false); setFailed(false);
    getDoc(doc(firestore, "users", user.uid)).then(snap => {
      if (cancelled) return;
      const data = snap.data() ?? {};
      const profileGender = typeof data.gender === "string" ? data.gender.toLowerCase() : "";
      const savedMetrics = {
        weightKg: typeof data.weightKg === "number" ? String(data.weightKg) : "",
        birthYear: typeof data.birthYear === "number" ? String(data.birthYear) : "",
        gender: isProfileGender(profileGender) ? profileGender : "",
      };
      const height = typeof data.heightCm === "number" ? String(data.heightCm) : "";
      baseline.current = { metrics: savedMetrics, height };
      revisions.current = {
        weightKg: data.weightRevision ?? null,
        birthYear: data.birthYearRevision ?? null,
        gender: data.genderRevision ?? null,
      };
      setMetrics(savedMetrics); setHeight(height);
      setInvalidBirthYear(false);
      setConfirmed(Boolean(data.weightRevision) || Number(data.weightKg) !== 70);
      setLoaded(true);
    }).catch(error => { logClientError("ProfileBodyEditor.load", error, { attempt }); if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [user?.uid, attempt]);

  async function save(confirmWeight = false) {
    if (!user || !loaded || saving) return;
    const weightChanged = weight !== baseline.current.metrics.weightKg || confirmWeight;
    const birthYearChanged = birthYear !== baseline.current.metrics.birthYear;
    const genderChanged = gender !== baseline.current.metrics.gender;
    const heightChanged = height !== baseline.current.height;
    if (!weightChanged && !birthYearChanged && !genderChanged && !heightChanged) return;
    const weightKg = Number(weight);
    if (weightChanged && weight !== "" && (!Number.isFinite(weightKg) || weightKg < WEIGHT_RANGE_KG.min || weightKg > WEIGHT_RANGE_KG.max)) {
      showToast(t("personal.weightRange", WEIGHT_RANGE_KG)); return;
    }
    if (heightChanged && height !== "" && (!Number.isFinite(Number(height)) || Number(height) < 100 || Number(height) > 250)) {
      showToast(t("personal.heightRange")); return;
    }
    const utcYear = new Date().getUTCFullYear();
    if (birthYearChanged && birthYear !== "" && (!/^\d+$/.test(birthYear) || !isValidProfileBirthYear(Number(birthYear), utcYear))) {
      setInvalidBirthYear(true);
      showToast(t("profile.birthYearRange", { min: utcYear - 120, max: utcYear - 1 }), "error");
      return;
    }
    const patch: BodyMetricsPatch = {};
    if (weightChanged) patch.weightKg = weight === "" ? null : weightKg;
    if (birthYearChanged) patch.birthYear = birthYear === "" ? null : Number(birthYear);
    if (genderChanged) patch.gender = isProfileGender(gender) ? gender : null;
    const changedFields = Object.keys(patch) as (keyof BodyMetricsPatch)[];
    setSaving(true);
    const errors: string[] = [];
    try {
      if (changedFields.length) {
        const result = await httpsCallable<{
          mutationId: string;
          patch: BodyMetricsPatch;
          expectedRevisions: typeof revisions.current;
        }, { revision: string }>(functions, "updateProfileMetrics")({
          mutationId: crypto.randomUUID(), patch,
          expectedRevisions: Object.fromEntries(changedFields.map(field => [field, revisions.current[field] ?? null])),
        });
        baseline.current.metrics = metrics;
        for (const field of changedFields) revisions.current[field] = result.data.revision;
      }
      if (weightChanged) {
        setConfirmed(true);
        if (weight !== "") {
          try {
            const result = await syncRiderMetricsToDevices(user.uid, { weightKg });
            if (result.failures.length) errors.push(t("training.syncDeviceFail", { count: result.failures.length, names: result.failures.map(f => f.deviceName || f.deviceId).join(", ") }));
          } catch (e) { errors.push(String(e)); }
          if (profiles.length && (profiles.length === 1 || await dialog.confirm(t("training.syncBikeConfirm", { count: profiles.length })))) {
            try { await syncRiderWeightToBikeProfiles(user.uid, weightKg); }
            catch (e) { errors.push(t("training.syncBikeError", { message: String(e) })); }
          }
        }
      }
      if (heightChanged) {
        await updateDoc(doc(firestore, "users", user.uid), { heightCm: height === "" ? null : Number(height) });
        baseline.current.height = height;
      }
      // 동기화 일부 실패는 알림 문구를 누르면 기기 설정 화면(기기·자전거 프로필)으로 간다.
      if (errors.length) showToast(t("training.syncPartialFail", { errors: errors.join(" / ") }), "error", { resolve: { to: "/settings/device" } });
      else showToast(t("personal.saved"));
    } catch (e) {
      if (typeof e === "object" && e !== null && "code" in e && e.code === "functions/aborted") {
        showToast(t("profile.bodyInfoConflict"), "error");
      } else {
        showToast(`${t("training.saveFailed")}: ${String(e)}`);
      }
    } finally { setSaving(false); }
  }

  if (!user) return null;
  const showCalorieDefaults = loaded && (!birthYear || !gender);
  const defaultsHintId = `${fieldId}-calorie-defaults`;
  return <section id="body-info" aria-label={t("profile.bodyInfo")}>
    <SettingsCard title={t("profile.bodyInfo")}>
      {failed && <div role="alert"><Resolvable resolve={{ onClick: () => setAttempt(value => value + 1) }}>{t("profile.bodyInfoLoadFailed")}</Resolvable></div>}
      <fieldset disabled={!loaded || saving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <ToggleControls variant="axis" aria-label={t("training.bodyUnit.metric")} >
          {(["metric", "imperial"] as const).map(value => <ToggleButton key={value} selected={unit === value} onClick={() => setUnit(value)}>{t(`training.bodyUnit.${value}`)}</ToggleButton>)}
        </ToggleControls>
        <FieldGrid cols={2}>
          <Field label={t(unit === "metric" ? "training.fieldHeight" : "training.fieldHeightIn")} hint={unit === "metric" ? t("training.fieldHeightHint") : t("training.fieldHeightInHint")}>
            <Input id={`${fieldId}-height`} {...focusTargetProps(FOCUS_TARGETS.height)} aria-label={t(unit === "metric" ? "training.fieldHeight" : "training.fieldHeightIn")} value={formatBodyValue(height, unit, "height")} onChange={e => setHeight(parseBodyValue(e.target.value, unit, "height"))} />
          </Field>
          <Field label={t(unit === "metric" ? "training.fieldWeight" : "training.fieldWeightLb")} hint={unit === "metric" ? t("training.fieldWeightHint") : t("training.fieldWeightLbHint")}>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
              <Input id={`${fieldId}-weight`} style={{ minWidth: 0 }} {...focusTargetProps(FOCUS_TARGETS.weight)} aria-label={t(unit === "metric" ? "training.fieldWeight" : "training.fieldWeightLb")} value={formatBodyValue(weight, unit, "weight")} onChange={e => setMetrics({ ...metrics, weightKg: parseBodyValue(e.target.value, unit, "weight") })} />
              {!confirmed && Number(weight) === 70 && <IconButton variant="ghost" icon={<Check size={ICON_SIZE.xs} />} onClick={() => void save(true)} aria-label={t("training.confirmWeight")} title={t("training.confirmWeight")} />}
            </div>
          </Field>
          <Field label={t("profile.birthYear")}>
            <Input inputMode="numeric" value={birthYear} invalid={invalidBirthYear}
              aria-describedby={showCalorieDefaults ? defaultsHintId : undefined}
              onChange={e => {
                setMetrics({ ...metrics, birthYear: e.target.value });
                setInvalidBirthYear(false);
              }} />
          </Field>
          <Field label={t("profile.gender")}>
            <Select value={gender} aria-describedby={showCalorieDefaults ? defaultsHintId : undefined}
              onChange={e => setMetrics({ ...metrics, gender: e.target.value })}>
              <option value="">{t("profile.genderUnset")}</option>
              <option value="male">{t("profile.genderMale")}</option>
              <option value="female">{t("profile.genderFemale")}</option>
            </Select>
          </Field>
        </FieldGrid>
        {showCalorieDefaults && (
          <Text as="p" id={defaultsHintId} variant="caption" tone="secondary">{t("profile.calorieDefaults")}</Text>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
          <Button variant="secondary" onClick={() => {
            setMetrics(baseline.current.metrics);
            setHeight(baseline.current.height);
            setInvalidBirthYear(false);
          }}>{t("training.btnReset")}</Button>
          <Button loading={saving} onClick={() => void save()}>{t(saving ? "training.btnSaving" : "training.btnSave")}</Button>
        </div>
      </fieldset>
    </SettingsCard>
  </section>;
}
