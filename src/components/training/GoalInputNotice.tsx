import { FOCUS_TARGETS, thresholdSettingsHref } from "../../services/focusTarget";
import type { Goal } from "@shared/types/goal";
import { useTranslation } from "react-i18next";
import { LocalizedLink } from "../LocalizedLink";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";

/** 종목별로 가정값을 대신할 기준값 칸. */
const INTENSITY_FOCUS = { bike: FOCUS_TARGETS.ftp, run: FOCUS_TARGETS.thresholdPace, swim: FOCUS_TARGETS.css } as const;

/** 가정값 수치와 같은 위치에 칩과 입력 행동 하나를 함께 둔다. */
export function GoalInputNotice({ assumed, estimated = false, baseline = false, discipline = "bike" }: {
  assumed: boolean; estimated?: boolean; baseline?: boolean; discipline?: "bike" | "run" | "swim";
}) {
  const { t } = useTranslation("training");
  // 기준값 칸은 웹 설정에만 있다 — 앱 임베드에서는 근거만 보인다.
  const webResolve = useFirebaseServices().scope !== "embedded";
  if (!assumed && !estimated && !baseline) return null;
  return <div data-testid="goal-input-source" style={{ fontSize: "var(--fs-xs)", color: "var(--ink-2)", marginBlock: "var(--space-2)" }}>
    <span>{t(baseline ? "assumptions.baseline" : assumed ? "assumptions.chip" : "assumptions.estimated")}</span>
    {baseline && assumed && <> · <span>{t("assumptions.chip")}</span></>}
    {assumed && <> · <span>{t("assumptions.basis")}</span></>}
    {webResolve && <> · <LocalizedLink to={thresholdSettingsHref(discipline, INTENSITY_FOCUS[discipline])}>{t("assumptions.confirm")}</LocalizedLink></>}
  </div>;
}

export function GoalSourceNotice({ goal, discipline }: { goal: Goal | null; discipline: "bike" | "run" | "swim" }) {
  if (!goal) return null;
  const sources = goal.planInputSources ?? goal.snapshot;
  const intensity = discipline === "bike" ? sources?.ftpSource : discipline === "run" ? sources?.thresholdPaceSource : sources?.cssSource;
  return <GoalInputNotice discipline={discipline} baseline={goal.assumedBaseline} assumed={intensity === "assumed" || discipline === "bike" && sources?.weightSource === "assumed"}
    estimated={intensity === "pdc_estimate"} />;
}
