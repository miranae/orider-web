import { createHash } from "node:crypto";
import { relative } from "node:path";
import { writeFileSync } from "node:fs";

const START_FAILURE = /^\[vitest-pool\]: Failed to start (?:forks|threads) worker for test files (.+)\.$/u;
const START_TIMEOUT = "[vitest-pool-runner]: Timeout waiting for worker to respond";

// 처리되지 않은 오류가 모두 워커 시작 시간 초과이고, 실행되지 않은 파일이 오류에 적힌 파일과
// 정확히 같을 때만 그 파일들을 돌려준다. 하나라도 특정하지 못하면 null.
function unstartedFiles(specifications, modules, unhandledErrors) {
  const listed = new Set();
  for (const error of unhandledErrors) {
    const files = START_FAILURE.exec(error?.message ?? "")?.[1];
    if (!files || error.cause?.message !== START_TIMEOUT) return null;
    for (const file of files.split(", ")) listed.add(file);
  }
  const ran = new Set(modules.filter(module => !["pending", "queued"].includes(module.state()))
    .map(module => JSON.stringify([module.project.name, module.moduleId])));
  const unstarted = specifications.filter(spec => !ran.has(JSON.stringify([spec.project.name, spec.moduleId])));
  const found = new Set(unstarted.map(spec => spec.moduleId));
  if (found.size !== listed.size || [...listed].some(file => !found.has(file))) return null;
  return unstarted.map(spec => ({ file: spec.moduleId, project: spec.project.name, tests: [], unstarted: true }));
}

// Vitest's JSON reporter omits unhandled errors and nested suite errors.
export default class GateVitestReporter {
  specifications = [];

  onTestRunStart(specifications) {
    this.specifications = specifications;
  }

  onTestRunEnd(modules, unhandledErrors, reason) {
    if (reason === "interrupted") return;

    if (process.env.ORIDER_GATE_VITEST_RETRY === "1") {
      if (unhandledErrors.length || modules.length !== 1) return;
      const [module] = modules;
      this.write({
        file: module.moduleId,
        project: module.project.name,
        tests: Object.fromEntries([...module.children.allTests()].map(test => [
          test.id, { name: test.fullName, state: test.result().state, duration: test.diagnostic()?.duration ?? null },
        ])),
      });
      return;
    }

    // 시작 실패만 있으면 Vitest 는 reason 을 "passed" 로 준다.
    if (reason !== "failed" && !unhandledErrors.length) return;
    const unstarted = unhandledErrors.length ? unstartedFiles(this.specifications, modules, unhandledErrors) : [];
    if (!unstarted) return;
    const timeouts = [], assertions = [];
    for (const module of modules) {
      if (module.errors().length || [...module.children.allSuites()].some(suite => suite.errors().length)) return;
      const failures = [...module.children.allTests("failed")];
      if (!failures.length && module.state() === "failed") return;
      if (!failures.length) continue;

      const tests = [];
      for (const test of failures) {
        const { errors } = test.result();
        if (errors.length && errors.every(error => error.name === "AssertionError" && !error.cause && !/timed out|timeout/iu.test(error.message))) {
          const file = relative(process.cwd(), module.moduleId);
          if (!/^[\w.-]+(?:\/[\w.-]+)*$/u.test(file) || file.startsWith("../") || !test.fullName) return;
          const id = createHash("sha256").update(JSON.stringify([module.project.name, test.fullName, test.id])).digest("hex");
          assertions.push(file + ":" + id.slice(0, 16));
          continue;
        }
        if (!errors.length || !errors.every(error => /^Test timed out in \d+ms\.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout"\.$/u.test(error.message))) return;
        tests.push({ id: test.id, name: test.fullName, duration: test.diagnostic()?.duration ?? null });
      }
      if (tests.length) timeouts.push({ file: module.moduleId, project: module.project.name, tests });
    }
    if (assertions.length && (timeouts.length || unstarted.length)) return;
    if (assertions.length) this.write({ assertions });
    const retries = [...timeouts, ...unstarted];
    if (retries.length) this.write(retries);
  }

  write(report) {
    writeFileSync(process.env.ORIDER_GATE_VITEST_RESULT, JSON.stringify(report));
  }
}
