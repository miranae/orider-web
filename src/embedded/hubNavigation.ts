import { embeddedCoachDestination } from "./coachNavigation";

/**
 * 앱 탐색 탭 임베드의 서브탭. 웹 탐색 허브(navHubs.ts) 순서 + 마지막에 커뮤니티.
 * 「기록 활용」(recipes)은 탐색에서 빠져 `embed/records-studio` 로 옮겼다(#3956) — 옛 `page=recipes`·
 * `hubPage=recipes` 는 서브탭이 아니므로 기본(코스)으로 연다.
 * 「사람」·「게시판」은 「커뮤니티」 한 화면으로 합쳤다(#1929) — 옛 `athletes`·`board` 는 커뮤니티로 연다.
 */
export const EXPLORE_PAGES = ["live", "courses", "segments", "events", "challenges", "community"] as const;
export type EmbeddedExplorePage = typeof EXPLORE_PAGES[number];
export const DEFAULT_EXPLORE_PAGE: EmbeddedExplorePage = "courses";

/** 배포된 앱이 아직 보내는 옛 서브탭 값 → 지금 서브탭. */
const LEGACY_EXPLORE_PAGES: Readonly<Record<string, EmbeddedExplorePage>> = {
  athletes: "community",
  board: "community",
};

export const EXPLORE_PAGE_LABEL_KEYS: Record<EmbeddedExplorePage, string> = {
  live: "nav.live",
  courses: "nav.courses",
  segments: "nav.segments",
  events: "nav.events",
  challenges: "nav.challenges",
  community: "nav.communityHub",
};

/** `page=`·`hubPage=` 값 → 서브탭. 옛 `athletes`·`board` 는 `community` 로 정규화한다. */
export function embeddedExplorePage(value: string | null): EmbeddedExplorePage | null {
  if (value === null) return null;
  return EXPLORE_PAGES.find(page => page === value)
    ?? (Object.prototype.hasOwnProperty.call(LEGACY_EXPLORE_PAGES, value) ? LEGACY_EXPLORE_PAGES[value] ?? null : null);
}

/** 웹 경로(언어 접두 제외) → 탐색 임베드 서브탭. 목록 화면만 대응하고 상세는 앱으로 넘긴다. */
export function explorePageForWebPath(path: string): { page: EmbeddedExplorePage } | null {
  if (/^\/explore\/courses\/live\/?$/.test(path)) return { page: "live" };
  const explore = /^\/explore\/(courses|segments|events|challenges)\/?$/.exec(path);
  if (explore) return { page: explore[1] as EmbeddedExplorePage };
  // 사람 검색·게시판 목록은 커뮤니티 안에서 연다 — 검색어(q)·글 종류(type) 쿼리는 그대로 넘어간다.
  if (/^\/explore\/athletes\/?$/.test(path) || /^\/community\/board\/?$/.test(path)) return { page: "community" };
  return null;
}

/**
 * 클럽·탐색 임베드 안에서 같은 허브의 목록 화면으로 가는 링크를 임베드 URL 로 바꾼다.
 * 상세·다른 허브는 null — 기존처럼 `navigation.openNative` 로 앱에 넘긴다.
 */
export function embeddedHubDestination(currentPath: string, destination: string): string | null {
  const current = /^\/(ko|en)\/embed\/(clubs|explore)\/?$/.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const embedPath = `/${current[1]}/embed/${current[2]}`;
  if (current[2] === "clubs") {
    if (!/^\/clubs\/?$/.test(path)) return null;
    return `${embedPath}${target.search}${target.hash}`;
  }
  const explore = explorePageForWebPath(path);
  if (!explore) return null;
  // 서브탭은 목록 페이지 번호와 별도 저장한다.
  target.searchParams.set("hubPage", explore.page);
  return `${embedPath}?${target.searchParams}${target.hash}`;
}

/**
 * 이 웹이 클럽 상세 임베드(`embed/clubs/:groupId`)를 제공한다는 표시(`bootstrap.ready.capabilities`).
 * 앱은 클럽 목록 임베드가 이 값을 알렸을 때만 클럽 상세를 앱 안 임베드로 연다 — 라우트가 없는
 * 웹이 운영 중일 때 앱이 먼저 배포돼도 상세가 404 로 열리지 않는다.
 */
export const CLUB_DETAIL_EMBED_CAPABILITY = "club-detail-embed-v1";
/** 웹이 계정 격리 저장소에 로그인을 남겨 같은 계정의 다른 탭이 로그인 코드 없이 열 수 있다는 표시. */
export const EMBEDDED_PERSISTENT_AUTH_CAPABILITY = "embedded-persistent-auth-v1";

/**
 * 이 웹이 코스 상세 임베드(`embed/courses/:courseId`)를 제공한다는 표시(`bootstrap.ready.capabilities`).
 * 탐색 목록은 계속 `/course/{id}` 로 `navigation.openNative` 를 보내고, 앱은 이 값이 있을 때만 그 경로를
 * 코스 상세 임베드로 연다 — 라우트가 없는 웹이 운영 중일 때 앱이 먼저 배포돼도 404 가 나지 않는다.
 */
export const COURSE_DETAIL_EMBED_CAPABILITY = "course-detail-embed-v1";

/**
 * 이 웹이 세그먼트 상세 임베드(`embed/segments/:segmentId`)를 제공한다는 표시(`bootstrap.ready.capabilities`).
 * 코스와 같다 — 탐색 목록·코스 상세는 계속 `/segment/{id}` 로 `navigation.openNative` 를 보내고, 앱은 이
 * 값이 있을 때만 그 경로를 세그먼트 상세 임베드로 연다(없으면 종전처럼 앱 밖 브라우저).
 */
export const SEGMENT_DETAIL_EMBED_CAPABILITY = "segment-detail-embed-v1";

/**
 * 이 웹이 선수 프로필 임베드(`embed/athlete/:userId`)를 제공한다는 표시(`bootstrap.ready.capabilities`).
 * 앱은 이 값이 있을 때만 남의 작성자 아이콘·이름에서 `/athlete/{uid}` 를 프로필 임베드로 연다.
 */
export const ATHLETE_PROFILE_EMBED_CAPABILITY = "athlete-profile-embed-v1";

/**
 * 이 웹이 「이 기록으로 만들기」 임베드(`embed/records-studio`, surfaceKind `records-studio`)를 제공한다는
 * 표시(`bootstrap.ready.capabilities`). 앱은 이 값이 있을 때만 그 임베드를 연다.
 */
export const RECORDS_STUDIO_EMBED_CAPABILITY = "records-studio-embed-v1";

/** 「이 기록으로 만들기」 임베드가 쿼리로 받는 섹션. 웹 `/records/studio/:section` 과 같은 이름이다. */
export const RECORDS_STUDIO_EMBED_SECTIONS = ["overview", "recipes", "share"] as const;
export type RecordsStudioEmbedSection = typeof RECORDS_STUDIO_EMBED_SECTIONS[number];

export function recordsStudioEmbedSection(value: string | null): RecordsStudioEmbedSection {
  return RECORDS_STUDIO_EMBED_SECTIONS.find(section => section === value) ?? "overview";
}

/** 임베드 `?activity=` 로 받는 활동 ID. 경로 문자·과도한 길이는 버린다. */
export function recordsStudioEmbedActivityId(value: string | null): string | null {
  return value && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}

/**
 * 「이 기록으로 만들기」 임베드(`/{lang}/embed/records-studio`) 안에서 웹 `/records/studio[/section]` 링크는
 * 임베드 안 섹션 전환(`?section=`)으로 바꾼다. 앱이 넘긴 `activity` 쿼리는 섹션을 바꿔도 유지한다.
 * 개발자 안내(`/settings/developer/...`)·다른 화면은 null — `navigation.openNative` 로 앱에 넘긴다.
 */
export function embeddedRecordsStudioDestination(currentPath: string, destination: string, currentSearch = ""): string | null {
  const current = /^\/(ko|en)\/embed\/records-studio\/?$/.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const studio = /^\/(?:records\/studio|embed\/records-studio)(?:\/([A-Za-z0-9_-]{1,64}))?\/?$/.exec(path);
  if (!studio) return null;
  const params = new URLSearchParams(target.search);
  const section = recordsStudioEmbedSection(studio[1] ?? params.get("section"));
  if (section === "overview") params.delete("section");
  else params.set("section", section);
  const activity = recordsStudioEmbedActivityId(new URLSearchParams(currentSearch).get("activity"));
  if (activity && !params.has("activity")) params.set("activity", activity);
  const query = params.toString();
  return `/${current[1]}/embed/records-studio${query ? `?${query}` : ""}${target.hash}`;
}

/** 선수 프로필 임베드가 받는 사용자 ID — `me` 같은 예약 이름·경로 문자·과도한 길이는 받지 않는다. */
export function isEmbeddableAthleteId(userId: string | undefined): userId is string {
  return !!userId && userId !== "me" && /^[A-Za-z0-9_-]{1,128}$/.test(userId);
}

/** 클럽 상세 임베드가 자기 안에서 그리는 하위 경로(App.tsx `club/:groupId/...` 와 같은 이름). */
const CLUB_DETAIL_SECTION = /^(?:\/(?:news|rides(?:\/[^/]+)?|week|leaderboard|events|members|settings|meetings\/(?:new|[^/]+(?:\/(?:edit|live))?)))?\/?$/;

const CLUB_EMBED = /^\/(ko|en)\/embed\/clubs(?:\/([^/]+)(?:\/.*)?)?\/?$/;
const CLUB_MEETING = /^\/(?:(ko|en)\/)?(?:club|embed\/clubs)\/([A-Za-z0-9_-]{1,128})\/meetings\/([A-Za-z0-9_-]{1,128})(?:\/(edit|live))?\/?$/;

/** Ordinary club meeting details use the existing native EventDetail route. */
export function embeddedNativeMeetingDestination(currentPath: string, destination: string): string | null {
  const current = CLUB_EMBED.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid" || target.search || target.hash) return null;
  const meeting = CLUB_MEETING.exec(target.pathname);
  if (!meeting || meeting[3] === "new" || meeting[4]) return null;
  return `/${meeting[1] ?? current[1]}/club/${meeting[2]}/meetings/${meeting[3]}`;
}

/**
 * 클럽 상세 임베드(`/{lang}/embed/clubs/{groupId}`) 안에서 **같은 클럽**의 상세·하위 화면으로
 * 가는 링크(`/club/{groupId}/...`, 이미 임베드 경로로 바뀐 `/embed/clubs/{groupId}/...`)를
 * 임베드 URL 로 바꾼다. 다른 클럽·상세 밖 경로는 null — `navigation.openNative` 로 앱에 넘긴다.
 */
export function embeddedClubDetailDestination(currentPath: string, destination: string, forBack = false): string | null {
  const current = CLUB_EMBED.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const club = /^\/(?:club|embed\/clubs)\/([^/]+)(.*)$/.exec(path);
  const section = club?.[2] ?? "";
  if (!club || club[1] !== current[2] || !CLUB_DETAIL_SECTION.test(section)) return null;
  const nativeMeeting = embeddedNativeMeetingDestination(currentPath, destination);
  const detailSection = section.replace(/\/$/, "");
  const returningFromLive = currentPath.replace(/\/$/, "") ===
    `/${current[1]}/embed/clubs/${current[2]}${detailSection}/live`;
  if (nativeMeeting && !forBack && !returningFromLive) return null;
  return `/${current[1]}/embed/clubs/${current[2]}${section.replace(/\/$/, "")}${target.search}${target.hash}`;
}

/**
 * 코스 상세 임베드(`/{lang}/embed/courses/{courseId}`) 안에서 **같은 코스** 상세(`/course/{id}`,
 * 탭 쿼리 포함)로 가는 링크는 임베드 안에 둔다. 다른 코스·편집(`/course/{id}/edit`)·상세 밖 경로는
 * null — `navigation.openNative` 로 앱에 넘긴다(다른 코스는 앱이 새 상세로 push).
 */
export function embeddedCourseDetailDestination(currentPath: string, destination: string): string | null {
  const current = /^\/(ko|en)\/embed\/courses\/([^/]+)\/?$/.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const course = /^\/(?:course|embed\/courses)\/([^/]+)\/?$/.exec(path);
  if (!course || course[1] !== current[2]) return null;
  return `/${current[1]}/embed/courses/${current[2]}${target.search}${target.hash}`;
}

/**
 * 세그먼트 상세 임베드(`/{lang}/embed/segments/{segmentId}`) 안에서 **같은 세그먼트** 상세
 * (`/segment/{id}`, 탭·드릴다운 쿼리 포함)로 가는 링크는 임베드 안에 둔다. 다른 세그먼트·하위 경로
 * (`/segment/{id}/...`)·상세 밖 경로·다른 origin 은 null — `navigation.openNative` 로 앱에 넘긴다
 * (다른 세그먼트는 앱이 새 상세로 push). 코스 상세 임베드와 같은 규칙이다.
 */
export function embeddedSegmentDetailDestination(currentPath: string, destination: string): string | null {
  const current = /^\/(ko|en)\/embed\/segments\/([^/]+)\/?$/.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const segment = /^\/(?:segment|embed\/segments)\/([^/]+)\/?$/.exec(path);
  if (!segment || segment[1] !== current[2]) return null;
  return `/${current[1]}/embed/segments/${current[2]}${target.search}${target.hash}`;
}

/**
 * 내 프로필 임베드의 제자리 탭(#2076). 프로필 머리 아래 탭 줄이 아래 내용만 바꾼다 — 「프로필」은 하위 경로 없음.
 * 웹 `/athlete/me/{tab}` 과 같은 이름이다.
 */
export const OWN_PROFILE_TABS = ["activities", "records", "friends", "gear"] as const;
export type OwnProfileTab = "profile" | typeof OWN_PROFILE_TABS[number];

/** 임베드 하위 경로(`activities` 등, 앞뒤 `/` 무시) → 탭. 빈 경로는 「프로필」, 모르는 경로는 null. */
export function ownProfileTabForSubpath(subpath: string | undefined): OwnProfileTab | null {
  const value = (subpath ?? "").replace(/^\/+|\/+$/g, "");
  if (value === "") return "profile";
  return OWN_PROFILE_TABS.find(tab => tab === value) ?? null;
}

/** 선수 프로필 임베드 경로(탭 하위 경로 포함). [1] 언어, [2] 선수 ID. */
const OWN_PROFILE_EMBED_PATH = /^\/(ko|en)\/embed\/athlete\/([^/]+)(?:\/(?:activities|records|friends|gear))?\/?$/;

/**
 * 선수 프로필 임베드(`/{lang}/embed/athlete/{userId}`) 안에서 **같은 선수** 프로필(`/athlete/{id}`, 쿼리·해시
 * 포함)로 가는 링크는 임베드 안에 둔다. 다른 선수·하위 경로(`/athlete/{id}/...`)·프로필 밖 경로·다른 origin 은
 * null — `navigation.openNative` 로 앱에 넘긴다(다른 선수는 앱이 새 프로필로 연다).
 */
export function embeddedAthleteProfileDestination(currentPath: string, destination: string): string | null {
  // 내 프로필 탭(운동일지·연간 기록·친구·장비, #2041·#2066·#2076)에서 같은 선수 프로필로 가는 링크도 임베드 안에서 연다.
  const current = OWN_PROFILE_EMBED_PATH.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const athlete = /^\/(?:athlete|embed\/athlete)\/([^/]+)\/?$/.exec(path);
  if (!athlete || athlete[1] !== current[2]) return null;
  return `/${current[1]}/embed/athlete/${current[2]}${target.search}${target.hash}`;
}

/**
 * 내 프로필 임베드(`/{lang}/embed/athlete/{uid}`)의 탭 — 「운동일지」(`/athlete/me/activities`)·「연간 기록」(`/athlete/me/records`)·
 * 「친구」(`/athlete/me/friends`)·「장비」(`/athlete/me/gear`) — 은 같은 임베드의 `/{lang}/embed/athlete/{uid}/{tab}` 으로 열어
 * 프로필 머리·탭 줄은 둔 채 아래 내용만 바꾼다(#2041·#2066·#2076). 쿼리(`?import=1`·`?date=…&day=…&detail=record-day`·
 * `?view=subscribers`)와 해시는 그대로 넘겨 탭 내용이 같은 뜻으로 읽는다. 「프로필」 탭(`/athlete/me`)은 어느 탭에서 눌러도
 * 같은 임베드 프로필에 머문다. 탭 줄이 직접 쓰는 같은 선수의 임베드 경로(`/embed/athlete/{uid}/{tab}`)도 그대로 둔다.
 * `/athlete/me/...` 링크는 내 프로필에만 그려지고, 탭 라우트도 소유자가 아니면 프로필로 돌리므로 남의 프로필에서는 이전과 같다.
 */
export function embeddedAthleteOwnPageDestination(currentPath: string, destination: string): string | null {
  const current = OWN_PROFILE_EMBED_PATH.exec(currentPath);
  if (!current || !isEmbeddableAthleteId(current[2])) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const profilePath = `/${current[1]}/embed/athlete/${current[2]}`;
  const own = /^\/athlete\/me(?:\/(activities|records|friends|gear))?\/?$/.exec(path)
    ?? (() => {
      const embedded = /^\/embed\/athlete\/([^/]+)\/(activities|records|friends|gear)\/?$/.exec(path);
      return embedded && embedded[1] === current[2] ? [embedded[0], embedded[2]] : null;
    })();
  if (!own) return null;
  return `${profilePath}${own[1] ? `/${own[1]}` : ""}${target.search}${target.hash}`;
}

/** 같은 이벤트의 상세·등록·결과·관리 화면은 앱을 벗어나지 않는다. */
export function embeddedEventDetailDestination(currentPath: string, destination: string): string | null {
  const current = /^\/(ko|en)\/embed\/event\/([A-Za-z0-9_-]{1,128})(\/.*)?$/.exec(currentPath);
  if (!current) return null;
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/)/, "");
  const currentMeeting = /^\/meeting\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})(?:\/(?:edit|live|indoor|reopen))?\/?$/.exec(current[3] ?? "");
  const meeting = CLUB_MEETING.exec(target.pathname);
  const indoorSection = currentMeeting && currentMeeting[2] === current[2] &&
    `/meeting/${currentMeeting[1]}/${current[2]}/indoor`;
  const indoorPath = indoorSection && `/${current[1]}/embed/event/${current[2]}${indoorSection}`;
  if (indoorPath && ((meeting?.[3] === "new" && !meeting[4] && path.startsWith("/club/") &&
      currentMeeting?.[1] === meeting[2]) || target.pathname === indoorPath) &&
      target.searchParams.get("from") === current[2] && target.searchParams.get("purpose") === "indoor" &&
      [...target.searchParams].length === 2) {
    return indoorPath + target.search;
  }
  // 「다음 모임 열기」·「이 모임 다시 열기」: 같은 클럽·같은 모임을 원본으로 한 작성 화면만 임베드 안에서 연다.
  const reopenPath = currentMeeting && currentMeeting[2] === current[2] &&
    `/${current[1]}/embed/event/${current[2]}/meeting/${currentMeeting[1]}/${current[2]}/reopen`;
  if (reopenPath && ((meeting?.[3] === "new" && !meeting[4] && path.startsWith("/club/") &&
      currentMeeting?.[1] === meeting[2]) || target.pathname === reopenPath) &&
      target.searchParams.get("from") === current[2] && [...target.searchParams].length === 1) {
    return reopenPath + target.search;
  }
  if (meeting && path.startsWith("/club/") && meeting[3] === current[2] &&
      (!currentMeeting || meeting[2] === currentMeeting[1]) && (meeting[4] !== "edit" || currentMeeting?.[2] === current[2])) {
    return `/${current[1]}/embed/event/${current[2]}/meeting/${meeting[2]}/${meeting[3]}${meeting[4] ? `/${meeting[4]}` : ""}${target.search}${target.hash}`;
  }
  const event = /^\/(?:event|embed\/event)\/([^/]+)(.*)$/.exec(path);
  const section = event?.[2] ?? "";
  const meetingSection = /^\/meeting\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})(?:\/(live|edit))?\/?$/.exec(section);
  const knownSection = /^(?:\/(?:register|results|host(?:\/(?:edit|participants))?))?\/?$/.test(section)
    || (meetingSection !== null && meetingSection[2] === current[2] && (!currentMeeting || meetingSection[1] === currentMeeting[1])
      && (meetingSection[3] !== "edit" || currentMeeting?.[2] === current[2]));
  if (!event || event[1] !== current[2] || !knownSection) return null;
  return `/${current[1]}/embed/event/${current[2]}${section.replace(/\/$/, "")}${target.search}${target.hash}`;
}

/** 코치·허브 임베드가 자기 WebView 안에서 처리하는 목적지. 없으면 null(앱으로 넘김). */
export function embeddedInternalDestination(currentPath: string, destination: string, currentSearch = ""): string | null {
  return embeddedCoachDestination(currentPath, destination)
    ?? embeddedRecordsStudioDestination(currentPath, destination, currentSearch)
    ?? embeddedHubDestination(currentPath, destination)
    ?? embeddedClubDetailDestination(currentPath, destination)
    ?? embeddedCourseDetailDestination(currentPath, destination)
    ?? embeddedSegmentDetailDestination(currentPath, destination)
    ?? embeddedAthleteProfileDestination(currentPath, destination)
    ?? embeddedAthleteOwnPageDestination(currentPath, destination)
    ?? embeddedEventDetailDestination(currentPath, destination);
}

/**
 * 검색 임베드가 폼 아래에 그리는 결과 목록. 활동(웹 홈 피드)은 없다 — 앱으로 넘긴다.
 * 사람·게시글 결과는 탐색 서브탭이 커뮤니티로 합쳐진 뒤에도 각 목록 화면을 그대로 쓴다.
 */
export type EmbeddedSearchResult = "clubs" | "courses" | "segments" | "events" | "athletes" | "board";

/** MobileMenuSearch 가 이동하려는 웹 목록 경로 → 검색 임베드 결과 종류와 그 목록이 읽을 쿼리. */
export function searchResultForDestination(destination: string): { result: EmbeddedSearchResult; params: URLSearchParams } | null {
  const target = new URL(destination, "https://embedded.invalid");
  if (target.origin !== "https://embedded.invalid") return null;
  const path = target.pathname.replace(/^\/(ko|en)(?=\/|$)/, "") || "/";
  const result: EmbeddedSearchResult | null = /^\/clubs\/?$/.test(path) ? "clubs"
    : /^\/explore\/courses\/?$/.test(path) ? "courses"
    : /^\/explore\/segments\/?$/.test(path) ? "segments"
    : /^\/explore\/events\/?$/.test(path) ? "events"
    : /^\/explore\/athletes\/?$/.test(path) ? "athletes"
    : /^\/community\/board\/?$/.test(path) ? "board"
    : null;
  return result ? { result, params: target.searchParams } : null;
}
