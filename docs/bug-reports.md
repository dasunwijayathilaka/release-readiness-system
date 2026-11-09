# Bug Reports — Release Readiness Dashboard (Project 10)

Found by the automated suites, the browser E2E and screenshot review during QA.
All are fixed and re-verified; severities use the portfolio scale
(blocker/major/minor).

## Product defects

### BUG-001 — `POST /api/releases` omitted the readiness block (major)
- **Found by**: first run of `releases.test.ts` (create-shape assertion).
- **Symptom**: the create response returned the raw release row without
  `readiness`, so every other surface (list, detail, transitions) carried gate
  data except the moment of creation — a client rendering the response directly
  would show no gates at all.
- **Fix**: the handler now runs `readinessFor(created.id)` and returns it in the
  `201` payload; test re-asserted the zeroed block.

### BUG-002 — checklist checkbox stretched across the row (minor, visual)
- **Found by**: screenshot review of `release-shipped.png` (the check count was
  already green).
- **Symptom**: the scaffold’s global `input, select, textarea { width: 100% }`
  applied to the checklist’s tickbox, so the checkbox consumed the row and the
  item text collapsed into a ~150px column of ragged wraps.
- **Fix**: `.check-row input[type='checkbox'] { width: auto; flex: 0 0 auto; }`
  plus a flexible text span; re-verified in `engineer-checklist-done.png`.

### BUG-003 — inline sub-labels collided; dates wrapped (minor, visual)
- **Found by**: screenshot review of the dashboard and shipped detail.
- **Symptom**: `span.cell-sub` stayed inline, so the UI rendered
  “Auth Service 3.0v3.0.0” and “approved by Noah ManagerE2E…: reviewed and
  qa approved”; at-risk target dates wrapped mid-date (“2026-10-”/“20”).
- **Fix**: `span.cell-sub { display: block; }` (spans only — `td.cell-sub`
  stays a table cell), plus `.cell-nowrap` on target-date cells.

## Test-side defects (assertions, not product)

### TEST-001 — `makeShippable` never left `draft` (fixed)
The helper drove checklist/sign-offs/deploys but not
`draft → in_progress`, so the subsequent ship hit the transition matrix (409)
instead of the gates. The helper now starts the release first.

### TEST-002 — duplicate-version probe used `version.toUpperCase()` (fixed)
The `releases.version` uniqueness rule is case-sensitive by design, so the
“duplicate” insert actually created a second release (201 instead of 409). The
probe now repeats the exact version.

## Tooling defects (scaffold generator)

### TOOL-001 — role unions written unquoted
`tools/scaffold-project.sh` emitted `export type Role = admin|manager|engineer;`
(no string literals) into both `client/src/auth.tsx` and
`server/modules/auth/types.ts` → `TS2304: Cannot find name 'admin'` on first
typecheck. **Fix**: the generator now interpolates quoted literals
(`'admin' | 'manager' | 'engineer'`); generated files corrected.

### TOOL-002 — `--primary-dark` derived as an 8-digit hex
The generator’s darkening step halved only the last byte and appended it twice
(`#ea580c` → `#ea580606`), producing a near-transparent `#RRGGBBAA` instead of a
darkened colour, so hover states keyed off the token were effectively invisible.
**Fix**: per-byte halving (`#752c06`) in the tool and in this project’s
stylesheet.

## E2E script defects (found by failing runs)

| ID | Symptom | Fix |
| --- | --- | --- |
| E2E-001 | `shot()` wrote paths without `.png` → Playwright aborted with `unsupported mime type "null"` after 5 checks | extension appended in the helper |
| E2E-002 | after an abort, `login()` timed out: the SPA redirects an active session away from `/login` | `login()` signs out first when the topbar still shows “Sign out” |
| E2E-003 | cleanup asserted `del.status === 200` but got `undefined` — `page.evaluate` returned the `Response` object, not a serializable value | evaluate returns `res.status` (the deletes themselves had run) |
| E2E-004 | stale `.alert-success` satisfied `waitForSelector` before the re-render — “release reaches released”, “two areas show as approved” failed spuriously | wait for state (`.badge:has-text("released")`, modal detach) or content (`eventually` on the 2nd sign-off row) |
| E2E-005 | `selectOption({ label: /regex/ })` is not supported by Playwright | fetch the directory via the API and select the assignee by id |
| E2E-006 | mobile drawer screenshot captured mid-slide (labels clipped) — the `width >= 150` check passed during the transition | wait until the drawer is settled on-screen (`x >= -1 && width >= 150`, true width 216px) before asserting and capturing |

## Probe defect (smoke script, not product)

### SMOKE-001 — coarse CSP grep false-positive
The first smoke pass grepped the **whole** CSP for `unsafe-inline` and matched
the intentional `style-src` directive, reporting a failure while `script-src`
was strict. Re-probed per-directive: `script-src 'self'` present, no
`script-src`-scoped `unsafe-inline` — both pass.

## Environment

- **ENV-001** — the PostgreSQL process died mid-session (`ECONNREFUSED
  127.0.0.1:55432` → login 500, E2E run8 aborted at 0 checks; 4th occurrence of
  this VM behaviour). Restarted with `tools/postgres/start.sh` (data intact —
  seed counts unchanged), run9 green 66/66.
- **ENV-002** — Playwright browser binaries were absent on restore →
  `npx playwright install chromium`; the runner script already bootstraps fonts
  and `LD_LIBRARY_PATH`.
