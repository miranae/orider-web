/** 실내 모임 관전의 3D 장면. 계약은 ../types.ts 다. */
import {
  Frustum, Matrix4, Mesh, NeutralToneMapping, PerspectiveCamera, Quaternion, Ray, Scene, Sphere, Vector3, WebGLRenderer, type Material, type Texture,
} from "three";
import { ObserverSceneError, type ObserverLostReason, type ObserverSceneErrorCode } from "../errors";
import type { MountObserverScene, ObserverLabel, ObserverOutfit, ObserverPose, ObserverRoad } from "../types";
import { openBackdrop } from "./backdrop";
import { createCameraRig, type Anchor, type Ground } from "./camera";
import { blocksView, pickTarget } from "./follow";
import { bindInput, wheelZooms } from "./input";
import { changeOutfit } from "./outfit";
import { createRider, loadModels, type Models, type Rider } from "./rider";
import { courseMapping, facing, roadAt, slopeAt, turnToward, wrapAlong, type Road } from "./road";

/** 주행자를 그리는 거리와 이름표를 내는 거리(대상에서 m). */
const DRAW_M = 900;
const LABEL_M = 400;
const MAX_PIXEL_RATIO = 1.75;
/** 세로 화각. 1인칭은 손과 앞바퀴까지 보이게 넓힌다. */
const FOV = { outside: 55, firstPerson: 85 };

function roadSamples(road: Road): ObserverRoad {
  const count = Math.max(2, Math.min(1200, Math.floor(road.roadLengthM / 20) + 1));
  const last = road.road.length / 4 - 1;
  return {
    lengthM: road.roadLengthM,
    loop: road.loop,
    samples: Array.from({ length: count }, (_, i) => {
      const at = Math.round(i / (count - 1) * last) * 4;
      return { eastM: road.road[at]!, northM: road.road[at + 1]!, upM: road.road[at + 2]! };
    }),
  };
}

interface Actor {
  rider: Rider;
  outfit?: ObserverOutfit;
  pose: ObserverPose;
  alongM: number;
  /** 바닥 자리(동, 고도, -북) */
  position: Vector3;
  heading: number;
  pitch: number;
  curvature: number;
  /** 돌아선 정도. 0 정방향, 1 거꾸로. */
  turn: number;
  frame: number;
  /** 자리와 방향을 직접 받았을 때의 방향 */
  rotation?: Quaternion;
  blocked: boolean;
}

export const mountObserverScene: MountObserverScene = async (host, options) => {
  const { assets, sample, onLabels, onPick, onUserCamera, onLost, signal } = options;
  if (signal?.aborted) throw new ObserverSceneError("aborted");
  // 배경 파일은 zlib 로 눌려 있다. 풀 수 없는 브라우저의 원래 오류 문구를 밖에 내지 않는다.
  try {
    new DecompressionStream("deflate");
  } catch {
    throw new ObserverSceneError("no-decompression");
  }
  let captureWheel = options.captureWheel === true;
  let lost = false;
  let fail = () => { lost = true; };
  const [backdropResult, modelResult] = await Promise.allSettled([
    openBackdrop(assets.backdrop, () => fail()),
    loadModels(assets.rider, assets.bike),
  ]);
  const backdrop = backdropResult.status === "fulfilled" ? backdropResult.value : undefined;
  const models: Models | undefined = modelResult.status === "fulfilled" ? modelResult.value : undefined;
  let renderer: WebGLRenderer;
  let toRoadM: (courseM: number) => number;
  // 실패한 단계의 코드만 밖으로 낸다.
  let stage: ObserverSceneErrorCode = "bad-file";
  try {
    if (signal?.aborted) throw new ObserverSceneError("aborted");
    if (backdropResult.status === "rejected") throw backdropResult.reason;
    if (modelResult.status === "rejected") throw modelResult.reason;
    stage = "length-mismatch";
    toRoadM = courseMapping(backdrop!.road.roadLengthM, options.courseDistanceM);
    stage = "no-webgl";
    const canvas = document.createElement("canvas");
    // three 가 실패를 콘솔에 남기기 전에 먼저 확인한다.
    const context = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance" });
    if (!context) throw new ObserverSceneError("no-webgl");
    renderer = new WebGLRenderer({ canvas, context, antialias: true });
  } catch (error) {
    backdrop?.dispose();
    models?.dispose();
    throw error instanceof ObserverSceneError ? error : new ObserverSceneError(stage);
  }

  const road = backdrop!.road;
  const canvas = renderer.domElement;
  const scene = new Scene();
  const actors = new Map<string, Actor>();
  /** 차림의 모델. 읽는 중이면 null, 읽지 못했으면 false. */
  const wardrobe = new Map<string, Models | null | false>();
  /** 등록한 것을 되돌리는 일. 설정 도중 실패해도 등록한 만큼만 되돌린다. */
  const undo: (() => void)[] = [];
  let disposed = false;

  /**
   * three 는 PBR 조회표 텍스처 하나를 모듈 전체가 나눠 쓰며 버리지 않는다. 그 텍스처의 dispose 구독이 렌더러를 붙잡아,
   * WebKit 에서는 열고 닫기를 반복하면 화면의 다른 WebGL(지도)이 끊긴다. 버리면 구독이 풀리고, 쓰는 쪽은 다시 올린다.
   */
  function releaseSharedTexture() {
    const materials = new Set<Material>(models!.dim.values());
    for (const root of [scene, models!.rider, models!.bike]) {
      root.traverse((node) => {
        if (node instanceof Mesh) for (const material of [node.material as Material | Material[]].flat()) materials.add(material);
      });
    }
    for (const material of materials) {
      const { uniforms } = renderer.properties.get(material) as { uniforms?: { dfgLUT?: { value: Texture | null } } };
      if (uniforms?.dfgLUT?.value) {
        uniforms.dfgLUT.value.dispose();
        return;
      }
    }
  }

  /** 지금 입힐 수 있는 차림. 처음 보는 파일은 읽기 시작하고, 읽는 동안에는 undefined. */
  function dressed(wanted: ObserverOutfit | undefined) {
    for (let outfit = wanted; outfit; outfit = outfit.fallback) {
      const found = wardrobe.get(outfit.model);
      if (found === false) continue;
      if (found) return { outfit, models: found };
      if (found === undefined) load(outfit);
      return undefined;
    }
    return undefined;
  }

  function load({ model, body: [rider, ...garments], bike }: ObserverOutfit) {
    wardrobe.set(model, null);
    loadModels(rider!, bike, garments).then((loaded) => {
      if (disposed) loaded.dispose();
      else wardrobe.set(model, loaded);
    }, (error) => {
      wardrobe.set(model, false);
      console.warn("라이더 차림을 읽지 못했습니다", error);
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    renderer.setAnimationLoop(null);
    signal?.removeEventListener("abort", dispose);
    undo.forEach((step) => step());
    releaseSharedTexture();
    actors.forEach((actor) => actor.rider.dispose());
    actors.clear();
    backdrop!.dispose();
    models!.dispose();
    wardrobe.forEach((loaded) => { if (loaded) loaded.dispose(); });
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }

  try {
    renderer.toneMapping = NeutralToneMapping;
    canvas.setAttribute("aria-label", options.canvasLabel);
    canvas.setAttribute("role", "img");
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    host.append(canvas);

    backdrop!.attach(scene);
    const camera = new PerspectiveCamera(FOV.outside, 1, 0.5, 20_000);
    const motionQuery = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const rig = createCameraRig(() => motionQuery?.matches ?? false);
    const origin = new Vector3();
    const frustum = new Frustum();
    const matrix = new Matrix4();
    const sphere = new Sphere(new Vector3(), 1.6);
    const point = new Vector3();
    let targetUid: string | null = null;
    /** 카메라가 따라가는 자리. 대상이 없어지면 다른 사람을 따라간다. */
    let anchor: Anchor & { alongM: number; reverse: boolean; uid?: string } | undefined;
    let width = 1;
    let height = 1;

    /** 이번 프레임에 뺀 주행자가 있으면 true. */
    function readPoses(now: number, dt: number) {
      const seen = new Set<string>();
      const poses = sample(now);
      // sample 안에서 닫았으면 아무것도 만들지 않는다.
      if (disposed) return false;
      for (const pose of poses) {
        if (!Number.isFinite(pose.courseM)) continue;
        seen.add(pose.uid);
        let actor = actors.get(pose.uid);
        const next = dressed(pose.outfit);
        if (!actor) {
          actor = {
            rider: createRider(next?.models ?? models!, next?.outfit), outfit: next?.outfit, pose, alongM: 0,
            position: new Vector3(), heading: 0, pitch: 0, curvature: 0, turn: pose.reverse ? 1 : 0, frame: actors.size, blocked: false,
          };
          scene.add(actor.rider.group);
          actors.set(pose.uid, actor);
        } else {
          const change = changeOutfit(actor.outfit, pose.outfit, next, models!);
          if (change) {
            actor.rider.dispose();
            actor.rider = createRider(change.models, change.outfit);
            actor.outfit = change.outfit;
            scene.add(actor.rider.group);
          }
        }
        actor.pose = Number.isFinite(pose.speedMps) ? pose : { ...pose, speedMps: 0 };
        actor.alongM = wrapAlong(road, toRoadM(pose.courseM));
        const here = roadAt(road, actor.alongM);
        const { heading, pitch, curvature } = slopeAt(road, actor.alongM);
        const lateral = Number.isFinite(pose.lateralM) ? pose.lateralM : 0;
        actor.turn = motionQuery?.matches ? (pose.reverse ? 1 : 0) : turnToward(actor.turn, pose.reverse === true, dt);
        // 돌아선 만큼 진행 방향 오른쪽 자리도 도로 반대편으로 옮겨 간다.
        const turned = facing(heading, actor.turn);
        actor.position.set(here.east + Math.sin(turned.heading) * lateral, here.up, -here.north + Math.cos(turned.heading) * lateral);
        actor.heading = turned.heading;
        actor.pitch = pitch * turned.flip;
        actor.curvature = curvature * turned.flip;
        const root = pose.motion?.root;
        actor.rotation = undefined;
        if (root && [...root.position, ...root.rotation].every(Number.isFinite)) {
          actor.rotation = new Quaternion(...root.rotation).normalize();
          actor.position.set(...root.position);
          point.set(0, 0, -1).applyQuaternion(actor.rotation);
          actor.heading = Math.atan2(-point.z, point.x);
          actor.pitch = Math.asin(Math.min(1, Math.max(-1, point.y)));
        }
      }
      let removed = false;
      for (const [uid, actor] of actors) {
        if (seen.has(uid)) continue;
        actor.rider.dispose();
        actors.delete(uid);
        removed = true;
      }
      return removed;
    }

    function follow() {
      const uid = pickTarget(targetUid, anchor?.uid, (id) => actors.has(id), actors.keys().next().value);
      const actor = uid === undefined ? undefined : actors.get(uid);
      if (actor) {
        if (anchor && anchor.uid !== uid) rig.retarget();
        const { position, heading, pitch, alongM } = actor;
        anchor = { position: position.clone(), heading, pitch, alongM, uid, reverse: actor.pose.reverse === true };
      } else if (!anchor) {
        const here = roadAt(road, 0);
        anchor = { position: new Vector3(here.east, here.up, -here.north), heading: here.heading, pitch: 0, alongM: 0, reverse: false };
      }
      return anchor;
    }

    function groundFor(alongM: number): Ground {
      const heights = backdrop!.current()?.heights;
      const cellAt = (grid: Float32Array | undefined, x: number, z: number) => {
        if (!heights || !grid) return undefined;
        const column = Math.floor((x - heights.west) / heights.cellM);
        const row = Math.floor((-z - heights.south) / heights.cellM);
        if (column < 0 || row < 0 || column >= heights.size || row >= heights.size) return undefined;
        return grid[row * heights.size + column];
      };
      return {
        road(x, z) {
          // 대상 둘레의 도로 중 가장 가까운 곳의 높이.
          let best = Infinity;
          let up = 0;
          for (let offset = -80; offset <= 80; offset += 5) {
            const here = roadAt(road, alongM + offset);
            const gap = (here.east - x) ** 2 + (here.north + z) ** 2;
            if (gap < best) {
              best = gap;
              up = here.up;
            }
          }
          return up;
        },
        blocker: (x, z) => cellAt(heights?.up, x, z) ?? -1e9,
        ceiling: (x, z) => cellAt(heights?.ceiling, x, z) ?? 1e9,
      };
    }

    let previous: number | undefined;
    let drawn = false;
    function frame(now: number) {
      try {
        drawFrame(now);
      } catch {
        // 한 프레임이라도 실패하면 멈춘 화면을 남기지 않고 알린다.
        losing("frame");
      }
    }
    function drawFrame(now: number) {
      const dt = previous === undefined ? 0 : Math.min(0.1, Math.max(0, (now - previous) / 1000));
      previous = now;
      const removed = readPoses(now, dt);
      if (disposed) return;
      const target = follow();
      backdrop!.update(target.alongM, target.reverse);
      const level = backdrop!.current();
      // 멀리 건너뛰었으면 새 구간이 올 때까지 마지막 화면을 둔다. 사라진 사람이 남으면 안 되므로 뺀 프레임은 그린다.
      if (!removed && level && !level.ready && Math.hypot(level.origin.east - target.position.x, level.origin.north + target.position.z) > DRAW_M) return;
      if (level) origin.set(level.origin.east, level.origin.up, -level.origin.north);
      else origin.copy(target.position);

      rig.update(dt, target, groundFor(target.alongM));
      const near = rig.mode === "firstPerson" ? 0.15 : 0.5;
      const fov = rig.mode === "firstPerson" ? FOV.firstPerson : FOV.outside;
      if (camera.near !== near || camera.fov !== fov) {
        camera.near = near;
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.position.copy(rig.position).sub(origin);
      camera.lookAt(point.copy(rig.look).sub(origin));
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      point.copy(target.position).sub(origin);
      const reach = rig.mode === "firstPerson" ? 0 : camera.position.distanceTo(point);
      backdrop!.fade(reach, point, target.heading, target.pitch);

      const labels: ObserverLabel[] = [];
      for (const [uid, actor] of actors) {
        const { rider, pose } = actor;
        actor.frame += 1;
        if (pose.motion) rider.drive(pose.motion);
        else rider.advance(dt, pose.speedMps, pose.riding);
        const gap = Math.hypot(actor.position.x - target.position.x, actor.position.z - target.position.z);
        const self = rig.mode === "firstPerson" && uid === target.uid;
        rider.group.position.copy(actor.position).sub(origin);
        sphere.center.copy(rider.group.position).y += 0.9;
        actor.blocked = options.hideBlocking === true && reach > 0 && uid !== target.uid &&
          blocksView(rig.position, target.position, actor.position, actor.blocked);
        rider.group.visible = gap <= DRAW_M && !actor.blocked && frustum.intersectsSphere(sphere);
        if (rider.group.visible) {
          // 속도와 굽음에 맞춰 안쪽으로 살짝 기운다.
          const lean = pose.motion?.leanRad !== undefined ? -pose.motion.leanRad : pose.riding ? Math.min(0.3, Math.max(-0.3, Math.atan(pose.speedMps ** 2 * actor.curvature / 9.81))) : 0;
          if (actor.rotation) rider.group.quaternion.copy(actor.rotation);
          else rider.group.rotation.set(actor.pitch, actor.heading - Math.PI / 2, lean);
          rider.paint(pose.jersey, pose.riding);
          // 카메라가 옮겨 오는 동안에는 몸을 그대로 둔다.
          rider.setOwnView(self && camera.position.distanceTo(rider.group.position) < 3);
          const distance = camera.position.distanceTo(rider.group.position);
          const every = distance < 80 ? 1 : distance < 250 ? 3 : 10;
          if (actor.frame % every === 0) rider.pose();
        }
        if (self || actor.blocked || gap > LABEL_M) continue;
        point.copy(rider.group.position).y += 1.85;
        const distanceM = point.distanceTo(camera.position);
        point.applyMatrix4(camera.matrixWorldInverse);
        if (point.z >= -camera.near) continue;
        point.applyMatrix4(camera.projectionMatrix);
        if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) continue;
        labels.push({ uid, x: (point.x + 1) / 2 * width, y: (1 - point.y) / 2 * height, distanceM });
      }
      onLabels(labels.sort((a, b) => a.distanceM - b.distanceM));
      if (disposed) return;
      renderer.render(scene, camera);
      drawn = true;
    }

    function pick(x: number, y: number) {
      const ray = new Ray(camera.position.clone());
      ray.direction.set(x / width * 2 - 1, 1 - y / height * 2, 0.5).unproject(camera).sub(ray.origin).normalize();
      let best: { uid: string; along: number } | undefined;
      for (const [uid, actor] of actors) {
        if (!actor.rider.group.visible || (rig.mode === "firstPerson" && uid === anchor?.uid)) continue;
        point.copy(actor.rider.group.position).y += 0.9;
        const along = point.clone().sub(ray.origin).dot(ray.direction);
        // 멀수록 작게 보이므로 누를 수 있는 범위를 넓힌다.
        const radius = Math.max(0.9, along * 0.025);
        if (along > 0 && ray.distanceSqToPoint(point) <= radius * radius && along < (best?.along ?? Infinity)) best = { uid, along };
      }
      if (best) onPick(best.uid);
    }

    undo.push(bindInput(canvas, {
      drag: (dx, dy) => rig.drag(dx, dy),
      zoom: (factor) => rig.zoom(factor),
      tap: pick,
      user: onUserCamera,
      captured: () => captureWheel,
      wheel: (event) => wheelZooms(rig.mode, event, captureWheel),
    }));

    let onScreen = true;
    function run() {
      const running = !disposed && !lost && onScreen && !document.hidden;
      if (!running) previous = undefined;
      renderer.setAnimationLoop(running ? frame : null);
    }
    function resize() {
      width = Math.max(host.clientWidth, 1);
      height = Math.max(host.clientHeight, 1);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      // 크기를 바꾸면 캔버스가 지워진다. 멈춰 있어도 한 번 다시 그린다.
      if (drawn && !lost) renderer.render(scene, camera);
    }
    const resizer = new ResizeObserver(resize);
    resizer.observe(host);
    undo.push(() => resizer.disconnect());
    resize();
    const watcher = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1]!.isIntersecting;
      run();
    });
    watcher.observe(host);
    undo.push(() => watcher.disconnect());
    document.addEventListener("visibilitychange", run);
    undo.push(() => document.removeEventListener("visibilitychange", run));
    function losing(reason: ObserverLostReason) {
      if (lost || disposed) return;
      lost = true;
      run();
      onLost(reason);
    }
    const contextLost = () => losing("context-lost");
    canvas.addEventListener("webglcontextlost", contextLost);
    undo.push(() => canvas.removeEventListener("webglcontextlost", contextLost));
    // 배경 작업자가 도중에 실패해도 더 그릴 수 없다. 여는 동안 실패했으면 지금 알린다.
    const brokeEarly = lost;
    lost = false;
    fail = () => losing("worker");
    if (brokeEarly) queueMicrotask(() => losing("worker"));
    run();

    signal?.addEventListener("abort", dispose);

    return {
      road: roadSamples(road),
      courseAt(courseM) {
        const { east, north, up } = roadAt(road, toRoadM(courseM));
        return { eastM: east, northM: north, upM: up };
      },
      setTarget(uid) {
        targetUid = uid;
      },
      setView: (mode) => rig.setView(mode),
      setCaptureWheel(capture) {
        captureWheel = capture;
        canvas.style.touchAction = capture ? "none" : "pan-y";
      },
      resetCamera: () => rig.reset(),
      dispose,
    };
  } catch {
    dispose();
    throw new ObserverSceneError("mount");
  }
};
