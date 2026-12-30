import type { TaskState } from './services/downloads';
import type { Config } from './config';

// In-memory task store (shared across the worker process)
const tasks = new Map<string, TaskState>();
const taskSubscribers = new Set<(task: TaskState) => void>();

/**
 * Gets the current task summary statistics.
 */
export function getTaskSummary(): { total: number; active: number; completed: number; failed: number; queued: number } {
  const total = tasks.size;
  const active = [...tasks.values()].filter((t) => t.status === 'downloading').length;
  const completed = [...tasks.values()].filter((t) => t.status === 'completed').length;
  const failed = [...tasks.values()].filter((t) => t.status === 'failed').length;
  const queued = [...tasks.values()].filter((t) => t.status === 'queued').length;
  return { total, active, completed, failed, queued };
}

/**
 * Subscribes to task progress updates.
 * Returns an unsubscribe function.
 */
export function subscribeProgress(callback: (task: TaskStateFull) => void): () => void {
  // This is a simplified version; a full implementation would use
  // an EventEmitter or similar pattern
  taskSubscribers.add(callback);
  return () => {
    taskSubscribers.delete(callback);
  };
}

/**
 * Creates and initializes the worker instance.
 */
export async function createWorker(): Promise<WorkerInstance> {
  // Load any persisted tasks from snapshot
  loadSnapshot();

  return {
    getStatus,
    submitDownload,
    getTask,
    listTasks,
    cancelTask,
    retryTask,
    subscribeProgress,
    getTaskSummary,
  };
}

interface WorkerInstance {
  getStatus: () => Promise<{ tasks: number; running: number; queue: number }>;
  submitDownload: (task: DownloadRequest) => Promise<TaskState>;
  getTask: (taskId: string) => Promise<TaskState | null>;
  listTasks: (opts?: { status?: string[] }) => TaskState[];
  cancelTask: (taskId: string) => Promise<TaskState | null>;
  retryTask: (taskId: string) => Promise<TaskState | null>;
  subscribeProgress: (callback: (progress: TaskStateFull) => void) => () => void;
  getTaskSummary: () => { total: number; active: number; completed: number; failed: number; queued: number };
}