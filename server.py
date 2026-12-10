#!/usr/bin/env python3
"""
gCut — Zero-dependency Python 3 Backend (Standard Library Only)

Compatible with macOS built-in Python 3.9–3.13+ (no pip, no third-party packages).
Drop-in API & FFmpeg export parity with server.js.
"""

import array
import copy
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import mimetypes
import os
import re
import secrets
import shutil
import queue
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import zipfile

# ---------------------------------------------------------------------------
# Configuration & Paths
# ---------------------------------------------------------------------------

PORT = int(os.environ.get('PORT', '3456') or '3456')
FPS = 24
SAMPLE_RATE = 48000
MAX_IMPORT_BATCH = 10
MAX_PNG_CONVERT_BATCH = 50
MAX_JSON_BODY_BYTES = 25 * 1024 * 1024
ALLOWED_EXTENSIONS = {'.mp4', '.mov', '.mkv', '.wav', '.mp3', '.m4a'}
VIDEO_EXTENSIONS = {'.mp4', '.mov', '.mkv'}
MANUAL_AUDIO_TRACK_KEYS = ('track2', 'track3', 'track4')
AUDIO_TRACK_KEYS = ('track0', 'track2', 'track3', 'track4')
ALL_TRACK_KEYS = ('track1', 'track0', 'track2', 'track3', 'track4')
FADE_TRANSITIONS = ('fade_black', 'fade_white')
SLIDE_TRANSITIONS = ('slide_left', 'slide_right', 'slide_up', 'slide_down')
ALLOWED_TRACK_TRANSITIONS = {
    'transform',
    'fade_black',
    'fade_white',
    'slide_left',
    'slide_right',
    'slide_up',
    'slide_down',
    'fast_forward',
    'fast_backward',
}
ALLOWED_VIDEO_FILTERS = {'fog', 'sepia', 'bw'}
ALLOWED_EXPORT_RESOLUTIONS = {'1920x1080', '1280x720', '2560x1440', '3840x2160'}
ALLOWED_AUDIO_BITRATES = {'128k', '192k', '256k', '320k'}
ALLOWED_TARGET_FPS = {24, 48}
ALLOWED_INTERP_ENGINES = {'ffmpeg', 'rife'}
DEFAULT_RIFE_CHUNK_FRAMES = 72
ZIP_STORED_EXTENSIONS = {'.mp4', '.mov', '.mkv', '.m4a', '.mp3', '.jpg', '.jpeg', '.png', '.webp'}
GITHUB_REPO_URL = 'https://github.com/archpawell/gCut.git'
REMOTE_VERSION_URL = 'https://raw.githubusercontent.com/archpawell/gCut/main/version.json'

project_write_lock = threading.Lock()
audio_extract_jobs_lock = threading.Lock()
audio_extract_jobs = {}
interp_jobs_lock = threading.Lock()
interp_jobs = {}
interp_queue = queue.Queue()
interp_worker_started = False

APP_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(APP_DIR, 'public')
VERSION_FILE = os.path.join(APP_DIR, 'version.json')


def load_local_version_info():
    default_info = {
        'version': '1.4.1',
        'scheme': {'tiny': '+0.0.1', 'minor': '+0.1.0', 'major': '+1.0.0'},
        'changelog': [],
    }
    try:
        if os.path.isfile(VERSION_FILE):
            with open(VERSION_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                ver = str(data.get('version') or '1.4.1').lstrip('vV').strip() or '1.4.1'
                scheme = data.get('scheme') if isinstance(data.get('scheme'), dict) else default_info['scheme']
                changelog = data.get('changelog') if isinstance(data.get('changelog'), list) else []
                return {'version': ver, 'scheme': scheme, 'changelog': changelog}
    except Exception:
        pass
    return default_info


def parse_semver_tuple(version_str):
    s = str(version_str or '').strip().lstrip('vV')
    nums = []
    for part in s.split('.')[:3]:
        m = re.match(r'^(\d+)', part.strip())
        nums.append(int(m.group(1)) if m else 0)
    while len(nums) < 3:
        nums.append(0)
    return (nums[0], nums[1], nums[2])


def is_newer_version(remote_version, local_version):
    if not remote_version or not isinstance(remote_version, str):
        return False
    return parse_semver_tuple(remote_version) > parse_semver_tuple(local_version)


def check_remote_update(remote_url=None, timeout_sec=5):
    local_info = load_local_version_info()
    current_ver = local_info['version']
    target_url = (remote_url or os.environ.get('GCUT_REMOTE_VERSION_URL') or REMOTE_VERSION_URL).strip()
    try:
        req = urllib.request.Request(
            target_url,
            headers={
                'User-Agent': 'gCut-Updater',
                'Accept': 'application/json',
                'Cache-Control': 'no-cache',
            },
        )
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            raw = resp.read().decode('utf-8', errors='replace')
        data = json.loads(raw)
        if not isinstance(data, dict) or not data.get('version'):
            raise ValueError('Remote version.json missing version field')
        latest_ver = str(data['version']).lstrip('vV').strip()
        remote_changelog = data.get('changelog') if isinstance(data.get('changelog'), list) else []
        latest_entry = remote_changelog[0] if remote_changelog else None
        return {
            'currentVersion': current_ver,
            'latestVersion': latest_ver,
            'updateAvailable': is_newer_version(latest_ver, current_ver),
            'latestEntry': latest_entry,
            'checkedAt': iso_now(),
            'offline': False,
        }
    except Exception as exc:
        return {
            'currentVersion': current_ver,
            'latestVersion': None,
            'updateAvailable': False,
            'latestEntry': None,
            'checkedAt': iso_now(),
            'offline': True,
            'error': str(exc),
        }


def get_home_dir():
    return os.environ.get('HOME') or os.path.expanduser('~')


HOME_DIR = get_home_dir()
MONTAGE_ROOT = os.path.join(HOME_DIR, 'Documents', 'MontageStudio')
PROJECTS_ROOT = os.path.join(MONTAGE_ROOT, 'projects')
DOWNLOADS_DIR = os.path.join(HOME_DIR, 'Downloads')
PNG_TMP_UPLOAD_DIR = os.path.join(tempfile.gettempdir(), 'gcut_png_uploads')

STATIC_MIME_MAP = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
}

MEDIA_MIME_MAP = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
}


def sync_asset_to_public(filename):
    try:
        root_file = os.path.join(APP_DIR, filename)
        pub_file = os.path.join(PUBLIC_DIR, filename)
        if os.path.exists(root_file) and not os.path.exists(pub_file):
            os.makedirs(PUBLIC_DIR, exist_ok=True)
            shutil.copy2(root_file, pub_file)
        elif os.path.exists(pub_file) and not os.path.exists(root_file):
            shutil.copy2(pub_file, root_file)
    except Exception:
        # Ignore asset sync errors on read-only paths
        pass


# ---------------------------------------------------------------------------
# Binary Discovery & Hardware Acceleration Probe
# ---------------------------------------------------------------------------

def find_binary(name):
    candidates = [
        '/opt/homebrew/bin/' + name,
        '/usr/local/bin/' + name,
    ]
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    found = shutil.which(name)
    return found if found else None


ffmpeg_path = find_binary('ffmpeg')
ffprobe_path = find_binary('ffprobe')


def find_rife_binary():
    env_path = str(os.environ.get('GCUT_RIFE_PATH') or '').strip()
    if env_path and os.path.isfile(env_path):
        return env_path
    app_candidates = [
        os.path.join(APP_DIR, 'bin', 'rife-ncnn-vulkan'),
        os.path.join(APP_DIR, 'rife-ncnn-vulkan'),
    ]
    for candidate in app_candidates:
        if os.path.isfile(candidate):
            return candidate
    return find_binary('rife-ncnn-vulkan')


def find_rife_model_dir(rife_bin=None):
    preferred = ('rife-v4.6', 'rife-v4.26', 'rife-v4.25', 'rife-v4', 'rife-anime')
    env_dir = str(os.environ.get('GCUT_RIFE_MODEL_DIR') or '').strip()
    if env_dir and os.path.isdir(env_dir):
        return env_dir
    search_roots = [
        os.path.join(APP_DIR, 'bin'),
        APP_DIR,
        '/opt/homebrew/share/rife-ncnn-vulkan',
        '/opt/homebrew/opt/rife-ncnn-vulkan/share',
        '/usr/local/share/rife-ncnn-vulkan',
        os.path.join(get_home_dir(), '.local', 'share', 'rife-ncnn-vulkan'),
        os.path.join(get_home_dir(), 'Applications', 'rife-ncnn-vulkan'),
    ]
    if rife_bin:
        bin_dir = os.path.dirname(os.path.abspath(rife_bin))
        search_roots.insert(0, bin_dir)
        search_roots.insert(1, os.path.dirname(bin_dir))
    for root in search_roots:
        if not root or not os.path.isdir(root):
            continue
        for name in preferred:
            cand = os.path.join(root, name)
            if os.path.isdir(cand):
                return cand
        try:
            for entry in sorted(os.scandir(root), key=lambda e: e.name):
                if entry.is_dir() and entry.name.lower().startswith('rife'):
                    return entry.path
        except Exception:
            pass
    return None


rife_path = find_rife_binary()
rife_model_dir = find_rife_model_dir(rife_path)

hw_lock = threading.Lock()
hw_support = {
    'h264_videotoolbox': False,
    'hevc_videotoolbox': False,
    'probed': False,
}


def test_videotoolbox_encoder(encoder):
    if not ffmpeg_path:
        return False
    args = [
        ffmpeg_path,
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'lavfi',
        '-i', 'color=c=black:s=64x64:r=24:d=0.1',
        '-c:v', encoder,
        '-allow_sw', '1',
        '-f', 'null',
        '-',
    ]
    try:
        res = subprocess.run(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=8,
            check=False,
        )
        return res.returncode == 0
    except Exception:
        return False


def probe_hardware_encoders():
    if not ffmpeg_path:
        with hw_lock:
            hw_support['probed'] = True
        return

    results = {'h264_videotoolbox': False, 'hevc_videotoolbox': False}

    def run_probe(enc):
        results[enc] = test_videotoolbox_encoder(enc)

    t1 = threading.Thread(target=run_probe, args=('h264_videotoolbox',), daemon=True)
    t2 = threading.Thread(target=run_probe, args=('hevc_videotoolbox',), daemon=True)
    t1.start()
    t2.start()
    t1.join(timeout=10)
    t2.join(timeout=10)

    with hw_lock:
        hw_support['h264_videotoolbox'] = results['h264_videotoolbox']
        hw_support['hevc_videotoolbox'] = results['hevc_videotoolbox']
        hw_support['probed'] = True


def get_hw_support_snapshot():
    with hw_lock:
        return dict(hw_support)


# ---------------------------------------------------------------------------
# Helpers & Project Persistence
# ---------------------------------------------------------------------------

def js_round(val):
    try:
        num = float(val)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(num):
        return 0
    return int(math.floor(num + 0.5))


def to_number(val, default=0.0):
    if val is None or isinstance(val, bool):
        return default
    try:
        num = float(val)
        return num if math.isfinite(num) else default
    except (TypeError, ValueError):
        return default


def fmt_num_trim(val, decimals=2):
    text = ('{:.' + str(decimals) + 'f}').format(val)
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
    return '0' if text == '-0' else text


def iso_now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def iso_from_ts(ts):
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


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
    ms = int(time.time() * 1000)
    return 'proj_' + to_base36(ms) + '_' + secrets.token_hex(3)


def sanitize_filename_component(name):
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name or '')


def sanitize_project_id(project_id):
    if not project_id or not isinstance(project_id, str):
        return None
    if not re.match(r'^[a-zA-Z0-9_-]{3,64}$', project_id):
        return None
    return project_id


def get_project_paths(project_id):
    safe_id = sanitize_project_id(project_id)
    if not safe_id:
        return None
    root = os.path.join(PROJECTS_ROOT, safe_id)
    return {
        'id': safe_id,
        'root': root,
        'jsonFile': os.path.join(root, 'project.json'),
        'sourcesDir': os.path.join(root, 'sources'),
        'cacheDir': os.path.join(root, 'cache'),
        'exportsDir': os.path.join(root, 'exports'),
    }


def ensure_project_dirs(paths_obj):
    os.makedirs(paths_obj['root'], exist_ok=True)
    os.makedirs(paths_obj['sourcesDir'], exist_ok=True)
    os.makedirs(paths_obj['cacheDir'], exist_ok=True)
    os.makedirs(paths_obj['exportsDir'], exist_ok=True)


def read_project_json(paths_obj):
    json_file = paths_obj['jsonFile']
    if not os.path.isfile(json_file):
        return None
    with open(json_file, 'r', encoding='utf-8') as f:
        return json.load(f)


def write_project_json_atomic(paths_obj, project):
    tmp_file = '{}.tmp.{}.{}'.format(paths_obj['jsonFile'], os.getpid(), threading.get_ident())
    with open(tmp_file, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(project, f, indent=2, ensure_ascii=False)
    os.replace(tmp_file, paths_obj['jsonFile'])


def normalize_target_fps(val):
    return 48 if js_round(to_number(val, 24)) == 48 else 24


def normalize_interpolation_engine(val):
    return 'rife' if str(val or '').strip().lower() == 'rife' else 'ffmpeg'


def get_source_48_cache_filename(source_id, engine):
    return '{}_48fps_{}.mp4'.format(source_id, normalize_interpolation_engine(engine))


def get_source_48_cache_path(paths_obj, source_id, engine):
    return os.path.join(paths_obj['cacheDir'], get_source_48_cache_filename(source_id, engine))


def is_source_natively_48fps(source):
    return isinstance(source, dict) and to_number(source.get('sourceFps'), 0.0) >= 47.5


def normalize_source_interpolated48(source, paths_obj=None, proj_id=None):
    if not isinstance(source, dict):
        return source
    meta = source.get('interpolated48')
    if not isinstance(meta, dict):
        if 'interpolated48' in source:
            source['interpolated48'] = None
        return source
    engine = normalize_interpolation_engine(meta.get('engine'))
    sid = str(source.get('id') or '').strip()
    cache_file = os.path.basename(str(meta.get('cacheFile') or '').strip())
    if not cache_file and sid:
        cache_file = get_source_48_cache_filename(sid, engine)
    valid = bool(cache_file)
    if paths_obj and cache_file:
        full_path = os.path.join(paths_obj['cacheDir'], cache_file)
        valid = os.path.isfile(full_path) and os.path.getsize(full_path) > 0
    if not valid:
        source['interpolated48'] = None
        return source
    pid = proj_id or (paths_obj['id'] if paths_obj else '')
    stream_url = meta.get('streamUrl')
    if pid and sid:
        stream_url = '/api/projects/{}/stream/{}?variant=48&engine={}'.format(
            urllib.parse.quote(pid), urllib.parse.quote(sid), engine
        )
    source['interpolated48'] = {
        'engine': engine,
        'fps': 48,
        'cacheFile': cache_file,
        'streamUrl': stream_url,
        'createdAt': meta.get('createdAt') or iso_now(),
    }
    return source


def verify_project_sources(project, paths_obj=None):
    if not isinstance(project.get('sources'), list):
        project['sources'] = []
    proj_id = project.get('id') or (paths_obj['id'] if paths_obj else '')
    for src in project['sources']:
        if isinstance(src, dict):
            src_path = src.get('path')
            src['missing'] = not bool(src_path) or not os.path.exists(str(src_path))
            if paths_obj:
                normalize_source_interpolated48(src, paths_obj, proj_id)
    return project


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


def clamp_color_grade(val):
    n = js_round(to_number(val, 0))
    return max(-100, min(100, n))


def clamp_hue_grade(val):
    n = js_round(to_number(val, 0))
    return max(-180, min(180, n))


def get_transition_net_delta(trans):
    if not trans:
        return 0
    if isinstance(trans, dict):
        trans_type = trans.get('type')
        r = max(1, js_round(to_number(trans.get('rampFrames'), 1)))
    else:
        trans_type = trans
        r = 1
    if trans_type == 'transform':
        return -1
    if trans_type in FADE_TRANSITIONS:
        return 1
    if trans_type in SLIDE_TRANSITIONS:
        return -r
    if trans_type == 'fast_forward':
        return -6 * r
    if trans_type == 'fast_backward':
        return r
    return 0


def resolve_track1_layout_and_transitions(track1, raw_transitions):
    t1_list = track1 if isinstance(track1, list) else []
    trans_list = raw_transitions if isinstance(raw_transitions, list) else []

    clips = []
    for raw_clip in t1_list:
        clip = dict(raw_clip) if isinstance(raw_clip, dict) else {}
        spd = to_number(clip.get('speed'), 1.0)
        speed = spd if spd > 0 else 1.0
        in_frame = max(0, js_round(to_number(clip.get('inFrame'), 0)))
        raw_out = to_number(clip.get('outFrame'), 0)
        out_frame = max(in_frame + 1, js_round(raw_out if raw_out > 0 else in_frame + 1))
        duration_frames = get_post_speed_duration_frames(in_frame, out_frame, speed)
        clip.update({
            'speed': speed,
            'inFrame': in_frame,
            'outFrame': out_frame,
            'reversed': bool(clip.get('reversed')),
            'mirrored': bool(clip.get('mirrored')),
            'exposure': clamp_color_grade(clip.get('exposure')),
            'saturation': clamp_color_grade(clip.get('saturation')),
            'contrast': clamp_color_grade(clip.get('contrast')),
            'hue': clamp_hue_grade(clip.get('hue')),
            'red': clamp_color_grade(clip.get('red')),
            'green': clamp_color_grade(clip.get('green')),
            'blue': clamp_color_grade(clip.get('blue')),
            'durationFrames': duration_frames,
            'leftTransitionFrames': 0,
            'rightTransitionFrames': 0,
            'timelineStartFrame': 0,
        })
        clips.append(clip)

    trans_map = {}
    for t in trans_list:
        if not isinstance(t, dict):
            continue
        from_id = t.get('fromClipId')
        to_id = t.get('toClipId')
        if isinstance(from_id, str) and isinstance(to_id, str):
            trans_map[from_id + '::' + to_id] = t

    # First pass: validate per-type eligibility and assign fixed Transform footprints
    junction_raw = []
    for i in range(max(0, len(clips) - 1)):
        a = clips[i]
        b = clips[i + 1]
        a_id = a.get('id')
        b_id = b.get('id')
        candidate = trans_map.get(a_id + '::' + b_id) if (isinstance(a_id, str) and a_id and isinstance(b_id, str) and b_id) else None
        if not candidate:
            junction_raw.append(None)
            continue
        c_type = candidate.get('type')
        rf = js_round(to_number(candidate.get('rampFrames'), 0))
        if c_type == 'transform' and a['durationFrames'] >= 3 and b['durationFrames'] >= 3:
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': 'transform',
                'rampFrames': 1,
            })
            a['rightTransitionFrames'] = 1
            b['leftTransitionFrames'] = 1
        elif c_type in FADE_TRANSITIONS and a['durationFrames'] >= 7 and b['durationFrames'] >= 7:
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': c_type,
                'rampFrames': max(1, rf if rf > 0 else 1),
            })
        elif c_type in SLIDE_TRANSITIONS and a['durationFrames'] >= 4 and b['durationFrames'] >= 4:
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': c_type,
                'rampFrames': max(2, min(48, rf if rf > 0 else 12)),
            })
        elif c_type == 'fast_forward' and a['durationFrames'] >= 9 and b['durationFrames'] >= 9:
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': 'fast_forward',
                'rampFrames': max(2, min(12, rf if rf > 0 else 4)),
            })
        elif c_type == 'fast_backward' and a['durationFrames'] >= 8 and b['durationFrames'] >= 1:
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': 'fast_backward',
                'rampFrames': max(2, min(16, rf if rf > 0 else 6)),
            })
        else:
            junction_raw.append(None)

    # Second pass: clamp transition footprints leaving >= 1 body frame per clip
    resolved_transitions = []
    for i, t in enumerate(junction_raw):
        if not t:
            resolved_transitions.append(None)
            continue
        t_type = t['type']
        if t_type == 'transform':
            resolved_transitions.append(t)
            continue
        a = clips[i]
        b = clips[i + 1]
        if t_type == 'fast_backward':
            max_fb = min(16, a['durationFrames'] // 4)
            if max_fb < 2:
                resolved_transitions.append(None)
                continue
            ramp = max(2, min(t['rampFrames'], max_fb))
            resolved_t = dict(t)
            resolved_t['rampFrames'] = ramp
            resolved_transitions.append(resolved_t)
            continue

        b_next = junction_raw[i + 1] if (i + 1) < len(junction_raw) else None
        b_reserved_right = b['rightTransitionFrames']
        if b_next:
            nt = b_next['type']
            if nt in FADE_TRANSITIONS:
                b_reserved_right = 1
            elif nt in SLIDE_TRANSITIONS:
                b_reserved_right = 2
            elif nt == 'fast_forward':
                b_reserved_right = 8
        avail_a = a['durationFrames'] - 1 - a['leftTransitionFrames']
        avail_b = b['durationFrames'] - 1 - b_reserved_right

        if t_type in FADE_TRANSITIONS:
            max_ramp = min(avail_a, avail_b)
            if max_ramp < 1:
                resolved_transitions.append(None)
                continue
            ramp = max(1, min(t['rampFrames'], max_ramp))
            a['rightTransitionFrames'] = ramp
            b['leftTransitionFrames'] = ramp
        elif t_type in SLIDE_TRANSITIONS:
            max_ramp = min(48, avail_a, avail_b)
            if max_ramp < 2:
                resolved_transitions.append(None)
                continue
            ramp = max(2, min(t['rampFrames'], max_ramp))
            a['rightTransitionFrames'] = ramp
            b['leftTransitionFrames'] = ramp
        elif t_type == 'fast_forward':
            max_ramp = min(12, avail_a // 4, avail_b // 4)
            if max_ramp < 2:
                resolved_transitions.append(None)
                continue
            ramp = max(2, min(t['rampFrames'], max_ramp))
            a['rightTransitionFrames'] = 4 * ramp
            b['leftTransitionFrames'] = 4 * ramp
        else:
            resolved_transitions.append(None)
            continue

        resolved_t = dict(t)
        resolved_t['rampFrames'] = ramp
        resolved_transitions.append(resolved_t)

    cursor_frames = 0
    for i, clip in enumerate(clips):
        clip['timelineStartFrame'] = cursor_frames
        cursor_frames += clip['durationFrames']
        if i < len(resolved_transitions) and resolved_transitions[i]:
            cursor_frames += get_transition_net_delta(resolved_transitions[i])

    return {
        'clips': clips,
        'junctionTransitions': resolved_transitions,
        'totalFrames': max(0, cursor_frames),
    }


def normalize_track_muted(raw):
    src = raw if isinstance(raw, dict) else {}
    return {tk: bool(src.get(tk)) for tk in AUDIO_TRACK_KEYS}


def normalize_merged_into(raw):
    if not isinstance(raw, dict):
        return None
    pid = raw.get('projectId')
    if not isinstance(pid, str) or not pid.strip():
        return None
    pname = str(raw.get('projectName') or 'Untitled Project').strip() or 'Untitled Project'
    return {
        'projectId': pid.strip(),
        'projectName': pname,
        'mergedAt': str(raw.get('mergedAt') or ''),
    }


def compute_audio_max_end_frame(tracks):
    if not isinstance(tracks, dict):
        return 0
    max_end = 0
    for tk in AUDIO_TRACK_KEYS:
        for c in (tracks.get(tk) if isinstance(tracks.get(tk), list) else []):
            if not isinstance(c, dict):
                continue
            start_f = max(0, js_round(to_number(c.get('timelineStartFrame'), 0)))
            in_f = max(0, js_round(to_number(c.get('inFrame'), 0)))
            out_f = js_round(to_number(c.get('outFrame'), in_f + 1))
            raw_sp = to_number(c.get('speed'), 1.0)
            sp = raw_sp if raw_sp > 0 else 1.0
            dur_f = max(1, int((max(1, out_f - in_f)) / sp))
            max_end = max(max_end, start_f + dur_f)
    return max_end


def normalize_project_data(project):
    if not isinstance(project, dict):
        return project
    if not isinstance(project.get('tracks'), dict):
        project['tracks'] = {'track1': [], 'track0': [], 'track2': [], 'track3': [], 'track4': []}
    tracks = project['tracks']
    raw_t1 = tracks.get('track1')
    norm_t1 = []
    if isinstance(raw_t1, list):
        for c in raw_t1:
            clip = dict(c) if isinstance(c, dict) else {}
            clip.update({
                'mirrored': bool(clip.get('mirrored')),
                'exposure': clamp_color_grade(clip.get('exposure')),
                'saturation': clamp_color_grade(clip.get('saturation')),
                'contrast': clamp_color_grade(clip.get('contrast')),
                'hue': clamp_hue_grade(clip.get('hue')),
                'red': clamp_color_grade(clip.get('red')),
                'green': clamp_color_grade(clip.get('green')),
                'blue': clamp_color_grade(clip.get('blue')),
            })
            norm_t1.append(clip)
    tracks['track1'] = norm_t1

    raw_t0 = tracks.get('track0')
    norm_t0 = []
    if isinstance(raw_t0, list):
        for c in raw_t0:
            clip = dict(c) if isinstance(c, dict) else {}
            sp = to_number(clip.get('speed'), 1.0)
            clip.update({
                'speed': sp if sp > 0 else 1.0,
                'reversed': bool(clip.get('reversed')),
                'mirrored': bool(clip.get('mirrored')),
                'muted': bool(clip.get('muted')),
            })
            norm_t0.append(clip)
    tracks['track0'] = norm_t0

    for tk in MANUAL_AUDIO_TRACK_KEYS:
        raw_tk = tracks.get(tk)
        norm_tk = []
        if isinstance(raw_tk, list):
            for c in raw_tk:
                clip = dict(c) if isinstance(c, dict) else {}
                sp = to_number(clip.get('speed'), 1.0)
                if 'speed' in clip:
                    clip['speed'] = sp if sp > 0 else 1.0
                if 'reversed' in clip:
                    clip['reversed'] = bool(clip.get('reversed'))
                if 'mirrored' in clip:
                    clip['mirrored'] = bool(clip.get('mirrored'))
                if 'muted' in clip:
                    clip['muted'] = bool(clip.get('muted'))
                norm_tk.append(clip)
        tracks[tk] = norm_tk

    project['trackMuted'] = normalize_track_muted(project.get('trackMuted'))
    project['mergedInto'] = normalize_merged_into(project.get('mergedInto'))
    project['isMergeTarget'] = False if project['mergedInto'] else bool(project.get('isMergeTarget'))
    project['targetFps'] = normalize_target_fps(project.get('targetFps'))
    project['interpolationEngine'] = normalize_interpolation_engine(project.get('interpolationEngine'))

    raw_trans = project.get('transitions')
    norm_trans = []
    if isinstance(raw_trans, list):
        for t in raw_trans:
            if (
                isinstance(t, dict)
                and isinstance(t.get('fromClipId'), str)
                and isinstance(t.get('toClipId'), str)
                and t.get('type') in ALLOWED_TRACK_TRANSITIONS
            ):
                tc = dict(t)
                tc['rampFrames'] = max(1, js_round(to_number(t.get('rampFrames'), 1)))
                norm_trans.append(tc)
    project['transitions'] = norm_trans
    project['filters'] = normalize_video_filters(project.get('filters'))
    return project


def normalize_filter_opacity(val):
    if val is None or val == '' or isinstance(val, bool):
        return 100
    try:
        n = float(val)
    except (TypeError, ValueError):
        return 100
    if not math.isfinite(n):
        return 100
    return max(0, min(100, js_round(n / 5.0) * 5))


def normalize_video_filters(raw):
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        f_type = str(item.get('type') or '').strip().lower()
        if f_type not in ALLOWED_VIDEO_FILTERS:
            continue
        fid = str(item.get('id') or '').strip() or generate_id('flt', 5)
        start_f = max(0, js_round(to_number(item.get('startFrame'), 0)))
        dur_f = max(1, js_round(to_number(item.get('durationFrames'), FPS)))
        out.append({
            'id': fid,
            'type': f_type,
            'startFrame': start_f,
            'durationFrames': dur_f,
            'opacity': normalize_filter_opacity(item.get('opacity')),
        })
    return out


def compute_track1_duration_frames(track1, transitions=None):
    return resolve_track1_layout_and_transitions(track1, transitions or [])['totalFrames']


def make_default_project(project_id, name, target_fps=24, interpolation_engine='ffmpeg'):
    now = iso_now()
    return {
        'id': project_id,
        'name': name or 'Untitled Project',
        'createdAt': now,
        'updatedAt': now,
        'fps': FPS,
        'targetFps': normalize_target_fps(target_fps),
        'interpolationEngine': normalize_interpolation_engine(interpolation_engine),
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


def collect_used_source_ids(project):
    used_ids = set()
    tracks = project.get('tracks') if isinstance(project.get('tracks'), dict) else {}
    for tk in ALL_TRACK_KEYS:
        clips = tracks.get(tk) if isinstance(tracks.get(tk), list) else []
        for clip in clips:
            if isinstance(clip, dict) and clip.get('sourceId'):
                used_ids.add(clip['sourceId'])
    return used_ids


def get_extracted_m4a_name(video_name):
    leaf = os.path.basename(video_name or 'audio')
    stem, _ = os.path.splitext(leaf)
    clean_stem = sanitize_filename_component(stem).strip() or 'audio'
    return clean_stem + '.m4a'


def has_allowed_extension(filename):
    _, ext = os.path.splitext(filename or '')
    return ext.lower() in ALLOWED_EXTENSIONS


def get_unique_dest_path(directory, desired_name):
    leaf = os.path.basename(desired_name or '')
    stem, ext = os.path.splitext(leaf)
    base = sanitize_filename_component(stem) or 'media'
    candidate = os.path.join(directory, base + ext)
    counter = 1
    while os.path.exists(candidate):
        candidate = os.path.join(directory, '{}_{}{}'.format(base, counter, ext))
        counter += 1
    return candidate


def get_mime_type_for_ext(ext):
    return MEDIA_MIME_MAP.get((ext or '').lower(), 'application/octet-stream')


def copy_dir_recursive(src_dir, dest_dir):
    os.makedirs(dest_dir, exist_ok=True)
    if not os.path.isdir(src_dir):
        return
    for entry in os.scandir(src_dir):
        src_path = entry.path
        dest_path = os.path.join(dest_dir, entry.name)
        if entry.is_dir(follow_symlinks=False):
            copy_dir_recursive(src_path, dest_path)
        elif entry.is_file(follow_symlinks=False):
            shutil.copy2(src_path, dest_path)


def hardlink_dir_files(src_dir, dest_dir):
    os.makedirs(dest_dir, exist_ok=True)
    if not os.path.isdir(src_dir):
        return
    for entry in os.scandir(src_dir):
        src_path = entry.path
        dest_path = os.path.join(dest_dir, entry.name)
        if entry.is_dir(follow_symlinks=False):
            hardlink_dir_files(src_path, dest_path)
        elif entry.is_file(follow_symlinks=False):
            try:
                os.link(src_path, dest_path)
            except OSError:
                shutil.copy2(src_path, dest_path)


def project_sort_key_ms(updated_at_str):
    if not updated_at_str or not isinstance(updated_at_str, str):
        return 0.0
    try:
        s = updated_at_str
        if s.endswith('Z'):
            s = s[:-1] + '+00:00'
        return datetime.fromisoformat(s).timestamp()
    except Exception:
        return 0.0


# ---------------------------------------------------------------------------
# Streaming Multipart/Form-Data Parser (No `cgi`, Low Memory)
# ---------------------------------------------------------------------------

def _parse_content_disposition(header_block):
    name = ''
    filename = None
    for line in header_block.decode('utf-8', errors='replace').split('\r\n'):
        if line.lower().startswith('content-disposition:'):
            m_name = re.search(r';\s*name="([^"]*)"', line)
            if not m_name:
                m_name = re.search(r';\s*name=([^;\s]+)', line)
            if m_name:
                name = m_name.group(1)

            m_ext = re.search(r";\s*filename\*\s*=\s*(?:UTF-8|utf-8)''([^;\r\n]+)", line)
            if m_ext:
                filename = urllib.parse.unquote(m_ext.group(1))
            else:
                m_file = re.search(r';\s*filename="([^"]*)"', line)
                if not m_file:
                    m_file = re.search(r';\s*filename=([^;\s]+)', line)
                if m_file:
                    filename = m_file.group(1)

            if filename is not None:
                # Normalize basename regardless of sender OS path separators
                filename = filename.replace('\\', '/').split('/')[-1]
            break
    return name, filename


def parse_multipart_stream(rfile, content_type, content_length, file_factory, expected_field='files'):
    """
    Stream multipart/form-data request bodies straight to disk files with constant
    memory usage. Cleans up partial files on error.
    """
    m = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type or '', re.IGNORECASE)
    if not m:
        raise ValueError('Missing multipart boundary in Content-Type')
    boundary_str = (m.group(1) or m.group(2)).strip()
    if not boundary_str:
        raise ValueError('Empty multipart boundary')
    boundary = boundary_str.encode('latin-1')

    remaining = max(0, int(content_length or 0))
    if remaining == 0:
        return []

    chunk_size = 65536
    buf = bytearray()
    uploaded = []
    created_paths = []
    open_fh = None

    def read_more():
        nonlocal remaining
        if remaining <= 0:
            return False
        to_read = min(chunk_size, remaining)
        data = rfile.read(to_read)
        if not data:
            remaining = 0
            return False
        remaining -= len(data)
        buf.extend(data)
        return True

    def ensure_bytes(n):
        while len(buf) < n:
            if not read_more():
                return False
        return True

    first_boundary = b'--' + boundary
    part_delim = b'\r\n--' + boundary
    keep_tail = len(part_delim) - 1

    try:
        # Locate initial --<boundary>
        while True:
            idx = buf.find(first_boundary)
            if idx != -1:
                del buf[:idx + len(first_boundary)]
                break
            if len(buf) > 4096:
                raise ValueError('Invalid multipart preamble')
            if not read_more():
                return []

        # Skip optional transport padding spaces before CRLF or '--'
        while ensure_bytes(1) and buf[0:1] in (b' ', b'\t'):
            del buf[:1]

        if not ensure_bytes(2):
            return []

        if buf[:2] == b'--':
            del buf[:2]
            return []
        if buf[:2] == b'\r\n':
            del buf[:2]
        elif buf[:1] == b'\n':
            del buf[:1]
        else:
            raise ValueError('Malformed multipart boundary terminator')

        while True:
            # Read part headers up to \r\n\r\n
            while True:
                hdr_end = buf.find(b'\r\n\r\n')
                if hdr_end != -1:
                    hdr_block = bytes(buf[:hdr_end])
                    del buf[:hdr_end + 4]
                    break
                if len(buf) > 65536:
                    raise ValueError('Multipart part headers too large')
                if not read_more():
                    raise ValueError('Unexpected EOF reading multipart headers')

            field_name, original_name = _parse_content_disposition(hdr_block)
            if isinstance(expected_field, (tuple, list, set)):
                field_matches = field_name in expected_field
            else:
                field_matches = field_name == expected_field
            accept_file = (
                original_name is not None
                and original_name != ''
                and field_matches
            )

            dest_path = None
            open_fh = None
            part_size = 0
            if accept_file:
                dest_path, open_fh = file_factory(original_name)
                if dest_path:
                    created_paths.append(dest_path)

            # Stream part body until \r\n--<boundary>
            while True:
                idx = buf.find(part_delim)
                if idx != -1:
                    if idx > 0 and open_fh is not None:
                        open_fh.write(memoryview(buf)[:idx])
                        part_size += idx
                    del buf[:idx + len(part_delim)]
                    break
                if len(buf) > keep_tail:
                    flush_len = len(buf) - keep_tail
                    if open_fh is not None:
                        open_fh.write(memoryview(buf)[:flush_len])
                        part_size += flush_len
                    del buf[:flush_len]
                if not read_more():
                    raise ValueError('Unexpected EOF inside multipart body')

            if open_fh is not None:
                open_fh.close()
                open_fh = None
                uploaded.append({
                    'fieldname': field_name,
                    'originalname': original_name,
                    'path': dest_path,
                    'size': part_size,
                })

            while ensure_bytes(1) and buf[0:1] in (b' ', b'\t'):
                del buf[:1]

            if not ensure_bytes(2):
                break

            if buf[:2] == b'--':
                del buf[:2]
                break
            if buf[:2] == b'\r\n':
                del buf[:2]
            elif buf[:1] == b'\n':
                del buf[:1]
            else:
                raise ValueError('Malformed multipart delimiter after part')

        # Drain any trailing epilogue bytes so HTTP keep-alive stays synchronized
        while remaining > 0:
            chunk = rfile.read(min(chunk_size, remaining))
            if not chunk:
                break
            remaining -= len(chunk)

        return uploaded
    except Exception:
        if open_fh is not None:
            try:
                open_fh.close()
            except Exception:
                pass
        for p in created_paths:
            try:
                if os.path.exists(p):
                    os.unlink(p)
            except Exception:
                pass
        raise


# ---------------------------------------------------------------------------
# FFprobe Media Inspection, Thumbnail & Waveform Peak Generation
# ---------------------------------------------------------------------------

def run_ffprobe(file_path):
    if not ffprobe_path:
        raise RuntimeError('ffprobe binary not found. Install via: brew install ffmpeg')
    args = [
        ffprobe_path,
        '-v', 'quiet',
        '-print_format', 'json',
        '-show_format',
        '-show_streams',
        file_path,
    ]
    res = subprocess.run(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=30,
        check=False,
    )
    if res.returncode != 0:
        err_msg = res.stderr.decode('utf-8', errors='replace').strip() or 'ffprobe failed'
        raise RuntimeError(err_msg)
    return json.loads(res.stdout.decode('utf-8', errors='replace'))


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


def generate_thumbnail(file_path, out_path):
    if not ffmpeg_path:
        return False
    args = [
        ffmpeg_path,
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-ss', '0',
        '-i', file_path,
        '-frames:v', '1',
        '-vf', 'scale=320:-1',
        '-q:v', '4',
        out_path,
    ]
    try:
        res = subprocess.run(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=20,
            check=False,
        )
        return res.returncode == 0 and os.path.exists(out_path)
    except Exception:
        return False


def generate_waveform_peaks(file_path, out_json_path, target_bins=800):
    if not ffmpeg_path:
        return False
    args = [
        ffmpeg_path,
        '-hide_banner',
        '-loglevel', 'error',
        '-i', file_path,
        '-vn',
        '-ac', '1',
        '-ar', '8000',
        '-f', 's16le',
        'pipe:1',
    ]
    try:
        res = subprocess.run(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=60,
            check=False,
        )
        raw = res.stdout or b''
        if res.returncode != 0 or len(raw) == 0:
            return False

        usable_len = (len(raw) // 2) * 2
        if usable_len == 0:
            with open(out_json_path, 'w', encoding='utf-8') as f:
                json.dump({'peaks': [0] * target_bins}, f)
            return True

        samples = array.array('h')
        samples.frombytes(raw[:usable_len])
        if sys.byteorder != 'little':
            samples.byteswap()

        total_samples = len(samples)
        bin_count = min(target_bins, max(1, total_samples))
        samples_per_bin = total_samples / bin_count
        raw_peaks = [0.0] * bin_count
        global_max = 0.0

        for i in range(bin_count):
            start_idx = int(math.floor(i * samples_per_bin))
            end_idx = min(total_samples, max(start_idx + 1, int(math.floor((i + 1) * samples_per_bin))))
            chunk = samples[start_idx:end_idx]
            lo = min(chunk)
            hi = max(chunk)
            max_abs = max(abs(lo), abs(hi)) / 32768.0
            raw_peaks[i] = max_abs
            if max_abs > global_max:
                global_max = max_abs

        norm_factor = (1.0 / global_max) if global_max > 0.0001 else 1.0
        peaks = [round(v * norm_factor, 4) for v in raw_peaks]
        with open(out_json_path, 'w', encoding='utf-8') as f:
            json.dump({'peaks': peaks}, f)
        return True
    except Exception:
        return False


def inspect_and_cache_source(paths_obj, project_id, file_path, original_name, storage_type, existing_source_id=None):
    probe = run_ffprobe(file_path)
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
    is_video = bool(video_stream) and (ext in VIDEO_EXTENSIONS or to_number(video_stream.get('width'), 0) > 0)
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
    if video_stream:
        rate_str = video_stream.get('r_frame_rate') or video_stream.get('avg_frame_rate')
        source_fps = parse_frame_rate(rate_str)
    else:
        source_fps = FPS

    total_frames = max(1, js_round(duration_sec * FPS))
    has_audio = audio_stream is not None
    sample_rate = (int(to_number(audio_stream.get('sample_rate'), 48000)) or 48000) if audio_stream else 0
    channels = (int(to_number(audio_stream.get('channels'), 2)) or 2) if audio_stream else 0

    source_id = existing_source_id or generate_id('src', 6)
    thumbnail_url = None
    peaks_url = None

    if media_type == 'video':
        thumb_file = source_id + '.jpg'
        if generate_thumbnail(file_path, os.path.join(paths_obj['cacheDir'], thumb_file)):
            thumbnail_url = '/api/projects/{}/cache/{}'.format(project_id, thumb_file)

    if has_audio:
        peaks_file = source_id + '_peaks.json'
        if generate_waveform_peaks(file_path, os.path.join(paths_obj['cacheDir'], peaks_file), 800):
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


# ---------------------------------------------------------------------------
# 4K PNG -> 1920x1080 PNG Converter
# ---------------------------------------------------------------------------

png_registry_lock = threading.Lock()
converted_png_registry = {}


def register_converted_png(file_path):
    token = secrets.token_hex(8)
    with png_registry_lock:
        converted_png_registry[token] = {
            'filePath': file_path,
            'filename': os.path.basename(file_path),
        }
        while len(converted_png_registry) > 200:
            oldest_key = next(iter(converted_png_registry))
            converted_png_registry.pop(oldest_key, None)
    return token


def probe_image_dimensions(file_path):
    try:
        info = run_ffprobe(file_path)
        for s in (info.get('streams') or []):
            if to_number(s.get('width'), 0) > 0 and to_number(s.get('height'), 0) > 0:
                return {
                    'width': int(to_number(s.get('width'), 0)),
                    'height': int(to_number(s.get('height'), 0)),
                }
        return {'width': 0, 'height': 0}
    except Exception:
        return {'width': 0, 'height': 0}


def run_ffmpeg_exec(args, timeout_sec=60):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    res = subprocess.run(
        [ffmpeg_path] + list(args),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout_sec,
        check=False,
    )
    if res.returncode != 0:
        msg = res.stderr.decode('utf-8', errors='replace').strip() or 'FFmpeg conversion failed'
        raise RuntimeError(msg)


def convert_png_to_1080p(input_path, out_dir, original_name):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    os.makedirs(out_dir, exist_ok=True)
    dims = probe_image_dimensions(input_path)
    raw_name = original_name or os.path.basename(input_path)
    base, _ = os.path.splitext(raw_name)
    base = base or 'image'
    out_path = get_unique_dest_path(out_dir, base + '_1080p.png')

    args = [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-i', input_path,
        '-vf', 'scale=1920:1080:flags=lanczos:force_original_aspect_ratio=increase,crop=1920:1080',
        '-frames:v', '1',
        '-c:v', 'png',
        '-compression_level', '6',
        out_path,
    ]
    run_ffmpeg_exec(args, timeout_sec=60)

    if not os.path.isfile(out_path):
        raise RuntimeError('Failed to write converted PNG for {}'.format(raw_name))
    out_stat = os.stat(out_path)
    token = register_converted_png(out_path)

    return {
        'id': token,
        'originalName': raw_name,
        'outputName': os.path.basename(out_path),
        'outputPath': out_path,
        'outputDir': out_dir,
        'origWidth': dims['width'],
        'origHeight': dims['height'],
        'width': 1920,
        'height': 1080,
        'size': out_stat.st_size,
        'downloadUrl': '/api/tools/png1080/download/' + token,
    }


# ---------------------------------------------------------------------------
# Single-Pass Deduplicated FFmpeg Export Engine
# ---------------------------------------------------------------------------

export_jobs_lock = threading.Lock()
export_jobs = {}


def build_atempo_chain(speed):
    filters = []
    remaining = float(speed)
    while remaining > 2.0 + 1e-6:
        filters.append('atempo=2.0')
        remaining /= 2.0
    while remaining < 0.5 - 1e-6:
        filters.append('atempo=0.5')
        remaining /= 0.5
    if abs(remaining - 1.0) > 1e-4:
        filters.append('atempo={:.6f}'.format(remaining))
    return ','.join(filters)


def parse_ffmpeg_time_to_seconds(line):
    m = re.search(r'time=(\d{2}):(\d{2}):(\d{2}\.\d+)', line or '')
    if not m:
        return None
    hours = int(m.group(1))
    mins = int(m.group(2))
    secs = float(m.group(3))
    return hours * 3600.0 + mins * 60.0 + secs


def build_export_pipeline(project, paths_obj, options):
    options = options if isinstance(options, dict) else {}
    res_map = {
        '1920x1080': {'w': 1920, 'h': 1080, 'tag': '1080p'},
        '1280x720': {'w': 1280, 'h': 720, 'tag': '720p'},
        '2560x1440': {'w': 2560, 'h': 1440, 'tag': '2k'},
        '3840x2160': {'w': 3840, 'h': 2160, 'tag': '4k'},
    }
    res_spec = res_map.get(str(options.get('resolution') or '1920x1080'), res_map['1920x1080'])
    out_w = res_spec['w']
    out_h = res_spec['h']

    tracks = project.get('tracks') if isinstance(project.get('tracks'), dict) else {}
    track1 = tracks.get('track1') if isinstance(tracks.get('track1'), list) else []
    track0 = tracks.get('track0') if isinstance(tracks.get('track0'), list) else []
    track2 = tracks.get('track2') if isinstance(tracks.get('track2'), list) else []
    track3 = tracks.get('track3') if isinstance(tracks.get('track3'), list) else []
    track4 = tracks.get('track4') if isinstance(tracks.get('track4'), list) else []

    if len(track1) == 0:
        raise ValueError('Track 1 must contain at least one video clip to export.')

    sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
    source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}

    layout = resolve_track1_layout_and_transitions(track1, project.get('transitions') or [])
    layout_clips = layout['clips']
    junction_transitions = layout['junctionTransitions']
    total_track1_frames = layout['totalFrames']

    t1_resolved = []
    # Track 1 uses project targetFps/interpolationEngine or per-export overrides
    target_fps = normalize_target_fps(
        options.get('targetFps') if 'targetFps' in options else project.get('targetFps')
    )
    interp_engine = normalize_interpolation_engine(
        options.get('interpolationEngine') if 'interpolationEngine' in options else project.get('interpolationEngine')
    )
    fps_mult = 2 if target_fps == 48 else 1
    out_fps = target_fps

    t1_resolved = []
    for clip in layout_clips:
        src_id = clip.get('sourceId')
        source = source_map.get(src_id)
        if not source:
            raise ValueError('Missing source metadata for Track 1 clip ({})'.format(src_id))
        src_path = source.get('path')
        if not src_path or not os.path.exists(str(src_path)):
            raise ValueError('Missing source file on disk: {}'.format(source.get('name')))
        item = dict(clip)
        item['source'] = source
        t1_resolved.append(item)

    total_video_seconds = total_track1_frames / float(FPS)

    rife_tasks = []
    rife_seen_ids = set()
    for clip in t1_resolved:
        src = clip['source']
        sid = src['id']
        if target_fps == 48 and not is_source_natively_48fps(src):
            cache_48 = get_source_48_cache_path(paths_obj, sid, interp_engine)
            has_cached_48 = os.path.isfile(cache_48) and os.path.getsize(cache_48) > 0
            if interp_engine == 'rife' and not has_cached_48:
                if not (rife_path and rife_model_dir):
                    raise ValueError(
                        'RIFE AI interpolation is selected, but rife-ncnn-vulkan or a model directory '
                        'was not found. Switch interpolation engine to FFmpeg Native or install RIFE.'
                    )
                if sid not in rife_seen_ids:
                    rife_seen_ids.add(sid)
                    rife_tasks.append({
                        'sourceId': sid,
                        'sourcePath': src['path'],
                        'cachePath': cache_48,
                        'cacheFile': os.path.basename(cache_48),
                    })
                clip['videoInputPath'] = cache_48
                clip['videoInputIs48'] = True
                clip['needsInlineMinterpolate'] = False
            elif has_cached_48:
                clip['videoInputPath'] = cache_48
                clip['videoInputIs48'] = True
                clip['needsInlineMinterpolate'] = False
            else:
                clip['videoInputPath'] = src['path']
                clip['videoInputIs48'] = False
                clip['needsInlineMinterpolate'] = True
        elif target_fps == 48 and is_source_natively_48fps(src):
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = True
            clip['needsInlineMinterpolate'] = False
        else:
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = False
            clip['needsInlineMinterpolate'] = False

    # Suppress embedded Track 1 audio whenever a linked A0 (track0) clip owns that video clip's audio
    linked_video_clip_ids = {
        c.get('linkedVideoClipId')
        for c in track0
        if isinstance(c, dict) and isinstance(c.get('linkedVideoClipId'), str) and c.get('linkedVideoClipId')
    }

    # Track 1 & linked A0 audio dip windows during fast_forward bursts
    ff_audio_bounds_by_video_id = {}
    for idx_c, v_clip in enumerate(t1_resolved):
        vid = v_clip.get('id')
        if not vid:
            continue
        mute_before = None
        mute_after = None
        prev_t = junction_transitions[idx_c - 1] if idx_c > 0 else None
        next_t = junction_transitions[idx_c] if idx_c < len(junction_transitions) else None
        if prev_t and prev_t['type'] == 'fast_forward':
            mute_before = v_clip['timelineStartFrame'] + 4 * prev_t['rampFrames']
        if next_t and next_t['type'] == 'fast_forward':
            mute_after = v_clip['timelineStartFrame'] + v_clip['durationFrames'] - 4 * next_t['rampFrames']
        if mute_before is not None or mute_after is not None:
            ff_audio_bounds_by_video_id[vid] = {
                'muteBeforeFrame': mute_before,
                'muteAfterFrame': mute_after,
            }

    # Collect active audio segments from unlinked Track 1 clips and Tracks A0, A1, A2, A3
    audio_jobs = []
    for clip in t1_resolved:
        if clip.get('id') in linked_video_clip_ids:
            continue
        vol = to_number(clip.get('volume'), 1.0) if clip.get('volume') is not None else 1.0
        if clip['source'].get('hasAudio') and vol > 0.0001:
            audio_jobs.append({
                'clip': clip,
                'source': clip['source'],
                'speed': clip['speed'],
                'reversed': bool(clip.get('reversed')),
                'mirrored': bool(clip.get('mirrored')),
                'inFrame': clip['inFrame'],
                'outFrame': clip['outFrame'],
                'timelineStartFrame': clip['timelineStartFrame'],
                'ffBounds': ff_audio_bounds_by_video_id.get(clip.get('id')),
                'volume': vol,
                'fadeInSec': max(0.0, to_number(clip.get('fadeInSec'), 0.0)),
                'fadeOutSec': max(0.0, to_number(clip.get('fadeOutSec'), 0.0)),
            })

    track_muted = normalize_track_muted(project.get('trackMuted'))
    for tk, track_list in (('track0', track0), ('track2', track2), ('track3', track3), ('track4', track4)):
        if track_muted.get(tk):
            continue
        for clip in track_list:
            if not isinstance(clip, dict):
                continue
            if bool(clip.get('muted')):
                continue
            start_frame = js_round(to_number(clip.get('timelineStartFrame'), 0)) if tk == 'track0' else max(0, js_round(to_number(clip.get('timelineStartFrame'), 0)))
            if start_frame >= total_track1_frames:
                continue
            src_id = clip.get('sourceId')
            source = source_map.get(src_id)
            if not source:
                raise ValueError('Missing source metadata for audio clip ({})'.format(src_id))
            src_path = source.get('path')
            if not src_path or not os.path.exists(str(src_path)):
                raise ValueError('Missing audio source file on disk: {}'.format(source.get('name')))
            if not source.get('hasAudio'):
                continue
            vol = to_number(clip.get('volume'), 1.0) if clip.get('volume') is not None else 1.0
            if vol <= 0.0001:
                continue
            in_frame = max(0, js_round(to_number(clip.get('inFrame'), 0)))
            raw_out = to_number(clip.get('outFrame'), 0)
            out_frame = max(in_frame + 1, js_round(raw_out if raw_out > 0 else in_frame + 1))
            raw_sp = to_number(clip.get('speed'), 1.0)
            sp = raw_sp if raw_sp > 0 else 1.0
            linked_vid = clip.get('linkedVideoClipId')
            ff_bounds = ff_audio_bounds_by_video_id.get(linked_vid) if (tk == 'track0' and isinstance(linked_vid, str)) else None
            audio_jobs.append({
                'clip': clip,
                'source': source,
                'speed': sp,
                'reversed': bool(clip.get('reversed')),
                'mirrored': bool(clip.get('mirrored')),
                'inFrame': in_frame,
                'outFrame': out_frame,
                'timelineStartFrame': start_frame,
                'ffBounds': ff_bounds,
                'volume': vol,
                'fadeInSec': max(0.0, to_number(clip.get('fadeInSec'), 0.0)),
                'fadeOutSec': max(0.0, to_number(clip.get('fadeOutSec'), 0.0)),
            })

    # Deduplicate -i inputs across all used sources & resolved media paths
    unique_input_paths = []
    input_index_by_key = {}

    def ensure_input(source_id, media_path):
        key = (source_id, media_path)
        if key not in input_index_by_key:
            input_index_by_key[key] = len(unique_input_paths)
            unique_input_paths.append(media_path)
        return input_index_by_key[key]

    video_use_count = {}
    audio_use_count = {}

    for item in t1_resolved:
        idx = ensure_input(item['source']['id'], item['videoInputPath'])
        item['videoInputIdx'] = idx
        video_use_count[idx] = video_use_count.get(idx, 0) + 1
    for aj in audio_jobs:
        idx = ensure_input(aj['source']['id'], aj['source']['path'])
        aj['audioInputIdx'] = idx
        audio_use_count[idx] = audio_use_count.get(idx, 0) + 1

    filter_lines = []
    video_pad_cursor = {}
    audio_pad_cursor = {}

    for idx, count in video_use_count.items():
        if count > 1:
            outs = ''.join('[vin_{}_{}]'.format(idx, k) for k in range(count))
            filter_lines.append('[{}:v]split={}{}'.format(idx, count, outs))
            video_pad_cursor[idx] = 0

    for idx, count in audio_use_count.items():
        if count > 1:
            outs = ''.join('[ain_{}_{}]'.format(idx, k) for k in range(count))
            filter_lines.append('[{}:a]asplit={}{}'.format(idx, count, outs))
            audio_pad_cursor[idx] = 0

    def next_video_pad(idx):
        if video_use_count.get(idx, 0) > 1:
            k = video_pad_cursor[idx]
            video_pad_cursor[idx] = k + 1
            return '[vin_{}_{}]'.format(idx, k)
        return '[{}:v]'.format(idx)

    def next_audio_pad(idx):
        if audio_use_count.get(idx, 0) > 1:
            k = audio_pad_cursor[idx]
            audio_pad_cursor[idx] = k + 1
            return '[ain_{}_{}]'.format(idx, k)
        return '[{}:a]'.format(idx)

    # Track 1 canonical video normalization & junction transitions graph
    for i, clip in enumerate(t1_resolved):
        idx = clip['videoInputIdx']
        in_pad = next_video_pad(idx)
        in_fps = 48 if clip['videoInputIs48'] else FPS
        in_scale = 2 if clip['videoInputIs48'] else 1
        parts = [
            'fps={}'.format(in_fps),
            'trim=start_frame={}:end_frame={}'.format(clip['inFrame'] * in_scale, clip['outFrame'] * in_scale),
            'setpts=PTS-STARTPTS',
        ]
        if clip['reversed']:
            parts.extend(['reverse', 'setpts=PTS-STARTPTS'])
        if abs(clip['speed'] - 1.0) > 1e-4:
            parts.append('setpts={:.6f}*PTS'.format(1.0 / clip['speed']))
        if clip['mirrored']:
            parts.append('hflip')
        if clip['needsInlineMinterpolate']:
            parts.append(
                'minterpolate=fps=48:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff:scd_threshold=10'
            )

        exposure = clamp_color_grade(clip.get('exposure'))
        saturation = clamp_color_grade(clip.get('saturation'))
        contrast = clamp_color_grade(clip.get('contrast'))
        hue = clamp_hue_grade(clip.get('hue'))
        red = clamp_color_grade(clip.get('red'))
        green = clamp_color_grade(clip.get('green'))
        blue = clamp_color_grade(clip.get('blue'))

        if exposure != 0:
            exp_factor = '{:.3f}'.format(1.0 + exposure / 100.0)
            parts.extend([
                'format=yuv420p',
                "lutyuv=y='clip(16+(val-16)*{},16,235)'".format(exp_factor),
            ])
        if contrast != 0 or saturation != 0:
            con_factor = '{:.3f}'.format(1.0 + contrast / 100.0)
            sat_factor = '{:.3f}'.format(1.0 + saturation / 100.0)
            parts.append('eq=contrast={}:saturation={}'.format(con_factor, sat_factor))
        if hue != 0:
            parts.append('hue=h={}'.format(hue))
        if red != 0 or green != 0 or blue != 0:
            r_gain = max(0.0, 1.0 + red / 100.0)
            g_gain = max(0.0, 1.0 + green / 100.0)
            b_gain = max(0.0, 1.0 + blue / 100.0)
            parts.extend([
                'colorchannelmixer=rr={:.3f}:gg={:.3f}:bb={:.3f}'.format(r_gain, g_gain, b_gain),
                'format=yuv420p',
            ])

        dur_out = clip['durationFrames'] * fps_mult
        tail_pad = ((int(math.ceil(1.0 / clip['speed'])) + 1) if clip['speed'] < 1.0 else 1) * fps_mult
        parts.extend([
            'fps={}'.format(out_fps),
            'scale={}:{}:flags=lanczos:force_original_aspect_ratio=decrease'.format(out_w, out_h),
            'pad={}:{}:(ow-iw)/2:(oh-ih)/2:black'.format(out_w, out_h),
            'setsar=1',
            'format=yuv420p',
            'tpad=stop_mode=clone:stop={}'.format(tail_pad),
            'trim=start_frame=0:end_frame={}'.format(dur_out),
            'setpts=PTS-STARTPTS',
        ])

        left_out = clip['leftTransitionFrames'] * fps_mult
        right_out = clip['rightTransitionFrames'] * fps_mult
        has_left = left_out > 0
        has_right = right_out > 0
        out_trans_i = junction_transitions[i] if i < len(junction_transitions) else None
        has_fb_right = bool(out_trans_i and out_trans_i['type'] == 'fast_backward')
        slice_count = (1 if has_left else 0) + 1 + (1 if has_right else 0) + (1 if has_fb_right else 0)

        if slice_count == 1:
            filter_lines.append('{}{}[v_body_{}]'.format(in_pad, ','.join(parts), i))
            continue

        norm_pad = '[v_norm_{}]'.format(i)
        filter_lines.append('{}{}{}'.format(in_pad, ','.join(parts), norm_pad))

        split_pads = []
        if has_left:
            split_pads.append('[vsp_l_{}]'.format(i))
        split_pads.append('[vsp_b_{}]'.format(i))
        if has_right:
            split_pads.append('[vsp_r_{}]'.format(i))
        if has_fb_right:
            split_pads.append('[vsp_fb_{}]'.format(i))
        filter_lines.append('{}split={}{}'.format(norm_pad, slice_count, ''.join(split_pads)))

        left_end = left_out
        right_start = dur_out - right_out

        if has_left:
            in_trans = junction_transitions[i - 1]
            if in_trans and in_trans['type'] in FADE_TRANSITIONS:
                fade_color = 'white' if in_trans['type'] == 'fade_white' else 'black'
                ramp = left_end
                filter_lines.append(
                    '[vsp_l_{i}]trim=start_frame=0:end_frame={ramp},setpts=PTS-STARTPTS,'
                    'tpad=start=1:start_mode=clone,fade=t=in:start_frame=0:nb_frames={nb}:color={color},'
                    'trim=start_frame=1:end_frame={nb},setpts=PTS-STARTPTS[v_left_{i}]'.format(
                        i=i, ramp=ramp, nb=ramp + 1, color=fade_color
                    )
                )
            else:
                filter_lines.append(
                    '[vsp_l_{}]trim=start_frame=0:end_frame={},setpts=PTS-STARTPTS[v_left_{}]'.format(
                        i, left_end, i
                    )
                )

        filter_lines.append(
            '[vsp_b_{}]trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS[v_body_{}]'.format(
                i, left_end, right_start, i
            )
        )

        if has_right:
            if out_trans_i and out_trans_i['type'] in FADE_TRANSITIONS:
                fade_color = 'white' if out_trans_i['type'] == 'fade_white' else 'black'
                ramp = right_out
                filter_lines.append(
                    '[vsp_r_{i}]trim=start_frame={rs}:end_frame={dur},setpts=PTS-STARTPTS,'
                    'tpad=start=1:start_mode=clone,fade=t=out:start_frame=0:nb_frames={nb}:color={color},'
                    'trim=start_frame=1:end_frame={nb},setpts=PTS-STARTPTS[v_right_{i}]'.format(
                        i=i, rs=right_start, dur=dur_out, nb=ramp + 1, color=fade_color
                    )
                )
            else:
                filter_lines.append(
                    '[vsp_r_{}]trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS[v_right_{}]'.format(
                        i, right_start, dur_out, i
                    )
                )

        if has_fb_right:
            fb_out = out_trans_i['rampFrames'] * fps_mult
            fb_src_span = 4 * fb_out
            fb_start = max(0, dur_out - fb_src_span)
            filter_lines.append(
                "[vsp_fb_{i}]trim=start_frame={fs}:end_frame={dur},setpts=PTS-STARTPTS,"
                "reverse,setpts=PTS-STARTPTS,tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,"
                "fps={fps},trim=start_frame=0:end_frame={fout},setpts=PTS-STARTPTS[v_fb_{i}]".format(
                    i=i, fs=fb_start, dur=dur_out, fps=out_fps, fout=fb_out
                )
            )

    # Assemble ordered video segments across clips and junctions
    v_concat_pads = []
    for i in range(len(t1_resolved)):
        if i > 0:
            prev_trans = junction_transitions[i - 1]
            if prev_trans and prev_trans['type'] in FADE_TRANSITIONS:
                v_concat_pads.append('[v_left_{}]'.format(i))
        v_concat_pads.append('[v_body_{}]'.format(i))
        if i < len(t1_resolved) - 1:
            next_trans = junction_transitions[i]
            if next_trans and next_trans['type'] == 'transform':
                filter_lines.append(
                    "[v_right_{i}][v_left_{n}]blend=all_expr='(A+B)/2',setpts=PTS-STARTPTS[vtrans_{i}]".format(
                        i=i, n=i + 1
                    )
                )
                v_concat_pads.append('[vtrans_{}]'.format(i))
            elif next_trans and next_trans['type'] in FADE_TRANSITIONS:
                fade_color = 'white' if next_trans['type'] == 'fade_white' else 'black'
                filter_lines.append(
                    'color=c={}:s={}x{}:r={}:d=0.1,trim=start_frame=0:end_frame={},'
                    'setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vcenter_{}]'.format(
                        fade_color, out_w, out_h, out_fps, fps_mult, i
                    )
                )
                v_concat_pads.extend(['[v_right_{}]'.format(i), '[vcenter_{}]'.format(i)])
            elif next_trans and next_trans['type'] in SLIDE_TRANSITIONS:
                n_frames = next_trans['rampFrames'] * fps_mult
                d1 = n_frames + 1
                ease_expr = "if(lt((n+1)/{d1},0.5),4*pow((n+1)/{d1},3),1-pow(-2*(n+1)/{d1}+2,3)/2)".format(d1=d1)
                nt_type = next_trans['type']
                if nt_type == 'slide_left':
                    filter_lines.append(
                        "[v_right_{i}][v_left_{n}]hstack=inputs=2,crop=w={w}:h={h}:x='{w}*({ease})':y=0,setpts=PTS-STARTPTS[vtrans_{i}]".format(
                            i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr
                        )
                    )
                elif nt_type == 'slide_right':
                    filter_lines.append(
                        "[v_left_{n}][v_right_{i}]hstack=inputs=2,crop=w={w}:h={h}:x='{w}*(1-({ease}))':y=0,setpts=PTS-STARTPTS[vtrans_{i}]".format(
                            i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr
                        )
                    )
                elif nt_type == 'slide_up':
                    filter_lines.append(
                        "[v_right_{i}][v_left_{n}]vstack=inputs=2,crop=w={w}:h={h}:x=0:y='{h}*({ease})',setpts=PTS-STARTPTS[vtrans_{i}]".format(
                            i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr
                        )
                    )
                else:
                    filter_lines.append(
                        "[v_left_{n}][v_right_{i}]vstack=inputs=2,crop=w={w}:h={h}:x=0:y='{h}*(1-({ease}))',setpts=PTS-STARTPTS[vtrans_{i}]".format(
                            i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr
                        )
                    )
                v_concat_pads.append('[vtrans_{}]'.format(i))
            elif next_trans and next_trans['type'] == 'fast_forward':
                half_out = next_trans['rampFrames'] * fps_mult
                filter_lines.append(
                    "[v_right_{i}]tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,fps={fps},trim=start_frame=0:end_frame={ho},setpts=PTS-STARTPTS[vff_a_{i}]".format(
                        i=i, fps=out_fps, ho=half_out
                    )
                )
                filter_lines.append(
                    "[v_left_{n}]tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,fps={fps},trim=start_frame=0:end_frame={ho},setpts=PTS-STARTPTS[vff_b_{i}]".format(
                        i=i, n=i + 1, fps=out_fps, ho=half_out
                    )
                )
                v_concat_pads.extend(['[vff_a_{}]'.format(i), '[vff_b_{}]'.format(i)])
            elif next_trans and next_trans['type'] == 'fast_backward':
                v_concat_pads.append('[v_fb_{}]'.format(i))

    # Post-concat global Video Filters strip (Fog, Sepia, Black & White with 0-100% opacity)
    norm_filters = normalize_video_filters(project.get('filters'))
    filter_by_op = {'fog': {}, 'sepia': {}, 'bw': {}}
    for flt in norm_filters:
        op = flt.get('opacity', 100)
        if op <= 0:
            continue
        s_f = max(0, flt['startFrame'])
        e_f = min(total_track1_frames, flt['startFrame'] + flt['durationFrames'])
        if e_f <= s_f or total_track1_frames <= 0:
            continue
        t0 = s_f / float(FPS)
        t1 = max(t0 + 0.001, (e_f - 0.05) / float(FPS))
        filter_by_op[flt['type']].setdefault(op, []).append('between(t,{:.6f},{:.6f})'.format(t0, t1))

    sepia_by_op = filter_by_op['sepia']
    bw_by_op = filter_by_op['bw']
    fog_by_op = filter_by_op['fog']
    has_any_filter = bool(sepia_by_op or bw_by_op or fog_by_op)
    v_concat_out = '[vout_raw]' if has_any_filter else '[vout]'

    if len(v_concat_pads) == 1:
        filter_lines.append('{}null{}'.format(v_concat_pads[0], v_concat_out))
    else:
        filter_lines.append('{}concat=n={}:v=1:a=0{}'.format(''.join(v_concat_pads), len(v_concat_pads), v_concat_out))

    if has_any_filter:
        fx_chain = []
        for op, exprs in sepia_by_op.items():
            expr = '+'.join(exprs)
            if op == 100:
                fx_chain.append("colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:0:enable='{}'".format(expr))
            else:
                p = op / 100.0
                fx_chain.append(
                    "colorchannelmixer={rr:.3f}:{rg:.3f}:{rb:.3f}:0:{gr:.3f}:{gg:.3f}:{gb:.3f}:0:{br:.3f}:{bg:.3f}:{bb:.3f}:0:enable='{expr}'".format(
                        rr=1.0 - p + 0.393 * p, rg=0.769 * p, rb=0.189 * p,
                        gr=0.349 * p, gg=1.0 - p + 0.686 * p, gb=0.168 * p,
                        br=0.272 * p, bg=0.534 * p, bb=1.0 - p + 0.131 * p,
                        expr=expr,
                    )
                )
        for op, exprs in bw_by_op.items():
            expr = '+'.join(exprs)
            if op == 100:
                fx_chain.append("hue=s=0:enable='{}'".format(expr))
            else:
                fx_chain.append("hue=s={:.2f}:enable='{}'".format(max(0.0, 1.0 - op / 100.0), expr))
        for op, exprs in fog_by_op.items():
            expr = '+'.join(exprs)
            p = op / 100.0
            if op == 100:
                fx_chain.append("eq=brightness=0.08:contrast=0.76:saturation=0.68:enable='{}'".format(expr))
            else:
                fx_chain.append(
                    "eq=brightness={:.4f}:contrast={:.4f}:saturation={:.4f}:enable='{}'".format(
                        0.08 * p, 1.0 - 0.24 * p, 1.0 - 0.32 * p, expr
                    )
                )
        if fog_by_op:
            filter_lines.append('[vout_raw]{},format=yuv420p[v_fog_base_0]'.format(','.join(fx_chain)))
            fog_items = list(fog_by_op.items())
            for k, (op, exprs) in enumerate(fog_items):
                expr = '+'.join(exprs)
                p = op / 100.0
                veil_pad = 'v_fog_veil' if k == 0 else 'v_fog_veil_{}'.format(k)
                in_pad = 'v_fog_base_{}'.format(k)
                out_pad = 'vout' if k == len(fog_items) - 1 else 'v_fog_base_{}'.format(k + 1)
                if op == 100:
                    alpha_expr = "clip(255*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,165)"
                else:
                    max_a = max(1, js_round(165 * p))
                    alpha_expr = "clip(255*{:.4f}*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,{})".format(p, max_a)
                filter_lines.append(
                    "color=c=black@0.0:s=160x90:r={fps}:d=0.1,format=rgba,"
                    "geq=r='220':g='232':b='244':a='{alpha}',"
                    "trim=start_frame=0:end_frame=1,scale={w}:{h}:flags=bilinear[{vp}]".format(
                        fps=out_fps, alpha=alpha_expr, w=out_w, h=out_h, vp=veil_pad
                    )
                )
                filter_lines.append("[{ip}][{vp}]overlay=0:0:repeatlast=1:enable='{expr}',format=yuv420p[{opad}]".format(
                    ip=in_pad, vp=veil_pad, expr=expr, opad=out_pad
                ))
        else:
            filter_lines.append('[vout_raw]{},format=yuv420p[vout]'.format(','.join(fx_chain)))

    # Audio filter chains (48kHz stereo, exact sample trim, fades, adelay, amix + alimiter)
    a_seg_pads = []
    for j, aj in enumerate(audio_jobs):
        idx = aj['audioInputIdx']
        in_pad = next_audio_pad(idx)
        out_pad = '[aseg_{}]'.format(j)

        raw_sp = to_number(aj.get('speed'), 1.0)
        sp = raw_sp if raw_sp > 0 else 1.0
        start_sample = js_round((aj['inFrame'] / float(FPS)) * SAMPLE_RATE)
        end_sample = max(start_sample + 1, js_round((aj['outFrame'] / float(FPS)) * SAMPLE_RATE))
        clip_dur_sec = (aj['outFrame'] - aj['inFrame']) / float(FPS * sp)

        fade_in = min(aj['fadeInSec'], clip_dur_sec)
        fade_out = min(aj['fadeOutSec'], max(0.0, clip_dur_sec - fade_in))
        raw_start_frame = aj['timelineStartFrame']

        parts = [
            'aresample={}'.format(SAMPLE_RATE),
            'aformat=sample_fmts=fltp:channel_layouts=stereo',
            'atrim=start_sample={}:end_sample={}'.format(start_sample, end_sample),
            'asetpts=PTS-STARTPTS',
        ]
        if aj.get('mirrored'):
            parts.append('pan=stereo|c0=c1|c1=c0')
        if aj['reversed']:
            parts.extend(['areverse', 'asetpts=PTS-STARTPTS'])
        if abs(sp - 1.0) > 1e-4:
            atempo_chain = build_atempo_chain(sp)
            if atempo_chain:
                parts.append(atempo_chain)
        if abs(aj['volume'] - 1.0) > 1e-4:
            parts.append('volume={:.3f}'.format(aj['volume']))
        if fade_in > 0.001:
            parts.append('afade=t=in:st=0:d={:.3f}'.format(fade_in))
        if fade_out > 0.001:
            fade_out_start = max(0.0, clip_dur_sec - fade_out)
            parts.append('afade=t=out:st={:.3f}:d={:.3f}'.format(fade_out_start, fade_out))
        if raw_start_frame < 0:
            skip_sec = (-raw_start_frame) / float(FPS)
            parts.extend(['atrim=start={:.6f}'.format(skip_sec), 'asetpts=PTS-STARTPTS'])
        elif raw_start_frame > 0:
            delay_ms = max(0, js_round((raw_start_frame / float(FPS)) * 1000.0))
            if delay_ms > 0:
                parts.append('adelay={}|{}'.format(delay_ms, delay_ms))

        ff_bounds = aj.get('ffBounds')
        if isinstance(ff_bounds, dict):
            mute_exprs = []
            mb_f = ff_bounds.get('muteBeforeFrame')
            ma_f = ff_bounds.get('muteAfterFrame')
            if mb_f is not None and mb_f > 0:
                mute_exprs.append('lt(t,{:.6f})'.format(max(0.0, (mb_f - 0.05) / float(FPS))))
            if ma_f is not None:
                mute_exprs.append('gte(t,{:.6f})'.format(max(0.0, (ma_f - 0.05) / float(FPS))))
            if mute_exprs:
                parts.append("volume=0:enable='{}'".format('+'.join(mute_exprs)))

        filter_lines.append('{}{}{}'.format(in_pad, ','.join(parts), out_pad))
        a_seg_pads.append(out_pad)

    if len(a_seg_pads) > 1:
        filter_lines.append(
            '{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,'
            'alimiter=limit=0.98:level=disabled,atrim=0:{:.6f},asetpts=PTS-STARTPTS[aout]'.format(
                ''.join(a_seg_pads), len(a_seg_pads), total_video_seconds
            )
        )
    elif len(a_seg_pads) == 1:
        filter_lines.append(
            '{}alimiter=limit=0.98:level=disabled,atrim=0:{:.6f},asetpts=PTS-STARTPTS[aout]'.format(
                a_seg_pads[0], total_video_seconds
            )
        )

    codec = 'h265' if options.get('codec') == 'h265' else 'h264'
    encoder_mode = 'software' if options.get('encoderMode') == 'software' else 'hardware'
    hw_snap = get_hw_support_snapshot()
    use_vt = (
        encoder_mode == 'hardware'
        and (hw_snap['hevc_videotoolbox'] if codec == 'h265' else hw_snap['h264_videotoolbox'])
    )

    rate_control_mode = options.get('rateControlMode')
    if rate_control_mode == 'bitrate':
        raw_mbps = to_number(options.get('bitrateMbps'), 15.0)
        if raw_mbps <= 0:
            raw_mbps = 15.0
        mbps = max(2.0, min(80.0, raw_mbps))
        rate_args = [
            '-b:v', fmt_num_trim(mbps, 2) + 'M',
            '-maxrate', fmt_num_trim(mbps * 1.5, 2) + 'M',
            '-bufsize', fmt_num_trim(mbps * 2.0, 2) + 'M',
        ]
    elif rate_control_mode == 'crf':
        raw_crf = to_number(options.get('crf'), 18.0)
        if raw_crf <= 0:
            raw_crf = 18.0
        crf_val = max(14, min(32, js_round(raw_crf)))
        vt_q = max(1, min(100, js_round(100.0 - crf_val * 1.8)))
        rate_args = ['-q:v', str(vt_q)] if use_vt else ['-crf', str(crf_val)]
    else:
        raw_quality = options.get('quality')
        quality = raw_quality if raw_quality in ('super', 'high', 'medium', 'low') else 'high'
        vt_quality_map = {'super': '90', 'high': '85', 'medium': '75', 'low': '65'}
        sw_crf_map = {'super': '11', 'high': '14', 'medium': '18', 'low': '23'}
        rate_args = ['-q:v', vt_quality_map[quality]] if use_vt else ['-crf', sw_crf_map[quality]]

    if codec == 'h265':
        if use_vt:
            video_codec_args = ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1'] + rate_args + ['-tag:v', 'hvc1']
        else:
            video_codec_args = ['-c:v', 'libx265', '-preset', 'medium'] + rate_args + ['-tag:v', 'hvc1']
    elif use_vt:
        video_codec_args = ['-c:v', 'h264_videotoolbox', '-allow_sw', '1'] + rate_args
    else:
        video_codec_args = [
            '-c:v', 'libx264',
            '-preset', 'medium',
        ] + rate_args + [
            '-profile:v', 'high',
            '-level', '5.1' if out_w > 1920 else '4.1',
        ]

    raw_abr = re.sub(r'\s*kbps$', 'k', str(options.get('audioBitrate') or '192k').lower())
    audio_bitrate = raw_abr if raw_abr in ALLOWED_AUDIO_BITRATES else '192k'

    raw_base = str(options.get('filename') or project.get('name') or 'export')
    raw_base = re.sub(r'\.mp4$', '', raw_base, flags=re.IGNORECASE)
    safe_base = sanitize_filename_component(raw_base).strip() or 'export'
    timestamp = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H-%M-%S')
    out_filename = '{}_{}.mp4'.format(safe_base, timestamp)
    out_path = os.path.join(paths_obj['exportsDir'], out_filename)

    filter_complex = ';'.join(filter_lines)
    ffmpeg_args = ['-y', '-hide_banner']
    for media_path in unique_input_paths:
        ffmpeg_args.extend(['-i', media_path])

    filter_script_path = None
    if len(filter_complex) > 24000:
        filter_script_path = os.path.join(paths_obj['exportsDir'], '.filter_{}.txt'.format(int(time.time() * 1000)))
        with open(filter_script_path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(filter_complex)
        ffmpeg_args.extend(['-filter_complex_script', filter_script_path])
    else:
        ffmpeg_args.extend(['-filter_complex', filter_complex])

    ffmpeg_args.extend(['-map', '[vout]'])
    if len(a_seg_pads) > 0:
        ffmpeg_args.extend(['-map', '[aout]', '-c:a', 'aac', '-ar', str(SAMPLE_RATE), '-ac', '2', '-b:a', audio_bitrate])
    else:
        ffmpeg_args.append('-an')

    ffmpeg_args.extend(video_codec_args)
    ffmpeg_args.extend([
        '-pix_fmt', 'yuv420p',
        '-r', str(out_fps),
        '-t', '{:.6f}'.format(total_video_seconds),
        '-movflags', '+faststart',
        out_path,
    ])

    return {
        'ffmpegArgs': ffmpeg_args,
        'outFilename': out_filename,
        'outPath': out_path,
        'totalVideoSeconds': total_video_seconds,
        'filterScriptPath': filter_script_path,
        'encoderUsed': video_codec_args[1],
        'targetFps': target_fps,
        'interpolationEngine': interp_engine,
        'rifeTasks': rife_tasks,
        'pathsObj': paths_obj,
    }


def _run_export_worker(job_id, plan):
    stderr_tail = ''
    try:
        rife_tasks = plan.get('rifeTasks') or []
        ffmpeg_base_pct = 0
        ffmpeg_span_pct = 100.0
        if rife_tasks:
            ffmpeg_base_pct = 60
            ffmpeg_span_pct = 40.0
            total_tasks = len(rife_tasks)
            for t_idx, task in enumerate(rife_tasks):
                cache_path = task['cachePath']
                if not (os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0):
                    def on_rife_pct(sub_pct, idx=t_idx):
                        overall = min(59, js_round(((idx + (sub_pct / 100.0)) / float(total_tasks)) * 60.0))
                        with export_jobs_lock:
                            job = export_jobs.get(job_id)
                            if job is not None:
                                job['stage'] = 'rife'
                                job['percent'] = max(job['percent'], overall)

                    _run_source_48_generation(
                        plan['pathsObj'],
                        plan['pathsObj']['id'],
                        task['sourceId'],
                        'rife',
                        progress_cb=on_rife_pct,
                    )
                done_overall = min(60, js_round(((t_idx + 1) / float(total_tasks)) * 60.0))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None:
                        job['stage'] = 'rife'
                        job['percent'] = max(job['percent'], done_overall)

        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if job is not None:
                job['stage'] = 'encoding'
                job['percent'] = max(job['percent'], ffmpeg_base_pct)

        proc = subprocess.Popen(
            [ffmpeg_path] + plan['ffmpegArgs'],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        carry = ''
        while True:
            chunk = proc.stderr.read(4096)
            if not chunk:
                break
            text = chunk.decode('utf-8', errors='replace')
            stderr_tail = (stderr_tail + text)[-6000:]
            combined = carry + text
            lines = re.split(r'\r\n|\r|\n', combined)
            carry = lines.pop() if lines else ''
            for line in lines:
                t = parse_ffmpeg_time_to_seconds(line)
                if t is not None and plan['totalVideoSeconds'] > 0:
                    sub = min(1.0, max(0.0, t / plan['totalVideoSeconds']))
                    pct = min(99, js_round(ffmpeg_base_pct + sub * ffmpeg_span_pct))
                    with export_jobs_lock:
                        job = export_jobs.get(job_id)
                        if job is not None:
                            job['percent'] = max(job['percent'], pct)
        if carry:
            t = parse_ffmpeg_time_to_seconds(carry)
            if t is not None and plan['totalVideoSeconds'] > 0:
                sub = min(1.0, max(0.0, t / plan['totalVideoSeconds']))
                pct = min(99, js_round(ffmpeg_base_pct + sub * ffmpeg_span_pct))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None:
                        job['percent'] = max(job['percent'], pct)

        code = proc.wait()
        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if job is not None:
                if code == 0 and os.path.exists(plan['outPath']):
                    job['status'] = 'completed'
                    job['stage'] = 'completed'
                    job['percent'] = 100
                    job['completedAt'] = iso_now()
                else:
                    job['status'] = 'failed'
                    job['stage'] = 'failed'
                    tail_lines = re.split(r'\r?\n', stderr_tail.strip())
                    job['error'] = '\n'.join(tail_lines[-6:]).strip() or 'FFmpeg exited with code {}'.format(code)
    except Exception as exc:
        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if job is not None:
                job['status'] = 'failed'
                job['stage'] = 'failed'
                job['error'] = str(exc)
    finally:
        fsp = plan.get('filterScriptPath')
        if fsp and os.path.exists(fsp):
            try:
                os.unlink(fsp)
            except Exception:
                pass


def _run_extract_audio_worker(job_id, paths_obj, source_path, target_name, target_path):
    tmp_path = os.path.join(
        paths_obj['sourcesDir'],
        '.tmp_extract_{}_{}.m4a'.format(os.getpid(), secrets.token_hex(4)),
    )
    try:
        ensure_project_dirs(paths_obj)
        if not os.path.isfile(target_path):
            args = [
                ffmpeg_path,
                '-y',
                '-hide_banner',
                '-loglevel', 'error',
                '-i', source_path,
                '-vn',
                '-c:a', 'aac',
                '-b:a', '192k',
                '-ar', str(SAMPLE_RATE),
                '-ac', '2',
                '-movflags', '+faststart',
                tmp_path,
            ]
            res = subprocess.run(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=300,
                check=False,
            )
            if res.returncode != 0 or not os.path.isfile(tmp_path) or os.path.getsize(tmp_path) == 0:
                err_msg = (res.stderr.decode('utf-8', errors='replace') or '').strip()
                raise RuntimeError(err_msg or 'FFmpeg exited with code {}'.format(res.returncode))
            os.replace(tmp_path, target_path)

        src_obj = inspect_and_cache_source(
            paths_obj,
            paths_obj['id'],
            target_path,
            target_name,
            'copied',
        )

        final_src = src_obj
        reused_flag = False
        with project_write_lock:
            project = read_project_json(paths_obj)
            if not project:
                raise RuntimeError('Project not found while finishing audio extraction')
            if not isinstance(project.get('sources'), list):
                project['sources'] = []
            existing = next(
                (
                    s for s in project['sources']
                    if isinstance(s, dict)
                    and str(s.get('name') or '').lower() == target_name.lower()
                    and s.get('path')
                    and os.path.isfile(str(s.get('path')))
                ),
                None,
            )
            if existing:
                final_src = existing
                reused_flag = True
                if src_obj.get('id') and src_obj['id'] != existing.get('id') and os.path.isdir(paths_obj['cacheDir']):
                    for entry in os.listdir(paths_obj['cacheDir']):
                        if entry.startswith(src_obj['id'] + '.') or entry.startswith(src_obj['id'] + '_'):
                            try:
                                os.unlink(os.path.join(paths_obj['cacheDir'], entry))
                            except Exception:
                                pass
            else:
                project['sources'].append(src_obj)
                project['updatedAt'] = iso_now()
                write_project_json_atomic(paths_obj, project)

        with audio_extract_jobs_lock:
            job = audio_extract_jobs.get(job_id)
            if job is not None:
                job['status'] = 'completed'
                job['reused'] = reused_flag
                job['source'] = final_src
                job['completedAt'] = iso_now()
    except Exception as exc:
        with audio_extract_jobs_lock:
            job = audio_extract_jobs.get(job_id)
            if job is not None:
                job['status'] = 'failed'
                job['error'] = str(exc) or 'Audio extraction failed'
    finally:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except Exception:
                pass


# ---------------------------------------------------------------------------
# 48 fps Video Interpolation Workers (FFmpeg Native & RIFE AI)
# ---------------------------------------------------------------------------

def _get_rife_chunk_frames():
    raw = str(os.environ.get('GCUT_RIFE_CHUNK_FRAMES') or '').strip()
    if raw:
        val = js_round(to_number(raw, DEFAULT_RIFE_CHUNK_FRAMES))
        return max(2, val)
    return DEFAULT_RIFE_CHUNK_FRAMES


def _get_fast_cache_video_codec_args():
    hw_snap = get_hw_support_snapshot()
    if hw_snap.get('h264_videotoolbox'):
        return ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-q:v', '85']
    return ['-c:v', 'libx264', '-preset', 'medium', '-crf', '14']


def _probe_video_interp_info(file_path):
    info = run_ffprobe(file_path)
    streams = info.get('streams') or []
    fmt = info.get('format') or {}
    v_stream = next((s for s in streams if s.get('codec_type') == 'video'), None)
    if not v_stream:
        raise RuntimeError('No video stream found in source file')
    a_stream = next((s for s in streams if s.get('codec_type') == 'audio'), None)
    duration_sec = to_number(fmt.get('duration'), 0.0) or to_number(v_stream.get('duration'), 0.0) or 1.0
    source_fps = parse_frame_rate(v_stream.get('r_frame_rate') or v_stream.get('avg_frame_rate'))
    return {
        'durationSec': max(0.05, duration_sec),
        'sourceFps': source_fps,
        'hasAudio': a_stream is not None,
    }


def _parse_scdet_cut_frames(stderr_text):
    cuts = set()
    for m in re.finditer(r'lavfi\.scd\.time:\s*([0-9]+(?:\.[0-9]+)?)', stderr_text or ''):
        idx = js_round(float(m.group(1)) * float(FPS))
        if idx > 0:
            cuts.add(idx)
    return cuts


def _interpolate_video_ffmpeg(src_path, tmp_out_path, info, progress_cb=None):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    args = [
        ffmpeg_path, '-y', '-hide_banner',
        '-i', src_path,
        '-vf',
        'fps={},scale=trunc(iw/2)*2:trunc(ih/2)*2,'
        'minterpolate=fps=48:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff:scd_threshold=10'.format(FPS),
    ] + _get_fast_cache_video_codec_args() + [
        '-pix_fmt', 'yuv420p',
        '-r', '48',
        '-video_track_timescale', '48000',
    ]
    if info.get('hasAudio'):
        args.extend(['-c:a', 'aac', '-b:a', '192k', '-ar', str(SAMPLE_RATE), '-ac', '2'])
    else:
        args.append('-an')
    args.extend(['-movflags', '+faststart', tmp_out_path])

    proc = subprocess.Popen(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    stderr_tail = ''
    carry = ''
    dur_sec = max(0.05, float(info.get('durationSec') or 1.0))
    while True:
        chunk = proc.stderr.read(4096)
        if not chunk:
            break
        text = chunk.decode('utf-8', errors='replace')
        stderr_tail = (stderr_tail + text)[-4000:]
        combined = carry + text
        lines = re.split(r'\r\n|\r|\n', combined)
        carry = lines.pop() if lines else ''
        if progress_cb:
            for line in lines:
                t = parse_ffmpeg_time_to_seconds(line)
                if t is not None:
                    progress_cb(min(99, max(1, js_round((t / dur_sec) * 100.0))))
    if carry and progress_cb:
        t = parse_ffmpeg_time_to_seconds(carry)
        if t is not None:
            progress_cb(min(99, max(1, js_round((t / dur_sec) * 100.0))))
    code = proc.wait()
    if code != 0 or not os.path.isfile(tmp_out_path) or os.path.getsize(tmp_out_path) == 0:
        raise RuntimeError(stderr_tail.strip() or 'FFmpeg 48fps interpolation exited with code {}'.format(code))


def _interpolate_video_rife(src_path, tmp_out_path, info, progress_cb=None):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    if not (rife_path and rife_model_dir):
        raise RuntimeError('RIFE AI interpolation is unavailable (rife-ncnn-vulkan or model directory not found)')

    chunk_frames = _get_rife_chunk_frames()
    work_dir = tempfile.mkdtemp(prefix='gcut_rife_')
    try:
        norm24_path = os.path.join(work_dir, 'norm24.mp4')
        norm_args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'info',
            '-i', src_path, '-an',
            '-vf', 'fps={},scale=trunc(iw/2)*2:trunc(ih/2)*2,scdet=t=12'.format(FPS),
            '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-g', '1',
            '-pix_fmt', 'yuv420p', '-video_track_timescale', '24000',
            norm24_path,
        ]
        norm_res = subprocess.run(
            norm_args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=1800,
            check=False,
        )
        norm_stderr = norm_res.stderr.decode('utf-8', errors='replace')
        if norm_res.returncode != 0 or not os.path.isfile(norm24_path):
            raise RuntimeError(norm_stderr.strip() or 'Failed normalizing video to 24fps for RIFE')

        cut_frames = _parse_scdet_cut_frames(norm_stderr)
        norm_probe = run_ffprobe(norm24_path)
        norm_v = next((s for s in (norm_probe.get('streams') or []) if s.get('codec_type') == 'video'), {})
        total_24 = int(to_number(norm_v.get('nb_frames'), 0))
        if total_24 <= 0:
            norm_dur = to_number((norm_probe.get('format') or {}).get('duration'), info['durationSec'])
            total_24 = max(1, js_round(norm_dur * float(FPS)))

        if progress_cb:
            progress_cb(10)

        chunk_paths = []
        codec_args = _get_fast_cache_video_codec_args()
        chunk_idx = 0
        a_frame = 0
        while a_frame < total_24:
            b_frame = min(total_24, a_frame + chunk_frames)
            chunk_len = b_frame - a_frame
            extract_count = chunk_len + 1 if b_frame < total_24 else chunk_len

            in_dir = os.path.join(work_dir, 'in')
            out_dir = os.path.join(work_dir, 'out')
            shutil.rmtree(in_dir, ignore_errors=True)
            shutil.rmtree(out_dir, ignore_errors=True)
            os.makedirs(in_dir, exist_ok=True)
            os.makedirs(out_dir, exist_ok=True)

            ss_sec = max(0.0, (a_frame - 0.25) / float(FPS)) if a_frame > 0 else 0.0
            ext_args = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-ss', '{:.6f}'.format(ss_sec),
                '-i', norm24_path,
                '-frames:v', str(extract_count),
                os.path.join(in_dir, '%08d.png'),
            ]
            ext_res = subprocess.run(
                ext_args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                timeout=300, check=False,
            )
            if ext_res.returncode != 0:
                raise RuntimeError(ext_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed extracting RIFE frames')

            in_files = sorted(f for f in os.listdir(in_dir) if f.lower().endswith('.png'))
            if not in_files:
                raise RuntimeError('RIFE chunk extraction yielded 0 frames')

            expected_out = chunk_len * 2
            if len(in_files) == 1:
                first_png = os.path.join(in_dir, in_files[0])
                shutil.copy2(first_png, os.path.join(out_dir, '00000001.png'))
                shutil.copy2(first_png, os.path.join(out_dir, '00000002.png'))
            else:
                rife_args = [
                    rife_path,
                    '-i', in_dir,
                    '-o', out_dir,
                    '-m', rife_model_dir,
                    '-f', '%08d.png',
                    '-j', '2:2:2',
                ]
                rife_res = subprocess.run(
                    rife_args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    timeout=1800, check=False,
                )
                if rife_res.returncode != 0:
                    err_txt = (
                        rife_res.stderr.decode('utf-8', errors='replace')
                        or rife_res.stdout.decode('utf-8', errors='replace')
                    ).strip()
                    raise RuntimeError(err_txt or 'rife-ncnn-vulkan failed with code {}'.format(rife_res.returncode))

            # Trim lookahead tail frames so chunk has exact expected_out = 2 * chunk_len frames
            for fname in os.listdir(out_dir):
                m_idx = re.match(r'^(\d+)\.png$', fname, re.IGNORECASE)
                if m_idx and int(m_idx.group(1)) > expected_out:
                    os.unlink(os.path.join(out_dir, fname))

            # Overwrite any RIFE midpoint generated across a scene cut with clean preceding frame
            for cut_f in cut_frames:
                if a_frame < cut_f <= b_frame:
                    bad_idx = 2 * (cut_f - a_frame)
                    prev_idx = bad_idx - 1
                    if 1 <= prev_idx and bad_idx <= expected_out:
                        prev_png = os.path.join(out_dir, '{:08d}.png'.format(prev_idx))
                        bad_png = os.path.join(out_dir, '{:08d}.png'.format(bad_idx))
                        if os.path.isfile(prev_png) and os.path.isfile(bad_png):
                            shutil.copy2(prev_png, bad_png)

            chunk_mp4 = os.path.join(work_dir, 'chunk_{:05d}.mp4'.format(chunk_idx))
            enc_args = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-framerate', '48',
                '-i', os.path.join(out_dir, '%08d.png'),
                '-frames:v', str(expected_out),
                '-an',
            ] + codec_args + [
                '-pix_fmt', 'yuv420p',
                '-r', '48',
                '-video_track_timescale', '48000',
                chunk_mp4,
            ]
            enc_res = subprocess.run(
                enc_args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                timeout=600, check=False,
            )
            if enc_res.returncode != 0 or not os.path.isfile(chunk_mp4):
                raise RuntimeError(enc_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed encoding RIFE chunk')

            chunk_paths.append(chunk_mp4)
            shutil.rmtree(in_dir, ignore_errors=True)
            shutil.rmtree(out_dir, ignore_errors=True)
            if progress_cb:
                progress_cb(min(92, 10 + js_round((b_frame / float(total_24)) * 82.0)))

            chunk_idx += 1
            a_frame = b_frame

        concat_txt = os.path.join(work_dir, 'chunks.txt')
        with open(concat_txt, 'w', encoding='utf-8', newline='\n') as f:
            for cp in chunk_paths:
                escaped = cp.replace('\\', '/').replace("'", "'\\''")
                f.write("file '{}'\n".format(escaped))

        concat_args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-f', 'concat', '-safe', '0', '-i', concat_txt,
        ]
        if info.get('hasAudio'):
            concat_args.extend([
                '-i', src_path,
                '-map', '0:v:0', '-map', '1:a:0',
                '-c:v', 'copy',
                '-c:a', 'aac', '-b:a', '192k', '-ar', str(SAMPLE_RATE), '-ac', '2',
            ])
        else:
            concat_args.extend(['-map', '0:v:0', '-c:v', 'copy', '-an'])
        concat_args.extend(['-movflags', '+faststart', tmp_out_path])

        concat_res = subprocess.run(
            concat_args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            timeout=600, check=False,
        )
        if concat_res.returncode != 0 or not os.path.isfile(tmp_out_path) or os.path.getsize(tmp_out_path) == 0:
            raise RuntimeError(concat_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed muxing RIFE 48fps video')
        if progress_cb:
            progress_cb(99)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _run_source_48_generation(paths_obj, proj_id, source_id, engine, progress_cb=None):
    eng = normalize_interpolation_engine(engine)
    with project_write_lock:
        project = read_project_json(paths_obj)
        if not project:
            raise RuntimeError('Project not found')
        sources = project.get('sources') if isinstance(project.get('sources'), list) else []
        source = next((s for s in sources if isinstance(s, dict) and s.get('id') == source_id), None)
        if not source:
            raise RuntimeError('Source not found in project')
        if source.get('mediaType') != 'video':
            raise RuntimeError('Only video sources can be interpolated to 48 fps')
        src_path = source.get('path')
        if not src_path or not os.path.isfile(str(src_path)):
            raise RuntimeError('Source video file is missing on disk')
        src_snapshot = copy.deepcopy(source)

    if is_source_natively_48fps(src_snapshot):
        return {'source': src_snapshot, 'reused': True, 'skippedNative': True}

    ensure_project_dirs(paths_obj)
    cache_filename = get_source_48_cache_filename(source_id, eng)
    cache_path = os.path.join(paths_obj['cacheDir'], cache_filename)
    reused = os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0

    if not reused:
        tmp_out = os.path.join(
            paths_obj['cacheDir'],
            '.tmp_48fps_{}_{}_{}.mp4'.format(source_id, eng, secrets.token_hex(4)),
        )
        try:
            info = _probe_video_interp_info(src_path)
            if eng == 'rife':
                _interpolate_video_rife(src_path, tmp_out, info, progress_cb=progress_cb)
            else:
                _interpolate_video_ffmpeg(src_path, tmp_out, info, progress_cb=progress_cb)
            os.replace(tmp_out, cache_path)
        finally:
            if os.path.exists(tmp_out):
                try:
                    os.unlink(tmp_out)
                except Exception:
                    pass

    stream_url = '/api/projects/{}/stream/{}?variant=48&engine={}'.format(
        urllib.parse.quote(proj_id), urllib.parse.quote(source_id), eng
    )
    meta = {
        'engine': eng,
        'fps': 48,
        'cacheFile': cache_filename,
        'streamUrl': stream_url,
        'createdAt': iso_now(),
    }

    updated_src = None
    with project_write_lock:
        fresh_proj = read_project_json(paths_obj)
        if not fresh_proj:
            raise RuntimeError('Project deleted during interpolation')
        fresh_sources = fresh_proj.get('sources') if isinstance(fresh_proj.get('sources'), list) else []
        target = next((s for s in fresh_sources if isinstance(s, dict) and s.get('id') == source_id), None)
        if target is None:
            raise RuntimeError('Source deleted during interpolation')
        target['interpolated48'] = meta
        fresh_proj['updatedAt'] = iso_now()
        write_project_json_atomic(paths_obj, fresh_proj)
        updated_src = copy.deepcopy(target)

    return {'source': updated_src, 'reused': reused, 'skippedNative': False}


def _interp_worker_loop():
    while True:
        job_id = interp_queue.get()
        try:
            with interp_jobs_lock:
                job = interp_jobs.get(job_id)
                if not job or job.get('status') in ('completed', 'failed'):
                    continue
                job['status'] = 'running'
                job['startedAt'] = iso_now()
                job['percent'] = max(job.get('percent', 0), 1)
                proj_id = job['projectId']
                source_id = job['sourceId']
                engine = job['engine']

            paths_obj = get_project_paths(proj_id)
            if not paths_obj:
                raise RuntimeError('Invalid project id')

            def on_progress(pct):
                with interp_jobs_lock:
                    j = interp_jobs.get(job_id)
                    if j is not None:
                        j['percent'] = max(j.get('percent', 0), min(99, int(pct)))

            res = _run_source_48_generation(paths_obj, proj_id, source_id, engine, progress_cb=on_progress)
            with interp_jobs_lock:
                j = interp_jobs.get(job_id)
                if j is not None:
                    j['status'] = 'completed'
                    j['percent'] = 100
                    j['reused'] = bool(res.get('reused'))
                    j['skippedNative'] = bool(res.get('skippedNative'))
                    j['source'] = res.get('source')
                    j['completedAt'] = iso_now()
        except Exception as exc:
            with interp_jobs_lock:
                j = interp_jobs.get(job_id)
                if j is not None:
                    j['status'] = 'failed'
                    j['error'] = str(exc) or '48 fps interpolation failed'
        finally:
            interp_queue.task_done()


def _ensure_interp_worker_started():
    global interp_worker_started
    if not interp_worker_started:
        t = threading.Thread(target=_interp_worker_loop, daemon=True)
        t.start()
        interp_worker_started = True


def _enqueue_source_interpolation(paths_obj, source, engine):
    proj_id = paths_obj['id']
    source_id = source.get('id')
    eng = normalize_interpolation_engine(engine)

    if is_source_natively_48fps(source):
        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'engine': eng,
            'targetFps': 48,
            'status': 'completed',
            'percent': 100,
            'reused': True,
            'skippedNative': True,
            'source': copy.deepcopy(source),
            'error': None,
            'createdAt': iso_now(),
            'startedAt': iso_now(),
            'completedAt': iso_now(),
        }
        with interp_jobs_lock:
            interp_jobs[job_id] = job
            return copy.deepcopy(job), False

    cache_path = get_source_48_cache_path(paths_obj, source_id, eng)
    if os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0:
        res = _run_source_48_generation(paths_obj, proj_id, source_id, eng)
        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'engine': eng,
            'targetFps': 48,
            'status': 'completed',
            'percent': 100,
            'reused': True,
            'skippedNative': False,
            'source': res['source'],
            'error': None,
            'createdAt': iso_now(),
            'startedAt': iso_now(),
            'completedAt': iso_now(),
        }
        with interp_jobs_lock:
            interp_jobs[job_id] = job
            return copy.deepcopy(job), False

    with interp_jobs_lock:
        _ensure_interp_worker_started()
        for existing in interp_jobs.values():
            if (
                existing.get('projectId') == proj_id
                and existing.get('sourceId') == source_id
                and existing.get('engine') == eng
                and existing.get('status') in ('queued', 'running')
            ):
                return copy.deepcopy(existing), True

        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'engine': eng,
            'targetFps': 48,
            'status': 'queued',
            'percent': 0,
            'reused': False,
            'skippedNative': False,
            'source': None,
            'error': None,
            'createdAt': iso_now(),
            'startedAt': None,
            'completedAt': None,
        }
        interp_jobs[job_id] = job
        interp_queue.put(job_id)
        return copy.deepcopy(job), True


# ---------------------------------------------------------------------------
# HTTP Request Handler & Server
# ---------------------------------------------------------------------------

RE_PROJECT_ROOT = re.compile(r'^/api/projects/([^/]+)$')
RE_PROJECT_DUPLICATE = re.compile(r'^/api/projects/([^/]+)/duplicate$')
RE_PROJECT_MERGE_INTO = re.compile(r'^/api/projects/([^/]+)/merge-into$')
RE_PROJECT_EXPORT_ZIP = re.compile(r'^/api/projects/([^/]+)/export-zip$')
RE_PROJECT_SOURCES_UPLOAD = re.compile(r'^/api/projects/([^/]+)/sources/upload$')
RE_PROJECT_SOURCES_LINK = re.compile(r'^/api/projects/([^/]+)/sources/link$')
RE_PROJECT_VERIFY_SOURCES = re.compile(r'^/api/projects/([^/]+)/verify-sources$')
RE_PROJECT_RELINK = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/relink$')
RE_PROJECT_EXTRACT_AUDIO = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/extract-audio$')
RE_PROJECT_EXTRACT_AUDIO_JOB = re.compile(r'^/api/projects/([^/]+)/extract-audio/([^/]+)$')
RE_PROJECT_INTERPOLATE = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/interpolate$')
RE_PROJECT_INTERPOLATE_IN_USE = re.compile(r'^/api/projects/([^/]+)/interpolate-in-use$')
RE_PROJECT_INTERPOLATE_LIST = re.compile(r'^/api/projects/([^/]+)/interpolate$')
RE_PROJECT_INTERPOLATE_JOB = re.compile(r'^/api/projects/([^/]+)/interpolate/([^/]+)$')
RE_PROJECT_MEDIA_DELETE = re.compile(r'^/api/projects/([^/]+)/media/([^/]+)$')
RE_PROJECT_STREAM = re.compile(r'^/api/projects/([^/]+)/stream/([^/]+)$')
RE_PROJECT_CACHE = re.compile(r'^/api/projects/([^/]+)/cache/([^/]+)$')
RE_PROJECT_EXPORT = re.compile(r'^/api/projects/([^/]+)/export$')
RE_PROJECT_EXPORTS_LIST = re.compile(r'^/api/projects/([^/]+)/exports$')
RE_PROJECT_EXPORT_FILE = re.compile(r'^/api/projects/([^/]+)/exports/file/([^/]+)$')
RE_PROJECT_EXPORT_JOB = re.compile(r'^/api/projects/([^/]+)/exports/([^/]+)$')
RE_PNG_DOWNLOAD = re.compile(r'^/api/tools/png1080/download/([^/]+)$')


def _is_disconnect_error(exc):
    return isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError))


class GCutRequestHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, format, *args):
        # Suppress per-request access logs; startup and error logs remain clean
        pass

    def _active_port(self):
        env_port = os.environ.get('PORT')
        if env_port and env_port.isdigit():
            return int(env_port)
        try:
            return self.server.server_address[1]
        except Exception:
            return PORT

    def _add_no_store_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')

    def send_json(self, status_code, payload, head_only=False):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        try:
            self.send_response(status_code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
        except OSError as exc:
            if not _is_disconnect_error(exc):
                raise

    def send_text(self, status_code, text, content_type='text/plain; charset=utf-8', head_only=False):
        body = text.encode('utf-8') if isinstance(text, str) else bytes(text)
        try:
            self.send_response(status_code)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
        except OSError as exc:
            if not _is_disconnect_error(exc):
                raise

    def send_file_response(self, file_path, content_type=None, no_store=False, download_name=None, head_only=False):
        if not os.path.isfile(file_path):
            return self.send_text(404, 'Not found', head_only=head_only)
        headers_sent = False
        try:
            size = os.path.getsize(file_path)
            if not content_type:
                _, ext = os.path.splitext(file_path)
                ext_lower = ext.lower()
                content_type = STATIC_MIME_MAP.get(ext_lower)
                if not content_type:
                    guessed, _ = mimetypes.guess_type(file_path)
                    content_type = guessed or 'application/octet-stream'

            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(size))
            if no_store:
                self._add_no_store_headers()
            if download_name:
                safe_ascii = sanitize_filename_component(download_name).replace('"', '_')
                quoted = urllib.parse.quote(download_name)
                self.send_header(
                    'Content-Disposition',
                    'attachment; filename="{}"; filename*=UTF-8\'\'{}'.format(safe_ascii, quoted),
                )
            self.end_headers()
            headers_sent = True
            if head_only:
                return
            with open(file_path, 'rb') as f:
                while True:
                    chunk = f.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        except OSError as exc:
            if not _is_disconnect_error(exc) and not headers_sent:
                self.send_text(500, str(exc), head_only=head_only)

    def read_json_body(self):
        raw_len = self.headers.get('Content-Length', '0')
        try:
            length = int(raw_len)
        except ValueError:
            length = 0
        if length > MAX_JSON_BODY_BYTES:
            # Drain or close cleanly so client receives 413
            self.close_connection = True
            raise ValueError('Request body too large')
        if length <= 0:
            return {}
        data = self.rfile.read(length)
        if not data or not data.strip():
            return {}
        return json.loads(data.decode('utf-8'))

    def _drain_request_body(self):
        raw_len = self.headers.get('Content-Length')
        if not raw_len:
            return
        try:
            remaining = int(raw_len)
        except ValueError:
            return
        while remaining > 0:
            chunk = self.rfile.read(min(65536, remaining))
            if not chunk:
                break
            remaining -= len(chunk)

    def _parse_url(self):
        parsed = urllib.parse.urlsplit(self.path)
        raw_path = parsed.path or '/'
        # Normalize trailing slash (except '/') to match Express default non-strict routing
        norm_path = raw_path if raw_path == '/' else raw_path.rstrip('/')
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        return norm_path, query

    def do_HEAD(self):
        return self._handle_get_or_head(head_only=True)

    def do_GET(self):
        return self._handle_get_or_head(head_only=False)

    def _handle_get_or_head(self, head_only=False):
        req_path, query = self._parse_url()

        if req_path == '/api/system/status':
            ver_info = load_local_version_info()
            return self.send_json(200, {
                'version': ver_info['version'],
                'changelog': ver_info['changelog'],
                'ffmpegFound': bool(ffmpeg_path),
                'ffprobeFound': bool(ffprobe_path),
                'ffmpegPath': ffmpeg_path,
                'ffprobePath': ffprobe_path,
                'rifeFound': bool(rife_path and rife_model_dir),
                'rifeBinaryFound': bool(rife_path),
                'rifePath': rife_path,
                'rifeModelDir': rife_model_dir,
                'rifeModelName': os.path.basename(rife_model_dir) if rife_model_dir else None,
                'hwSupport': get_hw_support_snapshot(),
                'downloadsDir': DOWNLOADS_DIR if os.path.exists(DOWNLOADS_DIR) else get_home_dir(),
                'projectsRoot': PROJECTS_ROOT,
                'installHint': 'brew install ffmpeg',
            }, head_only=head_only)

        if req_path == '/api/system/version':
            return self.send_json(200, load_local_version_info(), head_only=head_only)

        if req_path == '/api/system/check-update':
            return self.send_json(200, check_remote_update(), head_only=head_only)

        if req_path == '/api/health':
            return self.send_json(200, {
                'ok': True,
                'app': 'gCut',
                'port': self._active_port(),
                'ts': int(time.time() * 1000),
            }, head_only=head_only)

        if req_path == '/api/fs/browse':
            return self._handle_fs_browse(query, head_only=head_only)

        m = RE_PNG_DOWNLOAD.match(req_path)
        if m:
            token = urllib.parse.unquote(m.group(1))
            with png_registry_lock:
                entry = converted_png_registry.get(token)
            if not entry or not entry.get('filePath') or not os.path.isfile(entry['filePath']):
                return self.send_text(404, 'Converted PNG file not found', head_only=head_only)
            return self.send_file_response(
                entry['filePath'],
                content_type='image/png',
                download_name=entry['filename'],
                head_only=head_only,
            )

        if req_path == '/api/projects':
            return self._handle_list_projects(head_only=head_only)

        m = RE_PROJECT_STREAM.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            source_id = urllib.parse.unquote(m.group(2))
            return self._handle_stream_source(proj_id, source_id, query=query, head_only=head_only)

        m = RE_PROJECT_CACHE.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            filename = urllib.parse.unquote(m.group(2))
            return self._handle_get_cache(proj_id, filename, head_only=head_only)

        m = RE_PROJECT_EXPORT_FILE.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            filename = urllib.parse.unquote(m.group(2))
            return self._handle_download_export(proj_id, filename, head_only=head_only)

        m = RE_PROJECT_EXPORTS_LIST.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            return self._handle_list_exports(proj_id, head_only=head_only)

        m = RE_PROJECT_EXPORT_JOB.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            job_id = urllib.parse.unquote(m.group(2))
            with export_jobs_lock:
                job = copy.deepcopy(export_jobs.get(job_id))
            if not job or job.get('projectId') != proj_id:
                return self.send_json(404, {'error': 'Export job not found'}, head_only=head_only)
            return self.send_json(200, {'job': job}, head_only=head_only)

        m = RE_PROJECT_EXPORT_ZIP.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            return self._handle_export_project_zip(proj_id, head_only=head_only)

        m = RE_PROJECT_EXTRACT_AUDIO_JOB.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            job_id = urllib.parse.unquote(m.group(2))
            with audio_extract_jobs_lock:
                job = copy.deepcopy(audio_extract_jobs.get(job_id))
            if not job or job.get('projectId') != proj_id:
                return self.send_json(404, {'error': 'Audio extraction job not found'}, head_only=head_only)
            return self.send_json(200, {'job': job}, head_only=head_only)

        m = RE_PROJECT_INTERPOLATE_LIST.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            with interp_jobs_lock:
                jobs = [
                    copy.deepcopy(j) for j in interp_jobs.values()
                    if j.get('projectId') == proj_id
                ]
            return self.send_json(200, {'jobs': jobs}, head_only=head_only)

        m = RE_PROJECT_INTERPOLATE_JOB.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            job_id = urllib.parse.unquote(m.group(2))
            with interp_jobs_lock:
                job = copy.deepcopy(interp_jobs.get(job_id))
            if not job or job.get('projectId') != proj_id:
                return self.send_json(404, {'error': 'Interpolation job not found'}, head_only=head_only)
            return self.send_json(200, {'job': job}, head_only=head_only)

        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            return self._handle_get_project(proj_id, head_only=head_only)

        if req_path == '/magnet.png':
            pub_magnet = os.path.join(PUBLIC_DIR, 'magnet.png')
            if os.path.isfile(pub_magnet):
                return self.send_file_response(pub_magnet, content_type='image/png', no_store=True, head_only=head_only)
            root_magnet = os.path.join(APP_DIR, 'magnet.png')
            if os.path.isfile(root_magnet):
                return self.send_file_response(root_magnet, content_type='image/png', no_store=True, head_only=head_only)
            return self.send_text(404, 'Not found', head_only=head_only)

        # Static file serving from PUBLIC_DIR
        return self._handle_static(req_path, head_only=head_only)

    def do_POST(self):
        req_path, _ = self._parse_url()

        if req_path == '/api/system/update':
            return self._handle_system_update()

        if req_path == '/api/tools/png1080/upload':
            return self._handle_png1080_upload()

        if req_path == '/api/tools/png1080/paths':
            return self._handle_png1080_paths()

        if req_path == '/api/projects':
            return self._handle_create_project()

        if req_path == '/api/projects/import-zip':
            return self._handle_import_project_zip()

        m = RE_PROJECT_DUPLICATE.match(req_path)
        if m:
            return self._handle_duplicate_project(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_MERGE_INTO.match(req_path)
        if m:
            return self._handle_merge_into_project(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_SOURCES_UPLOAD.match(req_path)
        if m:
            return self._handle_sources_upload(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_SOURCES_LINK.match(req_path)
        if m:
            return self._handle_sources_link(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_VERIFY_SOURCES.match(req_path)
        if m:
            return self._handle_verify_sources(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_RELINK.match(req_path)
        if m:
            return self._handle_relink_source(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_EXTRACT_AUDIO.match(req_path)
        if m:
            return self._handle_extract_audio(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_INTERPOLATE.match(req_path)
        if m:
            return self._handle_interpolate_source(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_INTERPOLATE_IN_USE.match(req_path)
        if m:
            return self._handle_interpolate_in_use(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_EXPORT.match(req_path)
        if m:
            return self._handle_start_export(urllib.parse.unquote(m.group(1)))

        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_PUT(self):
        req_path, _ = self._parse_url()
        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            return self._handle_put_project(urllib.parse.unquote(m.group(1)))
        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_PATCH(self):
        req_path, _ = self._parse_url()
        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            return self._handle_patch_project(urllib.parse.unquote(m.group(1)))
        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_DELETE(self):
        req_path, query = self._parse_url()
        m = RE_PROJECT_MEDIA_DELETE.match(req_path)
        if m:
            return self._handle_delete_media(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
                query,
            )
        m = RE_PROJECT_EXPORT_FILE.match(req_path)
        if m:
            return self._handle_delete_export_file(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )
        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            return self._handle_delete_project(urllib.parse.unquote(m.group(1)))
        return self.send_json(404, {'error': 'Not found'})

    # -----------------------------------------------------------------------
    # Endpoint Implementations
    # -----------------------------------------------------------------------

    def _handle_static(self, req_path, head_only=False):
        rel = 'index.html' if req_path == '/' else urllib.parse.unquote(req_path.lstrip('/'))
        pub_real = os.path.realpath(PUBLIC_DIR)
        candidate = os.path.realpath(os.path.join(pub_real, rel))
        if candidate != pub_real and not candidate.startswith(pub_real + os.sep):
            return self.send_text(403, 'Forbidden', head_only=head_only)
        if os.path.isdir(candidate):
            candidate = os.path.join(candidate, 'index.html')
        if not os.path.isfile(candidate):
            return self.send_text(404, 'Not found', head_only=head_only)
        return self.send_file_response(candidate, no_store=True, head_only=head_only)

    def _handle_fs_browse(self, query, head_only=False):
        try:
            home = get_home_dir()
            raw_dir = (query.get('dir') or [''])[0].strip()
            if not raw_dir:
                requested = DOWNLOADS_DIR if os.path.exists(DOWNLOADS_DIR) else home
            else:
                requested = raw_dir
            browse_filter = 'png' if (query.get('filter') or [''])[0] == 'png' else 'media'
            resolved_dir = os.path.abspath(requested)
            if not os.path.isdir(resolved_dir):
                return self.send_json(400, {'error': 'Directory not found: {}'.format(resolved_dir)}, head_only=head_only)

            directories = []
            files = []
            with os.scandir(resolved_dir) as it:
                for entry in it:
                    if entry.name.startswith('.'):
                        continue
                    full_path = entry.path
                    try:
                        st = os.stat(full_path)
                        mtime_ms = (st.st_mtime * 1000.0) if st.st_mtime else 0.0
                        ctime_ms = (st.st_ctime * 1000.0) if st.st_ctime else 0.0
                        change_ms = max(mtime_ms, ctime_ms)
                        _, ext = os.path.splitext(entry.name)
                        ext_lower = ext.lower()
                        matches = (ext_lower == '.png') if browse_filter == 'png' else has_allowed_extension(entry.name)
                        if os.path.isdir(full_path):
                            directories.append({
                                'name': entry.name,
                                'path': full_path,
                                'isDirectory': True,
                                'changeMs': change_ms,
                            })
                        elif os.path.isfile(full_path) and matches:
                            files.append({
                                'name': entry.name,
                                'path': full_path,
                                'isDirectory': False,
                                'ext': ext_lower,
                                'size': st.st_size,
                                'changeMs': change_ms,
                                'mtime': iso_from_ts(st.st_mtime),
                            })
                    except Exception:
                        # Ignore unreadable permission-locked items or broken symlinks
                        pass

            directories.sort(key=lambda x: x['name'].lower())
            files.sort(key=lambda x: x['name'].lower())
            combined_entries = sorted(
                directories + files,
                key=lambda x: (-x['changeMs'], x['name'].lower()),
            )

            parent_dir = os.path.dirname(resolved_dir)
            shortcuts = [
                s for s in [
                    {'label': 'Downloads', 'path': os.path.join(home, 'Downloads')},
                    {'label': 'Desktop', 'path': os.path.join(home, 'Desktop')},
                    {'label': 'Documents', 'path': os.path.join(home, 'Documents')},
                    {'label': 'Movies', 'path': os.path.join(home, 'Movies')},
                    {'label': 'Home', 'path': home},
                ]
                if os.path.exists(s['path'])
            ]

            return self.send_json(200, {
                'currentDir': resolved_dir,
                'parentDir': parent_dir if parent_dir != resolved_dir else None,
                'shortcuts': shortcuts,
                'entries': combined_entries,
                'directories': directories,
                'files': files,
            }, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_system_update(self):
        backup_dir = '/tmp/gcut_assets_backup'
        essential_assets = ['LOGO_W.jpg', 'LOGO_B.jpg', 'magnet.png']
        try:
            os.makedirs(backup_dir, exist_ok=True)
            for asset_name in essential_assets:
                for cand in (
                    os.path.join(APP_DIR, 'public', asset_name),
                    os.path.join(APP_DIR, asset_name),
                ):
                    if os.path.exists(cand):
                        shutil.copy2(cand, os.path.join(backup_dir, asset_name))
                        break

            has_git = os.path.exists(os.path.join(APP_DIR, '.git'))
            if has_git:
                update_script = (
                    'set -e\n'
                    'cd "$1"\n'
                    'if git remote get-url origin >/dev/null 2>&1; then\n'
                    '  git remote set-url origin "$2"\n'
                    'else\n'
                    '  git remote add origin "$2"\n'
                    'fi\n'
                    'git fetch origin\n'
                    'git reset --hard origin/main\n'
                )
                res = subprocess.run(
                    ['/bin/bash', '-c', update_script, 'gcut-git-update', APP_DIR, GITHUB_REPO_URL],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=90,
                    check=False,
                )
            else:
                clone_script = (
                    'set -e\n'
                    'TMP_CLONE="/tmp/gcut_repo_clone_$$"\n'
                    'rm -rf "$TMP_CLONE"\n'
                    'git clone --branch main "$2" "$TMP_CLONE"\n'
                    'cp -a "$TMP_CLONE"/. "$1"/\n'
                    'rm -rf "$TMP_CLONE"\n'
                )
                res = subprocess.run(
                    ['/bin/bash', '-c', clone_script, 'gcut-git-clone', APP_DIR, GITHUB_REPO_URL],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=120,
                    check=False,
                )

            if res.returncode != 0:
                msg = (
                    res.stderr.decode('utf-8', errors='replace')
                    or res.stdout.decode('utf-8', errors='replace')
                    or 'Git update command failed'
                ).strip()
                return self.send_json(500, {'error': msg})

            os.makedirs(PUBLIC_DIR, exist_ok=True)
            for asset_name in essential_assets:
                pub_asset = os.path.join(PUBLIC_DIR, asset_name)
                root_asset = os.path.join(APP_DIR, asset_name)
                bak_asset = os.path.join(backup_dir, asset_name)
                if not os.path.exists(pub_asset):
                    if os.path.exists(root_asset):
                        shutil.copy2(root_asset, pub_asset)
                    elif os.path.exists(bak_asset):
                        shutil.copy2(bak_asset, pub_asset)
                if not os.path.exists(root_asset) and os.path.exists(pub_asset):
                    shutil.copy2(pub_asset, root_asset)

            for exe_name in ('start.command', 'server.py'):
                exe_path = os.path.join(APP_DIR, exe_name)
                if os.path.exists(exe_path):
                    os.chmod(exe_path, 0o755)

            active_port = self._active_port()
            self.send_json(200, {'ok': True, 'status': 'restarting', 'port': active_port})

            restart_script = (
                'sleep 0.35\n'
                'PIDS=$(lsof -ti:"$1" 2>/dev/null || true)\n'
                'if [ -n "$PIDS" ]; then\n'
                '  echo "$PIDS" | xargs kill -9 2>/dev/null || true\n'
                'fi\n'
                'for _ in $(seq 1 25); do\n'
                '  if ! lsof -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; then\n'
                '    break\n'
                '  fi\n'
                '  sleep 0.15\n'
                'done\n'
                'cd "$2"\n'
                'chmod +x ./start.command\n'
                'nohup env GCUT_NO_OPEN=1 PORT="$1" ./start.command >/tmp/gcut_update.log 2>&1 &\n'
            )

            def launch_restart():
                time.sleep(0.1)
                subprocess.Popen(
                    ['/bin/bash', '-c', restart_script, 'gcut-restart', str(active_port), APP_DIR],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )

            threading.Thread(target=launch_restart, daemon=True).start()
        except Exception as exc:
            return self.send_json(500, {'error': str(exc) or 'Failed to update from GitHub'})

    def _handle_png1080_upload(self):
        uploaded_files = []

        def cleanup_temp():
            for f in uploaded_files:
                try:
                    if f.get('path') and os.path.exists(f['path']):
                        os.unlink(f['path'])
                except Exception:
                    pass

        try:
            content_type = self.headers.get('Content-Type', '')
            content_length = int(self.headers.get('Content-Length', '0') or '0')
            os.makedirs(PNG_TMP_UPLOAD_DIR, exist_ok=True)

            def file_factory(original_name):
                _, ext = os.path.splitext(original_name or '')
                safe_ext = '.png' if ext.lower() == '.png' else '.img'
                tmp_name = '{}_{}{}'.format(int(time.time() * 1000), secrets.token_hex(4), safe_ext)
                dest = os.path.join(PNG_TMP_UPLOAD_DIR, tmp_name)
                return dest, open(dest, 'wb')

            uploaded_files = parse_multipart_stream(
                self.rfile, content_type, content_length, file_factory, expected_field='files'
            )

            if not ffmpeg_path:
                cleanup_temp()
                return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
            if len(uploaded_files) == 0:
                return self.send_json(400, {'error': 'No PNG files uploaded'})
            if len(uploaded_files) > MAX_PNG_CONVERT_BATCH:
                cleanup_temp()
                return self.send_json(400, {
                    'error': 'Batch limit exceeded: maximum {} PNG files can be converted at once.'.format(
                        MAX_PNG_CONVERT_BATCH
                    ),
                })

            target_dir = DOWNLOADS_DIR if os.path.exists(DOWNLOADS_DIR) else get_home_dir()
            os.makedirs(target_dir, exist_ok=True)
            converted = []
            errors = []

            for f in uploaded_files:
                _, ext = os.path.splitext(f['originalname'] or '')
                if ext.lower() != '.png':
                    errors.append('Skipped non-PNG file: {}'.format(f['originalname']))
                    continue
                try:
                    result = convert_png_to_1080p(f['path'], target_dir, f['originalname'])
                    converted.append(result)
                except Exception as exc:
                    errors.append('{}: {}'.format(f['originalname'], exc))

            return self.send_json(200, {'converted': converted, 'errors': errors, 'outputDir': target_dir})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})
        finally:
            cleanup_temp()

    def _handle_png1080_paths(self):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        try:
            body = self.read_json_body()
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

        input_paths = body.get('paths') if isinstance(body.get('paths'), list) else []
        if len(input_paths) == 0:
            return self.send_json(400, {'error': 'No PNG file paths provided'})
        if len(input_paths) > MAX_PNG_CONVERT_BATCH:
            return self.send_json(400, {
                'error': 'Batch limit exceeded: maximum {} PNG files can be converted at once.'.format(
                    MAX_PNG_CONVERT_BATCH
                ),
            })

        try:
            converted = []
            errors = []
            for raw_path in input_paths:
                resolved = os.path.abspath(str(raw_path or ''))
                if not os.path.isfile(resolved):
                    errors.append('File not found: {}'.format(resolved))
                    continue
                _, ext = os.path.splitext(resolved)
                if ext.lower() != '.png':
                    errors.append('Skipped non-PNG file: {}'.format(os.path.basename(resolved)))
                    continue
                try:
                    out_dir = os.path.dirname(resolved)
                    result = convert_png_to_1080p(resolved, out_dir, os.path.basename(resolved))
                    converted.append(result)
                except Exception as exc:
                    errors.append('{}: {}'.format(os.path.basename(resolved), exc))
            return self.send_json(200, {'converted': converted, 'errors': errors})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_list_projects(self, head_only=False):
        try:
            os.makedirs(PROJECTS_ROOT, exist_ok=True)
            proj_list = []
            with os.scandir(PROJECTS_ROOT) as it:
                for entry in it:
                    if not entry.is_dir(follow_symlinks=False) or entry.name.startswith('.'):
                        continue
                    paths_obj = get_project_paths(entry.name)
                    if not paths_obj:
                        continue
                    try:
                        project = read_project_json(paths_obj)
                        if not project:
                            continue
                        tracks = project.get('tracks') if isinstance(project.get('tracks'), dict) else {}
                        t1 = tracks.get('track1') if isinstance(tracks.get('track1'), list) else []
                        t0 = tracks.get('track0') if isinstance(tracks.get('track0'), list) else []
                        t2 = tracks.get('track2') if isinstance(tracks.get('track2'), list) else []
                        t3 = tracks.get('track3') if isinstance(tracks.get('track3'), list) else []
                        t4 = tracks.get('track4') if isinstance(tracks.get('track4'), list) else []
                        clip_count = len(t1) + len(t0) + len(t2) + len(t3) + len(t4)
                        total_frames = compute_track1_duration_frames(t1, project.get('transitions') or [])
                        sources = project.get('sources') if isinstance(project.get('sources'), list) else []
                        merged_into = normalize_merged_into(project.get('mergedInto'))
                        proj_list.append({
                            'id': project.get('id') or entry.name,
                            'name': project.get('name') or 'Untitled Project',
                            'createdAt': project.get('createdAt'),
                            'updatedAt': project.get('updatedAt'),
                            'targetFps': normalize_target_fps(project.get('targetFps')),
                            'interpolationEngine': normalize_interpolation_engine(project.get('interpolationEngine')),
                            'clipCount': clip_count,
                            'sourceCount': len(sources),
                            'durationSec': round(total_frames / float(FPS), 2),
                            'isMergeTarget': False if merged_into else bool(project.get('isMergeTarget')),
                            'mergedInto': merged_into,
                        })
                    except Exception:
                        # Skip malformed directory
                        pass

            proj_list.sort(key=lambda p: project_sort_key_ms(p.get('updatedAt')), reverse=True)
            return self.send_json(200, {'projects': proj_list}, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_create_project(self):
        try:
            body = self.read_json_body()
            name = str(body.get('name') or '').strip() or 'Untitled Montage'
            target_fps = normalize_target_fps(body.get('targetFps'))
            interp_engine = normalize_interpolation_engine(body.get('interpolationEngine'))
            project_id = generate_project_id()
            paths_obj = get_project_paths(project_id)
            ensure_project_dirs(paths_obj)
            project = make_default_project(project_id, name, target_fps=target_fps, interpolation_engine=interp_engine)
            write_project_json_atomic(paths_obj, project)
            return self.send_json(201, {'project': project})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_get_project(self, proj_id, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)
            normalize_project_data(project)
            verify_project_sources(project, paths_obj)
            return self.send_json(200, {'project': project}, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_put_project(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            if not os.path.isfile(paths_obj['jsonFile']):
                self._drain_request_body()
                return self.send_json(404, {'error': 'Project not found'})
            payload = self.read_json_body()
            if not isinstance(payload, dict):
                payload = {}

            with project_write_lock:
                existing = read_project_json(paths_obj)
                if not existing:
                    return self.send_json(404, {'error': 'Project not found'})

                p_name = payload.get('name')
                merged = dict(existing)
                merged['name'] = p_name.strip() if isinstance(p_name, str) and p_name.strip() else existing.get('name')
                merged['snapEnabled'] = (
                    payload['snapEnabled']
                    if isinstance(payload.get('snapEnabled'), bool)
                    else existing.get('snapEnabled')
                )
                merged['rippleSyncAudio'] = (
                    payload['rippleSyncAudio']
                    if isinstance(payload.get('rippleSyncAudio'), bool)
                    else existing.get('rippleSyncAudio')
                )
                if 'targetFps' in payload:
                    merged['targetFps'] = normalize_target_fps(payload.get('targetFps'))
                if 'interpolationEngine' in payload:
                    merged['interpolationEngine'] = normalize_interpolation_engine(payload.get('interpolationEngine'))
                existing_interp_by_id = {
                    s.get('id'): s.get('interpolated48')
                    for s in (existing.get('sources') or [])
                    if isinstance(s, dict) and s.get('id') and isinstance(s.get('interpolated48'), dict)
                }
                if isinstance(payload.get('sources'), list):
                    merged_sources = []
                    for s in payload['sources']:
                        if isinstance(s, dict):
                            s_copy = dict(s)
                            if not s_copy.get('interpolated48') and s_copy.get('id') in existing_interp_by_id:
                                s_copy['interpolated48'] = existing_interp_by_id[s_copy['id']]
                            merged_sources.append(s_copy)
                        else:
                            merged_sources.append(s)
                    merged['sources'] = merged_sources
                else:
                    merged['sources'] = existing.get('sources')

                p_tracks = payload.get('tracks')
                if isinstance(p_tracks, dict):
                    merged['tracks'] = {
                        'track1': p_tracks['track1'] if isinstance(p_tracks.get('track1'), list) else [],
                        'track0': p_tracks['track0'] if isinstance(p_tracks.get('track0'), list) else [],
                        'track2': p_tracks['track2'] if isinstance(p_tracks.get('track2'), list) else [],
                        'track3': p_tracks['track3'] if isinstance(p_tracks.get('track3'), list) else [],
                        'track4': p_tracks['track4'] if isinstance(p_tracks.get('track4'), list) else [],
                    }
                else:
                    merged['tracks'] = existing.get('tracks')

                merged['transitions'] = (
                    payload['transitions']
                    if isinstance(payload.get('transitions'), list)
                    else (existing.get('transitions') or [])
                )
                merged['filters'] = (
                    payload['filters']
                    if isinstance(payload.get('filters'), list)
                    else (existing.get('filters') or [])
                )
                merged['trackMuted'] = normalize_track_muted(
                    payload['trackMuted']
                    if isinstance(payload.get('trackMuted'), dict)
                    else existing.get('trackMuted')
                )
                merged['updatedAt'] = iso_now()

                updated = normalize_project_data(merged)
                verify_project_sources(updated, paths_obj)
                write_project_json_atomic(paths_obj, updated)
                return self.send_json(200, {'project': updated})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_patch_project(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            if not os.path.isfile(paths_obj['jsonFile']):
                self._drain_request_body()
                return self.send_json(404, {'error': 'Project not found'})
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
            has_name = 'name' in body
            has_target = 'isMergeTarget' in body
            has_merged = 'mergedInto' in body
            has_fps = 'targetFps' in body
            has_engine = 'interpolationEngine' in body
            if not has_name and not has_target and not has_merged and not has_fps and not has_engine:
                return self.send_json(400, {'error': 'No valid fields provided to update'})

            new_name = None
            if has_name:
                new_name = str(body.get('name') or '').strip()
                if not new_name:
                    return self.send_json(400, {'error': 'Project name is required'})
            if has_target and not isinstance(body.get('isMergeTarget'), bool):
                return self.send_json(400, {'error': 'isMergeTarget must be a boolean'})
            if has_merged and body.get('mergedInto') is not None:
                return self.send_json(400, {'error': 'mergedInto can only be cleared with null'})
            if has_fps and js_round(to_number(body.get('targetFps'), 0)) not in ALLOWED_TARGET_FPS:
                return self.send_json(400, {'error': 'targetFps must be 24 or 48'})
            if has_engine and str(body.get('interpolationEngine') or '').strip().lower() not in ALLOWED_INTERP_ENGINES:
                return self.send_json(400, {'error': 'interpolationEngine must be ffmpeg or rife'})

            with project_write_lock:
                project = read_project_json(paths_obj)
                if not project:
                    return self.send_json(404, {'error': 'Project not found'})
                normalize_project_data(project)
                if has_merged and body.get('mergedInto') is None:
                    project['mergedInto'] = None
                if has_target:
                    if body['isMergeTarget'] and project.get('mergedInto'):
                        return self.send_json(400, {'error': 'Clear merged status before marking as a 3-circle target project'})
                    project['isMergeTarget'] = bool(body['isMergeTarget'])
                if has_name:
                    project['name'] = new_name
                    project['updatedAt'] = iso_now()
                if has_fps:
                    project['targetFps'] = normalize_target_fps(body.get('targetFps'))
                    project['updatedAt'] = iso_now()
                if has_engine:
                    project['interpolationEngine'] = normalize_interpolation_engine(body.get('interpolationEngine'))
                    project['updatedAt'] = iso_now()
                normalize_project_data(project)
                verify_project_sources(project, paths_obj)
                write_project_json_atomic(paths_obj, project)
                return self.send_json(200, {'project': project})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_project(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            if not os.path.exists(paths_obj['root']):
                return self.send_json(404, {'error': 'Project not found'})
            shutil.rmtree(paths_obj['root'])
            return self.send_json(200, {'deleted': True, 'id': paths_obj['id']})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_duplicate_project(self, proj_id):
        src_paths = get_project_paths(proj_id)
        if not src_paths:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            orig_project = read_project_json(src_paths)
            if not orig_project:
                self._drain_request_body()
                return self.send_json(404, {'error': 'Project not found'})
            self._drain_request_body()

            new_id = generate_project_id()
            dest_paths = get_project_paths(new_id)
            ensure_project_dirs(dest_paths)

            if os.path.exists(src_paths['cacheDir']):
                copy_dir_recursive(src_paths['cacheDir'], dest_paths['cacheDir'])
            if os.path.exists(src_paths['sourcesDir']):
                hardlink_dir_files(src_paths['sourcesDir'], dest_paths['sourcesDir'])

            now = iso_now()
            cloned = copy.deepcopy(orig_project)
            cloned['id'] = new_id
            cloned['name'] = '{} (Copy)'.format(orig_project.get('name') or 'Untitled')
            cloned['createdAt'] = now
            cloned['updatedAt'] = now
            cloned['isMergeTarget'] = False
            cloned['mergedInto'] = None

            old_sources_prefix = os.path.abspath(src_paths['sourcesDir']) + os.sep
            old_cache_url = '/api/projects/{}/cache/'.format(src_paths['id'])
            new_cache_url = '/api/projects/{}/cache/'.format(new_id)

            new_sources = []
            for src in (cloned.get('sources') or []):
                updated_src = dict(src)
                if updated_src.get('path'):
                    resolved_src = os.path.abspath(str(updated_src['path']))
                    if resolved_src.startswith(old_sources_prefix):
                        rel = resolved_src[len(old_sources_prefix):]
                        updated_src['path'] = os.path.join(dest_paths['sourcesDir'], rel)
                if updated_src.get('thumbnailUrl'):
                    updated_src['thumbnailUrl'] = updated_src['thumbnailUrl'].replace(old_cache_url, new_cache_url)
                if updated_src.get('peaksUrl'):
                    updated_src['peaksUrl'] = updated_src['peaksUrl'].replace(old_cache_url, new_cache_url)
                new_sources.append(updated_src)
            cloned['sources'] = new_sources

            normalize_project_data(cloned)
            verify_project_sources(cloned, dest_paths)
            write_project_json_atomic(dest_paths, cloned)
            return self.send_json(201, {'project': cloned})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_merge_into_project(self, src_id):
        src_paths = get_project_paths(src_id)
        if not src_paths:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid source project id'})
        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
            target_id = body.get('targetProjectId')
            dst_paths = get_project_paths(target_id)
            if not dst_paths:
                return self.send_json(400, {'error': 'Invalid target project id'})
            if src_paths['id'] == dst_paths['id']:
                return self.send_json(400, {'error': 'Cannot add a project into itself'})

            with project_write_lock:
                src_proj = read_project_json(src_paths)
                if not src_proj:
                    return self.send_json(404, {'error': 'Source project not found'})
                dst_proj = read_project_json(dst_paths)
                if not dst_proj:
                    return self.send_json(404, {'error': 'Target project not found'})

                normalize_project_data(src_proj)
                normalize_project_data(dst_proj)

                if src_proj.get('isMergeTarget'):
                    return self.send_json(400, {
                        'error': 'Marked (3-circle) projects cannot be added to another project. Remove the 3-circle mark first.'
                    })
                if not dst_proj.get('isMergeTarget'):
                    return self.send_json(400, {
                        'error': 'Target project must be marked with the 3-circle icon first.'
                    })

                src_tracks = src_proj.get('tracks') or {}
                src_clip_total = sum(len(src_tracks.get(tk) or []) for tk in ALL_TRACK_KEYS)
                if src_clip_total == 0:
                    return self.send_json(400, {'error': 'Source project has no timeline clips to add.'})

                ensure_project_dirs(dst_paths)

                dst_tracks = dst_proj['tracks']
                dst_video_frames = compute_track1_duration_frames(
                    dst_tracks.get('track1') or [],
                    dst_proj.get('transitions') or [],
                )
                if dst_video_frames > 0 or len(src_tracks.get('track1') or []) > 0:
                    offset_frames = dst_video_frames
                else:
                    offset_frames = compute_audio_max_end_frame(dst_tracks)

                used_ids = collect_used_source_ids(src_proj)
                old_sources_prefix = os.path.abspath(src_paths['sourcesDir']) + os.sep
                source_id_map = {}

                for src in (src_proj.get('sources') or []):
                    if not isinstance(src, dict):
                        continue
                    old_sid = src.get('id')
                    if not old_sid or old_sid not in used_ids:
                        continue
                    new_sid = generate_id('src', 6)
                    source_id_map[old_sid] = new_sid

                    new_src = copy.deepcopy(src)
                    new_src['id'] = new_sid

                    raw_path = str(new_src.get('path') or '')
                    is_local_copy = bool(
                        raw_path
                        and os.path.isfile(raw_path)
                        and (
                            os.path.abspath(raw_path).startswith(old_sources_prefix)
                            or new_src.get('storageType') == 'copied'
                        )
                    )
                    if is_local_copy:
                        dest_file = get_unique_dest_path(dst_paths['sourcesDir'], os.path.basename(raw_path))
                        try:
                            os.link(raw_path, dest_file)
                        except OSError:
                            shutil.copy2(raw_path, dest_file)
                        new_src['path'] = dest_file
                        new_src['storageType'] = 'copied'
                        new_src['missing'] = False

                    for url_key in ('thumbnailUrl', 'peaksUrl'):
                        raw_url = new_src.get(url_key)
                        if isinstance(raw_url, str) and raw_url:
                            cf = os.path.basename(urllib.parse.unquote(raw_url.split('?', 1)[0]))
                            src_cache_file = os.path.join(src_paths['cacheDir'], cf) if cf else ''
                            if src_cache_file and os.path.isfile(src_cache_file):
                                raw_dst_cache = cf.replace(old_sid, new_sid) if old_sid in cf else '{}_{}'.format(new_sid, cf)
                                dst_cache_path = get_unique_dest_path(dst_paths['cacheDir'], raw_dst_cache)
                                shutil.copy2(src_cache_file, dst_cache_path)
                                new_src[url_key] = '/api/projects/{}/cache/{}'.format(
                                    dst_paths['id'],
                                    urllib.parse.quote(os.path.basename(dst_cache_path)),
                                )
                            else:
                                new_src[url_key] = None

                    if isinstance(new_src.get('interpolated48'), dict):
                        meta48 = new_src['interpolated48']
                        eng48 = normalize_interpolation_engine(meta48.get('engine'))
                        old_cf48 = os.path.basename(str(meta48.get('cacheFile') or get_source_48_cache_filename(old_sid, eng48)))
                        src_cf48 = os.path.join(src_paths['cacheDir'], old_cf48) if old_cf48 else ''
                        if src_cf48 and os.path.isfile(src_cf48) and os.path.getsize(src_cf48) > 0:
                            dst_cf48 = get_source_48_cache_filename(new_sid, eng48)
                            shutil.copy2(src_cf48, os.path.join(dst_paths['cacheDir'], dst_cf48))
                            new_src['interpolated48'] = {
                                'engine': eng48,
                                'fps': 48,
                                'cacheFile': dst_cf48,
                                'streamUrl': '/api/projects/{}/stream/{}?variant=48&engine={}'.format(
                                    urllib.parse.quote(dst_paths['id']),
                                    urllib.parse.quote(new_sid),
                                    eng48,
                                ),
                                'createdAt': meta48.get('createdAt') or iso_now(),
                            }
                        else:
                            new_src['interpolated48'] = None

                    new_src['addedAt'] = iso_now()
                    dst_proj['sources'].append(new_src)

                clip_id_map = {}
                added_clips_count = 0

                for clip in (src_tracks.get('track1') or []):
                    if not isinstance(clip, dict):
                        continue
                    old_cid = clip.get('id')
                    new_cid = generate_id('clip', 6)
                    if isinstance(old_cid, str) and old_cid:
                        clip_id_map[old_cid] = new_cid
                    new_clip = copy.deepcopy(clip)
                    new_clip['id'] = new_cid
                    old_sid = new_clip.get('sourceId')
                    if old_sid in source_id_map:
                        new_clip['sourceId'] = source_id_map[old_sid]
                    dst_tracks['track1'].append(new_clip)
                    added_clips_count += 1

                for tk in AUDIO_TRACK_KEYS:
                    for clip in (src_tracks.get(tk) or []):
                        if not isinstance(clip, dict):
                            continue
                        old_cid = clip.get('id')
                        new_cid = generate_id('clip', 6)
                        if isinstance(old_cid, str) and old_cid:
                            clip_id_map[old_cid] = new_cid
                        new_clip = copy.deepcopy(clip)
                        new_clip['id'] = new_cid
                        old_sid = new_clip.get('sourceId')
                        if old_sid in source_id_map:
                            new_clip['sourceId'] = source_id_map[old_sid]
                        old_linked = new_clip.get('linkedVideoClipId')
                        if isinstance(old_linked, str) and old_linked in clip_id_map:
                            new_clip['linkedVideoClipId'] = clip_id_map[old_linked]
                        orig_start = max(0, js_round(to_number(new_clip.get('timelineStartFrame'), 0)))
                        new_clip['timelineStartFrame'] = orig_start + offset_frames
                        dst_tracks[tk].append(new_clip)
                        added_clips_count += 1

                for trans in (src_proj.get('transitions') or []):
                    if not isinstance(trans, dict):
                        continue
                    f_id = clip_id_map.get(trans.get('fromClipId'))
                    t_id = clip_id_map.get(trans.get('toClipId'))
                    if f_id and t_id:
                        new_trans = copy.deepcopy(trans)
                        new_trans['fromClipId'] = f_id
                        new_trans['toClipId'] = t_id
                        dst_proj['transitions'].append(new_trans)

                if not isinstance(dst_proj.get('filters'), list):
                    dst_proj['filters'] = []
                for flt in (src_proj.get('filters') or []):
                    if not isinstance(flt, dict):
                        continue
                    f_type = str(flt.get('type') or '').strip().lower()
                    if f_type not in ALLOWED_VIDEO_FILTERS:
                        continue
                    dst_proj['filters'].append({
                        'id': generate_id('flt', 5),
                        'type': f_type,
                        'startFrame': max(0, js_round(to_number(flt.get('startFrame'), 0))) + offset_frames,
                        'durationFrames': max(1, js_round(to_number(flt.get('durationFrames'), FPS))),
                        'opacity': normalize_filter_opacity(flt.get('opacity')),
                    })

                resolved_t1 = resolve_track1_layout_and_transitions(
                    dst_tracks['track1'],
                    dst_proj.get('transitions') or [],
                )
                for idx_c, r_clip in enumerate(resolved_t1.get('clips') or []):
                    if idx_c < len(dst_tracks['track1']) and isinstance(dst_tracks['track1'][idx_c], dict):
                        dst_tracks['track1'][idx_c]['timelineStartFrame'] = r_clip.get('timelineStartFrame', 0)

                dst_proj['updatedAt'] = iso_now()
                normalize_project_data(dst_proj)
                verify_project_sources(dst_proj)
                write_project_json_atomic(dst_paths, dst_proj)

                src_proj['mergedInto'] = {
                    'projectId': dst_paths['id'],
                    'projectName': dst_proj.get('name') or 'Untitled Project',
                    'mergedAt': iso_now(),
                }
                src_proj['isMergeTarget'] = False
                normalize_project_data(src_proj)
                verify_project_sources(src_proj)
                write_project_json_atomic(src_paths, src_proj)

                return self.send_json(200, {
                    'ok': True,
                    'targetProject': dst_proj,
                    'sourceProject': src_proj,
                    'addedSourcesCount': len(source_id_map),
                    'addedClipsCount': added_clips_count,
                    'offsetFrames': offset_frames,
                })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _commit_added_sources(self, paths_obj, fallback_project, added, skipped):
        sources_dir_real = os.path.realpath(paths_obj['sourcesDir'])
        with project_write_lock:
            fresh_project = read_project_json(paths_obj) or fallback_project
            if not isinstance(fresh_project.get('sources'), list):
                fresh_project['sources'] = []
            fresh_names = {str(s.get('name') or '').lower() for s in fresh_project['sources']}
            final_added = []
            for src_item in added:
                nm_lower = str(src_item.get('name') or '').lower()
                if nm_lower in fresh_names:
                    src_path = src_item.get('path')
                    if (
                        src_item.get('storageType') == 'copied'
                        and src_path
                        and os.path.realpath(str(src_path)).startswith(sources_dir_real + os.sep)
                        and os.path.exists(str(src_path))
                    ):
                        try:
                            os.unlink(str(src_path))
                        except Exception:
                            pass
                    skipped.append(src_item.get('name'))
                else:
                    fresh_project['sources'].append(src_item)
                    fresh_names.add(nm_lower)
                    final_added.append(src_item)
            fresh_project['updatedAt'] = iso_now()
            write_project_json_atomic(paths_obj, fresh_project)
            return final_added, fresh_project

    def _handle_sources_upload(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        project = read_project_json(paths_obj)
        if not project:
            self._drain_request_body()
            return self.send_json(404, {'error': 'Project not found'})

        ensure_project_dirs(paths_obj)
        uploaded_files = []

        def cleanup_uploaded():
            for f in uploaded_files:
                try:
                    if f.get('path') and os.path.exists(f['path']):
                        os.unlink(f['path'])
                except Exception:
                    pass

        try:
            content_type = self.headers.get('Content-Type', '')
            content_length = int(self.headers.get('Content-Length', '0') or '0')

            def file_factory(original_name):
                dest = get_unique_dest_path(paths_obj['sourcesDir'], original_name)
                return dest, open(dest, 'wb')

            uploaded_files = parse_multipart_stream(
                self.rfile, content_type, content_length, file_factory, expected_field='files'
            )

            if len(uploaded_files) == 0:
                return self.send_json(400, {'error': 'No files uploaded'})
            if len(uploaded_files) > MAX_IMPORT_BATCH:
                cleanup_uploaded()
                return self.send_json(400, {
                    'error': 'Import limit exceeded: maximum {} clips can be imported at once.'.format(
                        MAX_IMPORT_BATCH
                    ),
                })

            if not isinstance(project.get('sources'), list):
                project['sources'] = []
            added = []
            skipped = []
            errors = []
            existing_names = {str(s.get('name') or '').lower() for s in project['sources']}
            active_source_paths = {
                os.path.abspath(str(s['path']))
                for s in project['sources']
                if s.get('path')
            }

            for f in uploaded_files:
                original_lower = str(f['originalname'] or '').lower()
                if original_lower in existing_names:
                    if (
                        f.get('path')
                        and os.path.exists(f['path'])
                        and os.path.abspath(f['path']) not in active_source_paths
                    ):
                        os.unlink(f['path'])
                    skipped.append(f['originalname'])
                    continue

                if not has_allowed_extension(f['originalname']):
                    if (
                        f.get('path')
                        and os.path.exists(f['path'])
                        and os.path.abspath(f['path']) not in active_source_paths
                    ):
                        os.unlink(f['path'])
                    errors.append('Unsupported extension: {}'.format(f['originalname']))
                    continue

                try:
                    source_obj = inspect_and_cache_source(
                        paths_obj,
                        paths_obj['id'],
                        f['path'],
                        f['originalname'],
                        'copied',
                    )
                    project['sources'].append(source_obj)
                    added.append(source_obj)
                    existing_names.add(original_lower)
                    if source_obj.get('path'):
                        active_source_paths.add(os.path.abspath(str(source_obj['path'])))
                except Exception as exc:
                    if (
                        f.get('path')
                        and os.path.exists(f['path'])
                        and os.path.abspath(f['path']) not in active_source_paths
                    ):
                        os.unlink(f['path'])
                    errors.append('Failed to inspect {}: {}'.format(f['originalname'], exc))

            added, project = self._commit_added_sources(paths_obj, project, added, skipped)
            return self.send_json(200, {
                'added': added,
                'skipped': skipped,
                'errors': errors,
                'sources': project['sources'],
            })
        except Exception as exc:
            cleanup_uploaded()
            return self.send_json(500, {'error': str(exc)})

    def _handle_sources_link(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

        file_paths = body.get('paths') if isinstance(body.get('paths'), list) else []
        if len(file_paths) == 0:
            return self.send_json(400, {'error': 'No files selected'})
        if len(file_paths) > MAX_IMPORT_BATCH:
            return self.send_json(400, {
                'error': 'Import limit exceeded: maximum {} clips can be imported at once.'.format(
                    MAX_IMPORT_BATCH
                ),
            })

        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            if not isinstance(project.get('sources'), list):
                project['sources'] = []

            added = []
            skipped = []
            errors = []
            existing_names = {str(s.get('name') or '').lower() for s in project['sources']}

            for raw_path in file_paths:
                resolved = os.path.abspath(str(raw_path))
                base_name = os.path.basename(resolved)
                lower_name = base_name.lower()
                if lower_name in existing_names:
                    skipped.append(base_name)
                    continue
                if not has_allowed_extension(resolved):
                    errors.append('Unsupported file type: {}'.format(base_name))
                    continue
                if not os.path.exists(resolved):
                    errors.append('File not found: {}'.format(resolved))
                    continue
                try:
                    source_obj = inspect_and_cache_source(
                        paths_obj,
                        paths_obj['id'],
                        resolved,
                        base_name,
                        'linked',
                    )
                    project['sources'].append(source_obj)
                    added.append(source_obj)
                    existing_names.add(lower_name)
                except Exception as exc:
                    errors.append('Failed to inspect {}: {}'.format(base_name, exc))

            added, project = self._commit_added_sources(paths_obj, project, added, skipped)
            return self.send_json(200, {
                'added': added,
                'skipped': skipped,
                'errors': errors,
                'sources': project['sources'],
            })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_verify_sources(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        self._drain_request_body()
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            verify_project_sources(project, paths_obj)
            return self.send_json(200, {'sources': project['sources']})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_relink_source(self, proj_id, source_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

        new_path_raw = str(body.get('newPath') or '').strip()
        if not new_path_raw:
            return self.send_json(400, {'error': 'newPath is required'})
        new_path = os.path.abspath(new_path_raw)

        if not os.path.isfile(new_path):
            return self.send_json(404, {'error': 'Target file does not exist'})
        if not has_allowed_extension(new_path):
            return self.send_json(400, {'error': 'Unsupported media file extension'})

        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            idx = next((i for i, s in enumerate(sources_list) if s.get('id') == source_id), -1)
            if idx == -1:
                return self.send_json(404, {'error': 'Source not found in project'})

            existing = sources_list[idx]
            new_storage = 'linked' if existing.get('storageType') == 'copied' else (existing.get('storageType') or 'linked')
            updated_source = inspect_and_cache_source(
                paths_obj,
                paths_obj['id'],
                new_path,
                os.path.basename(new_path),
                new_storage,
                existing.get('id'),
            )
            if existing.get('addedAt'):
                updated_source['addedAt'] = existing['addedAt']
            if os.path.isdir(paths_obj['cacheDir']) and source_id:
                try:
                    for entry in os.listdir(paths_obj['cacheDir']):
                        if entry.startswith(source_id + '_48fps_'):
                            cf = os.path.join(paths_obj['cacheDir'], entry)
                            if os.path.isfile(cf):
                                os.unlink(cf)
                except Exception:
                    pass
            with project_write_lock:
                fresh_project = read_project_json(paths_obj) or project
                fresh_sources = fresh_project.get('sources') if isinstance(fresh_project.get('sources'), list) else []
                fresh_idx = next((i for i, s in enumerate(fresh_sources) if s.get('id') == source_id), -1)
                if fresh_idx == -1:
                    return self.send_json(404, {'error': 'Source not found in project'})
                fresh_sources[fresh_idx] = updated_source
                fresh_project['updatedAt'] = iso_now()
                write_project_json_atomic(paths_obj, fresh_project)
                return self.send_json(200, {'source': updated_source, 'sources': fresh_project['sources']})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_media(self, proj_id, raw_filename, query):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            with project_write_lock:
                project = read_project_json(paths_obj)
                if not project:
                    return self.send_json(404, {'error': 'Project not found'})

                requested_name = os.path.basename(raw_filename or '')
                requested_source_id = (query.get('sourceId') or [None])[0]
                if not requested_name and not requested_source_id:
                    return self.send_json(400, {'error': 'Filename is required'})

                sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
                target_lower = requested_name.lower()
                idx = -1
                if requested_source_id:
                    idx = next((i for i, s in enumerate(sources_list) if s.get('id') == requested_source_id), -1)
                if idx == -1 and target_lower:
                    idx = next((i for i, s in enumerate(sources_list) if str(s.get('name') or '').lower() == target_lower), -1)
                if idx == -1:
                    return self.send_json(404, {'error': 'Media file not found: {}'.format(requested_name)})

                target_source = sources_list[idx]

                # Check timeline usage across all tracks (Video Track + Audio 1..3)
                used_ids = collect_used_source_ids(project)
                if target_source.get('id') in used_ids:
                    return self.send_json(409, {
                        'error': 'Delete clips from timeline before deleting source file.',
                    })

                project_root_resolved = os.path.abspath(paths_obj['root'])
                candidate_files = set()
                if target_source.get('path'):
                    resolved_src = os.path.abspath(str(target_source['path']))
                    if resolved_src.startswith(project_root_resolved + os.sep):
                        candidate_files.add(resolved_src)
                if target_source.get('name'):
                    candidate_files.add(os.path.join(paths_obj['sourcesDir'], os.path.basename(target_source['name'])))
                    candidate_files.add(os.path.join(paths_obj['root'], 'media', os.path.basename(target_source['name'])))
                if target_source.get('path') and target_source.get('origin') == 'copied':
                    candidate_files.add(os.path.join(paths_obj['sourcesDir'], os.path.basename(str(target_source['path']))))

                other_paths = {
                    os.path.abspath(str(s['path']))
                    for s_idx, s in enumerate(sources_list)
                    if s_idx != idx and s.get('path')
                }

                for file_to_delete in candidate_files:
                    resolved_del = os.path.abspath(file_to_delete)
                    if (
                        resolved_del.startswith(project_root_resolved + os.sep)
                        and resolved_del not in other_paths
                        and os.path.exists(resolved_del)
                    ):
                        try:
                            os.unlink(resolved_del)
                        except Exception:
                            pass

                if os.path.isdir(paths_obj['cacheDir']) and target_source.get('id'):
                    try:
                        for entry in os.listdir(paths_obj['cacheDir']):
                            if entry.startswith(target_source['id']):
                                cache_file = os.path.join(paths_obj['cacheDir'], entry)
                                if os.path.isfile(cache_file):
                                    os.unlink(cache_file)
                    except Exception:
                        pass

                sources_list.pop(idx)
                project['sources'] = sources_list
                project['updatedAt'] = iso_now()
                write_project_json_atomic(paths_obj, project)
                return self.send_json(200, {
                    'ok': True,
                    'deletedId': target_source.get('id'),
                    'sources': project['sources'],
                })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_stream_source(self, proj_id, source_id, query=None, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_text(400, 'Invalid project id', head_only=head_only)

        headers_sent = False
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_text(404, 'Project not found', head_only=head_only)
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source = next((s for s in sources_list if s.get('id') == source_id), None)
            if not source or not source.get('path') or not os.path.isfile(source['path']):
                return self.send_text(404, 'Media source missing on disk', head_only=head_only)

            file_path = source['path']
            if isinstance(query, dict) and (query.get('variant') or [''])[0] == '48':
                req_eng = (query.get('engine') or [''])[0].strip().lower()
                candidates = []
                if req_eng in ALLOWED_INTERP_ENGINES:
                    candidates.append(get_source_48_cache_path(paths_obj, source_id, req_eng))
                meta48 = source.get('interpolated48')
                if isinstance(meta48, dict) and meta48.get('cacheFile'):
                    candidates.append(os.path.join(paths_obj['cacheDir'], os.path.basename(str(meta48['cacheFile']))))
                candidates.append(get_source_48_cache_path(paths_obj, source_id, project.get('interpolationEngine')))
                for cand in candidates:
                    if cand and os.path.isfile(cand) and os.path.getsize(cand) > 0:
                        file_path = cand
                        break
            total_size = os.path.getsize(file_path)
            _, ext = os.path.splitext(file_path)
            content_type = get_mime_type_for_ext(ext)
            range_hdr = self.headers.get('Range')

            if range_hdr:
                m = re.search(r'bytes=(\d*)-(\d*)', range_hdr)
                if not m:
                    self.send_response(416)
                    self.send_header('Content-Range', 'bytes */{}'.format(total_size))
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return

                start_str, end_str = m.group(1), m.group(2)
                if not start_str and not end_str:
                    self.send_response(416)
                    self.send_header('Content-Range', 'bytes */{}'.format(total_size))
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return

                if not start_str and end_str:
                    suffix_len = int(end_str)
                    if suffix_len <= 0 or total_size == 0:
                        self.send_response(416)
                        self.send_header('Content-Range', 'bytes */{}'.format(total_size))
                        self.send_header('Content-Length', '0')
                        self.end_headers()
                        return
                    start = max(0, total_size - suffix_len)
                    end = total_size - 1
                else:
                    start = int(start_str)
                    end = int(end_str) if end_str else (total_size - 1)

                if start > end or start >= total_size:
                    self.send_response(416)
                    self.send_header('Content-Range', 'bytes */{}'.format(total_size))
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return

                end = min(end, total_size - 1)
                chunk_size = end - start + 1

                self.send_response(206)
                self.send_header('Accept-Ranges', 'bytes')
                self.send_header('Content-Type', content_type)
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Range', 'bytes {}-{}/{}'.format(start, end, total_size))
                self.send_header('Content-Length', str(chunk_size))
                self.end_headers()
                headers_sent = True
                if head_only:
                    return

                with open(file_path, 'rb') as f:
                    f.seek(start)
                    remaining = chunk_size
                    while remaining > 0:
                        data = f.read(min(65536, remaining))
                        if not data:
                            break
                        self.wfile.write(data)
                        remaining -= len(data)
            else:
                self.send_response(200)
                self.send_header('Accept-Ranges', 'bytes')
                self.send_header('Content-Type', content_type)
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(total_size))
                self.end_headers()
                headers_sent = True
                if head_only:
                    return

                with open(file_path, 'rb') as f:
                    while True:
                        data = f.read(65536)
                        if not data:
                            break
                        self.wfile.write(data)
        except OSError as exc:
            if not _is_disconnect_error(exc) and not headers_sent:
                self.send_text(500, str(exc), head_only=head_only)
        except Exception as exc:
            if not headers_sent:
                self.send_text(500, str(exc), head_only=head_only)

    def _handle_get_cache(self, proj_id, filename, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_text(400, 'Invalid project id', head_only=head_only)
        safe_name = os.path.basename(filename or '')
        file_path = os.path.join(paths_obj['cacheDir'], safe_name)
        if not os.path.isfile(file_path):
            return self.send_text(404, 'Cached asset not found', head_only=head_only)
        return self.send_file_response(file_path, head_only=head_only)

    def _handle_start_export(self, proj_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            project = read_project_json(paths_obj)
            if not project:
                self._drain_request_body()
                return self.send_json(404, {'error': 'Project not found'})
            ensure_project_dirs(paths_obj)
            options = self.read_json_body()
            plan = build_export_pipeline(project, paths_obj, options)
            job_id = generate_id('exp', 6)
            job = {
                'id': job_id,
                'projectId': paths_obj['id'],
                'status': 'running',
                'stage': 'rife' if plan.get('rifeTasks') else 'encoding',
                'percent': 0,
                'filename': plan['outFilename'],
                'outPath': plan['outPath'],
                'encoderUsed': plan['encoderUsed'],
                'targetFps': plan['targetFps'],
                'interpolationEngine': plan['interpolationEngine'],
                'totalSeconds': plan['totalVideoSeconds'],
                'error': None,
                'logs': [],
                'startedAt': iso_now(),
            }
            with export_jobs_lock:
                export_jobs[job_id] = job
                job_copy = copy.deepcopy(job)

            t = threading.Thread(target=_run_export_worker, args=(job_id, plan), daemon=True)
            t.start()
            return self.send_json(202, {'job': job_copy})
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

    def _handle_download_export(self, proj_id, filename, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_text(400, 'Invalid project id', head_only=head_only)
        safe_name = os.path.basename(filename or '')
        if not safe_name or safe_name.startswith('.'):
            return self.send_text(400, 'Invalid filename', head_only=head_only)
        file_path = os.path.join(paths_obj['exportsDir'], safe_name)
        if not os.path.isfile(file_path):
            return self.send_text(404, 'Exported file not found', head_only=head_only)
        return self.send_file_response(
            file_path,
            content_type='video/mp4',
            download_name=safe_name,
            head_only=head_only,
        )

    def _handle_list_exports(self, proj_id, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)

            exports_dir = paths_obj['exportsDir']
            items = []
            if os.path.isdir(exports_dir):
                with os.scandir(exports_dir) as it:
                    for entry in it:
                        if entry.name.startswith('.'):
                            continue
                        if not entry.name.lower().endswith('.mp4'):
                            continue
                        try:
                            if not entry.is_file(follow_symlinks=False):
                                continue
                            st = entry.stat(follow_symlinks=False)
                            items.append({
                                'filename': entry.name,
                                'size': st.st_size,
                                'mtimeMs': st.st_mtime * 1000.0,
                                'createdAt': iso_from_ts(st.st_mtime),
                                'downloadUrl': '/api/projects/{}/exports/file/{}'.format(
                                    paths_obj['id'], urllib.parse.quote(entry.name)
                                ),
                            })
                        except Exception:
                            pass
            items.sort(key=lambda x: (-x['mtimeMs'], x['filename'].lower()))
            return self.send_json(200, {
                'exports': items,
                'exportsDir': exports_dir,
            }, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_delete_export_file(self, proj_id, filename):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})

            safe_name = os.path.basename(filename or '')
            if not safe_name or safe_name.startswith('.') or not safe_name.lower().endswith('.mp4'):
                return self.send_json(400, {'error': 'Invalid exported filename'})

            exports_real = os.path.realpath(paths_obj['exportsDir'])
            target_real = os.path.realpath(os.path.join(exports_real, safe_name))
            if not target_real.startswith(exports_real + os.sep):
                return self.send_json(400, {'error': 'Invalid export path'})
            if not os.path.isfile(target_real):
                return self.send_json(404, {'error': 'Exported file not found'})

            with export_jobs_lock:
                is_running = any(
                    j.get('projectId') == paths_obj['id']
                    and j.get('status') == 'running'
                    and j.get('filename') == safe_name
                    for j in export_jobs.values()
                )
            if is_running:
                return self.send_json(409, {'error': 'Cannot delete file while export is still running'})

            os.unlink(target_real)
            return self.send_json(200, {'ok': True, 'deleted': safe_name})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_export_project_zip(self, proj_id, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)

        tmp_zip_path = None
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)

            normalize_project_data(project)
            used_ids = collect_used_source_ids(project)
            all_sources = project.get('sources') if isinstance(project.get('sources'), list) else []
            used_sources = [s for s in all_sources if isinstance(s, dict) and s.get('id') in used_ids]
            excluded_unused_count = max(0, len(all_sources) - len(used_sources))

            export_project = copy.deepcopy(project)
            export_sources = []
            used_arc_names = set()
            added_cache_files = set()

            tmp_zip_path = os.path.join(
                tempfile.gettempdir(),
                'gcut_export_{}_{}.zip'.format(paths_obj['id'], secrets.token_hex(4)),
            )

            with zipfile.ZipFile(tmp_zip_path, 'w', allowZip64=True) as zf:
                for src in used_sources:
                    src_copy = copy.deepcopy(src)
                    raw_leaf = os.path.basename(
                        src_copy.get('name') or src_copy.get('path') or (str(src_copy.get('id') or 'media') + '.bin')
                    )
                    stem, ext = os.path.splitext(raw_leaf)
                    clean_stem = sanitize_filename_component(stem).strip() or 'media'
                    clean_ext = sanitize_filename_component(ext)
                    candidate = clean_stem + clean_ext
                    counter = 1
                    while candidate.lower() in used_arc_names:
                        candidate = '{}_{}{}'.format(clean_stem, counter, clean_ext)
                        counter += 1
                    used_arc_names.add(candidate.lower())

                    src_path = src_copy.get('path')
                    if src_path and os.path.isfile(str(src_path)):
                        comp = zipfile.ZIP_STORED if clean_ext.lower() in ZIP_STORED_EXTENSIONS else zipfile.ZIP_DEFLATED
                        zf.write(str(src_path), arcname='sources/' + candidate, compress_type=comp)
                        src_copy['missing'] = False
                    else:
                        src_copy['missing'] = True

                    src_copy['storageType'] = 'copied'
                    src_copy['bundlePath'] = 'sources/' + candidate
                    src_copy['path'] = 'sources/' + candidate
                    src_copy.pop('interpolated48', None)

                    cache_names = set()
                    for url_key in ('thumbnailUrl', 'peaksUrl'):
                        u = src_copy.get(url_key)
                        if u and isinstance(u, str):
                            cf = os.path.basename(u.split('?', 1)[0].replace('\\', '/'))
                            if cf:
                                cache_names.add(cf)
                    src_id = src_copy.get('id')
                    if src_id and os.path.isdir(paths_obj['cacheDir']):
                        try:
                            for entry in os.listdir(paths_obj['cacheDir']):
                                if '_48fps_' in entry:
                                    continue
                                if entry.startswith(src_id + '.') or entry.startswith(src_id + '_'):
                                    cache_names.add(entry)
                        except Exception:
                            pass

                    for cf_name in sorted(cache_names):
                        if cf_name in added_cache_files:
                            continue
                        cf_path = os.path.join(paths_obj['cacheDir'], cf_name)
                        if os.path.isfile(cf_path):
                            comp = zipfile.ZIP_STORED if cf_name.lower().endswith(('.jpg', '.jpeg', '.png')) else zipfile.ZIP_DEFLATED
                            zf.write(cf_path, arcname='cache/' + cf_name, compress_type=comp)
                            added_cache_files.add(cf_name)

                    export_sources.append(src_copy)

                export_project['sources'] = export_sources
                zf.writestr(
                    'project.json',
                    json.dumps(export_project, indent=2, ensure_ascii=False).encode('utf-8'),
                    compress_type=zipfile.ZIP_DEFLATED,
                )
                manifest = {
                    'format': 'gcut-project-bundle',
                    'version': 1,
                    'exportedAt': iso_now(),
                    'inUseOnly': True,
                    'exportedSourcesCount': len(export_sources),
                    'excludedUnusedSourcesCount': excluded_unused_count,
                    'excludesRenderedExports': True,
                }
                zf.writestr(
                    'gcut_bundle.json',
                    json.dumps(manifest, indent=2, ensure_ascii=False).encode('utf-8'),
                    compress_type=zipfile.ZIP_DEFLATED,
                )

            proj_slug = sanitize_filename_component(project.get('name') or 'gcut_project').strip() or 'gcut_project'
            dl_name = proj_slug + '_gcut_project.zip'
            return self.send_file_response(
                tmp_zip_path,
                content_type='application/zip',
                no_store=True,
                download_name=dl_name,
                head_only=head_only,
            )
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)
        finally:
            if tmp_zip_path and os.path.exists(tmp_zip_path):
                try:
                    os.unlink(tmp_zip_path)
                except Exception:
                    pass

    def _safe_zip_rel_parts(self, rel_posix):
        cleaned = (rel_posix or '').replace('\\', '/').strip('/')
        if not cleaned:
            return None
        parts = cleaned.split('/')
        if any(p in ('', '.', '..') or '\x00' in p for p in parts):
            return None
        return parts

    def _handle_import_project_zip(self):
        uploaded_files = []
        dest_paths = None

        def cleanup_tmp():
            for f in uploaded_files:
                try:
                    if f.get('path') and os.path.exists(f['path']):
                        os.unlink(f['path'])
                except Exception:
                    pass

        try:
            content_type = self.headers.get('Content-Type', '')
            content_length = int(self.headers.get('Content-Length', '0') or '0')
            tmp_upload_dir = os.path.join(tempfile.gettempdir(), 'gcut_zip_imports')
            os.makedirs(tmp_upload_dir, exist_ok=True)

            def file_factory(original_name):
                tmp_name = '{}_{}.zip'.format(int(time.time() * 1000), secrets.token_hex(4))
                dest = os.path.join(tmp_upload_dir, tmp_name)
                return dest, open(dest, 'wb')

            uploaded_files = parse_multipart_stream(
                self.rfile, content_type, content_length, file_factory, expected_field=('file', 'files')
            )
            if len(uploaded_files) == 0:
                return self.send_json(400, {'error': 'No ZIP archive uploaded'})

            zip_path = uploaded_files[0].get('path')
            if not zip_path or not os.path.isfile(zip_path) or not zipfile.is_zipfile(zip_path):
                return self.send_json(400, {'error': 'Uploaded file is not a valid ZIP archive'})

            with zipfile.ZipFile(zip_path, 'r') as zf:
                infos = [
                    info for info in zf.infolist()
                    if not info.is_dir()
                    and not info.filename.replace('\\', '/').startswith('__MACOSX/')
                    and '/._' not in info.filename.replace('\\', '/')
                    and not os.path.basename(info.filename.replace('\\', '/')).startswith('._')
                ]

                proj_entry = None
                prefix = ''
                for info in infos:
                    norm = info.filename.replace('\\', '/').lstrip('./')
                    if norm == 'project.json':
                        proj_entry = info
                        prefix = ''
                        break
                if proj_entry is None:
                    candidates = []
                    for info in infos:
                        norm = info.filename.replace('\\', '/').lstrip('./')
                        if '/' in norm and norm.endswith('/project.json') and norm.count('/') == 1:
                            candidates.append((norm, info))
                    if candidates:
                        candidates.sort(key=lambda x: len(x[0]))
                        norm, proj_entry = candidates[0]
                        prefix = norm[:-len('project.json')]

                if proj_entry is None:
                    return self.send_json(400, {'error': 'Invalid gCut archive: project.json not found'})

                raw_proj_bytes = zf.read(proj_entry)
                try:
                    project = json.loads(raw_proj_bytes.decode('utf-8'))
                except Exception:
                    return self.send_json(400, {'error': 'Invalid project.json inside ZIP archive'})
                if not isinstance(project, dict):
                    return self.send_json(400, {'error': 'Invalid project format inside ZIP archive'})

                new_id = generate_project_id()
                dest_paths = get_project_paths(new_id)
                ensure_project_dirs(dest_paths)
                sources_real = os.path.realpath(dest_paths['sourcesDir'])
                cache_real = os.path.realpath(dest_paths['cacheDir'])

                for info in infos:
                    # Reject symlinks inside ZIP archives
                    mode = (info.external_attr >> 16) & 0o170000
                    if mode == 0o120000:
                        continue
                    norm = info.filename.replace('\\', '/').lstrip('./')
                    if prefix and not norm.startswith(prefix):
                        continue
                    rel = norm[len(prefix):] if prefix else norm
                    if rel.startswith('sources/'):
                        parts = self._safe_zip_rel_parts(rel[len('sources/'):])
                        if not parts:
                            continue
                        target_base = sources_real
                        out_path = os.path.realpath(os.path.join(target_base, *parts))
                    elif rel.startswith('cache/'):
                        parts = self._safe_zip_rel_parts(rel[len('cache/'):])
                        if not parts:
                            continue
                        target_base = cache_real
                        out_path = os.path.realpath(os.path.join(target_base, *parts))
                    else:
                        continue

                    if not out_path.startswith(target_base + os.sep):
                        raise ValueError('Unsafe path inside ZIP archive: {}'.format(rel))
                    os.makedirs(os.path.dirname(out_path), exist_ok=True)
                    with zf.open(info, 'r') as src_fh, open(out_path, 'wb') as out_fh:
                        shutil.copyfileobj(src_fh, out_fh, length=65536)

                now = iso_now()
                project['id'] = new_id
                project['name'] = str(project.get('name') or '').strip() or 'Imported Project'
                project['createdAt'] = project.get('createdAt') or now
                project['updatedAt'] = now

                norm_sources = []
                for src in (project.get('sources') or []):
                    if not isinstance(src, dict):
                        continue
                    s_copy = dict(src)
                    bundle_rel = s_copy.pop('bundlePath', None)
                    rel_parts = None
                    if isinstance(bundle_rel, str):
                        b_norm = bundle_rel.replace('\\', '/').lstrip('./')
                        if b_norm.startswith('sources/'):
                            rel_parts = self._safe_zip_rel_parts(b_norm[len('sources/'):])
                    if rel_parts is None and isinstance(s_copy.get('path'), str):
                        p_norm = s_copy['path'].replace('\\', '/').lstrip('./')
                        if p_norm.startswith('sources/'):
                            rel_parts = self._safe_zip_rel_parts(p_norm[len('sources/'):])
                        elif '/sources/' in p_norm:
                            after = p_norm.split('/sources/')[-1]
                            rel_parts = self._safe_zip_rel_parts(after)
                        else:
                            leaf = os.path.basename(p_norm)
                            rel_parts = self._safe_zip_rel_parts(leaf) if leaf else None
                    if rel_parts is None and s_copy.get('name'):
                        leaf = sanitize_filename_component(os.path.basename(str(s_copy['name'])))
                        rel_parts = self._safe_zip_rel_parts(leaf) if leaf else None

                    if rel_parts:
                        mapped_path = os.path.join(dest_paths['sourcesDir'], *rel_parts)
                        if not os.path.isfile(mapped_path):
                            leaf_fallback = os.path.join(dest_paths['sourcesDir'], os.path.basename(rel_parts[-1]))
                            if os.path.isfile(leaf_fallback):
                                mapped_path = leaf_fallback
                        s_copy['path'] = mapped_path
                    else:
                        s_copy['path'] = ''
                    s_copy['storageType'] = 'copied'

                    for url_key in ('thumbnailUrl', 'peaksUrl'):
                        raw_url = s_copy.get(url_key)
                        if raw_url and isinstance(raw_url, str):
                            leaf = os.path.basename(raw_url.split('?', 1)[0].replace('\\', '/'))
                            if leaf and os.path.isfile(os.path.join(dest_paths['cacheDir'], leaf)):
                                s_copy[url_key] = '/api/projects/{}/cache/{}'.format(
                                    new_id, urllib.parse.quote(leaf)
                                )
                            else:
                                s_copy[url_key] = None
                    norm_sources.append(s_copy)

                project['sources'] = norm_sources
                normalize_project_data(project)
                verify_project_sources(project, dest_paths)
                write_project_json_atomic(dest_paths, project)
                dest_paths = None  # Commit succeeded; preserve extracted directory
                return self.send_json(201, {'project': project})
        except ValueError as exc:
            if dest_paths and os.path.exists(dest_paths['root']):
                shutil.rmtree(dest_paths['root'], ignore_errors=True)
            return self.send_json(400, {'error': str(exc)})
        except Exception as exc:
            if dest_paths and os.path.exists(dest_paths['root']):
                shutil.rmtree(dest_paths['root'], ignore_errors=True)
            return self.send_json(500, {'error': str(exc)})
        finally:
            cleanup_tmp()

    def _handle_extract_audio(self, proj_id, source_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        self._drain_request_body()

        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source = next((s for s in sources_list if s.get('id') == source_id), None)
            if not source:
                return self.send_json(404, {'error': 'Source not found in project'})
            if not source.get('hasAudio'):
                return self.send_json(400, {'error': 'Selected video has no audio stream'})
            src_path = source.get('path')
            if not src_path or not os.path.isfile(str(src_path)):
                return self.send_json(404, {'error': 'Source video file is missing on disk'})

            target_name = get_extracted_m4a_name(source.get('name') or src_path)

            # 1. Reuse if matching .m4a is already in project sources and exists on disk
            existing = next(
                (
                    s for s in sources_list
                    if isinstance(s, dict)
                    and str(s.get('name') or '').lower() == target_name.lower()
                    and s.get('path')
                    and os.path.isfile(str(s.get('path')))
                ),
                None,
            )
            if existing:
                return self.send_json(200, {
                    'status': 'completed',
                    'reused': True,
                    'source': existing,
                    'sources': sources_list,
                })

            # 2. If a background extraction for the same project + target file is already running, return it
            with audio_extract_jobs_lock:
                running_job = next(
                    (
                        copy.deepcopy(j) for j in audio_extract_jobs.values()
                        if j.get('projectId') == paths_obj['id']
                        and j.get('status') == 'running'
                        and str(j.get('targetName') or '').lower() == target_name.lower()
                    ),
                    None,
                )
            if running_job:
                return self.send_json(202, {'job': running_job})

            ensure_project_dirs(paths_obj)
            target_path = os.path.join(paths_obj['sourcesDir'], target_name)

            # 3. If .m4a file already exists in project sources/ on disk, inspect & register without re-encoding
            if os.path.isfile(target_path) and os.path.getsize(target_path) > 0:
                if not ffprobe_path:
                    return self.send_json(400, {'error': 'FFprobe not found. Install via: brew install ffmpeg'})
                src_obj = inspect_and_cache_source(
                    paths_obj, paths_obj['id'], target_path, target_name, 'copied'
                )
                with project_write_lock:
                    fresh_project = read_project_json(paths_obj) or project
                    if not isinstance(fresh_project.get('sources'), list):
                        fresh_project['sources'] = []
                    dup = next(
                        (
                            s for s in fresh_project['sources']
                            if isinstance(s, dict)
                            and str(s.get('name') or '').lower() == target_name.lower()
                            and s.get('path')
                            and os.path.isfile(str(s.get('path')))
                        ),
                        None,
                    )
                    if dup:
                        src_obj = dup
                    else:
                        fresh_project['sources'].append(src_obj)
                        fresh_project['updatedAt'] = iso_now()
                        write_project_json_atomic(paths_obj, fresh_project)
                    return self.send_json(200, {
                        'status': 'completed',
                        'reused': True,
                        'source': src_obj,
                        'sources': fresh_project['sources'],
                    })

            # 4. Require FFmpeg + FFprobe for background extraction
            if not ffmpeg_path or not ffprobe_path:
                return self.send_json(400, {'error': 'FFmpeg or FFprobe not found. Install via: brew install ffmpeg'})

            job_id = generate_id('aud', 6)
            job = {
                'id': job_id,
                'projectId': paths_obj['id'],
                'sourceId': source_id,
                'targetName': target_name,
                'status': 'running',
                'reused': False,
                'source': None,
                'error': None,
                'startedAt': iso_now(),
            }
            with audio_extract_jobs_lock:
                audio_extract_jobs[job_id] = job
                job_copy = copy.deepcopy(job)

            t = threading.Thread(
                target=_run_extract_audio_worker,
                args=(job_id, paths_obj, src_path, target_name, target_path),
                daemon=True,
            )
            t.start()
            return self.send_json(202, {'job': job_copy})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_interpolate_source(self, proj_id, source_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
        except Exception:
            body = {}

        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            normalize_project_data(project)

            raw_eng = body.get('engine') if 'engine' in body else project.get('interpolationEngine')
            eng = normalize_interpolation_engine(raw_eng)
            if 'engine' in body and str(body.get('engine') or '').strip().lower() not in ALLOWED_INTERP_ENGINES:
                return self.send_json(400, {'error': 'interpolationEngine must be ffmpeg or rife'})

            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source = next((s for s in sources_list if s.get('id') == source_id), None)
            if not source:
                return self.send_json(404, {'error': 'Source not found in project'})
            if source.get('mediaType') != 'video':
                return self.send_json(400, {'error': 'Only video sources can be interpolated to 48 fps'})
            if not source.get('path') or not os.path.isfile(str(source['path'])):
                return self.send_json(404, {'error': 'Source video file is missing on disk'})

            cache_path = get_source_48_cache_path(paths_obj, source_id, eng)
            has_cache = os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0
            if eng == 'rife' and not is_source_natively_48fps(source) and not has_cache:
                if not (rife_path and rife_model_dir):
                    return self.send_json(400, {
                        'error': 'RIFE AI engine selected, but rife-ncnn-vulkan or model files were not found.'
                    })

            job, queued = _enqueue_source_interpolation(paths_obj, source, eng)
            return self.send_json(202 if queued else 200, {'job': job})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_interpolate_in_use(self, proj_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
        except Exception:
            body = {}

        try:
            with project_write_lock:
                project = read_project_json(paths_obj)
                if not project:
                    return self.send_json(404, {'error': 'Project not found'})
                normalize_project_data(project)

                raw_eng = body.get('engine') if 'engine' in body else project.get('interpolationEngine')
                if 'engine' in body and str(body.get('engine') or '').strip().lower() not in ALLOWED_INTERP_ENGINES:
                    return self.send_json(400, {'error': 'interpolationEngine must be ffmpeg or rife'})
                eng = normalize_interpolation_engine(raw_eng)
                set_target = body.get('setProjectTargetFps', True)

                sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
                source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}
                t1 = (project.get('tracks') or {}).get('track1') or []

                seen_ids = set()
                in_use_videos = []
                for clip in t1:
                    if not isinstance(clip, dict):
                        continue
                    sid = clip.get('sourceId')
                    if not sid or sid in seen_ids:
                        continue
                    src = source_map.get(sid)
                    if src and src.get('mediaType') == 'video':
                        seen_ids.add(sid)
                        in_use_videos.append(src)

                # Validate RIFE binary availability if any non-native, uncached source requires RIFE
                if eng == 'rife':
                    needs_rife = any(
                        not is_source_natively_48fps(s)
                        and s.get('path')
                        and os.path.isfile(str(s['path']))
                        and not (
                            os.path.isfile(get_source_48_cache_path(paths_obj, s['id'], 'rife'))
                            and os.path.getsize(get_source_48_cache_path(paths_obj, s['id'], 'rife')) > 0
                        )
                        for s in in_use_videos
                    )
                    if needs_rife and not (rife_path and rife_model_dir):
                        return self.send_json(400, {
                            'error': 'RIFE AI engine selected, but rife-ncnn-vulkan or model files were not found.'
                        })

                if set_target:
                    project['targetFps'] = 48
                project['interpolationEngine'] = eng
                project['updatedAt'] = iso_now()
                verify_project_sources(project, paths_obj)
                write_project_json_atomic(paths_obj, project)
                proj_snapshot = copy.deepcopy(project)

            jobs = []
            errors = []
            queued_count = 0
            reused_count = 0
            skipped_native_count = 0

            for src in in_use_videos:
                if not src.get('path') or not os.path.isfile(str(src['path'])):
                    errors.append('Missing source file on disk: {}'.format(src.get('name') or src.get('id')))
                    continue
                job, queued = _enqueue_source_interpolation(paths_obj, src, eng)
                jobs.append(job)
                if queued:
                    queued_count += 1
                elif job.get('skippedNative'):
                    skipped_native_count += 1
                else:
                    reused_count += 1

            return self.send_json(202 if queued_count > 0 else 200, {
                'jobs': jobs,
                'queuedCount': queued_count,
                'reusedCount': reused_count,
                'skippedNativeCount': skipped_native_count,
                'errors': errors,
                'project': proj_snapshot,
            })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})


class GCutHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def handle_error(self, request, client_address):
        _, exc, _ = sys.exc_info()
        if isinstance(exc, (BrokenPipeError, ConnectionResetError, ConnectionAbortedError)):
            return
        super().handle_error(request, client_address)


def init_runtime():
    os.makedirs(PROJECTS_ROOT, exist_ok=True)
    sync_asset_to_public('magnet.png')
    threading.Thread(target=probe_hardware_encoders, daemon=True).start()


def main():
    init_runtime()
    host = os.environ.get('GCUT_HOST', '127.0.0.1')
    server = GCutHTTPServer((host, PORT), GCutRequestHandler)

    def handle_signal(_signum, _frame):
        threading.Thread(target=server.shutdown, daemon=True).start()

    for sig_name in ('SIGINT', 'SIGTERM'):
        sig = getattr(signal, sig_name, None)
        if sig is not None:
            try:
                signal.signal(sig, handle_signal)
            except Exception:
                pass

    print('gCut running at http://localhost:{}'.format(PORT), flush=True)
    print('Projects workspace: {}'.format(PROJECTS_ROOT), flush=True)
    print('FFmpeg: {} | FFprobe: {}'.format(ffmpeg_path or 'MISSING', ffprobe_path or 'MISSING'), flush=True)

    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
