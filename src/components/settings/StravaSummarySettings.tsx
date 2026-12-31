import { useEffect, useId, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { useTranslation } from "react-i18next";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import type { NarrativeLang } from "../../hooks/useActivityNarrative";
import { RefreshCw } from "lucide-react";
import { Checkbox, IconButton, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";

interface Settings { enabled: boolean; lang: NarrativeLang }

/** 연결된 계정별 key로 마운트하여 이전 계정의 조회·저장 응답을 버린다. */
export default function StravaSummarySettings({ connected }: { connected: boolean }) {
  return connected ? <ConnectedSettings /> : <SummaryCheckbox disabled checked={false} />;
}

function SummaryCheckbox({ disabled, checked, onChange, children }: {
  disabled: boolean; checked: boolean; onChange?: (enabled: boolean) => void; children?: React.ReactNode;
}) {
  const { t } = useTranslation("activity");
  const id = useId();
  const label = t("stravaSummary.automatic");
  return (
    <div data-testid="S2-1-3" style={{ gridColumn: "1 / -1" }}>
      <div className="flex items-center" title={t("stravaSummary.automaticHint")}>
        <Checkbox id={id} aria-label={label} aria-description={t("stravaSummary.automaticHint")}
          checked={checked} disabled={disabled} onChange={event => onChange?.(event.currentTarget.checked)} />
        <label htmlFor={id} style={{ fontSize: "var(--fs-sm)", color: disabled ? "var(--ink-3)" : "var(--ink-0)", cursor: disabled ? "default" : "pointer" }}>{label}</label>
        {children}
      </div>
    </div>
  );
}

function ConnectedSettings() {
  const { t } = useTranslation("activity");
  const { functions, ensureAppCheckReady } = useFirebaseServices();
  const active = useRef(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        await ensureAppCheckReady();
        if (cancelled) return;
        const response = await httpsCallable<Record<string, never>, Settings>(functions, "stravaSummarySettings")({});
        if (!cancelled) setSettings(response.data);
      } catch { if (!cancelled) setMessage("settingsError"); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; active.current = false; };
  }, [functions, ensureAppCheckReady, reloadKey]);

  const save = async (enabled: boolean) => {
    if (!settings || saving) return;
    setSaving(true);
    setMessage(null);
    try {
      await ensureAppCheckReady();
      if (!active.current) return;
      const response = await httpsCallable<{ enabled: boolean; lang: NarrativeLang }, Settings>(functions, "stravaSummarySettings")({ enabled, lang: settings.lang });
      if (active.current) { setSettings(response.data); setMessage(enabled ? "autoEnabled" : "autoDisabled"); }
    } catch { if (active.current) setMessage("settingsError"); }
    finally { if (active.current) setSaving(false); }
  };

  return (
    <>
      <SummaryCheckbox checked={settings?.enabled ?? false} disabled={loading || saving || !settings} onChange={save}>
        {!loading && !settings && (
          <IconButton variant="ghost" icon={<RefreshCw size={ICON_SIZE.xs} />}
            onClick={() => { setMessage(null); setReloadKey((key) => key + 1); }}
            aria-label={t("stravaSummary.loadSettings")} title={t("stravaSummary.loadSettings")} />
        )}
      </SummaryCheckbox>
      {message && <div style={{ gridColumn: "1 / -1" }}><Text as="p" variant="caption" tone="tertiary" role="status">{t(`stravaSummary.${message}`)}</Text></div>}
    </>
  );
}
