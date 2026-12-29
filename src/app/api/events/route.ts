import { engine } from '@/lib/downloads/engine';
import { logger } from '@/lib/core/logger';
import { getStats, listTasks, persistenceMode } from '@/lib/downloads/store';
import { isServerless } from '@/lib/runtime';
import type { TaskEvent } from '@/lib/downloads/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/events — Server-Sent Events stream with real download progress.
 *
 * The first frame replays the current queue *and* the aggregate stats so a
 * freshly opened tab is immediately in sync without an extra request. Events
 * carry already-sanitised task objects (no paths, no internals, no secrets).
 *
 * Scope note: this stream reflects the instance that answered the request. In a
 * serverless deployment two tabs may be served by different instances and will
 * not see each other's tasks — the client mirrors finished items to localStorage
 * for that reason.
 */
export async function GET(request: Request) {
  engine.init();
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: (TaskEvent & { stats?: unknown; serverless?: boolean; persistence?: string }) | { type: 'removed' | 'cleared'; tasks: unknown[] }) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true;
        }
      };

      try {
        const rows = listTasks({ limit: 60 });
        send({
          type: 'update',
          tasks: rows,
          stats: getStats(),
          serverless: isServerless(),
          persistence: persistenceMode(),
        });
      } catch (error) {
        logger.debug('initial SSE snapshot failed', { error: (error as Error).message });
      }

      const unsubscribe = engine.subscribe(send);
      const keepAlive = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': keep-alive\n\n'));
        } catch {
          closed = true;
        }
      }, 15_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      request.signal.addEventListener('abort', cleanup, { once: true });
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
