import { execPath } from 'node:process';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { createReadStream, createWriteStream } from 'node:fs';
import { createUnzip } from 'node:zlib';
import ffmpeg from 'fluent-ffmpeg';
import type { ProgressCallback } from './types';
import { config } from '../config';
import { createLogger } from './logger';
import { S3Storage } from '../storage/s3';

const logger = createLogger('worker');
const tmpDir = config.downloadTempDir;

// Ensure temp directory exists
if (!fs.existsSync(tmpDir)) {
  fs.mkdirSync(tmpDir, { recursive: true });
}

// Maximum concurrent downloads
const maxConcurrent = config.maxConcurrentDownloads;

// Task pool: maps taskId -> { status, process, etc }
const tasks = new Map<string, TaskState>();
const runningDownloads = new Map<string, number>(); // taskId -> download count

interface TaskState {
  id: string;
  sourceUrl: string;
  platform: string;
  platformLabel: string;
  mediaType: string;
  title: string | null;
  formatId: string | null;
  outputFormat: string;
  quality: string | null;
  status: 'queued' | 'downloading' | 'converting' | 'completed' | 'failed' | 'cancelled';
  phase: string | null;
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
  cancelledAt: string | null;
  batchId: string | null;
  // Download-specific
  outputPath: string | null;
  partFile: string | null;
  // Conversion-specific
  convertedPath: string | null;
  // Storage
  storageKey: string | null;
}

/**
 * Spawns a yt-dlp process for metadata extraction or downloading.
 */
function spawnYtdlp(args: string[], timeoutMs = 3600000): NodeJS.Process {
  const pythonPath = process.env.PYTHON_BIN ?? 'python3';
  const ytDlpPath = process.env.YTDLP_PATH ?? '';

  const ytDlpBin = ytDlpPath
    ? ytDlpPath
    : // Try to find yt-dlp in common locations
      // In production, the vendor/yt-dlp.pyz or system yt-dlp should be available
      '';

  const python = execPath; // Use the current node process's python if available, otherwise use python3

  const cmd = ytDlpBin ? ytDlpBin : python;
  const argsList = [cmd, ...args];

  logger.debug(`Spawning yt-dlp: ${cmd} ${argsList.join(' ')}`);

  const child = spawn(cmd, argsList, {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: timeoutMs,
    env: {
      ...process.env,
      PYTHONPATH: process.env.PYTHONPATH,
    },
  });

  return child;
}

/**
 * Spawns an FFmpeg process for conversion.
 */
function spawnFfmpeg(input: string, output: string, args: string[], timeoutMs = 1800000): { code: number; stdout: string; stderr: string } {
  const ffmpegPath = process.env.FFMPEG_PATH;

  const cmd = ffmpegPath || 'ffmpeg';
  const fullArgs = ['-hide_banner', '-nostdin', '-y', ...args, '-i', input, output];

  logger.debug(`Spawning FFmpeg: ${cmd} ${fullArgs.join(' ')}`);

  const result = spawnSync(cmd, fullArgs, {
    timeout: timeoutMs,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
    },
  });

  return {
    code: result.status ?? result.error?.code ?? -1,
    stdout: (result.stdout ?? '').toString(),
    stderr: (result.stderr ?? '').toString(),
  };
}

/**
 * Progress parser for yt-dlp output.
 * yt-dlp progress format: PROG|downloaded|total|estimate|speed|eta
 */
function parseYtdlpProgress(line: string): { downloaded: number; total: number | null; speed: number | null; eta: number | null } | null {
  const match = line.match(/^PROG\|(\d+)\|(\d+)\|(\d+)\|(\d+)\|(\d+)$/);
  if (!match) return null;

  return {
    downloaded: Number(match[1]),
    total: match[2] ? Number(match[2]) : null,
    speed: match[4] ? Number(match[4]) : null,
    eta: match[5] ? Number(match[5]) : null,
  };
}

/**
 * Generates a safe filename for the download.
 */
function generateSafeFilename(title: string | null, platform: string, outputFormat: string): string {
  const sanitizedTitle = title ? path.basename(sanitizeFilename(title, 'download'), '.') : 'download';
  const ext = outputFormat === 'original' ? 'mp4' : outputFormat;
  return `${sanitizedTitle}_${uuidv4()}.${ext}`;
}

/**
 * Sanitizes a string for use as a filename.
 * (Reusing the existing security sanitizeFilename)
 */
function sanitizeFilename(input: string, fallback = 'download'): string {
  const base = (input ?? '')
    .normalize('NFKD')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[\u2028\u2029]/g, ' ')
    .replace(/(^|\s)\.{1,2}(\s|$)/g, ' ')
    .replace(/(^|\s)\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 140)
    .trim();
  if (!base) return fallback;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(base)) return `${fallback}_1`;
  return base;
}

export interface TaskStateFull extends TaskState {
  process?: NodeJS.Process;
  progressStream?: NodeJS.Readable;
  s3Key?: string;
}

/**
 * Creates the worker instance with all task management.
 */
export function createWorker(): Promise<WorkerInstance> {
  return Promise.resolve({
    getStatus,
    submitDownload,
    getTask,
    listTasks,
    cancelTask,
    retryTask,
    subscribeProgress,
    getTaskSummary,
  });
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

interface DownloadRequest {
  sourceUrl: string;
  platform: string;
  platformLabel: string;
  mediaType: string;
  title: string | null;
  formatId: string | null;
  outputFormat: string;
  quality: string | null;
}

/**
 * Submits a download task to the worker.
 */
async function submitDownload(request: DownloadRequest): Promise<TaskState> {
  const taskId = uuidv4();

  // Validate the URL using the same security checks
  // We'll use a simplified validation here; full validation happens in the API layer

  const task: TaskState = {
    id: taskId,
    sourceUrl: request.sourceUrl,
    platform: request.platform,
    platformLabel: request.platformLabel,
    mediaType: request.mediaType,
    title: request.title ?? null,
    formatId: request.formatId ?? null,
    outputFormat: request.outputFormat,
    quality: request.quality ?? null,
    status: 'queued',
    phase: 'queued',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: null,
    speedBps: null,
    etaSeconds: null,
    errorMessage: null,
    errorCode: null,
    fileName: null,
    attempt: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
    cancelledAt: null,
    batchId: null,
    outputPath: null,
    partFile: null,
    convertedPath: null,
    storageKey: null,
  };

  tasks.set(taskId, task);
  logger.info(`Download task created: ${taskId} for ${request.platform}`);

  // Start processing immediately
  processTask(taskId).catch((err) => {
    logger.error(`Task ${taskId} processing failed: ${err.message}`);
    if (tasks.has(taskId)) {
      const task = tasks.get(taskId)!;
      task.status = 'failed';
      task.errorCode = 'INTERNAL';
      task.errorMessage = err.message;
      task.updatedAt = new Date().toISOString();
      task.progress = 0;
      tasks.set(taskId, task);
    }
  });

  return task;
}

/**
 * Main task processing loop.
 */
async function processTask(taskId: string): Promise<void> {
  const task = tasks.get(taskId);
  if (!task) {
    logger.warn(`Task ${taskId} not found during processing`);
    return;
  }

  // Check concurrency limit
  const currentRunning = [...tasks.values()].filter((t) => t.status === 'downloading').length;
  if (currentRunning >= config.maxConcurrentDownloads) {
    logger.warn(`Max concurrency reached, delaying task ${taskId}`);
    // Re-queue: move back to queued and return
    task.status = 'queued';
    task.phase = 'queued';
    task.updatedAt = new Date().toISOString();
    tasks.set(taskId, task);
    return;
  }

  try {
    task.status = 'downloading';
    task.phase = 'resolving';
    task.updatedAt = new Date().toISOString();
    tasks.set(taskId, task);

    logger.info(`Starting download task: ${taskId}, platform: ${task.platform}`);

    // Step 1: Extract metadata
    const metadata = await extractMetadata(task.sourceUrl, task.platform, task.formatId);

    // Step 2: Determine format selector
    const formatSelector = determineFormatSelector(metadata, task.formatId, task.outputFormat);

    // Step 3: Generate output filename
    const title = metadata.json.title || task.title || 'download';
    const safeName = generateSafeFilename(title, task.platform, task.outputFormat);
    const outputPath = path.join(tmpDir, safeName);
    task.fileName = safeName;
    task.outputPath = outputPath;
    tasks.set(taskId, task);

    // Step 4: Start yt-dlp download
    await runYtdlpDownload(task.sourceUrl, outputPath, formatSelector, taskId);

    // Step 5: Check if conversion is needed
    if (task.outputFormat && task.outputFormat !== 'original') {
      task.phase = 'converting';
      task.updatedAt = new Date().toISOString();
      tasks.set(taskId, task);

      await convertMedia(outputPath, task.outputFormat, taskId);

      // Clean up part file after conversion
      if (task.partFile && fs.existsSync(task.partFile)) {
        fs.unlinkSync(task.partFile);
        task.partFile = null;
      }
    }

    // Step 6: Upload to S3 storage
    task.phase = 'uploading';
    task.updatedAt = new Date().toISOString();
    tasks.set(taskId, task);

    const s3 = new S3Storage({
      endpoint: config.s3Endpoint,
      bucket: config.s3Bucket,
      accessKeyId: config.s3AccessKeyId,
      secretAccessKey: config.s3SecretAccessKey,
      region: config.s3Region,
    });

    if (!config.s3Endpoint || !config.s3Bucket) {
      throw new Error('S3 storage not configured');
    }

    const s3Key = `umd-${taskId}-${safeName}`;
    task.storageKey = s3Key;

    await s3.uploadFile(outputPath, s3Key, getContentType(task.outputFormat ?? 'mp4'));

    // Step 7: Mark as completed
    task.status = 'completed';
    task.phase = 'done';
    task.progress = 1;
    task.downloadedBytes = fs.statSync(outputPath).size;
    task.totalBytes = task.downloadedBytes;
    task.speedBps = null;
    task.etaSeconds = null;
    task.errorMessage = null;
    task.errorCode = null;
    task.completedAt = new Date().toISOString();
    tasks.set(taskId, task);

    // Clean up temp file
    if (fs.existsSync(outputPath)) {
      fs.unlinkSync(outputPath);
    }

    logger.info(`Download task completed: ${taskId}, S3 key: ${s3Key}`);

  } catch (error: any) {
    logger.error(`Task ${taskId} failed: ${error.message}`);

    // Handle specific error types
    let errorCode = 'INTERNAL';
    let errorMessage = error.message || 'Unknown error';

    if (error.code === 'TIMEOUT') {
      errorCode = 'TIMEOUT';
      errorMessage = 'The operation took too long and was stopped';
    } else if (error.code === 'ENGINE_UNAVAILABLE') {
      errorCode = 'ENGINE_UNAVAILABLE';
      errorMessage = 'Media extraction engine is unavailable';
    } else if (error.code === 'SIZE_LIMIT') {
      errorCode = 'SIZE_LIMIT';
      errorMessage = 'File exceeds the configured maximum download size';
    } else if (error.code === 'PERMISSION_UNAVAILABLE') {
      errorCode = 'PERMISSION_UNAVAILABLE';
      errorMessage = 'This platform does not provide a permitted download mechanism';
    } else if (error.code === 'UNSUPPORTED_FORMAT') {
      errorCode = 'UNSUPPORTED_FORMAT';
      errorMessage = 'The requested output format is not available';
    } else if (error.message && error.message.includes('BLOCKED_HOST')) {
      errorCode = 'BLOCKED_HOST';
      errorMessage = 'URL blocked for security reasons';
    } else if (error.message && error.message.includes('SSRF')) {
      errorCode = 'SSRF';
      errorMessage = 'URL failed security validation';
    }

    // Update task with failure
    const task = tasks.get(taskId);
    if (task) {
      task.status = 'failed';
      task.phase = null;
      task.progress = 0;
      task.errorCode = errorCode;
      task.errorMessage = errorMessage;
      task.updatedAt = new Date().toISOString();
      task.completedAt = new Date().toISOString();
      tasks.set(taskId, task);
    }
  }
}

/**
 * Extracts metadata from a URL using yt-dlp.
 */
async function extractMetadata(url: string, platform: string, formatId?: string): Promise<{ json: Record<string, unknown>; formatSelector: string | null }> {
  const timeoutMs = 60000; // 1 minute for metadata

  const args = [...safetyFlags({ limitRateKbps: undefined }), '-J', url];

  const child = spawnYtdlp(args, timeoutMs);

  let stdout = '';
  let stderr = '';

  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      reject(new Error(`yt-dlp process error: ${error.message}`));
    });

    child.on('close', (code) => {
      if (code !== 0) {
        const detail = stderr.trim() || stdout.trim() || 'unknown extractor error';
        logger.warn(`yt-dlp metadata extraction failed for ${url}`, { detail, code });
        reject(new Error(`Extractor error: ${detail}`));
        return;
      }

      try {
        const json = JSON.parse(stdout) as Record<string, unknown>;
        // Apply format selection if a formatId was specified
        let formatSelector: string | null = null;
        if (formatId && formatId !== 'best') {
          // Check if the format is available and suitable
          formatSelector = formatId;
        }
        resolve({ json, formatSelector });
      } catch (parseError) {
        reject(new Error(`Failed to parse yt-dlp metadata: ${parseError.message}`));
      }
    });
  });
}

/**
 * Runs yt-dlp download with progress reporting.
 */
async function runYtdlpDownload(url: string, outputPath: string, formatSelector?: string, taskId?: string): Promise<void> {
  const timeoutMs = 3600000; // 1 hour timeout

  // Build the yt-dlp command
  const args: string[] = [
    ...safetyFlags({ limitRateKbps: undefined }),
    '--newline',
    '--output',
    outputPath,
    url,
  ];

  if (formatSelector) {
    args.push('-f', formatSelector);
  }

  // Add FFmpeg location if available
  if (ffmpegAvailable()) {
    args.push('--ffmpeg-location', process.env.FFMPEG_PATH ?? 'ffmpeg');
  }

  logger.info(`Starting yt-dlp download for task ${taskId}`, { url, outputPath, formatSelector });

  const child = spawnYtdlp(args, timeoutMs);

  let progressUpdated = false;

  return new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      const lines = text.split(/\r?\n|\r/g);

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        // Parse progress lines
        const progress = parseYtdlpProgress(trimmed);
        if (progress && !progressUpdated && taskId) {
          // Update task progress
          const task = tasks.get(taskId);
          if (task) {
            const downloaded = progress.downloaded ?? 0;
            const total = progress.total ?? null;
            const speed = progress.speed ?? null;
            const eta = progress.eta ?? null;

            task.downloadedBytes = downloaded;
            task.totalBytes = total ?? task.totalBytes;
            task.speedBps = speed ?? task.speedBps;
            task.etaSeconds = eta ?? task.etaSeconds;
            task.progress = total ? Math.min(1, downloaded / total) : 1;
            task.updatedAt = new Date().toISOString();
            tasks.set(taskId, task);
            progressUpdated = true;
            logger.debug(`Task ${taskId} progress: ${task.progress * 100}%`, { downloaded, total, speed, eta });
          }
        }

        // Forward progress line to SSE subscribers
        // (handled elsewhere)
      }
    });

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      // yt-dlp also outputs progress to stderr
      const lines = text.split(/\r?\n|\r/g);
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('PROG|')) {
          // Already handled via stdout
        } else if (trimmed.startsWith('Updated')) {
          // yt-dlp status updates
        }
      }
    });

    child.on('error', (error) => {
      reject(new Error(`yt-dlp process error: ${error.message}`));
    });

    child.on('close', (code) => {
      if (code !== 0 && code !== null) {
        const detail = child.stderr?.toString().trim() || 'yt-dlp process exited unexpectedly';
        reject(new Error(`yt-dlp exited with code ${code}: ${detail}`));
      } else {
        resolve();
      }
    });
  });
}

/**
 * Determines the format selector based on metadata and user preferences.
 */
function determineFormatSelector(metadata: { json: Record<string, unknown>; formatSelector: string | null }, formatId: string | null, outputFormat: string): string | null {
  if (formatId) return formatId;

  // Auto-select based on output format
  const ext = outputFormat?.toLowerCase();
  if (!ext) return null;

  const formats = (metadata.json as any)?.formats ?? [];
  const videoFormats = formats.filter((f: any) => f.vcodec && f.vcodec !== 'none' && f.ext === ext);
  const audioFormats = formats.filter((f: any) => f.acodec && f.acodec !== 'none' && (f.ext === 'mp3' || f.ext === 'm4a' || f.ext === 'opus'));

  if (videoFormats.length > 0) {
    // Select the highest video format with the right extension
    const sorted = videoFormats.sort((a: any, b: any) => (b.height ?? 0) - (a.height ?? 0));
    return sorted[0]?.format_id ?? null;
  }

  if (audioFormats.length > 0) {
    const sorted = audioFormats.sort((a: any, b: any) => (b.tbr ?? 0) - (a.tbr ?? 0));
    return sorted[0]?.format_id ?? null;
  }

  return null;
}

/**
 * Converts media using FFmpeg.
 */
async function convertMedia(inputPath: string, outputFormat: string, taskId?: string): Promise<string> {
  const outputPath = inputPath.replace(/\.[^.]+$/, `.${outputFormat}`);

  const target = outputFormat.toLowerCase();

  if (target === 'mp3' || target === 'm4a' || target === 'aac') {
    // Audio extraction
    const args: string[] = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i', inputPath,
      '-vn',
      '-c:a', target === 'mp3' ? 'libmp3lame' : 'aac',
      '-b:a', target === 'mp3' ? '320k' : '256k',
      '-map_metadata', '0',
      '-id3v2_version', '3',
      outputPath,
    ];

    const result = spawnFfmpeg(inputPath, outputPath, args);

    if (result.code !== 0) {
      const detail = result.stderr.slice(-500) || 'ffmpeg conversion failed';
      throw new Error(`FFmpeg conversion failed: ${detail}`);
    }
  } else if (target === 'webm') {
    // Video to WebM conversion (remux or transcode)
    const args: string[] = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i', inputPath,
      '-c:v', 'libvpx-vp9',
      '-crf', '34',
      '-b:v', '0',
      '-c:a', 'libopus',
      '-b:a', '160k',
      '-movflags', '+faststart',
      outputPath,
    ];

    const result = spawnFfmpeg(inputPath, outputPath, args);

    if (result.code !== 0) {
      const detail = result.stderr.slice(-500) || 'ffmpeg conversion failed';
      throw new Error(`FFmpeg conversion failed: ${detail}`);
    }
  } else if (target === 'mkv') {
    // Remux to MKV (stream copy if possible)
    const args: string[] = [
      '-hide_banner',
      '-nostdin',
      '-y',
      '-i', inputPath,
      '-c', 'copy',
      '-movflags', '+faststart',
      outputPath,
    ];

    const result = spawnFfmpeg(inputPath, outputPath, args);

    if (result.code !== 0) {
      const detail = result.stderr.slice(-500) || 'ffmpeg conversion failed';
      throw new Error(`FFmpeg conversion failed: ${detail}`);
    }
  } else {
    throw new Error(`Unsupported output format: ${outputFormat}`);
  }

  return outputPath;
}

/**
 * Safety flags for yt-dlp commands.
 */
function safetyFlags(options?: { limitRateKbps?: number }): string[] {
  const flags = [
    '--ignore-config',
    '--no-color',
    '--no-warnings',
    '--no-playlist',
    '--playlist-items',
    '1:12',
    '--socket-timeout',
    '20',
    '--retries',
    '3',
    '--fragment-retries',
    '5',
    '--concurrent-fragments',
    '4',
    '--no-overwrites',
    '--windows-filenames',
    '--trim-filenames',
    '150',
  ];

  if (options?.limitRateKbps && options.limitRateKbps > 0) {
    flags.push('--limit-rate', `${options.limitRateKbps}K`);
  }

  return flags;
}

/**
 * Checks if FFmpeg is available.
 */
function ffmpegAvailable(): boolean {
  try {
    const result = spawnSync('ffmpeg', ['-version'], { timeout: 5000, stdio: 'pipe' });
    return !result.error && (result.status === 0 || result.status === undefined);
  } catch {
    return false;
  }
}

/**
 * Gets the content type for a given output format.
 */
function getContentType(ext: string): string {
  const types: Record<string, string> = {
    mp4: 'video/mp4',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    mov: 'video/quicktime',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    flac: 'audio/flac',
    opus: 'audio/opus',
    ogg: 'audio/ogg',
  };
  return types[ext.toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Determines if a task can be retried.
 */
function canRetry(task: TaskState): boolean {
  return task.attempt < 3 && task.status === 'failed';
}

/**
 * Gets summary of all tasks.
 */
function getTaskSummary(): { total: number; active: number; completed: number; failed: number; queued: number } {
  const total = tasks.size;
  const active = [...tasks.values()].filter((t) => t.status === 'downloading').length;
  const completed = [...tasks.values()].filter((t) => t.status === 'completed').length;
  const failed = [...tasks.values()].filter((t) => t.status === 'failed').length;
  const queued = [...tasks.values()].filter((t) => t.status === 'queued').length;
  return { total, active, completed, failed, queued };
}

/**
 * Handles task cancellation.
 */
async function cancelTask(taskId: string): Promise<TaskState | null> {
  const task = tasks.get(taskId);
  if (!task) return null;

  task.status = 'cancelled';
  task.phase = null;
  task.progress = 0;
  task.errorCode = null;
  task.errorMessage = 'Download cancelled by user';
  task.cancelledAt = new Date().toISOString();
  task.updatedAt = new Date().toISOString();

  // Kill any running subprocess associated with this task
  // (In a full implementation, we'd track the process reference)

  tasks.set(taskId, task);
  logger.info(`Task cancelled: ${taskId}`);

  return task;
}

/**
 * Handles task retry.
 */
async function retryTask(taskId: string): Promise<TaskState | null> {
  const task = tasks.get(taskId);
  if (!task) return null;

  if (canRetry(task)) {
    // Reset the task status
    task.status = 'queued';
    task.phase = 'queued';
    task.progress = 0;
    task.downloadedBytes = 0;
    task.totalBytes = null;
    task.speedBps = null;
    task.etaSeconds = null;
    task.errorMessage = null;
    task.errorCode = null;
    task.fileName = null;
    task.outputPath = null;
    task.partFile = null;
    task.convertedPath = null;
    task.storageKey = null;
    task.attempt += 1;
    task.updatedAt = new Date().toISOString();

    // Restart processing
    processTask(taskId).catch((err) => {
      logger.error(`Task ${taskId} retry failed: ${err.message}`);
    });
  }

  return task;
}

/**
 * Subscribes to progress updates.
 * Returns an unsubscribe function.
 */
function subscribeProgress(callback: (progress: TaskStateFull) => void): () => void {
  // In a real implementation, this would use an EventEmitter or similar
  // For now, we return a no-op unsubscribe
  return () => {
    // No-op
  };
}

/**
 * Lists tasks with optional filtering.
 */
function listTasks(opts?: { status?: string[] }): TaskState[] {
  const all = [...tasks.values()];

  if (opts?.status?.length) {
    return all.filter((task) => opts.status!.includes(task.status));
  }

  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/**
 * Gets a specific task by ID.
 */
function getTask(taskId: string): TaskState | null {
  const task = tasks.get(taskId);
  return task ?? null;
}

export type { TaskState, WorkerInstance, DownloadRequest };
export type { Config as WorkerConfig };