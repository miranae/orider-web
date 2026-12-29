/** 행사 화면의 중계 보기(지도만). 평면 지도 대신 열며 새 데이터를 읽지 않는다. */
import { useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import type EventMap from "../../../components/event/EventMap";
import { logClientError } from "../../../services/errorLogger";
import { Text } from "../../../theme/components";
import { localeTag } from "../../../utils/localeDate";
import { placeWorldMarkers, type WorldEventFrame } from "../../ride-world/useWorldEvent";
import { useObserverText } from "../../club-spectator/observerText";
import ObserverMap from "../../observer/ObserverMap";
import ObserverStage from "../../observer/ObserverStage";
import type { ObserverCourse, ObserverPreferences } from "../../observer/props";
import { useObserver } from "../../observer/useObserver";
import { located, observerId, toObserverRiders, toObserverSamples, type EventObserverLocation } from "./eventObserver";
import { useWorldSensors } from "./useWorldSensors";
import { createMixedPlayback, mergeWorldSamples, rememberWorld, type WorldSample } from "./worldSamples";

type MapProps = Omit<ComponentProps<typeof EventMap>, "locations" | "selectedUid" | "onSelectParticipant" | "participantDisplay">;

interface Props extends MapProps {
  locations: ComponentProps<typeof EventMap>["locations"];
  takenAtMs: number;
  /** 페이지가 이미 받는 월드 프레임. 없으면 스냅샷 위치만 쓴다. */
  worldFrame?: WorldEventFrame | null;
  selectedUid: string | null;
  onSelectParticipant: (uid: string | null) => void;
  course: ObserverCourse | null;
  live: boolean;
  /** 공개 화면은 배번으로 가리킨다. */
  byBib?: boolean;
  /** 높이가 정해진 자리를 채운다. */
  fill?: boolean;
  /** 운영 화면: SOS·코스 이탈을 늘 눈에 띄게 둔다. */
  operator?: boolean;
}

export default function EventObserverMap({ locations, takenAtMs, worldFrame = null, selectedUid, onSelectParticipant, course, live, byBib = false, fill = false, operator = false, ...map }: Props) {
  const { t } = useTranslation("event");
  const base = useObserverText();
  const source = locations as readonly (EventObserverLocation & (typeof locations)[number])[];
  const selected = source.find(l => l.uid === selectedUid);
  const selectedId = selected ? observerId(selected, byBib) : null;
  const [preferences, setPreferences] = useState<ObserverPreferences>(() => ({
    selectedUid: selectedId, mapMode: selectedId ? "rider" : "course", ...(selectedId ? { auto: false } : {}),
  }));
  const current = useRef(preferences);
  current.current = preferences;
  // 표·검색에서 고른 사람을 따라간다.
  useEffect(() => {
    if (selectedId === current.current.selectedUid) return;
    setPreferences(old => ({ ...old, selectedUid: selectedId, mapMode: selectedId ? "rider" : "course", ...(selectedId ? { auto: false } : {}) }));
  }, [selectedId]);
  const [revision, setRevision] = useState(0);

  // 프레임은 달라질 때만 오므로, 표본이 낡았는지는 1초마다 다시 본다.
  const received = useRef<{frame: WorldEventFrame; at: number} | null>(null);
  if (worldFrame && received.current?.frame !== worldFrame) received.current = { frame: worldFrame, at: Date.now() };
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!worldFrame) return;
    const timer = setInterval(() => setTick(v => v + 1), 1000);
    return () => clearInterval(timer);
  }, [worldFrame !== null]);
  const memory = useRef(new Map<string, WorldSample>());
  const { samples, serverNowMs, worldSamples } = useMemo(() => {
    const snapshot = toObserverSamples(source, takenAtMs, byBib);
    // 월드가 끊기면 기억을 버리고 스냅샷만 쓴다.
    if (!worldFrame) {
      memory.current.clear();
      return { samples: snapshot, serverNowMs: takenAtMs, worldSamples: memory.current };
    }
    rememberWorld(memory.current, placeWorldMarkers(worldFrame.markers, course), source, byBib);
    const now = worldFrame.updatedAt + Math.max(0, Date.now() - received.current!.at);
    return { samples: mergeWorldSamples(snapshot, memory.current, now), serverNowMs: worldFrame.updatedAt, worldSamples: new Map(memory.current) };
  }, [source, takenAtMs, byBib, worldFrame, course, tick]);
  const sensors = useWorldSensors(worldFrame, source, byBib);
  const liveIds = new Set(samples.filter(s => "world" in s).map(s => s.uid));
  const moving = new Set(samples.filter(s => "world" in s && (s.speedMps ?? 0) > 0.5).map(s => s.uid));
  // SOS·이탈·수신 끊김은 운영 화면에서만 마커 값을 더한다.
  const statusOf = (id: string, status: string) => {
    const flagged = operator && status !== "FINISHED" && status !== "DNF" ? worldSamples.get(id)?.eventStatus : undefined;
    return flagged ? flagged.toUpperCase() : status;
  };
  const riders = toObserverRiders(source, byBib).map(r => ({ ...r, status: statusOf(r.uid, r.status),
    powerWatts: sensors.get(r.uid)?.power ?? null, heartRate: sensors.get(r.uid)?.hr ?? null,
    // 월드를 받는 동안 실시간이 아닌 사람의 지난 속도는 보이지 않는다(실시간과 헷갈리지 않게).
    speedMps: moving.has(r.uid) ? samples.find(s => s.uid === r.uid)!.speedMps : worldFrame && !liveIds.has(r.uid) ? null : r.speedMps }));
  const time = new Date(takenAtMs).toLocaleTimeString(localeTag(), { hour12: false });
  const stillCount = worldFrame ? riders.filter(r => !liveIds.has(r.uid) && r.status !== "FINISHED" && r.status !== "DNF").length : 0;
  const realUid = (id: string | null) => source.find(l => observerId(l, byBib) === id)?.uid ?? null;
  const update = (patch: Partial<ObserverPreferences>) => {
    current.current = { ...current.current, ...patch };
    setPreferences(old => ({ ...old, ...patch }));
    if (patch.selectedUid !== undefined) onSelectParticipant(realUid(patch.selectedUid));
  };
  const observer = useObserver({ enabled: true, live, course, samples, serverNowMs, positionSource: "fallback", makePlayback: createMixedPlayback,
    // 자동 중계는 움직이는 사람이 있으면 그중에서만 고른다.
    riders: moving.size ? riders.filter(r => moving.has(r.uid)) : riders, preferences, onChange: update, packs: null, onError: code => logClientError("EventObserver", new Error(code)) });
  const watch = (id: string | null) => {
    if (id !== null) observer.manual({ selectedUid: id, mapMode: "rider" });
  };
  const target = observer.autoUid ?? (preferences.mapMode === "rider" && source.some(l => observerId(l, byBib) === preferences.selectedUid) ? preferences.selectedUid : null);
  // 지도는 옵저버 식별자로 그린다.
  const markers = source.filter(located).map(l => ({ ...l, uid: observerId(l, byBib), status: statusOf(observerId(l, byBib), l.status.toUpperCase()) }));
  const text = {
    ...base,
    // 결과 확정 전이라 완주는 결과 대기로만 알린다.
    status: (code: string) => code === "FINISHED" ? t("observer.finished") : code === "SOS" || code === "DNF" ? code
      : code === "OFF_COURSE" ? t("dashboard.status.offCourse") : base.status(code),
  };
  return <div className={fill ? "observer-fill event-observer-fill" : undefined}>
    {/* 움직임이 실시간이 아니면 언제 받은 위치인지 알린다. */}
    {(!worldFrame || stillCount > 0) && <Text as="div" variant="caption" className="event-observer-note">
      {worldFrame ? t("observer.partlyLive", { live: liveIds.size, time }) : t("dashboard.lastUpdated", { time })}
    </Text>}
    <ObserverStage observer={observer} riders={riders} course={course} compare={false} showPower announceFinish={false} showAlerts={operator}
      phase={live ? "live" : "before"} text={text} onWatch={watch} connected following={target !== null && !observer.paused}
      onShowCourse={() => {
        observer.manual({ mapMode: "course", selectedUid: null });
        setRevision(v => v + 1);
      }}>
      <ObserverMap observer={observer} courseDistanceM={course?.distanceM ?? null} {...map} key={`${course?.courseId ?? "no-course"}/${revision}`}
        locations={markers} selectedUid={target} onSelectParticipant={watch} participantDisplay="nickname" followSelected pendingFinish
        fitToInitialParticipants={!course} />
    </ObserverStage>
  </div>;
}
