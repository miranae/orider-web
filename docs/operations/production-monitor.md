# Production feed monitoring

The checker reads anonymous Korean and English home feeds in separate Chromium
contexts. Both the browser and the HTTP entry preflight use the locale home
with a `monitor` query parameter. A bare first visit intentionally redirects to
the introduction. The check reads production without writing data or deploying code. A visible activity
link is required for a populated feed. A normal empty state requires both the
explicit empty UI and a successful, exhausted discovery response matching the
empty contract. A shell, HTTP 200, malformed/error response, loading timeout,
main-application console API error, page exception or failed application script cannot count as success.
The legacy Firestore transport does not have a verified empty contract here;
an empty legacy feed fails closed as `unverified_empty`, rather than concealing
an outage. The local fixture check proves valid empty versus HTTP-200 error
handling; it does not assert production currently has no activities.

## Results and the existing user notification path

`node scripts/production-monitor.mjs` writes a timestamped `result.json`, per-locale
console/network summaries, and masked failure screenshots under
`production-monitor-results/`. `latest.json` is atomically replaced after a real
run. Set `MONITOR_RESULT_DIR` to keep this path stable outside a checkout.
Each result includes Chromium version, live entry asset and SHA-256, locale/card
counts and classified status. The workflow checkout log identifies the checker
commit. Per-locale `observation` records main-frame URLs, DOM readiness, first
visible root/card/empty/error UI, wait timeouts and the final DOM and ending
stages. Timings are elapsed milliseconds since browser navigation started.
The HTTP entry preflight lives in `live`, and browser responses and failures
appear in `network` in the order observed. The final DOM snapshot determines
the render verdict even if a card appeared briefly.

reCAPTCHA and other external script failures, along with App Check request
failures, are retained in `dependencyErrors` and set `dependencyStatus=degraded`.
Script failures on the application origin and chunk console errors of unknown
origin remain in `chunkErrors`. A blocked feed still fails via its request,
error UI, invalid contract or timeout. `runnerError` identifies monitor infrastructure
failure rather than asserting a site outage. `MONITOR_RESOLVE_HOSTING=true` optionally reads the
Hosting release/version using the operator's existing gcloud identity; it creates
no credential and persists no token. CI has no new cloud permission and identifies
the actual live bundle by its asset and digest; `hostingVersion` can be null.

On M4 the parent task reads:

```
cat /Users/kyoungnam/Documents/Codex/2026-10-27/task/production-monitor-results/latest.json
```

A fresh M4 read-only check (use the installed isolated Chromium; no app/server restart):

```sh
MONITOR_RESULT_DIR=/Users/kyoungnam/Documents/Codex/2026-10-27/task/production-monitor-results \
MONITOR_RESOLVE_HOSTING=true \
MONITOR_CHROMIUM_PATH=/Users/kyoungnam/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell \
node /Users/kyoungnam/work/moon/_worktrees/orider-production-monitor-20261027/scripts/production-monitor.mjs
```

The existing parent hourly automation owns user delivery and suppresses repeated
healthy notices. Compare `completedAt`, `simulation`, `status` and live digest;
a stale/missing result is not evidence of current health. Do not start another
check if a fresh result exists for the period. GitHub workflow failure supplies the
existing Actions failure signal, not a newly configured external notification.
A parent must read results and deduplicate incident/recovery transitions.

CI uploads `production-monitor-RUN_ID-ATTEMPT` artifacts from each repository.
The parent can inspect the latest completed `prod-smoke.yml` run in orider-web,
or `production-web-monitor.yml` in orider-g1-web, then download that **exact** run:

```sh
gh run list --repo miranae/orider-web --workflow prod-smoke.yml --limit 5 \
  --json databaseId,conclusion,status,createdAt,url
gh run download RUN_ID --repo miranae/orider-web \
  --name production-monitor-RUN_ID-ATTEMPT --dir /tmp/orider-monitor-RUN_ID
```

Never substitute the latest successful run for a newer failed run. Check artifact
`completedAt` as well as workflow conclusion; install/source-validation failures
may have no checker result and still mean the monitor failed. Do not assume the
local `latest.json` synchronizes CI artifacts automatically.

## Hourly and deployment triggers

`prod-smoke.yml` schedules one read every hour at minute 17 UTC. GitHub scheduled
runs are best effort and can be delayed. The schedule becomes active only when
the workflow is on the default branch and Actions is enabled; a draft/dev merge
alone is not activation and does not deploy Hosting.

A terminal production Hosting attempt can trigger the same checker. The reusable
workflow resolves the exact terminal attempt's **deploy job** `completed_at` through GitHub,
then waits until that timestamp plus 300 seconds, including setup time already
elapsed. A late runner starts immediately and its actual observation time remains
in the result. Only known production tag/fast-deploy sources qualify. The event run ID,
run_attempt, SHA and terminal conclusion must match the attempt-specific run and
job records; latest-attempt endpoints are never used. A dev merge or stage run is
rejected. A successful attempt with an entered apply step is checked. A failed,
cancelled or timed-out attempt is also checked if a known production apply, cohort
transition or retirement step actually started. Pre-apply failures and no-op
attempts record shouldCheck=false and do not open browsers. Recovery steps which
can succeed as an unarmed no-op are not standalone proof of apply. No code from the just-deployed commit is executed by
`workflow_run`; the trusted monitor ref is used.

The reusable workflow checks out an explicit reviewed checker-code SHA; callers
cannot supply executable refs. Cache creation is disabled. The backend companion workflow listens to terminal `Deploy` tag attempts and
`Production backend fast deploy` dispatches. Its immutable public-web workflow
is pinned to a reviewed workflow commit; its checker-code checkout is separately
pinned inside that workflow. It verifies the exact `Build & Deploy to Firebase` or `Execute bounded production plan`
attempt and qualifying step, then waits from that job's immutable completion. It reads the live site in the same
repository job without a cross-repository dispatch credential. These checks can
include backend changes beyond the home feed; there are no dev-merge triggers.
Both PRs must be merged/promoted for their automatic triggers to exist. No live
release was performed to test this wiring; existing real success records plus
clock/negative regressions validate the selector and deadline. First automatic
post-deployment execution remains to be observed after activation.

## Validation and safe failure drills

```
node --test scripts/production-monitor.test.mjs
node scripts/production-monitor-fixture-check.mjs
```

The second command starts its own ephemeral loopback server and runs the actual
checker against valid empty and error-envelope fixtures in both locales. It
never changes the live feed. On M4 set `MONITOR_CHROMIUM_PATH` as above.
`MONITOR_SIMULATE=api` or `chunk` aborts requests only inside the new checker
browser. Store drills in a separate `MONITOR_RESULT_DIR`. Simulation runs write
`latest-simulation.json`, never the real `latest.json`, and must never notify the
user as a production incident. Raw HAR/traces, account state, response bodies,
rider text, query strings and credentials are not saved. Rider articles are
masked in screenshots; existing viewport smoke tracing/screenshots are disabled
to avoid publishing unmasked content as public-repository artifacts.

## Recovery order

Use [the verified 2026-10-27 Hosting recovery record](2026-10-27-public-feed-recovery.md).
Preserve time, live release/version, entry digest and failure evidence first;
then follow the existing authorized operator rollback procedure to a previously
verified finalized Hosting artifact. Confirm that the current incident is in the
web artifact before choosing that recovery; a backend failure needs its existing
backend recovery procedure. The 2026-10-27 successful target was Hosting version
`15a2e4c911516145`, web `429c06a0`, release `1793066989897000`. Revalidate the target
and intervening changes each time instead of treating this historical ID as a
permanent automatic target. Verify anonymous Korean and English cards afterward,
then report recovery and evidence to the user. Do not redeploy the missing API,
release incompatible web code, change App Check/rules, or add automatic rollback
as a monitoring side effect. This PR adds no recovery mutation command.

The backend caller uses the existing `[self-hosted, macOS, ARM64, g1-web]` runner
because private-repository hosted jobs are billing-blocked. It waits for the
existing runner queue without cancelling another job; the five-minute check can
therefore start late. Checkout goes into a unique monitor-only subdirectory and
does not clean or replace the backend deployment checkout. A monitor job can
occupy that runner slot for setup, the remaining deadline wait and browser checks.
The public hourly/web caller uses ubuntu-24.04 (pinned: ubuntu-latest moved to
26.04, where Playwright cannot install chromium). No paid capacity is enabled.

Firestore Listen `net::ERR_ABORTED` lifecycle cancellations remain in network
evidence without becoming API errors. Real transport/HTTP failures still fail.
A cancelled initial load cannot pass without real populated cards or a verified
empty contract. Context cleanup occurs after the observation is frozen.

## Attempt-bound terminal deployment checks

Callers pass the event's run ID, attempt, SHA and conclusion. The resolver reads
`/actions/runs/ID/attempts/N` and its `/jobs`, rejects mixed identities or unfinished
attempts, and freezes the deploy job's `completed_at` plus 300 seconds. A later
rerun cannot move this checkpoint. The checker validates that proof is due and
embeds it in `result.json` as `deploymentSource`, alongside the observed live
bundle. Queue/setup may delay observation; five minutes is a lower bound.

Terminal failure after entering a qualifying production apply/configuration step
gets the same read-only feed check, even if existing rollback later ran. This does
not implement or invoke rollback. A healthy feed after a failed source attempt
means the observed feed is healthy; `sourceConclusion` still records the failed
deployment. The current `getActivityDiscovery` ACTIVE inventory observation is
separate from historical absence and does not prove normal data response contract.

A pre-apply failure produces a source-deployment artifact with `shouldCheck=false`
and no new feed result. The parent must preserve the prior actual observation's
time instead of treating this skipped inspection as fresh health or a missing
result infrastructure failure. Other source-resolution/install failures remain
monitor infrastructure failures. Normal repeated feed checks stay silent.

## App Check blocked automation

`app_check_blocked` means the feed displayed an error with no cards and the
checker observed App Check rejection without an independent feed API error.
It is a failed observation, not a healthy feed or proof that normal user access
is broken. Keep the failed result and its dependency diagnostics. Compare the
same live bundle in an ordinary anonymous browser in both locales; record only
card counts, alert/error presence and bundle hash. Real API errors retain
`api_error` precedence.

The GitHub workflow passes the registered web monitor debug token from
`PRODUCTION_MONITOR_APP_CHECK_DEBUG_TOKEN` only to the feed checker. The checker
exchanges it with Firebase App Check for the production web app, with the raw
token held in the Node process. The browser receives a placeholder and Firebase's
short-lived exchange response. Feed rendering and API responses are evaluated
normally. The optional `MONITOR_APP_CHECK_DEBUG_TOKEN` is accepted for live
production checks only. Without it, a manual local run uses normal browser
attestation.

The viewport check still runs after a failed feed check (unless cancelled or the
source was rejected before apply), preserving an independent diagnostic. The
job remains failed. Changes to the checker require updating the pinned checker
SHA. Changes to the backend caller require updating its independently pinned
reusable workflow reference.
