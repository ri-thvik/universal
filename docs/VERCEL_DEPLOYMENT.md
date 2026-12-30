# Universal Media Downloader — Vercel Deployment

## Overview

This project is designed to run on Vercel with a serverless architecture, but with a cloud download worker for long-running media operations. The Vercel frontend handles the user interface, while the worker service handles actual downloads.

## Vercel Configuration

### Environment Variables

Set the following environment variables in the Vercel dashboard (Project Settings → Variables):

| Variable | Required | Description |
| --- | --- | --- |
| `WORKER_BASE_URL` | Yes | Public URL of the cloud download worker (e.g., `https://umd-worker-production.up.railway.app`) |
| `WORKER_SHARED_SECRET` | Yes | Shared secret for authenticating Vercel → worker communication (must match worker config) |
| `NODE_ENV` | No | Set to `production` for production deployments |
| `DOWNLOAD_TEMP_DIR` | Yes | Temporary directory path (e.g., `/tmp/umd-downloads`) - Vercel provides temporary storage |
| `MAX_CONCURRENT_DOWNLOADS` | No | Maximum concurrent downloads (default: 3) |
| `MAX_DOWNLOAD_SIZE_MB` | No | Maximum file size in MB (default: 2048) |
| `S3_ENDPOINT` | Yes | S3-compatible endpoint for cloud storage |
| `S3_BUCKET` | Yes | Bucket name for storing completed media |
| `S3_ACCESS_KEY_ID` | Yes | S3 access key ID |
| `S3_SECRET_ACCESS_KEY` | Yes | S3 secret access key |
| `S3_REGION` | Yes | S3 region |
| `DOWNLOAD_TTL_MINUTES` | No | Signed URL expiry in minutes (default: 60) |
| `ANALYZE_RATE_LIMIT` | No | Analyze requests per IP per window (default: 20) |
| `DOWNLOAD_RATE_LIMIT` | No | Download submissions per IP per window (default: 40) |

### Next.js Configuration

The `next.config.ts` already includes exclusions for media binaries and local folders that cannot be included in serverless bundles:

```typescript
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
```

These exclusions ensure the serverless bundle remains small and doesn't include the large FFmpeg/yt-dlp binaries.

### API Routes

The following API routes are available on Vercel:

#### Existing Routes (already functional)

- `GET/POST /api/analyze` - URL analysis and format listing
- `GET /api/downloads` - List download tasks
- `GET/POST /api/download/[taskId]` - Task management (status, file, cancel, retry, pause, resume)
- `POST /api/download/batch` - Batch download submission
- `GET /api/platforms` - Platform registry with capability detection
- `GET/POST /api/settings` - Application settings
- `GET /api/health` - Liveness probe
- `GET /api/events` - Server-Sent Events for progress updates

#### New Worker Proxy Routes

- `POST /api/worker/analyze` - Worker URL analysis (authenticated)
- `GET /api/worker/downloads` - List tasks (authenticated)
- `GET /api/worker/downloads/[taskId]` - Get task status (authenticated)
- `POST /api/worker/downloads` - Create download task (authenticated)
- `POST /api/worker/downloads/[taskId]/cancel` - Cancel task (authenticated)
- `POST /api/worker/downloads/[taskId]/retry` - Retry task (authenticated)
- `GET /api/worker/health` - Worker health check (authenticated)

### Worker Proxy Mechanism

The Vercel API routes proxy requests to the cloud download worker:

1. Client (browser or server) sends request to `/api/worker/*` with `X-Worker-Secret` header
2. Vercel API route validates the shared secret
3. Vercel forwards the request to the worker service at `WORKER_BASE_URL`
4. Worker service validates its own shared secret
5. Worker processes the request and returns the response
6. Response is returned to the client

This two-layer authentication ensures:
- The browser never sees the worker's internal secrets
- Only authorized Vercel instances can communicate with the worker
- The worker can be on a different host/network than Vercel

### Deploying the Worker

The worker must be deployed to a long-running host such as:

- **Railway**: `railway up` or deploy from GitHub
- **Render**: Create a new Web Service, connect repo, set environment variables
- **Fly.io**: `fly launch` and `fly deploy`
- **Fly.io dedicated VM**: Full control over the environment

#### Railway Deployment Example

1. Create a new project on Railway
2. Connect your GitHub repository
3. Add the worker/ directory as the service
4. Set environment variables in the Railway dashboard:
   - `WORKER_SHARED_SECRET=your-secret`
   - `PORT=8080`
   - `NODE_ENV=production`
   - `DOWNLOAD_TEMP_DIR=/tmp/umd-downloads`
   - `MAX_CONCURRENT_DOWNLOADS=3`
   - `MAX_DOWNLOAD_SIZE_MB=2048`
   - `S3_ENDPOINT=https://r2.cloudflare.com`
   - `S3_BUCKET=your-bucket-name`
   - `S3_ACCESS_KEY_ID=your-access-key`
   - `S3_SECRET_ACCESS_KEY=your-secret-key`
   - `S3_REGION=us-east-1`
   - `DOWNLOAD_TTL_MINUTES=60`
5. Deploy the service
6. Set `WORKER_BASE_URL` on Vercel to `https://your-worker.up.railway.app`

#### Render Deployment Example

1. Create a new Web Service on Render
2. Connect your GitHub repository
3. Set the build command: `npm install && npm run build`
4. Set the start command: `node dist/server.js` (or `tsx src/server.ts` for development)
5. Add environment variables as described above
6. Service will be available at `https://your-service.onrender.com`
7. Set `WORKER_BASE_URL` on Vercel to the Render URL

#### Fly.io Deployment Example

1. `fly launch` (select desired region)
2. `fly scale vm standard-xx` (choose appropriate VM size for yt-dlp/FFmpeg)
3. Set environment variables via `fly env set`
4. `fly deploy`
5. Set `WORKER_BASE_URL` on Vercel to `https://your-app.fly.io`

### Vercel Frontend Setup

The frontend is a standard Next.js 16 app that can be deployed to Vercel:

1. Connect your GitHub repository to Vercel
2. Ensure the build command is `npm run build`
3. Ensure the start command is `npm start`
4. Set the environment variables listed above
5. Deploy

The frontend will work in analysis mode even without the worker configured, showing platform metadata and format information where available. The download functionality will be disabled with a gracefully displayed message.

### Troubleshooting

#### Worker Unavailable

If the worker is down or misconfigured, the frontend shows:
> "Download service is temporarily unavailable. Please try again later."

All other functionality (URL analysis, platform detection, history, settings) remains functional.

#### Common Issues

1. **Shared secret mismatch**: Ensure `WORKER_SHARED_SECRET` is identical on Vercel and the worker
2. **Worker base URL incorrect**: Verify `WORKER_BASE_URL` points to the correct worker URL
3. **S3 credentials missing**: Without storage, downloaded files won't be persistently stored
4. **Rate limiting**: Exceeding rate limits returns 429 with `RATE_LIMITED` error
5. **SSE connection failed**: Falls back to 15-second polling for progress updates
6. **Timeout errors**: yt-dlp/FFmpeg operations have wall-clock limits; increase timeouts if needed

#### Logs

- Vercel: Check Function Logs in the dashboard
- Worker: Check logs from your hosting provider (Railway, Render, Fly.io, etc.)
- SSE: Connection errors are silently handled with polling fallback

### Security Checklist for Vercel

- [ ] `WORKER_SHARED_SECRET` is a strong, random string not shared publicly
- [ ] `WORKER_BASE_URL` points to the actual worker deployment
- [ ] S3 credentials are not exposed in browser-facing code
- [ ] Rate limiting thresholds are appropriate for your expected traffic
- [ ] Download size limits prevent excessive resource usage
- [ ] TLS/HTTPS is enabled for both Vercel and the worker
- [ ] The worker is not exposed to the public without authentication
- [ ] CORS is properly configured if the worker is on a different domain

### Build and Run Locally (Vercel-like environment)

```bash
# Install dependencies
npm install

# Build the Next.js app
npm run build

# Start the dev server (runs in serverless-like mode)
npm run dev

# For the worker (separate process):
cd worker
npm install
npm run dev  # or: npx tsx src/server.ts
```