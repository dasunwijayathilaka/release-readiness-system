# Test Plan — Release Readiness Dashboard (Project 10)

## Objective

Prove that the readiness gates are enforced **server-side** and cannot be
bypassed from the UI, that the release lifecycle refuses every illegal move,
that RBAC/CSRF/headers hold on every surface, and that the seeded demo dataset
survives automated QA untouched.

## Scope

**In scope**

- Auth: login/logout/session, deactivated accounts, throttling, directory RBAC
- Security: CSRF (custom header + origin check), auth walls, role gates on every
  mutating route, self-approval and sign-off-withdrawal rules, security headers
- Releases: CRUD, validation (version uniqueness, target-date rule), filters and
  pagination, full detail envelope, transition matrix incl. terminal `released`
- Readiness gates: checklist attribution, production-deploy gating, sign-off
  uniqueness/permissions, the full chain to `released`, frozen-release behaviour
- Blockers: reporting by any role, filters + severity ordering, resolve/reopen
  lifecycle, frozen-release and RBAC refusals
- Dashboard: envelope invariants, per-user counters, at-risk properties
- Browser E2E: the complete lifecycle through the real UI at 1440×900 plus a
  390×844 mobile pass, with console/page-error and unexpected-HTTP accounting
- Production runtime: headers, content types, 401/403 probes, rate limiter

**Out of scope**

- Non-Chromium browsers (see `known-issues.md`)
- Load/performance testing (single-digit users by design)
- Visual regression beyond manual screenshot review

## Strategy

1. **API tests first** (vitest + supertest against a real PostgreSQL test DB):
   every rule is asserted at the layer that owns it — the API — with role
   matrices driven through real sessions. The suite creates all of its own data;
   `global-setup.ts` drops and re-migrates the schema per run, so runs are
   independent and repeatable.
2. **Browser E2E second** (Playwright/Chromium against the **production build**):
   one scripted journey that touches every page and every gate through the UI,
   with two asserted negative probes (self-approval 403, deactivated login 403)
   plus the intentional gate refusals (409s) recorded as expected failures.
   Unique marker artifacts (`E2E<epoch>`) make reruns collision-free; cleanup
   deletes only marker rows and asserts baseline counts afterwards.
3. **Production smoke** (curl against `:3010`): headers, SPA/asset serving,
   401/403 probes, and the login limiter on a pristine process (its store is
   in-memory — probing a process that already served logins would measure the
   leftovers, not the limit).

## Environments

| Item | Value |
| --- | --- |
| API/runtime | `NODE_ENV=production PORT=3010` (E2E runner starts it) |
| Dev DB | `release10_readiness` (seeded; E2E runs against it) |
| Test DB | `release10_readiness_test` (dropped + migrated per suite run) |
| Vite dev | port `5180`, proxying `/api` → `127.0.0.1:3010` |
| Browser | Playwright Chromium (headless), fonts bootstrapped by the runner |
| Tooling | Node 24, npm 11, PostgreSQL 16 (user-space cluster `:55432`) |

## Entry / exit criteria

**Entry**: migrations + seed applied; `npm ci` clean; build exit 0; runner
script executable.

**Exit** (all observed, see `test-results.md`):

- typecheck (server + client): 0 errors; `npm run build` exit 0
- `npm test`: 46/46, ≥3 consecutive green runs
- E2E: 66/66, exit 0, ≥3 consecutive green runs on the final bundle, with
  `consoleErrors: []`, `pageErrors: []`, and only the asserted negative probes
  among HTTP failures
- production smoke: 18/18 checks
- screenshots reviewed by eye (layout defects are the class of bug counts miss)
- `npm audit` 0 vulnerabilities; gitleaks clean on the commit payload;
  dataset restored to exact seed counts

## Risk notes

- The login limiter is shared, in-memory state: the runner restarts the server
  before each E2E run rather than weakening the shipped limit.
- The VM loses processes (PostgreSQL, Playwright cache) across restores; the
  runner and session checklist handle both.
- Test files run in parallel against one test database: assertions are written
  to be self-scoped (created rows, per-user counters, invariants) rather than
  global counts, except where ordering within a scoped filter proves a rule.
