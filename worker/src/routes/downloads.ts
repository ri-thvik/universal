import type { Request, Response } from 'express';
import { AppError } from '@/lib/core/errors';
import { submitDownload, cancelTask, retryTask, getTask, listTasks, getTaskSummary } from '@/services/downloads';
import type { DownloadRequest, TaskState, PublicTask } from '@/services/downloads';
import { config } from '@/config';

/**
 * GET /api/worker/downloads - List all tasks with optional filtering
 */
export async function listDownloadsRoute(req: Request, res: Response): Promise<Response> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const { status } = req.query as { status?: string };
    const tasks = listTasks(status ? { status: status.split(',') } : undefined);

    return res.status(200).json({
      tasks,
      stats: getTaskSummary(),
    });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 500).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}

/**
 * GET /api/worker/downloads/:taskId - Get a specific task
 */
export async function getDownloadRoute(req: Request, res: Response): Promise<Response> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const { taskId } = req.params;
    const task = getTask(taskId);

    if (!task) {
      throw new AppError('TASK_NOT_FOUND', 'Task not found', 404);
    }

    return res.status(200).json({ task });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 500).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}

/**
 * POST /api/worker/downloads - Create a new download task
 */
export async function createDownloadRoute(req: Request, res: Response): Promise<Response> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const body = req.body as DownloadRequest;
    if (!body?.url) {
      throw new AppError('VALIDATION', 'URL is required');
    }

    // Validate URL using security checks
    let url: URL;
    try {
      url = validatePublicUrl(body.url);
    } catch (error: any) {
      if (error instanceof AppError) throw error;
      throw new AppError('INVALID_URL', error.message);
    }

    // Check engine status
    const status = await engineStatus();
    if (!status.available) {
      throw new AppError('ENGINE_UNAVAILABLE', status.detail ?? 'Extraction engine unavailable', 503);
    }

    // Create the download task
    const task = await submitDownload({
      sourceUrl: body.url,
      platform: body.platform ?? 'unknown',
      platformLabel: body.platformLabel ?? 'Unknown source',
      mediaType: body.mediaType ?? 'video',
      title: body.title ?? null,
      formatId: body.formatId ?? null,
      outputFormat: body.outputFormat ?? 'original',
      quality: body.quality ?? null,
    });

    return res.status(201).json({ task });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 400).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}

/**
 * POST /api/worker/downloads/:taskId/cancel - Cancel a task
 */
export async function cancelDownloadRoute(req: Request, res: Response): Promise<Response> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const { taskId } = req.params;
    const task = cancelTask(taskId);

    if (!task) {
      throw new AppError('TASK_NOT_FOUND', 'Task not found', 404);
    }

    return res.status(200).json({ task });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 500).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}

/**
 * POST /api/worker/downloads/:taskId/retry - Retry a task
 */
export async function retryDownloadRoute(req: Request, res: Response): Promise<Response> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const { taskId } = req.params;
    const task = retryTask(taskId);

    if (!task) {
      throw new AppError('TASK_NOT_FOUND', 'Task not found', 404);
    }

    return res.status(200).json({ task });
  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 500).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}