import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/pool';
import {
  ALLOWED_RELEASE_TRANSITIONS,
  APPROVAL_AREAS,
  CHECKLIST_CATEGORIES,
  DEPLOY_STATUSES,
  ENVIRONMENTS,
  RELEASE_STATUSES,
  isFrozen,
  todayIso,
  type ReleaseStatus
} from '../../lib/access';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { offset, pageMeta, paginationQuery } from '../../lib/pagination';
import { readinessFor, readinessForMany, releaseReasons } from '../../lib/readiness';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';

const uuid = z.string().uuid('Invalid id');

/** A real date that is today or later (server clock). */
const targetDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date')
  .refine((value) => value >= todayIso(), 'The target date cannot be in the past');

const versionSchema = z
  .string()
  .trim()
  .min(3, 'Version is too short')
  .max(40, 'Version is too long')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{2,39}$/, 'Use a version like v2.4.0');

const createSchema = z.object({
  name: z.string().trim().min(3, 'Name is too short').max(120, 'Name is too long'),
  version: versionSchema,
  description: z.string().trim().min(10, 'Describe the release in at least 10 characters').max(2000),
  targetDate
});

const updateSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().min(10).max(2000).optional(),
    targetDate: targetDate.optional()
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided'
  });

const listQuery = paginationQuery.extend({
  status: z.enum(RELEASE_STATUSES).optional(),
  q: z.string().trim().min(1).max(100).optional()
});

const transitionSchema = z.object({ to: z.enum(RELEASE_STATUSES) });

const checklistSchema = z.object({
  title: z.string().trim().min(3, 'Title is too short').max(160, 'Title is too long'),
  category: z.enum(CHECKLIST_CATEGORIES),
  required: z.boolean().default(true),
  assigneeId: uuid.optional()
});

const deploySchema = z.object({
  environment: z.enum(ENVIRONMENTS),
  status: z.enum(DEPLOY_STATUSES).default('succeeded'),
  commitSha: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{7,40}$/, 'Commit sha must be 7-40 alphanumeric characters')
    .optional(),
  notes: z.string().trim().min(1, 'Notes cannot be blank').max(500).optional()
});

const approvalSchema = z.object({
  area: z.enum(APPROVAL_AREAS),
  comment: z.string().trim().min(3, 'Comment is too short').max(500).optional()
});

const deploymentListQuery = paginationQuery.extend({
  environment: z.enum(ENVIRONMENTS).optional(),
  status: z.enum(DEPLOY_STATUSES).optional(),
  releaseId: uuid.optional()
});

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
  owner_name?: string;
}

const RELEASE_SELECT = `
  SELECT r.*, u.display_name AS owner_name
    FROM releases r
    JOIN users u ON u.id = r.owner_id`;

async function resolveRelease(id: string): Promise<ReleaseRow> {
  const result = await query<ReleaseRow>(`${RELEASE_SELECT} WHERE r.id = $1`, [id]);
  const row = result.rows[0];
  if (!row) throw notFound('Release not found');
  return row;
}

/** Blocks every content mutation on a released or cancelled release. */
function assertOpen(release: ReleaseRow): void {
  if (isFrozen(release.status)) {
    throw conflict(`A ${release.status} release is closed to changes`, {
      status: release.status
    });
  }
}

async function trailEvents(releaseId: string): Promise<unknown[]> {
  const result = await query(
    `SELECT e.id, e.type, e.from_value, e.to_value, e.created_at, e.actor_id,
            u.display_name AS actor_name
       FROM release_events e
       LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.release_id = $1
      ORDER BY e.created_at ASC, e.id ASC`,
    [releaseId]
  );
  return result.rows;
}

export const releasesRouter = Router();

/** Every user sees every release — this is an organisation-wide board. */
releasesRouter.get('/releases', requireAuth, validate({ query: listQuery }), async (req, res) => {
  const q = req.query as unknown as z.infer<typeof listQuery>;

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (q.status) {
    params.push(q.status);
    clauses.push(`r.status = $${params.length}`);
  }
  if (q.q) {
    params.push(`%${q.q}%`);
    clauses.push(`(r.name ILIKE $${params.length} OR r.version ILIKE $${params.length})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalResult = await query<{ total: string }>(
    `SELECT count(*)::text AS total FROM releases r ${where}`,
    params
  );
  params.push(q.pageSize, offset(q));
  const rows = await query<ReleaseRow>(
    `${RELEASE_SELECT} ${where}
      ORDER BY r.target_date ASC, r.created_at ASC, r.id ASC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const readiness = await readinessForMany(rows.rows.map((row) => row.id));
  const total = Number(totalResult.rows[0].total);
  res.json({
    data: rows.rows.map((row) => ({ ...row, readiness: readiness.get(row.id) })),
    meta: pageMeta(q.page, q.pageSize, total)
  });
});

/** Managers and admins start releases (any engineer can read them). */
releasesRouter.post(
  '/releases',
  requireRole('manager', 'admin'),
  validate({ body: createSchema }),
  async (req, res) => {
    const user = req.user!;
    const body = req.body as z.infer<typeof createSchema>;
    try {
      const created = await withTransaction(async (client) => {
        const inserted = await client.query<ReleaseRow>(
          `INSERT INTO releases (owner_id, name, version, description, target_date)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [user.id, body.name, body.version, body.description, body.targetDate]
        );
        const row = inserted.rows[0];
        await client.query(
          `INSERT INTO release_events (release_id, actor_id, type, to_value) VALUES ($1, $2, 'created', $3)`,
          [row.id, user.id, 'draft']
        );
        return row;
      });
      res.status(201).json({
        data: {
          ...created,
          owner_name: user.displayName,
          readiness: await readinessFor(created.id)
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw conflict('A release with that version already exists');
      }
      throw error;
    }
  }
);

releasesRouter.get(
  '/releases/:id',
  requireAuth,
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const [release, checklist, blockers, deployments, approvals, readiness] = await Promise.all([
      resolveRelease(id),
      query(
        `SELECT c.*, a.display_name AS assignee_name, d.display_name AS done_by_name
           FROM checklist_items c
           LEFT JOIN users a ON a.id = c.assignee_id
           LEFT JOIN users d ON d.id = c.done_by
          WHERE c.release_id = $1
          ORDER BY c.required DESC, c.done ASC, c.created_at ASC, c.id ASC`,
        [id]
      ),
      query(
        `SELECT b.*, u.display_name AS reporter_name, ru.display_name AS resolved_by_name
           FROM blockers b
           JOIN users u ON u.id = b.reporter_id
           LEFT JOIN users ru ON ru.id = b.resolved_by
          WHERE b.release_id = $1
          ORDER BY (b.status = 'open') DESC, b.created_at DESC, b.id DESC`,
        [id]
      ),
      query(
        `SELECT d.*, u.display_name AS deployed_by_name
           FROM deployments d
           LEFT JOIN users u ON u.id = d.deployed_by
          WHERE d.release_id = $1
          ORDER BY d.deployed_at DESC, d.id DESC`,
        [id]
      ),
      query(
        `SELECT a.*, u.display_name AS approver_name
           FROM approvals a
           JOIN users u ON u.id = a.approver_id
          WHERE a.release_id = $1
          ORDER BY a.area ASC`,
        [id]
      ),
      readinessFor(id)
    ]);

    res.json({
      data: {
        ...release,
        readiness,
        checklist: checklist.rows,
        blockers: blockers.rows,
        deployments: deployments.rows,
        approvals: approvals.rows,
        events: await trailEvents(id)
      }
    });
  }
);

releasesRouter.patch(
  '/releases/:id',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: updateSchema }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    const body = req.body as Partial<z.infer<typeof updateSchema>>;
    const release = await resolveRelease(id);
    assertOpen(release);

    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (body.name !== undefined) add('name', body.name);
    if (body.description !== undefined) add('description', body.description);
    if (body.targetDate !== undefined) add('target_date', body.targetDate);
    values.push(id);

    const result = await query<ReleaseRow>(
      `UPDATE releases SET ${sets.join(', ')}, updated_at = now()
        WHERE id = $${values.length}
        RETURNING *`,
      values as never
    );
    res.json({ data: { ...result.rows[0], owner_name: release.owner_name } });
  }
);

/**
 * Demo/cleanup route: removes the release and everything attached to it
 * (checklist, blockers, deployments, approvals, trail) via cascade.
 */
releasesRouter.delete(
  '/releases/:id',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }) }),
  async (req, res) => {
    const { id } = req.params as { id: string };
    await resolveRelease(id);
    await query('DELETE FROM releases WHERE id = $1', [id]);
    res.json({ data: { ok: true } });
  }
);

/**
 * The only way to move a release. Same-status and illegal moves are 409;
 * `released` additionally demands all readiness gates (409 with `reasons`).
 * The row is locked for the check-and-set, so two racing "release" calls
 * produce exactly one winner.
 */
releasesRouter.post(
  '/releases/:id/transitions',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: transitionSchema }),
  async (req, res) => {
    const user = req.user!;
    const { id } = req.params as { id: string };
    const { to } = req.body as z.infer<typeof transitionSchema>;

    const updated = await withTransaction(async (client) => {
      const current = await client.query<ReleaseRow>('SELECT * FROM releases WHERE id = $1 FOR UPDATE', [id]);
      const release = current.rows[0];
      if (!release) throw notFound('Release not found');

      const from = release.status;
      if (from === to) throw conflict(`Release is already ${from}`);
      if (!ALLOWED_RELEASE_TRANSITIONS[from].includes(to)) {
        throw conflict(`A ${from} release cannot move to ${to}`, { from, to });
      }

      if (to === 'released') {
        const readiness = await readinessFor(id);
        const reasons = releaseReasons(readiness);
        if (reasons.length > 0) {
          throw conflict('Release is not ready to ship', { reasons });
        }
      }

      const result = await client.query<ReleaseRow>(
        `UPDATE releases
            SET status = $1,
                released_at = CASE WHEN $1 = 'released' THEN now() ELSE released_at END,
                updated_at = now()
          WHERE id = $2
          RETURNING *`,
        [to, id]
      );
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, 'status_changed', $3, $4)`,
        [id, user.id, from, to]
      );
      return result.rows[0];
    });

    res.json({ data: { ...updated, readiness: await readinessFor(id) } });
  }
);

/** Deployment history across every release (recorded from a release page). */
releasesRouter.get('/deployments', requireAuth, validate({ query: deploymentListQuery }), async (req, res) => {
  const q = req.query as unknown as z.infer<typeof deploymentListQuery>;

  const clauses: string[] = [];
  const params: unknown[] = [];
  if (q.environment) {
    params.push(q.environment);
    clauses.push(`d.environment = $${params.length}`);
  }
  if (q.status) {
    params.push(q.status);
    clauses.push(`d.status = $${params.length}`);
  }
  if (q.releaseId) {
    params.push(q.releaseId);
    clauses.push(`d.release_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const totalResult = await query<{ total: string }>(
    `SELECT count(*)::text AS total FROM deployments d ${where}`,
    params
  );
  params.push(q.pageSize, offset(q));
  const rows = await query(
    `SELECT d.*, u.display_name AS deployed_by_name,
            r.name AS release_name, r.version AS release_version
       FROM deployments d
       JOIN releases r ON r.id = d.release_id
       LEFT JOIN users u ON u.id = d.deployed_by
       ${where}
      ORDER BY d.deployed_at DESC, d.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const total = Number(totalResult.rows[0].total);
  res.json({ data: rows.rows, meta: pageMeta(q.page, q.pageSize, total) });
});

/* ----------------------------- checklist ----------------------------- */

releasesRouter.post(
  '/releases/:id/checklist',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: checklistSchema }),
  async (req, res) => {
    const body = req.body as z.infer<typeof checklistSchema>;
    const { id } = req.params as { id: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    if (body.assigneeId) {
      const assignee = await query('SELECT id FROM users WHERE id = $1 AND is_active = true', [body.assigneeId]);
      if (assignee.rows.length === 0) throw badRequest('The assignee must be an active user');
    }

    const created = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO checklist_items (release_id, title, category, required, assignee_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [id, body.title, body.category, body.required, body.assigneeId ?? null]
      );
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, to_value) VALUES ($1, $2, 'checklist_added', $3)`,
        [id, req.user!.id, body.title]
      );
      return inserted.rows[0].id;
    });

    const row = await query(
      `SELECT c.*, a.display_name AS assignee_name, d.display_name AS done_by_name
         FROM checklist_items c
         LEFT JOIN users a ON a.id = c.assignee_id
         LEFT JOIN users d ON d.id = c.done_by
        WHERE c.id = $1`,
      [created]
    );
    res.status(201).json({ data: row.rows[0] });
  }
);

/** Any signed-in user ticks items off; the flip is one atomic UPDATE. */
releasesRouter.patch(
  '/releases/:id/checklist/:itemId',
  requireAuth,
  validate({ params: z.object({ id: uuid, itemId: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id, itemId } = req.params as { id: string; itemId: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    const toggled = await withTransaction(async (client) => {
      const result = await client.query<{ done: boolean }>(
        `UPDATE checklist_items
            SET done = NOT done,
                done_by = CASE WHEN NOT done THEN $2::uuid ELSE NULL END,
                done_at = CASE WHEN NOT done THEN now() ELSE NULL END
          WHERE id = $1 AND release_id = $3
          RETURNING done`,
        [itemId, user.id, id]
      );
      const row = result.rows[0];
      if (!row) throw notFound('Checklist item not found');
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, 'checklist_toggled', $3, $4)`,
        [
          id,
          user.id,
          row.done ? 'open' : 'done',
          row.done ? 'done' : 'open'
        ]
      );
      return row;
    });

    const row = await query(
      `SELECT c.*, a.display_name AS assignee_name, d.display_name AS done_by_name
         FROM checklist_items c
         LEFT JOIN users a ON a.id = c.assignee_id
         LEFT JOIN users d ON d.id = c.done_by
        WHERE c.id = $1`,
      [itemId]
    );
    void toggled;
    res.json({ data: row.rows[0] });
  }
);

releasesRouter.delete(
  '/releases/:id/checklist/:itemId',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid, itemId: uuid }) }),
  async (req, res) => {
    const user = req.user!;
    const { id, itemId } = req.params as { id: string; itemId: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    await withTransaction(async (client) => {
      const result = await client.query<{ title: string }>(
        'DELETE FROM checklist_items WHERE id = $1 AND release_id = $2 RETURNING title',
        [itemId, id]
      );
      if (result.rows.length === 0) throw notFound('Checklist item not found');
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value) VALUES ($1, $2, 'checklist_removed', $3)`,
        [id, user.id, result.rows[0].title]
      );
    });
    res.json({ data: { ok: true } });
  }
);

/* ---------------------------- deployments ---------------------------- */

releasesRouter.post(
  '/releases/:id/deployments',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: deploySchema }),
  async (req, res) => {
    const user = req.user!;
    const body = req.body as z.infer<typeof deploySchema>;
    const { id } = req.params as { id: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    // Production is gated on the three readiness gates; staging and UAT are not.
    if (body.environment === 'production') {
      const readiness = await readinessFor(id);
      if (!readiness.ready) {
        throw conflict('Production deployment blocked until the release is ready', {
          reasons: readiness.reasons
        });
      }
    }

    const created = await withTransaction(async (client) => {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO deployments (release_id, environment, status, commit_sha, notes, deployed_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, body.environment, body.status, body.commitSha ?? null, body.notes ?? null, user.id]
      );
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, 'deployed', $3, $4)`,
        [id, user.id, body.environment, body.status]
      );
      return inserted.rows[0].id;
    });

    const row = await query(
      `SELECT d.*, u.display_name AS deployed_by_name
         FROM deployments d LEFT JOIN users u ON u.id = d.deployed_by
        WHERE d.id = $1`,
      [created]
    );
    res.status(201).json({ data: row.rows[0] });
  }
);

/* ----------------------------- approvals ----------------------------- */

releasesRouter.post(
  '/releases/:id/approvals',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid }), body: approvalSchema }),
  async (req, res) => {
    const user = req.user!;
    const body = req.body as z.infer<typeof approvalSchema>;
    const { id } = req.params as { id: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    if (release.owner_id === user.id) {
      throw forbidden('You cannot approve your own release');
    }

    try {
      const created = await withTransaction(async (client) => {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO approvals (release_id, area, approver_id, comment) VALUES ($1, $2, $3, $4) RETURNING id`,
          [id, body.area, user.id, body.comment ?? null]
        );
        await client.query(
          `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
           VALUES ($1, $2, 'approved', $3, $4)`,
          [id, user.id, body.area, user.displayName]
        );
        return inserted.rows[0].id;
      });
      const row = await query(
        `SELECT a.*, u.display_name AS approver_name
           FROM approvals a JOIN users u ON u.id = a.approver_id
          WHERE a.id = $1`,
        [created]
      );
      res.status(201).json({ data: row.rows[0] });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw conflict(`The ${body.area} area already has a sign-off`);
      }
      throw error;
    }
  }
);

/** Only the original sign-off holder (or an admin) can withdraw it. */
releasesRouter.delete(
  '/releases/:id/approvals/:area',
  requireRole('manager', 'admin'),
  validate({ params: z.object({ id: uuid, area: z.enum(APPROVAL_AREAS) }) }),
  async (req, res) => {
    const user = req.user!;
    const { id, area } = req.params as { id: string; area: string };
    const release = await resolveRelease(id);
    assertOpen(release);

    const existing = await query<{ id: string; approver_id: string }>(
      'SELECT id, approver_id FROM approvals WHERE release_id = $1 AND area = $2',
      [id, area]
    );
    const approval = existing.rows[0];
    if (!approval) throw notFound(`No sign-off recorded for ${area}`);
    if (approval.approver_id !== user.id && user.role !== 'admin') {
      throw forbidden('Only the original sign-off holder can withdraw it');
    }

    await withTransaction(async (client) => {
      await client.query('DELETE FROM approvals WHERE id = $1', [approval.id]);
      await client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, 'approval_revoked', $3, $4)`,
        [id, user.id, area, user.displayName]
      );
    });
    res.json({ data: { ok: true } });
  }
);
