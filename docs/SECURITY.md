# Universal Media Downloader — Security

## Overview

This project implements comprehensive security measures to protect against SSRF, XSS, injection, and other common web vulnerabilities. The project is designed to run on Vercel serverless functions with a separate cloud download worker for long-running operations.

## SSRF Protection (Server-Side Request Forgery)

The project implements multiple layers of SSRF protection to prevent a crafty URL from being used to probe the server or internal network.

### Protocol Allowlist

- Only `http:` and `https:` protocols are allowed
- All other protocols (ftp, file, etc.) are rejected immediately

### Hostname Validation

- **Private IP blocking**: All private IP ranges are blocked:
  - `10.0.0.0/8`
  - `172.16.0.0/12`
  - `192.168.0.0/16`
  - `127.0.0.0/8` (localhost)
  - `169.254.0.0/16` (link-local)
- **Loopback**: `localhost` and `.localhost` TLDs are blocked
- **Link-local**: `fe80::/10` IPv6 prefix is blocked
- **Unique-local**: `fc00::/7` IPv6 prefix is blocked
- **Multicast**: `ff00::/8` IPv6 prefix is blocked

### DNS Resolution Guard

Before any outbound metadata request, the hostname is resolved and checked:

```typescript
export async function assertPublicDns(hostname: string): Promise<void>
```

- Resolves the hostname via DNS
- Checks that no resolved IP is a private/reserved address
- Throws `BLOCKED_HOST` if the host resolves to a private address
- Protects against DNS rebinding attacks

### Redirect Validation

- Maximum of 5 redirect hops allowed
- Each redirect hop is validated against the SSRF guards
- Only `http:` and `https:` redirect targets are allowed
- Hostnames at each hop are validated via DNS resolution

## URL Validation

### Input Validation

- Maximum URL length: 2048 characters
- Must start with `https?://` (protocol required, or added with `https://` prefix)
- No credentials allowed in URL (username/password)
- Hostname must be a valid public domain format

### SSRF Checks in URL Validation

The `validatePublicUrl` function performs the following checks:

```typescript
export function validatePublicUrl(input: string, options?: { requireSupportedHost?: boolean }): UrlCheckResult
```

1. Trim and validate length
2. Add `https://` protocol if omitted
3. Parse as URL object
4. Check protocol is http/https
5. Reject if username or password present in URL
6. Validate hostname format (alphanumeric, dots, dots only)
7. Check if hostname is an IP address and if it's private
8. Check if hostname is localhost/.localhost/.internal/.local
9. Optionally check if hostname is a supported platform

### Error Messages

User-safe error messages (no internal details leaked):

- `INVALID_URL`: "That does not look like a valid media URL."
- `BLOCKED_HOST`: "That address points at a private or non-public network and was blocked for security reasons."
- `UNSUPPORTED_SITE`: "This website is not supported yet."

## Download Security

### File Size Limits

- **Max download size**: Configurable via `MAX_DOWNLOAD_SIZE_MB` (default: 2048 MB)
- **Per-request size**: Metadata requests capped at `MAX_METADATA_SIZE_MB` (default: 12 MB)
- **Rate limiting**: Prevents abuse via request rate limits

### Task Concurrency

- Maximum concurrent downloads: Configurable via `MAX_CONCURRENT_DOWNLOADS` (default: 3)
- Prevents resource exhaustion from too many simultaneous transfers

### Progress Reporting

- Real progress only - never simulated or faked
- yt-dlp progress template: `PROG|downloaded|total|estimate|speed|eta`
- FFmpeg progress: Parsed from `out_time_us=` and `out_time_ms=` lines
- Unknown total size: Shows indeterminate progress

### Signed URL Security

- **Expiry**: Signed URLs expire after `DOWNLOAD_TTL_MINUTES` (default: 60 minutes)
- **Object keys**: Format `umd-{taskId}-{filename}` - unique per task
- **Content types**: Mapped from file extension, never client-supplied
- **Server-side encryption**: AES-256 enabled on upload

## Authentication

### Worker Shared Secret

- **Format**: Random string (recommended: 32+ characters via `openssl rand -hex 32`)
- **Usage**: Sent via `X-Worker-Secret` HTTP header
- **Flow**:
  1. Client sends request to Vercel API route with `X-Worker-Secret` header
  2. Vercel API validates secret against `WORKER_SHARED_SECRET` env variable
  3. Vercel forwards request to worker service
  4. Worker validates the same secret against its own config
  5. If valid, worker processes the request

- The secret is never exposed to the browser - all communication goes through Vercel API routes

### Rate Limiting

- **Per-IP rate limits** for all endpoints
- **Sliding window** algorithm (60-minute window by default)
- **Rate limit responses**: 429 status with `RATE_LIMITED` error code and `retryAfterSeconds` hint

| Endpoint | Default Limit | Window |
| --- | --- | --- |
| `/api/analyze` | 20 requests | 60 seconds |
| `/api/download` | 40 requests | 60 seconds |
| Task controls (cancel, pause, retry) | 60 requests | 60 seconds |
| Worker API routes | Configurable | - |

### Input Sanitization

#### Filenames

```typescript
export function sanitizeFilename(input: string, fallback: string = 'download'): string
```

- Strips control characters (0x00-0x1f, 0x7f)
- Replaces filesystem metacharacters (`\ / : * ? " < > |`) with spaces
- Removes dot-only segments (`../`, `../../`)
- Caps length at 140 characters
- Guards against Windows reserved names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
- Falls back to "download" for empty input

#### Path Traversal Prevention

```typescript
export function safeJoin(dir: string, fileName: string): string
```

- Resolves the full path using `path.resolve()`
- Validates that the resolved path is within the target directory
- Throws `INTERNAL` error if path escape is detected

### Media Format Validation

- **Content type validation**: Remote media must have a valid MIME type starting with `image/`, `video/`, or `audio/`
- **Extension validation**: File extensions are mapped to known safe types
- **DRM detection**: yt-dlp `has_drm` flag is checked; DRM-protected content is rejected
- **Private content**: Login-required and age-gated content is blocked

### Error Sanitization

All API errors are sanitized through `toPublicError()`:

```typescript
export function toPublicError(error: unknown): { code: ErrorCode; message: string; status: number }
```

- **No stack traces** in client responses
- **No internal paths** leaked
- **No Node.js module paths** exposed
- **No system information** in error messages
- User-stable error codes for client handling

Error codes returned to client:
- `INVALID_URL`
- `UNSUPPORTED_SITE`
- `BLOCKED_HOST`
- `MEDIA_UNAVAILABLE`
- `PERMISSION_UNAVAILABLE`
- `LOGIN_REQUIRED`
- `DRM_PROTECTED`
- `NETWORK_ERROR`
- `TIMEOUT`
- `CONVERSION_FAILED`
- `STORAGE_FULL`
- `UNSUPPORTED_FORMAT`
- `CANCELLED`
- `RATE_LIMITED`
- `TASK_NOT_FOUND`
- `ENGINE_UNAVAILABLE`
- `SIZE_LIMIT`
- `VALIDATION`
- `INTERNAL`

Unknown errors collapse to `INTERNAL` with a generic message.

## Security Headers

The Next.js app responds with security headers (configured in `next.config.ts` or via middleware):

- `X-DNS-Prefetch-Control: default`
- `X-Frame-Options: SAMEORIGIN`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Cache-Control: no-store` on API responses

## Security Checklist

### ✅ Implemented

- [x] SSRF protection with private IP blocking
- [x] DNS resolution guard against rebinding
- [x] Redirect validation with hop-by-hop SSRF checks
- [x] URL protocol allowlist (http/https only)
- [x] Credential rejection in URLs
- [x] Hostname format validation
- [x] Loopback and localhost blocking
- [x] Rate limiting on all endpoints
- [x] Download size limits
- [x] Task concurrency limits
- [x] Filename sanitization
- [x] Path traversal prevention
- [x] DRM and private content detection
- [x] Error sanitization (no stack traces/paths leaked)
- [x] Secure error codes for client handling
- [x] Signed URLs with expiry
- [x] Content type validation
- [x] Media format restrictions
- [x] CORS configuration (as needed)
- [x] HTTP security headers

### 🔒 Recommended Additional Measures

- [ ] VPC/ firewall rules on the worker host
- [ ] Outbound proxy for the worker
- [ ] Web application firewall (WAF) on Vercel
- [ ] IP allowlisting for known good sources
- [ ] API rate limiting at the edge (Vercel dashboard)
- [ ] Regular security dependency updates
- [ ] Penetration testing before production deployment
- [ ] Cookie consent and privacy compliance

## SSRF Attack Vectors Prevented

| Attack Vector | Prevention |
| --- | ---|
| `http://127.0.0.1/admin` | Private IP blocking |
| `http://[::1]/x` | IPv6 loopback blocking |
| `http://192.168.1.1/secret` | Private IP blocking |
| `http://localhost:3000/admin` | Loopback blocking |
| `http://10.0.0.5/metadata` | Private IP blocking |
| `http://169.254.169.254/latest/meta-data` | Link-local blocking (cloud metadata) |
| `ftp://internal-server/flags` | Protocol reject (only http/https) |
| `file:///etc/passwd` | Protocol reject |
| Hostname resolves to private IP | DNS guard (`assertPublicDns`) |
| Redirect chain to private IP | Hop-by-hop validation |
| User:pass@internal-server | Credential rejection in URL |

## Dependencies and Versions

- **Node.js**: 20+ (LTS)
- **YTDLP**: Latest stable version
- **FFmpeg**: 7.0+ recommended
- **Next.js**: 16.x
- **Vercel**: Latest platform features

## Reporting Security Issues

If you discover a security vulnerability, please report it responsibly. Do not create a public issue until a fix is prepared. Contact the project maintainers via the GitHub security advisory process.