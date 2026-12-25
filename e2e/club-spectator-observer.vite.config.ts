// 옵저버 픽스처 전용 개발 서버. 저장소 밖의 팩 폴더(OBSERVER_PACKS_DIR)를 읽을 수 있게만 연다.
//   OBSERVER_PACKS_DIR=/abs/packs npx vite --config e2e/club-spectator-observer.vite.config.ts --port 18491
//   /e2e/fixtures/club-spectator.html?observer=3d&packs=/abs/packs
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import base from "../vite.config";

const root = fileURLToPath(new URL("..", import.meta.url));
export default defineConfig(env => {
  const config = mergeConfig(typeof base === "function" ? base(env) : base, {root});
  const packs = process.env.OBSERVER_PACKS_DIR;
  config.server.fs.allow = [path.resolve(root), realpathSync(path.resolve(root, "node_modules")), ...(packs ? [path.resolve(packs)] : [])];
  return config;
});
