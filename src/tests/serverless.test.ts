import { describe, expect, test } from './harness';
import { isServerless, limits, supportsLocalFiles } from '@/lib/runtime';
import { getSettings, updateSettings, DEFAULT_SETTINGS } from '@/lib/settings';

describe('database-free configuration', () => {
  test('the runtime works with no DATABASE_URL at all', () => {
    // Deleting the variable must not change any behaviour: there is no database.
    delete process.env.DATABASE_URL;
    delete process.env.POSTGRES_URL;
    expect(typeof limits.maxFileMb).toBe('number');
    expect(limits.maxBatchItems).toBeGreaterThan(0);
    expect(limits.maxConcurrency).toBeGreaterThan(0);
  });

  test('settings never leak paths or database details', () => {
    const settings = getSettings();
    expect(settings.maxConcurrentDownloads).toBeGreaterThanOrEqual(1);
    expect(settings.storageLabel.startsWith('/')).toBeFalsy();
    expect(settings.storageLabel).not.toContain(process.cwd());
    expect(JSON.stringify(settings)).not.toContain('postgres');
    expect(JSON.stringify(settings)).not.toContain('DATABASE_URL');
  });

  test('settings are clamped and validated server side', () => {
    const next = updateSettings({ maxConcurrentDownloads: 99, bandwidthLimitKbps: -20, theme: 'neon' as 'dark' });
    expect(next.maxConcurrentDownloads).toBeLessThanOrEqual(6);
    expect(next.bandwidthLimitKbps).toBe(0);
    expect(['dark', 'light', 'system']).toContain(next.theme);
    updateSettings(DEFAULT_SETTINGS);
  });

  test('runtime capability detection separates local from serverless', () => {
    expect(typeof isServerless()).toBe('boolean');
    expect(typeof supportsLocalFiles()).toBe('boolean');
    // The two must agree: no local files inside a serverless runtime.
    if (isServerless()) expect(supportsLocalFiles()).toBeFalsy();
  });
});

describe('serverless mode is honest about limits', () => {
  test('download submission refuses to fake work when the engine is disabled', async () => {
    const { engine } = await import('@/lib/downloads/engine');
    process.env.UMD_DISABLE_ENGINE = '1';
    try {
      let message = '';
      try {
        await engine.submit({ url: 'https://example.com/video.mp4', outputFormat: 'mp4', platform: 'direct' });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('serverless');
      expect(message).toContain('npm run dev');
    } finally {
      delete process.env.UMD_DISABLE_ENGINE;
    }
  });

  test('analysis degrades to metadata-only with formats empty', async () => {
    const { analyzeMetadataOnly } = await import('@/lib/platforms');
    const info = await analyzeMetadataOnly(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'This serverless deployment has no yt-dlp/FFmpeg runtime.',
    );
    expect(info.engine).toBe('metadata-only');
    expect(info.formats.length).toBe(0);
    // Real public metadata is still shown — nothing is invented.
    expect(info.warnings[0]).toContain('serverless');
    expect(info.platform).toBe('youtube');
  });

  test('YTDLP_PATH=none disables the extractor explicitly', async () => {
    const { getBinaries } = await import('@/lib/runtime');
    const previous = process.env.YTDLP_PATH;
    process.env.YTDLP_PATH = 'none';
    try {
      const binaries = getBinaries();
      expect(binaries.ytDlpArchive).toBeUndefined();
      expect(binaries.ytDlpSystem).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.YTDLP_PATH;
      else process.env.YTDLP_PATH = previous;
    }
  });

  test('no task is created when processing is unavailable', async () => {
    const { engine } = await import('@/lib/downloads/engine');
    const { getStats } = await import('@/lib/downloads/store');
    process.env.UMD_DISABLE_ENGINE = '1';
    const before = getStats().total;
    try {
      await engine
        .submit({ url: 'https://example.com/x.mp4', outputFormat: 'mp4', platform: 'direct' })
        .catch(() => undefined);
    } finally {
      delete process.env.UMD_DISABLE_ENGINE;
    }
    expect(getStats().total).toBe(before);
  });
});
