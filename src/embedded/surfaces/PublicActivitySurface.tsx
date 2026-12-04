import { useCallback, useEffect, useRef } from "react";
import ActivityRouteThumbnail, { CanonicalActivityRouteThumbnail, type MapThumbnailVariant } from "../../components/activity/ActivityRouteThumbnail";
import { ActivityPublicAccess } from "../../features/activity/detail/ActivityPublicAccess";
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
    return <ActivityPublicAccess {...props} onReady={ignoreDetailReady}>{({ model, routeParts, session }) => {
      const activity = model.activity;
      // 지도 재확인 중(mapFresh=false)에는 경로가 비어 보이므로 완료로 보지 않는다.
      if (!activity || (!activity.thumbnailTrack && !routeParts?.length)) return session.mapFresh ? <SettleImmediately onSettled={settle} /> : null;
      const encodedParts = session.verifiedMap?.value?.encodedPolylineParts;
      if (routeParts?.length && encodedParts?.length) {
        return <CanonicalActivityRouteThumbnail key={model.accessRevision} activityId={activity.id}
          segmentEffortCount={activity.segmentEffortCount} userId={activity.userId} polyline=""
          encodedPolylineParts={encodedParts} visibility={activity.visibility} layout="mobile" mobileFullBleed={false}
          shape={props.thumbnailShape} allowCapture={false} onSettled={settle} />;
      }
      return <ActivityRouteThumbnail activityId={activity.id} segmentEffortCount={activity.segmentEffortCount} userId={activity.userId}
        photoCount={activity.photoCount} polyline={activity.thumbnailTrack} visibility={activity.visibility} layout="mobile" mobileFullBleed={false}
        shape={props.thumbnailShape} publishBothShapes onSettled={settle} />;
    }}</ActivityPublicAccess>;
  }
  return <ActivityPage publicAccess={props} />;
}

function ignoreDetailReady() {}

/** 경로가 없어 썸네일을 만들 수 없는 활동도 앱이 다음 카드로 넘어가도록 완료를 알린다. */
function SettleImmediately({ onSettled }: { onSettled: () => void }) {
  useEffect(() => { onSettled(); }, [onSettled]);
  return null;
}
