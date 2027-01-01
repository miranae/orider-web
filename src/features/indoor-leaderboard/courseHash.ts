export type CourseHashPoint = { latitude: number; longitude: number; elevationM?: number | null };

const hex = async (data: BufferSource) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(byte => byte.toString(16).padStart(2, "0")).join("");

/**
 * 앱 `IndoorGhostCourse.hash` 와 같은 값. 점마다 위도·경도·고도의 IEEE754 비트를 부호 있는 10진수로
 * 적고(고도가 없으면 "null"), `;` 로 이은 문자열의 SHA-256 이다. 서버 순위 키도 이 값을 쓴다.
 */
export function indoorCourseHash(points: readonly CourseHashPoint[]): Promise<string> {
  const view = new DataView(new ArrayBuffer(8));
  const bits = (value: number) => {
    view.setFloat64(0, value);
    return view.getBigInt64(0).toString();
  };
  const path = points.map(point =>
    `${bits(point.latitude)},${bits(point.longitude)},${point.elevationM == null ? "null" : bits(point.elevationM)}`).join(";");
  return hex(new TextEncoder().encode(path));
}

/** 앱·서버의 `geometrySha256`. 점마다 빅엔디언 double 3개이고, 고도가 없으면 NaN 이다. */
export function courseGeometrySha256(points: readonly CourseHashPoint[]): Promise<string> {
  const view = new DataView(new ArrayBuffer(points.length * 24));
  points.forEach((point, index) => {
    view.setFloat64(index * 24, point.latitude);
    view.setFloat64(index * 24 + 8, point.longitude);
    // JS 의 NaN 은 Kotlin 의 표준 NaN 과 같은 비트로 쓴다.
    if (point.elevationM == null) view.setBigUint64(index * 24 + 16, 0x7ff8000000000000n);
    else view.setFloat64(index * 24 + 16, point.elevationM);
  });
  return hex(view.buffer);
}
