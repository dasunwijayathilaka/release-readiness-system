import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import { badRequest } from './errors';

export interface Schemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function formatIssues(error: ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message
  }));
}

/** Server-side validation of body, query and route params against zod schemas. */
export function validate(schemas: Schemas): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (schemas.body) req.body = schemas.body.parse(req.body);
      if (schemas.params) req.params = schemas.params.parse(req.params) as never;
      if (schemas.query) {
        const parsed = schemas.query.parse(req.query);
        // Express 5 exposes req.query as a getter, so define an own property.
        Object.defineProperty(req, 'query', {
          value: parsed,
          writable: true,
          enumerable: true,
          configurable: true
        });
      }
      next();
    } catch (err) {
      next(err instanceof ZodError ? badRequest('Validation failed', formatIssues(err)) : err);
    }
  };
}
