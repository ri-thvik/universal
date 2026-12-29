import fs from 'node:fs';
import path from 'node:path';
import { logger } from '@/lib/core/logger';
import { dataDir, supportsLocalFiles } from '@/lib/runtime';

/**
 * Application settings.
 *
 * Storage strategy (no database):
 *  • **Local/desktop** — mirrored to `data/settings.json` so preferences survive
 *    restarts of the same machine.
 *  • **Serverless** — process memory only. Every instance may return different
 *    values, so the browser also mirrors settings to localStorage and always
 *    sends them back when submitting work (see `src/lib/local-store.ts`).
 *
 * Only non-sensitive, validated preferences are stored. Never secrets, never
 * absolute filesystem paths.
 */

export interface AppConfig {
  theme: 'dark' | 'light' | 'system';
  defaultVideoFormat: string;
  defaultAudioFormat: string;
  preferredQuality: string;
  maxConcurrentDownloads: number;
  autoClearTemp: boolean;
  notifications: boolean;
  /** 0 = unlimited. Applied to yt-dlp (--limit-rate) and direct stream reads. */
  bandwidthLimitKbps: number;
  language: string;
  /** Preserve titles/tags during FFmpeg conversions where supported. */
  embedMetadata: boolean;
  /** Read-only, non-sensitive label describing where finished files land. */
  storageLabel: string;
}

export const DEFAULT_SETTINGS: AppConfig = {
  theme: 'dark',
  defaultVideoFormat: 'mp4',
  defaultAudioFormat: 'mp3',
  preferredQuality: 'best',
  maxConcurrentDownloads: 3,
  autoClearTemp: true,
  notifications: true,
  bandwidthLimitKbps: 0,
  language: 'en',
  embedMetadata: true,
  storageLabel: 'server storage (media/downloads)',
};

const VIDEO_FORMATS = new Set(['mp4', 'webm', 'mkv', 'mov', 'original']);
const AUDIO_FORMATS = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'opus', 'ogg', 'original']);
const QUALITIES = new Set([
  'best',
  'original',
  '2160p',
  '1440p',
  '1080p',
  '720p',
  '480p',
  '360p',
  '320kbps',
  '256kbps',
  '192kbps',
  '128kbps',
]);
const LANGUAGES = new Set(['en', 'hi', 'es', 'fr', 'de', 'pt', 'ar']);
const THEMES = new Set(['dark', 'light', 'system']);

function settingsFile(): string | null {
  if (!supportsLocalFiles()) return null;
  try {
    const dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'settings.json');
  } catch {
    return null;
  }
}

const globalForSettings = globalThis as typeof globalThis & { __umdSettings?: AppConfig };

function readLocal(): Partial<AppConfig> | null {
  const file = settingsFile();
  if (!file) return null;
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<AppConfig>;
  } catch (error) {
    logger.warn('settings file unreadable, using defaults', { error: (error as Error).message });
    return null;
  }
}

function writeLocal(value: AppConfig): void {
  const file = settingsFile();
  if (!file) return;
  try {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (error) {
    logger.debug('settings write skipped', { error: (error as Error).message });
  }
}

/** Server-side view of the settings: defaults → local file → process memory. */
export function getSettings(): AppConfig {
  if (globalForSettings.__umdSettings) return globalForSettings.__umdSettings;
  const stored = readLocal();
  const merged: AppConfig = { ...DEFAULT_SETTINGS, ...(stored ?? {}), storageLabel: DEFAULT_SETTINGS.storageLabel };
  globalForSettings.__umdSettings = merged;
  return merged;
}

function clamp(patch: Partial<AppConfig>): Partial<AppConfig> {
  const next: Partial<AppConfig> = {};
  if (patch.theme && THEMES.has(patch.theme)) next.theme = patch.theme;
  if (patch.defaultVideoFormat && VIDEO_FORMATS.has(patch.defaultVideoFormat)) next.defaultVideoFormat = patch.defaultVideoFormat;
  if (patch.defaultAudioFormat && AUDIO_FORMATS.has(patch.defaultAudioFormat)) next.defaultAudioFormat = patch.defaultAudioFormat;
  if (patch.preferredQuality && QUALITIES.has(patch.preferredQuality)) next.preferredQuality = patch.preferredQuality;
  if (patch.maxConcurrentDownloads !== undefined) {
    const value = Number(patch.maxConcurrentDownloads);
    if (Number.isFinite(value)) next.maxConcurrentDownloads = Math.min(6, Math.max(1, Math.floor(value)));
  }
  if (patch.autoClearTemp !== undefined) next.autoClearTemp = Boolean(patch.autoClearTemp);
  if (patch.notifications !== undefined) next.notifications = Boolean(patch.notifications);
  if (patch.embedMetadata !== undefined) next.embedMetadata = Boolean(patch.embedMetadata);
  if (patch.bandwidthLimitKbps !== undefined) {
    const value = Number(patch.bandwidthLimitKbps);
    if (Number.isFinite(value) && value >= 0) next.bandwidthLimitKbps = Math.min(10_000_000, Math.floor(value));
  }
  if (patch.language && LANGUAGES.has(patch.language)) next.language = patch.language;
  return next;
}

/** Applies a validated partial update to the process/local settings. */
export function updateSettings(patch: Partial<AppConfig>): AppConfig {
  const current = getSettings();
  const applied = clamp(patch);
  const next: AppConfig = { ...current, ...applied, storageLabel: DEFAULT_SETTINGS.storageLabel };
  globalForSettings.__umdSettings = next;
  writeLocal(next);
  logger.info('settings updated', { keys: Object.keys(applied) });
  return next;
}

/** Only the keys that actually changed (used for logging and SSE hints). */
export function diffSettings(current: AppConfig, patch: Partial<AppConfig>): string[] {
  return Object.keys(clamp(patch));
}
