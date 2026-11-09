import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import { BLOCKER_SEVERITIES, BLOCKER_STATUSES, isFrozen } from '../../lib/access';
import { conflict, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');

const reportSchema = z.object({
  title: z.string().trim().min(3, 'Title is too short').max(160, 'Title is too long'),
  severity: z.enum(BLOCKER_SEVERITIES)
});

const decideSchema = z
  .object({
    status: z.enum(BLOCKER_STATUSES),
    resolution: z.string().trim().min(3, 'Resolution is too short').max(1000).optional()
  })
  .refine((value) => value.status === 'open' || value.resolution !== undefined, {
    message: 'A resolution is required to resolve a blocker',
    path: ['resolution']
  });

const listQuery = paginationQuery.extend({
  status: z.enum(BLOCKER_STATUSES).optional(),
  severity: z.enum(BLOCKER_SEVERITIES).optional(),
  releaseId: uuid.optional()
});

interface BlockerRow {
  id: string;
  release_id: string;
  reporter_id: string;
  title: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  status: 'open' | 'resolved';
  resolution: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  release_name?: string;
  release_version?: string;
  release_status?: string;
}

const SEVERITY_ORDER = `CASE b.severity
      WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;

const BLOCKER_SELECT = `
  SELECT b.*,
         r.name AS release_name, r.version AS release_version, r.status AS release_status,
         u.display_name AS reporter_name, ru.display_name AS resolved_by_name
    FROM blockers b
    JOIN releases r ON r.id = b.release_id
    JOIN users u ON u.id = b.reporter_id
    LEFT JOIN users ru ON ru.id = b.resolved_by`;

export const blockersRouter = Router();

/** Cross-release board: everyone sees every blocker in the organization. */
blockersRouter.get('/blockers', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const q = req.query as unknown as z.infer<typeof listQuery>;

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (q.status) {
    params.push(q.status);
    clauses.push(`b.status = $${params.length}`);
  }
  if (q.severity) {
    params.push(q.severity);
    clauses.push(`b.severity = $${params.length}`);
  }
  if (q.releaseId) {
    params.push(q.releaseId);
    clauses.push(`b.release_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalResult = await query<{ total: string }>(
    `SELECT count(*)::text AS total FROM blockers b ${where}`,
    params
  );
  params.push(q.pageSize, offset(q));
  const rows = await query<BlockerRow>(
    `${BLOCKER_SELECT} ${where}
      ORDER BY (b.status = 'open') DESC, ${SEVERITY_ORDER}, b.created_at DESC, b.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const total = Number(totalResult.rows[0].total);
  res.json({ data: rows.rows, meta: pageMeta(q.page, q.pageSize, total) });
});

/** Any signed-in user may raise a blocker — that is the point of the board. */
blockersRouter.post(
  '/releases/:id/blockers',
  requireAuth,
  validate({ params: z.object({ id: uuid }), body: reportSchema }),
  async (req, res) => {
    const user = req.user!;
    const body = req.body as z.infer<typeof reportSchema>;
    const { id } = req.params as { id: string };

    const release = await query<{ status: string }>('SELECT status FROM releases WHERE id = $1', [id]);
    const row = release.rows[0];
    if (!row) throw notFound('Release not found');
    if (isFrozen(row.status as 'draft' | 'in_progress' | 'released' | 'cancelled')) {
      throw conflict(`A ${row.status} release is closed to changes`, { status: row.status });
    }

    const created = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO blockers (release_id, reporter_id, title, severity) VALUES ($1, $2, $3, $4) RETURNING id`,
        [id, user.id, body.title, body.severity]
      );
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, to_value) VALUES ($1, $2, 'blocker_reported', $3)`,
        [id, user.id, body.title]
      );
      return inserted.rows[0].id;
    });

    const result = await query<BlockerRow>(`${BLOCKER_SELECT} WHERE b.id = $1`, [created]);
    res.status(201).json({ data: result.rows[0] });
  }
);

/**
 * Resolve or reopen. Managers/admins only (route-level, so every id answers
 * 403 to engineers); resolving demands a written resolution; same-state moves
 * are 409; a closed (released/cancelled) release accepts no changes.
 */
blockersRouter.patch(
  '/blockers/:id',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: decideSchema }),
  async (req, res) => {
    const user = req.user!;
    const body = req.body as z.infer<typeof decideSchema>;
    const { id } = req.params as { id: string };

    const current = await query<BlockerRow>(`${BLOCKER_SELECT} WHERE b.id = $1`, [id]);
    const blocker = current.rows[0];
    if (!blocker) throw notFound('Blocker not found');
    if (isFrozen(blocker.release_status as 'draft' | 'in_progress' | 'released' | 'cancelled')) {
      throw conflict(`A ${blocker.release_status} release is closed to changes`, {
        status: blocker.release_status
      });
    }

    const resolves = body.status === 'resolved';
    if (blocker.status === body.status) {
      throw conflict(
        resolves ? 'That blocker is already resolved' : 'That blocker is already open',
        { status: blocker.status }
      );
    }

    await withTransaction(async (client) => {
      if (resolves) {
        await client.query(
          `UPDATE blockers
              SET status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = now(), updated_at = now()
            WHERE id = $1`,
          [id, body.resolution, user.id]
        );
        await client.query(
          `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'blocker_resolved', 'open', 'resolved')`,
          [blocker.release_id, user.id]
        );
      } else {
        await client.query(
          `UPDATE blockers
              SET status = 'open', resolution = NULL, resolved_by = NULL, resolved_at = NULL, updated_at = now()
            WHERE id = $1`,
          [id]
        );
        await client.query(
          `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'blocker_reopened', 'resolved', 'open')`,
          [blocker.release_id, user.id]
        );
      }
    });

    const result = await query<BlockerRow>(`${BLOCKER_SELECT} WHERE b.id = $1`, [id]);
    res.json({ data: result.rows[0] });
  }
);
