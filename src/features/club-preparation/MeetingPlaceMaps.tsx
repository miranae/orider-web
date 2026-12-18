import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { buttonClass } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import type { Meeting } from "./domain";
import { kakaoMapUrl, meetingPlaceTarget, naverMapUrl } from "./meetingPlaceMap";

/**
 * 모임 화면의 집결 장소 옆 지도 앱 버튼 — 참석자가 장소를 다시 검색하지 않고 지하철·자동차 길찾기로 바로 간다.
 * 앱 안에서는 바깥 링크를 호스트가 외부 브라우저·지도 앱으로 연다.
 */
export default function MeetingPlaceMaps({ meeting }: { meeting: Meeting }) {
  const { t } = useTranslation("clubMeeting");
  const target = meetingPlaceTarget(meeting);
  if (!target) return null;
  const links = [
    { key: "kakao", label: t("clubMeetingPageCopy.kakao_map"), href: kakaoMapUrl(target, t("clubMeetingPageCopy.meeting_place_pin")) },
    { key: "naver", label: t("clubMeetingPageCopy.naver_map"), href: naverMapUrl(target) },
  ].filter((link): link is { key: string; label: string; href: string } => !!link.href);
  return (
    <span className="cp-place-maps" role="group" aria-label={t("clubMeetingPageCopy.open_place_in_map")}>
      {links.map((link) => (
        <a key={link.key} className={buttonClass({ variant: "secondary", size: "sm" })} href={link.href} target="_blank" rel="noopener noreferrer">
          {link.label}
          <ExternalLink size={ICON_SIZE.sm} aria-hidden="true" />
        </a>
      ))}
    </span>
  );
}
