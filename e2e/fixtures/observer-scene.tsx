/**
 * 옵저버 3D 장면을 혼자 띄워 보는 개발용 화면. 에셋은 저장소에 두지 않는다.
 * 파일 입력으로 고르거나, 개발 서버가 내주는 폴더를 `?assets=/경로` 로 준다.
 * 선택값: riders(기본 8), start(출발 m). 배경 파일은 `?backdrop=폴더/파일.bbw` 로 준다.
 */
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { readBackdropArrays } from "../../src/vendor/world-observer/scene/file";
import { mountObserverScene } from "../../src/vendor/world-observer/scene";
import type { ObserverAssets, ObserverLabel, ObserverPose, ObserverScene, ObserverViewMode } from "../../src/vendor/world-observer/types";

const JERSEYS: [number, number, number][] = [
  [0.05, 0.55, 0.55], [0.85, 0.25, 0.2], [0.2, 0.35, 0.85], [0.95, 0.7, 0.1], [0.5, 0.2, 0.7], [0.15, 0.6, 0.25], [0.9, 0.9, 0.9], [0.1, 0.1, 0.12],
];

const query = new URLSearchParams(location.search);
const FILES = {
  backdrop: query.get("backdrop") ?? "",
  rider: "rider-male-block/rider-male-lod1.glb",
  bike: "road-bike-block/road-bike-lod1.glb",
} as const;
const count = Number(query.get("riders") ?? 8);
const startM = Number(query.get("start") ?? 3000);

/** 시험에서 시각과 멈춤을 바꿀 수 있게 둔다. */
const control = { offsetS: 0, frozen: undefined as number | undefined, userCamera: 0, picked: "", lost: false };

function poses(nowMs: number): ObserverPose[] {
  const t = (control.frozen ?? nowMs / 1000) + control.offsetS;
  return Array.from({ length: count }, (_, i) => {
    const stopped = i === 3;
    const speedMps = stopped ? 0 : 8;
    return {
      uid: `rider-${i}`,
      courseM: startM - i * 2.6 + speedMps * t,
      lateralM: stopped ? 1.8 : (i % 3 - 1) * 0.8,
      speedMps,
      riding: !stopped,
      jersey: JERSEYS[i % JERSEYS.length]!,
    };
  });
}

function Fixture() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ObserverScene | undefined>(undefined);
  const [assets, setAssets] = useState<ObserverAssets>();
  const [files, setFiles] = useState<Partial<ObserverAssets>>({});
  const [labels, setLabels] = useState<readonly ObserverLabel[]>([]);
  const [target, setTarget] = useState("rider-0");
  const [view, setView] = useState<ObserverViewMode>("drone");
  const [message, setMessage] = useState("에셋을 고르세요");

  useEffect(() => {
    const base = query.get("assets");
    if (!base || !import.meta.env.DEV) return;
    void Promise.all(Object.values(FILES).map(async (name) => {
      const response = await fetch(`${base}/${name}`);
      if (!response.ok) throw new Error(`${name} ${response.status}`);
      return response.arrayBuffer();
    })).then(([backdrop, rider, bike]) => setAssets({ backdrop: backdrop!, rider: rider!, bike: bike! }))
      .catch((error: unknown) => setMessage(String(error)));
  }, []);

  useEffect(() => {
    if (!assets || !host.current) return;
    let cancelled = false;
    const element = host.current;
    setMessage("불러오는 중");
    void (async () => {
      const { header } = await readBackdropArrays(assets.backdrop.slice(0));
      const began = performance.now();
      const mounted = await mountObserverScene(element, {
        assets, courseDistanceM: Number(header.road_length_m), canvasLabel: "옵저버 장면", sample: poses,
        onLabels: setLabels,
        onPick: (uid) => { control.picked = uid; setTarget(uid); },
        onUserCamera: () => { control.userCamera += 1; },
        onLost: () => { control.lost = true; setMessage("WebGL 을 잃었습니다"); },
      });
      if (cancelled) return mounted.dispose();
      scene.current = mounted;
      mounted.setTarget("rider-0");
      Object.assign(window, { observer: { scene: mounted, control } });
      setMessage(`열기 ${Math.round(performance.now() - began)}ms · 도로 ${Math.round(mounted.road.lengthM)}m · 표본 ${mounted.road.samples.length}`);
    })().catch((error: unknown) => setMessage(String(error)));
    return () => {
      cancelled = true;
      scene.current?.dispose();
      scene.current = undefined;
    };
  }, [assets]);

  useEffect(() => scene.current?.setTarget(target), [target]);
  useEffect(() => scene.current?.setView(view), [view]);

  function choose(key: keyof ObserverAssets, file: File | undefined) {
    if (!file) return;
    void file.arrayBuffer().then((bytes) => {
      const next = { ...files, [key]: bytes };
      setFiles(next);
      if (next.backdrop && next.rider && next.bike) setAssets(next as ObserverAssets);
    });
  }

  return (
    <div style={{ position: "relative", width: "100%", height: "100%" }}>
      <div ref={host} style={{ position: "absolute", inset: 0 }} />
      {labels.slice(0, 12).map((label) => (
        <button key={label.uid} type="button" onClick={() => setTarget(label.uid)}
          style={{ position: "absolute", left: label.x, top: label.y, transform: "translate(-50%, -100%)", fontSize: 11 }}>
          {label.uid} {Math.round(label.distanceM)}m
        </button>
      ))}
      <div id="panel" style={{ position: "absolute", left: 8, top: 8, padding: 8, background: "rgba(255,255,255,0.85)", fontSize: 12 }}>
        <div>{message}</div>
        {!query.get("assets") && (Object.keys(FILES) as (keyof ObserverAssets)[]).map((key) => (
          <label key={key} style={{ display: "block" }}>{key} <input type="file" onChange={(e) => choose(key, e.target.files?.[0])} /></label>
        ))}
        {(["drone", "chase", "firstPerson"] as const).map((mode) => (
          <button key={mode} type="button" onClick={() => setView(mode)} disabled={view === mode}>{mode}</button>
        ))}
        <button type="button" onClick={() => scene.current?.resetCamera()}>reset</button>
        <span> {target}</span>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
