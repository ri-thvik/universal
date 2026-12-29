import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/lib/core/logger';
import { dataDir, isServerless, limits, supportsLocalFiles } from '@/lib/runtime';
import type { PublicTask, TaskStatus } from './types';

/**
 * In-memory task store — the database replacement.
 *
 * ⚠️ Honest scope of this storage:
 *  • **Per server process.** Two separate serverless instances never share
 *    state, and a cold start loses everything that is not in the local JSON
 *    snapshot. Nothing here pretends otherwise: the UI clearly labels history
 *    as "this session / this instance".
 *  • **Local JSON snapshot.** In a long-lived local/desktop process, task
 *    metadata is mirrored to `data/tasks.json` (atomic write) so history
 *    survives restarts. This is disabled on serverless.
 *  • **Client mirror.** Finished-task metadata is additionally mirrored to the
 *    browser's localStorage so a user still sees their own history across
 *    instances/redeploys (see `src/lib/local-store.ts`).
 */

const TERMINAL: TaskStatus[] = ['completed', 'failed', 'cancelled'];
const ACTIVE: TaskStatus[] = ['queued', 'downloading', 'converting'];
const MAX_TASKS = limits.taskMemoryLimit;

interface Snapshot {
  version: 1;
  savedAt: string;
  tasks: PublicTask[];
}

const globalForStore = globalThis as typeof globalThis & {
  __umdTasks?: Map<string, PublicTask>;
  __umdStoreLoaded?: boolean;
};

const tasks: Map<string, PublicTask> = globalForStore.__umdTasks ?? new Map();
globalForStore.__umdTasks = tasks;

function snapshotPath(): string | null {
  if (!supportsLocalFiles()) return null;
  try {
    const dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'tasks.json');
  } catch {
    return null;
  }
}

let persistTimer: NodeJS.Timeout | undefined;

/** Atomic, debounced write of task metadata (local mode only). */
function schedulePersist(): void {
  const file = snapshotPath();
  if (!file) return;
  if (persistTimer) return; // already pending
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    try {
      const records = [...tasks.values()].slice(0, MAX_TASKS);
      const payload: Snapshot = { version: 1, savedAt: new Date().toISOString(), tasks: records };
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, file);
    } catch (error) {
      logger.debug('task snapshot skipped', { error: (error as Error).message });
    }
  }, 1200);
  if (typeof persistTimer.unref === 'function') persistTimer.unref();
}

/** Restores the local snapshot; non-terminal records become retryable failures. */
function loadSnapshot(): void {
  if (globalForStore.__umdStoreLoaded) return;
  globalForStore.__umdStoreLoaded = true;
  const file = snapshotPath();
  if (!file) return;
  try {
    if (!fs.existsSync(file)) return;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot;
    for (const task of parsed.tasks ?? []) {
      if (!task?.id || tasks.has(task.id)) continue;
      if (TERMINAL.includes(task.status as TaskStatus)) {
        tasks.set(task.id, task);
        continue;
      }
      // A restart killed any in-flight work: mark it honestly as failed.
      tasks.set(task.id, {
        ...task,
        status: 'failed',
        phase: null,
        progress: 0,
        speedBps: null,
        etaSeconds: null,
        errorCode: 'TIMEOUT',
        errorMessage: 'This download was interrupted by a restart. Press retry to run it again.',
      });
    }
    if (parsed.tasks?.length) logger.info('task snapshot restored', { restored: tasks.size });
  } catch (error) {
    logger.warn('task snapshot unreadable, starting empty', { error: (error as Error).message });
  }
}

/** Drops the oldest records once the in-memory cap is reached. */
function evict(): void {
  if (tasks.size <= MAX_TASKS) return;
  const ordered = [...tasks.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  for (const task of ordered) {
    if (tasks.size <= MAX_TASKS) break;
    if (TERMINAL.includes(task.status)) tasks.delete(task.id);
  }
}

export interface NewTaskValues {
  sourceUrl: string;
  platform: string;
  platformLabel?: string | null;
  mediaType: string;
  title?: string | null;
  author?: string | null;
  thumbnail?: string | null;
  durationSeconds?: number | null;
  formatId?: string | null;
  outputFormat: string;
  quality?: string | null;
  status?: TaskStatus;
  phase?: string | null;
  totalBytes?: number | null;
  batchId?: string | null;
  meta?: unknown;
}

export function createTask(values: NewTaskValues): PublicTask {
  loadSnapshot();
  const now = new Date().toISOString();
  const task: PublicTask = {
    id: crypto.randomUUID(),
    batchId: values.batchId ?? null,
    sourceUrl: values.sourceUrl,
    platform: values.platform,
    platformLabel: values.platformLabel ?? null,
    mediaType: values.mediaType,
    title: values.title ?? null,
    author: values.author ?? null,
    thumbnail: values.thumbnail ?? null,
    durationSeconds: values.durationSeconds ?? null,
    formatId: values.formatId ?? null,
    outputFormat: values.outputFormat,
    quality: values.quality ?? null,
    status: values.status ?? 'queued',
    phase: values.phase ?? 'queued',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: values.totalBytes ?? null,
    speedBps: null,
    etaSeconds: null,
    errorMessage: null,
    errorCode: null,
    fileName: null,
    attempt: 1,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  tasks.set(task.id, task);
  evict();
  schedulePersist();
  return task;
}

export function getTaskRow(id: string): PublicTask | undefined {
  loadSnapshot();
  if (!id || !/^[0-9a-f-]{8,36}$/i.test(id)) return undefined;
  return tasks.get(id);
}

export function patchTask(id: string, patch: Partial<PublicTask>): PublicTask | undefined {
  const current = tasks.get(id);
  if (!current) return undefined;
  const next: PublicTask = {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  };
  tasks.set(id, next);
  schedulePersist();
  return next;
}

export interface ListOptions {
  status?: TaskStatus[];
  batchId?: string;
  limit?: number;
  offset?: number;
  search?: string;
}

export function listTasks(options: ListOptions = {}): PublicTask[] {
  loadSnapshot();
  const needle = options.search?.toLowerCase();
  let records = [...tasks.values()];
  if (options.status?.length) {
    const wanted = new Set(options.status);
    records = records.filter((task) => wanted.has(task.status));
  }
  if (options.batchId) records = records.filter((task) => task.batchId === options.batchId);
  if (needle) {
    records = records.filter(
      (task) => (task.title ?? '').toLowerCase().includes(needle) || task.sourceUrl.toLowerCase().includes(needle),
    );
  }
  records.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const offset = options.offset ?? 0;
  return records.slice(offset, offset + Math.min(options.limit ?? 100, 300));
}

/** Oldest queued record, used by the scheduler. */
export function takeNextQueued(): PublicTask | undefined {
  loadSnapshot();
  const queued = [...tasks.values()]
    .filter((task) => task.status === 'queued')
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  return queued[0];
}

export function clearHistory(): number {
  loadSnapshot();
  let removed = 0;
  for (const [id, task] of tasks) {
    if (TERMINAL.includes(task.status)) {
      tasks.delete(id);
      removed += 1;
    }
  }
  schedulePersist();
  logger.info('history cleared', { removed });
  return removed;
}

export function deleteTaskRow(id: string): boolean {
  const removed = tasks.delete(id);
  if (removed) schedulePersist();
  return removed;
}

/** Keeps the in-memory map bounded (oldest terminal records first). */
export function pruneHistory(): void {
  evict();
  schedulePersist();
}

export function recoverInterrupted(): number {
  loadSnapshot();
  let recovered = 0;
  for (const [id, task] of tasks) {
    if (!ACTIVE.includes(task.status)) continue;
    tasks.set(id, {
      ...task,
      status: 'failed',
      phase: null,
      speedBps: null,
      etaSeconds: null,
      errorCode: 'TIMEOUT',
      errorMessage: isServerless()
        ? 'Task state is not persistent in this serverless environment. Run the app locally for long-running downloads.'
        : 'This download was interrupted by a restart. Press retry to continue.',
    });
    recovered += 1;
  }
  if (recovered) {
    logger.warn('recovered interrupted downloads', { count: recovered });
    schedulePersist();
  }
  return recovered;
}

export function isActiveStatus(status: string): boolean {
  return ACTIVE.includes(status as TaskStatus);
}

/** Records are already client-safe: no paths, no internals, no secrets. */
export function toPublicTask(task: PublicTask): PublicTask {
  return task;
}

export interface DownloadStats {
  total: number;
  completed: number;
  failed: number;
  active: number;
  queued: number;
  totalBytes: number;
}

export function getStats(): DownloadStats {
  loadSnapshot();
  const stats: DownloadStats = { total: 0, completed: 0, failed: 0, active: 0, queued: 0, totalBytes: 0 };
  for (const task of tasks.values()) {
    stats.total += 1;
    stats.totalBytes += task.downloadedBytes;
    if (task.status === 'completed') stats.completed += 1;
    else if (task.status === 'failed') stats.failed += 1;
    else if (task.status === 'queued') stats.queued += 1;
    else if (isActiveStatus(task.status)) stats.active += 1;
  }
  return stats;
}

/** True when this instance can persist anything at all. */
export function persistenceMode(): 'local-file' | 'memory-only' {
  return snapshotPath() ? 'local-file' : 'memory-only';
}
