import { Vector3 } from "three";

/**
 * 두 마디 역운동학. root 에서 길이 first·second 인 마디가 target 에 닿는 중간 관절과 끝 자리.
 * pole 은 중간 관절이 꺾이는 쪽이다. 닿지 않으면 끝이 target 쪽으로 편 자리가 된다.
 */
export function solveTwoBone(root: Vector3, target: Vector3, first: number, second: number, pole: Vector3) {
  const direction = target.clone().sub(root);
  const distance = Math.min(first + second - 1e-4, Math.max(Math.abs(first - second) + 1e-4, direction.length()));
  direction.normalize();
  const along = (first * first - second * second + distance * distance) / (2 * distance);
  const out = Math.sqrt(Math.max(0, first * first - along * along));
  const side = pole.clone().addScaledVector(direction, -pole.dot(direction)).normalize();
  return {
    mid: root.clone().addScaledVector(direction, along).addScaledVector(side, out),
    end: root.clone().addScaledVector(direction, distance),
  };
}
