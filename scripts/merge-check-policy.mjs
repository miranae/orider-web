// CodeQL과 DCO는 계속 실행하되 로컬 머지 게이트를 차단하지 않는다.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const passing = new Set(['success', 'neutral', 'skipped']);
// GitHub는 base가 움직이면 mergeable을 비동기로 다시 계산하며 그동안 UNKNOWN을 준다.
const mergeStateRetries = 12;
const pending = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

function actionsRunId(check, repository) {
  if (check.app?.id !== 15368 || check.app?.slug !== 'github-actions') return null;
  const url = check.details_url?.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)(?:\/job\/\d+)?$/);
  return url?.[1] === repository ? url[2] : null;
}

function authenticatedRun(check, workflows, head, repository) {
  const id = actionsRunId(check, repository);
  const run = id && workflows[id];
  const suiteId = check.check_suite?.id;
  if (check.head_sha !== head || !run?.path || run.id !== Number(id)
    || run.head_sha !== head || !suiteId || run.check_suite_id !== suiteId) return null;
  return run;
}

function isNonBlockingCheck(check, workflows, head, repository) {
  if (check.name === 'CodeQL' && check.app?.id === 57789 && check.app?.slug === 'github-advanced-security') return true;
  const run = authenticatedRun(check, workflows, head, repository);
  return Boolean(run && (run.path === 'dynamic/github-code-scanning/codeql'
    || (run.name === 'CodeQL' && /^\.github\/workflows\/codeql\.ya?ml$/.test(run.path))
    || (check.name === 'DCO' && run.name === 'DCO' && run.path === '.github/workflows/dco.yml')));
}

// GitHub's filter=latest is scoped to a check suite. Edited PR events create
// another suite for the same SHA, so retain the latest authenticated workflow run.
function latestWorkflowChecks(checks, workflows, head, repository) {
  const selected = new Map();
  const ungrouped = [];
  for (const check of checks) {
    const run = authenticatedRun(check, workflows, head, repository);
    if (!run || !check.name) {
      ungrouped.push(check);
      continue;
    }
    const key = JSON.stringify([check.app.id, run.path, check.name]);
    const previous = selected.get(key);
    if (!previous || run.id > previous.run.id) selected.set(key, { run, checks: [check] });
    else if (run.id === previous.run.id) previous.checks.push(check);
  }
  return [...ungrouped, ...[...selected.values()].flatMap(item => item.checks)];
}

export function evaluateChecks({ checks, statuses, workflows, head, repository }) {
  if (!head || !repository || !Array.isArray(checks) || !Array.isArray(statuses) || !workflows) {
    return { state: 'blocked', reasons: ['검사 메타데이터 누락'], ignored: [] };
  }
  const ignored = [], failures = [], waiting = [];
  for (const check of latestWorkflowChecks(checks, workflows, head, repository)) {
    if (check.head_sha !== head || !check.name || !check.app?.id || !check.app?.slug) {
      failures.push('검사 head 또는 app 메타데이터 불명');
    } else if (isNonBlockingCheck(check, workflows, head, repository)) {
      ignored.push(check.name);
    } else if (check.status === 'completed' && passing.has(check.conclusion)) {
      // 일반 검사는 성공·중립·명시적 생략만 허용한다.
    } else if (pending.has(check.status)) {
      waiting.push(check.name);
    } else {
      failures.push(`${check.name}: ${check.conclusion ?? check.status ?? 'unknown'}`);
    }
  }
  // REST statuses는 최신순이다. 같은 context의 예전 실패로 최신 성공을 막지 않는다.
  const contexts = new Set();
  for (const status of statuses) {
    if (!status.context) { failures.push('status context 누락'); continue; }
    if (contexts.has(status.context)) continue;
    contexts.add(status.context);
    if (status.state === 'pending') waiting.push(status.context);
    else if (status.state !== 'success') failures.push(`${status.context}: ${status.state ?? 'unknown'}`);
  }
  return { state: failures.length ? 'blocked' : waiting.length ? 'pending' : 'pass',
    reasons: failures.length ? failures : waiting, ignored };
}

export function validateMergeState(meta, head, ignoredCount = 0, integrated = false) {
  if (meta.headRefOid !== head) return 'PR head 변경';
  if (meta.state !== 'OPEN' || meta.isDraft !== false) return 'PR이 OPEN·ready 상태가 아님';
  if (meta.mergeable !== 'MERGEABLE') return `mergeable=${meta.mergeable ?? 'unknown'}`;
  if (!['CLEAN', 'UNSTABLE'].includes(meta.mergeStateStatus) && !(integrated && meta.mergeStateStatus === 'BEHIND')) return `mergeStateStatus=${meta.mergeStateStatus ?? 'unknown'}`;
  if (meta.mergeStateStatus === 'UNSTABLE' && ignoredCount === 0) return '비차단 검사(CodeQL·DCO)로 설명되지 않는 UNSTABLE';
  return null;
}

function gh(...args) {
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
}

function latestCiRun(query, api, head, branch) {
  const { workflow_runs: runs } = query(`${api}/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=100`);
  return runs.filter(r => r.path === '.github/workflows/ci.yml' && r.event === 'pull_request'
    && r.head_sha === head && r.head_branch === branch && r.repository?.id && r.head_repository?.id === r.repository.id)
    .sort((a, b) => b.id - a.id)[0];
}

function ciJob(query, api, run, head) {
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return null;
  const { jobs } = query(`${api}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
  const [job] = jobs;
  return jobs.length === 1 && job.name === 'check' && job.head_sha === head && job.run_id === run.id
    && job.run_attempt === run.run_attempt && job.status === 'completed' ? job : null;
}

function ciPrerequisites(pr, base, head) {
  return [`Verify snapshot ${pr} ${base} ${head}`, 'Run npm ci', 'Run npm run lint:budget',
    'Run npm run quality:budget', 'Run npm run check:i18n', 'Run npm run check:deploy-config'];
}

// 원격 npm test 단독 실패만 봇에 넘긴다. 이 기록으로 통과하거나 머지할 수 없다.
function reportTestFailure(pr, meta, inputs, query, env, pinned, proof) {
  const { ORIDER_PROMOTION_CI_EVENT: file, ORIDER_PROMOTION_MAIN: main, ORIDER_PROMOTION_BRANCH: branch } = env;
  const { head, repository, checks, workflows } = inputs;
  if (env.ORIDER_PROMOTION_SUPERVISED !== '1' || !file || !isAbsolute(file)
    || repository !== 'miranae/orider-web' || !/^[1-9]\d*$/.test(pr) || !Number.isSafeInteger(Number(pr))
    || !/^[0-9a-f]{40}$/.test(main) || !/^promote\/snapshot-\d{8}t\d{6}z-[0-9a-f]{8}$/.test(branch)
    || meta.baseRefName !== 'main' || meta.headRefName !== branch || meta.isCrossRepository !== false
    // 필수 check 실패도 BLOCKED로 표시된다. 증거 수집에만 허용하고 머지 판정은 유지한다.
    || meta.mergeable !== 'MERGEABLE' || !['CLEAN', 'UNSTABLE', 'BLOCKED'].includes(meta.mergeStateStatus)) return;
  const current = latestWorkflowChecks(checks, workflows, head, repository);
  const failed = current.filter(c => c.name === 'check' && c.status === 'completed' && c.conclusion === 'failure');
  if (failed.length !== 1 || evaluateChecks({ ...inputs, checks: current.filter(c => c !== failed[0]) }).state !== 'pass') return;
  const check = failed[0];
  const run = authenticatedRun(check, workflows, head, repository);
  if (run?.path !== '.github/workflows/ci.yml' || run.event !== 'pull_request' || run.head_branch !== branch
    || run.repository?.full_name !== repository || run.head_repository?.id !== run.repository.id
    || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return;
  if (proof && (proof.id !== run.id || proof.run_attempt !== run.run_attempt
    || proof.check_suite_id !== run.check_suite_id || proof.repository.id !== run.repository.id)) return;
  const key = `${run.id}/${run.run_attempt}/${check.id}`;
  if (pinned && pinned !== key) return;
  if (pending.has(run.status)) return key;
  if (run.status !== 'completed' || run.conclusion !== 'failure') return;
  const api = `repos/${repository}/actions`;
  const get = endpoint => query('api', endpoint);
  let job;
  try {
    const latest = latestCiRun(get, api, head, branch);
    if (latest?.id !== run.id || latest.run_attempt !== run.run_attempt || latest.check_suite_id !== run.check_suite_id
      || latest.repository.id !== run.repository.id) return;
    if (pending.has(latest.status)) return key;
    if (latest.status !== 'completed' || latest.conclusion !== 'failure') return;
    job = ciJob(get, api, run, head);
    if (get(`repos/${repository}/git/ref/heads/main`).object.sha !== main) return;
  } catch {
    return key;
  }
  if (job?.conclusion !== 'failure' || job.id !== check.id || !Number.isSafeInteger(job.id)
    || check.details_url !== `https://github.com/${repository}/actions/runs/${run.id}/job/${job.id}`) return;
  const test = job.steps.findIndex(s => s.name === 'Run npm test');
  if (test < 0 || job.steps[test].conclusion !== 'failure'
    || !job.steps.every((s, i) => s.status === 'completed' && (i === test
      || (s.name !== 'Run npm test' && ['success', 'skipped'].includes(s.conclusion))))
    || !ciPrerequisites(pr, main, head).every(name => job.steps.slice(0, test).some(s => s.name === name && s.conclusion === 'success'))) return;
  writeFileSync(file, JSON.stringify({ pr: Number(pr), main, head, branch, run: run.id, attempt: run.run_attempt }), { flag: 'wx', mode: 0o600 });
}

function readChecks(query, repository, head) {
  const checks = query('api', '--paginate', '--slurp', `repos/${repository}/commits/${head}/check-runs?filter=latest&per_page=100`).flatMap(page => page.check_runs);
  const statuses = query('api', '--paginate', '--slurp', `repos/${repository}/commits/${head}/statuses?per_page=100`).flat();
  const workflows = {};
  for (const check of checks) {
    const id = actionsRunId(check, repository);
    if (!id || workflows[id]) continue;
    workflows[id] = query('api', `repos/${repository}/actions/runs/${id}`);
  }
  return { checks, statuses, workflows, head, repository };
}

function readPull(query, pr, head, report) {
  const fields = 'state,isDraft,headRefOid,mergeable,mergeStateStatus';
  const meta = query('pr', 'view', pr, '--json', report ? fields + ',baseRefName,headRefName,isCrossRepository' : fields);
  if (meta.headRefOid !== head || meta.state !== 'OPEN' || meta.isDraft !== false) throw new Error('PR 상태 또는 검증한 head 변경');
  return meta;
}

// ci-proof 결과는 셸에서 분기하므로 추가 출력이나 대기 없이 같은 실패의 근거만 수집한다.
function reportProofFailure(pr, head, base, branch, proof, env) {
  if (env.ORIDER_PROMOTION_SUPERVISED !== '1' || !env.ORIDER_PROMOTION_CI_EVENT
    || base !== env.ORIDER_PROMOTION_MAIN || branch !== env.ORIDER_PROMOTION_BRANCH) return;
  const deadline = Date.now() + 30000;
  const query = (...args) => {
    const timeout = deadline - Date.now();
    if (timeout <= 0) throw new Error('승격 CI 실패 근거 조회 시간 초과');
    return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024 }));
  };
  const repository = query('repo', 'view', '--json', 'nameWithOwner').nameWithOwner;
  const inputs = readChecks(query, repository, head);
  reportTestFailure(pr, readPull(query, pr, head, true), inputs, query, env, null, proof);
}

// pull_request의 base 정보는 나중에 바뀔 수 있다. 실행 시 고정한 checkout 단계와 같은 시도의 검사까지 대조한다.
export async function fullCiProof(pr, head, base, branch, {
  query = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8', timeout: 15000 })),
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const api = 'repos/{owner}/{repo}/actions';
  const deadline = Date.now() + 300000;
  try {
    for (let attempt = 0; attempt <= 30; attempt++) {
      const run = latestCiRun(query, api, head, branch);
      if (!run) return 'local';
      if (pending.has(run.status)) {
        if (attempt === 30 || Date.now() + 10000 >= deadline) return 'local';
        await pause(10000);
        continue;
      }
      if (run.status !== 'completed') return 'local';
      if (run.conclusion !== 'success') {
        if (run.conclusion === 'failure') {
          try { reportProofFailure(pr, head, base, branch, run, process.env); }
          catch { console.error('승격 CI 실패 증거 확인 또는 기록 실패'); }
        }
        return 'failure';
      }
      const job = ciJob(query, api, run, head);
      if (job?.conclusion !== 'success') return 'local';
      const required = [...ciPrerequisites(pr, base, head), 'Run npm test', 'Build (placeholder env — 시크릿 없음, 포크 안전)'];
      return required.every(name => job.steps.some(step => step.name === name && step.status === 'completed'
        && step.conclusion === 'success')) ? 'success' : 'local';
    }
  } catch {
    // API 장애나 불완전한 증거는 로컬 검사를 생략할 이유가 되지 않는다.
    return 'local';
  }
}

export async function runGate(pr, head, wait, { query = gh, env = process.env, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const repository = query('repo', 'view', '--json', 'nameWithOwner').nameWithOwner;
  let unknownReads = 0, evidenceRetries = 0, pinned;
  for (;;) {
    const inputs = readChecks(query, repository, head);
    const result = evaluateChecks(inputs);
    const report = wait && result.state === 'blocked' && env.ORIDER_PROMOTION_SUPERVISED === '1' && env.ORIDER_PROMOTION_CI_EVENT;
    const meta = readPull(query, pr, head, report);
    console.log(`GitHub 검사: ${result.state}; 비차단 검사(CodeQL·DCO) ${result.ignored.length}개${result.reasons.length ? `; ${result.reasons.join(', ')}` : ''}`);
    if ((result.state === 'pass' || report) && meta.mergeable !== 'CONFLICTING'
      && [meta.mergeable, meta.mergeStateStatus].includes('UNKNOWN')
      && unknownReads < mergeStateRetries) {
      unknownReads += 1;
      console.log(`GitHub 병합 상태 계산 중 — 다시 조회 ${unknownReads}/${mergeStateRetries}`);
      await pause(10000);
      continue;
    }
    if (report) {
      let retry;
      try { retry = reportTestFailure(pr, meta, inputs, query, env, pinned); }
      catch { console.error('승격 CI 실패 증거 확인 또는 기록 실패'); }
      if (retry && evidenceRetries < 2) {
        pinned = retry;
        evidenceRetries++;
        console.log(`승격 CI 실패 증거 다시 조회 ${evidenceRetries}/2`);
        await pause(5000);
        continue;
      }
    }
    if (pinned || result.state === 'blocked' || (result.state === 'pending' && !wait)) throw new Error('비차단 검사(CodeQL·DCO)를 제외한 GitHub 검사 미통과');
    if (result.state === 'pending') {
      await pause(10000);
      continue;
    }
    const invalid = validateMergeState(meta, head, result.ignored.length, Boolean(process.env.ORIDER_GATE_TREE_SHA));
    if (invalid) throw new Error(invalid);
    return;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [pr, head, mode, base, branch] = process.argv.slice(2);
  if (!/^\d+$/.test(pr ?? '') || !/^[a-f0-9]{40}$/.test(head ?? '') || !['wait', 'no-wait', 'ci-proof'].includes(mode)) {
    console.error('Usage: node scripts/merge-check-policy.mjs PR HEAD wait|no-wait');
    process.exitCode = 1;
  } else if (mode === 'ci-proof') {
    console.log(await fullCiProof(pr, head, base, branch));
  } else {
    try { await runGate(pr, head, mode === 'wait'); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}
