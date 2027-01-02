import { describe, expect, it } from "vitest";
import {
  embeddedClubDetailDestination,
  embeddedCourseDetailDestination,
  embeddedSegmentDetailDestination,
  embeddedAthleteProfileDestination,
  embeddedAthleteOwnPageDestination,
  ownProfileTabForSubpath,
  embeddedRecordsStudioDestination,
  recordsStudioEmbedActivityId,
  recordsStudioEmbedSection,
  isEmbeddableAthleteId,
  embeddedExplorePage,
  embeddedHubDestination,
  embeddedInternalDestination,
  embeddedNativeMeetingDestination,
  EXPLORE_PAGES,
  searchResultForDestination,
} from "./hubNavigation";

describe("app explore tab sub-pages", () => {
  it("follows the web explore hub order and appends the community", () => {
    expect(EXPLORE_PAGES).toEqual(["live", "courses", "segments", "events", "challenges", "community"]);
    expect(embeddedExplorePage("community")).toBe("community");
    // 기록 활용은 탐색에서 빠졌다(#3956) — 옛 page=recipes 는 서브탭이 아니라 기본 화면으로 연다.
    expect(embeddedExplorePage("recipes")).toBeNull();
    // 게시판 페이지 번호 같은 값은 서브탭이 아니다.
    expect(embeddedExplorePage("2")).toBeNull();
    expect(embeddedExplorePage(null)).toBeNull();
  });

  it("opens the removed people and board tabs as the community (#1929)", () => {
    // 배포된 앱은 아직 page=·hubPage= 로 옛 값을 보낸다.
    expect(embeddedExplorePage("athletes")).toBe("community");
    expect(embeddedExplorePage("board")).toBe("community");
    // 객체 기본 속성 이름은 서브탭이 아니다.
    expect(embeddedExplorePage("toString")).toBeNull();
    expect(embeddedExplorePage("constructor")).toBeNull();
  });
});

describe("hub embed destinations", () => {
  it.each(["ko", "en"])("keeps %s explore list links inside the explore embed with their filters", lang => {
    expect(embeddedHubDestination(`/${lang}/embed/explore`, `/${lang}/explore/events?type=race#list`))
      .toBe(`/${lang}/embed/explore?type=race&hubPage=events#list`);
    expect(embeddedHubDestination(`/${lang}/embed/explore`, "/community/board?type=inquiry&page=3"))
      .toBe(`/${lang}/embed/explore?type=inquiry&page=3&hubPage=community`);
  });

  it("keeps the live courses link inside the explore embed", () => {
    expect(embeddedHubDestination("/ko/embed/explore", "/ko/explore/courses/live")).toBe("/ko/embed/explore?hubPage=live");
  });

  it("keeps club list links in the clubs embed", () => {
    expect(embeddedHubDestination("/ko/embed/clubs", "/ko/clubs?new=1")).toBe("/ko/embed/clubs?new=1");
  });

  it("leaves details, other hubs, external links and non-hub embeds to the app", () => {
    expect(embeddedHubDestination("/ko/embed/explore", "/ko/course/abc")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/explore", "/ko/explore/recipes/recipes")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/explore", "/ko/records/studio")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/explore", "/ko/clubs")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/clubs", "/ko/club/abc")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/clubs", "/ko/explore/courses")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/explore", "https://other.invalid/explore/events")).toBeNull();
    expect(embeddedHubDestination("/ko/embed/search", "/ko/explore/courses")).toBeNull();
    expect(embeddedHubDestination("/ko/explore/courses", "/ko/explore/events")).toBeNull();
  });

  it("combines coach and hub destinations", () => {
    expect(embeddedInternalDestination("/ko/embed/plan", "/coach/analysis")).toBe("/ko/embed/plan?page=analysis");
    expect(embeddedInternalDestination("/ko/embed/explore", "/explore/athletes?q=kim")).toBe("/ko/embed/explore?q=kim&hubPage=community");
    expect(embeddedInternalDestination("/ko/embed/explore", "/coach/analysis")).toBeNull();
  });
});

describe("records studio embed destinations", () => {
  it.each(["ko", "en"])("keeps %s studio section links inside the records studio embed", lang => {
    const current = `/${lang}/embed/records-studio`;
    expect(embeddedRecordsStudioDestination(current, `/${lang}/records/studio/share`)).toBe(`${current}?section=share`);
    expect(embeddedRecordsStudioDestination(current, "/records/studio/recipes#top")).toBe(`${current}?section=recipes#top`);
    expect(embeddedRecordsStudioDestination(current, "/records/studio")).toBe(current);
    expect(embeddedRecordsStudioDestination(current, "/records/studio/unknown")).toBe(current);
  });

  it("carries the app's activity query across section changes", () => {
    expect(embeddedRecordsStudioDestination("/ko/embed/records-studio", "/records/studio/share", "?section=recipes&activity=act_1"))
      .toBe("/ko/embed/records-studio?section=share&activity=act_1");
    expect(embeddedRecordsStudioDestination("/ko/embed/records-studio", "/records/studio", "?activity=bad%2Fid")).toBe("/ko/embed/records-studio");
  });

  it("hands developer guides, other screens and other embeds to the app", () => {
    expect(embeddedRecordsStudioDestination("/ko/embed/records-studio", "/settings/developer/deploy")).toBeNull();
    expect(embeddedRecordsStudioDestination("/ko/embed/records-studio", "/community/board/write")).toBeNull();
    expect(embeddedRecordsStudioDestination("/ko/embed/records-studio", "https://other.invalid/records/studio")).toBeNull();
    expect(embeddedRecordsStudioDestination("/ko/embed/explore", "/records/studio/share")).toBeNull();
    expect(embeddedInternalDestination("/ko/embed/records-studio", "/records/studio/share")).toBe("/ko/embed/records-studio?section=share");
  });

  it("accepts only known sections and safe activity ids", () => {
    expect(recordsStudioEmbedSection("share")).toBe("share");
    expect(recordsStudioEmbedSection("deploy")).toBe("overview");
    expect(recordsStudioEmbedSection(null)).toBe("overview");
    expect(recordsStudioEmbedActivityId("abc-123_X")).toBe("abc-123_X");
    expect(recordsStudioEmbedActivityId("../x")).toBeNull();
    expect(recordsStudioEmbedActivityId(null)).toBeNull();
  });
});

describe("search embed results", () => {
  it("maps the menu search destinations to in-place result lists with their query", () => {
    const clubs = searchResultForDestination("/ko/clubs?q=%ED%95%9C%EA%B0%95&sport=run");
    expect(clubs?.result).toBe("clubs");
    expect(clubs?.params.get("q")).toBe("한강");
    expect(clubs?.params.get("sport")).toBe("run");
    expect(searchResultForDestination("/ko/explore/courses?q=a")?.result).toBe("courses");
    expect(searchResultForDestination("/en/explore/segments")?.result).toBe("segments");
    const events = searchResultForDestination("/en/explore/events/?q=river&type=TOUR");
    expect(events?.result).toBe("events");
    expect(events?.params.toString()).toBe("q=river&type=TOUR");
    expect(searchResultForDestination("/ko/explore/athletes?q=b")?.result).toBe("athletes");
    expect(searchResultForDestination("/ko/community/board?type=devlog")?.result).toBe("board");
  });

  it("leaves activity search (web home feed) and details to the app", () => {
    expect(searchResultForDestination("/ko/?q=ride&scope=all")).toBeNull();
    expect(searchResultForDestination("/ko/course/abc")).toBeNull();
    expect(searchResultForDestination("https://other.invalid/clubs")).toBeNull();
  });
});

describe("club detail embed destinations", () => {
  it.each(["ko", "en"])("keeps the same club's %s detail and sub pages inside the club detail embed", lang => {
    const current = `/${lang}/embed/clubs/club-1/rides`;
    expect(embeddedClubDetailDestination(current, `/${lang}/club/club-1`)).toBe(`/${lang}/embed/clubs/club-1`);
    expect(embeddedClubDetailDestination(current, "/club/club-1/members?sort=role#top")).toBe(`/${lang}/embed/clubs/club-1/members?sort=role#top`);
    expect(embeddedClubDetailDestination(current, "/club/club-1/meetings/m-1/live")).toBe(`/${lang}/embed/clubs/club-1/meetings/m-1/live`);
    expect(embeddedClubDetailDestination(current, "/club/club-1/meetings/m-1/edit")).toBe(`/${lang}/embed/clubs/club-1/meetings/m-1/edit`);
    expect(embeddedClubDetailDestination(current, "/club/club-1/rides/r-1/")).toBe(`/${lang}/embed/clubs/club-1/rides/r-1`);
    // LocalizedLink 가 이미 임베드 경로로 바꾼 href 도 그대로 임베드 안에서 연다.
    expect(embeddedClubDetailDestination(current, `/${lang}/embed/clubs/club-1/week`)).toBe(`/${lang}/embed/clubs/club-1/week`);
    expect(embeddedInternalDestination(current, "/club/club-1/events")).toBe(`/${lang}/embed/clubs/club-1/events`);
  });

  it.each(["ko", "en"])("hands ordinary %s meeting details to native navigation", lang => {
    const club = `/${lang}/embed/clubs/club-1`;
    for (const id of ["m-1", "m-2"]) {
      const target = `/club/club-1/meetings/${id}`;
      expect(embeddedInternalDestination(club, target)).toBeNull();
      expect(embeddedNativeMeetingDestination(club, target)).toBe(`/${lang}${target}`);
      expect(embeddedNativeMeetingDestination(club, `${club}/meetings/${id}/`)).toBe(`/${lang}${target}`);
      expect(embeddedNativeMeetingDestination(`/${lang}/embed/clubs`, target)).toBe(`/${lang}${target}`);
    }
    for (const section of ["new", "m-1/edit?focus=course", "m-1/live", "m-1#meeting-results", "m-1?invite=CODE"]) {
      const target = `/club/club-1/meetings/${section}`;
      expect(embeddedInternalDestination(club, target)).toBe(`${club}/meetings/${section}`);
      expect(embeddedNativeMeetingDestination(club, target)).toBeNull();
    }
    expect(embeddedInternalDestination(`${club}/meetings/m-1/live`, "/club/club-1/meetings/m-1")).toBe(`${club}/meetings/m-1`);
    expect(embeddedNativeMeetingDestination(club, "https://other.invalid/club/club-1/meetings/m-1")).toBeNull();
  });

  it("leaves other clubs, unknown club pages, other routes and non-detail embeds to the app", () => {
    const current = "/ko/embed/clubs/club-1";
    expect(embeddedClubDetailDestination(current, "/ko/club/club-2")).toBeNull();
    expect(embeddedClubDetailDestination(current, "/ko/club/club-1/unknown")).toBeNull();
    expect(embeddedClubDetailDestination(current, "/ko/club/join/abc")).toBeNull();
    expect(embeddedClubDetailDestination(current, "/ko/athlete/user-1")).toBeNull();
    expect(embeddedClubDetailDestination(current, "https://other.invalid/ko/club/club-1")).toBeNull();
    expect(embeddedClubDetailDestination("/ko/embed/clubs", "/ko/club/club-1")).toBeNull();
    expect(embeddedClubDetailDestination("/ko/club/club-1", "/ko/club/club-1/members")).toBeNull();
  });
});

describe("코스 상세 임베드 이동", () => {
  it.each(["ko", "en"])("%s 같은 코스 상세(탭 쿼리 포함)는 코스 상세 임베드 안에서 연다", lang => {
    const current = `/${lang}/embed/courses/course-1`;
    expect(embeddedCourseDetailDestination(current, `/${lang}/course/course-1`)).toBe(`/${lang}/embed/courses/course-1`);
    expect(embeddedCourseDetailDestination(current, "/course/course-1?tab=prepare#plan")).toBe(`/${lang}/embed/courses/course-1?tab=prepare#plan`);
    expect(embeddedCourseDetailDestination(current, `/${lang}/embed/courses/course-1/`)).toBe(`/${lang}/embed/courses/course-1`);
    expect(embeddedInternalDestination(current, "/course/course-1")).toBe(`/${lang}/embed/courses/course-1`);
  });

  it("다른 코스·편집·상세 밖 경로·다른 임베드는 앱에 넘긴다", () => {
    const current = "/ko/embed/courses/course-1";
    expect(embeddedCourseDetailDestination(current, "/ko/course/course-2")).toBeNull();
    expect(embeddedCourseDetailDestination(current, "/ko/course/course-1/edit")).toBeNull();
    expect(embeddedCourseDetailDestination(current, "/ko/segment/s-1")).toBeNull();
    expect(embeddedCourseDetailDestination(current, "https://other.invalid/ko/course/course-1")).toBeNull();
    expect(embeddedInternalDestination(current, "/ko/athlete/user-1")).toBeNull();
    // 탐색 목록의 코스 링크는 계속 앱으로 간다 — 앱이 capability 를 보고 코스 상세 임베드로 연다.
    expect(embeddedInternalDestination("/ko/embed/explore", "/ko/course/course-1")).toBeNull();
    expect(embeddedCourseDetailDestination("/ko/course/course-1", "/ko/course/course-1")).toBeNull();
  });
});

describe("세그먼트 상세 임베드 이동", () => {
  it.each(["ko", "en"])("%s 같은 세그먼트 상세(탭 쿼리 포함)는 세그먼트 상세 임베드 안에서 연다", lang => {
    const current = `/${lang}/embed/segments/seg-1`;
    expect(embeddedSegmentDetailDestination(current, `/${lang}/segment/seg-1`)).toBe(`/${lang}/embed/segments/seg-1`);
    expect(embeddedSegmentDetailDestination(current, "/segment/seg-1?tab=ranking#top")).toBe(`/${lang}/embed/segments/seg-1?tab=ranking#top`);
    expect(embeddedSegmentDetailDestination(current, `/${lang}/embed/segments/seg-1/`)).toBe(`/${lang}/embed/segments/seg-1`);
    expect(embeddedInternalDestination(current, "/segment/seg-1?tab=mine")).toBe(`/${lang}/embed/segments/seg-1?tab=mine`);
  });

  it("다른 세그먼트·하위 경로·상세 밖 경로·다른 origin 은 앱에 넘긴다", () => {
    const current = "/ko/embed/segments/seg-1";
    expect(embeddedSegmentDetailDestination(current, "/ko/segment/seg-2")).toBeNull();
    expect(embeddedSegmentDetailDestination(current, "/ko/segment/seg-1/edit")).toBeNull();
    expect(embeddedSegmentDetailDestination(current, "/ko/course/course-1")).toBeNull();
    expect(embeddedSegmentDetailDestination(current, "https://other.invalid/ko/segment/seg-1")).toBeNull();
    expect(embeddedInternalDestination(current, "/ko/athlete/user-1")).toBeNull();
    // 탐색 목록·코스 상세의 세그먼트 링크는 계속 앱으로 간다 — 앱이 capability 를 보고 세그먼트 상세 임베드로 연다.
    expect(embeddedInternalDestination("/ko/embed/explore", "/ko/segment/seg-1")).toBeNull();
    expect(embeddedInternalDestination("/ko/embed/courses/course-1", "/ko/segment/seg-1")).toBeNull();
    expect(embeddedSegmentDetailDestination("/ko/segment/seg-1", "/ko/segment/seg-1")).toBeNull();
  });
});

describe("이벤트 상세 임베드 이동", () => {
  it.each(["ko", "en"])("%s 이벤트 하위 화면은 같은 웹뷰 안에서 연다", lang => {
    const current = `/${lang}/embed/event/event-1`;
    for (const section of ["", "/register", "/results", "/host", "/host/edit", "/host/participants"]) {
      expect(embeddedInternalDestination(current, `/event/event-1${section}?a=1#top`))
        .toBe(`${current}${section}?a=1#top`);
    }
    expect(embeddedInternalDestination(current, `${current}/meeting/group-1/event-1`)).toBe(`${current}/meeting/group-1/event-1`);
    expect(embeddedInternalDestination(current, `${current}/meeting/group-1/event-2`)).toBeNull();
    expect(embeddedInternalDestination(current, "/club/group-1/meetings/event-1/live")).toBe(`${current}/meeting/group-1/event-1/live`);
    expect(embeddedInternalDestination(current, "/club/group-1/meetings/event-1")).toBe(`${current}/meeting/group-1/event-1`);
    expect(embeddedInternalDestination(current, `${current}/results`)).toBe(`${current}/results`);
    for (const path of ["/event/event-2", "/event/event-1/unknown", "https://other.invalid/event/event-1", "/club/club-1"]) {
      expect(embeddedInternalDestination(current, path)).toBeNull();
    }
  });
});

it("keeps the exact meeting's edit and detail in the native EventDetail WebView", () => {
  const detail = "/en/embed/event/m-1/meeting/club-1/m-1";
  const indoor = "/club/club-1/meetings/new?from=m-1&purpose=indoor";
  expect(embeddedInternalDestination(detail, indoor)).toBe(detail + "/indoor?from=m-1&purpose=indoor");
  expect(embeddedInternalDestination(detail, detail + "/indoor?from=m-1&purpose=indoor")).toBe(detail + "/indoor?from=m-1&purpose=indoor");
  expect(embeddedInternalDestination(detail + "/indoor", "/club/club-1/meetings/m-1")).toBe(detail);
  expect(embeddedInternalDestination(detail + "/indoor", "/club/club-1/meetings/new-indoor")).toBeNull();
  expect(embeddedInternalDestination(detail, indoor.replace("club-1", "club-2"))).toBeNull();
  expect(embeddedInternalDestination(detail, indoor.replace("from=m-1", "from=other"))).toBeNull();
  expect(embeddedInternalDestination(detail, indoor + "&invite=outdoor-token")).toBeNull();
  expect(embeddedInternalDestination(detail, "/club/club-1/meetings/m-1/edit?focus=course-ready")).toBe(detail + "/edit?focus=course-ready");
  expect(embeddedInternalDestination(detail + "/edit", "/club/club-1/meetings/m-1")).toBe(detail);
  expect(embeddedInternalDestination(detail, "/club/club-2/meetings/m-1/edit")).toBeNull();
  expect(embeddedInternalDestination(detail, "/club/club-1/meetings/m-2/edit")).toBeNull();
});

it("opens the reopen form of the exact meeting inside the native EventDetail WebView", () => {
  const detail = "/en/embed/event/m-1/meeting/club-1/m-1";
  const reopen = "/club/club-1/meetings/new?from=m-1";
  expect(embeddedInternalDestination(detail, reopen)).toBe(detail + "/reopen?from=m-1");
  expect(embeddedInternalDestination(detail, detail + "/reopen?from=m-1")).toBe(detail + "/reopen?from=m-1");
  expect(embeddedInternalDestination(detail + "/reopen", "/club/club-1/meetings/m-1")).toBe(detail);
  expect(embeddedInternalDestination(detail + "/reopen", "/club/club-1/meetings/m-2")).toBeNull();
  expect(embeddedInternalDestination(detail, reopen.replace("club-1", "club-2"))).toBeNull();
  expect(embeddedInternalDestination(detail, reopen.replace("from=m-1", "from=other"))).toBeNull();
  expect(embeddedInternalDestination(detail, reopen + "&invite=token")).toBeNull();
  expect(embeddedInternalDestination(detail, "/club/club-1/meetings/new")).toBeNull();
  expect(embeddedInternalDestination("/en/embed/event/m-1", reopen)).toBeNull();
});

describe("선수 프로필 임베드 이동", () => {
  it("같은 선수 프로필(쿼리·해시)은 임베드 안에 둔다", () => {
    expect(embeddedAthleteProfileDestination("/ko/embed/athlete/rider-1", "/ko/athlete/rider-1?tab=activities#top"))
      .toBe("/ko/embed/athlete/rider-1?tab=activities#top");
    expect(embeddedAthleteProfileDestination("/en/embed/athlete/rider-1/", "/athlete/rider-1")).toBe("/en/embed/athlete/rider-1");
  });
  it("다른 선수·하위 경로·프로필 밖·다른 origin 은 앱으로 넘긴다", () => {
    expect(embeddedAthleteProfileDestination("/ko/embed/athlete/rider-1", "/ko/athlete/rider-2")).toBeNull();
    expect(embeddedAthleteProfileDestination("/ko/embed/athlete/rider-1", "/ko/athlete/rider-1/friends")).toBeNull();
    expect(embeddedAthleteProfileDestination("/ko/embed/athlete/rider-1", "/ko/activity/act-1")).toBeNull();
    expect(embeddedAthleteProfileDestination("/ko/embed/athlete/rider-1", "https://other.invalid/athlete/rider-1")).toBeNull();
    expect(embeddedAthleteProfileDestination("/ko/embed/segments/seg-1", "/ko/athlete/rider-1")).toBeNull();
  });
  it("내 프로필 탭(운동일지·연간 기록·친구·장비)은 같은 임베드 안 탭으로 연다 — 쿼리·해시 유지", () => {
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1", "/ko/athlete/me/records?sport=ride#top"))
      .toBe("/ko/embed/athlete/rider-1/records?sport=ride#top");
    expect(embeddedAthleteOwnPageDestination("/en/embed/athlete/rider-1/", "/athlete/me/records/")).toBe("/en/embed/athlete/rider-1/records");
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1", "/ko/athlete/me/gear")).toBe("/ko/embed/athlete/rider-1/gear");
    expect(embeddedAthleteOwnPageDestination("/en/embed/athlete/rider-1/", "/athlete/me/gear/#shoes")).toBe("/en/embed/athlete/rider-1/gear#shoes");
    // 운동일지·친구도 앱 화면으로 넘기지 않고 탭으로 연다(#2076). 탭 내용이 같은 뜻으로 읽게 쿼리를 그대로 둔다.
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1", "/ko/athlete/me/activities")).toBe("/ko/embed/athlete/rider-1/activities");
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1", "/ko/athlete/me/activities?import=1")).toBe("/ko/embed/athlete/rider-1/activities?import=1");
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1/gear", "/athlete/me/activities?sport=bike&date=2026-11-02&day=2026-11-02&detail=record-day"))
      .toBe("/ko/embed/athlete/rider-1/activities?sport=bike&date=2026-11-02&day=2026-11-02&detail=record-day");
    expect(embeddedInternalDestination("/ko/embed/athlete/rider-1", "/ko/athlete/me/friends?view=subscribers")).toBe("/ko/embed/athlete/rider-1/friends?view=subscribers");
    // 탭끼리도 임베드 안에서 오간다.
    for (const from of ["", "/activities", "/records", "/friends", "/gear"]) {
      for (const to of ["activities", "records", "friends", "gear"]) {
        expect(embeddedInternalDestination(`/ko/embed/athlete/rider-1${from}`, `/ko/athlete/me/${to}`)).toBe(`/ko/embed/athlete/rider-1/${to}`);
        // 탭 줄이 직접 쓰는 같은 선수의 임베드 경로도 그대로 둔다.
        expect(embeddedInternalDestination(`/ko/embed/athlete/rider-1${from}`, `/ko/embed/athlete/rider-1/${to}`)).toBe(`/ko/embed/athlete/rider-1/${to}`);
      }
      expect(embeddedInternalDestination(`/ko/embed/athlete/rider-1${from}`, "/ko/embed/athlete/rider-1")).toBe("/ko/embed/athlete/rider-1");
    }
    // 탭에서 자기 uid 프로필 링크도 임베드 안 프로필로.
    for (const sub of ["activities", "records", "friends", "gear"]) {
      expect(embeddedAthleteProfileDestination(`/ko/embed/athlete/rider-1/${sub}`, "/ko/athlete/rider-1")).toBe("/ko/embed/athlete/rider-1");
      expect(embeddedAthleteProfileDestination(`/ko/embed/athlete/rider-1/${sub}`, "/ko/athlete/rider-2")).toBeNull();
    }
  });
  it("「프로필」 탭은 어느 탭에서 눌러도 같은 임베드 프로필에 머문다", () => {
    // 종전에는 프로필 화면에서 openNative(/ko/athlete/me) 로 넘겨 앱이 웹을 바깥 브라우저로 열었다(#2066).
    for (const current of ["/ko/embed/athlete/rider-1", "/ko/embed/athlete/rider-1/", "/ko/embed/athlete/rider-1/activities", "/ko/embed/athlete/rider-1/records", "/ko/embed/athlete/rider-1/friends", "/ko/embed/athlete/rider-1/gear"]) {
      expect(embeddedInternalDestination(current, "/ko/athlete/me")).toBe("/ko/embed/athlete/rider-1");
      expect(embeddedInternalDestination(current, "/athlete/me/?tab=overview")).toBe("/ko/embed/athlete/rider-1?tab=overview");
    }
  });
  it("다른 선수의 임베드 탭 경로·모르는 하위 경로·다른 origin 은 앱으로 넘긴다", () => {
    for (const path of ["/ko/athlete/me/settings", "/ko/athlete/me/activities/extra", "/ko/embed/athlete/rider-2/gear", "/ko/embed/athlete/rider-1/settings",
      "https://other.invalid/athlete/me/records", "https://other.invalid/athlete/me"]) {
      for (const current of ["/ko/embed/athlete/rider-1", "/ko/embed/athlete/rider-1/records", "/ko/embed/athlete/rider-1/gear", "/ko/embed/athlete/rider-1/activities"]) {
        expect(embeddedInternalDestination(current, path)).toBeNull();
      }
    }
    expect(embeddedAthleteOwnPageDestination("/ko/embed/athlete/me", "/ko/athlete/me/records")).toBeNull();
    expect(embeddedAthleteOwnPageDestination("/ko/embed/athlete/me", "/ko/athlete/me")).toBeNull();
    expect(embeddedAthleteOwnPageDestination("/ko/embed/clubs", "/ko/athlete/me/gear")).toBeNull();
    expect(embeddedAthleteOwnPageDestination("/ko/embed/athlete/rider-1/settings", "/ko/athlete/me")).toBeNull();
  });
  it("임베드 하위 경로를 내 프로필 탭으로 읽는다", () => {
    expect(ownProfileTabForSubpath(undefined)).toBe("profile");
    expect(ownProfileTabForSubpath("")).toBe("profile");
    expect(ownProfileTabForSubpath("/")).toBe("profile");
    expect(ownProfileTabForSubpath("activities")).toBe("activities");
    expect(ownProfileTabForSubpath("friends/")).toBe("friends");
    expect(ownProfileTabForSubpath("settings")).toBeNull();
    expect(ownProfileTabForSubpath("gear/extra")).toBeNull();
  });
  it("예약 이름과 잘못된 ID 는 프로필 임베드로 열지 않는다", () => {
    expect(isEmbeddableAthleteId("rider-1")).toBe(true);
    expect(isEmbeddableAthleteId("me")).toBe(false);
    expect(isEmbeddableAthleteId("a/b")).toBe(false);
    expect(isEmbeddableAthleteId("")).toBe(false);
    expect(isEmbeddableAthleteId(undefined)).toBe(false);
  });
});
