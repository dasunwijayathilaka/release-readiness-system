import { assertProject10Database } from './identity-guard';
import 'node:process';
import { pool, withTransaction } from './pool';
import { hashPassword } from '../lib/password';

const PASSWORD: string = (() => {
  const value = process.env.ADMIN_PASSWORD;
  if (!value || value.length < 16)
    throw new Error('ADMIN_PASSWORD must have at least 16 characters.');
  return value;
})();

async function ensureUser(
  client: import('pg').PoolClient,
  email: string,
  displayName: string,
  role: string
): Promise<string> {
  const hash = await hashPassword(PASSWORD);
  const result = await client.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, display_name, role)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, role = EXCLUDED.role
     RETURNING id`,
    [email.toLowerCase(), hash, displayName, role]
  );
  return result.rows[0].id;
}

function dayOffset(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

interface TrailActor {
  actorId: string;
}

async function seed(): Promise<void> {
  await withTransaction(async (client) => {
    await assertProject10Database(client, 'development');
    // Wipe demo rows (idempotent re-seed); sessions die with their users' rows.
    await client.query('TRUNCATE releases, sessions, users CASCADE');

    const admin = await ensureUser(client, 'admin@release.local', 'Avery Admin', 'admin');
    const maya = await ensureUser(client, 'maya@release.local', 'Maya Manager', 'manager');
    const noah = await ensureUser(client, 'noah@release.local', 'Noah Manager', 'manager');
    const riley = await ensureUser(client, 'riley@release.local', 'Riley Engineer', 'engineer');
    const quinn = await ensureUser(client, 'quinn@release.local', 'Quinn Engineer', 'engineer');

    const event = (
      releaseId: string,
      actor: TrailActor,
      type: string,
      from?: string,
      to?: string
    ) =>
      client.query(
        `INSERT INTO release_events (release_id, actor_id, type, from_value, to_value)
         VALUES ($1, $2, $3, $4, $5)`,
        [releaseId, actor.actorId, type, from ?? null, to ?? null]
      );

    /* ---- releases ---- */
    const insertRelease = async (
      owner: string,
      name: string,
      version: string,
      description: string,
      targetDate: string,
      status: string,
      releasedAt: string | null = null
    ): Promise<string> => {
      const res = await client.query<{ id: string }>(
        `INSERT INTO releases (owner_id, name, version, description, target_date, status, released_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [owner, name, version, description, targetDate, status, releasedAt]
      );
      return res.rows[0].id;
    };

    const rPayments = await insertRelease(
      maya,
      'Payments Platform 2.4',
      'v2.4.0',
      'Card settlement hardening plus the new payout retry queue, targeted at the end of the current sprint.',
      dayOffset(5),
      'in_progress'
    );
    const rAuth = await insertRelease(
      maya,
      'Auth Service 3.0',
      'v3.0.0',
      'Session store migration to the regional failover cluster with forced rotation of all signing keys.',
      dayOffset(-1),
      'in_progress'
    );
    const rBilling = await insertRelease(
      noah,
      'Billing Sync Hotfix',
      'v1.3.2',
      'Emergency fix for duplicate invoice rows written by the nightly reconciliation job.',
      dayOffset(-3),
      'released',
      new Date(Date.now() - 86_400_000).toISOString()
    );
    const rMobile = await insertRelease(
      maya,
      'Mobile App 5.1',
      'v5.1.0',
      'Offline-first sync improvements and the redesigned onboarding flow for the customer mobile application.',
      dayOffset(12),
      'draft'
    );
    const rLegacy = await insertRelease(
      noah,
      'Legacy Importer Sunset',
      'v0.9.4',
      'Final cut of the legacy CSV importer before it is switched off for every remaining tenant.',
      dayOffset(2),
      'cancelled'
    );

    await event(rPayments, { actorId: maya }, 'created', undefined, 'draft');
    await event(rPayments, { actorId: maya }, 'status_changed', 'draft', 'in_progress');
    await event(rAuth, { actorId: maya }, 'created', undefined, 'draft');
    await event(rAuth, { actorId: maya }, 'status_changed', 'draft', 'in_progress');
    await event(rBilling, { actorId: noah }, 'created', undefined, 'draft');
    await event(rBilling, { actorId: noah }, 'status_changed', 'draft', 'in_progress');
    await event(rBilling, { actorId: noah }, 'status_changed', 'in_progress', 'released');
    await event(rMobile, { actorId: maya }, 'created', undefined, 'draft');
    await event(rLegacy, { actorId: noah }, 'created', undefined, 'draft');
    await event(rLegacy, { actorId: noah }, 'status_changed', 'draft', 'cancelled');

    /* ---- checklist items ---- */
    const item = async (
      releaseId: string,
      title: string,
      category: string,
      required: boolean,
      opts: { assignee?: string; doneBy?: string } = {}
    ): Promise<string> => {
      const done = Boolean(opts.doneBy);
      const res = await client.query<{ id: string }>(
        `INSERT INTO checklist_items (release_id, title, category, required, assignee_id, done, done_by, done_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 THEN now() END) RETURNING id`,
        [releaseId, title, category, required, opts.assignee ?? null, done, opts.doneBy ?? null]
      );
      const id = res.rows[0].id;
      await event(releaseId, { actorId: opts.doneBy ?? opts.assignee ?? maya }, 'checklist_added', undefined, title);
      if (done) await event(releaseId, { actorId: opts.doneBy! }, 'checklist_toggled', 'open', 'done');
      return id;
    };

    // Payments: 4 required (3 done), 1 optional (open) — blocked only on the
    // rollback runbook and the ops sign-off.
    await item(rPayments, 'Regression suite green on staging', 'qa', true, { assignee: riley, doneBy: riley });
    await item(rPayments, 'API docs updated for payout endpoints', 'docs', true, { assignee: noah, doneBy: noah });
    await item(rPayments, 'Pen-test findings triaged', 'security', true, { assignee: maya, doneBy: maya });
    await item(rPayments, 'Rollback runbook rehearsed', 'infra', true, { assignee: riley });
    await item(rPayments, 'Release notes drafted', 'comms', false, { assignee: noah });

    // Auth 3.0: mostly untouched.
    await item(rAuth, 'Key rotation drill completed', 'security', true, { assignee: riley, doneBy: riley });
    await item(rAuth, 'Failover soak test for 24 hours', 'qa', true, { assignee: quinn });
    await item(rAuth, 'Regional runbook updated', 'docs', true, { assignee: riley });
    await item(rAuth, 'On-call rota notified', 'comms', true, { assignee: quinn });

    // Billing hotfix: fully done.
    await item(rBilling, 'Reconciliation replay verified', 'qa', true, { assignee: noah, doneBy: noah });
    await item(rBilling, 'Duplicate rows purged in production', 'infra', true, { assignee: noah, doneBy: noah });
    await item(rBilling, 'Incident summary published', 'docs', true, { assignee: maya, doneBy: maya });

    // Mobile draft: one done, one open required, one optional.
    await item(rMobile, 'Onboarding copy reviewed', 'docs', true, { assignee: quinn, doneBy: quinn });
    await item(rMobile, 'Crash-free rate above 99.5% on beta', 'qa', true, { assignee: riley });
    await item(rMobile, 'Store listing screenshots refreshed', 'comms', false, { assignee: quinn });

    // Cancelled release keeps one never-done item (it is frozen).
    await item(rLegacy, 'Tenant cutover checklist signed off', 'qa', true, { assignee: noah });

    /* ---- blockers ---- */
    const blocker = async (
      releaseId: string,
      reporter: string,
      title: string,
      severity: string,
      opts: { resolvedBy?: string; resolution?: string } = {}
    ): Promise<string> => {
      const resolved = Boolean(opts.resolvedBy);
      const res = await client.query<{ id: string }>(
        `INSERT INTO blockers (release_id, reporter_id, title, severity, status, resolution, resolved_by, resolved_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $5 = 'resolved' THEN now() END) RETURNING id`,
        [releaseId, reporter, title, severity, resolved ? 'resolved' : 'open', opts.resolution ?? null, opts.resolvedBy ?? null]
      );
      await event(releaseId, { actorId: reporter }, 'blocker_reported', undefined, severity);
      if (resolved) await event(releaseId, { actorId: opts.resolvedBy! }, 'blocker_resolved', 'open', 'resolved');
      return res.rows[0].id;
    };

    await blocker(
      rPayments,
      quinn,
      'Stale feature flag left enabled in the payout service',
      'low',
      { resolvedBy: maya, resolution: 'Flag retired and the config entry removed from the deployment manifest.' }
    );
    await blocker(
      rAuth,
      quinn,
      'Session rotation fails under multi-region failover',
      'critical'
    );
    await blocker(
      rMobile,
      riley,
      'Offline cache invalidation regression on Android 14',
      'medium'
    );

    /* ---- deployments ---- */
    const deploy = async (
      releaseId: string,
      environment: string,
      status: string,
      by: string,
      commitSha: string | null,
      notes: string | null
    ): Promise<void> => {
      await client.query(
        `INSERT INTO deployments (release_id, environment, status, commit_sha, notes, deployed_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [releaseId, environment, status, commitSha, notes, by]
      );
      await event(releaseId, { actorId: by }, 'deployed', environment, status);
    };

    await deploy(rPayments, 'staging', 'succeeded', maya, 'a1b2c3d', 'Routine staging rollout of the release branch.');
    await deploy(rPayments, 'uat', 'succeeded', noah, 'a1b2c3d', 'UAT environment refreshed for the QA pass.');
    await deploy(rAuth, 'staging', 'succeeded', maya, 'f4e5d6c', 'Staging rollout ahead of the soak test.');
    await deploy(rAuth, 'uat', 'failed', maya, 'f4e5d6c', 'Health checks failed in region eu-west during the rollout.');
    await deploy(rBilling, 'staging', 'succeeded', noah, '9c8b7a6', 'Hotfix validated on staging.');
    await deploy(
      rBilling,
      'production',
      'succeeded',
      noah,
      '9c8b7a6',
      'Production rollout completed with no error-budget burn.'
    );

    /* ---- approvals ---- */
    const approve = async (releaseId: string, area: string, approver: string, comment: string): Promise<void> => {
      await client.query(
        `INSERT INTO approvals (release_id, area, approver_id, comment) VALUES ($1, $2, $3, $4)`,
        [releaseId, area, approver, comment]
      );
      await event(releaseId, { actorId: approver }, 'approved', area, area);
    };

    // Payments (owner maya): ops sign-off deliberately missing.
    await approve(rPayments, 'qa', noah, 'Regression pack passed on staging and UAT.');
    await approve(rPayments, 'security', admin, 'Pen-test findings closed; no open high-severity issues.');
    // Billing hotfix (owner noah): fully signed off.
    await approve(rBilling, 'qa', maya, 'Replay verified against the production snapshot.');
    await approve(rBilling, 'security', admin, 'Purge script reviewed and reversible.');
    await approve(rBilling, 'ops', maya, 'Error budget impact acceptable for an emergency cut.');
  });

  console.log('  admin@release.local    role=admin');
  console.log('  maya@release.local     role=manager');
  console.log('  noah@release.local     role=manager');
  console.log('  riley@release.local    role=engineer');
  console.log('  quinn@release.local    role=engineer');
  console.log(
    'Seeded 5 releases (1 draft, 2 in_progress, 1 released, 1 cancelled), ' +
      '16 checklist items, 3 blockers (2 open), 6 deployments, 5 approvals.'
  );
}

seed()
  .then(() => pool.end())
  .catch((error) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
    return pool.end();
  });
