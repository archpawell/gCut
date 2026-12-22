# gCut v1.8.2 — Complete macOS User Tutorial

> **Illustrated Guide:** Covers every feature in **gCut `v1.8.2`** (macOS Apple Silicon & Intel) with **18 live annotated Light-mode screenshots**. All numbered badges (`1`, `2`, `3`…) in each legend match the exact callouts drawn directly on the screenshot.

**Available Formats:** [PDF](./gCut_Tutorial.pdf) · [Self-Contained HTML](./gCut_Tutorial.html) · [Markdown](./gCut_Tutorial.md)

## Table of Contents

1. [Quick Start & macOS Installation (No Homebrew Needed)](#01--quick-start-macos-installation-no-homebrew-needed)
2. [Studio Workspace Overview & Top Toolbar](#02--studio-workspace-overview-top-toolbar)
3. [Projects Hub, APFS Cloning, Merging & Full Export](#03--projects-hub-apfs-cloning-merging-full-export)
4. [Sources Media Bin, Filters & Source Preview](#04--sources-media-bin-filters-source-preview)
5. [Preview Monitor, Color Grading, Transport & Expanded Preview](#05--preview-monitor-color-grading-transport-expanded-preview)
6. [7-Track Timeline, Lock Groups & Audio Beat Detection](#06--7-track-timeline-lock-groups-audio-beat-detection)
7. [Transitions (23+), AI Morph Bridge & Outer-Edge Fades](#07--transitions-23-ai-morph-bridge-outer-edge-fades)
8. [Video Filters & FX Track (15 Local Filters)](#08--video-filters-fx-track-15-local-filters)
9. [Text & Titles Over Video Studio](#09--text-titles-over-video-studio)
10. [48 fps Smooth Interpolation Workflow](#10--48-fps-smooth-interpolation-workflow)
11. [Exporting MP4, Chunked Caching & Export History](#11--exporting-mp4-chunked-caching-export-history)
12. [Local Song & Clip Audio Mastering Studio](#12--local-song-clip-audio-mastering-studio)
13. [Mastering Tools Setup & Companion Utilities](#13--mastering-tools-setup-companion-utilities)
14. [Keyboard Shortcuts & macOS Troubleshooting](#14--keyboard-shortcuts-macos-troubleshooting)

---

## 01 — Quick Start & macOS Installation (No Homebrew Needed)

gCut runs locally on Apple Silicon (arm64) and Intel (x86_64) Macs using a zero-dependency Python 3 standard-library backend (server.py) and standalone FFmpeg / FFprobe binaries. You do not need Homebrew, Node.js, npm, or pip.

### Prerequisites & Manual FFmpeg Setup

1. Check your Mac architecture in Terminal (`Cmd + Space`, type `Terminal`): run `uname -m`. **`arm64`** = Apple Silicon (M1–M4); **`x86_64`** = Intel Mac.
2. Download static **Release** builds of **both** `ffmpeg` and `ffprobe` for your architecture from `https://ffmpeg.martin-riedl.de` and unzip them into `~/Downloads/`.
3. Move both binaries into `/usr/local/bin` (so double-clicking `start.command` in Finder always detects them), mark them executable, and clear Apple Gatekeeper quarantine:

```bash
sudo mkdir -p /usr/local/bin
sudo mv ~/Downloads/ffmpeg /usr/local/bin/ffmpeg
sudo mv ~/Downloads/ffprobe /usr/local/bin/ffprobe
sudo chmod 755 /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
sudo xattr -dr com.apple.quarantine /usr/local/bin/ffmpeg /usr/local/bin/ffprobe
ffmpeg -version | head -n 2
```

> [!TIP]
> **Prefer zero Terminal setup?** — Skip manual Terminal commands by launching `start.command` first and opening **Tools** (Part 13) to drag-and-drop downloaded archives directly into gCut’s **Mastering Tools Setup** window, or generate an automated install script.

### Optional: RIFE AI GPU (48 fps Frame Interpolation)

FFmpeg Native interpolation works out of the box. To unlock GPU-accelerated **RIFE AI** (`rife-ncnn-vulkan`) on Apple Silicon Macs without Homebrew:

1. Download the latest **macOS universal** ZIP from `https://github.com/nihui/rife-ncnn-vulkan/releases` and unzip it.
2. Copy the `rife-ncnn-vulkan` binary and the `rife-v4.6/` model folder into `gCut/bin/` (portable) or `/usr/local/bin/` + `/usr/local/share/rife-ncnn-vulkan/rife-v4.6/`.
3. Run `chmod 755 bin/rife-ncnn-vulkan && xattr -dr com.apple.quarantine bin/rife-ncnn-vulkan bin/rife-v4.6`, then restart gCut.

### Launching & Stopping gCut

1. Extract gCut to a permanent folder (for example `~/Applications/gCut`). On first run only, clear quarantine: `xattr -dr com.apple.quarantine . && chmod +x start.command server.py`.
2. Double-click **`start.command`** in Finder (or run `./start.command` in Terminal). Your default browser opens automatically to **`http://localhost:3456`**.
3. To stop gCut when finished editing, switch to the Terminal window and press `Ctrl + C`.

---

## 02 — Studio Workspace Overview & Top Toolbar

gCut presents a clean single-window studio optimized for rapid non-destructive editing on a 24 fps master grid, with optional 48 fps preview and export.

![Figure 1 — Complete gCut v1.8.2 Light-Mode Workspace (Alpine_Sunrise_2026 demo project).](./tutorial_images/01_studio_overview.png)
*Figure 1 — Complete gCut v1.8.2 Light-Mode Workspace (`Alpine_Sunrise_2026` demo project).*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Top Application Toolbar** | Branding, changelog badge, active project controls, MagSnap, Master Audio, Tools, PNG, gCrop, Update, Theme toggle, and Export buttons. |
| **(2)** | **Sources Media Bin** | Project media library with filename search, persisted All/Used/Unused & ALL/VID/AUD filters, Finder dropzone, and per-clip source preview. |
| **(3)** | **Preview Monitor** | Dual-player gap-free 16:9 canvas rendering live video, color grades, FX overlays, transitions, and draggable Text & Titles. |
| **(4)** | **Right Inspector (Color / Text)** | Shows the 7-slider **Color Grading** panel for video clips, or expands into the full-space **Text Inspector** (hiding the VU meter) when editing a title clip. |
| **(5)** | **Stereo L/R VU Meter** | Live peak meter monitoring combined stereo audio output across `A0` and `A1`–`A3`. Automatically hidden when the Text Inspector is open. |
| **(6)** | **Transport Bar** | Timecode & frame counter, relocated **Undo / Redo**, `-1f` / Play / `+1f`, `Trim Left [`, `Split S`, `Trim Right ]`, and Full Screen trigger. |
| **(7)** | **7-Track Timeline** | Single-row timeline toolbar above `TXT`, `FX`, `VID` (magnetic ripple), flush `A0`, and compact 75%-height `A1`–`A3` audio lanes. |

### Top Toolbar & 48 fps Conversion Queue Pop-Up

In `v1.8.1` and `v1.8.2`, the toolbar is streamlined for compact single-line reading: compact **RIFE / FFmpeg** FPS badges, clickable **`48 fp XX%`** conversion queue pop-up, icon-only **Save** & **MagSnap** controls, and concise **PNG** / **Export** labels.

![Figure 2 — Every button in the Top Toolbar plus the clickable 48 fps Conversion Queue pop-up.](./tutorial_images/02_top_toolbar.png)
*Figure 2 — Every button in the Top Toolbar plus the clickable 48 fps Conversion Queue pop-up.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Version Pill (`v1.8.2`)** | Opens the complete version history & changelog modal (also shows update notice when a newer GitHub release is available). |
| **(2)** | **Active Project Name** | Displays the currently open isolated project workspace stored inside `~/Documents/MontageStudio/projects/`. |
| **(3)** | **FPS / Engine Pill (`RIFE` / `FFmpeg` / `24 fps`)** | Color-coded indicator (magenta for RIFE AI, cyan for FFmpeg Native, neutral for 24 fps). Click to open **Project Frame Rate & Interpolation** settings. |
| **(4)** | **Projects Hub (`Projects`)** | Opens the project manager to create, switch, duplicate, merge (`+ Project`), export ZIP, or import ZIP projects. |
| **(5)** | **Save Status Icon (Icon-Only)** | Auto-saves 2 seconds after any edit. Hover for tooltip status (`Saved`, `Saving...`, or error warning). |
| **(6)** | **48 fps Queue Pill (`48 fp 67%`)** | Visible while background 48 fps conversions run; color matches the active engine (magenta RIFE / cyan FFmpeg). Click to toggle the queue pop-up (17). |
| **(7)** | **MagSnap (Icon-Only)** | Toggles ~8 px magnetic snapping across clip edges, playhead, and audio beat dots. |
| **(8)** | **Master Audio** | Launches the 5-stage local 32-bit float Song & Clip Audio Mastering Studio. |
| **(9)** | **Tools (with Status Dot)** | Opens **Mastering Tools Setup** for zero-console binary registration & auto-download scripts. Green dot = FFmpeg/FFprobe ready. |
| **(10)** | **PNG** | Opens the batch 4K PNG → `1920×1080` PNG converter (up to 50 files per batch). |
| **(11)** | **gCrop** | Opens the embedded **gCrop — 4K Aspect Ratio Studio** inside gCut (or in a separate tab). |
| **(12)** | **Update** | Checks GitHub every 24h and blinks amber when a newer gCut release exists; click to pull and restart automatically. |
| **(13)** | **Day / Night Theme Toggle** | Switches between Light (Day) and Dark (Night) UI themes; syncs automatically with `gCrop`. |
| **(14)** | **Export** | One-click MP4 export (`1080p • H.264 • High • 192 kbps AAC`) at the active project’s frame rate. |
| **(15)** | **Custom** | Opens **Custom Export Settings** for Resolution, Codec, VideoToolbox Acceleration, Rate Control, and Audio Bitrate. |
| **(16)** | **History** | Lists previously rendered `.mp4` exports in the project’s `exports/` folder for download or cleanup. |
| **(17)** | **48 fps Conversion Queue Pop-Up** | Live per-file progress list showing engine badge (`RIFE` / `FFmpeg`), percentage bar, `Queued`, and `Done` states. |

---

## 03 — Projects Hub, APFS Cloning, Merging & Full Export

Every gCut project lives in its own isolated folder inside `~/Documents/MontageStudio/projects/<project_id>/` (`project.json`, `sources/`, `cache/`, `exports/`).

![Figure 3 — Projects Hub with 48 fps creation defaults, 3-circle merge target, and Full Export ZIP option.](./tutorial_images/03_projects_hub.png)
*Figure 3 — Projects Hub with 48 fps creation defaults, 3-circle merge target, and Full Export ZIP option.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **New Project Name** | Enter a descriptive title for your new isolated montage workspace. |
| **(2)** | **Project FPS Selector** | Choose **24 fps (Standard)** or **48 fps (Auto-Interpolate on Add)** for new clips dropped onto `VID`. |
| **(3)** | **Interpolation Engine** | Enabled when 48 fps is chosen: pick **FFmpeg Native** (CPU) or **RIFE AI (GPU)**. |
| **(4)** | **Create Project** | Creates the isolated folder structure and opens the new project immediately. |
| **(5)** | **Import Project (.zip)** | Unpacks a shared gCut project archive into a fresh project without affecting existing work. |
| **(6)** | **Full Export Checkbox** | Unchecked by default (ZIPs only in-use timeline assets). Check to include **all** files in `sources/` and `cache/` — including unused sources and cached 48p FFmpeg/RIFE clips (rendered `exports/*.mp4` are always excluded). |
| **(7)** | **Project Row** | Shows FPS badge (`48`/`24`), last modified timestamp, timeline duration, and clip count. Click **Open** to switch workspaces. |
| **(8)** | **3-Circle Merge Target Icon** | Marks a project (here `Winter_Reel_Master`) as a destination target for `+ Project` merging. Highlighted in amber when active. |
| **(9)** | **`+ Project` Merge Button** | Appends all in-use assets and shifted timeline clips (`VID`, `A0`, `A1`–`A3`, transitions, FX, titles) from this project onto the end of a marked target project without modifying the source project. |
| **(10)** | **Export ZIP / Rename / Delete** | Downloads a portable `.zip` archive (respecting the **Full Export** checkbox), renames the project, or permanently deletes it. **Duplicate** clones using zero-copy APFS hardlinks (0 extra disk space). |

---

## 04 — Sources Media Bin, Filters & Source Preview

Newly added, extracted, and merged files always appear at the top of the **Sources** list (recently-added-first ordering). Usage and media-type filter choices persist across browser reloads.

![Figure 4 — Sources Media Bin with persisted filters and active Source Preview scrubber bar.](./tutorial_images/04_sources_panel.png)
*Figure 4 — Sources Media Bin with persisted filters and active Source Preview scrubber bar.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Verify Source Files** | Checks linked media paths on disk (hover tooltip: *"Verify source files"*). Missing files display a red **Missing** badge and a **Relocate...** button. |
| **(2)** | **+ Add from Disk** | Opens the macOS folder browser (`Downloads`, `Desktop`, `Documents`, `Movies`, `Home`) with **Change Date (Newest First)** or **Alphabetical** sorting to link files in place without copying. |
| **(3)** | **Filename Search Filter** | Live substring search across filenames. Press `Esc` to clear quickly. |
| **(4)** | **Usage Filter (`All` / `Used` / `Unused`)** | Persisted in browser storage. Quickly isolate clips not yet placed on the timeline. |
| **(5)** | **Media Type Filter (`ALL` / `VID` / `AUD`)** | Persisted in browser storage. Toggle between all media, videos only, or audio only. |
| **(6)** | **Finder Drag-and-Drop Zone** | Drop up to **10 clips** (`.mp4`, `.mov`, `.mkv`, `.wav`, `.mp3`, `.m4a`) directly from macOS Finder — files copy into project `sources/`. |
| **(7)** | **Source Media Card** | Displays thumbnail/waveform, duration, resolution/FPS or sample rate, `Copied`/`Linked` status, `In use` / `48p RIFE` / `48p FFmpeg` badges, and audio-extract / Master Audio / delete (`X`) icons. |
| **(8)** | **Source Preview Scrubber Bar (`SOURCE`)** | Clicking any video or audio card previews it directly on the main stage with this blue scrubber. Click **Timeline** (right end) or any timeline clip to return to timeline playback. |

> [!NOTE]
> **Audio Extraction to `.m4a`** — Dragging a video onto `A1`–`A3` or clicking the **Extract Audio** button offers background `.m4a` extraction into `sources/` with fast-seek optimization — eliminating mid-clip seeking lag.

---

## 05 — Preview Monitor, Color Grading, Transport & Expanded Preview

gCut uses dual hidden `<video>` players (`A`/`B`) for gap-free switching across cuts, paired with live SVG RGB color grading and an ultra-clean **Expanded Video Preview Mode**.

![Figure 5 — Preview Stage, single-line Color Grading panel with −/+ steppers, Stereo VU Meter, and Transport Bar.](./tutorial_images/05_preview_transport_color.png)
*Figure 5 — Preview Stage, single-line Color Grading panel with `−`/`+` steppers, Stereo VU Meter, and Transport Bar.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Preview Stage (`16:9`)** | Displays live frames with color grading, Video FX, transitions, and Text overlays. **Double-click** during timeline playback to toggle **Expanded Video Preview Mode** (Figure 6). |
| **(2)** | **Color Grading Panel** | 7 single-line per-clip sliders: **Exposure**, **Saturation**, **Contrast**, **Hue** (`°`), **Red**, **Green**, **Blue**. Click **`−`** or **`+`** to nudge by exactly `-1` / `+1` (or double-click any slider to reset to `0`). |
| **(3)** | **Reset All Color** | Resets all 7 color sliders on the selected video clip (or locked video group) back to `0`. |
| **(4)** | **Stereo L/R VU Meter** | Real-time Web Audio peak meter tracking the combined left/right output of all unmuted tracks. |
| **(5)** | **Timecode & Frame Counter** | Exact `HH:MM:SS:FF` current / total duration and integer frame index on the 24 fps grid. |
| **(6)** | **Undo / Redo (Relocated Under Video)** | Moved from the top toolbar directly beneath the preview monitor in `v1.8.1` (`Cmd + Z` / `Cmd + Shift + Z`, up to 80 steps per project). |
| **(7)** | **Play / Pause (`Space`)** | Primary playback toggle flanked by **Jump to Start (`Home`)**, **`-1f`**, and **`+1f`** frame steppers (`←` / `→`). |
| **(8)** | **Trim & Split Controls** | **`Trim Left ([)`**, **`Split (S)`**, and **`Trim Right (])`** act precisely at the playhead on the selected clip (or clip under the playhead). |
| **(9)** | **16:9 Full Screen Preview** | Enters true full-screen playback with an auto-hiding floating HUD (**Play/Pause** and **Exit Full Screen**). Press `Esc` to exit. |

### Expanded Video Preview Mode (Double-Click Stage)

Added in **`v1.8.1`**: **double-click anywhere on the Preview Stage** while editing from the timeline to maximize the video across the top workspace with a clean **video-only** timeline underneath (hiding Sources, Color panel, VU meter, TXT, FX, and Audio lanes so you can focus purely on cuts and transitions).

![Figure 6 — Expanded Video Preview Mode with floating edit HUD and video-only bottom timeline.](./tutorial_images/06_expanded_preview.png)
*Figure 6 — Expanded Video Preview Mode with floating edit HUD and video-only bottom timeline.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Expanded Video Canvas** | Fills the full upper viewport for detailed visual review of framing, titles, and transitions. |
| **(2)** | **Play / Pause Overlay Buttons** | Direct playback controls overlaid over the bottom of the video. |
| **(3)** | **Trim Left (`[`)** | Trims the clip start cleanly to the current playhead frame. |
| **(4)** | **Split (`S`)** | Splits the clip at the playhead without leaving expanded mode. |
| **(5)** | **Trim Right (`]`)** | Trims the clip end cleanly to the current playhead frame. |
| **(6)** | **Exit Expanded Preview** | Returns to the full studio layout (you can also press **`Esc`** or **double-click** the video again). |
| **(7)** | **Video-Only Bottom Timeline** | Shows only the `VID` lane with junction & outer-edge transition buttons still clickable for rapid cut polishing. |

---

## 06 — 7-Track Timeline, Lock Groups & Audio Beat Detection

gCut’s non-destructive 24 fps timeline stacks **7 coordinated tracks** (`TXT`, `FX`, `VID`, flush `A0`, and compact 75%-height `A1`–`A3`) underneath a single-row toolbar.

![Figure 7 — Single-row Timeline Toolbar with Video Clip selected and all 7 tracks visible.](./tutorial_images/07_timeline_tracks_toolbar.png)
*Figure 7 — Single-row Timeline Toolbar with Video Clip selected and all 7 tracks visible.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Add FX Button** | Inserts a 1.0s video filter at the playhead from the 15-filter menu (Part 8). |
| **(2)** | **Add Text Button (Gray)** | Styled gray to match the `TXT` lane; inserts a title or credits overlay at the playhead (Part 9). |
| **(3)** | **Context-Sensitive Video Inspector** | Adjust **Speed** (`0.25x`–`4.0x` preset or `0.05` fine step), **Reverse**, and **Mirror** (horizontal flip + stereo `L↔R` swap on linked `A0`). |
| **(4)** | **Fit & Zoom Controls** | **Fit** frames the full project; drag the slider or press **`Cmd + Scroll Wheel`** for playhead-centered zoom (`px/f`). |
| **(5)** | **Delete Button** | Deletes selected clip(s) — works for single clips, locked groups, AND multi-selected ungrouped video clips. Deleting a `VID` clip with linked `A0` prompts **Delete Video & Audio** vs. **Delete Video Only**. |
| **(6)** | **`TXT` Lane (Gray Badge)** | Text & Titles Over Video track. Left-click empty space to seek; right-click to add a template. |
| **(7)** | **`FX` Lane (5 px Gray Rail)** | Subtle `#999999` filter bar strip. Left-click empty space to seek; right-click to open the Add Video Filter menu. |
| **(8)** | **Flush `A0` Auto-Linked Audio** | Sits directly below `VID` with zero gap. Automatically created and synced on trim, split, reorder, speed, reverse, and mirror. Click the **`A0`** badge to mute the whole track or **Re-create & Re-add All Video Audio**. |
| **(9)** | **Compact Audio Tracks (`A1`–`A3`, 75% Height)** | Reduced height (`A0`: 26 px, `A1`–`A3`: 29 px) to keep the workspace compact. Drag audio freely; click `A1`/`A2`/`A3` header badges to mute/unmute an entire lane. Orange 2 px line & 5×5 square dots show detected music beats. |

> [!NOTE]
> **Drop-Over Replace Rules on `VID`** — Dropping a video from Sources directly onto an existing `VID` clip opens a prompt: **Replace Existing Video**, **Insert Before**, or **Insert After**. Replacing preserves existing trim start, frame count, and connected transitions. If the new clip has a different length, gCut warns you; if the new clip does not have enough frames to fill the trimmed slot, replacement is safely blocked.

### Video Context Menu, Multi-Select Lock Groups & Per-Clip 48p Overrides

![Figure 8 — Right-click Video Clip menu showing Locked Group actions and per-clip 48 fps overrides.](./tutorial_images/08_video_context_menu.png)
*Figure 8 — Right-click Video Clip menu showing Locked Group actions and per-clip 48 fps overrides.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Duplicate Video / Locked Group** | Creates an exact copy immediately to the right preserving trim, speed, color grade, reverse, mirror, and FPS override. |
| **(2)** | **Lock / Unlock Group** | Hold `Cmd` (or `Shift`) and click multiple `VID` clips, then right-click → **Lock Selected Clips**. Locked groups show a **`🔒 2`** badge and act as one clip for Speed, Reverse, Mirror, Color, Duplicate, and Delete. You can also lock **1 Video + 1 or more Audio clips** together (`avLockGroupId`) — note that **Reverse** is disabled on video+audio lock groups. |
| **(3)** | **Force 48p RIFE** | Overrides the project default and pins this clip to **RIFE AI GPU** 48 fps interpolation (magenta accent). |
| **(4)** | **Force 48p FFmpeg** | Overrides the project default and pins this clip to **FFmpeg Native** 48 fps interpolation (cyan accent). |
| **(5)** | **Keep 24p (Frame Duplicate Backup)** | Duplicates each frame (`1 1 2 2 3 3…`) during 48 fps export so motion-heavy cartoon shots avoid any interpolation artifacts. Badge shows **`24p 🔒`**. |
| **(6)** | **Add / Re-link & Mute Linked A0 Audio** | Manually attach, rebuild, or mute the linked `A0` audio stream for this video clip (or the entire locked group). |

### Audio Inspector, Audio Lock Groups & Beat Detection

![Figure 9 — Audio Clip Inspector (Mute, −/+ Volume, Fade In/Out) and Beat Detection context menu.](./tutorial_images/09_audio_inspector_beats.png)
*Figure 9 — Audio Clip Inspector (`Mute`, `−`/`+` Volume, `Fade In/Out`) and Beat Detection context menu.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Audio Inspector Controls** | Toggle per-clip **Mute**, nudge **Volume** (`0%`–`200%`) by exact `−1%`/`+1%` buttons, and adjust **Fade In / Fade Out** in `0.1 s` steps. |
| **(2)** | **Duplicate Audio** | Duplicates the selected audio clip (or audio lock group). Multi-select audio clips across different tracks (`A1`–`A3`) with `Cmd + Click` to lock them together — locking consolidates them onto one lane while allowing overlaps. |
| **(3)** | **Detect Beats (Main) ✓** | Analyzes rhythmic downbeats on-demand for the clip and draws a 2 px horizontal rail with **5×5 px square beat dots** over it. |
| **(4)** | **Detect Beats (Detailed)** | Higher-sensitivity onset detection for fast percussion and dense montage cuts. |
| **(5)** | **Clear Beat Dots** | Removes the beat overlay from the selected audio clip. |
| **(6)** | **Beat Dots Magnet Rail** | With **MagSnap** active, video trims, clip drags, and playhead clicks snap directly to any 5×5 square beat dot. |

---

## 07 — Transitions (23+), AI Morph Bridge & Outer-Edge Fades

Click any circular junction button between adjacent `VID` clips — or the start/end buttons on the very first and last clips of the timeline — to apply smooth transitions and seamless AI frame bridges.

![Figure 10 — Junction Transition popover scrolled to AI Morph Bridge controls, plus outer-edge Start Fade button.](./tutorial_images/10_transitions_ai_morph.png)
*Figure 10 — Junction Transition popover scrolled to AI Morph Bridge controls, plus outer-edge Start Fade button.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Junction Transition Popover** | Organized picker containing **23+ local FFmpeg transitions**: None, Transform (`1f 50/50 Mix`), Cross Dissolve, Fade Black/White, AI Morph Bridge, Zoom Cut (`Pull In` / `Pull Out`), Whip Pan (`Left`/`Right`/`Up`/`Down`), Glitch/RGB, Circle Open/Close, Radial, Pixelize, Squeeze, Slide (`4 directions`), and Speed Burst (`Fast Forward` / `Fast Backward`). |
| **(2)** | **AI Morph Bridge (Insert Extra Frames)** | Solves hard continuity jumps between two shots by generating extra intermediate frames live between the last frame of Clip A and first frame of Clip B. |
| **(3)** | **Frame Count Presets (`4f` / `8f` / `12f` / `16f`)** | Select how many extra bridge frames to insert (`+8f` at 24 fps = `+16f` at 48 fps) and pick **Auto (RIFE → FFmpeg)**, **RIFE AI (GPU)**, or **FFmpeg Optical Flow**. |
| **(4)** | **Upscale / Sharpen Mode** | Refines soft generated morph frames with **Original**, **Restore Sharpness (1×)**, or **Upscale 2× (up to 4K)**. |
| **(5)** | **Make Separate Segment** | Promotes the virtual morph frames into a real standalone video clip on `VID` so you can apply Color Grading, Exposure, Speed, or Reverse just like any other segment. |
| **(6)** | **Outer-Edge Start / End Fade Button** | Added in **`v1.8.1`**: click the circle at the left edge of the **very first clip** (or right edge of the **very last clip**) to apply **Fade Black** or **Fade White** over the first/last `X` frames (`0f` duration delta — timeline length stays unchanged). |

> [!TIP]
> **Consistent Timing in Preview & Export** — Both live browser preview opacity and FFmpeg `fade=t=in` / `fade=t=out` hit pure black or white on the exact outer frame (`0` or `last frame`), and splitting the last clip automatically transfers the outer-edge fade to the new trailing clip.

---

## 08 — Video Filters & FX Track (15 Local Filters)

All 15 creative Video FX run 100% locally via FFmpeg filter graphs on export and real-time CSS/Canvas shaders during preview — no cloud rendering or external subscriptions.

![Figure 11 — Selected Halo FX bar showing Transparency control and the categorized 15-filter popover.](./tutorial_images/11_video_fx_track.png)
*Figure 11 — Selected Halo FX bar showing Transparency control and the categorized 15-filter popover.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Add FX Trigger** | Opens the 15-filter popover and inserts a `+1.0s` filter bar at the playhead (you can also right-click any empty spot on the gray `FX` line). |
| **(2)** | **FX Toolbar Inspector** | Change **Filter Type** and adjust **Transparency** (`0%` = off to `100%` = full strength, in `5%` steps) for the selected FX bar. |
| **(3)** | **15 Categorized Local Filters** | **Atmosphere & Color:** Fog, Sepia, B&W, Vignette • **Motion & Flash:** Shake, Strobe, Lens Blur, Blur In-Out • **Glow & Optical:** Halo Glow, RGB Split (Chromatic Aberration), Light Leak • **Retro & Film:** Retro VHS, Retro DV, Film Grain, Film Dust. |
| **(4)** | **FX Track Lane (Drag, Resize & Delete)** | Drag any filter bar horizontally to reposition, drag its left/right edges to resize duration, or **right-click → Delete FX** (or press `Delete`). |

---

## 09 — Text & Titles Over Video Studio

Create cinematic Act titles, location Lower Thirds, scrolling Final Credits, End Cards, and freeform text overlays using 6 bundled offline Latin OFL fonts (zero Cyrillic subsets) or your own uploaded fonts.

![Figure 12 — Full-space Text Inspector filling the right column (VU meter hidden) with live preview selection box & center guides.](./tutorial_images/12_text_titles_studio.png)
*Figure 12 — Full-space Text Inspector filling the right column (VU meter hidden) with live preview selection box & center guides.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Interactive Text Preview & Guides** | Drag any title directly on the 16:9 canvas. Smart center guide lines and a dashed selection box help snap titles precisely. |
| **(2)** | **Template Picker (5 Templates)** | **Act / Chapter**, **Lower Third**, **Credits Scroll** (uses `# Section` and `Role | Name` lines), **End Card**, and **Custom**. |
| **(3)** | **Layer vs FX (`Above FX` / `Under FX`)** | Choose whether the title renders cleanly **Above FX** or sits **Under FX** so filters like Fog, Sepia, B&W, Vignette, or Blur affect the typography along with the scene. |
| **(4)** | **Font Picker + Custom Font Upload** | 6 offline Latin fonts: **Montserrat**, **Cinzel**, **Playfair Display**, **Oswald**, **Fredoka**, and **JetBrains Mono**. Click the upload button to add custom `.ttf`, `.otf`, `.woff2`, or `.woff` fonts (max 12 MB). |
| **(5)** | **Main Text & Subtitle Inputs** | Live WYSIWYG text editing. For **Credits Scroll**, start section headings with `# ` and separate columns with ` | `. |
| **(6)** | **Typography, Gradient, Stroke, Shadow & Box** | Controls for Weight, Italic, Uppercase, Align (`L`/`C`/`R`), Size/Sub Size, Tracking, Line Height, Solid or Gradient Fill, Opacity, Stroke, Shadow, Background Box, Accent Bar, Divider Line, and Backdrop Dim %. *(Scroll down in the panel for Position Presets `TL`–`BR`, `Pos X/Y %`, and 14 In/Out Animations.)* |
| **(7)** | **Text Quick Bar** | Shows template badge, one-click `Above FX` / `Under FX` toggle, and **Duplicate** right in the timeline toolbar. |
| **(8)** | **Text Clip on Gray `TXT` Lane** | Drag horizontally to retime, trim edges to set exact duration, or right-click for **Duplicate**, **Send Under FX**, and **Delete Text**. |

> [!NOTE]
> **14 Built-In Animations (Including Kinetic Alpha Bake)** — Scroll down in the Text panel to choose independent **In Anim** and **Out Anim** effects: None, Fade, Slide Left/Right/Up/Down, Wipe, Blur Fade, Zoom In/Out, Pop, Credits Scroll, **Typewriter**, and **Tracking Expand**. Kinetic animations (`Typewriter` / `Tracking Expand`) automatically pre-bake lossless RGBA frames before export so preview and MP4 match frame-for-frame.

---

## 10 — 48 fps Smooth Interpolation Workflow

Keep editing accurately on the **24 fps** master grid while smoothly interpolating preview and final export to **48 fps** — with zero extra interpolation settings cluttering the Export modal.

![Figure 13 — Project Frame Rate & Interpolation modal showing engine selector, RIFE check, and batch conversion.](./tutorial_images/13_48fps_settings.png)
*Figure 13 — Project Frame Rate & Interpolation modal showing engine selector, RIFE check, and batch conversion.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Project Target Frame Rate** | Switch between **24 fps (no interpolation)** and **48 fps (interpolate on add)**. |
| **(2)** | **Interpolation Engine** | Select **FFmpeg native (CPU)** (always available) or **RIFE AI (GPU)** (`rife-ncnn-vulkan`, recommended on Apple Silicon). |
| **(3)** | **RIFE Availability Banner** | Confirms whether `rife-ncnn-vulkan` + model files are installed, or instructs you to switch to FFmpeg Native. |
| **(4)** | **Convert In-Use Videos to 48 fps** | Color-coded batch button (magenta for RIFE, cyan for FFmpeg). Summarizes how many timeline streams are ready, need conversion, or are pinned to **Keep 24p**. |
| **(5)** | **Save Settings** | Applies the FPS/engine change to the project and updates the top toolbar pill immediately. |

> [!WARNING]
> **48 fps Export Readiness Rule** — For **24 fps** projects, switch to **48 fps** first and run **Convert In-Use Videos to 48 fps**. For **48 fps** projects, export is safely paused while any clip is still converting — or shows the **Convert In-Use Videos to 48 fps** button right inside the Export modal if uncached clips exist. Use right-click → **Keep 24p** on any shot where interpolation creates visual artifacts.

---

## 11 — Exporting MP4, Chunked Caching & Export History

Export directly to H.264 or H.265 MP4 with Apple **VideoToolbox** hardware acceleration (plus automatic software fallback), **Cancel** confirmation pop-up, and automatic **5-minute chunked caching** for long projects.

![Figure 14 — Custom Export Settings modal showing codec, VideoToolbox acceleration, rate control, and 48p readiness guard.](./tutorial_images/14_export_custom_history.png)
*Figure 14 — Custom Export Settings modal showing codec, VideoToolbox acceleration, rate control, and 48p readiness guard.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Output File Name** | Auto-populated with project name, resolution, codec, and frame rate; edit freely. |
| **(2)** | **Resolution** | `1280×720` (720p), `1920×1080` (1080p Default), `2560×1440` (2K QHD), or `3840×2160` (4K UHD). |
| **(3)** | **Audio Quality (AAC Bitrate)** | `128k`, `192k` (Default), `256k`, or `320k` stereo AAC at 48 kHz. |
| **(4)** | **Video Codec** | `H.264 (MP4 - Standard)` for universal playback or `H.265 / HEVC (hvc1)` for smaller 4K files. |
| **(5)** | **Encoder Acceleration** | **Hardware Accelerated (VideoToolbox)** uses Apple Silicon/Intel media engines with automatic fallback to `libx264`/`libx265`. |
| **(6)** | **Rate Control Mode** | Choose **Quality Mode (CRF 14–32)**, **Target Bitrate Mode (2–80 Mbps)**, or **Quick Preset (`Super` / `High` / `Medium` / `Low`)**. |
| **(7)** | **Start Export** | Begins rendering. During rendering, click **Cancel** (with confirmation dialog) to abort cleanly and delete any partial file. When done, click **Download** — past exports remain in **History**. |

> [!TIP]
> **Automatic 5-Minute Chunked Export Caching** — For projects longer than **5 minutes**, gCut splits the render into 5-minute chunks cached inside `cache/export_chunks/` keyed by a SHA hash of each chunk’s clips, trims, color grades, transitions, FX, titles, and audio. Re-exporting after editing one scene reuses every unchanged 5-minute chunk and concatenates seamlessly with FFmpeg!

---

## 12 — Local Song & Clip Audio Mastering Studio

Master standalone `.m4a`, `.mp3`, or `.wav` tracks — or embedded video clip audio — through a local **5-stage 32-bit float pipeline** with EBU R128 verification and sample-accurate A/B listening.

![Figure 15 — Master Audio Studio showing completed EBU R128 Before/After metrics (-10.5 → -13.8 LUFS) and A/B waveform player.](./tutorial_images/15_master_audio_studio.png)
*Figure 15 — Master Audio Studio showing completed EBU R128 Before/After metrics (`-10.5` → `-13.8 LUFS`) and A/B waveform player.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Input Song or Video Clip Audio** | Pick any audio/video source from the active project, or drop an external `.m4a`/`.mp3`/`.wav` file below. |
| **(2)** | **Preset & Loudness Target** | **Streaming Modern (`-14 LUFS`)**, **Broadcast / Cinema (`-16 LUFS`)**, **Dynamic Acoustic (`-18 LUFS`)**, or **Custom** LUFS & True Peak ceiling. |
| **(3)** | **Optional 4-Stem Re-Balancing (Demucs) & Matchering** | When registered in **Tools**, separate `Vocals`, `Drums`, `Bass`, and `Other` (`-d mps` on Apple Silicon; AVX2 CPU on Intel) with per-stem dB trims and optional reference Matchering. |
| **(4)** | **Pipeline Progress & EBU R128 Verification** | Displays measured **Before (Original)** vs. **After (Mastered)** Integrated LUFS, True Peak (`dBTP`), and Loudness Range (`LRA`). |
| **(5)** | **A/B Waveform Player** | Sample-accurate 48 kHz WAV waveform preview with optional loudness **Level-Match** for unbiased comparison. |
| **(6)** | **A: Original / B: Mastered Toggle** | Instant 15 ms crossfade bypass toggle while playing. |
| **(7)** | **Export & Montage Integration** | **Download File** (`M4A 256k`, `MP3 320k`, or `WAV 24-bit 48k`), **Add to Sources**, **Apply Master to Timeline**, or **Mux Mastered MP4** (lossless `-c:v copy` by default). |

---

## 13 — Mastering Tools Setup & Companion Utilities

gCut bundles three built-in helpers directly in the top toolbar so you rarely need to leave the editor: **Tools Setup**, **PNG 4K→1080p Converter**, and **gCrop**.

### Mastering Tools Setup (Zero-Console Registration)

![Figure 16 — Mastering Tools Setup detecting Apple Silicon (arm64), verified FFmpeg/FFprobe slots, and Bash Script Generator.](./tutorial_images/16_tools_setup.png)
*Figure 16 — Mastering Tools Setup detecting Apple Silicon (`arm64`), verified FFmpeg/FFprobe slots, and Bash Script Generator.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Hardware Detection Badge** | Automatically identifies `macOS arm64` (Apple Silicon MPS/MLX) vs. `x86_64` (Intel CPU), core count, and RAM. |
| **(2)** | **Re-verify All Tools** | Re-probes all registered local binaries, checks Mach-O architecture compatibility, strips quarantine, and updates status dots. |
| **(3)** | **Drag-and-Drop Binary & Plugin Slots** | Drop `.zip`, `.7z`, `.tar.*`, `.dmg`, `.app`, `.vst3`, `.component`, or raw executables into `FFmpeg`, `FFprobe`, `Demucs`, `Matchering`, `VST3`, or `AU` slots. |
| **(4)** | **Auto-Download Bash Script Generator** | Generates a copyable or downloadable `.command` installer choosing **Homebrew + Python 3.11 venv (Apple Silicon)** or **No-Homebrew Static curl + Python 3.11 venv (Intel)**. |

### 4K PNG → 1920×1080 PNG Batch Converter

![Figure 17 — Batch PNG downscaler (PNG toolbar button).](./tutorial_images/17_png_converter.png)
*Figure 17 — Batch PNG downscaler (`PNG` toolbar button).*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Finder PNG Dropzone** | Drop up to **50 `.png` files** for crisp Lanczos downscaling to exact `1920×1080` PNG (alpha transparency preserved). Saves `<name>_1080p.png` to `~/Downloads`. |
| **(2)** | **Browse Mac Disk** | Pick PNGs directly from macOS folders; outputs save alongside each original source file. |
| **(3)** | **Scaling & Transparency Note** | 16:9 images downscale cleanly; non-16:9 images center-crop to fill without letterbox bars. |
| **(4)** | **Conversion Results List** | Displays completed files, sizes, output locations, and a **Clear List** action. |

### gCrop — 4K Aspect Ratio Studio

![Figure 18 — Embedded gCrop 4K Aspect Ratio Studio modal synced with Day/Night theme.](./tutorial_images/18_gcrop_studio.png)
*Figure 18 — Embedded gCrop 4K Aspect Ratio Studio modal synced with Day/Night theme.*

| # | Control / Region | Explanation |
|:---:|---|---|
| **(1)** | **Open in New Tab** | Launches `gcrop.html` in its own browser tab when working with many high-resolution images. |
| **(2)** | **Interactive 4K Crop Canvas** | 100% client-side image cropper supporting 5K+ `.jpg`/`.png`, presets (`1:1`, `4:3`, `3:4`, `16:9`, `9:16`), and lossless PNG or 92% JPEG download. |
| **(3)** | **Close Modal (`Esc`)** | Returns immediately to your active gCut editing session. |

---

## 14 — Keyboard Shortcuts & macOS Troubleshooting

Keep this quick-reference sheet handy for fast keyboard editing and resolving common macOS Gatekeeper or binary issues.

| Shortcut | Action |
| --- | --- |
| `Space` | Play / Pause (timeline, source preview, expanded preview, or full screen) |
| `←` / `→` | Step `-1` / `+1` frame |
| `Home` | Jump playhead to start of timeline |
| `S` | Split selected clip (or clip under playhead) at playhead |
| `[` | Trim Left at playhead |
| `]` | Trim Right at playhead |
| `Delete` / `Backspace` | Delete selected clip(s), FX bar, or Text overlay (`VID` with linked `A0` prompts Keep vs. Delete) |
| `Cmd + Click` / `Shift + Click` | Multi-select video or audio clips for batch Delete or Lock Group |
| `Cmd + Z` | Undo (up to 80 steps per project) |
| `Cmd + Shift + Z` | Redo |
| `Cmd + Scroll Wheel` | Playhead-centered timeline zoom |
| `Double-Click` Preview Stage | Toggle **Expanded Video Preview Mode** (timeline playback) |
| `Esc` | Exit Expanded Preview / Full Screen, close open modal/popover, or clear Sources search |

### Quick macOS Troubleshooting

| Symptom | Fix |
| --- | --- |
| Red banner: *“FFmpeg / FFprobe not found”* | Confirm both executable files exist at `/usr/local/bin/ffmpeg` and `/usr/local/bin/ffprobe` with `chmod 755`, then restart `./start.command` (or register them inside **Tools Setup**). |
| Gatekeeper popup: *“developer cannot be verified”* or `zsh: killed` | Run `sudo xattr -dr com.apple.quarantine /usr/local/bin/ffmpeg /usr/local/bin/ffprobe`. If `zsh: killed` persists on Apple Silicon: `sudo codesign -s - --force /usr/local/bin/ffmpeg /usr/local/bin/ffprobe`. |
| Error: `Bad CPU type in executable` | Architecture mismatch — run `uname -m` and download `arm64` for Apple Silicon or `amd64` (`x86_64`) for Intel Macs. |
| Export button blocked in 48 fps project | Wait for queued conversions in the **`48 fp XX%`** queue pop-up, click **Convert In-Use Videos to 48 fps**, or right-click specific clips → **Keep 24p**. |
| Python 3 missing prompt | Run `xcode-select --install` in Terminal (Apple Command Line Tools — no Homebrew needed), then relaunch `start.command`. |

---

*gCut `v1.8.2` — Local-first macOS non-destructive video editor. Documentation generated from live UI captures.*
