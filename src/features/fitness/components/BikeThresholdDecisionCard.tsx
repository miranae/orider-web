import type { FtpHistoryControls } from "../../../hooks/useFtpHistory";
import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { BikeThresholdDecision } from "@shared/training/bikeThresholdDecision";
import type { EstimatedFtpPoint } from "@shared/training/ftpProgression";
import type { FtpHistoryEntry } from "@shared/training/ftpHistory";
import type { BikeThresholdDecisionV2, FtpDeviceReceipt, FtpMutationReceipt } from "@shared/types/threshold";
import { LocalizedLink } from "../../../components/LocalizedLink";
import { Card, Text, buttonClass } from "../../../theme/components";
import FtpProgressionCard from "./FtpProgressionCard";
import BikeFtpDecisionActionPanel from "./BikeFtpDecisionActionPanel";
import { useFirebaseServices } from "../../../contexts/FirebaseServicesContext";
import { ICON_SIZE } from "../../../theme/tokens/icon";

type T = (key: string, values?: Record<string, unknown>) => string;

export default function BikeThresholdDecisionCard({
  decision,
  hasZoneData,
  ftpDecision,
  ftpReceipt,
  ftpDeviceReceipts,
  decisionBusy,
  onAcceptDecision,
  progressionPoints = [],
  ftpHistory = [],
  ftpHistoryControls,
  defaultEvidenceOpen = false,
  inlineEvidence = false,
  stableDetails = false,
  t,
}: {
  decision: BikeThresholdDecision;
  hasZoneData: boolean;
  ftpDecision: BikeThresholdDecisionV2 | null;
  ftpReceipt?: FtpMutationReceipt | null;
  ftpDeviceReceipts?: FtpDeviceReceipt[];
  decisionBusy?: boolean;
  onAcceptDecision: () => void;
  progressionPoints?: EstimatedFtpPoint[];
  ftpHistory?: FtpHistoryEntry[];
  ftpHistoryControls?: FtpHistoryControls;
  defaultEvidenceOpen?: boolean;
  inlineEvidence?: boolean;
  stableDetails?: boolean;
  t: T;
}) {
  const [evidenceOpen, setEvidenceOpen] = useState(defaultEvidenceOpen);
  // FTP 입력·연결 화면은 웹 설정에만 있다 — 앱 임베드에서는 앱 안에서 여는 활동 기록만 남긴다.
  const webResolve = useFirebaseServices().scope !== "embedded";
  const missingPdc = decision.automaticCandidateW == null && decision.cpW == null;
  const evidence = [
    { id: "cp", value: decision.cpW, label: t("thresholdDecision.evidence.cp"), sub: t("thresholdDecision.evidence.cpSub") },
    { id: "twenty", value: decision.recentTwentyMinuteW, label: t("thresholdDecision.evidence.twenty"), sub: t("thresholdDecision.evidence.twentySub") },
    { id: "monthly", value: decision.latestMonthlyEstimate?.ftpW ?? null, label: t("thresholdDecision.evidence.monthly"), sub: decision.latestMonthlyEstimate ? t("thresholdDecision.evidence.monthlySub", { period: decision.latestMonthlyEstimate.period }) : t("thresholdDecision.missing") },
    { id: "tte", value: decision.tteMin, label: t("thresholdDecision.evidence.tte"), sub: t("thresholdDecision.evidence.tteSub") },
  ];

  return (
    <Card variant={inlineEvidence ? "bare" : undefined} padding="none" style={{ marginTop: "var(--space-4)", padding: inlineEvidence ? 0 : "var(--space-5)" }}>
      <Text as="div" variant="caption" style={{ color: "var(--aqua)" }}>{t("thresholdDecision.eyebrow")}</Text>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--space-4)", marginTop: "var(--space-3)" }}>
        <div>
          <Text data-testid="K1-6-1" as="div" variant="caption" tone="secondary">{t("thresholdDecision.activeLabel")}</Text>
          <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-1)" }}>
            <Text variant="dataHero" style={{ color: "var(--lime)" }}>{decision.activeFtpW ?? "—"}</Text>
            {decision.activeFtpW != null && <Text variant="unit">W</Text>}
          </div>
          <Text as="p" variant="bodySmall" tone="secondary" style={{ margin: "var(--space-1) 0 0" }}>{t("thresholdDecision.activeSub")}</Text>
        </div>

        <div style={{ padding: "var(--space-3)", border: "1px solid var(--line-soft)", borderRadius: "var(--r-md)", background: "var(--bg-0)" }}>
          <Text as="div" variant="caption" tone="secondary">{t("thresholdDecision.candidateLabel")}</Text>
          <div style={{ display: "flex", alignItems: "baseline", gap: "var(--space-1)" }}>
            <Text variant="dataLarge" style={{ color: "var(--aqua)" }}>{decision.automaticCandidateW ?? "—"}</Text>
            {decision.automaticCandidateW != null && <Text variant="unit">W</Text>}
          </div>
          <Text as="p" variant="caption" tone="tertiary" style={{ margin: "var(--space-1) 0 var(--space-3)" }}>
            {decision.automaticCandidateW != null
              ? t("thresholdDecision.candidateSub", { count: decision.activityCount })
              : t("thresholdDecision.noCandidate")}
          </Text>
          <Text as="p" variant="caption" tone="secondary" style={{ margin: 0 }}>
            {t("thresholdDecision.modelOnly")}
          </Text>
        </div>
      </div>

      <BikeFtpDecisionActionPanel
        decision={ftpDecision}
        receipt={ftpReceipt}
        deviceReceipts={ftpDeviceReceipts}
        busy={decisionBusy}
        onAccept={onAcceptDecision}
      />

      {!inlineEvidence && <button data-testid="K1-6-3"
        type="button"
        aria-expanded={evidenceOpen}
        aria-controls="bike-threshold-evidence"
        onClick={() => setEvidenceOpen((value) => !value)}
        style={{ minHeight: 44, width: "100%", marginTop: "var(--space-4)", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 var(--space-3)", border: "1px solid var(--line-soft)", borderRadius: "var(--r-md)", background: "var(--bg-1)", color: "var(--ink-1)" }}
      >
        <Text as="span" variant="label">{t("thresholdDecision.evidenceToggle")}</Text>
        {evidenceOpen ? <ChevronUp size={ICON_SIZE.md} aria-hidden /> : <ChevronDown size={ICON_SIZE.md} aria-hidden />}
      </button>}
      {inlineEvidence && <Text as="h3" variant="subtitle" style={{ marginTop: "var(--space-4)" }}>{t("thresholdDecision.evidenceToggle")}</Text>}
      <div id="bike-threshold-evidence" hidden={!inlineEvidence && !evidenceOpen} style={{ marginTop: "var(--space-2)" }}>
        {evidence.map((item) => (
          <div key={item.id} style={{ minHeight: 44, display: "grid", gridTemplateColumns: "minmax(120px, 1fr) auto", alignItems: "center", gap: "var(--space-3)", padding: "var(--space-2) var(--space-3)", borderBottom: "1px solid var(--line-soft)" }}>
            <div>
              <Text as="div" variant="label">{item.label}</Text>
              <Text as="div" variant="caption" tone="tertiary">{item.sub}</Text>
            </div>
            <Text variant="mono">{item.value != null ? `${item.value}${item.id === "tte" ? t("thresholdDecision.minuteUnit") : " W"}` : "—"}</Text>
          </div>
        ))}
        <FtpProgressionCard
          points={progressionPoints}
          history={ftpHistory} historyControls={ftpHistoryControls}
          currentFtpW={decision.activeFtpW}
          breakthrough={null}
          embedded
          stableSelection={stableDetails}
          showHistory={inlineEvidence}
        />
      </div>

      {((webResolve && (decision.activeFtpW == null || missingPdc)) || !hasZoneData) && (
        <div style={{ marginTop: "var(--space-4)", display: "grid", gap: "var(--space-2)" }}>
          <Text as="div" variant="caption">{t("thresholdDecision.actionsTitle")}</Text>
          {webResolve && decision.activeFtpW == null && <ActionLink specId="K1-6-4" to="/coach/condition?sport=bike#thresholds" label={t("thresholdDecision.action.setFtp")} />}
          {/* 파워 기록은 활동 목록이 아니라 연결 화면에서 들여온다. */}
          {webResolve && missingPdc && <ActionLink specId="K1-6-5" to="/settings/connections" label={t("thresholdDecision.action.addPowerRide")} />}
          {!hasZoneData && <ActionLink specId="K1-6-5" to="/athlete/me/activities" label={t("thresholdDecision.action.addZoneData")} />}
        </div>
      )}
    </Card>
  );
}

function ActionLink({ to, label, specId }: { to: string; label: string; specId: string }) {
  return (
    <LocalizedLink data-testid={specId} to={to} className={buttonClass({ variant: "secondary", size: "sm" })} style={{ minHeight: 44, justifyContent: "flex-start" }}>
      {label}
    </LocalizedLink>
  );
}
