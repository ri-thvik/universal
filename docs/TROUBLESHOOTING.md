# Universal Media Downloader — Troubleshooting

## Common Issues and Solutions

### 1. Download Service Unavailable

**Symptom**: "Download service is temporarily unavailable. Please try again later."

**Cause**: The cloud download worker is down, misconfigured, or unreachable.

**Solution**:
- Check that the worker service is running and healthy
- Verify `WORKER_BASE_URL` points to the correct worker URL
- Verify `WORKER_SHARED_SECRET` matches between Vercel and worker
- Check worker logs for errors
- The frontend remains functional for analysis and browsing

---

### 2. Rate Limit Exceeded

**Symptom**: Requests return `429 RATE_LIMITED` with message "Too many requests in a short period."

**Cause**: Too many API requests from the same IP within the rate window.

**Solution**:
- Wait for the rate limit window to reset (default: 60 seconds)
- Reduce request frequency
- Adjust rate limits via environment variables if needed:
  - `ANALYZE_RATE_LIMIT` (default: 20/min)
  - `DOWNLOAD_RATE_LIMIT` (default: 40/min)

---

### 3. S3/Storage Upload Failed

**Symptom**: Download completes but file is not accessible, or error about storage configuration.

**Cause**: S3 credentials not configured or invalid.

**Solution**:
- Verify `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` are set
- Test S3 connectivity manually
- Ensure the bucket exists and the keys have write permission
- Without storage, downloads complete but files are not persistently stored

---

### 4. yt-dlp/FFmpeg Not Available

**Symptom**: Format analysis shows "Engine unavailable" or downloads fail with engine errors.

**Cause**: yt-dlp or FFmpeg binaries not installed on the worker host.

**Solution**:
- Install yt-dlp: `pip install yt-dlp` or download static binary
- Install FFmpeg: Download binary or use package manager
- Verify binaries are on PATH or set `FFMPEG_PATH`/`YTDLP_PATH` environment variables
- On Vercel, these are automatically disabled (serverless mode)

---

### 5. Download Timeout

**Symptom**: Download task times out without completing.

**Cause**: The download took longer than the configured timeout.

**Solution**:
- Increase `DOWNLOAD_TIMEOUT_MS` environment variable
- Check if the media is particularly large or slow to stream
- Consider increasing `CONVERSION_TIMEOUT_MS` for FFmpeg operations
- Large files may take significant time on slow connections

---

### 6. SSE Connection Failed

**Symptom**: Progress updates not showing real-time, or "SSE connection failed" message.

**Cause**: Server-Sent Events not supported in browser, or connection interrupted.

**Solution**:
- The frontend falls back to 15-second polling automatically
- Check browser compatibility (SSE supported in all modern browsers)
- On Android, some browsers may have limited SSE support
- Polling fallback ensures progress is always visible

---

### 7. Private URL Blocked

**Symptom**: "That address points at a private or non-public network and was blocked for security reasons."

**Cause**: User attempted to download from a private/internal URL.

**Solution**:
- This is expected behavior - private IPs are blocked for security
- Only publicly reachable URLs are supported
- Ensure the URL uses `https://` and is a public domain

---

### 8. "Unsupported Site" Error

**Symptom**: "This website is not supported yet. Check the supported platforms list for details."

**Cause**: The URL is from a platform not in the supported list, or the platform requires special handling.

**Solution**:
- Check the supported platforms list (documented in the code)
- Some platforms may work with the generic ytdlp extractor
- Report new platforms to the project maintainers
- Some platforms have restrictions (age-gated, login-required, DRM-protected) that cannot be bypassed

---

### 9. Login Required

**Symptom**: "This item is private or requires an account login. Only public or authorised media can be downloaded."

**Cause**: The media requires authentication that cannot be bypassed.

**Solution**:
- This is expected behavior - private content is not accessible
- Only publicly available media can be downloaded
- Log in to the platform directly and use their download feature

---

### 10. FFmpeg Conversion Failed

**Symptum**: "The media conversion failed. Try a different output format."

**Cause**: FFmpeg could not convert the media, possibly due to unsupported codec or format.

**Solution**:
- Try a different output format (not all formats are remux-friendly)
- Increase `CONVERSION_TIMEOUT_MS` if the conversion is taking too long
- Some source formats may not support direct stream copy
- Try audio-only or video-only output formats

---

### 11. File Too Large

**Symptom**: Download rejected or task fails with storage full error.

**Cause**: File exceeds `MAX_DOWNLOAD_SIZE_MB` limit.

**Solution**:
- Increase `MAX_DOWNLOAD_SIZE_MB` if you need larger files
- Consider that very large files require significant bandwidth and storage
- The default is 2048 MB (2 GB)

---

### 12. Concurrent Download Limit

**Symptom**: "Max concurrency reached" or tasks queued but not starting.

**Cause**: `MAX_CONCURRENT_DOWNLOADS` limit reached.

**Solution**:
- Increase `MAX_CONCURRENT_DOWNLOADS` if you need more simultaneous downloads
- Default is 3; increase to 5, 10, or higher as needed
- Consider server resources (CPU, memory, bandwidth) when increasing

---

### 13. Worker Not Starting

**Symptom**: Worker container fails to start or health check fails.

**Cause**: Missing environment variables, missing binaries, or configuration errors.

**Solution**:
- Check all required environment variables are set:
  - `WORKER_SHARED_SECRET`
  - `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`
  - `DOWNLOAD_TEMP_DIR`
- Verify yt-dlp and FFmpeg are installed and on PATH
- Check worker logs for specific error messages
- Ensure the worker has sufficient resources (memory, disk space)

---

### 14. Browser Download Issues

**Symptom**: Cannot download the completed file, or download link doesn't work.

**Cause**: Signed URL expired, storage issue, or browser compatibility.

**Solution**:
- Signed URLs expire after `DOWNLOAD_TTL_MINUTES` (default: 60)
- Refresh the page and try again
- Check that the worker's storage is accessible
- Try a different browser if issues persist
- Ensure the file was successfully uploaded to storage before attempting download

---

### 15. Android Browser Compatibility

**Symptom**: Features not working on Android browsers, or SSE not working.

**Cause**: Some Android browsers have limited SSE support, or touch events not handled.

**Solution**:
- The frontend falls back to polling for progress on SSE failure
- Touch-friendly UI components are used
- Test on Chrome for Android, which has full SSE support
- History and settings work on all browsers including Android

---

## Getting Help

### Checking Logs

1. **Vercel**: Functions → Logs in the Vercel dashboard
2. **Worker host**: Check logs from your hosting provider (Railway, Render, Fly.io)
3. **Worker local**: `worker.log` file or console output

### Essential Information to Provide

When asking for help, include:
- `NODE_ENV` value (development/production)
- `WORKER_BASE_URL` and whether worker is reachable
- `WORKER_SHARED_SECRET` (if mismatched, this is the most common issue)
- S3 configuration (endpoint, bucket, whether keys are valid)
- yt-dlp and FFmpeg versions (`yt-dlp --version`, `ffmpeg -version`)
- Error messages from logs (sanitized - no secrets)
- Browser and OS version
- Whether the issue happens in analysis mode only or also during downloads

### Diagnostic Commands

Run these to check the setup:

```bash
# yt-dlp version
yt-dlp --version

# FFmpeg version
ffmpeg -version

# Check worker health
curl -H "X-Worker-Secret: your-secret" https://your-worker.com/api/worker/health

# Check Vercel environment variables
# Verify in Vercel dashboard → Project Settings → Variables
```

## Release Notes

### Version 1.0.0 - Cloud Worker Implementation

- Initial cloud download worker deployment
- yt-dlp integration for media extraction
- FFmpeg conversion support
- S3-compatible storage (Cloudflare R2)
- Server-Sent Events for progress tracking
- Authenticated Vercel → worker communication
- SSRF protection and URL validation
- Rate limiting and concurrency controls
- Graceful shutdown and error handling

### Known Issues in 1.0.0

- Worker restart loses in-memory tasks (user must retry)
- SSE may not work on all Android browsers (fallback to polling)
- Rate limits are per-IP and may need adjustment for shared deployments
- No durable task recovery without external database (planned for future)