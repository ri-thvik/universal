import type { NextConfig } from 'next';

/**
 * No database is used anywhere in this project, so there is nothing to
 * configure for a data store. What matters here is keeping the serverless
 * bundle small and free of local-only artefacts.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  experimental: {
    cpus: 1,
    workerThreads: true,
  },
  // Local media engine binaries and local-only folders must never be traced
  // into a serverless function: they are multi-megabyte files that this
  // deployment cannot use anyway.
  outputFileTracingExcludes: {
    '/api/**': [
      './node_modules/ffmpeg-static/**',
      './node_modules/ffprobe-static/**',
      './media/**',
      './data/**',
      './vendor/**',
      './scripts/**',
      './src/tests/**',
      './docs/**',
    ],
    '/page': [
      './node_modules/ffmpeg-static/**',
      './node_modules/ffprobe-static/**',
      './media/**',
      './data/**',
      './vendor/**',
    ],
  },
};

export default nextConfig;
