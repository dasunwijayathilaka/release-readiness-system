import request from 'supertest';
import { createApp } from '../app';
import { query } from '../db/pool';
import { hashPassword } from '../lib/password';
import type { Role } from '../modules/auth/types';

export const app = createApp({ rateLimitAuth: 100000, rateLimitApi: 1000000 });

let counter = 0;
export function nextId(prefix = 'x'): string {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  role: Role;
  displayName: string;
}

export async function createUser(role: Role, label = 'user'): Promise<TestUser> {
  const email = `${label}-${nextId()}@releaseready.test.local`;
  const password = 'TestPass!2345';
  const displayName = `${label}-${counter}`;
  const hash = await hashPassword(password);
  const result = await query<{ id: string }>(
    'INSERT INTO users (email, password_hash, display_name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email, hash, displayName, role]
  );
  return { id: result.rows[0].id, email, password, role, displayName };
}

export async function login(user: TestUser): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .set('X-Requested-With', 'XMLHttpRequest')
    .send({ email: user.email, password: user.password });
  if (res.status !== 201) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  return cookies.map((c) => c.split(';')[0]).join('; ');
}

export async function createSession(role: Role, label = 'user') {
  const user = await createUser(role, label);
  const cookie = await login(user);
  return { user, cookie };
}

/** Authenticated request helper (also satisfies the CSRF custom-header rule). */
export function req(cookie?: string) {
  const builder = request(app);
  const make = (method: 'get' | 'post' | 'patch' | 'put' | 'delete') => (path: string) => {
    const test = builder[method](path);
    if (cookie) test.set('Cookie', cookie);
    test.set('X-Requested-With', 'XMLHttpRequest');
    return test;
  };
  return { get: make('get'), post: make('post'), patch: make('patch'), put: make('put'), delete: make('delete') };
}

/** Creates a release through the public API (defaults: draft, future target). */
export async function createRelease(
  cookie: string,
  options: { name?: string; version?: string; description?: string; targetDate?: string } = {}
) {
  const res = await req(cookie).post('/api/releases').send({
    name: options.name ?? `Release ${nextId('r')}`,
    version: options.version ?? `v0.${nextId('v')}`,
    description: options.description ?? 'A release created by the automated test suite.',
    targetDate: options.targetDate ?? daysAhead(7)
  });
  if (res.status !== 201) throw new Error(`createRelease failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; status: string; version: string; owner_id: string };
}

/** Adds a checklist item (manager cookie) and returns its row. */
export async function addChecklist(
  cookie: string,
  releaseId: string,
  options: { title?: string; category?: string; required?: boolean; assigneeId?: string } = {}
) {
  const res = await req(cookie)
    .post(`/api/releases/${releaseId}/checklist`)
    .send({
      title: options.title ?? `Item ${nextId('c')}`,
      category: options.category ?? 'qa',
      required: options.required ?? true,
      ...(options.assigneeId ? { assigneeId: options.assigneeId } : {})
    });
  if (res.status !== 201) throw new Error(`addChecklist failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; done: boolean; title: string };
}

/** Ticks a checklist item (any signed-in user). */
export async function toggleChecklist(cookie: string, releaseId: string, itemId: string) {
  return req(cookie).patch(`/api/releases/${releaseId}/checklist/${itemId}`).send({});
}

/** Raises a blocker against a release (any signed-in user). */
export async function reportBlocker(
  cookie: string,
  releaseId: string,
  options: { title?: string; severity?: string } = {}
) {
  const res = await req(cookie)
    .post(`/api/releases/${releaseId}/blockers`)
    .send({
      title: options.title ?? `Blocker ${nextId('b')}`,
      severity: options.severity ?? 'high'
    });
  if (res.status !== 201) throw new Error(`reportBlocker failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data as { id: string; status: string; severity: string };
}

/** Records a deployment (manager/admin). */
export async function deploy(
  cookie: string,
  releaseId: string,
  options: { environment?: string; status?: string; commitSha?: string } = {}
) {
  return req(cookie)
    .post(`/api/releases/${releaseId}/deployments`)
    .send({
      environment: options.environment ?? 'staging',
      status: options.status ?? 'succeeded',
      ...(options.commitSha ? { commitSha: options.commitSha } : {})
    });
}

/** Signs off an area of a release (manager/admin, never the owner). */
export async function approve(cookie: string, releaseId: string, area: string, comment?: string) {
  return req(cookie)
    .post(`/api/releases/${releaseId}/approvals`)
    .send({ area, ...(comment ? { comment } : {}) });
}

/**
 * Drives a freshly created release all the way to shippable except where a
 * test deliberately stops: required checklist done, no blockers, three
 * sign-offs (by a non-owner), succeeded production deployment.
 */
export async function makeShippable(
  owner: { cookie: string; user: TestUser },
  signerA: { cookie: string; user: TestUser },
  signerB: { cookie: string; user: TestUser },
  releaseId: string
): Promise<void> {
  const detail = await req(owner.cookie).get(`/api/releases/${releaseId}`);
  if (detail.body.data.status === 'draft') {
    const started = await req(owner.cookie)
      .post(`/api/releases/${releaseId}/transitions`)
      .send({ to: 'in_progress' });
    if (started.status !== 200) throw new Error(`start release failed: ${started.status}`);
  }
  const checklist = detail.body.data.checklist as Array<{ id: string; required: boolean; done: boolean }>;
  for (const item of checklist.filter((i) => i.required && !i.done)) {
    const res = await toggleChecklist(owner.cookie, releaseId, item.id);
    if (res.status !== 200) throw new Error(`toggleChecklist failed: ${res.status}`);
  }
  const blockers = detail.body.data.blockers as Array<{ id: string; status: string }>;
  for (const blocker of blockers.filter((b) => b.status === 'open')) {
    const res = await req(signerA.cookie)
      .patch(`/api/blockers/${blocker.id}`)
      .send({ status: 'resolved', resolution: 'Cleared by the automated readiness chain.' });
    if (res.status !== 200) throw new Error(`resolveBlocker failed: ${res.status}`);
  }
  // Three areas, signed by two non-owners (the owner cannot sign at all).
  const signers = [signerA, signerA, signerB];
  for (const [index, area] of ['qa', 'security', 'ops'].entries()) {
    const res = await approve(signers[index].cookie, releaseId, area, 'Approved in the readiness chain.');
    if (res.status !== 201) throw new Error(`approve(${area}) failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const prod = await deploy(owner.cookie, releaseId, { environment: 'production' });
  if (prod.status !== 201) throw new Error(`production deploy failed: ${prod.status} ${JSON.stringify(prod.body)}`);
}

/** YYYY-MM-DD offset from today (negative = past). */
export function daysAgo(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

/** YYYY-MM-DD offset into the future (target dates). */
export function daysAhead(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}
