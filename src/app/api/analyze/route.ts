import { asStringArray, guardRate, jsonError, jsonOk, readJson, requireString } from '@/lib/api/http';
import { limits, isServerless } from '@/lib/runtime';
import { AppError } from '@/lib/core/errors';
import { engineStatus } from '@/lib/platforms/ytdlp';
import { analyzeMetadataOnly, analyzeUrl } from '@/lib/platforms';
import { estimateTargetSize } from '@/lib/media/ffmpeg';
import { detectPlatform } from '@/lib/platforms/registry';
import { validatePublicUrl } from '@/lib/core/security';
import type { AnalyzeResponse, AnalyzeResponseMediaFormat } from '@/lib/downloads/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Error codes that must surface verbatim — no metadata-only fallback. */
const NO_FALLBACK = new Set([
  'UNSUPPORTED_SITE',
  'INVALID_URL',
  'RATE_LIMITED',
  'BLOCKED_HOST',
  'UNSUPPORTED_FORMAT',
  'VALIDATION',
  'SIZE_LIMIT',
]);

function toPayload(
  info: Awaited<ReturnType<typeof analyzeUrl>>,
  status: Awaited<ReturnType<typeof engineStatus>>,
  extraWarnings: string[],
): AnalyzeResponse {
  const duration = info.durationSeconds ?? null;
  const formats: AnalyzeResponseMediaFormat[] = info.formats.map((format) => ({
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
    estimatedBytes: format.sizeBytes ?? estimateTargetSize({ ...format }, format.container, duration),
  }));
  return {
    sourceUrl: info.sourceUrl,
    platform: info.platform,
    platformLabel: info.platformLabel,
    mediaType: info.mediaType,
    title: info.title,
    author: info.author ?? null,
    thumbnail: info.thumbnail ?? null,
    durationSeconds: duration,
    webpage: info.webpage ?? null,
    extractor: info.extractor ?? null,
    engine: info.engine,
    warnings: [...extraWarnings, ...asStringArray(info.warnings, 8)].slice(0, 10),
    formats,
    entries: (info.entries ?? []).map((entry) => ({
      id: entry.id,
      title: entry.title,
      url: entry.url,
      mediaType: entry.mediaType,
      thumbnail: entry.thumbnail ?? null,
      durationSeconds: entry.durationSeconds ?? null,
    })),
    engineStatus: {
      available: status.available,
      version: status.version,
      ffmpeg: status.ffmpeg ?? false,
      ffmpegVersion: status.ffmpegVersion,
      detail: status.detail,
    },
  };
}

/** POST /api/analyze — validate a URL, detect the platform, list real formats. */
export async function POST(request: Request) {
  try {
    guardRate(request, 'analyze', limits.analyzeRate);
    const body = await readJson<{ url?: string }>(request);
    const url = requireString(body.url, 'url');
    const status = await engineStatus();

    try {
      const info = await analyzeUrl(url);
      return jsonOk(toPayload(info, status, []));
    } catch (error) {
      if (error instanceof AppError && NO_FALLBACK.has(error.code)) throw error;

      // Graceful degradation: always show the real, publicly available metadata
      // with an explicit warning instead of pretending a download is possible.
      const reason =
        error instanceof AppError && error.code === 'ENGINE_UNAVAILABLE'
          ? isServerless()
            ? 'This serverless deployment has no yt-dlp/FFmpeg runtime, so formats cannot be listed here. Analysis below uses the platform’s public oEmbed metadata. Run the app locally (or deploy the worker) to enable format selection and downloads.'
            : 'The extraction engine is unavailable, so the formats below could not be detected. Install yt-dlp and FFmpeg (see README) to enable downloads.'
          : (error instanceof AppError ? error.message : 'The platform did not expose a permitted download mechanism.');

      const fallback = await analyzeMetadataOnly(url, reason);
      return jsonOk(toPayload(fallback, status, [reason]));
    }
  } catch (error) {
    return jsonError(error);
  }
}

/** GET /api/analyze — fast platform detection for the paste indicator. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url).searchParams.get('url');
    if (!url) return jsonOk({ platform: null, platformLabel: null, supported: false, notes: '' });
    const { host } = validatePublicUrl(url);
    const platform = detectPlatform(host);
    return jsonOk({
      platform: platform.id,
      platformLabel: platform.label,
      supported: true,
      accent: platform.accent,
      mediaTypes: platform.mediaTypes,
      notes: platform.notes,
      downloadsAvailable: !isServerless(),
    });
  } catch (error) {
    return jsonError(error);
  }
}
