import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRuntimeConfigForTests } from "../services/runtimeConfig";
import { storageDisplayUrl } from "./storageDisplayUrl";

const path = "/v0/b/demo.appspot.com/o/map_thumbnails%2Fu%2Fa.webp?alt=media&token=t#frame";
const stored = `https://firebasestorage.googleapis.com${path}`;

afterEach(() => {
  vi.unstubAllEnvs();
  resetRuntimeConfigForTests();
});

describe("storageDisplayUrl", () => {
  it("에뮬레이터에서는 origin 만 바꾸고 경로·쿼리·fragment 를 유지한다", () => {
    vi.stubEnv("VITE_STORAGE_EMULATOR_PORT", "9299");
    resetRuntimeConfigForTests({ useEmulators: true });
    expect(storageDisplayUrl(stored)).toBe(`http://localhost:9299${path}`);
    expect(storageDisplayUrl("https://maps.example.test/a.png")).toBe("https://maps.example.test/a.png");
  });

  it("운영에서는 그대로 둔다", () => {
    resetRuntimeConfigForTests({ useEmulators: false });
    expect(storageDisplayUrl(stored)).toBe(stored);
  });
});
