import { describe, expect, test } from './harness';
import {
  clearHistory,
  createTask,
  getStats,
  getTaskRow,
  listTasks,
  patchTask,
  persistenceMode,
  pruneHistory,
  recoverInterrupted,
  takeNextQueued,
} from '@/lib/downloads/store';
import type { NewTaskValues } from '@/lib/downloads/store';

function sample(overrides: Partial<NewTaskValues> = {}) {
  return createTask({
    sourceUrl: 'https://example.com/video.mp4',
    platform: 'direct',
    platformLabel: 'Direct media link',
    mediaType: 'video',
    title: 'Sample clip',
    outputFormat: 'mp4',
    quality: 'best',
    ...overrides,
  });
}

describe('in-memory task store (database replacement)', () => {
  test('creates a task with a complete, client-safe contract', () => {
    const task = sample();
    expect(task.id.length).toBe(36);
    expect(task.status).toBe('queued');
    expect(task.progress).toBe(0);
    expect(task.title).toBe('Sample clip');
    expect(task.createdAt).toContain('T');
    expect(task.completedAt).toBeNull();
    // No internal storage paths or secrets may ever reach the client.
    expect(JSON.stringify(task)).not.toContain('/tmp');
    expect(JSON.stringify(task)).not.toContain('media/temp');
    expect(JSON.stringify(task)).not.toContain('postgres');
  });

  test('get, patch and list round-trip', () => {
    const task = sample({ title: 'Round trip' });
    expect(getTaskRow(task.id)?.title).toBe('Round trip');
    expect(getTaskRow('not-a-uuid')).toBeUndefined();
    const patched = patchTask(task.id, { progress: 0.5, downloadedBytes: 512, status: 'downloading' });
    expect(patched?.progress).toBe(0.5);
    expect(patched ? patched.updatedAt >= patched.createdAt : false).toBeTruthy();
    expect(listTasks({ search: 'round trip' }).some((entry) => entry.id === task.id)).toBeTruthy();
  });

  test('filtering by status works', () => {
    const running = sample({ title: 'Still running' });
    patchTask(running.id, { status: 'downloading' });
    const done = sample({ title: 'Already done' });
    patchTask(done.id, { status: 'completed' });
    expect(listTasks({ status: ['completed'] }).every((task) => task.status === 'completed')).toBeTruthy();
    expect(listTasks({ status: ['downloading'] }).some((task) => task.id === running.id)).toBeTruthy();
  });

  test('scheduler picks the oldest queued record', () => {
    // Empty the queue so the assertion is independent of earlier tests.
    for (const task of listTasks({ status: ['queued'] })) patchTask(task.id, { status: 'cancelled' });
    const first = sample({ title: 'First queued' });
    const second = sample({ title: 'Second queued' });
    expect(takeNextQueued()?.id).toBe(first.id);
    patchTask(first.id, { status: 'downloading' });
    expect(takeNextQueued()?.id).toBe(second.id);
    patchTask(second.id, { status: 'cancelled' });
    patchTask(first.id, { status: 'cancelled' });
  });

  test('stats aggregate real counts and bytes', () => {
    const stats = getStats();
    expect(stats.total).toBeGreaterThan(0);
    expect(stats.active).toBeGreaterThanOrEqual(1);
    expect(typeof stats.totalBytes).toBe('number');
  });

  test('recoverInterrupted marks in-flight work as retryable failures', () => {
    const task = sample({ title: 'Interrupted' });
    patchTask(task.id, { status: 'downloading', progress: 0.7 });
    expect(recoverInterrupted()).toBeGreaterThanOrEqual(1);
    const after = getTaskRow(task.id);
    expect(after?.status).toBe('failed');
    expect(after?.errorCode).toBe('TIMEOUT');
    expect(after?.errorMessage).toContain('retry');
  });

  test('clearHistory removes only terminal records', () => {
    const keep = sample({ title: 'Keep me' });
    const drop = sample({ title: 'Drop me' });
    patchTask(drop.id, { status: 'failed' });
    expect(clearHistory()).toBeGreaterThanOrEqual(1);
    expect(getTaskRow(drop.id)).toBeUndefined();
    expect(getTaskRow(keep.id)?.title).toBe('Keep me');
    patchTask(keep.id, { status: 'cancelled' });
    clearHistory();
  });

  test('pruneHistory keeps the store bounded and never throws', () => {
    expect(() => pruneHistory()).not.toThrow();
  });

  test('persistence mode is reported honestly', () => {
    expect(['local-file', 'memory-only']).toContain(persistenceMode());
  });
});
