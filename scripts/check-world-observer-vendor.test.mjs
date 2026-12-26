// src/vendor/world-observer 는 내보낸 사본이다. SOURCE.json 의 해시와 다르면(손으로 고치면) 실패한다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../src/vendor/world-observer", import.meta.url));

test("옵저버 사본이 SOURCE.json 과 같다", () => {
  const { files } = JSON.parse(readFileSync(join(root, "SOURCE.json"), "utf8"));
  const present = readdirSync(root, { recursive: true }).map(name => String(name).split(sep).join("/"))
    .filter(name => name !== "SOURCE.json" && statSync(join(root, name)).isFile()).sort();
  assert.deepEqual(present, Object.keys(files).sort());
  for (const [name, hash] of Object.entries(files)) {
    assert.equal(createHash("sha256").update(readFileSync(join(root, name))).digest("hex"), hash, name);
  }
});
