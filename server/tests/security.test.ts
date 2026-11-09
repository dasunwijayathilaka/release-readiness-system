import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from './helpers';
import { approve, createRelease, createSession, req } from './helpers';

describe('security', () => {
  it('rejects a cookie-authenticated mutation without the custom header', async () => {
    const { cookie } = await createSession('manager', 'sec-noheader');
    const res = await request(app).post('/api/releases').set('Cookie', cookie).send({
      name: 'No Header Release',
      version: 'v9.9.1',
      description: 'A request that never carries the CSRF header.',
      targetDate: '2999-01-01'
    });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('X-Requested-With');
  });

  it('rejects a mutation sent from a foreign origin', async () => {
    const { cookie } = await createSession('manager', 'sec-origin');
    const res = await request(app)
      .post('/api/releases')
      .set('Cookie', cookie)
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Origin', 'http://evil.example')
      .send({
        name: 'Foreign Release',
        version: 'v9.9.2',
        description: 'A request that originates from another site.',
        targetDate: '2999-01-01'
      });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('Cross-origin');
  });

  it('walls every protected surface behind 401', async () => {
    const manager = await createSession('manager', 'sec-anon');
    const release = await createRelease(manager.cookie, { name: 'Anon Probe' });

    const paths = [
      '/api/releases',
      `/api/releases/${release.id}`,
      '/api/blockers',
      '/api/deployments',
      '/api/dashboard',
      '/api/auth/me'
    ];
    for (const path of paths) {
      const res = await req().get(path);
      expect(res.status, `${path} should demand auth`).toBe(401);
    }
  });

  it('refuses release creation to engineers', async () => {
    const engineer = await createSession('engineer', 'sec-create');
    const res = await req(engineer.cookie).post('/api/releases').send({
      name: 'Sneaky Release',
      version: 'v8.8.8',
      description: 'Engineers plan releases through their managers.',
      targetDate: '2999-01-01'
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('refuses transitions, deployments and sign-offs to engineers', async () => {
    const manager = await createSession('manager', 'sec-owner');
    const engineer = await createSession('engineer', 'sec-eng2');
    const release = await createRelease(manager.cookie, { name: 'Guarded Release' });

    const transition = await req(engineer.cookie)
      .post(`/api/releases/${release.id}/transitions`)
      .send({ to: 'in_progress' });
    expect(transition.status).toBe(403);

    const deployment = await req(engineer.cookie)
      .post(`/api/releases/${release.id}/deployments`)
      .send({ environment: 'staging', status: 'succeeded' });
    expect(deployment.status).toBe(403);

    const signoff = await req(engineer.cookie)
      .post(`/api/releases/${release.id}/approvals`)
      .send({ area: 'qa' });
    expect(signoff.status).toBe(403);
  });

  it('refuses blocker resolution to engineers', async () => {
    const manager = await createSession('manager', 'sec-blk-owner');
    const engineer = await createSession('engineer', 'sec-blk-eng');
    const release = await createRelease(manager.cookie, { name: 'Blocker Guard' });
    const reported = await req(engineer.cookie)
      .post(`/api/releases/${release.id}/blockers`)
      .send({ title: 'A blocker engineers cannot clear', severity: 'high' });
    expect(reported.status).toBe(201);

    const res = await req(engineer.cookie)
      .patch(`/api/blockers/${reported.body.data.id}`)
      .send({ status: 'resolved', resolution: 'Trying to self-clear the blocker.' });
    expect(res.status).toBe(403);
  });

  it('keeps admin-only user administration closed to managers and engineers', async () => {
    const manager = await createSession('manager', 'sec-mgr-users');
    const engineer = await createSession('engineer', 'sec-eng-users');
    const body = {
      email: `wannabe-${Date.now()}@releaseready.test.local`,
      password: 'SomePass!2345',
      displayName: 'Wannabe Admin',
      role: 'admin'
    };
    const asManager = await req(manager.cookie).post('/api/auth/users').send(body);
    expect(asManager.status).toBe(403);
    const asEngineer = await req(engineer.cookie).post('/api/auth/users').send(body);
    expect(asEngineer.status).toBe(403);
  });

  it('blocks a release owner from approving their own release', async () => {
    const owner = await createSession('manager', 'sec-self-approve');
    const release = await createRelease(owner.cookie, { name: 'Self Approval Probe' });
    const res = await approve(owner.cookie, release.id, 'qa');
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('your own release');
  });

  it('blocks another manager from withdrawing someone else’s sign-off', async () => {
    const owner = await createSession('manager', 'sec-revoke-owner');
    const holder = await createSession('manager', 'sec-revoke-holder');
    const other = await createSession('manager', 'sec-revoke-other');
    const release = await createRelease(owner.cookie, { name: 'Revoke Guard' });

    const granted = await approve(holder.cookie, release.id, 'ops');
    expect(granted.status).toBe(201);

    const res = await req(other.cookie).delete(`/api/releases/${release.id}/approvals/ops`);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('original sign-off holder');
  });

  it('answers engineers with 403 (not 404) for well-formed unknown ids', async () => {
    const engineer = await createSession('engineer', 'sec-unknown-id');
    const res = await req(engineer.cookie)
      .post('/api/releases/00000000-0000-4000-8000-000000000000/transitions')
      .send({ to: 'in_progress' });
    expect(res.status).toBe(403);
  });

  it('serves strict security headers without the framework fingerprint', async () => {
    const { cookie } = await createSession('manager', 'sec-headers');
    const res = await req(cookie).get('/api/releases');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });
});
