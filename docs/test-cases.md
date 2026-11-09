# Test Cases — Release Readiness Dashboard (Project 10)

46 automated tests in 6 suites + 66 browser E2E checks. Suite names match the
file names under `server/tests/`; E2E names appear verbatim in the run log.

## API suites (vitest + supertest)

### auth (11) — `auth.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | sign in with valid credentials | 201, SafeUser shape, no password material, HttpOnly `release10_sid` |
| 2 | wrong password | 401 `unauthorized` |
| 3 | unknown email | 401 (indistinguishable from wrong password) |
| 4 | `/me` with and without session | 200 user / 401 |
| 5 | logout invalidates the session | 200 then `/me` 401 |
| 6 | deactivated account login | 403 mentioning “deactivated” |
| 7 | user directory RBAC | engineer 403, manager 200 array |
| 8 | admin creates user; duplicate email | 201 then 409 `conflict` (case-insensitive email) |
| 9 | admin self-deactivate / self-re-role | both 400 |
| 10 | admin deletes accounts | self-delete 400, delete 200, user gone from list, deleted login 401, unknown id 404 |
| 11 | login throttling | dedicated app with limit 3 → 3×401 then 429 `rate_limited`; a different email on the same IP still 201 |

### security (11) — `security.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | mutation without `X-Requested-With` | 403 naming the header |
| 2 | mutation from foreign `Origin` | 403 “Cross-origin request blocked” |
| 3 | anonymous access wall | 401 on releases/detail/blockers/deployments/dashboard/me |
| 4 | engineer cannot create releases | 403 `forbidden` |
| 5 | engineer cannot transition / deploy / sign off | 403 each |
| 6 | engineer cannot resolve blockers | 403 (role gate is route-level, before id lookup) |
| 7 | user administration closed to manager and engineer | POST `/users` 403 for both |
| 8 | owner self-approval | 403 “your own release” |
| 9 | foreign sign-off withdrawal | non-holder manager 403 naming the original holder rule |
| 10 | unknown ids answer 403 (not 404) to engineers | transition on random uuid → 403 |
| 11 | security headers | no `X-Powered-By`; CSP has `default-src 'self'` + `frame-ancestors 'none'`; nosniff; no-referrer |

### releases (10) — `releases.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | create as draft with zeroed readiness | 201, `released_at` null, readiness block present (ready false, empty approvals) |
| 2 | duplicate version | 409 mentioning version |
| 3 | past target date / malformed version | 400 each |
| 4 | list filters: status + version search | in-progress row appears under its filter, draft excluded; search scoped; meta present |
| 5 | detail envelope / unknown id | checklist+blockers+deployments+approvals+events arrays, `created` event first; 404 |
| 6 | edit while open, frozen after cancel | PATCH 200; engineer PATCH 403; cancelled PATCH 409 “closed to changes” |
| 7 | transition matrix | draft→released refused (matrix, before gates); start 200; same-status 409 “already in_progress”; back 200; cancel 200; reopen 200 |
| 8 | released is terminal; delete cleanly | ship 200 with `released_at` + productionDeployed; all four moves from released 409; engineer delete 403; delete 200; detail then 404 |
| 9 | deployment history filters | staging+uat recorded, gated production adds no row; filters by environment/status/releaseId, joined release name |
| 10 | pagination bounds | `page=0` 400, `pageSize=1000` 400, `page=2&pageSize=5` 200 with meta |

### readiness gates (5) — `gates.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | production demands checklist + blockers + sign-offs | 409 with exactly 3 reasons naming each gap; staging 201 ungated |
| 2 | checklist toggle attribution both ways | done true with `done_by/done_at` and names; toggling back clears them |
| 3 | toggle guards | unknown item 404; wrong-release item 404; ghost assignee 400 “active user”; frozen release 409 |
| 4 | sign-off rules | grant 201; duplicate area 409; unknown area 400; owner self 403; foreign withdraw 403; holder withdraw 200 (gate reopens); withdrawn area 404 |
| 5 | full chain → released, shortcuts refused | start → checklist → resolve blocker → 3 sign-offs → **ship 409** (`no succeeded production deployment`) → failed prod deploy doesn’t unlock → succeeded prod → ship 200 (readiness all true, reasons empty) → frozen: deploy/sign-off/toggle all 409 |

### blockers (5) — `blockers.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | any signed-in user raises a blocker | 201 with reporter names; trail records `blocker_reported` with the title |
| 2 | validation + frozen | unknown release 404; bad severity 400; cancelled release 409 |
| 3 | board filters + worst-first ordering | release-scoped list puts critical above low; status/severity filters exact; foreign releaseId → empty + meta 0 |
| 4 | resolve/reopen lifecycle | missing resolution 400 (details name the field); resolve 200 with resolver+timestamp; double-resolve 409; reopen clears resolution/timestamp; double-reopen 409 |
| 5 | frozen releases and unknown ids | blocker raised while open freezes with the release (resolve 409); unknown blocker 404 |

### dashboard (4) — `dashboard.test.ts`

| # | Case | Expectation |
| --- | --- | --- |
| 1 | envelope invariants | `totalReleases` = Σ byStatus = Σ chartStatus; `openBlockers` = Σ severity; arrays present; `today` is a date |
| 2 | per-user `myOpenItems` | engineer with 2 assigned (1 done) → 1; untouched engineer → 0 |
| 3 | upcoming contains a fresh release | release at target +1 appears in `upcoming`; draft count ≥ 1 |
| 4 | at-risk/list properties | every atRisk row: open status, within horizon, `ready=false`; upcoming ≤6; recentEvents ≤8 with release names |

## Browser E2E (66 checks) — `scripts/e2e-ui.mjs`

| Section | Checks | What it proves |
| --- | --- | --- |
| baseline snapshot | 1 | API counts captured before any writes (releases 5, blockers 3, deployments 6, users 5) |
| manager dashboard | 4 | overview renders: at-risk panel, activity, open-items stat |
| releases list filters | 3 | marker search starts empty; deep-linked `status=draft` applies on load; seeded draft listed |
| plan the release | 4 | create via modal → detail opens; fresh release “not shippable”; reasons list names the sign-off gap |
| start + assign | 4 | `in_progress` badge; ship/back/cancel offered; manager reads the directory; assigned checklist item appears |
| engineer work | 3 | item starts unchecked → ticked with “done by Riley Engineer”; blocker raised on the release |
| production gate | 4 | refused with reasons naming the open blocker and missing sign-off (screenshot); staging still records |
| owner self-approval | 2 | refused; message says “your own release” (screenshot) |
| second manager: sign-offs + resolve | 6 | two areas signed; ops still awaiting; board lists the blocker with deep-linked filter; resolve with resolution; open filter drops it; resolved filter restores it with its resolution |
| admin final sign-off | 1 | third area approved (3/3) |
| gates green + ship refusal | 3 | exactly one gate left (production deploy, card text asserted); ship refused; refusal names the missing cut (screenshot) |
| production deploy, ship, frozen, trail | 10 | production records; released badge; shippable; no add/remove/deploy/transition buttons; trail shows transition, production deploy and sign-offs |
| filters agree with new state | 3 | released+marker in, draft+marker out; production-succeeded deployment board (screenshot) |
| role guard (engineer) | 3 | routed off `/users`; no New release button; seeded releases visible |
| admin user lifecycle | 3 | create account (screenshot); deactivate via edit → `disabled` badge; deactivated login refused 403 (screenshot) |
| cleanup | 7 | account deleted, marker release deleted, all three counts back to baseline, seeded release survives |
| mobile | 4 | drawer opens and settles at 216px (screenshot); zero horizontal overflow on releases + dashboard |
| HTTP accounting | 1 | only the asserted negatives appear as HTTP failures: gate 409(s), self-approval 403, deactivated login 403 |
| **total** | **66** | |

Console/page errors are asserted separately: both arrays must be empty.
