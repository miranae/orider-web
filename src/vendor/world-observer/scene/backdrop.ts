/** 작업자에서 받은 배경을 장면에 놓는다. 다음 구간이 준비될 때까지 지금 구간을 그대로 둔다. */
import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, CubeTexture, DataTexture, DataUtils, DirectionalLight, DoubleSide, Fog,
  Group, HalfFloatType, HemisphereLight, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Mesh, MeshLambertMaterial,
  RepeatWrapping, type Scene,
} from "three";
import { createFade } from "./fade";
import type { LevelReply, LevelRequest } from "./level.worker";
import { createMoving, createMovingMaterials } from "./moving";
import type { Skin } from "./motion";
import { levelAt, nextLevel, previousLevel } from "./road";
import { cubeFaces, type BackdropSky } from "./sky";
import type { Geometry, LevelData } from "./world";

const SUN_POSITION = [0.45, 0.8, 0.4] as const;
/** 지금·다음·직전 구간만 들고 있는다. */
const KEEP_LEVELS = 3;

function addSky(scene: Scene, sky: BackdropSky | null) {
  if (!sky) {
    scene.background = new Color().setRGB(0.545, 0.716, 0.823);
    scene.fog = new Fog(scene.background, 1500, 16_000);
    const sun = new DirectionalLight(new Color().setRGB(1, 0.9, 0.75), 2.4);
    sun.position.set(...SUN_POSITION);
    scene.add(sun, new HemisphereLight(new Color().setRGB(0.82, 0.91, 1), new Color().setRGB(0.27, 0.25, 0.22), 2.4));
    return () => {};
  }
  const faces = cubeFaces(sky).map((face) =>
    new DataTexture(Uint16Array.from(face, (value) => DataUtils.toHalfFloat(value)), sky.size, sky.size, undefined, HalfFloatType));
  const map = new CubeTexture(faces);
  map.type = HalfFloatType;
  map.colorSpace = LinearSRGBColorSpace;
  map.magFilter = LinearFilter;
  map.minFilter = LinearFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  scene.background = map;
  const { sun, ambient, fog } = sky;
  // 기본 낮 하늘(해 4.2, 주변광 2.4)이 하늘 없는 배경의 고정된 빛과 비슷한 밝기가 되게 맞춘다.
  const light = new DirectionalLight(new Color().setRGB(...sun.color), sun.intensity * (2.4 / 4.2));
  // 파일의 방향은 빛이 나아가는 쪽이라 해는 반대쪽에 둔다.
  if (sun.direction) light.position.fromArray(sun.direction).negate().normalize();
  else light.position.set(...SUN_POSITION);
  scene.add(light, new AmbientLight(new Color().setRGB(...ambient.color), ambient.intensity * 1.35));
  if (fog && fog.density > 0 && fog.maxOpacity > 0) {
    scene.fog = new Fog(new Color().setRGB(...fog.color), fog.distanceM, fog.distanceM + 1 / (fog.density * fog.maxOpacity));
  }
  return () => {
    map.dispose();
    faces.forEach((face) => face.dispose());
  };
}

function skinMaterial(skin: Skin) {
  const map = new DataTexture(skin.rgba, skin.size, skin.size);
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.needsUpdate = true;
  const material = new MeshLambertMaterial({
    vertexColors: true, side: DoubleSide, map, alphaTest: skin.cutoff, transparent: skin.blend, depthWrite: !skin.blend,
  });
  material.color.setScalar(skin.gain);
  return material;
}

function toMesh(data: Geometry, material: MeshLambertMaterial) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
  geometry.setAttribute("color", new BufferAttribute(data.colors, 3));
  if (data.uvs) geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
  geometry.setAttribute("fade", new BufferAttribute(data.fade, 1));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  return new Mesh(geometry, material);
}

export async function openBackdrop(bytes: ArrayBuffer, onFail: () => void) {
  const worker = new Worker(new URL("./level.worker.ts", import.meta.url), { type: "module" });
  const send = (request: LevelRequest, transfer: Transferable[] = []) => worker.postMessage(request, transfer);
  const opened = await new Promise<Extract<LevelReply, { type: "open" }>>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<LevelReply>) => {
      if (data.type === "open") resolve(data);
      else if (data.type === "error") reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      reject(new Error("배경 작업자를 시작하지 못했습니다."));
    };
    // 호출한 쪽의 원본은 건드리지 않는다.
    const copy = bytes.slice(0);
    send({ type: "open", bytes: copy }, [copy]);
  }).catch((error: unknown) => {
    worker.terminate();
    throw error;
  });
  const { road, sky, motions } = opened;

  const ready = new Map<number, LevelData>();
  const pending = new Set<number>();
  let shown: { level: number; data: LevelData; group: Group } | undefined;
  let wanted = 0;

  worker.onmessage = ({ data }: MessageEvent<LevelReply>) => {
    if (data.type === "error") onFail();
    if (data.type !== "level") return;
    pending.delete(data.level);
    ready.set(data.level, data.data);
    for (const level of ready.keys()) {
      if (ready.size <= KEEP_LEVELS) break;
      if (level !== wanted && level !== shown?.level && level !== data.level) ready.delete(level);
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    onFail();
  };

  function request(level: number) {
    if (ready.has(level) || pending.has(level)) return;
    pending.add(level);
    send({ type: "level", level });
  }

  const fade = createFade();
  let still: MeshLambertMaterial | undefined;
  let materials: MeshLambertMaterial[] = [];
  let movingMaterials: ReturnType<typeof createMovingMaterials> | undefined;
  let animate: ((alongM: number) => void) | undefined;
  let disposeSky = () => {};
  let scene: Scene | undefined;

  function clear() {
    shown?.group.removeFromParent();
    shown?.group.traverse((node) => { if (node instanceof Mesh) node.geometry.dispose(); });
    movingMaterials?.dispose();
    shown = undefined;
    animate = undefined;
  }

  return {
    road,
    attach(target: Scene) {
      scene = target;
      disposeSky = addSky(target, sky);
      still = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
      // 무늬가 없어도 색이 바뀌는 움직임은 자기 재질을 쓴다.
      materials = motions.map(({ skin, tracks }) => skin ? skinMaterial(skin)
        : tracks.some((track) => track.target === "color") ? still!.clone() : still!);
      [...new Set([still, ...materials])].forEach(fade.patch);
      movingMaterials = createMovingMaterials(motions, materials, fade.patch);
    },
    fade: fade.update,
    /** 보는 자리의 구간을 요청하고, 준비되었으면 바꾼다. */
    update(alongM: number, reverse = false) {
      wanted = levelAt(road, alongM);
      const data = ready.get(wanted);
      if (!data) request(wanted);
      else if (shown?.level !== wanted && scene && still) {
        clear();
        const group = new Group();
        const meshes = data.moving.map((item) => ({ ...item, mesh: toMesh(item.geometry, movingMaterials!.of(item.index, item.part)) }));
        group.add(toMesh(data.still, still), ...meshes.map((item) => item.mesh));
        animate = createMoving(motions, meshes, road, data.origin);
        scene.add(group);
        shown = { level: wanted, data, group };
      }
      animate?.(alongM);
      if (data) request((reverse ? previousLevel : nextLevel)(road, wanted));
    },
    /** 지금 보이는 구간. 원점과 높이 격자를 쓴다. */
    current: () => shown && { ...shown.data, group: shown.group, ready: shown.level === wanted },
    dispose() {
      worker.terminate();
      clear();
      ready.clear();
      still?.dispose();
      materials.filter((material) => material !== still).forEach((material) => {
        material.map?.dispose();
        material.dispose();
      });
      disposeSky();
    },
  };
}
