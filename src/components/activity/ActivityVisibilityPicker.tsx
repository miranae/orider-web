import { useId, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Globe, Lock, UserRound, Users } from "lucide-react";
import type { Visibility } from "@shared/types";
import { Stack, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { activityVisibilityKeys, activityVisibilityOptionKeys, activityVisibilityOptions, isActivityVisibility } from "../../utils/activityVisibility";
import "./activity-visibility-picker.css";

const icons = { everyone: Globe, followers: UserRound, friends: Users, private: Lock };

interface Props {
  value: unknown;
  includeFollowers?: boolean;
  onChange: (value: Visibility) => void;
  disabled?: boolean;
  hint?: string;
  showDefault?: boolean;
}

function selectEndpoint(event: KeyboardEvent<HTMLFieldSetElement>) {
  if (event.key !== "Home" && event.key !== "End") return;
  if (!(event.target instanceof HTMLInputElement) || event.target.type !== "radio") return;
  const radios = event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="radio"]:enabled');
  const radio = event.key === "Home" ? radios[0] : radios[radios.length - 1];
  if (!radio) return;
  event.preventDefault();
  radio.focus();
  radio.click();
}

export default function ActivityVisibilityPicker({ value, includeFollowers = false, onChange, disabled, hint, showDefault }: Props) {
  const { t } = useTranslation("common");
  const id = useId();
  const options = activityVisibilityOptions(includeFollowers);
  const currentName = t(activityVisibilityKeys(value).name);

  return (
    <fieldset className="activity-visibility-picker" disabled={disabled} onKeyDown={selectEndpoint}>
      <Text as="legend" variant="bodyMedium" weight={600}>{showDefault ? t("activityVisibility.defaultValue", { name: currentName }) : t("activityVisibility.title")}</Text>
      <Stack gap="var(--space-2)">
        {hint && <Text as="p" variant="caption" tone="tertiary">{hint}</Text>}
        {!showDefault && (!isActivityVisibility(value) || !options.includes(value)) && (
          <Text as="p" variant="bodySmall">{currentName}</Text>
        )}
        {options.map(option => {
          const nameId = `${id}-${option}-name`;
          const descriptionId = `${id}-${option}-description`;
          const keys = activityVisibilityOptionKeys(option);
          const Icon = icons[option];
          return (
            <label className="activity-visibility-option" key={option}>
              <Icon size={ICON_SIZE.md} aria-hidden="true" />
              <span className="activity-visibility-option__copy">
                <Text id={nameId} variant="bodySmall" weight={600}>{t(keys.name)}</Text>
                <Text id={descriptionId} variant="caption" tone="tertiary">{t(keys.description)}</Text>
              </span>
              <input type="radio" name={id} value={option} checked={value === option}
                aria-labelledby={nameId} aria-describedby={descriptionId} onChange={() => onChange(option)} />
            </label>
          );
        })}
      </Stack>
    </fieldset>
  );
}
