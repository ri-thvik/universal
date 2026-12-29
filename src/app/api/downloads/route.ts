import { asStringArray, guardRate, jsonError, jsonOk } from '@/lib/api/http';
import { isServerless, limits } from '@/lib/runtime';
import { engine } from '@/lib/downloads/engine';
import { clearHistory, getStats, listTasks, persistenceMode } from '@/lib/downloads/store';
import type { TaskStatus } from '@/lib/downloads/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const VALID: TaskStatus[] = ['queued', 'downloading', 'converting', 'completed', 'failed', 'cancelled', 'paused'];

/** GET /api/downloads — queue + history for this instance. */
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const statusParam = asStringArray(params.get('status')?.split(',') ?? undefined, 8);
    const statuses = statusParam.filter((value): value is TaskStatus => VALID.includes(value as TaskStatus));
    const rows = listTasks({
      status: statuses.length ? statuses : undefined,
      batchId: params.get('batchId') ?? undefined,
      search: params.get('search') ?? undefined,
      limit: Number(params.get('limit') ?? 100),
      offset: Number(params.get('offset') ?? 0),
    });
    return jsonOk({
      tasks: rows,
      stats: getStats(),
      activeCount: engine.activeCount(),
      /** Tells the client how much it may trust this data (see README). */
      persistence: persistenceMode(),
      serverless: isServerless(),
      /** Client must mirror finished items to localStorage on serverless. */
      mirrorToClient: isServerless(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** DELETE /api/downloads — clear finished rows for this instance. */
export async function DELETE(request: Request) {
  try {
    guardRate(request, 'clear-history', 20);
    return jsonOk({ removed: clearHistory() });
  } catch (error) {
    return jsonError(error);
  }
}
