#!/usr/bin/env python3
"""
Standalone CapCut -> gCut Project Importer (macOS & cross-platform Python 3 stdlib).

Moves a local CapCut desktop draft into a brand-new standalone gCut project in
~/Documents/MontageStudio/projects/ following 4 strict rules:
  1. Copy all video & audio resources (transcoding unsupported audio/video to gCut-native formats)
  2. Add all main-track video clips to VID (track1) with exact trims (24 fps)
  3. Move all attached audio (A0 / track0) and separate audio tracks (A1-A3 / track2-4) synced with video
  4. Strip all special effects, audio/video filters, transitions, texts, stickers, keyframes, flip & reverse
"""

import argparse
import array
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser

FPS = 24
SAMPLE_RATE = 48000
NATIVE_VIDEO_EXTS = {'.mp4', '.mov', '.mkv'}
NATIVE_AUDIO_EXTS = {'.wav', '.mp3', '.m4a'}
ALL_NATIVE_EXTS = NATIVE_VIDEO_EXTS | NATIVE_AUDIO_EXTS
EXTRA_VIDEO_EXTS = {'.m4v', '.webm', '.avi', '.ts', '.mts', '.m2ts', '.mpg', '.mpeg', '.flv'}
EXTRA_AUDIO_EXTS = {'.aac', '.flac', '.ogg', '.oga', '.aiff', '.aif', '.caf', '.wma', '.opus', '.m4b'}
IMAGE_EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tiff', '.tif', '.heic', '.heif'}
MANUAL_AUDIO_TRACK_KEYS = ('track2', 'track3', 'track4')
AUDIO_TRACK_KEYS = ('track0', 'track2', 'track3', 'track4')

APP_DIR = os.path.dirname(os.path.abspath(__file__))


def iso_now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def iso_from_ts(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def get_home_dir():
    return os.path.expanduser('~')


def get_default_projects_root():
    env_root = str(os.environ.get('GCUT_PROJECTS_ROOT') or '').strip()
    if env_root:
        return os.path.abspath(os.path.expanduser(env_root))
    return os.path.join(get_home_dir(), 'Documents', 'MontageStudio', 'projects')


def get_default_capcut_roots():
    home = get_home_dir()
    cands = [
        os.path.join(home, 'Movies', 'CapCut', 'User Data', 'Projects', 'com.lveditor.draft'),
        os.path.join(home, 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'),
    ]
    return cands


def to_number(val, default=0.0):
    if val is None or isinstance(val, bool):
        return default
    try:
        num = float(val)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def js_round(val):
    try:
        num = float(val)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(num):
        return 0
    return int(math.floor(num + 0.5))


def to_base36(num):
    chars = '0123456789abcdefghijklmnopqrstuvwxyz'
    n = max(0, int(num))
    if n == 0:
        return '0'
    out = []
    while n > 0:
        n, rem = divmod(n, 36)
        out.append(chars[rem])
    out.reverse()
    return ''.join(out)


def generate_id(prefix, n_bytes):
    return prefix + '_' + secrets.token_hex(n_bytes)


def generate_project_id():
    return 'proj_' + to_base36(int(time.time() * 1000)) + '_' + secrets.token_hex(3)


def sanitize_filename_component(name):
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name or '')


def get_unique_dest_path(directory, desired_name):
    leaf = os.path.basename(desired_name or '')
    stem, ext = os.path.splitext(leaf)
    base = sanitize_filename_component(stem).strip() or 'media'
    candidate = os.path.join(directory, base + ext.lower())
    counter = 1
    while os.path.exists(candidate):
        candidate = os.path.join(directory, '{}_{}{}'.format(base, counter, ext.lower()))
        counter += 1
    return candidate


def _registry_tool_path(tool_name):
    roots = []
    env_tools = str(os.environ.get('GCUT_LOCAL_TOOLS_DIR') or '').strip()
    if env_tools:
        roots.append(os.path.abspath(os.path.expanduser(env_tools)))
    roots.append(os.path.join(APP_DIR, 'local_tools'))
    for root in roots:
        reg_file = os.path.join(root, 'registry.json')
        try:
            if os.path.isfile(reg_file):
                with open(reg_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                entry = (data.get('tools') or {}).get(tool_name)
                if isinstance(entry, dict) and entry.get('path') and os.path.isfile(str(entry['path'])):
                    return str(entry['path'])
        except Exception:
            pass
    return None


def find_binary(name):
    exe_names = [name + '.exe', name] if sys.platform == 'win32' else [name]
    reg_p = _registry_tool_path(name)
    if reg_p:
        return reg_p

    search_dirs = []
    env_tools = str(os.environ.get('GCUT_LOCAL_TOOLS_DIR') or '').strip()
    if env_tools:
        search_dirs.append(os.path.join(os.path.abspath(os.path.expanduser(env_tools)), 'bin'))
    search_dirs.extend([
        os.path.join(APP_DIR, 'local_tools', 'bin'),
        os.path.join(APP_DIR, 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
    ])
    for folder in search_dirs:
        for ename in exe_names:
            cand = os.path.join(folder, ename)
            if os.path.isfile(cand):
                return cand
    found = shutil.which(name)
    return found if found else None


def get_post_speed_duration_frames(in_frame, out_frame, speed):
    spd = to_number(speed, 1.0)
    safe_speed = spd if spd > 0 else 1.0
    safe_in = max(0, js_round(to_number(in_frame, 0)))
    raw_out = to_number(out_frame, safe_in + 1)
    if raw_out <= 0:
        raw_out = safe_in + 1
    safe_out = max(safe_in + 1, js_round(raw_out))
    span = max(1, safe_out - safe_in)
    return max(1, int(math.floor(span / safe_speed)))


def parse_frame_rate(rate_str):
    if not rate_str or not isinstance(rate_str, str):
        return FPS
    if '/' in rate_str:
        parts = rate_str.split('/', 1)
        num = to_number(parts[0], 0.0)
        den = to_number(parts[1], 0.0)
        if den > 0 and num > 0:
            return round(num / den, 3)
    parsed = to_number(rate_str, 0.0)
    return round(parsed, 3) if parsed > 0 else FPS


def run_ffprobe(ffprobe_bin, file_path):
    if not ffprobe_bin:
        raise RuntimeError('FFprobe not found. Register static FFprobe in gCut or install FFmpeg.')
    res = subprocess.run(
        [
            ffprobe_bin,
            '-v', 'quiet',
            '-print_format', 'json',
            '-show_format',
            '-show_streams',
            file_path,
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=30,
        check=False,
    )
    if res.returncode != 0:
        err = res.stderr.decode('utf-8', errors='replace').strip()
        raise RuntimeError(err or 'FFprobe failed to inspect {}'.format(os.path.basename(file_path)))
    return json.loads(res.stdout.decode('utf-8', errors='replace'))


def generate_thumbnail(ffmpeg_bin, file_path, out_path):
    if not ffmpeg_bin:
        return False
    res = subprocess.run(
        [
            ffmpeg_bin,
            '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', '0', '-i', file_path,
            '-frames:v', '1', '-vf', 'scale=320:-1', '-q:v', '4',
            out_path,
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        timeout=25,
        check=False,
    )
    return res.returncode == 0 and os.path.isfile(out_path)


def generate_waveform_peaks(ffmpeg_bin, file_path, out_json_path, target_bins=800):
    if not ffmpeg_bin:
        return False
    res = subprocess.run(
        [
            ffmpeg_bin,
            '-hide_banner', '-loglevel', 'error',
            '-i', file_path,
            '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1',
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60,
        check=False,
    )
    raw = res.stdout or b''
    if res.returncode != 0 or len(raw) == 0:
        return False

    usable = (len(raw) // 2) * 2
    if usable == 0:
        with open(out_json_path, 'w', encoding='utf-8', newline='\n') as f:
            json.dump({'peaks': [0] * target_bins}, f)
        return True

    samples = array.array('h')
    samples.frombytes(raw[:usable])
    if sys.byteorder != 'little':
        samples.byteswap()

    total_samples = len(samples)
    bin_count = min(target_bins, max(1, total_samples))
    samples_per_bin = total_samples / bin_count
    raw_peaks = [0.0] * bin_count
    global_max = 0.0
    for i in range(bin_count):
        s_idx = int(math.floor(i * samples_per_bin))
        e_idx = min(total_samples, max(s_idx + 1, int(math.floor((i + 1) * samples_per_bin))))
        chunk = samples[s_idx:e_idx]
        max_abs = max(abs(min(chunk)), abs(max(chunk))) / 32768.0
        raw_peaks[i] = max_abs
        if max_abs > global_max:
            global_max = max_abs

    norm_factor = (1.0 / global_max) if global_max > 0.0001 else 1.0
    peaks = [round(v * norm_factor, 4) for v in raw_peaks]
    with open(out_json_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'peaks': peaks}, f)
    return True


def inspect_and_cache_source(ffmpeg_bin, ffprobe_bin, cache_dir, project_id, file_path, original_name, storage_type='copied'):
    probe = run_ffprobe(ffprobe_bin, file_path)
    streams = probe.get('streams') if isinstance(probe.get('streams'), list) else []
    fmt = probe.get('format') if isinstance(probe.get('format'), dict) else {}

    video_stream = None
    audio_stream = None
    for s in streams:
        if not isinstance(s, dict):
            continue
        disp = s.get('disposition') if isinstance(s.get('disposition'), dict) else {}
        if video_stream is None and s.get('codec_type') == 'video' and disp.get('attached_pic') != 1:
            video_stream = s
        if audio_stream is None and s.get('codec_type') == 'audio':
            audio_stream = s

    _, ext = os.path.splitext(original_name or file_path)
    ext = ext.lower()
    is_video = bool(video_stream) and (ext in NATIVE_VIDEO_EXTS or to_number(video_stream.get('width'), 0) > 0)
    media_type = 'video' if is_video else 'audio'

    duration_sec = to_number(fmt.get('duration'), 0.0)
    if duration_sec <= 0:
        v_dur = to_number(video_stream.get('duration'), 0.0) if video_stream else 0.0
        a_dur = to_number(audio_stream.get('duration'), 0.0) if audio_stream else 0.0
        duration_sec = v_dur or a_dur or 0.0
    if duration_sec <= 0:
        duration_sec = 1.0

    width = int(to_number(video_stream.get('width'), 1920)) or 1920 if video_stream else 0
    height = int(to_number(video_stream.get('height'), 1080)) or 1080 if video_stream else 0
    source_fps = parse_frame_rate(video_stream.get('r_frame_rate') or video_stream.get('avg_frame_rate')) if video_stream else FPS
    total_frames = max(1, js_round(duration_sec * FPS))
    has_audio = audio_stream is not None
    sample_rate = (int(to_number(audio_stream.get('sample_rate'), 48000)) or 48000) if audio_stream else 0
    channels = (int(to_number(audio_stream.get('channels'), 2)) or 2) if audio_stream else 0

    source_id = generate_id('src', 6)
    thumbnail_url = None
    peaks_url = None

    if media_type == 'video':
        thumb_file = source_id + '.jpg'
        if generate_thumbnail(ffmpeg_bin, file_path, os.path.join(cache_dir, thumb_file)):
            thumbnail_url = '/api/projects/{}/cache/{}'.format(project_id, thumb_file)

    if has_audio:
        peaks_file = source_id + '_peaks.json'
        if generate_waveform_peaks(ffmpeg_bin, file_path, os.path.join(cache_dir, peaks_file), 800):
            peaks_url = '/api/projects/{}/cache/{}'.format(project_id, peaks_file)

    return {
        'id': source_id,
        'name': original_name or os.path.basename(file_path),
        'path': file_path,
        'storageType': storage_type,
        'mediaType': media_type,
        'width': width,
        'height': height,
        'sourceFps': source_fps,
        'durationSec': round(duration_sec, 4),
        'totalFrames': total_frames,
        'hasAudio': has_audio,
        'sampleRate': sample_rate,
        'channels': channels,
        'missing': False,
        'addedAt': iso_now(),
        'thumbnailUrl': thumbnail_url,
        'peaksUrl': peaks_url,
    }


def make_default_project(project_id, name):
    now = iso_now()
    return {
        'id': project_id,
        'name': name or 'Untitled Project',
        'createdAt': now,
        'updatedAt': now,
        'fps': FPS,
        'targetFps': 24,
        'interpolationEngine': 'ffmpeg',
        'width': 1920,
        'height': 1080,
        'snapEnabled': True,
        'rippleSyncAudio': False,
        'trackMuted': {'track0': False, 'track2': False, 'track3': False, 'track4': False},
        'isMergeTarget': False,
        'mergedInto': None,
        'sources': [],
        'tracks': {
            'track1': [],
            'track0': [],
            'track2': [],
            'track3': [],
            'track4': [],
        },
        'transitions': [],
        'filters': [],
    }


def write_project_json_atomic(json_file, project):
    tmp = '{}.tmp.{}'.format(json_file, os.getpid())
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(project, f, indent=2, ensure_ascii=False)
    os.replace(tmp, json_file)


# ---------------------------------------------------------------------------
# CapCut Draft Discovery & Schema Parsing
# ---------------------------------------------------------------------------

def _safe_load_json(path):
    try:
        if not os.path.isfile(path):
            return None
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _count_timeline_segments(data):
    tracks = data.get('tracks')
    if not isinstance(tracks, list):
        return 0
    total = 0
    for tr in tracks:
        if isinstance(tr, dict) and isinstance(tr.get('segments'), list):
            total += len(tr['segments'])
    return total


def locate_draft_timeline_json(draft_dir):
    """Locate the primary CapCut timeline JSON (`draft_info.json`, `draft_content.json`, or `Timelines/`)."""
    d = os.path.abspath(os.path.expanduser(draft_dir))
    if not os.path.isdir(d):
        raise ValueError('CapCut draft folder not found: {}'.format(d))

    candidates = [
        os.path.join(d, 'draft_info.json'),
        os.path.join(d, 'draft_content.json'),
    ]

    # CapCut 7.x/8.x+ Timelines/<id>/ layout
    tl_root = os.path.join(d, 'Timelines')
    if os.path.isdir(tl_root):
        proj_meta = _safe_load_json(os.path.join(tl_root, 'project.json'))
        active_id = str((proj_meta or {}).get('main_timeline_id') or (proj_meta or {}).get('active_timeline_id') or '').strip()
        if active_id:
            for fn in ('draft_info.json', 'draft_content.json'):
                candidates.insert(0, os.path.join(tl_root, active_id, fn))
        try:
            for entry in sorted(os.scandir(tl_root), key=lambda e: e.name.lower()):
                if entry.is_dir():
                    candidates.append(os.path.join(entry.path, 'draft_info.json'))
                    candidates.append(os.path.join(entry.path, 'draft_content.json'))
        except Exception:
            pass

    best = None
    best_score = (-1, -1.0)
    seen = set()
    for cpath in candidates:
        norm = os.path.normcase(os.path.abspath(cpath))
        if norm in seen:
            continue
        seen.add(norm)
        data = _safe_load_json(cpath)
        if not data:
            continue
        if not isinstance(data.get('tracks'), list) and not isinstance(data.get('materials'), dict):
            continue
        seg_count = _count_timeline_segments(data)
        mtime = os.path.getmtime(cpath)
        score = (seg_count, mtime)
        if score > best_score:
            best_score = score
            best = (cpath, data)

    if not best:
        raise ValueError(
            'Could not find a readable unencrypted CapCut draft_info.json or draft_content.json in {}'.format(d)
        )
    return best


def read_draft_meta(draft_dir):
    meta_path = os.path.join(draft_dir, 'draft_meta_info.json')
    meta = _safe_load_json(meta_path) or {}
    name = str(meta.get('draft_name') or '').strip()
    mod_us = to_number(meta.get('tm_draft_modified'), 0.0)
    id_to_path = {}
    extra_items = []
    for bucket in (meta.get('draft_materials') or []):
        if not isinstance(bucket, dict):
            continue
        for item in (bucket.get('value') or []):
            if not isinstance(item, dict):
                continue
            mid = str(item.get('id') or '').strip()
            fp = str(item.get('file_Path') or item.get('file_path') or item.get('path') or '').strip()
            mtype = str(item.get('metetype') or item.get('type') or '').strip().lower()
            if mid and fp and mid not in id_to_path:
                id_to_path[mid] = fp
            if fp:
                extra_items.append({'id': mid, 'path': fp, 'metetype': mtype, 'name': item.get('extra_info') or os.path.basename(fp)})
    return {
        'name': name,
        'modifiedUs': mod_us,
        'idToPath': id_to_path,
        'extraItems': extra_items,
    }


def _build_draft_basename_index(draft_dir):
    index = {}
    skip_dirs = {'timelines', 'tmp', 'cache'}
    for cur, dirs, files in os.walk(draft_dir):
        dirs[:] = [dn for dn in dirs if not dn.startswith('.') and dn.lower() not in skip_dirs]
        for fn in files:
            low = fn.lower()
            if low not in index:
                index[low] = os.path.join(cur, fn)
    return index


def resolve_capcut_media_path(raw_path, draft_dir, basename_index=None):
    if not raw_path or not isinstance(raw_path, str):
        return None
    s = raw_path.strip()
    if not s:
        return None
    s = re.sub(r'##_draftpath_placeholder[^#]*##', draft_dir.replace('\\', '/'), s, flags=re.IGNORECASE)
    s = os.path.expanduser(s)
    if not os.path.isabs(s) and not re.match(r'^[a-zA-Z]:[/\\]', s):
        s = os.path.join(draft_dir, s.lstrip('/\\'))
    s = os.path.normpath(s)
    if os.path.isfile(s):
        return os.path.abspath(s)
    leaf = os.path.basename(s).lower()
    if leaf and basename_index and leaf in basename_index:
        cand = basename_index[leaf]
        if os.path.isfile(cand):
            return os.path.abspath(cand)
    return None


def _is_video_material(mat, resolved_or_raw_path):
    mtype = str(mat.get('type') or mat.get('metetype') or '').strip().lower()
    if mtype in ('photo', 'image', 'gif', 'sticker', 'text'):
        return False
    _, ext = os.path.splitext(str(resolved_or_raw_path or mat.get('path') or ''))
    ext = ext.lower()
    if ext in IMAGE_EXTS:
        return False
    if mtype in ('video', 'extract_video'):
        return True
    return ext in (NATIVE_VIDEO_EXTS | EXTRA_VIDEO_EXTS)


def _is_audio_material(mat, resolved_or_raw_path):
    mtype = str(mat.get('type') or mat.get('metetype') or '').strip().lower()
    _, ext = os.path.splitext(str(resolved_or_raw_path or mat.get('path') or ''))
    ext = ext.lower()
    if ext in IMAGE_EXTS:
        return False
    if mtype in ('audio', 'music', 'extract_music', 'sound', 'voice', 'video_audio'):
        return True
    return ext in (NATIVE_AUDIO_EXTS | EXTRA_AUDIO_EXTS | NATIVE_VIDEO_EXTS | EXTRA_VIDEO_EXTS)


def _collect_capcut_plan(draft_dir):
    draft_abs = os.path.abspath(os.path.expanduser(draft_dir))
    tl_path, data = locate_draft_timeline_json(draft_abs)
    meta = read_draft_meta(draft_abs)
    bindex = _build_draft_basename_index(draft_abs)

    materials = data.get('materials') if isinstance(data.get('materials'), dict) else {}
    tracks = data.get('tracks') if isinstance(data.get('tracks'), list) else []

    raw_videos = materials.get('videos') if isinstance(materials.get('videos'), list) else []
    raw_audios = materials.get('audios') if isinstance(materials.get('audios'), list) else []
    speeds_by_id = {
        str(sp.get('id')): sp
        for sp in (materials.get('speeds') or [])
        if isinstance(sp, dict) and sp.get('id')
    }

    skipped = {
        'transitions': len(materials.get('transitions') or []),
        'filters': len(materials.get('filters') or []),
        'effects': len(materials.get('video_effects') or []) + len(materials.get('effects') or []),
        'audioEffects': len(materials.get('audio_effects') or []) + len(materials.get('audio_fades') or []),
        'texts': len(materials.get('texts') or []),
        'stickers': len(materials.get('stickers') or []),
        'images': 0,
        'overlayVideoTracks': 0,
    }

    mat_info = {}  # capcut_material_id -> descriptor dict
    missing_files = []
    missing_seen = set()

    def record_missing(label, raw_p):
        key = str(raw_p or label)
        if key and key not in missing_seen:
            missing_seen.add(key)
            missing_files.append({'name': label, 'originalPath': raw_p or ''})

    # Collect video materials
    for mat in raw_videos:
        if not isinstance(mat, dict):
            continue
        mid = str(mat.get('id') or '').strip()
        raw_p = str(mat.get('path') or meta['idToPath'].get(mid) or '').strip()
        name = str(mat.get('material_name') or os.path.basename(raw_p or '') or mid or 'video')
        if not _is_video_material(mat, raw_p):
            skipped['images'] += 1
            continue
        resolved = resolve_capcut_media_path(raw_p, draft_abs, bindex)
        if not resolved:
            record_missing(name, raw_p)
            continue
        if mid:
            mat_info[mid] = {'id': mid, 'kind': 'video', 'path': resolved, 'name': name}

    # Collect audio materials
    for mat in raw_audios:
        if not isinstance(mat, dict):
            continue
        mid = str(mat.get('id') or '').strip()
        raw_p = str(mat.get('path') or meta['idToPath'].get(mid) or '').strip()
        name = str(mat.get('name') or mat.get('material_name') or os.path.basename(raw_p or '') or mid or 'audio')
        if not raw_p and not mid:
            continue
        resolved = resolve_capcut_media_path(raw_p, draft_abs, bindex)
        if not resolved:
            record_missing(name, raw_p)
            continue
        if mid:
            mat_info[mid] = {'id': mid, 'kind': 'audio', 'path': resolved, 'name': name}

    # Deduplicate all physical files to copy into gCut project sources/ (Rule 1)
    resources = []
    seen_realpaths = set()

    def register_resource(resolved_path, kind, display_name):
        rp = os.path.normcase(os.path.realpath(resolved_path))
        if rp in seen_realpaths:
            return
        seen_realpaths.add(rp)
        resources.append({'path': os.path.abspath(resolved_path), 'kind': kind, 'name': display_name or os.path.basename(resolved_path)})

    for desc in mat_info.values():
        register_resource(desc['path'], desc['kind'], desc['name'])

    # Also include unused media tracked in draft_meta_info.json
    for extra in meta['extraItems']:
        resolved = resolve_capcut_media_path(extra['path'], draft_abs, bindex)
        if not resolved:
            continue
        mtype = extra['metetype']
        _, ext = os.path.splitext(resolved)
        ext = ext.lower()
        if ext in IMAGE_EXTS or mtype in ('photo', 'image', 'gif'):
            continue
        if ext in (NATIVE_VIDEO_EXTS | EXTRA_VIDEO_EXTS):
            register_resource(resolved, 'video', extra['name'])
            if extra['id'] and extra['id'] not in mat_info:
                mat_info[extra['id']] = {'id': extra['id'], 'kind': 'video', 'path': resolved, 'name': extra['name']}
        elif ext in (NATIVE_AUDIO_EXTS | EXTRA_AUDIO_EXTS):
            register_resource(resolved, 'audio', extra['name'])
            if extra['id'] and extra['id'] not in mat_info:
                mat_info[extra['id']] = {'id': extra['id'], 'kind': 'audio', 'path': resolved, 'name': extra['name']}

    # Identify video track (main) and audio tracks, counting skipped special tracks
    video_tracks = []
    audio_tracks = []
    for tr in tracks:
        if not isinstance(tr, dict):
            continue
        ttype = str(tr.get('type') or '').strip().lower()
        segs = tr.get('segments') if isinstance(tr.get('segments'), list) else []
        if ttype == 'video':
            video_tracks.append(tr)
        elif ttype == 'audio':
            audio_tracks.append(tr)
        elif ttype in ('filter', 'adjust', 'lut'):
            skipped['filters'] += max(1, len(segs))
        elif ttype in ('effect', 'video_effect'):
            skipped['effects'] += max(1, len(segs))
        elif ttype == 'text':
            skipped['texts'] += max(1, len(segs))
        elif ttype == 'sticker':
            skipped['stickers'] += max(1, len(segs))

    # Main video track: prefer track with flag == 0 containing valid video segments
    main_video_track = None
    ordered_v_candidates = sorted(
        video_tracks,
        key=lambda tr: (0 if int(to_number(tr.get('flag'), 0)) == 0 else 1, -len(tr.get('segments') or [])),
    )
    for tr in ordered_v_candidates:
        has_valid_v = any(
            isinstance(s, dict) and (mat_info.get(str(s.get('material_id') or '')) or {}).get('kind') == 'video'
            for s in (tr.get('segments') or [])
        )
        if has_valid_v:
            if main_video_track is None:
                main_video_track = tr
            else:
                skipped['overlayVideoTracks'] += 1

    # Count per-segment fades/audio effects skipped on audio/video tracks
    for tr in (video_tracks + audio_tracks):
        for seg in (tr.get('segments') or []):
            if not isinstance(seg, dict):
                continue
            for ref in (seg.get('extra_material_refs') or []):
                ref_str = str(ref)
                if any(str(fx.get('id')) == ref_str for fx in (materials.get('audio_effects') or []) if isinstance(fx, dict)):
                    skipped['audioEffects'] += 1
                elif any(str(af.get('id')) == ref_str for af in (materials.get('audio_fades') or []) if isinstance(af, dict)):
                    skipped['audioEffects'] += 1

    proj_title = (
        meta['name']
        or str(data.get('name') or '').strip()
        or os.path.basename(draft_abs)
        or 'CapCut Import'
    )
    mtime_ts = meta['modifiedUs'] / 1e6 if meta['modifiedUs'] > 0 else os.path.getmtime(tl_path)

    return {
        'draftDir': draft_abs,
        'timelineFile': tl_path,
        'name': proj_title,
        'modifiedAt': iso_from_ts(mtime_ts),
        'mtime': mtime_ts,
        'matInfo': mat_info,
        'speedsById': speeds_by_id,
        'resources': resources,
        'mainVideoTrack': main_video_track,
        'audioTracks': audio_tracks,
        'missingFiles': missing_files,
        'skippedCounts': skipped,
    }


def inspect_capcut_draft(draft_dir):
    plan = _collect_capcut_plan(draft_dir)
    main_segs = (plan['mainVideoTrack'] or {}).get('segments') or []
    v_count = sum(
        1 for s in main_segs
        if isinstance(s, dict) and (plan['matInfo'].get(str(s.get('material_id') or '')) or {}).get('kind') == 'video'
    )
    a_count = sum(
        1
        for tr in plan['audioTracks']
        for s in (tr.get('segments') or [])
        if isinstance(s, dict) and str(s.get('material_id') or '') in plan['matInfo']
    )
    return {
        'draftDir': plan['draftDir'],
        'timelineFile': plan['timelineFile'],
        'name': plan['name'],
        'modifiedAt': plan['modifiedAt'],
        'totalResourceCount': len(plan['resources']),
        'resources': [{'name': r['name'], 'kind': r['kind'], 'path': r['path']} for r in plan['resources']],
        'videoSegmentCount': v_count,
        'audioSegmentCount': a_count,
        'missingFiles': plan['missingFiles'],
        'skippedCounts': plan['skippedCounts'],
    }


def list_capcut_drafts(custom_roots=None):
    roots = []
    if custom_roots:
        for r in (custom_roots if isinstance(custom_roots, list) else [custom_roots]):
            if r:
                roots.append(os.path.abspath(os.path.expanduser(str(r))))
    else:
        roots = get_default_capcut_roots()

    drafts = []
    seen_dirs = set()
    for root in roots:
        if not os.path.isdir(root):
            continue
        # Check if user pointed directly to a single draft folder rather than parent com.lveditor.draft
        direct_files = {os.path.join(root, 'draft_info.json'), os.path.join(root, 'draft_content.json')}
        if any(os.path.isfile(p) for p in direct_files) or os.path.isdir(os.path.join(root, 'Timelines')):
            candidates = [root]
        else:
            candidates = []
            try:
                for entry in os.scandir(root):
                    if entry.is_dir() and not entry.name.startswith('.'):
                        candidates.append(entry.path)
            except Exception:
                pass

        for cdir in candidates:
            norm = os.path.normcase(os.path.abspath(cdir))
            if norm in seen_dirs:
                continue
            seen_dirs.add(norm)
            try:
                summary = inspect_capcut_draft(cdir)
                drafts.append(summary)
            except Exception:
                pass

    drafts.sort(key=lambda d: d.get('modifiedAt') or '', reverse=True)
    return {'rootsChecked': roots, 'drafts': drafts}


# ---------------------------------------------------------------------------
# Strict 4-Rule Conversion Engine -> Standalone gCut Project
# ---------------------------------------------------------------------------

def _is_track_muted(track):
    if not isinstance(track, dict):
        return False
    if bool(track.get('is_mute')):
        return True
    return (int(to_number(track.get('attribute'), 0)) & 1) != 0


def _compute_segment_speed(seg, speeds_by_id):
    src_tr = seg.get('source_timerange') if isinstance(seg.get('source_timerange'), dict) else {}
    tgt_tr = seg.get('target_timerange') if isinstance(seg.get('target_timerange'), dict) else {}
    src_us = to_number(src_tr.get('duration'), 0.0)
    tgt_us = to_number(tgt_tr.get('duration'), 0.0)
    if src_us > 1000 and tgt_us > 1000:
        ratio = src_us / tgt_us
        if abs(ratio - 1.0) > 0.02:
            return round(max(0.25, min(4.0, ratio)), 4)

    raw_sp = to_number(seg.get('speed'), 1.0)
    if abs(raw_sp - 1.0) > 0.02:
        return round(max(0.25, min(4.0, raw_sp)), 4)

    for ref in (seg.get('extra_material_refs') or []):
        sp_obj = speeds_by_id.get(str(ref))
        if sp_obj and abs(to_number(sp_obj.get('speed'), 1.0) - 1.0) > 0.02:
            return round(max(0.25, min(4.0, to_number(sp_obj.get('speed'), 1.0))), 4)
    return 1.0


def _create_black_gap_source(ffmpeg_bin, ffprobe_bin, sources_dir, cache_dir, proj_id, gap_index, gap_frames):
    dest_path = get_unique_dest_path(sources_dir, '_capcut_gap_{}.mp4'.format(gap_index))
    dur_sec = max(1, int(gap_frames)) / float(FPS)
    res = subprocess.run(
        [
            ffmpeg_bin,
            '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=24:d={:.6f}'.format(dur_sec + 0.05),
            '-frames:v', str(int(gap_frames)),
            '-r', '24', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
            '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            dest_path,
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=60,
        check=False,
    )
    if res.returncode != 0 or not os.path.isfile(dest_path):
        raise RuntimeError('Failed to create timeline gap filler: {}'.format(res.stderr.decode('utf-8', errors='replace')))
    src_obj = inspect_and_cache_source(ffmpeg_bin, ffprobe_bin, cache_dir, proj_id, dest_path, os.path.basename(dest_path), 'copied')
    src_obj['totalFrames'] = max(src_obj['totalFrames'], int(gap_frames))
    return src_obj


def _extract_a0_source(ffmpeg_bin, ffprobe_bin, sources_dir, cache_dir, proj_id, video_source, a0_cache):
    vid_id = video_source['id']
    if vid_id in a0_cache:
        return a0_cache[vid_id], False
    stem, _ = os.path.splitext(os.path.basename(video_source.get('name') or 'audio'))
    desired_name = (sanitize_filename_component(stem).strip() or 'audio') + '.m4a'
    dest_m4a = get_unique_dest_path(sources_dir, desired_name)
    res = subprocess.run(
        [
            ffmpeg_bin,
            '-y', '-hide_banner', '-loglevel', 'error',
            '-i', video_source['path'],
            '-vn', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
            '-movflags', '+faststart',
            dest_m4a,
        ],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=300,
        check=False,
    )
    if res.returncode != 0 or not os.path.isfile(dest_m4a):
        raise RuntimeError('Failed to extract A0 audio from {}: {}'.format(
            video_source['name'], res.stderr.decode('utf-8', errors='replace')
        ))
    a0_src = inspect_and_cache_source(ffmpeg_bin, ffprobe_bin, cache_dir, proj_id, dest_m4a, os.path.basename(dest_m4a), 'copied')
    a0_cache[vid_id] = a0_src
    return a0_src, True


def _map_frame_with_anchors(orig_start_f, anchors):
    if not anchors:
        return max(0, orig_start_f)
    best_delta = 0
    for cap_f, gcut_f in anchors:
        if orig_start_f >= cap_f:
            best_delta = gcut_f - cap_f
        else:
            break
    return max(0, orig_start_f + best_delta)


def import_capcut_draft(draft_dir, project_name=None, preserve_gaps=True, projects_root=None):
    ffmpeg_bin = find_binary('ffmpeg')
    ffprobe_bin = find_binary('ffprobe')
    if not ffmpeg_bin or not ffprobe_bin:
        raise RuntimeError('FFmpeg and FFprobe are required to import CapCut projects into gCut.')

    plan = _collect_capcut_plan(draft_dir)
    proj_root = os.path.abspath(os.path.expanduser(projects_root)) if projects_root else get_default_projects_root()
    proj_id = generate_project_id()
    proj_dir = os.path.join(proj_root, proj_id)
    sources_dir = os.path.join(proj_dir, 'sources')
    cache_dir = os.path.join(proj_dir, 'cache')
    exports_dir = os.path.join(proj_dir, 'exports')
    json_file = os.path.join(proj_dir, 'project.json')

    final_name = (project_name or '').strip() or '{} (CapCut)'.format(plan['name'])
    project = make_default_project(proj_id, final_name)
    warnings = []

    try:
        os.makedirs(sources_dir, exist_ok=True)
        os.makedirs(cache_dir, exist_ok=True)
        os.makedirs(exports_dir, exist_ok=True)

        # Rule 1: Copy (or transcode non-native formats into) all resources
        copied_by_realpath = {}
        copied_sources_info = []

        for res_item in plan['resources']:
            src_path = res_item['path']
            rp = os.path.normcase(os.path.realpath(src_path))
            if rp in copied_by_realpath:
                continue
            orig_base = os.path.basename(src_path)
            _, ext = os.path.splitext(orig_base)
            ext_low = ext.lower()

            if ext_low in ALL_NATIVE_EXTS:
                dest_path = get_unique_dest_path(sources_dir, orig_base)
                shutil.copy2(src_path, dest_path)
            elif res_item['kind'] == 'video':
                stem, _ = os.path.splitext(orig_base)
                dest_path = get_unique_dest_path(sources_dir, (stem or 'video') + '.mp4')
                conv = subprocess.run(
                    [
                        ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                        '-i', src_path, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18',
                        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart',
                        dest_path,
                    ],
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600, check=False,
                )
                if conv.returncode != 0:
                    warnings.append('Failed to convert video {}: {}'.format(orig_base, conv.stderr.decode('utf-8', errors='replace')[:200]))
                    continue
            else:
                stem, _ = os.path.splitext(orig_base)
                dest_path = get_unique_dest_path(sources_dir, (stem or 'audio') + '.m4a')
                conv = subprocess.run(
                    [
                        ffmpeg_bin, '-y', '-hide_banner', '-loglevel', 'error',
                        '-i', src_path, '-vn', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2',
                        '-movflags', '+faststart', dest_path,
                    ],
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300, check=False,
                )
                if conv.returncode != 0:
                    warnings.append('Failed to convert audio {}: {}'.format(orig_base, conv.stderr.decode('utf-8', errors='replace')[:200]))
                    continue

            src_obj = inspect_and_cache_source(ffmpeg_bin, ffprobe_bin, cache_dir, proj_id, dest_path, os.path.basename(dest_path), 'copied')
            project['sources'].append(src_obj)
            copied_by_realpath[rp] = src_obj
            copied_sources_info.append({'name': src_obj['name'], 'mediaType': src_obj['mediaType'], 'sourceId': src_obj['id']})

        def source_for_material_id(mid):
            desc = plan['matInfo'].get(str(mid or ''))
            if not desc:
                return None
            return copied_by_realpath.get(os.path.normcase(os.path.realpath(desc['path'])))

        # Rule 2: Add all main-track video clips to VID (track1) with trims + Rule 3 A0 extraction/sync
        main_v_track = plan['mainVideoTrack']
        v_track_muted = _is_track_muted(main_v_track)
        raw_v_segs = [
            s for s in ((main_v_track or {}).get('segments') or [])
            if isinstance(s, dict) and isinstance(s.get('target_timerange'), dict)
        ]
        raw_v_segs.sort(key=lambda s: to_number(s['target_timerange'].get('start'), 0.0))

        cursor_frame = 0
        gap_count = 0
        a0_cache = {}
        pack_anchors = []

        for seg in raw_v_segs:
            v_src = source_for_material_id(seg.get('material_id'))
            if not v_src or v_src.get('mediaType') != 'video':
                continue
            src_tr = seg.get('source_timerange') if isinstance(seg.get('source_timerange'), dict) else {}
            tgt_tr = seg['target_timerange']

            cap_start_f = max(0, js_round((to_number(tgt_tr.get('start'), 0.0) / 1e6) * FPS))
            src_start_f = max(0, js_round((to_number(src_tr.get('start'), 0.0) / 1e6) * FPS))
            src_dur_us = to_number(src_tr.get('duration'), 0.0) or to_number(tgt_tr.get('duration'), 0.0)
            src_span_f = max(1, js_round((src_dur_us / 1e6) * FPS))

            max_f = max(1, int(v_src['totalFrames']))
            in_frame = min(src_start_f, max_f - 1)
            out_frame = min(max_f, in_frame + src_span_f)
            if out_frame <= in_frame:
                out_frame = min(max_f, in_frame + 1)
                if out_frame <= in_frame:
                    in_frame = max(0, out_frame - 1)

            speed = _compute_segment_speed(seg, plan['speedsById'])
            clip_dur_f = get_post_speed_duration_frames(in_frame, out_frame, speed)

            if preserve_gaps and (cap_start_f - cursor_frame) >= 2:
                gap_frames = cap_start_f - cursor_frame
                gap_count += 1
                gap_src = _create_black_gap_source(ffmpeg_bin, ffprobe_bin, sources_dir, cache_dir, proj_id, gap_count, gap_frames)
                project['sources'].append(gap_src)
                project['tracks']['track1'].append({
                    'id': generate_id('clip', 6),
                    'sourceId': gap_src['id'],
                    'inFrame': 0,
                    'outFrame': gap_frames,
                    'timelineStartFrame': cursor_frame,
                    'volume': 0.0,
                    'speed': 1.0,
                    'reversed': False,
                    'mirrored': False,
                    'exposure': 0,
                    'saturation': 0,
                    'contrast': 0,
                    'hue': 0,
                    'red': 0,
                    'green': 0,
                    'blue': 0,
                    'fadeInSec': 0.0,
                    'fadeOutSec': 0.0,
                })
                cursor_frame += gap_frames

            pack_anchors.append((cap_start_f, cursor_frame))
            seg_vol = max(0.0, min(2.0, to_number(seg.get('volume'), 1.0)))
            seg_muted = bool(seg.get('is_mute')) or v_track_muted or (seg_vol <= 0.0001)

            v_clip_id = generate_id('clip', 6)
            project['tracks']['track1'].append({
                'id': v_clip_id,
                'sourceId': v_src['id'],
                'inFrame': in_frame,
                'outFrame': out_frame,
                'timelineStartFrame': cursor_frame,
                'volume': 1.0,
                'speed': speed,
                'reversed': False,
                'mirrored': False,
                'exposure': 0,
                'saturation': 0,
                'contrast': 0,
                'hue': 0,
                'red': 0,
                'green': 0,
                'blue': 0,
                'fadeInSec': 0.0,
                'fadeOutSec': 0.0,
            })

            if v_src.get('hasAudio'):
                a0_src, is_new_a0 = _extract_a0_source(ffmpeg_bin, ffprobe_bin, sources_dir, cache_dir, proj_id, v_src, a0_cache)
                if is_new_a0:
                    project['sources'].append(a0_src)
                max_a_f = max(1, int(a0_src['totalFrames']))
                a_in = min(in_frame, max_a_f - 1)
                a_out = min(max_a_f, max(a_in + 1, out_frame))
                project['tracks']['track0'].append({
                    'id': generate_id('clip', 6),
                    'sourceId': a0_src['id'],
                    'inFrame': a_in,
                    'outFrame': a_out,
                    'timelineStartFrame': cursor_frame,
                    'linkedVideoClipId': v_clip_id,
                    'volume': round(seg_vol, 3) if not seg_muted else 1.0,
                    'speed': speed,
                    'reversed': False,
                    'mirrored': False,
                    'fadeInSec': 0.0,
                    'fadeOutSec': 0.0,
                    'muted': seg_muted,
                })

            cursor_frame += clip_dur_f

        # Rule 3 (Part B): Separate CapCut audio tracks -> A1 (track2), A2 (track3), A3 (track4) synced cleanly
        def can_fit_on_lane(lane_clips, start_f, dur_f):
            end_f = start_f + dur_f
            for ex in lane_clips:
                ex_s = int(ex['timelineStartFrame'])
                ex_d = get_post_speed_duration_frames(ex['inFrame'], ex['outFrame'], ex.get('speed', 1.0))
                if start_f < (ex_s + ex_d) and end_f > ex_s:
                    return False
            return True

        overflow_warned = False
        for tr_idx, a_tr in enumerate(plan['audioTracks']):
            a_track_muted = _is_track_muted(a_tr)
            segs = [s for s in (a_tr.get('segments') or []) if isinstance(s, dict) and isinstance(s.get('target_timerange'), dict)]
            segs.sort(key=lambda s: to_number(s['target_timerange'].get('start'), 0.0))
            preferred_idx = min(tr_idx, len(MANUAL_AUDIO_TRACK_KEYS) - 1)

            for seg in segs:
                a_src = source_for_material_id(seg.get('material_id'))
                if not a_src:
                    continue
                if not a_src.get('hasAudio'):
                    warnings.append('Skipped audio segment referencing silent file: {}'.format(a_src['name']))
                    continue
                src_tr = seg.get('source_timerange') if isinstance(seg.get('source_timerange'), dict) else {}
                tgt_tr = seg['target_timerange']

                cap_start_f = max(0, js_round((to_number(tgt_tr.get('start'), 0.0) / 1e6) * FPS))
                timeline_start_f = cap_start_f if preserve_gaps else _map_frame_with_anchors(cap_start_f, pack_anchors)
                src_start_f = max(0, js_round((to_number(src_tr.get('start'), 0.0) / 1e6) * FPS))
                src_dur_us = to_number(src_tr.get('duration'), 0.0) or to_number(tgt_tr.get('duration'), 0.0)
                src_span_f = max(1, js_round((src_dur_us / 1e6) * FPS))

                max_f = max(1, int(a_src['totalFrames']))
                in_frame = min(src_start_f, max_f - 1)
                out_frame = min(max_f, in_frame + src_span_f)
                if out_frame <= in_frame:
                    out_frame = min(max_f, in_frame + 1)

                speed = _compute_segment_speed(seg, plan['speedsById'])
                dur_f = get_post_speed_duration_frames(in_frame, out_frame, speed)
                seg_vol = max(0.0, min(2.0, to_number(seg.get('volume'), 1.0)))
                seg_muted = bool(seg.get('is_mute')) or a_track_muted or (seg_vol <= 0.0001)

                chosen_key = None
                probe_order = [MANUAL_AUDIO_TRACK_KEYS[preferred_idx]] + [
                    k for idx_k, k in enumerate(MANUAL_AUDIO_TRACK_KEYS) if idx_k != preferred_idx
                ]
                for cand_key in probe_order:
                    if can_fit_on_lane(project['tracks'][cand_key], timeline_start_f, dur_f):
                        chosen_key = cand_key
                        break
                if chosen_key is None:
                    chosen_key = MANUAL_AUDIO_TRACK_KEYS[-1]
                    if not overflow_warned:
                        warnings.append('More than 3 overlapping audio lanes detected; stacked extra audio onto A3 (track4).')
                        overflow_warned = True

                project['tracks'][chosen_key].append({
                    'id': generate_id('clip', 6),
                    'sourceId': a_src['id'],
                    'inFrame': in_frame,
                    'outFrame': out_frame,
                    'timelineStartFrame': timeline_start_f,
                    'volume': round(seg_vol, 3) if not seg_muted else 1.0,
                    'speed': speed,
                    'reversed': False,
                    'mirrored': False,
                    'fadeInSec': 0.0,
                    'fadeOutSec': 0.0,
                    'muted': seg_muted,
                })

        # Rule 4: Explicitly guarantee zero effects, filters, or transitions
        project['transitions'] = []
        project['filters'] = []
        write_project_json_atomic(json_file, project)

        separate_audio_count = sum(len(project['tracks'][tk]) for tk in MANUAL_AUDIO_TRACK_KEYS)
        return {
            'ok': True,
            'projectId': proj_id,
            'projectName': final_name,
            'projectDir': proj_dir,
            'projectJsonPath': json_file,
            'preserveGaps': bool(preserve_gaps),
            'copiedSourcesCount': len(copied_sources_info),
            'totalSourcesCount': len(project['sources']),
            'copiedSources': copied_sources_info,
            'videoClipsCount': len(project['tracks']['track1']) - gap_count,
            'gapClipsAdded': gap_count,
            'a0ClipsCount': len(project['tracks']['track0']),
            'audioClipsCount': separate_audio_count,
            'missingFiles': plan['missingFiles'],
            'skippedCounts': plan['skippedCounts'],
            'warnings': warnings,
        }
    except Exception:
        if os.path.isdir(proj_dir):
            shutil.rmtree(proj_dir, ignore_errors=True)
        raise


# ---------------------------------------------------------------------------
# Standalone Selector Web UI & HTTP Server
# ---------------------------------------------------------------------------

STANDALONE_HTML = r"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CapCut -> gCut Importer (Standalone)</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #131314;
      --surface: #1e1f20;
      --elev: #282a2c;
      --border: #3c4043;
      --text: #e3e3e3;
      --muted: #9aa0a6;
      --blue: #8ab4f8;
      --green: #81c995;
      --amber: #fdd663;
      --red: #f28b82;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg); color: var(--text); padding: 20px; line-height: 1.45;
    }
    .wrap { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    header {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px;
      padding: 14px 18px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
    }
    h1 { margin: 0; font-size: 19px; }
    .sub { color: var(--muted); font-size: 13px; margin-top: 2px; }
    .bar {
      display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 16px;
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
    }
    input[type="text"] {
      flex: 1 1 300px; padding: 8px 11px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--elev); color: var(--text); font-size: 13px;
    }
    button {
      padding: 8px 13px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--elev); color: var(--text); cursor: pointer; font-size: 13px; font-weight: 600;
    }
    button:hover:not(:disabled) { border-color: var(--blue); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary { background: var(--blue); color: #131314; border-color: var(--blue); }
    button.danger { color: var(--red); }
    .grid { display: grid; grid-template-columns: 360px 1fr; gap: 16px; align-items: start; }
    @media (max-width: 860px) { .grid { grid-template-columns: 1fr; } }
    .panel {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .draft-list { display: flex; flex-direction: column; gap: 8px; max-height: 540px; overflow-y: auto; }
    .draft-item {
      padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border);
      background: var(--elev); cursor: pointer; text-align: left; width: 100%;
    }
    .draft-item.active { border-color: var(--blue); background: rgba(138, 180, 248, 0.14); }
    .draft-name { font-weight: 600; font-size: 14px; }
    .draft-meta { font-size: 11.5px; color: var(--muted); margin-top: 3px; word-break: break-all; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .stat { padding: 9px; border-radius: 10px; background: var(--elev); border: 1px solid var(--border); }
    .stat strong { display: block; font-size: 18px; color: var(--blue); }
    .stat span { font-size: 11.5px; color: var(--muted); }
    .box { padding: 10px 12px; border-radius: 10px; background: var(--elev); border: 1px solid var(--border); font-size: 12.5px; }
    .box.warn { border-color: rgba(253, 214, 99, 0.5); color: var(--amber); }
    .box.ok { border-color: rgba(129, 201, 149, 0.5); color: var(--green); }
    .box.err { border-color: rgba(242, 139, 130, 0.5); color: var(--red); }
    .res-list { max-height: 150px; overflow-y: auto; font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; color: var(--muted); }
    label.chk { display: flex; gap: 8px; align-items: center; font-size: 13px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>CapCut &rarr; gCut Project Importer</h1>
        <div class="sub">Standalone converter: copies media, keeps video trims &amp; synced audio, strips all effects/filters/transitions.</div>
      </div>
      <button id="quitBtn" class="danger" type="button">Quit Importer</button>
    </header>

    <div class="bar">
      <input id="rootPathInput" type="text" placeholder="~/Movies/CapCut/User Data/Projects/com.lveditor.draft" />
      <button id="loadRootBtn" type="button">Scan Path</button>
      <button id="pickRootBtn" type="button">Browse Projects Root...</button>
      <button id="pickDraftBtn" type="button">Pick Draft Folder...</button>
    </div>

    <div class="grid">
      <div class="panel">
        <strong>Detected CapCut Drafts</strong>
        <div id="draftList" class="draft-list">Loading...</div>
      </div>

      <div class="panel" id="detailPanel">
        <strong>Selected Project Inspection</strong>
        <div id="detailBody" class="box">Select a CapCut draft on the left (or click "Pick Draft Folder...").</div>
      </div>
    </div>
  </div>

  <script>
    let selectedDraftDir = null;
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

    async function api(url, opts = {}) {
      const res = await fetch(url, opts);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data;
    }

    async function loadDrafts(rootPath = '') {
      const listEl = document.getElementById('draftList');
      listEl.textContent = 'Scanning...';
      try {
        const qs = rootPath ? `?root=${encodeURIComponent(rootPath)}` : '';
        const data = await api(`/api/drafts${qs}`);
        const inputEl = document.getElementById('rootPathInput');
        if (!inputEl.value && data.rootsChecked?.length) inputEl.value = data.rootsChecked[0];
        listEl.innerHTML = '';
        if (!data.drafts || !data.drafts.length) {
          listEl.innerHTML = '<div class="box">No CapCut draft_info.json / draft_content.json found here. Use Browse or Pick Draft Folder above.</div>';
          return;
        }
        for (const d of data.drafts) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'draft-item' + (selectedDraftDir === d.draftDir ? ' active' : '');
          btn.innerHTML = `<div class="draft-name">${esc(d.name)}</div>
            <div class="draft-meta">${d.videoSegmentCount} videos &bull; ${d.audioSegmentCount} audio &bull; ${d.totalResourceCount} media</div>
            <div class="draft-meta">${esc(d.draftDir)}</div>`;
          btn.onclick = () => inspectDraft(d.draftDir);
          listEl.appendChild(btn);
        }
      } catch (e) {
        listEl.innerHTML = `<div class="box err">${esc(e.message)}</div>`;
      }
    }

    async function inspectDraft(draftDir) {
      selectedDraftDir = draftDir;
      document.querySelectorAll('.draft-item').forEach((el) => el.classList.remove('active'));
      const body = document.getElementById('detailBody');
      body.innerHTML = 'Inspecting CapCut draft...';
      try {
        const info = await api(`/api/inspect?draft=${encodeURIComponent(draftDir)}`);
        const sk = info.skippedCounts || {};
        body.outerHTML = `<div id="detailBody" style="display:flex;flex-direction:column;gap:10px;">
          <div class="stats">
            <div class="stat"><strong>${info.totalResourceCount}</strong><span>Resources to Copy</span></div>
            <div class="stat"><strong>${info.videoSegmentCount}</strong><span>Main Videos (Trimmed)</span></div>
            <div class="stat"><strong>${info.audioSegmentCount}</strong><span>Separate Audio Clips</span></div>
            <div class="stat"><strong>${(info.missingFiles || []).length}</strong><span>Missing Files</span></div>
          </div>
          <label style="font-size:13px;">New gCut Project Name
            <input id="newProjName" type="text" style="width:100%;margin-top:4px;" value="${esc(info.name + ' (CapCut)')}" />
          </label>
          <label class="chk">
            <input id="preserveGapsChk" type="checkbox" checked />
            <span>Preserve CapCut timeline gaps (keeps all audio synced at exact original timestamps)</span>
          </label>
          <div class="box">
            <strong>Stripped per Rule 4 (Not Imported):</strong>
            Transitions (${sk.transitions || 0}), Filters (${sk.filters || 0}), Video Effects (${sk.effects || 0}),
            Audio Effects/Fades (${sk.audioEffects || 0}), Texts (${sk.texts || 0}), Stickers (${sk.stickers || 0}),
            Photos/Images (${sk.images || 0}), Overlay Video Tracks (${sk.overlayVideoTracks || 0}).
          </div>
          ${info.missingFiles?.length ? `<div class="box warn"><strong>Missing source files on disk (will be skipped):</strong><br/>${info.missingFiles.map(m => esc(m.name + ' -> ' + m.originalPath)).join('<br/>')}</div>` : ''}
          <div class="box"><strong>Media Files Found:</strong><div class="res-list">${(info.resources || []).map(r => esc(`[${r.kind}] ${r.name}`)).join('<br/>') || 'None'}</div></div>
          <button id="runImportBtn" class="primary" type="button">Import into New gCut Project</button>
          <div id="importResultBox"></div>
        </div>`;

        document.getElementById('runImportBtn').onclick = async () => {
          const btn = document.getElementById('runImportBtn');
          const resBox = document.getElementById('importResultBox');
          btn.disabled = true;
          btn.textContent = 'Copying media & building gCut project...';
          resBox.innerHTML = '';
          try {
            const res = await api('/api/import', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                draftDir,
                projectName: document.getElementById('newProjName').value,
                preserveGaps: document.getElementById('preserveGapsChk').checked,
              }),
            });
            resBox.innerHTML = `<div class="box ok">
              <strong>Imported successfully!</strong><br/>
              Project: <b>${esc(res.projectName)}</b> (<code>${esc(res.projectId)}</code>)<br/>
              Copied media: ${res.copiedSourcesCount} resources &bull; Videos on VID: ${res.videoClipsCount} (gaps: ${res.gapClipsAdded}) &bull; Synced A0: ${res.a0ClipsCount} &bull; Audio A1-A3: ${res.audioClipsCount}<br/>
              Saved: <code>${esc(res.projectJsonPath)}</code><br/>
              <em>Launch gCut (<code>./start.command</code>) and open Projects Hub to edit your imported project.</em>
            </div>`;
          } catch (e) {
            resBox.innerHTML = `<div class="box err">${esc(e.message)}</div>`;
          } finally {
            btn.disabled = false;
            btn.textContent = 'Import into New gCut Project';
          }
        };
      } catch (e) {
        body.innerHTML = `<div class="box err">${esc(e.message)}</div>`;
      }
    }

    document.getElementById('loadRootBtn').onclick = () => loadDrafts(document.getElementById('rootPathInput').value.trim());
    document.getElementById('pickRootBtn').onclick = async () => {
      try {
        const res = await api('/api/pick-folder', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ mode: 'root' }) });
        if (res.path) {
          document.getElementById('rootPathInput').value = res.path;
          loadDrafts(res.path);
        }
      } catch (e) { alert(e.message); }
    };
    document.getElementById('pickDraftBtn').onclick = async () => {
      try {
        const res = await api('/api/pick-folder', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ mode: 'draft' }) });
        if (res.path) inspectDraft(res.path);
      } catch (e) { alert(e.message); }
    };
    document.getElementById('quitBtn').onclick = async () => {
      try { await fetch('/api/shutdown', { method: 'POST' }); } catch {}
      document.body.innerHTML = '<div style="padding:40px;text-align:center;"><h2>CapCut Importer Stopped</h2><p>You may close this browser tab.</p></div>';
    };

    loadDrafts();
  </script>
</body>
</html>
"""


def _pick_mac_folder(prompt_text):
    if sys.platform != 'darwin':
        return {'supported': False, 'error': 'Native Finder folder dialog is available on macOS only; enter the path manually.'}
    esc_prompt = prompt_text.replace('\\', '\\\\').replace('"', '\\"')
    res = subprocess.run(
        ['osascript', '-e', 'POSIX path of (choose folder with prompt "{}")'.format(esc_prompt)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=120,
        check=False,
    )
    if res.returncode == 0:
        return {'supported': True, 'path': res.stdout.decode('utf-8', errors='replace').strip().rstrip('/') or '/'}
    err = res.stderr.decode('utf-8', errors='replace').strip()
    if '-128' in err or 'cancel' in err.lower():
        return {'supported': True, 'path': None}
    return {'supported': True, 'error': err or 'Folder picker canceled'}


class CapCutImporterHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, format, *args):
        pass

    def _send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self):
        length = int(self.headers.get('Content-Length', '0') or '0')
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode('utf-8'))

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        req_path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if req_path == '/':
            body = STANDALONE_HTML.encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)
            return

        if req_path == '/api/health':
            return self._send_json(200, {'ok': True, 'tool': 'capcut_importer'})

        if req_path == '/api/drafts':
            root = (query.get('root') or [''])[0].strip() or None
            return self._send_json(200, list_capcut_drafts(root))

        if req_path == '/api/inspect':
            draft = (query.get('draft') or [''])[0].strip()
            if not draft:
                return self._send_json(400, {'error': 'Missing draft parameter'})
            try:
                return self._send_json(200, inspect_capcut_draft(draft))
            except Exception as exc:
                return self._send_json(400, {'error': str(exc)})

        return self._send_json(404, {'error': 'Not found'})

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        req_path = parsed.path

        if req_path == '/api/pick-folder':
            body = self._read_json()
            mode = str(body.get('mode') or 'draft')
            prompt = 'Select a single CapCut project draft folder' if mode == 'draft' else 'Select CapCut Projects folder (com.lveditor.draft)'
            res = _pick_mac_folder(prompt)
            return self._send_json(200 if not res.get('error') else 400, res)

        if req_path == '/api/import':
            try:
                body = self._read_json()
                draft_dir = str(body.get('draftDir') or '').strip()
                if not draft_dir:
                    return self._send_json(400, {'error': 'draftDir is required'})
                proj_name = body.get('projectName')
                preserve_gaps = bool(body.get('preserveGaps', True))
                result = import_capcut_draft(draft_dir, project_name=proj_name, preserve_gaps=preserve_gaps)
                return self._send_json(200, result)
            except Exception as exc:
                return self._send_json(400, {'error': str(exc)})

        if req_path == '/api/shutdown':
            self._send_json(200, {'ok': True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return

        return self._send_json(404, {'error': 'Not found'})


class _ImporterHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _pick_free_port(preferred):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(('127.0.0.1', preferred))
            return preferred
    except OSError:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(('127.0.0.1', 0))
            return s.getsockname()[1]


def main():
    parser = argparse.ArgumentParser(description='Standalone CapCut -> gCut Project Importer')
    parser.add_argument('--list', action='store_true', help='List detected CapCut drafts and exit')
    parser.add_argument('--drafts-dir', help='Custom CapCut drafts root folder')
    parser.add_argument('--draft', help='Path to a specific CapCut draft folder to import immediately')
    parser.add_argument('--name', help='Optional custom gCut project name')
    parser.add_argument('--close-gaps', action='store_true', help='Pack video clips without gap fillers (still shifts audio sync)')
    parser.add_argument('--projects-root', help='Override target gCut projects directory')
    parser.add_argument('--port', type=int, default=3477, help='Port for standalone web selector UI (default 3477)')
    parser.add_argument('--no-open', action='store_true', help='Do not open browser automatically in UI mode')
    args = parser.parse_args()

    if args.list:
        res = list_capcut_drafts(args.drafts_dir)
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return 0

    if args.draft:
        res = import_capcut_draft(
            args.draft,
            project_name=args.name,
            preserve_gaps=not args.close_gaps,
            projects_root=args.projects_root,
        )
        print(json.dumps(res, indent=2, ensure_ascii=False))
        return 0

    port = _pick_free_port(args.port)
    srv = _ImporterHTTPServer(('127.0.0.1', port), CapCutImporterHandler)
    url = 'http://127.0.0.1:{}'.format(port)
    print('CapCut -> gCut Importer running at {}'.format(url), flush=True)
    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
