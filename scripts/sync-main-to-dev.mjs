#!/usr/bin/env node
// Apply only the production squash delta through a normal dev-target PR.
// A pending backport deliberately stops release completion; never push dev.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function command(cwd, bin, args, input, allowFailure = false) {
  const r = spawnSync(bin, args, { cwd, input, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  if (r.status !== 0 && !allowFailure) throw new Error(`${bin} ${args[0]} failed: ${r.stderr?.trim() || r.error?.message || r.status}`);
  return r;
}

// from 을 주면 그 트리부터의 차이만 옮긴다(승격 브랜치의 수정분).
export function prepareBackport(repo, sourceCommit, from = `${sourceCommit}^`) {
  if (!/^[0-9a-f]{40}$/.test(sourceCommit)) throw new Error('Exact production squash SHA required');
  const git = (...args) => command(repo, 'git', args).stdout.trim();
  if (git('rev-list', '--parents', '-n', '1', sourceCommit).split(' ').length !== 2) throw new Error('Production commit must have exactly one parent');
  if (command(repo, 'git', ['merge-base', '--is-ancestor', sourceCommit, 'origin/main'], undefined, true).status !== 0) throw new Error('Source commit is not in origin/main');
  const patch = command(repo, 'git', ['diff', '--binary', from, sourceCommit]).stdout;
  if (!patch) return { state: 'already-present' };
  const parent = mkdtempSync(join(tmpdir(), 'orider-main-backport-'));
  const work = join(parent, 'work');
  try {
    git('worktree', 'add', '--detach', work, 'origin/dev');
    if (command(work, 'git', ['apply', '--reverse', '--check', '-'], patch, true).status === 0) return { state: 'already-present' };
    // No three-way fallback: concurrent/conflicting edits must be reviewed.
    command(work, 'git', ['apply', '--index', '--check', '-'], patch);
    command(work, 'git', ['apply', '--index', '-'], patch);
    command(work, 'git', ['commit', '-s', '-m', `fix: backport production ${sourceCommit.slice(0, 12)} to dev`, '-m', `Production-Commit: ${sourceCommit}`]);
    return { state: 'prepared', parent, work, commit: command(work, 'git', ['rev-parse', 'HEAD']).stdout.trim(), devBase: git('rev-parse', 'origin/dev') };
  } catch (error) {
    throw new Error(`Backport stopped without changing dev: ${error.message}`);
  } finally {
    // A prepared worktree remains until its caller pushes the topic branch.
    if (command(work, 'git', ['diff', '--quiet', 'origin/dev', 'HEAD'], undefined, true).status === 0 || command(work, 'git', ['diff', '--cached', '--quiet'], undefined, true).status !== 0) {
      const removed = command(repo, 'git', ['worktree', 'remove', work], undefined, true);
      if (removed.status === 0) rmSync(parent, { recursive: true, force: true });
    }
  }
}

export function cleanup(repo, prepared) {
  if (!prepared.work) return;
  if (existsSync(repo)) command(repo, 'git', ['worktree', 'remove', prepared.work]);
  rmSync(prepared.parent, { recursive: true, force: true });
}

export function validateExistingBackport(repo, sourceCommit, topicCommit, from = `${sourceCommit}^`) {
  const git = (...args) => command(repo, 'git', args).stdout;
  if (git('rev-list', '--parents', '-n', '1', topicCommit).trim().split(' ').length !== 2) throw new Error('Existing topic is not a single-parent backport');
  if (!git('show', '-s', '--format=%B', topicCommit).split('\n').includes(`Production-Commit: ${sourceCommit}`)) throw new Error('Existing topic belongs to a different source');
  // Preserve exact changed text, including meaningful whitespace; ignore only
  // base-object hashes and hunk positions affected by unrelated dev advances.
  const normalized = patch => patch.split('\n').filter(line => !line.startsWith('index '))
    .map(line => line.replace(/^@@[^@]*@@/, '@@')).join('\n');
  if (normalized(git('diff', '--binary', from, sourceCommit)) !== normalized(git('diff', '--binary', `${topicCommit}^`, topicCommit))) throw new Error('Existing topic delta differs from the exact production change');
}

/** Only a reviewed, tree-identical merge of the exact protected main may preserve ancestry. */
export function assertPromotionAncestry(repo, base, head, production, branch) {
  if (![base,head,production].every(value => /^[a-f0-9]{40}$/.test(value))) throw new Error('Exact ancestry SHAs required');
  if (branch !== `sync/promotion-${production.slice(0,12)}`) throw new Error('Unexpected ancestry branch');
  const git = (...args) => command(repo,'git',args).stdout.trim();
  if (git('rev-parse','origin/main') !== production || git('rev-parse','origin/dev') !== base) throw new Error('Protected branch advanced');
  const parents = git('rev-list','--parents','-n','1',head).split(' ').slice(1);
  if (parents.length !== 2 || parents[0] !== base || parents[1] !== production) throw new Error('Exact dev/main merge parents required');
  if (git('rev-parse',`${head}^{tree}`) !== git('rev-parse',`${base}^{tree}`)) throw new Error('Ancestry synchronization must preserve the dev tree');
  const trailers = git('show','-s','--format=%B',head).split('\n').filter(line => line.startsWith('Production-Commit: '));
  if (trailers.length !== 1 || trailers[0] !== `Production-Commit: ${production}`) throw new Error('Exact production trailer required');
  return {method:'merge', production, base, head};
}

// 봇은 이 계약이 있는 스냅샷에서만 main 변경을 자동 반영한다.
export const ORIDER_VERIFIED_MAIN_ALIGNMENT = 3;

// 백포트 뒤 dev 가 같은 줄을 다시 고치면 병합 검사는 충돌한다. 충돌일 때만 dev 이력의
// 백포트 커밋(Production-Commit 트레일러 또는 같은 패치)으로 판정한다. 충돌 없이 트리가
// 다르면 dev 에 내용이 실제로 없는 것(미반영·되돌림)이므로 그대로 거부한다.
// since 를 주면 그 main 커밋 뒤의 변경(승격 뒤 hotfix)만 본다.
function assertMainReflected(repo, main, dev, since) {
  const git = (...args) => command(repo, 'git', args).stdout.trim();
  // 트리가 dev 이력의 한 커밋과 같은 main(이력 연결 없이 지나간 승격 squash)은 이미 반영된 것이다.
  const devTrees = new Set(git('log', '--format=%T', `${main}..${dev}`).split('\n'));
  if (devTrees.has(git('rev-parse', `${main}^{tree}`))) return;
  const from = since ? [`--merge-base=${since}`] : [];
  const merged = command(repo, 'git', ['merge-tree', '--write-tree', ...from, dev, main], undefined, true);
  if (merged.status === 0 && merged.stdout.trim() === git('rev-parse', `${dev}^{tree}`)) return;
  const missing = `Current dev is missing changes from ${since ? 'post' : 'pre'}-promotion main`;
  if (merged.status === 0) throw new Error(since ? `${missing} (after ${since}). Backport each hotfix to dev, then retry.` : missing);
  if (merged.status !== 1) throw new Error(`git merge-tree failed: ${merged.stderr?.trim() || merged.status}`);
  const samePatch = new Set(git('cherry', dev, main, ...(since ? [since] : [])).split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2)));
  const unreflected = git('rev-list', `${dev}..${main}`, ...(since ? [`^${since}`] : [])).split('\n').filter(sha => sha && !samePatch.has(sha)
    && !devTrees.has(git('rev-parse', `${sha}^{tree}`))
    && !git('log', '--no-merges', '--format=%H', `--grep=^Production-Commit: ${sha}$`, `${main}..${dev}`));
  if (unreflected.length) {
    throw new Error(`${missing}: merging main into dev conflicts and dev has no backport of ${unreflected.join(', ')}. `
      + 'Merge a reviewed dev PR whose commit message has a "Production-Commit: <sha>" line for each, then retry.');
  }
}

// 스냅샷 첫 부모를 따라 dev 에 있는 고정 커밋까지 내려간다. 병합 커밋은 검증된 main 자동 병합만,
// 단일 부모 커밋은 승격 브랜치에서 고친 커밋으로 본다.
function verifySnapshotSource(repo, production, snapshot, dev) {
  const git = (...args) => command(repo, 'git', args).stdout.trim();
  const parents = sha => git('rev-list', '--parents', '-n', '1', sha).split(' ').slice(1);
  const ancestor = (sha, tip) => command(repo, 'git', ['merge-base', '--is-ancestor', sha, tip], undefined, true).status === 0;
  if (ancestor(snapshot, dev)) return {};

  // 승격 직전 main의 변경이 dev에도 반영돼야 내용 변경 없는 이력 동기화가 가능하다.
  const [main, extra] = parents(production);
  if (!main || extra) throw new Error('Expected a single-parent production squash');
  assertMainReflected(repo, main, dev);
  let head = snapshot, newer = main, alignments = 0, fixed = false;
  while (!ancestor(head, dev)) {
    const [previous, aligned, third] = parents(head);
    if (!previous || third) break;
    if (!aligned) {
      fixed = true;
    } else {
      if (alignments === ORIDER_VERIFIED_MAIN_ALIGNMENT) break;
      if (alignments === 0 ? aligned !== main : !ancestor(aligned, newer)) throw new Error('Unexpected main alignment parent');
      if (git('merge-tree', '--write-tree', aligned, previous) !== git('rev-parse', `${head}^{tree}`)) {
        throw new Error('Snapshot differs from the automatic main merge');
      }
      newer = aligned;
      alignments++;
    }
    head = previous;
  }
  // main 에 이미 있는 커밋까지 내려갔다면 고정 커밋이 dev 에서 사라진 것이다.
  if (!ancestor(head, dev) || (fixed && ancestor(head, main))) throw new Error('Promoted snapshot is not in current dev');
  return fixed ? { pinned: head, main } : {};
}

// 승격 브랜치에서 고친 내용이 dev 에 없으면 그 차이만 담은 backport 를 준비한다.
function prepareFixBackport(repo, production, { pinned, main }, dev) {
  const git = (...args) => command(repo, 'git', args).stdout.trim();
  // 고친 내용 = 운영 트리 - (main 과 고정 커밋의 자동 병합)
  const merged = command(repo, 'git', ['merge-tree', '--write-tree', main, pinned], undefined, true);
  const from = merged.stdout.split('\n')[0].trim();
  // dev 가 같은 줄을 다시 고쳤으면 패치로는 판정할 수 없어 검토된 backport 트레일러를 본다.
  const reviewed = () => git('log', '--no-merges', '--format=%H', `--grep=^Production-Commit: ${production}$`, `${pinned}..${dev}`);
  try {
    if (merged.status !== 0) throw new Error('main and the pinned dev commit do not merge cleanly');
    const prepared = prepareBackport(repo, production, from);
    return prepared.state === 'already-present' ? null : { ...prepared, state: 'needs-backport', from };
  } catch (error) {
    if (reviewed()) return null;
    throw new Error(`${error.message}. Merge a reviewed dev PR with the snapshot fixes and a "Production-Commit: ${production}" line, then retry.`);
  }
}

// 스냅샷은 승격 브랜치가 지워지면 main·dev fetch 로 오지 않으므로 SHA 로 가져온다.
function ensureSnapshot(repo, snapshot) {
  const present = () => command(repo, 'git', ['cat-file', '-e', `${snapshot}^{commit}`], undefined, true).status === 0;
  if (present()) return;
  const fetched = command(repo, 'git', ['fetch', '--quiet', 'origin', snapshot], undefined, true);
  if (present()) return;
  throw new Error(`Cannot fetch promoted snapshot ${snapshot} from origin: ${fetched.stderr?.trim() || 'not a commit'}. `
    + 'Check the SHA and origin access; if origin no longer has it, rerun from a clone that still holds the commit.');
}

/**
 * A snapshot promotion squashes a fixed dev commit into main. When main's tree is exactly that
 * snapshot and merging main leaves the dev tree unchanged, nothing has to be synchronized.
 * Fixes committed on the snapshot branch are backported to dev first. Only when the merge is not
 * a no-op (dev edited promoted lines again) build the tree-identical (dev, main) merge that
 * assertPromotionAncestry accepts, without touching any worktree or protected branch.
 * `production` is the current main: the promotion squash itself, or hotfixes on top of it that
 * dev already reflects.
 */
export function prepareSnapshotAncestry(repo, production, snapshot) {
  if (![production, snapshot].every(value => /^[a-f0-9]{40}$/.test(value))) throw new Error('Exact snapshot SHAs required');
  const git = (...args) => command(repo, 'git', args).stdout.trim();
  if (git('rev-parse', 'origin/main') !== production) throw new Error('Protected main advanced');
  ensureSnapshot(repo, snapshot);
  // 승격 뒤 main 에 hotfix 가 들어갔으면 승격 squash 는 first-parent 이력 아래에 있다.
  const tree = git('rev-parse', `${snapshot}^{tree}`);
  const promoted = git('log', '--first-parent', '--format=%H %T', production).split('\n').find(line => line.endsWith(` ${tree}`))?.split(' ')[0];
  if (!promoted) throw new Error('Production tree differs from the promoted snapshot');
  const base = git('rev-parse', 'origin/dev');
  const fixes = verifySnapshotSource(repo, promoted, snapshot, base);
  if (command(repo, 'git', ['merge-base', '--is-ancestor', production, base], undefined, true).status === 0) return { state: 'already-linked', base };
  if (promoted !== production) assertMainReflected(repo, production, base, promoted);
  const backport = fixes.pinned && prepareFixBackport(repo, promoted, fixes, base);
  if (backport) return { ...backport, source: promoted };
  // 승격 엔진의 aligned 와 같은 판정: main 을 병합해도 dev 트리가 그대로면 동기화할 내용이 없다.
  const merged = command(repo, 'git', ['merge-tree', '--write-tree', base, production], undefined, true);
  if (merged.status === 0 && merged.stdout.trim() === git('rev-parse', `${base}^{tree}`)) return { state: 'already-aligned', base };
  const name = git('config', 'user.name'), email = git('config', 'user.email');
  if (!name || !email) throw new Error('git user.name/user.email required for the signed-off sync commit');
  const message = `chore: synchronize production promotion ancestry into dev\n\nProduction-Commit: ${production}\nSigned-off-by: ${name} <${email}>\n`;
  // Pin both dates to the production commit so a retry rebuilds the exact same SHA for the same dev.
  const date = git('show', '-s', '--format=%cI', production);
  const built = spawnSync('git', ['commit-tree', `${base}^{tree}`, '-p', base, '-p', production], {
    cwd: repo, input: message, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
  if (built.status !== 0) throw new Error(`git commit-tree failed: ${built.stderr?.trim() || built.status}`);
  const head = built.stdout.trim();
  const branch = `sync/promotion-${production.slice(0, 12)}`;
  assertPromotionAncestry(repo, base, head, production, branch);
  return { state: 'prepared', base, head, branch };
}

function openBackport(repo, sourceCommit, prepared, resume) {
  try {
    const branch = `sync/main-${sourceCommit.slice(0, 12)}`;
    const existing = JSON.parse(command(repo, 'gh', ['pr', 'list', '--base', 'dev', '--head', branch, '--state', 'all', '--json', 'number,url,state']).stdout);
    if (existing.some(pr => pr.state !== 'OPEN')) throw new Error('Previous backport is closed/merged but current dev does not contain the delta; explicit reconciliation required');
    if (!existing.length) {
      const remote = command(repo, 'git', ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]).stdout.trim();
      if (remote) {
        const remoteSha = remote.split(/\s+/)[0];
        command(repo, 'git', ['fetch', 'origin', `refs/heads/${branch}`, '--quiet']);
        validateExistingBackport(repo, sourceCommit, remoteSha, prepared.from);
      } else {
        command(prepared.work, 'git', ['push', 'origin', `HEAD:refs/heads/${branch}`]);
      }
      const body = `Backport only production squash ${sourceCommit} onto current dev (${prepared.devBase}).\n\nRetains unrelated dev changes. Merge with scripts/merge-pr.sh after review and required gates; no direct dev push, force push or policy exception.\n\nAfter merging, rerun: ${resume}`;
      const url = command(repo, 'gh', ['pr', 'create', '--draft', '--base', 'dev', '--head', branch, '--title', `fix: backport production ${sourceCommit.slice(0, 12)}`, '--body', body]).stdout.trim();
      console.log(`Backport draft PR created: ${url}`);
    } else {
      console.log(`Existing backport ${existing[0].state}: ${existing[0].url}`);
    }
    console.error(`Release synchronization PENDING: review/merge the dev PR through scripts/merge-pr.sh, then rerun ${resume}. Do not rerun the already merged production PR.`);
    process.exitCode = 3;
  } finally { cleanup(repo, prepared); }
}

function openSnapshotAncestry(production, snapshot) {
  const repo = command(process.cwd(), 'git', ['rev-parse', '--show-toplevel']).stdout.trim();
  command(repo, 'git', ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main', '+refs/heads/dev:refs/remotes/origin/dev', '--quiet']);
  const prepared = prepareSnapshotAncestry(repo, production, snapshot);
  if (prepared.state === 'already-linked') { console.log('Production main is already an ancestor of dev; no sync PR needed.'); return; }
  if (prepared.state === 'already-aligned') {
    console.log(`Dev ${prepared.base.slice(0, 12)} already contains production ${production.slice(0, 12)} (merge leaves the dev tree unchanged); no sync PR needed.`);
    return;
  }
  if (prepared.state === 'needs-backport') {
    openBackport(repo, prepared.source, prepared, `node scripts/sync-main-to-dev.mjs --snapshot-ancestry ${production} ${snapshot}`);
    return;
  }
  // Retry-safe: an identical remote topic is reused; a stale one (dev advanced) is replaced only
  // when it still holds the value we just observed.
  const remote = command(repo, 'git', ['ls-remote', '--heads', 'origin', `refs/heads/${prepared.branch}`]).stdout.trim().split(/\s+/)[0] || '';
  if (remote !== prepared.head) {
    const lease = remote ? [`--force-with-lease=refs/heads/${prepared.branch}:${remote}`] : [];
    command(repo, 'git', ['push', ...lease, 'origin', `${prepared.head}:refs/heads/${prepared.branch}`]);
  }
  const open = JSON.parse(command(repo, 'gh', ['pr', 'list', '--base', 'dev', '--head', prepared.branch, '--state', 'open', '--json', 'url']).stdout);
  if (open.length) {
    console.log(`Ancestry sync PR reused: ${open[0].url}`);
    console.error(`Release synchronization PENDING: merge ${open[0].url} with scripts/merge-pr.sh.`);
    process.exitCode = 3; return;
  }
  const body = `스냅샷 승격의 main 결과 ${production} 를 dev 이력에 연결합니다. 트리는 현재 dev(${prepared.base.slice(0, 12)})와 같고 부모는 정확히 (dev, main) 입니다. 내용 변경은 없습니다.\n\n다음 승격 PR이 충돌(DIRTY)하지 않도록 scripts/merge-pr.sh 로 병합하세요.`;
  const url = command(repo, 'gh', ['pr', 'create', '--base', 'dev', '--head', prepared.branch, '--title', 'chore: sync production promotion ancestry into dev', '--body', body]).stdout.trim();
  console.log(`Ancestry sync PR created: ${url}`);
  console.error(`Release synchronization PENDING: merge ${url} with scripts/merge-pr.sh.`);
  process.exitCode = 3;
}

function main() {
  if (process.argv[2] === '--snapshot-ancestry') {
    if (process.argv.length !== 5) throw new Error('Expected production and snapshot SHAs');
    openSnapshotAncestry(process.argv[3], process.argv[4]); return;
  }
  if (process.argv[2] === '--assert-ancestry') {
    if (process.argv.length !== 7) throw new Error('Expected base/head/main/branch ancestry arguments');
    const repo = command(process.cwd(),'git',['rev-parse','--show-toplevel']).stdout.trim();
    assertPromotionAncestry(repo,...process.argv.slice(3));
    console.log('Verified tree-identical main ancestry synchronization'); return;
  }
  const sourceCommit = process.argv[2];
  const repo = command(process.cwd(), 'git', ['rev-parse', '--show-toplevel']).stdout.trim();
  command(repo, 'git', ['fetch', 'origin', 'main', 'dev', '--quiet']);
  const prepared = prepareBackport(repo, sourceCommit);
  if (prepared.state === 'already-present') { console.log('Production delta is already present in current dev; no sync PR needed.'); return; }
  openBackport(repo, sourceCommit, prepared, `node scripts/sync-main-to-dev.mjs ${sourceCommit}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
