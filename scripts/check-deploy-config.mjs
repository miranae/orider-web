#!/usr/bin/env node
/**
 * Static deploy configuration guard.
 *
 * Catches production regressions that are easy to miss in a normal build:
 * - Firebase Auth popup helper origins missing from CSP.
 * - COOP too strict for Google popup login.
 * - Local deploy guard accidentally removed.
 * - Production deploy workflow no longer tag/environment gated.
 * - Self-hosted deploy jobs accidentally restore or save the shared npm cache.
 */

import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";

function fail(message) {
  console.error(`[check-deploy-config] ${message}`);
  process.exitCode = 1;
}

function requireIncludes(haystack, needle, label) {
  if (!haystack.includes(needle)) fail(`${label} must include ${needle}`);
}

function requireBefore(haystack, before, after, label) {
  const beforeIndex = haystack.indexOf(before);
  const afterIndex = haystack.indexOf(after);
  if (beforeIndex < 0 || afterIndex < 0 || beforeIndex >= afterIndex) {
    fail(`${label} must run ${before} before ${after}`);
  }
}

const firebaseConfig = JSON.parse(readFileSync("firebase.json", "utf8"));
const stageFirebaseConfig = JSON.parse(readFileSync("firebase.stage.json", "utf8"));
const PROD_AI_API_ORIGIN = "https://orider-ai-api-h5zqzw3n4a-du.a.run.app";

/**
 * 크롤러가 링크 미리보기·검색 인덱싱을 받으려면 SPA 폴백보다 **먼저** prerender 로 가야 한다.
 *
 * source 의 `:param` 세그먼트는 Firebase Hosting 이 해석한다 — glob 전용이 아니다. 기존
 * `/:lang/design-system.html` 규칙이 프로덕션에서 동작하는 것으로 확인했다(2026-08):
 *   curl https://orider.co.kr/ko/design-system.html
 *     → <title>Orider Design System</title>, 130KB (SPA 폴백이면 <title>Orider</title> 가 온다)
 * 이 rewrite 들이 빠지면 함수가 배포돼 있어도 아무도 도달하지 못한다 — 실제로 seoPrerender·
 * sitemap 이 배포된 채 호스팅에 연결되지 않아, 공유 카드와 sitemap.xml 이 SPA 셸을
 * 돌려주고 있었다(2026-08).
 */
const CRAWLER_REWRITES = [
  { source: "/sitemap.xml", functionId: "sitemap" },
  { source: "/:lang/activity/:activityId", functionId: "seoPrerender" },
  { source: "/:lang/segment/:segmentId", functionId: "seoPrerender" },
  { source: "/:lang/course/:courseId", functionId: "seoPrerender" },
  { source: "/:lang/event/:eventId", functionId: "seoPrerender" },
  { source: "/:lang/club/:groupId", functionId: "seoPrerender" },
];

function checkCrawlerRewrites(hosting, label, crawlerRewrites = CRAWLER_REWRITES) {
  const rewrites = Array.isArray(hosting.rewrites) ? hosting.rewrites : [];
  const spaFallbackIndex = rewrites.findIndex((rule) => rule.destination === "/index.html");

  for (const expected of crawlerRewrites) {
    const index = rewrites.findIndex((rule) => rule.source === expected.source);
    if (index < 0) {
      fail(`${label} hosting.rewrites must route ${expected.source} to ${expected.functionId}`);
      continue;
    }
    const target = rewrites[index].function;
    const functionId = typeof target === "string" ? target : target?.functionId;
    if (functionId !== expected.functionId) {
      fail(`${label} hosting.rewrites ${expected.source} must target ${expected.functionId}`);
    }
    if (spaFallbackIndex >= 0 && index > spaFallbackIndex) {
      fail(`${label} hosting.rewrites ${expected.source} must come before the SPA fallback`);
    }
  }
}

// 운영에서 뒤에 선언한 헤더가 적용되지 않아 순서와 무관하게 중복을 막는다.
const SYNTHETIC_ID = "qa199synthetic000001";
const NO_STORE_ROUTES = [
  { source: "/*/external-notices/*", buildPath: (lang, id) => `/${lang}/external-notices/${id}` },
  { source: "/*/club/*", buildPath: (lang, id) => `/${lang}/club/${id}` },
  { source: "/*/m/*/*", buildPath: (lang, id) => `/${lang}/m/${id}/${id}` },
];

function checkNoStoreHeaders(hosting, label) {
  const cacheRules = (hosting.headers ?? []).flatMap((rule) => rule.headers
    .filter((header) => header.key.toLowerCase() === "cache-control")
    .map((header) => ({ source: rule.source, value: header.value })));
  const matches = (path, source) => source.startsWith("!")
    ? !matchesGlob(path, source.slice(1))
    : matchesGlob(path, source);
  for (const { source, buildPath } of NO_STORE_ROUTES) {
    for (const lang of ["ko", "en"]) {
      const path = buildPath(lang, SYNTHETIC_ID);
      const rules = cacheRules.filter(rule => matches(path, rule.source));
      if (rules.length !== 1 || rules[0].source !== source || rules[0].value !== "private, no-store") {
        fail(`${label} hosting.headers must set only private, no-store for ${source} (${path})`);
      }
    }
  }
  for (const path of ["/", "/index.html", "/ko/activity/example", "/en/club/example/posts"]) {
    if (!cacheRules.some(rule => rule.value === "no-cache" && matches(path, rule.source))) {
      fail(`${label} hosting.headers must retain no-cache for ${path}`);
    }
  }
}

function checkHostingConfig(hosting, label, aiApiOrigin, stage = false) {
  if (!hosting) {
    fail(`${label} must contain hosting config`);
    return;
  }

  const predeploy = Array.isArray(hosting.predeploy) ? hosting.predeploy.join(" && ") : String(hosting.predeploy ?? "");
  requireIncludes(predeploy, stage ? "scripts/check-isolated-stage.mjs" : "scripts/predeploy-guard.mjs", `${label} hosting.predeploy`);
  requireIncludes(predeploy, "scripts/check-env.mjs", `${label} hosting.predeploy`);
  requireIncludes(predeploy, "scripts/write-runtime-config.mjs", `${label} hosting.predeploy`);

  checkCrawlerRewrites(hosting, label, stage ? [] : CRAWLER_REWRITES);
  if (!stage) checkNoStoreHeaders(hosting, label);
  if (stage) {
    if ((hosting.rewrites ?? []).some(rule => rule.function || rule.run)) fail(`${label} isolated stage must have no server rewrites`);
    // seoPrerender는 운영 번들 URL을 담은 HTML을 반환하므로 stage 상세 URL은 로컬 SPA로 진입한다.
    const detailSources = CRAWLER_REWRITES.filter(rule => rule.functionId === "seoPrerender").map(rule => rule.source);
    for (const rule of hosting.rewrites ?? []) {
      const functionId = typeof rule.function === "string" ? rule.function : rule.function?.functionId;
      if (functionId === "seoPrerender" || detailSources.includes(rule.source)) {
        fail(`${label} detail routes must use the local SPA fallback, not a prerender rewrite: ${rule.source}`);
      }
    }
  }
  for (const expected of (stage ? [] : [
    { source: "/api/v1/**", functionId: "api" },
    { source: "/api/strava/webhook", functionId: "stravaWebhookIngress" },
    { source: "/og-thumbnail/**", functionId: "ogThumbnail" },
  ])) checkCrawlerRewrites(hosting, label, [expected]);

  const globalHeaderRule = hosting.headers?.find((rule) => rule.source === "**");
  if (!globalHeaderRule) {
    fail(`${label} hosting.headers must contain a global ** rule`);
  } else {
    const headerMap = new Map(globalHeaderRule.headers.map((h) => [h.key.toLowerCase(), h.value]));
    const coop = headerMap.get("cross-origin-opener-policy");
    if (coop !== "unsafe-none") {
      fail(`${label} Cross-Origin-Opener-Policy must be unsafe-none for Firebase Google popup auth, got ${coop ?? "<missing>"}`);
    }

    const csp = headerMap.get("content-security-policy") ?? "";
    requireIncludes(csp, "script-src", `${label} Content-Security-Policy`);
    requireIncludes(csp, "https://apis.google.com", `${label} Content-Security-Policy script-src`);
    requireIncludes(csp, "frame-src", `${label} Content-Security-Policy`);
    requireIncludes(csp, "https://*.firebaseapp.com", `${label} Content-Security-Policy frame-src`);
    requireIncludes(csp, "https://www.google.com", `${label} Content-Security-Policy frame-src`);
    requireIncludes(csp, "https://www.recaptcha.net", `${label} Content-Security-Policy frame-src`);
    const connectSrc = csp.split(";").map((directive) => directive.trim())
      .find((directive) => directive === "connect-src" || directive.startsWith("connect-src ")) ?? "";
    // 월드가 코스를 워커로 나누면 /events 와 준비 상태 확인이 하위 호스트로 옮긴다.
    for (const origin of ["https://*.world.orider.co.kr", "wss://*.world.orider.co.kr"]) {
      requireIncludes(connectSrc, origin, `${label} Content-Security-Policy connect-src`);
    }
    if (!stage) {
      requireIncludes(connectSrc, "https://auth.orider.co.kr", `${label} Content-Security-Policy connect-src`);
      requireIncludes(connectSrc, aiApiOrigin, `${label} Content-Security-Policy connect-src`);
    } else {
      requireIncludes(connectSrc, "https://orider.co.kr", `${label} production data REST origin`);
      requireIncludes(connectSrc, PROD_AI_API_ORIGIN, `${label} production data AI origin`);
    }
    if (stage) {
      const productionCsp = firebaseConfig.hosting.headers.find(rule => rule.source === "**").headers.find(header => header.key.toLowerCase() === "content-security-policy").value;
      const directives = new Map(csp.split(";").map(value => value.trim().split(/\s+/)).filter(parts => parts[0]).map(([name, ...sources]) => [name, new Set(sources)]));
      for (const directive of productionCsp.split(";").map(value => value.trim().split(/\s+/)).filter(parts => parts[0])) {
        const [name, ...sources] = directive;
        if (!directives.has(name) || !sources.every(source => directives.get(name).has(source))) fail(`${label} must preserve production CSP directive ${name}`);
      }
      if (connectSrc.split(/\s+/).some(source => ["*", "https:", "http:"].includes(source))) fail(`${label} must not broaden production connect-src`);
    }
  }

  const rewrites = hosting.rewrites ?? [];
  const spaRewriteIndexes = rewrites
    .map((rule, index) => rule.destination === "/index.html" ? index : -1)
    .filter((index) => index >= 0);
  const spaRewriteIndex = spaRewriteIndexes[0] ?? -1;
  const spaRewrite = rewrites[spaRewriteIndex];
  if (spaRewriteIndexes.length !== 1 || spaRewrite?.source !== "!/@(assets)/**") {
    fail(`${label} SPA rewrite must exclude /assets/** so missing chunks return 404 instead of index.html`);
  }
  if (spaRewriteIndex !== rewrites.length - 1) {
    fail(`${label} SPA rewrite must be the final rule so no later catch-all can rewrite missing assets`);
  }
}

checkHostingConfig(firebaseConfig.hosting, "firebase.json", PROD_AI_API_ORIGIN);
checkHostingConfig(stageFirebaseConfig.hosting, "firebase.stage.json", PROD_AI_API_ORIGIN, true);
if (stageFirebaseConfig.hosting?.site !== "orider-dev") {
  fail("firebase.stage.json hosting.site must be orider-dev");
}

const ciWorkflow = readFileSync(".github/workflows/ci.yml", "utf8");
requireIncludes(ciWorkflow, "VITE_MAPBOX_TOKEN: ci-placeholder", "ci.yml placeholder build env");
requireIncludes(ciWorkflow, "VITE_ORIDER_AI_API_BASE: https://coach.example.run.app", "ci.yml placeholder build env");

const deployWorkflow = readFileSync(".github/workflows/deploy.yml", "utf8");
const runtimeConfigWriter = readFileSync("scripts/write-runtime-config.mjs", "utf8");
const envGuard = readFileSync("scripts/check-env.mjs", "utf8");
const hostingRunner = "runs-on: [self-hosted, macOS, ARM64, web-hosting]";
const selfHostedSetupNode = `- uses: actions/setup-node@v6
        with:
          node-version: 24
          package-manager-cache: false`;

function checkSelfHostedSetupNodeCache(workflow, label) {
  requireIncludes(workflow, selfHostedSetupNode, `${label} setup-node cache policy`);
  if (workflow.includes("cache: npm")) {
    fail(`${label} must not restore or save the shared npm cache on the self-hosted runner`);
  }
}

/**
 * canonical 플래그는 배포 환경마다 명시적으로 연결해야 한다. 값이 비면 별도의 동적 검사에서
 * 배포를 막는다. 특히 rollout gate 를 서버 문서 준비 전에 켜면 로그인 소유자의 activityDetail
 * 이 fail-closed 되므로, 암묵적 기본값을 두 방향 어느 쪽으로도 만들지 않는다.
 */
function checkCanonicalRuntimeEnv(workflow, label, variablePrefix = "") {
  const variables = [
    "VITE_TRAINING_DECISION_CANONICAL_ENABLED",
    "VITE_CANONICAL_CONSUMERS_ENABLED",
    "VITE_CANONICAL_WEATHER",
    "VITE_CANONICAL_COURSE",
    "VITE_CANONICAL_MAINTENANCE",
    "VITE_CANONICAL_MILESTONES",
    "VITE_CANONICAL_ROLLOUT_ENABLED",
  ];
  for (const name of variables) {
    requireIncludes(workflow, `${name}: \${{ vars.${variablePrefix}${name} }}`, `${label} canonical env`);
  }
  requireIncludes(workflow, "node scripts/check-canonical-deploy-env.mjs", `${label} canonical env validation`);
  requireBefore(workflow, "node scripts/check-canonical-deploy-env.mjs", "npm ci", `${label} canonical env validation`);
}
requireIncludes(runtimeConfigWriter, '  "mapboxToken",\n  "aiApiBase",', "write-runtime-config required keys");
requireIncludes(runtimeConfigWriter,
  'coachRidePlanRespondV2Enabled: readBoolEnv("VITE_COACH_RIDE_PLAN_RESPOND_V2_ENABLED") ?? false',
  "write-runtime-config Ride Plan respond-v2 default-off flag");
requireIncludes(envGuard, '"VITE_MAPBOX_TOKEN"', "check-env production required keys");
requireIncludes(deployWorkflow, "tags:", "deploy.yml trigger");
requireIncludes(deployWorkflow, '- "v*"', "deploy.yml trigger");
requireIncludes(deployWorkflow, "environment: production", "deploy.yml job");
requireIncludes(deployWorkflow, hostingRunner, "deploy.yml dedicated Hosting runner");
checkSelfHostedSetupNodeCache(deployWorkflow, "deploy.yml");
requireIncludes(deployWorkflow, "fetch-depth: 0", "deploy.yml full history checkout");
requireIncludes(deployWorkflow, "VITE_STRAVA_CLIENT_ID: ${{ secrets.VITE_STRAVA_CLIENT_ID }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_STRAVA_REDIRECT_URI: ${{ vars.VITE_STRAVA_REDIRECT_URI }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_APPCHECK_RECAPTCHA_SITE_KEY: ${{ secrets.VITE_APPCHECK_RECAPTCHA_SITE_KEY }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_MAPBOX_TOKEN: ${{ secrets.VITE_MAPBOX_TOKEN }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_ORIDER_AI_API_BASE: ${{ vars.VITE_ORIDER_AI_API_BASE }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_COACH_PMC_INSIGHT_ENABLED: ${{ vars.VITE_COACH_PMC_INSIGHT_ENABLED }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_COACH_RIDER_INSIGHT_ENABLED: ${{ vars.VITE_COACH_RIDER_INSIGHT_ENABLED }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_COACH_PROGRESS_PLANNER_ENABLED: ${{ vars.VITE_COACH_PROGRESS_PLANNER_ENABLED }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_TRAINING_DECISION_ENABLED: ${{ vars.VITE_TRAINING_DECISION_ENABLED }}", "deploy.yml env");
checkCanonicalRuntimeEnv(deployWorkflow, "deploy.yml");
requireIncludes(deployWorkflow, "VITE_TRAINING_EXECUTION_ENABLED: ${{ vars.VITE_TRAINING_EXECUTION_ENABLED }}", "deploy.yml env");
requireIncludes(deployWorkflow, "VITE_RIDER_WORKOUT_DELIVERY_ENABLED: ${{ vars.VITE_RIDER_WORKOUT_DELIVERY_ENABLED }}", "deploy.yml env");
for (const name of ["TOKEN", "SNAPSHOT", "AI"]) {
  requireIncludes(deployWorkflow, `VITE_COACH_RIDE_PLAN_${name}_ENABLED: \${{ vars.VITE_COACH_RIDE_PLAN_${name}_ENABLED }}`,
    "deploy.yml env");
}
requireIncludes(deployWorkflow, "VITE_COACH_RIDE_PLAN_RESPOND_V2_ENABLED: ${{ vars.VITE_COACH_RIDE_PLAN_RESPOND_V2_ENABLED }}",
  "deploy.yml env");
requireIncludes(deployWorkflow, "npm ci", "deploy.yml dependency install");
requireIncludes(deployWorkflow, "npm run build", "deploy.yml production build");
requireIncludes(deployWorkflow, "node scripts/write-runtime-config.mjs", "deploy.yml runtime config");
requireIncludes(deployWorkflow, "git fetch --no-tags origin main:refs/remotes/origin/main", "deploy.yml main provenance fetch");
requireIncludes(deployWorkflow, "git rev-list -n 1 \"$GITHUB_REF\"", "deploy.yml tagged commit resolution");
requireIncludes(deployWorkflow, "git merge-base --is-ancestor \"$release_sha\" origin/main", "deploy.yml main provenance gate");
requireBefore(deployWorkflow, "git merge-base --is-ancestor \"$release_sha\" origin/main", "npm ci", "deploy.yml main provenance gate");
requireBefore(deployWorkflow, "npm ci", "npm run build", "deploy.yml production build");
requireBefore(deployWorkflow, "npm run build", "      - name: Write production runtime config\n", "deploy.yml built runtime config");
requireIncludes(deployWorkflow, "node scripts/verify-social-callables.mjs", "deploy.yml backend contract gate");
requireIncludes(deployWorkflow, 'vars.VITE_FIREBASE_PROJECT_ID', "deploy.yml backend contract project");
requireIncludes(deployWorkflow, 'vars.VITE_FIREBASE_FUNCTIONS_REGION', "deploy.yml backend contract region");
requireIncludes(deployWorkflow, "SOCIAL_CALLABLES_ACCESS_TOKEN: ${{ steps.auth.outputs.access_token }}", "deploy.yml backend contract credential");
requireBefore(deployWorkflow, "node scripts/verify-social-callables.mjs", "firebase deploy --config", "deploy.yml backend contract gate");
requireIncludes(deployWorkflow, "node scripts/production-hosting-evidence.mjs", "deploy.yml production evidence writer");
requireIncludes(deployWorkflow, "actions/upload-artifact@v4", "deploy.yml production evidence upload");
requireIncludes(deployWorkflow, "attest-production-deployment:", "deploy.yml production evidence attestation job");
requireIncludes(deployWorkflow, "needs: deploy", "deploy.yml production evidence deployment dependency");
requireIncludes(deployWorkflow, "name: production-hosting-evidence-${{ needs.deploy.outputs.release_sha }}-${{ github.run_attempt }}", "deploy.yml rerun-safe production evidence artifact name");
requireIncludes(deployWorkflow, "--commit-sha \"${{ needs.deploy.outputs.release_sha }}\"", "deploy.yml production evidence commit binding");
requireIncludes(deployWorkflow, "--workflow-event \"${{ github.event_name }}\"", "deploy.yml production evidence event binding");
requireIncludes(deployWorkflow, "--workflow-ref \"${{ github.ref }}\"", "deploy.yml production evidence ref binding");
requireIncludes(deployWorkflow, "--workflow-run-id \"$GITHUB_RUN_ID\"", "deploy.yml production evidence run binding");
requireIncludes(deployWorkflow, "--workflow-run-attempt \"$GITHUB_RUN_ATTEMPT\"", "deploy.yml production evidence attempt binding");
requireIncludes(deployWorkflow, "--deployment-environment \"production\"", "deploy.yml production evidence environment binding");
requireIncludes(deployWorkflow, "--deployment-id \"${{ steps.deployment.outputs.deployment_id }}\"", "deploy.yml production evidence deployment binding");
requireIncludes(deployWorkflow, "Resolve successful production deployment", "deploy.yml successful deployment resolver");
requireIncludes(deployWorkflow, ".environment == \"production\"", "deploy.yml production deployment resolver environment");
requireIncludes(deployWorkflow, ".ref == $tag", "deploy.yml production deployment resolver tag");
requireIncludes(deployWorkflow, ".sha == $sha", "deploy.yml production deployment resolver commit");
requireIncludes(deployWorkflow, "if [ \"$state\" = \"success\" ]; then", "deploy.yml production deployment resolver success state");
requireIncludes(deployWorkflow, "--project-id \"${{ vars.VITE_FIREBASE_PROJECT_ID }}\"", "deploy.yml production evidence project binding");
requireIncludes(deployWorkflow, "--site \"miranae-orider-g1\"", "deploy.yml production evidence site binding");
requireIncludes(deployWorkflow, "BUILT_ENTRY_SHA256", "deploy.yml built bundle hash");
requireIncludes(deployWorkflow, "LIVE_ENTRY_SHA256", "deploy.yml live bundle hash");
requireBefore(deployWorkflow, "Verify live deploy (no stale HTML / asset cache intact)", "Write production Hosting evidence", "deploy.yml evidence timing");
requireBefore(deployWorkflow, "Resolve successful production deployment", "Write production Hosting evidence", "deploy.yml successful deployment evidence timing");
if (deployWorkflow.includes("deploy-stage.yml") || deployWorkflow.includes("gh run download") || deployWorkflow.includes("web-dist-")) {
  fail("deploy.yml must build the production artifact without a stage artifact dependency");
}

requireIncludes(deployWorkflow, "vars.ORIDER_FUNCTIONS_TRANSPORT || 'legacy'", "deploy.yml explicit transport default");
requireIncludes(deployWorkflow, "node scripts/prepare-bundled-production.mjs --phase prepare", "deploy.yml normal production flags");
requireIncludes(deployWorkflow, "if: env.ORIDER_FUNCTIONS_TRANSPORT == 'legacy'", "deploy.yml legacy Functions contract scope");
requireIncludes(readFileSync("scripts/prepare-bundled-production.mjs", "utf8"),
  'hosting.hosting.predeploy += " && node scripts/prepare-bundled-production.mjs --phase verify"', "bundled backend deploy-time verification");
requireIncludes(deployWorkflow, "config=firebase.bundled-production.json", "deploy.yml bundled Hosting config");

const stageDeployWorkflow = readFileSync(".github/workflows/deploy-stage.yml", "utf8");
requireIncludes(stageDeployWorkflow, "VITE_MODE: production", "deploy-stage.yml production data profile");
requireIncludes(stageDeployWorkflow, "PRODUCTION_RUNTIME_CONFIG_PATH:", "deploy-stage.yml pinned runtime path");
requireIncludes(stageDeployWorkflow, "node scripts/prepare-production-data-runtime.mjs", "deploy-stage.yml production runtime and CORS gate");
requireBefore(stageDeployWorkflow, "node scripts/prepare-production-data-runtime.mjs", "npm ci", "deploy-stage.yml production runtime pinning");
requireBefore(stageDeployWorkflow, "node scripts/prepare-production-data-runtime.mjs", "node scripts/check-canonical-deploy-env.mjs", "deploy-stage.yml canonical runtime source");
requireIncludes(stageDeployWorkflow, "workflow_dispatch:", "deploy-stage.yml manual trigger");
if (/^  (?:push|pull_request):/m.test(stageDeployWorkflow)) fail("deploy-stage.yml must not automatically deploy merged development code");
requireIncludes(stageDeployWorkflow, "group: deploy-hosting-stage", "deploy-stage.yml shared writer lock");
requireIncludes(stageDeployWorkflow, "cancel-in-progress: false", "deploy-stage.yml serialized writer");
requireIncludes(stageDeployWorkflow, 'if [ "$ORIDER_STAGE_HOSTING_SERIALIZED_WRITES" != true ]; then', "deploy-stage.yml operator contract");
requireBefore(stageDeployWorkflow, 'if [ "$ORIDER_STAGE_HOSTING_SERIALIZED_WRITES" != true ]; then', "google-github-actions/auth", "deploy-stage.yml pre-auth writer contract");
requireIncludes(stageDeployWorkflow, "source_ref:", "deploy-stage.yml explicit source");
requireIncludes(stageDeployWorkflow, "backend_source_sha:", "deploy-stage.yml pinned backend");
requireIncludes(stageDeployWorkflow, "args=(--phase prepare --directory", "deploy-stage.yml bundled preparation");
requireIncludes(stageDeployWorkflow, "default: production", "deploy-stage.yml production parity default");
requireIncludes(stageDeployWorkflow, "node scripts/prepare-bundled-stage.mjs --phase seal", "deploy-stage.yml actual artifact validation");
requireIncludes(stageDeployWorkflow, "environment: stage", "deploy-stage.yml job");
requireIncludes(stageDeployWorkflow, "if: github.event_name == 'workflow_dispatch' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/dev')", "deploy-stage.yml manual source guard");
requireIncludes(stageDeployWorkflow, "runs-on: ubuntu-latest", "deploy-stage.yml disposable runner");
checkSelfHostedSetupNodeCache(stageDeployWorkflow, "deploy-stage.yml");
requireIncludes(stageDeployWorkflow, 'config=firebase.stage.json', "deploy-stage.yml legacy deploy config");
requireIncludes(stageDeployWorkflow, 'config=firebase.bundled-stage.json', "deploy-stage.yml bundled deploy config");
requireIncludes(stageDeployWorkflow, "npm run write:runtime-config", "deploy-stage.yml runtime config");
requireIncludes(stageDeployWorkflow, "--project orider-dev", "deploy-stage.yml development project boundary");
requireIncludes(stageDeployWorkflow, "vars.STAGE_GCP_WORKLOAD_IDENTITY_PROVIDER", "deploy-stage.yml auth");
requireIncludes(stageDeployWorkflow, "vars.STAGE_GCP_SERVICE_ACCOUNT", "deploy-stage.yml auth");
requireIncludes(stageDeployWorkflow, "create_credentials_file: true", "deploy-stage.yml Hosting ADC credential");
requireIncludes(stageDeployWorkflow, "orider-dev.web.app", "deploy-stage.yml verification");
requireIncludes(stageDeployWorkflow, 'cmp -s dist/runtime-config.json "$RUNNER_TEMP/live-runtime-config.json"', "deploy-stage.yml live runtime snapshot verification");
if (stageDeployWorkflow.includes("STAGE_VITE_") || stageDeployWorkflow.includes("verify-stage-analysis-callables.mjs")) {
  fail("deploy-stage.yml must use the pinned production runtime instead of independent stage data/feature settings");
}

if (process.exitCode) process.exit(process.exitCode);
console.log("[check-deploy-config] OK");
