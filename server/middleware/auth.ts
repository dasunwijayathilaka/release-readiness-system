import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config';
import { query } from '../db/pool';
import { forbidden, unauthorized } from '../lib/errors';
import { hashToken } from '../lib/session';
import type { Role } from '../modules/auth/types';

/** Resolves the session cookie into req.user (never trusts client-supplied ids). */
export const attachUser: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const token = req.cookies?.[config.cookieName] as string | undefined;
    if (!token) return next();
    const result = await query(
      `SELECT u.id, u.email, u.display_name, u.role, s.id AS session_id
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.is_active = true`,
      [hashToken(token)]
    );
    const row = result.rows[0];
    if (!row) return next();
    req.user = { id: row.id, email: row.email, displayName: row.display_name, role: row.role as Role };
    await query(
      `UPDATE sessions SET last_seen_at = now()
        WHERE id = $1 AND last_seen_at < now() - interval '5 minutes'`,
      [row.session_id]
    );
    next();
  } catch (error) {
    next(error);
  }
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next();
};

/** Role check - evaluated server-side on every protected operation. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}
