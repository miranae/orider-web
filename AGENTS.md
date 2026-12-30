# Repository Guidelines

Product, development, and operations terms (Korean, English, and code names) follow the Orider [glossary](https://github.com/miranae/orider-doc/blob/main/GLOSSARY.md). User-facing UI wording stays in `src/i18n/glossary.md`.

## Project Structure & Module Organization

Orider Web is a React 19, Vite, and TypeScript frontend. Application code lives in `src/`: pages in `src/pages/`, UI in `src/components/`, hooks in `src/hooks/`, services in `src/services/`, utilities in `src/utils/`, i18n resources in `src/i18n/resources/`, and design tokens in `src/theme/`. Pure shared modules are under `shared/`. Static assets, generated manuals, and public files live in `public/`; source manual content is in `manual-src/`. Unit tests are colocated as `*.test.ts` or `*.test.tsx`. Playwright E2E tests live in `e2e/tests/`.

## Decision Records

Policy and design decisions live in `docs/adr/` (one file per decision, named `YYYY-MM-DD-<slug>.md`). Check the `accepted` records before making a policy or design call; when a decision changes, add a new record in the same PR and mark the old one `superseded by`. Rules and the cross-repository list: `docs/adr/README.md`.

## Build, Test, and Development Commands

- `npm ci`: install locked dependencies.
- `npm run dev`: start the Vite dev server on `http://localhost:5173`.
- `npm run lint`: run ESLint over `src/`.
- `npm run lint:budget`: run ESLint with zero warnings allowed.
- `npm run quality:budget`: check repository quality budgets.
- `npm test`: run Vitest once, then the Node contract tests under `scripts/` (`test:contracts`).
- `npm run build`: validate env, generate manuals, type-check, and build with Vite.
- `npm run e2e`: run Playwright against Firebase Auth/Firestore emulators.
- `scripts/start-work.sh <slug> [--issue N] [--base BRANCH]`: start new work — claims the issue (`scripts/claim-issue.sh`, `wip:sess-N` label) and creates a fresh worktree from `origin/<base>` (**default `dev`**, not `main`) under the monorepo root `_worktrees/`, with `.env`/`node_modules` symlinked. Always start work through this helper.
- `scripts/merge-pr.sh [PR]`: PR merge gate — run it from the PR worktree instead of `gh pr merge`; it runs the checks for the PR target (`dev`: lint, embed isolation, affected tests, contract tests, typecheck; `main`: lint, quality budget, full tests, build), local AI review, merges, releases issue claims, and cleans up the worktree.

For read-only validation use `scripts/merge-pr.sh <PR> --no-merge`. A behind PR needs a precomputed local integration checkout or a branch update. The gate posts no comments and never pushes in this mode.

The shared runner can validate a feature PR into `dev` by setting `MERGE_PR_EXPECTED_HEAD_SHA` (reviewed PR head), `ORIDER_GATE_BASE_SHA` (current dev commit), and `ORIDER_GATE_TREE_SHA` (checked-out integration **commit**). The checkout must be the PR head containing dev, or an exact clean merge with parents dev and PR head in that order. Keep promotions and `sync/promotion-*` on the regular path. If the base changes, recompute the integration before retrying.

## Coding Style & Naming Conventions

Use TypeScript and functional React components. Keep component files in PascalCase, hooks named `useThing.ts`, and utility modules in camelCase. Follow the existing two-space indentation style. Prefer design-system components and tokens from `src/theme/`; ESLint flags Tailwind token bypasses, inline pixel spacing, hard-coded hex colors, and deprecated `rd*` classes. Use aliases such as `@shared` for shared modules.

### Shared control and chart appearance

Before changing cards, sections, tables, buttons, map controls or charts, consult `src/theme/components/README.md` and the live React catalogue at `/design-system-controls.html`. The visual baseline is Apple Human Interface Guidelines with ORider brand accent, as defined in `src/theme/README.md`; apply the shared system typography, control anatomy and states rather than inventing per-screen styles. Shared appearance belongs in `src/theme/components/`; feature code owns data, callbacks, camera operations and domain calculations. Use the documented component props instead of overriding `.ds-*` selectors or adding page-specific button variants. Existing legacy overrides are recorded by the design-system ownership check; do not expand that baseline to bypass a failed check. Add or revise the shared component and catalogue when a new presentation is needed.

## Testing Guidelines

Use Vitest with Testing Library for unit and component tests. Name tests after the module under test, for example `ActivityPage.test.tsx` or `exportGpx.test.ts`. Put broad integration flows in `e2e/tests/`; Playwright runs desktop and mobile projects and starts Vite on port `5174`. Add tests for behavior changes, pure utility logic, and user-visible flows.

Keep reusable test data in `src/__tests__/fixtures/`; importing a `*.test` or `*.spec` module registers its cases again in every consumer and is blocked by ESLint. `vitest.node-tests.json` is the reviewed allowlist for pure calculations and file contracts that run without DOM or global mocks. Add a suite only after checking its dependencies and running it in the `node` project; other suites retain the `dom` project and its Firebase/i18n/React setup.

Test observable behavior, boundaries and unique regressions. Avoid tests that freeze JSX/import/class/handler spelling, exact cosmetic CSS or copy when lint, types and representative behavior already cover the concern; do not create a separate test file for each styling or wording patch. Remove such implementation snapshots instead of replacing each with another test.

Use the smallest DOM fixture that reaches the behavior's actual branch. Check collection limits with pure validation tests rather than repeatedly rendering a limit-sized populated screen. Keep representative UI journeys; avoid full renders for equivalent text, formatting or data permutations already covered by pure tests. Use direct change events for setup data, retaining real typing and keyboard events when that interaction is the behavior under test.

## Commit & Pull Request Guidelines

Use focused branches and Conventional Commit-style subjects where possible, such as `fix: close public release security gates` or `docs: clarify creator hub recipe usage`. Signing commits with `git commit -s` for DCO is recommended; the `DCO` check still runs but no longer blocks merging.

**PR base**: feature PRs target `dev`, never `main` (`gh pr create --base dev`). `main-promote-guard.yml` and `scripts/merge-pr.sh` reject any PR to `main` whose head is not `dev` (batch promotion), `promote/snapshot-*` (batch promotion of one fixed dev commit, created by `scripts/start-promotion-snapshot.sh` so later dev merges do not restart the gate) or `hotfix/*` (single urgent fix). After a snapshot promotion merges, no sync PR is needed while merging `main` into `dev` leaves the `dev` tree unchanged (the next snapshot links the ancestry with `--align-fe`). `merge-pr.sh` opens a `sync/*` PR into `dev` only when `main` does not merge as a no-op; merge that one with `merge-pr.sh` before the next promotion ([details](docs/development/LINEAR_RELEASE_SYNC.md)). Merge through `scripts/merge-pr.sh` from the PR worktree — do not call `gh pr merge` directly. Note that merging to `dev` enrolls the change in the next `dev`→`main` promotion, so work that must control its own release timing belongs on a separate long-lived branch instead. Before opening a PR, run relevant checks, usually `npm run lint:budget`, `npm run quality:budget`, `npm test`, and `npm run build`. PRs should describe scope, link issues, include UI screenshots, and note routes, locale, viewport, or data state needed for review.

For `main` promotions, follow the [promotion timing policy](docs/BRANCHING.md#main-승격-시간-정책) for scope, parallel checks, and reuse of recorded results.

## Security & Configuration Tips

Do not commit `.env`, tokens, production exports, service accounts, private user data, or screenshots with sensitive ride details. Browser-exposed `VITE_*` Firebase, Mapbox, Strava, and App Check values are public config, but authorization belongs in backend services and Firebase rules.
