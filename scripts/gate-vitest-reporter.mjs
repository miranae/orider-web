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
    const timeouts = [];
    for (const module of modules) {
      if (module.errors().length || [...module.children.allSuites()].some(suite => suite.errors().length)) return;
      const failures = [...module.children.allTests("failed")];
      if (!failures.length && module.state() === "failed") return;
      if (!failures.length) continue;

      const tests = [];
      for (const test of failures) {
        const { errors } = test.result();
        if (!errors.length || !errors.every(error => /^Test timed out in \d+ms\.\nIf this is a long-running test, pass a timeout value as the last argument or configure it globally with "testTimeout"\.$/u.test(error.message))) return;
        tests.push({ id: test.id, name: test.fullName, duration: test.diagnostic()?.duration ?? null });
      }
      timeouts.push({ file: module.moduleId, project: module.project.name, tests });
    }
    if (timeouts.length) this.write(timeouts);
  }

  write(report) {
    writeFileSync(process.env.ORIDER_GATE_VITEST_RESULT, JSON.stringify(report));
  }
}
