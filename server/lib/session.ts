import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config';

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only the SHA-256 hash of a session token is stored in the database. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionExpiry(): Date {
  return new Date(Date.now() + config.sessionTtlHours * 3600 * 1000);
}
