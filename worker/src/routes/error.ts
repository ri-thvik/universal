import type { Request, Response } from 'express';
import { AppError } from '@/lib/core/errors';
import { createLogger } from '@/services/logger';

const logger = createLogger('worker-error');

/**
 * Global error handler for the worker API.
 */
export function handleError(err: unknown, req: Request, res: Response): Response {
  logger.error('Unhandled worker error', { error: err, stack: (err as Error)?.stack });

  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message } });
  }

  // Log the full error but send a generic client message
  const message = 'An unexpected error occurred. Please try again later.';

  return res.status(500).json({ error: { code: 'INTERNAL', message } });
}

/**
 * Validates the shared secret for authenticated routes.
 */
export function validateSharedSecret(req: Request, res: Response, next: Function): void {
  const secret = req.headers['x-worker-secret'] as string | undefined;

  if (secret !== process.env.WORKER_SHARED_SECRET) {
    return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
  }

  next();
}