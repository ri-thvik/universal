# Universal Media Downloader

An all-in-one media download manager. Paste a link, the platform is detected automatically, the **real** available
formats are listed, and the download runs server-side with byte-accurate progress, pause/resume, FFmpeg conversion,
history and settings.

> **This project uses no database.** No `DATABASE_URL`, no PostgreSQL, MySQL, MongoDB, Neon, Supabase or SQLite. It
> builds, starts and deploys to Vercel without a single data-store secret.

> **Ethics first.** Only publicly accessible or explicitly authorised media is fetched. The app never bypasses DRM,
> paywalls, private accounts, age gates or platform security. Where a platform offers no permitted download mechanism,
> the UI says so instead of showing a button that silently fails.

---

## 1. Storage without a database

| Layer | Used for | Where |
| --- | --- | --- |
| **In-memory task map** | Queued / running / finished task records for the current server process (`src/lib/downloads/store.ts`) | Server (every runtime) |
| **Local JSON snapshot** | Task metadata + settings, mirrored atomically to `data/` so a local restart keeps history | Local / desktop / self-hosted only |
| **Browser localStorage** | Your preferences and your finished-download metadata (capped at 150 entries) | Client (every runtime) |

### Honest limitations (please read)

* **Vercel / serverless:** each function instance has its own memory and no persistent writable filesystem. Two tabs
  can be served by two different instances and will *not* see each other's tasks. A cold start clears everything that
  is not mirrored to the browser. `GET /api/downloads` returns `persistence: "memory-only"`, `serverless: true` so the
  UI can label this clearly.
* **Long-running downloads are impossible in serverless functions** — they are killed after the execution limit and
  cannot keep a worker alive for the duration of a transfer. On Vercel the app therefore runs in **analysis mode**:
  you can browse, detect platforms, preview media and read metadata, and `POST /api/download` responds `503` with the
  explanation. **Nothing is simulated** — no progress bar is shown for work that is not happening.
* **For real downloads, run locally or on a long-running host** (`npm run dev`, Docker, Fly.io, Render, a VPS, your
  desktop). There, `persistence: "local-file"` and the full engine work.
* Need multi-instance task sharing? Add Redis/BullMQ plus a dedicated worker process. The store is isolated behind
  `src/lib/downloads/store.ts`, so that is a contained change.

---

## 2. Feature overview

| Area | What is implemented |
| --- | --- |
| Platforms | YouTube (+ Shorts/Music), Instagram (+ Reels/carousels), Pinterest, X (Twitter), Facebook, Reddit, TikTok, Vimeo, Dailymotion, Twitch, SoundCloud, Imgur, Bilibili, Streamable, Loom, Archive.org, Bandcamp, Mastodon, Bluesky **plus any direct media URL** |
| Detection | Debounced client hint + authoritative server-side hostname → adapter routing |
| Video | Only resolutions the extractor actually reports (2160p → 360p), MP4/WebM/MKV/MOV, `original` = stream copy (no re-encode) |
| Audio | MP3, M4A, AAC, WAV, FLAC, OPUS, OGG; 320/256/192/128 kbps or best, extracted through FFmpeg |
| Images | JPG/PNG/WebP/original resolution, preview, one-click save |
| Progress | Real progress: `yt-dlp` progress template + FFmpeg `-progress` parsing + counted bytes for direct streams |
| Queue | Concurrency limit (1–6), pause/resume/cancel/retry, speed, ETA, size, failure reasons |
| Batch | Up to 25 URLs per request, shared output format, per-item rejection report |
| Processing | FFmpeg/FFprobe: stream-copy remux, x264/VP9 transcode, audio extraction, image conversion, metadata inspection, size estimation |
| Realtime | Server-Sent Events at `/api/events`, with automatic client reconciliation |
| Persistence | No database — in-memory store + local JSON snapshot + localStorage mirror |
| Security | URL validation, SSRF/DNS guards, host allowlist, safe filenames, path-traversal guards, size caps, rate limits, timeouts, no shell interpolation, no secrets in responses |
| Support | Optional “Support the Developer” (Razorpay) link in the footer, Settings and About — never intrusive, never blocking |

## 3. Architecture

```
src/
  app/                          Next.js App Router (React 19 + TypeScript + Tailwind v4)
    page.tsx                    Dashboard: stats, analyser, queue, recent history
    batch/ downloads/ history/ settings/ about/
    api/                        REST + SSE (see docs/API.md)
  components/                   App shell, analyser, task list, batch, settings, support, primitives
  lib/
    runtime.ts                  Runtime capability detection + limits + binary discovery
    local-store.ts              Browser localStorage mirror (settings + history)
    core/                       errors, logger, security (SSRF/filenames), rate limiting
    platforms/                  registry + adapters (yt-dlp mapper, direct HTTP, oEmbed fallback)
    media/ffmpeg.ts             FFmpeg/FFprobe integration
    downloads/                  engine (queue, workers, progress), store (in-memory), types
  tests/                        62 automated tests (harness included, no framework needed)
scripts/
  start-windows.ps1             Windows: deps → yt-dlp → build → run
  start-unix.sh                 Linux/macOS equivalent
  smoke.ts                      Live end-to-end engine test (local mode, real network)
  verify-serverless.ts          Proves the serverless/analysis-only behaviour
vendor/yt-dlp.pyz               Vendored yt-dlp
media/downloads · media/temp    Local download + scratch space (created on demand)
data/                           Local JSON snapshots (tasks.json, settings.json)
docs/API.md                     Endpoint reference
```

There is **no** `src/db`, no ORM, no migrations and no `DATABASE_URL` anywhere.

## 4. Requirements

* **Node.js 20+** (22 recommended) and npm
* **Python 3.9+** — required by the vendored `vendor/yt-dlp.pyz` (a standalone `yt-dlp` binary works too)
* **FFmpeg + FFprobe** — bundled through npm (`ffmpeg-static`, `ffprobe-static`); system installs work as well
* No database, no API keys, no secrets

## 5. Installation

### Windows (PowerShell)

```powershell
git clone https://github.com/ri-thvik/universal_downloader.git universal_downloader
cd universal_downloader

npm install                       # also installs ffmpeg-static + ffprobe-static

New-Item -ItemType Directory -Force -Path vendor | Out-Null
Invoke-WebRequest -UseBasicParsing `
  -Uri "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp" `
  -OutFile "vendor\yt-dlp.pyz"

Copy-Item .env.example .env       # optional: tune storage/limits (no DB needed)

npm run dev                       # http://localhost:3000
# or production
npm run build; npm run start
```

One-shot: `powershell -ExecutionPolicy Bypass -File scripts\start-windows.ps1`

### Linux / macOS

```bash
git clone https://github.com/ri-thvik/universal_downloader.git universal_downloader
cd universal_downloader

npm install

mkdir -p vendor
curl -fsSL -o vendor/yt-dlp.pyz "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp"
chmod +x vendor/yt-dlp.pyz

cp .env.example .env              # optional

npm run dev                       # development
# or
npm run build && npm run start    # production
```

One-shot: `bash scripts/start-unix.sh`

### FFmpeg

`npm install` already places a static build at `node_modules/ffmpeg-static/ffmpeg` and
`node_modules/ffprobe-static/bin/<platform>/<arch>/ffprobe`, picked up automatically. For a system FFmpeg:

| Platform | Command |
| --- | --- |
| Debian/Ubuntu | `sudo apt update && sudo apt install ffmpeg` |
| Fedora | `sudo dnf install ffmpeg` |
| macOS | `brew install ffmpeg` |
| Windows | `winget install -e --id Gyan.FFmpeg` or `choco install ffmpeg` |

Without FFmpeg the app still downloads streams, but merging separate video/audio tracks, audio extraction and format
conversion are disabled and a banner explains it.

## 6. Deploying to Vercel

The app deploys as a standard Next.js project — **no database plugin, no env vars required**.

### Steps

1. Push the repository to GitHub.
2. In Vercel: **Add New → Project → Import** the repository.
3. Framework preset: **Next.js** (auto-detected). Build command `next build`, install command `npm install` — leave defaults.
4. **Do not add `DATABASE_URL`.** There is no database. No environment variables are required.
5. Click **Deploy**.

### CLI alternative

```bash
npm i -g vercel
vercel login
vercel            # preview
vercel --prod     # production
```

### What works on Vercel — and what does not

| Capability | Vercel | Local / long-running host |
| --- | --- | --- |
| Dashboard, dark/light UI, settings | ✅ | ✅ |
| Platform detection | ✅ | ✅ |
| Metadata, title, thumbnail, duration | ✅ (public oEmbed) | ✅ (+ full format list) |
| Batch submission | ❌ `503` with explanation | ✅ |
| Background downloads, queue, progress | ❌ | ✅ |
| Pause / resume / cancel / retry | ❌ | ✅ |
| FFmpeg merge / audio extraction / conversion | ❌ | ✅ |
| Persistent history across instances | Browser localStorage only | localStorage + `data/` JSON |

Why: Vercel functions are short-lived, cannot spawn `yt-dlp`/`FFmpeg`, and provide no durable filesystem. The app
detects this at runtime (`src/lib/runtime.ts`) and reports it honestly instead of faking progress. To get downloads on
a URL, deploy the same repository to a long-running host (Render, Fly.io, Railway, a VPS, Docker) — no code changes
are needed. `next.config.ts` excludes `ffmpeg-static`, `ffprobe-static`, `vendor/`, `media/` and `data/` from the
serverless bundle so deployments stay small and fast.

### Optional: worker for serverless deployments

Keep Vercel for the UI and run the engine elsewhere:

1. Deploy this repo to a long-running host with `DOWNLOADS_DIR`/`TEMP_DIR` on a volume.
2. Set `CORS_ALLOWED_ORIGIN`-style headers at your edge, or proxy `/api/*` from Vercel to the worker.
3. Optionally move `src/lib/downloads/store.ts` behind Redis if you need several workers sharing one queue.

## 7. Environment configuration

Copy `.env.example` → `.env`. **Everything is optional**; the app starts with defaults and never requires a secret.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DOWNLOADS_DIR` | `<project>/media/downloads` | Finished files (local mode) |
| `TEMP_DIR` | `<project>/media/temp` | Scratch + conversions (local mode) |
| `DATA_DIR` | `<project>/data` | JSON snapshots (local mode) |
| `UMD_DISABLE_LOCAL_FILES` | unset | `1` = fully stateless (no local files at all) |
| `FFMPEG_PATH` / `FFPROBE_PATH` | auto-detected | Explicit binary paths |
| `YTDLP_PATH` | `vendor/yt-dlp.pyz` | yt-dlp zipapp (`none` disables the extractor) |
| `YTDLP_SYSTEM_BIN` | `yt-dlp` | Standalone yt-dlp fallback |
| `PYTHON_BIN` | `python3` (`python` on Windows) | Interpreter for the zipapp |
| `UMD_DISABLE_ENGINE` | unset | `1` = disable background processing (same behaviour as serverless) |
| `MAX_DOWNLOAD_SIZE_MB` | `2048` | Hard cap per file |
| `MAX_CONCURRENT_DOWNLOADS` | `3` | Worker cap |
| `MAX_BATCH_ITEMS` | `25` | URLs per batch request |
| `TASK_MEMORY_LIMIT` | `200` | Task records kept per instance |
| `ANALYZE_RATE_LIMIT` / `DOWNLOAD_RATE_LIMIT` | `20` / `40` | Per-IP requests per window |
| `RATE_WINDOW_MS` | `60000` | Rate-limit window |
| `DOWNLOAD_TIMEOUT_MS` / `CONVERSION_TIMEOUT_MS` | `3600000` / `1800000` | Wall-clock budgets |
| `LOG_LEVEL` / `LOG_TO_FILE` | `info` / `1` | Logging control |

## 8. Verifying and testing

```bash
npm install                        # install dependencies
npm run lint                       # eslint (0 errors)
npm run typecheck                  # tsc --noEmit (0 errors)
npm test                           # 62 automated tests, offline
npm run build                      # production build, no database required
npm run start                      # serve the production build

npm run smoke                      # LIVE engine test (local mode, real downloads)
npx tsx scripts/verify-serverless.ts   # prove the analysis-only serverless behaviour
curl localhost:3000/api/health     # {"ok":true,"mode":"local","downloadsEnabled":true,...}
```

`npm run smoke` analyses a YouTube URL, downloads the best MP4 (yt-dlp + FFmpeg merge), extracts a 128 kbps MP3 and
streams a direct image. Verified output from this workspace:

```
video : completed Rick Astley - Never Gonna Give You Up (Official Video) (4K Remaster).mp4  245,601,456 bytes
audio : completed Rick Astley - Never Gonna Give You Up (Official Video) (audio).mp3        3,409,677 bytes
image : completed Sample photograph.png                                                        9,525 bytes
```

`scripts/verify-serverless.ts` (run with `VERCEL=1 YTDLP_PATH=none UMD_DISABLE_ENGINE=1`) prints the honest serverless
responses: `POST /api/download → 503`, `POST /api/analyze → metadata-only`, `persistence: "memory-only"`.

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `Error: DATABASE_URL is required` | Cannot happen any more — no database exists in this project. If you still see it, you are running stale code: `rm -rf .next node_modules && npm install`. |
| Banner “Serverless mode — analysis only” | Expected on Vercel. Run locally for downloads. |
| Banner “Media extraction engine unavailable” | `vendor/yt-dlp.pyz` missing or Python not found. Re-download it (§5) and check `python3 --version`, or install system `yt-dlp`. |
| Banner “FFmpeg not detected” | Install FFmpeg (§FFmpeg) or set `FFMPEG_PATH`/`FFPROBE_PATH`. |
| “This item is private or requires an account login” | Expected: private/members-only/age-gated media is never accessed. |
| “This platform does not provide a permitted download mechanism” | The platform offers no compliant download for that item; nothing is faked. |
| 429 responses | Per-IP rate limits (`ANALYZE_RATE_LIMIT`, `DOWNLOAD_RATE_LIMIT`). |
| “The file exceeds the configured maximum download size” | Raise `MAX_DOWNLOAD_SIZE_MB`. |
| History disappeared | You are on serverless: task memory is per instance. Your finished downloads are mirrored in the browser's localStorage. |
| Conversion fails | Check `media/temp/app.log` for the FFmpeg detail; try `original` or another output format. |

Technical details are logged to `media/temp/app.log` (single line, secrets redacted) and never returned to clients.

## 10. Security model

* **URL validation** — protocol allowlist (http/https), no credentials, sane hostnames, length caps.
* **SSRF protection** — DNS resolution is checked before every outbound request; loopback/private/link-local/unique-local
  and multicast ranges are rejected; redirects are re-validated hop by hop.
* **Host routing** — platform adapters only run for their registered hosts; unknown hosts go through the direct
  adapter, which additionally verifies the response is actual media.
* **No shell execution** — `yt-dlp` and FFmpeg are spawned with fixed argv arrays; user input never reaches a shell.
* **Safe filenames** — titles sanitised, reserved Windows device names handled, every write through `safeJoin()`.
  Served filenames always come from the task record, never from client input.
* **Limits** — per-file and per-response size caps, request timeouts, conversion timeouts, concurrency caps, per-IP
  rate limits, bounded in-memory task count.
* **Cleanup** — cancelled/failed tasks delete their temp files; a sweep removes scratch older than two hours.
* **Least exposure** — responses contain no paths, no binary locations, no stack traces; failures map to a fixed error
  vocabulary. No API keys are required, none are hardcoded, and no secrets reach the browser.

## 11. Feature checklist

**Complete:** 20 platform adapters + direct HTTP adapter · URL validation/detection · real format discovery ·
video/audio/image downloads · quality & container selection · batch queue · concurrency control ·
pause/resume/cancel/retry · real-time SSE progress · FFmpeg merge/extraction/conversion · metadata inspection · size
estimation · **database-free persistence (memory + JSON + localStorage)** · dark/light responsive UI · security
hardening · error handling with actionable messages · rate limiting · 62 automated tests · Vercel-ready build ·
Windows/Linux/macOS start scripts · documentation.

**Deliberate limitations (not TODOs):** no DRM circumvention, no private/paywalled access, no cookie jar for
logged-in scraping (add an authorised `--cookies` integration yourself if you own the account), in-process
queue/rate-limiter (single instance — use Redis/BullMQ for a fleet), serverless cannot run long downloads, no
Telegram/Spotify/Netflix (no permitted mechanism or DRM).

## 12. Support the developer

Enjoying the application? This project takes time and effort to build and maintain. If you find it useful, consider
supporting its development — every contribution is appreciated.

* Page: <https://pages.razorpay.com/steeve> (opens in a new tab from the footer, Settings and the About page)
* Completely optional: every feature stays free and unrestricted.
* No payment information is collected, stored or processed by this app — everything happens on Razorpay's page.
* No pop-ups, no auto-redirects, no fake success states, no pressure.
#   u n i v e r s a l _ d o w n l o a d e r  
 #   u n i v e r s a l  
 