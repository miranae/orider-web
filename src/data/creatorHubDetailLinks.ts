import { standaloneText } from "../i18n/standaloneText";
import { BookOpen, FileText, KeyRound, ShieldCheck, type LucideIcon } from "lucide-react";

/**
 * 「이 기록으로 만들기」는 라이더용(`/records/studio`)과 개발자용(`/settings/developer/:section`)으로 나뉜다.
 * 라이더 화면에는 API key·Swagger·GitHub·n8n 같은 개발자 안내를 보이지 않는다(#3956).
 */
export type CreatorHubMode = "rider" | "developer";

export const RECORDS_STUDIO_PATH = "/records/studio";
export const DEVELOPER_GUIDE_PATH = "/settings/developer";
export const RIDER_STUDIO_SECTIONS = ["overview", "recipes", "share"] as const;
export const DEVELOPER_GUIDE_SECTIONS = ["deploy", "examples"] as const;
export type RiderStudioSection = typeof RIDER_STUDIO_SECTIONS[number];
export type DeveloperGuideSection = typeof DEVELOPER_GUIDE_SECTIONS[number];

export function isRiderStudioSection(value: string | null | undefined): value is RiderStudioSection {
  return RIDER_STUDIO_SECTIONS.some((section) => section === value);
}

export function isDeveloperGuideSection(value: string | null | undefined): value is DeveloperGuideSection {
  return DEVELOPER_GUIDE_SECTIONS.some((section) => section === value);
}

/** 옛 `/explore/recipes/:section`·`/creator/:section` 의 새 위치. 모르는 섹션은 라이더 첫 화면. */
export function creatorSectionDestination(section: string | null | undefined): string {
  if (isDeveloperGuideSection(section)) return `${DEVELOPER_GUIDE_PATH}/${section}`;
  if (isRiderStudioSection(section) && section !== "overview") return `${RECORDS_STUDIO_PATH}/${section}`;
  return RECORDS_STUDIO_PATH;
}

export interface CreatorHubDetailLink {
  section: string;
  to: string;
  title: string;
  body: string;
  icon: LucideIcon;
}

export function buildCreatorHubDetailLinks(language: string, mode: CreatorHubMode = "rider"): CreatorHubDetailLink[] {
  if (mode === "developer") {
    return [
      {
        section: "deploy",
        to: `${DEVELOPER_GUIDE_PATH}/deploy`,
        title: standaloneText(language, "creator_detail_connect_your_own_tools"),
        body: standaloneText(language, "creator_detail_turn_your_rides_into_notes_and"),
        icon: KeyRound,
      },
      {
        section: "examples",
        to: `${DEVELOPER_GUIDE_PATH}/examples`,
        title: standaloneText(language, "creator_detail_examples"),
        body: standaloneText(language, "creator_detail_follow_practical_notion_slack_n8n_and"),
        icon: FileText,
      },
    ];
  }
  return [
    {
      section: "recipes",
      to: `${RECORDS_STUDIO_PATH}/recipes`,
      title: standaloneText(language, "creator_detail_recipe_catalog"),
      body: standaloneText(language, "creator_detail_choose_diaries_reports_or_photo_posters"),
      icon: BookOpen,
    },
    {
      section: "share",
      to: `${RECORDS_STUDIO_PATH}/share`,
      title: standaloneText(language, "creator_detail_share_cards"),
      body: standaloneText(language, "creator_detail_preview_redacted_cards_and_weekly_charts"),
      icon: ShieldCheck,
    },
  ];
}
