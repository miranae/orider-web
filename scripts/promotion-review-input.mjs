import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { buildReviewContext } from "./review-context.mjs";
import { MAX_REVIEW_BATCHES } from "./lib/review-source-batches.mjs";

const [from, head, metadataPath, output, rawLimit] = process.argv.slice(2);
const limit = Number(rawLimit);
// 패치는 그 묶음의 모든 배치에 반복해 실린다. 큰 묶음은 먼저 나눠야 배치 수가 줄어든다.
const MAX_PARTITION_PATCH_BYTES = 350_000;
const git = (...args) => execFileSync("git", ["--literal-pathspecs", ...args], {
  encoding: "utf8", maxBuffer: 24 * 1024 * 1024,
});
const range = `${from}...${head}`;
const paths = git("diff", "--no-renames", "--name-only", "-z", range).split("\0").filter(Boolean);
const patches = new Map(paths.map(path => [path,
  git("diff", "--no-renames", "--full-index", "--no-ext-diff", "--no-textconv", range, "--", path),
]));
const metadata = readFileSync(metadataPath, "utf8");
const inputs = [];
let parts = 0;
function build(files) {
  if (++parts > MAX_REVIEW_BATCHES * 2) throw new Error("Too many promotion review partitions");
  const patch = files.map(file => patches.get(file)).join("");
  const prefix = `${process.env.REVIEW_PROMPT_TEXT}\n\n--- metadata ---\n${metadata}\n--- file patch ---\n${patch}\n--- related source context ---\n`;
  const remaining = limit - Buffer.byteLength(prefix);
  let contexts;
  if (remaining >= 128_000 && (files.length < 2 || Buffer.byteLength(patch) <= MAX_PARTITION_PATCH_BYTES)) {
    try {
      ({ contexts } = buildReviewContext({ repo: process.cwd(), from, head, maxBytes: remaining, batches: true, paths: files }));
    } catch (error) {
      if (!/exceeds.*budget|exceeds the total|requires more than|budget.*split the PR/u.test(error.message)) throw error;
      if (files.length < 2) throw error;
    }
  }
  if (contexts) {
    for (const context of contexts) inputs.push(prefix + context);
    if (inputs.length > MAX_REVIEW_BATCHES) throw new Error("Too many promotion review inputs");
    return;
  }
  if (files.length < 2) throw new Error(`Promotion file and required review context exceed the input limit: ${files[0]}`);
  const midpoint = Math.ceil(files.length / 2);
  build(files.slice(0, midpoint));
  build(files.slice(midpoint));
}

if (!paths.length) throw new Error("Missing promotion patch");
build(paths);
writeFileSync(output, JSON.stringify({ reviewBatches: inputs }), { mode: 0o600 });
console.log(`  promotion_review_batches=${inputs.length}`);
