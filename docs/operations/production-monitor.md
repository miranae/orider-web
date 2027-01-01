# Production landing and feed monitoring

The checker reads the anonymous Korean and English landing and public feed,
using a fresh Chromium context for each visit. A bare locale home
(`/ko/` or `/en/`) must navigate to its same-origin `/{locale}/about/` document.
The final document must return HTTP 200 and show a heading and locale home link
in the expected document language. The static introduction can pass without a
React root or any feed data.

The browser and HTTP entry preflight use the same `/{locale}/?monitor=<runId>`
URL for the public feed. The browser must stay on the expected locale home and
show rendered app content within `#root`. The loading shell and its contents
do not count. A populated feed needs a visible activity link with substantive
card content. An empty feed needs explicit empty UI and a successful, exhausted
discovery response matching the empty contract. Page exceptions and failed
application scripts fail either visit.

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
counts and classified status. Schema version 1 retains two locale checks.
Each check has the existing feed diagnostics, a `feedState`, and a nested
`landing` result with its own network and observation records. The locale
`state` keeps the feed failure when both visits fail, and otherwise reflects the
failed visit or the original `healthy_cards`/`healthy_empty` value. Landing
success is `healthy_landing`. Both visits must pass in both languages for
overall success. Landing failure screenshots use `{locale}-landing.png`. The workflow checkout log identifies the checker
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

The installed M4 supervisor writes its latest result under the application
support directory:

```sh
cat "$HOME/Library/Application Support/ORider/ProductionMonitor/results/latest.json"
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

`prod-smoke.yml` runs after a terminal Hosting deployment and supports manual
dispatch on `main`. The local launchd supervisor runs at minutes 10 and 40.
Merging to `dev` alone does not activate the updated GitHub workflow.

A terminal production deployment attempt can trigger the same checker. The reusable
workflow resolves the exact terminal attempt's **deploy job** `completed_at` through GitHub,
then waits until that timestamp plus 300 seconds, including setup time already
elapsed. A late runner starts immediately and its actual observation time remains
in the result. Known production tag, fast-deploy and shared Functions image sources qualify. The event run ID,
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
Pin the checker checkout to the reviewed code commit in the frontend PR.
After promotion, confirm that `prod-smoke.yml` on `main` resolves that checkout.
The checker recognizes server `deploy-functions-shared-images.yml` dispatches.
For `promote` and `migrate`, it uses the job
`Verify or promote the same bundled topology without rebuilding` and the apply
step `Verify or promote the exact development service topology`. For `recover`,
it uses `Finish the original pending promotion without rebuilding` and
`Recover only the private approved checkpoint`. It selects the production job
that ran and measures the five-minute wait from that job's completion.
`prepare` only prepares development validation and records
`shouldCheck=false`. Failure, cancellation and timeout are checked if the
production apply step was entered.

After the frontend change lands, update the backend caller in its own repository
to subscribe to completion of the shared image workflow and pin the caller to
the reviewed reusable workflow commit. Both updates are required for automatic
monitoring after shared image deployments.

If deployment-triggered runs are missing, review the backend workflow registration
and state on its default branch, and compare its `workflow_run` and manual
history with the source deployment workflows. Release tags alone do not
prove their deployment workflow ran. If the source completed but no monitor
run was created, check Actions configuration and event delivery. If the monitor
run exists, inspect `source-deployment.json` for `shouldCheck`, `outcome`, source
attempt and SHA. For queued or failed runs, check the `g1-web` runner, reusable
workflow access and checkout, and the App Check secret configuration. Validate
the updated backend pin with a manual monitor run and confirm automatic
execution on the next actual production deployment.

For the local supervisor, wait until the current run releases `run.lock`.
Update the checker and library together in
`~/Library/Application Support/ORider/ProductionMonitor` and update their commit
and file hashes in `source-manifest.json` before the next scheduled execution.
Run once via the existing supervisor and verify a fresh `latest.json`, exit
code 0, both `healthy_landing` states, and healthy feed states in both locales.

## Validation and safe failure drills

```
node --test scripts/production-monitor.test.mjs
node scripts/production-monitor-fixture-check.mjs
```

The second command starts its own ephemeral loopback server and runs the actual
checker against landing redirects, populated and empty feeds, and failure fixtures in both locales. It
never changes the live feed. Playwright uses its installed Chromium by default.
Set `MONITOR_CHROMIUM_PATH` to use an existing browser executable.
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
The web caller (`prod-smoke.yml`) uses the reusable workflow default,
`[self-hosted, macOS, ARM64, web-hosting]`. No paid capacity is enabled.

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

## App Check 403 on the web

Use the existing Cloud Run request log for the production web client. In Logs Explorer, filter with

```
resource.type="cloud_run_revision"
resource.labels.service_name="orider-bundle-default-api"
httpRequest.requestMethod="HEAD"
httpRequest.requestUrl=~"/readyz[?]web_ac403=v1_(home|other)_(automation|interaction|unknown)$"
```

The HEAD status reports probe delivery. The marker reports a client-observed Firebase App Check initial 403. Exclude this marker from readiness counts. Group by marker and minute without exporting raw request metadata. Compare with ExchangeRecaptchaEnterpriseToken status counts and known test windows.

- automation indicates WebDriver or HeadlessChrome, even after clicks.
- interaction means this document had user activation or a home link was clicked on the introduction in the last minute without an automation signal.
- unknown covers visits without those signals, including direct visits.

Signals can be spoofed. They cannot prove human identity or authorize access. Never count markers as unique users. The web SDK wrapper samples at most one refusal per tab per 30 minutes, falling back to one per document per 30 minutes when storage is blocked. SDK background exchanges, non-web clients, failed delivery and locally throttled retries may have no marker. No new log sink or Firestore writes are required.
