import { useTranslation } from "react-i18next";
import { useMemo, useRef, useState } from "react";
import EventMap, { type LocationData, type RenderedPositionSample } from "../../components/event/EventMap";
import { LocalizedLink as Link } from "../../components/LocalizedLink";
import { useFirebaseServices } from "../../contexts/FirebaseServicesContext";
import { logClientError } from "../../services/errorLogger";
import { LocateFixed } from "lucide-react";
import { Alert, Button, Card, IconButton, Input } from "../../theme/components";
import { ICON_SIZE } from "../../theme/tokens/icon";
import { liveRiders, staleRider } from "./presentation";
import { spectatorPeople, spectatorStatus } from "./people";
import { emptySpectatorPreferences, type SpectatorPreferences } from "./preferences";
import type { MeetingSpectatorSnapshot } from "./types";
import type { SpectatorLocationSource } from "./useMeetingSpectator";
import "./spectator.css";

export default function MeetingSpectatorView({snapshot, now, receivedAt, en, preferences, onPreferencesChange, locationSource = "normal", onParticipantSamplesRendered, participantSamplesConnection}: {preferences?: SpectatorPreferences; onPreferencesChange?: (patch: Partial<SpectatorPreferences>) => void; snapshot: MeetingSpectatorSnapshot; now: number; receivedAt: number; en: boolean; locationSource?: SpectatorLocationSource; onParticipantSamplesRendered?: (samples: RenderedPositionSample[]) => void; participantSamplesConnection?: object}) {
  const services = useFirebaseServices();
  const user = services.auth?.currentUser ?? null;
  const { t: clubText } = useTranslation("clubMeeting");
  const [local, setLocal] = useState(emptySpectatorPreferences);
  const prefs = preferences ?? local;
  const update = (patch: Partial<SpectatorPreferences>) => { setLocal(old => ({...old, ...patch})); onPreferencesChange?.(patch); };
  const {search, followed, followingOnly, selectedUid: selected} = prefs;
  const setSelected = (uid: string | null) => update({selectedUid: uid, mapMode: "rider"});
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
  const people = spectatorPeople(snapshot, now);
  const selectedPerson = people.find(p => p.uid === selected);
  const visible = people.filter(r => (!followingOnly || followed.includes(r.uid)) && `${r.displayName} ${r.uid}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const courseLatlngs = useMemo(() => snapshot.course ? [snapshot.course.points.map(p => [p.lat, p.lon] as [number, number])] : [], [snapshot.course]);
  const mapTarget = prefs.mapMode === "rider" && reference && !staleRider(reference, now) &&
    (reference.status === "RIDING" || reference.status === "STOPPED") ? reference.uid : null;
  const locations: LocationData[] = riders.filter(r => r.uid === mapTarget || visible.some(p => p.uid === r.uid)).map(r => ({uid: r.uid, lat: r.lat, lng: r.lng, displayName: r.displayName,
    sampledAtMs: onParticipantSamplesRendered ? r.sampledAtMs : undefined,
    speedAvailable: r.speedMps !== null, distanceAvailable: r.progressM !== null,
    speed: r.speedMps === null ? 0 : r.speedMps * 3.6, distance: r.progressM ?? 0, status: r.status,
    bib: null, category: null, rank: null, overallRank: null, lastCp: null, geohash: null}));
  const finished = snapshot.status === "FINISHED" || snapshot.status === "CANCELLED";
  // 서버는 참가 신청 문서가 있는 관람자에게만 파워를 보낸다(월드 canReadSensors). 명단(참가 자격 확인된 참가자)에 관람자 본인이 있으면
  // 센서를 받는 관람자로 본다. 명단을 주지 않는 구 서버는 기존처럼 보이고, 값이 실제로 온 주행자는 언제나 보인다(장애 회차 경로 등).
  const sensorsVisible = !snapshot.participants || snapshot.participants.some(p => p.uid === user?.uid);
  const showPower = (watts: number | null) => sensorsVisible || watts !== null;
  const sourceNotice = snapshot.status !== "LIVE" ? null : locationSource === "connecting"
    ? {variant: "info" as const, label: clubText("meetingSpectatorViewCopy.connecting_positions")}
    : locationSource === "failed"
      ? {variant: "warning" as const, label: clubText("meetingSpectatorViewCopy.position_connection_failed")}
      : locationSource === "outage"
        ? {variant: "info" as const, label: clubText("meetingSpectatorViewCopy.positions_via_fallback")}
        : null;
  const emptyRiders = !snapshot.participants || people.length ? snapshot.status === "OPEN"
    ? clubText("meetingSpectatorViewCopy.rider_positions_after_start")
    : clubText("meetingSpectatorViewCopy.waiting_for_riding_positions")
    : clubText("meetingSpectatorViewCopy.no_attendees_yet");
  const gap = (meters: number | null) => meters === null ? "—" : `${meters >= 0 ? "+" : "−"}${Math.abs(meters).toFixed(0)} m`;

  return <div className="club-live-stack">
    <header className="club-live-heading"><div><p>{clubText("meetingSpectatorViewCopy.club_meeting_spectator")}</p><h1>{snapshot.title}</h1></div>
      <strong>{snapshot.status === "OPEN" ? clubText("meetingSpectatorViewCopy.waiting_to_start") : snapshot.status === "LIVE" ? clubText("meetingSpectatorViewCopy.riding_together") : snapshot.status === "FINISHED" ? clubText("meetingSpectatorViewCopy.meeting_finished") : clubText("meetingSpectatorViewCopy.cancelled")}</strong>
    </header>
    {/* 위치 출처가 정상이 아닐 때만 한 줄로 알린다(#1952). 정상이면 숨긴다. */}
    {sourceNotice && <Alert variant={sourceNotice.variant} role="status">{sourceNotice.label}</Alert>}
    <p className="club-live-muted">{clubText("meetingSpectatorViewCopy.last_response")} · {new Date(receivedAt).toLocaleTimeString(en ? "en-US" : "ko-KR")} · {clubText("meetingSpectatorViewCopy.positions")} {riders.length} {snapshot.participants && <> · {clubText("meetingSpectatorViewCopy.attendees")} {people.length}</>}</p>
    {snapshot.status === "CANCELLED" ? <Card><h2>{clubText("meetingSpectatorViewCopy.this_meeting_was_cancelled")}</h2><Link to={`/club/${snapshot.groupId}/meetings/${snapshot.eventId}`}>{clubText("meetingSpectatorViewCopy.view_meeting_details")}</Link></Card> : finished ? <Card><h2>{clubText("meetingSpectatorViewCopy.this_meeting_has_ended")}</h2><p>{clubText("meetingSpectatorViewCopy.record_uploads_and_results_may_take")}</p>
      <Link to={`/club/${snapshot.groupId}/meetings/${snapshot.eventId}#meeting-results`}>{clubText("meetingSpectatorViewCopy.view_meeting_results")}</Link>{" · "}<Link to={`/club/${snapshot.groupId}/rides`}>{clubText("meetingSpectatorViewCopy.group_ride_recordings")}</Link></Card> : <div className="club-live-workspace">
      {/* 코스 없는 야외 모임도 위치가 오면 지도를 보여 준다(#4215). */}
      <div className="club-live-stage" ref={liveStage}>{(snapshot.course || riders.length > 0) && <Card><div className="club-live-heading">{snapshot.course ? <div><div className="club-live-title-action"><h2>{snapshot.course.name}</h2>
          {/* 코스 전체 보기는 글자 버튼 대신 코스 이름 옆 작은 맞춤 아이콘으로 둔다(코스맵의 전체 경로 보기와 같은 모양). */}
          <IconButton size="sm" variant="ghost" aria-label={clubText("meetingSpectatorViewCopy.show_entire_course")} title={clubText("meetingSpectatorViewCopy.show_entire_course")} icon={<LocateFixed size={ICON_SIZE.sm} />} onClick={() => { update({mapMode: "course"}); setMapRevision(v => v + 1); }} /></div>
          <p>{(snapshot.course.distanceM / 1000).toFixed(1)} km</p></div> : <h2>{clubText("meetingSpectatorViewCopy.rider_positions_on_map")}</h2>}</div>
        <div className="club-live-map"><EventMap key={`${snapshot.course?.courseId ?? "free-ride"}/${mapRevision}`} locations={locations} selectedUid={mapTarget} selectedFocusRequest={followRequest} onSelectParticipant={uid => { if (uid) setSelected(uid); }} courseLatlngs={courseLatlngs} preserveSelectionOnPopupClose followSelected onLogError={(source, error, context) => logClientError(source, error, context, services, user)} onParticipantSamplesRendered={onParticipantSamplesRendered} participantSamplesConnection={participantSamplesConnection} /></div>
      </Card>}
      <Card aria-label={clubText("meetingSpectatorViewCopy.selected_rider")}>
        <div className="club-live-heading"><h2>{selectedPerson?.displayName ?? clubText("meetingSpectatorViewCopy.choose_a_friend_to_watch")}</h2>
        {selectedPerson && <Button size="sm" variant="secondary" onClick={() => followOnMap(selectedPerson.uid)} aria-pressed={prefs.mapMode === "rider"}>{clubText("meetingSpectatorViewCopy.follow_friend_on_map")}</Button>}</div>
        <p>{selectedPerson ? spectatorStatus(selectedPerson.state, en) : clubText("meetingSpectatorViewCopy.find_a_friend_in_the_list")}</p>
        {reference && <p>{reference.speedMps === null ? "—" : `${(reference.speedMps * 3.6).toFixed(1)} km/h`} · {showPower(reference.powerWatts) && <>{reference.powerWatts === null ? "—" : `${reference.powerWatts} W`} · </>}{clubText("meetingSpectatorViewCopy.gap_to_front")} {gap(reference.gapToLeaderM)}</p>}
        {selectedPerson && prefs.mapMode === "rider" && !mapTarget && <p role="status">{clubText("meetingSpectatorViewCopy.waiting_for_selected_position")}</p>}
        {selected && !selectedPerson && <p role="status">{clubText("meetingSpectatorViewCopy.waiting_for_your_selected_friend_s")}</p>}
        {!snapshot.course && riders.length === 0 && <p>{snapshot.status === "OPEN"
          ? clubText("meetingSpectatorViewCopy.no_course_before_start")
          : clubText("meetingSpectatorViewCopy.no_course_live")}</p>}
      </Card></div>
      <Card><div className="club-live-heading"><h2>{clubText("meetingSpectatorViewCopy.rider_positions")}</h2><Button size="sm" variant="secondary" onClick={() => update({followingOnly: !followingOnly})} aria-pressed={followingOnly}>{clubText("meetingSpectatorViewCopy.following_only")} ({followed.filter(uid => people.some(r => r.uid === uid)).length})</Button></div>
        <Input aria-label={clubText("meetingSpectatorViewCopy.search_name_or_rider_id")} placeholder={clubText("meetingSpectatorViewCopy.name_or_rider_id")} value={search} maxLength={200} onChange={e => update({search: e.target.value})} />
        <p className="club-live-muted">{clubText("meetingSpectatorViewCopy.gaps_compare_positions_on_the_same")}
          {!sensorsVisible && <> {clubText("meetingSpectatorViewCopy.power_riding_participants_only")}</>}</p>
        {visible.length === 0 && <p role="status">{people.length ? clubText("meetingSpectatorViewCopy.no_riders_match_your_filters") : emptyRiders}</p>}
        <ul className="club-live-riders">{visible.map(r => <li key={r.uid} className={selected === r.uid ? "club-live-selected" : undefined}>
          <div className="club-live-heading"><span className="club-live-title-action">{r.rank !== null && <strong>{clubText("meetingSpectatorViewCopy.rank", {rank: r.rank})}</strong>}<Button size="sm" variant="secondary" aria-pressed={selected === r.uid} onClick={() => setSelected(r.uid)}>{r.displayName}</Button></span><span>{spectatorStatus(r.state, en)}</span><Button size="sm" variant="secondary" aria-label={`${r.displayName} ${clubText("meetingSpectatorViewCopy.follow_2")}`} aria-pressed={followed.includes(r.uid)} onClick={() => {
            if (!followed.includes(r.uid)) {
              followOnMap(r.uid, {followed: [...followed, r.uid]});
            } else {
              update({followed: followed.filter(id => id !== r.uid), ...(selected === r.uid ? {mapMode: "course"} : {})});
            }
          }}>{followed.includes(r.uid) ? clubText("meetingSpectatorViewCopy.following") : clubText("meetingSpectatorViewCopy.follow")}</Button></div>
          {r.rider && <><dl className="club-live-metrics">
            <div><dt>{clubText("meetingSpectatorViewCopy.course_position")}</dt><dd>{r.rider.progressM === null ? "—" : `${(r.rider.progressM / 1000).toFixed(2)} km`}</dd></div>
            <div><dt>{clubText("meetingSpectatorViewCopy.gap_to_front")}</dt><dd>{gap(r.rider.gapToLeaderM)}</dd></div>
            <div><dt>{clubText("meetingSpectatorViewCopy.gap_to_selected")}</dt><dd>{gap(snapshot.selectedUid === selected ? r.rider.gapToSelectedM : null)}</dd></div>
            <div><dt>{clubText("meetingSpectatorViewCopy.speed")}</dt><dd>{r.rider.speedMps === null ? "—" : `${(r.rider.speedMps * 3.6).toFixed(1)} km/h`}</dd></div>
            {showPower(r.rider.powerWatts) && <div><dt>{clubText("meetingSpectatorViewCopy.power")}</dt><dd>{r.rider.powerWatts === null ? "—" : `${r.rider.powerWatts} W`}</dd></div>}
          </dl><p className="club-live-muted">{clubText("meetingSpectatorViewCopy.position_sample")} · {Math.max(0, Math.floor((now - r.rider.sampledAtMs) / 1000))}{clubText("meetingSpectatorViewCopy.s_ago")}</p></>}
        </li>)}</ul>
      </Card>
    </div>}
  </div>;
}
