# API Reference — Release Readiness Dashboard

Base URL: `http://localhost:3010/api` · All responses are JSON envelopes:
success `{ "data": ... }`, lists `{ "data": [...], "meta": { page, pageSize, total, totalPages } }`,
errors `{ "error": { "code", "message", "details"? } }`.

Every **mutating** request must carry `X-Requested-With: XMLHttpRequest` (CSRF),
and an `Origin`, when present, must match the request host. Session auth uses the
`release10_sid` cookie.

## Auth & users — `/api/auth`

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/login` | public | `{email, password}` → `201` + SafeUser + cookie. `401` bad credentials (identical for unknown email), `403` deactivated account, `429` after 10 failures per (IP + email) in 15 min |
| POST | `/logout` | any | deletes the session, clears the cookie → `200` |
| GET | `/me` | signed-in | `200` SafeUser, `401` otherwise |
| GET | `/users` | manager, admin | directory (SafeUser + `isActive`) — managers pick assignees from it; engineers get `403` |
| POST | `/users` | admin | create `{email, password≥8, displayName, role}` → `201`; duplicate email `409` |
| PATCH | `/users/:id` | admin | `{displayName?, role?, isActive?, password?}`; self-deactivate/self-re-role → `400`; `isActive:false` also drops the user's sessions |
| DELETE | `/users/:id` | admin | removes the account (sessions cascade; sign-offs held by the user cascade); self-delete `400`, unknown id `404` |

## Releases — `/releases`

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/releases` | any signed-in | query `status` (draft/in_progress/released/cancelled), `q` (name or version, case-insensitive), `page`, `pageSize≤100`; ordered by target date; every row carries a computed `readiness` |
| POST | `/releases` | manager, admin | `{name 3–120, version (unique, /^[A-Za-z0-9][A-Za-z0-9._+-]{2,39}$/), description 10–2000, targetDate ≥ today}` → `201` draft + readiness. Duplicate version `409`, past date `400` |
| GET | `/releases/:id` | any signed-in | full detail: release + readiness + checklist + blockers + deployments + sign-offs + trail. Unknown id `404` |
| PATCH | `/releases/:id` | manager, admin | `{name?, description?, targetDate?}`; frozen release `409` (`A <status> release is closed to changes`), past date `400` |
| DELETE | `/releases/:id` | manager, admin | removes release and everything attached (cascade) — also used by E2E cleanup. `404` unknown |
| POST | `/releases/:id/transitions` | manager, admin | `{to}` — the only way to move status |

### Transition matrix (anything else → `409`)

```
draft       → in_progress | cancelled
in_progress → draft | released | cancelled
cancelled   → draft
released    → (terminal — every move 409)
```

Same-status moves answer `Release is already <status>`; illegal moves answer
`A <from> release cannot move to <to>` with `{from, to}`. `in_progress → released`
runs the gates: if anything is outstanding the response is
`409 { error: { code: "conflict", message: "Release is not ready to ship",
details: { reasons: [...] } } }` where reasons are, as applicable:
`N required checklist item(s) outstanding`, `N open blocker(s)`,
`missing sign-off: <areas>`, `no succeeded production deployment`.

## Checklist — `/releases/:id/checklist`

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/releases/:id/checklist` | manager, admin | `{title 3–160, category (qa/docs/security/infra/comms), required=true, assigneeId?}`; assignee must be an active user (`400`); frozen release `409` → `201` |
| PATCH | `/releases/:id/checklist/:itemId` | any signed-in | atomic toggle — sets `done/done_by/done_at` in one UPDATE; item not on this release `404`; frozen `409` → `200` item |
| DELETE | `/releases/:id/checklist/:itemId` | manager, admin | `404` unknown item, `409` frozen → `{ok:true}` + trail event |

## Blockers

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/blockers` | any signed-in | query `status` (open/resolved), `severity` (critical/high/medium/low), `releaseId`, `page`, `pageSize`; ordered open-first, then severity rank, then newest |
| POST | `/releases/:id/blockers` | any signed-in | `{title 3–160, severity}` → `201`; unknown release `404`; frozen `409` |
| PATCH | `/blockers/:id` | manager, admin | `{status: "resolved", resolution 3–1000}` or `{status: "open"}`; missing resolution `400`, same-state `409`, frozen release `409`, unknown id `404` → `200` blocker |

## Deployments — `/releases/:id/deployments`

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| GET | `/deployments` | any signed-in | query `environment` (staging/uat/production), `status` (succeeded/failed), `releaseId`, paging; newest first |
| POST | `/releases/:id/deployments` | manager, admin | `{environment, status="succeeded", commitSha?, notes?}`; staging/uat ungated; **production requires the three readiness gates** — otherwise `409` with `details.reasons`; frozen `409` → `201` |

## Sign-offs — `/releases/:id/approvals`

| Method | Path | Who | Notes |
| --- | --- | --- | --- |
| POST | `/releases/:id/approvals` | manager, admin | `{area: qa\|security\|ops, comment?}`; release owner → `403 You cannot approve your own release`; area already held → `409`; frozen `409` → `201` |
| DELETE | `/releases/:id/approvals/:area` | holder or admin | other managers → `403`; no such sign-off `404`; frozen `409` → `{ok:true}` (the gate closes again) |

## Dashboard — `GET /dashboard`

Any signed-in user. Returns:

```jsonc
{
  "stats": { "totalReleases", "byStatus": {...}, "readyCount", "atRiskCount",
             "openBlockers", "myOpenItems" },
  "severity": [ { "severity", "count" } ],       // open blockers
  "atRisk":   [ Release+readiness ],             // ≤14 days out, not ready (max 6)
  "upcoming": [ Release+readiness ],             // open releases by target date (max 6)
  "chartStatus": [ { "status", "count" } ],      // all four statuses, zeros filled
  "recentEvents": [ TrailEvent + release_name ], // last 8, newest first
  "today": "YYYY-MM-DD"
}
```

`readyCount` counts open (draft/in_progress) releases whose first three gates are
green. `myOpenItems` is scoped to the asking user's assigned, unfinished items on
open releases.

## Health — `GET /health`

`200 { data: { status: "ok", service: "release-readiness" } }` — no auth.

## Status code summary

| Code | Meaning |
| --- | --- |
| 400 | zod validation failed (`details` = field issues), DB CHECK violation, inactive assignee |
| 401 | no/invalid session; also bad login credentials |
| 403 | role gate, CSRF (missing header / foreign origin), self-approval, foreign sign-off withdrawal |
| 404 | unknown id (also for ids outside your role's reach on role-gated routes — role first, so engineers see 403 for every id) |
| 409 | duplicate version/area, illegal or same transition, frozen release, gate failure (`details.reasons`), repeated blocker state |
| 413 | body > 100kb |
| 429 | login limiter (10 / 15 min per IP+email) or API limiter (600 / min) |
