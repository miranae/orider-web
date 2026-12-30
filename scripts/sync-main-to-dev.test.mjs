import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { command, prepareBackport, cleanup, validateExistingBackport, assertPromotionAncestry, prepareSnapshotAncestry } from './sync-main-to-dev.mjs';

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'backport-test-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => command(repo, 'git', a).stdout.trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'QA'); git('config', 'user.email', 'qa@example.invalid');
  writeFileSync(join(repo, 'security.txt'), 'before\n'); git('add', '.'); git('commit', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(join(repo, 'security.txt'), 'after\n'); git('commit', '-am', 'production hotfix');
  const source = git('rev-parse', 'HEAD'); git('update-ref', 'refs/remotes/origin/main', source);
  git('checkout', '-b', 'dev', base); writeFileSync(join(repo, 'other.txt'), 'concurrent dev\n'); git('add', '.'); git('commit', '-m', 'other work');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  return { repo, git, source };
}

test('backport is one-parent, signed off, preserves unrelated current dev changes', t => {
  const { repo, git, source } = fixture(t); const before = git('rev-parse', 'origin/dev');
  const p = prepareBackport(repo, source); t.after(() => cleanup(repo, p));
  assert.equal(p.state, 'prepared');
  assert.equal(git('rev-parse', `${p.commit}^`), before);
  assert.equal(git('rev-list', '--parents', '-n', '1', p.commit).split(' ').length, 2);
  assert.match(git('show', '-s', '--format=%B', p.commit), /Signed-off-by: QA/);
  assert.equal(readFileSync(join(p.work, 'other.txt'), 'utf8'), 'concurrent dev\n');
  assert.equal(readFileSync(join(p.work, 'security.txt'), 'utf8'), 'after\n');
  assert.equal(git('rev-parse', 'origin/dev'), before);
});

test('merged or previously applied production delta is idempotent', t => {
  const { repo, git, source } = fixture(t);
  git('cherry-pick', source); git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.equal(prepareBackport(repo, source).state, 'already-present');
});

test('new dev advances are included without changing their commits', t => {
  const { repo, git, source } = fixture(t);
  writeFileSync(join(repo, 'later.txt'), 'later\n'); git('add', '.'); git('commit', '-m', 'later work');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  const p=prepareBackport(repo, source); t.after(() => cleanup(repo,p));
  assert.equal(readFileSync(join(p.work,'later.txt'),'utf8'),'later\n');
});

test('conflicts fail closed and preserve current dev', t => {
  const { repo, git, source } = fixture(t);
  writeFileSync(join(repo,'security.txt'),'conflicting dev\n'); git('commit','-am','conflict'); git('update-ref','refs/remotes/origin/dev','HEAD');
  const before=git('rev-parse','HEAD');
  assert.throws(() => prepareBackport(repo,source),/stopped without changing dev/);
  assert.equal(git('rev-parse','HEAD'),before);
  assert.equal(git('rev-parse','origin/dev'),before);
});

test('unknown/nonproduction source is rejected before applying anything', t => {
  const { repo, git }=fixture(t);
  assert.throws(() => prepareBackport(repo,'main'),/Exact production/);
  assert.throws(() => prepareBackport(repo,git('rev-parse','HEAD')),/not in origin.main/);
});

test('resume after topic push reuses only the exact source delta and provenance', t => {
  const { repo, source }=fixture(t);
  const p=prepareBackport(repo,source);t.after(()=>cleanup(repo,p));
  assert.doesNotThrow(()=>validateExistingBackport(repo,source,p.commit));
  assert.throws(()=>validateExistingBackport(repo,source,source),/different source/);
});

test('resume rejects changed topic content even when its source trailer is retained', t => {
  const { repo, source }=fixture(t);
  const p=prepareBackport(repo,source);t.after(()=>cleanup(repo,p));
  writeFileSync(join(p.work,'security.txt'),'altered\n');
  command(p.work,'git',['commit','-am','changed topic','-m',`Production-Commit: ${source}`]);
  const changed=command(p.work,'git',['rev-parse','HEAD']).stdout.trim();
  assert.throws(()=>validateExistingBackport(repo,source,changed),/delta differs/);
});


test('ancestry synchronization preserves both protected parents without changing product files', t => {
  const {repo,git,source}=fixture(t);
  git('cherry-pick',source); const base=git('rev-parse','HEAD'); git('update-ref','refs/remotes/origin/dev',base);
  git('merge','--no-ff','--no-commit',source); // A cherry-pick is not an ancestor link.
  git('commit','--signoff','-m','sync ancestry','-m',`Production-Commit: ${source}`);
  const head=git('rev-parse','HEAD'),branch=`sync/promotion-${source.slice(0,12)}`;
  assert.equal(assertPromotionAncestry(repo,base,head,source,branch).method,'merge');
  assert.throws(()=>assertPromotionAncestry(repo,base,head,source,'other'),/branch/);
  assert.throws(()=>assertPromotionAncestry(repo,base,base,source,branch),/parents/);
  writeFileSync(join(repo,'other.txt'),'changed source\n'); git('add','.');
  git('commit','--amend','--no-edit');
  assert.throws(()=>assertPromotionAncestry(repo,base,git('rev-parse','HEAD'),source,branch),/preserve the dev tree/);
  git('update-ref','refs/remotes/origin/main',base);
  assert.throws(()=>assertPromotionAncestry(repo,base,head,source,branch),/advanced/);
});

// reedit: 고정 뒤 dev 가 승격한 줄을 다시 고친다. 이때만 main 병합이 충돌해 이력 동기화가 필요하다.
function snapshotFixture(t, { reedit = true } = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'snapshot-ancestry-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => command(repo, 'git', a).stdout.trim();
  git('init', '-b', 'main'); git('config', 'user.name', 'QA'); git('config', 'user.email', 'qa@example.invalid');
  writeFileSync(join(repo, 'app.txt'), 'v1\n'); git('add', '.'); git('commit', '-m', 'base');
  const oldMain = git('rev-parse', 'HEAD');
  git('checkout', '-b', 'dev'); writeFileSync(join(repo, 'app.txt'), 'v2\n'); git('commit', '-am', 'feature');
  const snapshot = git('rev-parse', 'HEAD');
  // Squash promotion: main gets the snapshot tree on its own single-parent history.
  const production = command(repo, 'git', ['commit-tree', `${snapshot}^{tree}`, '-p', oldMain], 'promote snapshot\n').stdout.trim();
  git('update-ref', 'refs/remotes/origin/main', production);
  writeFileSync(join(repo, 'later.txt'), 'merged after the snapshot\n');
  if (reedit) writeFileSync(join(repo, 'app.txt'), 'v3\n');
  git('add', '.'); git('commit', '-m', 'later dev work');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  return { repo, git, snapshot, production, dev: git('rev-parse', 'HEAD') };
}

test('snapshot promotion ancestry keeps later dev work and links exact main', t => {
  const { repo, git, snapshot, production, dev } = snapshotFixture(t);
  const p = prepareSnapshotAncestry(repo, production, snapshot);
  assert.equal(p.state, 'prepared');
  assert.equal(p.branch, `sync/promotion-${production.slice(0, 12)}`);
  assert.deepEqual(git('rev-list', '--parents', '-n', '1', p.head).split(' ').slice(1), [dev, production]);
  assert.equal(git('rev-parse', `${p.head}^{tree}`), git('rev-parse', `${dev}^{tree}`));
  assert.match(git('show', '-s', '--format=%B', p.head), /Signed-off-by: QA <qa@example.invalid>/);
  assert.equal(git('rev-parse', 'origin/dev'), dev);
});

test('no sync PR when merging main leaves the dev tree unchanged', t => {
  const { repo, git, snapshot, production, dev } = snapshotFixture(t, { reedit: false });
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'already-aligned');
  // CLI 는 push·gh 호출 없이 이유만 남기고 끝난다.
  git('update-ref', 'refs/heads/main', production);
  git('remote', 'add', 'origin', pathToFileURL(repo).href);
  const script = fileURLToPath(new URL('./sync-main-to-dev.mjs', import.meta.url));
  const run = command(repo, process.execPath, [script, '--snapshot-ancestry', production, snapshot]);
  assert.match(run.stdout, /no sync PR needed/);
  assert.equal(git('ls-remote', '--heads', 'origin', 'sync/*'), '');
  assert.equal(git('rev-parse', 'origin/dev'), dev);
});

test('ancestry can still be linked after earlier promotions skipped the sync', t => {
  const { repo, git, snapshot: first, production: firstMain } = snapshotFixture(t, { reedit: false });
  // 두 번째 승격: 고정 dev 에 직전 main 을 연결한 스냅샷을 squash 한다.
  const pinned = git('rev-parse', 'dev');
  const snapshot = git('commit-tree', `${pinned}^{tree}`, '-p', pinned, '-p', firstMain, '-m', 'align main');
  const production = git('commit-tree', `${snapshot}^{tree}`, '-p', firstMain, '-m', 'promote again');
  git('update-ref', 'refs/remotes/origin/main', production);
  writeFileSync(join(repo, 'app.txt'), 'v3\n'); git('commit', '-am', 'edit promoted line again');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.equal(command(repo, 'git', ['merge-tree', '--write-tree', 'origin/dev', firstMain], undefined, true).status, 1);
  assert.notEqual(first, pinned);
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'prepared');
});

test('snapshot ancestry refuses a main tree that is not the promoted snapshot', t => {
  const { repo, git, production, dev } = snapshotFixture(t);
  assert.throws(() => prepareSnapshotAncestry(repo, production, dev), /tree differs/);
  git('update-ref', 'refs/remotes/origin/main', dev);
  assert.throws(() => prepareSnapshotAncestry(repo, production, dev), /main advanced/);
});

test('snapshot ancestry refuses a snapshot that dev no longer contains', t => {
  const { repo, git, snapshot, production } = snapshotFixture(t);
  git('checkout', '-b', 'rewritten', `${snapshot}^`); writeFileSync(join(repo, 'other.txt'), 'x\n'); git('add', '.'); git('commit', '-m', 'other');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /not in current dev/);
});

test('snapshot ancestry is idempotent once main is linked', t => {
  const { repo, git, snapshot, production } = snapshotFixture(t);
  const p = prepareSnapshotAncestry(repo, production, snapshot);
  git('update-ref', 'refs/remotes/origin/dev', p.head);
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'already-linked');
});

test('snapshot ancestry rebuilds the identical commit on retry', t => {
  const { repo, snapshot, production } = snapshotFixture(t);
  const first = prepareSnapshotAncestry(repo, production, snapshot);
  const second = prepareSnapshotAncestry(repo, production, snapshot);
  assert.equal(second.head, first.head);
});

// main·dev 만 받은 클론. 승격 브랜치에만 있던 스냅샷 객체는 없다.
function freshClone(t, { repo: origin, git: onOrigin, production }) {
  // 원격은 머지 뒤 상태다: main 은 운영 squash, 승격 브랜치는 삭제.
  onOrigin('update-ref', 'refs/heads/main', production);
  onOrigin('branch', '-D', 'promote');
  const repo = mkdtempSync(join(tmpdir(), 'snapshot-resume-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => command(repo, 'git', a).stdout.trim();
  git('init', '-b', 'work'); git('config', 'user.name', 'QA'); git('config', 'user.email', 'qa@example.invalid');
  git('remote', 'add', 'origin', pathToFileURL(origin).href);
  git('fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main', '+refs/heads/dev:refs/remotes/origin/dev');
  return { repo, git };
}

test('resume in a clone without the snapshot commit fetches it by SHA', t => {
  const origin = fixedFixture(t);
  const { repo, git } = freshClone(t, origin);
  assert.notEqual(command(repo, 'git', ['cat-file', '-e', origin.snapshot], undefined, true).status, 0);
  const p = prepareSnapshotAncestry(repo, origin.production, origin.snapshot); t.after(() => cleanup(repo, p));
  assert.equal(p.state, 'needs-backport');
  assert.equal(git('diff', '--name-only', `${p.commit}^`, p.commit), 'fix.txt');
});

test('resume fails with the next step when origin cannot provide the snapshot', t => {
  const origin = fixedFixture(t);
  const { repo } = freshClone(t, origin);
  assert.throws(() => prepareSnapshotAncestry(repo, origin.production, '0'.repeat(40)), /Cannot fetch promoted snapshot 0{40}.*rerun/s);
});

function alignedFixture(t, count, { sync = true, tamper = false } = {}) {
  const { repo, git, snapshot: pinned } = snapshotFixture(t);
  let snapshot = pinned, main;
  git('checkout', 'main');
  for (let i = 0; i < count; i++) {
    writeFileSync(join(repo, `hotfix-${i}.txt`), 'main fix\n');
    git('add', '.');
    git('commit', '-m', 'main hotfix');
    main = git('rev-parse', 'HEAD');
    const tree = tamper && i === 0 ? `${main}^{tree}` : git('merge-tree', '--write-tree', main, snapshot);
    snapshot = git('commit-tree', tree, '-p', snapshot, '-p', main, '-m', 'align main');
  }
  git('checkout', 'dev');
  if (sync) git('merge', '--no-ff', '-m', 'sync hotfix', main);
  const dev = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/dev', dev);
  const production = git('commit-tree', `${snapshot}^{tree}`, '-p', main, '-m', 'promote');
  git('update-ref', 'refs/remotes/origin/main', production);
  return { repo, git, snapshot, production, main, dev };
}

test('verified main alignment preserves later dev work across three main updates', t => {
  const { repo, git, production, snapshot, dev } = alignedFixture(t, 3);
  const p = prepareSnapshotAncestry(repo, production, snapshot);
  assert.equal(p.state, 'prepared');
  assert.equal(git('rev-parse', `${p.head}^{tree}`), git('rev-parse', `${dev}^{tree}`));
  assert.equal(git('show', `${p.head}:later.txt`), 'merged after the snapshot');
  assert.equal(git('show', `${p.head}:hotfix-2.txt`), 'main fix');
  assert.equal(git('rev-parse', 'origin/dev'), dev);
});

test('alignment refuses a hidden edit in an earlier merge', t => {
  const { repo, production, snapshot } = alignedFixture(t, 2, { tamper: true });
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /differs from the automatic/);
});

test('alignment refuses to hide main changes missing from dev', t => {
  const { repo, production, snapshot } = alignedFixture(t, 1, { sync: false });
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /missing changes/);
});

function backportedThenEdited(t, backport) {
  const fx = alignedFixture(t, 1, { sync: false });
  const { repo, git, main } = fx;
  backport(fx);
  writeFileSync(join(repo, 'hotfix-0.txt'), 'edited again on dev\n');
  git('commit', '-am', 'later edit of the hotfix line');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.equal(command(repo, 'git', ['merge-tree', '--write-tree', 'origin/dev', main], undefined, true).status, 1);
  return fx;
}

test('a cherry-picked hotfix stays reflected after dev edits the same line', t => {
  const { repo, production, snapshot } = backportedThenEdited(t, ({ git, main }) => git('cherry-pick', main));
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'prepared');
});

test('a reviewed backport with its source trailer stays reflected after later edits', t => {
  const { repo, production, snapshot } = backportedThenEdited(t, ({ repo, git, main }) => {
    writeFileSync(join(repo, 'hotfix-0.txt'), 'manually resolved fix\n');
    git('add', '.'); git('commit', '-m', 'backport', '-m', `Production-Commit: ${main}`);
  });
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'prepared');
});

test('a conflicting dev edit without a backport is rejected and names the main commit', t => {
  const { repo, git, production, snapshot, main } = alignedFixture(t, 1, { sync: false });
  writeFileSync(join(repo, 'hotfix-0.txt'), 'unrelated dev content\n');
  git('add', '.'); git('commit', '-m', 'dev only');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), new RegExp(`conflicts.*${main}`));
});

test('a reverted backport is still treated as missing', t => {
  const { repo, git, production, snapshot, main } = alignedFixture(t, 1, { sync: false });
  git('cherry-pick', main);
  git('revert', '--no-edit', 'HEAD');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /missing changes/);
});

test('alignment requires a squash on exactly the main parent of the snapshot', t => {
  const { repo, git, snapshot, main } = alignedFixture(t, 1);
  const check = (...parents) => {
    const production = git('commit-tree', `${snapshot}^{tree}`, ...parents, '-m', 'different production');
    git('update-ref', 'refs/remotes/origin/main', production);
    return () => prepareSnapshotAncestry(repo, production, snapshot);
  };
  assert.throws(check('-p', `${main}^`), /alignment parent/);
  assert.throws(check('-p', main, '-p', snapshot), /single-parent/);
});

test('alignment chain beyond the retry limit is rejected', t => {
  const { repo, production, snapshot } = alignedFixture(t, 4);
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /not in current dev/);
});

// 고정 뒤 승격 브랜치에서 고친 커밋을 올리고 main 에 squash 한 상태.
function fixedFixture(t, { align = false } = {}) {
  const { repo, git, snapshot: pinned, production: first } = snapshotFixture(t);
  let main = git('rev-parse', `${first}^`);
  git('checkout', '-b', 'promote', pinned);
  writeFileSync(join(repo, 'fix.txt'), 'gate fix\n'); git('add', '.'); git('commit', '-m', 'fix on snapshot');
  if (align) {
    git('checkout', 'main'); writeFileSync(join(repo, 'hotfix.txt'), 'main fix\n'); git('add', '.'); git('commit', '-m', 'main hotfix');
    main = git('rev-parse', 'HEAD');
    git('checkout', 'dev'); git('cherry-pick', main); git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
    git('checkout', 'promote'); git('merge', '--no-ff', '-m', 'align main', main);
  }
  const snapshot = git('rev-parse', 'HEAD');
  const production = git('commit-tree', `${snapshot}^{tree}`, '-p', main, '-m', 'promote');
  git('update-ref', 'refs/remotes/origin/main', production);
  git('checkout', 'dev');
  return { repo, git, snapshot, production };
}

for (const align of [false, true]) {
  test(`snapshot fixes are backported to dev before linking ancestry (main alignment: ${align})`, t => {
    const { repo, git, snapshot, production } = fixedFixture(t, { align });
    const p = prepareSnapshotAncestry(repo, production, snapshot); t.after(() => cleanup(repo, p));
    assert.equal(p.state, 'needs-backport');
    assert.equal(git('diff', '--name-only', `${p.commit}^`, p.commit), 'fix.txt');
    assert.doesNotThrow(() => validateExistingBackport(repo, production, p.commit, p.from));
    git('merge', '--ff-only', p.commit); git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
    assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'prepared');
  });
}

test('a conflicting snapshot fix needs a reviewed backport with the source trailer', t => {
  const { repo, git, snapshot, production } = fixedFixture(t);
  writeFileSync(join(repo, 'fix.txt'), 'different on dev\n'); git('add', '.'); git('commit', '-m', 'dev only');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.throws(() => prepareSnapshotAncestry(repo, production, snapshot), /Production-Commit/);
  writeFileSync(join(repo, 'fix.txt'), 'resolved\n'); git('commit', '-am', 'backport', '-m', `Production-Commit: ${production}`);
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.equal(prepareSnapshotAncestry(repo, production, snapshot).state, 'prepared');
});

// 동기화를 생략한 승격 뒤 main 에 hotfix 가 들어가고, dev 가 backport 한 다음 승격한 줄을 다시 고친 상태.
function hotfixedFixture(t, { backport = true } = {}) {
  const fx = snapshotFixture(t, { reedit: false });
  const { repo, git, production } = fx;
  git('checkout', '-b', 'hotfix', production);
  writeFileSync(join(repo, 'hotfix.txt'), 'main fix\n'); git('add', '.'); git('commit', '-m', 'main hotfix');
  const main = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', main);
  git('checkout', 'dev');
  if (backport) {
    writeFileSync(join(repo, 'hotfix.txt'), 'main fix\n'); git('add', '.');
    git('commit', '-m', 'backport', '-m', `Production-Commit: ${main}`);
  }
  writeFileSync(join(repo, 'app.txt'), 'v3\n'); git('commit', '-am', 'edit promoted line again');
  git('update-ref', 'refs/remotes/origin/dev', 'HEAD');
  assert.equal(command(repo, 'git', ['merge-tree', '--write-tree', 'origin/dev', main], undefined, true).status, 1);
  return { ...fx, main, dev: git('rev-parse', 'HEAD') };
}

test('a backported hotfix on top of the promotion can still be linked', t => {
  const { repo, git, snapshot, main, dev } = hotfixedFixture(t);
  const p = prepareSnapshotAncestry(repo, main, snapshot);
  assert.equal(p.state, 'prepared');
  assert.deepEqual(git('rev-list', '--parents', '-n', '1', p.head).split(' ').slice(1), [dev, main]);
  assert.equal(git('rev-parse', `${p.head}^{tree}`), git('rev-parse', `${dev}^{tree}`));
});

test('a hotfix on top of the promotion that dev lacks is rejected', t => {
  const { repo, snapshot, main } = hotfixedFixture(t, { backport: false });
  assert.throws(() => prepareSnapshotAncestry(repo, main, snapshot), /missing changes from post-promotion main/);
});
