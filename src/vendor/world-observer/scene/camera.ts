/** 대상을 따라가는 카메라. 자리는 원점이 바뀌어도 튀지 않게 절대 좌표(동, 고도, -북)로 계산한다. */
import { Vector3 } from "three";
import { turnBetween } from "./road";
import type { ObserverViewMode } from "../types";

const GLIDE_S = 0.7;
const CUT_M = 300;
const DRONE = { distance: 14, elevation: 0.46, side: 0.55, min: 4, max: 60 };
/** 가림을 피해 올리는 높이의 상한. */
const MAX_RAISE_M = 18;
/** 1인칭 눈은 핸들·손·앞바퀴가 보이게 실제 머리보다 높이 두고 숙여 본다. */
const EYE = { forward: -0.3, up: 1.75, down: 0.42 };

export interface Anchor {
  /** 대상의 바닥 자리(절대 좌표) */
  position: Vector3;
  heading: number;
  pitch: number;
}
/** 절대 좌표 (x, z) 의 높이. road 는 도로면, blocker 는 지형·건물의 윗면, ceiling 은 머리 위 구조물의 아랫면이다. */
export interface Ground {
  road: (x: number, z: number) => number;
  blocker: (x: number, z: number) => number;
  ceiling: (x: number, z: number) => number;
}

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const forwardOf = (heading: number) => new Vector3(Math.cos(heading), 0, -Math.sin(heading));
const UP = new Vector3(0, 1, 0);

export function createCameraRig(reducedMotion: () => boolean) {
  let mode: ObserverViewMode = "drone";
  let yaw = 0;
  let pitch = 0;
  let distance = DRONE.distance;
  let heading: number | undefined;
  /** 가림과 머리 위 구조물 때문에 옮긴 높이 */
  let raise = 0;
  const position = new Vector3();
  const look = new Vector3();
  let glide: { position: Vector3; look: Vector3; time: number } | undefined;
  let placed = false;

  function startGlide() {
    if (placed && !reducedMotion()) glide = { position: position.clone(), look: look.clone(), time: 0 };
    else glide = undefined;
  }
  function resetUser() {
    yaw = 0;
    pitch = 0;
    distance = DRONE.distance;
  }

  function desired(anchor: Anchor, h: number) {
    const base = anchor.position;
    const forward = forwardOf(h);
    if (mode === "firstPerson") {
      const eye = base.clone().addScaledVector(forward, EYE.forward).addScaledVector(UP, EYE.up);
      const elevation = anchor.pitch - EYE.down - pitch;
      const ahead = forwardOf(h + yaw).multiplyScalar(Math.cos(elevation)).addScaledVector(UP, Math.sin(elevation));
      return { position: eye, look: eye.clone().addScaledVector(ahead, 20) };
    }
    if (mode === "chase") {
      const pivot = base.clone().addScaledVector(UP, 1);
      const from = forward.clone().multiplyScalar(-5).addScaledVector(UP, 1.2 + pitch * 5).applyAxisAngle(UP, yaw);
      const to = forward.clone().multiplyScalar(8).addScaledVector(UP, -0.2).applyAxisAngle(UP, yaw);
      return { position: pivot.clone().add(from), look: pivot.add(to) };
    }
    const center = base.clone().addScaledVector(UP, 1.1);
    const elevation = Math.min(1.35, Math.max(0.08, DRONE.elevation + pitch));
    const offset = forwardOf(h + Math.PI + DRONE.side + yaw).multiplyScalar(Math.cos(elevation)).addScaledVector(UP, Math.sin(elevation));
    return { position: center.clone().addScaledVector(offset, distance), look: center };
  }

  /** 지형·건물이 가리면 올리고, 머리 위에 구조물이 있으면 그 아래로 내린 높이 차이. */
  function heightShift(from: Vector3, to: Vector3, ground: Ground) {
    let height = Math.max(to.y, ground.road(to.x, to.z) + 1, ground.blocker(to.x, to.z) + 1);
    let limit = ground.ceiling(to.x, to.z);
    for (let t = 0.3; t < 0.99; t += 0.1) {
      const x = from.x + (to.x - from.x) * t;
      const z = from.z + (to.z - from.z) * t;
      height = Math.max(height, from.y + (ground.blocker(x, z) + 0.4 - from.y) / t);
      limit = Math.min(limit, ground.ceiling(x, z));
    }
    return Math.min(height, to.y + MAX_RAISE_M, limit - 0.6) - to.y;
  }

  return {
    position,
    look,
    get mode() { return mode; },
    setView(next: ObserverViewMode) {
      if (next === mode) return;
      startGlide();
      mode = next;
      yaw = 0;
      pitch = 0;
      raise = 0;
    },
    reset() {
      startGlide();
      resetUser();
    },
    retarget() { startGlide(); },
    drag(dx: number, dy: number) {
      yaw -= dx * 0.006;
      pitch = Math.min(0.9, Math.max(-0.45, pitch + dy * 0.004));
    },
    zoom(factor: number) {
      distance = Math.min(DRONE.max, Math.max(DRONE.min, distance * factor));
    },
    update(dt: number, anchor: Anchor, ground: Ground) {
      // 1인칭은 도로를 바로 따라가고, 밖에서 볼 때는 천천히 돈다.
      if (heading === undefined || reducedMotion()) heading = anchor.heading;
      else heading += turnBetween(heading, anchor.heading) * damp(mode === "firstPerson" ? 8 : 2.5, dt);
      let next = desired(anchor, heading);
      if (placed && look.distanceTo(next.look) > CUT_M) {
        glide = undefined;
        heading = anchor.heading;
        raise = 0;
        next = desired(anchor, heading);
      }
      if (mode !== "firstPerson") {
        const wanted = heightShift(next.look, next.position, ground);
        raise += (wanted - raise) * (placed ? damp(wanted > raise ? 4 : 2, dt) : 1);
        // 옮기는 중에도 땅속으로는 들어가지 않는다.
        next.position.y = Math.max(next.position.y + raise, ground.road(next.position.x, next.position.z) + 0.8);
      }
      if (glide) {
        glide.time += dt;
        const t = Math.min(1, glide.time / GLIDE_S);
        const eased = t * t * (3 - 2 * t);
        position.lerpVectors(glide.position, next.position, eased);
        look.lerpVectors(glide.look, next.look, eased);
        if (t >= 1) glide = undefined;
      } else {
        position.copy(next.position);
        look.copy(next.look);
      }
      placed = true;
    },
  };
}
