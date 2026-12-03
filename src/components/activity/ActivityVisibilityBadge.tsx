import { useTranslation } from "react-i18next";
import { Chip } from "../../theme/components";
import { activityVisibilityKeys } from "../../utils/activityVisibility";

export default function ActivityVisibilityBadge({ value }: { value: unknown }) {
  const { t } = useTranslation("common");
  const label = t(activityVisibilityKeys(value).name);
  return <Chip title={label}>{label}</Chip>;
}
