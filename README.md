# gCut — macOS Non-Destructive Video Montage Web App

A lightweight, local-first video montage web application tailored specifically for **macOS** (Apple Silicon & Intel Macs), powered by a **zero-dependency Python 3 standard-library backend** (`server.py`, no `brew install node`, `npm`, or `pip` required), Vanilla JS (Google Material 3 aesthetic), and local **FFmpeg / FFprobe** binaries.

## Prerequisites (macOS)

1. **Python 3** (pre-installed on macOS via Apple Command Line Tools, or `/usr/bin/python3`; zero third-party packages needed).
   *(Optional fallback: `server.js` remains included if launching with Node.js.)*
2. **FFmpeg & FFprobe**:
   ```bash
   brew install ffmpeg
   ```
   gCut automatically probes `/opt/homebrew/bin` (Apple Silicon), `/usr/local/bin` (Intel Mac), and your system `PATH`, plus probes `h264_videotoolbox` / `hevc_videotoolbox` hardware encoding on startup (with automatic fallback to `libx264` / `libx265`).

## Quick Launch

Double-click **`start.command`** in macOS Finder (or run `./start.command` in Terminal):
- Cleanly stops any stale server on `localhost:3456` so updates always take effect.
- Launches the zero-dependency `server.py` backend with macOS built-in `python3` (no `npm install` or external packages required).
- Opens `http://localhost:3456` automatically.

## Isolated Multi-Project Workspace

All projects live under `~/Documents/MontageStudio/projects/<project_id>/`:
- `project.json` — Non-destructive timeline metadata (24 fps, `inFrame`, `outFrame`, `speed`, `reversed`, `mirrored`, color grading, transitions, `volume`, `fadeInSec`, `fadeOutSec`).
- `sources/` — Media dropped directly from Finder (duplicated projects create zero-copy APFS hardlinks).
- `cache/` — Generated thumbnails and compact 800-sample JSON waveform peaks.
- `exports/` — Final rendered MP4 deliverables (720p / 1080p / 4K, H.264 / H.265, 24 fps, 48 kHz stereo AAC).
