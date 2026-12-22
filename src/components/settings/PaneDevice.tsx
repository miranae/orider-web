import { capDecimals } from "../../utils/numberDisplay";
import GlossaryText from "../common/GlossaryText";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import "./device-gear.css";
import { LegacyLayoutImportWizard } from "./LegacyLayoutImportWizard";
import type { DataPageConfig } from "@shared/types/deviceSettings";
import { LocalizedLink } from "../LocalizedLink";
import { useLayoutAuthority } from "../../hooks/useLayoutAuthority";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Pencil, RefreshCw, Smartphone, Trash2, Users, Smartphone as PhoneIcon } from "lucide-react";

import {
  deleteDevice,
  renameDevice,
} from "../../services/deviceSettingsClient";

import {
  type AlertMetric,
  type AlertSettings,
  type AppSettings,
  type AutoLapMode,
  type GpsMode,
  type MapType,
  type NetworkMode,
  type PowerMode,
  type ScreenBrightness,
  type ScreenTimeout,
} from "@shared/types/deviceSettings";

import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { useDialog } from "../../contexts/DialogContext";
import { useAllDeviceSettings } from "../../hooks/useDeviceSettings";

import {
  SettingsCard,
  Field,
  FieldGrid,
  Toggle,
  monoInputStyle,
} from "./_primitives";
import { Resolvable } from "../redesign/states/Resolvable";
import { useSignInResolve } from "../../hooks/useSignInResolve";
import { FtpDevicesCard } from "./FtpDevicesCard";
import { LayoutEditorCard } from "./LayoutEditorCard";
import { Button, Card, DropdownSelect, IconButton, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";

function formatDateTime(ms: number, locale: string): string {
  if (!ms) return "-";
  return new Date(ms).toLocaleString(locale);
}

interface RowKV {
  k: string;
  v: string;
}

function KVList({ rows }: { rows: RowKV[] }) {
  return (
    <>
      {rows.map((r, i) => (
        <div
          key={`${r.k}-${i}`}
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: "var(--space-3)",
            flexWrap: "wrap",
            padding: "9px 0",
            borderTop: i === 0 ? "none" : "1px solid var(--line-soft)",
            fontSize: "var(--fs-sm)",
          }}
        >
          <span style={{ color: "var(--ink-2)" }}><GlossaryText>{r.k}</GlossaryText></span>
          <span
            style={{
              color: "var(--ink-1)",
              fontFamily: "var(--font-code)",
              overflowWrap: "anywhere",
              fontSize: "var(--fs-xs)",
            }}
          >
            <GlossaryText>{r.v}</GlossaryText>
          </span>
        </div>
      ))}
    </>
  );
}

type Scope = "user" | "device" | "mixed";

function ScopeBadge({ scope }: { scope: Scope }) {
  const { t } = useTranslation("settings");
  const isUser = scope === "user";
  const label = t(`device.scope${scope.charAt(0).toUpperCase() + scope.slice(1)}Badge`);
  const title = t(`device.scope${scope.charAt(0).toUpperCase() + scope.slice(1)}Title`);
  return (
    <span
      title={title}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "var(--space-1)",
        fontSize: "var(--fs-xs)",
        fontWeight: 500,
        padding: "var(--space-0p5, 2px) var(--space-2)",
        borderRadius: "9999px",
        background: isUser
          ? "color-mix(in oklch, var(--lime) 18%, transparent)"
          : "color-mix(in oklch, var(--ink-3) 14%, transparent)",
        color: isUser ? "var(--ink-0)" : "var(--ink-2)",
        border: "1px solid var(--line-soft)",
      }}
    >
      {isUser ? <Users size={ICON_SIZE.xs} /> : <PhoneIcon size={ICON_SIZE.xs} />}
      {label}
    </span>
  );
}

interface EditableCardProps {
  specId: string;
  title: string;
  scope: Scope;
  isEditing: boolean;
  saving: boolean;
  onEdit: () => void;
  onCancel: () => void;
  /** broadcast=true 면 user-scoped 필드를 모든 디바이스에도 적용. mixed/device 카드는 무시 가능. */
  onSave: (opts: { broadcast: boolean }) => Promise<void>;
  read: ReactNode;
  edit: ReactNode;
  /** broadcast 토글의 초기값. user 카드는 true, mixed 는 호출 측 결정. */
  defaultBroadcast?: boolean;
  /** broadcast 토글을 숨김 (device 전용 카드). */
  hideBroadcast?: boolean;
  /** 다중 디바이스가 있을 때만 broadcast 토글이 의미 있음. */
  showBroadcastToggle: boolean;
}

function EditableCard({
  specId,
  title,
  scope,
  isEditing,
  saving,
  onEdit,
  onCancel,
  onSave,
  read,
  edit,
  defaultBroadcast = scope === "user",
  hideBroadcast = false,
  showBroadcastToggle,
}: EditableCardProps) {
  const { t } = useTranslation("settings");
  const [broadcast, setBroadcast] = useState(defaultBroadcast);
  // 편집 시작 시 default 로 리셋
  useEffect(() => {
    if (isEditing) setBroadcast(defaultBroadcast);
  }, [isEditing, defaultBroadcast]);
  const canBroadcast = !hideBroadcast && scope !== "device" && showBroadcastToggle;

  return (
    <SettingsCard data-testid={specId}
      title={
        <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
          {typeof title === "string" ? <GlossaryText>{title}</GlossaryText> : title}
          <ScopeBadge scope={scope} />
        </span>
      }
      action={
        isEditing ? (
          <div style={{ display: "flex", gap: "var(--space-1-5)" }}>
            <Button variant="secondary" size="md"
              onClick={onCancel}
              disabled={saving}
            >
              {t("device.cancel")}
            </Button>
            <Button variant="primary" size="md"
              onClick={() => void onSave({ broadcast: canBroadcast && broadcast })}
              disabled={saving}
            >
              {saving ? t("device.saving") : t("device.save")}
            </Button>
          </div>
        ) : (
          <IconButton
            variant="ghost"
            icon={<Pencil size={ICON_SIZE.xs} />}
            onClick={onEdit}
            aria-label={t("device.editAriaLabel")}
            title={t("device.editAriaLabel")}
          />
        )
      }
      dense
    >
      {isEditing ? (
        <>
          {edit}
          {canBroadcast && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "var(--space-2)",
                marginTop: "var(--space-3)",
                padding: "var(--space-2) var(--space-3)",
                borderRadius: "var(--r-lg)",
                background: "color-mix(in oklch, var(--lime) 6%, transparent)",
                border: "1px solid var(--line-soft)",
                fontSize: "var(--fs-xs)",
                color: "var(--ink-1)",
              }}
            >
              <Toggle
                on={broadcast}
                ariaLabel={t("device.broadcastAll")}
                onChange={setBroadcast}
              />
              <span>
                {t("device.broadcastAll")}
                {scope === "mixed" && (
                  <span style={{ color: "var(--ink-3)", marginLeft: "var(--space-1-5)" }}>
                    {t("device.broadcastMixedNote")}
                  </span>
                )}
              </span>
            </div>
          )}
        </>
      ) : (
        read
      )}
    </SettingsCard>
  );
}

// ── Edit forms ────────────────────────────────────────────────────────

interface CardEditProps<T> {
  draft: T;
  setDraft: (next: T) => void;
}

interface AutoDraft {
  autoPauseSpeedThreshold: number;
  autoPauseDelaySeconds: number;
  mode: AutoLapMode;
  distanceKm: number;
  timeMinutes: number;
}

function AutoEdit({ draft, setDraft }: CardEditProps<AutoDraft>) {
  const { t } = useTranslation("settings");
  return (
    <FieldGrid cols={2}>
      <Field label={t("device.fieldAutoPauseSpeed")} hint={t("device.fieldAutoPauseSpeedHint")}>
        <input
          type="number"
          step="0.1"
          value={draft.autoPauseSpeedThreshold}
          onChange={(e) =>
            setDraft({ ...draft, autoPauseSpeedThreshold: Number(e.target.value) })
          }
          style={monoInputStyle}
        />
      </Field>
      <Field label={t("device.fieldAutoPauseDelay")} hint={t("device.fieldAutoPauseDelayHint")}>
        <input
          type="number"
          value={draft.autoPauseDelaySeconds}
          onChange={(e) =>
            setDraft({ ...draft, autoPauseDelaySeconds: Number(e.target.value) })
          }
          style={monoInputStyle}
        />
      </Field>
      <Field label={t("device.fieldAutoLapMode")}>
        <DropdownSelect label={t("device.fieldAutoLapMode")} value={draft.mode}
          onChange={(value) => setDraft({ ...draft, mode: value as AutoLapMode })}

         options={[{ value: "OFF", label: t("device.autoLapOff") }, { value: "DISTANCE", label: t("device.autoLapDistance") }, { value: "TIME", label: t("device.autoLapTime") }]} />
      </Field>
      {draft.mode === "DISTANCE" && (
        <Field label={t("device.fieldAutoLapDistance")} hint={t("device.fieldAutoLapDistanceHint")}>
          <input
            type="number"
            step="0.1"
            value={draft.distanceKm}
            onChange={(e) => setDraft({ ...draft, distanceKm: Number(e.target.value) })}
            style={monoInputStyle}
          />
        </Field>
      )}
      {draft.mode === "TIME" && (
        <Field label={t("device.fieldAutoLapTime")} hint={t("device.fieldAutoLapTimeHint")}>
          <input
            type="number"
            value={draft.timeMinutes}
            onChange={(e) => setDraft({ ...draft, timeMinutes: Number(e.target.value) })}
            style={monoInputStyle}
          />
        </Field>
      )}
    </FieldGrid>
  );
}

function AlertEdit({ draft, setDraft }: CardEditProps<AlertSettings>) {
  const { t } = useTranslation("settings");

  const ALERT_METRIC_KEY: Record<AlertMetric, string> = {
    HEART_RATE: "device.alertHeartRate",
    POWER: "device.alertPower",
    CADENCE: "device.alertCadence",
    SPEED: "device.alertSpeed",
  };

  function patchThreshold(
    metric: AlertMetric,
    key: "enabled" | "minValue" | "maxValue",
    value: unknown,
  ) {
    setDraft({
      thresholds: draft.thresholds.map((th) =>
        th.metric === metric ? { ...th, [key]: value } : th,
      ),
    });
  }
  return (
    <div style={{ display: "grid", gap: 'var(--space-3)' }}>
      {draft.thresholds.map((th) => (
        <div
          key={th.metric}
          role="group" aria-label={t(ALERT_METRIC_KEY[th.metric])}
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(0, 1fr)",
            minWidth: 0,
            gap: "var(--space-2)",
            alignItems: "center",
            padding: "8px 0",
            borderTop: "1px solid var(--line-soft)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-3)", minWidth: 0 }}>
          <span style={{ fontSize: "var(--fs-sm)", color: "var(--ink-1)" }}>
            {t(ALERT_METRIC_KEY[th.metric])}
          </span>
          <Toggle
            on={th.enabled}
            ariaLabel={t(ALERT_METRIC_KEY[th.metric])}
            onChange={(v) => patchThreshold(th.metric, "enabled", v)}
          />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "var(--space-2)", minWidth: 0 }}>
          <input
            type="number"
            placeholder={t("device.alertMinPlaceholder")}
            aria-label={`${t(ALERT_METRIC_KEY[th.metric])} ${t("device.alertMinPlaceholder")}`}
            value={th.minValue ?? ""}
            disabled={!th.enabled}
            onChange={(e) =>
              patchThreshold(
                th.metric,
                "minValue",
                e.target.value === "" ? null : Number(e.target.value),
              )
            }
            style={{ ...monoInputStyle, minWidth: 0 }}
          />
          <input
            type="number"
            placeholder={t("device.alertMaxPlaceholder")}
            aria-label={`${t(ALERT_METRIC_KEY[th.metric])} ${t("device.alertMaxPlaceholder")}`}
            value={th.maxValue ?? ""}
            disabled={!th.enabled}
            onChange={(e) =>
              patchThreshold(
                th.metric,
                "maxValue",
                e.target.value === "" ? null : Number(e.target.value),
              )
            }
            style={{ ...monoInputStyle, minWidth: 0 }}
          />
          </div>
        </div>
      ))}
    </div>
  );
}

interface DisplaySoundDraft {
  screenBrightness: ScreenBrightness;
  screenTimeout: ScreenTimeout;
  dynamicZoomEnabled: boolean;
  headingLockEnabled: boolean;
  mapType: MapType;
  soundEnabled: boolean;
  soundVolume: number;
}

function DisplaySoundEdit({ draft, setDraft }: CardEditProps<DisplaySoundDraft>) {
  const { t } = useTranslation("settings");
  return (
    <FieldGrid cols={2}>
      <Field label={t("device.fieldScreenBrightness")}>
        <DropdownSelect label={t("device.fieldScreenBrightness")} value={draft.screenBrightness}
          onChange={(value) =>
            setDraft({ ...draft, screenBrightness: value as ScreenBrightness })
          }

         options={[{ value: "SYSTEM", label: t("device.brightnessSystem") }, { value: "HIGH", label: t("device.brightnessHigh") }, { value: "HALF", label: t("device.brightnessHalf") }]} />
      </Field>
      <Field label={t("device.fieldScreenTimeout")}>
        <DropdownSelect label={t("device.fieldScreenTimeout")} value={draft.screenTimeout}
          onChange={(value) =>
            setDraft({ ...draft, screenTimeout: value as ScreenTimeout })
          }

         options={[{ value: "ALWAYS_ON", label: t("device.timeoutAlwaysOn") }, { value: "SYSTEM_DEFAULT", label: t("device.timeoutSystemDefault") }]} />
      </Field>
      <Field label={t("device.fieldMapType")}>
        <DropdownSelect label={t("device.fieldMapType")} value={draft.mapType}
          onChange={(value) => setDraft({ ...draft, mapType: value as MapType })}

         options={[{ value: "STANDARD", label: t("device.mapStandard") }, { value: "CYCLE", label: t("device.mapCycle") }, { value: "TERRAIN", label: t("device.mapTerrain") }, { value: "MAPBOX", label: t("device.mapMapbox") }]} />
      </Field>
      <Field group label={t("device.fieldDynamicZoom")}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 'var(--space-3)', alignItems: "center" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)", fontSize: "var(--fs-xs)" }}>
            <Toggle
              on={draft.dynamicZoomEnabled}
              ariaLabel={t("device.fieldDynamicZoomLabel")}
              onChange={(v) => setDraft({ ...draft, dynamicZoomEnabled: v })}
            />
            <span style={{ color: "var(--ink-2)" }}>{t("device.fieldDynamicZoomLabel")}</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "var(--space-1-5)", fontSize: "var(--fs-xs)" }}>
            <Toggle
              on={draft.headingLockEnabled}
              ariaLabel={t("device.fieldHeadingLock")}
              onChange={(v) => setDraft({ ...draft, headingLockEnabled: v })}
            />
            <span style={{ color: "var(--ink-2)" }}>{t("device.fieldHeadingLock")}</span>
          </label>
        </div>
      </Field>
      <Field label={t("device.fieldSound")}>
        <Toggle
          on={draft.soundEnabled}
          ariaLabel={t("device.fieldSound")}
          onChange={(v) => setDraft({ ...draft, soundEnabled: v })}
        />
      </Field>
      <Field label={t("device.fieldSoundVolume", { pct: Math.round(draft.soundVolume * 100) })}>
        <input
          type="range"
          className="settings-sound-volume"
          min={0}
          max={1}
          step={0.05}
          value={draft.soundVolume}
          onChange={(e) =>
            setDraft({ ...draft, soundVolume: Number(e.target.value) })
          }
        />
      </Field>
    </FieldGrid>
  );
}

interface BatteryGpsDraft {
  powerMode: PowerMode;
  gpsMode: GpsMode;
}

function BatteryGpsEdit({ draft, setDraft }: CardEditProps<BatteryGpsDraft>) {
  const { t } = useTranslation("settings");
  return (
    <FieldGrid cols={2}>
      <Field label={t("device.fieldPowerMode")}>
        <DropdownSelect label={t("device.fieldPowerMode")} value={draft.powerMode}
          onChange={(value) => setDraft({ ...draft, powerMode: value as PowerMode })}

         options={[{ value: "STANDARD", label: t("device.powerStandard") }, { value: "SAVER", label: t("device.powerSaver") }, { value: "DASHBOARD", label: t("device.powerDashboard") }, { value: "CUSTOM", label: t("device.powerCustom") }]} />
      </Field>
      <Field explain label={t("device.fieldGpsMode")}>
        <DropdownSelect label={t("device.fieldGpsMode")} value={draft.gpsMode}
          onChange={(value) => setDraft({ ...draft, gpsMode: value as GpsMode })}

         options={[{ value: "HIGH_ACCURACY", label: t("device.gpsHigh") }, { value: "BALANCED", label: t("device.gpsBalanced") }, { value: "OFF", label: t("device.gpsOff") }]} />
      </Field>
    </FieldGrid>
  );
}

interface NetworkDraft {
  mapTileNetworkMode: NetworkMode;
  weatherNetworkMode: NetworkMode;
  locationSharingNetworkMode: NetworkMode;
  stravaUploadNetworkMode: NetworkMode;
}

function NetworkEdit({ draft, setDraft }: CardEditProps<NetworkDraft>) {
  const { t } = useTranslation("settings");
  const fields: { labelKey: string; key: keyof NetworkDraft }[] = [
    { labelKey: "device.fieldMapTile", key: "mapTileNetworkMode" },
    { labelKey: "device.fieldWeather", key: "weatherNetworkMode" },
    { labelKey: "device.fieldLocationSharing", key: "locationSharingNetworkMode" },
    { labelKey: "device.fieldStravaUpload", key: "stravaUploadNetworkMode" },
  ];
  return (
    <FieldGrid cols={2}>
      {fields.map((f) => (
        <Field key={f.key} label={t(f.labelKey)}>
          <DropdownSelect label={t(f.labelKey)} value={draft[f.key]}
            onChange={(value) =>
              setDraft({ ...draft, [f.key]: value as NetworkMode })
            }

           options={[{ value: "OFFLINE", label: t("device.networkOffline") }, { value: "ANY_NETWORK", label: t("device.networkAny") }, { value: "WIFI_ONLY", label: t("device.networkWifiOnly") }]} />
        </Field>
      ))}
    </FieldGrid>
  );
}

// ── Main ──────────────────────────────────────────────────────────────

type EditingCard =
  | "rider"
  | "auto"
  | "alert"
  | "displaySound"
  | "batteryGps"
  | "network"
  | null;

interface RiderDraft {
  ftpWatts: number;
  maxHeartRate: number;
  riderWeightKg: number;
}

function RiderEdit({ draft, setDraft }: CardEditProps<RiderDraft>) {
  const { t } = useTranslation("settings");
  return (
    <FieldGrid cols={3}>
      <Field explain label={t("device.fieldFtp")} hint={t("device.fieldFtpHint")}>
        <input
          type="number"
          value={draft.ftpWatts}
          onChange={(e) => setDraft({ ...draft, ftpWatts: Number(e.target.value) })}
          style={monoInputStyle}
        />
      </Field>
      <Field label={t("device.fieldMaxHr")} hint={t("device.fieldMaxHrHint")}>
        <input
          type="number"
          value={draft.maxHeartRate}
          onChange={(e) => setDraft({ ...draft, maxHeartRate: Number(e.target.value) })}
          style={monoInputStyle}
        />
      </Field>
      <Field label={t("device.fieldWeight")} hint={t("device.fieldWeightHint")}>
        <input
          type="number"
          step="0.1"
          value={draft.riderWeightKg}
          onChange={(e) => setDraft({ ...draft, riderWeightKg: Number(e.target.value) })}
          style={monoInputStyle}
        />
      </Field>
    </FieldGrid>
  );
}

export function PaneDevice() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;
  return <AccountDeviceSettings key={uid} uid={uid} />;
}

function AccountDeviceSettings({ uid }: { uid: string | null }) {
  const { t, i18n } = useTranslation("settings");
  const { showToast } = useToast();
  const dialog = useDialog();
  const signInResolve = useSignInResolve();
  const { records, loading, error, reload, update, broadcastUserScoped } =
    useAllDeviceSettings(uid);

  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const record = useMemo(() => {
    if (!records.length) return null;
    return (
      records.find((r) => r.deviceId === selectedDeviceId) ?? records[0] ?? null
    );
  }, [records, selectedDeviceId]);

  useEffect(() => {
    const first = records[0];
    if (!first) return;
    if (!selectedDeviceId || !records.some((r) => r.deviceId === selectedDeviceId)) {
      setSelectedDeviceId(first.deviceId);
    }
  }, [records, selectedDeviceId]);

  const [editingCard, setEditingCard] = useState<EditingCard>(null);
  const [saving, setSaving] = useState(false);

  const [riderDraft, setRiderDraft] = useState<RiderDraft | null>(null);
  const [autoDraft, setAutoDraft] = useState<AutoDraft | null>(null);
  const [alertDraft, setAlertDraft] = useState<AlertSettings | null>(null);
  const [dsDraft, setDsDraft] = useState<DisplaySoundDraft | null>(null);
  const [bgDraft, setBgDraft] = useState<BatteryGpsDraft | null>(null);
  const [netDraft, setNetDraft] = useState<NetworkDraft | null>(null);

  // 반영 실패 알림은 `?device=<id>` 로 실패한 기기를 가리킨다(다른 화면에서 눌러도 새로 열린 화면이 그 기기를 고른다).
  // 현재 계정의 기기 목록에 있을 때만 고르고 — 다른 계정의 알림이면 무시 — 기기 선택기처럼 편집 중이던 카드·초안을 버린다.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedDeviceId = searchParams.get("device");
  useEffect(() => {
    if (!requestedDeviceId || loading) return;
    if (records.some((r) => r.deviceId === requestedDeviceId)) {
      setEditingCard(null);
      setRiderDraft(null);
      setAutoDraft(null);
      setAlertDraft(null);
      setDsDraft(null);
      setBgDraft(null);
      setNetDraft(null);
      setSelectedDeviceId(requestedDeviceId);
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("device");
      return next;
    }, { replace: true });
  }, [requestedDeviceId, loading, records, setSearchParams]);

  useEffect(() => {
    if (!record) return;
    const s = record.settings;
    if (editingCard === "rider" && !riderDraft) {
      setRiderDraft({
        ftpWatts: s.ftpWatts,
        maxHeartRate: s.maxHeartRate,
        riderWeightKg: s.riderWeightKg,
      });
    }
    if (editingCard === "auto" && !autoDraft) {
      setAutoDraft({
        autoPauseSpeedThreshold: s.autoPauseSpeedThreshold,
        autoPauseDelaySeconds: s.autoPauseDelaySeconds,
        mode: s.autoLapConfig.mode,
        distanceKm: s.autoLapConfig.distanceKm,
        timeMinutes: s.autoLapConfig.timeMinutes,
      });
    }
    if (editingCard === "alert" && !alertDraft) setAlertDraft(s.alertSettings);
    if (editingCard === "displaySound" && !dsDraft) {
      setDsDraft({
        screenBrightness: s.screenBrightness,
        screenTimeout: s.screenTimeout,
        dynamicZoomEnabled: s.dynamicZoomEnabled,
        headingLockEnabled: s.headingLockEnabled,
        mapType: s.mapType,
        soundEnabled: s.soundSettings.enabled,
        soundVolume: s.soundSettings.volume,
      });
    }
    if (editingCard === "batteryGps" && !bgDraft) {
      setBgDraft({ powerMode: s.powerMode, gpsMode: s.gpsMode });
    }
    if (editingCard === "network" && !netDraft) {
      setNetDraft({
        mapTileNetworkMode: s.mapTileNetworkMode,
        weatherNetworkMode: s.weatherNetworkMode,
        locationSharingNetworkMode: s.locationSharingNetworkMode,
        stravaUploadNetworkMode: s.stravaUploadNetworkMode,
      });
    }
  }, [editingCard, record, riderDraft, autoDraft, alertDraft, dsDraft, bgDraft, netDraft]);

  // Translated label helpers (called at render, not in module scope)
  const gpsModeLabel = (m: GpsMode): string => {
    const map: Record<GpsMode, string> = {
      HIGH_ACCURACY: t("device.gpsHigh"),
      BALANCED: t("device.gpsBalanced"),
      OFF: t("device.gpsOff"),
    };
    return map[m] ?? m;
  };
  const screenBrightnessLabel = (m: ScreenBrightness): string => {
    const map: Record<ScreenBrightness, string> = {
      SYSTEM: t("device.brightnessSystem"),
      HIGH: t("device.brightnessHigh"),
      HALF: t("device.brightnessHalf"),
    };
    return map[m] ?? m;
  };
  const screenTimeoutLabel = (m: ScreenTimeout): string => {
    const map: Record<ScreenTimeout, string> = {
      ALWAYS_ON: t("device.timeoutAlwaysOn"),
      SYSTEM_DEFAULT: t("device.timeoutSystemDefault"),
    };
    return map[m] ?? m;
  };
  const powerModeLabel = (m: PowerMode): string => {
    const map: Record<PowerMode, string> = {
      STANDARD: t("device.powerStandard"),
      SAVER: t("device.powerSaver"),
      DASHBOARD: t("device.powerDashboard"),
      CUSTOM: t("device.powerCustom"),
    };
    return map[m] ?? m;
  };
  const mapTypeLabel = (m: MapType): string => {
    const map: Record<MapType, string> = {
      STANDARD: t("device.mapStandard"),
      CYCLE: t("device.mapCycle"),
      TERRAIN: t("device.mapTerrain"),
      MAPBOX: t("device.mapMapbox"),
    };
    return map[m] ?? m;
  };
  const networkModeLabel = (m: NetworkMode): string => {
    const map: Record<NetworkMode, string> = {
      OFFLINE: t("device.networkOffline"),
      ANY_NETWORK: t("device.networkAny"),
      WIFI_ONLY: t("device.networkWifiOnly"),
    };
    return map[m] ?? m;
  };
  const autoLapLabel = (m: AutoLapMode): string => {
    const map: Record<AutoLapMode, string> = {
      OFF: t("device.autoLapOff"),
      DISTANCE: t("device.autoLapDistance"),
      TIME: t("device.autoLapTime"),
    };
    return map[m] ?? m;
  };
  const alertMetricLabel = (m: AlertMetric): string => {
    const map: Record<AlertMetric, string> = {
      HEART_RATE: t("device.alertHeartRate"),
      POWER: t("device.alertPower"),
      CADENCE: t("device.alertCadence"),
      SPEED: t("device.alertSpeed"),
    };
    return map[m] ?? m;
  };

  if (!uid) {
    return (
      <SettingsCard data-testid="S6.guest" title={t("device.mobileSync")}>
        <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-3)" }}>
          <Resolvable resolve={signInResolve}>{t("device.loginRequired")}</Resolvable>
        </div>
      </SettingsCard>
    );
  }
  const ftpDevices = <FtpDevicesCard key={uid} uid={uid} names={new Map(records.map((device) => [device.deviceId, device.deviceName]))} />;
  if (loading) {
    return (
      <><SettingsCard data-testid="S6.loading" title={t("device.mobileSync")}>
        <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-3)" }}>
          {t("device.loading")}
        </div>
      </SettingsCard>{ftpDevices}</>
    );
  }
  if (error) {
    return (
      <><SettingsCard data-testid="S6.error" title={t("device.mobileSync")} danger>
        <div style={{ fontSize: "var(--fs-sm)", color: "var(--rose)" }}>
          <Resolvable resolve={{ onClick: () => void reload() }}>{t("device.loadFailed", { message: error.message })}</Resolvable>
        </div>
      </SettingsCard>{ftpDevices}</>
    );
  }
  if (!record) {
    return (
      <><SettingsCard data-testid="S6.noDevice" title={t("device.mobileSync")}>
        <div style={{ fontSize: "var(--fs-sm)", color: "var(--ink-3)" }}>
          {t("device.noDevice")}
        </div>
      </SettingsCard>{ftpDevices}</>
    );
  }

  const s: AppSettings = record.settings;

  function startEdit(card: NonNullable<EditingCard>) {
    setRiderDraft(null);
    setAutoDraft(null);
    setAlertDraft(null);
    setDsDraft(null);
    setBgDraft(null);
    setNetDraft(null);
    setEditingCard(card);
  }
  function cancelEdit() {
    setEditingCard(null);
    setRiderDraft(null);
    setAutoDraft(null);
    setAlertDraft(null);
    setDsDraft(null);
    setBgDraft(null);
    setNetDraft(null);
  }

  async function commit(patch: Partial<AppSettings>, opts?: { broadcast?: boolean }) {
    if (!uid || !record) return;
    setSaving(true);
    try {
      if (opts?.broadcast && records.length > 1) {
        // broadcast 경로:
        // 1) 현재 디바이스에 patch 전체를 적용 (device-scoped 부분 — screen/gps 등 — 포함).
        // 2) 나머지 디바이스에는 user-scoped 부분만 머지. broadcastUserScoped 가 현재 디바이스를
        //    excludeDeviceId 로 받아 중복 쓰기 + stale-version 충돌 방지.
        await update(record.deviceId, patch);
        const result = await broadcastUserScoped(patch, { excludeDeviceId: record.deviceId });
        // 현재 디바이스 +1 (이미 update 로 처리됨) 을 카운트에 포함.
        const totalApplied = result.updated + 1;
        if (result.failures.length > 0) {
          const validationFailed = result.failures.filter((f) => f.kind === "validation").length;
          const networkFailed = result.failures.length - validationFailed;
          const parts: string[] = [t("device.broadcastApplied_other", { count: totalApplied })];
          if (validationFailed > 0) parts.push(t("device.broadcastValidationFailed", { count: validationFailed }));
          if (networkFailed > 0) parts.push(t("device.broadcastNetworkFailed", { count: networkFailed }));
          // 알림 문구를 누르면 처음 실패한 기기를 골라 그 기기 설정을 바로 고칠 수 있게 한다.
          // 주소로 넘긴다 — 화면을 떠난 뒤 눌러도 새로 열린 기기 설정이 그 기기를 고른다(위 ?device= 처리).
          const failedDeviceId = result.failures[0]!.deviceId;
          showToast(parts.join(" · "), "error", {
            resolve: { to: `/settings/device?device=${encodeURIComponent(failedDeviceId)}` },
          });
        } else if (totalApplied > 1) {
          showToast(t("device.broadcastApplied_other", { count: totalApplied }));
        } else {
          showToast(t("device.broadcastAppliedSingle"));
        }
      } else {
        // hook의 update는 putDeviceSettings 후 optimistic local merge를 수행하므로
        // cancelEdit 직후 read 모드가 즉시 새 값을 보여준다 (onSnapshot latency와 무관).
        await update(record.deviceId, patch);
        showToast(t("device.saved"));
      }
      cancelEdit();
    } catch (e) {
      showToast(t("device.saveFailed", { message: e instanceof Error ? e.message : String(e) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Card data-testid="S6-0-1" padding="none" className="settings-device-header"
        style={{
          padding: "var(--space-4) var(--space-5)",
          marginBottom: 'var(--space-4)',
          display: "grid",
          alignItems: "center",
          gap: "var(--space-3)",
        }}
      >
        <div className="settings-device-header__icon"
          style={{
            width: 44,
            height: 44,
            borderRadius: "var(--r-xl)",
            background: "color-mix(in oklch, var(--lime) 14%, var(--bg-2))",
            display: "grid",
            placeItems: "center",
            color: "var(--ink-0)",
          }}
        >
          <Smartphone size={ICON_SIZE.lg} />
        </div>
        <div className="settings-device-header__selector" style={{ minWidth: 0 }}>
          {/* 기기 이름 옆 연필 — 이름 변경은 큰 글자 버튼 대신 아이콘으로 */}
          <div className="settings-device-header__name">
            {records.length > 1 ? (
              <DropdownSelect label={t("device.selectDevice")} value={record.deviceId}
                onChange={(value) => { cancelEdit(); setSelectedDeviceId(value); }}
                options={records.map((r) => ({ value: r.deviceId, label: r.deviceName || r.deviceId }))} />
            ) : (
              <div style={{ fontSize: "var(--fs-sm)", fontWeight: 600, color: "var(--ink-0)", overflowWrap: "anywhere" }}>
                {record.deviceName || record.deviceId}
              </div>
            )}
            <IconButton
              variant="ghost"
              icon={<Pencil size={ICON_SIZE.xs} />}
              onClick={async () => {
                if (!uid || !record) return;
                const next = await dialog.prompt(t("device.renamePrompt"), { defaultValue: record.deviceName || "" });
                if (next == null) return;
                void (async () => {
                  try {
                    await renameDevice(uid, record.deviceId, next);
                    showToast(t("device.renameSuccess"));
                  } catch (e) {
                    showToast(t("device.renameFailed", { message: e instanceof Error ? e.message : String(e) }));
                  }
                })();
              }}
              aria-label={t("device.renameDeviceAriaLabel")}
              title={t("device.renameDeviceAriaLabel")}
            />
          </div>
        </div>
          <div className="settings-device-header__meta"
            style={{
              fontSize: "var(--fs-xs)",
              color: "var(--ink-3)",
              display: "flex",
              gap: "var(--space-2)",
              flexWrap: "wrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 'var(--space-1)' }}>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "var(--lime)",
                }}
              />
              {t("device.lastSync", { time: formatDateTime(record.updatedAt, i18n.language) })}
            </span>
            <span>{t("device.dataPages", { count: s.dataPageConfig.pages.length })}</span>
            {records.length > 1 && (
              <>
                    <span>{t("device.totalDevices", { count: records.length })}</span>
              </>
            )}
          </div>
        <div className="settings-device-header__actions">
        <IconButton
          variant="ghost"
          icon={<Trash2 size={ICON_SIZE.xs} />}
          onClick={async () => {
            if (!uid || !record) return;
            const ok = await dialog.confirm(
              t("device.deleteDeviceConfirm", { name: record.deviceName || record.deviceId }),
              { destructive: true },
            );
            if (!ok) return;
            void (async () => {
              try {
                await deleteDevice(uid, record.deviceId);
                showToast(t("device.deleteDeviceSuccess"));
                setSelectedDeviceId(null);
              } catch (e) {
                showToast(t("device.deleteDeviceFailed", { message: e instanceof Error ? e.message : String(e) }));
              }
            })();
          }}
          aria-label={t("device.deleteDeviceAriaLabel")}
          title={t("device.deleteDeviceAriaLabel")}
          style={{ color: "var(--rose)" }}
        />
        <IconButton
          variant="ghost"
          icon={<RefreshCw size={ICON_SIZE.xs} />}
          onClick={() => void reload()}
          aria-label={t("device.reload")}
          title={t("device.reload")}
        />
        </div>
      </Card>

      <div style={{ fontSize: "var(--fs-xs)", color: "var(--ink-3)", padding: "0 var(--space-1) var(--space-3)" }}>
        <p style={{ margin: "0 0 var(--space-2)" }}>{t("device.deviceIntroHint")}</p>
        <ul style={{ display: "grid", gap: "var(--space-1-5)", listStyle: "none", margin: 0, padding: 0 }}>
          {([
            ["user", "device.scopeUserTitle"],
            ["device", "device.scopeDeviceTitle"],
            ["mixed", "device.scopeMixedTitle"],
          ] as const).map(([scope, description]) => (
            <li key={scope} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
              <ScopeBadge scope={scope} /> <span>{t(description)}</span>
            </li>
          ))}
        </ul>
      </div>

      {ftpDevices}
      <LocalizedLink to="/coach/condition#thresholds" className="ds-tap-target">{t("device.thresholdSource")}</LocalizedLink>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr",
          gap: "var(--space-3)",
          marginBottom: "var(--space-3)",
        }}
      >
        <EditableCard
          specId="S6-2-1" title={t("device.cardRider")}
          scope="user"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "rider"}
          saving={saving}
          onEdit={() => startEdit("rider")}
          onCancel={cancelEdit}
          onSave={({ broadcast }) =>
            riderDraft
              ? commit(
                  {
                    ftpWatts: riderDraft.ftpWatts,
                    maxHeartRate: riderDraft.maxHeartRate,
                    riderWeightKg: riderDraft.riderWeightKg,
                  },
                  { broadcast },
                )
              : Promise.resolve()
          }
          read={
            <KVList
              rows={[
                { k: "FTP", v: `${s.ftpWatts} W` },
                { k: t("device.fieldMaxHr"), v: `${s.maxHeartRate} bpm` },
                { k: t("device.fieldWeight"), v: `${capDecimals(s.riderWeightKg)} kg` },
              ]}
            />
          }
          edit={riderDraft && <RiderEdit draft={riderDraft} setDraft={setRiderDraft} />}
        />
      </div>

      <div className="settings-device-cards" style={{ display: "grid", gap: 'var(--space-3)' }}>
        <EditableCard
          specId="S6-1-1" title={t("device.cardAuto")}
          scope="user"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "auto"}
          saving={saving}
          onEdit={() => startEdit("auto")}
          onCancel={cancelEdit}
          onSave={({ broadcast }) =>
            autoDraft
              ? commit(
                  {
                    autoPauseSpeedThreshold: autoDraft.autoPauseSpeedThreshold,
                    autoPauseDelaySeconds: autoDraft.autoPauseDelaySeconds,
                    autoLapConfig: {
                      mode: autoDraft.mode,
                      distanceKm: autoDraft.distanceKm,
                      timeMinutes: autoDraft.timeMinutes,
                    },
                  },
                  { broadcast },
                )
              : Promise.resolve()
          }
          read={
            <KVList
              rows={[
                {
                  k: t("device.readAutoPause"),
                  v: `${capDecimals(s.autoPauseSpeedThreshold)} km/h · ${s.autoPauseDelaySeconds}s`,
                },
                { k: t("device.readAutoLapMode"), v: autoLapLabel(s.autoLapConfig.mode) },
                ...(s.autoLapConfig.mode === "DISTANCE"
                  ? [{ k: t("device.readAutoLapDistance"), v: `${capDecimals(s.autoLapConfig.distanceKm)} km` }]
                  : []),
                ...(s.autoLapConfig.mode === "TIME"
                  ? [{ k: t("device.readAutoLapTime"), v: `${s.autoLapConfig.timeMinutes} ${t("device.readAutoLapTimeUnit")}` }]
                  : []),
              ]}
            />
          }
          edit={autoDraft && <AutoEdit draft={autoDraft} setDraft={setAutoDraft} />}
        />

        <EditableCard
          specId="S6-1-2" title={t("device.cardAlert")}
          scope="user"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "alert"}
          saving={saving}
          onEdit={() => startEdit("alert")}
          onCancel={cancelEdit}
          onSave={({ broadcast }) =>
            alertDraft
              ? commit({ alertSettings: alertDraft }, { broadcast })
              : Promise.resolve()
          }
          read={
            <KVList
              rows={s.alertSettings.thresholds.map((th) => ({
                k: alertMetricLabel(th.metric),
                v: th.enabled
                  ? `${th.minValue == null ? "-" : capDecimals(th.minValue)} ~ ${th.maxValue == null ? "-" : capDecimals(th.maxValue)}`
                  : t("device.readAlertOff"),
              }))}
            />
          }
          edit={alertDraft && <AlertEdit draft={alertDraft} setDraft={setAlertDraft} />}
        />

        <EditableCard
          specId="S6-1-3" title={t("device.cardDisplaySound")}
          scope="mixed"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "displaySound"}
          saving={saving}
          onEdit={() => startEdit("displaySound")}
          onCancel={cancelEdit}
          onSave={({ broadcast }) =>
            dsDraft
              ? commit(
                  {
                    screenBrightness: dsDraft.screenBrightness,
                    screenTimeout: dsDraft.screenTimeout,
                    dynamicZoomEnabled: dsDraft.dynamicZoomEnabled,
                    headingLockEnabled: dsDraft.headingLockEnabled,
                    mapType: dsDraft.mapType,
                    soundSettings: {
                      ...s.soundSettings,
                      enabled: dsDraft.soundEnabled,
                      volume: dsDraft.soundVolume,
                    },
                  },
                  { broadcast },
                )
              : Promise.resolve()
          }
          read={
            <KVList
              rows={[
                { k: t("device.readScreenBrightness"), v: screenBrightnessLabel(s.screenBrightness) },
                { k: t("device.readScreenTimeout"), v: screenTimeoutLabel(s.screenTimeout) },
                {
                  k: t("device.readDynamicZoom"),
                  v: s.dynamicZoomEnabled ? t("device.readEnabled") : t("device.readDisabled"),
                },
                {
                  k: t("device.readHeadingLock"),
                  v: s.headingLockEnabled ? t("device.readEnabled") : t("device.readDisabled"),
                },
                { k: t("device.readMapType"), v: mapTypeLabel(s.mapType) },
                { k: t("device.readSound"), v: s.soundSettings.enabled ? t("device.readEnabled") : t("device.readDisabled") },
                {
                  k: t("device.readSoundVolume"),
                  v: `${Math.round(s.soundSettings.volume * 100)}%`,
                },
              ]}
            />
          }
          edit={dsDraft && <DisplaySoundEdit draft={dsDraft} setDraft={setDsDraft} />}
        />

        <EditableCard
          specId="S6-1-4" title={t("device.cardBatteryGps")}
          scope="device"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "batteryGps"}
          saving={saving}
          onEdit={() => startEdit("batteryGps")}
          onCancel={cancelEdit}
          onSave={() =>
            bgDraft
              ? commit({ powerMode: bgDraft.powerMode, gpsMode: bgDraft.gpsMode })
              : Promise.resolve()
          }
          read={
            <KVList
              rows={[
                { k: t("device.readPowerMode"), v: powerModeLabel(s.powerMode) },
                { k: t("device.readGpsMode"), v: gpsModeLabel(s.gpsMode) },
              ]}
            />
          }
          edit={bgDraft && <BatteryGpsEdit draft={bgDraft} setDraft={setBgDraft} />}
        />

        <EditableCard
          specId="S6-1-5" title={t("device.cardNetwork")}
          scope="mixed"
          showBroadcastToggle={records.length > 1}
          isEditing={editingCard === "network"}
          saving={saving}
          onEdit={() => startEdit("network")}
          onCancel={cancelEdit}
          onSave={({ broadcast }) =>
            netDraft ? commit(netDraft, { broadcast }) : Promise.resolve()
          }
          read={
            <KVList
              rows={[
                { k: t("device.readMapTile"), v: networkModeLabel(s.mapTileNetworkMode) },
                { k: t("device.readWeather"), v: networkModeLabel(s.weatherNetworkMode) },
                {
                  k: t("device.readLocationSharing"),
                  v: networkModeLabel(s.locationSharingNetworkMode),
                },
                {
                  k: t("device.readStravaUpload"),
                  v: networkModeLabel(s.stravaUploadNetworkMode),
                },
              ]}
            />
          }
          edit={netDraft && <NetworkEdit draft={netDraft} setDraft={setNetDraft} />}
        />
      </div>

      {/*
        이관 후에는 이 화면이 **기기에 남아 있는 옛 구성**의 보기 전용 창구다 (#1943 §10, #1950).
        여기서 저장하면 기기 설정 문서를 고치는데, 그 값은 더 이상 어떤 자전거의 구성도 아니다 —
        canonical 을 되돌리지도 못하면서 사용자에게는 저장된 것처럼 보인다.
      */}
      <div style={{ marginTop: 'var(--space-3)' }}>
        <LegacyLayoutCard
          uid={uid}
          config={s.dataPageConfig}
          onSave={(next) => commit({ dataPageConfig: next })}
          devices={records.map((r) => ({
            deviceId: r.deviceId,
            label: r.deviceName || r.deviceId,
            config: r.settings.dataPageConfig,
          }))}
          currentDeviceId={record.deviceId}
        />
      </div>

      <div
        className="settings-device-cards"
        style={{
          display: "grid",
          gap: "var(--space-3)",
          marginTop: "var(--space-3)",
        }}
      >
        <SensorPairingCard settings={s} />
        <SoundPathsCard settings={s} />
      </div>
    </>
  );
}

// ── Read-only cards (device-scoped 표시 전용) ───────────────────────────

/** BLE MAC 주소를 마지막 5자만 노출 (식별용, 전체 노출 회피). */
function maskAddress(addr: string | null): string {
  if (!addr) return "";
  const tail = addr.slice(-5);
  return `…${tail}`;
}

function SensorPairingCard({ settings }: { settings: AppSettings }) {
  const { t } = useTranslation("settings");
  const unpaired = t("device.sensorUnpaired");
  function addr(a: string | null) {
    if (!a) return unpaired;
    return maskAddress(a);
  }
  const rows: RowKV[] = [
    { k: t("device.sensorSpeedLabel"), v: addr(settings.savedSpeedSensorAddress) },
    { k: t("device.sensorCadenceLabel"), v: addr(settings.savedCadenceSensorAddress) },
    { k: t("device.sensorHrmLabel"), v: addr(settings.savedHrmSensorAddress) },
    { k: t("device.sensorPowerLabel"), v: addr(settings.savedPowerSensorAddress) },
    { k: t("device.sensorRadarLabel"), v: addr(settings.savedRadarSensorAddress) },
    { k: t("device.sensorDi2Label"), v: addr(settings.savedDi2SensorAddress) },
    { k: t("device.sensorAxsLabel"), v: addr(settings.savedAxsSensorAddress) },
    {
      k: t("device.sensorActionCamLabel"),
      v: settings.savedActionCamAddress
        ? `${settings.savedActionCamType ?? "?"} ${maskAddress(settings.savedActionCamAddress)}`
        : unpaired,
    },
  ];
  return (
    <SettingsCard data-testid="S6-1-6"
      title={
        <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
          {t("device.sensorPairing")}
          <ScopeBadge scope="device" />
        </span>
      }
      dense
    >
      <KVList rows={rows} />
      <div style={{ marginTop: "var(--space-2)", fontSize: "var(--fs-xs)", color: "var(--ink-3)" }}>
        {t("device.sensorPairingHint")}
      </div>
    </SettingsCard>
  );
}

/** 디바이스 로컬 파일 URI 의 basename 만 노출. */
function soundLabel(path: string | null, defaultLabel: string): string {
  if (!path) return defaultLabel;
  const lastSlash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
}

function SoundPathsCard({ settings }: { settings: AppSettings }) {
  const { t } = useTranslation("settings");
  const defaultSound = t("device.soundDefault");
  const ss = settings.soundSettings;
  const rows: RowKV[] = [
    { k: t("device.soundStart"), v: soundLabel(ss.startSoundPath, defaultSound) },
    { k: t("device.soundStop"), v: soundLabel(ss.stopSoundPath, defaultSound) },
    { k: t("device.soundLap"), v: soundLabel(ss.lapSoundPath, defaultSound) },
    { k: t("device.soundClimbStart"), v: soundLabel(ss.climbStartSoundPath, defaultSound) },
    { k: t("device.soundClimbEnd"), v: soundLabel(ss.climbEndSoundPath, defaultSound) },
    { k: t("device.soundRadar"), v: soundLabel(ss.radarSoundPath, defaultSound) },
  ];
  return (
    <SettingsCard data-testid="S6-1-6"
      title={
        <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "var(--space-2)" }}>
          {t("device.soundFiles")}
          <ScopeBadge scope="device" />
        </span>
      }
      dense
    >
      <KVList rows={rows} />
      <div style={{ marginTop: "var(--space-2)", fontSize: "var(--fs-xs)", color: "var(--ink-3)" }}>
        {t("device.soundFilesHint")}
      </div>
    </SettingsCard>
  );
}

/**
 * 기기에 남은 옛 데이터 페이지 구성 (#1943 §10, #1950).
 *
 * 이관 전에는 예전처럼 편집한다. 이관 뒤에는 **읽기 전용**이고, 이 구성을 쓰고 싶으면
 * 자전거로 가져가는 경로만 남긴다 — 자전거별 구성이 진실인 세상에서 기기 구성을 계속 고치면
 * 어느 쪽이 실제로 쓰이는지 사용자가 알 수 없다.
 */
function LegacyLayoutCard({
  uid,
  config,
  onSave,
  devices,
  currentDeviceId,
}: {
  uid: string | null;
  config: DataPageConfig;
  onSave: (next: DataPageConfig) => Promise<void>;
  devices: Array<{ deviceId: string; label: string; config: DataPageConfig }>;
  currentDeviceId: string | null;
}) {
  const { t } = useTranslation("settings");
  const { migrated, loading } = useLayoutAuthority(uid);
  const [importing, setImporting] = useState(false);

  // 판정 전에는 편집을 열지 않는다 — 이관된 계정에서 잠깐 열린 편집이 그대로 저장되면
  // 되돌릴 수 없다. 잠깐 읽기 전용인 쪽이 회복 가능하다.
  if (loading) return <LayoutEditorCard config={config} onSave={onSave} readOnly />;
  if (!migrated) return <LayoutEditorCard config={config} onSave={onSave} />;

  return (
    <SettingsCard data-testid="S6-3-2" title={t("device.legacyLayoutTitle")}>
      <div
        role="status"
        style={{ fontSize: "var(--fs-sm)", color: "var(--ink-2)", marginBottom: "var(--space-2)" }}
        data-testid="legacy-layout-notice"
      >
        {t("device.legacyLayoutMigrated")}
      </div>
      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
        <LocalizedLink
          to="/settings/device?panel=data-pages"
          className={buttonClass({ variant: "ghost", size: "sm", iconOnly: true })}
          data-testid="legacy-layout-open-equipment"
          aria-label={t("device.legacyLayoutOpenEquipment")}
          title={t("device.legacyLayoutOpenEquipment")}
        >
          <span className="ds-btn__icon" aria-hidden><ChevronRight size={ICON_SIZE.xs} /></span>
        </LocalizedLink>
        {!importing && (
          <Button
            variant="ghost"
            size="md"
            onClick={() => setImporting(true)}
            data-testid="legacy-layout-import-open"
          >
            {t("device.legacyImportStart")}
          </Button>
        )}
      </div>
      {importing && (
        <div style={{ marginTop: "var(--space-3)" }}>
          <LegacyLayoutImportWizard
            uid={uid}
            devices={devices}
            initialDeviceId={currentDeviceId}
            onDone={() => setImporting(false)}
          />
        </div>
      )}
      <div style={{ marginTop: "var(--space-3)" }}>
        <LayoutEditorCard config={config} onSave={onSave} readOnly />
      </div>
    </SettingsCard>
  );
}
