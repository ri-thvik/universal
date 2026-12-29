'use client';

import type { PublicTask } from '@/lib/downloads/types';
import type { AppConfig } from '@/lib/settings';

/**
 * Browser-side persistence layer (no database involved).
 *
 * On Vercel every serverless instance has its own short-lived memory, so the
 * browser is the only place that can reliably keep *your* history and
 * preferences. Two small localStorage records are used:
 *
 *  • `umd:settings:v1` — user preferences (a few hundred bytes)
 *  • `umd:history:v1`  — finished-download metadata, capped at 150 entries
 *
 * Only metadata is stored client-side: never file contents, never credentials,
 * never server paths. Everything degrades silently when storage is unavailable
 * (private browsing mode, quota exceeded).
 *
 * History is exposed through `useSyncExternalStore` so React can read an
 * external store without hydration mismatches or cascading renders.
 */

const SETTINGS_KEY = 'umd:settings:v1';
const HISTORY_KEY = 'umd:history:v1';
export const HISTORY_LIMIT = 150;

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const EMPTY: PublicTask[] = [];

function safeGet(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, value);
  } catch {
    // Quota exceeded / storage disabled — preferences simply stay in memory.
  }
}

function safeRemove(key: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

// ------------------------------------------------------------------- settings

export function loadLocalSettings(): Partial<AppConfig> | null {
  const raw = safeGet(SETTINGS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalSettings(settings: AppConfig): void {
  // Persist plain preferences only.
  const { storageLabel: _ignored, ...preferences } = settings;
  void _ignored;
  safeSet(SETTINGS_KEY, JSON.stringify(preferences));
}

export function clearLocalSettings(): void {
  safeRemove(SETTINGS_KEY);
}

// -------------------------------------------------------------------- history

/** Metadata-only mirror of a finished download. */
export interface HistoryEntry {
  id: string;
  title: string | null;
  platform: string;
  platformLabel: string | null;
  mediaType: string;
  outputFormat: string;
  quality: string | null;
  status: string;
  sourceUrl: string;
  thumbnail: string | null;
  author: string | null;
  fileName: string | null;
  totalBytes: number | null;
  downloadedBytes: number;
  durationSeconds: number | null;
  errorMessage: string | null;
  errorCode: string | null;
  batchId: string | null;
  createdAt: string;
  completedAt: string | null;
}

/** Restores a mirrored entry as a fully shaped task object for the UI. */
function hydrate(entry: HistoryEntry): PublicTask {
  const bytes = entry.downloadedBytes ?? entry.totalBytes ?? 0;
  const completed = entry.status === 'completed';
  return {
    ...entry,
    status: entry.status as PublicTask['status'],
    phase: completed ? 'done' : null,
    progress: completed ? 1 : 0,
    downloadedBytes: completed ? bytes : 0,
    speedBps: null,
    etaSeconds: null,
    formatId: null,
    attempt: 1,
    updatedAt: entry.completedAt ?? entry.createdAt,
  };
}

const historyStore = {
  listeners: new Set<() => void>(),
  cache: null as PublicTask[] | null,
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    window.addEventListener('storage', listener);
    return () => {
      this.listeners.delete(listener);
      window.removeEventListener('storage', listener);
    };
  },
  getSnapshot(): PublicTask[] {
    if (!this.cache) {
      const raw = safeGet(HISTORY_KEY);
      const entries: HistoryEntry[] = raw ? safeParse(raw) : [];
      this.cache = entries.map(hydrate);
    }
    return this.cache;
  },
  getServerSnapshot(): PublicTask[] {
    return EMPTY;
  },
  /** Replaces the mirrored list and notifies subscribers. */
  write(entries: HistoryEntry[]) {
    const trimmed = entries.slice(0, HISTORY_LIMIT);
    safeSet(HISTORY_KEY, JSON.stringify(trimmed));
    this.cache = trimmed.map(hydrate);
    for (const listener of this.listeners) listener();
  },
};

function safeParse(raw: string): HistoryEntry[] {
  try {
    const parsed = JSON.parse(raw) as HistoryEntry[];
    return Array.isArray(parsed) ? parsed.filter((entry) => entry && typeof entry.id === 'string') : [];
  } catch {
    return [];
  }
}

export function subscribeHistory(listener: () => void): () => void {
  return historyStore.subscribe(listener);
}

export function getHistorySnapshot(): PublicTask[] {
  return historyStore.getSnapshot();
}

export function getHistoryServerSnapshot(): PublicTask[] {
  return historyStore.getServerSnapshot();
}

/** Merges one finished task into the mirrored history (newest first). */
export function rememberTask(task: PublicTask): void {
  if (!TERMINAL.has(task.status)) return;
  const entry: HistoryEntry = {
    id: task.id,
    title: task.title,
    platform: task.platform,
    platformLabel: task.platformLabel,
    mediaType: task.mediaType,
    outputFormat: task.outputFormat,
    quality: task.quality,
    status: task.status,
    sourceUrl: task.sourceUrl,
    thumbnail: task.thumbnail,
    author: task.author,
    fileName: task.fileName,
    totalBytes: task.totalBytes,
    downloadedBytes: task.downloadedBytes,
    durationSeconds: task.durationSeconds,
    errorMessage: task.errorMessage,
    errorCode: task.errorCode,
    batchId: task.batchId,
    createdAt: task.createdAt,
    completedAt: task.completedAt,
  };
  const existing = safeGet(HISTORY_KEY);
  const rest = existing ? safeParse(existing).filter((item) => item.id !== entry.id) : [];
  historyStore.write([entry, ...rest]);
}

export function clearLocalHistory(): void {
  historyStore.write([]);
}
