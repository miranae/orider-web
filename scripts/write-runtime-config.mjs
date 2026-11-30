#!/usr/bin/env node
/**
 * Writes browser-safe runtime config into the built Hosting output.
 *
 * The JS/CSS bundle is promoted from stage to production without rebuilding.
 * Per-environment public provider config lives in this non-hashed JSON file.
 */

import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { checkIsolatedStageConfig } from "./lib/isolated-stage-config.mjs";
import { publicClubEndpoint } from "./lib/public-club-deploy-config.mjs";
import { productionDataConfig } from "./lib/production-data-config.mjs";
import { bundledFunctionsConfig } from "./lib/bundled-functions-config.mjs";
import { stageProductionParityConfig } from "./lib/stage-production-parity.mjs";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const outputPath = resolve(outIndex >= 0 ? args[outIndex + 1] : "dist/runtime-config.json");
const bundledSource = process.env.BUNDLED_RUNTIME_CONFIG_PATH;
const bundledEnvironment = process.env.BUNDLED_FUNCTIONS_ENVIRONMENT;
const bundledRequested = bundledSource !== undefined || bundledEnvironment !== undefined;
if (bundledRequested && (!bundledSource?.trim() || !bundledEnvironment?.trim())) throw new Error("bundled runtime requires both nonempty source and environment");
if (bundledRequested) {
  if (process.env.STAGE_PARITY_PRODUCTION_RUNTIME_PATH || process.env.PRODUCTION_RUNTIME_CONFIG_PATH || args.includes("--production-source")) throw new Error("bundled runtime source cannot be mixed with legacy deployment sources");
  const config = bundledFunctionsConfig(JSON.parse(readFileSync(resolve(bundledSource), "utf8")), bundledEnvironment);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`[write-runtime-config] bundled runtime ${outputPath}`);
  process.exit(0);
}
const stageSource = process.env.STAGE_PARITY_PRODUCTION_RUNTIME_PATH;
if (stageSource && (args.includes("--production-source") || process.env.PRODUCTION_RUNTIME_CONFIG_PATH)) throw new Error("stage parity and production runtime sources are mutually exclusive");
if (stageSource) {
  if (!process.env.STAGE_PARITY_SOURCE_SHA || !process.env.STAGE_PARITY_HOSTING_VERSION) throw new Error("stage parity requires the prepared production SHA and Hosting version");
  const metadata = { sourceSha: process.env.STAGE_PARITY_SOURCE_SHA, hostingVersion: process.env.STAGE_PARITY_HOSTING_VERSION };
  const config = stageProductionParityConfig(JSON.parse(readFileSync(resolve(stageSource), "utf8")), metadata);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`[write-runtime-config] pinned production version with development compute ${outputPath}`);
  process.exit(0);
}
const sourceIndex = args.indexOf("--production-source");
if (sourceIndex >= 0 && (!args[sourceIndex + 1] || args[sourceIndex + 1].startsWith("--"))) throw new Error("--production-source requires a snapshot file");
const productionSource = sourceIndex >= 0 ? args[sourceIndex + 1] : process.env.PRODUCTION_RUNTIME_CONFIG_PATH;
if (productionSource) {
  const config = productionDataConfig(JSON.parse(readFileSync(resolve(productionSource), "utf8")));
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`[write-runtime-config] pinned production-data runtime ${outputPath}`);
  process.exit(0);
}

function readEnv(name) {
  const value = process.env[name];
  return value && value.trim() !== "" ? value : undefined;
}

function readBoolEnv(name) {
  const value = readEnv(name);
  if (value === undefined) return undefined;
  return value === "true";
}

const thumbnailSampleRate = readEnv("VITE_ACTIVITY_THUMBNAIL_SAMPLE_RATE");
const activityThumbnailSampleRate = thumbnailSampleRate === undefined ? undefined : Number(thumbnailSampleRate);
if (activityThumbnailSampleRate !== undefined
  && (!Number.isFinite(activityThumbnailSampleRate) || activityThumbnailSampleRate < 0 || activityThumbnailSampleRate > 1)) {
  throw new Error("invalid VITE_ACTIVITY_THUMBNAIL_SAMPLE_RATE");
}

const config = {
  // 공개 API는 명시한 주소만 사용한다. 원본 Firestore나 운영 주소로 암묵 폴백하지 않는다.
  publicClubApiUrl: publicClubEndpoint(readEnv("VITE_PUBLIC_CLUB_API_URL")),
  firebaseApiKey: readEnv("VITE_FIREBASE_API_KEY"),
  firebaseAuthDomain: readEnv("VITE_FIREBASE_AUTH_DOMAIN"),
  firebaseProjectId: readEnv("VITE_FIREBASE_PROJECT_ID"),
  firebaseStorageBucket: readEnv("VITE_FIREBASE_STORAGE_BUCKET"),
  firebaseMessagingSenderId: readEnv("VITE_FIREBASE_MESSAGING_SENDER_ID"),
  firebaseAppId: readEnv("VITE_FIREBASE_APP_ID"),
  firebaseFunctionsBase: readEnv("VITE_FIREBASE_FUNCTIONS_BASE"),
  socialAuthFunctionsBase: readEnv("VITE_SOCIAL_AUTH_FUNCTIONS_BASE"),
  firebaseFunctionsRegion: readEnv("VITE_FIREBASE_FUNCTIONS_REGION"),
  appCheckRecaptchaSiteKey: readEnv("VITE_APPCHECK_RECAPTCHA_SITE_KEY"),
  stravaClientId: readEnv("VITE_STRAVA_CLIENT_ID"),
  stravaRedirectUri: readEnv("VITE_STRAVA_REDIRECT_URI"),
  segmentTilesBase: readEnv("VITE_SEGMENT_TILES_BASE"),
  mapboxToken: readEnv("VITE_MAPBOX_TOKEN"),
  personalApiBase: readEnv("VITE_ORIDER_PERSONAL_API_BASE"),
  aiApiBase: readEnv("VITE_ORIDER_AI_API_BASE"),
  publicActivityDetailEnabled: readBoolEnv("VITE_PUBLIC_ACTIVITY_DETAIL_ENABLED") ?? false,
  activityAnalysisExpansionEnabled: readBoolEnv("VITE_ACTIVITY_ANALYSIS_EXPANSION_ENABLED") ?? false,
  activitySubscriptionsEnabled: readBoolEnv("VITE_ACTIVITY_SUBSCRIPTIONS_ENABLED") ?? false,
  activitySubscriptionsBackendReady: readBoolEnv("VITE_ACTIVITY_SUBSCRIPTIONS_BACKEND_READY") ?? false,
  trainingAnalysisPeriodsEnabled: readBoolEnv("VITE_TRAINING_ANALYSIS_PERIODS_ENABLED") ?? false,
  coachPmcInsightEnabled: readBoolEnv("VITE_COACH_PMC_INSIGHT_ENABLED") ?? false,
  coachRiderInsightEnabled: readBoolEnv("VITE_COACH_RIDER_INSIGHT_ENABLED") ?? false,
  coachProgressPlannerEnabled: readBoolEnv("VITE_COACH_PROGRESS_PLANNER_ENABLED") ?? false,
  trainingDecisionEnabled: readBoolEnv("VITE_TRAINING_DECISION_ENABLED") ?? false,
  trainingDecisionCanonicalEnabled: readBoolEnv("VITE_TRAINING_DECISION_CANONICAL_ENABLED") ?? false,
  trainingExecutionEnabled: readBoolEnv("VITE_TRAINING_EXECUTION_ENABLED") ?? false,
  riderWorkoutDeliveryEnabled: readBoolEnv("VITE_RIDER_WORKOUT_DELIVERY_ENABLED") ?? false,
  worldAccountSignalsEnabled: readBoolEnv("VITE_WORLD_ACCOUNT_SIGNALS_ENABLED") ?? false,
  worldCourseSignalsEnabled: readBoolEnv("VITE_WORLD_COURSE_SIGNALS_ENABLED") ?? false,
  worldEventViewsEnabled: readBoolEnv("VITE_WORLD_EVENT_VIEWS_ENABLED") ?? false,
  operatorWorldSnapshotsEnabled: readBoolEnv("VITE_OPERATOR_WORLD_SNAPSHOTS_ENABLED") ?? false,
  worldSpectatorSignalsEnabled: readBoolEnv("VITE_WORLD_SPECTATOR_SIGNALS_ENABLED") ?? false,
  worldActivityMapSignalsEnabled: readBoolEnv("VITE_WORLD_ACTIVITY_MAP_SIGNALS_ENABLED") ?? false,
  activityThumbnailSampleRate,
  coachRidePlanTokenEnabled: readBoolEnv("VITE_COACH_RIDE_PLAN_TOKEN_ENABLED") ?? false,
  coachRidePlanSnapshotEnabled: readBoolEnv("VITE_COACH_RIDE_PLAN_SNAPSHOT_ENABLED") ?? false,
  coachRidePlanAiEnabled: readBoolEnv("VITE_COACH_RIDE_PLAN_AI_ENABLED") ?? false,
  coachRidePlanRespondV2Enabled: readBoolEnv("VITE_COACH_RIDE_PLAN_RESPOND_V2_ENABLED") ?? false,
  // 정본 소비 전환 플래그. 런타임이 읽는 이름은 여기서 전부 나와야 한다 — 하나라도 빠지면
  // 배포된 화면은 undefined 를 받아 조용히 꺼진 채로 남는다(write-runtime-config.test.mjs 가 대조).
  canonicalConsumersEnabled: readBoolEnv("VITE_CANONICAL_CONSUMERS_ENABLED") ?? false,
  canonicalWeatherEnabled: readBoolEnv("VITE_CANONICAL_WEATHER") ?? false,
  canonicalCourseEnabled: readBoolEnv("VITE_CANONICAL_COURSE") ?? false,
  canonicalMaintenanceEnabled: readBoolEnv("VITE_CANONICAL_MAINTENANCE") ?? false,
  canonicalMilestonesEnabled: readBoolEnv("VITE_CANONICAL_MILESTONES") ?? false,
  canonicalRolloutEnabled: readBoolEnv("VITE_CANONICAL_ROLLOUT_ENABLED") ?? false,
  sentryDsn: readEnv("VITE_SENTRY_DSN"),
  appEnvironment: readEnv("VITE_MODE") ?? readEnv("MODE") ?? "production",
  useEmulators: readBoolEnv("VITE_USE_EMULATORS"),
};

const required = [
  "firebaseApiKey",
  "firebaseAuthDomain",
  "firebaseProjectId",
  "firebaseAppId",
  "appCheckRecaptchaSiteKey",
  "stravaClientId",
  "stravaRedirectUri",
  "mapboxToken",
  "aiApiBase",
];

const stage = config.appEnvironment === "stage";
const missing = required.filter((key) => !(stage && ["stravaClientId", "stravaRedirectUri", "aiApiBase"].includes(key)) && !config[key]);
if (missing.length > 0) {
  console.error("[write-runtime-config] missing required runtime config:");
  for (const key of missing) console.error(`  - ${key}`);
  process.exit(1);
}

if (stage || config.socialAuthFunctionsBase) checkIsolatedStageConfig(config);

const publicConfig = Object.fromEntries(
  Object.entries(config).filter(([, value]) => value !== undefined && value !== ""),
);

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(publicConfig, null, 2)}\n`);
console.log(`[write-runtime-config] wrote ${outputPath}`);
