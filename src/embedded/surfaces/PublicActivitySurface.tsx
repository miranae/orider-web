import { useCallback, useEffect, useRef, useState } from "react";
import ActivityRouteThumbnail, { type MapThumbnailVariant } from "../../components/activity/ActivityRouteThumbnail";
import { ActivityPublicAccess, type ActivityPublicAccessState } from "../../features/activity/detail/ActivityPublicAccess";
import ActivityPage from "../../pages/ActivityPage";
import type { PublicActivitySessionOptions } from "../../hooks/usePublicActivitySession";

type PublicActivitySurfaceProps = Omit<PublicActivitySessionOptions, "onError"> & {
  onError: (code: "activity_load_failed" | "thumbnail_preview_empty") => void;
  thumbnailOnly?: boolean;
  thumbnailShape?: MapThumbnailVariant;
};

/** Embedded and web links share the existing activity detail presentation. */
export default function PublicActivitySurface(props: PublicActivitySurfaceProps) {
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
  const onError = useRef(props.onError);
  useEffect(() => { onError.current = props.onError; });
  const settleEmpty = useCallback(() => {
    if (settledOnce.current) return;
    settledOnce.current = true;
    onError.current("thumbnail_preview_empty");
  }, []);
  if (props.thumbnailOnly) {
    return <ActivityPublicAccess {...props} onReady={ignoreDetailReady}>{access =>
      <EmbeddedThumbnail {...access} shape={props.thumbnailShape} onSettled={settle} onEmpty={settleEmpty} />
    }</ActivityPublicAccess>;
  }
  return <ActivityPage publicAccess={props} />;
}

function ignoreDetailReady() {}

function EmbeddedThumbnail({ model, session, shape, onSettled, onEmpty }: ActivityPublicAccessState & {
  shape?: MapThumbnailVariant; onSettled: () => void; onEmpty: () => void;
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
    return mapFresh ? <SettleImmediately onSettled={onEmpty} /> : null;
  }
  return <ActivityRouteThumbnail key={accessRevision} activityId={activity.id}
    segmentEffortCount={activity.segmentEffortCount} userId={activity.userId}
    photoCount={activity.photoCount} polyline={preview.encodedPolyline ?? ""} visibility={activity.visibility}
    layout="mobile" mobileFullBleed={false} shape={shape} publishBothShapes onSettled={onSettled} />;
}

/** 미리보기가 비면 앱이 다음 카드로 넘어가되 나중에 다시 시도할 수 있게 실패로 알린다. */
function SettleImmediately({ onSettled }: { onSettled: () => void }) {
  useEffect(() => { onSettled(); }, [onSettled]);
  return null;
}
