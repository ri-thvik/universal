/**
 * Worker API Client for Universal Media Downloader.
 *
 * This module provides server-side authenticated access to the cloud download worker.
 * The worker runs as a separate long-lived process (outside Vercel serverless functions)
 * and handles all yt-dlp/FFmpeg operations, storage upload, and progress tracking.
 *
 * Usage:
 *   Server-side (API routes, SSR):
 *     import { analyzeUrl, submitDownload, getTask, listTasks, checkHealth } from '@/lib/worker-client';
 *
 *   Environment variables required on Vercel:
 *     - WORKER_BASE_URL: The worker service URL (e.g., https://worker.example.com)
 *     - WORKER_SHARED_SECRET: Shared secret for authentication
 *
 * The browser never sees the shared secret - all requests go through Vercel API routes.
 */

import { fetchOEmbed } from '@/lib/platforms/http';
import { validatePublicUrl, detectPlatform } from '@/lib/core/security';
import { engineStatus, extractMetadata, mapYtDlpInfo } from '@/lib/platforms/ytdlp';
import { mapYtDlpInfo as mapInfo, type RawInfo } from '@/lib/platforms/adapters/ytdlp-adapter';
import { PLATFORMS } from '@/lib/platforms/registry';
import type { MediaInfo } from '@/lib/platforms/types';

// Worker API base path - these routes are on the same Vercel instance
const WORKER_API_PREFIX = '/api/worker';
const SHARED_SECRET = process.env.WORKER_SHARED_SECRET;

/**
 * Analyzes a media URL and returns available formats.
 * Goes through the worker service for real extraction.
 */
export async function analyzeUrl(url: string): Promise<MediaInfo> {
  // First, validate the URL using our security checks
  let validatedUrl: URL;
  try {
    validatedUrl = validatePublicUrl(url);
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('BLOCKED_HOST')) {
      throw new Error('BLOCKED_HOST: ' + error.message);
    }
    if (error instanceof Error && error.message.includes('INVALID_URL')) {
      throw new Error('INVALID_URL: ' + error.message);
    }
    throw new Error('URL validation failed: ' + (error instanceof Error ? error.message : 'Unknown error'));
  }

  const host = validatedUrl.hostname;
  const platform = detectPlatform(host);

  // Check if the worker is available
  if (!SHARED_SECRET) {
    // Fallback to client-side analysis if worker not configured
    // Use the existing platform adapter
    const status = await engineStatus();
    if (!status.available) {
      // Try oEmbed fallback
      const oembed = await fetchOEmbed(url, host);
      if (oembed) {
        return {
          sourceUrl: url,
          platform: platform.id,
          platformLabel: platform.label,
          mediaType: 'video',
          title: oembed.title ?? 'Media from ' + platform.label,
          author: oembed.author ?? null,
          thumbnail: oembed.thumbnail ?? null,
          durationSeconds: null,
          webpage: url,
          extractor: 'oembed-fallback',
          formats: [],
          entries: [],
          engine: 'metadata-only',
          warnings: ['Worker not configured; showing public metadata only.'],
        };
      }
      throw new Error('Extraction engine unavailable and no public metadata available');
    }

    // Run analysis locally
    const { json } = await extractMetadata(url);
    const info = mapInfo(url, platform.id, json as RawInfo);
    return info;
  }

  // Use the worker service (same Vercel instance)
  const response = await fetch(`${WORKER_API_PREFIX}/analyze`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(SHARED_SECRET && { 'X-Worker-Secret': SHARED_SECRET }),
    },
    body: JSON.stringify({ url }),
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || 'Analysis failed');
  }

  return response.json();
}

/**
 * Submits a new download task to the worker.
 */
export async function submitDownload(payload: {
  url: string;
  platform: string;
  platformLabel: string;
  mediaType: string;
  title?: string | null;
  formatId?: string | null;
  outputFormat: string;
  quality?: string | null;
}): Promise<{
  id: string;
  status: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  errorMessage: string | null;
  errorCode: string | null;
  fileName: string | null;
  attempt: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured. Set WORKER_SHARED_SECRET.');
  }

  const response = await fetch(`${WORKER_API_PREFIX}/downloads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Worker-Secret': SHARED_SECRET,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || 'Failed to submit download');
  }

  return response.json();
}

/**
 * Gets the status of a specific download task.
 */
export async function getTask(taskId: string): Promise<{
  id: string;
  status: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number | null;
  etaSeconds: number | null;
  errorMessage: string | null;
  errorCode: string | null;
  fileName: string | null;
  attempt: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  platform: string;
  platformLabel: string | null;
  mediaType: string;
  title: string | null;
  author: string | null;
  thumbnail: string | null;
  formatId: string | null;
  outputFormat: string;
  quality: string | null;
  sourceUrl: string;
  batchId: string | null;
  phase: string | null;
  engine: string | null;
}> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured.');
  }

  const response = await fetch(`${WORKER_API_PREFIX}/downloads/${taskId}`, {
    headers: {
      'X-Worker-Secret': SHARED_SECRET,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorData = await response.json();
    if (errorData.error?.code === 'TASK_NOT_FOUND') throw new Error('Task not found');
    throw new Error(errorData.error?.message || 'Failed to get task');
  }

  return response.json();
}

/**
 * Lists all download tasks.
 */
export async function listTasks(opts?: { status?: string[] }): Promise<{
  tasks: Array<{
    id: string;
    status: string;
    progress: number;
    downloadedBytes: number;
    totalBytes: number | null;
    speedBps: number | null;
    etaSeconds: number | null;
    errorMessage: string | null;
    errorCode: string | null;
    fileName: string | null;
    attempt: number;
    createdAt: string;
    updatedAt: string;
    completedAt: string | null;
    platform: string;
    platformLabel: string | null;
    mediaType: string;
    title: string | null;
    author: string | null;
    thumbnail: string | null;
    formatId: string | null;
    outputFormat: string;
    quality: string | null;
    sourceUrl: string;
    batchId: string | null;
    phase: string | null;
    engine: string | null;
  }>;
  stats: {
    total: number;
    active: number;
    completed: number;
    failed: number;
    queued: number;
    totalBytes: number;
  };
}> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured.');
  }

  const url = new URL(`${WORKER_API_PREFIX}/downloads`, '');
  if (opts?.status) {
    url.searchParams.set('status', opts.status.join(','));
  }

  const response = await fetch(url.toString(), {
    headers: {
      'X-Worker-Secret': SHARED_SECRET,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error('Failed to list tasks');
  }

  return response.json();
}

/**
 * Cancels a download task.
 */
export async function cancelTask(taskId: string): Promise<void> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured.');
  }

  const response = await fetch(`${WORKER_API_PREFIX}/downloads/${taskId}/cancel`, {
    method: 'POST',
    headers: {
      'X-Worker-Secret': SHARED_SECRET,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || 'Failed to cancel task');
  }
}

/**
 * Retries a failed/cancelled download task.
 */
export async function retryTask(taskId: string): Promise<void> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured.');
  }

  const response = await fetch(`${WORKER_API_PREFIX}/downloads/${taskId}/retry`, {
    method: 'POST',
    headers: {
      'X-Worker-Secret': SHARED_SECRET,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(errorData.error?.message || 'Failed to retry task');
  }
}

/**
 * Checks if the worker is healthy.
 */
export async function checkHealth(): Promise<{
  ok: boolean;
  version: string;
  mode: string;
  downloadsEnabled: boolean;
  extractor: string;
  extractorVersion: string;
  ffmpeg: boolean;
  ffmpegVersion: string;
  localFiles: boolean;
  maxConcurrentDownloads: number;
  totalTasks: number;
  activeTasks: number;
  completedTasks: number;
  failedTasks: number;
  queuedTasks: number;
}> {
  if (!SHARED_SECRET) {
    throw new Error('Worker not configured.');
  }

  const response = await fetch(`${WORKER_API_PREFIX}/health`, {
    headers: {
      'X-Worker-Secret': SHARED_SECRET,
    },
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error('Worker health check failed');
  }

  return response.json();
}

/**
 * Detects the platform from a URL hostname.
 */
export function detectPlatformFromUrl(url: string): { id: string; label: string; supportsDownload: boolean } {
  try {
    const validated = validatePublicUrl(url);
    const platform = detectPlatform(validated.url.hostname);
    return {
      id: platform.id,
      label: platform.label,
      // A platform supports download if its engine is 'ytdlp' (not 'direct' or 'metadata-only')
      supportsDownload: platform.engine === 'ytdlp',
    };
  } catch (error: any) {
    return { id: 'direct', label: 'Direct media link', supportsDownload: false };
  }
}

/**
 * Estimates the target size for a download based on format and duration.
 */
export function estimateTargetSize(format: {
  sizeBytes?: number;
  kind: 'video' | 'audio' | 'image';
  abr?: number;
  height?: number;
}, target: string, durationSeconds?: number | null): number | undefined {
  // Use the existing estimateTargetSize from the project
  if (format.sizeBytes) return format.sizeBytes;
  if (!durationSeconds) return undefined;

  const seconds = durationSeconds;
  const AUDIO_TARGETS = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'opus', 'ogg']);
  const VIDEO_TARGETS = new Set(['mp4', 'webm', 'mkv', 'mov']);
  const IMAGE_TARGETS = new Set(['jpg', 'jpeg', 'png', 'webp']);

  if (AUDIO_TARGETS.has(target)) {
    const bitrate = (target === 'wav' || target === 'flac' ? 1411 : (format.abr ?? 192)) * 1000;
    return Math.round((bitrate * seconds) / 8);
  }
  if (target === 'webm') return Math.round((seconds * 2_500_000) / 8);
  return Math.round((seconds * 4_200_000) / 8);
}