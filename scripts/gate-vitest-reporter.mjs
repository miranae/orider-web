import { createHash } from "node:crypto";
import { relative } from "node:path";
import { writeFileSync } from "node:fs";

// Vitest's JSON reporter omits unhandled errors and nested suite errors.
export default class GateVitestReporter {
  onTestRunEnd(modules, unhandledErrors, reason) {
    if (unhandledErrors.length || reason === "interrupted") return;

    if (process.env.ORIDER_GATE_VITEST_RETRY === "1") {
      if (modules.length !== 1) return;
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

    if (reason !== "failed") return;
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
    if (assertions.length && timeouts.length) return;
    if (assertions.length) this.write({ assertions });
    if (timeouts.length) this.write(timeouts);
  }

  write(report) {
    writeFileSync(process.env.ORIDER_GATE_VITEST_RESULT, JSON.stringify(report));
  }
}
