import { useCallback, useEffect, useRef, useState } from "react";
import ActivityRouteThumbnail, { type MapThumbnailVariant } from "../../components/activity/ActivityRouteThumbnail";
import { ActivityPublicAccess, type ActivityPublicAccessState } from "../../features/activity/detail/ActivityPublicAccess";
import ActivityPage from "../../pages/ActivityPage";
import type { PublicActivitySessionOptions } from "../../hooks/usePublicActivitySession";

/** Embedded and web links share the existing activity detail presentation. */
export default function PublicActivitySurface(props: PublicActivitySessionOptions & { thumbnailOnly?: boolean; thumbnailShape?: MapThumbnailVariant }) {
  // 테마 변경 등으로 onReady 가 새로 만들어져도 앱에는 완료를 한 번만 보낸다.
  const settledOnce = useRef(false);
  const onReady = useRef(props.onReady);
  useEffect(() => { onReady.current = props.onReady; });
  // 앱이 다시 시도(retryKey 변경)하면 새 완료 신호를 보낼 수 있게 한다.
  useEffect(() => { settledOnce.current = false; }, [props.retryKey]);
  const settle = useCallback(() => {
    if (settledOnce.current) return;
    settledOnce.current = true;
    onReady.current();
  }, []);
  if (props.thumbnailOnly) {
    return <ActivityPublicAccess {...props} onReady={ignoreDetailReady}>{access =>
      <EmbeddedThumbnail {...access} shape={props.thumbnailShape} onSettled={settle} />
    }</ActivityPublicAccess>;
  }
  return <ActivityPage publicAccess={props} />;
}

function ignoreDetailReady() {}

function EmbeddedThumbnail({ model, session, shape, onSettled }: ActivityPublicAccessState & {
  shape?: MapThumbnailVariant; onSettled: () => void;
}) {
  const { mapFresh, verifiedMap, client } = session;
  const { activity, accessRevision } = model;
  const [mountedRevision, setMountedRevision] = useState<string | undefined>(undefined);
  useEffect(() => { if (mapFresh) setMountedRevision(accessRevision); }, [accessRevision, mapFresh]);
  // ActivityPublicAccess hides this subtree during revalidation. Keeping the verified card mounted
  // preserves its live map subscriptions while an already-verified tab is briefly hidden.
  if (!mapFresh && (mountedRevision === undefined || mountedRevision !== accessRevision)) return null;
  const preview = verifiedMap?.client === client && verifiedMap.activityId === activity?.id ? verifiedMap.value : null;
  if (!activity || (!preview?.encodedPolyline && !preview?.encodedPolylineParts?.length && !preview?.imageUrl && !preview?.squareImageUrl)) {
    return mapFresh ? <SettleImmediately onSettled={onSettled} /> : null;
  }
  return <ActivityRouteThumbnail key={accessRevision} activityId={activity.id}
    segmentEffortCount={activity.segmentEffortCount} userId={activity.userId}
    photoCount={activity.photoCount} polyline={preview.encodedPolyline ?? ""} visibility={activity.visibility}
    layout="mobile" mobileFullBleed={false} shape={shape} publishBothShapes onSettled={onSettled} />;
}

/** 경로가 없어 썸네일을 만들 수 없는 활동도 앱이 다음 카드로 넘어가도록 완료를 알린다. */
function SettleImmediately({ onSettled }: { onSettled: () => void }) {
  useEffect(() => { onSettled(); }, [onSettled]);
  return null;
}
