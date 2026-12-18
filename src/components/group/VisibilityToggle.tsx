import { handleGroupChoiceKey } from "../../features/group/groupControlKeys";
import { useTranslation } from "react-i18next";
import { Button } from "../../theme/components";

interface VisibilityToggleProps {
  value: "public" | "private";
  onChange: (value: "public" | "private") => void;
}

/** 설명 없는 짧은 두 값이라 RadioGroup 대신 같은 화면의 클럽 종류·가입 승인과 같은 선택 버튼을 쓴다. */
export default function VisibilityToggle({ value, onChange }: VisibilityToggleProps) {
  const { t } = useTranslation("group");
  return (
    <div role="radiogroup" aria-label={t("settings.visibilityLabel")} onKeyDown={event=>handleGroupChoiceKey(event,"radio")} className="flex items-center flex-wrap" style={{ gap: "var(--space-1-5)" }}>
      {(["private", "public"] as const).map((option) => {
        const active = value === option;
        return (
          <Button key={option} role="radio" aria-checked={active} tabIndex={active ? 0 : -1}
            onClick={() => onChange(option)} variant="secondary" size="sm" touchHeight
            style={{ background: active ? "var(--bg-3)" : "transparent", color: active ? "var(--ink-0)" : "var(--ink-3)", fontWeight: active ? 600 : 400 }}
          >
            {t(`create.visibility.${option}`)}
          </Button>
        );
      })}
    </div>
  );
}
