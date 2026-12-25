/** 라이더와 자전거 GLB 를 읽어 주행자마다 복제하고, 페달링 자세를 계산해 입힌다. 좌표는 +x 오른쪽, -z 앞이다. */
import {
  Color, Group, LoadingManager, Matrix4, Mesh, MeshStandardMaterial, Quaternion, SkinnedMesh, SRGBColorSpace, Texture,
  TextureLoader, Vector3, type Material, type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { ObserverSceneError } from "../errors";
import { solveTwoBone } from "./ik";

const SIDES = ["right", "left"] as const;
const WHEEL_RADIUS_M = 0.345;
const CRANK = { up: 0.275, back: 0.09, radius: 0.173, pedalX: 0.115 };
/** 안장 위 골반 자리와 윗몸을 앞으로 숙인 각(rad). */
const HIP = { up: 1.0, back: 0.24 };
const LEAN = 0.96;
const HEAD_TILT = 0.2;
const HOOD = { x: 0.19, up: 0.905, back: -0.49 };
/** 발바닥 가운데(페달을 밟는 곳)에서 발목까지. */
const BALL_TO_ANKLE = new Vector3(0, 0.09, 0.14);
/** 손가락까지 묶어 아래팔과 함께 움직인다. */
const HAND_PARTS = ["hand", "finger-base", "finger-middle", "finger-tip", "thumb"];
const HAIR = ["hair-short", "hair-ponytail", "hair-long", "hair-man-bun"];
const BIKE_NODES = ["crank", "pedal-right", "pedal-left", "front-wheel", "rear-wheel"];
const JOINTS = [
  "torso", "head",
  ...SIDES.flatMap((side) => ["thigh", "shin", "shoe", "upper-arm", "forearm"].map((part) => `${part}-${side}`)),
];
/** 바인드 자세의 손아귀. 파일에는 손목 관절이 따로 없다. */
const BIND_GRIP = { x: 0.475, up: 0.945, back: -0.047 };
const DIM = 0.14;
/** 1인칭에서 눈앞을 가리는 관절. 크기를 0 으로 접는다(정점은 관절 하나에만 묶여 있다). */
const OWN_HIDDEN = new Set(["head", "torso", "upper-arm-right", "upper-arm-left"]);

// 앱의 CSP 는 blob: 요청을 막으므로 무늬는 ImageBitmap(fetch) 대신 <img> 로 읽는다.
const manager = new LoadingManager();
manager.setURLModifier((url) => {
  if (/^(blob|data):/i.test(url)) return url;
  throw new Error("GLB가 외부 리소스를 참조합니다.");
});
const loader = new GLTFLoader(manager).register((parser) => {
  parser.textureLoader = new TextureLoader(manager);
  return { name: "orider-img-textures" };
});

async function parseModel(bytes: ArrayBuffer, names: readonly string[]) {
  const header = bytes.byteLength >= 20 ? new DataView(bytes) : undefined;
  if (header?.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 || header.getUint32(8, true) !== bytes.byteLength) {
    throw new ObserverSceneError("bad-file");
  }
  const { scene } = await loader.parseAsync(bytes.slice(0), "");
  const missing = names.find((name) => !scene.getObjectByName(name));
  if (missing) {
    disposeModel(scene);
    throw new ObserverSceneError("wrong-rig");
  }
  return scene;
}

function disposeModel(root: Object3D) {
  const textures = new Set<Texture>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    node.geometry.dispose();
    for (const material of [node.material].flat()) {
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
      material.dispose();
    }
  });
  textures.forEach((texture) => texture.dispose());
}

const dimmed = (material: Material) => {
  const copy = material.clone();
  if (copy instanceof MeshStandardMaterial) copy.color.multiplyScalar(DIM);
  return copy;
};

export async function loadModels(riderBytes: ArrayBuffer, bikeBytes: ArrayBuffer) {
  const results = await Promise.allSettled([parseModel(riderBytes, JOINTS), parseModel(bikeBytes, BIKE_NODES)]);
  const [rider, bike] = results.map((result) => (result.status === "fulfilled" ? result.value : undefined));
  const failed = results.find((result) => result.status === "rejected");
  if (failed || !rider || !bike) {
    if (rider) disposeModel(rider);
    if (bike) disposeModel(bike);
    throw failed?.reason instanceof Error ? failed.reason : new Error("라이더 모델을 읽지 못했습니다.");
  }
  const hair = HAIR.find((name) => rider.getObjectByName(name));
  for (const name of HAIR) {
    const node = rider.getObjectByName(name);
    if (node) node.visible = name === hair;
  }
  rider.getObjectByName("hair-short")?.traverse((node) => {
    if (node instanceof Mesh) for (const material of [node.material].flat()) {
      if (material.name === "hair" && material instanceof MeshStandardMaterial) material.color.setRGB(32 / 255, 10 / 255, 4 / 255);
    }
  });
  /** 저지 말고는 모든 주행자가 함께 쓰는 흐린 재질. */
  const dim = new Map<Material, Material>();
  return {
    rider, bike, dim,
    dispose() {
      dim.forEach((material) => material.dispose());
      disposeModel(rider);
      disposeModel(bike);
    },
  };
}

export type Models = Awaited<ReturnType<typeof loadModels>>;

const up = (x: number, y: number, z: number) => new Vector3(x, y, z);
const ONE = new Vector3(1, 1, 1);

/** 바인드 자세의 from 을 to 로 옮기고 turn 만큼 돌리는 변환. */
function place(from: Vector3, to: Vector3, turn: Quaternion) {
  return new Matrix4().compose(to, turn, ONE).multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
}
const aim = (from: Vector3, to: Vector3, start: Vector3, end: Vector3) =>
  new Quaternion().setFromUnitVectors(to.clone().sub(from).normalize(), end.clone().sub(start).normalize());
const tipX = (angle: number) => new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), angle);

/** 크랭크 각 0 은 오른발이 맨 위다. 각이 늘면 앞으로 밟는다. */
export function pedalAt(crank: number, side: 1 | -1) {
  return up(side * CRANK.pedalX, CRANK.up + side * CRANK.radius * Math.cos(crank), CRANK.back - side * CRANK.radius * Math.sin(crank));
}

/** 그 크랭크 각에서 관절마다 바인드 자세에 곱할 변환. */
export function ridingPose(crank: number) {
  const pose = new Map<string, Matrix4>();
  const hip = up(0, HIP.up, HIP.back);
  const torso = place(up(0, 0.985, 0), hip, tipX(-LEAN));
  pose.set("torso", torso);
  pose.set("head", place(up(0, 1.589, 0), up(0, 1.589, 0).applyMatrix4(torso), tipX(-HEAD_TILT)));
  SIDES.forEach((name, i) => {
    const side = i === 0 ? 1 : -1;
    const bind = {
      hip: up(side * 0.085, 0.985, 0), knee: up(side * 0.085, 0.535, 0), ankle: up(side * 0.085, 0.09, 0),
      shoulder: up(side * 0.2, 1.41, 0), elbow: up(side * 0.34, 1.191, 0), grip: up(side * BIND_GRIP.x, BIND_GRIP.up, BIND_GRIP.back),
    };
    const pedal = pedalAt(crank, side);
    const ball = up(side * 0.105, pedal.y + 0.012, pedal.z);
    const root = up(bind.hip.x, hip.y, hip.z);
    const leg = solveTwoBone(root, ball.clone().add(BALL_TO_ANKLE), bind.hip.distanceTo(bind.knee),
      bind.knee.distanceTo(bind.ankle), up(0, 0, -1));
    pose.set(`thigh-${name}`, place(bind.hip, root, aim(bind.hip, bind.knee, root, leg.mid)));
    pose.set(`shin-${name}`, place(bind.knee, leg.mid, aim(bind.knee, bind.ankle, leg.mid, leg.end)));
    pose.set(`shoe-${name}`, place(up(side * 0.085, 0, -0.14), ball, new Quaternion()));

    const shoulder = bind.shoulder.clone().applyMatrix4(torso);
    const arm = solveTwoBone(shoulder, up(side * HOOD.x, HOOD.up, HOOD.back), bind.shoulder.distanceTo(bind.elbow),
      bind.elbow.distanceTo(bind.grip), up(side * 0.5, -1, 0.3));
    pose.set(`upper-arm-${name}`, place(bind.shoulder, shoulder, aim(bind.shoulder, bind.elbow, shoulder, arm.mid)));
    const forearm = place(bind.elbow, arm.mid, aim(bind.elbow, bind.grip, arm.mid, arm.end));
    pose.set(`forearm-${name}`, forearm);
    for (const part of HAND_PARTS) pose.set(`${part}-${name}`, forearm);
  });
  return pose;
}

/** 속도에서 어림한 케이던스(rpm). */
export const cadenceOf = (speedMps: number) => Math.min(95, Math.max(60, 60 + (speedMps - 3) * 4.5));

export function createRider(models: Models) {
  const group = new Group();
  group.rotation.order = "YXZ";
  const body = cloneSkinned(models.rider);
  const bike = models.bike.clone(true);
  group.add(bike, body);

  const jerseys: MeshStandardMaterial[] = [];
  let jersey: MeshStandardMaterial | undefined;
  let jerseyDim: MeshStandardMaterial | undefined;
  const meshes: { mesh: Mesh; lit: Material; dark: Material }[] = [];
  const skeletons: SkinnedMesh[] = [];
  group.traverse((node) => {
    if (node instanceof SkinnedMesh) {
      node.frustumCulled = false;
      skeletons.push(node);
    }
    if (!(node instanceof Mesh)) return;
    const source = node.material as Material;
    if (source.name === "jersey" && source instanceof MeshStandardMaterial) {
      if (!jersey) {
        jersey = source.clone();
        jerseyDim = source.clone();
        jerseys.push(jersey, jerseyDim);
      }
      meshes.push({ mesh: node, lit: jersey, dark: jerseyDim! });
      return;
    }
    let dark = models.dim.get(source);
    if (!dark) models.dim.set(source, dark = dimmed(source));
    meshes.push({ mesh: node, lit: source, dark });
  });

  const joints = [...ridingPose(0).keys()].flatMap((name) => {
    const node = body.getObjectByName(name);
    if (!node) return [];
    node.updateMatrix();
    node.matrixAutoUpdate = false;
    return [{ node, name, bind: node.matrix.clone() }];
  });
  const part = (name: string) => bike.getObjectByName(name)!;
  const crankNode = part("crank");
  const pedals = [part("pedal-right"), part("pedal-left")];
  const wheels = [part("front-wheel"), part("rear-wheel")];

  let crank = Math.random() * Math.PI * 2;
  let wheel = 0;
  let posed = Number.NaN;
  let lit: boolean | undefined;
  const color = new Color();
  let ownView = false;

  function pose() {
    for (const node of wheels) node.rotation.x = -wheel;
    if (crank === posed) return;
    posed = crank;
    const next = ridingPose(crank);
    for (const { node, name, bind } of joints) {
      if (ownView && OWN_HIDDEN.has(name)) node.matrix.makeScale(0, 0, 0);
      else node.matrix.multiplyMatrices(next.get(name)!, bind);
    }
    crankNode.rotation.x = -crank;
    pedals.forEach((node, i) => node.position.copy(pedalAt(crank, i === 0 ? 1 : -1)));
  }
  // 처음부터 선 자세(바인드)가 보이지 않게 한다.
  pose();

  return {
    group,
    /** 페달·바퀴를 dt 만큼 돌린다. 멈춘 주행자는 그대로 둔다. */
    advance(dt: number, speedMps: number, riding: boolean) {
      if (!riding) return;
      crank = (crank + dt * cadenceOf(speedMps) / 60 * Math.PI * 2) % (Math.PI * 2);
      wheel = (wheel + dt * speedMps / WHEEL_RADIUS_M) % (Math.PI * 2);
    },
    /** 지금 각도를 관절에 입힌다. 먼 주행자는 드물게 부른다. */
    pose,
    paint([r, g, b]: readonly [number, number, number], riding: boolean) {
      color.setRGB(r, g, b, SRGBColorSpace);
      jersey?.color.copy(color);
      jerseyDim?.color.copy(color).multiplyScalar(DIM);
      if (riding === lit) return;
      lit = riding;
      for (const entry of meshes) entry.mesh.material = riding ? entry.lit : entry.dark;
    },
    /** 1인칭에서는 머리·윗몸·위팔만 접고 아래팔·손·다리·자전거는 남긴다. */
    setOwnView(value: boolean) {
      if (value === ownView) return;
      ownView = value;
      posed = Number.NaN;
      pose();
    },
    dispose() {
      group.removeFromParent();
      skeletons.forEach((mesh) => mesh.skeleton.dispose());
      jerseys.forEach((material) => material.dispose());
    },
  };
}

export type Rider = ReturnType<typeof createRider>;
