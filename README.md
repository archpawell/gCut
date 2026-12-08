# gCut — macOS Non-Destructive Video Montage Web App

A lightweight, local-first video montage web application tailored specifically for **macOS** (Apple Silicon & Intel Macs), powered by a **zero-dependency Python 3 standard-library backend** (`server.py`, no `brew install node`, `npm`, or `pip` required), Vanilla JS (Google Material 3 aesthetic), and local **FFmpeg / FFprobe** binaries.

## Prerequisites (macOS)

1. **Python 3** (pre-installed on macOS via Apple Command Line Tools, or `/usr/bin/python3`; zero third-party packages needed).
   *(Optional fallback: `server.js` remains included if launching with Node.js.)*
2. **FFmpeg & FFprobe**:
   ```bash
   brew install ffmpeg
   ```
   - **No Homebrew?** See the step-by-step **[macOS User Manual (`USER_MANUAL.md`)](./USER_MANUAL.md)** for manually downloading and registering static `ffmpeg` and `ffprobe` binaries in `/usr/local/bin` (plus the complete gCut editing & export guide).
   gCut automatically probes `/opt/homebrew/bin` (Apple Silicon), `/usr/local/bin` (Intel Mac & manual installs), and your system `PATH`, plus probes `h264_videotoolbox` / `hevc_videotoolbox` hardware encoding on startup (with automatic fallback to `libx264` / `libx265`).

## Quick Launch

Double-click **`start.command`** in macOS Finder (or run `./start.command` in Terminal):
- Cleanly stops any stale server on `localhost:3456` so updates always take effect.
- Launches the zero-dependency `server.py` backend with macOS built-in `python3` (no `npm install` or external packages required).
- Opens `http://localhost:3456` automatically.

## Isolated Multi-Project Workspace

All projects live under `~/Documents/MontageStudio/projects/<project_id>/`:
- `project.json` — Non-destructive timeline metadata (24 fps, Video Track + Audio 1–3, `inFrame`, `outFrame`, `speed`, `reversed`, `mirrored`, color grading, transitions, `volume`, `fadeInSec`, `fadeOutSec`).
- `sources/` — Media dropped from Finder, extracted `.m4a` audio tracks, and ZIP-imported assets (duplicated projects create zero-copy APFS hardlinks).
- `cache/` — Generated thumbnails and compact 800-sample JSON waveform peaks.
- `exports/` — Final rendered MP4 deliverables (720p / 1080p / 2K `2560×1440` / 4K, H.264 / H.265, 24 fps, 48 kHz stereo AAC), browsable and removable from **History**.
- **Project ZIP Share** — Export/Import portable `.zip` bundles from **Projects Hub** containing `project.json`, `cache/`, and only **in-use** timeline assets (excluding rendered `exports/*.mp4`).
