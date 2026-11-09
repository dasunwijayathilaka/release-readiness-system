import { describe, expect, it } from 'vitest';
import { addChecklist, createRelease, createSession, deploy, makeShippable, req } from './helpers';

describe('releases', () => {
  it('creates a release as a draft with a zeroed readiness block', async () => {
    const manager = await createSession('manager', 'rel-create');
    const res = await req(manager.cookie).post('/api/releases').send({
      name: 'Payments Platform 9.9',
      version: `v9.${Date.now().toString().slice(-6)}`,
      description: 'A release created directly through the public API.',
      targetDate: '2999-01-01'
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'draft',
      released_at: null,
      owner_id: manager.user.id,
      owner_name: manager.user.displayName
    });
    expect(res.body.data.readiness).toMatchObject({
      ready: false,
      openBlockers: 0,
      approvals: [],
      productionDeployed: false
    });
  });

  it('refuses a duplicate version with 409', async () => {
    const manager = await createSession('manager', 'rel-dup');
    const version = `v7.${Date.now().toString().slice(-6)}`;
    const first = await createRelease(manager.cookie, { version, name: 'Duplicate Probe A' });
    expect(first.version).toBe(version);

    const res = await req(manager.cookie).post('/api/releases').send({
      name: 'Duplicate Probe B',
      version,
      description: 'Same version, different release — must be refused.',
      targetDate: '2999-01-01'
    });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('version');
  });

  it('refuses a past target date and a malformed version', async () => {
    const manager = await createSession('manager', 'rel-validate');
    const past = await req(manager.cookie).post('/api/releases').send({
      name: 'Late Release',
      version: `v6.${Date.now().toString().slice(-6)}`,
      description: 'Target dates in the past are not accepted.',
      targetDate: '2020-01-01'
    });
    expect(past.status).toBe(400);
    expect(past.body.error.code).toBe('bad_request');

    const badVersion = await req(manager.cookie).post('/api/releases').send({
      name: 'Bad Version Release',
      version: '!!',
      description: 'Versions must look like release identifiers.',
      targetDate: '2999-01-01'
    });
    expect(badVersion.status).toBe(400);
  });

  it('filters the list by status and searches by version', async () => {
    const manager = await createSession('manager', 'rel-list');
    const marker = Date.now().toString().slice(-6);
    const draft = await createRelease(manager.cookie, { name: `Filter Draft ${marker}`, version: `vd${marker}.0` });
    const started = await createRelease(manager.cookie, { name: `Filter Started ${marker}`, version: `vs${marker}.0` });
    const promoted = await req(manager.cookie)
      .post(`/api/releases/${started.id}/transitions`)
      .send({ to: 'in_progress' });
    expect(promoted.status).toBe(200);

    const inProgress = await req(manager.cookie).get('/api/releases?status=in_progress&pageSize=100');
    expect(inProgress.status).toBe(200);
    const inProgressIds = (inProgress.body.data as Array<{ id: string }>).map((r) => r.id);
    expect(inProgressIds).toContain(started.id);
    expect(inProgressIds).not.toContain(draft.id);
    expect(inProgress.body.meta).toMatchObject({ page: 1, pageSize: 100 });
    expect(inProgress.body.meta.total).toBeGreaterThanOrEqual(1);

    const searched = await req(manager.cookie).get(`/api/releases?q=vs${marker}`);
    expect(searched.status).toBe(200);
    const found = (searched.body.data as Array<{ id: string }>).map((r) => r.id);
    expect(found).toContain(started.id);
    expect(found).not.toContain(draft.id);
  });

  it('returns the full detail envelope or 404 for unknown ids', async () => {
    const manager = await createSession('manager', 'rel-detail');
    const release = await createRelease(manager.cookie, { name: 'Detail Probe' });
    await addChecklist(manager.cookie, release.id, { title: 'Detail checklist item' });

    const res = await req(manager.cookie).get(`/api/releases/${release.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: release.id, status: 'draft' });
    expect(res.body.data.checklist).toHaveLength(1);
    expect(Array.isArray(res.body.data.blockers)).toBe(true);
    expect(Array.isArray(res.body.data.deployments)).toBe(true);
    expect(Array.isArray(res.body.data.approvals)).toBe(true);
    expect(Array.isArray(res.body.data.events)).toBe(true);
    expect(res.body.data.events[0]).toMatchObject({ type: 'created' });

    const missing = await req(manager.cookie).get('/api/releases/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
  });

  it('edits content while open and refuses it once frozen', async () => {
    const manager = await createSession('manager', 'rel-edit');
    const release = await createRelease(manager.cookie, { name: 'Editable Release' });

    const edited = await req(manager.cookie).patch(`/api/releases/${release.id}`).send({
      name: 'Edited Release Name',
      targetDate: '2999-06-01'
    });
    expect(edited.status).toBe(200);
    expect(edited.body.data.name).toBe('Edited Release Name');

    const engineer = await createSession('engineer', 'rel-edit-eng');
    const denied = await req(engineer.cookie).patch(`/api/releases/${release.id}`).send({ name: 'Nope Release' });
    expect(denied.status).toBe(403);

    const cancelled = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'cancelled' });
    expect(cancelled.status).toBe(200);

    const frozen = await req(manager.cookie).patch(`/api/releases/${release.id}`).send({ name: 'Too Late' });
    expect(frozen.status).toBe(409);
    expect(frozen.body.error.message).toContain('closed to changes');
  });

  it('walks the legal transition matrix and refuses everything else', async () => {
    const manager = await createSession('manager', 'rel-matrix');
    const release = await createRelease(manager.cookie, { name: 'Matrix Release' });

    // draft → released is illegal before any gate is even considered.
    const skipToRelease = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'released' });
    expect(skipToRelease.status).toBe(409);
    expect(skipToRelease.body.error.message).toContain('cannot move');

    const start = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'in_progress' });
    expect(start.status).toBe(200);
    expect(start.body.data.status).toBe('in_progress');

    const same = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'in_progress' });
    expect(same.status).toBe(409);
    expect(same.body.error.message).toContain('already in_progress');

    const back = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'draft' });
    expect(back.status).toBe(200);

    const cancel = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'cancelled' });
    expect(cancel.status).toBe(200);

    const reopen = await req(manager.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'draft' });
    expect(reopen.status).toBe(200);
    expect(reopen.body.data.status).toBe('draft');
  });

  it('filters deployment history by environment, outcome and release', async () => {
    const manager = await createSession('manager', 'rel-deploys');
    const release = await createRelease(manager.cookie, { name: 'Deployment Filter Target' });
    expect((await deploy(manager.cookie, release.id, { environment: 'staging' })).status).toBe(201);
    expect(
      (await deploy(manager.cookie, release.id, { environment: 'uat', status: 'failed' })).status
    ).toBe(201);
    expect(
      (await deploy(manager.cookie, release.id, { environment: 'production' })).status
    ).toBe(409); // gates are not green — the list still holds only the two rows

    const scoped = await req(manager.cookie).get(`/api/deployments?releaseId=${release.id}&pageSize=100`);
    expect(scoped.status).toBe(200);
    expect(scoped.body.data).toHaveLength(2);
    expect(scoped.body.data.map((d: { environment: string }) => d.environment).sort()).toEqual([
      'staging',
      'uat'
    ]);

    const stagingOnly = await req(manager.cookie).get(
      `/api/deployments?releaseId=${release.id}&environment=staging`
    );
    expect(stagingOnly.body.data).toHaveLength(1);
    expect(stagingOnly.body.data[0].environment).toBe('staging');

    const failuresOnly = await req(manager.cookie).get(
      `/api/deployments?releaseId=${release.id}&status=failed`
    );
    expect(failuresOnly.body.data).toHaveLength(1);
    expect(failuresOnly.body.data[0].status).toBe('failed');
    expect(failuresOnly.body.data[0].release_name).toBe('Deployment Filter Target');
  });

  it('validates pagination bounds', async () => {
    const { cookie } = await createSession('manager', 'rel-pagination');
    const zeroPage = await req(cookie).get('/api/releases?page=0');
    expect(zeroPage.status).toBe(400);
    const hugePage = await req(cookie).get('/api/releases?pageSize=1000');
    expect(hugePage.status).toBe(400);
    const ok = await req(cookie).get('/api/releases?page=2&pageSize=5');
    expect(ok.status).toBe(200);
    expect(ok.body.meta).toMatchObject({ page: 2, pageSize: 5 });
  });

  it('treats a released release as terminal and deletes cleanly', async () => {
    const owner = await createSession('admin', 'rel-term-owner');
    const signerA = await createSession('manager', 'rel-term-sa');
    const signerB = await createSession('manager', 'rel-term-sb');
    const release = await createRelease(owner.cookie, { name: 'Terminal Release' });
    await addChecklist(owner.cookie, release.id, { title: 'Terminal checklist item' });
    await makeShippable(owner, signerA, signerB, release.id);

    const ship = await req(owner.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'released' });
    expect(ship.status).toBe(200);
    expect(ship.body.data.status).toBe('released');
    expect(ship.body.data.released_at).not.toBeNull();
    expect(ship.body.data.readiness.productionDeployed).toBe(true);

    for (const to of ['draft', 'in_progress', 'cancelled', 'released']) {
      const res = await req(owner.cookie).post(`/api/releases/${release.id}/transitions`).send({ to });
      expect(res.status, `${to} from released must be refused`).toBe(409);
    }

    const engineer = await createSession('engineer', 'rel-term-eng');
    const deniedDelete = await req(engineer.cookie).delete(`/api/releases/${release.id}`);
    expect(deniedDelete.status).toBe(403);

    const removed = await req(owner.cookie).delete(`/api/releases/${release.id}`);
    expect(removed.status).toBe(200);
    const after = await req(owner.cookie).get(`/api/releases/${release.id}`);
    expect(after.status).toBe(404);
  });
});
