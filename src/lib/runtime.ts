import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Runtime capability detection.
 *
 * The same code base runs in two very different environments:
 *
 *  • **Local / desktop / self-hosted** — a long-lived Node process with a
 *    writable filesystem. Here the full engine (yt-dlp + FFmpeg, background
 *    queue, pause/resume, local JSON persistence) is available.
 *  • **Serverless (Vercel)** — short-lived functions, no guaranteed writable
 *    filesystem, no long-running processes and no FFmpeg/yt-dlp binaries.
 *
 * Nothing here *pretends* a capability exists. Every caller degrades honestly
 * and the UI explains the limitation to the user instead of faking progress.
 */

const projectRoot = process.cwd();

/** Explicit opt-out switch for local filesystem features (read at call time). */
function localFilesDisabled(): boolean {
  return process.env.UMD_DISABLE_LOCAL_FILES === '1';
}

/** True when running inside a short-lived serverless function. */
export function isServerless(): boolean {
  return Boolean(
    process.env.VERCEL === '1' ||
      process.env.VERCEL_ENV ||
      process.env.LAMBDA_TASK_ROOT ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.NOW_REGION ||
      process.env.NETLIFY ||
      process.env.CLOUDflare === '1',
  );
}

/** Long-lived process that may keep a background worker alive. */
export function isLongLivedProcess(): boolean {
  return !isServerless() && !localFilesDisabled();
}

/**
 * True when a local, persistent directory may be used (scratch files, logs,
 * JSON snapshots). Serverless filesystems are ephemeral and frequently
 * read-only, so all local-file features are disabled there.
 */
export function supportsLocalFiles(): boolean {
  return !isServerless() && !localFilesDisabled();
}

/**
 * Local storage directories.
 *
 * These are resolved lazily (on call) rather than at module scope, and each
 * fallback is written as a static, subfolder-scoped path so the bundler can
 * trace them precisely. An absolute override is only honoured at runtime, which
 * keeps Turbopack from pulling the whole project into the server bundle.
 */

/** Directory for finished downloads (local mode only). */
export function downloadsDir(): string {
  const override = process.env.DOWNLOADS_DIR;
  return override && override.trim()
    ? path.resolve(override.trim())
    : path.resolve(process.cwd(), 'media', 'downloads');
}

/** Scratch space for in-flight downloads and conversions (local mode only). */
export function tempDir(): string {
  const override = process.env.TEMP_DIR;
  return override && override.trim() ? path.resolve(override.trim()) : path.resolve(process.cwd(), 'media', 'temp');
}

/** Directory for small JSON snapshots (tasks, settings); local mode only. */
export function dataDir(): string {
  const override = process.env.DATA_DIR;
  return override && override.trim() ? path.resolve(override.trim()) : path.resolve(process.cwd(), 'data');
}

function firstExisting(candidates: (string | undefined)[], what: string): string | undefined {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      // Runtime-only probe; never traced into the serverless bundle.
      if (fs.existsSync(/* turbopackIgnore: true */ candidate)) return candidate;
    } catch {
      // Ignore stat errors and keep probing; handled by the caller otherwise.
    }
  }
  if (process.env.UMD_DEBUG === '1') {
    console.warn(`[config] ${what} binary not found in: ${candidates.filter(Boolean).join(', ')}`);
  }
  return undefined;
}

export interface MediaBinaries {
  ffmpeg?: string;
  ffprobe?: string;
  ytDlpArchive?: string;
  python: string;
  ytDlpSystem?: string;
}

let resolved: MediaBinaries | undefined;

/**
 * Locates external media binaries.
 *
 * Resolution is lazy and memoised: nothing touches the filesystem at import or
 * build time, which keeps Next.js output-file tracing free of the large static
 * FFmpeg binaries (they are only probed by path, never imported).
 */
export function getBinaries(): MediaBinaries {
  if (resolved) return resolved;
  const nodeModules = path.join(projectRoot, 'node_modules');
  // YTDLP_PATH=none explicitly disables the extraction engine (useful on hosts
  // where spawning processes is not allowed, and for testing the fallback path).
  const extractorDisabled = process.env.YTDLP_PATH?.toLowerCase() === 'none';
  resolved = {
    ffmpeg: firstExisting(
      [
        process.env.FFMPEG_PATH,
        path.join(nodeModules, 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'),
        '/usr/bin/ffmpeg',
        '/usr/local/bin/ffmpeg',
        '/opt/homebrew/bin/ffmpeg',
        '/snap/bin/ffmpeg',
        'C:\\ffmpeg\\bin\\ffmpeg.exe',
      ],
      'ffmpeg',
    ),
    ffprobe: firstExisting(
      [
        process.env.FFPROBE_PATH,
        path.join(
          nodeModules,
          'ffprobe-static',
          'bin',
          process.platform,
          os.arch(),
          process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe',
        ),
        '/usr/bin/ffprobe',
        '/usr/local/bin/ffprobe',
        '/opt/homebrew/bin/ffprobe',
      ],
      'ffprobe',
    ),
    ytDlpArchive: extractorDisabled
      ? undefined
      : firstExisting(
          [process.env.YTDLP_PATH, path.join(projectRoot, 'vendor', 'yt-dlp.pyz'), path.join(projectRoot, 'vendor', 'yt-dlp')],
          'yt-dlp',
        ),
    python: process.env.PYTHON_BIN ?? (process.platform === 'win32' ? 'python' : 'python3'),
    ytDlpSystem: extractorDisabled ? undefined : (process.env.YTDLP_SYSTEM_BIN ?? (process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp')),
  };
  return resolved;
}

/**
 * Proxy keeps the historical `binaries.ffmpeg` call sites working while making
 * the actual filesystem probing lazy (see {@link getBinaries}).
 */
export const binaries: MediaBinaries = new Proxy({} as MediaBinaries, {
  get(_target, property: keyof MediaBinaries) {
    return getBinaries()[property];
  },
});

export const limits = {
  /** Hard cap for a single downloaded file, in megabytes. */
  maxFileMb: Number(process.env.MAX_DOWNLOAD_SIZE_MB) > 0 ? Number(process.env.MAX_DOWNLOAD_SIZE_MB) : 2048,
  /** Hard cap for metadata responses, in megabytes. */
  maxMetadataMb: Number(process.env.MAX_METADATA_SIZE_MB) > 0 ? Number(process.env.MAX_METADATA_SIZE_MB) : 12,
  /** Per-request timeout for outbound metadata requests. */
  metadataTimeoutMs: Number(process.env.METADATA_TIMEOUT_MS) > 0 ? Number(process.env.METADATA_TIMEOUT_MS) : 15_000,
  /** Wall-clock budget for one download task. */
  downloadTimeoutMs: Number(process.env.DOWNLOAD_TIMEOUT_MS) > 0 ? Number(process.env.DOWNLOAD_TIMEOUT_MS) : 3_600_000,
  /** Wall-clock budget for one FFmpeg conversion. */
  conversionTimeoutMs: Number(process.env.CONVERSION_TIMEOUT_MS) > 0 ? Number(process.env.CONVERSION_TIMEOUT_MS) : 1_800_000,
  /** Maximum concurrent download tasks (also configurable at runtime). */
  maxConcurrency: Number(process.env.MAX_CONCURRENT_DOWNLOADS) > 0 ? Number(process.env.MAX_CONCURRENT_DOWNLOADS) : 3,
  /** Maximum URLs accepted by the batch endpoint. */
  maxBatchItems: Number(process.env.MAX_BATCH_ITEMS) > 0 ? Number(process.env.MAX_BATCH_ITEMS) : 25,
  /** Rate limit: analyze requests per window per client. */
  analyzeRate: Number(process.env.ANALYZE_RATE_LIMIT) > 0 ? Number(process.env.ANALYZE_RATE_LIMIT) : 20,
  /** Rate limit: download submissions per window per client. */
  downloadRate: Number(process.env.DOWNLOAD_RATE_LIMIT) > 0 ? Number(process.env.DOWNLOAD_RATE_LIMIT) : 40,
  rateWindowMs: Number(process.env.RATE_WINDOW_MS) > 0 ? Number(process.env.RATE_WINDOW_MS) : 60_000,
  /** Maximum in-memory task records kept per instance. */
  taskMemoryLimit: Number(process.env.TASK_MEMORY_LIMIT) > 0 ? Number(process.env.TASK_MEMORY_LIMIT) : 200,
} as const;

export const app = {
  name: 'Universal Media Downloader',
  version: '1.0.0',
  supportUrl: 'https://pages.razorpay.com/steeve',
  host: os.hostname(),
  node: process.version,
} as const;

/**
 * Creates local storage directories. Never throws: on a read-only filesystem
 * (several serverless platforms) the caller simply reports the limitation.
 */
export function ensureStorageDirs(): boolean {
  if (!supportsLocalFiles()) return false;
  for (const dir of [downloadsDir(), tempDir(), dataDir()]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      return false;
    }
  }
  return true;
}

/** Rough free-space probe; returns null when unavailable (e.g. serverless). */
export function freeDiskBytes(dir = downloadsDir()): number | null {
  try {
    // Scope the probe to the traced storage folder, never the project root.
    return Number(fs.statfsSync(dir).bavail) * Number(fs.statfsSync(dir).bsize);
  } catch {
    return null;
  }
}

export const maxFileBytes = Math.floor(limits.maxFileMb * 1024 * 1024);
export { projectRoot };
