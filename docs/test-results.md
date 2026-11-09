# Test Results — Release Readiness Dashboard (Project 10)

All numbers are from captured runs in this session; logs live at the workspace
root (`p10-e2e-run*.txt`) and under `.logs/` (tests/build/audit).

## Typecheck & build

| Check | Result |
| --- | --- |
| `tsc --noEmit -p tsconfig.json` (server) | **0 errors** |
| `tsc --noEmit -p tsconfig.client.json` (client) | **0 errors** |
| `npm run build` (typecheck → server compile → vite) | **exit 0**, ~279 ms |
| Final bundle | `index-DVP1WT2D.js` **315.99 kB** (gzip 94.35) · `index-DjDEI2h0.css` **12.23 kB** (gzip 3.31) |

The E2E runs referenced above are against **this exact bundle** (built after the
last source edit; no rebuilds since).

## Automated tests — `npm test` (vitest, real test database)

| Run | Result |
| --- | --- |
| 1st run (before fixes) | 40/42 — 2 failures, both product/test defects (BUG-001, TEST-001) |
| after fixes | 42/42 green |
| after adding limiter/filter/validation coverage | 45/45 ×4 consecutive |
| after adding user-delete coverage (46 tests) | **46/46 ×3 consecutive** (final state), suite ≈ 9.9 s |

Suite breakdown (final): auth **11** · security **11** · releases **10** ·
readiness gates **5** · blockers **5** · dashboard **4** = **46 passed / 46**,
6/6 files each run (`.logs/test-final2.log`, `.logs/test-stablea.log`,
`.logs/test-stableb.log`).

## Browser E2E — `./run-p10-e2e.sh http://localhost:3010`

| Run | Bundle | Result |
| --- | --- | --- |
| 1 | — | aborted after 6 checks (E2E-001, screenshot extension) |
| 2 | same | 58/66 (stale-banner waits + cleanup status capture) |
| 3 | same | 65/66 (one stale-banner wait) |
| 4–6 | `…BHemAWqj` | **66/66, exit 0 ×3**, `consoleErrors: []`, `pageErrors: []` |
| 7 | `…C2k6MEko` (CSS fixes) | **66/66, exit 0** |
| 8 | same | aborted at 0 checks — PostgreSQL process died (ENV-001), then restarted |
| 9–11 | `…DVP1WT2D` (**final**) | **66/66, exit 0 ×3**, `consoleErrors: []`, `pageErrors: []` |

`failedRequests` on every green run contains **only** the asserted negatives:
`409 …/deployments` (production gate), `409 …/transitions` (ship before the
cut), `403 …/approvals` (self-approval), `403 /api/auth/login` (deactivated
account). The check “only the asserted negative probes hit HTTP errors” passes
each run; a fourth class of failure would fail the suite.

Check distribution: baseline 1 · dashboard 4 · list filters 3 · plan 4 · start+assign 4 ·
engineer 3 · production gate 4 · self-approval 2 · sign-offs+resolve 6 · admin sign-off 1 ·
gates+ship refusal 3 · ship+frozen 10 · filters 3 · role guard 3 · user lifecycle 3 ·
cleanup 7 · mobile 4 · HTTP accounting 1 = **66** (full mapping in `test-cases.md`).

## Production runtime smoke (live `:3010`, 18/18)

- health: `200 {status:"ok", service:"release-readiness"}`
- SPA: `/` and `/releases` → `200 text/html` + `Cache-Control: no-store`
- headers: CSP `script-src 'self'` **without** any script-scoped `unsafe-inline`,
  `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer`, `X-Powered-By` absent
- assets: hashed JS `text/javascript`, CSS `text/css`
- unauth API → **401**; CSRF missing header → **403**; foreign origin → **403**
- login limiter on a **pristine process**: 10×401 then **429**
  (`error.code = rate_limited`), keyed per (IP + email) — a different email on
  the same IP still gets 401/201 normally
- (an initial coarse grep of the whole CSP produced one false alarm — see
  SMOKE-001 in `bug-reports.md`; per-directive probe passes)

## Dataset integrity

After the last E2E run the development database equals the seed exactly:
**5 users · 5 releases (1 draft, 2 in_progress, 1 released, 1 cancelled) ·
16 checklist items · 3 blockers (2 open) · 6 deployments · 5 sign-offs ·
49 trail events** — verified by direct SQL query, confirming self-cleaning.

## Screenshots

13 screenshots in `docs/screenshots/`, all reviewed by eye. The reviews caught
defects the green check-counts could not: BUG-002 (stretched checkbox),
BUG-003 (colliding sub-labels, wrapped dates), E2E-006 (drawer captured
mid-slide). Each fix was re-verified with a fresh E2E run and a new screenshot.

## Hygiene

| Check | Result |
| --- | --- |
| `npm audit` | **0 vulnerabilities** (incl. dev) |
| gitleaks 8.30.1 on the commit payload | **0 findings** (see workspace scan log; canary self-test proves detection works — `github-pat` rule fires on a fresh `ghp_` token, clean files exit 0) |
| secrets | `.env` gitignored (`git check-ignore` verified), `.env.example` placeholders only |
