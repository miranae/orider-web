import GlossaryText from "../common/GlossaryText";
import { useEffect, useState } from "react";
import "./device-gear.css";
import { LayoutEditorCard } from "./LayoutEditorCard";
import { useBikeProfileLayout } from "../../hooks/useBikeProfileLayout";
import { DEFAULT_DATA_PAGE_CONFIG } from "@shared/types/deviceSettings";
import { useSearchParams } from "react-router-dom";
import type { DataPageConfig } from "@shared/types/deviceSettings";
import { useTranslation } from "react-i18next";
import { Bike as BikeIcon, Check, Pencil, Star, Trash2, X } from "lucide-react";

import { useAuth } from "../../contexts/AuthContext";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { useToast } from "../../contexts/ToastContext";
import { useDialog } from "../../contexts/DialogContext";
import { useActiveBikeProfile } from "../../hooks/useActiveBikeProfile";
import type {
  BikeProfile,
  ConnectedSensor,
  VirtualPowerConfig,
} from "../../types/bikeProfile";

import {
  SettingsCard,
  Field,
  FieldGrid,
  Toggle,
  fieldInputStyle,
  monoInputStyle,
} from "./_primitives";
import { BackfillStatusCard } from "./BackfillStatusCard";
import { BikeMileage } from "./BikeMileage";
import { GearShoeStatus } from "./GearShoeStatus";
import { GearKitSection } from "./GearKitSection";
import { LocalizedLink } from "../LocalizedLink";
import { Resolvable } from "../redesign/states/Resolvable";
import { useSignInResolve } from "../../hooks/useSignInResolve";
import { bodyInfoHref } from "../../services/focusTarget";
import { Button, DropdownSelect, IconButton, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { FOCUS_TARGETS, focusTargetProps } from "../../services/focusTarget";

const CDA_PRESETS = [
  { label: "equipment.presetHoods", value: 0.32 },
  { label: "equipment.presetDrops", value: 0.28 },
  { label: "equipment.presetAero", value: 0.25 },
  { label: "equipment.presetTt", value: 0.22 },
];
const CRR_PRESETS = [
  { label: "equipment.presetRoad", value: 0.004 },
  { label: "equipment.presetGravel", value: 0.006 },
  { label: "equipment.presetMtb", value: 0.012 },
];

const SENSOR_TYPE_KEY: Record<string, string> = {
  SPEED: "equipment.sensorSpeed",
  CADENCE: "equipment.sensorCadence",
  HRM: "equipment.sensorHrm",
  POWER: "equipment.sensorPower",
  DI2: "equipment.sensorDi2",
  AXS: "equipment.sensorAxs",
  RADAR: "equipment.sensorRadar",
  ACTION_CAM: "equipment.sensorActionCam",
};

function formatDate(ms: number, locale: string): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleDateString(locale);
}

interface SensorRowProps {
  sensor: ConnectedSensor;
  onRemove: () => Promise<void>;
}

function SensorRow({ sensor, onRemove }: SensorRowProps) {
  const { t } = useTranslation("settings");
  const { showToast } = useToast();
  const dialog = useDialog();
  const [busy, setBusy] = useState(false);
  const typeKey = SENSOR_TYPE_KEY[sensor.type];
  const typeLabel = typeKey ? t(typeKey) : sensor.type;
  const label = sensor.cameraType
    ? `${typeLabel} (${sensor.cameraType})`
    : typeLabel;

  async function handleRemove() {
    const sensorName = sensor.deviceName ?? sensor.deviceAddress;
    if (!(await dialog.confirm(t("equipment.sensorRemoveConfirm", { name: sensorName }), { destructive: true }))) return;
    setBusy(true);
    try {
      await onRemove();
    } catch (e) {
      showToast(t("equipment.sensorRemoveFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "90px 1fr auto auto",
        gap: "var(--space-2)",
        alignItems: "center",
        padding: "8px 0",
        borderTop: "1px solid var(--line-soft)",
      }}
    >
      <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-2)" }}><GlossaryText>{label}</GlossaryText></span>
      <span
        style={{
          fontSize: "var(--fs-sm)",
          color: "var(--ink-1)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {sensor.deviceName || t("equipment.sensorNoName")}
      </span>
      <span
        style={{
          fontSize: "var(--fs-xs)",
          color: "var(--ink-3)",
          fontFamily: "var(--font-mono)",
        }}
      >
        {sensor.deviceAddress}
      </span>
      <Button variant="ghost" size="md"
        onClick={handleRemove}
        disabled={busy}
        aria-label={t("equipment.sensorAriaRemove")}
        style={{ color: "var(--rose)" }}
      >
        <Trash2 size={ICON_SIZE.xs} />
      </Button>
    </div>
  );
}

interface ProfileCardProps {
  deviceControls: boolean;
  profile: BikeProfile;
  isActive: boolean;
  canDelete: boolean;
  /** 웹에서 보고 있는 자전거를 바꾼다 — 이 브라우저에만 남는다(#1950). */
  onSetActive: () => void;
  onRename: (name: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onUpdateWheel: (mm: number) => Promise<void>;
  onRemoveSensor: (deviceAddress: string) => Promise<void>;
  /** 이 자전거의 데이터 페이지 편집기를 연다 (#1950). */
  onOpenDataPages: () => void;
}

function ProfileCard({
  profile,
  deviceControls,
  isActive,
  canDelete,
  onSetActive,
  onRename,
  onDelete,
  onUpdateWheel,
  onRemoveSensor,
  onOpenDataPages,
}: ProfileCardProps) {
  const { t, i18n } = useTranslation("settings");
  const { showToast } = useToast();
  const dialog = useDialog();
  // 앱 임베드에는 웹 기기 설정이 없다 — 앱이 자체 센서·기기 설정을 가진다(#2066).
  const inApp = useFirebaseServices().scope === "embedded";
  const [editing, setEditing] = useState(false);
  const [nameInput, setNameInput] = useState(profile.name);
  const [wheelInput, setWheelInput] = useState(String(profile.wheelCircumferenceMm));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNameInput(profile.name);
    setWheelInput(String(profile.wheelCircumferenceMm));
  }, [profile.name, profile.wheelCircumferenceMm]);

  async function handleSaveName() {
    const trimmed = nameInput.trim();
    if (!trimmed || trimmed === profile.name) {
      setEditing(false);
      setNameInput(profile.name);
      return;
    }
    setBusy(true);
    try {
      await onRename(trimmed);
      setEditing(false);
    } catch (e) {
      showToast(t("equipment.bikeRenameFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveWheel() {
    const mm = Number(wheelInput);
    if (!Number.isFinite(mm) || mm < 1000 || mm > 3000) {
      showToast(t("equipment.bikeWheelRange"));
      setWheelInput(String(profile.wheelCircumferenceMm));
      return;
    }
    if (mm === profile.wheelCircumferenceMm) return;
    setBusy(true);
    try {
      await onUpdateWheel(mm);
    } catch (e) {
      showToast(t("equipment.bikeWheelSaveFailed", { message: e instanceof Error ? e.message : String(e) }));
      setWheelInput(String(profile.wheelCircumferenceMm));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!(await dialog.confirm(t("equipment.bikeDeleteConfirm", { name: profile.name }), { destructive: true }))) return;
    setBusy(true);
    try {
      await onDelete();
    } catch (e) {
      showToast(t("equipment.bikeDeleteFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetActive() {
    setBusy(true);
    try {
      onSetActive();
      showToast(t("equipment.bikeActivateSucceeded", { name: profile.name }));
    } catch (e) {
      showToast(t("equipment.bikeActivateFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid={deviceControls ? "S6-3-0" : "P4-1-1"}
      style={{
        padding: "14px 16px",
        borderRadius: "var(--r-lg)",
        border: `1px solid ${isActive ? "var(--lime)" : "var(--line-soft)"}`,
        background: isActive
          ? "color-mix(in oklch, var(--lime) 6%, var(--bg-1))"
          : "var(--bg-1)",
      }}
    >
      <div className="settings-bike-header"
        style={{
          display: "grid",
          gap: "var(--space-3)",
          alignItems: "center",
        }}
      >
        <div className="settings-bike-icon"
          style={{
            width: 44,
            height: 44,
            borderRadius: "var(--r-lg)",
            background: "var(--bg-2)",
            display: "grid",
            placeItems: "center",
            color: "var(--ink-1)",
          }}
        >
          <BikeIcon size={ICON_SIZE.lg} />
        </div>
        <div className="settings-bike-title" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)", minWidth: 0 }}>
            {editing ? (
              <>
                <input
                  autoFocus
                  aria-label={t("equipment.bikeRename")}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSaveName();
                    if (e.key === "Escape") {
                      setEditing(false);
                      setNameInput(profile.name);
                    }
                  }}
                  disabled={busy}
                  style={{ ...fieldInputStyle, width: "100%", minWidth: 0, padding: "var(--space-1) var(--space-2)" }}
                />
                <Button variant="ghost"
                  onClick={handleSaveName}
                  disabled={busy}
                  aria-label={t("equipment.bikeSave")}
                >
                  <Check size={ICON_SIZE.sm} />
                </Button>
                <Button variant="ghost"
                  onClick={() => {
                    setEditing(false);
                    setNameInput(profile.name);
                  }}
                  disabled={busy}
                  aria-label={t("equipment.bikeCancel")}
                >
                  <X size={ICON_SIZE.sm} />
                </Button>
              </>
            ) : (
              <>
                <span style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", overflowWrap: "anywhere" }}>
                  {profile.name}
                </span>
                {isActive && (
                  <span
                    style={{
                      fontSize: "var(--fs-xs)",
                      padding: "1px 6px",
                      borderRadius: "9999px",
                      background: "var(--lime)",
                      color: "var(--primary-fg)",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                    }}
                  >
                    {t("equipment.bikeActive")}
                  </span>
                )}
              </>
            )}
          </div>
        <div className="settings-bike-meta">
          {!deviceControls && <BikeMileage profileId={profile.id} />}
          <div
            style={{
              fontSize: "var(--fs-xs)",
              color: "var(--ink-3)",
              display: "flex",
              gap: "var(--space-2)",
              fontFamily: "var(--font-mono)",
              flexWrap: "wrap",
            }}
          >
            <span>{t("equipment.bikeWheelCircumference")} {profile.wheelCircumferenceMm}mm</span>
            <span>{t("equipment.bikeSensors")} {profile.sensors.length}</span>
            <span><GlossaryText>{t("equipment.virtualPowerState", { state: t(profile.virtualPower.enabled ? "device.readEnabled" : "device.readDisabled") })}</GlossaryText></span>
            <span>{formatDate(profile.createdAt, i18n.language)}</span>
          </div>
        </div>
        {!editing && (
          <div className="settings-bike-actions" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-1)" }}>
            {deviceControls && !isActive && (
              <IconButton
                variant="ghost"
                icon={<Star size={ICON_SIZE.xs} />}
                onClick={handleSetActive}
                disabled={busy}
                aria-pressed={false}
                aria-label={t("equipment.bikeSetActive")}
                title={t("equipment.bikeSetActive")}
              />
            )}
            {deviceControls && <Button
              variant="secondary"
              size="md"
              onClick={onOpenDataPages}
              disabled={busy}
              data-testid={`bike-data-pages-${profile.id}`}
            >
              {t("equipment.bikeDataPages")}
            </Button>}
            {!deviceControls && !inApp && <LocalizedLink className="inline-flex items-center" to={`/settings/device?profileId=${encodeURIComponent(profile.id)}`}><Text variant="label">{t("nav.deviceLabel")}</Text></LocalizedLink>}
            {!deviceControls && <Button variant="ghost"
              onClick={() => {
                setEditing(true);
                setNameInput(profile.name);
              }}
              disabled={busy}
              aria-label={t("equipment.bikeRename")}
            >
              <Pencil size={ICON_SIZE.xs} />
            </Button>}
            {!deviceControls && canDelete && (
              <Button variant="ghost"
                onClick={handleDelete}
                disabled={busy}
                aria-label={t("equipment.bikeDelete")}
                style={{ color: "var(--rose)" }}
              >
                <Trash2 size={ICON_SIZE.xs} />
              </Button>
            )}
          </div>
        )}
      </div>

      {/* 기기 동작 값은 설정 > 기기에서만 편집한다. */}
      {deviceControls && <div
        style={{
          marginTop: 'var(--space-3)',
          paddingTop: 'var(--space-2)',
          borderTop: "1px solid var(--line-soft)",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            gap: "var(--space-2)",
            alignItems: "center",
            padding: "6px 0",
          }}
        >
          <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-2)" }}>{t("equipment.bikeWheelCircumference")}</span>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-1-5)" }}>
            <input
              type="number"
              aria-label={t("equipment.bikeWheelCircumference")}
              value={wheelInput}
              min={1000}
              max={3000}
              onChange={(e) => setWheelInput(e.target.value)}
              onBlur={handleSaveWheel}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              disabled={busy}
              style={{ ...monoInputStyle, width: 100 }}
            />
            <Text variant="unit">mm</Text>
            <span style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)" }}>
              700×23c=2096 · 25c=2105 · 28c=2136 · 32c=2155
            </span>
          </div>
        </div>

        <div style={{ marginTop: 'var(--space-1)' }}>
          <div
            style={{
              fontSize: "var(--fs-xs)",
              color: "var(--ink-3)",
              padding: "6px 0",
            }}
          >
            {t("equipment.bikeSensors")} {profile.sensors.length > 0 ? `(${profile.sensors.length})` : ""}
          </div>
          {profile.sensors.length === 0 ? (
            <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", padding: "6px 0" }}>
              {t("equipment.bikeSensorsEmpty")}
            </div>
          ) : (
            profile.sensors.map((sensor) => (
              <SensorRow
                key={sensor.deviceAddress}
                sensor={sensor}
                onRemove={() => onRemoveSensor(sensor.deviceAddress)}
              />
            ))
          )}
        </div>
      </div>}
    </div>
  );
}

/** 설명 문장 안의 체중 자리 — 번역 문장을 그대로 두고 그 자리만 누를 수 있게 갈라 낸다. */
const VP_WEIGHT_SLOT = "\u0000weight\u0000";

export function PaneEquipment({ part = "gear" }: { part?: "gear" | "device" }) {
  const { t } = useTranslation("settings");
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const uid = user?.uid ?? null;
  const signInResolve = useSignInResolve();
  // 앱 임베드에서는 웹 기기 설정 링크를 숨긴다 — 앱으로 넘기면 바깥 브라우저로 열린다(#2066).
  const inApp = useFirebaseServices().scope === "embedded";
  const {
    active,
    profiles,
    loading,
    setActive,
    updateVirtualPower,
    renameProfile,
    deleteProfile,
    updateWheelCircumference,
    removeSensor,
  } = useActiveBikeProfile(uid);

  const [showOtherProfiles, setShowOtherProfiles] = useState(false);
  const [vpDraft, setVpDraft] = useState<VirtualPowerConfig | null>(null);

  useEffect(() => {
    setVpDraft(active?.virtualPower ?? null);
  }, [active?.id, active?.virtualPower]);

  /**
   * 데이터 페이지 편집 대상 (#1943 §5.1, #1950).
   *
   * URL 에 담는다 — `?profileId={id}&panel=data-pages`. 링크를 공유하거나 새로고침해도 같은
   * 자전거의 편집기가 열려야 하고, 화면 상태에만 두면 뒤로가기가 편집기를 닫지 못한다.
   */
  const panel = searchParams.get("panel");
  const urlProfileId = searchParams.get("profileId");
  const editingProfileId = panel === "data-pages" ? (urlProfileId ?? active?.id ?? null) : null;
  const editingProfile = profiles.find((p) => p.id === editingProfileId) ?? null;

  useEffect(() => {
    if (panel === "data-pages" && editingProfile) {
      document.querySelector('[data-testid="S6-3-1"]')?.scrollIntoView?.({ block: "start" });
    }
  }, [panel, editingProfile]);

  function openDataPages(profileId: string) {
    const next = new URLSearchParams(searchParams);
    next.set("profileId", profileId);
    next.set("panel", "data-pages");
    setSearchParams(next);
  }

  function closeDataPages() {
    const next = new URLSearchParams(searchParams);
    next.delete("panel");
    next.delete("profileId");
    setSearchParams(next);
  }

  if (!uid) return <p data-testid="P4.guest"><Resolvable resolve={signInResolve}>{t("device.loginRequired")}</Resolvable></p>;
  if (loading) {
    return (
      <SettingsCard data-testid="P4.loading" title={t("equipment.bikeProfile")}>
        <div style={{ padding: 'var(--space-3)', color: "var(--ink-3)" }}>{t("equipment.bikeLoading")}</div>
      </SettingsCard>
    );
  }
  if (!active) {
    return (
      <>
        <SettingsCard data-testid="P4.empty" title={t("equipment.bikeProfile")}>
          <div style={{ padding: 'var(--space-3)', color: "var(--ink-3)" }}>{t("equipment.bikeNoProfile")}</div>
        </SettingsCard>
        {part === "gear" && <><GearKitSection uid={uid} /><GearShoeStatus /></>}
      </>
    );
  }

  const selectedProfileId = urlProfileId ?? active.id;
  const selectedProfile = profiles.find((p) => p.id === selectedProfileId) ?? active;
  const sortedProfiles = [...profiles].sort((a, b) => {
    if (a.id === active.id) return -1;
    if (b.id === active.id) return 1;
    return b.updatedAt - a.updatedAt;
  });
  const canDelete = profiles.length > 1;

  const userWeightKg = profile?.weightKg;

  async function patchVp(p: Partial<VirtualPowerConfig>) {
    if (!active || !vpDraft) return;
    for (const v of Object.values(p)) {
      if (typeof v === "number" && !Number.isFinite(v)) return;
    }
    const next: Partial<VirtualPowerConfig> =
      userWeightKg && userWeightKg > 0 ? { ...p, riderWeightKg: userWeightKg } : p;
    setVpDraft({ ...vpDraft, ...p });
    try {
      await updateVirtualPower(active.id, next);
    } catch (e) {
      showToast(t("equipment.vpSaveFailed", { message: e instanceof Error ? e.message : String(e) }));
    }
  }

  const weightSet = !!userWeightKg && userWeightKg > 0;
  const weightDisplay = weightSet
    ? t("equipment.virtualPowerWeightKg", { weight: userWeightKg })
    : t("equipment.virtualPowerWeightNotSet");
  // 체중 미설정이면 설명 안의 「미설정」 자체를 누르면 신체 정보의 체중 칸으로 간다(가상 파워는 체중을 쓴다).
  const vpDescParts = weightSet ? null
    : t("equipment.virtualPowerDesc", { name: active.name, weight: VP_WEIGHT_SLOT }).split(VP_WEIGHT_SLOT);

  // 편집기는 **자전거 하나**에 대한 화면이다. 목록 위에 겹쳐 띄우지 않고 자리를 바꾼다 —
  // 어느 자전거를 고치는 중인지가 화면의 유일한 주제여야 잘못된 자전거에 저장하지 않는다.
  if (part === "device" && editingProfile) {
    return (
      <BikeDataPagesPanel
        uid={uid}
        profile={editingProfile}
        onBack={closeDataPages}
      />
    );
  }

  const profileCards = (part === "device" ? [selectedProfile] : sortedProfiles).map((p) => (
    <ProfileCard
      key={p.id}
      profile={p}
      deviceControls={part === "device"}
      isActive={p.id === active.id}
      canDelete={canDelete}
      onSetActive={() => setActive(p.id)}
      onRename={(name) => renameProfile(p.id, name)}
      onDelete={() => deleteProfile(p.id)}
      onUpdateWheel={(mm) => updateWheelCircumference(p.id, mm)}
      onRemoveSensor={(addr) => removeSensor(p.id, addr)}
      onOpenDataPages={() => openDataPages(p.id)}
    />
  ));

  return (
    <>
      {part === "gear" && !inApp && <div data-testid="P4-0"><LocalizedLink data-testid="P4-0-1" className="inline-flex items-center" to="/settings/device"><Text variant="label">{t("nav.deviceLabel")} →</Text></LocalizedLink></div>}
      <SettingsCard
        data-testid={part === "gear" ? "P4-1" : "S6-3-0"}
        title={t("equipment.bikeProfile")}
        action={
          <Text variant="eyebrow" style={{ color: "var(--ink-3)" }}>
            {t("equipment.bikeProfileCount", { count: profiles.length })}
          </Text>
        }
        dense
      >
        {profiles.length > 1 && (
          <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginBottom: 'var(--space-2)' }}>
            {t("equipment.bikeProfileDuplicateHint")}
          </div>
        )}
        <div style={{ display: "grid", gap: "var(--space-2)" }}>
          {part === "device" && <Field label={t("equipment.bikeProfile")}><DropdownSelect label={t("equipment.bikeProfile")} value={selectedProfile.id} onChange={(value) => { const next = new URLSearchParams(searchParams); next.set("profileId", value); next.delete("panel"); setSearchParams(next); }} options={sortedProfiles.map((p) => ({ value: p.id, label: p.name }))} /></Field>}
          {part === "device" ? profileCards : <>
            {profileCards.slice(0, 3)}
            {profileCards.length > 3 && <div>
              <Button variant="secondary" size="md" aria-expanded={showOtherProfiles}
                aria-controls="settings-other-bike-profiles" onClick={() => setShowOtherProfiles((open) => !open)}>
                {t("equipment.moreBikeProfiles", { count: profileCards.length - 3 })}
              </Button>
              {showOtherProfiles && <div id="settings-other-bike-profiles" style={{ display: "grid", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
                {profileCards.slice(3)}
              </div>}
            </div>}
          </>}
        </div>
      </SettingsCard>

      {part === "device" && <><SettingsCard
        data-testid="S6-4-1" title={t("equipment.virtualPower")}
        action={
          <span {...focusTargetProps(FOCUS_TARGETS.virtualPower)}>
            <Toggle
              on={vpDraft?.enabled ?? true}
              ariaLabel={t("equipment.virtualPower")}
              onChange={(v) => patchVp({ enabled: v, userDisabled: !v })}
            />
          </span>
        }
      >
        <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginBottom: "var(--space-3)", lineHeight: 1.5 }}>
          <Text as="p" variant="caption" tone="quaternary" weight={700}>{t("equipment.bikeActive")}: {active.name}</Text>
          {vpDescParts && vpDescParts.length === 2
            ? <>{vpDescParts[0]}<Resolvable resolve={{ to: bodyInfoHref() }}>{weightDisplay}</Resolvable>{vpDescParts[1]}</>
            : t("equipment.virtualPowerDesc", { name: active.name, weight: weightDisplay })}
        </div>
        <FieldGrid cols={2}>
          <Field label={t("equipment.vpBikeWeight")} hint="kg">
            <input
              type="number"
              step="0.1"
              min={1}
              max={50}
              value={vpDraft?.bikeWeightKg ?? 9}
              disabled={!(vpDraft?.enabled ?? false)}
              onChange={(e) => patchVp({ bikeWeightKg: Number(e.target.value) })}
              style={monoInputStyle}
            />
          </Field>
          <Field explain label={t("equipment.vpRollingResistance")} hint={t("equipment.vpRollingHint")}>
            <input
              type="number"
              step="0.0001"
              min={0.001}
              max={0.05}
              value={vpDraft?.rollingResistance ?? 0.005}
              disabled={!(vpDraft?.enabled ?? false)}
              onChange={(e) => patchVp({ rollingResistance: Number(e.target.value) })}
              style={monoInputStyle}
            />
          </Field>
          <Field explain label={t("equipment.vpCdaPreset")}>
            <DropdownSelect label={t("equipment.vpCdaPreset")}
              value={String(CDA_PRESETS.find((c) => c.value === vpDraft?.cdA)?.value ?? "")}
              disabled={!(vpDraft?.enabled ?? false)} onChange={(value) => { if (value) patchVp({ cdA: Number(value) }); }}
              options={[{ value: "", label: t("equipment.vpCdaManual") }, ...CDA_PRESETS.map((c) => ({ value: String(c.value), label: `${t(c.label)} (${c.value})` }))]} />
          </Field>
          <Field explain label={t("equipment.vpCrrPreset")}>
            <DropdownSelect label={t("equipment.vpCrrPreset")}
              value={String(CRR_PRESETS.find((c) => c.value === vpDraft?.rollingResistance)?.value ?? "")}
              disabled={!(vpDraft?.enabled ?? false)} onChange={(value) => { if (value) patchVp({ rollingResistance: Number(value) }); }}
              options={[{ value: "", label: t("equipment.vpCdaManual") }, ...CRR_PRESETS.map((c) => ({ value: String(c.value), label: `${t(c.label)} (${c.value})` }))]} />
          </Field>
          <Field explain label={t("equipment.vpCda")} full hint={t("equipment.vpCdaHint")}>
            <input
              type="number"
              step="0.01"
              min={0.15}
              max={0.5}
              value={vpDraft?.cdA ?? 0.32}
              disabled={!(vpDraft?.enabled ?? false)}
              onChange={(e) => patchVp({ cdA: Number(e.target.value) })}
              style={monoInputStyle}
            />
          </Field>
        </FieldGrid>
      </SettingsCard>

      <BackfillStatusCard uid={uid} /></> }

      {part === "gear" && <><GearKitSection uid={uid} /><GearShoeStatus /></>}
    </>
  );
}

/**
 * 한 자전거의 데이터 페이지 편집 (#1943 §5.1, #1950).
 *
 * 저장은 canonical callable 경로로 간다 — 기기 설정 문서(`settings/{deviceId}`)를 읽고 쓰던
 * 예전 경로는 **기기의 구성**이라, 자전거를 바꿔도 같은 배치가 따라다녔다.
 */
function BikeDataPagesPanel({
  uid,
  profile,
  onBack,
}: {
  uid: string | null;
  profile: BikeProfile;
  onBack: () => void;
}) {
  const { t } = useTranslation("settings");
  const { showToast } = useToast();
  const { config, source, loading, canSave, save, reload } = useBikeProfileLayout(
    uid,
    profile.id,
    DEFAULT_DATA_PAGE_CONFIG.pages,
  );

  async function handleSave(next: DataPageConfig) {
    const result = await save(next.pages);
    // 결과마다 사용자가 할 일이 다르다 — "저장 실패" 하나로 뭉치면 다시 눌러야 하는지,
    // 다른 기기 편집을 받아야 하는지, 대상이 사라졌는지 구분할 수 없다(§6.1).
    switch (result.status) {
      case "synced":
        showToast(t("equipment.dataPagesSaved"));
        break;
      case "savedPendingSync":
        showToast(t("equipment.dataPagesSyncing"));
        break;
      case "conflict":
        showToast(t("equipment.dataPagesConflict"));
        break;
      case "targetDeleted":
        // 고치던 자전거가 사라졌다 — 알림 문구를 누르면 자전거 목록(기기 설정)으로 돌아간다.
        showToast(t("equipment.dataPagesTargetDeleted"), "error", { resolve: { to: "/settings/device" } });
        break;
      default:
        showToast(t("equipment.dataPagesFailed"));
    }
  }

  return (
    <section data-testid="S6-3-1">
      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", marginBottom: "var(--space-3)" }}>
        <Button variant="ghost" size="md" onClick={onBack} data-testid="bike-data-pages-back">
          {t("equipment.dataPagesBack")}
        </Button>
        <Text variant="subtitle" weight={700}>
          {t("equipment.dataPagesTitle", { name: profile.name })}
        </Text>
      </div>
      {/* 상태를 먼저 말한다 — 저장 버튼이 왜 잠겼는지 모르면 사용자는 고장으로 읽는다. */}
      {!loading && source !== "canonical" && (
        <div
          role="status"
          style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", marginBottom: "var(--space-2)" }}
          data-testid="bike-data-pages-status"
        >
          {source === "quarantined" && t("equipment.dataPagesQuarantined")}
          {/* 읽기 실패는 문구를 누르면 다시 불러온다(불러오는 동안은 문구가 사라져 거듭 누를 수 없다). */}
          {source === "unavailable" && <Resolvable resolve={{ onClick: reload }}>{t("equipment.dataPagesUnavailable")}</Resolvable>}
          {source === "unsaved" && t("equipment.dataPagesUnsaved")}
        </div>
      )}
      {config && (
        <LayoutEditorCard config={config} onSave={handleSave} readOnly={!canSave} />
      )}
    </section>
  );
}
