# Known Issues & Limitations — Release Readiness Dashboard (Project 10)

Accepted limitations, deliberate scope boundaries, and environment behaviours.
Nothing here blocks the demonstrated use case.

## Product

1. **Sign-off areas are fixed** (`qa`, `security`, `ops`) — no configurable
   workflow per team or release type. Adding an area means touching
   `lib/access.ts`, the approvals UI and (for persistence guarantees) the
   schema `CHECK` together.
2. **One approver may hold several areas** — the schema enforces uniqueness per
   `(release, area)`, not per person, so on a small team the same manager can
   sign qa *and* ops. Self-approval by the release owner is blocked; broader
   separation-of-duties (no person holding ≥2 areas) is not enforced.
3. **`DELETE /api/releases/:id` is hard-delete** — checklist, blockers,
   deployments, sign-offs and the audit trail all cascade away. Kept
   deliberately as the demo/cleanup route; a real deployment would prefer
   soft-delete/archive.
4. **Deleting a user cascades their sign-offs** (`approvals.approver_id ON
   DELETE CASCADE`) — removing an account can silently close a gate. Acceptable
   for a demo dataset; production systems should tombstone approvers instead.
5. **Dashboard lists cap at 6 rows** (at-risk, upcoming) and 8 trail events;
   totals are exact, lists are representative.
6. **Target dates are server-clock `YYYY-MM-DD`** — no per-user timezone;
   “at risk” (≤14 days) and “overdue” are computed in UTC.
7. **Transitions are the only status writer** — there is intentionally no
   generic `PATCH status`; clients cannot set status fields directly.

## Testing

1. **E2E is Chromium-only** (Playwright headless). No Firefox/WebKit matrix.
2. **Rate-limiter state is in-memory and per-process**: restarting the server
   resets it. The E2E runner *uses* this — it restarts the production process
   before each run instead of weakening the shipped limit (10/15 min per
   IP+email). A multi-instance deployment would need a shared store.
3. **Assertions are self-scoped** because test files run in parallel against one
   test database — dashboard tests assert invariants and per-user counters
   rather than global row counts, and list tests filter by their own marker ids.
4. **Screenshots are review artifacts**, not asserted pixel-perfect baselines;
   layout regressions are caught by manual review (which found BUG-002,
   BUG-003 and E2E-006).

## Environment (this sandbox)

1. **The PostgreSQL process may die across session restores** — it happened
   mid-session once this session (`ECONNREFUSED 127.0.0.1:55432` → login 500,
   E2E run8 aborted). Data is intact every time; `tools/postgres/start.sh`
   brings it back. This is infrastructure, not an application defect.
2. **Playwright browser binaries and fonts do not survive restores** —
   `npx playwright install chromium` reinstalls binaries; the runner script
   (`run-p10-e2e.sh`) bootstraps DejaVu fonts and `LD_LIBRARY_PATH` itself.
3. **No process manager** — the production server for QA runs is started by the
   runner (`nohup` + PID file); there is no systemd/supervisor in this sandbox.
