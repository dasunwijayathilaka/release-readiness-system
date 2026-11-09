# Release Readiness Dashboard (Portfolio Project 10)

A full-stack release management board: plan releases, work a readiness checklist,
clear blockers, collect sign-offs across three areas, record deployments — and
ship only when every gate is green. Readiness is **computed server-side on every
read**, never trusted from the browser.

- **Stack**: React 19 + Vite (SPA) · Express 5 + TypeScript · PostgreSQL 16 · zod
- **Ports**: API `3010` (production serves the SPA from the same port), Vite dev `5180`
- **Database**: `release10_readiness` (tests: `release10_readiness_test`)
- **Session cookie**: `release10_sid` (HttpOnly, SameSite=Lax, Secure in production)

## The readiness model

A release moves `draft → in_progress → released` (terminal), with `cancelled`
reachable from either open state and reopenable back to `draft`. Anything else —
including same-status moves — is a **409**.

| Gate | Rule |
| --- | --- |
| Checklist | every **required** item is done |
| Blockers | no blocker is still `open` |
| Sign-offs | `qa`, `security` and `ops` have each recorded an approval |
| Production deploy | at least one **succeeded** production deployment |

The first three gates are what a **production deployment** demands (409 with a
`reasons` array otherwise). The `released` transition demands all four — try to
ship early and the API answers `Release is not ready to ship` with the exact
outstanding reasons, which the UI surfaces verbatim.

Other server-enforced rules: a `released`/`cancelled` release is frozen to
content changes (409); you cannot approve a release you own (403); only the
original sign-off holder or an admin can withdraw a sign-off (403); blockers
require a written resolution to resolve (400); versions are unique (409); target
dates cannot be in the past (400).

## Roles

| Role | Can do |
| --- | --- |
| **engineer** | read everything, tick checklist items, raise blockers |
| **manager** | all of the above + plan/edit releases, run transitions, add/remove checklist items, record deployments, sign off (not own release), resolve/reopen blockers |
| **admin** | all of the above + user management (create/edit/deactivate/delete) and withdrawing anyone's sign-off |

## Quick start

```bash
npm ci                      # install (package-lock.json is authoritative)
cp .env.example .env        # then fill DATABASE_URL / TEST_DATABASE_URL / SESSION_SECRET
npm run migrate             # apply migrations/0001_init.sql
npm run seed                # idempotent demo data
npm run dev                 # API (tsx watch) + Vite dev server with proxy
```

Production build and run:

```bash
npm run build               # typecheck → compile server to dist/ → vite build
NODE_ENV=production PORT=3010 npm start
```

## Tests

```bash
npm test                    # 46 tests, 6 suites, ~10s — against TEST_DATABASE_URL
./run-p10-e2e.sh http://localhost:3010   # 66-check browser E2E (Playwright/Chromium)
```

`npm test` recreates the test schema (drop + migrate) before the suite; the test
suite creates all of its own data. The E2E runner restarts the production
process first (the login limiter's store is in-memory — the shipped limit stays
strict), bootstraps fonts, starts a fresh server on `:3010`, runs
`scripts/e2e-ui.mjs` and self-cleans: it deletes only its own marker rows and
asserts the seeded dataset survives untouched.

## Demo accounts (password `LocalDemo!2026`)

| Email | Role |
| --- | --- |
| `admin@release.local` | admin (Avery Admin) |
| `maya@release.local` | manager (Maya Manager) |
| `noah@release.local` | manager (Noah Manager) |
| `riley@release.local` | engineer (Riley Engineer) |
| `quinn@release.local` | engineer (Quinn Engineer) |

Seeded dataset: 5 releases (1 draft, 2 in progress, 1 released, 1 cancelled) ·
16 checklist items · 3 blockers (2 open) · 6 deployments · 5 sign-offs ·
49 trail events.

## Screenshots (`docs/screenshots/`, captured by the E2E run)

| File | Shows |
| --- | --- |
| `manager-dashboard.png` | stats, status/severity donuts, at-risk table with gate reasons, upcoming with readiness bars |
| `releases-list.png` | filters (deep-linked status), readiness bars |
| `release-detail-fresh.png` | a fresh release: not shippable, reasons spelled out |
| `engineer-checklist-done.png` | engineer ticking an assigned item, attribution shown |
| `production-gate-refused.png` | production deploy refused with the gate reasons in the modal |
| `self-approval-refused.png` | owner trying to sign off their own release → 403 |
| `blockers-resolved.png` | blocker board with the resolved entry + resolution |
| `ship-refused.png` | ship refused until a succeeded production cut exists |
| `release-shipped.png` | released state: all gates green, frozen actions, full trail |
| `deployments-filtered.png` | deployment history filtered to succeeded production |
| `admin-users.png` | admin creating/deactivating an account |
| `login-refused.png` | deactivated account refused at login (403) |
| `mobile-nav.png` | 390×844 off-canvas drawer, no horizontal overflow |

## Documentation

- [`docs/api.md`](docs/api.md) — every endpoint, params, status codes
- [`docs/test-plan.md`](docs/test-plan.md) — scope, strategy, environments
- [`docs/test-cases.md`](docs/test-cases.md) — unit + E2E case inventory
- [`docs/test-results.md`](docs/test-results.md) — captured run results
- [`docs/bug-reports.md`](docs/bug-reports.md) — defects found and fixed during QA
- [`docs/security.md`](docs/security.md) — authn/z, CSRF, headers, limits, gates
- [`docs/known-issues.md`](docs/known-issues.md) — accepted limitations

## Project layout

```
server/            Express app (config, middleware, modules, db, tests)
  modules/         auth · releases (incl. checklist/deployments/sign-offs) · blockers · dashboard
  tests/           6 vitest suites (helpers + auth/security/releases/gates/blockers/dashboard)
client/src/        React SPA (pages, components, api/auth/types, styles)
migrations/        0001_init.sql — schema + DB-level invariants
scripts/           e2e-ui.mjs (Playwright suite), dev.mjs, shoot.mjs
docs/              QA documentation + screenshots
```

## Feature Showcase

Explore the [Release Readiness feature gallery](docs/FEATURE_SHOWCASE.md),
including dashboards, release gates, blockers, deployments, access control,
and responsive UI screenshots.

## License

This project is distributed under the [MIT License](LICENSE).
