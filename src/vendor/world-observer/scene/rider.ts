/** 라이더와 자전거 GLB 를 읽어 주행자마다 복제하고, 페달링 자세를 계산해 입힌다. 좌표는 +x 오른쪽, -z 앞이다. */
import {
  Bone, Color, Group, LoadingManager, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Skeleton, SkinnedMesh, SRGBColorSpace, Texture,
  TextureLoader, Vector3, type Material, type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { ObserverSceneError } from "../errors";
import type { ObserverMotion, ObserverOutfit, ObserverParts } from "../types";
import { solveTwoBone } from "./ik";

const SIDES = ["right", "left"] as const;
const WHEEL_RADIUS_M = 0.345;
/** 받은 이동 거리(`ObserverMotion.travelM`)로 돌릴 때의 반지름. 값을 보내는 앱의 바퀴와 같다. */
const MOTION_WHEEL_RADIUS_M = 0.335;
const CRANK = { up: 0.275, back: 0.09, radius: 0.173, pedalX: 0.115 };
/** 안장 위 골반 자리와 윗몸을 앞으로 숙인 각(rad). */
const HIP = { up: 1.0, back: 0.24 };
const LEAN = 0.96;
const HEAD_TILT = 0.2;
/** 일어서거나 발을 디딜 때 앉은 자세에서 바뀌는 골반 자리와 윗몸 각. */
const STAND = { up: 0.06, back: -0.18, lean: -0.052 };
const FOOT = { up: -0.05, back: -0.19, lean: -0.436, crank: Math.PI / 3, out: 0.2, z: 0.02 };
/** 일어서 밟을 때와 발을 디딜 때 자전거가 기우는 각, 몸이 따라 기우는 비율. */
const ROLL = { stand: 0.12, foot: 0.09, bodyStand: -0.3, bodyFoot: 0.6 };
/** 다리는 다 펴지 않는다. */
const LEG_REACH = 0.985;
const HOOD = { x: 0.19, up: 0.905, back: -0.49 };
/** 발바닥 가운데(페달을 밟는 곳)에서 발목까지. */
const BALL_TO_ANKLE = new Vector3(0, 0.09, 0.14);
/** 손가락까지 묶어 아래팔과 함께 움직인다. */
const HAND_PARTS = ["hand", "finger-base", "finger-middle", "finger-tip", "thumb"];
const HAIR = ["hair-short", "hair-ponytail", "hair-long", "hair-man-bun", "hair-bun", "hair-braid", "hair-pigtails"];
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

/** 옷을 몸에 옮겨 붙이고 옷의 정점이 몸의 뼈대를 따르게 한다. */
export function wear(body: Object3D, garment: Object3D) {
  const twin = (name: string) => {
    const found = body.getObjectByName(name);
    if (!found) throw new ObserverSceneError("wrong-rig");
    return found;
  };
  garment.traverse((node) => {
    if (!(node instanceof SkinnedMesh)) return;
    const { bones, boneInverses } = node.skeleton;
    node.bind(new Skeleton(bones.map((bone) => twin(bone.name) as Bone), boneInverses), node.bindMatrix);
  });
  const move = (from: Object3D, to: Object3D) => {
    for (const child of [...from.children]) {
      // 뼈대는 몸의 것을 쓰고 그 아래 달린 것만 옮긴다(헬멧).
      if (child instanceof Bone || child.name === "rider-rig") move(child, twin(child.name));
      else to.add(child);
    }
  };
  move(garment, body);
}

export async function loadModels(riderBytes: ArrayBuffer, bikeBytes: ArrayBuffer, garments: readonly ArrayBuffer[] = []) {
  const results = await Promise.allSettled([
    parseModel(riderBytes, JOINTS), parseModel(bikeBytes, BIKE_NODES), ...garments.map((bytes) => parseModel(bytes, [])),
  ]);
  const parsed = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  const [rider, bike, ...clothes] = parsed;
  try {
    const failed = results.find((result) => result.status === "rejected");
    if (failed || !rider || !bike) throw failed?.reason instanceof Error ? failed.reason : new Error("라이더 모델을 읽지 못했습니다.");
    for (const garment of clothes) wear(rider, garment);
  } catch (error) {
    parsed.forEach(disposeModel);
    throw error;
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
const turnY = (angle: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle);
const rollZ = (angle: number) => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle);

/** 앉아서 페달만 돌리는 것 말고 더할 자세. */
export interface Stance { stand: number; foot: number; gaze: number }
const SEATED: Stance = { stand: 0, foot: 0, gaze: 0 };

/** 발을 디딜수록 크랭크를 출발 자리로 옮긴다. 가까운 쪽으로 돈다. */
export const crankFor = (crank: number, { foot }: Stance) =>
  foot > 0 ? crank + Math.atan2(Math.sin(FOOT.crank - crank), Math.cos(FOOT.crank - crank)) * foot : crank;
/** 자전거가 왼쪽으로 기운 각. */
export const bikeRoll = (crank: number, { stand, foot }: Stance) => Math.sin(crank) * stand * ROLL.stand + foot * ROLL.foot;

/** 크랭크 각 0 은 오른발이 맨 위다. 각이 늘면 앞으로 밟는다. */
export function pedalAt(crank: number, side: 1 | -1) {
  return up(side * CRANK.pedalX, CRANK.up + side * CRANK.radius * Math.cos(crank), CRANK.back - side * CRANK.radius * Math.sin(crank));
}

/** 그 크랭크 각과 자세에서 관절마다 바인드 자세에 곱할 변환. */
export function ridingPose(phase: number, stance: Stance = SEATED) {
  const { stand, foot, gaze } = stance;
  const pose = new Map<string, Matrix4>();
  const crank = crankFor(phase, stance);
  const bikeTurn = rollZ(bikeRoll(phase, stance));
  const bodyTurn = rollZ(Math.sin(phase) * stand * ROLL.stand * ROLL.bodyStand + foot * ROLL.foot * ROLL.bodyFoot);
  const blend = (part: "up" | "back" | "lean") => STAND[part] * stand * (1 - foot) + FOOT[part] * foot;
  const hip = up(0, HIP.up + blend("up"), HIP.back + blend("back")).applyQuaternion(bodyTurn);
  const legs = SIDES.map((_, i) => {
    const side = i === 0 ? 1 : -1;
    const pedal = pedalAt(crank, side);
    const ball = up(side * 0.105, pedal.y + 0.012, pedal.z).applyQuaternion(bikeTurn);
    const shoe = bikeTurn.clone();
    if (side < 0 && foot > 0) {
      ball.lerp(up(-(0.085 + FOOT.out), 0, FOOT.z), foot);
      shoe.slerp(new Quaternion(), foot);
    }
    const root = up(side * 0.085, 0, 0).applyQuaternion(bodyTurn).add(hip);
    return { ball, shoe, root, ankle: BALL_TO_ANKLE.clone().applyQuaternion(shoe).add(ball) };
  });
  // 발이 닿지 않으면 닿는 만큼 골반을 낮춘다.
  const reach = (0.45 + 0.445) * LEG_REACH;
  const drop = Math.max(0, ...legs.map(({ root, ankle }) => {
    const flat = (ankle.x - root.x) ** 2 + (ankle.z - root.z) ** 2;
    return flat < reach * reach ? root.y - ankle.y - Math.sqrt(reach * reach - flat) : 0;
  }));
  hip.y -= drop;
  const torso = place(up(0, 0.985, 0), hip, bodyTurn.clone().multiply(tipX(-LEAN - blend("lean"))));
  pose.set("torso", torso);
  pose.set("head", place(up(0, 1.589, 0), up(0, 1.589, 0).applyMatrix4(torso), turnY(-gaze).multiply(tipX(-HEAD_TILT * (1 - foot)))));
  SIDES.forEach((name, i) => {
    const side = i === 0 ? 1 : -1;
    const bind = {
      hip: up(side * 0.085, 0.985, 0), knee: up(side * 0.085, 0.535, 0), ankle: up(side * 0.085, 0.09, 0),
      shoulder: up(side * 0.2, 1.41, 0), elbow: up(side * 0.34, 1.191, 0), grip: up(side * BIND_GRIP.x, BIND_GRIP.up, BIND_GRIP.back),
    };
    const { ball, shoe, root, ankle } = legs[i]!;
    root.y -= drop;
    const leg = solveTwoBone(root, ankle, bind.hip.distanceTo(bind.knee),
      bind.knee.distanceTo(bind.ankle), up(0, 0, -1));
    pose.set(`thigh-${name}`, place(bind.hip, root, aim(bind.hip, bind.knee, root, leg.mid)));
    pose.set(`shin-${name}`, place(bind.knee, leg.mid, aim(bind.knee, bind.ankle, leg.mid, leg.end)));
    pose.set(`shoe-${name}`, place(up(side * 0.085, 0, -0.14), ball, shoe));

    const shoulder = bind.shoulder.clone().applyMatrix4(torso);
    const arm = solveTwoBone(shoulder, up(side * HOOD.x, HOOD.up, HOOD.back).applyQuaternion(bikeTurn), bind.shoulder.distanceTo(bind.elbow),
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

export function createRider(models: Models, outfit?: ObserverOutfit) {
  const group = new Group();
  group.rotation.order = "YXZ";
  const body = cloneSkinned(models.rider);
  const bike = models.bike.clone(true);
  group.add(bike, body);
  if (outfit) {
    body.traverse((node) => {
      // 재질이 여럿인 머리의 조각은 묶음 노드를 따른다.
      if (node.name.startsWith("hair-") && !node.parent?.name.startsWith("hair-")) node.visible = node.name === outfit.hair;
      if (outfit.hidden.includes(node.name)) node.visible = false;
    });
  }

  /** 이 주행자만의 색을 입히는 재질 */
  const own = new Map<string, { lit: MeshStandardMaterial; dark: MeshStandardMaterial }>();
  const meshes: { mesh: Mesh; lit: Material; dark: Material }[] = [];
  const skeletons: SkinnedMesh[] = [];
  group.traverse((node) => {
    if (node instanceof SkinnedMesh) {
      node.frustumCulled = false;
      skeletons.push(node);
    }
    if (!(node instanceof Mesh)) return;
    const source = node.material as Material;
    if ((source.name === "jersey" || (outfit && source.name === "hair")) && source instanceof MeshStandardMaterial) {
      let pair = own.get(source.name);
      if (!pair) {
        own.set(source.name, pair = { lit: source.clone(), dark: source.clone() });
        if (outfit && source.name === "hair") {
          pair.lit.color.setRGB(...outfit.hairColor, SRGBColorSpace);
          pair.dark.color.copy(pair.lit.color).multiplyScalar(DIM);
        }
      }
      meshes.push({ mesh: node, ...pair });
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
  let stance = SEATED;
  let parts: ObserverParts | undefined;
  /** 행렬을 직접 입힌 노드와 되돌릴 때 부를 일 */
  const overridden = new Map<Object3D, () => void>();
  const shaped = meshes.map(({ mesh }) => mesh).filter((mesh) => mesh.morphTargetDictionary && mesh.morphTargetInfluences);
  let posed = Number.NaN;
  let lit: boolean | undefined;
  const color = new Color();
  let ownView = false;

  function pose() {
    for (const node of wheels) node.rotation.x = -wheel;
    if (crank === posed && !parts && !overridden.size) return;
    posed = crank;
    overridden.forEach((restore) => restore());
    overridden.clear();
    for (const mesh of shaped) mesh.morphTargetInfluences!.fill(0);
    const next = ridingPose(crank, stance);
    for (const { node, name, bind } of joints) {
      if (ownView && OWN_HIDDEN.has(name)) node.matrix.makeScale(0, 0, 0);
      else node.matrix.multiplyMatrices(next.get(name)!, bind);
    }
    const turned = crankFor(crank, stance);
    crankNode.rotation.x = -turned;
    pedals.forEach((node, i) => node.position.copy(pedalAt(turned, i === 0 ? 1 : -1)));
    bike.rotation.z = bikeRoll(crank, stance);
    if (parts) applyParts(parts);
  }

  function override(node: Object3D, matrix: Matrix4) {
    if (!overridden.has(node)) {
      const auto = node.matrixAutoUpdate;
      const before = node.matrix.clone();
      overridden.set(node, () => {
        node.matrixAutoUpdate = auto;
        node.matrix.copy(before);
        node.matrixWorldNeedsUpdate = true;
      });
    }
    node.matrixAutoUpdate = false;
    node.matrix.copy(matrix);
    node.matrixWorldNeedsUpdate = true;
  }

  function applyParts({ names, matrices, shapeNames, shapeWeights }: ObserverParts) {
    const at = (index: number) => {
      const m = Array.from({ length: 12 }, (_, i) => matrices[index * 12 + i]!);
      if (!m.every(Number.isFinite)) return undefined;
      return new Matrix4().set(m[0]!, m[3]!, m[6]!, m[9]!, m[1]!, m[4]!, m[7]!, m[10]!, m[2]!, m[5]!, m[8]!, m[11]!, 0, 0, 0, 1);
    };
    // 적히지 않은 바퀴와 크랭크도 차체를 따라 기울게 자전거 전체를 frame 에 놓고, 적힌 노드는 그만큼 되돌려 놓는다.
    const frame = at(names.indexOf("frame"));
    if (frame) override(bike, frame);
    else bike.updateMatrix();
    const undoBike = bike.matrix.clone().invert();
    names.forEach((name, index) => {
      const matrix = at(index);
      if (!matrix) return;
      const joint = body.getObjectByName(name);
      if (joint) {
        if (!(ownView && OWN_HIDDEN.has(name))) override(joint, matrix);
        return;
      }
      const node = bike.getObjectByName(name);
      if (node && node !== bike) override(node, matrix.premultiply(undoBike));
    });
    for (const mesh of shaped) {
      for (const [name, index] of Object.entries(mesh.morphTargetDictionary!)) {
        mesh.morphTargetInfluences![index] = shapeWeights?.[shapeNames?.indexOf(name) ?? -1] ?? 0;
      }
    }
  }
  // 처음부터 선 자세(바인드)가 보이지 않게 한다.
  pose();

  return {
    group,
    /** 페달·바퀴를 dt 만큼 돌린다. 멈춘 주행자는 그대로 둔다. */
    advance(dt: number, speedMps: number, riding: boolean) {
      if (stance !== SEATED || parts) {
        stance = SEATED;
        parts = undefined;
        posed = Number.NaN;
      }
      if (!riding) return;
      crank = (crank + dt * cadenceOf(speedMps) / 60 * Math.PI * 2) % (Math.PI * 2);
      wheel = (wheel + dt * speedMps / WHEEL_RADIUS_M) % (Math.PI * 2);
    },
    /** 받은 움직임을 그대로 쓴다. 숫자가 아닌 값은 0 으로 본다. */
    drive(motion: ObserverMotion) {
      const number = (value: number | undefined) => Number.isFinite(value) ? value! : 0;
      const unit = (value: number | undefined) => Math.min(1, Math.max(0, number(value)));
      const next = { stand: unit(motion.stand), foot: unit(motion.footDown), gaze: number(motion.gazeYawRad) };
      if (next.stand !== stance.stand || next.foot !== stance.foot || next.gaze !== stance.gaze) posed = Number.NaN;
      stance = next;
      parts = motion.parts;
      crank = number(motion.crankRad);
      wheel = number(motion.travelM) / MOTION_WHEEL_RADIUS_M % (Math.PI * 2);
    },
    /** 지금 각도를 관절에 입힌다. 먼 주행자는 드물게 부른다. */
    pose,
    paint([r, g, b]: readonly [number, number, number], riding: boolean) {
      color.setRGB(r, g, b, SRGBColorSpace);
      const jersey = own.get("jersey");
      jersey?.lit.color.copy(color);
      jersey?.dark.color.copy(color).multiplyScalar(DIM);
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
      own.forEach(({ lit, dark }) => { lit.dispose(); dark.dispose(); });
    },
  };
}

export type Rider = ReturnType<typeof createRider>;
