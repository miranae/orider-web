# Stage Environment

Stage is the development Firebase Hosting site used to check a selected `main`
or `dev` commit before a tagged production release.

- URL: `https://orider-dev.web.app`
- Firebase project and Hosting site: `orider-dev`
- GitHub environment: `stage`
- Deploy workflow: `.github/workflows/deploy-stage.yml` (manual dispatch only)
- Firebase config: `firebase.bundled-stage.json` (generated during the run) for
  `bundled-development`, `firebase.stage.json` for `legacy`

## Deployment Model

Merging to `dev` or `main` does not deploy stage. A maintainer dispatches the
workflow from `main` or `dev` with these inputs:

| Input | Default | Meaning |
|---|---|---|
| `source_ref` | `main` | Branch or SHA to build. It must be contained in `origin/main` or `origin/dev`; a dispatch from `main` only builds that `main` commit. |
| `transport` | `bundled-development` | `bundled-development` or `legacy`. |
| `backend_source_sha` | none | Full SHA of the validated bundled backend. Required for `bundled-development`. |

The run pins the source, prepares the runtime configuration from the live
production public `runtime-config.json`, builds, deploys Hosting only, and then
compares the served entry and runtime with the build. The browser app uses
production Firebase Auth and data; with `bundled-development`, functions and AI
requests go to the development gateway. A failed bundled publication restores
the previous release. See
[Bundled Functions transport](operations/BUNDLED_FUNCTIONS_TRANSPORT.md) for the
transport contract and artifact retention.

Production tags run their own `npm ci` and production-configured build after
the `production` GitHub Environment approval, so a successful stage deployment
is useful validation but not a prerequisite for a tag release. The separate
manual `promote-hosting.yml` workflow does require a verified stage artifact.

## GitHub Environment Values

Variables read by `deploy-stage.yml`:

- `STAGE_GCP_SERVICE_ACCOUNT`
- `STAGE_GCP_WORKLOAD_IDENTITY_PROVIDER`
- `ORIDER_STAGE_HOSTING_SERIALIZED_WRITES` (must be `true`)
- `VITE_PUBLIC_CLUB_API_URL`
- Optional feature values: `VITE_EXTERNAL_MEETING_NOTICES_ENABLED`,
  `VITE_EXTERNAL_NOTICE_DEPARTURE_ENABLED`,
  `VITE_CLUB_MEETING_DEPARTURE_DECISION_ENABLED`,
  `VITE_WORLD_ACCOUNT_SIGNALS_ENABLED`, `VITE_WORLD_COURSE_SIGNALS_ENABLED`,
  `VITE_ACTIVITY_THUMBNAIL_SAMPLE_RATE`

The workflow uses no repository secrets. Firebase web configuration comes from
the production runtime snapshot, not from `STAGE_VITE_*` values.

## External Allowlist Checklist

Stage may build and deploy successfully while OAuth or App Check still fails in
the browser. Because stage uses the production Firebase identity and provider
keys, keep `orider-dev.web.app` allowed in:

- Firebase Authentication authorized domains
- the reCAPTCHA Enterprise site key used by App Check
- the Strava callback proxy's return origins
- HTTP referrer or URL restrictions on the Firebase API key and Mapbox token

## Current Scope

Stage reads and writes production data. Edits and deletions made on stage affect
real user data.

Stage 활동·세그먼트·코스·이벤트 상세 URL은 해당 사이트의 SPA로 직접 진입하며, 운영 번들 URL을 담는 SEO prerender HTML을 참조하지 않습니다.
