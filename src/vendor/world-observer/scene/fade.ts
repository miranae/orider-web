/**
 * 보는 라이더보다 훨씬 앞에 있는 나무·표지·구조물을 점묘(screen-door)로 지운다.
 * 도로와 그 둘레 바닥은 남긴다. 면마다의 fade 속성(1 지울 수 있음)과 도로보다 높은지로 가른다.
 */
import { Vector2, Vector3, type Material } from "three";

/** 대상 거리의 이 비율보다 가까우면 모두 지우고, 위 비율부터는 그대로 둔다. */
const GONE = 0.6;
const FULL = 0.85;
/** 도로에서 이만큼 위까지는 지우지 않는다. */
const FLOOR_M = 0.8;

export function createFade() {
  const uniforms = {
    fadeDistance: { value: 0 },
    fadeAnchor: { value: new Vector3() },
    fadeForward: { value: new Vector2(1, 0) },
    fadeSlope: { value: 0 },
  };
  return {
    patch(material: Material) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float fade;\nvarying float vFade;\nvarying vec3 vFadeWorld;")
          .replace("#include <project_vertex>",
            "#include <project_vertex>\nvFade = fade;\nvFadeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>
uniform float fadeDistance;
uniform vec3 fadeAnchor;
uniform vec2 fadeForward;
uniform float fadeSlope;
varying float vFade;
varying vec3 vFadeWorld;`)
          .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
if (fadeDistance > 0.0 && vFade > 0.5
  && vFadeWorld.y > fadeAnchor.y + ${FLOOR_M.toFixed(2)} + fadeSlope * dot(vFadeWorld.xz - fadeAnchor.xz, fadeForward)) {
  float kept = smoothstep(${GONE} * fadeDistance, ${FULL} * fadeDistance, vViewPosition.z);
  if (kept <= fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))) discard;
}`);
      };
      material.customProgramCacheKey = () => "observer-fade";
    },
    /** distance 는 카메라에서 대상까지. 0 이면 끈다. 자리는 장면 원점 기준이다. */
    update(distance: number, anchor: Vector3, heading: number, pitch: number) {
      uniforms.fadeDistance.value = distance;
      uniforms.fadeAnchor.value.copy(anchor);
      uniforms.fadeForward.value.set(Math.cos(heading), -Math.sin(heading));
      uniforms.fadeSlope.value = Math.tan(pitch);
    },
  };
}
