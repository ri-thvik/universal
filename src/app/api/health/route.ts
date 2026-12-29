import { app, isServerless, limits, supportsLocalFiles } from '@/lib/runtime';
import { engineStatus } from '@/lib/platforms/ytdlp';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/health — liveness probe.
 *
 * Deliberately database-free: the app has no database, so health is reported as
 * engine/storage capability plus the runtime mode. Nothing here fails because a
 * `DATABASE_URL` is missing (there is none).
 */
export async function GET() {
  try {
    const status = await engineStatus();
    return Response.json(
      {
        ok: true,
        version: app.version,
        mode: isServerless() ? 'serverless' : 'local',
        downloadsEnabled: !isServerless() && status.available,
        extractor: status.available ? 'available' : 'unavailable',
        extractorVersion: status.version ?? null,
        ffmpeg: status.ffmpeg ? 'available' : 'unavailable',
        ffmpegVersion: status.ffmpegVersion ?? null,
        localFiles: supportsLocalFiles(),
        maxConcurrentDownloads: limits.maxConcurrency,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (error) {
    return Response.json(
      { ok: true, version: app.version, mode: isServerless() ? 'serverless' : 'local', downloadsEnabled: false, detail: (error as Error).name },
      { headers: { 'cache-control': 'no-store' } },
    );
  }
}
