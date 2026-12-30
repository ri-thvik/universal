# Universal Media Downloader — Cloud Worker Implementation

## Architecture Overview

The application consists of two main components:

### 1. Vercel Frontend (Next.js App)
- **Responsibilities**: URL analysis interface, dashboard, user settings, browser history, Razorpay support
- **Runs as**: Serverless functions on Vercel
- **Communicates**: With the cloud download worker via authenticated API routes
- **Technologies**: Next.js 16, React 19, Tailwind CSS

### 2. Cloud Download Worker (Long-lived Node.js process)
- **Responsibilities**: yt-dlp execution, FFmpeg processing, actual downloading, progress tracking, cloud storage upload
- **Runs as**: Container on Railway, Render, Fly.io, or similar long-running host
- **Communicates**: With Vercel via authenticated API requests (shared secret)
- **Technologies**: Node.js, TypeScript, yt-dlp, FFmpeg, S3-compatible storage

### Data Flow

1. User opens website → Vercel frontend loads
2. User pastes media URL → Frontend validates URL and analyzes platform
3. User selects format → Frontend submits download task to worker
4. Worker processes download → yt-dlp extracts media, FFmpeg converts if needed
5. Worker uploads to S3-compatible storage → Generates signed download URL
6. User receives progress updates → SSE or polling
7. User downloads completed file → Signed URL provides direct access

## Worker Service

### Directory Structure

```
worker/
  package.json          ← Dependencies
  tsconfig.json         ← TypeScript config
  Dockerfile            ← Container configuration
  .dockerignore         ← Docker ignore rules
  src/
    server.ts           ← Main Express server
    config.ts           ← Environment configuration
    types.ts            ← Type definitions
    worker.ts           ← Worker instance creation
    services/
      downloads.ts      ← Task management (create, cancel, retry, status)
      logger.ts         ← Pino-based logging
    routes/
      analyze.ts        ← POST /api/worker/analyze
      downloads.ts      ← CRUD task management routes
      health.ts         ← GET /api/worker/health
      error.ts          ← Error handling middleware
    storage/
      s3.ts             ← S3-compatible storage adapter
```

### Key Technologies

- **yt-dlp**: Media extraction engine (actively maintained fork of youtube-dl)
- **FFmpeg**: Audio/video conversion and processing
- **Express**: HTTP API server
- **S3-compatible storage**: Cloudflare R2, AWS S3, or any S3-compatible service
- **SSE**: Server-Sent Events for real-time progress updates
- **pino**: Logging framework

### Environment Variables

Worker requires the following environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `WORKER_SHARED_SECRET` | Yes | Secret for authenticating Vercel → worker communication |
| `PORT` | No | Port to listen on (default: 8080) |
| `NODE_ENV` | No | Node environment (default: production) |
| `DOWNLOAD_TEMP_DIR` | Yes | Temporary directory for download processing |
| `MAX_CONCURRENT_DOWNLOADS` | No | Max concurrent downloads (default: 3) |
| `MAX_DOWNLOAD_SIZE_MB` | No | Max file size in MB (default: 2048) |
| `S3_ENDPOINT` | Yes | S3-compatible endpoint URL (e.g., https://r2.cloudflare.com) |
| `S3_BUCKET` | Yes | Bucket/container name for storing completed media |
| `S3_ACCESS_KEY_ID` | Yes | Access key for S3 authentication |
| `S3_SECRET_ACCESS_KEY` | Yes | Secret key for S3 authentication |
| `S3_REGION` | Yes | S3 region |
| `DOWNLOAD_TTL_MINUTES` | No | Signed URL expiry in minutes (default: 60) |

### Docker Deployment

The worker is designed to run as a container on any long-running host:

```bash
# Build the Docker image
docker build -t umd-worker .

# Run the container
docker run -d \
  -p 8080:8080 \
  -e WORKER_SHARED_SECRET=your-secret \
  -e WORKER_BASE_URL=https://worker.yourdomain.com \
  -e S3_ENDPOINT=https://r2.cloudflare.com \
  -e S3_BUCKET=your-bucket \
  -e S3_ACCESS_KEY_ID=your-key \
  -e S3_SECRET_ACCESS_KEY=your-secret \
  -e DOWNLOAD_TEMP_DIR=/tmp/downloads \
  umd-worker
```

### Health Checks

The worker exposes a health endpoint at `GET /api/worker/health`:

```json
{
  "ok": true,
  "version": "1.0.0",
  "mode": "worker",
  "downloadsEnabled": true,
  "extractor": "yt-dlp available",
  "extractorVersion": "2026.12.12",
  "ffmpeg": true,
  "ffmpegVersion": "7.0.2",
  "localFiles": true,
  "maxConcurrentDownloads": 3,
  "totalTasks": 5,
  "activeTasks": 2,
  "completedTasks": 3,
  "failedTasks": 0,
  "queuedTasks": 0
}
```

### SSE Progress Updates

The worker provides real-time progress via Server-Sent Events at `GET /api/worker/progress`:

```
data: {"type":"init","tasks":[{"id":"...","status":"downloading","progress":0.35}]}

: keep-alive
```

Progress events include:
- `type: 'init'` - Initial state on connect
- `type: 'update'` - Task progress update with:
  - `status`: 'queued' | 'downloading' | 'converting' | 'completed' | 'failed' | 'cancelled'
  - `progress`: 0-100 percentage
  - `downloadedBytes`: bytes downloaded so far
  - `totalBytes`: total bytes when known
  - `speedBps`: download speed in bytes per second
  - `etaSeconds`: estimated remaining time

### SSRF Protection

The worker implements the same security checks as the frontend:

- Allow only `http:` and `https:` protocols
- Block private IP addresses (10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x, etc.)
- DNS validation - resolve hostnames and check for private IPs
- Redirect validation - follow redirects with SSRF checks at each hop
- URL validation - reject credentials in URLs, enforce hostname patterns
- Request size limits - 10MB max request body
- Download size limits - configurable per MAX_DOWNLOAD_SIZE_MB
- Timeouts - wall-clock limits for yt-dlp and FFmpeg operations
- Rate limiting - per-IP rate limits for analyze and download endpoints
- Concurrency limits - maximum simultaneous download tasks

### Storage Strategy

Completed media files are uploaded to S3-compatible storage:

- **Object keys**: `umd-{taskId}-{filename}` (unique, task-indexed)
- **Content types**: Mapped from file extension (mp4, webm, mkv, mp3, m4a, etc.)
- **Signed URLs**: Expire after `DOWNLOAD_TTL_MINUTES` (default: 60)
- **Delete expired files**: Worker periodically cleans up old objects
- **Failed uploads**: Error is returned, task marked as failed, temp files cleaned up
- **Never expose credentials**: S3 keys are never sent to the browser

### Graceful Shutdown

The worker handles SIGTERM and SIGINT signals:

- In-progress downloads are given a grace period to complete
- Cancelled tasks clean up temporary files
- Task state is persisted to allow recovery after restart
- New tasks are rejected during shutdown with appropriate errors

### SSRF and Security Checklist

- [x] Private IP blocking (localhost, 10.x, 172.16-31.x, 192.168.x, 169.254.x)
- [x] DNS validation - resolve hostnames and reject private IPs
- [x] Redirect validation - follow redirects with SSRF checks
- [x] URL validation - reject credentials, enforce protocols
- [x] Request size limits - 10MB max body size
- [x] Download size limits - configurable via MAX_DOWNLOAD_SIZE_MB
- [x] Timeouts - yt-dlp and FFmpeg wall-clock limits
- [x] Rate limiting - per-IP limits for all endpoints
- [x] Concurrency limits - max simultaneous downloads
- [x] Safe filenames - sanitize and cap length
- [x] Secure file access - path traversal protection
- [x] Signed URLs - expiry and access control
- [x] Secure headers - no internal path leakage in responses
- [x] Input validation - all request bodies validated
- [x] Error sanitization - no stack traces or internal paths leaked

### Known Limitations

1. **No database**: Tasks are stored in memory per worker instance. Restart loses in-flight tasks.
2. **Worker restart**: Tasks in progress at restart are marked as failed; user must retry.
3. **Concurrent downloads**: Limited by `MAX_CONCURRENT_DOWNLOADS` env variable.
4. **File size**: Configurable max per `MAX_DOWNLOAD_SIZE_MB` (default 2048 MB).
5. **Platform availability**: Depends on yt-dlp extractor support and FFmpeg availability.
6. **DRM/private content**: Not bypassed - only publicly available media is downloadable.
7. **SSE dependency**: Progress updates rely on SSE; fallback to polling if SSE unavailable.

### Credentials Required

To fully operate the cloud downloader, you must configure:

1. **Worker shared secret**: Any strong string (e.g., `openssl rand -hex 32`)
2. **Worker base URL**: The public URL where the worker is hosted (e.g., `https://worker.universal-ri-thvik.vercel.app`)
3. **S3-compatible storage**:
   - Cloudflare R2: `S3_ENDPOINT=https://r2.cloudflare.com`, `S3_BUCKET=your-bucket`, keys from R2 dashboard
   - AWS S3: Full AWS credentials with bucket access
   - MinIO: Self-hosted S3-compatible service

Without storage configuration, downloads will complete but files won't be persistently stored or downloadable.

### Development Testing

Run the worker locally:

```bash
cd worker
cp .env.example .env  # Edit with your settings
npm install
npm run dev  # Runs tsx src/server.ts
```

The worker will start on `http://localhost:8080` and be available for authenticated requests.

### Production Checklist

- [ ] Worker Docker image built and deployed
- [ ] WORKER_SHARED_SECRET set on Vercel and worker
- [ ] WORKER_BASE_URL points to deployed worker
- [ ] S3 credentials configured (R2/AWS/MinIO)
- [ ] DOWNLOAD_TTL_MINUTES set appropriately
- [ ] MAX_CONCURRENT_DOWNLOADS set to desired value
- [ ] MAX_DOWNLOAD_SIZE_MB set to desired limit
- [ ] Worker health endpoint accessible
- [ ] SSE progress updates working in browsers
- [ ] Android mobile browser compatibility verified
- [ ] Rate limiting thresholds verified
- [ ] Graceful shutdown tested