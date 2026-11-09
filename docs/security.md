# Security Notes — Release Readiness Dashboard (Project 10)

## Authentication & sessions

- Passwords: **scrypt** (`lib/password.ts`, per-user salt) with a dummy verify
  on unknown emails — unknown email and wrong password are indistinguishable
  (`401` for both), so account existence does not leak.
- Sessions: random token stored **hashed** (`sessions.token_hash`); the
  `release10_sid` cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in
  production, 7-day expiry; `last_seen_at` refreshed at most every 5 minutes.
- `attachUser` resolves the cookie server-side on every request and only ever
  reads `u.id/role` from the database — nothing identity-bearing is trusted from
  the client. Deactivating a user deletes their sessions immediately.
- Login throttling: **10 attempts / 15 min per (IP + email)** → `429
  rate_limited`; the key includes the email so one account's lockout does not
  block others from the same IP (verified by probe).
- API limiter: 600 requests/min per IP (test envs disable both).

## CSRF

Two independent layers on every mutating `/api` request (`middleware/security.ts`):

1. `X-Requested-With: XMLHttpRequest` must be present — cross-site forms cannot
   set it (and the CORS allowlist refuses the preflight for foreign origins) →
   otherwise `403 Missing X-Requested-With header`.
2. An `Origin`, when present, must match the request `Host` → otherwise
   `403 Cross-origin request blocked`.

CORS is an explicit allowlist with credentials; unknown origins receive no CORS
headers at all.

## Authorisation (RBAC)

Role gates are **route-level middleware**, evaluated before id lookup, so an
engineer probing well-formed unknown ids gets `403` for every id (no existence
oracle).

| Surface | engineer | manager | admin |
| --- | --- | --- | --- |
| read releases/board/blockers/deploys/dashboard | ✔ | ✔ | ✔ |
| tick checklist items, raise blockers | ✔ | ✔ | ✔ |
| plan/edit/delete releases, transitions | ✖ | ✔ | ✔ |
| add/remove checklist items, record deployments | ✖ | ✔ | ✔ |
| resolve/reopen blockers, sign-offs | ✖ | ✔ | ✔ |
| sign off **your own** release | — | ✖ (403) | ✖ (403) |
| withdraw **someone else's** sign-off | ✖ | ✖ | ✔ |
| user directory (`GET /users`) | ✖ | ✔ | ✔ |
| create/edit/deactivate/delete users | ✖ | ✖ | ✔ |
| delete own account / change own role | — | — | ✖ (400) |

## Readiness gates as security-relevant invariants

Readiness is recomputed from the database on every use — the client only ever
displays it:

- **production deployment** requires checklist + blockers + sign-offs green,
  else `409` with the exact `reasons` (nothing client-side can bypass — the API
  refuses regardless of what the browser sends);
- **`released`** additionally requires a succeeded production deployment;
- transitions run inside a transaction with `SELECT … FOR UPDATE`, so racing
  “ship” requests yield exactly one winner;
- a `released`/`cancelled` release is frozen: content, blockers, deploys and
  sign-offs all answer `409`;
- sign-offs are unique per area at the schema level (`UNIQUE (release_id, area)`)
  — the 409 comes from the database, not just the handler.

## Input validation & data integrity

- Every body/query/param goes through **zod** (`lib/validate.ts`) → `400` with
  per-field details; DB `CHECK` constraints back the same rules (statuses,
  severities, version format, resolved-needs-resolution, done-needs-timestamp).
- Parameterised SQL everywhere; ids are UUIDs validated before use.
- Body limit 100 kB → `413`; error responses never expose internals
  (unexpected errors are logged server-side as `500 internal_error`).

## Headers (helmet, production)

```
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self';
  base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'
X-Content-Type-Options: nosniff · Referrer-Policy: no-referrer · X-Powered-By: (absent)
```

`style-src` keeps `'unsafe-inline'` because the SPA uses inline `style`
attributes (progress widths, layout tweaks); scripts never run inline
(`script-src 'self'` only in production; the dev-only `'unsafe-inline'` exists
solely for the Vite dev client and is excluded in `NODE_ENV=production`).

## Secrets

- `.env` is gitignored (verified with `git check-ignore`); `.env.example` holds
  placeholders only. The commit payload is scanned with gitleaks (canary
  self-test confirms detection works).
- No platform credentials or tokens in the repo; the session secret is
  provided out-of-band.

## Verified by

11 security tests + 46 total (`npm test`), the E2E's asserted negative probes
(403/409), and the 18-check production smoke — see `test-results.md`.
