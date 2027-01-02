// CodeQL과 DCO는 계속 실행하되 로컬 머지 게이트를 차단하지 않는다.
import { execFileSync } from 'node:child_process';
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

const actionsApi = 'repos/{owner}/{repo}/actions';
const readActions = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8', timeout: 15000 }));
const passed = (job, name) => job.steps.some(step => step.name === name && step.status === 'completed' && step.conclusion === 'success');

// 응답 본문과 토큰이 섞일 수 있는 오류 메시지는 남기지 않고 실패 종류만 적는다.
function reportLookupFailure(label, id, attempt, error) {
  const kind = error?.code === 'ETIMEDOUT' ? '시간 초과'
    : Number.isInteger(error?.status) ? `종료 코드 ${error.status}`
      : error instanceof SyntaxError || error instanceof TypeError ? '파싱 오류' : '알 수 없는 오류';
  console.error(`${label} 조회 실패: run=${id ?? 'unknown'} attempt=${attempt ?? 'unknown'} ${kind}`);
}

// 같은 실행의 직전 시도에서 실제로 완료한 테스트만 인정한다. 재사용한 단계는 다시 전파하지 않는다.
export function previousSuite(id, attempt, pr, base, head, key, query = readActions) {
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(attempt) || attempt < 2 || !/^[a-f0-9]{64}$/.test(key)) return false;
  try {
    const { jobs } = query(`${actionsApi}/runs/${id}/attempts/${attempt - 1}/jobs?per_page=100`);
    const [job] = jobs;
    return jobs.length === 1 && job.name === 'check' && job.run_id === id && job.run_attempt === attempt - 1
      && job.head_sha === head && job.status === 'completed' && ['failure', 'cancelled', 'timed_out'].includes(job.conclusion)
      && passed(job, `Verify snapshot ${pr} ${base} ${head}`) && passed(job, 'Run npm ci')
      && passed(job, `Check test inputs ${key}`) && passed(job, 'Run npm test');
  } catch (error) {
    reportLookupFailure('직전 시도 시험 증거', id, attempt - 1, error);
    return false;
  }
}

// pull_request의 base 정보는 나중에 바뀔 수 있다. 실행 시 고정한 checkout 단계와 같은 시도의 검사까지 대조한다.
export async function fullCiProof(pr, head, base, branch, {
  query = readActions,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const deadline = Date.now() + 300000;
  let latest;
  try {
    for (let attempt = 0; attempt <= 30; attempt++) {
      const { workflow_runs: runs } = query(`${actionsApi}/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=100`);
      const [run] = runs.filter(r => r.path === '.github/workflows/ci.yml' && r.event === 'pull_request'
        && r.head_sha === head && r.head_branch === branch && r.repository?.id && r.head_repository?.id === r.repository.id)
        .sort((a, b) => b.id - a.id);
      if (!run) return 'local';
      latest = run;
      if (pending.has(run.status)) {
        if (attempt === 30 || Date.now() + 10000 >= deadline) return 'local';
        await pause(10000);
        continue;
      }
      if (run.status !== 'completed') return 'local';
      if (run.conclusion !== 'success') return 'failure';
      if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) return 'local';
      const { jobs } = query(`${actionsApi}/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
      const [job] = jobs;
      if (jobs.length !== 1 || job.name !== 'check' || job.head_sha !== head || job.run_id !== run.id
        || job.run_attempt !== run.run_attempt || job.status !== 'completed' || job.conclusion !== 'success') return 'local';
      const required = [`Verify snapshot ${pr} ${base} ${head}`, 'Run npm ci', 'Run npm run lint:budget',
        'Run npm run quality:budget', 'Run npm run check:i18n', 'Run npm run check:deploy-config',
        'Build (placeholder env — 시크릿 없음, 포크 안전)'];
      if (!required.every(name => passed(job, name))) return 'local';
      if (passed(job, 'Run npm test')) return 'success';
      const proof = job.steps.find(step => /^Check test inputs [a-f0-9]{64}$/.test(step.name));
      return proof && passed(job, proof.name)
        && job.steps.some(step => step.name === 'Run npm test' && step.status === 'completed' && step.conclusion === 'skipped')
        && previousSuite(run.id, run.run_attempt, pr, base, head, proof.name.split(' ').at(-1), query)
        ? 'success' : 'local';
    }
  } catch (error) {
    reportLookupFailure('CI 증거', latest?.id, latest?.run_attempt, error);
    // API 장애나 불완전한 증거는 로컬 검사를 생략할 이유가 되지 않는다.
    return 'local';
  }
}

export async function runGate(pr, head, wait, { query = gh, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const repository = query('repo', 'view', '--json', 'nameWithOwner').nameWithOwner;
  let unknownReads = 0;
  for (;;) {
    const checks = query('api', '--paginate', '--slurp', `repos/${repository}/commits/${head}/check-runs?filter=latest&per_page=100`).flatMap(page => page.check_runs);
    const statuses = query('api', '--paginate', '--slurp', `repos/${repository}/commits/${head}/statuses?per_page=100`).flat();
    const workflows = {};
    for (const check of checks) {
      const id = actionsRunId(check, repository);
      if (!id || workflows[id]) continue;
      workflows[id] = query('api', `repos/${repository}/actions/runs/${id}`);
    }
    const result = evaluateChecks({ checks, statuses, workflows, head, repository });
    const meta = query('pr', 'view', pr, '--json', 'state,isDraft,headRefOid,mergeable,mergeStateStatus');
    if (meta.headRefOid !== head || meta.state !== 'OPEN' || meta.isDraft !== false) throw new Error('PR 상태 또는 검증한 head 변경');
    console.log(`GitHub 검사: ${result.state}; 비차단 검사(CodeQL·DCO) ${result.ignored.length}개${result.reasons.length ? `; ${result.reasons.join(', ')}` : ''}`);
    if (result.state === 'blocked' || (result.state === 'pending' && !wait)) throw new Error('비차단 검사(CodeQL·DCO)를 제외한 GitHub 검사 미통과');
    if (result.state === 'pending') {
      await pause(10000);
      continue;
    }
    if ([meta.mergeable, meta.mergeStateStatus].includes('UNKNOWN') && meta.mergeable !== 'CONFLICTING'
      && unknownReads < mergeStateRetries) {
      unknownReads += 1;
      console.log(`GitHub 병합 상태 계산 중 — 다시 조회 ${unknownReads}/${mergeStateRetries}`);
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
