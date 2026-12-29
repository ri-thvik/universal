import { PLATFORMS } from '@/lib/platforms';
import { engineStatus } from '@/lib/platforms/ytdlp';
import { isServerless, supportsLocalFiles } from '@/lib/runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** GET /api/platforms — supported platforms + live engine capabilities. */
export async function GET() {
  try {
    const status = await engineStatus();
    const serverless = isServerless();
    return Response.json(
      {
        platforms: PLATFORMS.map((platform) => ({
          id: platform.id,
          label: platform.label,
          emoji: platform.emoji,
          accent: platform.accent,
          mediaTypes: platform.mediaTypes,
          notes: platform.notes,
          requiresExtractor: platform.engine === 'ytdlp',
          // Extraction platforms only work when yt-dlp is installed AND the
          // runtime is allowed to spawn background processes.
          available: platform.engine === 'direct' ? !serverless : status.available && !serverless,
        })),
        engine: {
          available: status.available,
          version: status.version,
          detail: status.detail,
        },
        ffmpeg: {
          available: status.ffmpeg ?? false,
          version: status.ffmpegVersion,
        },
        mode: serverless ? 'serverless' : 'local',
        localFiles: supportsLocalFiles(),
        downloadsAvailable: !serverless && status.available,
        message: serverless
          ? 'Serverless deployments cannot run yt-dlp/FFmpeg in the background. Browse and analyse media here; run the app locally or deploy the bundled worker for actual downloads.'
          : undefined,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch {
    return Response.json(
      { error: { code: 'INTERNAL', message: 'unable to read platform registry' } },
      { status: 500 },
    );
  }
}
