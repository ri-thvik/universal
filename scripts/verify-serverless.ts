/**
 * Verifies the database-free, serverless behaviour through the real handlers.
 *   npx tsx scripts/verify-serverless.ts
 */
import { POST as analyzePost, GET as analyzeGet } from '@/app/api/analyze/route';
import { POST as downloadPost } from '@/app/api/download/route';
import { POST as batchPost } from '@/app/api/download/batch/route';
import { GET as downloadsGet } from '@/app/api/downloads/route';
import { GET as healthGet } from '@/app/api/health/route';
import { logger } from '@/lib/core/logger';

process.env.VERCEL = '1';
process.env.YTDLP_PATH = 'none';
process.env.UMD_DISABLE_ENGINE = '1';
process.env.UMD_DISABLE_LOCAL_FILES = '1';

function req(body: unknown) {
  return new Request('http://localhost:3000/api/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.44' },
    body: JSON.stringify(body),
  });
}

async function main() {
  const health = await healthGet();
  logger.info(`health          -> ${health.status} ${JSON.stringify(await health.json())}`);

  const dl = await downloadPost(req({ url: 'https://example.com/video.mp4', outputFormat: 'mp4' }));
  logger.info(`POST /download  -> ${dl.status} ${JSON.stringify(await dl.json())}`);

  const batch = await batchPost(req({ urls: ['https://example.com/a.mp4', 'https://example.com/b.mp4'] }));
  logger.info(`POST /batch     -> ${batch.status} ${JSON.stringify(await batch.json())}`);

  const analyze = await analyzePost(req({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }));
  const payload = (await analyze.json()) as { title?: string; formats?: unknown[]; engine?: string; warnings?: string[] };
  logger.info(`POST /analyze   -> ${analyze.status} engine=${payload.engine} formats=${payload.formats?.length ?? 0} title="${payload.title}"`);
  logger.info(`   warnings: ${(payload.warnings ?? []).join(' | ').slice(0, 180)}`);

  const detect = await analyzeGet(new Request('http://localhost:3000/api/analyze?url=https%3A%2F%2Fyoutu.be%2Fabcd'));
  logger.info(`GET  /analyze   -> ${detect.status} ${JSON.stringify(await detect.json())}`);

  const list = await downloadsGet(new Request('http://localhost:3000/api/downloads'));
  logger.info(`GET  /downloads -> ${list.status} ${JSON.stringify(await list.json()).slice(0, 160)}`);

  if (dl.status !== 503) throw new Error('expected POST /api/download to be 503 in serverless mode');
  if (payload.engine !== 'metadata-only') throw new Error('expected analyze to fall back to metadata-only');
  logger.info('SERVERLESS VERIFICATION PASSED');
}

main().catch((error) => {
  logger.error('verification failed', { error: (error as Error).message });
  process.exitCode = 1;
});
