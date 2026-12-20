import { chromium } from 'playwright';
import { mkdir, writeFile, rename, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { classify, classifyLanding, combinedState, isVerifiedEmptyDiscovery, isFeedApiUrl, isAppCheckUrl, resourceKind, isCompletedListenerCancellation, assertDeploymentCheckpoint } from './production-monitor-lib.mjs';
const appCheckDebugToken = process.env.MONITOR_APP_CHECK_DEBUG_TOKEN;
delete process.env.MONITOR_APP_CHECK_DEBUG_TOKEN;
const base = process.env.PROD_SMOKE_BASE_URL || 'https://orider.co.kr';
const out = resolve(process.env.MONITOR_RESULT_DIR || 'production-monitor-results');
const startedAt = new Date().toISOString();
const runId = startedAt.replace(/[:.]/g, '-');
const dir = join(out, runId);
await mkdir(dir, { recursive: true });
const result = { schemaVersion: 1, startedAt, trigger: process.env.MONITOR_TRIGGER || 'manual', simulation: process.env.MONITOR_SIMULATE || null, runUrl: process.env.GITHUB_ACTIONS ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null, hostingVersion: process.env.MONITOR_HOSTING_VERSION || null, live: [], checks: [] };
if (process.env.MONITOR_RESOLVE_HOSTING === 'true') {
  try {
    const token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const response = await fetch('https://firebasehosting.googleapis.com/v1beta1/sites/miranae-orider-g1/releases?pageSize=1', { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw Error('Hosting metadata read failed');
    const release = (await response.json()).releases?.[0];
    result.hostingVersion = release?.version?.name || null;
    result.hostingRelease = { name: release?.name, releaseTime: release?.releaseTime, observedAt: new Date().toISOString() };
  } catch { result.hostingMetadataError = 'Existing read-only Hosting identity unavailable'; }
}
// No HAR, storage state, response bodies, query strings or rider data are persisted.
const safeUrl = value => { try { const u = new URL(value); return `${u.origin}${u.pathname.replace(/\/activity\/[^/]+/g, '/activity/[redacted]').replace(/\/apps\/[^/]+/g, '/apps/[redacted]')}`; } catch { return '[invalid-url]'; } };
const category = text => /chunk|dynamically imported|module script/i.test(text) ? 'chunk' : /firestore|firebase|permission|unavailable|fetch|network|activity/i.test(text) ? 'api' : 'other';
const productionOrigin = 'https://orider.co.kr';
const exchangeUrl = 'https://content-firebaseappcheck.googleapis.com/v1/projects/miranae-orider-g1/apps/1:289663940841:web:ba08cdae154286e6499878:exchangeDebugToken';
const debugMarker = 'orider-production-monitor';

async function enableMonitorAppCheck(page, onExchangeFailure) {
  await page.route(url => url.origin + url.pathname === exchangeUrl, async route => {
    const request = route.request();
    try {
      if (request.method() !== 'POST' || request.frame() !== page.mainFrame() ||
          new URL(request.frame().url()).origin !== productionOrigin ||
          request.postDataJSON()?.debug_token !== debugMarker) {
        return await route.abort();
      }
      const response = await fetch(request.url(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: productionOrigin },
        body: JSON.stringify({ debug_token: appCheckDebugToken }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      await route.fulfill({
        status: response.status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': productionOrigin },
        body: Buffer.from(await response.arrayBuffer()),
      });
    } catch (error) {
      onExchangeFailure(error.name === 'TimeoutError' ? 'timeout' : 'request-failed');
      await route.abort('failed');
    }
  });
  // The live page sees a marker. Only the monitor process exchanges the registered secret.
  await page.addInitScript(({ origin, marker }) => {
    if (self === top && location.origin === origin) self.FIREBASE_APPCHECK_DEBUG_TOKEN = marker;
  }, { origin: productionOrigin, marker: debugMarker });
}
async function inspectPage(browser, locale, landing) {
  const context = await browser.newContext({ viewport: { width: 393, height: 851 }, locale, serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const check = { locale, at: new Date().toISOString(), httpStatus: null, pageErrors: [], apiErrors: [], dependencyErrors: [], chunkErrors: [], console: [], network: [] };
    if (!landing) Object.assign(check, { rootVisible: false, cards: 0, cardContentVisible: false, emptyVisible: false, verifiedEmpty: false, feedAlert: false });
    const url = new URL(`/${locale}/`, base);
    if (!landing) url.searchParams.set('monitor', runId);
    const destination = new URL(landing ? 'about/' : '', url);
    const matchesDestination = actual => actual.origin === destination.origin && actual.pathname === destination.pathname;
    const documentResponses = new Map();
    const pending = [];
    let collecting = true;
    let navigationStarted;
    let stage = 'entry_preflight';
    const elapsedMs = () => navigationStarted === undefined ? null : Math.round(performance.now() - navigationStarted);
    const observation = check.observation = { navigationStartedAt: null, domContentLoadedMs: null, firstVisible: {}, documents: [] };
    const cardSelector = `a[href^="/${locale}/activity/"]`;
    const emptyText = locale === 'ko' ? '아직 활동이 없어요' : 'No activities yet';
    const feedAlertPattern = /활동|불러|Could not load|activities/i;
    if (appCheckDebugToken) await enableMonitorAppCheck(page, failure => {
      if (collecting) check.dependencyErrors.push({ dependency: 'App Check', phase: 'debug-token-exchange', failure, elapsedMs: elapsedMs() });
    });
    await page.exposeBinding('reportMonitorVisibility', ({ frame }, kind) => {
      if (collecting && navigationStarted !== undefined && frame === page.mainFrame()
          && ['root', 'card', 'empty', 'feed_alert'].includes(kind)) observation.firstVisible[kind] ??= elapsedMs();
    });
    await page.addInitScript(({ cardSelector, emptyText, alertPattern, locale, landing }) => {
      if (self !== top) return;
      const visible = element => {
        if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const alert = new RegExp(alertPattern, 'i');
      window.readMonitorContent = () => {
        if (landing) return {
          documentLanguage: document.documentElement?.lang,
          headingVisible: [...document.querySelectorAll('h1')].some(el => el.textContent.trim() && visible(el)),
          homeLinkVisible: [...document.querySelectorAll('a[href]')].some(el =>
            el.origin === location.origin && el.pathname === `/${locale}/` && visible(el)),
        };
        const root = document.querySelector('#root');
        const inApp = el => !el.closest('#app-loading-shell') && visible(el);
        const loadingShell = root?.querySelector('#app-loading-shell');
        const cards = [...(root?.querySelectorAll(cardSelector) || [])].filter(link => {
          const card = link.closest('article');
          return inApp(link) && visible(card) && card.textContent.trim().length > 20;
        }).length;
        const empty = document.evaluate(`//*[@id="root"]//*[normalize-space()="${emptyText}" and not(*[normalize-space()="${emptyText}"])]`,
          document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE);
        return {
          rootVisible: [...(root?.querySelectorAll('*:not(script, style, template, link, meta)') || [])].some(el => !el.contains(loadingShell) && inApp(el)),
          cards,
          cardContentVisible: cards > 0,
          emptyVisible: Array.from({ length: empty.snapshotLength }, (_, index) => empty.snapshotItem(index)).some(inApp),
          feedAlert: [...document.querySelectorAll('[role="alert"]')].some(el => alert.test(el.textContent) && inApp(el)),
        };
      };
      if (landing) return;
      const observed = new Set();
      const sample = () => {
        const content = window.readMonitorContent();
        for (const [kind, shown] of Object.entries({
          root: content.rootVisible, card: content.cardContentVisible, empty: content.emptyVisible, feed_alert: content.feedAlert,
        })) {
          if (!shown || observed.has(kind)) continue;
          observed.add(kind);
          window.reportMonitorVisibility(kind).catch(() => {});
        }
        if (observed.size < 4) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    }, { cardSelector, emptyText, alertPattern: feedAlertPattern.source, locale, landing });
    page.on('domcontentloaded', () => {
      if (collecting) observation.domContentLoadedMs ??= elapsedMs();
    });
    page.on('framenavigated', frame => {
      if (collecting && frame === page.mainFrame()) observation.documents.push({ url: safeUrl(frame.url()), elapsedMs: elapsedMs() });
    });
    page.on('pageerror', error => {
      if (collecting) check.pageErrors.push({ category: category(error.message), digest: createHash('sha256').update(error.message).digest('hex'), elapsedMs: elapsedMs() });
    });
    function recordFailure(kind, item) {
      if (['application_script', 'unknown_script'].includes(kind)) check.chunkErrors.push(item);
      if (['app_check', 'recaptcha', 'external_script'].includes(kind)) check.dependencyErrors.push(item);
      if (kind === 'feed_api') check.apiErrors.push(item);
    }
    page.on('console', msg => {
      if (!collecting || msg.type() !== 'error') return;
      const message = msg.text();
      const url = msg.location().url;
      const kind = category(message);
      const item = { type: 'error', category: kind, source: safeUrl(url),
        codes: message.match(/(?:appCheck\/[a-z-]+|(?:permission-denied|unauthenticated|unavailable|network-request-failed|recaptcha-error|fetch-status-error)|\b[45]\d{2}\b)/gi) || [],
        digest: createHash('sha256').update(message).digest('hex'), elapsedMs: elapsedMs() };
      check.console.push(item);
      if (kind === 'chunk') {
        const importUrl = message.match(/dynamically imported module:\s*(https?:\/\/[^\s]+)/i)?.[1];
        const classification = resourceKind(importUrl ?? url, base, 'script');
        recordFailure(classification, { ...item, classification });
      } else if (kind === 'api' && (isAppCheckUrl(url) || /appcheck|recaptcha/i.test(message))) {
        check.dependencyErrors.push({ ...item, classification: 'app_check_console' });
      } else if (kind === 'api' && (resourceKind(url, base, 'script') === 'application_script' || isFeedApiUrl(url))) {
        check.apiErrors.push(item);
      }
    });
    page.on('requestfailed', req => {
      if (!collecting) return;
      const url = req.url();
      const type = req.resourceType();
      const failure = req.failure()?.errorText;
      const classification = isCompletedListenerCancellation(url, failure)
        ? 'listener_lifecycle_cancellation' : resourceKind(url, base, type);
      const item = { url: safeUrl(url), failure, type, classification, elapsedMs: elapsedMs() };
      check.network.push(item);
      recordFailure(classification, item);
    });
    page.on('response', response => {
      if (!collecting) return;
      const url = response.url();
      const type = response.request().resourceType();
      const status = response.status();
      const classification = resourceKind(url, base, type);
      const item = { url: safeUrl(url), status, type, classification, elapsedMs: elapsedMs() };
      if (classification || type === 'document' || status >= 400) check.network.push(item);
      if (type === 'document' && response.frame() === page.mainFrame()) {
        documentResponses.set(url, status);
        observation.documents.push({ ...item, event: 'response' });
      }
      if (status >= 400) recordFailure(classification, item);
      if (!landing && new URL(url).pathname.endsWith('/getActivityDiscovery') && response.ok()) pending.push(response.json().then(body => {
        if (!collecting) return;
        check.verifiedEmpty ||= isVerifiedEmptyDiscovery(body);
        if (body.error) check.apiErrors.push({ url: safeUrl(url), error: 'callable error envelope', elapsedMs: elapsedMs() });
      }).catch(() => {
        if (collecting) check.apiErrors.push({ url: safeUrl(url), error: 'invalid JSON', elapsedMs: elapsedMs() });
      }));
    });
    try {
      if (result.simulation === 'chunk') await page.route('**/*.js', route => route.abort('failed'));
      if (result.simulation === 'api') await page.route(url => isFeedApiUrl(url.href), route => route.abort('failed'));
      if (!landing) {
        const html = await context.request.get(url.href, { headers: { 'Cache-Control': 'no-cache' } });
        const entry = (await html.text()).match(/(?:src=["']\/?)(assets\/index-[^"']+\.js)/)?.[1];
        if (entry) {
          const asset = await context.request.get(new URL(entry, base).href);
          if (!asset.ok()) check.chunkErrors.push('live entry HTTP failure');
          result.live.push({ locale, entry, status: asset.status(), sha256: createHash('sha256').update(await asset.body()).digest('hex'), observedAt: new Date().toISOString() });
        } else check.chunkErrors.push('missing live entry');
      }
      const timedOut = promise => promise.then(() => false, error => {
        if (error.name !== 'TimeoutError') throw error;
        return true;
      });
      stage = 'navigation';
      observation.navigationStartedAt = new Date().toISOString();
      navigationStarted = performance.now();
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (landing) {
        stage = 'landing_navigation';
        check.navigationTimedOut = await timedOut(page.waitForURL(matchesDestination, { waitUntil: 'domcontentloaded', timeout: 15000 }));
      } else {
        stage = 'root_wait';
        observation.rootWaitTimedOut = await timedOut(page.waitForFunction(() => window.readMonitorContent?.().rootVisible, null, { timeout: 15000 }));
        stage = 'feed_wait';
        observation.feedWaitTimedOut = await timedOut(page.waitForFunction(() => {
          const content = window.readMonitorContent?.();
          return content && (content.cardContentVisible || content.emptyVisible || content.feedAlert);
        }, null, { timeout: 25000 }));
        await page.waitForTimeout(2000);
      }
      stage = 'final_dom';
      const snapshot = await page.evaluate(() => ({
        url: location.href,
        content: window.readMonitorContent?.(),
      }));
      const finalUrl = new URL(snapshot.url);
      finalUrl.hash = '';
      check.finalUrl = safeUrl(finalUrl.href);
      check.destinationMatches = matchesDestination(finalUrl);
      check.httpStatus = documentResponses.get(finalUrl.href) ?? null;
      Object.assign(check, snapshot.content);
      observation.finalDomMs = elapsedMs();
      stage = 'response_evidence';
      await Promise.allSettled(pending);
      stage = 'completed';
    } catch (error) {
      check.pageErrors.push({ category: 'navigation', message: error.name, stage, elapsedMs: elapsedMs() });
    }
    observation.endedAtStage = stage;
    observation.endedMs = elapsedMs();
    collecting = false; // Closing this isolated context must not change the completed observation.
    check.state = landing ? classifyLanding(check) : classify(check);
    // Mask rider cards before evidence capture. No private account is used.
    if (!check.state.startsWith('healthy')) await page.screenshot({ path: join(dir, `${locale}${landing ? '-landing' : ''}.png`), mask: [page.locator('.mobile-activity-card, .activity-card, article')], timeout: 10000 }).catch(() => {});
    return check;
  } finally {
    await context.close();
  }
}

let browser;
let phase = 'configuration';
try {
  if (appCheckDebugToken && (base !== productionOrigin || result.simulation)) {
    throw new Error('Monitor App Check credentials require the live production check');
  }
  if (process.env.MONITOR_SOURCE_EVIDENCE) {
    phase = 'deployment-checkpoint';
    result.deploymentSource = assertDeploymentCheckpoint(JSON.parse(await readFile(process.env.MONITOR_SOURCE_EVIDENCE, 'utf8')));
  }
  phase = 'browser-launch';
  browser = await chromium.launch({ headless: true, ...(process.env.MONITOR_CHROMIUM_PATH ? { executablePath: process.env.MONITOR_CHROMIUM_PATH } : {}) });
  result.chromiumVersion = browser.version();
  phase = 'browser-checks';
  for (const locale of ['ko', 'en']) {
    const landing = await inspectPage(browser, locale, true);
    const feed = await inspectPage(browser, locale, false);
    const check = { ...feed, landing, feedState: feed.state, state: combinedState(landing.state, feed.state) };
    result.checks.push(check);
    await writeFile(join(dir, `${locale}.json`), JSON.stringify(check, null, 2));
  }
} catch (error) { result.runnerError = { name: error.name, phase, message: 'Monitor infrastructure failure' }; console.error('Monitor infrastructure failure:', phase, error.name); }
finally { await browser?.close(); }
if (new Set(result.live.map(v => v.sha256)).size > 1) result.runnerError = { name: 'LiveVersionChanged', message: 'Live bundle changed during the two-locale check; rerun to obtain one consistent version' };
result.dependencyStatus = result.checks.some(c => c.dependencyErrors.length || c.landing.dependencyErrors.length) ? 'degraded' : 'healthy';
result.completedAt = new Date().toISOString();
result.status = result.checks.length === 2 && result.checks.every(c => c.state?.startsWith('healthy')) && !result.runnerError ? 'healthy' : 'failed';
await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2));
// Simulations never replace the real latest pointer.
const pointer = result.simulation ? 'latest-simulation.json' : 'latest.json';
await writeFile(join(out, `${pointer}.${runId}.tmp`), JSON.stringify({ ...result, evidenceDirectory: dir }, null, 2));
await rename(join(out, `${pointer}.${runId}.tmp`), join(out, pointer));
console.log(JSON.stringify({ status: result.status, dependencyStatus: result.dependencyStatus, completedAt: result.completedAt, result: join(dir, 'result.json'), states: result.checks.map(c => `${c.locale}:${c.state}`) }));
process.exitCode = result.status === 'healthy' ? 0 : 1;
