// 합성 코스·계정만 사용한다. Firebase 읽기나 주행 참가/위치 게시를 수행하지 않는다.
import { useSpectatorPreferences } from "../../src/features/club-spectator/preferences";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import i18next from "i18next";
import { I18nextProvider } from "react-i18next";
import MeetingSpectatorView from "../../src/features/club-spectator/MeetingSpectatorView";
import { spectatorFixture } from "../../src/features/club-spectator/fixtures";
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
function Journey() {
  const [clock, setClock] = useState(now);
  const [currentSnapshot, setCurrentSnapshot] = useState(snapshot);
  const [changedSource, setChangedSource] = useState(false);
  const [renderedUids, setRenderedUids] = useState<string[]>([]);
  const [renderedSample, setRenderedSample] = useState<number | null>(null);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const preferences = useSpectatorPreferences("synthetic-viewer", snapshot.groupId, snapshot.eventId);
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
    <MeetingSpectatorView snapshot={currentSnapshot} now={clock} receivedAt={now} locationSource={changedSource ? "connecting" : source} en={en} preferences={preferences.value} onPreferencesChange={preferences.update}
      onParticipantSamplesRendered={diagnostics || freeRide ? (samples) => {
        if (freeRide) setRenderedUids(samples.map(sample => sample.uid).sort());
        const sample = samples.find(value => value.uid === "rider-two");
        if (sample) setRenderedSample(sample.sampledAtMs - now);
      } : undefined} />
  </>;
}
createRoot(document.getElementById("root")!).render(<I18nextProvider i18n={i18next}><BrowserRouter><ThemeProvider><OriderThemeProvider><main className="site-shell club-live-page"><Journey /></main></OriderThemeProvider></ThemeProvider></BrowserRouter></I18nextProvider>);
