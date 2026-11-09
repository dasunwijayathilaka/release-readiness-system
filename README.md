<!-- P10 PROFESSIONAL VISUAL INTRO START -->
![Release Readiness System — hero banner](docs/readme/hero-banner.png)

<div align="center">

# Release Readiness System

**From release planning to production sign-off — make shipping decisions visible, accountable, and testable.**

**QA Portfolio · Project 10** · React + TypeScript · Node.js + Express · PostgreSQL

**46 / 46 automated tests passing** · **6 / 6 suites** · **0 npm audit vulnerabilities at last check**

[Explore the screens](#product-showcase) · [Features](#core-capabilities) · [Quality evidence](#quality-assurance) · [Local setup](#local-development) · [Full screenshot gallery](docs/FEATURE_SHOWCASE.md)

</div>

---

## At a glance

Release Readiness is a full-stack, role-aware dashboard for managing software launches. It helps teams plan releases, track required checklist items, surface blockers, collect QA/security/operations sign-offs, and record deployments across environments. Readiness rules protect production actions until the necessary gates are satisfied.

| Release planning | Quality gates | Operational traceability |
| :--- | :--- | :--- |
| Status, version, target date, owner, filters | Required checklists, blockers, sign-offs | Deployment outcomes, activity history, attribution |

## Product showcase

![Release Readiness — dashboard, releases, readiness, blockers, deployments, and users](docs/readme/feature-showcase-collage.png)

**Visuals:** the hero and collage are designed representations of the application. For unaltered UI evidence, see the [13 original screenshots](docs/FEATURE_SHOWCASE.md).

## Core capabilities

| Area | What it demonstrates |
| :--- | :--- |
| **Release dashboard** | Summary cards, status charts, at-risk work, upcoming releases, recent activity |
| **Release lifecycle** | Create, edit, browse, filter, and transition releases with valid state checks |
| **Readiness checklists** | Required tasks, assignees, completion attribution, readiness percentage |
| **Blocker management** | Report, filter by severity/status, resolve with explanation, reopen |
| **Sign-off gates** | QA, security, and operations approvals; no self-approval shortcuts |
| **Deployment history** | Staging, UAT, production records; status, commit reference, outcome |
| **Role-based access** | Administrator, manager, and engineer permissions |
| **Audit history** | Actions tracked against users, releases, and deployment events |

## Quality assurance

| Verification | Last locally observed result |
| :--- | :--- |
| Automated API and business-rule tests | **46 passed / 46 total** across 6 Vitest suites |
| TypeScript type checking | **Passed** |
| Production frontend build | **Passed** |
| Dependency vulnerability audit | **0 reported** at publication check |
| Gitleaks pre-publish scan | **No leaks found** in checked snapshot and initial history |
| Database isolation | Separate development/test database identities with safety guards |
| Browser UI review | Login, dashboard, releases, details, blockers, deployments, and users rendered |

These results document local verification on **9 November 2026**, not a live monitoring dashboard or a claim of permanent security. The 13 original feature screenshots provide additional evidence.

**QA evidence:** [Test plan](docs/test-plan.md) · [Test cases](docs/test-cases.md) · [Test results](docs/test-results.md) · [Bug reports](docs/bug-reports.md) · [Known issues](docs/known-issues.md) · [Security notes](docs/security.md) · [API reference](docs/api.md)

## Architecture and technology

```text
Browser (React + TypeScript + Vite)
           |
           | /api (local dev proxy)
           v
Node.js + Express REST API
           |
  Authentication / authorization
  Release and readiness rules
  Blockers and deployment modules
           |
           v
PostgreSQL (dedicated development and test databases)
```

- **Frontend:** React, TypeScript, Vite, reusable pages and components.
- **Backend:** Node.js, Express, TypeScript, Zod validation.
- **Database:** PostgreSQL migrations, seed/demo data, isolated test database.
- **Tests and security checks:** Vitest, TypeScript, npm audit, Gitleaks.

## Roles and workflow

| Role | Typical responsibilities |
| :--- | :--- |
| **Admin** | User administration, access control, permitted operational views |
| **Manager** | Release coordination, sign-offs, deployment recording, blocker resolution |
| **Engineer** | Assigned checklist work, raising blockers, authorized release views |

A typical path is **Draft → In progress → readiness gates satisfied → approved deployment → Released**, with invalid transitions rejected by the application rules.

## Local development

**Prerequisites:** Node.js, npm, PostgreSQL, and project-specific local configuration. This repository is **private** and the application is intended to be run locally; no hosted production endpoint is supplied here.

1. Install dependencies using `npm ci`.
2. Copy `.env.example` to a private `.env`, then configure `DATABASE_URL`, `TEST_DATABASE_URL`, `SESSION_SECRET`, and a strong `ADMIN_PASSWORD` for local demo seeding.
3. Provision the dedicated PostgreSQL development/test databases and restricted login roles required by `server/db/identity-guard.ts`. The guard checks **database name, login role, 127.0.0.1 and port 5432**; do not point migration, seed, or test commands at an unrelated database.
4. Run development migrations and optional demo seed only after verifying those database identities.
5. Start API and UI in separate terminals.

```powershell
npm ci
npm run typecheck
npm run build
npm run migrate
npm run seed
npm run dev:server
```

In a **second terminal**:

```powershell
npm run dev:client -- --host 127.0.0.1 --strictPort
```

The API defaults to `127.0.0.1:3010`; the UI is configured for `127.0.0.1:5180`. If that port is occupied by another local project, use `--port 5188` for the frontend and keep the backend running.

To run automated tests against the isolated test database:

```powershell
npm test
```

> **Safety:** Tests recreate the configured **test database schema**. Demo seed operations modify only the configured **development database**. Never run these commands against databases containing important data. Keep `.env` private, and never paste local credentials into issues or commits.

## Repository map

```text
client/                React frontend
server/                Express API, business rules, database code, tests
migrations/            PostgreSQL schema migrations
scripts/               Local development and utility scripts
docs/                  QA evidence, API guide, screenshot gallery
docs/readme/           README hero and collage
README.md              Project overview and technical documentation
LICENSE                MIT License
```

## Documentation and license

- [Full 13-image feature gallery](docs/FEATURE_SHOWCASE.md)
- [QA test plan](docs/test-plan.md) and [results](docs/test-results.md)
- [API documentation](docs/api.md) and [security documentation](docs/security.md)
- [MIT License](LICENSE)

---

## Detailed project documentation

<details>
<summary><strong>Expand the original project README (preserved in full)</strong></summary>

<!-- P10 ORIGINAL README PRESERVED BELOW -->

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

</details>
