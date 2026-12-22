import "./course-review.css";
import { Heart } from "lucide-react";
import InfoTip from "../../components/InfoTip";
import React, { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button, Card, Chip, Text, buttonClass } from "../../theme/components";
import type { CourseData } from "./courseSnapshot";
import { courseFilterDifficulty } from "./courseCatalog";
import { courseTagLabel, primaryCourseTags } from "./courseTags";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { Resolvable } from "../../components/redesign/states/Resolvable";

export function climbCatLabel(cat: number): string {
  if (cat === 5) return "HC";
  return `Cat ${5 - cat}`;
}

export function climbBadgeStyle(cat: number): React.CSSProperties {
  switch (cat) {
    case 5: return { background: "var(--rose)", color: "var(--primary-fg)" };
    case 4: return { background: "var(--rose)", color: "var(--primary-fg)", opacity: 0.85 };
    case 3: return { background: "var(--amber)", color: "var(--primary-fg)" };
    case 2: return { background: "var(--amber)", color: "var(--primary-fg)", opacity: 0.75 };
    case 1: return { background: "var(--lime)", color: "var(--primary-fg)" };
    default: return { background: "var(--bg-3)", color: "var(--ink-3)" };
  }
}

function surfaceChipStyle(surface: string): React.CSSProperties {
  switch (surface) {
    case "paved": return { background: "color-mix(in oklch, var(--aqua) 16%, var(--bg-2))", color: "var(--aqua)" };
    case "gravel": return { background: "color-mix(in oklch, var(--amber) 16%, var(--bg-2))", color: "var(--amber)" };
    case "mixed": return { background: "var(--bg-3)", color: "var(--ink-2)" };
    default: return { background: "var(--bg-3)", color: "var(--ink-3)" };
  }
}

const COURSE_LIST_STACK_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-2)",
};

const COURSE_LIST_INLINE_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "var(--space-2)",
};

const COURSE_LIST_CHIP_STYLE: React.CSSProperties = {
  fontSize: "var(--ft-body-size)",
  lineHeight: 1.2,
  padding: "var(--space-1)",
  letterSpacing: 0,
};

const COURSE_LIST_BADGE_STYLE: React.CSSProperties = {
  ...COURSE_LIST_CHIP_STYLE,
  display: "inline-flex",
  alignItems: "center",
  borderRadius: "var(--r-sm)",
};

function OfficialCourseChip() {
  const { t } = useTranslation("course");
  return (
    <Chip variant="accent" style={COURSE_LIST_CHIP_STYLE}>
      {t("badge.official")}
    </Chip>
  );
}

interface SelectedCoursePanelProps {
  course: CourseData;
  onOpenCourse: (courseId: string) => void;
}

function SelectedCoursePanel({ course, onOpenCourse }: SelectedCoursePanelProps) {
  const { t } = useTranslation("course");
  const distKm = (course.distance / 1000).toFixed(1);
  const elevM = Math.round(course.elevationGain);
  const mpk = course.distance > 0 ? (course.elevationGain / (course.distance / 1000)).toFixed(1) : "0";
  const maxCat = course.climbs.length > 0 ? Math.max(...course.climbs.map((c) => c.cat)) : 0;
  const catLabel = maxCat > 0 ? climbCatLabel(maxCat) : "-";
  const difficulty = courseFilterDifficulty(course);

  return (
    <Card className="course-selected-panel" padding="none" style={{ padding: 0, overflow: "hidden", borderRadius: "var(--r-md)", marginBottom: "var(--space-3)" }}>
      <div style={{ padding: "var(--space-3) var(--space-4)", borderBottom: "1px solid var(--line-soft)" }}>
        <div className="course-chip-row" style={{ ...COURSE_LIST_INLINE_STYLE, marginBottom: "var(--space-1)" }}>
          {course.curated && <OfficialCourseChip />}
          {course.regions.map((r) => (
            <Chip key={r} variant="accent" style={COURSE_LIST_CHIP_STYLE}>{r}</Chip>
          ))}
          {course.climbs.length > 0 && [...course.climbs].sort((a, b) => b.cat - a.cat).map((climb, i) => (
            <span key={i} className="font-medium" style={{ ...COURSE_LIST_BADGE_STYLE, ...climbBadgeStyle(climb.cat) }}>
              <InfoTip className="course-category-tip" title={t("metrics.climbGrade")} content={t("metrics.individualClimbHelp")} label={t("metrics.climbGrade")}>{climbCatLabel(climb.cat)}</InfoTip>
            </span>
          ))}
        </div>
        <h2 className="text-[length:var(--fs-lg)] font-bold" style={{ color: "var(--ink-0)" }}>{course.name}</h2>
        <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>
          {course.likeCount > 0 && t("stats.likes", { count: course.likeCount })}
        </div>
      </div>
      <div style={{
        display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(7rem, 1fr))", gap: "var(--space-1)",
        background: "var(--line-soft)", borderBottom: "1px solid var(--line-soft)",
      }}>
        {([
          [t("distance"), distKm, "km"],
          [t("elevationGain"), String(elevM), "m"],
          [t("metrics.gainPerKm"), mpk, "m/km"],
          [t("difficulty"), difficulty != null ? String(difficulty) : "-", null],
          [t("metrics.climbCategory"), catLabel, null],
          [t("metrics.likes"), String(course.likeCount), null],
        ] as [string, string, string | null][]).map(([k, v, u]) => (
          <div key={k} style={{ padding: "var(--space-2)", background: "var(--bg-1)" }}>
            <Text as="div" variant="body" style={{ marginBottom: "var(--space-1)" }}>{k === t("metrics.gainPerKm") ? <InfoTip title={k} content={t("metrics.gainPerKmHelp", { distance: distKm, gain: elevM, value: mpk })}>{k}</InfoTip> : k === t("difficulty") ? <InfoTip title={k} content={t("metrics.difficultyHelp")}>{k}</InfoTip> : k}</Text>
            <div>
              <Text variant="dataMedium" style={{ fontSize: "var(--fs-sm)" }}>{v}</Text>
              {u && <Text variant="unit">{u}</Text>}
            </div>
          </div>
        ))}
      </div>
      <div style={{ padding: "var(--space-2) var(--space-4)", display: "flex", gap: 'var(--space-2)' }}>
        <Button
          onClick={() => onOpenCourse(course.id)} variant="primary" size="sm"
          style={{ flex: 1, justifyContent: "center" }}
        >
          {t("button.detailView")}
        </Button>
      </div>
    </Card>
  );
}

export interface CourseListProps {
  courses: CourseData[];
  allCourseCount: number;
  filtersActive?: boolean;
  onResetFilters?: () => void;
  selectedCourse: CourseData | null;
  selectedId: string | null;
  hoveredId: string | null;
  searchQuery: string;
  cardRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  mapUnavailable: boolean;
  onRetryMap?: () => void;
  onHoverCourse: (courseId: string | null) => void;
  onSelectCourse: (courseId: string) => void;
  onOpenCourse: (courseId: string) => void;
}

export function CourseList({
  courses,
  allCourseCount,
  filtersActive = false,
  onResetFilters,
  selectedCourse,
  selectedId,
  hoveredId,
  searchQuery,
  cardRefs,
  mapUnavailable,
  onRetryMap,
  onHoverCourse,
  onSelectCourse,
  onOpenCourse,
}: CourseListProps) {
  const { t } = useTranslation("course");
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollToPanelRef = useRef(false);

  // 좁은 화면(단일 열)에서는 패널이 목록 맨 위에 있어, 아래쪽 카드를 눌러도 화면에 변화가 없어 보인다.
  // 카드를 눌러 새로 선택했을 때만 패널로 스크롤한다(선택 해제·지도 선택은 제외). 데스크톱 2열 배치는 그대로 둔다.
  const handleCardSelect = (courseId: string) => {
    scrollToPanelRef.current = selectedId !== courseId;
    onSelectCourse(courseId);
  };
  useEffect(() => {
    if (!scrollToPanelRef.current || !selectedCourse) return;
    scrollToPanelRef.current = false;
    const sideBySide = !mapUnavailable && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;
    if (sideBySide) return;
    panelRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [selectedCourse, mapUnavailable]);

  return (
    <div style={{ padding: "var(--space-3)" }}>
      {mapUnavailable && (
        <div className="rounded-[var(--r-md)]" role="status" style={{ background: "var(--bg-1)", marginBottom: "var(--space-3)", padding: "var(--space-3) var(--space-4)" }}>
          <div className="text-[length:var(--fs-sm)] font-semibold" style={{ color: "var(--ink-0)" }}>{t("map.unavailableTitle")}</div>
          <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>{t("map.listPriorityDescription")}</div>
          {onRetryMap && (
            <Button type="button" variant="secondary" size="sm" onClick={onRetryMap} style={{ marginTop: "var(--space-2)" }}>
              {t("map.retry")}
            </Button>
          )}
        </div>
      )}

      {selectedCourse && (
        <div ref={panelRef}>
          <SelectedCoursePanel course={selectedCourse} onOpenCourse={onOpenCourse} />
        </div>
      )}

      <Text as="div" variant="eyebrow" style={{ marginBottom: "var(--space-2)" }}>
        {searchQuery
          ? t("stats.resultCount", { count: courses.length })
          : t("stats.areaCount", { count: courses.length })}
      </Text>
      {courses.length === 0 ? (
        <div className="text-center text-[length:var(--fs-sm)]" style={{ color: "var(--ink-3)", paddingBlock: "var(--space-8)" }}>
          {filtersActive
            ? t("empty.noFilterResults")
            : searchQuery
            ? t("empty.noResults")
            : allCourseCount === 0
              // 등록된 코스가 하나도 없으면 문구를 누르면 코스 만들기로 간다.
              ? <Resolvable resolve={{ to: "/course/create" }}>{t("empty.noCourses")}</Resolvable>
              : t("empty.noCoursesInArea")}
          {filtersActive && onResetFilters && <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={onResetFilters}>{t("filter.reset")}</Button>}
        </div>
      ) : (
        <div style={COURSE_LIST_STACK_STYLE}>
          {courses.map((course) => {
            const highlighted = hoveredId === course.id || selectedId === course.id;
            const distKm = (course.distance / 1000).toFixed(1);
            const elevM = Math.round(course.elevationGain);
            const mpk = course.distance > 0 ? (course.elevationGain / (course.distance / 1000)).toFixed(1) : "0";
            const tags = primaryCourseTags(course, 5);
            const difficulty = courseFilterDifficulty(course);
            return (
              <div data-testid="E1-4-2"
                key={course.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(course.id, el);
                  else cardRefs.current.delete(course.id);
                }}
                onMouseEnter={() => onHoverCourse(course.id)}
                onMouseLeave={() => onHoverCourse(null)}
                onClick={() => handleCardSelect(course.id)}
                onDoubleClick={() => onOpenCourse(course.id)}
                className="course-list-card cursor-pointer rounded-[var(--r-md)] transition-colors"
                style={{
                  background: highlighted ? "color-mix(in oklch, var(--lime) 6%, var(--bg-2))" : "var(--bg-1)",
                  border: highlighted ? "1px solid var(--lime)" : "1px solid transparent",
                  borderLeft: highlighted ? "2px solid var(--lime)" : "2px solid transparent",
                  padding: "var(--space-3)",
                }}
              >
                <div style={COURSE_LIST_INLINE_STYLE}>
                  <Text as="h3" variant="title" className="flex-1" tone="primary" style={{ margin: 0 }}><button type="button" className={buttonClass({ variant: "ghost", className: "course-list-title-button" })} aria-pressed={selectedId === course.id} onClick={event => { event.stopPropagation(); handleCardSelect(course.id); }}>{course.name}</button></Text>
                  {course.curated && <OfficialCourseChip />}
                  {course.sports?.length === 1 && (
                    <span data-testid="course-sport-badge" className="font-medium" style={{ ...COURSE_LIST_BADGE_STYLE, background: "var(--bg-3)", color: "var(--ink-2)" }}>
                      {t(`edit.sports.${course.sports[0]}`)}
                    </span>
                  )}
                  {course.surface && (
                    <span className="font-medium" style={{ ...COURSE_LIST_BADGE_STYLE, ...surfaceChipStyle(course.surface) }}>
                      {t(`edit.surface.${course.surface}`)}
                    </span>
                  )}
                  {difficulty != null && (
                    <span data-testid="course-difficulty-badge" className="font-medium" style={{ ...COURSE_LIST_BADGE_STYLE, background: "var(--bg-3)", color: "var(--ink-2)" }}>
                      <InfoTip tone="inherit" title={t("difficulty")} content={t("metrics.difficultyHelp")} label={t("metrics.difficultyBadge", { value: difficulty })}>{t("metrics.difficultyBadge", { value: difficulty })}</InfoTip>
                    </span>
                  )}
                  {course.climbs.length > 0 && (
                    <span className="font-medium" style={{ ...COURSE_LIST_BADGE_STYLE, ...climbBadgeStyle(Math.max(...course.climbs.map((c) => c.cat))) }}>
                      <InfoTip className="course-category-tip" title={t("metrics.climbCategory")} content={t("metrics.climbHelp")} label={t("metrics.climbCategory")}>{climbCatLabel(Math.max(...course.climbs.map((c) => c.cat)))}</InfoTip>
                    </span>
                  )}
                </div>
                {course.regions.length > 0 && (
                  <div className="text-[length:var(--fs-xs)]" style={{ color: "var(--ink-3)", marginTop: "var(--space-1)" }}>{course.regions.join(" · ")}</div>
                )}
                {tags.length > 0 && (
                  <div className="flex items-center overflow-hidden" style={{ gap: "var(--space-1)", marginTop: "var(--space-2)" }}>
                    {tags.map((tag) => (
                      <Chip key={tag} variant="default" style={{ ...COURSE_LIST_CHIP_STYLE, maxWidth: 128 }}>
                        <span className="truncate">{courseTagLabel(tag)}</span>
                      </Chip>
                    ))}
                  </div>
                )}
                <dl className="course-list-metrics">
                  <div><dt>{t("distance")}</dt><dd>{distKm} km</dd></div>
                  <div><dt><InfoTip title={t("elevationGainShort")} content={t("metrics.elevationHelp")}>{t("elevationGainShort")}</InfoTip></dt><dd>{elevM} m</dd></div>
                  <div><dt><InfoTip title={t("metrics.gainPerKm")} content={t("metrics.gainPerKmHelp", { distance: distKm, gain: elevM, value: mpk })}>{t("metrics.gainPerKm")}</InfoTip></dt><dd>{mpk} m/km</dd></div>
                  {course.likeCount > 0 && <div className="course-list-likes"><dt><Heart size={ICON_SIZE.sm} aria-hidden="true" />{t("metrics.likes")}</dt><dd>{course.likeCount}</dd></div>}
                </dl>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
