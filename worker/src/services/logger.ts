import pino from 'pino';
import type { DestinationStream } from 'pino';

const defaultOptions: pino.LoggerOptions = {
  level: process.env.LOG_LEVEL ?? 'info',
  base: { pid: false },
  transport: process.env.VERCEL
    ? undefined
    : {
        target: 'pino/file',
        options: { destination: 'worker.log' },
      },
};

/**
 * Creates a pino logger instance for the worker.
 * In production (Vercel), logs go to stdout only.
 */
export function createLogger(name?: string): pino.Logger {
  const options: pino.LoggerOptions = {
    ...defaultOptions,
    mixin: name ? { name } : undefined,
  };

  return pino(options);
}

/**
 * Logs an informational message.
 */
export function info(message: string, meta?: unknown): void {
  // Can be used when a full logger instance isn't needed
  console.info(`[worker] ${message}`, meta ?? {});
}

/**
 * Logs a warning message.
 */
export function warn(message: string, meta?: unknown): void {
  console.warn(`[worker] ${message}`, meta ?? {});
}

/**
 * Logs an error message.
 */
export function error(message: string, meta?: unknown): void {
  console.error(`[worker] ${message}`, meta ?? {});
}