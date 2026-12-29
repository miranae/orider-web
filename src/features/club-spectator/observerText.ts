import { useTranslation } from "react-i18next";
import type { ObserverText } from "../observer/props";

/** 모임 관전의 문구를 옵저버 모듈에 넘긴다. */
export function useObserverText(): ObserverText {
  const {t} = useTranslation("clubMeeting");
  const word = (key: string) => t(`spectatorObserver.${key}`);
  return {
    stage: word("stage"), rankBoard: word("rank_board"), leader: word("leader"), prev: word("prev"), next: word("next"), views: word("views"),
    viewName: {drone: word("view_drone"), chase: word("view_chase"), firstPerson: word("view_first")},
    auto: word("auto"), toMap: word("to_map"), to3d: word("to_3d"), fullscreen: word("fullscreen"), exitFullscreen: word("exit_fullscreen"),
    minimap: word("minimap"), elevation: word("elevation"),
    notice: (kind, name, other) => t(`spectatorObserver.notice_${kind}`, {name, other}),
    beforeStart: word("before_start"), loading3d: percent => t("spectatorObserver.loading_3d", {percent}), loadingLabel: word("loading_label"),
    failed3d: word("failed_3d"), noRiders: word("no_riders"), lost: word("lost"), noSelection: word("no_selection"), canvas: word("canvas"),
    creditOsm: word("credit_osm"), status: code => t(`spectatorObserver.status.${code}`, {defaultValue: code}),
    speed: t("meetingSpectatorViewCopy.speed"), gap: t("meetingSpectatorViewCopy.gap_to_front"), power: t("meetingSpectatorViewCopy.power"),
    heartRate: t("meetingSpectatorViewCopy.heart_rate"),
    showCourse: t("meetingSpectatorViewCopy.show_entire_course"), mapTitle: t("meetingSpectatorViewCopy.rider_positions_on_map"),
  };
}
