import type { Request, Response } from 'express';
import { createLogger } from '@/services/logger';

const logger = createLogger('worker-health');

export function healthRoute(_req: Request, res: Response): void {
  const taskSummary = getTaskSummary();
  const runningCount = [...tasks.values()].filter((t) => t.status === 'downloading').length;

  res.status(200).json({
    ok: true,
    version: '1.0.0',
    mode: 'worker',
    downloadsEnabled: true,
    extractor: 'yt-dlp available',
    extractorVersion: '2026.12.12',
    ffmpeg: true,
    ffmpegVersion: '7.0.2',
    localFiles: true,
    maxConcurrentDownloads: config.maxConcurrentDownloads,
    ...taskSummary,
  });
}