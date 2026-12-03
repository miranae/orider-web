import { useTranslation } from "react-i18next";
import { Globe, Lock, UserRound, Users } from "lucide-react";
import type { Visibility } from "@shared/types";
import { RadioGroup, Text } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { activityVisibilityKeys, activityVisibilityOptionKeys, activityVisibilityOptions, isActivityVisibility } from "../../utils/activityVisibility";

const icons = { everyone: Globe, followers: UserRound, friends: Users, private: Lock };

interface Props {
  value: unknown;
  includeFollowers?: boolean;
  onChange: (value: Visibility) => void;
  disabled?: boolean;
  hint?: string;
  showDefault?: boolean;
}

export default function ActivityVisibilityPicker({ value, includeFollowers = false, onChange, disabled, hint, showDefault }: Props) {
  const { t } = useTranslation("common");
  const selectable = activityVisibilityOptions(includeFollowers);
  const current = isActivityVisibility(value) ? value : undefined;
  const currentName = t(activityVisibilityKeys(value).name);
  const options = selectable.map(option => {
    const keys = activityVisibilityOptionKeys(option);
    const Icon = icons[option];
    return { value: option, label: t(keys.name), description: t(keys.description), icon: <Icon size={ICON_SIZE.md} /> };
  });

  return (
    <RadioGroup
      legend={showDefault ? t("activityVisibility.defaultValue", { name: currentName }) : t("activityVisibility.title")}
      intro={<>
        {hint && <Text as="p" variant="caption" tone="tertiary">{hint}</Text>}
        {!showDefault && (!current || !selectable.includes(current)) && <Text as="p" variant="bodySmall">{currentName}</Text>}
      </>}
      options={options}
      value={current}
      disabled={disabled}
      onChange={onChange}
    />
  );
}
