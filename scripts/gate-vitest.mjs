import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const [commentFile, script, ...filters] = process.argv.slice(2);
const assertionFile = process.env.ORIDER_VITEST_ASSERTIONS;
delete process.env.ORIDER_VITEST_ASSERTIONS;
const maxWorkers = Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2)));
const reporter = fileURLToPath(new URL("./gate-vitest-reporter.mjs", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "orider-gate-vitest-"));
const resultFile = join(directory, "result.json");

function run(command, args, retry = false) {
  rmSync(resultFile, { force: true });
  const result = spawnSync("npm", ["run", command, "--", ...args,
    "--testTimeout=15000", "--reporter=default", `--reporter=${reporter}`,
  ], {
    stdio: "inherit",
    env: {
      ...process.env,
      VITEST_MAX_WORKERS: String(retry ? 1 : maxWorkers),
      ORIDER_GATE_VITEST_RESULT: resultFile,
      ORIDER_GATE_VITEST_RETRY: retry ? "1" : "0",
    },
  });
  if (result.error) console.error(result.error);
  const report = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, "utf8")) : null;
  return { status: result.status, report };
}

const ms = duration => Number.isFinite(duration) ? `${Math.round(duration)} ms` : "측정값 없음";

function record(entry) {
  const line = entry.replace(/[\r\n]/gu, " ");
  console.log(line);
  appendFileSync(commentFile, `${line.replaceAll("`", "ʼ")}\n`);
}

function runGate() {
  const initial = run(script, filters);
  if (initial.status === 0) return 0;
  if (initial.status !== 1) return initial.status ?? 1;
  if (initial.report?.assertions?.length && script === "test:vitest" && !filters.length && assertionFile) {
    writeFileSync(assertionFile, JSON.stringify(initial.report));
  }
  if (!Array.isArray(initial.report) || !initial.report.length) return 1;

  writeFileSync(commentFile, "### Vitest 시간 초과 재시도\n\n```text\n");
  let passed = true;
  for (const { file, project, tests, unstarted } of initial.report) {
    // Drop --changed/--passWithNoTests and run one failed file in its original project.
    const projectFilter = project ? [`--project=${project}`] : [];
    const start = performance.now();
    const result = run("test:vitest", [...projectFilter, file], true);
    const fileDuration = performance.now() - start;
    const sameModule = result.report?.file === file && result.report.project === project;
    if (result.status !== 0 || !sameModule) passed = false;
    if (unstarted) {
      const filePassed = result.status === 0 && sameModule
        && Object.values(result.report.tests).every(test => test.state === "passed" || test.state === "skipped");
      if (!filePassed) passed = false;
      record(`Vitest timeout retry [${project}] ${relative(process.cwd(), file)} — 워커 시작 시간 초과 — 재실행 ${ms(fileDuration)}${filePassed ? "" : " (통과 확인 실패)"}`);
    }
    for (const test of tests) {
      const candidate = sameModule ? result.report.tests[test.id] : undefined;
      const rerun = candidate?.name === test.name ? candidate : undefined;
      const testPassed = rerun?.state === "passed";
      if (!testPassed) passed = false;
      const retryTime = Number.isFinite(rerun?.duration) ? ms(rerun.duration) : `파일 실행 ${ms(fileDuration)}`;
      const entry = `Vitest timeout retry [${project}] ${relative(process.cwd(), file)} — ${test.name} — 초기 ${ms(test.duration)}, 재실행 ${retryTime}${testPassed ? "" : " (통과 확인 실패)"}`;
      record(entry);
    }
  }
  const outcome = `Vitest timeout retry 결과: ${passed ? "통과" : "실패"}`;
  console.log(outcome);
  appendFileSync(commentFile, `\n${outcome}\n\`\`\`\n`);
  return passed ? 0 : 1;
}

try {
  process.exitCode = runGate();
} finally {
  rmSync(directory, { recursive: true, force: true });
}
