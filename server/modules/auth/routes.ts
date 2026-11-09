import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { query } from '../../db/pool';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../../lib/errors';
import { dummyVerify, hashPassword, verifyPassword } from '../../lib/password';
import { hashToken, newSessionToken, sessionExpiry } from '../../lib/session';
import { validate } from '../../lib/validate';
import { requireAuth, requireRole } from '../../middleware/auth';
import type { Role, SafeUser } from './types';

const loginSchema = z.object({
  email: z.string().trim().min(3).max(254).email('Invalid email address'),
  password: z.string().min(1, 'Password is required').max(200)
});

const createUserSchema = z.object({
  email: z.string().trim().min(3).max(254).email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
  displayName: z.string().trim().min(2, 'Name is too short').max(120),
  role: z.enum(['engineer', 'manager', 'admin'])
});

const updateUserSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120).optional(),
    role: z.enum(['engineer', 'manager', 'admin']).optional(),
    isActive: z.boolean().optional(),
    password: z.string().min(8).max(200).optional()
  })
  .refine((value) => Object.values(value).some((v) => v !== undefined), {
    message: 'At least one field must be provided'
  });

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  is_active: boolean;
}

function toSafeUser(row: UserRow): SafeUser & { isActive: boolean } {
  return { id: row.id, email: row.email, displayName: row.display_name, role: row.role, isActive: row.is_active };
}

export function authRouter(options: { loginLimiter?: RequestHandler } = {}) {
  const router = Router();
  const limiter = options.loginLimiter;

  const loginChain: RequestHandler[] = [];
  if (limiter) loginChain.push(limiter);

  router.post('/login', ...loginChain, validate({ body: loginSchema }), async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const result = await query<UserRow & { password_hash: string }>(
      `SELECT id, email, password_hash, display_name, role, is_active
         FROM users WHERE lower(email) = lower($1)`,
      [email]
    );
    const user = result.rows[0];
    if (!user) {
      await dummyVerify(password);
      throw unauthorized('Invalid email or password');
    }
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) throw unauthorized('Invalid email or password');
    if (!user.is_active) throw forbidden('This account has been deactivated');

    const token = newSessionToken();
    await query(`INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`, [
      user.id,
      hashToken(token),
      sessionExpiry()
    ]);
    res.cookie(config.cookieName, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      maxAge: config.sessionTtlHours * 3600 * 1000
    });
    res.status(201).json({ data: toSafeUser(user) });
  });

  router.post('/logout', async (req, res) => {
    const token = req.cookies?.[config.cookieName] as string | undefined;
    if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    res.clearCookie(config.cookieName, { path: '/' });
    res.json({ data: { ok: true } });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ data: req.user });
  });

  /** Managers pick assignees from the directory; engineers stay out (403). */
  router.get('/users', requireRole('manager', 'admin'), async (_req, res) => {
    const result = await query<UserRow>(
      `SELECT id, email, display_name, role, is_active FROM users ORDER BY display_name ASC`
    );
    res.json({ data: result.rows.map(toSafeUser) });
  });

  router.post('/users', requireRole('admin'), validate({ body: createUserSchema }), async (req, res) => {
    const body = req.body as z.infer<typeof createUserSchema>;
    const passwordHash = await hashPassword(body.password);
    try {
      const result = await query<UserRow>(
        `INSERT INTO users (email, password_hash, display_name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, role, is_active`,
        [body.email.toLowerCase(), passwordHash, body.displayName, body.role]
      );
      res.status(201).json({ data: toSafeUser(result.rows[0]) });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        throw conflict('A user with that email already exists');
      }
      throw error;
    }
  });

  router.patch(
    '/users/:id',
    requireRole('admin'),
    validate({
      params: z.object({ id: z.string().uuid('Invalid user id') }),
      body: updateUserSchema
    }),
    async (req, res) => {
      const { id } = req.params as { id: string };
      const body = req.body as Partial<{ displayName: string; role: Role; isActive: boolean; password: string }>;

      if (id === req.user!.id) {
        if (body.isActive === false) throw badRequest('You cannot deactivate your own account');
        if (body.role && body.role !== req.user!.role) throw badRequest('You cannot change your own role');
      }

      const sets: string[] = [];
      const values: unknown[] = [];
      const add = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (body.displayName !== undefined) add('display_name', body.displayName);
      if (body.role !== undefined) add('role', body.role);
      if (body.isActive !== undefined) add('is_active', body.isActive);
      if (body.password !== undefined) add('password_hash', await hashPassword(body.password));
      if (sets.length === 0) throw badRequest('No valid fields to update');
      values.push(id);

      const result = await query<UserRow>(
        `UPDATE users SET ${sets.join(', ')}, updated_at = now()
          WHERE id = $${values.length}
          RETURNING id, email, display_name, role, is_active`,
        values as never
      );
      const row = result.rows[0];
      if (!row) throw notFound('User not found');
      if (body.isActive === false) await query('DELETE FROM sessions WHERE user_id = $1', [id]);
      res.json({ data: toSafeUser(row) });
    }
  );

  /**
   * Removes an account outright (sessions cascade; any sign-offs it held are
   * dropped with it). Admin-only, and never yourself.
   */
  router.delete(
    '/users/:id',
    requireRole('admin'),
    validate({ params: z.object({ id: z.string().uuid('Invalid user id') }) }),
    async (req, res) => {
      const { id } = req.params as { id: string };
      if (id === req.user!.id) throw badRequest('You cannot delete your own account');
      const result = await query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
      if (result.rows.length === 0) throw notFound('User not found');
      res.json({ data: { ok: true } });
    }
  );

  return router;
}
