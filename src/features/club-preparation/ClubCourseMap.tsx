import InfoTip from "../../components/InfoTip";
import { mt } from "./meetingText";
import { twoDecimals } from "./checkpointPresentation";
import { useMemo, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import RouteMap from "../../components/RouteMap";
import { Resolvable } from "../../components/redesign/states/Resolvable";
import { Flag, LocateFixed, Play } from "lucide-react";
import { IconButton } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import ElevationChart, {
  ELEVATION_PLOT_AXIS_WIDTH,
} from "../../components/ElevationChart";
import {
  classifyLane,
  LANE_DEFS,
  lanesForContext,
  laneLabelKey,
  readLaneColor,
} from "../courseEngine/waypointLanes";
import { waypointPipAnchorStyle } from "../courses/courseWaypoints";
import "../event/detail/event-profile.css";
import { checkpointEndpoints, ENDPOINT_COLOR, readEndpointColor } from "./checkpointEndpoint";
import type { Meeting } from "./domain";
import {
  clubVisualParts,
  profileCheckpoint,
  profileMapPosition,
} from "./clubCourseVisual";
export default function ClubCourseMap({
  meeting,
  onPrepareCourse,
  hideWhenEmpty = false,
}: {
  meeting: Meeting;
  /** 코스를 준비할 수 있는 사람(주최자)에게만 — 「주행 경로를 준비해주세요」를 누르면 코스 준비 칸으로 간다. */
  onPrepareCourse?: () => void;
  /** 경로를 준비할 수 없는 사람에게는 빈 지도 안내를 두지 않는다. */
  hideWhenEmpty?: boolean;
}) {
  const { t } = useTranslation("course");
  const parts = useMemo(
    () => clubVisualParts(meeting),
    [meeting.courseTrack, meeting.segments],
  );
  const [selectedId, setSelectedId] = useState("");
  const [hover, setHover] = useState<{ id: string; index: number } | null>(
    null,
  );
  const [chosenPoint, setChosenPoint] = useState<number | null>(null);
  const [fullRange, setFullRange] = useState<{
    startIndex: number;
    endIndex: number;
    requestId: number;
  } | null>(null);
  const active = parts.find((part) => part.id === selectedId) ?? parts[0];
  const checkpoints = meeting.courseCheckpoints ?? [];
  const routeParts = useMemo(
    () =>
      parts.map((part) =>
        part.points.map((point) => [point.lat, point.lon] as [number, number]),
      ),
    [parts],
  );
  const laneFor = (point: (typeof checkpoints)[number]) =>
    classifyLane({ name: point.name, type: point.type ?? "" });
  // 출발·도착은 경유지 분류(🏁 구간 등)와 섞이지 않게 지도의 경로 끝점과 같은 색의 전용 마커를 쓴다.
  const endpoints = checkpointEndpoints(checkpoints);
  const pinOf = (point: (typeof checkpoints)[number], index: number) => {
    const endpoint = endpoints.get(index);
    if (endpoint)
      return {
        endpoint,
        color: `var(${ENDPOINT_COLOR[endpoint].variable})`,
        canvasColor: readEndpointColor(endpoint),
        icon: endpoint === "start"
          ? <Play size={ICON_SIZE.xs} fill="currentColor" aria-hidden />
          : <Flag size={ICON_SIZE.xs} fill="currentColor" aria-hidden />,
        label: mt(endpoint === "start" ? "출발" : "도착"),
      };
    const lane = laneFor(point);
    return {
      endpoint: null,
      color: LANE_DEFS[lane].color,
      canvasColor: readLaneColor(lane),
      icon: LANE_DEFS[lane].icon,
      label: t(laneLabelKey(lane, "course")),
    };
  };
  const waypoints = checkpoints.flatMap((point, index) =>
    point.lat === undefined || point.lon === undefined
      ? []
      : [
          {
            lat: point.lat,
            lon: point.lon,
            name: point.name,
            icon: (
              <span
                className="cp-map-pin"
                data-endpoint={pinOf(point, index).endpoint ?? undefined}
                style={{ background: pinOf(point, index).color }}
              >
                {pinOf(point, index).icon}
              </span>
            ),
            active: chosenPoint === index,
          },
        ],
  );
  const highlighted =
    hover && active?.id === hover.id ? active.profile[hover.index] : undefined;
  const marker =
    highlighted && active
      ? profileMapPosition(active, highlighted.distance)
      : null;
  const point = chosenPoint === null ? null : checkpoints[chosenPoint];
  const flyTo =
    point?.lat !== undefined && point.lon !== undefined
      ? ([point.lat, point.lon] as [number, number])
      : null;
  if (!active && hideWhenEmpty) return null;
  if (!active)
    return (
      <div className="cp-course-map-empty">
        <Resolvable
          resolve={onPrepareCourse ? { onClick: onPrepareCourse } : undefined}
          style={{ display: "block" }}
        >
          <strong style={{ display: "block" }}>{mt("주행 경로를 준비해주세요")}</strong>
          <span style={{ display: "block" }}>
            {mt(
              "코스나 GPX를 가져오거나 좌표가 있는 세그먼트를 선택하면 지도와 고도표를 확인할 수 있어요.",
            )}
          </span>
        </Resolvable>
      </div>
    );
  const markers = checkpoints.flatMap((checkpoint, index) => {
    const position = profileCheckpoint(active, checkpoint);
    return position
      ? [
          {
            ...position,
            color: pinOf(checkpoint, index).canvasColor,
            label: `${index + 1}. ${checkpoint.name}`,
            active: chosenPoint === index,
          },
        ]
      : [];
  });
  const checkpointProfile = checkpoints.flatMap((checkpoint, index) => {
    const position = profileCheckpoint(active, checkpoint);
    // 출발·도착은 고도표 양 끝 자체라 경유지 줄에 다시 넣지 않는다.
    return position && !endpoints.has(index)
      ? [
          {
            ...position,
            index,
            name: checkpoint.name,
            lane: laneFor(checkpoint),
          },
        ]
      : [];
  });
  const selectPoint = (index: number) => {
    setFullRange(null);
    setChosenPoint(index);
    const checkpoint = checkpoints[index]!;
    const part =
      parts.find((item) => item.id === checkpoint.segmentId) ??
      parts.find((item) => profileCheckpoint(item, checkpoint));
    if (part) setSelectedId(part.id);
    setHover(null);
  };
  return (
    <section className="cp-course-visual" aria-label={mt("코스 지도와 고도표")}>
      <div className="cp-section-heading">
        <h3>{parts.length > 1 ? <InfoTip label={mt("코스맵")} title={mt("코스맵")} content={`${mt("경로")}${parts.length}${mt("개를 각각 표시합니다. 경로 사이 이동은 연결하지 않습니다.")}`}>{mt("코스맵")}</InfoTip> : mt("코스맵")}</h3>
        {/* 전체 경로 보기는 글자 버튼 대신 제목 옆 작은 아이콘으로 둔다(클럽 주행 지도의 맞춤 아이콘과 같은 모양). */}
        <IconButton
          size="sm"
          variant="ghost"
          aria-label={mt("전체 경로 보기")}
          title={mt("전체 경로 보기")}
          icon={<LocateFixed size={ICON_SIZE.sm} />}
          onClick={() => {
            setChosenPoint(null);
            setHover(null);
            setFullRange(previous => ({
              requestId: (previous?.requestId ?? 0) + 1,
              startIndex: 0,
              endIndex:
                routeParts.reduce((sum, part) => sum + part.length, 0) - 1,
            }));
          }}
        />
      </div>
      <div className="cp-real-map" aria-label={mt("실제 주행 경로 지도")}>
        <RouteMap
          routeParts={routeParts}
          height="cp-map-height"
          interactive
          showRouteEndpoints
          waypoints={waypoints}
          markerPosition={marker}
          flyToPosition={flyTo}
          flyToRange={fullRange}
          fitPadding={40}
          routeLineWidth={4}
        />
      </div>
      {parts.length > 1 && (
        <>
          <div className="cp-profile-tabs" aria-label={mt("고도표 구간 선택")}>
            {parts.map((part) => (
              <button
                type="button"
                key={part.id}
                aria-pressed={active.id === part.id}
                onClick={() => {
                  setSelectedId(part.id);
                  setHover(null);
                }}
              >
                {part.name}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="cp-elevation-profile">
        <div className="cp-section-heading">
          <h3><InfoTip label={mt("고도표")} title={mt("고도표")} content={mt("프로필의 거리 위치를 가리키면 지도에서도 확인할 수 있어요.")}>{mt("고도표")}</InfoTip></h3>
          <span className="cp-muted">{active.name}</span>
        </div>
        {active.profile.length >= 2 ? (
          <>
            <ElevationChart
              data={active.profile}
              height={200}
              colorByGrade
              reserveLaneGutter
              markers={markers}
              onHoverIndex={(index) =>
                // Chart.js가 갱신 때 마지막 터치를 재생한다. 같은 지점을 다시 저장하면
                // 렌더가 반복되어 모집 시작 후 상세 경로 전환도 끝나지 않는다(#2362).
                setHover(previous => {
                  if (index === null) return null;
                  if (previous?.id === active.id && previous.index === index) return previous;
                  return { id: active.id, index };
                })
              }
            />
            {checkpointProfile.length > 0 && (
              <div
                className="event-lanes cp-profile-lanes"
                style={
                  {
                    "--profile-axis-width": `${ELEVATION_PLOT_AXIS_WIDTH}px`,
                  } as CSSProperties
                }
              >
                {lanesForContext("course").flatMap((lane) =>
                  checkpointProfile
                    .filter((item) => item.lane === lane)
                    .map((item) => {
                      const start = active.profile[0]!.distance;
                      const span =
                        active.profile[active.profile.length - 1]!.distance -
                        start;
                      const distance = `${twoDecimals(item.distance / 1000)}km`;
                      return (
                        <div key={item.index} className="event-lane-row">
                          <span className="event-lane-name">
                            <i style={{ background: LANE_DEFS[lane].color }} />
                            {t(laneLabelKey(lane, "course"))}
                          </span>
                          <span className="event-lane-track">
                            <button
                              type="button"
                              className="event-pip"
                              aria-label={`${item.name} · ${distance} ${mt("지도에서 경유지 보기")}`}
                              title={`${item.name} · ${distance}`}
                              aria-pressed={chosenPoint === item.index}
                              data-selected={
                                chosenPoint === item.index ? "1" : undefined
                              }
                              style={waypointPipAnchorStyle(
                                span > 0 ? (item.distance - start) / span : 0,
                              )}
                              onClick={() => selectPoint(item.index)}
                            >
                              <i
                                style={{ background: LANE_DEFS[lane].color }}
                              />
                              <span>{item.index + 1}</span>
                              <span className="event-pip-km">{distance}</span>
                            </button>
                          </span>
                        </div>
                      );
                    }),
                )}
              </div>
            )}
          </>
        ) : (
          <p className="cp-muted">
            {mt(
              "이 경로에는 확인된 고도 데이터가 없어요. 획득고도 수치만으로 고도표를 만들지 않습니다.",
            )}
          </p>
        )}
      </div>
      {checkpoints.length > 0 && (
        <div
          className="cp-map-waypoints"
          aria-label={mt("지도에서 경유지 보기")}
        >
          {checkpoints.map((checkpoint, index) => (
            <button
              type="button"
              key={index}
              disabled={
                checkpoint.lat === undefined || checkpoint.lon === undefined
              }
              aria-pressed={chosenPoint === index}
              onClick={() => selectPoint(index)}
            >
              <span
                data-endpoint={pinOf(checkpoint, index).endpoint ?? undefined}
                style={{ background: pinOf(checkpoint, index).color }}
              >
                {pinOf(checkpoint, index).icon}
              </span>
              <span className="cp-waypoint-name">
                {checkpoint.name}
                <small>
                  {pinOf(checkpoint, index).label} ·{" "}
                  {checkpoint.distanceKm === undefined
                    ? mt("거리 미정")
                    : `${twoDecimals(checkpoint.distanceKm)}km`}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
