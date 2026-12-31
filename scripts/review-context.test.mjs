import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildReviewContext, resolveSource, sourceImports } from './review-context.mjs';
import { MAX_REVIEW_BATCHES, packReviewSourceGroups } from './lib/review-source-batches.mjs';

function fixture(t) {
  const repo = mkdtempSync(join(tmpdir(), 'review-context-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  const put = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
  const commit = () => { git('add', '.'); git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  git('init', '-q');
  put('src/page.ts', 'export const page = 1;');
  put('src/services/data.ts', 'import { auth } from "./firebase"; export const load = () => auth.currentUser;');
  put('src/services/firebase.ts', 'export const auth = undefined;');
  put('src/embedded/embeddedFirebase.ts', 'export const namedApp = true;');
  put('src/caller.ts', 'import { page } from "./page"; console.log(page);');
  return { repo, put, git, commit, base: commit() };
}

test('new page path includes unchanged transitive service, caller and absent-app bootstrap from tracked head only', t => {
  const f = fixture(t);
  f.put('src/page.ts', 'import { load } from "./services/data"; export const page = load();');
  const head = f.commit();
  f.put('src/services/data.ts', 'UNCOMMITTED SECRET MUST NOT BE READ');
  f.put('.env', 'DO NOT READ');
  const result = buildReviewContext({ repo: f.repo, head, from: f.base });
  for (const path of ['src/services/data.ts', 'src/services/firebase.ts', 'src/caller.ts', 'src/embedded/embeddedFirebase.ts']) assert.ok(result.manifest.files.some(f => f.path === path), path);
  assert.match(result.text, /auth.currentUser/);
  assert.doesNotMatch(result.text, /UNCOMMITTED SECRET|DO NOT READ/);
  assert.throws(() => buildReviewContext({ repo: f.repo, head, from: f.base, maxBytes: 10 }), /budget/);
});

test('aliases, explicit JS extensions, runtime barrels and literal dynamic imports resolve; type-only does not', () => {
  const files = new Set(['src/services/firebase.ts', 'shared/types.ts']);
  assert.equal(resolveSource('src/services/a.ts', './firebase.js', files), 'src/services/firebase.ts');
  assert.equal(resolveSource('src/a.ts', '@/services/firebase', files), 'src/services/firebase.ts');
  assert.equal(resolveSource('src/a.ts', '@shared/types', files), 'shared/types.ts');
  assert.deepEqual(sourceImports('src/a.ts', 'import type { A } from "./types"; export type { B } from "./types"; export { load } from "./service"; const x = import("./lazy");').map(e => e.specifier), ['./service', './lazy']);
  assert.deepEqual(sourceImports('index.ts', 'export { a } from "./a"; export { b } from "./b";').map(e => e.specifier), ['./a', './b']);
});

test('tracked source symlinks fail closed instead of reading external source', t => {
  const f = fixture(t);
  symlinkSync('/etc/passwd', join(f.repo, 'src/escape.ts'));
  f.put('src/page.ts', 'import "./escape";');
  const head = f.commit();
  assert.throws(() => buildReviewContext({ repo: f.repo, head, from: f.base }), /symlink/);
});

test('comment-only edits are skipped but every runtime consumer of a changed module is retained', t => {
  const f = fixture(t);
  f.put('src/services/api.ts', 'export function changed() { return 1; }\nexport function stable() { return 1; }');
  f.put('src/relevant.ts', 'import { changed } from "./services/api"; console.log(changed());');
  f.put('src/unrelated.ts', 'import { stable } from "./services/api"; console.log(stable());');
  const base = f.commit();
  f.put('src/services/api.ts', 'export function changed() { return 2; }\nexport function stable() { return 1; }');
  f.put('src/services/data.ts', '// documented ordinary-web fallback\nimport { auth } from "./firebase"; export const load = () => auth.currentUser;');
  const head = f.commit();
  const result = buildReviewContext({ repo: f.repo, head, from: base });
  assert.ok(result.manifest.files.some(f => f.path === 'src/relevant.ts'));
  assert.ok(result.manifest.files.some(f => f.path === 'src/unrelated.ts'));
});

test('new files are explicitly located in the complete diff rather than duplicated in context', t => {
  const f = fixture(t);
  f.put('src/new.ts', 'import { load } from "./services/data"; export const next = load();');
  const head = f.commit();
  const result = buildReviewContext({ repo: f.repo, head, from: f.base });
  assert.equal(result.manifest.files.find(f => f.path === 'src/new.ts').contentLocation, 'diff');
  assert.equal(result.manifest.files.find(f => f.path === 'src/services/data.ts').contentLocation, 'context');
  assert.match(result.text, /auth.currentUser/);
  assert.doesNotMatch(result.text, /--- source: src\/new.ts ---/);
});

test('activating an unchanged local helper includes its existing import dependencies', t => {
  const f = fixture(t);
  f.put('src/page.ts', 'import { load } from "./services/data"; function helper() { return load(); } export const page = () => null;');
  const base = f.commit();
  f.put('src/page.ts', 'import { load } from "./services/data"; function helper() { return load(); } export const page = () => helper();');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  assert.ok(result.manifest.files.some(f => f.path === 'src/services/data.ts'));
  assert.ok(result.manifest.files.some(f => f.path === 'src/services/firebase.ts'));
});

test('test-only changes expand the real subject through its surface and page, with UI boundaries recorded', t => {
  const f = fixture(t);
  f.put('src/entry.ts', 'export { page } from "./surface";');
  f.put('src/surface.ts', 'export { page } from "./page";');
  f.put('src/page.ts', 'import { load } from "./services/data"; import { child } from "./child"; export const page = () => [load(), child];');
  f.put('src/child.tsx', 'export const child = 1;');
  const base = f.commit();
  f.put('src/entry.test.ts', 'import { page } from "./entry"; page();');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  for (const path of ['src/surface.ts', 'src/page.ts', 'src/services/data.ts']) assert.ok(result.manifest.files.some(f => f.path === path), path);
  assert.ok(result.manifest.unexpandedUiBoundaries.includes('src/child.tsx'));
});

test('bounded batches cover every source and keep each caller/callee pair together', t => {
  const f = fixture(t);
  for (let i = 0; i < 20; i++) f.put(`src/services/dep${i}.ts`, `export const value${i} = ${JSON.stringify('x'.repeat(700))};`);
  const base = f.commit();
  f.put('src/page.ts', Array.from({ length: 20 }, (_, i) => `import { value${i} } from "./services/dep${i}";`).join('\n') + '\nexport const page = [value0];');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base, maxBytes: 5500, batches: true });
  assert.ok(result.contexts.length > 1);
  const supplied = result.contexts.map(text => {
    assert.ok(Buffer.byteLength(text) <= 5500);
    return new Set(JSON.parse(text.split('\n')[1]).includedFiles);
  });
  for (let i = 0; i < 20; i++) assert.ok(supplied.some(files => files.has('src/page.ts') && files.has(`src/services/dep${i}.ts`)));
  for (const record of result.manifest.files.filter(record => record.contentLocation === 'context')) assert.ok(supplied.some(files => files.has(record.path)), record.path);
  assert.throws(() => buildReviewContext({ repo: f.repo, head: 'HEAD', from: base, maxBytes: 1000, batches: true }), /budget/);
});


test('inline type specifiers conservatively retain runtime module evaluation', () => {
  assert.deepEqual(sourceImports('src/a.ts', 'import { type A } from "./runtime"; export { type B } from "./side-effect";').map(edge => edge.specifier), ['./runtime', './side-effect']);
});

test('context-only normal web dependencies are distinguished from the actual embedded lint scope', t => {
  const f = fixture(t);
  f.put('eslint-embed-scope.json', JSON.stringify(['src/services/data.ts']));
  const base = f.commit();
  f.put('src/page.ts', 'import { load } from "./services/data"; export const page = load();');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  assert.equal(result.manifest.files.find(f => f.path === 'src/services/data.ts').embeddedReachable, true);
  assert.equal(result.manifest.files.find(f => f.path === 'src/caller.ts').embeddedReachable, false);
  assert.deepEqual(result.manifest.files.find(f => f.path === 'src/page.ts').runtimeDependencies, ['src/services/data.ts']);
  assert.ok(result.manifest.embeddedScopeSha256);
});

test('caller auth helpers and consumers behind re-export barrels are expanded', t => {
  const f = fixture(t);
  f.put('src/services/api.ts', 'export function load() { return 1; }');
  f.put('src/barrel.ts', 'export { load as publicLoad } from "./services/api";');
  f.put('src/consumer.tsx', 'import { publicLoad } from "./barrel"; import { session } from "./account/session"; export const useData = () => publicLoad(session());');
  f.put('src/account/session.ts', 'import { owner } from "./owner"; export const session = () => owner;');
  f.put('src/account/owner.ts', 'export const owner = "named-app";');
  const base = f.commit();
  f.put('src/services/api.ts', 'export function load(services) { return services; }');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  for (const path of ['src/barrel.ts', 'src/consumer.tsx', 'src/account/session.ts', 'src/account/owner.ts']) assert.ok(result.manifest.files.some(f => f.path === path), path);
});


test('constant-template dynamic imports remain execution dependencies', () => {
  assert.deepEqual(sourceImports('src/a.ts', 'const load = () => import(`./service`);').map(edge => edge.specifier), ['./service']);
});


test('unchanged exports that delegate to changed functions retain their consumers', t => {
  const f = fixture(t);
  f.put('src/services/api.ts', 'export function changed() { return 1; } export function stable() { return changed(); }');
  f.put('src/consumer.ts', 'import { stable } from "./services/api"; export const value = stable();');
  const base = f.commit();
  f.put('src/services/api.ts', 'export function changed() { return 2; } export function stable() { return changed(); }');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  assert.ok(result.manifest.files.some(f => f.path === 'src/consumer.ts'));
});

test('an import switch invalidates consumer filtering even when another export body is unchanged', t => {
  const f = fixture(t);
  f.put('src/old.ts', 'export const helper = () => 1;');
  f.put('src/next.ts', 'export const helper = () => 2;');
  f.put('src/services/api.ts', 'import { helper } from "../old"; export const changed = () => 1; export function stable() { return helper(); }');
  f.put('src/consumer.ts', 'import { stable } from "./services/api"; export const value = stable();');
  const base = f.commit();
  f.put('src/services/api.ts', 'import { helper } from "../next"; export const changed = () => 2; export function stable() { return helper(); }');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  for (const path of ['src/consumer.ts', 'src/next.ts']) assert.ok(result.manifest.files.some(f => f.path === path));
});

test('bootstrap imports and nested Firebase mock support are expanded and paired', t => {
  const f = fixture(t);
  f.put('src/main.tsx', 'import { start } from "./startup/auth"; start();');
  f.put('src/startup/auth.ts', 'export const start = () => true;');
  f.put('src/__tests__/mocks/firebaseMockSetup.ts', 'import { fake } from "./firebase"; export const setup = fake;');
  f.put('src/__tests__/mocks/firebase.ts', 'export { fake } from "./state";');
  f.put('src/__tests__/mocks/state.ts', 'export const fake = "ordinary Firebase always initialized";');
  const base = f.commit();
  f.put('src/page.ts', 'export const page = 2;');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base });
  for (const path of ['src/startup/auth.ts', 'src/__tests__/mocks/firebase.ts', 'src/__tests__/mocks/state.ts']) assert.ok(result.manifest.files.some(f => f.path === path), path);
  assert.equal(result.manifest.files.find(f => f.path === 'src/__tests__/mocks/firebase.ts').testSupport, true);
});

test('modified test bodies stay with their imports and mocked implementations in bounded batches', t => {
  const f = fixture(t);
  const mocks = [];
  for (let i = 0; i < 12; i++) {
    f.put(`src/services/mockTarget${i}.ts`, `export const target = ${JSON.stringify('x'.repeat(900))};`);
    mocks.push(`vi.mock("./services/mockTarget${i}", () => ({ target: "hidden implementation" }));`);
  }
  const testBody = 'import { page } from "./page";\n' + mocks.join('\n') + '\npage();';
  f.put('src/page.test.ts', testBody);
  const base = f.commit();
  f.put('src/page.test.ts', testBody + '\npage();');
  const result = buildReviewContext({ repo: f.repo, head: f.commit(), from: base, maxBytes: 8500, batches: true });
  assert.ok(result.contexts.length > 1);
  const included = result.contexts.map(text => new Set(JSON.parse(text.split('\n')[1]).includedFiles));
  for (const path of ['src/page.ts', ...Array.from({ length: 12 }, (_, i) => `src/services/mockTarget${i}.ts`)]) {
    assert.ok(included.some(files => files.has('src/page.test.ts') && files.has(path)), path);
  }
  assert.equal(result.manifest.files.find(file => file.path === 'src/page.test.ts').testMockTargets.length, 12);
});

test('promotion packs a manual once and keeps test patches with their subjects and mocks', t => {
  const f = fixture(t);
  for (const name of ['subject', 'mocked', 'other']) f.put(`src/${name}.ts`, `export const data = "${'x'.repeat(85000)}";`);
  f.put('src/other.test.ts', 'import "./other";');
  const from = f.commit();
  f.put('src/other.test.ts', 'import "./other";\nvoid 1;');
  f.put('src/new.test.ts', 'import "./subject";\nvi.mock("./mocked");');
  f.put('public/web-manual/search-index.json', JSON.stringify('한'.repeat(30000)));
  f.put('src/page.ts', 'export const page = 2;');
  const head = f.commit();
  f.put('metadata', 'promotion');
  const script = fileURLToPath(new URL('./promotion-review-input.mjs', import.meta.url));
  execFileSync(process.execPath, [script, from, head, 'metadata', 'out.json', '150000'], {
    cwd: f.repo, env: { ...process.env, REVIEW_PROMPT_TEXT: 'review' },
  });
  const { reviewBatches } = JSON.parse(readFileSync(join(f.repo, 'out.json'), 'utf8'));
  const patches = file => reviewBatches.filter(input => input.includes(`diff --git a/${file} b/${file}`));
  assert.equal(reviewBatches.length, 4);
  assert.ok(reviewBatches.every(input => Buffer.byteLength(input) <= 150000));
  assert.equal(patches('src/page.ts').length, reviewBatches.length);
  assert.equal(patches('public/web-manual/search-index.json').length, 1);
  assert.equal(patches('src/other.test.ts').length, 1);
  assert.match(patches('src/other.test.ts')[0], /--- source: src\/other.test.ts ---/);
  assert.match(patches('src/other.test.ts')[0], /--- source: src\/other.ts ---/);
  const added = patches('src/new.test.ts');
  for (const file of ['subject', 'mocked']) assert.ok(added.some(input => input.includes(`--- source: src/${file}.ts ---`)));
  for (const input of reviewBatches) {
    const manifest = JSON.parse(input.split('--- related source context ---\n')[1].split('\n')[1]);
    assert.equal(manifest.files.some(record => record.path === 'src/new.test.ts'), added.includes(input));
  }
});

test("shared dependency graph fits the existing limit with complete pair and source coverage", () => {
  let state = 4;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  const costs = new Map([["bootstrap", 1200]]);
  for (let index = 0; index < 80; index++) {
    costs.set(`source${String(index).padStart(2, "0")}`, 1000 + next() % 24000);
  }
  const names = [...costs.keys()].slice(1);
  const groups = names.map(file => new Set([file]));
  for (let index = 0; index < 160; index++) {
    groups.push(new Set([names[next() % 80], names[next() % 80]]));
  }
  const core = new Set(["bootstrap"]);
  const cost = file => costs.get(file);
  const bytes = files => 1000 + [...files].reduce((sum, file) => sum + cost(file), 0);
  const request = { groups, core, cost, bytes, maxBytes: 95000 };
  const chunks = packReviewSourceGroups(request);
  // This graph exhausted the 24-batch cap with the previous packing order.
  assert.ok(chunks.length <= 24);
  for (const chunk of chunks) {
    assert.ok(chunk.has("bootstrap"));
    assert.ok(bytes(chunk) <= request.maxBytes);
  }
  for (const group of groups) {
    assert.ok(chunks.some(chunk => [...group].every(file => chunk.has(file))));
  }
  const normalized = values => values.map(value => [...value].sort());
  assert.deepEqual(normalized(packReviewSourceGroups({ ...request, groups: [...groups].reverse() })), normalized(chunks));
});

test("promotion review covers more than 64 batches while oversized pairs and the shared cap fail closed", () => {
  const core = new Set(["bootstrap"]);
  const cost = file => file === "bootstrap" ? 100 : 700;
  const bytes = files => [...files].reduce((sum, file) => sum + cost(file), 0);
  const request = { core, cost, bytes, maxBytes: 1000 };
  assert.throws(() => packReviewSourceGroups({ ...request, groups: [new Set(["caller", "callee"])] }), /pair exceeds/);
  const groups = Array.from({ length: MAX_REVIEW_BATCHES + 1 }, (_, index) => new Set([`source${index}`]));
  const accepted = packReviewSourceGroups({ ...request, groups: groups.slice(0, MAX_REVIEW_BATCHES) });
  assert.equal(accepted.length, MAX_REVIEW_BATCHES);
  for (const group of groups.slice(0, MAX_REVIEW_BATCHES)) {
    assert.ok(accepted.some(chunk => [...group].every(file => chunk.has(file))));
  }
  assert.ok(MAX_REVIEW_BATCHES >= 70, "a 70-batch promotion review (414368c4..dev) fits under the cap");
  assert.throws(() => packReviewSourceGroups({ ...request, groups }), new RegExp(`more than ${MAX_REVIEW_BATCHES} batches`));
});
