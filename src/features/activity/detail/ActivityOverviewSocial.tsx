import { ActivityCoverPhotoControl } from "./ActivityCoverPhotoControl";
import type { PublicActivityReceipt } from "../../../services/publicActivityDetailCache";
import { NativeActivityPhotoImage } from "../../../components/activity/NativeActivityPhotoImage";
import { useNativeActivityPhoto } from "../../../hooks/useNativeActivityPhoto";
import { isNativePhotoReference, isLegacyActivityPhotoUrl, type NativePhotoReference } from "../../../services/nativeActivityPhoto";
import { ICON_SIZE } from '../../../theme/tokens/icon';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import ActivityFeedVideo from "../../../components/activity/ActivityFeedVideo";
import { MapPin, Trash2, Play, EyeOff, ImagePlus } from "lucide-react";
import { providerPhotoIdOf } from "./providerPhotoVisibility";
import type { Activity } from "@shared/types";
import Avatar from "../../../components/Avatar";
import { LocalizedLink as Link } from "../../../components/LocalizedLink";
import { Button, IconButton, MediaViewer, Text } from "../../../theme/components";
import { segmentHistoryPath } from "../../segments/segmentHistoryNavigation";
import "./activity-overview-social.css";

export interface OverviewPhoto { id: string; url: string; nativePhoto?: NativePhotoReference; caption?: string | null; location?: [number, number] | null; uploadId?: string; ownerId?: string; kind?: "video"; videoUrl?: string; durationSeconds?: number }
export interface OverviewAchievement { id: string; segmentId: string; name: string; badge: string; time: string; effortId?: number }
interface Props {
  activityId: string; memo: string | null; memoMono?: boolean; memoGeneratedAt?: number; memoLoading?: boolean; memoError?: boolean; photosKnown?: boolean; memoTruncated?: boolean; photos: OverviewPhoto[]; totalPhotos: number;
  companions: Activity[]; achievements: OverviewAchievement[];
  coverPhotoId?: string | null; coverReceipt?: PublicActivityReceipt; canChooseCover?: boolean; owner: boolean; viewerId?: string; uploading: boolean; canUpload: boolean;
  loadingPhotos: boolean; photoError?: string | null; canLoadPhotos: boolean;
  onSignIn?: () => void; onLoadPhotos: () => void; onUpload: () => void; onDelete: (id: string) => void; onLocate: (location: [number, number]) => void;
  onShowResults: () => void;
  prioritizeResults?: boolean;
  /** 주인: Strava 에서 가져온 사진을 O-Rider 화면에서 숨긴다(Strava 원본은 그대로). */
  onHideProviderPhoto?: (providerPhotoId: string) => void;
  /** 주인: 숨긴 Strava 사진 수와 다시 보이기. */
  hiddenProviderCount?: number;
  onRestoreProviderPhotos?: () => void;
  providerPhotoBusy?: boolean;
  /** 주인: 메모 보기를 연필 편집기로 감싼다(제목 편집과 같은 자리 편집). */
  renderMemo?: (view: ReactNode) => ReactNode;
}
const safeImage = (url: string) => { try { const value = new URL(url); return value.protocol === "https:" && !isLegacyActivityPhotoUrl(url) && !value.username && !value.password; } catch { return false; } };

/** Overview-only composition; all content and mutations retain their existing parent authority. */
export default function ActivityOverviewSocial(props: Props) {
  const { t } = useTranslation("activity");
  const { activityId, memo, photos, companions, achievements } = props;
  // 콜백 ref(state): 메모 편집을 마치고 문단이 다시 붙을 때도 넘침 측정을 다시 한다.
  const [memoParagraph, setMemoParagraph] = useState<HTMLElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const selectionScope = JSON.stringify([activityId, props.viewerId]);
  const [selection, setSelection] = useState<{ scope: string; id: string | null } | null>(null);
  const selected = selection?.scope === selectionScope ? selection.id : null;
  const setSelected = useCallback((id: string | null) => setSelection({ scope: selectionScope, id }), [selectionScope]);
  const safePhotos = useMemo(() => photos.filter(photo => isNativePhotoReference(photo.nativePhoto) || safeImage(photo.url)).sort((a, b) => {
    const selectedCover = (item: OverviewPhoto) => props.owner && item.ownerId === props.viewerId && !!props.coverPhotoId && item.nativePhoto?.photoId === props.coverPhotoId;
    return Number(selectedCover(b)) - Number(selectedCover(a));
  }), [photos, props.owner, props.viewerId, props.coverPhotoId]);
  const index = safePhotos.findIndex(photo => photo.id === selected);
  const photo = safePhotos[index];
  const nativePreview = useNativeActivityPhoto(photo?.nativePhoto);
  const previewUrl = photo?.nativePhoto ? nativePreview.url : photo?.url;
  const playable = (item: OverviewPhoto) => item.kind === "video" && !!item.videoUrl && safeImage(item.videoUrl) && !item.nativePhoto;
  const total = Math.max(props.totalPhotos, safePhotos.length);
  // 주인 업로드 타일이 사진 칸 하나를 차지한다: 미리보기는 4장까지, 남은 수는 넷째 칸에 표시.
  const addTile = props.owner && props.canUpload;
  const previewLimit = addTile ? 4 : 5;
  const previews = safePhotos.slice(0, previewLimit);
  useEffect(() => {
    if (expanded) return;
    const paragraph = memoParagraph;
    if (!paragraph) { setOverflowing(false); return; }
    const measure = () => setOverflowing(paragraph.scrollHeight > paragraph.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure); observer.observe(paragraph);
    return () => observer.disconnect();
  }, [memo, expanded, memoParagraph]);
  useEffect(() => { setExpanded(false); setSelected(null); }, [activityId, props.viewerId, setSelected]);
  const load = () => { if (props.canLoadPhotos && !props.loadingPhotos) props.onLoadPhotos(); };
  const results = (achievements.length > 0 && <div className="activity-overview-results">
      <section className="activity-overview-achievements" aria-label={t("page.topResults")}>
        <div className="activity-overview-section-heading"><Text as="h2" variant="bodyMedium" weight={600}>{t("page.topResults")}</Text>{achievements.length > 0 && <Button variant="ghost" size="sm" onClick={props.onShowResults}>{t("overviewSocial.allResults")}</Button>}</div>
        {<ul>{achievements.slice(0, 3).map(result => <li key={result.id}><span className="activity-overview-result-badge">{result.badge}</span><div><Link to={segmentHistoryPath(result.segmentId, result.effortId, activityId)}>{result.name}</Link><Text as="p" variant="caption" tone="secondary">{result.time}</Text></div></li>)}</ul>}
      </section>
    </div>);
  return <section className="activity-overview-social" data-has-results={achievements.length > 0} aria-label={t("overviewSocial.title")}>
    {props.prioritizeResults && results}
    <div className="activity-overview-story">
      {(props.renderMemo ?? (view => view))(memo?.trim() ? <div className="activity-overview-memo">
        <Text as="p" variant="body" ref={setMemoParagraph} mono={props.memoMono} className={expanded ? undefined : "activity-overview-memo--collapsed"}>{memo}</Text>
        {props.memoGeneratedAt != null && <Text as="p" variant="caption" tone="secondary">{t("overviewSocial.memoSnapshot", { date: new Date(props.memoGeneratedAt).toLocaleString() })}</Text>}
        {overflowing && <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{t(expanded ? "card.memoLess" : "card.memoMore")}</Button>}
        {props.memoTruncated && <Text as="p" variant="caption" tone="secondary">{t("overviewSocial.memoPartial")}</Text>}
      </div> : <Text as="p" variant="bodyMedium" tone="tertiary" role={props.memoLoading ? "status" : undefined}>{t(props.memoLoading ? "detail.loadingData" : props.memoError ? "overviewSocial.memoUnavailable" : "overviewSocial.noMemo")}</Text>)}
      <div className={`activity-overview-photos${previews.length === 0 ? " activity-overview-photos--empty" : ""}`} style={previews.length ? { gridTemplateColumns: `repeat(${previews.length + Number(addTile)}, minmax(0, 1fr))` } : undefined} aria-label={t("page.photos")}>
        {previews.map((item, position) => <div className="activity-overview-photo" key={item.id}>
          <button type="button" className="activity-overview-photo-open"
            aria-label={t("overviewSocial.openPhoto", { index: position + 1, count: total })}
            onClick={() => { setSelected(item.id); if (total > safePhotos.length) load(); }}>
            {item.nativePhoto ? <NativeActivityPhotoImage nativePhoto={item.nativePhoto} alt={item.caption ?? ""} loading="lazy" /> : <img src={item.url} alt={item.caption ?? ""} loading="lazy" />}
            {position === previewLimit - 1 && total > previewLimit && <span className="activity-overview-photo-more">+{total - previewLimit + 1}</span>}
          </button>
          {playable(item) && <>
            {item.durationSeconds != null && <span className="activity-feed-video-time">{Math.floor(item.durationSeconds / 60)}:{String(Math.floor(item.durationSeconds % 60)).padStart(2, "0")}</span>}
            <span className="activity-feed-video-play"><IconButton variant="neutral" size="sm" aria-label={t("card.videoPlay")} icon={<Play size={ICON_SIZE.md} />}
              onClick={() => { setSelected(item.id); if (total > safePhotos.length) load(); }} /></span>
          </>}
        </div>)}
        {addTile && <div className={previews.length ? "activity-overview-photo activity-overview-photo-add" : undefined}>
          <IconButton variant="ghost" size={previews.length ? "md" : "sm"} icon={<ImagePlus size={previews.length ? ICON_SIZE.lg : ICON_SIZE.sm} />} loading={props.uploading} onClick={props.onUpload}
            aria-label={t("page.addPhoto")} title={t("page.addPhoto")} />
        </div>}
      </div>
      {!safePhotos.length && !props.photoError && (props.loadingPhotos || total > 0 || props.photosKnown === false) && <Text as="p" variant="bodySmall" tone="tertiary" role={props.loadingPhotos ? "status" : undefined}>{t(props.loadingPhotos ? "detail.loadingData" : total > 0 || props.photosKnown === false ? "overviewSocial.photosPending" : "overviewSocial.noPhotos")}</Text>}
      <div className="activity-overview-photo-actions">
        {(total > safePhotos.length || props.photosKnown === false) && props.canLoadPhotos && <Button variant="ghost" size="sm" disabled={props.loadingPhotos} onClick={load}>{t(props.loadingPhotos ? "detail.loadingData" : "overviewSocial.loadPhotos")}</Button>}
        {(total > safePhotos.length || props.photosKnown === false) && !props.canLoadPhotos && props.onSignIn && <Button variant="ghost" size="sm" onClick={props.onSignIn}>{t("overviewSocial.signInPhotos")}</Button>}
        {props.owner && !!props.hiddenProviderCount && props.onRestoreProviderPhotos && <Button variant="ghost" size="sm" disabled={props.providerPhotoBusy} onClick={props.onRestoreProviderPhotos}>{t("overviewSocial.restoreProviderPhotos", { count: props.hiddenProviderCount })}</Button>}
      </div>
      {props.photoError && <div role="alert"><Text as="p" variant="bodySmall">{t("overviewSocial.photoError")}</Text>{props.canLoadPhotos && <Button variant="ghost" size="sm" onClick={load}>{t("page.retry")}</Button>}</div>}
      {companions.length > 0 && <div className="activity-overview-companions">
        <Text as="h2" variant="bodySmall" weight={600}>{t("page.coRiders", { count: companions.length })}</Text>
        {<div className="activity-overview-companion-list">{companions.map(rider => <Link key={rider.id} to={`/activity/${rider.id}`} aria-label={rider.nickname}><Avatar size="sm" name={rider.nickname} imageUrl={rider.profileImage}  /><Text variant="caption">{rider.nickname}</Text></Link>)}</div>}
      </div>}
    </div>
    {!props.prioritizeResults && results}
    {photo?.nativePhoto && !previewUrl && <Text as="p" role="status">{t(nativePreview.error ? "publicDetail.photosFailed" : "detail.loadingData")}</Text>}
    {photo?.nativePhoto && nativePreview.error != null && <Button size="sm" onClick={nativePreview.retry}>{t("page.retry")}</Button>}
    <MediaViewer media={photo && playable(photo) ? <div className="activity-overview-video-viewer"><ActivityFeedVideo key={`${activityId}:${props.viewerId ?? "guest"}:${photo.id}:${photo.videoUrl}`} media={{ ...photo, caption: photo.caption ?? null }} expanded startPlaying /></div> : undefined} open={!!photo} item={photo && previewUrl ? { id: photo.id, url: previewUrl, alt: photo.caption ?? t("page.photoPreview"), caption: photo.caption } : undefined}
      label={t("page.photos")} position={`${index + 1} / ${total}`} onClose={() => setSelected(null)}
      labels={{ previous: t("overviewSocial.previousPhoto"), next: t("overviewSocial.nextPhoto"), zoomIn: t("overviewSocial.zoomIn"), zoomOut: t("overviewSocial.zoomOut"), close: t("overviewSocial.closeViewer") }}
      onPrevious={index > 0 ? () => setSelected(safePhotos[index - 1]!.id) : safePhotos.length > 1 && safePhotos.length >= total && props.photosKnown !== false ? () => setSelected(safePhotos[safePhotos.length - 1]!.id) : undefined}
      onNext={index < safePhotos.length - 1 ? () => setSelected(safePhotos[index + 1]!.id) : safePhotos.length > 1 && safePhotos.length >= total && props.photosKnown !== false ? () => setSelected(safePhotos[0]!.id) : undefined}
      footer={<>
        <div className="activity-overview-viewer-controls">
          {photo?.location && <IconButton variant="ghost" icon={<MapPin size={ICON_SIZE.md} />} aria-label={t("page.photoMapFocus")} onClick={() => { props.onLocate(photo.location!); setSelected(null); }} />}
          {photo?.uploadId && photo.ownerId === props.viewerId && <IconButton variant="danger" icon={<Trash2 size={ICON_SIZE.md} />} aria-label={t("page.delete")} onClick={() => props.onDelete(photo.uploadId!)} />}
          {props.owner && props.onHideProviderPhoto && photo && providerPhotoIdOf(photo) && <IconButton variant="ghost" icon={<EyeOff size={ICON_SIZE.md} />} disabled={props.providerPhotoBusy}
            aria-label={t("overviewSocial.hideProviderPhoto")} title={t("overviewSocial.hideProviderPhoto")} onClick={() => { props.onHideProviderPhoto!(providerPhotoIdOf(photo)!); setSelected(null); }} />}
          {props.canChooseCover && props.owner && props.viewerId && photo?.nativePhoto && photo.ownerId === props.viewerId && <ActivityCoverPhotoControl
            key={`${activityId}:${props.viewerId}`} activityId={activityId} photoId={photo.nativePhoto.photoId} receipt={props.coverReceipt} />}
          {total > safePhotos.length && props.canLoadPhotos && <Button variant="ghost" size="sm" disabled={props.loadingPhotos} onClick={load}>{t(props.photoError ? "page.retry" : props.loadingPhotos ? "detail.loadingData" : "overviewSocial.loadPhotos")}</Button>}
        </div>
        {props.loadingPhotos && <Text as="p" variant="bodySmall" role="status">{t("detail.loadingData")}</Text>}
        {props.photoError && <Text as="p" variant="bodySmall" role="alert">{t("overviewSocial.photoError")}</Text>}
      </>} />
  </section>;
}
