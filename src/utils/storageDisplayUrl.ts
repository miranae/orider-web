import { isEmulatorRuntime } from "../services/runtimeConfig";

const PUBLIC_STORAGE_ORIGIN = "https://firebasestorage.googleapis.com";

/**
 * 에뮬레이터에서도 저장 URL 은 운영 호스트다(firestore.rules). 이미지를 불러올 때만 Storage 에뮬레이터로 바꾼다.
 * 저장 값·정본 검사에는 원래 URL 을 쓴다.
 */
export function storageDisplayUrl(url: string): string {
  if (!isEmulatorRuntime() || !url.startsWith(`${PUBLIC_STORAGE_ORIGIN}/`)) return url;
  return `http://localhost:${import.meta.env.VITE_STORAGE_EMULATOR_PORT || "9199"}${url.slice(PUBLIC_STORAGE_ORIGIN.length)}`;
}
