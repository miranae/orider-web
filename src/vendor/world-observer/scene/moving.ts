/** 시간표대로 구간의 움직이는 면을 옮긴다. 자리·방향·크기는 물체 행렬로, 모양은 꼭짓점을 다시 써서 바꾼다. */
import { Quaternion, Vector3, type BufferAttribute, type Mesh, type MeshLambertMaterial } from "three";
import { keyAt, sample, type Motion, type Track } from "./motion";
import { roadAt, type Road } from "./road";

/** 이보다 먼 부분은 모양을 바꾸지 않는다. 꼭짓점을 다시 쓰는 비용이 크다. */
const SHAPE_NEAR_M = 150;
const UP = new Vector3(0, 1, 0);

type Moving = Pick<Motion, "skin" | "parts" | "tracks">;

export function createMoving(
  motions: Moving[], meshes: { index: number; part?: number; mesh: Mesh }[], road: Road,
  origin: { east: number; north: number; up: number },
) {
  const items = meshes.flatMap(({ index, part: number, mesh }) => {
    const motion = motions[index]!;
    if (!motion.tracks.length) return [];
    const part = number === undefined ? undefined : motion.parts![number]!;
    const position = mesh.geometry.getAttribute("position") as BufferAttribute;
    const shapes = motion.tracks.filter((track) => track.target === "shape");
    if (shapes.length) {
      // 벗어난 꼭짓점 때문에 화면 끝에서 사라지지 않게 감싸는 구를 늘린다.
      mesh.geometry.computeBoundingSphere();
      mesh.geometry.boundingSphere!.radius += shapes.reduce((sum, { values }) => sum + values.reduce((top, v) => Math.max(top, Math.abs(v)), 0) * Math.sqrt(3), 0);
    }
    return [{ motion, part, mesh, shapes, still: shapes.length ? (position.array as Float32Array).slice() : undefined }];
  });
  const turn = new Quaternion();
  const move = new Vector3();
  const size = new Vector3();

  return (alongM: number, clockS = performance.now() / 1000) => {
    const here = roadAt(road, alongM);
    for (const { motion, part, mesh, shapes, still } of items) {
      const clock = clockS + (part?.startS ?? 0);
      turn.identity();
      move.set(0, 0, 0);
      size.set(1, 1, 1);
      let [u, v, r, g, b, a] = [0, 0, 1, 1, 1, 1];
      for (const track of motion.tracks) {
        if (track.target === "shape") continue;
        const key = keyAt(track, clock);
        const [x, y, z, w] = [0, 1, 2, 3].map((i) => i < track.width ? sample(track, key, i) : 0) as [number, number, number, number];
        // 파일 축 (동, 북, 위) 을 화면 축 (x, y, z) = (동, 위, -북) 으로 옮긴다.
        if (track.target === "move") move.x += x, move.y += z, move.z -= y;
        else if (track.target === "scale") size.x *= x, size.y *= z, size.z *= y;
        else if (track.target === "turn") {
          const length = Math.hypot(x, y, z, w);
          if (length > 1e-6) turn.multiply(new Quaternion(x / length, z / length, -y / length, w / length));
        } else if (track.target === "texture") u += x, v += y;
        else r *= x, g *= y, b *= z, a *= w;
      }
      const material = mesh.material as MeshLambertMaterial;
      // 재질은 항목마다 하나라 부분마다 시작 시각이 다르면 마지막 부분의 값이 남는다.
      if (motion.tracks.some((track) => track.target === "color")) {
        const gain = motion.skin?.gain ?? 1;
        material.color.setRGB(r * gain, g * gain, b * gain);
        if (motion.skin?.blend) material.opacity = a;
      }
      if (material.map) material.map.offset.set(u - Math.floor(u), v - Math.floor(v));
      if (!part) continue;
      mesh.quaternion.setFromAxisAngle(UP, part.yaw);
      mesh.position.copy(move).applyQuaternion(mesh.quaternion);
      mesh.position.x += part.pivot[0] - origin.east;
      mesh.position.y += part.pivot[2] - origin.up;
      mesh.position.z += origin.north - part.pivot[1];
      mesh.quaternion.multiply(turn);
      mesh.scale.copy(size);
      if (still && Math.hypot(mesh.position.x + origin.east - here.east, origin.north - mesh.position.z - here.north) < SHAPE_NEAR_M) {
        writeShape(mesh.geometry.getAttribute("position") as BufferAttribute, still, shapes, clock);
      }
    }
  };
}

function writeShape(position: BufferAttribute, still: Float32Array, shapes: Track[], clock: number) {
  const out = position.array as Float32Array;
  out.set(still);
  for (const track of shapes) {
    const key = keyAt(track, clock);
    for (let i = 0; i < out.length && i < track.width; i += 3) {
      out[i] = out[i]! + sample(track, key, i);
      out[i + 1] = out[i + 1]! + sample(track, key, i + 2);
      out[i + 2] = out[i + 2]! - sample(track, key, i + 1);
    }
  }
  position.needsUpdate = true;
}
