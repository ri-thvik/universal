# Universal Media Downloader — Environment Variables

## Overview

This project uses environment variables for configuration. No database connection strings are required. The project runs with sensible defaults, but production deployment requires specific variables to be set.

## Vercel Environment Variables

Set these in the Vercel dashboard (Project Settings → Variables). Mark sensitive values as **Secret** to avoid leaking them in logs.

### Core Configuration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | No | `development` | Node.js environment. Set to `production` for production. |
| `LOG_LEVEL` | No | `info` | Logging verbosity: `debug`, `info`, `warn`, `error`. |

### Worker Integration

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `WORKER_BASE_URL` | Yes (for download functionality) | - | Public URL of the cloud download worker (e.g., `https://worker.example.com`). |
| `WORKER_SHARED_SECRET` | Yes (for download functionality) | - | Secret string used to authenticate Vercel → worker communication. Must match the worker's config. |
| `DOWNLOAD_TEMP_DIR` | Yes | `./media/temp` | Temporary directory for download processing. On Vercel, use `/tmp/umd-downloads`. |

### Download Limits

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `MAX_DOWNLOAD_SIZE_MB` | No | `2048` | Hard cap for a single downloaded file in megabytes. |
| `MAX_CONCURRENT_DOWNLOADS` | No | `3` | Maximum number of concurrent download tasks. |
| `DOWNLOAD_TTL_MINUTES` | No | `60` | Expiry time for signed download URLs in minutes. |

### Rate Limiting

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `ANALYZE_RATE_LIMIT` | No | `20` | Maximum analyze requests per IP per rate window. |
| `DOWNLOAD_RATE_LIMIT` | No | `40` | Maximum download submission requests per IP per rate window. |
| `RATE_WINDOW_MS` | No | `60000` | Rate limit window duration in milliseconds (1 minute). |

### FFmpeg / yt-dlp (Local/Desktop Mode)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `FFMPEG_PATH` | No | Auto-detected | Path to ffmpeg binary. Override if binaries are in a non-standard location. |
| `FFPROBE_PATH` | No | Auto-detected | Path to ffprobe binary. |
| `YTDLP_PATH` | No | Auto-detected | Path to yt-dlp zipapp or binary. |
| `YTDLP_SYSTEM_BIN` | No | Auto-detected | System yt-dlp binary name (e.g., `yt-dlp` or `yt-dlp.exe`). |
| `PYTHON_BIN` | No | Auto-detected | Python interpreter binary (e.g., `python3` or `python`). |
| `UMD_DISABLE_LOCAL_FILES` | No | `0` | Set to `1` to disable all local filesystem operations (for pure serverless/containers). |
| `UMD_DISABLE_ENGINE` | No | `0` | Set to `1` to disable background media processing explicitly. |

### Storage (Local Mode Only)

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DOWNLOADS_DIR` | No | `./media/downloads` | Directory for finished downloads (local mode only). |
| `TEMP_DIR` | No | `./media/temp` | Scratch space for in-flight downloads and conversions (local mode only). |
| `DATA_DIR` | No | `./data` | Directory for JSON task metadata snapshots (local mode only). |

## Worker Environment Variables

These are configured on the cloud worker service (Railway, Render, Fly.io, etc.):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `WORKER_SHARED_SECRET` | Yes | - | Must match the Vercel value for authentication. |
| `PORT` | No | `8080` | Port the worker listens on. |
| `NODE_ENV` | No | `production` | Node.js environment. |
| `DOWNLOAD_TEMP_DIR` | Yes | - | Temporary directory for download processing (must be writable). |
| `MAX_CONCURRENT_DOWNLOADS` | No | `3` | Maximum concurrent download tasks. |
| `MAX_DOWNLOAD_SIZE_MB` | No | `2048` | Maximum file size in MB. |
| `S3_ENDPOINT` | Yes | - | S3-compatible endpoint URL (e.g., `https://r2.cloudflare.com`). |
| `S3_BUCKET` | Yes | - | Bucket/container name for storing completed media. |
| `S3_ACCESS_KEY_ID` | Yes | - | S3 access key ID. |
| `S3_SECRET_ACCESS_KEY` | Yes | - | S3 secret access key. |
| `S3_REGION` | Yes | - | S3 region. |
| `DOWNLOAD_TTL_MINUTES` | No | `60` | Signed URL expiry in minutes. |

## .env.example

The project includes a `.env.example` file with all supported variables and their defaults. Copy this file to `.env` and adjust values for your environment:

```bash
cp .env.example .env
# Edit .env with your specific values
```

## Security Notes

1. **Never commit `.env` files to version control** - The `.gitignore` already excludes `.env`.
2. **Shared secret must match**: The `WORKER_SHARED_SECRET` on Vercel must exactly match the worker's `WORKER_SHARED_SECRET`.
3. **S3 credentials**: Treat these like passwords - never expose in client-side code, logs, or URLs.
4. **Vercel secrets**: Use Vercel's secret management (Project Settings → Variables → Mark as Secret) rather than `.env` files for production.
5. **Local development**: `.env` files are useful for local development but should not be committed.

## Missing Variable Behavior

- Variables not set fall back to defaults or disabled features
- Missing `WORKER_BASE_URL` or `WORKER_SHARED_SECRET` disables download functionality
- Missing S3 credentials result in clear error messages (downloads complete but can't be stored)
- Missing FFmpeg/yt-dlp binaries result in graceful degradation (analysis works, downloads fall back to local mode)