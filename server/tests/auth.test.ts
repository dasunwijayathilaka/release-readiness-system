import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { app } from './helpers';
import { createUser, createSession, login, req } from './helpers';

describe('auth', () => {
  it('signs in with valid credentials and returns a safe user', async () => {
    const user = await createUser('manager', 'auth-login');
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: user.email, password: user.password });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: 'manager'
    });
    expect(JSON.stringify(res.body.data)).not.toContain('password');
    const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
    expect(cookies.length).toBeGreaterThan(0);
    expect(cookies[0]).toContain('release10_sid=');
    expect(cookies[0]).toContain('HttpOnly');
  });

  it('rejects a wrong password with 401', async () => {
    const user = await createUser('engineer', 'auth-badpw');
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: user.email, password: 'WrongPassword!1' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('rejects an unknown email with 401', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: `ghost-${Date.now()}@releaseready.test.local`, password: 'Whatever!12345' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('unauthorized');
  });

  it('serves the signed-in user at /me and 401 without a session', async () => {
    const { user, cookie } = await createSession('engineer', 'auth-me');
    const ok = await req(cookie).get('/api/auth/me');
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ id: user.id, role: 'engineer' });

    const anon = await req().get('/api/auth/me');
    expect(anon.status).toBe(401);
    expect(anon.body.error.code).toBe('unauthorized');
  });

  it('logout invalidates the session', async () => {
    const { cookie } = await createSession('manager', 'auth-logout');
    const out = await req(cookie).post('/api/auth/logout').send({});
    expect(out.status).toBe(200);
    const after = await req(cookie).get('/api/auth/me');
    expect(after.status).toBe(401);
  });

  it('refuses a deactivated account at login with 403', async () => {
    const admin = await createSession('admin', 'auth-admin-deact');
    const created = await req(admin.cookie)
      .post('/api/auth/users')
      .send({
        email: `deact-${Date.now()}@releaseready.test.local`,
        password: 'TempPass!2345',
        displayName: 'Deactivated Person',
        role: 'engineer'
      });
    expect(created.status).toBe(201);

    const patch = await req(admin.cookie)
      .patch(`/api/auth/users/${created.body.data.id}`)
      .send({ isActive: false });
    expect(patch.status).toBe(200);
    expect(patch.body.data.isActive).toBe(false);

    const res = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: created.body.data.email, password: 'TempPass!2345' });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('deactivated');
  });

  it('opens the user directory to managers but not engineers', async () => {
    const engineer = await createSession('engineer', 'auth-eng-dir');
    const denied = await req(engineer.cookie).get('/api/auth/users');
    expect(denied.status).toBe(403);

    const manager = await createSession('manager', 'auth-mgr-dir');
    const allowed = await req(manager.cookie).get('/api/auth/users');
    expect(allowed.status).toBe(200);
    expect(Array.isArray(allowed.body.data)).toBe(true);
    expect(allowed.body.data.length).toBeGreaterThan(0);
  });

  it('lets an admin create users and refuses duplicate emails', async () => {
    const admin = await createSession('admin', 'auth-admin-create');
    const email = `newbie-${Date.now()}@releaseready.test.local`;
    const created = await req(admin.cookie)
      .post('/api/auth/users')
      .send({ email, password: 'NewUserPass!1', displayName: 'New Engineer', role: 'engineer' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ email, role: 'engineer', isActive: true });

    const duplicate = await req(admin.cookie)
      .post('/api/auth/users')
      .send({ email: email.toUpperCase(), password: 'NewUserPass!1', displayName: 'Clone', role: 'engineer' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('conflict');
  });

  it('blocks admins from deactivating or re-roling themselves', async () => {
    const admin = await createSession('admin', 'auth-admin-self');
    const deact = await req(admin.cookie).patch(`/api/auth/users/${admin.user.id}`).send({ isActive: false });
    expect(deact.status).toBe(400);
    expect(deact.body.error.message).toContain('your own account');

    const role = await req(admin.cookie)
      .patch(`/api/auth/users/${admin.user.id}`)
      .send({ role: 'engineer' });
    expect(role.status).toBe(400);
    expect(role.body.error.message).toContain('your own role');
  });

  it('lets an admin delete accounts but never their own', async () => {
    const admin = await createSession('admin', 'auth-admin-del');
    const doomed = await req(admin.cookie).post('/api/auth/users').send({
      email: `doomed-${Date.now()}@releaseready.test.local`,
      password: 'TempPass!2345',
      displayName: 'Doomed Account',
      role: 'engineer'
    });
    expect(doomed.status).toBe(201);

    const self = await req(admin.cookie).delete(`/api/auth/users/${admin.user.id}`);
    expect(self.status).toBe(400);
    expect(self.body.error.message).toContain('your own account');

    const removed = await req(admin.cookie).delete(`/api/auth/users/${doomed.body.data.id}`);
    expect(removed.status).toBe(200);

    const list = await req(admin.cookie).get('/api/auth/users');
    expect((list.body.data as Array<{ id: string }>).some((u) => u.id === doomed.body.data.id)).toBe(false);

    const loginAgain = await request(app)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: doomed.body.data.email, password: 'TempPass!2345' });
    expect(loginAgain.status).toBe(401);

    const missing = await req(admin.cookie).delete('/api/auth/users/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
  });

  it('throttles repeated failed logins per (IP + email) with 429', async () => {
    // A dedicated app instance with a tiny limit — the shipped default stays strict.
    const tight = createApp({ rateLimitAuth: 3, rateLimitApi: 1000000 });
    const email = `throttle-${Date.now()}@releaseready.test.local`;
    const attempt = () =>
      request(tight)
        .post('/api/auth/login')
        .set('X-Requested-With', 'XMLHttpRequest')
        .send({ email, password: 'NotTheRight!1' });

    const first = await attempt();
    const second = await attempt();
    const third = await attempt();
    expect([first.status, second.status, third.status]).toEqual([401, 401, 401]);

    const fourth = await attempt();
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.code).toBe('rate_limited');

    // A different account on the same IP still signs in (key includes email).
    const otherUser = await createUser('engineer', 'auth-throttle-other');
    const other = await request(tight)
      .post('/api/auth/login')
      .set('X-Requested-With', 'XMLHttpRequest')
      .send({ email: otherUser.email, password: otherUser.password });
    expect(other.status).toBe(201);
  });
});
