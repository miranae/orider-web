// 합성 코스·계정만 사용한다. Firebase 읽기나 주행 참가/위치 게시를 수행하지 않는다.
import { useSpectatorPreferences } from "../../src/features/club-spectator/preferences";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import MeetingSpectatorView from "../../src/features/club-spectator/MeetingSpectatorView";
import { spectatorFixture } from "../../src/features/club-spectator/fixtures";
import { cacheStorageCache } from "../../src/vendor/world-observer";
import type { ObserverPackHost } from "../../src/features/observer/props";
import type { MeetingSpectatorSnapshot } from "../../src/features/club-spectator/types";
import { ThemeProvider } from "../../src/contexts/ThemeContext";
import { OriderThemeProvider } from "../../src/theme";
import "../../src/index.css";
import "../../src/theme/generated.css";
import "../../src/theme/components/components.css";
const params = new URLSearchParams(location.search);
const en = params.get("lang") === "en";
const resources = import.meta.glob("../../src/i18n/resources/*/*.json", {eager: true, import: "default"});
const language = en ? "en" : "ko";
const namespaces = Object.fromEntries(Object.entries(resources).filter(([path]) => path.includes(`/${language}/`)).map(([path, value]) => [path.split("/").at(-1)!.replace(".json", ""), value]));
await i18next.init({lng: language, resources: {[language]: namespaces}, interpolation: {escapeValue: false}});
const now = Date.now();
const snapshot = spectatorFixture(now);
if (params.get("state") === "finished") { snapshot.status = "FINISHED"; snapshot.course = null; snapshot.locations = []; }
if (params.get("state") === "clustered") {
  const start = snapshot.course!.points[0];
  snapshot.locations = snapshot.locations.map(rider => ({
    ...rider, lat: start.lat, lng: start.lon, displayName: rider.displayName.repeat(5),
    status: "RIDING", sampledAtMs: now,
  }));
  snapshot.participants = snapshot.locations.map(({uid, displayName, status}) => ({uid, displayName, status}));
}
// 위치 출처 배너(#1952) 화면 확인용 합성 상태.
const source = (["connecting", "failed", "outage"] as const).find(value => value === params.get("source")) ?? "normal";
const venue = params.get("venue");
const freeRide = params.get("state") === "free-ride";
if (venue === "outdoor" || venue === "indoor") snapshot.venue = venue;
const firstLocations = snapshot.locations.map((rider, index) => ({
  ...rider, courseId: null, lat: 37.52 + index * 0.003, lng: 126.94 + index * 0.004,
  status: "RIDING" as const, sampledAtMs: now,
}));
if (freeRide) {
  snapshot.title = en ? "Evening Han River ride" : "저녁 한강 라이딩";
  snapshot.course = null;
  snapshot.locations = [];
}
// 가이드 전용 보기: 서버처럼 동의자만 명단과 위치에 두고, 버튼으로 철회를 전환한다.
const guide = params.get("state") === "guide";
if (guide) {
  snapshot.guideView = true;
  snapshot.participants = snapshot.participants!.filter(person => person.uid !== "rider-four");
}
const diagnostics = params.get("diagnostics") === "1";
// 옵저버 확인용: 합성 주행자 8명이 1초마다 위치를 보낸다. 팩은 query 의 개발 전용 폴더에서 읽는다(저장소에 자산 없음).
const observer = params.get("observer") === "3d";
const packsDir = params.get("packs");
// 실제 코스·배경 이름은 저장소에 두지 않는다. 3D 확인 때 query(length, course, backdrop)로 준다.
const lengthParam = Number(params.get("length") ?? 0);
const backdropId = params.get("backdrop");
const routes = import.meta.glob<string>("../../src/features/club-preparation/builtinCourses/*.gpx", {query: "?raw", import: "default"});
const route = params.get("route") ?? "hangang";
const loadRoute = Object.entries(routes).find(([file]) => file.endsWith(`/${route}.gpx`))?.[1];
if (!loadRoute) throw new Error("모르는 코스입니다");
const gpx = await loadRoute();
const track = [...new DOMParser().parseFromString(gpx, "text/xml").getElementsByTagName("trkpt")]
  .map(p => ({lat: Number(p.getAttribute("lat")), lon: Number(p.getAttribute("lon"))}));
const along = [0];
for (let i = 1; i < track.length; i += 1) along.push(along[i - 1]! + Math.hypot((track[i]!.lat - track[i - 1]!.lat) * 111_320, (track[i]!.lon - track[i - 1]!.lon) * 88_300));
const trackM = along[along.length - 1]!;
const LENGTH_M = lengthParam || Math.round(trackM);
/** 화면 길이(3D 배경 길이)에 맞춘 거리의 좌표 */
const pointAt = (progressM: number) => {
  const m = Math.min(1, progressM / LENGTH_M) * trackM;
  let i = 1;
  while (i < along.length - 1 && along[i]! < m) i += 1;
  const f = (m - along[i - 1]!) / (along[i]! - along[i - 1]! || 1);
  return {lat: track[i - 1]!.lat + (track[i]!.lat - track[i - 1]!.lat) * f, lng: track[i - 1]!.lon + (track[i]!.lon - track[i - 1]!.lon) * f};
};
const names = ["나래", "솔바람", "여울", "새벽", "한결", "도담", "마루", "가온"];
// group=close: 뭉친 무리, 기본: 흩어진 주행. lost=1: 두 번째 사람의 위치가 처음 한 번만 온다.
const starts = params.get("group") === "close" ? [2400, 2397, 2394, 2391, 2388, 2384, 2380, 2376] : [2400, 2392, 2330, 2255, 2180, 2120, 2040, 1900];
const lost = params.get("lost") === "1";
function observerSnapshot(at: number): MeetingSpectatorSnapshot {
  const seconds = (at - now) / 1000;
  const riders = names.map((displayName, i) => {
    const speedMps = 8 + (i % 3) * 0.4 + Math.sin(seconds / 7 + i) * 0.6;
    const progressM = starts[i]! + (8 + (i % 3) * 0.4) * seconds - 4.2 * (Math.cos(seconds / 7 + i) - Math.cos(i));
    return {uid: `observer-${i + 1}`, displayName, ...pointAt(progressM),
      sampledAtMs: at, courseId: "observer-course", progressM, speedMps, powerWatts: i < 3 ? 210 + i * 8 : null,
      powerExpiresAtMs: at + 30000, status: "RIDING" as const};
  }).sort((a, b) => b.progressM - a.progressM);
  if (lost) Object.assign(riders.find(r => r.uid === "observer-2")!, {sampledAtMs: now});
  const leader = riders[0]!.progressM;
  // 순위·격차는 서버가 정하는 값이라 픽스처가 서버 몫을 대신한다.
  const locations = riders.map((r, i) => ({...r, rank: i + 1, gapToLeaderM: i ? leader - r.progressM : 0, leaderGapExpiresAtMs: at + 30000,
    gapToSelectedM: null, selectedGapExpiresAtMs: null}));
  return {eventId: "observer-event", groupId: "synthetic-club", title: en ? "Indoor climb night" : "실내 업힐 모임", venue: "indoor", status: "LIVE",
    serverNowMs: at, selectedUid: null, course: {courseId: "observer-course", name: en ? "Synthetic course" : "합성 코스", points: track, distanceM: LENGTH_M},
    participants: locations.map(({uid, displayName, status}) => ({uid, displayName, status})), locations};
}
const localPacks = (dir: string): ObserverPackHost => {
  const catalog = async () => (await fetch(`/@fs${dir}/catalog.json`)).json() as Promise<{version: 2; packs: {id: string; bytes: number; sha256: string}[]}>;
  return {
    userKey: "synthetic-viewer",
    backdropAssetId: async () => backdropId,
    env: {
      listPacks: catalog,
      downloadUrl: async packId => {
        const pack = (await catalog()).packs.find(p => p.id === packId)!;
        return {url: `/@fs${dir}/${pack.id}.zip`, bytes: pack.bytes, sha256: pack.sha256};
      },
      fetch: (...args) => fetch(...args),
      cache: cacheStorageCache(window.caches, location.origin),
    },
  };
};
const observerDeps = observer ? {env: packsDir ? localPacks(packsDir) : null} : undefined;

function ObserverJourney() {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const current = observerSnapshot(clock);
  const preferences = useSpectatorPreferences("synthetic-viewer", current.groupId, current.eventId);
  return <MeetingSpectatorView snapshot={current} now={clock} receivedAt={clock} en={en} preferences={preferences.value}
    onPreferencesChange={preferences.update} observerDeps={observerDeps} />;
}

function Journey() {
  const [clock, setClock] = useState(now);
  const [currentSnapshot, setCurrentSnapshot] = useState(snapshot);
  const [changedSource, setChangedSource] = useState(false);
  const [renderedUids, setRenderedUids] = useState<string[]>([]);
  const [renderedSample, setRenderedSample] = useState<number | null>(null);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const preferences = useSpectatorPreferences("synthetic-viewer", snapshot.groupId, snapshot.eventId);
  // auto=0: 저장한 선택이 없을 때 자동 중계를 끈 채 시작한다(지도 동작을 따로 확인).
  const value = params.get("auto") === "0" ? {auto: false, ...preferences.value} : preferences.value;
  return <>
    {freeRide && <div data-testid="position-fixture-controls">
      <button type="button" onClick={() => setCurrentSnapshot(old => ({...old, locations: firstLocations}))}>Send first positions</button>
      <button type="button" onClick={() => setCurrentSnapshot(old => ({...old, locations: old.locations.map(rider =>
        rider.uid === "rider-two" ? {...rider, lng: rider.lng + 0.001, sampledAtMs: Date.now()} :
        rider.uid === "rider-three" ? {...rider, lng: rider.lng + 0.2, sampledAtMs: Date.now()} : rider)}))}>Send updated positions</button>
      <button type="button" onClick={() => setChangedSource(value => !value)}>Switch location source</button>
      <output data-testid="rendered-riders">{renderedUids.join(",")}</output>
    </div>}
    {guide && <button type="button" onClick={() => setCurrentSnapshot(old => ({...old,
      locations: old.locations.filter(rider => rider.uid !== "rider-two")}))}>Withdraw test rider</button>}
    {diagnostics && <><button type="button" onClick={() => setCurrentSnapshot(old => ({...old, locations: old.locations.map(rider =>
      rider.uid === "rider-two" ? {...rider, lng: 126.96, sampledAtMs: now} : rider)}))}>Move test rider</button>
      <output data-testid="rendered-rider-sample">{renderedSample}</output></>}
    <MeetingSpectatorView snapshot={currentSnapshot} now={clock} receivedAt={now} locationSource={changedSource ? "connecting" : source} en={en} preferences={value} onPreferencesChange={preferences.update}
      onParticipantSamplesRendered={diagnostics || freeRide ? (samples) => {
        if (freeRide) setRenderedUids(samples.map(sample => sample.uid).sort());
        const sample = samples.find(value => value.uid === "rider-two");
        if (sample) setRenderedSample(sample.sampledAtMs - now);
      } : undefined} />
  </>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18next}><BrowserRouter><ThemeProvider><OriderThemeProvider><main className="site-shell site-shell--padded club-live-page">{observer ? <ObserverJourney /> : <Journey />}</main></OriderThemeProvider></ThemeProvider></BrowserRouter></I18nextProvider>);
