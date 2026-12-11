# gCut — macOS User Manual (Manual FFmpeg Setup Without Homebrew)

**Applies to:** gCut `v1.5.4` (macOS Apple Silicon & Intel Macs)

This guide shows how to install and register **FFmpeg** and **FFprobe** on macOS **without Homebrew (`brew install ffmpeg`)**, launch gCut with macOS's built-in Python 3, and use every core editing feature step by step.

---

## Table of Contents

1. [Overview & Requirements (No Homebrew Needed)](#overview--requirements-no-homebrew-needed)
2. [Part 1 — Manual FFmpeg & FFprobe Setup on macOS](#part-1--manual-ffmpeg--ffprobe-setup-on-macos)
   - [Step 1: Check Your Mac Architecture](#step-1-check-your-mac-architecture)
   - [Step 2: Download Static `ffmpeg` and `ffprobe` Binaries](#step-2-download-static-ffmpeg-and-ffprobe-binaries)
   - [Step 3: Register `ffmpeg` & `ffprobe` in `/usr/local/bin` and Clear Gatekeeper](#step-3-register-ffmpeg--ffprobe-in-usrlocalbin-and-clear-gatekeeper)
   - [Step 4: Verify Installation & Hardware Encoder Support](#step-4-verify-installation--hardware-encoder-support)
   - [Step 5: Prepare & Launch gCut](#step-5-prepare--launch-gcut)
3. [Part 2 — Step-by-Step Guide to Using gCut](#part-2--step-by-step-guide-to-using-gcut)
   - [1. Projects Hub & Multi-Project Workspace](#1-projects-hub--multi-project-workspace)
   - [2. Importing & Organizing Sources](#2-importing--organizing-sources)
   - [3. 5-Track 24 fps Timeline (`VID`, `A0`, `A1`, `A2`, `A3`)](#3-5-track-24-fps-timeline-vid-a0-a1-a2-a3)
   - [4. Clip Inspector, Color Grading & Junction Transitions](#4-clip-inspector-color-grading--junction-transitions)
   - [5. Preview Monitor, Stereo VU Meter & Full Screen](#5-preview-monitor-stereo-vu-meter--full-screen)
   - [6. Exporting MP4 & Export History](#6-exporting-mp4--export-history)
   - [7. 48 fps Smooth Interpolation (FFmpeg Native & Optional RIFE AI GPU)](#7-48-fps-smooth-interpolation-ffmpeg-native--optional-rife-ai-gpu)
   - [8. Mastering Tools Setup & Zero-Console Registration (Apple Silicon & Intel)](#8-mastering-tools-setup--zero-console-registration-apple-silicon--intel)
   - [9. Local Song Mastering Studio (5-Stage Pipeline)](#9-local-song-mastering-studio-5-stage-pipeline)
   - [10. Companion Tools, Theme & Updates](#10-companion-tools-theme--updates)
   - [11. Keyboard Shortcuts Reference](#11-keyboard-shortcuts-reference)
   - [12. Troubleshooting & Updating FFmpeg Manually](#12-troubleshooting--updating-ffmpeg-manually)

---

## Overview & Requirements (No Homebrew Needed)

gCut is powered by a **zero-dependency Python 3 standard-library backend** (`server.py`). You do **not** need Homebrew, Node.js, `npm`, or `pip` packages.

Only two prerequisites are required on your Mac:

1. **Python 3** — Pre-installed on macOS or provided by Apple Command Line Tools (`/usr/bin/python3`). If macOS prompts to install developer command-line tools on first run, click **Install** (or run `xcode-select --install`).
2. **Two standalone static binaries: `ffmpeg` and `ffprobe`** — Used for inspecting media, generating thumbnails and audio waveforms, extracting `.m4a` audio tracks, converting 4K PNGs, and exporting final MP4 videos. (`ffplay` is **not** required by gCut.)

---

## Part 1 — Manual FFmpeg & FFprobe Setup on macOS

### Step 1: Check Your Mac Architecture

Open **Terminal** (`Cmd + Space`, type `Terminal`, press `Return`) and run:

```bash
uname -m
```

- If it prints **`arm64`**: you have an **Apple Silicon Mac** (M1, M2, M3, M4, etc.). Download **Apple Silicon / arm64** builds.
- If it prints **`x86_64`**: you have an **Intel Mac**. Download **Intel / x86_64 / amd64** builds.

---

### Step 2: Download Static `ffmpeg` and `ffprobe` Binaries

The official FFmpeg website (`https://ffmpeg.org/download.html`) distributes source code and points macOS users to trusted third-party static build maintainers. Download **both** `ffmpeg` and `ffprobe` for your Mac architecture:

1. **Apple Silicon (`arm64`) and Intel (`x86_64` / `amd64`) — Recommended**:
   - Open **[https://ffmpeg.martin-riedl.de](https://ffmpeg.martin-riedl.de)** in your browser.
   - Under **macOS (Apple Silicon / arm64)** or **macOS (Intel / amd64)**, download the latest **Release** ZIP for **both**:
     - **`ffmpeg`**
     - **`ffprobe`**
   - Direct redirect URLs for automated scripts:
     - Apple Silicon (`arm64`): `https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip` and `.../ffprobe.zip`
     - Intel (`x86_64` / `amd64`): `https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip` and `.../ffprobe.zip`
   - *(Note: Intel `x86_64` builds can run on Apple Silicon under Rosetta 2, but native `arm64` builds are recommended on Apple Silicon for full native speed and VideoToolbox hardware encoding.)*
2. Open your **`~/Downloads`** folder in Finder and **double-click** each downloaded archive so the unpacked **`ffmpeg`** and **`ffprobe`** executable files sit directly in `~/Downloads` (e.g., `~/Downloads/ffmpeg` and `~/Downloads/ffprobe`).
   - *If an archive extracts into a subfolder, move the `ffmpeg` and `ffprobe` binary files directly into `~/Downloads` (or adjust the paths in Step 3 below).*

---

### Step 3: Register `ffmpeg` & `ffprobe` in `/usr/local/bin` and Clear Gatekeeper

#### Why `/usr/local/bin`?

When you launch gCut by double-clicking **`start.command`** in Finder, macOS runs the launcher in a clean Finder environment that does **not** load custom aliases or `PATH` edits from `~/.zshrc` unless placed in standard system paths. `start.command`, `server.py`, and `server.js` explicitly look for `ffmpeg` and `ffprobe` in:

1. `/opt/homebrew/bin/`
2. **`/usr/local/bin/`**
3. Your system `PATH`

Registering both binaries in **`/usr/local/bin`** works automatically on **both Apple Silicon and Intel Macs** with zero shell profile edits.

#### Move, make executable, and remove quarantine

In **Terminal**, run these commands one line at a time (macOS will ask for your Mac login password once for `sudo`):

```bash
sudo mkdir -p /usr/local/bin
sudo mv ~/Downloads/ffmpeg /usr/local/bin/ffmpeg
sudo mv ~/Downloads/ffprobe /usr/local/bin/ffprobe
sudo chmod 755 /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
sudo xattr -dr com.apple.quarantine /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
```

> **Important:** Clearing `com.apple.quarantine` with `xattr -dr` is critical. Because static builds downloaded in a browser are not notarized through the Mac App Store, macOS Gatekeeper blocks them until the quarantine attribute is cleared.

#### Optional Gatekeeper / Apple Silicon Fallback

- If macOS still shows a popup saying *"ffmpeg cannot be opened because the developer cannot be verified"*:
  1. Click **Cancel** (do not move to Trash).
  2. Open **System Settings → Privacy & Security**, scroll down to the **Security** section, and click **Allow Anyway** next to `ffmpeg` (and repeat for `ffprobe` if shown).
- If Terminal prints `zsh: killed` immediately when running `ffmpeg` or `ffprobe` (rare Apple Silicon ad-hoc signature enforcement):
  ```bash
  sudo codesign -s - --force /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
  ```

---

### Step 4: Verify Installation & Hardware Encoder Support

Run these verification checks in **Terminal**:

```bash
which ffmpeg ffprobe
ffmpeg -version | head -n 3
ffprobe -version | head -n 2
ffmpeg -hide_banner -encoders | grep -E "h264_videotoolbox|hevc_videotoolbox|libx264|libx265"
```

Expected results:
- `which ffmpeg ffprobe` prints:
  ```text
  /usr/local/bin/ffmpeg
  /usr/local/bin/ffprobe
  ```
- `ffmpeg -version` and `ffprobe -version` print their version headers cleanly without any Gatekeeper dialog.
- The encoders check lists `h264_videotoolbox` / `hevc_videotoolbox` (Apple VideoToolbox hardware acceleration) and/or `libx264` / `libx265` (software fallback).

---

### Step 5: Prepare & Launch gCut

1. If you downloaded gCut as a ZIP archive from GitHub or Google Drive, extract it to a permanent folder (for example `~/Applications/gCut` or `~/Documents/gCut`), then open **Terminal** inside that folder and run once:
   ```bash
   cd /path/to/gCut
   xattr -dr com.apple.quarantine .
   chmod +x start.command server.py
   ```
2. Launch gCut by **double-clicking `start.command` in Finder** (or running `./start.command` in Terminal).
   - `start.command` cleanly stops any stale gCut server on port `3456`, starts `python3 server.py`, and automatically opens **`http://localhost:3456`** in your default browser.
3. Confirm FFmpeg detection in gCut:
   - The Projects Hub modal opens with **no red warning banner** at the top saying *"FFmpeg / FFprobe not found"*.
   - Optional check: visit `http://localhost:3456/api/system/status` in your browser and verify `"ffmpegFound": true` and `"ffprobeFound": true`.
4. To **stop** gCut when you are done editing, return to the Terminal window opened by `start.command` and press `Ctrl + C` (or close the Terminal window).

---

## Part 2 — Step-by-Step Guide to Using gCut

### 1. Projects Hub & Multi-Project Workspace

- **Storage location:** All projects live in isolated folders under `~/Documents/MontageStudio/projects/<project_id>/` (`project.json`, `sources/`, `cache/`, `exports/`).
- **Create or Switch:** On startup (or anytime via the **Projects** button in the top toolbar), enter a name and click **Create Project**, or click a project's name in the list to open it.
- **Duplicate (Clone):** Click **Duplicate** on any project row to create an instant copy using zero-copy APFS hardlinks (taking zero extra disk space for media files).
- **Merge Projects (`+ Project`):**
  1. On your destination project row, click the **3-circle target icon** to mark it as a merge target. *(Marked target projects cannot themselves be added into another project until unmarked.)*
  2. On any other project row, click **`+ Project`** and choose the marked target project.
  3. gCut appends all in-use assets and shifted timeline clips (including `VID`, `A0`, `A1`–`A3`, and transitions) to the end of the target project without modifying the source project, opens the target project, and switches the source project's toggle icon to **Merged**.
- **Export / Import Project (`.zip`):**
  - Click **Export** on a project row to bundle `project.json`, `cache/`, and **only in-use** timeline assets (excluding rendered `exports/*.mp4`).
  - Click **Import Project (.zip)** in Projects Hub to unpack a shared project archive into a new isolated project.
- **Auto-Save:** Edits save automatically 2 seconds after any change (`Saved` badge in the top toolbar).

---

### 2. Importing & Organizing Sources

- **Import Methods:**
  - **Drag & drop from Finder** onto the **Drop from macOS Finder** zone (up to **10 clips** per batch: `.mp4`, `.mov`, `.mkv`, `.wav`, `.mp3`, `.m4a`) — copies files into the project's `sources/` folder.
  - Click **`+ Add from Disk`** to browse macOS folders (`Downloads`, `Desktop`, `Documents`, `Movies`, `Home`) sorted by **Change Date (Newest First)** or **Alphabetical**, and click **Link Selected** to link files in place without copying.
- **Recently-Added-First & Filtering:**
  - Newly added, extracted, and merged assets automatically appear at the top of **Sources**.
  - Filter sources by typing in **`Filter sources by filename...`** alongside the **`All | Used | Unused`** and **`ALL | VID | AUD`** filter buttons.
- **Source Preview:** Click any video card in **Sources** to play it directly in the Preview Monitor using the **`SOURCE`** scrubber bar below the stage; click **Timeline** (or click anywhere on the timeline) to return to timeline preview.
- **Verify & Relocate / Delete:**
  - Click the **Verify** icon (`fact_check`) to check linked files on disk; any missing source shows a **Missing** badge and a **Relocate...** button.
  - Unused sources display an **`X`** button to permanently remove them from the project.

---

### 3. 5-Track 24 fps Timeline (`VID`, `A0`, `A1`, `A2`, `A3`)

gCut uses a **24 fps** non-destructive timeline with 5 tracks:

- **`VID` (Video Track — Sequential Magnetic Ripple):**
  - Drag video sources onto `VID`. Dropping over an existing `VID` clip opens a prompt to **Replace Existing Video**, **Insert Before**, or **Insert After**.
  - Drag clips horizontally on `VID` to reorder them; downstream clips ripple automatically.
  - Clips display a frame strip with the first frame on the left and last frame on the right.
- **`A0` (Auto-Linked Video Audio):**
  - Sits directly beneath `VID` with no vertical gap. Whenever a video clip with audio is added, inserted, or replaced on `VID`, gCut automatically extracts (or reuses `<stem>.m4a`) and links its audio on `A0`, silencing the duplicate embedded audio in `VID`.
  - Trimming, splitting (`S`), reordering, **Speed**, **Reverse**, and **Mirror** (`L↔R` channel swap) on a `VID` clip automatically sync to its linked `A0` clip.
  - Click the **`A0`** track header button for **`Mute / Unmute A0 Track`** or **`Re-create & Re-add All Video Audio`**.
  - **Right-click** any `VID` clip for **`Add & Link A0 Audio`** (or **`Re-link A0 Audio`**) and **`Mute / Unmute Linked A0 Audio`**.
  - Direct dropping onto `A0` and direct deletion of `A0` clips are locked. When you delete a `VID` clip that has linked `A0` audio, gCut prompts you to **Delete Video & Audio** or **Delete Video Only** (which moves the kept `A0` audio onto the first non-overlapping `A1`–`A3` line, or warns and blocks keeping if all three lines are occupied in that time range).
- **`A1`, `A2`, `A3` (Manual Audio Tracks):**
  - Drag audio files (or video files — gCut will offer to extract `<stem>.m4a` in the background or reuse an existing one) to any frame position on `A1`–`A3`.
  - Click the **`A1`**, **`A2`**, or **`A3`** track header buttons to mute/unmute an entire track (honored during live playback and MP4 export).
- **Trimming, Splitting, MagSnap & Zoom:**
  - Drag the left or right edge of a clip (`VID`, `A1`–`A3`) for 1-frame trimming, or position the playhead and use **`Trim Left ([)`**, **`Split (S)`**, or **`Trim Right (])`**.
  - Toggle **MagSnap** in the top toolbar for ~8px magnetic snapping against clip edges and the playhead.
  - Use the timeline **Zoom** slider, **`Fit`** button, or **`Cmd + Scroll Wheel`** for playhead-centered zooming.

---

### 4. Clip Inspector, Color Grading & Junction Transitions

- **Selected Clip Inspector (above the timeline):**
  - When a `VID` clip is selected: adjust **Speed** (`0.25x`–`4.0x` preset or fine `0.05` step), **Reverse**, and **Mirror** (horizontal flip + stereo `L↔R` swap on linked `A0`).
  - When an audio clip (`A0`, `A1`–`A3`, or a `VID` clip without linked `A0`) is selected: toggle per-clip **Mute**, adjust **Volume** (`0%`–`200%`), and set **Fade In** / **Fade Out** durations (`0.1s` steps).
- **Color Grading Panel (right of Preview Monitor):**
  - Targets the selected `VID` clip (or the `VID` clip under the playhead) with 7 per-clip sliders: **Exposure**, **Saturation**, **Contrast**, **Hue**, **Red**, **Green**, and **Blue**.
  - **Double-click** any slider to reset that single channel to `0`, or click **Reset** to reset all 7 sliders on the clip.
- **Junction Transitions:**
  - Click the circular button at the boundary between two adjacent `VID` clips to apply:
    - **None** (hard cut)
    - **Transform (1f 50/50 Mix)** — blends the last & first frame (`-1f` total duration; requires ≥ 3 frames on each clip)
    - **Fade Black (`#000000`)** or **Fade White (`#FFFFFF`)** — symmetrical ramp + 1 solid frame (`+1f` total duration; requires ≥ 7 frames on each clip, with adjustable **Ramp** frames).

---

### 5. Preview Monitor, Stereo VU Meter & Full Screen

- **Dual-Player Preview:** Plays `VID` cuts and transitions seamlessly across `videoPlayerA`/`videoPlayerB`, with a black stage when only audio tracks play.
- **Stereo VU Meter:** Live L/R peak meter beside the preview stage tracks mixed audio output.
- **16:9 Full Screen:** Click the **Fullscreen** icon on the right side of the transport bar to view 16:9 full screen with an auto-hiding floating HUD (**Play/Pause** and **Exit Full Screen**). Press `Space` to play/pause or `Esc` to exit.

---

### 6. Exporting MP4 & Export History

- **One-Click `Export MP4`:** Renders immediately with **1920×1080 (1080p) • H.264 • High preset • 192 kbps AAC** at the active project's target frame rate (**24 fps** or **48 fps**, using VideoToolbox hardware acceleration when available with software fallback).
- **`Custom` Export:** Configure:
  - **Resolution:** `1280×720` (720p), `1920×1080` (1080p), `2560×1440` (2K QHD), or `3840×2160` (4K UHD)
  - **Output Frame Rate & Engine:** `24 fps (Standard)` or `48 fps (Interpolated Smooth)` with either **FFmpeg Native (`minterpolate`)** or **RIFE AI GPU (`rife-ncnn-vulkan`)**
  - **Video Codec:** `H.264` or `H.265 / HEVC` (`hvc1`)
  - **Encoder Acceleration:** `Hardware Accelerated (VideoToolbox)` or `Software (libx264 / libx265)`
  - **Rate Control Mode:** `Quality Mode (CRF 14–32)`, `Target Bitrate Mode (2–80 Mbps)`, or `Quick Preset (Super / High / Medium / Low)`
  - **Audio Quality:** `128k`, `192k`, `256k`, or `320k` AAC stereo (`48 kHz`)
- **`History`:** Click **History** in the top-right toolbar to list, download, or permanently delete rendered `.mp4` files from the active project's `exports/` folder.

---

### 7. 48 fps Smooth Interpolation (FFmpeg Native & Optional RIFE AI GPU)

gCut keeps your timeline editing grid cleanly at **24 fps** (so trims, splits, A0 audio sync, and transitions stay frame-accurate) while letting you preview and export ultra-smooth **48 fps** motion:

- **Two Selectable Engines:**
  - **FFmpeg Native (`ffmpeg`):** Works immediately out of the box on every Mac using FFmpeg's AOBMC motion-compensated interpolation (`minterpolate`) with scene-change detection (`scd=fdiff`).
  - **RIFE AI GPU (`rife` via `rife-ncnn-vulkan`):** Uses Vulkan/Metal GPU acceleration on Apple Silicon (e.g. M1–M4 Pro) with `rife-ncnn-vulkan`, chunked into memory-safe segments with `scdet` scene-cut protection so animation cuts never morph or ghost.
- **How to Use 48 fps in gCut:**
  1. **New Project:** In **Projects Hub**, choose `48 fps (Auto-Interpolate on Add)` and select **FFmpeg Native** or **RIFE AI (GPU)** when creating a project.
  2. **Existing Project & Batch Convert:** Click the frame-rate pill (`24 fps` or `48 fps`) next to the project name in the top toolbar to open **Project Frame Rate & Interpolation** settings, change the FPS/engine, or click **Convert In-Use Videos to 48 fps** to batch-interpolate all video clips currently on `VID` (native `≥ 47.5 fps` clips are reused as-is).
  3. **Auto-Interpolate on Add:** Whenever a project is set to `48 fps`, adding, inserting, or replacing a `VID` clip automatically queues background interpolation and switches live preview to the cached 48 fps stream once ready.
  4. **Export Settings:** Both **Export MP4** and **Custom** export reuse matching cached `<sourceId>_48fps_<engine>.mp4` streams when available and interpolate uncached `VID` clips per clip cleanly (never across cuts).

#### Optional: Manual RIFE (`rife-ncnn-vulkan`) Installation on macOS (No Homebrew)

FFmpeg Native requires nothing extra. To unlock **RIFE AI (GPU)** on Apple Silicon Macs without Homebrew:

1. Download the **macOS universal** release archive from the official [`nihui/rife-ncnn-vulkan` Releases](https://github.com/nihui/rife-ncnn-vulkan/releases) page (e.g., `rife-ncnn-vulkan-YYYYMMDD-macos.zip`).
2. Unzip the download in `~/Downloads`. Inside the unpacked folder, you will find:
   - the `rife-ncnn-vulkan` executable binary
   - model folders such as `rife-v4.6` (recommended), `rife-v4`, or `rife-anime` (containing `.bin` and `.param` files).
3. Copy the binary and your chosen model folder (e.g., `rife-v4.6`) into **either**:
   - Inside gCut's own folder: `gCut/bin/rife-ncnn-vulkan` and `gCut/bin/rife-v4.6/` (simplest, portable), **or**
   - System-wide: `/usr/local/bin/rife-ncnn-vulkan` and `/usr/local/share/rife-ncnn-vulkan/rife-v4.6/`.
4. In **Terminal**, make `rife-ncnn-vulkan` executable and clear Apple Gatekeeper quarantine (adjust path if you used `/usr/local/bin`):

```bash
# Example if placed inside gCut/bin/ (run from your gCut folder):
chmod 755 bin/rife-ncnn-vulkan
xattr -dr com.apple.quarantine bin/rife-ncnn-vulkan bin/rife-v4.6
./bin/rife-ncnn-vulkan -h
```

5. Restart gCut (`./start.command`). gCut automatically detects `rife-ncnn-vulkan` + `rife-v4.6` at startup and enables **RIFE AI (GPU)** in Project Settings and Export Settings.

---

### 8. Mastering Tools Setup & Zero-Console Registration (Apple Silicon & Intel)

Starting in **v1.5.0**, you can register manually downloaded open-source binaries directly from the browser UI (no Terminal required unless Gatekeeper/permissions block automation):

1. Click **`Tools`** in the top-right toolbar (or **Open Tools Setup** on the missing-binary banner).
2. **Automatic Hardware Detection:** gCut detects your CPU architecture (`arm64` Apple Silicon vs `x86_64` Intel Mac), core count, and RAM, showing tailored build hints in each slot:
   - **`FFmpeg` & `FFprobe` (Required):** Static `arm64` or `Intel (amd64)` builds from `https://ffmpeg.martin-riedl.de` (automated script uses `/redirect/latest/macos/{arm64,amd64}/release/{ffmpeg,ffprobe}.zip`). If an archive includes both, gCut auto-registers both slots together.
   - **`Demucs / Stem Separator` (Optional):** `demucs-mlx` / `arm64` Demucs CLI or `arm64` UVR on Apple Silicon (`MPS/MLX`); `x86_64` Demucs CLI or Intel UVR `.app` on Intel Macs (macOS lacks ROCm/CUDA for AMD GPUs, so Intel runs multi-threaded AVX2 CPU with `--jobs` & `--segment 7`).
   - **`Matchering` CLI, `VST3`, & `AU (.component)` Folders (Optional):** Reference-matching CLI script/binary and native plugin bundles.
3. **Drag-and-Drop or Browse Disk:** Drop a `.zip`, `.7z`, `.tar.*`, `.dmg`, `.app`, `.vst3`, `.component`, or raw binary onto any slot. gCut extracts/installs it into `./local_tools/`, verifies the Mach-O architecture (rejecting `arm64`-only binaries on Intel Macs and warning if an `x86_64` binary will run under Rosetta 2 on Apple Silicon), strips Gatekeeper quarantine (`xattr -cr`), sets `chmod +x`, and records the version in `local_tools/registry.json`.
4. **Dynamic Terminal Command Fallback:** If `.7z` extraction or Gatekeeper permissions fail, pick your downloaded filename in the **Manual Terminal Command Generator** box to copy an exact shell command and click **Re-verify Tool** once run.
5. **Auto-Download Bash Script Generator:** Inside Mastering Tools Setup, choose **No-Homebrew Static curl + Python 3.11 venv (Recommended for Intel)** (auto-selected on Intel Macs) or **Homebrew + Python 3.11 venv (Apple Silicon)**, check any combination of tools (`FFmpeg + FFprobe`, `Demucs Stems`, `Matchering CLI`, `RIFE AI 48 fps`, `VST3 / AU Folders`), and copy the generated script or download `install_gcut_tools.command`. The installer reuses existing system FFmpeg/FFprobe (falling back to fast static binaries on Intel to avoid Homebrew source compiles), automatically provisions an isolated Python 3.11 virtual environment via Astral `uv` even if your Mac runs Python 3.13+/3.15, and installs tested prebuilt wheels (`torch==2.0.1` + `demucs==4.0.1` on Intel `x86_64`; `torch==2.5.1` + `demucs==4.1.0` on Apple Silicon `arm64`, with `numpy==1.26.4`, `llvmlite==0.45.1`, and `numba==0.62.1` for Matchering). Run as your normal macOS user (`bash ~/Downloads/install_gcut_tools.command`, never with `sudo`), then click **Re-verify All Tools**.

---

### 9. Local Song Mastering Studio (5-Stage Pipeline)

Click **`Master Audio`** in the toolbar, the equalizer icon on any Sources audio/video card, or **Master** in the Audio Clip Inspector to master standalone `.m4a`, `.mp3`, or `.wav` songs or video audio tracks:

1. **Stage 1 — 32-Bit Float Pre-Processing:** Decodes audio at `48 kHz` 32-bit float (`pcm_f32le`) for full DSP headroom and measures baseline Integrated LUFS, True Peak (`dBTP`), and LRA.
2. **Stage 2 — Optional 4-Stem Re-Balancing & Matchering:** When CLI `demucs` is registered, separates `vocals`, `drums`, `bass`, and `other` with hardware-aware flags (`-d mps` on Apple Silicon with CPU fallback; `-d cpu --jobs N --segment 7` on Intel Macs) and sums stems back with per-stem dB trims before optional Matchering.
3. **Stage 3 — 32-Bit Float Mastering DSP Chain:** Choose **Streaming Modern (`-14 LUFS`)**, **Broadcast / Cinema (`-16 LUFS`)**, **Dynamic Acoustic (`-18 LUFS`)**, or **Custom** controls for High-Pass, Low-Mid (`250 Hz`), Presence (`3 kHz`), Air (`10 kHz`), Stereo Width + Mono Sub-Bass (`<120 Hz`), Glue Compressor, Tape Warmth, and True-Peak Brickwall Limiter (`level=0`).
4. **Stage 4 — Two-Pass EBU R128 Normalization:** Runs Pass-1 measurement and Pass-2 linear `loudnorm`, displaying verified Before vs. After metrics in the Studio.
5. **Stage 5 — Sample-Accurate A/B Bypass & Montage Apply:** Compare **A: Original** vs **B: Mastered** smoothly (15 ms crossfade with optional loudness **Level-Match**), download in **M4A (AAC 256k)**, **MP3 (320k)**, or **WAV (24-bit 48k)**, add to Sources, apply directly onto Timeline (`A0`/`A1–A3`), or **Mux Mastered MP4** (lossless `-c:v copy` by default or VideoToolbox hardware re-encode).

---

### 10. Companion Tools, Theme & Updates

- **`PNG 1080p`:** Batch-convert up to **50** 4K PNGs into exact `1920×1080` PNGs (via Finder drop saving `<name>_1080p.png` to `~/Downloads`, or **Browse Mac Disk** saving alongside each source file).
- **`gCrop`:** Opens the embedded **gCrop — 4K Aspect Ratio Studio** inside gCut (or in a new tab).
- **Day / Night Theme:** Click the sun/moon icon in the top-right toolbar to toggle Light/Dark mode (syncs with `gCrop`).
- **Version Pill & `Update`:** Click the version badge (e.g., `v1.3.0`) next to **gCut** to read the changelog. gCut checks GitHub on startup and every 24 hours; if a newer version is available, the **`Update`** button blinks yellow — click it to pull the latest release and restart automatically.

---

### 11. Keyboard Shortcuts Reference

| Shortcut | Action |
|---|---|
| `Space` | Play / Pause (timeline, source preview, or full screen) |
| `Left Arrow` / `Right Arrow` | Step `-1` / `+1` frame |
| `S` | Split selected clip (or clip under playhead) at playhead |
| `[` | Trim Left at playhead |
| `]` | Trim Right at playhead |
| `Delete` / `Backspace` | Delete selected clip (`VID` with linked audio prompts Keep vs. Delete) |
| `Cmd + Z` | Undo (up to 80 steps per project) |
| `Cmd + Shift + Z` | Redo |
| `Cmd + Scroll Wheel` | Playhead-centered timeline zoom |
| `Esc` | Exit full screen, close open modal/popover/menu, or clear Sources search |

---

### 12. Troubleshooting & Updating FFmpeg Manually

- **Red banner: `"FFmpeg / FFprobe not found"`**
  - Run `ls -l /usr/local/bin/ffmpeg /usr/local/bin/ffprobe` in Terminal.
  - Ensure **both** files exist (not folders), are named exactly `ffmpeg` and `ffprobe`, and have `-rwxr-xr-x` permissions (`sudo chmod 755 /usr/local/bin/ffmpeg /usr/local/bin/ffprobe`).
  - Restart gCut via `./start.command` so the server re-probes on startup.
- **Popup: `"ffmpeg cannot be opened because the developer cannot be verified"` or `zsh: killed`**
  - Clear Gatekeeper quarantine:
    ```bash
    sudo xattr -dr com.apple.quarantine /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
    ```
  - Or open **System Settings → Privacy & Security → Allow Anyway**.
  - If `zsh: killed` persists on Apple Silicon, re-sign ad-hoc:
    ```bash
    sudo codesign -s - --force /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
    ```
- **Error: `Bad CPU type in executable`**
  - You downloaded an Intel (`x86_64`) build on an Apple Silicon Mac without Rosetta 2, or an `arm64` build on an Intel Mac. Check `uname -m` and download the matching architecture build.
- **Error: `python3` missing / Command Line Tools prompt**
  - Run `xcode-select --install` in Terminal (Apple's built-in developer tools — no Homebrew needed) and relaunch `start.command`.
- **How to update FFmpeg manually later**
  - Download newer static `ffmpeg` and `ffprobe` builds, then repeat Step 3 (`sudo mv` over `/usr/local/bin/ffmpeg` and `/usr/local/bin/ffprobe`, `chmod 755`, and `xattr -dr com.apple.quarantine`) and restart gCut.
