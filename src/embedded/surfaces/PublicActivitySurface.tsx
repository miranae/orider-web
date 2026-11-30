import { useEffect } from "react";
import ActivityRouteThumbnail from "../../components/activity/ActivityRouteThumbnail";
import { ActivityPublicAccess } from "../../features/activity/detail/ActivityPublicAccess";
import ActivityPage from "../../pages/ActivityPage";
import type { PublicActivitySessionOptions } from "../../hooks/usePublicActivitySession";

/** Embedded and web links share the existing activity detail presentation. */
export default function PublicActivitySurface(props: PublicActivitySessionOptions & { thumbnailOnly?: boolean }) {
  if (props.thumbnailOnly) {
    return <ActivityPublicAccess {...props} onReady={ignoreDetailReady}>{({ model }) => {
      const activity = model.activity;
      if (!activity?.thumbnailTrack) return <SettleImmediately onSettled={props.onReady} />;
      return <ActivityRouteThumbnail activityId={activity.id} userId={activity.userId}
        polyline={activity.thumbnailTrack} visibility={activity.visibility} layout="mobile" mobileFullBleed={false}
        onSettled={props.onReady} />;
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
