import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { buildReviewContext, testFile } from "./review-context.mjs";
import { MAX_REVIEW_BATCHES } from "./lib/review-source-batches.mjs";

const [from, head, metadataPath, output, rawLimit] = process.argv.slice(2);
const limit = Number(rawLimit);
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
// 리뷰 한도 초과는 종료 코드 3 으로 알린다. 게이트는 리뷰를 건너뛴다.
function overLimit(message) {
  console.error(message);
  process.exit(3);
}
function build(files) {
  if (++parts > MAX_REVIEW_BATCHES * 2) overLimit("Too many promotion review partitions");
  // Keep product and policy changes visible throughout. Pack test changes with their
  // subjects and static manual assets once instead of repeating them for every caller.
  const batchPatchBytes = new Map();
  for (const file of files) {
    if (testFile.test(file) || /^(?:manual-src|public\/(?:web-)?manual)\/.*\.(?:html|json|css|png|jpg)$/u.test(file)) {
      batchPatchBytes.set(file, Buffer.byteLength(patches.get(file)));
    }
  }
  const prefix = `${process.env.REVIEW_PROMPT_TEXT}\n\n--- metadata ---\n${metadata}\n--- file patch ---\n`;
  const separator = "\n--- related source context ---\n";
  const patch = chunk => files.filter(file => !batchPatchBytes.has(file) || chunk?.has(file)).map(file => patches.get(file)).join("");
  const remaining = limit - Buffer.byteLength(prefix + patch() + separator);
  let contexts, chunks;
  if (remaining >= 128_000) {
    try {
      ({ contexts, chunks } = buildReviewContext({ repo: process.cwd(), from, head, maxBytes: remaining, batches: true, paths: files, batchPatchBytes }));
    } catch (error) {
      if (!/exceeds.*budget|exceeds the total|requires more than|budget.*split the PR/u.test(error.message)) throw error;
      if (files.length < 2) overLimit(error.message);
    }
  }
  if (contexts) {
    for (const [index, context] of contexts.entries()) {
      const input = prefix + patch(chunks[index]) + separator + context;
      if (Buffer.byteLength(input) > limit) throw new Error("Promotion review input size accounting failed");
      inputs.push(input);
    }
    if (inputs.length > MAX_REVIEW_BATCHES) overLimit("Too many promotion review inputs");
    return;
  }
  if (files.length < 2) overLimit(`Promotion file and required review context exceed the input limit: ${files[0]}`);
  const midpoint = Math.ceil(files.length / 2);
  build(files.slice(0, midpoint));
  build(files.slice(midpoint));
}

if (!paths.length) throw new Error("Missing promotion patch");
build(paths);
writeFileSync(output, JSON.stringify({ reviewBatches: inputs }), { mode: 0o600 });
console.log(`  promotion_review_batches=${inputs.length}`);
