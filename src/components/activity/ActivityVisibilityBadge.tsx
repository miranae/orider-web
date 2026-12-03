import { useTranslation } from "react-i18next";
import { Chip } from "../../theme/components";
import { activityVisibilityKeys } from "../../utils/activityVisibility";

export default function ActivityVisibilityBadge({ value }: { value: unknown }) {
  const { t } = useTranslation("common");
  const { name, description } = activityVisibilityKeys(value);
  return <Chip title={description ? t(description) : undefined}>{t(name)}</Chip>;
}
