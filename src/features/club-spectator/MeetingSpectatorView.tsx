import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import EventMap, { type LocationData, type RenderedPositionSample } from "../../components/event/EventMap";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { LocateFixed } from "lucide-react";
import { Alert, Button, Card, DataTable, IconButton, Input, type DataTableColumn } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { liveRiders, staleRider } from "./presentation";
import { hasCourseComparison, spectatorPeople, spectatorStatus } from "./people";
import { emptySpectatorPreferences, type SpectatorPreferences } from "./preferences";
import type { MeetingSpectatorSnapshot } from "./types";
import type { SpectatorLocationSource } from "./useMeetingSpectator";
import "./spectator.css";

export default function MeetingSpectatorView({snapshot, now, receivedAt, en, preferences, onPreferencesChange, locationSource = "normal", onParticipantSamplesRendered, participantSamplesConnection, guideAccessEnded = false}: {guideAccessEnded?: boolean; preferences?: SpectatorPreferences; onPreferencesChange?: (patch: Partial<SpectatorPreferences>) => void; snapshot: MeetingSpectatorSnapshot; now: number; receivedAt: number; en: boolean; locationSource?: SpectatorLocationSource; onParticipantSamplesRendered?: (samples: RenderedPositionSample[]) => void; participantSamplesConnection?: object}) {
  const services = useFirebaseServices();
  const user = services.auth?.currentUser ?? null;
  const { t: clubText } = useTranslation("clubMeeting");
  const { t: eventText } = useTranslation("event");
  const [local, setLocal] = useState(emptySpectatorPreferences);
  const prefs = preferences ?? local;
  const update = (patch: Partial<SpectatorPreferences>) => { setLocal(old => ({...old, ...patch})); onPreferencesChange?.(patch); };
  const {search, followed, followingOnly, selectedUid: selected} = prefs;
  const [mapRevision, setMapRevision] = useState(0);
  const [followRequest, setFollowRequest] = useState(0);
  const liveStage = useRef<HTMLDivElement>(null);
  const followOnMap = (uid: string, patch: Partial<SpectatorPreferences> = {}) => {
    update({...patch, selectedUid: uid, mapMode: "rider"});
    setFollowRequest(value => value + 1);
    liveStage.current?.scrollIntoView?.({block: "nearest"});
  };
  const riders = liveRiders(snapshot, now);
  const reference = riders.find(r => r.uid === selected);
  const people = spectatorPeople(snapshot, now, en ? "en" : "ko");
  const selectedPerson = people.find(p => p.uid === selected);
  const matchesSearch = (r: typeof people[number]) =>
    `${r.displayName} ${r.uid}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  const visible = people.filter(r => (!followingOnly || followed.includes(r.uid)) && matchesSearch(r));
  const selectMarker = (uid: string | null) => {
    const person = people.find(r => r.uid === uid);
    if (!person) return;
    update({
      selectedUid: person.uid,
      mapMode: "rider",
      ...(!matchesSearch(person) ? {search: ""} : {}),
      ...(followingOnly && !followed.includes(person.uid) ? {followingOnly: false} : {}),
    });
  };
  const courseLatlngs = useMemo(() => snapshot.course ? [snapshot.course.points.map(p => [p.lat, p.lon] as [number, number])] : [], [snapshot.course]);
  const mapTarget = prefs.mapMode === "rider" && reference && !staleRider(reference, now) &&
    (reference.status === "RIDING" || reference.status === "STOPPED") ? reference.uid : null;
  // 가이드 보기에서 지도가 따라가던 사람의 위치가 빠지면 지도를 새로 맞춰 이전 위치에 머물지 않게 한다. 선택은 유지한다.
  // 가이드 때 따라가던 사람은 일반 보기로 바뀌며 빠져도 같게 처리한다(#2536).
  const camera = useRef<{uid: string; guide: boolean} | null>(null);
  const cameraTargetGone = !mapTarget && camera.current !== null && !riders.some(r => r.uid === camera.current?.uid);
  useEffect(() => {
    if (mapTarget) camera.current = {uid: mapTarget, guide: !!snapshot.guideView};
    else if (cameraTargetGone) {
      if (camera.current?.guide || snapshot.guideView) setMapRevision(v => v + 1);
      camera.current = null;
    }
  }, [mapTarget, cameraTargetGone, snapshot.guideView]);
  // 코스 없는 관전은 위치가 잠시 비어도 지도를 유지해 사용자가 옮긴 화면을 지킨다. 가이드 보기는 이전 위치에 머물지 않게 그대로 내린다.
  const [keepMap, setKeepMap] = useState(false);
  const nextKeepMap = !snapshot.guideView && (keepMap || riders.length > 0);
  if (nextKeepMap !== keepMap) setKeepMap(nextKeepMap);
  const locations: LocationData[] = riders.filter(r => r.uid === mapTarget || visible.some(p => p.uid === r.uid)).map(r => ({uid: r.uid, lat: r.lat, lng: r.lng, displayName: r.displayName,
    sampledAtMs: onParticipantSamplesRendered ? r.sampledAtMs : undefined,
    speedAvailable: r.speedMps !== null, distanceAvailable: r.progressM !== null,
    speed: r.speedMps === null ? 0 : r.speedMps * 3.6, distance: r.progressM ?? 0, status: r.status,
    bib: null, category: null, rank: null, overallRank: null, lastCp: null, geohash: null}));
  const finished = snapshot.status === "FINISHED" || snapshot.status === "CANCELLED";
  // 서버는 참가 신청 문서가 있는 관람자에게만 파워를 보낸다(월드 canReadSensors). 명단(참가 자격 확인된 참가자)에 관람자 본인이 있으면
  // 센서를 받는 관람자로 본다. 명단을 주지 않는 구 서버는 기존처럼 보이고, 값이 실제로 온 주행자는 언제나 보인다(장애 회차 경로 등).
  const sensorsVisible = !snapshot.participants || snapshot.participants.some(p => p.uid === user?.uid);
  const showPower = sensorsVisible || riders.some(r => r.powerWatts !== null);
  const sourceNotice = snapshot.status !== "LIVE" ? null : locationSource === "connecting"
    ? {variant: "info" as const, label: clubText("meetingSpectatorViewCopy.connecting_positions")}
    : locationSource === "failed"
      ? {variant: "warning" as const, label: clubText("meetingSpectatorViewCopy.position_connection_failed")}
      : locationSource === "outage"
        ? {variant: "info" as const, label: clubText("meetingSpectatorViewCopy.positions_via_fallback")}
        : null;
  const emptyRiders = snapshot.guideView && !people.length ? clubText("meetingSpectatorViewCopy.guide_no_consented")
    : !snapshot.participants || people.length ? snapshot.status === "OPEN"
    ? clubText("meetingSpectatorViewCopy.rider_positions_after_start")
    : clubText("meetingSpectatorViewCopy.waiting_for_riding_positions")
    : clubText("meetingSpectatorViewCopy.no_attendees_yet");
  const gap = (meters: number | null) => meters === null ? "—" : `${meters >= 0 ? "+" : "−"}${Math.abs(meters).toFixed(0)} m`;
  const comparesCourse = hasCourseComparison(snapshot);

  type RiderColumn = DataTableColumn<typeof people[number]>;
  const columns: RiderColumn[] = [
    ...(comparesCourse ? [
      {id: "rank", header: eventText("rank"), align: "end", cell: r => r.rank ?? "—"},
    ] satisfies RiderColumn[] : []),
    {id: "nickname", header: eventText("nickname"), rowHeader: true, cell: r =>
      <Button size="sm" variant="ghost" wrap align="start" aria-pressed={selected === r.uid} onClick={() => followOnMap(r.uid)}>{r.displayName}</Button>,
      sortDirection: comparesCourse ? undefined : "ascending"},
    {id: "status", header: eventText("liveView.statusLabel"), cell: r => spectatorStatus(r.state, en)},
    ...(comparesCourse ? [
      {id: "progress", header: clubText("meetingSpectatorViewCopy.course_position"), align: "end", sortDirection: "descending",
        cell: r => r.rider?.progressM == null ? "—" : `${(r.rider.progressM / 1000).toFixed(2)} km`},
      {id: "gap", header: clubText("meetingSpectatorViewCopy.gap_to_front"), align: "end", cell: r => gap(r.rider?.gapToLeaderM ?? null)},
    ] satisfies RiderColumn[] : []),
    {id: "speed", header: clubText("meetingSpectatorViewCopy.speed"), align: "end",
      cell: r => r.rider?.speedMps == null ? "—" : `${(r.rider.speedMps * 3.6).toFixed(1)} km/h`},
    {id: "sample", header: clubText("meetingSpectatorViewCopy.position_sample"), align: "end", cell: r => r.rider
      ? <time dateTime={new Date(r.rider.sampledAtMs).toISOString()}>{new Date(r.rider.sampledAtMs).toLocaleTimeString(en ? "en-US" : "ko-KR", {hour12: false})}</time> : "—"},
  ];
  if (comparesCourse && showPower) columns.push({id: "power", header: clubText("meetingSpectatorViewCopy.power"), align: "end",
    cell: r => r.rider?.powerWatts == null ? "—" : `${r.rider.powerWatts} W`});
  columns.push({id: "follow", header: clubText("meetingSpectatorViewCopy.follow"), cell: r => {
    const isFollowed = followed.includes(r.uid);
    return <Button size="sm" variant="secondary" wrap aria-label={`${r.displayName} ${clubText("meetingSpectatorViewCopy.follow_2")}`}
      aria-pressed={isFollowed} onClick={() => {
        if (!isFollowed) followOnMap(r.uid, {followed: [...followed, r.uid]});
        else update({followed: followed.filter(id => id !== r.uid), ...(selected === r.uid ? {mapMode: "course"} : {})});
      }}>{isFollowed ? clubText("meetingSpectatorViewCopy.following") : clubText("meetingSpectatorViewCopy.follow")}</Button>;
  }});

  return <div className="club-live-stack">
    <header className="club-live-heading"><div><p>{clubText("meetingSpectatorViewCopy.club_meeting_spectator")}</p><h1>{snapshot.title}</h1></div>
      <strong>{snapshot.status === "OPEN" ? clubText("meetingSpectatorViewCopy.waiting_to_start") : snapshot.status === "LIVE" ? clubText("meetingSpectatorViewCopy.riding_together") : snapshot.status === "FINISHED" ? clubText("meetingSpectatorViewCopy.meeting_finished") : clubText("meetingSpectatorViewCopy.cancelled")}</strong>
    </header>
    {/* 위치 출처가 정상이 아닐 때만 한 줄로 알린다(#1952). 정상이면 숨긴다. */}
    {sourceNotice && <Alert variant={sourceNotice.variant} role="status">{sourceNotice.label}</Alert>}
    {guideAccessEnded && <Alert variant="warning" role="status">{clubText("meetingSpectatorViewCopy.guide_access_ended")}</Alert>}
    {snapshot.guideView && !finished && <Alert variant="info">{clubText("meetingSpectatorViewCopy.guide_consented_only")}</Alert>}
    <p className="club-live-muted">{clubText("meetingSpectatorViewCopy.last_response")} · {new Date(receivedAt).toLocaleTimeString(en ? "en-US" : "ko-KR")} · {clubText("meetingSpectatorViewCopy.positions")} {riders.length} {snapshot.participants && <> · {clubText("meetingSpectatorViewCopy.attendees")} {people.length}</>}</p>
    {snapshot.status === "CANCELLED" ? <Card><h2>{clubText("meetingSpectatorViewCopy.this_meeting_was_cancelled")}</h2><Link to={`/club/${snapshot.groupId}/meetings/${snapshot.eventId}`}>{clubText("meetingSpectatorViewCopy.view_meeting_details")}</Link></Card> : finished ? <Card><h2>{clubText("meetingSpectatorViewCopy.this_meeting_has_ended")}</h2><p>{clubText("meetingSpectatorViewCopy.record_uploads_and_results_may_take")}</p>
      <Link to={`/club/${snapshot.groupId}/meetings/${snapshot.eventId}#meeting-results`}>{clubText("meetingSpectatorViewCopy.view_meeting_results")}</Link>{" · "}<Link to={`/club/${snapshot.groupId}/rides`}>{clubText("meetingSpectatorViewCopy.group_ride_recordings")}</Link></Card> : <div className="club-live-workspace">
      {/* 코스 없는 야외 모임도 위치가 오면 지도를 보여 준다(#4215). */}
      <div className="club-live-stage" ref={liveStage}>{(snapshot.course || riders.length > 0 || nextKeepMap) && <Card><div className="club-live-heading">{snapshot.course ? <div><div className="club-live-title-action"><h2>{snapshot.course.name}</h2>
          {/* 코스 전체 보기는 글자 버튼 대신 코스 이름 옆 작은 맞춤 아이콘으로 둔다(코스맵의 전체 경로 보기와 같은 모양). */}
          <IconButton size="sm" variant="ghost" aria-label={clubText("meetingSpectatorViewCopy.show_entire_course")} title={clubText("meetingSpectatorViewCopy.show_entire_course")} icon={<LocateFixed size={ICON_SIZE.sm} />} onClick={() => { update({mapMode: "course"}); setMapRevision(v => v + 1); }} /></div>
          <p>{(snapshot.course.distanceM / 1000).toFixed(1)} km</p></div> : <h2>{clubText("meetingSpectatorViewCopy.rider_positions_on_map")}</h2>}</div>
        <div className="club-live-map"><EventMap key={`${snapshot.course?.courseId ?? "free-ride"}/${mapRevision}`} locations={locations} selectedUid={mapTarget} selectedFocusRequest={followRequest} onSelectParticipant={selectMarker} courseLatlngs={courseLatlngs} fitToInitialParticipants={snapshot.course === null && snapshot.venue !== "indoor"} participantDisplay="nickname" followSelected onLogError={(source, error, context) => logClientError(source, error, context, services, user)} onParticipantSamplesRendered={onParticipantSamplesRendered} participantSamplesConnection={participantSamplesConnection} /></div>
      </Card>}
      {!snapshot.course && riders.length === 0 && <p>{snapshot.status === "OPEN"
        ? clubText("meetingSpectatorViewCopy.no_course_before_start")
        : clubText("meetingSpectatorViewCopy.no_course_live")}</p>}
      </div>
      <Card><div className="club-live-heading"><h2>{clubText("meetingSpectatorViewCopy.rider_positions")}</h2><Button size="sm" variant="secondary" onClick={() => update({followingOnly: !followingOnly})} aria-pressed={followingOnly}>{clubText("meetingSpectatorViewCopy.following_only")} ({followed.filter(uid => people.some(r => r.uid === uid)).length})</Button></div>
        <Input aria-label={clubText("meetingSpectatorViewCopy.search_name_or_rider_id")} placeholder={clubText("meetingSpectatorViewCopy.name_or_rider_id")} value={search} maxLength={200} onChange={e => update({search: e.target.value})} />
        {comparesCourse && <p className="club-live-muted">{clubText("meetingSpectatorViewCopy.gaps_compare_positions_on_the_same")}
          {!sensorsVisible && <> {clubText("meetingSpectatorViewCopy.power_riding_participants_only")}</>}</p>}
        {selectedPerson && prefs.mapMode === "rider" && !mapTarget && <p role="status">{clubText("meetingSpectatorViewCopy.waiting_for_selected_position")}</p>}
        {selected && !selectedPerson && <p role="status">{clubText("meetingSpectatorViewCopy.waiting_for_your_selected_friend_s")}</p>}
        <DataTable caption={clubText("meetingSpectatorViewCopy.rider_positions")} captionVisibility="screen-reader"
          columns={columns} rows={visible} rowKey={r => r.uid} density="compact" stickyFirstColumn={false}
          selectedRowKey={selected} onRowSelect={r => followOnMap(r.uid)}
          emptyLabel={people.length ? clubText("meetingSpectatorViewCopy.no_riders_match_your_filters") : emptyRiders} />
      </Card>
    </div>}
  </div>;
}
