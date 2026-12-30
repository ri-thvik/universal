import type { Config } from './types';

// Load environment variables
if (!globalThis.process.env.VITE_WORKER_SHARED_SECRET && globalThis.process.env.WORKER_SHARED_SECRET) {
  // Already set
}

const requiredEnv: (keyof Config & string)[] = [
  'WORKER_SHARED_SECRET',
  'PORT',
  'NODE_ENV',
  'DOWNLOAD_TEMP_DIR',
  'MAX_CONCURRENT_DOWNLOADS',
  'MAX_DOWNLOAD_SIZE_MB',
];

for (const key of requiredEnv) {
  if (!globalThis.process.env[key]) {
    console.warn(`[config] Missing environment variable: ${key}`);
  }
}

export const config: Config = {
  sharedSecret: globalThis.process.env.WORKER_SHARED_SECRET ?? '',
  port: Number(globalThis.process.env.PORT ?? 8080),
  nodeEnv: globalThis.process.env.NODE_ENV ?? 'development',
  downloadTempDir: globalThis.process.env.DOWNLOAD_TEMP_DIR ?? './temp',
  maxConcurrentDownloads: Number(globalThis.process.env.MAX_CONCURRENT_DOWNLOADS ?? 3),
  maxDownloadSizeMb: Number(globalThis.process.env.MAX_DOWNLOAD_SIZE_MB ?? 2048),
  // S3 storage
  s3Endpoint: globalThis.process.env.S3_ENDPOINT ?? '',
  s3Bucket: globalThis.process.env.S3_BUCKET ?? '',
  s3AccessKeyId: globalThis.process.env.S3_ACCESS_KEY_ID ?? '',
  s3SecretAccessKey: globalThis.process.env.S3_SECRET_ACCESS_KEY ?? '',
  s3Region: globalThis.process.env.S3_REGION ?? '',
  // Task TTL
  downloadTtlMinutes: Number(globalThis.process.env.DOWNLOAD_TTL_MINUTES ?? 60),
};

// Validate shared secret is set in production
if (config.nodeEnv === 'production' && !config.sharedSecret) {
  console.error('[config] WORKER_SHARED_SECRET is required in production mode');
  process.exit(1);
}

export default config;