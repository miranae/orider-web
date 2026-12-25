/** 3D 장면이 내는 고정 코드. 호스트는 이 코드만 기록한다(파일 내용·주소는 담지 않는다). */
export type ObserverSceneErrorCode = "length-mismatch" | "no-webgl" | "no-decompression" | "bad-file" | "wrong-rig" | "aborted" | "mount";

/** 장면을 연 뒤 더 그릴 수 없게 된 이유 */
export type ObserverLostReason = "context-lost" | "worker" | "frame";

export class ObserverSceneError extends Error {
  constructor(readonly code: ObserverSceneErrorCode) {
    super(`observer-scene/${code}`);
    this.name = "ObserverSceneError";
  }
}
