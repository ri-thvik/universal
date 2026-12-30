import type { Request, Response } from 'express';
import { AppError } from '@/lib/core/errors';
import { engineStatus, extractMetadata, safetyFlags } from '@/lib/platforms/ytdlp';
import { validatePublicUrl } from '@/lib/core/security';
import { mapYtDlpInfo } from '@/lib/platforms/adapters/ytdlp-adapter';
import type { MediaInfo } from '@/lib/platforms/types';
import { config } from '@/config';

/**
 * POST /api/worker/analyze
 * Validates URL, detects platform, extracts real metadata and formats.
 */
export async function analyzeRoute(req: Request, res: Response): Promise<Response | void> {
  try {
    const sharedSecret = req.headers['x-worker-secret'] as string | undefined;
    if (!sharedSecret || sharedSecret !== config.sharedSecret) {
      return res.status(401).json({ error: { code: 'AUTHENTICATION', message: 'Invalid or missing shared secret' } });
    }

    const body = req.body as { url: string };
    if (!body?.url) {
      throw new AppError('VALIDATION', 'URL is required');
    }

    // Validate the URL using our security checks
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

    // Extract metadata using yt-dlp
    let metadata: { json: Record<string, unknown>; formatSelector: string | null };
    try {
      metadata = await extractMetadata(url.toString());
    } catch (error: any) {
      // Check if it's a known platform restriction
      if (error.code === 'PERMISSION_UNAVAILABLE') {
        throw new AppError('PERMISSION_UNAVAILABLE', error.message);
      }
      if (error.code === 'UNSUPPORTED_SITE') {
        throw new AppError('UNSUPPORTED_SITE', error.message);
      }
      // For unknown errors, try metadata-only fallback
      const { fetchOEmbed } from '@/lib/platforms/http';
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      const oembed = await fetchOEmbed(url.toString(), host);

      if (oembed) {
        return res.status(200).json({
          sourceUrl: url.toString(),
          platform: 'unknown',
          platformLabel: 'Unknown source',
          mediaType: 'video',
          title: oembed.title ?? 'Media from unknown source',
          author: oembed.author ?? null,
          thumbnail: oembed.thumbnail ?? null,
          durationSeconds: null,
          webpage: url.toString(),
          extractor: 'oembed-fallback',
          formats: [],
          entries: [],
          engine: 'metadata-only',
          warnings: ['This platform does not expose a permitted download mechanism. Public metadata is available.'],
        });
      }

      throw new AppError('MEDIA_UNAVAILABLE', 'Could not extract metadata from this URL');
    }

    // Map the yt-dlp metadata to our format contract
    const platform = detectPlatform(url.hostname);
    const info = mapYtDlpInfo(url.toString(), platform.id, metadata.json as any);

    // Build the response payload
    const payload = {
      sourceUrl: info.sourceUrl,
      platform: info.platform,
      platformLabel: info.platformLabel,
      mediaType: info.mediaType,
      title: info.title,
      author: info.author ?? null,
      thumbnail: info.thumbnail ?? null,
      durationSeconds: info.durationSeconds,
      webpage: info.webpage ?? null,
      extractor: info.extractor ?? null,
      engine: info.engine,
      warnings: info.warnings ?? [],
      formats: info.formats?.map((format: any) => ({
        id: format.id,
        kind: format.kind,
        label: format.label,
        container: format.container,
        height: format.height,
        fps: format.fps,
        abr: format.abr,
        sizeBytes: format.sizeBytes,
        hasAudio: format.hasAudio,
        needsMerge: format.needsMerge,
        source: format.source,
        note: format.note,
      })) ?? [],
      entries: info.entries?.map((entry: any) => ({
        id: entry.id,
        title: entry.title,
        url: entry.url,
        mediaType: entry.mediaType,
        thumbnail: entry.thumbnail ?? null,
        durationSeconds: entry.durationSeconds ?? null,
      })) ?? [],
      engineStatus: {
        available: status.available,
        version: status.version,
        ffmpeg: status.ffmpeg ?? false,
        ffmpegVersion: status.ffmpegVersion,
        detail: status.detail,
      },
    };

    return res.status(200).json(payload);

  } catch (error: any) {
    if (error instanceof AppError) {
      return res.status(error.status ?? 400).json({ error: { code: error.code, message: error.message } });
    }
    return res.status(500).json({ error: { code: 'INTERNAL', message: error.message || 'Unknown error' } });
  }
}