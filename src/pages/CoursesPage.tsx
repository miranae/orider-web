import { useSearchResultsAnalytics } from "../hooks/useSearchResultsAnalytics";
import InfoTip from "../components/InfoTip";
import { useEmbeddedContent } from "../embedded/surfaceLoading";
import { useEmbeddedMode } from "../embedded/EmbeddedNavigationContext";
import { useFirebaseServices } from "../contexts/FirebaseServicesContext";
import { SEARCH_PAGE_SIZE, usePagedSearch } from "../hooks/usePagedSearch";
import { useMyCourseCatalog } from "../hooks/useCourses";
import { worldHttpOrigin } from "../features/voice-room/useVoiceRoom";
import "../features/courses/course-review.css";
import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { stripLangPrefix } from "../i18n/detector";
import { useTranslation } from "react-i18next";
import { LocalizedLink as Link } from "../components/LocalizedLink";
import { useLocalizedNavigate as useNavigate } from "../hooks/useLocalizedNavigate";
import type { LngLatBounds } from "mapbox-gl";
import { logClientError } from "../services/errorLogger";
import { useAuth } from "../contexts/AuthContext";
import { useDefaultSport, useStatedSport } from "../hooks/useDefaultSport";
import { useMediaQuery } from "../hooks/useMobile";
import { getMapboxToken } from "../utils/mapbox";
import { isEnterSubmit } from "../utils/isEnterSubmit";
import { ChevronDown } from "lucide-react";
import { ErrorState, LoadingSkeleton, Resolvable } from "../components/redesign";
import { Button, buttonClass, Chip, Text, Input } from "../theme/components";
import { ICON_SIZE } from "../theme/tokens/icon";
import { CourseList } from "../features/courses/CourseList";
import { CoursesMap, isCourseInBounds } from "../features/courses/CoursesMap";
import { filterAndSortCourses, type SortMode, type SurfaceFilter } from "../features/courses/courseCatalog";
import { courseFilterScale } from "../features/courses/courseFilterScale";
import { applyCourseSportFilter, COURSE_SPORT_FILTERS, courseFilterScaleSport, defaultCourseSportFilter, isOtherSportCourse, type CourseSportFilter } from "../features/courses/courseSports";
import type { CourseData, LatLngTuple } from "../features/courses/courseSnapshot";
import ChallengeFeed from "../components/discover/ChallengeFeed";
import CourseSegmentSearch from "../components/discover/CourseSegmentSearch";
import { searchVisibleCoursesPage, useCourseCatalog } from "../features/courses/useCourseCatalog";

const COURSES_CONTROL_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-4)",
  padding: "var(--space-6) var(--space-4) var(--space-4)",
  background: "var(--bg-0)",
  borderBottom: "1px solid var(--line-soft)",
};

const COURSES_FILTER_ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  columnGap: "var(--space-4)",
  rowGap: "var(--space-2)",
  marginTop: "var(--space-2)",
  paddingInlineEnd: "var(--space-8)",
  scrollPaddingInline: "var(--space-4)",
};

const COURSES_FILTER_GROUP_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
};

/** `embedded`: 앱 탐색 임베드는 웹 경로(/explore/courses)가 아니어도 항상 보이는 화면이다. */
export default function CoursesPage({ embedded = false }: { embedded?: boolean } = {}) {
  const mapboxToken = getMapboxToken();
  const { t } = useTranslation("course");
  const { user, signIn } = useAuth();
  // 코스는 종목 공용이다. 보는 사람의 종목(앱 `sport=`, 웹 프로필)에 맞춰 필터 입력 범위만 바꾼다(#2201).
  const viewerSport = useDefaultSport();
  // 종목 태그(#2230): 조건 칸의 "종목"은 보는 사람이 밝힌 종목으로 시작한다 — 러너에게 "자전거만", 라이더에게 "러닝만"
  // 코스가 기본으로 빠진다. 종목을 모르는 방문자는 "전체"다(자전거 폴백을 쓰지 않는다, P9). 보는 종목이 바뀌면 처음 값으로 돌아간다.
  const defaultSportFilter = defaultCourseSportFilter(useStatedSport());
  const [sportFilter, setSportFilter] = useState<CourseSportFilter>(defaultSportFilter);
  const [appliedDefaultSportFilter, setAppliedDefaultSportFilter] = useState(defaultSportFilter);
  if (appliedDefaultSportFilter !== defaultSportFilter) {
    setAppliedDefaultSportFilter(defaultSportFilter);
    setSportFilter(defaultSportFilter);
  }
  // 거리·고도 범위는 고른 종목을 따른다(러너가 "자전거"를 고르면 자전거 범위).
  const filterScale = courseFilterScale(courseFilterScaleSport(sportFilter, viewerSport));
  const services = useFirebaseServices();
  const navigate = useNavigate();
  const location = useLocation();
  const embeddedMode = useEmbeddedMode();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryParam = searchParams.get("q")?.trim() ?? "";
  const surfaceParam = searchParams.get("surface") ?? "";
  const difficultyParam = searchParams.get("difficulty") ?? "";
  const isVisible = embedded || stripLangPrefix(location.pathname) === "/explore/courses";
  const [hasRendered, setHasRendered] = useState(isVisible);

  useEffect(() => {
    if (isVisible) setHasRendered(true);
  }, [isVisible]);

  const mineOnly = !!user && searchParams.get("mine") === "1";
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>("latest");
  const publicCatalog = useCourseCatalog(sortMode, undefined, SEARCH_PAGE_SIZE, !queryParam && !mineOnly);
  const myCatalog = useMyCourseCatalog(mineOnly);
  const { loadingMore, loadMore } = publicCatalog;
  const [surfaceFilter, setSurfaceFilter] = useState<SurfaceFilter>("");
  const [difficultyFilter, setDifficultyFilter] = useState<number | null>(null);
  const [distanceMinKm, setDistanceMinKm] = useState(0);
  const [distanceMaxKm, setDistanceMaxKm] = useState(filterScale.distanceMaxKm);
  const [elevationMinM, setElevationMinM] = useState(0);
  const [elevationMaxM, setElevationMaxM] = useState(filterScale.elevationMaxM);
  // 보는 종목이 바뀌면(앱의 종목 전환, 웹 프로필 로딩 뒤) 다른 범위의 값이 남지 않게 거리·고도를 처음 값으로 되돌린다.
  const [appliedScaleId, setAppliedScaleId] = useState(filterScale.id);
  if (appliedScaleId !== filterScale.id) {
    setAppliedScaleId(filterScale.id);
    setDistanceMinKm(0);
    setDistanceMaxKm(filterScale.distanceMaxKm);
    setElevationMinM(0);
    setElevationMaxM(filterScale.elevationMaxM);
  }
  const [regionFilter, setRegionFilter] = useState("");
  // 위치+반경 필터(#495) — 내 주변 코스. geolocation 1회 취득 후 km 반경 클라 필터.
  const [myLoc, setMyLoc] = useState<{ lat: number; lng: number } | null>(null);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [locating, setLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState(queryParam);
  const [inputValue, setInputValue] = useState(queryParam);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapBounds, setMapBounds] = useState<LngLatBounds | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [locationError, setLocationError] = useState("");
  // 위치 확인이 시간 초과·일시 실패면 실패 문구를 눌러 같은 반경으로 다시 요청한다(권한 거부는 브라우저에서만 풀 수 있어 그대로 둔다).
  const [locationRetryKm, setLocationRetryKm] = useState<number | null>(null);
  const [mobileMapOpen, setMobileMapOpen] = useState(false);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const isDesktop = useMediaQuery("(min-width: 64rem)"); // Tailwind lg — 지도·목록이 나란히 놓이는 폭
  const resultsAreaRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // 지도를 열기 직전의 스크롤 위치. 화면 구성에 따라 스크롤하는 요소가 달라 목록과 그 조상을 모두 기억한다.
  const savedScrollRef = useRef<Array<[Element, number]>>([]);
  const searchPolylineCache = useRef<Map<string, LatLngTuple[]>>(new Map());
  const searchPolylineValueCache = useRef<Map<string, string>>(new Map());
  const mapUnavailable = !mapboxToken || mapFailed;

  useEffect(() => {
    setSearchQuery(queryParam);
    setInputValue(queryParam);
    setSelectedId(null);
    setHoveredId(null);
  }, [queryParam]);
  // 지도를 연 채 조건을 바꾸면 예전 위치는 뜻이 없다 — 접을 때 목록 처음을 보인다.
  useEffect(() => {
    savedScrollRef.current = savedScrollRef.current.map(([element]) => [element, 0]);
  }, [searchQuery, mineOnly, sortMode, sportFilter, surfaceFilter, difficultyFilter, distanceMinKm, distanceMaxKm, elevationMinM, elevationMaxM, regionFilter, radiusKm]);
  // 지도는 목록 맨 위에 열리므로 그리기 전에 그 자리로 옮기고, 접으면 보던 위치로 돌아온다(#2487).
  useLayoutEffect(() => {
    if (mobileMapOpen) resultsAreaRef.current?.scrollIntoView?.({ block: "start" });
    else for (const [element, top] of savedScrollRef.current) element.scrollTop = top;
  }, [mobileMapOpen]);
  useEffect(() => {
    setSurfaceFilter(["paved", "gravel", "mixed"].includes(surfaceParam) ? surfaceParam as SurfaceFilter : "");
  }, [surfaceParam]);
  useEffect(() => {
    setDifficultyFilter(/^[1-5]$/.test(difficultyParam) ? Number(difficultyParam) : null);
  }, [difficultyParam]);

  const updateRouteFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value); else next.delete(key);
    setSearchParams(next, { replace: true });
  };

  const serverSearch = usePagedSearch(
    searchQuery.trim() && !mineOnly ? JSON.stringify([searchQuery.trim(), user?.uid]) : null,
    (cursor: string | null) =>
      searchVisibleCoursesPage(services, searchQuery, SEARCH_PAGE_SIZE, searchPolylineCache.current, searchPolylineValueCache.current, undefined, cursor),
  );
  const { items: serverSearchCourses, loading: serverSearchLoading, error: serverSearchError } = serverSearch;

  // 내 코스는 검색어가 있어도 직접 읽은 목록을 화면에서 거른다.
  const searchingPublic = !!searchQuery && !mineOnly;
  const catalog = mineOnly ? myCatalog : publicCatalog;
  const activeCourses = searchingPublic ? serverSearchCourses : catalog.courses;
  const activePolylineCache = searchingPublic ? searchPolylineCache : catalog.polylineCache;
  const hasMore = mineOnly ? false : searchQuery ? serverSearch.hasMore : publicCatalog.hasMore;

  const matchedCourses = useMemo(() => {
    return filterAndSortCourses(activeCourses, {
      searchQuery,
      sortMode,
      surfaceFilter,
      difficultyFilter,
      distanceMinKm: distanceMinKm > 0 ? distanceMinKm : null,
      distanceMaxKm: distanceMaxKm < filterScale.distanceMaxKm ? distanceMaxKm : null,
      elevationMinM: elevationMinM > 0 ? elevationMinM : null,
      elevationMaxM: elevationMaxM < filterScale.elevationMaxM ? elevationMaxM : null,
      regionFilter,
      myLoc,
      radiusKm,
    });
  }, [activeCourses, searchQuery, sortMode, surfaceFilter, difficultyFilter, distanceMinKm, distanceMaxKm, elevationMinM, elevationMaxM, regionFilter, myLoc, radiusKm, filterScale]);
  // 다른 거르기(내 주변 포함)를 다 건 뒤 종목으로 뺀다 — "N개 숨김"이 지금 조건에서 보였을 수가 되게.
  const { courses: displayCourses, hiddenCount: hiddenOtherSportCountAll } = useMemo(
    () => applyCourseSportFilter(matchedCourses, sportFilter),
    [matchedCourses, sportFilter],
  );

  const regionOptions = useMemo(() => {
    return Array.from(new Set(activeCourses.flatMap((course) => course.regions))).filter(Boolean).sort((a, b) => a.localeCompare(b));
  }, [activeCourses]);

  const activeFilterCount = [
    sportFilter !== defaultSportFilter,
    surfaceFilter !== "", difficultyFilter !== null,
    distanceMinKm > 0 || distanceMaxKm < filterScale.distanceMaxKm,
    elevationMinM > 0 || elevationMaxM < filterScale.elevationMaxM,
    regionFilter !== "", myLoc != null && radiusKm != null,
  ].filter(Boolean).length;
  const requestNearby = (km: number) => {
    setLocating(true);
    setLocationError("");
    setLocationRetryKm(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setMyLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setRadiusKm(km); setLocating(false); },
      (err) => {
        logClientError("CoursesPage.geolocation", err, {});
        const permissionDenied = err.code === 1 /* PERMISSION_DENIED */;
        setLocationError(embedded && permissionDenied ? t("error.locationPermissionRequired") : t("error.locationFailed"));
        setLocationRetryKm(permissionDenied && !embedded ? null : km);
        setLocating(false);
      },
      { timeout: 8000, maximumAge: 300000 },
    );
  };
  const resetFilters = () => {
    setSportFilter(defaultSportFilter);
    setSurfaceFilter(""); setDifficultyFilter(null);
    const next = new URLSearchParams(searchParams);
    next.delete("surface"); next.delete("difficulty");
    setSearchParams(next, { replace: true });
    setDistanceMinKm(0); setDistanceMaxKm(filterScale.distanceMaxKm);
    setElevationMinM(0); setElevationMaxM(filterScale.elevationMaxM);
    setRegionFilter(""); setRadiusKm(null);
  };

  const visibleOnMap = useMemo(() => {
    if (mapUnavailable) return displayCourses;
    if (!mapBounds) return displayCourses;
    return displayCourses.filter((c) => isCourseInBounds(c, mapBounds, activePolylineCache.current));
  }, [activePolylineCache, displayCourses, mapBounds, mapUnavailable]);

  // 목록이 지도 범위로 좁혀지면 숨긴 수도 그 범위에서 센다 — 안내대로 "전체"를 고르면 그만큼 목록에 늘어나게.
  const hiddenOtherSportCount = useMemo(() => {
    if (searchQuery || mapUnavailable || !mapBounds || hiddenOtherSportCountAll === 0) return hiddenOtherSportCountAll;
    return matchedCourses.filter((c) => isOtherSportCourse(c.sports, sportFilter) && isCourseInBounds(c, mapBounds, activePolylineCache.current)).length;
  }, [activePolylineCache, hiddenOtherSportCountAll, mapBounds, mapUnavailable, matchedCourses, searchQuery, sportFilter]);

  // 고른 코스가 거르기로 빠지면 선택을 푼다 — 고정 목록(frozenList)과 상세 창에 빠진 코스가 남지 않게.
  useEffect(() => {
    if (selectedId && !displayCourses.some((c) => c.id === selectedId)) {
      setSelectedId(null);
      setHoveredId(null);
    }
  }, [displayCourses, selectedId]);

  const [frozenList, setFrozenList] = useState<{ sport: CourseSportFilter; courses: CourseData[] } | null>(null);

  useEffect(() => {
    if (selectedId) {
      if (frozenList?.sport !== sportFilter) setFrozenList({ sport: sportFilter, courses: visibleOnMap });
    } else {
      setFrozenList(null);
    }
  }, [selectedId, visibleOnMap, frozenList, sportFilter]);

  const mapListCourses = frozenList?.sport === sportFilter ? frozenList.courses : visibleOnMap;
  const listCourses = searchQuery ? displayCourses : mapListCourses;

  const handleSelectCourse = useCallback((id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
    setHoveredId(id);
  }, []);

  const handleMapSelectCourse = useCallback((id: string) => {
    setSelectedId(id);
    setHoveredId(id);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedId(null);
    setHoveredId(null);
  }, []);

  const applySearch = (nextQuery: string) => {
    setSearchQuery(nextQuery);
    handleClearSelection();

    const nextParams = new URLSearchParams(searchParams);
    if (nextQuery) nextParams.set("q", nextQuery);
    else nextParams.delete("q");
    setSearchParams(nextParams, { replace: true });
  };
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (isEnterSubmit(e.nativeEvent)) applySearch(inputValue.trim());
  };

  const scrollToCard = useCallback((id: string) => {
    const el = cardRefs.current.get(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setHoveredId(id);
    }
  }, []);

  const handleOpenCourse = useCallback((id: string) => {
    navigate(`/course/${id}`);
  }, [navigate]);

  const handleMapInteraction = useCallback(() => {
    setSelectedId(null);
    setHoveredId(null);
  }, []);

  const handleMapFailed = useCallback((error: unknown, context?: Record<string, unknown>) => {
    logClientError("CoursesPage.map", error, context);
    setMapFailed(true);
  }, []);

  const handleRetryMap = useCallback(() => {
    setMapFailed(false);
    setMapBounds(null);
  }, []);

  const selectedCourse = useMemo(
    () => activeCourses.find((course) => course.id === selectedId) ?? null,
    [activeCourses, selectedId],
  );
  const activeLoadError = searchingPublic ? serverSearchError : catalog.error;
  const activeLoading = searchingPublic ? serverSearchLoading : catalog.loading;

  useEmbeddedContent("courses", { loading: !hasRendered || activeLoading, error: activeLoadError });
  useSearchResultsAnalytics({
    category: "course", query: searchQuery, ready: hasRendered && !activeLoading && !activeLoadError,
    count: listCourses.length, hasMore: searchingPublic && serverSearch.hasMore,
  });
  const toggleMobileMap = () => {
    if (!mobileMapOpen) {
      const positions: Array<[Element, number]> = [];
      for (let element: Element | null = listRef.current; element; element = element.parentElement) positions.push([element, element.scrollTop]);
      savedScrollRef.current = positions;
    }
    setMobileMapOpen(!mobileMapOpen);
  };
  if (!hasRendered) return null;

  // 데스크톱은 검색 줄만 고정하고 제목·설명은 목록과 함께 스크롤한다(#2490). 목록이 없는 로딩·오류 때는 위에 둔다.
  const headInList = isDesktop && !activeLoading && !activeLoadError;
  const catalogHead = (
    <div className="course-catalog-head">
      <div className="min-w-0">
        <Text data-testid="E1-0" as="h1" variant="pageTitle" className="explore-page-title">{t("title")}</Text>
        <p className="course-catalog-subtitle text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>
          {t("subtitle")}
        </p>
        {!embedded && !embeddedMode && worldHttpOrigin(services.auth?.app?.options.projectId) && (
          <Link data-testid="course-live-riders" to="/explore/courses/live" className={buttonClass({ variant: "secondary" })} style={{ marginTop: "var(--space-2)" }}>
            {t("liveRiders")}
          </Link>
        )}
      </div>
      {user ? (
        <span data-testid="E1-5" className="course-create-head"><Link data-testid="E1-5-1" to="/course/create" className={`${buttonClass({ variant: 'primary', className: 'whitespace-nowrap' })}`}>
          {t("button.create")}
        </Link></span>
      ) : (
        <Button data-testid="E1-5-2" variant="secondary" className="whitespace-nowrap" onClick={() => { void signIn(); }}>
          {t("guest.signInCta")}
        </Button>
      )}
    </div>
  );

  return (
    <div className="course-catalog flex flex-col -mx-4 -my-6" style={{ height: "calc(100dvh - 56px)" }}>
      {/* 컨트롤 바 */}
      <div className="flex-shrink-0" style={headInList ? { ...COURSES_CONTROL_STACK_STYLE, paddingTop: "var(--space-3)", paddingBottom: "var(--space-3)" } : COURSES_CONTROL_STACK_STYLE}>
        {!headInList && catalogHead}

        <div className="course-catalog-search flex flex-col sm:flex-row" style={{ gap: "var(--space-3)" }}>
          <div data-testid="E1-1" className="relative flex-1">
            <button
              aria-label={t("search.submit")}
              onClick={() => applySearch(inputValue.trim())}
              className={buttonClass({ variant: "ghost", className: "course-search-action transition-colors" })}
              style={{ color: "var(--ink-3)" }}
            >
              <svg width={ICON_SIZE.md} height={ICON_SIZE.md} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </button>
            <Input data-testid="E1-1-1"
              type="search"
              enterKeyHint="search"
              aria-label={t("search.placeholder")}
              placeholder={t("search.placeholder")}
              value={inputValue}
              onChange={(e) => {
                const value = e.target.value;
                setInputValue(value);
                if (value === "" && searchQuery) applySearch("");
              }}
              onKeyDown={handleKeyDown}
              className="course-search-input w-full"

            />
          </div>
          {/* 앱 탐색 임베드는 제목·부제가 숨어 「새 코스」가 혼자 한 줄을 차지했다 — 그때만 검색창 같은 줄에 둔다(#1976) */}
          {user && (
            <Link data-testid="E1-5-3" to="/course/create" className={buttonClass({ variant: "primary", className: "course-create-inline whitespace-nowrap" })}>
              {t("button.create")}
            </Link>
          )}
          <div className="course-catalog-actions flex" style={{ gap: "var(--space-2)" }}>
            {/* 정렬·범위는 HIG 필터 칩(G2) — 동작 버튼(새 코스·지도 보기)과 모양을 구분한다 */}
            {user && <Chip data-testid="E1-3-7" selectable selected={mineOnly} className="whitespace-nowrap" onClick={() => { const next = new URLSearchParams(searchParams); if (mineOnly) next.delete("mine"); else next.set("mine", "1"); setSearchParams(next, embeddedMode || embedded ? { replace: true } : undefined); }}>{t("myCourses")}</Chip>}

            {([
              { id: "latest" as SortMode, label: t("sort.latest") },
              { id: "popular" as SortMode, label: t("sort.popular") },
            ]).map((s) => (
              <Chip data-testid="E1-3-5"
                key={s.id}
                selectable selected={sortMode === s.id} onClick={() => setSortMode(s.id)} className="whitespace-nowrap"
              >
                {s.label}
              </Chip>
            ))}
            {/* 모바일 전용(데스크톱은 CSS 로 숨김): 정렬 칩과 같은 줄에 두어 목록이 한 줄 더 위에서 시작한다 */}
            <div className="course-catalog-filter-toolbar">
              <Chip selectable aria-expanded={mobileFiltersOpen} aria-controls="course-catalog-filter-controls" onClick={() => setMobileFiltersOpen(open => !open)}>{t("filter.conditions", { count: activeFilterCount })}<ChevronDown aria-hidden="true" size={ICON_SIZE.sm} /></Chip>
              {activeFilterCount > 0 && <Button data-testid="course-mobile-reset" variant="secondary" size="sm" onClick={resetFilters}>{t("filter.reset")}</Button>}
            </div>
          </div>
        </div>

        {/* 노면/난이도 다축 필터(#489) + 거리/고도/지역 탐색 필터(#243) — 접기 토글은 모바일에서 정렬 칩 줄에 있다 */}
        <div id="course-catalog-filter-controls" data-collapsed={!mobileFiltersOpen} data-testid="E1-3" className="course-catalog-filters" style={COURSES_FILTER_ROW_STYLE}>
          <div role="group" aria-label={t("edit.sports")} data-testid="course-sport-filter-group" className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("edit.sports")}</span>
            {COURSE_SPORT_FILTERS.map((value) => (
              <Chip key={value} selectable selected={sportFilter === value} onClick={() => setSportFilter(value)}>
                {value === "all" ? t("filter.all") : t(`filter.sport.${value}`)}
              </Chip>
            ))}
          </div>
          <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("edit.surface")}</span>
            {([
              { v: "" as const, label: t("filter.all") },
              { v: "paved" as const, label: t("edit.surface.paved") },
              { v: "gravel" as const, label: t("edit.surface.gravel") },
              { v: "mixed" as const, label: t("edit.surface.mixed") },
            ]).map((o) => {
              const active = surfaceFilter === o.v;
              return (
                <Chip data-testid="E1-3-1" key={o.v || "all"} selectable selected={active} onClick={() => updateRouteFilter("surface", o.v)}>
                  {o.label}
                </Chip>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.distance")}</span>
            {filterScale.distancePresets.length > 0 && (
              <div role="group" aria-label={t("filter.runDistancePresets")} className="flex items-center" style={COURSES_FILTER_GROUP_STYLE}>
                {filterScale.distancePresets.map((preset) => {
                  const active = distanceMinKm === preset.minKm && distanceMaxKm === preset.maxKm;
                  return (
                    <Chip key={preset.id} selectable selected={active} className="whitespace-nowrap"
                      onClick={() => {
                        setDistanceMinKm(active ? 0 : preset.minKm);
                        setDistanceMaxKm(active ? filterScale.distanceMaxKm : preset.maxKm);
                      }}
                    >
                      {t(`filter.runDistance.${preset.id}`)}
                    </Chip>
                  );
                })}
              </div>
            )}
            <label className="flex items-center" style={{ gap: "var(--space-1)" }}>
              <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.min")}</span>
              <input data-testid="E1-3-2"
                type="range"
                min={0}
                max={filterScale.distanceMaxKm}
                step={filterScale.distanceStepKm}
                value={distanceMinKm}
                onChange={(e) => setDistanceMinKm(Math.min(Number(e.target.value), distanceMaxKm))}
                aria-label={t("filter.distanceMin")}
              />
              <span className="text-[length:var(--fs-xs)] tabular-nums" style={{ color: "var(--ink-2)", minWidth: "3.5rem" }}>
                {t("filter.kmValue", { value: distanceMinKm })}
              </span>
            </label>
            <label className="flex items-center" style={{ gap: "var(--space-1)" }}>
              <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.max")}</span>
              <input
                type="range"
                min={0}
                max={filterScale.distanceMaxKm}
                step={filterScale.distanceStepKm}
                value={distanceMaxKm}
                onChange={(e) => setDistanceMaxKm(Math.max(Number(e.target.value), distanceMinKm))}
                aria-label={t("filter.distanceMax")}
              />
              <span className="text-[length:var(--fs-xs)] tabular-nums" style={{ color: "var(--ink-2)", minWidth: "3.5rem" }}>
                {distanceMaxKm >= filterScale.distanceMaxKm ? t("filter.kmValuePlus", { value: filterScale.distanceMaxKm }) : t("filter.kmValue", { value: distanceMaxKm })}
              </span>
            </label>
          </div>
          <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.elevation")}</span>
            <label className="flex items-center" style={{ gap: "var(--space-1)" }}>
              <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.min")}</span>
              <input
                type="range"
                min={0}
                max={filterScale.elevationMaxM}
                step={filterScale.elevationStepM}
                value={elevationMinM}
                onChange={(e) => setElevationMinM(Math.min(Number(e.target.value), elevationMaxM))}
                aria-label={t("filter.elevationMin")}
              />
              <span className="text-[length:var(--fs-xs)] tabular-nums" style={{ color: "var(--ink-2)", minWidth: "3.75rem" }}>
                {t("filter.mValue", { value: elevationMinM })}
              </span>
            </label>
            <label className="flex items-center" style={{ gap: "var(--space-1)" }}>
              <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.max")}</span>
              <input
                type="range"
                min={0}
                max={filterScale.elevationMaxM}
                step={filterScale.elevationStepM}
                value={elevationMaxM}
                onChange={(e) => setElevationMaxM(Math.max(Number(e.target.value), elevationMinM))}
                aria-label={t("filter.elevationMax")}
              />
              <span className="text-[length:var(--fs-xs)] tabular-nums" style={{ color: "var(--ink-2)", minWidth: "3.75rem" }}>
                {elevationMaxM >= filterScale.elevationMaxM ? t("filter.mValuePlus", { value: filterScale.elevationMaxM }) : t("filter.mValue", { value: elevationMaxM })}
              </span>
            </label>
          </div>
          {regionOptions.length > 0 && (
            <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
              <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.region")}</span>
              <Chip data-testid="E1-3-3" onClick={() => setRegionFilter("")} selectable selected={!regionFilter}>
                {t("filter.all")}
              </Chip>
              {regionOptions.slice(0, 12).map((region) => {
                const active = regionFilter === region;
                return (
                  <Chip key={region} onClick={() => setRegionFilter(active ? "" : region)} selectable selected={active}>
                    {region}
                  </Chip>
                );
              })}
            </div>
          )}
          {activeFilterCount > 0 && (
            <Button data-testid="E1-3-6"
              type="button"
              variant="secondary"
              size="sm"
              onClick={resetFilters}
              className="course-filter-reset-desktop shrink-0"
            >
              {t("filter.reset")}
            </Button>
          )}
          <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}>{t("filter.nearMe")}</span>
            {([10, 20, 50] as const).map((km) => {
              const active = myLoc != null && radiusKm === km;
              return (
                <Chip data-testid="E1-3-4" key={km} aria-disabled={locating}
                  onClick={() => {
                    if (locating) return; // 위치 확인 중 — 권한 창 응답 전 중복 요청 방지
                    if (active) { setRadiusKm(null); return; }
                    if (myLoc) { setRadiusKm(km); return; }
                    requestNearby(km);
                  }} selectable selected={active}>
                  {t("filter.radiusKm", { km })}
                </Chip>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center" style={COURSES_FILTER_GROUP_STYLE}>
            <span className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)" }}><InfoTip tone="inherit" title={t("difficulty")} content={t("metrics.difficultyHelp")}>{t("difficulty")}</InfoTip></span>
            <Chip onClick={() => updateRouteFilter("difficulty", "")} selectable selected={difficultyFilter == null}>
              {t("filter.all")}
            </Chip>
            {[1, 2, 3, 4, 5].map((n) => {
              const active = difficultyFilter === n;
              return (
                <Chip key={n} onClick={() => updateRouteFilter("difficulty", active ? "" : String(n))} selectable selected={active}>
                  {n}
                </Chip>
              );
            })}
          </div>
        </div>
        {locationError && (
          <div className="text-[length:var(--fs-xs)]" role="status" style={{ color: "var(--rose)" }}>
            <Resolvable resolve={locationRetryKm != null ? { onClick: () => { if (!locating) requestNearby(locationRetryKm); } } : undefined}>{locationError}</Resolvable>
          </div>
        )}
        {!mapUnavailable && (
          <div className="course-catalog-map-toggle mobile-form-actions lg:hidden">
            <Button data-testid="E1-4-1"
              type="button"
              variant="secondary"
              onClick={toggleMobileMap}
              aria-expanded={mobileMapOpen}
            >
              {mobileMapOpen ? t("map.hideMobileMap") : t("map.showMobileMap")}
            </Button>
          </div>
        )}
      </div>

      {/* 메인: 지도 + 목록 */}
      {activeLoadError ? (
        <div className="flex-1 flex items-center justify-center" style={{ background: "var(--bg-0)", padding: "var(--space-6)" }}>
          <ErrorState title={t("error.loadFailed")} onRetry={searchingPublic ? serverSearch.retry : catalog.retry} />
        </div>
      ) : activeLoading ? (
        // 스피너만 있는 빈 화면 대신 목록 모양 스켈레톤(E4)
        <div className="flex-1 overflow-hidden" style={{ background: "var(--bg-0)", padding: "var(--space-4)" }}>
          <LoadingSkeleton kind="list" />
        </div>
      ) : (
        <div ref={resultsAreaRef} data-testid="E1-4" className={mapUnavailable ? "flex-1 flex flex-col min-h-0" : "flex-1 flex flex-col lg:flex-row min-h-0"} style={{ background: "var(--bg-0)" }}>
          {!mapUnavailable && (
            <CoursesMap
              allCourses={activeCourses}
              visibleCourses={visibleOnMap}
              polylineCache={activePolylineCache.current}
              selectedId={selectedId}
              hoveredId={hoveredId}
              onBoundsChange={setMapBounds}
              onMapInteraction={handleMapInteraction}
              onHoverCourse={setHoveredId}
              onScrollToCourse={scrollToCard}
              onSelectCourse={handleMapSelectCourse}
              onClearSelection={handleClearSelection}
              onOpenCourse={handleOpenCourse}
              onMapFailed={handleMapFailed}
              className={mobileMapOpen ? "h-56 lg:h-auto lg:flex-[2] relative" : "hidden lg:block lg:h-auto lg:flex-[2] relative"}
            />
          )}

          <div ref={listRef} data-testid="course-results" data-embedded-scroll-container={embedded || undefined} className={`course-catalog-list flex-1 overflow-y-auto${mapUnavailable ? "" : " lg:flex-[1] lg:max-w-md"}`} style={{ borderTop: "1px solid var(--line-soft)", background: "var(--bg-0)" }}>
            {headInList && <div className="course-catalog-list-head">{catalogHead}</div>}
            {searchQuery ? <CourseSegmentSearch query={searchQuery} /> : !mineOnly && <details className="course-popular p-3"><summary>{t("recommendations")}</summary><ChallengeFeed part="courses" /></details>}
            {hiddenOtherSportCount > 0 && (
              <p data-testid="course-sport-filter" className="course-sport-filter">
                {t("sportFilter.hidden", { count: hiddenOtherSportCount })}
              </p>
            )}
            <CourseList
              courses={listCourses}
              allCourseCount={activeCourses.length}
              filtersActive={activeFilterCount > 0}
              onResetFilters={resetFilters}
              selectedCourse={selectedCourse}
              selectedId={selectedId}
              hoveredId={hoveredId}
              searchQuery={searchQuery}
              cardRefs={cardRefs}
              mapUnavailable={mapUnavailable}
              onRetryMap={mapFailed ? handleRetryMap : undefined}
              onHoverCourse={setHoveredId}
              onSelectCourse={handleSelectCourse}
              onOpenCourse={handleOpenCourse}
            />
            {hasMore && (
              <div style={{ padding: "0 var(--space-4) var(--space-4)" }}>
                <Button size="sm" data-testid="E1-4-3"
                  type="button"
                  variant="secondary"
                  className="w-full justify-center"
                  disabled={searchQuery ? serverSearch.loadingMore : loadingMore}
                  onClick={searchQuery ? serverSearch.loadMore : loadMore}
                >
                  {(searchQuery ? serverSearch.loadingMore : loadingMore) ? t("button.loadingMore") : t("button.loadMore")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
