import ActivityRouteThumbnail from "../../components/activity/ActivityRouteThumbnail";
import { ActivityPublicAccess } from "../../features/activity/detail/ActivityPublicAccess";
import ActivityPage from "../../pages/ActivityPage";
import type { PublicActivitySessionOptions } from "../../hooks/usePublicActivitySession";

/** Embedded and web links share the existing activity detail presentation. */
export default function PublicActivitySurface(props: PublicActivitySessionOptions & { thumbnailOnly?: boolean }) {
  if (props.thumbnailOnly) {
    return <ActivityPublicAccess {...props} onReady={ignoreDetailReady}>{({ model }) => {
      const activity = model.activity;
      if (!activity?.thumbnailTrack) return null;
      return <ActivityRouteThumbnail activityId={activity.id} userId={activity.userId}
        polyline={activity.thumbnailTrack} visibility={activity.visibility} layout="mobile" mobileFullBleed={false}
        onPublished={props.onReady} />;
    }}</ActivityPublicAccess>;
  }
  return <ActivityPage publicAccess={props} />;
}

function ignoreDetailReady() {}
