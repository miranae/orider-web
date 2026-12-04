import { useTranslation } from "react-i18next";
import { Button } from "../theme/components";

export function EmbeddedBackButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation("common");
  return <Button data-testid="K30-3-3" variant="ghost" onClick={onClick}>← {t("button.back")}</Button>;
}
