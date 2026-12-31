/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ORIDER_WEB_BUILD?: string;
  /** DEV loopback only: bounded read-only feed content adapter. */
  readonly VITE_ACTIVITY_FEED_CONTENT_PREVIEW_URL?: string;
  readonly VITE_FIREBASE_API_KEY: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string;
  readonly VITE_FIREBASE_PROJECT_ID: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID: string;
  readonly VITE_FIREBASE_APP_ID: string;
  readonly VITE_APPCHECK_RECAPTCHA_SITE_KEY?: string;
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
  readonly VITE_ORIDER_AI_API_BASE?: string;
  readonly VITE_EXTERNAL_MEETING_NOTICES_ENABLED?: string;
  readonly VITE_EXTERNAL_NOTICE_DEPARTURE_ENABLED?: string;
  readonly VITE_CLUB_MEETING_DEPARTURE_DECISION_ENABLED?: string;
  readonly VITE_ACTIVITY_ANALYSIS_EXPANSION_ENABLED?: string;
  readonly VITE_COACH_PMC_INSIGHT_ENABLED?: string;
  readonly VITE_COACH_RIDER_INSIGHT_ENABLED?: string;
  readonly VITE_COACH_PROGRESS_PLANNER_ENABLED?: string;
  readonly VITE_TRAINING_DECISION_ENABLED?: string;
  readonly VITE_TRAINING_EXECUTION_ENABLED?: string;
  readonly VITE_RIDER_WORKOUT_DELIVERY_ENABLED?: string;
  readonly VITE_COACH_RIDE_PLAN_TOKEN_ENABLED?: string;
  readonly VITE_COACH_RIDE_PLAN_SNAPSHOT_ENABLED?: string;
  readonly VITE_COACH_RIDE_PLAN_AI_ENABLED?: string;
  readonly VITE_COACH_RIDE_PLAN_RESPOND_V2_ENABLED?: string;
  readonly VITE_STRAVA_CLIENT_ID: string;
  readonly VITE_STRAVA_REDIRECT_URI: string;
  readonly VITE_SEGMENT_TILES_BASE: string;
  readonly VITE_MAPBOX_TOKEN?: string;
  readonly VITE_ORIDER_PERSONAL_API_BASE?: string;
  readonly VITE_FIREBASE_FUNCTIONS_REGION?: string;
  readonly VITE_FIREBASE_FUNCTIONS_BASE?: string;
  readonly VITE_SOCIAL_AUTH_FUNCTIONS_BASE?: string;
  readonly VITE_SENTRY_DSN?: string;
  readonly VITE_USE_EMULATORS?: string;
  readonly VITE_AUTH_EMULATOR_PORT?: string;
  readonly VITE_FIRESTORE_EMULATOR_PORT?: string;
  readonly VITE_STORAGE_EMULATOR_PORT?: string;
  readonly VITE_FUNCTIONS_EMULATOR_PORT?: string;
  readonly VITE_FIRESTORE_FORCE_LONG_POLLING?: string;
  /** DEV·localhost에서 Strava 요약 미리보기 읽기 요청에만 적용한다. */
  readonly VITE_STRAVA_SUMMARY_PREVIEW_URL?: string;
  readonly VITE_VOICE_API_URL?: string;
  readonly VITE_USE_BUILD_ENV_FALLBACK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
