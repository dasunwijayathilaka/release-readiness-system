import { Router } from 'express';
import { query } from '../../db/pool';
import { RELEASE_STATUSES, todayIso, type ReleaseStatus } from '../../lib/access';
import { readinessForMany, type Readiness } from '../../lib/readiness';
import { requireAuth } from '../../middleware/auth';

/** Releases whose target date is this close (or past) count as "at risk". */
const AT_RISK_DAYS = 14;

interface ReleaseRow {
  id: string;
  owner_id: string;
  name: string;
  version: string;
  description: string;
  target_date: string;
  status: ReleaseStatus;
  released_at: string | null;
  created_at: string;
  updated_at: string;
  owner_name: string;
}

export const dashboardRouter = Router();

dashboardRouter.get('/dashboard', requireAuth, async (req, res) => {
  const user = req.user!;

  const [statusCounts, severityCounts, candidates, myOpen, recentEvents] = await Promise.all([
    query<{ status: ReleaseStatus; count: number }>(
      'SELECT status, count(*)::int AS count FROM releases GROUP BY status'
    ),
    query<{ severity: string; count: number }>(
      `SELECT severity, count(*)::int AS count FROM blockers WHERE status = 'open' GROUP BY severity`
    ),
    query<ReleaseRow>(
      `SELECT r.*, u.display_name AS owner_name
         FROM releases r JOIN users u ON u.id = r.owner_id
        WHERE r.status IN ('draft', 'in_progress')
        ORDER BY r.target_date ASC, r.created_at ASC`
    ),
    query<{ count: number }>(
      `SELECT count(*)::int AS count
         FROM checklist_items c
         JOIN releases r ON r.id = c.release_id
        WHERE c.assignee_id = $1
          AND c.done = false
          AND r.status IN ('draft', 'in_progress')`,
      [user.id]
    ),
    query(
      `SELECT e.id, e.type, e.from_value, e.to_value, e.created_at, e.actor_id,
              u.display_name AS actor_name,
              r.id AS release_id, r.name AS release_name, r.version AS release_version
         FROM release_events e
         LEFT JOIN users u ON u.id = e.actor_id
         JOIN releases r ON r.id = e.release_id
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 8`
    )
  ]);

  const readiness = await readinessForMany(candidates.rows.map((row) => row.id));
  const enriched = candidates.rows.map((row) => ({
    ...row,
    readiness: readiness.get(row.id) as Readiness
  }));

  const byStatus = Object.fromEntries(RELEASE_STATUSES.map((status) => [status, 0])) as Record<
    ReleaseStatus,
    number
  >;
  for (const row of statusCounts.rows) byStatus[row.status] = row.count;

  const horizon = new Date(Date.now() + AT_RISK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const today = todayIso();
  const open = enriched.filter((row) => row.status === 'draft' || row.status === 'in_progress');
  const atRisk = open
    .filter((row) => row.target_date <= horizon && !row.readiness.ready)
    .sort((a, b) => (a.target_date < b.target_date ? -1 : a.target_date > b.target_date ? 1 : 0));

  const openBlockers = severityCounts.rows.reduce((sum, row) => sum + row.count, 0);
  const readyCount = enriched.filter((row) => row.readiness.ready).length;

  res.json({
    data: {
      stats: {
        totalReleases: statusCounts.rows.reduce((sum, row) => sum + row.count, 0),
        byStatus,
        readyCount,
        atRiskCount: atRisk.length,
        openBlockers,
        myOpenItems: myOpen.rows[0].count
      },
      severity: severityCounts.rows,
      atRisk: atRisk.slice(0, 6),
      upcoming: open.slice(0, 6),
      chartStatus: RELEASE_STATUSES.map((status) => ({ status, count: byStatus[status] })),
      recentEvents: recentEvents.rows,
      today
    }
  });
});
