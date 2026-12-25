import { Map as MapIcon, Radio } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../theme/components";
import { ICON_SIZE } from "../../../theme/tokens/icon";

export default function ObserverSwitch({ on, onChange }: { on: boolean; onChange: (next: boolean) => void }) {
  const { t } = useTranslation("event");
  return <Button type="button" size="sm" variant="secondary" data-testid="event-observer-switch"
    leadingIcon={on ? <MapIcon size={ICON_SIZE.sm} /> : <Radio size={ICON_SIZE.sm} />} onClick={() => onChange(!on)}>
    {t(on ? "observer.close" : "observer.open")}
  </Button>;
}
