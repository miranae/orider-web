import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Download, ExternalLink, Pencil, Trash2 } from "lucide-react";
import type { Visibility } from "@shared/types";
import ActivityVisibilityPicker from "./ActivityVisibilityPicker";
import Modal from "../Modal";
import { LocalizedLink } from "../LocalizedLink";
import { Button, buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";

interface Props {
  open: boolean;
  canManage: boolean;
  shareAction?: ReactNode;
  stravaActivityUrl?: string | null;
  activityId: string;
  visibility: Visibility;
  onClose: () => void;
  onExport: () => void;
  onDelete: () => void;
  onVisibilityChange: (visibility: Visibility) => Promise<void>;
}

/** 활동 도구를 모으고 소유자에게만 수정·공개범위·삭제를 제공한다. */
export default function ActivityManagementModal({ open, canManage, shareAction, stravaActivityUrl, activityId, visibility, onClose, onExport, onDelete, onVisibilityChange }: Props) {
  const { t } = useTranslation("activity");
  const [saving, setSaving] = useState(false);

  const saveVisibility = async (value: Visibility) => {
    if (saving || value === visibility) return;
    setSaving(true);
    try {
      await onVisibilityChange(value);
    } finally {
      setSaving(false);
    }
  };

  return <Modal open={open} onClose={onClose} title={t("page.management.title")} maxWidth="max-w-sm" busy={saving} portalClassName="activity-management-dialog">
    <div className="activity-management-content">
      <fieldset className="activity-management-actions" disabled={saving}>
        {shareAction}
        {stravaActivityUrl && <a href={stravaActivityUrl} referrerPolicy="no-referrer" className={buttonClass({ variant: "ghost", className: "activity-management-row" })} aria-disabled={saving || undefined} tabIndex={saving ? -1 : undefined} onClick={event => { if (saving) event.preventDefault(); else onClose(); }}>
          <ExternalLink size={ICON_SIZE.md} aria-hidden="true" /><span>{t("stravaSummary.view")}</span>
        </a>}
        {canManage && <LocalizedLink to={`/activity/${activityId}/edit`} className={buttonClass({ variant: "ghost", className: "activity-management-row" })} aria-disabled={saving || undefined} tabIndex={saving ? -1 : undefined} onClick={event => { if (saving) event.preventDefault(); else onClose(); }}>
          <Pencil size={ICON_SIZE.md} aria-hidden="true" /><span>{t("page.management.edit")}</span>
        </LocalizedLink>}
        <Button variant="ghost" className="activity-management-row" disabled={saving} onClick={onExport} leadingIcon={<Download size={ICON_SIZE.md} aria-hidden="true" />}>{t("tab.export")}</Button>
      </fieldset>
      {canManage && <ActivityVisibilityPicker value={visibility} includeFollowers disabled={saving}
        hint={t("page.management.visibilityHint")} onChange={value => void saveVisibility(value)} />}
      {canManage && <div className="activity-management-danger">
        <Button variant="ghost" className="activity-management-row activity-management-row--danger" disabled={saving} onClick={onDelete} leadingIcon={<Trash2 size={ICON_SIZE.md} aria-hidden="true" />}>{t("page.delete")}</Button>
      </div>}
    </div>
  </Modal>;
}
