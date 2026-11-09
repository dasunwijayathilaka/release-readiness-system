import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors';
import { formatIssues } from '../lib/validate';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
};

interface PgLikeError {
  code?: string;
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof AppError) {
    return res
      .status(error.status)
      .json({ error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
  }
  if (error instanceof ZodError) {
    return res
      .status(400)
      .json({ error: { code: 'bad_request', message: 'Validation failed', details: formatIssues(error) } });
  }

  const type = (error as { type?: string })?.type;
  if (type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'bad_request', message: 'Malformed JSON body' } });
  }
  if (type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large' } });
  }

  const pgCode = (error as PgLikeError)?.code;
  if (typeof pgCode === 'string') {
    if (pgCode === '23505') return res.status(409).json({ error: { code: 'conflict', message: 'That record already exists' } });
    if (pgCode === '23503') return res.status(409).json({ error: { code: 'conflict', message: 'A related record is missing or still in use' } });
    if (pgCode === '23514') return res.status(400).json({ error: { code: 'bad_request', message: 'A value violates a database rule' } });
    if (pgCode === 'P0001') return res.status(409).json({ error: { code: 'conflict', message: 'The request violates a database rule' } });
  }

  // Unexpected error: log server-side only; never expose internals to clients.
  console.error('[error]', error instanceof Error ? `${error.name}: ${error.message}` : error);
  res.status(500).json({ error: { code: 'internal_error', message: 'Internal server error' } });
};
