import { guardRate, jsonError, jsonOk, readJson } from '@/lib/api/http';
import { limits, isServerless, supportsLocalFiles } from '@/lib/runtime';
import { DEFAULT_SETTINGS, getSettings, updateSettings, type AppConfig } from '@/lib/settings';
import { engine } from '@/lib/downloads/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/settings
 *
 * Settings are stored without a database: `data/settings.json` locally,
 * process memory on serverless. The client mirrors them to localStorage and
 * re-sends them with requests, so preferences follow the user even when no
 * instance shares state.
 */
export async function GET() {
  try {
    return jsonOk({
      settings: getSettings(),
      defaults: DEFAULT_SETTINGS,
      limits: {
        maxConcurrent: limits.maxConcurrency,
        maxBatchItems: limits.maxBatchItems,
        maxFileMb: limits.maxFileMb,
      },
      persistence: supportsLocalFiles() ? 'local-file' : 'memory-only',
      /** The client must persist settings itself on serverless. */
      mirrorToClient: isServerless(),
      downloadsAvailable: !isServerless(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** PUT /api/settings — partial update, validated and clamped server side. */
export async function PUT(request: Request) {
  try {
    guardRate(request, 'settings', 40);
    const body = await readJson<Partial<AppConfig>>(request);
    const settings = updateSettings(body);
    void engine.applySettings(settings);
    return jsonOk({ settings, mirrorToClient: isServerless() });
  } catch (error) {
    return jsonError(error);
  }
}
