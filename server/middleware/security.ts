import type { RequestHandler } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { config } from '../config';
import { forbidden } from '../lib/errors';

export { cookieParser };

export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      scriptSrc: config.isProd ? ["'self'"] : ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      formAction: ["'self'"]
    }
  },
  crossOriginResourcePolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'no-referrer' },
  hsts: config.isProd ? undefined : false
});

const allowedOrigins = [
  config.appOrigin,
  'http://localhost:5171',
  'http://127.0.0.1:5171',
  'http://localhost:3001',
  'http://127.0.0.1:3001'
];

/** Explicit CORS allowlist with credentials; unknown origins get no CORS headers. */
export const corsPolicy = cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) callback(null, true);
    else callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Requested-With'],
  maxAge: 600
});

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF defence for cookie-authenticated mutations:
 *  1. custom header required (cross-site forms cannot set it, and the CORS
 *     allowlist blocks the preflight for foreign origins), and
 *  2. Origin (when present) must match the request host.
 */
export const csrfGuard: RequestHandler = (req, _res, next) => {
  if (!MUTATING.has(req.method) || !req.path.startsWith('/api')) return next();
  if (req.get('x-requested-with') !== 'XMLHttpRequest') {
    return next(forbidden('Missing X-Requested-With header'));
  }
  const origin = req.get('origin');
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return next(forbidden('Invalid Origin header'));
    }
    if (originHost !== (req.get('host') ?? '')) {
      return next(forbidden('Cross-origin request blocked'));
    }
  }
  next();
};

export function apiLimiter(limit = config.rateLimitApi): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests, please slow down' } });
    }
  });
}

export function loginLimiter(limit = config.rateLimitAuth): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) =>
      `${ipKeyGenerator(req.ip ?? '0.0.0.0')}:${String(req.body?.email ?? '').toLowerCase()}`,
    handler: (_req, res) => {
      res
        .status(429)
        .json({ error: { code: 'rate_limited', message: 'Too many login attempts, please try again later' } });
    }
  });
}
