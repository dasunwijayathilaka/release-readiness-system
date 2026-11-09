import { describe, expect, it } from 'vitest';
import { createRelease, createSession, reportBlocker, req } from './helpers';

describe('blockers', () => {
  it('lets any signed-in user raise a blocker and trails it', async () => {
    const manager = await createSession('manager', 'blk-owner');
    const engineer = await createSession('engineer', 'blk-reporter');
    const release = await createRelease(manager.cookie, { name: 'Blocker Target' });

    const res = await req(engineer.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Checkout latency spikes at peak', severity: 'critical' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      release_id: release.id,
      severity: 'critical',
      status: 'open',
      reporter_id: engineer.user.id,
      reporter_name: engineer.user.displayName,
      resolution: null
    });

    const detail = await req(manager.cookie).get(`/api/releases/${release.id}`);
    const events = detail.body.data.events as Array<{ type: string; to_value: string }>;
    expect(events.some((e) => e.type === 'blocker_reported' && e.to_value === 'Checkout latency spikes at peak')).toBe(
      true
    );
  });

  it('refuses unknown releases, bad severities and frozen releases', async () => {
    const manager = await createSession('manager', 'blk-validate');
    const missing = await req(manager.cookie)
      .post('/api/releases/00000000-0000-4000-8000-000000000000/blockers')
      .send({ title: 'Orphan blocker here', severity: 'high' });
    expect(missing.status).toBe(404);

    const release = await createRelease(manager.cookie, { name: 'Blocker Validation' });
    const badSeverity = await req(manager.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Bad severity blocker', severity: 'apocalyptic' });
    expect(badSeverity.status).toBe(400);

    await req(manager.cookie).post(`/api/releases/${release.id}/transitions`).send({ to: 'cancelled' });
    const frozen = await req(manager.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Too late to report', severity: 'low' });
    expect(frozen.status).toBe(409);
    expect(frozen.body.error.message).toContain('closed to changes');
  });

  it('filters the board by status, severity and release, worst first', async () => {
    const manager = await createSession('manager', 'blk-list');
    const release = await createRelease(manager.cookie, { name: 'Board Filter Target' });
    await reportBlocker(manager.cookie, release.id, { title: 'Low noise', severity: 'low' });
    await reportBlocker(manager.cookie, release.id, { title: 'Critical outage', severity: 'critical' });

    const scoped = await req(manager.cookie).get(`/api/blockers?releaseId=${release.id}&pageSize=100`);
    expect(scoped.status).toBe(200);
    const rows = scoped.body.data as Array<{ id: string; title: string; severity: string }>;
    expect(rows).toHaveLength(2);
    expect(rows[0].severity).toBe('critical');
    expect(rows[0].title).toBe('Critical outage');

    const openOnly = await req(manager.cookie).get(`/api/blockers?releaseId=${release.id}&status=open`);
    expect(openOnly.body.data).toHaveLength(2);

    const criticalOnly = await req(manager.cookie).get(
      `/api/blockers?releaseId=${release.id}&severity=critical`
    );
    expect(criticalOnly.body.data).toHaveLength(1);
    expect(criticalOnly.body.data[0].title).toBe('Critical outage');

    const otherRelease = await req(manager.cookie).get(
      `/api/blockers?releaseId=00000000-0000-4000-8000-000000000000`
    );
    expect(otherRelease.body.data).toHaveLength(0);
    expect(otherRelease.body.meta.total).toBe(0);
  });

  it('resolves with a written resolution and reopens cleanly', async () => {
    const manager = await createSession('manager', 'blk-decide');
    const engineer = await createSession('engineer', 'blk-decide-eng');
    const release = await createRelease(manager.cookie, { name: 'Resolve Target' });
    const blocker = await reportBlocker(engineer.cookie, release.id, { severity: 'high' });

    const noResolution = await req(manager.cookie)
      .patch(`/api/blockers/${blocker.id}`)
      .send({ status: 'resolved' });
    expect(noResolution.status).toBe(400);
    expect(JSON.stringify(noResolution.body.error.details)).toContain('resolution');

    const resolved = await req(manager.cookie)
      .patch(`/api/blockers/${blocker.id}`)
      .send({ status: 'resolved', resolution: 'Rolled back the offending config change.' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({
      status: 'resolved',
      resolution: 'Rolled back the offending config change.',
      resolved_by: manager.user.id
    });
    expect(resolved.body.data.resolved_at).not.toBeNull();

    const again = await req(manager.cookie)
      .patch(`/api/blockers/${blocker.id}`)
      .send({ status: 'resolved', resolution: 'Trying to resolve twice.' });
    expect(again.status).toBe(409);
    expect(again.body.error.message).toContain('already resolved');

    const reopened = await req(manager.cookie).patch(`/api/blockers/${blocker.id}`).send({ status: 'open' });
    expect(reopened.status).toBe(200);
    expect(reopened.body.data).toMatchObject({ status: 'open', resolution: null, resolved_by: null });
    expect(reopened.body.data.resolved_at).toBeNull();

    const reopenAgain = await req(manager.cookie).patch(`/api/blockers/${blocker.id}`).send({ status: 'open' });
    expect(reopenAgain.status).toBe(409);
    expect(reopenAgain.body.error.message).toContain('already open');
  });

  it('refuses resolution on frozen releases and unknown ids', async () => {
    const owner = await createSession('admin', 'blk-frozen-owner');
    const signerA = await createSession('manager', 'blk-frozen-sa');
    const signerB = await createSession('manager', 'blk-frozen-sb');
    const release = await createRelease(owner.cookie, { name: 'Frozen Blocker Target' });

    // Cancel first: the blocker cannot even be raised afterwards…
    await req(owner.cookie).post(`/api/releases/${release.id}/transitions`).send({ to: 'cancelled' });
    const blocked = await req(owner.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'Raised after cancellation', severity: 'low' });
    expect(blocked.status).toBe(409);

    // …and a blocker raised while open freezes with the release.
    const release2 = await createRelease(owner.cookie, { name: 'Frozen Blocker Target 2' });
    const blocker = await reportBlocker(signerA.cookie, release2.id, { severity: 'medium' });
    await req(owner.cookie).post(`/api/releases/${release2.id}/transitions`).send({ to: 'cancelled' });

    const frozenResolve = await req(owner.cookie)
      .patch(`/api/blockers/${blocker.id}`)
      .send({ status: 'resolved', resolution: 'Cleared after the release was cancelled.' });
    expect(frozenResolve.status).toBe(409);
    expect(frozenResolve.body.error.message).toContain('closed to changes');

    void signerB;
    const missing = await req(owner.cookie)
      .patch('/api/blockers/00000000-0000-4000-8000-000000000000')
      .send({ status: 'open' });
    expect(missing.status).toBe(404);
  });
});
