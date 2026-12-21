// Safe local transport fixtures exercise the complete checker, without changing live data.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const modes = {
  empty: 'healthy_empty',
  'loading-shell': 'boot_error',
  'external-404': 'boot_error',
  'application-404': 'boot_or_chunk_error',
  'application-abort': 'boot_or_chunk_error',
  error: 'api_error',
  malformed: 'unverified_empty',
  transient: 'feed_timeout',
  cards: 'healthy_cards',
  'landing-404': 'landing_http_error',
  'landing-content': 'landing_content_error',
};
const external = createServer((req, res) => {
  if (req.url === '/abort.js') return req.socket.destroy();
  if (req.url === '/pending.js') return;
  if (req.url === '/console.js') {
    res.setHeader('Content-Type', 'text/javascript');
    return res.end('console.error("fixture chunk failure")');
  }
  res.statusCode = 404;
  res.end('');
});
await new Promise(resolve => external.listen(0, '127.0.0.1', resolve));
const externalOrigin = `http://127.0.0.1:${external.address().port}`;

function serveFixture(mode, req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname.split('/')[1];
  res.setHeader('Content-Type', req.url.includes('.js') ? 'text/javascript' : route === 'getActivityDiscovery' ? 'application/json' : 'text/html');
  if (route === 'getActivityDiscovery') return res.end(JSON.stringify(mode === 'error' ? { error: { status: 'UNAVAILABLE' } } : { result: { items: [], exhausted: true, nextCursor: null, totalCount: null, consistency: mode === 'malformed' ? 'invalid' : 'current_authorized_seek_pages', order: 'startTime_desc', includesUndated: false, expiresAt: Date.now() + 60000, scannedCount: 0 } }));
  if (url.pathname.endsWith('/about/')) {
    if (mode === 'landing-404') res.statusCode = 404;
    return res.end(`<html lang="${route}"><h1 ${mode === 'landing-content' ? 'hidden' : ''}>Introduction</h1>
      <a href="/${route}/">Home</a>
      ${mode === 'cards' ? `<script src="${externalOrigin}/abort.js"></script>` : ''}</html>`);
  }
  if (route === 'assets') {
    if (url.pathname.endsWith('/missing.js')) {
      if (mode === 'application-abort') return req.socket.destroy();
      res.statusCode = 404;
      return res.end('');
    }
    if (['empty', 'error', 'malformed'].includes(mode)) return res.end(`fetch('/getActivityDiscovery').then(r=>r.json()).then(()=>{document.querySelector('#root').innerHTML='<main>'+(location.pathname.endsWith('/ko/')?'아직 활동이 없어요':'No activities yet')+'</main>'})`);
    if (['cards', 'transient', 'landing-404', 'landing-content'].includes(mode)) return res.end(`
      const root = document.querySelector('#root');
      const lang = location.pathname.split('/')[1];
      root.innerHTML = '<div hidden><article>A hidden fixture activity <a href="/' + lang + '/activity/hidden">Hidden</a></article></div><div style="display:contents"><main>Feed shell<article>A substantive fixture activity <a href="/' + lang + '/activity/example">Open activity</a></article></main></div>';
      ${mode === 'cards' ? `const pending = document.createElement('script'); pending.src = '${externalOrigin}/pending.js'; document.body.append(pending);` : ''}
      ${mode === 'transient' ? "setTimeout(() => root.querySelector('main article').remove(), 500);" : ''}
    `);
    return res.end('');
  }
  if (!url.searchParams.has('monitor')) {
    return res.end(`<main>Initial home</main><script>setTimeout(() => location.assign('/${route}/about/'), 100)</script>`);
  }
  const externalScripts = mode === 'cards'
    ? `<script src="${externalOrigin}/abort.js"></script><script src="${externalOrigin}/console.js"></script>`
    : mode === 'external-404' ? `<script src="${externalOrigin}/missing.js"></script>` : '';
  const brokenApp = mode.startsWith('application-') ? '<script src="/assets/missing.js"></script>' : '';
  res.end(`<html><body><div id="root">${brokenApp ? '<main>Shell</main>' : mode === 'loading-shell' ? '<div><main id="app-loading-shell">Loading</main></div><main hidden>Hidden</main>' : ''}</div>
    ${['external-404', 'application-404', 'application-abort'].includes(mode) ? '<div role="alert">Fixture notice</div>' : ''}
    <script type="module" src="/assets/index-fixture.js"></script>
    ${externalScripts}${brokenApp}</body></html>`);
}
const output = await mkdtemp(join(tmpdir(), 'orider-monitor-fixtures-'));
try {
  // Keep the same locale paths as production and isolate fixture modes by origin.
  async function verify(mode, state) {
    const fixture = createServer((req, res) => serveFixture(mode, req, res));
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
    try {
      const dir = join(output, mode);
      const child = spawn(process.execPath, ['scripts/production-monitor.mjs'], { stdio: 'inherit', env: {
        ...process.env, PROD_SMOKE_BASE_URL: `http://127.0.0.1:${fixture.address().port}`,
        MONITOR_RESULT_DIR: dir, MONITOR_RESOLVE_HOSTING: 'false', MONITOR_SIMULATE: '',
      } });
      const code = await new Promise(resolve => child.once('exit', resolve));
      const result = JSON.parse(await readFile(join(dir, 'latest.json'), 'utf8'));
      assert.equal(code, state.startsWith('healthy') ? 0 : 1, mode);
      assert.deepEqual(result.checks.map(c => c.state), [state, state], mode);
      for (const check of result.checks) {
        const { observation, landing } = check;
        assert.equal(landing.state, mode.startsWith('landing-') ? state : 'healthy_landing');
        assert.equal(landing.httpStatus, mode === 'landing-404' ? 404 : 200);
        assert.equal(landing.finalUrl.endsWith(`/${check.locale}/about/`), true);
        assert.equal(landing.observation.documents.filter(entry => entry.event === 'response').length, 2);
        if (mode.startsWith('landing-')) assert.equal(check.feedState, 'healthy_cards');
        if (mode === 'loading-shell') {
          assert.equal(check.rootVisible, false);
          assert.equal(observation.firstVisible.root, undefined);
          assert.equal(observation.rootWaitTimedOut, true);
        }
        if (mode === 'cards') {
          assert.equal(check.rootVisible, true);
          assert.equal(observation.rootWaitTimedOut, false);
          assert.ok(Number.isFinite(observation.firstVisible.root));
          assert.equal(check.cards, 1);
          assert.equal(landing.chunkErrors.length, 0);
          assert.ok(landing.dependencyErrors.some(error => error.classification === 'external_script' && error.failure));
        }
        assert.equal(observation.endedAtStage, 'completed');
        assert.ok(Number.isFinite(observation.domContentLoadedMs));
        assert.ok(observation.finalDomMs <= observation.endedMs);
        if (['cards', 'transient'].includes(mode)) {
          assert.ok(Number.isFinite(observation.firstVisible.card));
          assert.ok(observation.firstVisible.card <= observation.finalDomMs);
          assert.equal(check.cardContentVisible, mode === 'cards');
        }
        if (['cards', 'external-404'].includes(mode)) {
          assert.equal(result.dependencyStatus, 'degraded');
          assert.equal(check.chunkErrors.length, 0);
          assert.ok(check.dependencyErrors.some(error => error.classification === 'external_script'
            && (mode === 'cards' ? error.failure : error.status === 404)));
        }
        if (mode === 'cards') {
          assert.ok(check.dependencyErrors.some(error => error.classification === 'external_script' && error.category === 'chunk'));
          assert.ok(!check.network.some(item => item.url.endsWith('/pending.js')));
        }
        if (mode.startsWith('application-')) {
          assert.ok(check.chunkErrors.some(error => error.classification === 'application_script'
            && (mode === 'application-abort' ? error.failure : error.status === 404)));
        }
      }
    } finally { fixture.closeAllConnections(); await new Promise(resolve => fixture.close(resolve)); }
  }
  const scenarios = Object.entries(modes);
  for (let index = 0; index < scenarios.length; index += 3) {
    const results = await Promise.allSettled(scenarios.slice(index, index + 3).map(([mode, state]) => verify(mode, state)));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
  console.log(`PASS: actual checker verifies explicit feed navigation, first render and dependency attribution; evidence ${output}`);
} finally { external.closeAllConnections(); await new Promise(resolve => external.close(resolve)); }
