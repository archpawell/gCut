#!/usr/bin/env python3
"""
gCut — Zero-dependency Python 3 Backend (Standard Library Only)

Compatible with macOS built-in Python 3.9–3.13+ (no pip, no third-party packages).
Drop-in API & FFmpeg export parity with server.js.
"""

import array
import base64
import copy
import ctypes
from datetime import datetime, timezone
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import mimetypes
import os
import platform
import plistlib
import re
import secrets
import shutil
import queue
import signal
import struct
import subprocess
import sys
import tarfile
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
MAX_JSON_BODY_BYTES = 64 * 1024 * 1024
ALLOWED_TEXT_TEMPLATES = {'act_center', 'lower_third', 'credits_scroll', 'end_card', 'custom'}
ALLOWED_TEXT_ANIMS = {
    'none', 'fade', 'slide_left', 'slide_right', 'slide_up', 'slide_down',
    'wipe', 'blur_fade', 'zoom_in', 'zoom_out', 'pop', 'credits_scroll',
    'typewriter', 'tracking_expand',
}
KINETIC_TEXT_ANIMS = {'typewriter', 'tracking_expand'}
ALLOWED_TEXT_LAYERS = {'above_fx', 'under_fx'}
ALLOWED_TEXT_ALIGNS = {'left', 'center', 'right'}
ALLOWED_CUSTOM_FONT_EXTS = {'.ttf', '.otf', '.woff2', '.woff'}
MAX_CUSTOM_FONT_BYTES = 12 * 1024 * 1024
RE_SAFE_TEXT_ASSET_HASH = re.compile(r'^txta_[0-9a-f]{8,32}$')
ALLOWED_EXTENSIONS = {'.mp4', '.mov', '.mkv', '.png', '.wav', '.mp3', '.m4a'}
VIDEO_EXTENSIONS = {'.mp4', '.mov', '.mkv'}
IMAGE_EXTENSIONS = {'.png'}
AUDIO_FX_FFMPEG_MAP = {
    # 1. Devices & Speakers
    'headphones_bleed': 'highpass=f=1350:p=2,lowpass=f=7500:p=1,equalizer=f=3400:width_type=q:w=1.8:g=6,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,volume=0.58',
    'cell_phone': 'highpass=f=360:p=2,lowpass=f=4600:p=2,equalizer=f=1850:width_type=q:w=1.4:g=5.5,acompressor=threshold=0.14:ratio=4:attack=8:release=80:makeup=1.35,volume=0.95',
    'phone_call': 'highpass=f=320:p=2,lowpass=f=3100:p=2,equalizer=f=1200:width_type=q:w=1.2:g=4,acompressor=threshold=0.12:ratio=5:attack=6:release=70:makeup=1.4,acrusher=bits=10:mode=log:aa=1:samples=2:mix=0.25',
    'walkie_talkie': 'highpass=f=520:p=2,lowpass=f=2600:p=2,equalizer=f=1500:width_type=q:w=1.6:g=7,acompressor=threshold=0.08:ratio=8:attack=4:release=60:makeup=1.8,acrusher=bits=7:mode=log:aa=1:samples=3:mix=0.45,alimiter=limit=0.85',
    'megaphone': 'highpass=f=680:p=2,lowpass=f=3400:p=2,equalizer=f=1900:width_type=q:w=1.5:g=8,acompressor=threshold=0.09:ratio=7:attack=5:release=70:makeup=1.7,aecho=0.8:0.75:95:0.32,alimiter=limit=0.88',
    'old_tv': 'highpass=f=380:p=2,lowpass=f=3500:p=2,equalizer=f=950:width_type=q:w=1.1:g=4,vibrato=f=3.2:d=0.08,acrusher=bits=11:mode=log:aa=1:samples=2:mix=0.2',
    'car_stereo_outside': 'lowpass=f=260:p=2,equalizer=f=75:width_type=q:w=1.0:g=6.5,volume=0.88',
    # 2. Obstacles, Distance & Environments
    'underwater': 'lowpass=f=400:p=2,equalizer=f=190:width_type=q:w=1.3:g=3.5,aphaser=in_gain=0.7:out_gain=0.85:delay=3.5:decay=0.55:speed=0.45:type=t,volume=0.92',
    'behind_door': 'lowpass=f=430:p=2,highpass=f=65:p=1,equalizer=f=240:width_type=q:w=1.1:g=2.5,volume=0.75',
    'inside_helmet': 'highpass=f=180:p=1,lowpass=f=3200:p=2,equalizer=f=820:width_type=q:w=2.4:g=6,aecho=0.85:0.7:18|32:0.28|0.18,acompressor=threshold=0.14:ratio=3.5:attack=10:release=90:makeup=1.25',
    'far_away': 'highpass=f=240:p=1,lowpass=f=2400:p=1,aecho=0.85:0.7:145:0.22,volume=0.55',
    'club_outside': 'lowpass=f=280:p=2,equalizer=f=70:width_type=q:w=0.9:g=7,aecho=0.8:0.75:65|125:0.35|0.2,volume=0.82',
    # 3. Echo & Space (Reverb / Delay)
    'small_room': 'aecho=0.85:0.8:22|43|68:0.36|0.26|0.16,equalizer=f=2600:width_type=q:w=1.2:g=2.5',
    'hall_cathedral': 'aecho=0.8:0.85:60|125|210|320:0.45|0.36|0.26|0.18,lowpass=f=6500:p=1',
    'cave_tunnel': 'lowpass=f=3600:p=1,aecho=0.78:0.86:95|215|360|520:0.52|0.38|0.26|0.16',
    'canyon_echo': 'aecho=0.85:0.88:320|640|960:0.55|0.35|0.2',
    'slapback_echo': 'aecho=0.88:0.85:115:0.42',
    # 4. Character, Mood & Stylized FX
    'dream_flashback': 'lowpass=f=4800:p=1,aphaser=in_gain=0.75:out_gain=0.85:delay=2.5:decay=0.4:speed=0.6:type=t,aecho=0.8:0.88:75|165|270:0.44|0.32|0.22',
    'ringing_ears': 'lowpass=f=320:p=2,equalizer=f=180:width_type=q:w=1.2:g=3,aecho=0.8:0.82:55|135:0.32|0.2,volume=0.72',
    'robot_cyborg': 'flanger=delay=5:depth=2.5:regen=65:width=85:speed=0.8:shape=sinusoidal,aecho=0.8:0.85:12|24:0.55|0.35,equalizer=f=1600:width_type=q:w=1.8:g=4',
    'deep_voice': 'asetrate=48000*0.7937,aresample=48000,atempo=1.2599',
    'high_voice': 'asetrate=48000*1.3348,aresample=48000,atempo=0.7492',
    'ghost_ethereal': 'highpass=f=480:p=1,aphaser=in_gain=0.7:out_gain=0.85:delay=3.0:decay=0.5:speed=0.55:type=t,aecho=0.75:0.88:90|195|330:0.48|0.35|0.22',
    'lofi_vhs': 'highpass=f=110:p=1,lowpass=f=4200:p=1,vibrato=f=1.8:d=0.14,acrusher=bits=10:mode=log:aa=1:samples=2:mix=0.22',
}


def normalize_audio_fx_list(raw):
    if not isinstance(raw, list):
        return []
    out = []
    seen = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        fx_id = str(item.get('id') or '').strip()
        if fx_id not in AUDIO_FX_FFMPEG_MAP or fx_id in seen:
            continue
        mix = js_round(to_number(item.get('mix'), 100.0))
        mix = max(0, min(100, mix))
        if mix <= 0:
            continue
        seen.add(fx_id)
        out.append({'id': fx_id, 'mix': int(mix)})
        if len(out) >= 6:
            break
    return out


def _append_audio_fx_filter_chain(in_pad, pre_parts, audio_fx_list, post_parts, out_pad, tag_prefix, filter_lines):
    if not audio_fx_list:
        filter_lines.append('{}{}{}'.format(in_pad, ','.join(pre_parts + post_parts), out_pad))
        return
    if all(int(fx.get('mix', 100)) >= 99 for fx in audio_fx_list):
        chain = list(pre_parts)
        for fx in audio_fx_list:
            expr = AUDIO_FX_FFMPEG_MAP.get(fx['id'])
            if expr:
                chain.append(expr)
                chain.append('aformat=sample_fmts=fltp:channel_layouts=stereo')
        chain.extend(post_parts)
        filter_lines.append('{}{}{}'.format(in_pad, ','.join(chain), out_pad))
        return
    cur_pad = '[{}__pre]'.format(tag_prefix)
    filter_lines.append('{}{}{}'.format(in_pad, ','.join(pre_parts), cur_pad))
    for k, fx in enumerate(audio_fx_list):
        expr = AUDIO_FX_FFMPEG_MAP.get(fx['id'])
        if not expr:
            continue
        mix = max(1, min(100, int(fx.get('mix', 100))))
        nxt_pad = '[{}__s{}]'.format(tag_prefix, k)
        if mix >= 99:
            filter_lines.append('{}{},aformat=sample_fmts=fltp:channel_layouts=stereo{}'.format(cur_pad, expr, nxt_pad))
        else:
            w = mix / 100.0
            d = 1.0 - w
            p = '{}_{}'.format(tag_prefix, k)
            filter_lines.append('{}asplit=2[{}_d][{}_w]'.format(cur_pad, p, p))
            filter_lines.append('[{}_d]volume={:.3f}[{}_d2]'.format(p, d, p))
            filter_lines.append('[{}_w]{},aformat=sample_fmts=fltp:channel_layouts=stereo,volume={:.3f}[{}_w2]'.format(p, expr, w, p))
            filter_lines.append('[{}_d2][{}_w2]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,aformat=sample_fmts=fltp:channel_layouts=stereo{}'.format(p, p, nxt_pad))
        cur_pad = nxt_pad
    if post_parts:
        filter_lines.append('{}{}{}'.format(cur_pad, ','.join(post_parts), out_pad))
    else:
        filter_lines.append('{}anull{}'.format(cur_pad, out_pad))


MANUAL_AUDIO_TRACK_KEYS = ('track2', 'track3', 'track4')
AUDIO_TRACK_KEYS = ('track0', 'track2', 'track3', 'track4')
ALL_TRACK_KEYS = ('track1', 'track0', 'track2', 'track3', 'track4')
FADE_TRANSITIONS = ('fade_black', 'fade_white')
TIMELINE_START_ID = '__TIMELINE_START__'
TIMELINE_END_ID = '__TIMELINE_END__'
SLIDE_TRANSITIONS = ('slide_left', 'slide_right', 'slide_up', 'slide_down')
WHIP_TRANSITIONS = ('whip_left', 'whip_right', 'whip_up', 'whip_down')
ZOOM_TRANSITIONS = ('zoom_in', 'zoom_out')
XFADE_TRANSITIONS_MAP = {
    'dissolve': 'fade',
    'circle_open': 'circleopen',
    'circle_close': 'circleclose',
    'radial': 'radial',
    'pixelize': 'pixelize',
    'squeeze': 'squeezeh',
}
OVERLAP_TRANSITIONS = set(SLIDE_TRANSITIONS) | set(WHIP_TRANSITIONS) | set(ZOOM_TRANSITIONS) | {'glitch'} | set(XFADE_TRANSITIONS_MAP.keys())
ALLOWED_TRACK_TRANSITIONS = (
    {'transform', 'fast_forward', 'fast_backward', 'ai_morph'}
    | set(FADE_TRANSITIONS)
    | OVERLAP_TRANSITIONS
)
ALLOWED_MORPH_ENGINES = {'auto', 'rife', 'ffmpeg'}
ALLOWED_MORPH_UPSCALE_MODES = {'none', 'restore_1x', 'upscale_2x'}
AI_MORPH_CACHE_SCHEMA = 'ai_morph_v2'
ALLOWED_VIDEO_FILTERS = {
    'fog', 'sepia', 'bw',
    'shake', 'halo', 'chromatic', 'vhs', 'retro_dv', 'film_grain',
    'vignette', 'blur', 'blur_io', 'light_leak', 'film_dust', 'strobe',
}
ALLOWED_EXPORT_RESOLUTIONS = {'1920x1080', '1280x720', '2560x1440', '3840x2160'}
ALLOWED_AUDIO_BITRATES = {'128k', '192k', '256k', '320k'}
ALLOWED_TARGET_FPS = {24, 48}
ALLOWED_INTERP_ENGINES = {'ffmpeg', 'rife'}
ALLOWED_FORCED_48_MODES = {'ffmpeg', 'rife', 'keep24'}
DEFAULT_RIFE_CHUNK_FRAMES = 72
EXPORT_CHUNK_CACHE_SCHEMA = 1
DEFAULT_EXPORT_CHUNK_SECONDS = 300.0
DEFAULT_EXPORT_CHUNK_MAX_CLIPS = 30
ZIP_STORED_EXTENSIONS = {'.mp4', '.mov', '.mkv', '.m4a', '.mp3', '.jpg', '.jpeg', '.png', '.webp'}
GITHUB_REPO_URL = 'https://github.com/archpawell/gCut.git'
REMOTE_VERSION_URL = 'https://raw.githubusercontent.com/archpawell/gCut/main/version.json'
TOOL_SLOTS = (
    'ffmpeg', 'ffprobe', 'demucs', 'matchering', 'vst3_dir', 'au_dir',
    'realesrgan', 'realcugan', 'waifu2x', 'mpv_shaders', 'apple_metalfx',
)
UPSCALER_SLOTS = ('realesrgan', 'realcugan', 'waifu2x', 'mpv_shaders', 'apple_metalfx')
TOOL_ARCHIVE_EXTS = {'.zip', '.7z', '.tar', '.gz', '.tgz', '.xz', '.bz2', '.dmg'}
ALLOWED_MASTER_FORMATS = {'m4a', 'mp3', 'wav'}
ALLOWED_MASTER_UPLOAD_EXTS = {'.m4a', '.mp3', '.wav', '.mp4', '.mov', '.mkv', '.aac', '.flac', '.ogg'}

project_write_lock = threading.Lock()
tags_catalog_lock = threading.Lock()
audio_extract_jobs_lock = threading.Lock()
audio_extract_jobs = {}
interp_jobs_lock = threading.Lock()
interp_jobs = {}
interp_queue = queue.Queue()
interp_worker_started = False
reverse_jobs_lock = threading.Lock()
reverse_jobs = {}
reverse_queue = queue.Queue()
reverse_worker_started = False
scale2k_jobs_lock = threading.Lock()
scale2k_jobs = {}
scale2k_job_runtime = {}
scale2k_queue = queue.Queue()
scale2k_worker_started = False
tool_registry_lock = threading.Lock()
master_jobs_lock = threading.Lock()
master_jobs = {}
master_uploads_lock = threading.Lock()
master_uploads = {}
ai_morph_inflight_lock = threading.Lock()
ai_morph_inflight_locks = {}

APP_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(APP_DIR, 'public')
VERSION_FILE = os.path.join(APP_DIR, 'version.json')
SESSION_CSRF_TOKEN = secrets.token_urlsafe(32)
ALLOWED_LOOPBACK_HOSTS = {'localhost', '127.0.0.1', '::1'}


def load_local_version_info():
    default_info = {
        'version': '1.8.3',
        'scheme': {'tiny': '+0.0.1', 'minor': '+0.1.0', 'major': '+1.0.0'},
        'changelog': [],
    }
    try:
        if os.path.isfile(VERSION_FILE):
            with open(VERSION_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                ver = str(data.get('version') or '1.8.3').lstrip('vV').strip() or '1.8.3'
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
PROJECT_TAGS_FILE = os.path.join(MONTAGE_ROOT, 'project_tags.json')
CUSTOM_FONTS_DIR = os.path.join(MONTAGE_ROOT, 'fonts')
CUSTOM_LUTS_DIR = os.path.join(MONTAGE_ROOT, 'luts')
CUSTOM_LUTS_BLENDED_DIR = os.path.join(CUSTOM_LUTS_DIR, '.blended')
MAX_CUSTOM_LUT_BYTES = 16 * 1024 * 1024
RE_SAFE_LUT_FILENAME = re.compile(r'^[a-zA-Z0-9][a-zA-Z0-9._() +-]{0,95}\.cube$', re.IGNORECASE)
DOWNLOADS_DIR = os.path.join(HOME_DIR, 'Downloads')
PNG_TMP_UPLOAD_DIR = os.path.join(tempfile.gettempdir(), 'gcut_png_uploads')
TOOL_TMP_UPLOAD_DIR = os.path.join(tempfile.gettempdir(), 'gcut_tool_uploads')
MASTER_TMP_UPLOAD_DIR = os.path.join(tempfile.gettempdir(), 'gcut_master_uploads')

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
# Binary Discovery, Host Hardware Detection & Local Tool Registry
# ---------------------------------------------------------------------------

def get_local_tools_paths():
    root = str(os.environ.get('GCUT_LOCAL_TOOLS_DIR') or '').strip() or os.path.join(APP_DIR, 'local_tools')
    root = os.path.abspath(root)
    return {
        'root': root,
        'binDir': os.path.join(root, 'bin'),
        'appsDir': os.path.join(root, 'apps'),
        'pluginsDir': os.path.join(root, 'plugins'),
        'shadersDir': os.path.join(root, 'shaders'),
        'registryFile': os.path.join(root, 'registry.json'),
    }


def load_tool_registry():
    paths = get_local_tools_paths()
    reg_file = paths['registryFile']
    with tool_registry_lock:
        try:
            if os.path.isfile(reg_file):
                with open(reg_file, 'r', encoding='utf-8') as f:
                    data = json.load(f)
                if isinstance(data, dict) and isinstance(data.get('tools'), dict):
                    return {'version': 1, 'tools': copy.deepcopy(data['tools'])}
        except Exception:
            pass
        return {'version': 1, 'tools': {}}


def save_tool_registry_atomic(registry_data):
    paths = get_local_tools_paths()
    os.makedirs(paths['root'], exist_ok=True)
    reg_file = paths['registryFile']
    tmp_file = '{}.{}.tmp'.format(reg_file, secrets.token_hex(4))
    payload = {
        'version': 1,
        'updatedAt': iso_now(),
        'tools': registry_data.get('tools') if isinstance(registry_data.get('tools'), dict) else {},
    }
    with tool_registry_lock:
        with open(tmp_file, 'w', encoding='utf-8') as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
            f.write('\n')
        os.replace(tmp_file, reg_file)


_hw_info_lock = threading.Lock()
_hw_info_static = None


def _run_probe_stdout(cmd, timeout=3):
    try:
        res = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            check=False,
        )
        if res.returncode == 0:
            return res.stdout.decode('utf-8', errors='replace').strip()
    except Exception:
        pass
    return ''


def _probe_static_hardware_fields():
    global _hw_info_static
    with _hw_info_lock:
        if _hw_info_static is not None:
            return dict(_hw_info_static)

    plat = sys.platform
    logical_cores = os.cpu_count() or 2
    physical_cores = max(1, logical_cores // 2) if logical_cores > 1 else 1
    cpu_brand = ''
    ram_gb = None
    gpu_summary = ''

    if plat == 'darwin':
        brand = _run_probe_stdout(['sysctl', '-n', 'machdep.cpu.brand_string'])
        if brand:
            cpu_brand = brand
        phys = _run_probe_stdout(['sysctl', '-n', 'hw.physicalcpu'])
        if phys.isdigit() and int(phys) > 0:
            physical_cores = int(phys)
        mem = _run_probe_stdout(['sysctl', '-n', 'hw.memsize'])
        if mem.isdigit() and int(mem) > 0:
            ram_gb = round(int(mem) / float(1024 ** 3), 1)
            if abs(ram_gb - round(ram_gb)) < 0.05:
                ram_gb = int(round(ram_gb))
        sp_out = _run_probe_stdout(['system_profiler', 'SPDisplaysDataType'], timeout=5)
        gpus = []
        for line in sp_out.splitlines():
            m = re.match(r'^\s*Chipset Model:\s*(.+)$', line)
            if m:
                gpus.append(m.group(1).strip())
        if gpus:
            gpu_summary = ', '.join(dict.fromkeys(gpus))
    elif plat == 'win32':
        cpu_brand = platform.processor() or ''
        try:
            class _MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ('dwLength', ctypes.c_ulong),
                    ('dwMemoryLoad', ctypes.c_ulong),
                    ('ullTotalPhys', ctypes.c_ulonglong),
                    ('ullAvailPhys', ctypes.c_ulonglong),
                    ('ullTotalPageFile', ctypes.c_ulonglong),
                    ('ullAvailPageFile', ctypes.c_ulonglong),
                    ('ullTotalVirtual', ctypes.c_ulonglong),
                    ('ullAvailVirtual', ctypes.c_ulonglong),
                    ('ullAvailExtendedVirtual', ctypes.c_ulonglong),
                ]

            stat = _MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                ram_gb = round(stat.ullTotalPhys / float(1024 ** 3), 1)
                if abs(ram_gb - round(ram_gb)) < 0.05:
                    ram_gb = int(round(ram_gb))
        except Exception:
            pass
    else:
        cpu_brand = platform.processor() or ''
        try:
            if os.path.isfile('/proc/meminfo'):
                with open('/proc/meminfo', 'r', encoding='utf-8', errors='replace') as f:
                    for line in f:
                        if line.startswith('MemTotal:'):
                            kb = int(re.findall(r'\d+', line)[0])
                            ram_gb = round(kb / float(1024 * 1024), 1)
                            break
        except Exception:
            pass

    info = {
        'platform': plat,
        'physicalCores': max(1, int(physical_cores)),
        'logicalCores': max(1, int(logical_cores)),
        'cpuBrand': cpu_brand,
        'ramGb': ram_gb,
        'gpuSummary': gpu_summary,
    }
    with _hw_info_lock:
        _hw_info_static = dict(info)
    return info


def normalize_cpu_arch(raw_arch):
    s = str(raw_arch or '').strip().lower()
    if s in ('arm64', 'aarch64', 'arm64e'):
        return 'arm64'
    if s in ('x86_64', 'x64', 'amd64'):
        return 'x86_64'
    return s or 'unknown'


def detect_host_hardware():
    base = _probe_static_hardware_fields()
    env_arch = str(os.environ.get('GCUT_HOST_ARCH') or '').strip()
    arch = normalize_cpu_arch(env_arch or platform.machine())
    plat = base['platform']
    is_mac_like = (plat == 'darwin') or bool(env_arch)
    is_apple_silicon = is_mac_like and arch == 'arm64'
    is_intel_mac = is_mac_like and arch == 'x86_64'
    phys = base['physicalCores']

    if is_apple_silicon:
        stem_device = 'mps'
        stem_mode_label = 'Apple Silicon (MPS / MLX)'
        recommended_jobs = max(1, min(phys, 8))
        stem_note = 'Apple Silicon executes stems with MPS/MLX acceleration and VideoToolbox hardware encoding.'
    elif is_intel_mac:
        stem_device = 'cpu'
        stem_mode_label = 'Intel CPU (AVX2 Multi-Threaded)'
        recommended_jobs = max(1, min(max(1, phys - 1), 12))
        stem_note = (
            'Intel Macs (including AMD Radeon GPUs) do not support PyTorch ROCm/CUDA on macOS; '
            'stem separation runs via multi-threaded AVX2 CPU (--jobs {} --segment 7).'.format(recommended_jobs)
        )
    else:
        stem_device = 'cpu'
        stem_mode_label = 'CPU Mode'
        recommended_jobs = max(1, min(phys, 8))
        stem_note = 'Stems run in bounded CPU mode (--jobs {} --segment 7).'.format(recommended_jobs)

    parts = ['{} cores'.format(phys)]
    if base.get('ramGb'):
        parts.append('{} GB'.format(base['ramGb']))
    os_name = 'macOS' if is_mac_like else ('Windows' if plat == 'win32' else plat)
    if is_apple_silicon:
        badge = '{} arm64 (Apple Silicon • {})'.format(os_name, ' • '.join(parts))
    elif is_intel_mac:
        badge = '{} x86_64 (Intel CPU • {} — CPU Stem Mode)'.format(os_name, ' • '.join(parts))
    else:
        badge = '{} {} ({})'.format(os_name, arch, ' • '.join(parts))

    return {
        'platform': plat,
        'arch': arch,
        'isAppleSilicon': is_apple_silicon,
        'isIntelMac': is_intel_mac,
        'cpuBrand': base['cpuBrand'] or ('Apple Silicon' if is_apple_silicon else arch),
        'physicalCores': phys,
        'logicalCores': base['logicalCores'],
        'ramGb': base['ramGb'],
        'gpuSummary': base['gpuSummary'],
        'stemDevice': stem_device,
        'stemModeLabel': stem_mode_label,
        'recommendedJobs': recommended_jobs,
        'recommendedSegment': 7,
        'stemNote': stem_note,
        'badgeLabel': badge,
    }


def _map_macho_cputype(cputype):
    if cputype == 0x0100000C:
        return 'arm64'
    if cputype == 0x01000007:
        return 'x86_64'
    if cputype == 7:
        return 'i386'
    return None


def inspect_macho_arches(file_path):
    try:
        with open(file_path, 'rb') as f:
            head = f.read(4096)
    except Exception:
        return []
    if len(head) < 4:
        return []
    if head.startswith(b'#!'):
        return ['script']
    if head[:2] == b'MZ':
        return ['pe']
    if head[:4] == b'\x7fELF':
        return ['elf']

    magic_be = struct.unpack('>I', head[:4])[0]
    arches = []
    if magic_be in (0xFEEDFACF, 0xFEEDFACE) and len(head) >= 8:
        cputype = struct.unpack('>I', head[4:8])[0]
        mapped = _map_macho_cputype(cputype)
        if mapped:
            arches.append(mapped)
    elif magic_be in (0xCFFAEDFE, 0xCEFAEDFE) and len(head) >= 8:
        cputype = struct.unpack('<I', head[4:8])[0]
        mapped = _map_macho_cputype(cputype)
        if mapped:
            arches.append(mapped)
    elif magic_be in (0xCAFEBABE, 0xCAFEBABF) and len(head) >= 8:
        nfat = struct.unpack('>I', head[4:8])[0]
        if 1 <= nfat <= 16:
            entry_size = 32 if magic_be == 0xCAFEBABF else 20
            for idx in range(nfat):
                off = 8 + idx * entry_size
                if off + 4 <= len(head):
                    cputype = struct.unpack('>I', head[off:off + 4])[0]
                    mapped = _map_macho_cputype(cputype)
                    if mapped and mapped not in arches:
                        arches.append(mapped)
    return arches


def _resolve_bundle_executable(bundle_path):
    if not os.path.isdir(bundle_path):
        return None
    plist_path = os.path.join(bundle_path, 'Contents', 'Info.plist')
    macos_dir = os.path.join(bundle_path, 'Contents', 'MacOS')
    if os.path.isfile(plist_path):
        try:
            with open(plist_path, 'rb') as f:
                plist_data = plistlib.load(f)
            exe_name = plist_data.get('CFBundleExecutable')
            if isinstance(exe_name, str) and exe_name.strip():
                cand = os.path.join(macos_dir, exe_name.strip())
                if os.path.isfile(cand):
                    return cand
        except Exception:
            pass
    if os.path.isdir(macos_dir):
        try:
            for entry in sorted(os.scandir(macos_dir), key=lambda e: e.name.lower()):
                if entry.is_file(follow_symlinks=True):
                    return entry.path
        except Exception:
            pass
    return None


def inspect_binary_arch(file_path):
    target = _resolve_bundle_executable(file_path) if os.path.isdir(file_path) else file_path
    if not target or not os.path.isfile(target):
        return {'arch': 'unknown', 'arches': [], 'raw': ''}

    arches = inspect_macho_arches(target)
    raw = ''
    if not arches or sys.platform == 'darwin':
        if shutil.which('file'):
            raw = _run_probe_stdout(['file', '-bL', target], timeout=5)
            low = raw.lower()
            if not arches:
                parsed = []
                if 'arm64' in low:
                    parsed.append('arm64')
                if 'x86_64' in low or 'x86-64' in low:
                    parsed.append('x86_64')
                if not parsed and ('text executable' in low or 'script' in low):
                    parsed.append('script')
                arches = parsed

    if 'arm64' in arches and 'x86_64' in arches:
        summary = 'universal'
    elif len(arches) == 1:
        summary = arches[0]
    elif arches:
        summary = arches[0]
    else:
        summary = 'unknown'

    return {'arch': summary, 'arches': arches, 'raw': raw}


def validate_arch_for_host(arch_info, host_hw):
    detected = (arch_info or {}).get('arch') or 'unknown'
    host_arch = (host_hw or {}).get('arch') or 'unknown'
    if host_arch == 'x86_64' and detected == 'arm64':
        return {
            'compatible': False,
            'rosettaWarning': False,
            'error': (
                'Architecture mismatch: this binary is Apple Silicon (arm64) only and cannot run on an Intel (x86_64) Mac. '
                'Please download the Intel (x86_64) build.'
            ),
            'warning': None,
        }
    if host_arch == 'arm64' and detected == 'x86_64':
        return {
            'compatible': True,
            'rosettaWarning': True,
            'error': None,
            'warning': (
                'Intel (x86_64) binary detected on Apple Silicon: it will run via Rosetta 2. '
                'For best speed, download the native arm64 build.'
            ),
        }
    return {
        'compatible': True,
        'rosettaWarning': False,
        'error': None,
        'warning': None,
    }


def _get_bundle_version(bundle_path):
    plist_path = os.path.join(bundle_path, 'Contents', 'Info.plist')
    if os.path.isfile(plist_path):
        try:
            with open(plist_path, 'rb') as f:
                data = plistlib.load(f)
            short_v = str(data.get('CFBundleShortVersionString') or '').strip()
            build_v = str(data.get('CFBundleVersion') or '').strip()
            if short_v and build_v and build_v != short_v:
                return '{} ({})'.format(short_v, build_v)
            if short_v or build_v:
                return short_v or build_v
        except Exception:
            pass
    return 'macOS App Bundle'


class _NeedsManualFallbackError(Exception):
    pass


def _is_executable_candidate(path):
    if not os.path.isfile(path):
        return False
    name = os.path.basename(path)
    if name.startswith('.'):
        return False
    lower = name.lower()
    if lower.endswith('.py') or lower.endswith('.sh') or lower.endswith('.exe'):
        return True
    arches = inspect_macho_arches(path)
    if arches:
        return True
    return os.access(path, os.X_OK)


def _prepare_mac_executable(target_path):
    if sys.platform == 'darwin':
        try:
            res = subprocess.run(
                ['xattr', '-cr', target_path],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=15,
                check=False,
            )
            if res.returncode != 0:
                err = res.stderr.decode('utf-8', errors='replace').strip()
                if 'operation not permitted' in err.lower() or 'permission denied' in err.lower():
                    raise _NeedsManualFallbackError('Gatekeeper xattr -cr requires manual Terminal execution: {}'.format(err))
        except _NeedsManualFallbackError:
            raise
        except Exception:
            pass

    try:
        if os.path.isdir(target_path):
            exe = _resolve_bundle_executable(target_path)
            if exe and os.path.isfile(exe):
                os.chmod(exe, os.stat(exe).st_mode | 0o755)
        elif os.path.isfile(target_path):
            os.chmod(target_path, os.stat(target_path).st_mode | 0o755)
    except PermissionError as exc:
        raise _NeedsManualFallbackError('chmod permission error: {}'.format(exc))
    except Exception:
        pass


def verify_tool_target(tool_id, target_path, host_hw=None):
    host_hw = host_hw or detect_host_hardware()
    if not target_path or not os.path.exists(target_path):
        return {'verified': False, 'error': 'Registered path does not exist'}

    if tool_id in ('vst3_dir', 'au_dir'):
        wanted_ext = '.vst3' if tool_id == 'vst3_dir' else '.component'
        bundles = []
        if os.path.isdir(target_path) and target_path.lower().endswith(wanted_ext):
            bundles = [target_path]
        elif os.path.isdir(target_path):
            try:
                for entry in sorted(os.scandir(target_path), key=lambda e: e.name.lower()):
                    if entry.is_dir(follow_symlinks=True) and entry.name.lower().endswith(wanted_ext):
                        bundles.append(entry.path)
            except Exception as exc:
                return {'verified': False, 'error': str(exc)}
        if not bundles:
            return {'verified': False, 'error': 'No {} plugin bundles found'.format(wanted_ext)}

        bundle_arches = []
        compatible_count = 0
        rosetta_any = False
        for bpath in bundles[:40]:
            ainfo = inspect_binary_arch(bpath)
            aval = validate_arch_for_host(ainfo, host_hw)
            bundle_arches.append(ainfo['arch'])
            if aval['compatible']:
                compatible_count += 1
            if aval.get('rosettaWarning'):
                rosetta_any = True

        if compatible_count == 0:
            return {
                'verified': False,
                'archMismatch': True,
                'arch': 'arm64',
                'error': (
                    'Architecture mismatch: found {} bundle(s), all Apple Silicon (arm64) only on an Intel (x86_64) host.'
                ).format(len(bundles)),
            }

        unique_arches = [a for a in dict.fromkeys(bundle_arches) if a and a != 'unknown']
        summary_arch = unique_arches[0] if len(unique_arches) == 1 else ('universal' if unique_arches else 'unknown')
        return {
            'verified': True,
            'arch': summary_arch,
            'rosettaWarning': rosetta_any,
            'warning': (
                'One or more Intel (x86_64) plugins will run via Rosetta 2 on Apple Silicon.'
                if rosetta_any else None
            ),
            'version': '{} {} bundle{}'.format(len(bundles), wanted_ext, '' if len(bundles) == 1 else 's'),
            'bundleCount': len(bundles),
        }

    arch_info = inspect_binary_arch(target_path)
    arch_val = validate_arch_for_host(arch_info, host_hw)
    if not arch_val['compatible']:
        return {
            'verified': False,
            'archMismatch': True,
            'arch': arch_info['arch'],
            'error': arch_val['error'],
        }

    if os.path.isdir(target_path) and target_path.lower().endswith('.app'):
        exe = _resolve_bundle_executable(target_path)
        if not exe:
            return {'verified': False, 'error': 'macOS .app bundle is missing Contents/MacOS executable'}
        return {
            'verified': True,
            'arch': arch_info['arch'],
            'rosettaWarning': arch_val['rosettaWarning'],
            'warning': arch_val['warning'],
            'version': _get_bundle_version(target_path),
            'isAppBundle': True,
        }

    if not os.path.isfile(target_path):
        return {'verified': False, 'error': 'Selected tool path is not a binary file'}

    if tool_id in ('realesrgan', 'realcugan', 'waifu2x'):
        _prepare_mac_executable(target_path)
        prefix_cmd = [sys.executable, target_path] if target_path.lower().endswith('.py') else [target_path]
        last_err = ''
        for flags in (['-h'], ['--help']):
            try:
                res = subprocess.run(
                    prefix_cmd + flags,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=30,
                    check=False,
                )
                out_text = (res.stdout.decode('utf-8', errors='replace') + '\n' + res.stderr.decode('utf-8', errors='replace')).strip()
                first_line = next((ln.strip() for ln in out_text.splitlines() if ln.strip()), '')
                if res.returncode in (0, 1, 2, 255) and first_line:
                    mdir = None
                    mname = None
                    if tool_id == 'realesrgan':
                        mdir, mname, _ = find_realesrgan_model(target_path)
                    elif tool_id == 'realcugan':
                        mdir, mname = find_realcugan_model(target_path)
                    elif tool_id == 'waifu2x':
                        mdir, mname = find_waifu2x_model(target_path)
                    ver_txt = '{} (model: {})'.format(first_line[:90], mname) if mname else first_line[:120]
                    warn_txt = arch_val.get('warning')
                    if not mdir:
                        warn_txt = 'Binary verified, but model files (.param/.bin) were not found nearby.'
                    return {
                        'verified': True,
                        'arch': arch_info['arch'],
                        'rosettaWarning': arch_val['rosettaWarning'],
                        'warning': warn_txt,
                        'version': ver_txt,
                        'modelDir': mdir,
                        'modelName': mname,
                        'isAppBundle': False,
                    }
                last_err = first_line or 'Exited with code {}'.format(res.returncode)
            except PermissionError as exc:
                raise _NeedsManualFallbackError('Permission denied executing {}: {}'.format(target_path, exc))
            except Exception as exc:
                last_err = str(exc)
        return {
            'verified': False,
            'arch': arch_info['arch'],
            'error': 'Verification failed: {}'.format(last_err or 'Unable to run binary'),
        }

    if tool_id == 'mpv_shaders':
        if os.path.isdir(target_path):
            shaders = [f for f in os.listdir(target_path) if f.lower().endswith('.glsl')]
            if shaders:
                return {
                    'verified': True,
                    'arch': 'universal',
                    'rosettaWarning': False,
                    'warning': None,
                    'version': '{} .glsl shader(s)'.format(len(shaders)),
                    'isAppBundle': False,
                }
            return {'verified': False, 'error': 'No .glsl shader files found in directory.'}
        if target_path.lower().endswith('.glsl') and os.path.isfile(target_path):
            return {
                'verified': True,
                'arch': 'universal',
                'rosettaWarning': False,
                'warning': None,
                'version': 'GLSL Shader ({})'.format(os.path.basename(target_path)),
                'isAppBundle': False,
            }
        _prepare_mac_executable(target_path)
        prefix_cmd = [sys.executable, target_path] if target_path.lower().endswith('.py') else [target_path]
        try:
            res = subprocess.run(prefix_cmd + ['--version'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, check=False)
            out_text = (res.stdout.decode('utf-8', errors='replace') + '\n' + res.stderr.decode('utf-8', errors='replace')).strip()
            first_line = next((ln.strip() for ln in out_text.splitlines() if ln.strip()), '')
            if res.returncode == 0 and first_line:
                return {'verified': True, 'arch': arch_info['arch'], 'rosettaWarning': arch_val['rosettaWarning'], 'warning': arch_val['warning'], 'version': first_line[:120], 'isAppBundle': False}
        except PermissionError as exc:
            raise _NeedsManualFallbackError('Permission denied executing {}: {}'.format(target_path, exc))
        except Exception as exc:
            return {'verified': False, 'error': str(exc)}
        return {'verified': False, 'error': 'Verification failed for mpv / shaders target.'}

    if tool_id == 'apple_metalfx':
        if sys.platform != 'darwin':
            return {'verified': False, 'arch': arch_info['arch'], 'error': 'Apple MetalFX / VideoToolbox is available on macOS only.'}
        _prepare_mac_executable(target_path)
        return {
            'verified': True,
            'arch': arch_info['arch'],
            'rosettaWarning': arch_val['rosettaWarning'],
            'warning': arch_val['warning'],
            'version': 'macOS MetalFX / CoreImage Helper',
            'isAppBundle': False,
        }

    _prepare_mac_executable(target_path)
    flag_sets = [['-version']] if tool_id in ('ffmpeg', 'ffprobe') else [['--help'], ['--version'], ['-h']]
    prefix_cmd = [sys.executable, target_path] if target_path.lower().endswith('.py') else [target_path]

    last_err = ''
    for flags in flag_sets:
        try:
            res = subprocess.run(
                prefix_cmd + flags,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=30,
                check=False,
            )
            out_text = (res.stdout.decode('utf-8', errors='replace') + '\n' + res.stderr.decode('utf-8', errors='replace')).strip()
            first_line = next((ln.strip() for ln in out_text.splitlines() if ln.strip()), '')
            if res.returncode == 0 or (tool_id in ('demucs', 'matchering') and res.returncode == 2 and first_line):
                return {
                    'verified': True,
                    'arch': arch_info['arch'],
                    'rosettaWarning': arch_val['rosettaWarning'],
                    'warning': arch_val['warning'],
                    'version': (first_line[:140] or 'Verified'),
                    'isAppBundle': False,
                }
            last_err = first_line or 'Exited with code {}'.format(res.returncode)
        except PermissionError as exc:
            raise _NeedsManualFallbackError('Permission denied executing {}: {}'.format(target_path, exc))
        except Exception as exc:
            last_err = str(exc)

    return {
        'verified': False,
        'arch': arch_info['arch'],
        'error': 'Verification failed: {}'.format(last_err or 'Unable to run binary'),
    }


def find_binary(name):
    paths = get_local_tools_paths()
    reg_file = paths['registryFile']
    try:
        if os.path.isfile(reg_file):
            with tool_registry_lock:
                with open(reg_file, 'r', encoding='utf-8') as f:
                    reg = json.load(f)
            entry = ((reg.get('tools') or {}).get(name)) if isinstance(reg, dict) else None
            if isinstance(entry, dict) and entry.get('path') and os.path.isfile(str(entry['path'])):
                return str(entry['path'])
    except Exception:
        pass

    local_names = [name + '.exe', name] if sys.platform == 'win32' else [name]
    for lname in local_names:
        cand = os.path.join(paths['binDir'], lname)
        if os.path.isfile(cand):
            return cand

    candidates = [
        '/opt/homebrew/bin/' + name,
        '/usr/local/bin/' + name,
    ]
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    found = shutil.which(name)
    return found if found else None


ffmpeg_path = None
ffprobe_path = None
rife_path = None
rife_model_dir = None
realesrgan_path = None
realesrgan_model_dir = None
realesrgan_model_name = None
realesrgan_model_scale = 2
realcugan_path = None
realcugan_model_dir = None
realcugan_model_name = None
waifu2x_path = None
waifu2x_model_dir = None
waifu2x_model_name = None
mpv_path = None
apple_metalfx_path = None
_libplacebo_cache = {'ffmpegPath': None, 'bin': None, 'checked': False}

APPLE_METALFX_SWIFT_SOURCE = r'''
import Foundation
import AVFoundation
import CoreImage
import CoreVideo
import Metal
#if canImport(MetalFX)
import MetalFX
#endif

let args = CommandLine.arguments
guard args.count >= 5 else {
    fputs("Usage: gcut-metalfx-upscale <input> <output_mp4> <target_w> <target_h>\n", stderr)
    exit(2)
}
let inUrl = URL(fileURLWithPath: args[1])
let outUrl = URL(fileURLWithPath: args[2])
let outW = max(2, (Int(args[3]) ?? 2560) & ~1)
let outH = max(2, (Int(args[4]) ?? 1440) & ~1)
try? FileManager.default.removeItem(at: outUrl)

let asset = AVAsset(url: inUrl)
guard let track = asset.tracks(withMediaType: .video).first else {
    fputs("No video track found\n", stderr)
    exit(1)
}
let reader = try AVAssetReader(asset: asset)
let readSettings: [String: Any] = [
    kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
    kCVPixelBufferMetalCompatibilityKey as String: true,
]
let readerOutput = AVAssetReaderTrackOutput(track: track, outputSettings: readSettings)
readerOutput.alwaysCopiesSampleData = false
reader.add(readerOutput)

let writer = try AVAssetWriter(outputURL: outUrl, fileType: .mp4)
let writeSettings: [String: Any] = [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: outW,
    AVVideoHeightKey: outH,
    AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: 28_000_000,
        AVVideoMaxKeyFrameIntervalKey: 12,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    ],
]
let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: writeSettings)
writerInput.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: writerInput,
    sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
        kCVPixelBufferWidthKey as String: outW,
        kCVPixelBufferHeightKey as String: outH,
        kCVPixelBufferMetalCompatibilityKey as String: true,
    ]
)
writer.add(writerInput)

guard reader.startReading() else { fputs("Failed reading video\n", stderr); exit(1) }
guard writer.startWriting() else { fputs("Failed writing video\n", stderr); exit(1) }
writer.startSession(atSourceTime: .zero)

let device = MTLCreateSystemDefaultDevice()
let ciCtx = device != nil ? CIContext(mtlDevice: device!) : CIContext()
let queue = device?.makeCommandQueue()
var useMetalFx = false
#if canImport(MetalFX)
var fxScaler: MTLFXSpatialScaler? = nil
var texCache: CVMetalTextureCache? = nil
if #available(macOS 13.0, *), let dev = device {
    let nat = track.naturalSize.applying(track.preferredTransform)
    let inW = max(2, Int(abs(nat.width)))
    let inH = max(2, Int(abs(nat.height)))
    let desc = MTLFXSpatialScalerDescriptor()
    desc.inputWidth = inW
    desc.inputHeight = inH
    desc.outputWidth = outW
    desc.outputHeight = outH
    desc.colorTextureFormat = .bgra8Unorm
    desc.outputTextureFormat = .bgra8Unorm
    desc.colorProcessingMode = .perceptual
    if MTLFXSpatialScalerDescriptor.supportsDevice(dev), let scaler = desc.makeSpatialScaler(device: dev) {
        fxScaler = scaler
        CVMetalTextureCacheCreate(nil, nil, dev, nil, &texCache)
        useMetalFx = (texCache != nil)
    }
}
#endif

let semaphore = DispatchSemaphore(value: 0)
let workQueue = DispatchQueue(label: "gcut.metalfx")
let natSize = track.naturalSize.applying(track.preferredTransform)
let sx = CGFloat(outW) / max(1.0, abs(natSize.width))
let sy = CGFloat(outH) / max(1.0, abs(natSize.height))
let scaleFit = min(sx, sy)
let padX = (CGFloat(outW) - abs(natSize.width) * scaleFit) * 0.5
let padY = (CGFloat(outH) - abs(natSize.height) * scaleFit) * 0.5
var frameCount = 0

writerInput.requestMediaDataWhenReady(on: workQueue) {
    while writerInput.isReadyForMoreMediaData {
        guard let sample = readerOutput.copyNextSampleBuffer() else {
            writerInput.markAsFinished()
            semaphore.signal()
            return
        }
        guard let srcBuf = CMSampleBufferGetImageBuffer(sample) else { continue }
        let pts = CMSampleBufferGetPresentationTimeStamp(sample)
        guard let pool = adaptor.pixelBufferPool else { continue }
        var dstBufOpt: CVPixelBuffer? = nil
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &dstBufOpt)
        guard let dstBuf = dstBufOpt else { continue }
        var encodedByFx = false
        #if canImport(MetalFX)
        if #available(macOS 13.0, *), useMetalFx, let scaler = fxScaler, let cache = texCache, let cmdQ = queue {
            let srcW = CVPixelBufferGetWidth(srcBuf)
            let srcH = CVPixelBufferGetHeight(srcBuf)
            var srcTexRef: CVMetalTexture? = nil
            var dstTexRef: CVMetalTexture? = nil
            CVMetalTextureCacheCreateTextureFromImage(nil, cache, srcBuf, nil, .bgra8Unorm, srcW, srcH, 0, &srcTexRef)
            CVMetalTextureCacheCreateTextureFromImage(nil, cache, dstBuf, nil, .bgra8Unorm, outW, outH, 0, &dstTexRef)
            if let sRef = srcTexRef, let dRef = dstTexRef,
               let sTex = CVMetalTextureGetTexture(sRef), let dTex = CVMetalTextureGetTexture(dRef),
               let cmd = cmdQ.makeCommandBuffer() {
                scaler.colorTexture = sTex
                scaler.outputTexture = dTex
                scaler.encode(commandBuffer: cmd)
                cmd.commit()
                cmd.waitUntilCompleted()
                encodedByFx = true
            }
        }
        #endif
        if !encodedByFx {
            var ciImg = CIImage(cvPixelBuffer: srcBuf)
            if let f = CIFilter(name: "CILanczosScaleTransform") {
                f.setValue(ciImg, forKey: kCIInputImageKey)
                f.setValue(scaleFit, forKey: kCIInputScaleKey)
                f.setValue(1.0, forKey: kCIInputAspectRatioKey)
                if let o = f.outputImage { ciImg = o }
            }
            if let s = CIFilter(name: "CISharpenLuminance") {
                s.setValue(ciImg, forKey: kCIInputImageKey)
                s.setValue(0.35, forKey: kCIInputSharpnessKey)
                if let o = s.outputImage { ciImg = o }
            }
            ciImg = ciImg.transformed(by: CGAffineTransform(translationX: padX, y: padY))
            let bg = CIImage(color: .black).cropped(to: CGRect(x: 0, y: 0, width: outW, height: outH))
            ciCtx.render(ciImg.composited(over: bg), to: dstBuf)
        }
        adaptor.append(dstBuf, withPresentationTime: pts)
        frameCount += 1
        if frameCount % 24 == 0 {
            fputs("progress_frames=\(frameCount)\n", stderr)
        }
    }
}
semaphore.wait()
let finSem = DispatchSemaphore(value: 0)
writer.finishWriting { finSem.signal() }
finSem.wait()
if writer.status != .completed {
    fputs("Writer failed: \(writer.error?.localizedDescription ?? "unknown")\n", stderr)
    exit(1)
}
'''


def _find_ncnn_tool_binary(tool_id, bin_name, env_var=''):
    if env_var:
        env_p = str(os.environ.get(env_var) or '').strip()
        if env_p and os.path.isfile(env_p):
            return env_p
    paths = get_local_tools_paths()
    reg_file = paths['registryFile']
    try:
        if os.path.isfile(reg_file):
            with tool_registry_lock:
                with open(reg_file, 'r', encoding='utf-8') as f:
                    reg = json.load(f)
            entry = ((reg.get('tools') or {}).get(tool_id)) if isinstance(reg, dict) else None
            if isinstance(entry, dict) and entry.get('path') and os.path.isfile(str(entry['path'])):
                return str(entry['path'])
    except Exception:
        pass
    names = [bin_name + '.exe', bin_name, bin_name + '.py'] if sys.platform == 'win32' else [bin_name, bin_name + '.py']
    for base_d in (os.path.join(paths['binDir'], tool_id), paths['binDir'], os.path.join(APP_DIR, 'bin'), APP_DIR):
        for nm in names:
            cand = os.path.join(base_d, nm)
            if os.path.isfile(cand):
                return cand
    return find_binary(bin_name)


def _find_realcugan_model(bin_path=None):
    preferred = ('models-pro', 'models-se', 'models-nose')
    dirs = []
    if bin_path:
        rb = os.path.dirname(os.path.realpath(bin_path))
        b = os.path.dirname(os.path.abspath(bin_path))
        dirs.extend([rb, b])
    paths = get_local_tools_paths()
    dirs.extend([os.path.join(paths['binDir'], 'realcugan'), paths['binDir'], '/opt/homebrew/share/realcugan-ncnn-vulkan'])
    for d in dirs:
        if not d or not os.path.isdir(d):
            continue
        for sub in preferred:
            cand = os.path.join(d, sub)
            if _is_valid_rife_model_dir(cand):
                return cand, sub
    return None, None


def _find_waifu2x_model(bin_path=None):
    preferred = ('models-cunet', 'models-upconv_7_anime_style_art_rgb', 'models-upconv_7_photo')
    dirs = []
    if bin_path:
        rb = os.path.dirname(os.path.realpath(bin_path))
        b = os.path.dirname(os.path.abspath(bin_path))
        dirs.extend([rb, b])
    paths = get_local_tools_paths()
    dirs.extend([os.path.join(paths['binDir'], 'waifu2x'), paths['binDir'], '/opt/homebrew/share/waifu2x-ncnn-vulkan'])
    for d in dirs:
        if not d or not os.path.isdir(d):
            continue
        for sub in preferred:
            cand = os.path.join(d, sub)
            if _is_valid_rife_model_dir(cand):
                return cand, sub
    return None, None


def _find_mpv_binary():
    paths = get_local_tools_paths()
    reg_file = paths['registryFile']
    try:
        if os.path.isfile(reg_file):
            with tool_registry_lock:
                with open(reg_file, 'r', encoding='utf-8') as f:
                    reg = json.load(f)
            entry = ((reg.get('tools') or {}).get('mpv_shaders')) if isinstance(reg, dict) else None
            if isinstance(entry, dict) and entry.get('path'):
                ep = str(entry['path'])
                if os.path.isfile(ep) and not ep.lower().endswith('.glsl'):
                    return ep
    except Exception:
        pass
    return find_binary('mpv')


def _find_mpv_shaders():
    paths = get_local_tools_paths()
    dirs = [paths['shadersDir'], os.path.join(get_home_dir(), '.config', 'mpv', 'shaders')]
    reg_file = paths['registryFile']
    try:
        if os.path.isfile(reg_file):
            with tool_registry_lock:
                with open(reg_file, 'r', encoding='utf-8') as f:
                    reg = json.load(f)
            entry = ((reg.get('tools') or {}).get('mpv_shaders')) if isinstance(reg, dict) else None
            if isinstance(entry, dict) and entry.get('path'):
                ep = str(entry['path'])
                if os.path.isfile(ep) and ep.lower().endswith('.glsl'):
                    return [ep]
                if os.path.isdir(ep):
                    dirs.insert(0, ep)
    except Exception:
        pass
    found = []
    for d in dirs:
        if not d or not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if fn.lower().endswith('.glsl'):
                found.append(os.path.join(d, fn))
    return found


def _vulkan_subproc_env():
    if sys.platform != 'darwin':
        return None
    if os.environ.get('VK_ICD_FILENAMES') or os.environ.get('VK_DRIVER_FILES'):
        return None
    cands = [
        '/opt/homebrew/share/vulkan/icd.d/MoltenVK_icd.json',
        '/usr/local/share/vulkan/icd.d/MoltenVK_icd.json',
    ]
    if mpv_path:
        try:
            mpv_prefix = os.path.dirname(os.path.dirname(os.path.realpath(mpv_path)))
            cands.append(os.path.join(mpv_prefix, 'share', 'vulkan', 'icd.d', 'MoltenVK_icd.json'))
        except Exception:
            pass
    for icd in cands:
        if icd and os.path.isfile(icd):
            env = dict(os.environ)
            env['VK_ICD_FILENAMES'] = icd
            return env
    return None


def _find_libplacebo_ffmpeg():
    if _libplacebo_cache['checked'] and _libplacebo_cache['ffmpegPath'] == ffmpeg_path:
        return _libplacebo_cache['bin']
    cands = []
    seen = set()
    for p in (ffmpeg_path, '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', shutil.which('ffmpeg')):
        if not p:
            continue
        ap = os.path.abspath(p)
        if ap in seen or not os.path.isfile(p):
            continue
        seen.add(ap)
        cands.append(p)
    found_bin = None
    for cand in cands:
        try:
            res = subprocess.run(
                [cand, '-hide_banner', '-filters'],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            )
            out = res.stdout.decode('utf-8', errors='replace')
            if re.search(r'\blibplacebo\b', out):
                found_bin = cand
                break
        except Exception:
            pass
    _libplacebo_cache['ffmpegPath'] = ffmpeg_path
    _libplacebo_cache['bin'] = found_bin
    _libplacebo_cache['checked'] = True
    return found_bin


def _ffmpeg_has_libplacebo():
    return bool(_find_libplacebo_ffmpeg())


def _get_apple_metalfx_bin_path():
    return os.path.join(get_local_tools_paths()['binDir'], 'gcut-metalfx-upscale')


def _find_apple_metalfx_binary():
    if sys.platform != 'darwin':
        return None
    cand = _get_apple_metalfx_bin_path()
    if os.path.isfile(cand):
        return cand
    return None


def _ensure_apple_metalfx_binary():
    if sys.platform != 'darwin':
        raise RuntimeError('Apple MetalFX / VideoToolbox upscaler is available on macOS only.')
    bin_p = _get_apple_metalfx_bin_path()
    if os.path.isfile(bin_p) and os.access(bin_p, os.X_OK):
        return bin_p
    swiftc = shutil.which('swiftc')
    if not swiftc:
        raise RuntimeError('Xcode Command Line Tools (swiftc) not found. Install via: xcode-select --install')
    paths = get_local_tools_paths()
    os.makedirs(paths['binDir'], exist_ok=True)
    swift_src = os.path.join(paths['binDir'], 'gcut-metalfx-upscale.swift')
    with open(swift_src, 'w', encoding='utf-8', newline='\n') as f:
        f.write(APPLE_METALFX_SWIFT_SOURCE.lstrip())
    res = subprocess.run(
        [swiftc, '-O', swift_src, '-o', bin_p],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=180,
        check=False,
    )
    if res.returncode != 0 or not os.path.isfile(bin_p):
        err_txt = (res.stderr or res.stdout).decode('utf-8', errors='replace').strip()
        raise RuntimeError('Failed compiling MetalFX helper: {}'.format(err_txt[:400] or 'swiftc failed'))
    os.chmod(bin_p, 0o755)
    refresh_tool_binaries(reprobe_hw=False)
    return bin_p


def build_upscalers_snapshot():
    shaders = _find_mpv_shaders()
    has_placebo = _ffmpeg_has_libplacebo()
    has_mpv = bool(mpv_path)
    mpv_avail = bool(has_placebo or has_mpv)
    if has_placebo and shaders:
        mpv_detail = 'FFmpeg libplacebo + {} shader(s)'.format(len(shaders))
    elif has_placebo:
        mpv_detail = 'FFmpeg libplacebo (ewa_lanczos)'
    elif has_mpv and shaders:
        mpv_detail = 'mpv + {} shader(s)'.format(len(shaders))
    elif has_mpv:
        mpv_detail = 'mpv detected (add .glsl shaders optionally)'
    else:
        mpv_detail = 'Install mpv or FFmpeg with libplacebo'

    swiftc_path = shutil.which('swiftc') if sys.platform == 'darwin' else None
    mfx_avail = bool(sys.platform == 'darwin' and (apple_metalfx_path or swiftc_path))
    if sys.platform != 'darwin':
        mfx_detail = 'macOS only (Apple MetalFX / VideoToolbox)'
    elif apple_metalfx_path:
        mfx_detail = 'Native MetalFX helper ready'
    elif swiftc_path:
        mfx_detail = 'Ready to build via swiftc on first run'
    else:
        mfx_detail = 'Requires Xcode CLT (xcode-select --install)'

    return {
        'realesrgan': {
            'id': 'realesrgan',
            'available': bool(realesrgan_path and realesrgan_model_dir),
            'path': realesrgan_path,
            'modelDir': realesrgan_model_dir,
            'modelName': realesrgan_model_name,
            'detail': (
                'Ready ({})'.format(realesrgan_model_name)
                if (realesrgan_path and realesrgan_model_dir)
                else ('Binary found — missing model files' if realesrgan_path else 'Not installed — configure in Tools Setup')
            ),
        },
        'realcugan': {
            'id': 'realcugan',
            'available': bool(realcugan_path and realcugan_model_dir),
            'path': realcugan_path,
            'modelDir': realcugan_model_dir,
            'modelName': realcugan_model_name,
            'detail': (
                'Ready ({})'.format(realcugan_model_name)
                if (realcugan_path and realcugan_model_dir)
                else ('Binary found — missing model files' if realcugan_path else 'Not installed — configure in Tools Setup')
            ),
        },
        'waifu2x': {
            'id': 'waifu2x',
            'available': bool(waifu2x_path and waifu2x_model_dir),
            'path': waifu2x_path,
            'modelDir': waifu2x_model_dir,
            'modelName': waifu2x_model_name,
            'detail': (
                'Ready ({})'.format(waifu2x_model_name)
                if (waifu2x_path and waifu2x_model_dir)
                else ('Binary found — missing model files' if waifu2x_path else 'Not installed — configure in Tools Setup')
            ),
        },
        'mpv_shaders': {
            'id': 'mpv_shaders',
            'available': mpv_avail,
            'path': mpv_path or _find_libplacebo_ffmpeg(),
            'modelDir': get_local_tools_paths()['shadersDir'] if shaders else None,
            'modelName': os.path.basename(shaders[0]) if shaders else ('libplacebo' if has_placebo else None),
            'detail': mpv_detail,
        },
        'apple_metalfx': {
            'id': 'apple_metalfx',
            'available': mfx_avail,
            'path': apple_metalfx_path or swiftc_path,
            'modelDir': None,
            'modelName': 'MetalFX / CoreImage' if mfx_avail else None,
            'detail': mfx_detail,
        },
    }


def refresh_tool_binaries(reprobe_hw=False):
    global ffmpeg_path, ffprobe_path, rife_path, rife_model_dir
    global realesrgan_path, realesrgan_model_dir, realesrgan_model_name, realesrgan_model_scale
    global realcugan_path, realcugan_model_dir, realcugan_model_name
    global waifu2x_path, waifu2x_model_dir, waifu2x_model_name
    global mpv_path, apple_metalfx_path
    prev_ffmpeg = ffmpeg_path
    ffmpeg_path = find_binary('ffmpeg')
    ffprobe_path = find_binary('ffprobe')
    rife_path = find_rife_binary()
    rife_model_dir = find_rife_model_dir(rife_path)
    realesrgan_path = _find_ncnn_tool_binary('realesrgan', 'realesrgan-ncnn-vulkan', 'GCUT_REALESRGAN_PATH')
    realesrgan_model_dir, realesrgan_model_name, realesrgan_model_scale = find_realesrgan_model(realesrgan_path)
    realcugan_path = _find_ncnn_tool_binary('realcugan', 'realcugan-ncnn-vulkan', 'GCUT_REALCUGAN_PATH')
    realcugan_model_dir, realcugan_model_name = _find_realcugan_model(realcugan_path)
    waifu2x_path = _find_ncnn_tool_binary('waifu2x', 'waifu2x-ncnn-vulkan', 'GCUT_WAIFU2X_PATH')
    waifu2x_model_dir, waifu2x_model_name = _find_waifu2x_model(waifu2x_path)
    mpv_path = _find_mpv_binary()
    apple_metalfx_path = _find_apple_metalfx_binary()
    if ffmpeg_path != prev_ffmpeg:
        _libplacebo_cache['checked'] = False
        _libplacebo_cache['bin'] = None
        _libplacebo_cache['ffmpegPath'] = None
    if reprobe_hw and ffmpeg_path and ffmpeg_path != prev_ffmpeg:
        probe_hardware_encoders()


def _detect_default_tool_entry(tool_id, host_hw):
    if tool_id in ('ffmpeg', 'ffprobe'):
        p = find_binary(tool_id)
        if not p:
            return None
        ainfo = inspect_binary_arch(p)
        aval = validate_arch_for_host(ainfo, host_hw)
        return {
            'tool': tool_id,
            'path': p,
            'source': 'local_tools' if os.path.abspath(p).startswith(get_local_tools_paths()['root'] + os.sep) else 'system',
            'arch': ainfo['arch'],
            'rosettaWarning': aval.get('rosettaWarning', False),
            'warning': aval.get('warning'),
            'version': 'Detected on host',
            'verified': bool(aval['compatible']),
            'registeredAt': None,
        }
    if tool_id in ('demucs', 'matchering'):
        names = ['demucs-mlx', 'demucs'] if tool_id == 'demucs' else ['matchering', 'mg']
        for nm in names:
            p = find_binary(nm)
            if p:
                ainfo = inspect_binary_arch(p)
                aval = validate_arch_for_host(ainfo, host_hw)
                return {
                    'tool': tool_id,
                    'path': p,
                    'source': 'local_tools' if os.path.abspath(p).startswith(get_local_tools_paths()['root'] + os.sep) else 'system',
                    'arch': ainfo['arch'],
                    'rosettaWarning': aval.get('rosettaWarning', False),
                    'warning': aval.get('warning'),
                    'version': 'Detected on host',
                    'verified': bool(aval['compatible']),
                    'registeredAt': None,
                }
    if tool_id in ('vst3_dir', 'au_dir'):
        std_dir = (
            os.path.join(get_home_dir(), 'Library', 'Audio', 'Plug-Ins', 'VST3')
            if tool_id == 'vst3_dir'
            else os.path.join(get_home_dir(), 'Library', 'Audio', 'Plug-Ins', 'Components')
        )
        if os.path.isdir(std_dir):
            ver = verify_tool_target(tool_id, std_dir, host_hw)
            if ver.get('verified'):
                return {
                    'tool': tool_id,
                    'path': std_dir,
                    'source': 'system',
                    'arch': ver.get('arch', 'unknown'),
                    'rosettaWarning': bool(ver.get('rosettaWarning')),
                    'warning': ver.get('warning'),
                    'version': ver.get('version'),
                    'bundleCount': ver.get('bundleCount', 0),
                    'verified': True,
                    'registeredAt': None,
                }
    if tool_id in ('realesrgan', 'realcugan', 'waifu2x'):
        snap = build_upscalers_snapshot().get(tool_id) or {}
        if snap.get('path'):
            ainfo = inspect_binary_arch(snap['path'])
            aval = validate_arch_for_host(ainfo, host_hw)
            return {
                'tool': tool_id,
                'path': snap['path'],
                'source': 'local_tools' if os.path.abspath(snap['path']).startswith(get_local_tools_paths()['root'] + os.sep) else 'system',
                'arch': ainfo['arch'],
                'rosettaWarning': aval.get('rosettaWarning', False),
                'warning': None if snap.get('available') else snap.get('detail'),
                'version': snap.get('detail') or 'Detected on host',
                'verified': bool(snap.get('available') and aval['compatible']),
                'registeredAt': None,
            }
        return None
    if tool_id == 'mpv_shaders':
        snap = build_upscalers_snapshot().get('mpv_shaders') or {}
        if snap.get('available'):
            return {
                'tool': tool_id,
                'path': snap.get('path'),
                'source': 'system',
                'arch': host_hw.get('arch', 'unknown'),
                'rosettaWarning': False,
                'warning': None,
                'version': snap.get('detail'),
                'verified': True,
                'registeredAt': None,
            }
        return None
    if tool_id == 'apple_metalfx':
        snap = build_upscalers_snapshot().get('apple_metalfx') or {}
        if snap.get('available'):
            return {
                'tool': tool_id,
                'path': snap.get('path'),
                'source': 'system',
                'arch': host_hw.get('arch', 'unknown'),
                'rosettaWarning': False,
                'warning': None,
                'version': snap.get('detail'),
                'verified': True,
                'registeredAt': None,
            }
        return None
    return None


def build_tool_registry_snapshot(run_live_verify=False):
    host_hw = detect_host_hardware()
    reg = load_tool_registry()
    reg_tools = reg.get('tools') or {}
    out_tools = {}
    for slot in TOOL_SLOTS:
        entry = reg_tools.get(slot)
        if isinstance(entry, dict) and entry.get('path'):
            e_copy = copy.deepcopy(entry)
            target_p = str(e_copy['path'])
            if not os.path.exists(target_p):
                e_copy['verified'] = False
                e_copy['error'] = 'Registered path no longer exists on disk'
            elif run_live_verify:
                try:
                    ver = verify_tool_target(slot, target_p, host_hw)
                    e_copy.update(ver)
                except _NeedsManualFallbackError as exc:
                    e_copy['verified'] = False
                    e_copy['error'] = str(exc)
            out_tools[slot] = e_copy
        else:
            detected = _detect_default_tool_entry(slot, host_hw)
            out_tools[slot] = detected or {
                'tool': slot,
                'path': None,
                'source': None,
                'arch': None,
                'rosettaWarning': False,
                'warning': None,
                'version': None,
                'verified': False,
                'registeredAt': None,
            }
    return {
        'hostHardware': host_hw,
        'localToolsDir': get_local_tools_paths()['root'],
        'tools': out_tools,
    }


def _extract_archive_to_dir(src_archive, extract_dir):
    os.makedirs(extract_dir, exist_ok=True)
    lower = src_archive.lower()
    if lower.endswith('.zip'):
        with zipfile.ZipFile(src_archive, 'r') as zf:
            root_real = os.path.realpath(extract_dir)
            for info in zf.infolist():
                # Reject symlinks inside ZIP archives to prevent link-escape attacks
                mode = (info.external_attr >> 16) & 0o170000
                if mode == 0o120000:
                    continue
                norm = info.filename.replace('\\', '/').lstrip('./')
                if not norm or norm.startswith('__MACOSX/') or os.path.basename(norm).startswith('._'):
                    continue
                parts = [p for p in norm.split('/') if p]
                if any(p in ('.', '..') or '\x00' in p for p in parts) or os.path.isabs(info.filename):
                    continue
                dest = os.path.realpath(os.path.join(root_real, *parts))
                if dest != root_real and not dest.startswith(root_real + os.sep):
                    raise ValueError('Unsafe path inside ZIP archive')
                if info.is_dir():
                    os.makedirs(dest, exist_ok=True)
                else:
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    with zf.open(info, 'r') as src_f, open(dest, 'wb') as dst_f:
                        shutil.copyfileobj(src_f, dst_f)
                    unix_mode = (info.external_attr >> 16) & 0o777
                    if unix_mode:
                        try:
                            os.chmod(dest, unix_mode)
                        except Exception:
                            pass
        return

    if lower.endswith(('.tar.gz', '.tgz', '.tar.xz', '.tar.bz2', '.tar')):
        root_real = os.path.realpath(extract_dir)
        with tarfile.open(src_archive, 'r:*') as tf:
            for member in tf.getmembers():
                # Reject symlinks and hardlinks inside TAR archives
                if member.issym() or member.islnk():
                    continue
                norm = (member.name or '').replace('\\', '/').lstrip('./')
                if not norm or norm.startswith('__MACOSX/') or os.path.basename(norm).startswith('._'):
                    continue
                parts = [p for p in norm.split('/') if p]
                if any(p in ('.', '..') or '\x00' in p for p in parts) or os.path.isabs(member.name):
                    continue
                dest = os.path.realpath(os.path.join(root_real, *parts))
                if dest != root_real and not dest.startswith(root_real + os.sep):
                    raise ValueError('Unsafe path inside TAR archive')
                if member.isdir():
                    os.makedirs(dest, exist_ok=True)
                elif member.isfile():
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    src_f = tf.extractfile(member)
                    if src_f:
                        with src_f, open(dest, 'wb') as dst_f:
                            shutil.copyfileobj(src_f, dst_f)
                        if member.mode:
                            try:
                                os.chmod(dest, member.mode & 0o777)
                            except Exception:
                                pass
        return

    if lower.endswith('.7z'):
        for cmd_name in ('7zz', '7z', '7za', 'unar'):
            exe = shutil.which(cmd_name)
            if not exe:
                continue
            args = [exe, '-o' + extract_dir, src_archive] if cmd_name == 'unar' else [exe, 'x', '-y', '-o' + extract_dir, src_archive]
            res = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120, check=False)
            if res.returncode == 0:
                return
        raise _NeedsManualFallbackError('No .7z extractor (7z/7zz/unar) is installed for automated extraction.')

    if lower.endswith('.dmg'):
        if sys.platform != 'darwin' or not shutil.which('hdiutil'):
            raise _NeedsManualFallbackError('DMG mounting requires macOS hdiutil.')
        mount_point = None
        try:
            att = subprocess.run(
                ['hdiutil', 'attach', '-nobrowse', '-readonly', '-plist', src_archive],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=60,
                check=False,
            )
            if att.returncode != 0:
                raise _NeedsManualFallbackError('Failed to mount DMG via hdiutil.')
            plist = plistlib.loads(att.stdout)
            for ent in plist.get('system-entities') or []:
                mp = ent.get('mount-point')
                if isinstance(mp, str) and mp and os.path.isdir(mp):
                    mount_point = mp
                    break
            if not mount_point:
                raise _NeedsManualFallbackError('Could not locate mounted DMG volume path.')
            for item in os.scandir(mount_point):
                if item.name.startswith('.') or item.name == 'Applications':
                    continue
                dest = os.path.join(extract_dir, item.name)
                if item.is_dir(follow_symlinks=False):
                    subprocess.run(['ditto', item.path, dest], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120, check=False)
                elif item.is_file(follow_symlinks=False):
                    shutil.copy2(item.path, dest)
        finally:
            if mount_point:
                subprocess.run(['hdiutil', 'detach', mount_point, '-force'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30, check=False)
        return

    raise ValueError('Unsupported archive format: {}'.format(os.path.basename(src_archive)))


def _scan_tree_for_tools(root_dir):
    found_files = []
    found_bundles = []
    root_real = os.path.realpath(root_dir)

    def walk(cur, depth):
        if depth > 5 or not os.path.isdir(cur):
            return
        try:
            entries = sorted(os.scandir(cur), key=lambda e: e.name.lower())
        except Exception:
            return
        for entry in entries:
            if entry.name.startswith('.') or entry.name == '__MACOSX':
                continue
            try:
                if entry.is_symlink():
                    continue
                ent_real = os.path.realpath(entry.path)
                if ent_real != root_real and not ent_real.startswith(root_real + os.sep):
                    continue
            except Exception:
                continue
            low = entry.name.lower()
            if entry.is_dir(follow_symlinks=False):
                if low.endswith(('.app', '.vst3', '.component')):
                    found_bundles.append(entry.path)
                elif not low.endswith('.framework'):
                    walk(entry.path, depth + 1)
            elif entry.is_file(follow_symlinks=False):
                found_files.append(entry.path)

    walk(root_dir, 0)
    return found_files, found_bundles


def _pick_tool_artifact(tool_id, files, bundles):
    def match_name(path, target_names):
        base = os.path.basename(path).lower()
        stem = base[:-4] if base.endswith('.exe') else base
        return stem in target_names or base in target_names

    if tool_id == 'ffmpeg':
        cand = next((f for f in files if match_name(f, {'ffmpeg'})), None)
        if not cand and len(files) == 1:
            cand = files[0]
        return cand
    if tool_id == 'ffprobe':
        cand = next((f for f in files if match_name(f, {'ffprobe'})), None)
        if not cand and len(files) == 1:
            cand = files[0]
        return cand
    if tool_id == 'demucs':
        cand = next((f for f in files if match_name(f, {'demucs-mlx', 'demucs', 'demucs.py'})), None)
        if not cand:
            cand = next((b for b in bundles if b.lower().endswith('.app') and ('uvr' in b.lower() or 'vocal' in b.lower() or 'demucs' in b.lower())), None)
        if not cand:
            cand = next((b for b in bundles if b.lower().endswith('.app')), None)
        if not cand:
            exes = [f for f in files if _is_executable_candidate(f)]
            cand = exes[0] if len(exes) == 1 else (files[0] if len(files) == 1 else None)
        return cand
    if tool_id == 'matchering':
        cand = next((f for f in files if match_name(f, {'matchering', 'mg', 'matchering.py'})), None)
        if not cand:
            exes = [f for f in files if _is_executable_candidate(f)]
            cand = exes[0] if len(exes) == 1 else (files[0] if len(files) == 1 else None)
        return cand
    if tool_id == 'vst3_dir':
        return [b for b in bundles if b.lower().endswith('.vst3')]
    if tool_id == 'au_dir':
        return [b for b in bundles if b.lower().endswith('.component')]
    if tool_id == 'realesrgan':
        return next((f for f in files if match_name(f, {'realesrgan-ncnn-vulkan', 'realesrgan-ncnn-vulkan.py'})), None) or (files[0] if len(files) == 1 else None)
    if tool_id == 'realcugan':
        return next((f for f in files if match_name(f, {'realcugan-ncnn-vulkan', 'realcugan-ncnn-vulkan.py'})), None) or (files[0] if len(files) == 1 else None)
    if tool_id == 'waifu2x':
        return next((f for f in files if match_name(f, {'waifu2x-ncnn-vulkan', 'waifu2x-ncnn-vulkan.py'})), None) or (files[0] if len(files) == 1 else None)
    if tool_id == 'mpv_shaders':
        mpv_hit = next((f for f in files if match_name(f, {'mpv'})), None)
        if mpv_hit:
            return mpv_hit
        glsl_hit = next((f for f in files if f.lower().endswith('.glsl')), None)
        if glsl_hit:
            return glsl_hit
        return files[0] if len(files) == 1 else None
    if tool_id == 'apple_metalfx':
        return next((f for f in files if match_name(f, {'gcut-metalfx-upscale'})), None) or (files[0] if len(files) == 1 else None)
    return None


def _install_tool_artifact(tool_id, artifact_path, orig_filename=''):
    paths = get_local_tools_paths()
    os.makedirs(paths['binDir'], exist_ok=True)
    os.makedirs(paths['appsDir'], exist_ok=True)
    os.makedirs(paths['pluginsDir'], exist_ok=True)
    os.makedirs(paths['shadersDir'], exist_ok=True)

    if os.path.isdir(artifact_path):
        leaf = os.path.basename(artifact_path.rstrip('/\\'))
        if tool_id in ('vst3_dir', 'au_dir'):
            dest_root = os.path.join(paths['pluginsDir'], 'vst3' if tool_id == 'vst3_dir' else 'au')
            os.makedirs(dest_root, exist_ok=True)
            dest = os.path.join(dest_root, leaf)
        elif tool_id == 'mpv_shaders':
            dest = os.path.join(paths['shadersDir'], leaf)
        else:
            dest = os.path.join(paths['appsDir'], leaf)
        if os.path.abspath(artifact_path) != os.path.abspath(dest):
            if os.path.exists(dest):
                shutil.rmtree(dest, ignore_errors=True)
            copy_dir_recursive(artifact_path, dest)
        _prepare_mac_executable(dest)
        return dest

    leaf_name = os.path.basename(artifact_path)
    low = leaf_name.lower()
    if tool_id in ('realesrgan', 'realcugan', 'waifu2x'):
        tool_dir = os.path.join(paths['binDir'], tool_id)
        os.makedirs(tool_dir, exist_ok=True)
        dest = os.path.join(tool_dir, leaf_name)
        if os.path.abspath(artifact_path) != os.path.abspath(dest):
            shutil.copy2(artifact_path, dest)
        src_parent = os.path.dirname(os.path.abspath(artifact_path))
        if os.path.isdir(src_parent) and os.path.abspath(src_parent) != os.path.abspath(tool_dir):
            try:
                for entry in os.scandir(src_parent):
                    if entry.is_dir(follow_symlinks=False) and entry.name.lower().startswith('model'):
                        m_dst = os.path.join(tool_dir, entry.name)
                        if os.path.exists(m_dst):
                            shutil.rmtree(m_dst, ignore_errors=True)
                        copy_dir_recursive(entry.path, m_dst)
            except Exception:
                pass
        _prepare_mac_executable(dest)
        return dest

    if tool_id == 'mpv_shaders' and low.endswith('.glsl'):
        dest = os.path.join(paths['shadersDir'], sanitize_filename_component(leaf_name).strip() or 'shader.glsl')
        if os.path.abspath(artifact_path) != os.path.abspath(dest):
            shutil.copy2(artifact_path, dest)
        return dest

    if tool_id in ('ffmpeg', 'ffprobe'):
        ext = '.exe' if (low.endswith('.exe') or (sys.platform == 'win32' and '.exe' in (orig_filename or '').lower())) else ''
        target_name = tool_id + ext
    else:
        safe_leaf = sanitize_filename_component(leaf_name).strip() or tool_id
        target_name = safe_leaf
        if safe_leaf.startswith('gcut_tool_'):
            clean_orig = sanitize_filename_component(os.path.basename(orig_filename or tool_id)).strip()
            target_name = clean_orig or tool_id

    dest = os.path.join(paths['binDir'], target_name)
    if os.path.abspath(artifact_path) != os.path.abspath(dest):
        shutil.copy2(artifact_path, dest)
    _prepare_mac_executable(dest)
    return dest


def _register_and_verify_single_tool(tool_id, artifact_path, orig_filename='', source_kind='local_tools', direct_dir=False):
    host_hw = detect_host_hardware()
    if direct_dir:
        dest_path = os.path.abspath(artifact_path)
        _prepare_mac_executable(dest_path)
        cleanup_on_fail = False
    else:
        dest_path = _install_tool_artifact(tool_id, artifact_path, orig_filename=orig_filename)
        cleanup_on_fail = True

    try:
        ver = verify_tool_target(tool_id, dest_path, host_hw)
    except _NeedsManualFallbackError:
        if cleanup_on_fail and os.path.exists(dest_path) and os.path.isdir(dest_path) is False:
            try:
                os.unlink(dest_path)
            except Exception:
                pass
        raise

    if not ver.get('verified'):
        if cleanup_on_fail:
            try:
                if os.path.isdir(dest_path):
                    shutil.rmtree(dest_path, ignore_errors=True)
                elif os.path.isfile(dest_path):
                    os.unlink(dest_path)
            except Exception:
                pass
        return None, ver

    reg = load_tool_registry()
    reg_tools = reg.setdefault('tools', {})
    record = {
        'tool': tool_id,
        'path': dest_path,
        'source': source_kind,
        'arch': ver.get('arch', 'unknown'),
        'rosettaWarning': bool(ver.get('rosettaWarning')),
        'warning': ver.get('warning'),
        'version': ver.get('version'),
        'isAppBundle': bool(ver.get('isAppBundle')),
        'bundleCount': ver.get('bundleCount'),
        'verified': True,
        'registeredAt': iso_now(),
    }
    reg_tools[tool_id] = record
    save_tool_registry_atomic(reg)
    return record, ver


def process_tool_registration_source(tool_id, source_path, orig_filename=''):
    if tool_id not in TOOL_SLOTS:
        raise ValueError('Unknown tool slot: {}'.format(tool_id))

    host_hw = detect_host_hardware()
    clean_name = orig_filename or os.path.basename(source_path)
    low = clean_name.lower()
    is_archive = any(low.endswith(ext) for ext in ('.zip', '.tar.gz', '.tgz', '.tar.xz', '.tar.bz2', '.tar', '.7z', '.dmg'))
    tmp_extract = None

    try:
        if os.path.isdir(source_path):
            if tool_id in ('vst3_dir', 'au_dir'):
                wanted_ext = '.vst3' if tool_id == 'vst3_dir' else '.component'
                if source_path.lower().endswith(wanted_ext):
                    rec, ver = _register_and_verify_single_tool(tool_id, source_path, orig_filename=clean_name)
                    if not rec:
                        return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}
                    target_dir = os.path.dirname(rec['path'])
                    ver_dir = verify_tool_target(tool_id, target_dir, host_hw)
                    rec['path'] = target_dir
                    rec['bundleCount'] = ver_dir.get('bundleCount', 1)
                    rec['version'] = ver_dir.get('version') or rec.get('version')
                    reg = load_tool_registry()
                    reg.setdefault('tools', {})[tool_id] = rec
                    save_tool_registry_atomic(reg)
                else:
                    rec, ver = _register_and_verify_single_tool(tool_id, source_path, orig_filename=clean_name, source_kind='linked_dir', direct_dir=True)
                    if not rec:
                        return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}
                refresh_tool_binaries(reprobe_hw=False)
                return {'ok': True, 'entry': rec, 'hostHardware': host_hw, 'registry': build_tool_registry_snapshot()}

            if source_path.lower().endswith('.app'):
                rec, ver = _register_and_verify_single_tool(tool_id, source_path, orig_filename=clean_name)
                if not rec:
                    return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}
                refresh_tool_binaries(reprobe_hw=False)
                return {'ok': True, 'entry': rec, 'hostHardware': host_hw, 'registry': build_tool_registry_snapshot()}

            files, bundles = _scan_tree_for_tools(source_path)
            artifact = _pick_tool_artifact(tool_id, files, bundles)
            if not artifact:
                return {'ok': False, 'status': 400, 'error': 'No matching {} executable found inside folder.'.format(tool_id)}
            rec, ver = _register_and_verify_single_tool(tool_id, artifact, orig_filename=os.path.basename(artifact))
            if not rec:
                return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}
            refresh_tool_binaries(reprobe_hw=(tool_id == 'ffmpeg'))
            return {'ok': True, 'entry': rec, 'hostHardware': host_hw, 'registry': build_tool_registry_snapshot()}

        companion_tool = None
        if is_archive:
            tmp_extract = tempfile.mkdtemp(prefix='gcut_tool_ext_')
            _extract_archive_to_dir(source_path, tmp_extract)
            files, bundles = _scan_tree_for_tools(tmp_extract)
            artifact = _pick_tool_artifact(tool_id, files, bundles)
            if tool_id in ('vst3_dir', 'au_dir'):
                if not artifact:
                    return {'ok': False, 'status': 400, 'error': 'No plugin bundles found in archive.'}
                last_rec = None
                for bpath in artifact:
                    rec, ver = _register_and_verify_single_tool(tool_id, bpath, orig_filename=os.path.basename(bpath))
                    if not rec and ver.get('archMismatch'):
                        return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': True, 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}
                    if rec:
                        last_rec = rec
                if not last_rec:
                    return {'ok': False, 'status': 400, 'error': 'Failed to register plugin bundle(s) from archive.'}
                plugin_root = os.path.dirname(last_rec['path'])
                ver_dir = verify_tool_target(tool_id, plugin_root, host_hw)
                last_rec['path'] = plugin_root
                last_rec['bundleCount'] = ver_dir.get('bundleCount', 1)
                last_rec['version'] = ver_dir.get('version')
                reg = load_tool_registry()
                reg.setdefault('tools', {})[tool_id] = last_rec
                save_tool_registry_atomic(reg)
                return {'ok': True, 'entry': last_rec, 'hostHardware': host_hw, 'registry': build_tool_registry_snapshot()}

            if not artifact:
                return {'ok': False, 'status': 400, 'error': 'Could not locate {} binary inside archive {}'.format(tool_id, clean_name)}
            rec, ver = _register_and_verify_single_tool(tool_id, artifact, orig_filename=os.path.basename(artifact))
            if not rec:
                return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}

            if tool_id in ('ffmpeg', 'ffprobe'):
                other_id = 'ffprobe' if tool_id == 'ffmpeg' else 'ffmpeg'
                other_art = _pick_tool_artifact(other_id, files, bundles)
                if other_art:
                    other_rec, _ = _register_and_verify_single_tool(other_id, other_art, orig_filename=os.path.basename(other_art))
                    if other_rec:
                        companion_tool = other_id
        else:
            if tool_id in ('vst3_dir', 'au_dir'):
                return {'ok': False, 'status': 400, 'error': 'Select a .vst3 / .component bundle, plugin folder, or archive for {}.'.format(tool_id)}
            rec, ver = _register_and_verify_single_tool(tool_id, source_path, orig_filename=clean_name)
            if not rec:
                return {'ok': False, 'status': 400, 'error': ver.get('error'), 'archMismatch': bool(ver.get('archMismatch')), 'detectedArch': ver.get('arch'), 'hostHardware': host_hw}

        refresh_tool_binaries(reprobe_hw=(tool_id == 'ffmpeg' or companion_tool == 'ffmpeg'))
        return {
            'ok': True,
            'entry': rec,
            'companionRegistered': companion_tool,
            'hostHardware': host_hw,
            'registry': build_tool_registry_snapshot(),
        }
    except _NeedsManualFallbackError as exc:
        return {
            'ok': False,
            'status': 422,
            'needsManualFallback': True,
            'filename': clean_name,
            'tool': tool_id,
            'error': str(exc),
            'hostHardware': host_hw,
        }
    finally:
        if tmp_extract and os.path.isdir(tmp_extract):
            shutil.rmtree(tmp_extract, ignore_errors=True)


def _is_valid_rife_model_dir(d):
    if not d or not os.path.isdir(d):
        return False
    has_param = False
    has_bin = False
    try:
        for entry in os.scandir(d):
            if not entry.is_file():
                continue
            low = entry.name.lower()
            if low.endswith('.param'):
                has_param = True
            elif low.endswith('.bin'):
                has_bin = True
            if has_param and has_bin:
                return True
    except Exception:
        return False
    return False


def _format_rife_missing_error(for_morph=False):
    if not rife_path and not rife_model_dir:
        base = 'RIFE AI engine selected, but rife-ncnn-vulkan and model files were not found.'
    elif not rife_path:
        base = 'RIFE AI engine selected, but the rife-ncnn-vulkan binary was not found.'
    else:
        base = 'RIFE AI engine selected, but valid RIFE model files (.param/.bin) were not found near {}.'.format(rife_path)
    return (base + ' Switch AI Morph engine to Auto or FFmpeg.') if for_morph else base


def _is_stashed_local_tool_relpath(rel_path):
    norm = str(rel_path or '').replace('\\', '/').lstrip('./')
    if not norm or norm.startswith('/') or '..' in norm.split('/') or ':' in norm:
        return False
    low = norm.lower()
    return (
        low.startswith('bin/')
        or low.startswith('models/')
        or low.startswith('rife')
        or low.startswith('realesrgan')
        or low.startswith('realcugan')
        or low.startswith('waifu2x')
    )


def _restore_stashed_local_tools_if_missing(repo_dir=None):
    target_dir = os.path.abspath(repo_dir or APP_DIR)
    if not os.path.isdir(os.path.join(target_dir, '.git')):
        return 0
    git_bin = shutil.which('git')
    if not git_bin:
        return 0
    restored = 0
    target_real = os.path.realpath(target_dir)
    target_prefix = target_real + os.sep
    try:
        res_list = subprocess.run(
            [git_bin, '-C', target_dir, 'stash', 'list', '--format=%gd%x09%s'],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=10,
            check=False,
        )
        if res_list.returncode != 0:
            return 0
        lines = (res_list.stdout.decode('utf-8', errors='replace') or '').splitlines()
        candidates = []
        for line in lines:
            if '\t' not in line:
                continue
            ref, subj = line.split('\t', 1)
            ref = ref.strip()
            subj = subj.strip()
            if ref and 'gcut-auto-backup-' in subj:
                candidates.append(ref)
            if len(candidates) >= 10:
                break
        for stash_ref in candidates:
            u_ref = '{}^3'.format(stash_ref)
            chk = subprocess.run(
                [git_bin, '-C', target_dir, 'rev-parse', '--verify', '--quiet', u_ref],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=10,
                check=False,
            )
            if chk.returncode != 0:
                continue
            ls_res = subprocess.run(
                [git_bin, '-C', target_dir, 'ls-tree', '-r', '-z', u_ref],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=15,
                check=False,
            )
            if ls_res.returncode != 0:
                continue
            raw_entries = ls_res.stdout.split(b'\x00')
            for raw in raw_entries:
                if not raw or b'\t' not in raw:
                    continue
                meta_bytes, rel_bytes = raw.split(b'\t', 1)
                meta_parts = meta_bytes.decode('utf-8', errors='replace').split()
                if len(meta_parts) < 3 or meta_parts[1] != 'blob':
                    continue
                mode_str, _, sha_str = meta_parts[0], meta_parts[1], meta_parts[2]
                rel_path = rel_bytes.decode('utf-8', errors='replace')
                if not _is_stashed_local_tool_relpath(rel_path):
                    continue
                rel_parts = [p for p in rel_path.replace('\\', '/').split('/') if p and p != '.']
                if not rel_parts or any(p == '..' for p in rel_parts):
                    continue
                dest_path = os.path.join(target_dir, *rel_parts)
                dest_parent_real = os.path.realpath(os.path.dirname(dest_path))
                if dest_parent_real != target_real and not dest_parent_real.startswith(target_prefix):
                    continue
                if os.path.exists(dest_path):
                    continue
                os.makedirs(os.path.dirname(dest_path), exist_ok=True)
                dest_real = os.path.realpath(dest_path)
                if not dest_real.startswith(target_prefix):
                    continue
                blob_res = subprocess.run(
                    [git_bin, '-C', target_dir, 'cat-file', 'blob', sha_str],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=60,
                    check=False,
                )
                if blob_res.returncode != 0:
                    continue
                tmp_file = '{}.tmp.{}.{}'.format(dest_path, os.getpid(), secrets.token_hex(4))
                try:
                    with open(tmp_file, 'wb') as f:
                        f.write(blob_res.stdout)
                    if mode_str == '100755':
                        try:
                            os.chmod(tmp_file, 0o755)
                        except Exception:
                            pass
                    os.replace(tmp_file, dest_path)
                    restored += 1
                finally:
                    if os.path.exists(tmp_file):
                        try:
                            os.unlink(tmp_file)
                        except Exception:
                            pass
    except Exception:
        pass
    if restored > 0:
        print('Restored {} stashed local tool file(s) from git stash backup.'.format(restored), flush=True)
        if repo_dir is None:
            refresh_tool_binaries(reprobe_hw=False)
    return restored


def find_rife_binary():
    env_path = str(os.environ.get('GCUT_RIFE_PATH') or '').strip()
    if env_path and os.path.isfile(env_path):
        return env_path
    exe_names = ('rife-ncnn-vulkan.exe', 'rife-ncnn-vulkan') if sys.platform == 'win32' else ('rife-ncnn-vulkan',)
    app_bases = [os.path.join(APP_DIR, 'bin'), APP_DIR]
    for base in app_bases:
        for ename in exe_names:
            candidate = os.path.join(base, ename)
            if os.path.isfile(candidate):
                return candidate
        if os.path.isdir(base):
            try:
                for entry in sorted(os.scandir(base), key=lambda e: e.name):
                    if entry.is_dir() and entry.name.lower().startswith('rife'):
                        for ename in exe_names:
                            nested = os.path.join(entry.path, ename)
                            if os.path.isfile(nested):
                                return nested
            except Exception:
                pass
    return find_binary('rife-ncnn-vulkan')


def find_rife_model_dir(rife_bin=None):
    preferred = (
        'rife-v4.6', 'rife-v4.26', 'rife-v4.25', 'rife-v4.22',
        'rife-v4.15', 'rife-v4', 'rife-anime', 'rife-HD', 'rife-UHD',
    )
    env_dir = str(os.environ.get('GCUT_RIFE_MODEL_DIR') or '').strip()
    if env_dir and os.path.isdir(env_dir):
        if _is_valid_rife_model_dir(env_dir):
            return env_dir
        try:
            for name in preferred:
                cand = os.path.join(env_dir, name)
                if _is_valid_rife_model_dir(cand):
                    return cand
        except Exception:
            pass
    local_root = get_local_tools_paths()['root']
    search_roots = [
        os.path.join(APP_DIR, 'bin'),
        APP_DIR,
        os.path.join(local_root, 'bin'),
        local_root,
        '/opt/homebrew/share/rife-ncnn-vulkan',
        '/opt/homebrew/opt/rife-ncnn-vulkan/share',
        '/usr/local/share/rife-ncnn-vulkan',
        os.path.join(get_home_dir(), '.local', 'share', 'rife-ncnn-vulkan'),
        os.path.join(get_home_dir(), 'Applications', 'rife-ncnn-vulkan'),
    ]
    if rife_bin:
        abs_dir = os.path.dirname(os.path.abspath(rife_bin))
        real_dir = os.path.dirname(os.path.realpath(rife_bin))
        bin_roots = [
            real_dir,
            os.path.dirname(real_dir),
            os.path.join(os.path.dirname(real_dir), 'share', 'rife-ncnn-vulkan'),
            abs_dir,
            os.path.dirname(abs_dir),
        ]
        for br in reversed(bin_roots):
            if br and br not in search_roots:
                search_roots.insert(0, br)
    seen_roots = set()
    for root in search_roots:
        if not root:
            continue
        root_key = os.path.realpath(root)
        if root_key in seen_roots or not os.path.isdir(root):
            continue
        seen_roots.add(root_key)
        for name in preferred:
            cand = os.path.join(root, name)
            if _is_valid_rife_model_dir(cand):
                return cand
        try:
            for entry in sorted(os.scandir(root), key=lambda e: e.name):
                if not entry.is_dir() or not entry.name.lower().startswith('rife'):
                    continue
                if _is_valid_rife_model_dir(entry.path):
                    return entry.path
                # Container folder (e.g. rife-ncnn-vulkan-20221029-macos/): check 1 level deeper
                for name in preferred:
                    nested = os.path.join(entry.path, name)
                    if _is_valid_rife_model_dir(nested):
                        return nested
                try:
                    for sub in sorted(os.scandir(entry.path), key=lambda e: e.name):
                        if sub.is_dir() and sub.name.lower().startswith('rife') and _is_valid_rife_model_dir(sub.path):
                            return sub.path
                except Exception:
                    pass
        except Exception:
            pass
        if _is_valid_rife_model_dir(root):
            return root
    return None


def find_realesrgan_binary():
    env_path = str(os.environ.get('GCUT_REALESRGAN_PATH') or '').strip()
    if env_path and os.path.isfile(env_path):
        return env_path
    app_candidates = [
        os.path.join(APP_DIR, 'bin', 'realesrgan-ncnn-vulkan'),
        os.path.join(APP_DIR, 'realesrgan-ncnn-vulkan'),
    ]
    for candidate in app_candidates:
        if os.path.isfile(candidate):
            return candidate
    return find_binary('realesrgan-ncnn-vulkan')


def find_realesrgan_model(bin_path=None):
    preferred = (
        ('realesr-animevideov3-x2.param', 'realesr-animevideov3', 2),
        ('realesrgan-x4plus-anime.param', 'realesrgan-x4plus-anime', 4),
        ('realesrgan-x4plus.param', 'realesrgan-x4plus', 4),
    )
    search_dirs = []
    env_dir = str(os.environ.get('GCUT_REALESRGAN_MODEL_DIR') or '').strip()
    if env_dir:
        search_dirs.append(env_dir)
    if bin_path:
        real_bdir = os.path.dirname(os.path.realpath(bin_path))
        bdir = os.path.dirname(os.path.abspath(bin_path))
        search_dirs.extend([
            os.path.join(real_bdir, 'models'),
            real_bdir,
            os.path.join(bdir, 'models'),
            bdir,
        ])
    search_dirs.extend([
        '/opt/homebrew/share/realesrgan-ncnn-vulkan/models',
        '/usr/local/share/realesrgan-ncnn-vulkan/models',
        os.path.join(get_home_dir(), 'Applications', 'realesrgan-ncnn-vulkan', 'models'),
    ])
    for d in search_dirs:
        if not d or not os.path.isdir(d):
            continue
        for param_name, model_name, scale in preferred:
            if os.path.isfile(os.path.join(d, param_name)):
                return d, model_name, scale
    return None, None, 2


refresh_tool_binaries(reprobe_hw=False)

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


_filter_complex_file_flag_cache = {'path': None, 'flag': None}


def get_ffmpeg_filter_complex_file_flag():
    with hw_lock:
        bin_path = ffmpeg_path
        if bin_path and _filter_complex_file_flag_cache['path'] == bin_path and _filter_complex_file_flag_cache['flag']:
            return _filter_complex_file_flag_cache['flag']

    if not bin_path:
        return '-/filter_complex'

    detected_flag = '-/filter_complex'
    tmp_fd, tmp_script = tempfile.mkstemp(prefix='gcut_fc_probe_', suffix='.txt')
    try:
        with os.fdopen(tmp_fd, 'w', encoding='utf-8', newline='\n') as f:
            f.write('[0:v]null[vout]')
        for candidate_flag in ('-/filter_complex', '-filter_complex_script'):
            args = [
                bin_path,
                '-hide_banner',
                '-loglevel', 'error',
                '-f', 'lavfi',
                '-i', 'color=c=black:s=16x16:r=24:d=0.05',
                candidate_flag, tmp_script,
                '-map', '[vout]',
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
                if res.returncode == 0:
                    detected_flag = candidate_flag
                    break
            except Exception:
                pass
    finally:
        try:
            if os.path.exists(tmp_script):
                os.unlink(tmp_script)
        except Exception:
            pass

    with hw_lock:
        if ffmpeg_path == bin_path:
            _filter_complex_file_flag_cache['path'] = bin_path
            _filter_complex_file_flag_cache['flag'] = detected_flag
    return detected_flag


_fps_mode_passthrough_cache = {'path': None, 'args': None}


def get_ffmpeg_fps_mode_passthrough_args():
    with hw_lock:
        bin_path = ffmpeg_path
        if bin_path and _fps_mode_passthrough_cache['path'] == bin_path and _fps_mode_passthrough_cache['args'] is not None:
            return list(_fps_mode_passthrough_cache['args'])

    if not bin_path:
        return []

    detected_args = []
    for candidate_args in (['-fps_mode', 'passthrough'], ['-vsync', '0']):
        args = [
            bin_path,
            '-hide_banner',
            '-loglevel', 'error',
            '-f', 'lavfi',
            '-i', 'color=c=black:s=16x16:r=24:d=0.05',
        ] + candidate_args + [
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
            if res.returncode == 0:
                detected_args = list(candidate_args)
                break
        except Exception:
            pass

    with hw_lock:
        if ffmpeg_path == bin_path:
            _fps_mode_passthrough_cache['path'] = bin_path
            _fps_mode_passthrough_cache['args'] = list(detected_args)
    return list(detected_args)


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
        'exportChunksDir': os.path.join(root, 'cache', 'export_chunks'),
        'textAssetsDir': os.path.join(root, 'cache', 'text_assets'),
        'exportsDir': os.path.join(root, 'exports'),
    }


def ensure_project_dirs(paths_obj):
    os.makedirs(paths_obj['root'], exist_ok=True)
    os.makedirs(paths_obj['sourcesDir'], exist_ok=True)
    os.makedirs(paths_obj['cacheDir'], exist_ok=True)
    os.makedirs(paths_obj['exportChunksDir'], exist_ok=True)
    if paths_obj.get('textAssetsDir'):
        os.makedirs(paths_obj['textAssetsDir'], exist_ok=True)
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


RESERVED_PROJECT_TAGS = {'all', 'no tag'}
MAX_PROJECT_TAG_LEN = 32
MAX_TAGS_PER_PROJECT = 20
MAX_CATALOG_TAGS = 100


def normalize_single_project_tag(raw_tag):
    if not isinstance(raw_tag, str):
        return ''
    cleaned = re.sub(r'\s+', ' ', raw_tag).strip()
    if len(cleaned) > MAX_PROJECT_TAG_LEN:
        cleaned = cleaned[:MAX_PROJECT_TAG_LEN].strip()
    if not cleaned or cleaned.lower() in RESERVED_PROJECT_TAGS:
        return ''
    return cleaned


def normalize_project_tags(raw_tags, max_count=MAX_TAGS_PER_PROJECT):
    if not isinstance(raw_tags, list):
        return []
    out = []
    seen = set()
    for item in raw_tags:
        tag = normalize_single_project_tag(item)
        if not tag:
            continue
        key = tag.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(tag)
        if len(out) >= max_count:
            break
    return out


def _read_project_tags_catalog_unlocked():
    if not os.path.isfile(PROJECT_TAGS_FILE):
        return []
    try:
        with open(PROJECT_TAGS_FILE, 'r', encoding='utf-8') as f:
            data = json.load(f)
        raw = data.get('tags') if isinstance(data, dict) else (data if isinstance(data, list) else [])
        tags = normalize_project_tags(raw, max_count=MAX_CATALOG_TAGS)
        tags.sort(key=lambda t: t.lower())
        return tags
    except Exception:
        return []


def load_project_tags_catalog():
    with tags_catalog_lock:
        return _read_project_tags_catalog_unlocked()


def _save_project_tags_catalog_unlocked(tags):
    os.makedirs(MONTAGE_ROOT, exist_ok=True)
    cleaned = normalize_project_tags(tags, max_count=MAX_CATALOG_TAGS)
    cleaned.sort(key=lambda t: t.lower())
    tmp_file = '{}.tmp.{}.{}'.format(PROJECT_TAGS_FILE, os.getpid(), threading.get_ident())
    with open(tmp_file, 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'tags': cleaned}, f, indent=2, ensure_ascii=False)
    os.replace(tmp_file, PROJECT_TAGS_FILE)
    return cleaned


def save_project_tags_catalog_atomic(tags):
    with tags_catalog_lock:
        return _save_project_tags_catalog_unlocked(tags)


def register_project_tags(tags):
    incoming = normalize_project_tags(tags, max_count=MAX_CATALOG_TAGS)
    if not incoming:
        return load_project_tags_catalog()
    with tags_catalog_lock:
        existing = _read_project_tags_catalog_unlocked()
        seen = {t.lower() for t in existing}
        changed = False
        for tag in incoming:
            if tag.lower() not in seen and len(existing) < MAX_CATALOG_TAGS:
                existing.append(tag)
                seen.add(tag.lower())
                changed = True
        if changed:
            return _save_project_tags_catalog_unlocked(existing)
        return existing


def get_all_available_tags(proj_list=None):
    combined = list(load_project_tags_catalog())
    seen = {t.lower() for t in combined}
    if isinstance(proj_list, list):
        for p in proj_list:
            if not isinstance(p, dict):
                continue
            for tag in normalize_project_tags(p.get('tags')):
                if tag.lower() not in seen:
                    combined.append(tag)
                    seen.add(tag.lower())
    combined.sort(key=lambda t: t.lower())
    return combined


def normalize_forced_48_engine(val):
    if not isinstance(val, str):
        return None
    clean = val.strip().lower()
    return clean if clean in ALLOWED_FORCED_48_MODES else None


def normalize_morph_engine(val):
    clean = str(val or 'auto').strip().lower()
    return clean if clean in ALLOWED_MORPH_ENGINES else 'auto'


def normalize_morph_upscale_mode(val):
    clean = str(val or 'none').strip().lower()
    return clean if clean in ALLOWED_MORPH_UPSCALE_MODES else 'none'


def _copy_ai_morph_meta_fields(src_dict, dst_dict):
    dst_dict['morphEngine'] = normalize_morph_engine(src_dict.get('morphEngine'))
    dst_dict['upscaleMode'] = normalize_morph_upscale_mode(src_dict.get('upscaleMode'))
    for key in ('bridgeHash', 'bridgeEngineUsed', 'bridgeUpscalerUsed', 'bridgeClientKey'):
        val = src_dict.get(key)
        if isinstance(val, str) and val.strip():
            dst_dict[key] = val.strip()
    meta = src_dict.get('bridgeMeta')
    if isinstance(meta, dict):
        dst_dict['bridgeMeta'] = copy.deepcopy(meta)
    return dst_dict


def check_project_48_export_readiness(project, paths_obj):
    if normalize_target_fps(project.get('targetFps')) != 48:
        return {
            'ready': True,
            'convertingCount': 0,
            'unconvertedCount': 0,
            'keep24Count': 0,
            'code': None,
            'error': None,
        }
    proj_engine = normalize_interpolation_engine(project.get('interpolationEngine'))
    proj_id = paths_obj.get('id')
    active_keys = set()
    with interp_jobs_lock:
        for j in interp_jobs.values():
            if not isinstance(j, dict):
                continue
            if j.get('projectId') != proj_id:
                continue
            if j.get('status') in ('queued', 'running'):
                j_sid = j.get('sourceId')
                j_eng = normalize_interpolation_engine(j.get('engine'))
                if j_sid:
                    active_keys.add((j_sid, j_eng))

    sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
    source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}
    t1 = ((project.get('tracks') or {}).get('track1') or [])
    converting_pairs = set()
    unconverted_pairs = set()
    keep24_count = 0

    for clip in t1:
        if not isinstance(clip, dict):
            continue
        sid = clip.get('sourceId')
        if not sid:
            continue
        src = source_map.get(sid)
        if not src or src.get('mediaType') != 'video':
            continue
        src_path = src.get('path')
        if not src_path or not os.path.isfile(str(src_path)):
            continue
        clip_forced = normalize_forced_48_engine(clip.get('forced48Engine'))
        if clip_forced == 'keep24':
            keep24_count += 1
            continue
        if is_source_natively_48fps(src):
            continue
        clip_eng = clip_forced or proj_engine
        pair_key = (sid, clip_eng)
        if pair_key in active_keys:
            converting_pairs.add(pair_key)
        else:
            cache_48 = get_source_48_cache_path(paths_obj, sid, clip_eng, src)
            if not (os.path.isfile(cache_48) and os.path.getsize(cache_48) > 0):
                unconverted_pairs.add(pair_key)

    if converting_pairs:
        return {
            'ready': False,
            'convertingCount': len(converting_pairs),
            'unconvertedCount': len(unconverted_pairs),
            'keep24Count': keep24_count,
            'code': 'INTERP_IN_PROGRESS',
            'error': (
                'Cannot start 48 fps export while {} in-use video(s) are still converting to 48 fps. '
                'Wait for conversion to finish or set clips to "Keep 24p".'
            ).format(len(converting_pairs)),
        }
    if unconverted_pairs:
        return {
            'ready': False,
            'convertingCount': 0,
            'unconvertedCount': len(unconverted_pairs),
            'keep24Count': keep24_count,
            'code': 'UNCONVERTED_48_CLIPS',
            'error': (
                'Cannot start 48 fps export: {} in-use video(s) are still 24 fps. '
                'Click "Convert In-Use Videos to 48 fps" first or set clips to "Keep 24p".'
            ).format(len(unconverted_pairs)),
        }
    return {
        'ready': True,
        'convertingCount': 0,
        'unconvertedCount': 0,
        'keep24Count': keep24_count,
        'code': None,
        'error': None,
    }


SCALE2K_ENGINE_LABELS = {
    'realesrgan': 'Real-ESRGAN',
    'realcugan': 'Real-CUGAN',
    'waifu2x': 'Waifu2x',
    'mpv_shaders': 'mpv Shaders',
    'apple_metalfx': 'MetalFX',
    'ffmpeg': 'FFmpeg',
}


def sanitize_variant_id(raw):
    s = re.sub(r'[^a-zA-Z0-9_-]', '', str(raw or '').strip())
    if not s or s.lower() == 'original':
        return 'original'
    return s[:32]


def get_source_active_version_id(source):
    if isinstance(source, dict):
        return sanitize_variant_id(source.get('activeVersionId') or 'original')
    if isinstance(source, str) and source.strip():
        return sanitize_variant_id(source)
    return 'original'


def get_source_variant_cache_prefix(source_id, variant_or_source=None):
    vid = get_source_active_version_id(variant_or_source)
    if vid == 'original':
        return source_id
    return '{}_v_{}'.format(source_id, vid)


def get_source_48_cache_filename(source_id, engine, variant_or_source=None):
    prefix = get_source_variant_cache_prefix(source_id, variant_or_source)
    return '{}_48fps_{}.mp4'.format(prefix, normalize_interpolation_engine(engine))


def get_source_48_cache_path(paths_obj, source_id, engine, variant_or_source=None):
    return os.path.join(paths_obj['cacheDir'], get_source_48_cache_filename(source_id, engine, variant_or_source))


def get_source_rev_cache_key(variant='orig', engine=None):
    if str(variant or '').strip().lower() == '48':
        return '48_' + normalize_interpolation_engine(engine)
    return 'orig'


def get_source_rev_cache_filename(source_id, variant='orig', engine=None, variant_or_source=None):
    prefix = get_source_variant_cache_prefix(source_id, variant_or_source)
    if str(variant or '').strip().lower() == '48':
        return '{}_rev_48_{}.mp4'.format(prefix, normalize_interpolation_engine(engine))
    return '{}_rev_orig.mp4'.format(prefix)


def get_source_rev_cache_path(paths_obj, source_id, variant='orig', engine=None, variant_or_source=None):
    return os.path.join(paths_obj['cacheDir'], get_source_rev_cache_filename(source_id, variant, engine, variant_or_source))


def _format_scale2k_version_label(mode, engine):
    if str(mode or '').strip().lower() == 'downscale':
        return '2K Downscale'
    eng_key = str(engine or 'ffmpeg').strip().lower()
    return '2K {}'.format(SCALE2K_ENGINE_LABELS.get(eng_key, eng_key))


def normalize_source_versions(source, paths_obj=None, proj_id=None):
    if not isinstance(source, dict) or source.get('mediaType') != 'video':
        return source
    sid = str(source.get('id') or '').strip()
    raw_bvs = source.get('baseVersions') if isinstance(source.get('baseVersions'), list) else []
    bvs = []
    seen_ids = set()
    for item in raw_bvs:
        if not isinstance(item, dict) or not item.get('path'):
            continue
        vid = sanitize_variant_id(item.get('id') or 'original')
        if vid in seen_ids:
            continue
        seen_ids.add(vid)
        kind = str(item.get('kind') or ('original' if vid == 'original' else 'upscale')).strip().lower()
        if kind not in ('original', 'upscale', 'downscale'):
            kind = 'original' if vid == 'original' else 'upscale'
        eng = None if kind == 'original' else str(item.get('engine') or 'ffmpeg').strip().lower()
        label = str(item.get('label') or ('Original' if kind == 'original' else _format_scale2k_version_label(kind, eng))).strip()
        bvs.append({
            'id': vid,
            'kind': kind,
            'label': label,
            'engine': eng,
            'path': str(item['path']),
            'width': max(0, int(to_number(item.get('width'), source.get('width') or 0))),
            'height': max(0, int(to_number(item.get('height'), source.get('height') or 0))),
            'size': max(0, int(to_number(item.get('size'), 0))),
            'storageType': 'copied' if item.get('storageType') == 'copied' else 'linked',
            'origin': 'copied' if item.get('origin') == 'copied' else 'linked',
            'sourceFps': to_number(item.get('sourceFps'), to_number(source.get('sourceFps'), 24.0)),
            'createdAt': item.get('createdAt') or source.get('addedAt') or iso_now(),
        })

    if not bvs:
        s2k = source.get('scaled2k') if isinstance(source.get('scaled2k'), dict) else None
        cur_path = str(source.get('path') or '').strip()
        orig_path = str((s2k or {}).get('origPath') or '').strip()
        if s2k and orig_path and cur_path and os.path.abspath(orig_path) != os.path.abspath(cur_path):
            orig_sz = 0
            if os.path.isfile(orig_path):
                try:
                    orig_sz = int(os.path.getsize(orig_path))
                except OSError:
                    orig_sz = 0
            bvs.append({
                'id': 'original',
                'kind': 'original',
                'label': 'Original',
                'engine': None,
                'path': orig_path,
                'width': max(0, int(to_number(s2k.get('origWidth'), source.get('width') or 0))),
                'height': max(0, int(to_number(s2k.get('origHeight'), source.get('height') or 0))),
                'size': orig_sz,
                'storageType': 'linked',
                'origin': 'linked',
                'sourceFps': to_number(source.get('sourceFps'), 24.0),
                'createdAt': source.get('addedAt') or iso_now(),
            })
            det_id = '2k_' + hashlib.sha1(os.path.basename(cur_path).encode('utf-8')).hexdigest()[:6]
            mode = str(s2k.get('mode') or 'upscale').strip().lower()
            if mode not in ('upscale', 'downscale'):
                mode = 'upscale'
            eng = str(s2k.get('engine') or 'ffmpeg').strip().lower()
            bvs.append({
                'id': det_id,
                'kind': mode,
                'label': _format_scale2k_version_label(mode, eng),
                'engine': eng,
                'path': cur_path,
                'width': max(0, int(to_number(source.get('width'), 0))),
                'height': max(0, int(to_number(source.get('height'), 0))),
                'size': max(0, int(to_number(source.get('size'), 0))),
                'storageType': 'copied' if source.get('storageType') == 'copied' else 'linked',
                'origin': 'copied' if source.get('origin') == 'copied' else 'linked',
                'sourceFps': to_number(source.get('sourceFps'), 24.0),
                'createdAt': s2k.get('createdAt') or iso_now(),
            })
            active_id = det_id
        elif cur_path:
            bvs.append({
                'id': 'original',
                'kind': 'original',
                'label': 'Original',
                'engine': None,
                'path': cur_path,
                'width': max(0, int(to_number(source.get('width'), 0))),
                'height': max(0, int(to_number(source.get('height'), 0))),
                'size': max(0, int(to_number(source.get('size'), 0))),
                'storageType': 'copied' if source.get('storageType') == 'copied' else 'linked',
                'origin': 'copied' if source.get('origin') == 'copied' else 'linked',
                'sourceFps': to_number(source.get('sourceFps'), 24.0),
                'createdAt': source.get('addedAt') or iso_now(),
            })
            active_id = 'original'
        else:
            active_id = 'original'
    else:
        raw_active = sanitize_variant_id(source.get('activeVersionId') or '')
        if any(bv['id'] == raw_active for bv in bvs):
            active_id = raw_active
        else:
            cur_abs = os.path.abspath(str(source.get('path') or '')) if source.get('path') else ''
            matched = next((bv for bv in bvs if cur_abs and os.path.abspath(str(bv['path'])) == cur_abs), None)
            if matched:
                active_id = matched['id']
            elif any(bv['id'] == 'original' for bv in bvs):
                active_id = 'original'
            else:
                active_id = bvs[0]['id']

    source['baseVersions'] = bvs
    source['activeVersionId'] = active_id

    # Compute availableVersions strictly from files existing on disk (newest 2K first, then Original)
    avail = []
    if paths_obj and sid:
        non_orig = sorted(
            [bv for bv in bvs if bv['id'] != 'original'],
            key=lambda x: str(x.get('createdAt') or ''),
            reverse=True,
        )
        orig_list = [bv for bv in bvs if bv['id'] == 'original']
        for bv in non_orig + orig_list:
            bpath = str(bv.get('path') or '')
            if not bpath or not os.path.isfile(bpath):
                continue
            try:
                bsz = int(os.path.getsize(bpath))
            except OSError:
                continue
            if bsz <= 0:
                continue
            w = max(0, int(to_number(bv.get('width'), source.get('width') or 0)))
            h = max(0, int(to_number(bv.get('height'), source.get('height') or 0)))
            res_str = '{}×{}'.format(w, h) if (w > 0 and h > 0) else 'Video'
            base_fps = max(1, int(round(to_number(bv.get('sourceFps') or source.get('sourceFps'), 24.0))))
            for eng, eng_label in (('rife', '48p RIFE'), ('ffmpeg', '48p FFmpeg')):
                c48_fn = get_source_48_cache_filename(sid, eng, bv['id'])
                c48_path = os.path.join(paths_obj['cacheDir'], c48_fn)
                if os.path.isfile(c48_path):
                    try:
                        c48_sz = int(os.path.getsize(c48_path))
                    except OSError:
                        c48_sz = 0
                    if c48_sz > 0:
                        avail.append({
                            'versionKey': '{}:48:{}'.format(bv['id'], eng),
                            'baseVersionId': bv['id'],
                            'baseLabel': bv['label'],
                            'kind': bv['kind'],
                            'engine': eng,
                            'scaleEngine': bv.get('engine'),
                            'fpsMode': '48',
                            'fpsLabel': eng_label,
                            'resolution': res_str,
                            'width': w,
                            'height': h,
                            'size': c48_sz,
                            'cacheFile': c48_fn,
                        })
            avail.append({
                'versionKey': '{}:base'.format(bv['id']),
                'baseVersionId': bv['id'],
                'baseLabel': bv['label'],
                'kind': bv['kind'],
                'engine': None,
                'scaleEngine': bv.get('engine'),
                'fpsMode': 'base',
                'fpsLabel': '{}p'.format(base_fps),
                'resolution': res_str,
                'width': w,
                'height': h,
                'size': bsz,
            })
    source['availableVersions'] = avail
    return source


def normalize_source_reversed_cache(source, paths_obj=None, proj_id=None):
    if not isinstance(source, dict):
        return source
    sid = str(source.get('id') or '').strip()
    pid = proj_id or (paths_obj['id'] if paths_obj else '')
    vid = get_source_active_version_id(source)
    raw_map = source.get('reversedCache') if isinstance(source.get('reversedCache'), dict) else {}
    rev_map = {}
    specs = (
        ('orig', 'orig', None),
        ('48_ffmpeg', '48', 'ffmpeg'),
        ('48_rife', '48', 'rife'),
    )
    for cache_key, variant, eng in specs:
        entry = raw_map.get(cache_key) if isinstance(raw_map.get(cache_key), dict) else None
        expected_cf = get_source_rev_cache_filename(sid, variant, eng, vid) if sid else ''
        cache_file = expected_cf
        valid = False
        if paths_obj and cache_file:
            full_path = os.path.join(paths_obj['cacheDir'], cache_file)
            valid = os.path.isfile(full_path) and os.path.getsize(full_path) > 0
        elif entry and entry.get('cacheFile') and os.path.basename(str(entry['cacheFile'])) == expected_cf:
            valid = True
        if valid:
            created_at = (entry.get('createdAt') if entry else None) or iso_now()
            if pid and sid:
                if variant == '48' and eng:
                    stream_url = '/api/projects/{}/stream/{}?variant=rev48&engine={}&v={}&r={}'.format(
                        urllib.parse.quote(pid), urllib.parse.quote(sid), eng, urllib.parse.quote(vid), urllib.parse.quote(str(created_at))
                    )
                else:
                    stream_url = '/api/projects/{}/stream/{}?variant=rev&v={}&r={}'.format(
                        urllib.parse.quote(pid), urllib.parse.quote(sid), urllib.parse.quote(vid), urllib.parse.quote(str(created_at))
                    )
            else:
                stream_url = entry.get('streamUrl') if entry else None
            rec = {
                'variant': variant,
                'engine': eng,
                'cacheKey': cache_key,
                'cacheFile': cache_file,
                'streamUrl': stream_url,
                'createdAt': created_at,
            }
            if entry:
                for opt_k in ('durationSec', 'totalFrames', 'hasAudio', 'sourceMtimeMs', 'sourceSize'):
                    if opt_k in entry and entry[opt_k] is not None:
                        rec[opt_k] = entry[opt_k]
            rev_map[cache_key] = rec
    source['reversedCache'] = rev_map
    return source


def is_source_natively_48fps(source):
    return isinstance(source, dict) and to_number(source.get('sourceFps'), 0.0) >= 47.5


def normalize_source_interpolated48(source, paths_obj=None, proj_id=None):
    if not isinstance(source, dict):
        return source
    sid = str(source.get('id') or '').strip()
    pid = proj_id or (paths_obj['id'] if paths_obj else '')
    vid = get_source_active_version_id(source)
    raw_map = source.get('interpolated48Engines') if isinstance(source.get('interpolated48Engines'), dict) else {}
    meta = source.get('interpolated48') if isinstance(source.get('interpolated48'), dict) else None

    engines_map = {}
    for eng in ('ffmpeg', 'rife'):
        entry = raw_map.get(eng) if isinstance(raw_map.get(eng), dict) else None
        if entry is None and meta and normalize_interpolation_engine(meta.get('engine')) == eng:
            entry = meta
        expected_cf = get_source_48_cache_filename(sid, eng, vid) if sid else ''
        cache_file = expected_cf
        valid = False
        if paths_obj and cache_file:
            full_path = os.path.join(paths_obj['cacheDir'], cache_file)
            valid = os.path.isfile(full_path) and os.path.getsize(full_path) > 0
        elif entry and entry.get('cacheFile') and os.path.basename(str(entry['cacheFile'])) == expected_cf:
            valid = True
        if valid:
            stream_url = entry.get('streamUrl') if entry else None
            if pid and sid:
                stream_url = '/api/projects/{}/stream/{}?variant=48&engine={}&v={}'.format(
                    urllib.parse.quote(pid), urllib.parse.quote(sid), eng, urllib.parse.quote(vid)
                )
            engines_map[eng] = {
                'engine': eng,
                'fps': 48,
                'cacheFile': cache_file,
                'streamUrl': stream_url,
                'createdAt': (entry.get('createdAt') if entry else None) or iso_now(),
            }

    source['interpolated48Engines'] = engines_map
    pref_eng = normalize_interpolation_engine(meta.get('engine')) if meta else None
    if pref_eng and pref_eng in engines_map:
        source['interpolated48'] = engines_map[pref_eng]
    elif 'rife' in engines_map:
        source['interpolated48'] = engines_map['rife']
    elif 'ffmpeg' in engines_map:
        source['interpolated48'] = engines_map['ffmpeg']
    else:
        source['interpolated48'] = None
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
                normalize_source_versions(src, paths_obj, proj_id)
                normalize_source_interpolated48(src, paths_obj, proj_id)
                normalize_source_reversed_cache(src, paths_obj, proj_id)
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


def clamp_color_grade_0_100(val, default=0):
    if val is None or val == '' or isinstance(val, bool):
        return max(0, min(100, int(default)))
    n = js_round(to_number(val, default))
    return max(0, min(100, n))


def clamp_hue_grade(val):
    n = js_round(to_number(val, 0))
    return max(-180, min(180, n))


def normalize_lut_file(val):
    if not isinstance(val, str):
        return None
    s = val.strip()
    if not s or '..' in s or '/' in s or '\\' in s:
        return None
    if os.path.basename(s) != s:
        return None
    if not RE_SAFE_LUT_FILENAME.match(s):
        return None
    return s


def normalize_clip_color_fields(clip):
    c = clip if isinstance(clip, dict) else {}
    return {
        'exposure': clamp_color_grade(c.get('exposure')),
        'brightness': clamp_color_grade(c.get('brightness')),
        'contrast': clamp_color_grade(c.get('contrast')),
        'gamma': clamp_color_grade(c.get('gamma')),
        'highlights': clamp_color_grade(c.get('highlights')),
        'shadows': clamp_color_grade(c.get('shadows')),
        'whites': clamp_color_grade(c.get('whites')),
        'blacks': clamp_color_grade(c.get('blacks')),
        'fade': clamp_color_grade_0_100(c.get('fade'), 0),
        'temperature': clamp_color_grade(c.get('temperature')),
        'tint': clamp_color_grade(c.get('tint')),
        'saturation': clamp_color_grade(c.get('saturation')),
        'vibrance': clamp_color_grade(c.get('vibrance')),
        'hue': clamp_hue_grade(c.get('hue')),
        'red': clamp_color_grade(c.get('red')),
        'green': clamp_color_grade(c.get('green')),
        'blue': clamp_color_grade(c.get('blue')),
        'splitShadR': clamp_color_grade(c.get('splitShadR')),
        'splitShadG': clamp_color_grade(c.get('splitShadG')),
        'splitShadB': clamp_color_grade(c.get('splitShadB')),
        'splitMidR': clamp_color_grade(c.get('splitMidR')),
        'splitMidG': clamp_color_grade(c.get('splitMidG')),
        'splitMidB': clamp_color_grade(c.get('splitMidB')),
        'splitHighR': clamp_color_grade(c.get('splitHighR')),
        'splitHighG': clamp_color_grade(c.get('splitHighG')),
        'splitHighB': clamp_color_grade(c.get('splitHighB')),
        'sharpen': clamp_color_grade_0_100(c.get('sharpen'), 0),
        'vignette': clamp_color_grade(c.get('vignette')),
        'lutFile': normalize_lut_file(c.get('lutFile')),
        'lutIntensity': clamp_color_grade_0_100(c.get('lutIntensity'), 100),
    }


def _eval_tone_curve(t, highlights, shadows, whites, blacks, fade):
    y = float(t)
    if blacks != 0:
        y += (blacks / 100.0) * 0.22 * ((1.0 - t) ** 4)
    if shadows != 0:
        y += (shadows / 100.0) * 0.24 * math.exp(-(((t - 0.25) / 0.22) ** 2)) * (1.0 - math.exp(-t * 14.0))
    if highlights != 0:
        y += (highlights / 100.0) * 0.24 * math.exp(-(((t - 0.75) / 0.22) ** 2)) * (1.0 - math.exp(-(1.0 - t) * 14.0))
    if whites != 0:
        y += (whites / 100.0) * 0.22 * (t ** 4)
    y = max(0.0, min(1.0, y))
    if fade > 0:
        fade_lift = (fade / 100.0) * 0.22
        y = fade_lift + y * (1.0 - fade_lift * 0.65)
    return max(0.0, min(1.0, y))


def _escape_ffmpeg_filter_path(p):
    return str(p).replace('\\', '/').replace(':', '\\:').replace("'", "\\'")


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
    if trans_type in OVERLAP_TRANSITIONS:
        return -r
    if trans_type == 'fast_forward':
        return -6 * r
    if trans_type == 'fast_backward':
        return r
    if trans_type == 'ai_morph':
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
            **normalize_clip_color_fields(clip),
            'durationFrames': duration_frames,
            'leftTransitionFrames': 0,
            'rightTransitionFrames': 0,
            'startEdgeFade': None,
            'endEdgeFade': None,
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
        elif c_type in OVERLAP_TRANSITIONS and a['durationFrames'] >= 4 and b['durationFrames'] >= 4:
            if c_type in WHIP_TRANSITIONS or c_type == 'glitch':
                def_r = 8
            elif c_type in ZOOM_TRANSITIONS:
                def_r = 10
            else:
                def_r = 12
            junction_raw.append({
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': c_type,
                'rampFrames': max(2, min(48, rf if rf > 0 else def_r)),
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
        elif c_type == 'ai_morph' and a['durationFrames'] >= 1 and b['durationFrames'] >= 1:
            m_obj = {
                'fromClipId': a_id,
                'toClipId': b_id,
                'type': 'ai_morph',
                'rampFrames': max(2, min(24, rf if rf > 0 else 8)),
            }
            _copy_ai_morph_meta_fields(candidate, m_obj)
            junction_raw.append(m_obj)
        else:
            junction_raw.append(None)

    # Second pass: clamp transition footprints leaving >= 1 body frame per clip
    resolved_transitions = []
    for i, t in enumerate(junction_raw):
        if not t:
            resolved_transitions.append(None)
            continue
        t_type = t['type']
        if t_type == 'transform' or t_type == 'ai_morph':
            resolved_transitions.append(dict(t))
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
            elif nt in OVERLAP_TRANSITIONS:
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
        elif t_type in OVERLAP_TRANSITIONS:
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

    # Third pass: resolve outer-edge Fade Black / Fade White on very first/last clip (0f duration delta)
    if len(clips) >= 1:
        first_c = clips[0]
        last_c = clips[-1]
        first_id = str(first_c.get('id') or '')
        last_id = str(last_c.get('id') or '')
        start_cand = trans_map.get(TIMELINE_START_ID + '::' + first_id) if first_id else None
        end_cand = trans_map.get(last_id + '::' + TIMELINE_END_ID) if last_id else None
        if not (start_cand and start_cand.get('type') in FADE_TRANSITIONS):
            start_cand = None
        if not (end_cand and end_cand.get('type') in FADE_TRANSITIONS):
            end_cand = None
        if len(clips) == 1 and start_cand and end_cand:
            dur0 = first_c['durationFrames']
            req_s = max(1, js_round(to_number(start_cand.get('rampFrames'), 12)))
            req_e = max(1, js_round(to_number(end_cand.get('rampFrames'), 12)))
            if dur0 >= 3:
                sr = max(1, min(req_s, dur0 - 2))
                er = max(1, min(req_e, dur0 - 1 - sr))
                first_c['startEdgeFade'] = {'type': start_cand['type'], 'rampFrames': sr}
                first_c['endEdgeFade'] = {'type': end_cand['type'], 'rampFrames': er}
            elif dur0 == 2:
                first_c['startEdgeFade'] = {'type': start_cand['type'], 'rampFrames': 1}
        else:
            if start_cand:
                avail_s = first_c['durationFrames'] - 1 - first_c['rightTransitionFrames']
                if avail_s >= 1:
                    req_s = max(1, js_round(to_number(start_cand.get('rampFrames'), 12)))
                    first_c['startEdgeFade'] = {'type': start_cand['type'], 'rampFrames': max(1, min(req_s, avail_s))}
            if end_cand:
                avail_e = last_c['durationFrames'] - 1 - last_c['leftTransitionFrames']
                if avail_e >= 1:
                    req_e = max(1, js_round(to_number(end_cand.get('rampFrames'), 12)))
                    last_c['endEdgeFade'] = {'type': end_cand['type'], 'rampFrames': max(1, min(req_e, avail_e))}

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


def sanitize_track1_lock_groups(track1):
    if not isinstance(track1, list) or not track1:
        return
    seen_groups = set()
    i = 0
    n = len(track1)
    while i < n:
        clip = track1[i]
        if not isinstance(clip, dict):
            i += 1
            continue
        raw_gid = clip.get('lockGroupId')
        gid = raw_gid.strip() if isinstance(raw_gid, str) else ''
        if not gid:
            clip.pop('lockGroupId', None)
            i += 1
            continue
        j = i + 1
        while j < n:
            nxt = track1[j]
            nxt_raw = nxt.get('lockGroupId') if isinstance(nxt, dict) else None
            nxt_gid = nxt_raw.strip() if isinstance(nxt_raw, str) else ''
            if nxt_gid != gid:
                break
            j += 1
        if (j - i) < 2 or gid in seen_groups:
            for k in range(i, j):
                if isinstance(track1[k], dict):
                    track1[k].pop('lockGroupId', None)
        else:
            seen_groups.add(gid)
            for k in range(i, j):
                track1[k]['lockGroupId'] = gid
        i = j


def sanitize_av_lock_groups(tracks):
    if not isinstance(tracks, dict):
        return
    t0 = tracks.get('track0')
    if isinstance(t0, list):
        for clip in t0:
            if isinstance(clip, dict):
                clip.pop('avLockGroupId', None)

    by_group = {}
    t1 = tracks.get('track1')
    if isinstance(t1, list):
        for clip in t1:
            if not isinstance(clip, dict):
                continue
            raw_gid = clip.get('avLockGroupId')
            gid = raw_gid.strip() if isinstance(raw_gid, str) else ''
            if not gid or (isinstance(clip.get('lockGroupId'), str) and clip.get('lockGroupId').strip()):
                clip.pop('avLockGroupId', None)
                continue
            clip['avLockGroupId'] = gid
            by_group.setdefault(gid, {'videos': [], 'audios': []})['videos'].append(clip)

    for tk in MANUAL_AUDIO_TRACK_KEYS:
        lst = tracks.get(tk)
        if not isinstance(lst, list):
            continue
        for clip in lst:
            if not isinstance(clip, dict):
                continue
            raw_gid = clip.get('avLockGroupId')
            gid = raw_gid.strip() if isinstance(raw_gid, str) else ''
            if not gid:
                clip.pop('avLockGroupId', None)
                continue
            clip['avLockGroupId'] = gid
            by_group.setdefault(gid, {'videos': [], 'audios': []})['audios'].append(clip)

    for gid, entry in by_group.items():
        videos = entry['videos']
        audios = entry['audios']
        if len(videos) != 1 or len(audios) < 1:
            for c in videos:
                c.pop('avLockGroupId', None)
            for c in audios:
                c.pop('avLockGroupId', None)
            continue
        videos[0]['avLockGroupId'] = gid
        for c in audios:
            c['avLockGroupId'] = gid
            c.pop('lockGroupId', None)


def sanitize_audio_lock_groups(tracks):
    if not isinstance(tracks, dict):
        return
    t0 = tracks.get('track0')
    if isinstance(t0, list):
        for clip in t0:
            if isinstance(clip, dict):
                clip.pop('lockGroupId', None)

    by_group = {}
    for tk in MANUAL_AUDIO_TRACK_KEYS:
        lst = tracks.get(tk)
        if not isinstance(lst, list):
            continue
        for clip in lst:
            if not isinstance(clip, dict):
                continue
            raw_gid = clip.get('lockGroupId')
            gid = raw_gid.strip() if isinstance(raw_gid, str) else ''
            if not gid:
                clip.pop('lockGroupId', None)
                continue
            clip['lockGroupId'] = gid
            by_group.setdefault(gid, []).append((tk, clip))

    moved_any = False
    for gid, entries in by_group.items():
        if len(entries) < 2:
            for _, clip in entries:
                clip.pop('lockGroupId', None)
            continue
        involved_tracks = {tk for tk, _ in entries}
        target_tk = entries[0][0]
        for tk in MANUAL_AUDIO_TRACK_KEYS:
            if tk in involved_tracks:
                target_tk = tk
                break
        move_ids = {id(clip) for tk, clip in entries if tk != target_tk}
        if move_ids:
            moved_any = True
            if not isinstance(tracks.get(target_tk), list):
                tracks[target_tk] = []
            for tk in MANUAL_AUDIO_TRACK_KEYS:
                if tk == target_tk or not isinstance(tracks.get(tk), list):
                    continue
                tracks[tk] = [c for c in tracks[tk] if id(c) not in move_ids]
            existing_ptrs = {id(c) for c in tracks[target_tk]}
            for tk, clip in entries:
                if tk != target_tk and id(clip) not in existing_ptrs:
                    tracks[target_tk].append(clip)
                    existing_ptrs.add(id(clip))
        for _, clip in entries:
            clip['lockGroupId'] = gid

    if moved_any:
        for tk in MANUAL_AUDIO_TRACK_KEYS:
            lst = tracks.get(tk)
            if isinstance(lst, list):
                lst.sort(key=lambda c: (
                    to_number(c.get('timelineStartFrame'), 0) if isinstance(c, dict) else 0,
                    str(c.get('id') or '') if isinstance(c, dict) else '',
                ))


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
                **normalize_clip_color_fields(clip),
            })
            gid = clip.get('lockGroupId')
            if isinstance(gid, str) and gid.strip():
                clip['lockGroupId'] = gid.strip()
            else:
                clip.pop('lockGroupId', None)
            av_gid = clip.get('avLockGroupId')
            if isinstance(av_gid, str) and av_gid.strip():
                clip['avLockGroupId'] = av_gid.strip()
            else:
                clip.pop('avLockGroupId', None)
            fe = normalize_forced_48_engine(clip.get('forced48Engine'))
            if fe:
                clip['forced48Engine'] = fe
            else:
                clip.pop('forced48Engine', None)
            if clip.get('a0Removed'):
                clip['a0Removed'] = True
            else:
                clip.pop('a0Removed', None)
            norm_t1.append(clip)
    sanitize_track1_lock_groups(norm_t1)
    tracks['track1'] = norm_t1

    def normalize_clip_beat_fields(clip):
        if not isinstance(clip, dict):
            return
        mode = clip.get('beatMode')
        clean_mode = mode if mode in ('beats1', 'beats2') else None
        raw_times = clip.get('beatTimesSec') if clean_mode else None
        clean_times = []
        if clean_mode and isinstance(raw_times, list):
            seen = set()
            for v in raw_times:
                num = to_number(v, -1.0)
                if num >= 0 and math.isfinite(num):
                    r = round(num, 4)
                    if r not in seen:
                        seen.add(r)
                        clean_times.append(r)
                        if len(clean_times) >= 20000:
                            break
            clean_times.sort()
        if clean_mode and clean_times:
            clip['beatMode'] = clean_mode
            clip['beatTimesSec'] = clean_times
            bpm = to_number(clip.get('beatBpm'), 0.0)
            if bpm > 0 and math.isfinite(bpm):
                clip['beatBpm'] = round(bpm, 1)
            else:
                clip.pop('beatBpm', None)
        else:
            clip.pop('beatMode', None)
            clip.pop('beatTimesSec', None)
            clip.pop('beatBpm', None)

    def normalize_clip_audio_fx(clip):
        if not isinstance(clip, dict):
            return
        fx = normalize_audio_fx_list(clip.get('audioFx'))
        if fx:
            clip['audioFx'] = fx
        else:
            clip.pop('audioFx', None)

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
            clip.pop('lockGroupId', None)
            clip.pop('avLockGroupId', None)
            if clip.get('independentEdit'):
                clip['independentEdit'] = True
                clip['linkedOffsetFrames'] = js_round(to_number(clip.get('linkedOffsetFrames'), 0))
            else:
                clip.pop('independentEdit', None)
                clip.pop('linkedOffsetFrames', None)
            normalize_clip_beat_fields(clip)
            normalize_clip_audio_fx(clip)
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
                gid = clip.get('lockGroupId')
                if isinstance(gid, str) and gid.strip():
                    clip['lockGroupId'] = gid.strip()
                else:
                    clip.pop('lockGroupId', None)
                av_gid = clip.get('avLockGroupId')
                if isinstance(av_gid, str) and av_gid.strip():
                    clip['avLockGroupId'] = av_gid.strip()
                else:
                    clip.pop('avLockGroupId', None)
                normalize_clip_beat_fields(clip)
                normalize_clip_audio_fx(clip)
                norm_tk.append(clip)
        tracks[tk] = norm_tk
    sanitize_av_lock_groups(tracks)
    sanitize_audio_lock_groups(tracks)

    project['trackMuted'] = normalize_track_muted(project.get('trackMuted'))
    project['mergedInto'] = normalize_merged_into(project.get('mergedInto'))
    project['isMergeTarget'] = False if project['mergedInto'] else bool(project.get('isMergeTarget'))
    project['targetFps'] = normalize_target_fps(project.get('targetFps'))
    project['interpolationEngine'] = normalize_interpolation_engine(project.get('interpolationEngine'))
    project['tags'] = normalize_project_tags(project.get('tags'))

    raw_trans = project.get('transitions')
    norm_trans = []
    t1_ids = tracks.get('track1') or []
    first_t1_id = t1_ids[0].get('id') if (t1_ids and isinstance(t1_ids[0], dict)) else None
    last_t1_id = t1_ids[-1].get('id') if (t1_ids and isinstance(t1_ids[-1], dict)) else None
    if isinstance(raw_trans, list):
        for t in raw_trans:
            if not (isinstance(t, dict) and isinstance(t.get('fromClipId'), str) and isinstance(t.get('toClipId'), str)):
                continue
            f_id = t.get('fromClipId')
            to_id = t.get('toClipId')
            t_type = t.get('type')
            if f_id == TIMELINE_START_ID:
                if t_type in FADE_TRANSITIONS and first_t1_id and to_id == first_t1_id:
                    norm_trans.append({
                        'fromClipId': TIMELINE_START_ID,
                        'toClipId': to_id,
                        'type': t_type,
                        'rampFrames': max(1, js_round(to_number(t.get('rampFrames'), 12))),
                    })
                continue
            if to_id == TIMELINE_END_ID:
                if t_type in FADE_TRANSITIONS and last_t1_id and f_id == last_t1_id:
                    norm_trans.append({
                        'fromClipId': f_id,
                        'toClipId': TIMELINE_END_ID,
                        'type': t_type,
                        'rampFrames': max(1, js_round(to_number(t.get('rampFrames'), 12))),
                    })
                continue
            if t_type in ALLOWED_TRACK_TRANSITIONS:
                tc = dict(t)
                if tc.get('type') == 'ai_morph':
                    rf = js_round(to_number(t.get('rampFrames'), 8))
                    tc['rampFrames'] = max(2, min(24, rf if rf > 0 else 8))
                    _copy_ai_morph_meta_fields(t, tc)
                else:
                    tc['rampFrames'] = max(1, js_round(to_number(t.get('rampFrames'), 1)))
                norm_trans.append(tc)
    project['transitions'] = norm_trans
    project['filters'] = normalize_video_filters(project.get('filters'))
    project['texts'] = normalize_text_overlays(project.get('texts'))
    return project


def _sanitize_text_color(val, fallback):
    if not isinstance(val, str):
        return fallback
    s = val.strip()
    if re.match(r'^#[0-9a-fA-F]{3,8}$', s):
        return s
    if re.match(r'^rgba?\([0-9\s.,%]+\)$', s):
        return s
    return fallback


def _clamp_float(val, lo, hi, default):
    if val is None or val == '' or isinstance(val, bool):
        return default
    try:
        n = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(n):
        return default
    return max(lo, min(hi, n))


def is_kinetic_text_overlay(tc):
    if not isinstance(tc, dict) or tc.get('template') == 'credits_scroll':
        return False
    return (tc.get('animIn') in KINETIC_TEXT_ANIMS) or (tc.get('animOut') in KINETIC_TEXT_ANIMS)


def normalize_text_overlays(raw):
    if not isinstance(raw, list):
        return []
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        tpl = str(item.get('template') or 'custom').strip().lower()
        if tpl not in ALLOWED_TEXT_TEMPLATES:
            tpl = 'custom'
        tid = str(item.get('id') or '').strip()[:80] or generate_id('txt', 5)
        start_f = max(0, js_round(to_number(item.get('startFrame'), 0)))
        dur_f = max(2, js_round(to_number(item.get('durationFrames'), 96)))
        max_anim = max(0, dur_f // 2)

        anim_in = str(item.get('animIn') or 'fade').strip().lower()
        anim_out = str(item.get('animOut') or 'fade').strip().lower()
        if anim_in not in ALLOWED_TEXT_ANIMS:
            anim_in = 'fade'
        if anim_out not in ALLOWED_TEXT_ANIMS:
            anim_out = 'fade'
        if tpl == 'credits_scroll':
            anim_in = 'credits_scroll'
            anim_out = 'none'
        elif anim_in == 'credits_scroll':
            anim_in = 'fade'
        if anim_out == 'credits_scroll':
            anim_out = 'none'

        anim_in_f = 0 if (tpl == 'credits_scroll' or anim_in == 'none') else max(0, min(max_anim, js_round(to_number(item.get('animInFrames'), 14))))
        anim_out_f = 0 if (tpl == 'credits_scroll' or anim_out == 'none') else max(0, min(max_anim, js_round(to_number(item.get('animOutFrames'), 14))))

        layer = str(item.get('layer') or 'above_fx').strip().lower()
        if layer not in ALLOWED_TEXT_LAYERS:
            layer = 'above_fx'
        align = str(item.get('align') or 'center').strip().lower()
        if align not in ALLOWED_TEXT_ALIGNS:
            align = 'center'

        font_family = str(item.get('fontFamily') or 'gCut Montserrat').strip()[:120] or 'gCut Montserrat'
        text_val = item.get('text') if isinstance(item.get('text'), str) else ''
        sub_val = item.get('subtext') if isinstance(item.get('subtext'), str) else ''

        entry = {
            'id': tid,
            'template': tpl,
            'startFrame': start_f,
            'durationFrames': dur_f,
            'text': text_val[:4000],
            'subtext': sub_val[:1000],
            'fontFamily': font_family,
            'fontWeight': max(100, min(900, js_round(to_number(item.get('fontWeight'), 700)))),
            'italic': bool(item.get('italic')),
            'uppercase': bool(item.get('uppercase')),
            'fontSize': max(12, min(260, js_round(to_number(item.get('fontSize'), 60)))),
            'subSize': max(10, min(160, js_round(to_number(item.get('subSize'), 26)))),
            'letterSpacing': round(_clamp_float(item.get('letterSpacing'), -10.0, 60.0, 0.0), 1),
            'lineHeight': round(_clamp_float(item.get('lineHeight'), 0.8, 3.0, 1.25), 2),
            'align': align,
            'color': _sanitize_text_color(item.get('color'), '#ffffff'),
            'gradientEnabled': bool(item.get('gradientEnabled')),
            'gradientColor2': _sanitize_text_color(item.get('gradientColor2'), '#d9b56c'),
            'gradientAngle': max(0, min(360, js_round(to_number(item.get('gradientAngle'), 90)))),
            'opacity': round(_clamp_float(item.get('opacity'), 0.0, 1.0, 1.0), 2),
            'strokeWidth': round(_clamp_float(item.get('strokeWidth'), 0.0, 24.0, 0.0), 1),
            'strokeColor': _sanitize_text_color(item.get('strokeColor'), '#000000'),
            'shadowEnabled': bool(item.get('shadowEnabled', True)),
            'shadowColor': _sanitize_text_color(item.get('shadowColor'), 'rgba(0,0,0,0.65)'),
            'shadowBlur': max(0, min(60, js_round(to_number(item.get('shadowBlur'), 12)))),
            'shadowOffsetX': max(-40, min(40, js_round(to_number(item.get('shadowOffsetX'), 0)))),
            'shadowOffsetY': max(-40, min(40, js_round(to_number(item.get('shadowOffsetY'), 3)))),
            'boxEnabled': bool(item.get('boxEnabled')),
            'boxColor': _sanitize_text_color(item.get('boxColor'), '#0e1116'),
            'boxOpacity': round(_clamp_float(item.get('boxOpacity'), 0.0, 1.0, 0.7), 2),
            'boxPadding': max(0, min(80, js_round(to_number(item.get('boxPadding'), 16)))),
            'boxRadius': max(0, min(80, js_round(to_number(item.get('boxRadius'), 10)))),
            'accentBar': bool(item.get('accentBar')),
            'accentColor': _sanitize_text_color(item.get('accentColor'), '#f5b942'),
            'divider': bool(item.get('divider')),
            'dimBackdrop': round(_clamp_float(item.get('dimBackdrop'), 0.0, 1.0, 0.0), 2),
            'x': round(_clamp_float(item.get('x'), 0.0, 1.0, 0.5), 4),
            'y': round(_clamp_float(item.get('y'), 0.0, 1.0, 0.5), 4),
            'layer': layer,
            'animIn': anim_in,
            'animOut': anim_out,
            'animInFrames': anim_in_f,
            'animOutFrames': anim_out_f,
        }
        if isinstance(item.get('assetHash'), str) and RE_SAFE_TEXT_ASSET_HASH.match(item['assetHash'].strip()):
            entry['assetHash'] = item['assetHash'].strip()
        out.append(entry)
    return out


def compute_text_asset_key_server(tc, width, height, fps):
    """Mirror of JS text-renderer.js computeTextAssetKey payload for chunk hashing."""
    kinetic = is_kinetic_text_overlay(tc)
    payload = {
        'v': 1,
        'w': int(width or 1920),
        'h': int(height or 1080),
        'template': tc.get('template'),
        'text': tc.get('text'),
        'subtext': tc.get('subtext'),
        'fontFamily': tc.get('fontFamily'),
        'fontWeight': tc.get('fontWeight'),
        'italic': bool(tc.get('italic')),
        'uppercase': bool(tc.get('uppercase')),
        'fontSize': tc.get('fontSize'),
        'subSize': tc.get('subSize'),
        'letterSpacing': tc.get('letterSpacing'),
        'lineHeight': tc.get('lineHeight'),
        'align': tc.get('align'),
        'color': tc.get('color'),
        'gradientEnabled': bool(tc.get('gradientEnabled')),
        'gradientColor2': tc.get('gradientColor2'),
        'gradientAngle': tc.get('gradientAngle'),
        'opacity': tc.get('opacity'),
        'strokeWidth': tc.get('strokeWidth'),
        'strokeColor': tc.get('strokeColor'),
        'shadowEnabled': bool(tc.get('shadowEnabled')),
        'shadowColor': tc.get('shadowColor'),
        'shadowBlur': tc.get('shadowBlur'),
        'shadowOffsetX': tc.get('shadowOffsetX'),
        'shadowOffsetY': tc.get('shadowOffsetY'),
        'boxEnabled': bool(tc.get('boxEnabled')),
        'boxColor': tc.get('boxColor'),
        'boxOpacity': tc.get('boxOpacity'),
        'boxPadding': tc.get('boxPadding'),
        'boxRadius': tc.get('boxRadius'),
        'accentBar': bool(tc.get('accentBar')),
        'accentColor': tc.get('accentColor'),
        'divider': bool(tc.get('divider')),
        'dimBackdrop': tc.get('dimBackdrop'),
        'x': tc.get('x'),
        'y': tc.get('y'),
    }
    if kinetic:
        payload['fps'] = int(fps or 24)
        payload['animIn'] = tc.get('animIn')
        payload['animOut'] = tc.get('animOut')
        payload['animInFrames'] = tc.get('animInFrames')
        payload['animOutFrames'] = tc.get('animOutFrames')
        payload['durationFrames'] = tc.get('durationFrames')
    raw = json.dumps(payload, sort_keys=True, separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()[:24]


def _validate_custom_font_bytes(ext, data):
    if not data or len(data) < 16 or len(data) > MAX_CUSTOM_FONT_BYTES:
        return False
    magic = data[:4]
    if ext == '.woff2':
        return magic == b'wOF2'
    if ext == '.woff':
        return magic == b'wOFF'
    if ext == '.otf':
        return magic == b'OTTO'
    if ext == '.ttf':
        return magic in (b'\x00\x01\x00\x00', b'true', b'typ1')
    return False


def _custom_font_mime(ext):
    return {
        '.woff2': 'font/woff2',
        '.woff': 'font/woff',
        '.otf': 'font/otf',
        '.ttf': 'font/ttf',
    }.get(ext, 'application/octet-stream')


def _list_custom_fonts():
    os.makedirs(CUSTOM_FONTS_DIR, exist_ok=True)
    items = []
    for entry in sorted(os.listdir(CUSTOM_FONTS_DIR)):
        if entry.startswith('.'):
            continue
        full = os.path.join(CUSTOM_FONTS_DIR, entry)
        if not os.path.isfile(full):
            continue
        stem, ext = os.path.splitext(entry)
        ext_l = ext.lower()
        if ext_l not in ALLOWED_CUSTOM_FONT_EXTS:
            continue
        label = re.sub(r'[_-]+', ' ', stem).strip() or stem
        items.append({
            'id': 'custom_' + re.sub(r'[^a-zA-Z0-9]+', '_', stem).lower(),
            'label': label,
            'family': 'gCut Custom ' + label,
            'filename': entry,
            'format': ext_l.lstrip('.'),
            'url': '/api/fonts/file/' + urllib.parse.quote(entry),
            'sizeBytes': os.path.getsize(full),
        })
    return items


def _parse_cube_lut_text(text, include_data=False):
    if not isinstance(text, str) or '\x00' in text:
        return None
    is_1d = None
    size = 0
    title = None
    domain_min = [0.0, 0.0, 0.0]
    domain_max = [1.0, 1.0, 1.0]
    triplets = [] if include_data else None
    triplet_count = 0
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#'):
            continue
        upper = line.upper()
        if upper.startswith('TITLE'):
            parts = line.split(None, 1)
            if len(parts) > 1:
                title = parts[1].strip().strip('"')[:120]
            continue
        if upper.startswith('LUT_3D_SIZE'):
            if is_1d is not None:
                return None
            parts = line.split()
            if len(parts) != 2:
                return None
            try:
                n = int(parts[1])
            except ValueError:
                return None
            if n < 2 or n > 65:
                return None
            is_1d = False
            size = n
            continue
        if upper.startswith('LUT_1D_SIZE'):
            if is_1d is not None:
                return None
            parts = line.split()
            if len(parts) != 2:
                return None
            try:
                n = int(parts[1])
            except ValueError:
                return None
            if n < 2 or n > 65536:
                return None
            is_1d = True
            size = n
            continue
        if upper.startswith('DOMAIN_MIN'):
            parts = line.split()
            if len(parts) != 4:
                return None
            try:
                vals = [float(parts[1]), float(parts[2]), float(parts[3])]
            except ValueError:
                return None
            if not all(math.isfinite(v) for v in vals):
                return None
            domain_min = vals
            continue
        if upper.startswith('DOMAIN_MAX'):
            parts = line.split()
            if len(parts) != 4:
                return None
            try:
                vals = [float(parts[1]), float(parts[2]), float(parts[3])]
            except ValueError:
                return None
            if not all(math.isfinite(v) for v in vals):
                return None
            domain_max = vals
            continue
        if upper.startswith('LUT_3D_INPUT_RANGE') or upper.startswith('LUT_1D_INPUT_RANGE'):
            parts = line.split()
            if len(parts) != 3:
                return None
            try:
                r0, r1 = float(parts[1]), float(parts[2])
            except ValueError:
                return None
            if not (math.isfinite(r0) and math.isfinite(r1)):
                return None
            domain_min = [r0, r0, r0]
            domain_max = [r1, r1, r1]
            continue
        parts = line.split()
        if len(parts) != 3:
            return None
        try:
            r, g, b = float(parts[0]), float(parts[1]), float(parts[2])
        except ValueError:
            return None
        if not (math.isfinite(r) and math.isfinite(g) and math.isfinite(b)):
            return None
        triplet_count += 1
        if include_data:
            triplets.append((r, g, b))
    if is_1d is None or size < 2:
        return None
    expected = size if is_1d else (size * size * size)
    if triplet_count < expected:
        return None
    return {
        'is1d': bool(is_1d),
        'size': size,
        'title': title,
        'domainMin': domain_min,
        'domainMax': domain_max,
        'expected': expected,
        'triplets': triplets[:expected] if include_data else None,
    }


def _validate_cube_lut_bytes(blob):
    if not isinstance(blob, (bytes, bytearray)) or len(blob) == 0 or len(blob) > MAX_CUSTOM_LUT_BYTES:
        return None
    if b'\x00' in blob:
        return None
    try:
        text = bytes(blob).decode('utf-8', errors='strict')
    except UnicodeDecodeError:
        return None
    parsed = _parse_cube_lut_text(text, include_data=False)
    if not parsed:
        return None
    return {
        'is1d': parsed['is1d'],
        'size': parsed['size'],
        'title': parsed['title'],
    }


def _list_custom_luts():
    os.makedirs(CUSTOM_LUTS_DIR, exist_ok=True)
    items = []
    for entry in sorted(os.listdir(CUSTOM_LUTS_DIR)):
        if entry.startswith('.'):
            continue
        if not normalize_lut_file(entry):
            continue
        full = os.path.join(CUSTOM_LUTS_DIR, entry)
        if not os.path.isfile(full):
            continue
        stem = os.path.splitext(entry)[0]
        label = re.sub(r'[_-]+', ' ', stem).strip() or stem
        items.append({
            'filename': entry,
            'label': label,
            'url': '/api/luts/file/' + urllib.parse.quote(entry),
            'sizeBytes': os.path.getsize(full),
        })
    return items


def _resolve_custom_lut_path(lut_file):
    safe_name = normalize_lut_file(lut_file)
    if not safe_name:
        return None
    luts_real = os.path.realpath(CUSTOM_LUTS_DIR)
    full = os.path.realpath(os.path.join(luts_real, safe_name))
    if not full.startswith(luts_real + os.sep) or not os.path.isfile(full):
        return None
    return full


def _get_blended_lut_path(lut_path, intensity):
    inten = clamp_color_grade_0_100(intensity, 100)
    if inten <= 0 or not lut_path or not os.path.isfile(lut_path):
        return None, False
    try:
        st = os.stat(lut_path)
        with open(lut_path, 'r', encoding='utf-8', errors='strict') as f:
            text = f.read()
    except Exception:
        return None, False
    if inten >= 100:
        meta = _parse_cube_lut_text(text, include_data=False)
        if not meta:
            return None, False
        return lut_path, meta['is1d']
    sig_raw = '{}|{}|{}|{}'.format(os.path.abspath(lut_path), getattr(st, 'st_mtime_ns', int(st.st_mtime * 1e9)), st.st_size, inten)
    digest = hashlib.sha256(sig_raw.encode('utf-8')).hexdigest()[:20]
    cache_path = os.path.join(CUSTOM_LUTS_BLENDED_DIR, '{}_{}.cube'.format(digest, inten))
    if os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0:
        meta = _parse_cube_lut_text(text, include_data=False)
        if not meta:
            return None, False
        return cache_path, meta['is1d']
    parsed = _parse_cube_lut_text(text, include_data=True)
    if not parsed:
        return None, False
    n = parsed['size']
    is_1d = parsed['is1d']
    dmin = parsed['domainMin']
    dmax = parsed['domainMax']
    triplets = parsed['triplets']
    p = inten / 100.0
    inv_p = 1.0 - p
    lines = []
    if parsed['title']:
        lines.append('TITLE "{}"'.format(parsed['title'].replace('"', '')))
    lines.append(('LUT_1D_SIZE {}' if is_1d else 'LUT_3D_SIZE {}').format(n))
    if dmin != [0.0, 0.0, 0.0]:
        lines.append('DOMAIN_MIN {:.6f} {:.6f} {:.6f}'.format(dmin[0], dmin[1], dmin[2]))
    if dmax != [1.0, 1.0, 1.0]:
        lines.append('DOMAIN_MAX {:.6f} {:.6f} {:.6f}'.format(dmax[0], dmax[1], dmax[2]))
    denom = float(max(1, n - 1))
    span_r = dmax[0] - dmin[0]
    span_g = dmax[1] - dmin[1]
    span_b = dmax[2] - dmin[2]
    if is_1d:
        for i in range(n):
            t = i / denom
            id_r = dmin[0] + span_r * t
            id_g = dmin[1] + span_g * t
            id_b = dmin[2] + span_b * t
            vr, vg, vb = triplets[i]
            lines.append('{:.6f} {:.6f} {:.6f}'.format(id_r * inv_p + vr * p, id_g * inv_p + vg * p, id_b * inv_p + vb * p))
    else:
        idx = 0
        for bi in range(n):
            id_b = dmin[2] + span_b * (bi / denom)
            for gi in range(n):
                id_g = dmin[1] + span_g * (gi / denom)
                for ri in range(n):
                    id_r = dmin[0] + span_r * (ri / denom)
                    vr, vg, vb = triplets[idx]
                    idx += 1
                    lines.append('{:.6f} {:.6f} {:.6f}'.format(id_r * inv_p + vr * p, id_g * inv_p + vg * p, id_b * inv_p + vb * p))
    os.makedirs(CUSTOM_LUTS_BLENDED_DIR, exist_ok=True)
    tmp_path = cache_path + '.tmp'
    with open(tmp_path, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + '\n')
    os.replace(tmp_path, cache_path)
    return cache_path, is_1d


def _resolve_text_asset_path(tc, text_assets_dir):
    if not text_assets_dir:
        return None
    tdir_real = os.path.realpath(text_assets_dir)
    if isinstance(tc.get('assetPath'), str) and tc['assetPath'].strip():
        cand_real = os.path.realpath(tc['assetPath'].strip())
        if cand_real.startswith(tdir_real + os.sep) and os.path.isfile(cand_real) and os.path.getsize(cand_real) > 0:
            return cand_real
    ah = tc.get('assetHash') or ''
    if not ah or not RE_SAFE_TEXT_ASSET_HASH.match(str(ah)):
        return None
    ext = '.mov' if is_kinetic_text_overlay(tc) else '.png'
    candidate = os.path.realpath(os.path.join(tdir_real, '{}{}'.format(ah, ext)))
    if not candidate.startswith(tdir_real + os.sep):
        return None
    return candidate if (os.path.isfile(candidate) and os.path.getsize(candidate) > 0) else None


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


def make_default_project(project_id, name, target_fps=24, interpolation_engine='ffmpeg', tags=None):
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
        'tags': normalize_project_tags(tags),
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
        'texts': [],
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


def _iter_regular_rel_files(root_dir):
    if not root_dir or not os.path.isdir(root_dir):
        return []
    items = []
    for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
        dirnames[:] = sorted(
            d for d in dirnames
            if d != '__MACOSX' and not d.startswith('._') and not os.path.islink(os.path.join(dirpath, d))
        )
        for fname in sorted(filenames):
            if fname == '.DS_Store' or fname.startswith('._') or fname.startswith('.tmp_'):
                continue
            full_p = os.path.join(dirpath, fname)
            if os.path.islink(full_p) or not os.path.isfile(full_p):
                continue
            rel_posix = os.path.relpath(full_p, root_dir).replace('\\', '/')
            items.append((rel_posix, full_p))
    items.sort(key=lambda pair: pair[0])
    return items


def build_project_export_zip(paths_obj, project, tmp_zip_path, full_export=False):
    normalize_project_data(project)
    used_ids = collect_used_source_ids(project)
    all_sources = project.get('sources') if isinstance(project.get('sources'), list) else []
    target_sources = all_sources if full_export else [
        s for s in all_sources if isinstance(s, dict) and s.get('id') in used_ids
    ]
    excluded_unused_count = 0 if full_export else max(0, len(all_sources) - len(target_sources))

    export_project = copy.deepcopy(project)
    export_sources = []
    used_arc_names = set()
    added_cache_files = set()
    exported_source_files_count = 0
    exported_cache_files_count = 0

    with zipfile.ZipFile(tmp_zip_path, 'w', allowZip64=True) as zf:
        if full_export:
            disk_source_rel_by_real = {}
            for rel_posix, full_p in _iter_regular_rel_files(paths_obj.get('sourcesDir')):
                _, fext = os.path.splitext(rel_posix)
                comp = zipfile.ZIP_STORED if fext.lower() in ZIP_STORED_EXTENSIONS else zipfile.ZIP_DEFLATED
                zf.write(full_p, arcname='sources/' + rel_posix, compress_type=comp)
                used_arc_names.add(rel_posix.lower())
                disk_source_rel_by_real[os.path.realpath(full_p)] = rel_posix
                exported_source_files_count += 1

            for src in target_sources:
                if not isinstance(src, dict):
                    continue
                src_copy = copy.deepcopy(src)
                src_path = src_copy.get('path')
                if src_path and os.path.isfile(str(src_path)):
                    real_p = os.path.realpath(str(src_path))
                    if real_p in disk_source_rel_by_real:
                        rel_posix = disk_source_rel_by_real[real_p]
                    else:
                        raw_leaf = os.path.basename(
                            src_copy.get('name') or str(src_path) or (str(src_copy.get('id') or 'media') + '.bin')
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
                        comp = zipfile.ZIP_STORED if clean_ext.lower() in ZIP_STORED_EXTENSIONS else zipfile.ZIP_DEFLATED
                        zf.write(str(src_path), arcname='sources/' + candidate, compress_type=comp)
                        exported_source_files_count += 1
                        rel_posix = candidate
                    src_copy['missing'] = False
                    src_copy['storageType'] = 'copied'
                    src_copy['bundlePath'] = 'sources/' + rel_posix
                    src_copy['path'] = 'sources/' + rel_posix
                else:
                    src_copy['missing'] = True
                    src_copy['storageType'] = 'copied'
                export_sources.append(src_copy)

            for rel_posix, full_p in _iter_regular_rel_files(paths_obj.get('cacheDir')):
                _, fext = os.path.splitext(rel_posix)
                comp = zipfile.ZIP_STORED if fext.lower() in ZIP_STORED_EXTENSIONS else zipfile.ZIP_DEFLATED
                zf.write(full_p, arcname='cache/' + rel_posix, compress_type=comp)
                exported_cache_files_count += 1
        else:
            for src in target_sources:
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
                    exported_source_files_count += 1
                else:
                    src_copy['missing'] = True

                src_copy['storageType'] = 'copied'
                src_copy['bundlePath'] = 'sources/' + candidate
                src_copy['path'] = 'sources/' + candidate
                src_copy.pop('interpolated48', None)
                src_copy.pop('interpolated48Engines', None)
                src_copy.pop('reversedCache', None)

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
                            if '_48fps_' in entry or '_rev_' in entry:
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
                        exported_cache_files_count += 1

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
            'fullExport': bool(full_export),
            'inUseOnly': not bool(full_export),
            'exportedSourcesCount': len(export_sources),
            'excludedUnusedSourcesCount': excluded_unused_count,
            'exportedSourceFilesCount': exported_source_files_count,
            'exportedCacheFilesCount': exported_cache_files_count,
            'excludesRenderedExports': True,
        }
        zf.writestr(
            'gcut_bundle.json',
            json.dumps(manifest, indent=2, ensure_ascii=False).encode('utf-8'),
            compress_type=zipfile.ZIP_DEFLATED,
        )
    return manifest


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


def analyze_pcm_beats(samples, sample_rate=11025):
    total_samples = len(samples)
    duration_sec = total_samples / float(sample_rate)
    if total_samples < int(sample_rate * 0.4):
        return {'beats1': [], 'beats2': [], 'bpm': 0.0, 'durationSec': round(duration_sec, 4)}

    hop = 128
    hop_rate = sample_rate / float(hop)
    n_frames = total_samples // hop
    if n_frames < 16:
        return {'beats1': [], 'beats2': [], 'bpm': 0.0, 'durationSec': round(duration_sec, 4)}

    alpha = (2.0 * math.pi * 180.0) / (sample_rate + 2.0 * math.pi * 180.0)
    lp_state = 0.0
    rms_low = [0.0] * n_frames
    rms_high = [0.0] * n_frames
    local_rms = [0.0] * n_frames
    global_max_rms = 0.0
    inv_32768 = 1.0 / 32768.0
    inv_hop = 1.0 / hop

    for f in range(n_frames):
        base = f * hop
        sum_l2 = 0.0
        sum_h2 = 0.0
        sum_x2 = 0.0
        for k in range(hop):
            x = samples[base + k] * inv_32768
            lp_state += alpha * (x - lp_state)
            low = lp_state
            high = x - low
            sum_l2 += low * low
            sum_h2 += high * high
            sum_x2 += x * x
        rms_low[f] = math.sqrt(sum_l2 * inv_hop)
        rms_high[f] = math.sqrt(sum_h2 * inv_hop)
        frame_rms = math.sqrt(sum_x2 * inv_hop)
        local_rms[f] = frame_rms
        if frame_rms > global_max_rms:
            global_max_rms = frame_rms

    if global_max_rms < 0.002:
        return {'beats1': [], 'beats2': [], 'bpm': 0.0, 'durationSec': round(duration_sec, 4)}

    flux = [0.0] * n_frames
    prev_el = 0.0
    prev_eh = 0.0
    for f in range(n_frames):
        el_val = math.log1p(50.0 * rms_low[f])
        eh_val = math.log1p(50.0 * rms_high[f])
        dl = el_val - prev_el
        dh = eh_val - prev_eh
        flux[f] = (1.35 * dl if dl > 0.0 else 0.0) + (0.85 * dh if dh > 0.0 else 0.0)
        prev_el = el_val
        prev_eh = eh_val

    pref = [0.0] * (n_frames + 1)
    for f in range(n_frames):
        pref[f + 1] = pref[f] + flux[f]

    win_half = 30
    onset = [0.0] * n_frames
    max_onset = 0.0
    for f in range(n_frames):
        lo = 0 if f - win_half < 0 else f - win_half
        hi = n_frames - 1 if f + win_half >= n_frames else f + win_half
        local_mean = (pref[hi + 1] - pref[lo]) / float(hi - lo + 1)
        val = flux[f] - local_mean
        if val > 0.0:
            onset[f] = val
            if val > max_onset:
                max_onset = val

    if max_onset < 1e-6:
        return {'beats1': [], 'beats2': [], 'bpm': 0.0, 'durationSec': round(duration_sec, 4)}

    sorted_onset = sorted(onset)
    p98 = sorted_onset[int(0.98 * (n_frames - 1))]
    norm_scale = max(p98, 0.25 * max_onset, 1e-6)
    inv_scale = 1.0 / norm_scale
    for f in range(n_frames):
        scaled = onset[f] * inv_scale
        onset[f] = 3.0 if scaled > 3.0 else scaled

    # Autocorrelation tempo estimation (60..180 BPM with Gaussian log-tempo prior at 120 BPM)
    lag_min = max(1, int(round((60.0 / 180.0) * hop_rate)))
    lag_max = min(n_frames - 2, int(round((60.0 / 60.0) * hop_rate)))
    best_period = max(1, int(round(0.5 * hop_rate)))
    best_ac = -1.0
    nonzero_idx = [f for f in range(n_frames) if onset[f] > 0.0]
    if lag_max >= lag_min:
        for lag in range(lag_min, lag_max + 1):
            bpm_cand = (60.0 * hop_rate) / float(lag)
            log_ratio = math.log2(bpm_cand / 120.0) / 0.55
            prior = math.exp(-0.5 * log_ratio * log_ratio)
            s = 0.0
            for f in nonzero_idx:
                if f >= lag:
                    s += onset[f] * onset[f - lag]
            ac_score = (prior * s) / float(max(1, n_frames - lag))
            if ac_score > best_ac:
                best_ac = ac_score
                best_period = lag

    if best_ac <= 0.0:
        return {'beats1': [], 'beats2': [], 'bpm': 0.0, 'durationSec': round(duration_sec, 4)}

    bpm = round((60.0 * hop_rate) / float(best_period), 1)
    period = float(best_period)

    # Dynamic programming beat tracker (Ellis-style)
    d_min = max(1, int(round(0.5 * period)))
    d_max = max(d_min + 1, int(round(1.5 * period)))
    lam = 8.0
    penalties = [lam * (math.log(float(d) / period) ** 2) for d in range(d_min, d_max + 1)]
    score = [0.0] * n_frames
    backptr = [-1] * n_frames

    for t in range(n_frames):
        best_prev_score = 0.0
        best_prev_idx = -1
        for offset_idx, d in enumerate(range(d_min, d_max + 1)):
            prev_t = t - d
            if prev_t < 0:
                break
            cand = score[prev_t] - penalties[offset_idx]
            if cand > best_prev_score:
                best_prev_score = cand
                best_prev_idx = prev_t
        score[t] = onset[t] + best_prev_score
        backptr[t] = best_prev_idx

    tail_start = max(0, n_frames - int(round(1.5 * period)))
    end_t = tail_start
    best_end_val = -1.0
    for t in range(tail_start, n_frames):
        v = score[t] + 1e-4 * onset[t]
        if v > best_end_val:
            best_end_val = v
            end_t = t

    raw_frames = []
    cur = end_t
    while cur >= 0:
        raw_frames.append(cur)
        cur = backptr[cur]
    raw_frames.reverse()

    rms_silence_thresh = max(0.003, 0.04 * global_max_rms)
    refined_beats = []
    min_gap_sec = 0.22
    for t in raw_frames:
        best_f = t
        best_o = onset[t]
        for j in range(max(0, t - 2), min(n_frames, t + 3)):
            if onset[j] > best_o:
                best_o = onset[j]
                best_f = j
        near_rms = max(local_rms[j] for j in range(max(0, best_f - 2), min(n_frames, best_f + 3)))
        if near_rms < rms_silence_thresh:
            continue
        t_sec = round((best_f * hop) / float(sample_rate), 4)
        if refined_beats and (t_sec - refined_beats[-1][0]) < min_gap_sec:
            if best_o > refined_beats[-1][1]:
                refined_beats[-1] = (t_sec, best_o)
        else:
            refined_beats.append((t_sec, best_o))

    beats1 = [item[0] for item in refined_beats]

    # Beats 2: Main beats + strong accents/half-beats
    mean_all = (sum(onset) / float(len(onset))) if onset else 0.0
    peak_onset = max(onset)
    accent_thresh = max(0.28 * min(1.5, peak_onset), 1.5 * mean_all)
    accent_rms_thresh = max(0.005, 0.06 * global_max_rms)

    beats2 = list(beats1)
    min_detail_gap = 0.14
    for k in range(n_frames):
        ok = onset[k]
        if ok < accent_thresh:
            continue
        is_peak = True
        for j in range(max(0, k - 4), min(n_frames, k + 5)):
            if onset[j] > ok:
                is_peak = False
                break
        if not is_peak:
            continue
        if k > 0 and onset[k - 1] == ok:
            continue
        near_rms = max(local_rms[j] for j in range(max(0, k - 2), min(n_frames, k + 3)))
        if near_rms < accent_rms_thresh:
            continue
        t_sec = round((k * hop) / float(sample_rate), 4)
        if all(abs(t_sec - existing) >= min_detail_gap for existing in beats2):
            beats2.append(t_sec)

    beats2 = sorted(set(beats2))
    return {
        'beats1': beats1,
        'beats2': beats2,
        'bpm': bpm,
        'durationSec': round(duration_sec, 4),
    }


def detect_audio_beats(file_path, cache_json_path, force=False):
    if not ffmpeg_path or not file_path or not os.path.isfile(file_path):
        return None
    st = os.stat(file_path)
    mtime_ms = round(st.st_mtime * 1000.0, 2)
    fsize = int(st.st_size)

    if not force and cache_json_path and os.path.isfile(cache_json_path):
        try:
            with open(cache_json_path, 'r', encoding='utf-8') as f:
                cached_data = json.load(f)
            if (
                isinstance(cached_data, dict)
                and cached_data.get('version') == 1
                and cached_data.get('mtimeMs') == mtime_ms
                and cached_data.get('size') == fsize
                and isinstance(cached_data.get('beats1'), list)
                and isinstance(cached_data.get('beats2'), list)
            ):
                return {
                    'beats1': cached_data['beats1'],
                    'beats2': cached_data['beats2'],
                    'bpm': float(cached_data.get('bpm') or 0.0),
                    'durationSec': float(cached_data.get('durationSec') or 0.0),
                    'cached': True,
                }
        except Exception:
            pass

    args = [
        ffmpeg_path,
        '-hide_banner',
        '-loglevel', 'error',
        '-i', file_path,
        '-vn',
        '-ac', '1',
        '-ar', '11025',
        '-f', 's16le',
        'pipe:1',
    ]
    res = subprocess.run(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=90,
        check=False,
    )
    raw = res.stdout or b''
    if res.returncode != 0:
        return None

    usable_len = (len(raw) // 2) * 2
    samples = array.array('h')
    if usable_len > 0:
        samples.frombytes(raw[:usable_len])
        if sys.byteorder != 'little':
            samples.byteswap()

    analyzed = analyze_pcm_beats(samples, sample_rate=11025)
    payload = {
        'version': 1,
        'mtimeMs': mtime_ms,
        'size': fsize,
        'beats1': analyzed['beats1'],
        'beats2': analyzed['beats2'],
        'bpm': analyzed['bpm'],
        'durationSec': analyzed['durationSec'],
    }
    if cache_json_path:
        try:
            os.makedirs(os.path.dirname(cache_json_path), exist_ok=True)
            tmp_path = cache_json_path + '.tmp'
            with open(tmp_path, 'w', encoding='utf-8') as f:
                json.dump(payload, f)
            os.replace(tmp_path, cache_json_path)
        except Exception:
            pass
    return {
        'beats1': analyzed['beats1'],
        'beats2': analyzed['beats2'],
        'bpm': analyzed['bpm'],
        'durationSec': analyzed['durationSec'],
        'cached': False,
    }


def inspect_and_cache_source(paths_obj, project_id, file_path, original_name, storage_type, existing_source_id=None):
    _, ext = os.path.splitext(original_name or file_path)
    ext = ext.lower()
    if ext in IMAGE_EXTENSIONS:
        dims = probe_image_dimensions(file_path)
        width = int(dims.get('width') or 0)
        height = int(dims.get('height') or 0)
        if width <= 0 or height <= 0:
            try:
                with open(file_path, 'rb') as pf:
                    hdr = pf.read(24)
                if len(hdr) >= 24 and hdr[:8] == b'\x89PNG\r\n\x1a\n' and hdr[12:16] == b'IHDR':
                    width = int.from_bytes(hdr[16:20], 'big')
                    height = int.from_bytes(hdr[20:24], 'big')
            except Exception:
                pass
        if width <= 0:
            width = 1920
        if height <= 0:
            height = 1080
        source_id = existing_source_id or generate_id('src', 6)
        thumb_file = source_id + '.jpg'
        thumbnail_url = None
        if generate_thumbnail(file_path, os.path.join(paths_obj['cacheDir'], thumb_file)):
            thumbnail_url = '/api/projects/{}/cache/{}'.format(project_id, thumb_file)
        else:
            thumbnail_url = '/api/projects/{}/stream/{}'.format(project_id, source_id)
        try:
            fsize = int(os.path.getsize(file_path))
        except OSError:
            fsize = 0
        return {
            'id': source_id,
            'name': original_name or os.path.basename(file_path),
            'path': file_path,
            'storageType': storage_type,
            'mediaType': 'image',
            'width': width,
            'height': height,
            'size': fsize,
            'sourceFps': FPS,
            'durationSec': 1.0,
            'totalFrames': FPS,
            'hasAudio': False,
            'sampleRate': 0,
            'channels': 0,
            'missing': False,
            'addedAt': iso_now(),
            'thumbnailUrl': thumbnail_url,
            'peaksUrl': None,
        }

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
export_chunks_manifest_lock = threading.Lock()
exports_meta_lock = threading.Lock()

_EXPORT_CHUNKS_MANIFEST_FILE = 'chunks_manifest.json'
_EXPORTS_META_FILE = '.exports_meta.json'


def _export_chunk_profile_key(out_w, out_h, out_fps, codec):
    return (int(out_w or 0), int(out_h or 0), int(out_fps or 0), str(codec or 'h264').lower())


def _read_export_chunks_manifest(chunks_dir):
    manifest_path = os.path.join(chunks_dir, _EXPORT_CHUNKS_MANIFEST_FILE)
    if not os.path.isfile(manifest_path):
        return {}
    try:
        with open(manifest_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        if isinstance(data, dict):
            return {
                str(k): v for k, v in data.items()
                if isinstance(k, str) and isinstance(v, dict)
            }
    except Exception:
        pass
    return {}


def _write_export_chunks_manifest(chunks_dir, manifest):
    os.makedirs(chunks_dir, exist_ok=True)
    manifest_path = os.path.join(chunks_dir, _EXPORT_CHUNKS_MANIFEST_FILE)
    tmp_path = os.path.join(chunks_dir, '.tmp_chunks_manifest_{}.json'.format(secrets.token_hex(4)))
    with open(tmp_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, indent=2)
    os.replace(tmp_path, manifest_path)


def _record_chunk_and_prune_old_segment(chunks_dir, chunk_info, active_plan_hashes):
    if not chunks_dir or not isinstance(chunk_info, dict):
        return 0
    fname = str(chunk_info.get('filename') or '')
    if not fname or not fname.startswith('chunk_') or not fname.endswith('.mov'):
        return 0
    active_hashes = set(str(h) for h in (active_plan_hashes or ()) if h)
    target_seg = chunk_info.get('segmentIndex')
    target_profile = _export_chunk_profile_key(
        chunk_info.get('outW'), chunk_info.get('outH'), chunk_info.get('outFps'), chunk_info.get('codec')
    )
    pruned = 0
    with export_chunks_manifest_lock:
        chunks_real = os.path.realpath(chunks_dir)
        manifest = _read_export_chunks_manifest(chunks_dir)
        manifest[fname] = chunk_info
        for old_fname in list(manifest.keys()):
            if old_fname == fname:
                continue
            old_entry = manifest.get(old_fname) or {}
            old_path = os.path.join(chunks_real, os.path.basename(old_fname))
            if not os.path.isfile(old_path) or os.path.islink(old_path):
                manifest.pop(old_fname, None)
                continue
            old_hash = str(old_entry.get('hash') or '')
            if old_hash and old_hash in active_hashes:
                continue
            old_profile = _export_chunk_profile_key(
                old_entry.get('outW'), old_entry.get('outH'), old_entry.get('outFps'), old_entry.get('codec')
            )
            if (
                target_seg is not None
                and old_entry.get('segmentIndex') == target_seg
                and old_profile == target_profile
            ):
                try:
                    rp = os.path.realpath(old_path)
                    if rp.startswith(chunks_real + os.sep) and not os.path.islink(old_path) and os.path.isfile(rp):
                        os.unlink(rp)
                        pruned += 1
                except OSError:
                    pass
                manifest.pop(old_fname, None)
        try:
            _write_export_chunks_manifest(chunks_dir, manifest)
        except Exception:
            pass
    return pruned


def _prune_obsolete_tail_chunks(chunks_dir, chunk_count, profile, active_plan_hashes):
    if not chunks_dir:
        return 0
    active_hashes = set(str(h) for h in (active_plan_hashes or ()) if h)
    target_profile = _export_chunk_profile_key(*profile)
    pruned = 0
    with export_chunks_manifest_lock:
        chunks_real = os.path.realpath(chunks_dir)
        manifest = _read_export_chunks_manifest(chunks_dir)
        dirty = False
        for old_fname in list(manifest.keys()):
            old_entry = manifest.get(old_fname) or {}
            old_path = os.path.join(chunks_real, os.path.basename(old_fname))
            if not os.path.isfile(old_path) or os.path.islink(old_path):
                manifest.pop(old_fname, None)
                dirty = True
                continue
            old_hash = str(old_entry.get('hash') or '')
            if old_hash and old_hash in active_hashes:
                continue
            old_seg = old_entry.get('segmentIndex')
            old_profile = _export_chunk_profile_key(
                old_entry.get('outW'), old_entry.get('outH'), old_entry.get('outFps'), old_entry.get('codec')
            )
            if isinstance(old_seg, int) and old_seg >= int(chunk_count) and old_profile == target_profile:
                try:
                    rp = os.path.realpath(old_path)
                    if rp.startswith(chunks_real + os.sep) and not os.path.islink(old_path) and os.path.isfile(rp):
                        os.unlink(rp)
                        pruned += 1
                except OSError:
                    pass
                manifest.pop(old_fname, None)
                dirty = True
        if dirty:
            try:
                _write_export_chunks_manifest(chunks_dir, manifest)
            except Exception:
                pass
    return pruned


def _prune_manifest_deleted_files(chunks_dir, deleted_basenames):
    if not chunks_dir or not deleted_basenames:
        return
    bset = set(os.path.basename(str(x)) for x in deleted_basenames if x)
    with export_chunks_manifest_lock:
        manifest = _read_export_chunks_manifest(chunks_dir)
        changed = False
        for k in list(manifest.keys()):
            if k in bset:
                manifest.pop(k, None)
                changed = True
        if changed:
            try:
                _write_export_chunks_manifest(chunks_dir, manifest)
            except Exception:
                pass


def _parse_probe_fps(rate_str):
    raw = str(rate_str or '').strip()
    if not raw or raw in ('0/0', 'N/A'):
        return 0.0
    if '/' in raw:
        parts = raw.split('/', 1)
        try:
            num = float(parts[0])
            den = float(parts[1])
            return num / den if den > 0 else 0.0
        except Exception:
            return 0.0
    try:
        return float(raw)
    except Exception:
        return 0.0


def _probe_export_video_meta(file_path):
    meta = {
        'timelineFrames24': 0,
        'videoFrames': 0,
        'fps': 24,
        'width': 0,
        'height': 0,
        'codec': 'h264',
        'durationSec': 0.0,
    }
    if not ffprobe_path or not file_path or not os.path.isfile(file_path):
        return meta
    try:
        args = [
            ffprobe_path, '-v', 'error',
            '-select_streams', 'v:0',
            '-show_entries', 'stream=nb_frames,r_frame_rate,avg_frame_rate,width,height,codec_name,duration',
            '-show_entries', 'format=duration',
            '-of', 'json',
            file_path,
        ]
        res = subprocess.run(
            args,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=20,
            check=False,
        )
        if res.returncode != 0:
            return meta
        data = json.loads(res.stdout.decode('utf-8', errors='replace') or '{}')
        streams = data.get('streams') if isinstance(data.get('streams'), list) else []
        fmt = data.get('format') if isinstance(data.get('format'), dict) else {}
        vs = streams[0] if streams else {}
        fps_raw = _parse_probe_fps(vs.get('r_frame_rate')) or _parse_probe_fps(vs.get('avg_frame_rate'))
        if 47.0 <= fps_raw <= 49.0:
            fps_int = 48
        elif 23.0 <= fps_raw <= 25.0:
            fps_int = 24
        elif fps_raw > 0:
            fps_int = max(1, js_round(fps_raw))
        else:
            fps_int = 24
        width = max(0, js_round(to_number(vs.get('width'), 0)))
        height = max(0, js_round(to_number(vs.get('height'), 0)))
        cname = str(vs.get('codec_name') or '').lower()
        codec = 'h265' if ('hevc' in cname or '265' in cname) else 'h264'
        dur_sec = max(0.0, to_number(vs.get('duration'), 0.0) or to_number(fmt.get('duration'), 0.0))
        nb_frames = 0
        raw_nb = str(vs.get('nb_frames') or '').strip()
        if raw_nb and raw_nb.isdigit():
            nb_frames = int(raw_nb)
        video_frames = nb_frames if nb_frames > 0 else (max(0, js_round(dur_sec * fps_int)) if dur_sec > 0 else 0)
        if 47 <= fps_int <= 49:
            tl_frames_24 = js_round(video_frames / 2.0)
        elif 23 <= fps_int <= 25:
            tl_frames_24 = video_frames
        else:
            tl_frames_24 = max(0, js_round(dur_sec * float(FPS)))
        meta.update({
            'timelineFrames24': int(tl_frames_24),
            'videoFrames': int(video_frames),
            'fps': int(fps_int),
            'width': int(width),
            'height': int(height),
            'codec': codec,
            'durationSec': round(dur_sec, 3),
        })
    except Exception:
        pass
    return meta


def _read_exports_meta(exports_dir):
    meta_path = os.path.join(exports_dir, _EXPORTS_META_FILE)
    if not os.path.isfile(meta_path):
        return {}
    try:
        with open(meta_path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        if isinstance(data, dict):
            return {
                str(k): v for k, v in data.items()
                if isinstance(k, str) and isinstance(v, dict)
            }
    except Exception:
        pass
    return {}


def _write_exports_meta(exports_dir, meta_map):
    os.makedirs(exports_dir, exist_ok=True)
    meta_path = os.path.join(exports_dir, _EXPORTS_META_FILE)
    tmp_path = os.path.join(exports_dir, '.tmp_exports_meta_{}.json'.format(secrets.token_hex(4)))
    with open(tmp_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(meta_map, f, indent=2)
    os.replace(tmp_path, meta_path)


def _record_export_meta(exports_dir, filename, meta_fields):
    if not exports_dir or not filename:
        return
    fname = os.path.basename(filename)
    full_p = os.path.join(exports_dir, fname)
    try:
        st = os.stat(full_p)
        size = int(st.st_size)
        mtime_ms = round(st.st_mtime * 1000.0)
    except OSError:
        return
    entry = dict(meta_fields or {})
    entry['size'] = size
    entry['mtimeMs'] = mtime_ms
    with exports_meta_lock:
        meta_map = _read_exports_meta(exports_dir)
        meta_map[fname] = entry
        try:
            _write_exports_meta(exports_dir, meta_map)
        except Exception:
            pass


def _delete_export_meta(exports_dir, filenames):
    if not exports_dir or not filenames:
        return
    bset = set(os.path.basename(str(x)) for x in filenames if x)
    with exports_meta_lock:
        meta_map = _read_exports_meta(exports_dir)
        changed = False
        for k in list(meta_map.keys()):
            if k in bset:
                meta_map.pop(k, None)
                changed = True
        if changed:
            try:
                _write_exports_meta(exports_dir, meta_map)
            except Exception:
                pass


def _get_or_probe_export_meta(exports_dir, filename, st):
    fname = os.path.basename(filename)
    size = int(st.st_size)
    mtime_ms = round(st.st_mtime * 1000.0)
    with exports_meta_lock:
        meta_map = _read_exports_meta(exports_dir)
        cached = meta_map.get(fname)
        if (
            isinstance(cached, dict)
            and int(cached.get('size') or -1) == size
            and round(to_number(cached.get('mtimeMs'), -1)) == mtime_ms
            and int(cached.get('timelineFrames24') or 0) > 0
        ):
            return cached
    probed = _probe_export_video_meta(os.path.join(exports_dir, fname))
    _record_export_meta(exports_dir, fname, probed)
    probed['size'] = size
    probed['mtimeMs'] = mtime_ms
    return probed


def _build_audio_only_export_pipeline(
    project, paths_obj, options, total_track1_frames, total_video_seconds,
    audio_jobs, audio_bitrate, out_filename, out_path, target_fps, interp_engine
):
    exports_dir = paths_obj['exportsDir']
    exports_real = os.path.realpath(exports_dir)
    base_name = os.path.basename(str(options.get('baseExportFilename') or '').strip())
    if not base_name or base_name.startswith('.') or not base_name.lower().endswith('.mp4'):
        raise ValueError('Select a valid exported MP4 video from History for audio-only export.')
    base_path = os.path.realpath(os.path.join(exports_real, base_name))
    if not base_path.startswith(exports_real + os.sep) or not os.path.isfile(base_path):
        raise ValueError('Selected base History video was not found: {}'.format(base_name))
    base_st = os.stat(base_path)
    base_meta = _get_or_probe_export_meta(exports_dir, base_name, base_st)
    base_frames = int(base_meta.get('timelineFrames24') or 0)
    if base_frames != int(total_track1_frames):
        raise ValueError(
            'Selected History video length ({}f) does not match current timeline ({}f).'.format(
                base_frames, int(total_track1_frames)
            )
        )

    if os.path.realpath(out_path) == base_path:
        stem, ext = os.path.splitext(out_filename)
        out_filename = '{}_audio{}'.format(stem, ext or '.mp4')
        out_path = os.path.join(exports_dir, out_filename)

    codec_tag_args = ['-tag:v', 'hvc1'] if base_meta.get('codec') == 'h265' else []
    samples_per_frame = js_round(SAMPLE_RATE / float(FPS))
    total_samples = max(1, int(total_track1_frames) * samples_per_frame)

    filter_script_path = None
    if len(audio_jobs) == 0:
        ffmpeg_args = [
            '-y', '-hide_banner',
            '-i', base_path,
            '-map', '0:v:0', '-c:v', 'copy',
        ] + codec_tag_args + [
            '-an',
            '-movflags', '+faststart',
            out_path,
        ]
    else:
        unique_audio_paths = []
        audio_input_idx_by_path = {}
        audio_use_counts = {}
        a_entries = []
        for aj in audio_jobs:
            sp = aj['source']['path']
            if sp not in audio_input_idx_by_path:
                audio_input_idx_by_path[sp] = 1 + len(unique_audio_paths)
                unique_audio_paths.append(sp)
            idx = audio_input_idx_by_path[sp]
            audio_use_counts[idx] = audio_use_counts.get(idx, 0) + 1
            a_entries.append({**aj, 'audioInputIdx': idx})

        filter_lines = []
        next_pad_cursor = {}
        for idx, count in audio_use_counts.items():
            if count > 1:
                outs = ''.join('[a_in_{}_{}]'.format(idx, k) for k in range(count))
                filter_lines.append('[{}:a]asplit={}{}'.format(idx, count, outs))
                next_pad_cursor[idx] = 0

        a_seg_pads = []
        for j, aj in enumerate(a_entries):
            idx = aj['audioInputIdx']
            if audio_use_counts[idx] > 1:
                cur = next_pad_cursor[idx]
                next_pad_cursor[idx] = cur + 1
                in_pad = '[a_in_{}_{}]'.format(idx, cur)
            else:
                in_pad = '[{}:a]'.format(idx)
            out_pad = '[aseg_{}]'.format(j)
            raw_sp = to_number(aj.get('speed'), 1.0)
            sp = raw_sp if raw_sp > 0 else 1.0
            start_sample = js_round((aj['inFrame'] / float(FPS)) * SAMPLE_RATE)
            end_sample = max(start_sample + 1, js_round((aj['outFrame'] / float(FPS)) * SAMPLE_RATE))
            clip_dur_sec = (aj['outFrame'] - aj['inFrame']) / float(FPS * sp)
            fade_in = min(aj['fadeInSec'], clip_dur_sec)
            fade_out = min(aj['fadeOutSec'], max(0.0, clip_dur_sec - fade_in))
            raw_start_frame = aj.get('timelineStartFrame', 0)

            pre_parts = [
                'aresample={}'.format(SAMPLE_RATE),
                'aformat=sample_fmts=fltp:channel_layouts=stereo',
                'atrim=start_sample={}:end_sample={}'.format(start_sample, end_sample),
                'asetpts=PTS-STARTPTS',
            ]
            if aj.get('mirrored'):
                pre_parts.append('pan=stereo|c0=c1|c1=c0')
            if aj['reversed']:
                pre_parts.extend(['areverse', 'asetpts=PTS-STARTPTS'])
            if abs(sp - 1.0) > 1e-4:
                atempo_chain = build_atempo_chain(sp)
                if atempo_chain:
                    pre_parts.append(atempo_chain)
            post_parts = []
            if abs(aj['volume'] - 1.0) > 1e-4:
                post_parts.append('volume={:.3f}'.format(aj['volume']))
            if fade_in > 0.001:
                post_parts.append('afade=t=in:st=0:d={:.3f}'.format(fade_in))
            if fade_out > 0.001:
                fade_out_start = max(0.0, clip_dur_sec - fade_out)
                post_parts.append('afade=t=out:st={:.3f}:d={:.3f}'.format(fade_out_start, fade_out))
            if raw_start_frame < 0:
                skip_samples = (-raw_start_frame) * samples_per_frame
                post_parts.extend(['atrim=start_sample={}'.format(skip_samples), 'asetpts=PTS-STARTPTS'])
            elif raw_start_frame > 0:
                delay_samples = raw_start_frame * samples_per_frame
                if delay_samples > 0:
                    post_parts.append('adelay={}S|{}S'.format(delay_samples, delay_samples))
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
                    post_parts.append("volume=0:enable='{}'".format('+'.join(mute_exprs)))
            _append_audio_fx_filter_chain(
                in_pad,
                pre_parts,
                normalize_audio_fx_list(aj.get('audioFx')),
                post_parts,
                out_pad,
                'afxao_{}'.format(j),
                filter_lines,
            )
            a_seg_pads.append(out_pad)

        if len(a_seg_pads) > 1:
            filter_lines.append(
                '{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,'
                'alimiter=limit=0.98:level=disabled,'
                'apad=whole_len={ts},atrim=start_sample=0:end_sample={ts},asetpts=PTS-STARTPTS[aout]'.format(
                    ''.join(a_seg_pads), len(a_seg_pads), ts=total_samples
                )
            )
        else:
            filter_lines.append(
                '{}alimiter=limit=0.98:level=disabled,'
                'apad=whole_len={ts},atrim=start_sample=0:end_sample={ts},asetpts=PTS-STARTPTS[aout]'.format(
                    a_seg_pads[0], ts=total_samples
                )
            )

        filter_complex = ';'.join(filter_lines)
        ffmpeg_args = ['-y', '-hide_banner', '-i', base_path]
        for media_path in unique_audio_paths:
            ffmpeg_args.extend(['-i', media_path])
        if len(filter_complex) > 24000:
            os.makedirs(exports_dir, exist_ok=True)
            filter_script_path = os.path.join(exports_dir, '.filter_audio_{}.txt'.format(int(time.time() * 1000)))
            with open(filter_script_path, 'w', encoding='utf-8', newline='\n') as f:
                f.write(filter_complex)
            ffmpeg_args.extend([get_ffmpeg_filter_complex_file_flag(), filter_script_path])
        else:
            ffmpeg_args.extend(['-filter_complex', filter_complex])
        ffmpeg_args.extend(['-map', '0:v:0', '-c:v', 'copy'])
        ffmpeg_args.extend(codec_tag_args)
        ffmpeg_args.extend([
            '-map', '[aout]', '-c:a', 'aac',
            '-ar', str(SAMPLE_RATE), '-ac', '2', '-b:a', audio_bitrate,
            '-movflags', '+faststart',
            out_path,
        ])

    return {
        'chunked': False,
        'audioOnly': True,
        'baseExportFilename': base_name,
        'baseMeta': base_meta,
        'chunkCount': 0,
        'ffmpegArgs': ffmpeg_args,
        'outFilename': out_filename,
        'outPath': out_path,
        'totalVideoSeconds': total_video_seconds,
        'filterScriptPath': filter_script_path,
        'encoderUsed': 'copy (video) + aac',
        'targetFps': int(base_meta.get('fps') or target_fps),
        'interpolationEngine': interp_engine,
        'timelineFrames24': int(total_track1_frames),
        'outW': int(base_meta.get('width') or 0),
        'outH': int(base_meta.get('height') or 0),
        'codec': base_meta.get('codec') or 'h264',
        'rifeTasks': [],
        'aiMorphTasks': [],
        'pathsObj': paths_obj,
    }
export_jobs = {}
export_job_runtime = {}


class _ExportCancelledError(Exception):
    pass


def _terminate_process_gracefully(proc):
    if proc is None:
        return
    try:
        if proc.poll() is not None:
            return
        proc.terminate()
    except Exception:
        return

    def _force_kill():
        try:
            if proc.poll() is None:
                proc.kill()
        except Exception:
            pass

    t = threading.Timer(1.5, _force_kill)
    t.daemon = True
    t.start()


def _unregister_export_job_proc(job_id, proc=None):
    if not job_id:
        return
    with export_jobs_lock:
        rt = export_job_runtime.get(job_id)
        if rt is not None and (proc is None or rt.get('proc') is proc):
            rt['proc'] = None


def _register_and_check_cancel_proc(job_id, proc, cancel_event):
    if job_id:
        with export_jobs_lock:
            rt = export_job_runtime.get(job_id)
            if rt is not None:
                rt['proc'] = proc
    if cancel_event is not None and cancel_event.is_set():
        _terminate_process_gracefully(proc)
        raise _ExportCancelledError('Export cancelled by user')


def _run_cancellable_capture(args, timeout_sec=600, cancel_event=None, job_id=None):
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('Export cancelled by user')
    proc = subprocess.Popen(
        args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    _register_and_check_cancel_proc(job_id, proc, cancel_event)
    try:
        stdout_b, stderr_b = proc.communicate(timeout=timeout_sec)
    except subprocess.TimeoutExpired:
        _terminate_process_gracefully(proc)
        try:
            proc.communicate(timeout=5)
        except Exception:
            pass
        _unregister_export_job_proc(job_id, proc)
        raise
    _unregister_export_job_proc(job_id, proc)
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('Export cancelled by user')
    return _CapturedProcResult(proc.returncode, stdout_b, stderr_b)


class _CapturedProcResult:
    def __init__(self, returncode, stdout, stderr):
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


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


def get_export_chunk_target_seconds():
    raw = str(os.environ.get('GCUT_EXPORT_CHUNK_SECONDS') or '').strip()
    if raw:
        try:
            v = float(raw)
            if v >= 2.0:
                return v
        except Exception:
            pass
    return DEFAULT_EXPORT_CHUNK_SECONDS


def get_export_chunk_max_clips():
    raw = str(os.environ.get('GCUT_EXPORT_CHUNK_MAX_CLIPS') or '').strip()
    if raw:
        try:
            v = int(raw)
            if v >= 2:
                return v
        except Exception:
            pass
    return DEFAULT_EXPORT_CHUNK_MAX_CLIPS


def _get_file_stat_sig(file_path):
    try:
        st = os.stat(str(file_path))
        return [int(st.st_size), int(getattr(st, 'st_mtime_ns', int(st.st_mtime * 1e9)))]
    except Exception:
        return None


def _format_ffmpeg_concat_line(file_path):
    abs_p = os.path.abspath(str(file_path))
    if os.name == 'nt':
        abs_p = abs_p.replace('\\', '/')
    escaped = abs_p.replace("'", "'\\''")
    return "file '{}'\n".format(escaped)


def _split_resolved_clip_at_body_frame(clip, split_local_frame):
    dur = clip['durationFrames']
    left_tf = clip.get('leftTransitionFrames', 0)
    right_tf = clip.get('rightTransitionFrames', 0)
    se_r = int(clip['startEdgeFade']['rampFrames']) if isinstance(clip.get('startEdgeFade'), dict) else 0
    ee_r = int(clip['endEdgeFade']['rampFrames']) if isinstance(clip.get('endEdgeFade'), dict) else 0
    left_guard = max(left_tf, se_r)
    right_guard = max(right_tf, ee_r)
    if not (left_guard < split_local_frame < dur - right_guard):
        raise ValueError(
            'Cannot split clip inside transition or out of bounds ({} vs [{}..{}])'.format(
                split_local_frame, left_guard, dur - right_guard
            )
        )
    left_clip = dict(clip)
    right_clip = dict(clip)

    if abs(clip['speed'] - 1.0) <= 1e-4 and not clip.get('needsInlineMinterpolate') and clip.get('postTrimStart') is None:
        in_f = clip['inFrame']
        out_f = clip['outFrame']
        if clip.get('reversed'):
            mid_f = out_f - split_local_frame
            left_clip['inFrame'] = mid_f
            left_clip['outFrame'] = out_f
            right_clip['inFrame'] = in_f
            right_clip['outFrame'] = mid_f
        else:
            mid_f = in_f + split_local_frame
            left_clip['inFrame'] = in_f
            left_clip['outFrame'] = mid_f
            right_clip['inFrame'] = mid_f
            right_clip['outFrame'] = out_f
    else:
        orig_dur = clip.get('origDurationFrames') or dur
        base_start = clip.get('postTrimStart') or 0
        base_end = clip.get('postTrimEnd') or orig_dur
        left_clip['origDurationFrames'] = orig_dur
        left_clip['postTrimStart'] = base_start
        left_clip['postTrimEnd'] = base_start + split_local_frame
        right_clip['origDurationFrames'] = orig_dur
        right_clip['postTrimStart'] = base_start + split_local_frame
        right_clip['postTrimEnd'] = base_end

    left_clip['durationFrames'] = split_local_frame
    left_clip['rightTransitionFrames'] = 0
    left_clip['endEdgeFade'] = None

    right_clip['timelineStartFrame'] = clip['timelineStartFrame'] + split_local_frame
    right_clip['durationFrames'] = dur - split_local_frame
    right_clip['leftTransitionFrames'] = 0
    right_clip['startEdgeFade'] = None

    return left_clip, right_clip


def _partition_track1_into_chunks(t1_resolved, junction_transitions, target_frames, grace_frames, max_clips):
    if not t1_resolved:
        return []
    work_clips = [dict(c) for c in t1_resolved]
    work_trans = [dict(t) if t else None for t in junction_transitions]
    max_span = target_frames + grace_frames

    chunks = []
    start_idx = 0
    while start_idx < len(work_clips):
        chunk_start_frame = work_clips[start_idx]['timelineStartFrame']
        best_clean_end = None
        grace_clean_end = None
        overflow_idx = None

        for i in range(start_idx, len(work_clips)):
            c = work_clips[i]
            clip_end = c['timelineStartFrame'] + c['durationFrames']
            span = clip_end - chunk_start_frame
            cnt = i - start_idx + 1
            is_last = i == len(work_clips) - 1
            has_trans_right = (not is_last) and (work_trans[i] is not None)

            if span <= target_frames and cnt <= max_clips:
                if not has_trans_right:
                    best_clean_end = i
            elif span <= max_span and cnt <= max_clips:
                if not has_trans_right:
                    if grace_clean_end is None:
                        grace_clean_end = i
                    else:
                        prev_end = work_clips[grace_clean_end]['timelineStartFrame'] + work_clips[grace_clean_end]['durationFrames']
                        if abs(span - target_frames) < abs((prev_end - chunk_start_frame) - target_frames):
                            grace_clean_end = i
            else:
                overflow_idx = i
                break

        chosen_end = best_clean_end if best_clean_end is not None else grace_clean_end

        if chosen_end is None:
            if overflow_idx is not None:
                c = work_clips[overflow_idx]
                c_start = c['timelineStartFrame']
                c_end = c_start + c['durationFrames']
                # If clip count exceeded max_clips or a transition chain exceeded max_span, split inside a safe clip body
                split_candidate_idx = overflow_idx
                c_cand = work_clips[split_candidate_idx]
                c_se = int(c_cand['startEdgeFade']['rampFrames']) if isinstance(c_cand.get('startEdgeFade'), dict) else 0
                c_ee = int(c_cand['endEdgeFade']['rampFrames']) if isinstance(c_cand.get('endEdgeFade'), dict) else 0
                left_min = c_cand['timelineStartFrame'] + max(c_cand.get('leftTransitionFrames', 0), c_se) + 1
                right_max = c_cand['timelineStartFrame'] + c_cand['durationFrames'] - max(c_cand.get('rightTransitionFrames', 0), c_ee) - 1

                if split_candidate_idx > start_idx and (overflow_idx - start_idx) > 0 and right_max < left_min:
                    # Try previous clip if overflow clip itself cannot split internally
                    for back_idx in range(overflow_idx - 1, start_idx - 1, -1):
                        cb = work_clips[back_idx]
                        cb_se = int(cb['startEdgeFade']['rampFrames']) if isinstance(cb.get('startEdgeFade'), dict) else 0
                        cb_ee = int(cb['endEdgeFade']['rampFrames']) if isinstance(cb.get('endEdgeFade'), dict) else 0
                        lm = cb['timelineStartFrame'] + max(cb.get('leftTransitionFrames', 0), cb_se) + 1
                        rm = cb['timelineStartFrame'] + cb['durationFrames'] - max(cb.get('rightTransitionFrames', 0), cb_ee) - 1
                        if lm <= rm:
                            split_candidate_idx = back_idx
                            c_cand = cb
                            left_min = lm
                            right_max = rm
                            break

                if left_min <= right_max:
                    desired_global = chunk_start_frame + target_frames
                    split_global = max(left_min, min(right_max, desired_global))
                    split_local = split_global - c_cand['timelineStartFrame']
                    left_clip, right_clip = _split_resolved_clip_at_body_frame(c_cand, split_local)
                    work_clips[split_candidate_idx:split_candidate_idx + 1] = [left_clip, right_clip]
                    work_trans.insert(split_candidate_idx, None)
                    chosen_end = split_candidate_idx
                else:
                    # Fallback: include overflow clip atomically if no clip body is splittable
                    chosen_end = overflow_idx
                    while chosen_end < len(work_clips) - 1 and work_trans[chosen_end] is not None:
                        chosen_end += 1
            else:
                chosen_end = len(work_clips) - 1

        chunk_clips = []
        for idx in range(start_idx, chosen_end + 1):
            cc = dict(work_clips[idx])
            cc['localStartFrame'] = cc['timelineStartFrame'] - chunk_start_frame
            chunk_clips.append(cc)
        chunk_trans = [work_trans[idx] for idx in range(start_idx, chosen_end)]
        last_c = work_clips[chosen_end]
        chunk_end_frame = last_c['timelineStartFrame'] + last_c['durationFrames']
        chunks.append({
            'index': len(chunks),
            'clips': chunk_clips,
            'junctionTransitions': chunk_trans,
            'startFrame': chunk_start_frame,
            'endFrame': chunk_end_frame,
            'durationFrames': max(1, chunk_end_frame - chunk_start_frame),
        })
        start_idx = chosen_end + 1

    return chunks


def _slice_audio_jobs_for_window(audio_jobs, window_start_frame, window_end_frame):
    chunk_frames = max(1, window_end_frame - window_start_frame)
    samples_per_frame = SAMPLE_RATE // FPS
    sliced = []
    for aj in audio_jobs:
        sp = to_number(aj.get('speed'), 1.0)
        sp = sp if sp > 0 else 1.0
        clip_total_samples = max(
            1,
            js_round(((aj['outFrame'] - aj['inFrame']) / float(FPS * sp)) * SAMPLE_RATE),
        )
        local_start = aj['timelineStartFrame'] - window_start_frame
        if local_start >= chunk_frames:
            continue
        if local_start < 0:
            skip_samples = (-local_start) * samples_per_frame
            if skip_samples >= clip_total_samples:
                continue

        local_aj = dict(aj)
        local_aj['localStartFrame'] = local_start
        ff_bounds = aj.get('ffBounds')
        if isinstance(ff_bounds, dict):
            mb = ff_bounds.get('muteBeforeFrame')
            ma = ff_bounds.get('muteAfterFrame')
            mb_loc = (mb - window_start_frame) if mb is not None else None
            ma_loc = (ma - window_start_frame) if ma is not None else None
            new_mb = mb_loc if (mb_loc is not None and mb_loc > 0) else None
            new_ma = ma_loc if (ma_loc is not None and ma_loc < chunk_frames) else None
            if new_mb is not None or new_ma is not None:
                local_aj['ffBounds'] = {
                    'muteBeforeFrame': max(0, min(chunk_frames, new_mb)) if new_mb is not None else None,
                    'muteAfterFrame': max(0, min(chunk_frames, new_ma)) if new_ma is not None else None,
                }
            else:
                local_aj['ffBounds'] = None
        sliced.append(local_aj)
    return sliced


def _slice_filters_for_window(norm_filters, window_start_frame, window_end_frame):
    chunk_frames = max(1, window_end_frame - window_start_frame)
    local_filters = []
    for flt in norm_filters:
        op = flt.get('opacity', 100)
        if op <= 0:
            continue
        s_f = max(0, flt['startFrame'] - window_start_frame)
        e_f = min(chunk_frames, (flt['startFrame'] + flt['durationFrames']) - window_start_frame)
        if e_f <= s_f:
            continue
        local_filters.append({
            'type': flt['type'],
            'opacity': op,
            'startFrame': s_f,
            'endFrame': e_f,
            'origStartFrame': flt['startFrame'] - window_start_frame,
            'origDurationFrames': max(1, flt['durationFrames']),
        })
    return local_filters


def _slice_texts_for_window(norm_texts, window_start_frame, window_end_frame, text_assets_dir=None, out_w=1920, out_h=1080, out_fps=24):
    chunk_frames = max(1, window_end_frame - window_start_frame)
    local_texts = []
    for tc in (norm_texts or []):
        if float(tc.get('opacity', 1.0)) <= 0.001:
            continue
        s_raw = tc['startFrame']
        e_raw = tc['startFrame'] + tc['durationFrames']
        s_f = max(0, s_raw - window_start_frame)
        e_f = min(chunk_frames, e_raw - window_start_frame)
        if e_f <= s_f:
            continue
        item = dict(tc)
        item['startFrame'] = s_f
        item['endFrame'] = e_f
        item['origStartFrame'] = s_raw - window_start_frame
        item['origDurationFrames'] = max(2, tc['durationFrames'])
        resolved_path = _resolve_text_asset_path(tc, text_assets_dir)
        if resolved_path:
            item['assetPath'] = resolved_path
        item['sigKey'] = compute_text_asset_key_server(tc, out_w, out_h, out_fps)
        local_texts.append(item)
    return local_texts


def _compute_export_chunk_hash(encoding_sig, chunk_duration_frames, chunk_clips, chunk_transitions, local_filters, local_audio_jobs, local_texts=None):
    video_sig = []
    for c in chunk_clips:
        src = c['source']
        src_path = src.get('path') or ''
        video_sig.append({
            'sourcePath': os.path.abspath(str(src_path)) if src_path else '',
            'sourceStat': _get_file_stat_sig(src_path),
            'inFrame': c['inFrame'],
            'outFrame': c['outFrame'],
            'speed': round(float(c['speed']), 6),
            'reversed': bool(c.get('reversed')),
            'mirrored': bool(c.get('mirrored')),
            **normalize_clip_color_fields(c),
            'lutStat': _get_file_stat_sig(_resolve_custom_lut_path(c.get('lutFile'))),
            'durationFrames': c['durationFrames'],
            'origDurationFrames': c.get('origDurationFrames'),
            'postTrimStart': c.get('postTrimStart'),
            'postTrimEnd': c.get('postTrimEnd'),
            'leftTransitionFrames': c.get('leftTransitionFrames', 0),
            'rightTransitionFrames': c.get('rightTransitionFrames', 0),
            'startEdgeFade': c.get('startEdgeFade'),
            'endEdgeFade': c.get('endEdgeFade'),
            'videoInputIs48': bool(c.get('videoInputIs48')),
            'needsInlineMinterpolate': bool(c.get('needsInlineMinterpolate')),
            'effectiveInterpEngine': c.get('effectiveInterpEngine'),
            'videoInputPath': os.path.abspath(str(c.get('videoInputPath') or '')) if c.get('videoInputPath') else '',
            'activeVersionId': get_source_active_version_id(src),
            'sourceWidth': int(to_number(src.get('width'), 0)),
            'sourceHeight': int(to_number(src.get('height'), 0)),
            'isImage': src.get('mediaType') == 'image',
        })

    trans_sig = [
        (
            {
                'type': t['type'],
                'rampFrames': t['rampFrames'],
                'morphEngine': normalize_morph_engine(t.get('morphEngine')),
                'upscaleMode': normalize_morph_upscale_mode(t.get('upscaleMode')),
                'bridgeHash': t.get('bridgeHash') or '',
            }
            if t and t.get('type') == 'ai_morph'
            else ({'type': t['type'], 'rampFrames': t['rampFrames']} if t else None)
        )
        for t in chunk_transitions
    ]

    filters_sig = [
        {
            'type': f['type'],
            'opacity': f['opacity'],
            'startFrame': f['startFrame'],
            'endFrame': f['endFrame'],
            'origStartFrame': f.get('origStartFrame', f['startFrame']),
            'origDurationFrames': f.get('origDurationFrames', max(1, f['endFrame'] - f['startFrame'])),
        }
        for f in local_filters
    ]

    audio_sig = []
    for aj in local_audio_jobs:
        src = aj['source']
        src_path = src.get('path') or ''
        audio_sig.append({
            'sourcePath': os.path.abspath(str(src_path)) if src_path else '',
            'sourceStat': _get_file_stat_sig(src_path),
            'inFrame': aj['inFrame'],
            'outFrame': aj['outFrame'],
            'speed': round(float(aj['speed']), 6),
            'reversed': bool(aj.get('reversed')),
            'mirrored': bool(aj.get('mirrored')),
            'volume': round(float(aj['volume']), 4),
            'fadeInSec': round(float(aj['fadeInSec']), 4),
            'fadeOutSec': round(float(aj['fadeOutSec']), 4),
            'localStartFrame': aj.get('localStartFrame', aj.get('timelineStartFrame', 0)),
            'ffBounds': aj.get('ffBounds'),
            'audioFx': normalize_audio_fx_list(aj.get('audioFx')),
        })

    texts_sig = []
    for tc in (local_texts or []):
        ap = tc.get('assetPath') or ''
        texts_sig.append({
            'sigKey': tc.get('sigKey') or '',
            'assetHash': tc.get('assetHash') or '',
            'assetStat': _get_file_stat_sig(ap) if ap else None,
            'layer': tc.get('layer') or 'above_fx',
            'animIn': tc.get('animIn') or 'none',
            'animOut': tc.get('animOut') or 'none',
            'animInFrames': tc.get('animInFrames', 0),
            'animOutFrames': tc.get('animOutFrames', 0),
            'startFrame': tc['startFrame'],
            'endFrame': tc['endFrame'],
            'origStartFrame': tc.get('origStartFrame', tc['startFrame']),
            'origDurationFrames': tc.get('origDurationFrames', max(2, tc['endFrame'] - tc['startFrame'])),
            'dimBackdrop': tc.get('dimBackdrop', 0),
        })

    payload = {
        'encoding': encoding_sig,
        'durationFrames': chunk_duration_frames,
        'clips': video_sig,
        'transitions': trans_sig,
        'filters': filters_sig,
        'audio': audio_sig,
        'texts': texts_sig,
    }
    raw = json.dumps(payload, sort_keys=True, separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()[:24]


def _build_segment_ffmpeg_spec(
    chunk_clips,
    chunk_transitions,
    local_filters,
    local_audio_jobs,
    chunk_duration_frames,
    project_has_audio,
    out_w,
    out_h,
    out_fps,
    fps_mult,
    video_codec_args,
    audio_bitrate,
    mode='final_mp4',
    local_texts=None,
):
    samples_per_frame = SAMPLE_RATE // FPS
    chunk_samples = max(1, chunk_duration_frames * samples_per_frame)
    chunk_seconds = chunk_duration_frames / float(FPS)

    unique_inputs = []
    input_index_by_key = {}

    def ensure_input(source_id, media_path, is_image=False, image_dur_sec=0.0):
        key = (source_id, media_path)
        if key not in input_index_by_key:
            input_index_by_key[key] = len(unique_inputs)
            unique_inputs.append({
                'path': media_path,
                'isImage': bool(is_image),
                'imageDurSec': float(image_dur_sec) if is_image else 0.0,
            })
        else:
            idx_existing = input_index_by_key[key]
            if is_image:
                unique_inputs[idx_existing]['isImage'] = True
                if image_dur_sec > unique_inputs[idx_existing]['imageDurSec']:
                    unique_inputs[idx_existing]['imageDurSec'] = float(image_dur_sec)
        return input_index_by_key[key]

    video_use_count = {}
    audio_use_count = {}

    v_entries = []
    for item in chunk_clips:
        c_copy = dict(item)
        is_img = (c_copy.get('source') or {}).get('mediaType') == 'image'
        img_dur = (max(1, int(c_copy.get('origDurationFrames') or c_copy['durationFrames'])) * fps_mult + 4) / float(out_fps) if is_img else 0.0
        idx = ensure_input(c_copy['source']['id'], c_copy['videoInputPath'], is_image=is_img, image_dur_sec=img_dur)
        c_copy['videoInputIdx'] = idx
        c_copy['isImageClip'] = is_img
        video_use_count[idx] = video_use_count.get(idx, 0) + 1
        v_entries.append(c_copy)

    a_entries = []
    for aj in local_audio_jobs:
        aj_copy = dict(aj)
        idx = ensure_input(aj_copy['source']['id'], aj_copy['source']['path'])
        aj_copy['audioInputIdx'] = idx
        audio_use_count[idx] = audio_use_count.get(idx, 0) + 1
        a_entries.append(aj_copy)

    t_entries = []
    for t in chunk_transitions:
        if t and t.get('type') == 'ai_morph':
            t_copy = dict(t)
            b_path = t_copy.get('bridgeVideoPath') or ''
            b_hash = t_copy.get('bridgeHash') or b_path
            idx = ensure_input('bridge::' + b_hash, b_path)
            t_copy['bridgeInputIdx'] = idx
            video_use_count[idx] = video_use_count.get(idx, 0) + 1
            t_entries.append(t_copy)
        else:
            t_entries.append(t)

    txt_entries = []
    for tc in (local_texts or []):
        ap = tc.get('assetPath') or ''
        if not ap or not os.path.isfile(ap):
            continue
        tc_copy = dict(tc)
        ah_key = tc_copy.get('assetHash') or ap
        idx = ensure_input('text::' + str(ah_key), ap)
        tc_copy['textInputIdx'] = idx
        video_use_count[idx] = video_use_count.get(idx, 0) + 1
        txt_entries.append(tc_copy)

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

    for i, clip in enumerate(v_entries):
        idx = clip['videoInputIdx']
        in_pad = next_video_pad(idx)
        is_img_clip = bool(clip.get('isImageClip'))
        if is_img_clip:
            parts = ['fps={}'.format(out_fps), 'setpts=PTS-STARTPTS']
            if clip['mirrored']:
                parts.append('hflip')
        else:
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

        parts.extend(_build_clip_grade_vf_parts(clip, include_mirror=False))

        dur_out = clip['durationFrames'] * fps_mult
        orig_dur = clip.get('origDurationFrames') or clip['durationFrames']
        full_dur_out = orig_dur * fps_mult
        tail_pad = ((int(math.ceil(1.0 / clip['speed'])) + 1) if (not is_img_clip and clip['speed'] < 1.0) else 1) * fps_mult
        clip_src_w = int(to_number((clip.get('source') or {}).get('width'), 0))
        clip_src_h = int(to_number((clip.get('source') or {}).get('height'), 0))
        scale_parts = []
        if not (clip_src_w == out_w and clip_src_h == out_h):
            ar_diff = 999.0
            if clip_src_w > 0 and clip_src_h > 0 and out_w > 0 and out_h > 0:
                target_ar = float(out_w) / float(out_h)
                ar_diff = abs((float(clip_src_w) / float(clip_src_h)) - target_ar) / target_ar
            if ar_diff <= 0.02:
                scale_parts = [
                    'scale={}:{}:flags=lanczos:force_original_aspect_ratio=increase'.format(out_w, out_h),
                    'crop={}:{}'.format(out_w, out_h),
                ]
            else:
                scale_parts = [
                    'scale={}:{}:flags=lanczos:force_original_aspect_ratio=decrease'.format(out_w, out_h),
                    'pad={}:{}:(ow-iw)/2:(oh-ih)/2:black'.format(out_w, out_h),
                ]
        parts.extend([
            'fps={}'.format(out_fps),
        ] + scale_parts + [
            'setsar=1',
            'format=yuv420p',
            'tpad=stop_mode=clone:stop={}'.format(tail_pad),
        ])
        if clip.get('postTrimStart') is not None and clip.get('postTrimEnd') is not None:
            pt_s = clip['postTrimStart'] * fps_mult
            pt_e = clip['postTrimEnd'] * fps_mult
            parts.extend([
                'trim=start_frame=0:end_frame={}'.format(full_dur_out),
                'setpts=PTS-STARTPTS',
                'trim=start_frame={}:end_frame={}'.format(pt_s, pt_e),
                'setpts=PTS-STARTPTS',
            ])
        else:
            parts.extend([
                'trim=start_frame=0:end_frame={}'.format(dur_out),
                'setpts=PTS-STARTPTS',
            ])

        sf_edge = clip.get('startEdgeFade')
        if isinstance(sf_edge, dict) and sf_edge.get('type') in FADE_TRANSITIONS:
            ff_s = max(1, min(max(1, dur_out - 1), int(sf_edge.get('rampFrames', 1)) * fps_mult))
            fc_s = 'white' if sf_edge['type'] == 'fade_white' else 'black'
            parts.append('fade=t=in:start_frame=0:nb_frames={}:color={}'.format(ff_s, fc_s))
        ef_edge = clip.get('endEdgeFade')
        if isinstance(ef_edge, dict) and ef_edge.get('type') in FADE_TRANSITIONS and dur_out > 1:
            ff_e = max(1, min(dur_out - 1, int(ef_edge.get('rampFrames', 1)) * fps_mult))
            fc_e = 'white' if ef_edge['type'] == 'fade_white' else 'black'
            f_start_e = max(0, dur_out - ff_e - 1)
            parts.append('fade=t=out:start_frame={}:nb_frames={}:color={}'.format(f_start_e, ff_e, fc_e))

        left_out = clip['leftTransitionFrames'] * fps_mult
        right_out = clip['rightTransitionFrames'] * fps_mult
        has_left = left_out > 0
        has_right = right_out > 0
        out_trans_i = t_entries[i] if i < len(t_entries) else None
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
            in_trans = t_entries[i - 1]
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

    v_concat_pads = []
    for i in range(len(v_entries)):
        if i > 0:
            prev_trans = t_entries[i - 1]
            if prev_trans and prev_trans['type'] in FADE_TRANSITIONS:
                v_concat_pads.append('[v_left_{}]'.format(i))
        v_concat_pads.append('[v_body_{}]'.format(i))
        if i < len(v_entries) - 1:
            next_trans = t_entries[i]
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
            elif next_trans and next_trans['type'] in OVERLAP_TRANSITIONS:
                n_frames = next_trans['rampFrames'] * fps_mult
                dur_sec = '{:.6f}'.format(n_frames / float(out_fps))
                nt_type = next_trans['type']
                if nt_type in SLIDE_TRANSITIONS or nt_type in WHIP_TRANSITIONS:
                    d1 = n_frames + 1
                    ease_expr = "if(lt((n+1)/{d1},0.5),4*pow((n+1)/{d1},3),1-pow(-2*(n+1)/{d1}+2,3)/2)".format(d1=d1)
                    is_whip = nt_type in WHIP_TRANSITIONS
                    base_dir = nt_type.replace('whip_', 'slide_') if is_whip else nt_type
                    if is_whip:
                        if base_dir in ('slide_left', 'slide_right'):
                            blur_tail = ',avgblur=sizeX={}:sizeY=1'.format(max(6, min(48, out_w // 48)))
                        else:
                            blur_tail = ',avgblur=sizeX=1:sizeY={}'.format(max(6, min(48, out_h // 32)))
                    else:
                        blur_tail = ''
                    if base_dir == 'slide_left':
                        filter_lines.append(
                            "[v_right_{i}][v_left_{n}]hstack=inputs=2,crop=w={w}:h={h}:x='trunc({w}*({ease})/2)*2':y=0{blur},setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                                i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr, blur=blur_tail
                            )
                        )
                    elif base_dir == 'slide_right':
                        filter_lines.append(
                            "[v_left_{n}][v_right_{i}]hstack=inputs=2,crop=w={w}:h={h}:x='trunc({w}*(1-({ease}))/2)*2':y=0{blur},setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                                i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr, blur=blur_tail
                            )
                        )
                    elif base_dir == 'slide_up':
                        filter_lines.append(
                            "[v_right_{i}][v_left_{n}]vstack=inputs=2,crop=w={w}:h={h}:x=0:y='trunc({h}*({ease})/2)*2'{blur},setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                                i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr, blur=blur_tail
                            )
                        )
                    else:
                        filter_lines.append(
                            "[v_left_{n}][v_right_{i}]vstack=inputs=2,crop=w={w}:h={h}:x=0:y='trunc({h}*(1-({ease}))/2)*2'{blur},setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                                i=i, n=i + 1, w=out_w, h=out_h, ease=ease_expr, blur=blur_tail
                            )
                        )
                elif nt_type == 'zoom_in':
                    filter_lines.append(
                        "[v_right_{i}][v_left_{n}]xfade=transition=zoomin:duration={dur}:offset=0,"
                        "tpad=stop_mode=clone:stop=2,fps={fps},trim=start_frame=0:end_frame={nf},"
                        "setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                            i=i, n=i + 1, dur=dur_sec, fps=out_fps, nf=n_frames
                        )
                    )
                elif nt_type == 'zoom_out':
                    filter_lines.append("[v_left_{n}]reverse,setpts=PTS-STARTPTS[vz_b_{i}]".format(i=i, n=i + 1))
                    filter_lines.append("[v_right_{i}]reverse,setpts=PTS-STARTPTS[vz_a_{i}]".format(i=i))
                    filter_lines.append(
                        "[vz_b_{i}][vz_a_{i}]xfade=transition=zoomin:duration={dur}:offset=0,"
                        "tpad=stop_mode=clone:stop=2,fps={fps},trim=start_frame=0:end_frame={nf},"
                        "reverse,setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                            i=i, dur=dur_sec, fps=out_fps, nf=n_frames
                        )
                    )
                elif nt_type == 'glitch':
                    sx = max(6, out_w // 120)
                    sy = max(2, out_h // 320)
                    filter_lines.append(
                        "[v_right_{i}][v_left_{n}]xfade=transition=hlslice:duration={dur}:offset=0,"
                        "tpad=stop_mode=clone:stop=2,fps={fps},trim=start_frame=0:end_frame={nf},"
                        "setpts=PTS-STARTPTS,format=gbrp,rgbashift=rh=-{sx}:bh={sx}:rv={sy}:bv=-{sy},"
                        "noise=alls=18:allf=t+u,eq=contrast=1.15:saturation=1.22,format=yuv420p[vtrans_{i}]".format(
                            i=i, n=i + 1, dur=dur_sec, fps=out_fps, nf=n_frames, sx=sx, sy=sy
                        )
                    )
                else:
                    xf_name = XFADE_TRANSITIONS_MAP.get(nt_type, 'fade')
                    filter_lines.append(
                        "[v_right_{i}][v_left_{n}]xfade=transition={xf}:duration={dur}:offset=0,"
                        "tpad=stop_mode=clone:stop=2,fps={fps},trim=start_frame=0:end_frame={nf},"
                        "setpts=PTS-STARTPTS,format=yuv420p[vtrans_{i}]".format(
                            i=i, n=i + 1, xf=xf_name, dur=dur_sec, fps=out_fps, nf=n_frames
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
            elif next_trans and next_trans['type'] == 'ai_morph':
                b_pad = next_video_pad(next_trans['bridgeInputIdx'])
                bridge_frames_out = next_trans['rampFrames'] * fps_mult
                filter_lines.append(
                    '{b_pad}fps={fps},scale={w}:{h}:flags=lanczos:force_original_aspect_ratio=decrease,'
                    'pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p,'
                    'tpad=stop_mode=clone:stop=2,trim=start_frame=0:end_frame={bf},'
                    'setpts=PTS-STARTPTS[vbridge_{i}]'.format(
                        b_pad=b_pad, fps=out_fps, w=out_w, h=out_h, bf=bridge_frames_out, i=i
                    )
                )
                v_concat_pads.append('[vbridge_{}]'.format(i))

    filter_by_op = {k: {} for k in ALLOWED_VIDEO_FILTERS}
    blur_io_segments = []
    for flt in local_filters:
        f_type = flt.get('type')
        if f_type not in ALLOWED_VIDEO_FILTERS:
            continue
        op = flt.get('opacity', 100)
        if op <= 0:
            continue
        s_f = max(0, flt['startFrame'])
        e_f = min(chunk_duration_frames, flt['endFrame'])
        if e_f <= s_f:
            continue
        t0 = s_f / float(FPS)
        t1 = max(t0 + 0.001, (e_f - 0.05) / float(FPS))
        seg_expr = 'between(t,{:.6f},{:.6f})'.format(t0, t1)
        if f_type == 'blur_io':
            orig_sf = flt.get('origStartFrame', s_f)
            orig_df = max(1, flt.get('origDurationFrames', e_f - s_f))
            blur_io_segments.append((op, seg_expr, orig_sf / float(FPS), orig_df / float(FPS)))
        else:
            filter_by_op[f_type].setdefault(op, []).append(seg_expr)

    has_any_filter = bool(blur_io_segments) or any(bool(v) for v in filter_by_op.values())
    has_any_text = bool(txt_entries)
    v_concat_out = '[vout_raw]' if (has_any_filter or has_any_text) else '[vout]'

    if len(v_concat_pads) == 1:
        filter_lines.append('{}null{}'.format(v_concat_pads[0], v_concat_out))
    else:
        filter_lines.append('{}concat=n={}:v=1:a=0{}'.format(''.join(v_concat_pads), len(v_concat_pads), v_concat_out))

    fx_stages = []
    if has_any_filter:
        fx_chain = []
        for op, exprs in filter_by_op['sepia'].items():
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
        for op, exprs in filter_by_op['bw'].items():
            expr = '+'.join(exprs)
            if op == 100:
                fx_chain.append("hue=s=0:enable='{}'".format(expr))
            else:
                fx_chain.append("hue=s={:.2f}:enable='{}'".format(max(0.0, 1.0 - op / 100.0), expr))
        for op, exprs in filter_by_op['fog'].items():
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
        for op, exprs in filter_by_op['vignette'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            fx_chain.append("vignette=angle={:.3f}:mode=forward:enable='{}'".format(0.25 + 0.70 * p, expr))
        for op, exprs in filter_by_op['film_grain'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            fx_chain.append("noise=alls={}:allf=t+u:enable='{}'".format(max(2, js_round(24 * p)), expr))
        for op, exprs in filter_by_op['blur'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            sigma = max(0.8, 12.0 * p * (out_w / 1920.0))
            fx_chain.append("gblur=sigma={:.2f}:steps=2:enable='{}'".format(sigma, expr))
        for op, exprs in filter_by_op['chromatic'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            dx = max(2, js_round((out_w / 140.0) * p))
            dy = max(1, js_round((out_h / 360.0) * p))
            fx_chain.append(
                "format=gbrp,rgbashift=rh=-{dx}:bh={dx}:rv={dy}:bv=-{dy}:enable='{expr}',format=yuv420p".format(
                    dx=dx, dy=dy, expr=expr
                )
            )
        for op, exprs in filter_by_op['retro_dv'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            dv_dx = max(1, js_round((out_w / 380.0) * p))
            fx_chain.append(
                "format=gbrp,rgbashift=rh=-{dx}:bh={dx}:enable='{expr}',format=yuv420p,"
                "eq=contrast={con:.3f}:saturation={sat:.3f}:gamma_r={gr:.3f}:gamma_b={gb:.3f}:enable='{expr}',"
                "unsharp=5:5:{us:.2f}:3:3:0.0:enable='{expr}',"
                "noise=alls={ns}:allf=t+u:enable='{expr}',"
                "vignette=angle={va:.3f}:enable='{expr}'".format(
                    dx=dv_dx,
                    con=1.0 + 0.12 * p,
                    sat=1.0 + 0.14 * p,
                    gr=1.0 + 0.08 * p,
                    gb=1.0 - 0.06 * p,
                    us=0.80 * p,
                    ns=max(2, js_round(11 * p)),
                    va=0.32 * p,
                    expr=expr,
                )
            )
        for op, exprs in filter_by_op['strobe'].items():
            expr = '+'.join(exprs)
            p = op / 100.0
            fx_chain.append(
                "eq=eval=frame:brightness='{b:.3f}*pow(max(0,sin(2*PI*t*4)),4)':"
                "contrast='1+{c:.3f}*pow(max(0,sin(2*PI*t*4)),4)':enable='{expr}'".format(
                    b=0.55 * p, c=0.25 * p, expr=expr
                )
            )

        if fx_chain:
            chain_str = ','.join(fx_chain)
            fx_stages.append(
                lambda inp, outp, cs=chain_str: filter_lines.append('[{}]{},format=yuv420p[{}]'.format(inp, cs, outp))
            )

        for k, (op, exprs) in enumerate(filter_by_op['fog'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0
            veil_pad = 'v_fog_veil' if k == 0 else 'v_fog_veil_{}'.format(k)
            if op == 100:
                alpha_expr = "clip(255*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,165)"
            else:
                max_a = max(1, js_round(165 * p))
                alpha_expr = "clip(255*{:.4f}*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,{})".format(p, max_a)

            def _add_fog(inp, outp, vp=veil_pad, ae=alpha_expr, ex=expr):
                filter_lines.append(
                    "color=c=black@0.0:s=160x90:r={fps}:d=0.1,format=rgba,"
                    "geq=r='220':g='232':b='244':a='{alpha}',"
                    "trim=start_frame=0:end_frame=1,scale={w}:{h}:flags=bilinear,setsar=1[{vp}]".format(
                        fps=out_fps, alpha=ae, w=out_w, h=out_h, vp=vp
                    )
                )
                filter_lines.append("[{ip}][{vp}]overlay=0:0:repeatlast=1:enable='{ex}',format=yuv420p[{opad}]".format(
                    ip=inp, vp=vp, ex=ex, opad=outp
                ))
            fx_stages.append(_add_fog)

        for k, (op, exprs) in enumerate(filter_by_op['halo'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0
            sigma = max(4.0, 22.0 * (out_w / 1920.0))

            def _add_halo(inp, outp, kk=k, ex=expr, sig=sigma, pp=p):
                bp = 'vfx_hb_{}'.format(kk)
                hp = 'vfx_hh_{}'.format(kk)
                gp = 'vfx_hg_{}'.format(kk)
                filter_lines.append('[{}]split=2[{}][{}]'.format(inp, bp, hp))
                filter_lines.append(
                    "[{hp}]lutyuv=y='if(gt(val,165),(val-165)*2.4,0)':u=128:v=128:enable='{ex}',"
                    "gblur=sigma={sig:.2f}:steps=2:enable='{ex}'[{gp}]".format(hp=hp, ex=ex, sig=sig, gp=gp)
                )
                filter_lines.append(
                    "[{bp}][{gp}]blend=all_mode=screen:all_opacity={ao:.3f}:enable='{ex}',format=yuv420p[{opad}]".format(
                        bp=bp, gp=gp, ao=0.85 * pp, ex=ex, opad=outp
                    )
                )
            fx_stages.append(_add_halo)

        for k, (op, exprs) in enumerate(filter_by_op['shake'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0
            margin = max(8, (js_round(out_w * 0.035 * p) // 2) * 2)
            amp = max(2, margin - 2)
            sw = out_w + 2 * margin
            sh = out_h + 2 * margin

            def _add_shake(inp, outp, kk=k, ex=expr, mg=margin, am=amp, sww=sw, shh=sh):
                bp = 'vfx_skb_{}'.format(kk)
                sp = 'vfx_sks_{}'.format(kk)
                cp = 'vfx_skc_{}'.format(kk)
                filter_lines.append('[{}]split=2[{}][{}]'.format(inp, bp, sp))
                filter_lines.append(
                    "[{sp}]scale={sw}:{sh}:flags=bilinear,"
                    "crop=w={w}:h={h}:x='{mg}+{am}*(0.65*sin(t*37)+0.35*cos(t*61))':"
                    "y='{mg}+{am}*(0.65*cos(t*43)+0.35*sin(t*71))',setsar=1[{cp}]".format(
                        sp=sp, sw=sww, sh=shh, w=out_w, h=out_h, mg=mg, am=am, cp=cp
                    )
                )
                filter_lines.append(
                    "[{bp}][{cp}]overlay=0:0:enable='{ex}',format=yuv420p[{opad}]".format(
                        bp=bp, cp=cp, ex=ex, opad=outp
                    )
                )
            fx_stages.append(_add_shake)

        for k, (op, exprs) in enumerate(filter_by_op['vhs'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0
            vdx = max(2, js_round((out_w / 320.0) * p))
            sl_a = max(12, js_round(95 * p))

            def _add_vhs(inp, outp, kk=k, ex=expr, pp=p, dx=vdx, sa=sl_a):
                bp = 'vfx_vb_{}'.format(kk)
                sp = 'vfx_vs_{}'.format(kk)
                s1 = 'vfx_v1_{}'.format(kk)
                sl = 'vfx_vsl_{}'.format(kk)
                s2 = 'vfx_v2_{}'.format(kk)
                filter_lines.append('[{}]split=2[{}][{}]'.format(inp, bp, sp))
                filter_lines.append(
                    "[{sp}]eq=contrast={con:.3f}:saturation={sat:.3f}:brightness={br:.3f}:enable='{ex}',"
                    "format=gbrp,rgbashift=rh=-{dx}:bh={dx}:rv=1:bv=-1:enable='{ex}',format=yuv420p,"
                    "noise=alls={ns}:allf=t+u:enable='{ex}'[{s1}]".format(
                        sp=sp,
                        con=1.0 - 0.08 * pp,
                        sat=1.0 - 0.18 * pp,
                        br=0.03 * pp,
                        dx=dx,
                        ns=max(4, js_round(20 * pp)),
                        ex=ex,
                        s1=s1,
                    )
                )
                filter_lines.append(
                    "color=c=black@0.0:s=16x{h}:r={fps}:d=0.1,format=rgba,"
                    "geq=r='0':g='0':b='0':a='if(eq(mod(Y,4),0),{sa},0)',"
                    "trim=start_frame=0:end_frame=1,scale={w}:{h}:flags=neighbor,setsar=1[{sl}]".format(
                        h=out_h, fps=out_fps, sa=sa, w=out_w, sl=sl
                    )
                )
                filter_lines.append("[{s1}][{sl}]overlay=0:0:repeatlast=1[{s2}]".format(s1=s1, sl=sl, s2=s2))
                filter_lines.append(
                    "[{bp}][{s2}]overlay=0:0:enable='{ex}',format=yuv420p[{opad}]".format(
                        bp=bp, s2=s2, ex=ex, opad=outp
                    )
                )
            fx_stages.append(_add_vhs)

        for k, (op, seg_expr, t_orig0, orig_dur) in enumerate(blur_io_segments):
            p = op / 100.0
            sigma = max(1.0, 14.0 * p * (out_w / 1920.0))

            def _add_blur_io(inp, outp, kk=k, ex=seg_expr, sig=sigma, to0=t_orig0, od=orig_dur):
                opad_o = 'vfx_bio_o_{}'.format(kk)
                opad_b = 'vfx_bio_b_{}'.format(kk)
                opad_g = 'vfx_bio_g_{}'.format(kk)
                filter_lines.append('[{}]split=2[{}][{}]'.format(inp, opad_o, opad_b))
                filter_lines.append(
                    "[{b}]gblur=sigma={sig:.2f}:steps=2:enable='{ex}'[{g}]".format(b=opad_b, sig=sig, ex=ex, g=opad_g)
                )
                filter_lines.append(
                    "[{o}][{g}]blend=all_expr='A*(1-sin(PI*clip((T-({to0:.6f}))/{od:.6f},0,1)))+"
                    "B*sin(PI*clip((T-({to0:.6f}))/{od:.6f},0,1))':enable='{ex}',format=yuv420p[{outp}]".format(
                        o=opad_o, g=opad_g, to0=to0, od=od, ex=ex, outp=outp
                    )
                )
            fx_stages.append(_add_blur_io)

        loop_frames = 2 * out_fps
        for k, (op, exprs) in enumerate(filter_by_op['light_leak'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0

            def _add_light_leak(inp, outp, kk=k, ex=expr, pp=p, lf=loop_frames):
                llp = 'vfx_ll_{}'.format(kk)
                d1 = "((X/W-0.12-0.10*sin(PI*T))*(X/W-0.12-0.10*sin(PI*T))/0.09+(Y/H-0.45)*(Y/H-0.45)/0.35)"
                d2 = "((X/W-0.88+0.08*cos(PI*T))*(X/W-0.88+0.08*cos(PI*T))/0.08+(Y/H-0.55)*(Y/H-0.55)/0.35)"
                filter_lines.append(
                    "color=c=black:s=96x54:r={fps}:d=2,format=gbrp,"
                    "geq=r='clip(255*(0.85*exp(-{d1})+0.55*exp(-{d2})),0,255)':"
                    "g='clip(255*(0.38*exp(-{d1})+0.18*exp(-{d2})),0,255)':"
                    "b='clip(255*(0.10*exp(-{d1})+0.45*exp(-{d2})),0,255)',"
                    "trim=start_frame=0:end_frame={lf},loop=loop=-1:size={lf}:start=0,"
                    "scale={w}:{h}:flags=bilinear,setsar=1,format=yuv420p[{llp}]".format(
                        fps=out_fps, d1=d1, d2=d2, lf=lf, w=out_w, h=out_h, llp=llp
                    )
                )
                filter_lines.append(
                    "[{ip}][{llp}]blend=all_mode=screen:all_opacity={ao:.3f}:shortest=1:enable='{ex}',format=yuv420p[{outp}]".format(
                        ip=inp, llp=llp, ao=0.78 * pp, ex=ex, outp=outp
                    )
                )
            fx_stages.append(_add_light_leak)

        for k, (op, exprs) in enumerate(filter_by_op['film_dust'].items()):
            expr = '+'.join(exprs)
            p = op / 100.0

            def _add_film_dust(inp, outp, kk=k, ex=expr, pp=p, lf=loop_frames):
                d1 = 'vfx_fd1_{}'.format(kk)
                d2 = 'vfx_fd2_{}'.format(kk)
                ds = 'vfx_fds_{}'.format(kk)
                dr = 'vfx_fdr_{}'.format(kk)
                dust = 'vfx_fd_{}'.format(kk)
                filter_lines.append(
                    "color=c=black:s=320x180:r={fps}:d=2,format=gray,noise=alls=100:allf=t+u,split=2[{d1}][{d2}]".format(
                        fps=out_fps, d1=d1, d2=d2
                    )
                )
                filter_lines.append("[{d1}]lutyuv=y='if(gt(val,250),235,0)'[{ds}]".format(d1=d1, ds=ds))
                filter_lines.append(
                    "[{d2}]lutyuv=y='if(gt(val,253),220,0)',avgblur=sizeX=1:sizeY=18[{dr}]".format(d2=d2, dr=dr)
                )
                filter_lines.append(
                    "[{ds}][{dr}]blend=all_mode=lighten,trim=start_frame=0:end_frame={lf},"
                    "loop=loop=-1:size={lf}:start=0,scale={w}:{h}:flags=bilinear,setsar=1,format=yuv420p[{dust}]".format(
                        ds=ds, dr=dr, lf=lf, w=out_w, h=out_h, dust=dust
                    )
                )
                filter_lines.append(
                    "[{ip}][{dust}]blend=all_mode=screen:all_opacity={ao:.3f}:shortest=1:enable='{ex}',format=yuv420p[{outp}]".format(
                        ip=inp, dust=dust, ao=0.65 * pp, ex=ex, outp=outp
                    )
                )
            fx_stages.append(_add_film_dust)

    if has_any_filter or has_any_text:
        def _make_text_stage(tc, idx_t):
            def _stage(inp, outp):
                t_in_pad = next_video_pad(tc['textInputIdx'])
                s_f = max(0, int(tc['startFrame']))
                e_f = min(chunk_duration_frames, int(tc['endFrame']))
                t0 = s_f / float(FPS)
                t1 = max(t0 + 0.001, (e_f - 0.05) / float(FPS))
                orig_s_f = int(tc.get('origStartFrame', s_f))
                orig_dur_f = max(2, int(tc.get('origDurationFrames', e_f - s_f)))
                to0 = orig_s_f / float(FPS)
                orig_dur = orig_dur_f / float(FPS)
                skip_sec = max(0.0, -to0)
                seg_dur = max(0.04, (e_f - s_f) / float(FPS))
                n_out = max(1, int(math.ceil(seg_dur * out_fps)))
                in_sec = min(orig_dur / 2.0, max(0.0, float(tc.get('animInFrames', 0)) / float(FPS)))
                out_sec = min(orig_dur / 2.0, max(0.0, float(tc.get('animOutFrames', 0)) / float(FPS)))
                anim_in = str(tc.get('animIn') or 'none')
                anim_out = str(tc.get('animOut') or 'none')
                tpl = str(tc.get('template') or 'custom')
                dim_b = max(0.0, min(1.0, float(tc.get('dimBackdrop') or 0.0)))
                enable_expr = "between(t,{:.6f},{:.6f})".format(t0, t1)

                base_pad = inp
                if dim_b > 0.005:
                    dim_pad = 'vtxt_dim_{}'.format(idx_t)
                    filter_lines.append(
                        "[{ip}]drawbox=c=black@{dim:.3f}:t=fill:enable='{ex}'[{dp}]".format(
                            ip=inp, dim=dim_b, ex=enable_expr, dp=dim_pad
                        )
                    )
                    base_pad = dim_pad

                if tpl == 'credits_scroll':
                    tp_ready = 'vtxt_r_{}'.format(idx_t)
                    loop_cnt = max(0, n_out - 1)
                    if loop_cnt > 0:
                        filter_lines.append(
                            "{tin}format=rgba,loop=loop={lc}:size=1:start=0,setpts=N/({fps}*TB)+{t0:.6f}/TB[{tr}]".format(
                                tin=t_in_pad, lc=loop_cnt, fps=out_fps, t0=t0, tr=tp_ready
                            )
                        )
                    else:
                        filter_lines.append(
                            "{tin}format=rgba,setpts=PTS-STARTPTS+{t0:.6f}/TB[{tr}]".format(
                                tin=t_in_pad, t0=t0, tr=tp_ready
                            )
                        )
                    filter_lines.append(
                        "[{bp}][{tr}]overlay=x=0:y='H-(H+h)*clip((t-({to0:.6f}))/{od:.6f},0,1)':"
                        "eof_action=pass:enable='{ex}',format=yuv420p[{opad}]".format(
                            bp=base_pad, tr=tp_ready, to0=to0, od=orig_dur, ex=enable_expr, opad=outp
                        )
                    )
                    return

                if is_kinetic_text_overlay(tc):
                    tp_ready = 'vtxt_r_{}'.format(idx_t)
                    trim_str = (
                        "trim=start={sk:.6f}:duration={sd:.6f}".format(sk=skip_sec, sd=seg_dur)
                        if skip_sec > 0.001
                        else "trim=duration={sd:.6f}".format(sd=seg_dur)
                    )
                    filter_lines.append(
                        "{tin}fps={fps},format=rgba,{trm},setpts=PTS-STARTPTS+{t0:.6f}/TB[{tr}]".format(
                            tin=t_in_pad, fps=out_fps, trm=trim_str, t0=t0, tr=tp_ready
                        )
                    )
                    filter_lines.append(
                        "[{bp}][{tr}]overlay=x=0:y=0:eof_action=pass:enable='{ex}',format=yuv420p[{opad}]".format(
                            bp=base_pad, tr=tp_ready, ex=enable_expr, opad=outp
                        )
                    )
                    return

                # Static PNG + native FFmpeg animations (clip-local PTS starts at skip_sec)
                loop_cnt = max(0, n_out - 1)
                cur_t = 'vtxt_l0_{}'.format(idx_t)
                if loop_cnt > 0:
                    filter_lines.append(
                        "{tin}format=rgba,loop=loop={lc}:size=1:start=0,setpts=N/({fps}*TB)+{sk:.6f}/TB[{ct}]".format(
                            tin=t_in_pad, lc=loop_cnt, fps=out_fps, sk=skip_sec, ct=cur_t
                        )
                    )
                else:
                    filter_lines.append(
                        "{tin}format=rgba,setpts=PTS-STARTPTS+{sk:.6f}/TB[{ct}]".format(
                            tin=t_in_pad, sk=skip_sec, ct=cur_t
                        )
                    )

                has_in = (anim_in != 'none' and in_sec > 0.001)
                has_out = (anim_out != 'none' and out_sec > 0.001)
                d_out_st = max(0.0, orig_dur - out_sec)

                # Edge enable expression (skip expensive pixel ops during static middle frames)
                edge_terms = []
                if has_in:
                    edge_terms.append("lt(t,{:.6f})".format(in_sec))
                if has_out:
                    edge_terms.append("gt(t,{:.6f})".format(d_out_st))
                edge_enable = '+'.join(edge_terms) if edge_terms else '0'

                # Wipe mask via alphaextract + geq + alphamerge
                if (has_in and anim_in == 'wipe') or (has_out and anim_out == 'wipe'):
                    w_terms = []
                    w_edge = []
                    if has_in and anim_in == 'wipe':
                        w_terms.append("(1-pow(1-clip(T/{d:.6f},0,1),3))".format(d=in_sec))
                        w_edge.append("lt(t,{:.6f})".format(in_sec))
                    if has_out and anim_out == 'wipe':
                        w_terms.append("(1-pow(1-clip(({od:.6f}-T)/{d:.6f},0,1),3))".format(od=orig_dur, d=out_sec))
                        w_edge.append("gt(t,{:.6f})".format(d_out_st))
                    w_expr = w_terms[0] if len(w_terms) == 1 else "min({},{})".format(w_terms[0], w_terms[1])
                    w_en = '+'.join(w_edge)
                    wc = 'vtxt_wc_{}'.format(idx_t)
                    wa = 'vtxt_wa_{}'.format(idx_t)
                    wm = 'vtxt_wm_{}'.format(idx_t)
                    wn = 'vtxt_wn_{}'.format(idx_t)
                    filter_lines.append("[{}]split=2[{}][{}]".format(cur_t, wc, wa))
                    filter_lines.append(
                        "[{wa}]alphaextract,geq=lum='p(X,Y)*if(lte(X/W,{we}),1,0)':enable='{en}'[{wm}]".format(wa=wa, we=w_expr, en=w_en, wm=wm)
                    )
                    filter_lines.append("[{wc}][{wm}]alphamerge,format=rgba[{wn}]".format(wc=wc, wm=wm, wn=wn))
                    cur_t = wn

                # Blur fade via gblur + blend
                if (has_in and anim_in == 'blur_fade') or (has_out and anim_out == 'blur_fade'):
                    b_terms = []
                    b_edge = []
                    if has_in and anim_in == 'blur_fade':
                        b_terms.append("if(lt(T,{d:.6f}),pow(1-T/{d:.6f},3),0)".format(d=in_sec))
                        b_edge.append("lt(t,{:.6f})".format(in_sec))
                    if has_out and anim_out == 'blur_fade':
                        b_terms.append("if(gt(T,{st:.6f}),pow(1-({od:.6f}-T)/{d:.6f},3),0)".format(st=d_out_st, od=orig_dur, d=out_sec))
                        b_edge.append("gt(t,{:.6f})".format(d_out_st))
                    b_expr = b_terms[0] if len(b_terms) == 1 else "max({},{})".format(b_terms[0], b_terms[1])
                    b_en = '+'.join(b_edge)
                    sigma = max(2.0, 10.0 * (out_w / 1920.0))
                    bc = 'vtxt_bc_{}'.format(idx_t)
                    bb = 'vtxt_bb_{}'.format(idx_t)
                    bg = 'vtxt_bg_{}'.format(idx_t)
                    bn = 'vtxt_bn_{}'.format(idx_t)
                    filter_lines.append("[{}]split=2[{}][{}]".format(cur_t, bc, bb))
                    filter_lines.append("[{bb}]gblur=sigma={sig:.2f}:steps=2:enable='{en}'[{bg}]".format(bb=bb, sig=sigma, en=b_en, bg=bg))
                    filter_lines.append(
                        "[{bc}][{bg}]blend=all_expr='A*(1-({be}))+B*({be})':enable='{en}',format=rgba[{bn}]".format(
                            bc=bc, bg=bg, be=b_expr, en=b_en, bn=bn
                        )
                    )
                    cur_t = bn

                # Alpha fade for fade / slide / blur_fade / zoom / pop
                # MUST run before scale=eval=frame because fade rejects dynamic resolution changes.
                alpha_fades = []
                if has_in and anim_in != 'wipe' and anim_in != 'none':
                    fd_in = in_sec if anim_in in ('fade', 'blur_fade') else max(0.04, in_sec * 0.65)
                    alpha_fades.append("fade=t=in:st=0:d={:.6f}:alpha=1".format(fd_in))
                if has_out and anim_out != 'wipe' and anim_out != 'none':
                    fd_out = out_sec if anim_out in ('fade', 'blur_fade', 'pop') else max(0.04, out_sec * 0.65)
                    alpha_fades.append("fade=t=out:st={:.6f}:d={:.6f}:alpha=1".format(max(0.0, orig_dur - fd_out), fd_out))
                if alpha_fades:
                    fn = 'vtxt_fd_{}'.format(idx_t)
                    filter_lines.append("[{ct}]{fd}[{fn}]".format(ct=cur_t, fd=','.join(alpha_fades), fn=fn))
                    cur_t = fn

                # Zoom / Pop scaling (eval=frame)
                sc_terms = []
                if has_in and anim_in in ('zoom_in', 'zoom_out', 'pop'):
                    p_in = "clip(t/{:.6f},0,1)".format(in_sec)
                    e_in = "(1-pow(1-{p},3))".format(p=p_in)
                    if anim_in == 'zoom_in':
                        sc_terms.append("if(lt(t,{d:.6f}),0.8+0.2*{e},1)".format(d=in_sec, e=e_in))
                    elif anim_in == 'zoom_out':
                        sc_terms.append("if(lt(t,{d:.6f}),1.24-0.24*{e},1)".format(d=in_sec, e=e_in))
                    else:
                        sc_terms.append(
                            "if(lt(t,{d:.6f}),max(0.05,min(1.12,1+2.70158*pow({p}-1,3)+1.70158*pow({p}-1,2))),1)".format(
                                d=in_sec, p=p_in
                            )
                        )
                if has_out and anim_out in ('zoom_in', 'zoom_out', 'pop'):
                    p_out = "clip(({od:.6f}-t)/{d:.6f},0,1)".format(od=orig_dur, d=out_sec)
                    e_out = "(1-pow(1-{p},3))".format(p=p_out)
                    if anim_out == 'zoom_in':
                        sc_terms.append("if(gt(t,{st:.6f}),1.2-0.2*{e},1)".format(st=d_out_st, e=e_out))
                    elif anim_out == 'zoom_out':
                        sc_terms.append("if(gt(t,{st:.6f}),0.8+0.2*{e},1)".format(st=d_out_st, e=e_out))
                    else:
                        sc_terms.append("if(gt(t,{st:.6f}),max(0.05,pow({p},3)),1)".format(st=d_out_st, p=p_out))
                sc_expr = '*'.join(sc_terms) if sc_terms else None
                if sc_expr:
                    sn = 'vtxt_sc_{}'.format(idx_t)
                    filter_lines.append(
                        "[{ct}]scale=w='max(2,trunc(iw*({sc})/2)*2)':h='max(2,trunc(ih*({sc})/2)*2)':eval=frame,format=rgba[{sn}]".format(
                            ct=cur_t, sc=sc_expr, sn=sn
                        )
                    )
                    cur_t = sn

                tp_ready = 'vtxt_r_{}'.format(idx_t)
                filter_lines.append("[{ct}]setpts=PTS-STARTPTS+{t0:.6f}/TB[{tr}]".format(ct=cur_t, t0=t0, tr=tp_ready))

                # Overlay position (chunk time t -> clip-local lt = (t-(to0)))
                lt = "(t-({:.6f}))".format(to0)
                x_terms = []
                y_terms = []
                if has_in and anim_in in ('slide_left', 'slide_right', 'slide_up', 'slide_down'):
                    e_i = "(1-pow(1-clip({lt}/{d:.6f},0,1),3))".format(lt=lt, d=in_sec)
                    if anim_in == 'slide_left':
                        x_terms.append("if(lt({lt},{d:.6f}),(1-{e})*W*0.24,0)".format(lt=lt, d=in_sec, e=e_i))
                    elif anim_in == 'slide_right':
                        x_terms.append("if(lt({lt},{d:.6f}),-(1-{e})*W*0.24,0)".format(lt=lt, d=in_sec, e=e_i))
                    elif anim_in == 'slide_up':
                        y_terms.append("if(lt({lt},{d:.6f}),(1-{e})*H*0.18,0)".format(lt=lt, d=in_sec, e=e_i))
                    elif anim_in == 'slide_down':
                        y_terms.append("if(lt({lt},{d:.6f}),-(1-{e})*H*0.18,0)".format(lt=lt, d=in_sec, e=e_i))
                if has_out and anim_out in ('slide_left', 'slide_right', 'slide_up', 'slide_down'):
                    e_o = "(1-pow(1-clip(({od:.6f}-{lt})/{d:.6f},0,1),3))".format(od=orig_dur, lt=lt, d=out_sec)
                    if anim_out == 'slide_left':
                        x_terms.append("if(gt({lt},{st:.6f}),-(1-{e})*W*0.24,0)".format(lt=lt, st=d_out_st, e=e_o))
                    elif anim_out == 'slide_right':
                        x_terms.append("if(gt({lt},{st:.6f}),(1-{e})*W*0.24,0)".format(lt=lt, st=d_out_st, e=e_o))
                    elif anim_out == 'slide_up':
                        y_terms.append("if(gt({lt},{st:.6f}),-(1-{e})*H*0.18,0)".format(lt=lt, st=d_out_st, e=e_o))
                    elif anim_out == 'slide_down':
                        y_terms.append("if(gt({lt},{st:.6f}),(1-{e})*H*0.18,0)".format(lt=lt, st=d_out_st, e=e_o))

                x_base = "(W-w)/2" if sc_expr else "0"
                y_base = "(H-h)/2" if sc_expr else "0"
                x_expr = x_base + ('' if not x_terms else '+' + '+'.join(x_terms))
                y_expr = y_base + ('' if not y_terms else '+' + '+'.join(y_terms))

                filter_lines.append(
                    "[{bp}][{tr}]overlay=x='{xe}':y='{ye}':eof_action=pass:enable='{ex}',format=yuv420p[{opad}]".format(
                        bp=base_pad, tr=tp_ready, xe=x_expr, ye=y_expr, ex=enable_expr, opad=outp
                    )
                )
            return _stage

        under_text_stages = []
        above_text_stages = []
        for idx_t, tc in enumerate(txt_entries):
            st_fn = _make_text_stage(tc, idx_t)
            if tc.get('layer') == 'under_fx':
                under_text_stages.append(st_fn)
            else:
                above_text_stages.append(st_fn)

        all_stages = under_text_stages + fx_stages + above_text_stages
        cur_pad = 'vout_raw'
        for idx_s, fn_stage in enumerate(all_stages):
            nxt_pad = 'vout' if idx_s == len(all_stages) - 1 else 'vfx_s_{}'.format(idx_s)
            fn_stage(cur_pad, nxt_pad)
            cur_pad = nxt_pad

    a_seg_pads = []
    for j, aj in enumerate(a_entries):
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
        raw_start_frame = aj.get('localStartFrame', aj.get('timelineStartFrame', 0))

        pre_parts = [
            'aresample={}'.format(SAMPLE_RATE),
            'aformat=sample_fmts=fltp:channel_layouts=stereo',
            'atrim=start_sample={}:end_sample={}'.format(start_sample, end_sample),
            'asetpts=PTS-STARTPTS',
        ]
        if aj.get('mirrored'):
            pre_parts.append('pan=stereo|c0=c1|c1=c0')
        if aj['reversed']:
            pre_parts.extend(['areverse', 'asetpts=PTS-STARTPTS'])
        if abs(sp - 1.0) > 1e-4:
            atempo_chain = build_atempo_chain(sp)
            if atempo_chain:
                pre_parts.append(atempo_chain)
        post_parts = []
        if abs(aj['volume'] - 1.0) > 1e-4:
            post_parts.append('volume={:.3f}'.format(aj['volume']))
        if fade_in > 0.001:
            post_parts.append('afade=t=in:st=0:d={:.3f}'.format(fade_in))
        if fade_out > 0.001:
            fade_out_start = max(0.0, clip_dur_sec - fade_out)
            post_parts.append('afade=t=out:st={:.3f}:d={:.3f}'.format(fade_out_start, fade_out))
        if raw_start_frame < 0:
            skip_samples = (-raw_start_frame) * samples_per_frame
            post_parts.extend(['atrim=start_sample={}'.format(skip_samples), 'asetpts=PTS-STARTPTS'])
        elif raw_start_frame > 0:
            if mode == 'cache_chunk_mov':
                delay_samples = raw_start_frame * samples_per_frame
                if delay_samples > 0:
                    post_parts.append('adelay={}S|{}S'.format(delay_samples, delay_samples))
            else:
                delay_ms = max(0, js_round((raw_start_frame / float(FPS)) * 1000.0))
                if delay_ms > 0:
                    post_parts.append('adelay={}|{}'.format(delay_ms, delay_ms))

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
                post_parts.append("volume=0:enable='{}'".format('+'.join(mute_exprs)))

        _append_audio_fx_filter_chain(
            in_pad,
            pre_parts,
            normalize_audio_fx_list(aj.get('audioFx')),
            post_parts,
            out_pad,
            'afxseg_{}'.format(j),
            filter_lines,
        )
        a_seg_pads.append(out_pad)

    has_output_audio = False
    if mode == 'cache_chunk_mov':
        if project_has_audio:
            has_output_audio = True
            if len(a_seg_pads) > 1:
                filter_lines.append(
                    '{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,'
                    'alimiter=limit=0.98:level=disabled,'
                    'apad=whole_len={cs},atrim=start_sample=0:end_sample={cs},asetpts=PTS-STARTPTS[aout]'.format(
                        ''.join(a_seg_pads), len(a_seg_pads), cs=chunk_samples
                    )
                )
            elif len(a_seg_pads) == 1:
                filter_lines.append(
                    '{}alimiter=limit=0.98:level=disabled,'
                    'apad=whole_len={cs},atrim=start_sample=0:end_sample={cs},asetpts=PTS-STARTPTS[aout]'.format(
                        a_seg_pads[0], cs=chunk_samples
                    )
                )
            else:
                filter_lines.append(
                    'anullsrc=r={sr}:cl=stereo,atrim=start_sample=0:end_sample={cs},asetpts=PTS-STARTPTS[aout]'.format(
                        sr=SAMPLE_RATE, cs=chunk_samples
                    )
                )
    else:
        if len(a_seg_pads) > 1:
            has_output_audio = True
            filter_lines.append(
                '{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,'
                'alimiter=limit=0.98:level=disabled,atrim=0:{:.6f},asetpts=PTS-STARTPTS[aout]'.format(
                    ''.join(a_seg_pads), len(a_seg_pads), chunk_seconds
                )
            )
        elif len(a_seg_pads) == 1:
            has_output_audio = True
            filter_lines.append(
                '{}alimiter=limit=0.98:level=disabled,atrim=0:{:.6f},asetpts=PTS-STARTPTS[aout]'.format(
                    a_seg_pads[0], chunk_seconds
                )
            )

    filter_complex = ';'.join(filter_lines)
    input_args = ['-y', '-hide_banner']
    for inp in unique_inputs:
        if inp['isImage']:
            input_args.extend(['-loop', '1', '-framerate', str(out_fps), '-t', '{:.6f}'.format(max(0.1, inp['imageDurSec'])), '-i', inp['path']])
        else:
            input_args.extend(['-i', inp['path']])

    tail_args = ['-map', '[vout]']
    if mode == 'cache_chunk_mov':
        if has_output_audio:
            tail_args.extend(['-map', '[aout]', '-c:a', 'pcm_s16le', '-ar', str(SAMPLE_RATE), '-ac', '2'])
        else:
            tail_args.append('-an')
        tail_args.extend(video_codec_args)
        tail_args.extend([
            '-pix_fmt', 'yuv420p',
            '-r', str(out_fps),
            '-video_track_timescale', str(out_fps * 1000),
            '-t', '{:.6f}'.format(chunk_seconds),
        ])
    else:
        if has_output_audio:
            tail_args.extend(['-map', '[aout]', '-c:a', 'aac', '-ar', str(SAMPLE_RATE), '-ac', '2', '-b:a', audio_bitrate])
        else:
            tail_args.append('-an')
        tail_args.extend(video_codec_args)
        tail_args.extend([
            '-pix_fmt', 'yuv420p',
            '-r', str(out_fps),
            '-t', '{:.6f}'.format(chunk_seconds),
            '-movflags', '+faststart',
        ])

    return {
        'inputArgs': input_args,
        'filterComplex': filter_complex,
        'tailArgs': tail_args,
        'hasOutputAudio': has_output_audio,
        'durationSeconds': chunk_seconds,
    }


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
    # Export always uses the project's configured targetFps and interpolationEngine
    target_fps = normalize_target_fps(project.get('targetFps'))
    interp_engine = normalize_interpolation_engine(project.get('interpolationEngine'))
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
        if clip.get('id') in linked_video_clip_ids or clip.get('a0Removed') or clip.get('muted'):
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
                'audioFx': normalize_audio_fx_list(clip.get('audioFx')),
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
                'audioFx': normalize_audio_fx_list(clip.get('audioFx')),
            })

    is_audio_only = bool(options.get('audioOnly'))
    norm_filters = normalize_video_filters(project.get('filters'))
    norm_texts = normalize_text_overlays(project.get('texts'))
    text_asset_hashes = options.get('textAssetHashes') if isinstance(options.get('textAssetHashes'), dict) else {}
    text_assets_dir = paths_obj.get('textAssetsDir')
    if not is_audio_only:
        for tc in norm_texts:
            override_h = text_asset_hashes.get(tc['id'])
            if isinstance(override_h, str) and RE_SAFE_TEXT_ASSET_HASH.match(override_h.strip()):
                tc['assetHash'] = override_h.strip()
            if float(tc.get('opacity', 1.0)) <= 0.001:
                continue
            if tc['startFrame'] >= total_track1_frames:
                continue
            if not _resolve_text_asset_path(tc, text_assets_dir):
                raise ValueError(
                    'Missing baked text overlay asset for "{}". Please retry Export from the gCut UI.'.format(
                        (tc.get('text') or tc.get('template') or 'Text').splitlines()[0][:40]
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

    if is_audio_only:
        return _build_audio_only_export_pipeline(
            project, paths_obj, options, total_track1_frames, total_video_seconds,
            audio_jobs, audio_bitrate, out_filename, out_path, target_fps, interp_engine
        )

    # Resolve 48 fps interpolation routing on Track 1 clips before chunk partitioning/hashing
    rife_needed_by_clip = []
    for clip in t1_resolved:
        src = clip['source']
        sid = src['id']
        clip_forced = normalize_forced_48_engine(clip.get('forced48Engine'))
        clip_engine = clip_forced or interp_engine
        if src.get('mediaType') == 'image':
            clip['effectiveInterpEngine'] = None
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = False
            clip['needsInlineMinterpolate'] = False
            rife_needed_by_clip.append(False)
        elif target_fps == 48 and clip_forced == 'keep24':
            clip['effectiveInterpEngine'] = 'keep24'
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = False
            clip['needsInlineMinterpolate'] = False
            rife_needed_by_clip.append(False)
        elif target_fps == 48 and not is_source_natively_48fps(src):
            cache_48 = get_source_48_cache_path(paths_obj, sid, clip_engine, src)
            has_cached_48 = os.path.isfile(cache_48) and os.path.getsize(cache_48) > 0
            clip['effectiveInterpEngine'] = clip_engine
            if clip_engine == 'rife' and not has_cached_48:
                if not (rife_path and rife_model_dir):
                    raise ValueError(
                        'RIFE AI interpolation is selected, but rife-ncnn-vulkan or a model directory '
                        'was not found. Switch interpolation engine to FFmpeg Native or install RIFE.'
                    )
                clip['videoInputPath'] = cache_48
                clip['videoInputIs48'] = True
                clip['needsInlineMinterpolate'] = False
                rife_needed_by_clip.append(True)
            elif has_cached_48:
                clip['videoInputPath'] = cache_48
                clip['videoInputIs48'] = True
                clip['needsInlineMinterpolate'] = False
                rife_needed_by_clip.append(False)
            else:
                clip['videoInputPath'] = src['path']
                clip['videoInputIs48'] = False
                clip['needsInlineMinterpolate'] = True
                rife_needed_by_clip.append(False)
        elif target_fps == 48 and is_source_natively_48fps(src):
            clip['effectiveInterpEngine'] = None
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = True
            clip['needsInlineMinterpolate'] = False
            rife_needed_by_clip.append(False)
        else:
            clip['effectiveInterpEngine'] = None
            clip['videoInputPath'] = src['path']
            clip['videoInputIs48'] = False
            clip['needsInlineMinterpolate'] = False
            rife_needed_by_clip.append(False)

    for bt_i, bt in enumerate(junction_transitions):
        if not (bt and bt.get('type') == 'ai_morph'):
            continue
        ca = t1_resolved[bt_i]
        cb = t1_resolved[bt_i + 1]
        eff_morph_eng = _resolve_effective_morph_engine(bt.get('morphEngine'))
        up_mode = normalize_morph_upscale_mode(bt.get('upscaleMode'))
        bh = _compute_ai_morph_hash(
            ca, ca['source'], cb, cb['source'],
            bt['rampFrames'], out_fps, eff_morph_eng,
            bool(ca.get('videoInputIs48')), ca.get('effectiveInterpEngine'),
            bool(cb.get('videoInputIs48')), cb.get('effectiveInterpEngine'),
            upscale_mode=up_mode,
        )
        bp = os.path.join(paths_obj['cacheDir'], 'bridge_{}.mp4'.format(bh))
        bt['bridgeHash'] = bh
        bt['bridgeVideoPath'] = bp
        bt['effectiveMorphEngine'] = eff_morph_eng
        bt['upscaleMode'] = up_mode
        bt['_morphPairIdx'] = bt_i

    target_chunk_sec = get_export_chunk_target_seconds()
    target_chunk_frames = max(24, js_round(target_chunk_sec * FPS))
    grace_chunk_frames = max(24, js_round(target_chunk_frames * 0.3))
    max_chunk_clips = get_export_chunk_max_clips()
    should_chunk = (total_track1_frames > target_chunk_frames) or (len(t1_resolved) > max_chunk_clips)

    if should_chunk:
        chunks = _partition_track1_into_chunks(
            t1_resolved,
            junction_transitions,
            target_chunk_frames,
            grace_chunk_frames,
            max_chunk_clips,
        )
        if len(chunks) >= 2:
            project_has_audio = len(audio_jobs) > 0
            encoding_sig = {
                'schema': EXPORT_CHUNK_CACHE_SCHEMA,
                'outW': out_w,
                'outH': out_h,
                'outFps': out_fps,
                'interpEngine': interp_engine,
                'codec': codec,
                'encoderUsed': video_codec_args[1],
                'videoCodecArgs': video_codec_args,
                'projectHasAudio': project_has_audio,
            }
            chunk_plans = []
            rife_tasks = []
            rife_seen_ids = set()
            ai_morph_tasks = []
            morph_seen_hashes = set()

            for ch in chunks:
                local_filters = _slice_filters_for_window(norm_filters, ch['startFrame'], ch['endFrame'])
                local_texts = _slice_texts_for_window(norm_texts, ch['startFrame'], ch['endFrame'], text_assets_dir, out_w, out_h, out_fps)
                local_audio = _slice_audio_jobs_for_window(audio_jobs, ch['startFrame'], ch['endFrame'])
                chunk_hash = _compute_export_chunk_hash(
                    encoding_sig,
                    ch['durationFrames'],
                    ch['clips'],
                    ch['junctionTransitions'],
                    local_filters,
                    local_audio,
                    local_texts=local_texts,
                )
                cache_path = os.path.join(paths_obj['exportChunksDir'], 'chunk_{}.mov'.format(chunk_hash))
                is_cached = os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0

                if not is_cached:
                    for c in ch['clips']:
                        if target_fps == 48 and c.get('effectiveInterpEngine') == 'rife' and not is_source_natively_48fps(c['source']):
                            sid = c['source']['id']
                            cache_48 = c['videoInputPath']
                            if not (os.path.isfile(cache_48) and os.path.getsize(cache_48) > 0) and sid not in rife_seen_ids:
                                rife_seen_ids.add(sid)
                                rife_tasks.append({
                                    'sourceId': sid,
                                    'sourcePath': c['source']['path'],
                                    'cachePath': cache_48,
                                    'cacheFile': os.path.basename(cache_48),
                                })
                    for bt in ch['junctionTransitions']:
                        if bt and bt.get('type') == 'ai_morph':
                            bh = bt.get('bridgeHash') or ''
                            bp = bt.get('bridgeVideoPath') or ''
                            p_idx = bt.get('_morphPairIdx')
                            if bp and not (os.path.isfile(bp) and os.path.getsize(bp) > 0) and bh not in morph_seen_hashes and p_idx is not None:
                                morph_seen_hashes.add(bh)
                                ca = t1_resolved[p_idx]
                                cb = t1_resolved[p_idx + 1]
                                ai_morph_tasks.append({
                                    'hash': bh,
                                    'cachePath': bp,
                                    'clipA': ca,
                                    'sourceA': ca['source'],
                                    'clipB': cb,
                                    'sourceB': cb['source'],
                                    'rampFrames': bt['rampFrames'],
                                    'outFps': out_fps,
                                    'morphEngine': bt.get('morphEngine') or 'auto',
                                    'upscaleMode': normalize_morph_upscale_mode(bt.get('upscaleMode')),
                                    'interpEngine': interp_engine,
                                })

                seg_spec = _build_segment_ffmpeg_spec(
                    ch['clips'],
                    ch['junctionTransitions'],
                    local_filters,
                    local_audio,
                    ch['durationFrames'],
                    project_has_audio,
                    out_w,
                    out_h,
                    out_fps,
                    fps_mult,
                    video_codec_args,
                    audio_bitrate,
                    mode='cache_chunk_mov',
                    local_texts=local_texts,
                )
                chunk_plans.append({
                    'index': ch['index'],
                    'startFrame': ch['startFrame'],
                    'endFrame': ch['endFrame'],
                    'durationFrames': ch['durationFrames'],
                    'durationSeconds': seg_spec['durationSeconds'],
                    'hash': chunk_hash,
                    'cachePath': cache_path,
                    'isCached': is_cached,
                    'outW': out_w,
                    'outH': out_h,
                    'outFps': out_fps,
                    'codec': codec,
                    'encoderUsed': video_codec_args[1],
                    'clipIds': [c.get('id') for c in ch['clips'] if c.get('id')],
                    'inputArgs': seg_spec['inputArgs'],
                    'filterComplex': seg_spec['filterComplex'],
                    'tailArgs': seg_spec['tailArgs'],
                })

            return {
                'chunked': True,
                'chunkCount': len(chunk_plans),
                'chunks': chunk_plans,
                'projectHasAudio': project_has_audio,
                'codec': codec,
                'audioBitrate': audio_bitrate,
                'outW': out_w,
                'outH': out_h,
                'outFps': out_fps,
                'timelineFrames24': int(total_track1_frames),
                'outFilename': out_filename,
                'outPath': out_path,
                'totalVideoSeconds': total_video_seconds,
                'encoderUsed': video_codec_args[1],
                'targetFps': target_fps,
                'interpolationEngine': interp_engine,
                'rifeTasks': rife_tasks,
                'aiMorphTasks': ai_morph_tasks,
                'pathsObj': paths_obj,
            }

    # Single-pass export for <= 5 min projects (or unsplittable single chunk)
    rife_tasks = []
    rife_seen_ids = set()
    for clip, needs_rife in zip(t1_resolved, rife_needed_by_clip):
        if needs_rife:
            src = clip['source']
            sid = src['id']
            if sid not in rife_seen_ids:
                rife_seen_ids.add(sid)
                rife_tasks.append({
                    'sourceId': sid,
                    'sourcePath': src['path'],
                    'cachePath': clip['videoInputPath'],
                    'cacheFile': os.path.basename(clip['videoInputPath']),
                })

    ai_morph_tasks = []
    morph_seen_hashes = set()
    for bt in junction_transitions:
        if bt and bt.get('type') == 'ai_morph':
            bh = bt.get('bridgeHash') or ''
            bp = bt.get('bridgeVideoPath') or ''
            p_idx = bt.get('_morphPairIdx')
            if bp and not (os.path.isfile(bp) and os.path.getsize(bp) > 0) and bh not in morph_seen_hashes and p_idx is not None:
                morph_seen_hashes.add(bh)
                ca = t1_resolved[p_idx]
                cb = t1_resolved[p_idx + 1]
                ai_morph_tasks.append({
                    'hash': bh,
                    'cachePath': bp,
                    'clipA': ca,
                    'sourceA': ca['source'],
                    'clipB': cb,
                    'sourceB': cb['source'],
                    'rampFrames': bt['rampFrames'],
                    'outFps': out_fps,
                    'morphEngine': bt.get('morphEngine') or 'auto',
                    'upscaleMode': normalize_morph_upscale_mode(bt.get('upscaleMode')),
                    'interpEngine': interp_engine,
                })

    local_filters = _slice_filters_for_window(norm_filters, 0, max(1, total_track1_frames))
    local_texts = _slice_texts_for_window(norm_texts, 0, max(1, total_track1_frames), text_assets_dir, out_w, out_h, out_fps)
    local_audio = _slice_audio_jobs_for_window(audio_jobs, 0, max(1, total_track1_frames))
    seg_spec = _build_segment_ffmpeg_spec(
        t1_resolved,
        junction_transitions,
        local_filters,
        local_audio,
        max(1, total_track1_frames),
        len(audio_jobs) > 0,
        out_w,
        out_h,
        out_fps,
        fps_mult,
        video_codec_args,
        audio_bitrate,
        mode='final_mp4',
        local_texts=local_texts,
    )

    ffmpeg_args = list(seg_spec['inputArgs'])
    filter_complex = seg_spec['filterComplex']
    filter_script_path = None
    if len(filter_complex) > 24000:
        os.makedirs(paths_obj['exportsDir'], exist_ok=True)
        filter_script_path = os.path.join(paths_obj['exportsDir'], '.filter_{}.txt'.format(int(time.time() * 1000)))
        with open(filter_script_path, 'w', encoding='utf-8', newline='\n') as f:
            f.write(filter_complex)
        ffmpeg_args.extend([get_ffmpeg_filter_complex_file_flag(), filter_script_path])
    else:
        ffmpeg_args.extend(['-filter_complex', filter_complex])
    ffmpeg_args.extend(seg_spec['tailArgs'])
    ffmpeg_args.append(out_path)

    return {
        'chunked': False,
        'chunkCount': 0,
        'ffmpegArgs': ffmpeg_args,
        'outFilename': out_filename,
        'outPath': out_path,
        'totalVideoSeconds': total_video_seconds,
        'filterScriptPath': filter_script_path,
        'encoderUsed': video_codec_args[1],
        'targetFps': target_fps,
        'outW': out_w,
        'outH': out_h,
        'codec': codec,
        'timelineFrames24': int(total_track1_frames),
        'interpolationEngine': interp_engine,
        'rifeTasks': rife_tasks,
        'aiMorphTasks': ai_morph_tasks,
        'pathsObj': paths_obj,
    }


def _run_ffmpeg_monitored(job_id, ffmpeg_args, cancel_event, on_time_cb=None):
    stderr_tail = ''
    proc = subprocess.Popen(
        [ffmpeg_path] + ffmpeg_args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    _register_and_check_cancel_proc(job_id, proc, cancel_event)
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
        if on_time_cb:
            for line in lines:
                t = parse_ffmpeg_time_to_seconds(line)
                if t is not None:
                    on_time_cb(t)
    if carry and on_time_cb:
        t = parse_ffmpeg_time_to_seconds(carry)
        if t is not None:
            on_time_cb(t)

    code = proc.wait()
    _unregister_export_job_proc(job_id, proc)
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('Export cancelled by user')
    return code, stderr_tail


def _get_ai_morph_lock(bridge_hash):
    with ai_morph_inflight_lock:
        lk = ai_morph_inflight_locks.get(bridge_hash)
        if lk is None:
            lk = threading.Lock()
            ai_morph_inflight_locks[bridge_hash] = lk
        return lk


def _resolve_effective_morph_engine(requested):
    req = normalize_morph_engine(requested)
    if req == 'auto':
        return 'rife' if (rife_path and rife_model_dir) else 'ffmpeg'
    if req == 'rife':
        if not (rife_path and rife_model_dir):
            refresh_tool_binaries(reprobe_hw=False)
        if not (rife_path and rife_model_dir):
            raise ValueError(_format_rife_missing_error(for_morph=True))
        return 'rife'
    return 'ffmpeg'


def _build_clip_grade_vf_parts(clip, include_mirror=True):
    parts = []
    if include_mirror and bool(clip.get('mirrored')):
        parts.append('hflip')
    g = normalize_clip_color_fields(clip)
    exposure = g['exposure']
    brightness = g['brightness']
    contrast = g['contrast']
    gamma = g['gamma']
    highlights = g['highlights']
    shadows = g['shadows']
    whites = g['whites']
    blacks = g['blacks']
    fade = g['fade']
    temperature = g['temperature']
    tint = g['tint']
    saturation = g['saturation']
    vibrance = g['vibrance']
    hue = g['hue']
    red = g['red']
    green = g['green']
    blue = g['blue']
    split_sr, split_sg, split_sb = g['splitShadR'], g['splitShadG'], g['splitShadB']
    split_mr, split_mg, split_mb = g['splitMidR'], g['splitMidG'], g['splitMidB']
    split_hr, split_hg, split_hb = g['splitHighR'], g['splitHighG'], g['splitHighB']
    sharpen = g['sharpen']
    vignette = g['vignette']
    lut_file = g['lutFile']
    lut_intensity = g['lutIntensity']

    if exposure != 0:
        exp_factor = '{:.3f}'.format(1.0 + exposure / 100.0)
        parts.extend([
            'format=yuv420p',
            "lutyuv=y='clip(16+(val-16)*{},16,235)'".format(exp_factor),
        ])
    if brightness != 0 or contrast != 0 or gamma != 0 or saturation != 0:
        eq_args = []
        if contrast != 0 or saturation != 0:
            eq_args.append('contrast={:.3f}'.format(1.0 + contrast / 100.0))
            eq_args.append('saturation={:.3f}'.format(1.0 + saturation / 100.0))
        if brightness != 0:
            eq_args.append('brightness={:.3f}'.format((brightness / 100.0) * 0.35))
        if gamma != 0:
            eq_args.append('gamma={:.3f}'.format(2.0 ** (gamma / 100.0)))
        parts.append('eq=' + ':'.join(eq_args))
    if highlights != 0 or shadows != 0 or whites != 0 or blacks != 0 or fade > 0:
        ts = [0.0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1.0]
        pts = []
        prev_y = 0.0
        for t in ts:
            y = _eval_tone_curve(t, highlights, shadows, whites, blacks, fade)
            if y < prev_y:
                y = prev_y
            prev_y = y
            pts.append('{:g}/{:.4f}'.format(t, y))
        parts.append("curves=all='{}':interp=pchip".format(' '.join(pts)))
    if vibrance != 0:
        parts.append('vibrance=intensity={:.3f}'.format(vibrance / 100.0))
    if hue != 0:
        parts.append('hue=h={}'.format(hue))
    if temperature != 0 or tint != 0 or red != 0 or green != 0 or blue != 0:
        temp = temperature / 100.0
        tn = tint / 100.0
        wb_r = max(0.2, min(2.0, 1.0 + temp * 0.25 + tn * 0.12))
        wb_g = max(0.2, min(2.0, 1.0 - tn * 0.22))
        wb_b = max(0.2, min(2.0, 1.0 - temp * 0.25 + tn * 0.12))
        r_gain = max(0.0, (1.0 + red / 100.0) * wb_r)
        g_gain = max(0.0, (1.0 + green / 100.0) * wb_g)
        b_gain = max(0.0, (1.0 + blue / 100.0) * wb_b)
        parts.extend([
            'colorchannelmixer=rr={:.3f}:gg={:.3f}:bb={:.3f}'.format(r_gain, g_gain, b_gain),
            'format=yuv420p',
        ])
    if any(v != 0 for v in (split_sr, split_sg, split_sb, split_mr, split_mg, split_mb, split_hr, split_hg, split_hb)):
        sc = 0.55 / 100.0
        parts.extend([
            'colorbalance=rs={:.3f}:gs={:.3f}:bs={:.3f}:rm={:.3f}:gm={:.3f}:bm={:.3f}:rh={:.3f}:gh={:.3f}:bh={:.3f}:pl=1'.format(
                split_sr * sc, split_sg * sc, split_sb * sc,
                split_mr * sc, split_mg * sc, split_mb * sc,
                split_hr * sc, split_hg * sc, split_hb * sc,
            ),
            'format=yuv420p',
        ])
    if lut_file and lut_intensity > 0:
        resolved_lut = _resolve_custom_lut_path(lut_file)
        if resolved_lut:
            eff_lut, is_1d = _get_blended_lut_path(resolved_lut, lut_intensity)
            if eff_lut:
                esc_lut = _escape_ffmpeg_filter_path(eff_lut)
                if is_1d:
                    parts.extend(['format=rgb24', "lut1d=file='{}'".format(esc_lut), 'format=yuv420p'])
                else:
                    parts.extend(['format=rgb24', "lut3d=file='{}':interp=tetrahedral".format(esc_lut), 'format=yuv420p'])
    if sharpen > 0:
        parts.append('cas=strength={:.3f}'.format(sharpen / 100.0))
    if vignette > 0:
        angle = 0.25 + (vignette / 100.0) * 1.15
        parts.append('vignette=angle={:.4f}:mode=forward'.format(angle))
    elif vignette < 0:
        angle = 0.25 + (abs(vignette) / 100.0) * 0.95
        parts.append('vignette=angle={:.4f}:mode=backward'.format(angle))
    return parts


def _resolve_clip_video_input(paths_obj, clip, source, target_fps, interp_engine):
    clip_forced = normalize_forced_48_engine(clip.get('forced48Engine'))
    clip_engine = clip_forced or normalize_interpolation_engine(interp_engine)
    if target_fps == 48 and clip_forced == 'keep24':
        return source.get('path') or '', False, 'keep24'
    if target_fps == 48 and is_source_natively_48fps(source):
        return source.get('path') or '', True, None
    if target_fps == 48 and not is_source_natively_48fps(source):
        cache_48 = get_source_48_cache_path(paths_obj, source['id'], clip_engine, source)
        if os.path.isfile(cache_48) and os.path.getsize(cache_48) > 0:
            return cache_48, True, clip_engine
        return source.get('path') or '', False, None
    return source.get('path') or '', False, None


def _compute_ai_morph_canvas_size(src_a, src_b):
    w_a = max(0, js_round(to_number((src_a or {}).get('width'), 0)))
    h_a = max(0, js_round(to_number((src_a or {}).get('height'), 0)))
    w_b = max(0, js_round(to_number((src_b or {}).get('width'), 0)))
    if w_a <= 0 or h_a <= 0:
        return 1920, 1080
    bw = min(3840, max(w_a, w_b))
    bw = max(2, (bw // 2) * 2)
    bh = js_round(bw * (float(h_a) / float(w_a)))
    if bh > 2160:
        bh = 2160
        bw = js_round(bh * (float(w_a) / float(h_a)))
        bw = max(2, min(3840, (bw // 2) * 2))
    bh = max(2, (bh // 2) * 2)
    return bw, bh


def _compute_ai_morph_hash(
    clip_a,
    src_a,
    clip_b,
    src_b,
    ramp_frames,
    out_fps,
    effective_engine,
    video_is_48_a=False,
    video_eng_a=None,
    video_is_48_b=False,
    video_eng_b=None,
    upscale_mode='none',
):
    bw, bh = _compute_ai_morph_canvas_size(src_a, src_b)
    safe_upscale = normalize_morph_upscale_mode(upscale_mode)
    use_esrgan = bool(safe_upscale != 'none' and realesrgan_path and realesrgan_model_dir and realesrgan_model_name)

    def _clip_sig(clip, src, is_48, v_eng):
        src_path = (src or {}).get('path') or ''
        spd = to_number(clip.get('speed'), 1.0)
        speed = spd if spd > 0 else 1.0
        in_f = max(0, js_round(to_number(clip.get('inFrame'), 0)))
        raw_out = to_number(clip.get('outFrame'), 0)
        out_f = max(in_f + 1, js_round(raw_out if raw_out > 0 else in_f + 1))
        return {
            'sourcePath': os.path.abspath(str(src_path)) if src_path else '',
            'sourceStat': _get_file_stat_sig(src_path),
            'videoInputIs48': bool(is_48),
            'videoInputEngine': v_eng,
            'inFrame': in_f,
            'outFrame': out_f,
            'speed': round(float(speed), 6),
            'reversed': bool(clip.get('reversed')),
            'mirrored': bool(clip.get('mirrored')),
            **normalize_clip_color_fields(clip),
            'lutStat': _get_file_stat_sig(_resolve_custom_lut_path(clip.get('lutFile'))),
        }

    payload = {
        'schema': AI_MORPH_CACHE_SCHEMA,
        'clipA': _clip_sig(clip_a, src_a, video_is_48_a, video_eng_a),
        'clipB': _clip_sig(clip_b, src_b, video_is_48_b, video_eng_b),
        'rampFrames': max(2, min(24, js_round(to_number(ramp_frames, 8)))),
        'outFps': 48 if out_fps == 48 else 24,
        'effectiveEngine': effective_engine,
        'rifeModelName': os.path.basename(rife_model_dir) if (effective_engine == 'rife' and rife_model_dir) else None,
        'upscaleMode': safe_upscale,
        'upscalerHint': realesrgan_model_name if use_esrgan else ('ffmpeg_cas' if safe_upscale != 'none' else None),
        'bw': bw,
        'bh': bh,
    }
    raw = json.dumps(payload, sort_keys=True, separators=(',', ':')).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()[:20]


def _extract_clip_boundary_frame(video_path, is_48, clip, which_end, out_fps, bw, bh, out_png, cancel_event=None, job_id=None):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    in_fps = 48.0 if is_48 else float(FPS)
    fps_mult = 2 if out_fps == 48 else 1
    in_f = max(0, js_round(to_number(clip.get('inFrame'), 0)))
    raw_out = to_number(clip.get('outFrame'), 0)
    out_f = max(in_f + 1, js_round(raw_out if raw_out > 0 else in_f + 1))
    spd = to_number(clip.get('speed'), 1.0)
    speed = spd if spd > 0 else 1.0
    reversed_flag = bool(clip.get('reversed'))

    dur_24 = get_post_speed_duration_frames(in_f, out_f, speed)
    dur_out = max(1, dur_24 * fps_mult)
    in_sec = in_f / float(FPS)
    max_sec = max(in_sec, (out_f / float(FPS)) - (1.0 / in_fps))

    if which_end == 'first':
        target_sec = max_sec if reversed_flag else in_sec
    else:
        rel_sec = ((dur_out - 1) / float(out_fps)) * speed
        if reversed_flag:
            target_sec = max(in_sec, min(max_sec, (out_f / float(FPS)) - rel_sec - (1.0 / in_fps)))
        else:
            target_sec = max(in_sec, min(max_sec, in_sec + rel_sec))

    vf_parts = _build_clip_grade_vf_parts(clip)
    vf_parts.extend([
        'scale={}:{}:flags=lanczos:force_original_aspect_ratio=decrease'.format(bw, bh),
        'pad={}:{}:(ow-iw)/2:(oh-ih)/2:black'.format(bw, bh),
        'setsar=1',
        'format=rgb24',
    ])
    vf_str = ','.join(vf_parts)

    if str(video_path or '').lower().endswith('.png'):
        args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-i', video_path,
            '-frames:v', '1',
            '-vf', vf_str,
            out_png,
        ]
    else:
        args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', '{:.6f}'.format(max(0.0, target_sec)),
            '-i', video_path,
            '-frames:v', '1',
            '-vf', vf_str,
            out_png,
        ]
    res = _run_cancellable_capture(args, timeout_sec=120, cancel_event=cancel_event, job_id=job_id)
    if res.returncode == 0 and os.path.isfile(out_png) and os.path.getsize(out_png) > 0:
        return

    near_eof = (which_end == 'last' and not reversed_flag) or (which_end == 'first' and reversed_flag)
    if near_eof:
        retry_args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-sseof', '-0.15',
            '-i', video_path,
            '-update', '1',
            '-frames:v', '1',
            '-vf', vf_str,
            out_png,
        ]
    else:
        retry_args = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-ss', '0',
            '-i', video_path,
            '-frames:v', '1',
            '-vf', vf_str,
            out_png,
        ]
    retry_res = _run_cancellable_capture(retry_args, timeout_sec=120, cancel_event=cancel_event, job_id=job_id)
    if retry_res.returncode != 0 or not os.path.isfile(out_png) or os.path.getsize(out_png) == 0:
        err_msg = (retry_res.stderr or res.stderr).decode('utf-8', errors='replace').strip()
        raise RuntimeError(err_msg or 'Failed extracting {} boundary frame from {}'.format(which_end, os.path.basename(video_path)))


def _compute_eased_morph_timesteps(total_frames):
    out = []
    m = max(1, int(total_frames))
    for k in range(1, m + 1):
        u = float(k) / float(m + 1)
        t = 0.30 * u + 0.70 * (0.5 - 0.5 * math.cos(math.pi * u))
        out.append(max(0.01, min(0.99, t)))
    return out


def _generate_ai_morph_frames_rife_doubling(frame_a, frame_b, out_frames_dir, total_frames, cancel_event=None, job_id=None):
    work_dir = tempfile.mkdtemp(prefix='gcut_morph_rife_d_')
    try:
        cur_dir = os.path.join(work_dir, 'pass_0')
        os.makedirs(cur_dir, exist_ok=True)
        shutil.copy2(frame_a, os.path.join(cur_dir, '00000001.png'))
        shutil.copy2(frame_b, os.path.join(cur_dir, '00000002.png'))
        cur_count = 2
        depth = min(5, max(2, int(math.ceil(math.log2(max(2, total_frames + 1)))) + 1))

        for p_idx in range(depth):
            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')
            next_dir = os.path.join(work_dir, 'pass_{}'.format(p_idx + 1))
            os.makedirs(next_dir, exist_ok=True)
            rife_args = [
                rife_path,
                '-i', cur_dir,
                '-o', next_dir,
                '-m', rife_model_dir,
                '-f', '%08d.png',
                '-j', '2:2:2',
            ]
            res = _run_cancellable_capture(rife_args, timeout_sec=600, cancel_event=cancel_event, job_id=job_id)
            if res.returncode != 0:
                err_txt = (res.stderr or res.stdout).decode('utf-8', errors='replace').strip()
                raise RuntimeError(err_txt or 'rife-ncnn-vulkan doubling failed with code {}'.format(res.returncode))
            out_files = sorted(f for f in os.listdir(next_dir) if f.lower().endswith('.png'))
            expected_span = max(2, 2 * cur_count - 1)
            if len(out_files) > expected_span:
                for extra in out_files[expected_span:]:
                    os.unlink(os.path.join(next_dir, extra))
                out_files = out_files[:expected_span]
            cur_dir = next_dir
            cur_count = len(out_files)
            if cur_count < 3:
                raise RuntimeError('RIFE doubling produced fewer than 3 frames')

        final_files = sorted(f for f in os.listdir(cur_dir) if f.lower().endswith('.png'))
        k_total = len(final_files)
        t_list = _compute_eased_morph_timesteps(total_frames)
        os.makedirs(out_frames_dir, exist_ok=True)
        for out_idx, t_val in enumerate(t_list, start=1):
            pick = max(1, min(k_total - 2, js_round(t_val * (k_total - 1))))
            shutil.copy2(
                os.path.join(cur_dir, final_files[pick]),
                os.path.join(out_frames_dir, '{:08d}.png'.format(out_idx)),
            )
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _generate_ai_morph_frames_rife(frame_a, frame_b, out_frames_dir, total_frames, cancel_event=None, job_id=None):
    if not (rife_path and rife_model_dir):
        raise RuntimeError('RIFE AI engine is unavailable')
    os.makedirs(out_frames_dir, exist_ok=True)
    model_name = os.path.basename(rife_model_dir).lower()
    if 'v4' in model_name:
        t_list = _compute_eased_morph_timesteps(total_frames)
        use_doubling = False
        for k, t_k in enumerate(t_list, start=1):
            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')
            out_png = os.path.join(out_frames_dir, '{:08d}.png'.format(k))
            rife_args = [
                rife_path,
                '-0', frame_a,
                '-1', frame_b,
                '-o', out_png,
                '-m', rife_model_dir,
                '-s', '{:.6f}'.format(t_k),
            ]
            res = _run_cancellable_capture(rife_args, timeout_sec=180, cancel_event=cancel_event, job_id=job_id)
            if res.returncode != 0 or not os.path.isfile(out_png) or os.path.getsize(out_png) == 0:
                if k == 1:
                    use_doubling = True
                    break
                err_txt = (res.stderr or res.stdout).decode('utf-8', errors='replace').strip()
                raise RuntimeError(err_txt or 'rife-ncnn-vulkan frame {} failed'.format(k))
        if not use_doubling:
            return
        for fname in os.listdir(out_frames_dir):
            if fname.lower().endswith('.png'):
                os.unlink(os.path.join(out_frames_dir, fname))

    _generate_ai_morph_frames_rife_doubling(frame_a, frame_b, out_frames_dir, total_frames, cancel_event=cancel_event, job_id=job_id)


def _generate_ai_morph_frames_ffmpeg(frame_a, frame_b, out_frames_dir, total_frames, cancel_event=None, job_id=None):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    m = max(1, int(total_frames))
    os.makedirs(out_frames_dir, exist_ok=True)
    fc = (
        '[0:v]format=yuv420p,split=2[a0][a1];'
        '[1:v]format=yuv420p,split=2[b0][b1];'
        '[a0][a1][b0][b1]concat=n=4:v=1:a=0,settb=1/1000,setpts=N*1000,'
        'minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none,'
        'trim=start_frame={sf}:end_frame={ef},setpts=PTS-STARTPTS'
    ).format(fps=m + 1, sf=m + 2, ef=2 * m + 2)
    args = [
        ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
        '-i', frame_a,
        '-i', frame_b,
        '-filter_complex', fc,
        os.path.join(out_frames_dir, '%08d.png'),
    ]
    res = _run_cancellable_capture(args, timeout_sec=600, cancel_event=cancel_event, job_id=job_id)
    if res.returncode != 0:
        err_txt = res.stderr.decode('utf-8', errors='replace').strip()
        raise RuntimeError(err_txt or 'FFmpeg minterpolate morph failed with code {}'.format(res.returncode))
    produced = sorted(f for f in os.listdir(out_frames_dir) if f.lower().endswith('.png'))
    if not produced:
        raise RuntimeError('FFmpeg minterpolate morph yielded 0 frames')
    if len(produced) > m:
        for extra in produced[m:]:
            os.unlink(os.path.join(out_frames_dir, extra))
        produced = produced[:m]
    while len(produced) < m:
        dst_name = '{:08d}.png'.format(len(produced) + 1)
        shutil.copy2(os.path.join(out_frames_dir, produced[-1]), os.path.join(out_frames_dir, dst_name))
        produced.append(dst_name)


def _compute_ai_morph_output_size(bw, bh, upscale_mode):
    safe_up = normalize_morph_upscale_mode(upscale_mode)
    if safe_up != 'upscale_2x':
        return bw, bh
    up_w = max(2, (min(3840, bw * 2) // 2) * 2)
    up_h = max(2, (js_round(up_w * (float(bh) / float(bw))) // 2) * 2)
    if up_h > 2160:
        up_h = 2160
        up_w = max(2, min(3840, (js_round(up_h * (float(bw) / float(bh))) // 2) * 2))
    return up_w, up_h


def _apply_ai_morph_upscale(frames_dir, total_frames, bw, bh, upscale_mode, cancel_event=None, job_id=None):
    safe_up = normalize_morph_upscale_mode(upscale_mode)
    if safe_up == 'none':
        return frames_dir, bw, bh, None

    out_w, out_h = _compute_ai_morph_output_size(bw, bh, safe_up)
    work_parent = os.path.dirname(frames_dir)
    enhanced_dir = os.path.join(work_parent, 'frames_enhanced')
    shutil.rmtree(enhanced_dir, ignore_errors=True)
    os.makedirs(enhanced_dir, exist_ok=True)

    if realesrgan_path and realesrgan_model_dir and realesrgan_model_name:
        esr_dir = os.path.join(work_parent, 'frames_esr')
        shutil.rmtree(esr_dir, ignore_errors=True)
        os.makedirs(esr_dir, exist_ok=True)
        esr_args = [
            realesrgan_path,
            '-i', frames_dir,
            '-o', esr_dir,
            '-m', realesrgan_model_dir,
            '-n', realesrgan_model_name,
            '-s', str(realesrgan_model_scale),
            '-f', 'png',
        ]
        try:
            esr_res = _run_cancellable_capture(esr_args, timeout_sec=900, cancel_event=cancel_event, job_id=job_id)
            esr_pngs = sorted(f for f in os.listdir(esr_dir) if f.lower().endswith('.png'))
            if esr_res.returncode == 0 and len(esr_pngs) >= total_frames:
                scale_args = [
                    ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                    '-i', os.path.join(esr_dir, '%08d.png'),
                    '-frames:v', str(total_frames),
                    '-vf', 'scale={}:{}:flags=lanczos+accurate_rnd,format=rgb24'.format(out_w, out_h),
                    os.path.join(enhanced_dir, '%08d.png'),
                ]
                sc_res = _run_cancellable_capture(scale_args, timeout_sec=300, cancel_event=cancel_event, job_id=job_id)
                sc_pngs = sorted(f for f in os.listdir(enhanced_dir) if f.lower().endswith('.png'))
                if sc_res.returncode == 0 and len(sc_pngs) >= total_frames:
                    return enhanced_dir, out_w, out_h, 'realesrgan'
        except _ExportCancelledError:
            raise
        except Exception:
            pass
        for fn in os.listdir(enhanced_dir):
            if fn.lower().endswith('.png'):
                os.unlink(os.path.join(enhanced_dir, fn))

    if safe_up == 'restore_1x':
        ss_w = max(2, (min(3840, bw * 2) // 2) * 2)
        ss_h = max(2, (min(2160, bh * 2) // 2) * 2)
        vf = (
            'scale={ss_w}:{ss_h}:flags=lanczos+accurate_rnd,'
            'cas=strength=0.65,unsharp=5:5:0.45:3:3:0.0,'
            'scale={out_w}:{out_h}:flags=lanczos+accurate_rnd,'
            'cas=strength=0.25,format=rgb24'
        ).format(ss_w=ss_w, ss_h=ss_h, out_w=out_w, out_h=out_h)
    else:
        vf = (
            'scale={out_w}:{out_h}:flags=lanczos+accurate_rnd,'
            'cas=strength=0.72,unsharp=5:5:0.55:3:3:0.0,format=rgb24'
        ).format(out_w=out_w, out_h=out_h)

    args = [
        ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
        '-i', os.path.join(frames_dir, '%08d.png'),
        '-frames:v', str(total_frames),
        '-vf', vf,
        os.path.join(enhanced_dir, '%08d.png'),
    ]
    res = _run_cancellable_capture(args, timeout_sec=600, cancel_event=cancel_event, job_id=job_id)
    if res.returncode != 0:
        err_txt = res.stderr.decode('utf-8', errors='replace').strip()
        raise RuntimeError(err_txt or 'FFmpeg upscale/sharpen failed with code {}'.format(res.returncode))
    produced = sorted(f for f in os.listdir(enhanced_dir) if f.lower().endswith('.png'))
    if not produced:
        raise RuntimeError('FFmpeg upscale/sharpen yielded 0 frames')
    return enhanced_dir, out_w, out_h, 'ffmpeg'


def _ensure_ai_morph_bridge(
    paths_obj,
    clip_a,
    src_a,
    clip_b,
    src_b,
    ramp_frames,
    out_fps,
    morph_engine='auto',
    upscale_mode='none',
    interp_engine='ffmpeg',
    force=False,
    cancel_event=None,
    job_id=None,
    explicit_video_a=None,
    explicit_video_b=None,
):
    ensure_project_dirs(paths_obj)
    req_engine = normalize_morph_engine(morph_engine)
    eff_engine = _resolve_effective_morph_engine(req_engine)
    safe_upscale = normalize_morph_upscale_mode(upscale_mode)
    safe_ramp = max(2, min(24, js_round(to_number(ramp_frames, 8))))
    safe_out_fps = 48 if out_fps == 48 else 24
    fps_mult = 2 if safe_out_fps == 48 else 1
    total_frames = safe_ramp * fps_mult
    bw, bh = _compute_ai_morph_canvas_size(src_a, src_b)

    if explicit_video_a is not None:
        v_path_a, v_is_48_a, v_eng_a = explicit_video_a
    else:
        v_path_a, v_is_48_a, v_eng_a = _resolve_clip_video_input(paths_obj, clip_a, src_a, safe_out_fps, interp_engine)
    if explicit_video_b is not None:
        v_path_b, v_is_48_b, v_eng_b = explicit_video_b
    else:
        v_path_b, v_is_48_b, v_eng_b = _resolve_clip_video_input(paths_obj, clip_b, src_b, safe_out_fps, interp_engine)

    if not v_path_a or not os.path.isfile(str(v_path_a)):
        raise ValueError('Missing video file for Clip A: {}'.format((src_a or {}).get('name') or 'Clip A'))
    if not v_path_b or not os.path.isfile(str(v_path_b)):
        raise ValueError('Missing video file for Clip B: {}'.format((src_b or {}).get('name') or 'Clip B'))

    bridge_hash = _compute_ai_morph_hash(
        clip_a, src_a, clip_b, src_b,
        safe_ramp, safe_out_fps, eff_engine,
        v_is_48_a, v_eng_a, v_is_48_b, v_eng_b,
        upscale_mode=safe_upscale,
    )
    video_file = 'bridge_{}.mp4'.format(bridge_hash)
    preview_file = 'bridge_{}_preview.jpg'.format(bridge_hash)
    meta_file = 'bridge_{}.json'.format(bridge_hash)
    video_path = os.path.join(paths_obj['cacheDir'], video_file)
    preview_path = os.path.join(paths_obj['cacheDir'], preview_file)
    meta_path = os.path.join(paths_obj['cacheDir'], meta_file)
    preview_url = '/api/projects/{}/cache/{}'.format(urllib.parse.quote(paths_obj['id']), urllib.parse.quote(preview_file))

    lock = _get_ai_morph_lock(bridge_hash)
    with lock:
        if cancel_event is not None and cancel_event.is_set():
            raise _ExportCancelledError('Export cancelled by user')
        if (
            not force
            and os.path.isfile(video_path) and os.path.getsize(video_path) > 0
            and os.path.isfile(preview_path) and os.path.getsize(preview_path) > 0
            and os.path.isfile(meta_path) and os.path.getsize(meta_path) > 0
        ):
            try:
                with open(meta_path, 'r', encoding='utf-8') as f:
                    cached_meta = json.load(f)
                if isinstance(cached_meta, dict) and cached_meta.get('hash') == bridge_hash:
                    cached_meta['cached'] = True
                    cached_meta['previewUrl'] = preview_url
                    return cached_meta
            except Exception:
                pass

        work_dir = tempfile.mkdtemp(prefix='gcut_morph_')
        tmp_mp4 = os.path.join(paths_obj['cacheDir'], '.tmp_bridge_{}_{}.mp4'.format(bridge_hash, secrets.token_hex(3)))
        tmp_jpg = os.path.join(paths_obj['cacheDir'], '.tmp_bridge_{}_{}.jpg'.format(bridge_hash, secrets.token_hex(3)))
        tmp_json = os.path.join(paths_obj['cacheDir'], '.tmp_bridge_{}_{}.json'.format(bridge_hash, secrets.token_hex(3)))
        try:
            frame_a = os.path.join(work_dir, 'frame_a.png')
            frame_b = os.path.join(work_dir, 'frame_b.png')
            frames_dir = os.path.join(work_dir, 'frames')
            os.makedirs(frames_dir, exist_ok=True)

            _extract_clip_boundary_frame(v_path_a, v_is_48_a, clip_a, 'last', safe_out_fps, bw, bh, frame_a, cancel_event=cancel_event, job_id=job_id)
            _extract_clip_boundary_frame(v_path_b, v_is_48_b, clip_b, 'first', safe_out_fps, bw, bh, frame_b, cancel_event=cancel_event, job_id=job_id)

            engine_used = eff_engine
            if eff_engine == 'rife':
                try:
                    _generate_ai_morph_frames_rife(frame_a, frame_b, frames_dir, total_frames, cancel_event=cancel_event, job_id=job_id)
                except _ExportCancelledError:
                    raise
                except Exception:
                    if req_engine != 'auto':
                        raise
                    for fname in os.listdir(frames_dir):
                        if fname.lower().endswith('.png'):
                            os.unlink(os.path.join(frames_dir, fname))
                    engine_used = 'ffmpeg'
                    _generate_ai_morph_frames_ffmpeg(frame_a, frame_b, frames_dir, total_frames, cancel_event=cancel_event, job_id=job_id)
            else:
                _generate_ai_morph_frames_ffmpeg(frame_a, frame_b, frames_dir, total_frames, cancel_event=cancel_event, job_id=job_id)

            final_frames_dir, out_w, out_h, upscaler_used = _apply_ai_morph_upscale(
                frames_dir, total_frames, bw, bh, safe_upscale, cancel_event=cancel_event, job_id=job_id
            )

            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')

            enc_args = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-framerate', str(safe_out_fps),
                '-i', os.path.join(final_frames_dir, '%08d.png'),
                '-frames:v', str(total_frames),
                '-c:v', 'libx264', '-preset', 'fast', '-crf', '12',
                '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
                '-video_track_timescale', str(safe_out_fps * 1000),
                '-an', tmp_mp4,
            ]
            enc_res = _run_cancellable_capture(enc_args, timeout_sec=300, cancel_event=cancel_event, job_id=job_id)
            if enc_res.returncode != 0 or not os.path.isfile(tmp_mp4) or os.path.getsize(tmp_mp4) == 0:
                raise RuntimeError(enc_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed encoding AI Morph bridge MP4')

            max_cell_w = 1280 if total_frames <= 24 else 960
            cell_w = max(2, (min(max_cell_w, out_w) // 2) * 2)
            cell_h = max(2, (js_round(cell_w * (float(out_h) / float(out_w))) // 2) * 2)
            cols = min(4 if total_frames <= 16 else 6, total_frames)
            rows = int(math.ceil(float(total_frames) / float(cols)))
            sprite_args = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-framerate', str(safe_out_fps),
                '-i', os.path.join(final_frames_dir, '%08d.png'),
                '-frames:v', str(total_frames),
                '-vf', 'scale={}:{}:flags=lanczos,tile={}x{}'.format(cell_w, cell_h, cols, rows),
                '-q:v', '2',
                tmp_jpg,
            ]
            spr_res = _run_cancellable_capture(sprite_args, timeout_sec=180, cancel_event=cancel_event, job_id=job_id)
            if spr_res.returncode != 0 or not os.path.isfile(tmp_jpg) or os.path.getsize(tmp_jpg) == 0:
                raise RuntimeError(spr_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed generating AI Morph preview sprite')

            meta = {
                'cached': False,
                'hash': bridge_hash,
                'engineUsed': engine_used,
                'upscaleMode': safe_upscale,
                'upscalerUsed': upscaler_used,
                'fps': safe_out_fps,
                'frames': total_frames,
                'cols': cols,
                'rows': rows,
                'cellW': cell_w,
                'cellH': cell_h,
                'width': out_w,
                'height': out_h,
                'videoFile': video_file,
                'previewFile': preview_file,
                'previewUrl': preview_url,
            }
            with open(tmp_json, 'w', encoding='utf-8', newline='\n') as f:
                json.dump(meta, f, indent=2)
            os.replace(tmp_mp4, video_path)
            os.replace(tmp_jpg, preview_path)
            os.replace(tmp_json, meta_path)
            return meta
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)
            for tp in (tmp_mp4, tmp_jpg, tmp_json):
                if os.path.exists(tp):
                    try:
                        os.unlink(tp)
                    except Exception:
                        pass


def _run_export_worker(job_id, plan):
    cancel_event = None
    temp_cleanup_paths = []
    with export_jobs_lock:
        rt = export_job_runtime.get(job_id)
        if rt is not None:
            cancel_event = rt.get('cancelEvent')
    try:
        if cancel_event is not None and cancel_event.is_set():
            raise _ExportCancelledError('Export cancelled by user')
        rife_tasks = plan.get('rifeTasks') or []
        ai_morph_tasks = plan.get('aiMorphTasks') or []
        is_chunked = bool(plan.get('chunked'))
        if rife_tasks and ai_morph_tasks:
            rife_end_pct = 45
            ffmpeg_base_pct = 55 if is_chunked else 60
        elif rife_tasks:
            rife_end_pct = 55 if is_chunked else 60
            ffmpeg_base_pct = rife_end_pct
        elif ai_morph_tasks:
            rife_end_pct = 0
            ffmpeg_base_pct = 25
        else:
            rife_end_pct = 0
            ffmpeg_base_pct = 0

        if rife_tasks:
            total_tasks = len(rife_tasks)
            for t_idx, task in enumerate(rife_tasks):
                if cancel_event is not None and cancel_event.is_set():
                    raise _ExportCancelledError('Export cancelled by user')
                cache_path = task['cachePath']
                if not (os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0):
                    def on_rife_pct(sub_pct, idx=t_idx):
                        overall = min(rife_end_pct - 1, js_round(((idx + (sub_pct / 100.0)) / float(total_tasks)) * float(rife_end_pct)))
                        with export_jobs_lock:
                            job = export_jobs.get(job_id)
                            if job is not None and job.get('status') == 'running':
                                job['stage'] = 'rife'
                                job['percent'] = max(job['percent'], overall)

                    _run_source_48_generation(
                        plan['pathsObj'],
                        plan['pathsObj']['id'],
                        task['sourceId'],
                        'rife',
                        progress_cb=on_rife_pct,
                        cancel_event=cancel_event,
                        job_id=job_id,
                    )
                if cancel_event is not None and cancel_event.is_set():
                    raise _ExportCancelledError('Export cancelled by user')
                done_overall = min(rife_end_pct, js_round(((t_idx + 1) / float(total_tasks)) * float(rife_end_pct)))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['stage'] = 'rife'
                        job['percent'] = max(job['percent'], done_overall)

        if ai_morph_tasks:
            morph_span = float(ffmpeg_base_pct - rife_end_pct)
            total_m = len(ai_morph_tasks)
            for m_idx, task in enumerate(ai_morph_tasks):
                if cancel_event is not None and cancel_event.is_set():
                    raise _ExportCancelledError('Export cancelled by user')
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['stage'] = 'ai_morph'
                        job['percent'] = max(job['percent'], rife_end_pct + js_round((m_idx / float(total_m)) * morph_span))
                ca = task['clipA']
                cb = task['clipB']
                _ensure_ai_morph_bridge(
                    plan['pathsObj'],
                    ca,
                    task['sourceA'],
                    cb,
                    task['sourceB'],
                    task['rampFrames'],
                    task['outFps'],
                    morph_engine=task['morphEngine'],
                    upscale_mode=task.get('upscaleMode', 'none'),
                    interp_engine=task['interpEngine'],
                    cancel_event=cancel_event,
                    job_id=job_id,
                    explicit_video_a=(ca['videoInputPath'], bool(ca.get('videoInputIs48')), ca.get('effectiveInterpEngine')),
                    explicit_video_b=(cb['videoInputPath'], bool(cb.get('videoInputIs48')), cb.get('effectiveInterpEngine')),
                )
                done_m = min(ffmpeg_base_pct, rife_end_pct + js_round(((m_idx + 1) / float(total_m)) * morph_span))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['stage'] = 'ai_morph'
                        job['percent'] = max(job['percent'], done_m)

        if cancel_event is not None and cancel_event.is_set():
            raise _ExportCancelledError('Export cancelled by user')

        if is_chunked:
            chunks = plan['chunks']
            active_plan_hashes = {str(c['hash']) for c in chunks if c.get('hash')}
            chunks_span_pct = 94.0 - float(ffmpeg_base_pct)
            total_video_sec = max(0.001, float(plan['totalVideoSeconds']))
            elapsed_video_sec = 0.0
            reused_chunks = 0
            chunks_dir = plan['pathsObj']['exportChunksDir']
            exports_dir = plan['pathsObj']['exportsDir']
            os.makedirs(chunks_dir, exist_ok=True)
            os.makedirs(exports_dir, exist_ok=True)

            def _make_chunk_meta(ch_obj, idx_obj):
                return {
                    'filename': os.path.basename(ch_obj['cachePath']),
                    'hash': ch_obj['hash'],
                    'segmentIndex': int(ch_obj.get('index', idx_obj)),
                    'startFrame': int(ch_obj.get('startFrame') or 0),
                    'endFrame': int(ch_obj.get('endFrame') or 0),
                    'durationFrames': int(ch_obj.get('durationFrames') or 0),
                    'durationSec': round(float(ch_obj.get('durationSeconds') or 0.0), 3),
                    'clipIds': list(ch_obj.get('clipIds') or []),
                    'outW': int(ch_obj.get('outW') or plan.get('outW') or 0),
                    'outH': int(ch_obj.get('outH') or plan.get('outH') or 0),
                    'outFps': int(ch_obj.get('outFps') or plan.get('outFps') or plan.get('targetFps') or 24),
                    'codec': str(ch_obj.get('codec') or plan.get('codec') or 'h264'),
                    'encoderUsed': str(ch_obj.get('encoderUsed') or plan.get('encoderUsed') or ''),
                    'createdAt': iso_now(),
                }

            for c_idx, ch in enumerate(chunks):
                if cancel_event is not None and cancel_event.is_set():
                    raise _ExportCancelledError('Export cancelled by user')

                cache_path = ch['cachePath']
                chunk_sec = float(ch['durationSeconds'])

                if os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0:
                    try:
                        os.utime(cache_path, None)
                    except Exception:
                        pass
                    _record_chunk_and_prune_old_segment(chunks_dir, _make_chunk_meta(ch, c_idx), active_plan_hashes)
                    reused_chunks += 1
                    elapsed_video_sec += chunk_sec
                    pct = min(94, js_round(ffmpeg_base_pct + (min(total_video_sec, elapsed_video_sec) / total_video_sec) * chunks_span_pct))
                    with export_jobs_lock:
                        job = export_jobs.get(job_id)
                        if job is not None and job.get('status') == 'running':
                            job['stage'] = 'encoding'
                            job['currentChunk'] = c_idx + 1
                            job['reusedChunks'] = reused_chunks
                            job['percent'] = max(job['percent'], pct)
                    continue

                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['stage'] = 'encoding'
                        job['currentChunk'] = c_idx + 1
                        job['reusedChunks'] = reused_chunks
                        job['percent'] = max(job['percent'], ffmpeg_base_pct)

                tmp_chunk_path = os.path.join(
                    chunks_dir,
                    'chunk_{}.tmp.{}.{}.mov'.format(ch['hash'], job_id, c_idx),
                )
                temp_cleanup_paths.append(tmp_chunk_path)
                chunk_filter_path = None
                chunk_args = list(ch['inputArgs'])
                fc = ch['filterComplex']
                if len(fc) > 24000:
                    chunk_filter_path = os.path.join(exports_dir, '.filter_{}_c{}.txt'.format(job_id, c_idx))
                    with open(chunk_filter_path, 'w', encoding='utf-8', newline='\n') as f:
                        f.write(fc)
                    temp_cleanup_paths.append(chunk_filter_path)
                    chunk_args.extend([get_ffmpeg_filter_complex_file_flag(), chunk_filter_path])
                else:
                    chunk_args.extend(['-filter_complex', fc])
                chunk_args.extend(ch['tailArgs'])
                chunk_args.append(tmp_chunk_path)

                def on_chunk_time(t, base_sec=elapsed_video_sec, c_dur=chunk_sec):
                    cur_total = base_sec + min(c_dur, max(0.0, t))
                    sub = min(1.0, max(0.0, cur_total / total_video_sec))
                    pct = min(94, js_round(ffmpeg_base_pct + sub * chunks_span_pct))
                    with export_jobs_lock:
                        job = export_jobs.get(job_id)
                        if job is not None and job.get('status') == 'running':
                            job['percent'] = max(job['percent'], pct)

                code, stderr_tail = _run_ffmpeg_monitored(job_id, chunk_args, cancel_event, on_time_cb=on_chunk_time)
                if chunk_filter_path and os.path.exists(chunk_filter_path):
                    try:
                        os.unlink(chunk_filter_path)
                    except Exception:
                        pass

                if code != 0 or not os.path.isfile(tmp_chunk_path) or os.path.getsize(tmp_chunk_path) == 0:
                    if os.path.exists(tmp_chunk_path):
                        try:
                            os.unlink(tmp_chunk_path)
                        except Exception:
                            pass
                    tail_lines = re.split(r'\r?\n', stderr_tail.strip())
                    err_msg = '\n'.join(tail_lines[-6:]).strip() or 'FFmpeg exited with code {}'.format(code)
                    raise RuntimeError('Part {}/{} failed: {}'.format(c_idx + 1, len(chunks), err_msg))

                os.replace(tmp_chunk_path, cache_path)
                _record_chunk_and_prune_old_segment(chunks_dir, _make_chunk_meta(ch, c_idx), active_plan_hashes)
                elapsed_video_sec += chunk_sec
                done_pct = min(94, js_round(ffmpeg_base_pct + (min(total_video_sec, elapsed_video_sec) / total_video_sec) * chunks_span_pct))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['percent'] = max(job['percent'], done_pct)

            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')

            with export_jobs_lock:
                job = export_jobs.get(job_id)
                if job is not None and job.get('status') == 'running':
                    job['stage'] = 'concat'
                    job['reusedChunks'] = reused_chunks
                    job['percent'] = max(job['percent'], 94)

            concat_list_path = os.path.join(exports_dir, '.concat_{}.txt'.format(job_id))
            with open(concat_list_path, 'w', encoding='utf-8', newline='\n') as f:
                for ch in chunks:
                    f.write(_format_ffmpeg_concat_line(ch['cachePath']))
            temp_cleanup_paths.append(concat_list_path)

            concat_args = [
                '-y', '-hide_banner',
                '-f', 'concat', '-safe', '0',
                '-i', concat_list_path,
                '-map', '0:v:0',
                '-c:v', 'copy',
            ]
            if plan['codec'] == 'h265':
                concat_args.extend(['-tag:v', 'hvc1'])
            if plan['projectHasAudio']:
                concat_args.extend([
                    '-map', '0:a:0',
                    '-c:a', 'aac',
                    '-ar', str(SAMPLE_RATE),
                    '-ac', '2',
                    '-b:a', plan['audioBitrate'],
                ])
            else:
                concat_args.append('-an')
            concat_args.extend(['-movflags', '+faststart', plan['outPath']])

            def on_concat_time(t):
                sub = min(1.0, max(0.0, t / total_video_sec))
                pct = min(99, 94 + js_round(sub * 5.0))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['percent'] = max(job['percent'], pct)

            code, stderr_tail = _run_ffmpeg_monitored(job_id, concat_args, cancel_event, on_time_cb=on_concat_time)
            if code == 0 and os.path.exists(plan['outPath']):
                _prune_obsolete_tail_chunks(
                    chunks_dir,
                    len(chunks),
                    (plan.get('outW'), plan.get('outH'), plan.get('outFps') or plan.get('targetFps'), plan.get('codec')),
                    active_plan_hashes,
                )
                tl_f24 = int(plan.get('timelineFrames24') or 0)
                out_fps_v = int(plan.get('outFps') or plan.get('targetFps') or 24)
                _record_export_meta(exports_dir, plan['outFilename'], {
                    'timelineFrames24': tl_f24,
                    'videoFrames': tl_f24 * (2 if out_fps_v == 48 else 1),
                    'fps': out_fps_v,
                    'width': int(plan.get('outW') or 0),
                    'height': int(plan.get('outH') or 0),
                    'codec': str(plan.get('codec') or 'h264'),
                    'durationSec': round(float(plan.get('totalVideoSeconds') or 0.0), 3),
                    'audioOnly': False,
                    'baseExportFilename': None,
                })
            with export_jobs_lock:
                job = export_jobs.get(job_id)
                if job is not None:
                    if code == 0 and os.path.exists(plan['outPath']):
                        job['status'] = 'completed'
                        job['stage'] = 'completed'
                        job['percent'] = 100
                        job['reusedChunks'] = reused_chunks
                        job['completedAt'] = iso_now()
                    else:
                        job['status'] = 'failed'
                        job['stage'] = 'failed'
                        tail_lines = re.split(r'\r?\n', stderr_tail.strip())
                        job['error'] = '\n'.join(tail_lines[-6:]).strip() or 'FFmpeg concat exited with code {}'.format(code)
            return

        # Single-pass / audio-only worker
        ffmpeg_span_pct = float(100 - ffmpeg_base_pct)
        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if job is not None:
                job['stage'] = 'audio_mux' if plan.get('audioOnly') else 'encoding'
                job['percent'] = max(job['percent'], ffmpeg_base_pct)

        def on_single_time(t):
            if plan['totalVideoSeconds'] > 0:
                sub = min(1.0, max(0.0, t / plan['totalVideoSeconds']))
                pct = min(99, js_round(ffmpeg_base_pct + sub * ffmpeg_span_pct))
                with export_jobs_lock:
                    job = export_jobs.get(job_id)
                    if job is not None and job.get('status') == 'running':
                        job['percent'] = max(job['percent'], pct)

        code, stderr_tail = _run_ffmpeg_monitored(job_id, plan['ffmpegArgs'], cancel_event, on_time_cb=on_single_time)
        if code == 0 and os.path.exists(plan['outPath']):
            tl_f24 = int(plan.get('timelineFrames24') or 0)
            out_fps_v = int(plan.get('targetFps') or 24)
            _record_export_meta(plan['pathsObj']['exportsDir'], plan['outFilename'], {
                'timelineFrames24': tl_f24,
                'videoFrames': int((plan.get('baseMeta') or {}).get('videoFrames') or (tl_f24 * (2 if out_fps_v == 48 else 1))),
                'fps': out_fps_v,
                'width': int(plan.get('outW') or 0),
                'height': int(plan.get('outH') or 0),
                'codec': str(plan.get('codec') or 'h264'),
                'durationSec': round(float(plan.get('totalVideoSeconds') or 0.0), 3),
                'audioOnly': bool(plan.get('audioOnly')),
                'baseExportFilename': plan.get('baseExportFilename'),
            })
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
    except _ExportCancelledError:
        out_p = plan.get('outPath')
        if out_p and os.path.exists(out_p):
            try:
                os.unlink(out_p)
            except Exception:
                pass
        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if job is not None:
                job['status'] = 'cancelled'
                job['stage'] = 'cancelled'
                job['error'] = None
                job['cancelledAt'] = iso_now()
    except Exception as exc:
        if cancel_event is not None and cancel_event.is_set():
            out_p = plan.get('outPath')
            if out_p and os.path.exists(out_p):
                try:
                    os.unlink(out_p)
                except Exception:
                    pass
            with export_jobs_lock:
                job = export_jobs.get(job_id)
                if job is not None:
                    job['status'] = 'cancelled'
                    job['stage'] = 'cancelled'
                    job['error'] = None
                    job['cancelledAt'] = iso_now()
        else:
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
        for tp in temp_cleanup_paths:
            if tp and os.path.exists(tp):
                try:
                    os.unlink(tp)
                except Exception:
                    pass
        with export_jobs_lock:
            export_job_runtime.pop(job_id, None)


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


def _interpolate_video_rife(src_path, tmp_out_path, info, progress_cb=None, cancel_event=None, job_id=None):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    if not (rife_path and rife_model_dir):
        raise RuntimeError('RIFE AI interpolation is unavailable (rife-ncnn-vulkan or model directory not found)')
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('Export cancelled by user')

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
        norm_res = _run_cancellable_capture(
            norm_args, timeout_sec=1800, cancel_event=cancel_event, job_id=job_id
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
            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')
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
            ext_res = _run_cancellable_capture(
                ext_args, timeout_sec=300, cancel_event=cancel_event, job_id=job_id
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
                rife_res = _run_cancellable_capture(
                    rife_args, timeout_sec=1800, cancel_event=cancel_event, job_id=job_id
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
            enc_res = _run_cancellable_capture(
                enc_args, timeout_sec=600, cancel_event=cancel_event, job_id=job_id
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

        if cancel_event is not None and cancel_event.is_set():
            raise _ExportCancelledError('Export cancelled by user')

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

        concat_res = _run_cancellable_capture(
            concat_args, timeout_sec=600, cancel_event=cancel_event, job_id=job_id
        )
        if concat_res.returncode != 0 or not os.path.isfile(tmp_out_path) or os.path.getsize(tmp_out_path) == 0:
            raise RuntimeError(concat_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed muxing RIFE 48fps video')
        if progress_cb:
            progress_cb(99)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _run_source_48_generation(paths_obj, proj_id, source_id, engine, progress_cb=None, cancel_event=None, job_id=None):
    eng = normalize_interpolation_engine(engine)
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('Export cancelled by user')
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
    variant_id = get_source_active_version_id(src_snapshot)
    variant_prefix = get_source_variant_cache_prefix(source_id, variant_id)
    cache_filename = get_source_48_cache_filename(source_id, eng, variant_id)
    cache_path = os.path.join(paths_obj['cacheDir'], cache_filename)
    reused = os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0

    if not reused:
        tmp_out = os.path.join(
            paths_obj['cacheDir'],
            '.tmp_48fps_{}_{}_{}.mp4'.format(variant_prefix, eng, secrets.token_hex(4)),
        )
        try:
            info = _probe_video_interp_info(src_path)
            if eng == 'rife':
                _interpolate_video_rife(
                    src_path, tmp_out, info, progress_cb=progress_cb, cancel_event=cancel_event, job_id=job_id
                )
            else:
                _interpolate_video_ffmpeg(src_path, tmp_out, info, progress_cb=progress_cb)
            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('Export cancelled by user')
            os.replace(tmp_out, cache_path)
        finally:
            if os.path.exists(tmp_out):
                try:
                    os.unlink(tmp_out)
                except Exception:
                    pass

    stream_url = '/api/projects/{}/stream/{}?variant=48&engine={}&v={}'.format(
        urllib.parse.quote(proj_id), urllib.parse.quote(source_id), eng, urllib.parse.quote(variant_id)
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
        if get_source_active_version_id(target) == variant_id:
            target['interpolated48'] = meta
            eng_map = target.get('interpolated48Engines') if isinstance(target.get('interpolated48Engines'), dict) else {}
            eng_map[eng] = meta
            target['interpolated48Engines'] = eng_map
        normalize_source_versions(target, paths_obj, proj_id)
        normalize_source_interpolated48(target, paths_obj, proj_id)
        normalize_source_reversed_cache(target, paths_obj, proj_id)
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
    variant_id = get_source_active_version_id(source)

    if is_source_natively_48fps(source):
        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'variantId': variant_id,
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

    cache_path = get_source_48_cache_path(paths_obj, source_id, eng, variant_id)
    if os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0:
        res = _run_source_48_generation(paths_obj, proj_id, source_id, eng)
        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'variantId': variant_id,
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
                and existing.get('variantId', 'original') == variant_id
                and existing.get('engine') == eng
                and existing.get('status') in ('queued', 'running')
            ):
                return copy.deepcopy(existing), True

        job_id = generate_id('interp', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source_id,
            'variantId': variant_id,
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
# Linked Visually-Lossless Reversed Video Cache Worker (Freeze-Free Playback)
# ---------------------------------------------------------------------------

def _probe_reverse_input_info(file_path):
    info = {'width': 1920, 'height': 1080, 'fps': 24.0, 'durationSec': 0.0, 'totalFrames': 0, 'hasAudio': False}
    if not ffprobe_path or not file_path or not os.path.isfile(file_path):
        return info
    try:
        res = subprocess.run(
            [ffprobe_path, '-v', 'error', '-show_format', '-show_streams', '-of', 'json', file_path],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False,
        )
        if res.returncode != 0:
            return info
        data = json.loads(res.stdout.decode('utf-8', errors='replace') or '{}')
        streams = data.get('streams') if isinstance(data.get('streams'), list) else []
        fmt = data.get('format') if isinstance(data.get('format'), dict) else {}
        vs = next((s for s in streams if s.get('codec_type') == 'video'), None)
        aus = next((s for s in streams if s.get('codec_type') == 'audio'), None)
        info['hasAudio'] = bool(aus)
        dur = to_number(fmt.get('duration'), 0.0)
        if vs:
            w = max(2, js_round(to_number(vs.get('width'), 1920)))
            h = max(2, js_round(to_number(vs.get('height'), 1080)))
            info['width'] = w
            info['height'] = h
            fps_val = 24.0
            rfr = str(vs.get('r_frame_rate') or vs.get('avg_frame_rate') or '').strip()
            if '/' in rfr:
                num_s, den_s = rfr.split('/', 1)
                num_f, den_f = to_number(num_s, 0.0), to_number(den_s, 1.0)
                if num_f > 0 and den_f > 0:
                    fps_val = num_f / den_f
            elif to_number(rfr, 0.0) > 0:
                fps_val = to_number(rfr, 24.0)
            info['fps'] = max(1.0, fps_val)
            if dur <= 0:
                dur = to_number(vs.get('duration'), 0.0)
            nb = js_round(to_number(vs.get('nb_frames'), 0))
            if nb > 0:
                info['totalFrames'] = nb
            elif dur > 0:
                info['totalFrames'] = max(1, js_round(dur * info['fps']))
        info['durationSec'] = max(0.0, dur)
    except Exception:
        pass
    return info


def _run_ffmpeg_with_progress(cmd_args, total_duration_sec, progress_cb):
    proc = subprocess.Popen(
        cmd_args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding='utf-8',
        errors='replace',
    )
    stderr_lines = []

    def _drain_stderr():
        try:
            for line in proc.stderr:
                if len(stderr_lines) < 200:
                    stderr_lines.append(line)
        except Exception:
            pass

    t_err = threading.Thread(target=_drain_stderr, daemon=True)
    t_err.start()
    try:
        for line in proc.stdout:
            s = line.strip()
            if s.startswith('out_time_us=') and total_duration_sec > 0:
                us = to_number(s.split('=', 1)[1], 0.0)
                if us > 0:
                    pct = int(max(1, min(98, round((us / 1000000.0) / total_duration_sec * 98.0))))
                    progress_cb(pct)
    except Exception:
        pass
    rc = proc.wait()
    t_err.join(timeout=2)
    return rc, ''.join(stderr_lines).strip()


def _generate_reversed_video_file(input_path, out_path, progress_cb):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg not found. Install via: brew install ffmpeg')
    meta = _probe_reverse_input_info(input_path)
    w = meta['width']
    h = meta['height']
    fps_val = meta['fps'] if meta['fps'] > 0 else 24.0
    dur = meta['durationSec']
    total_frames = meta['totalFrames'] if meta['totalFrames'] > 0 else max(1, js_round(dur * fps_val))
    has_audio = meta['hasAudio']

    est_mb = (total_frames * w * h * 1.5) / (1024.0 * 1024.0)
    tmp_out = out_path + '.tmp.mp4'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if os.path.exists(tmp_out):
        try:
            os.unlink(tmp_out)
        except OSError:
            pass

    if est_mb <= 1500.0 or total_frames <= 30:
        cmd = [
            ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
            '-i', input_path,
            '-map', '0:v:0',
            '-vf', 'reverse',
        ]
        if has_audio:
            cmd.extend(['-map', '0:a:0?', '-af', 'areverse', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2'])
        else:
            cmd.append('-an')
        cmd.extend([
            '-c:v', 'libx264', '-crf', '10', '-preset', 'veryfast',
            '-g', '12', '-keyint_min', '12', '-sc_threshold', '0',
            '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
            '-progress', 'pipe:1', '-nostats',
            tmp_out,
        ])
        rc, err_txt = _run_ffmpeg_with_progress(cmd, max(0.1, dur), progress_cb)
        if rc != 0 or not os.path.isfile(tmp_out) or os.path.getsize(tmp_out) == 0:
            try:
                if os.path.exists(tmp_out):
                    os.unlink(tmp_out)
            except OSError:
                pass
            raise RuntimeError(err_txt[-400:] if err_txt else 'FFmpeg reverse encoding failed')
    else:
        chunk_frames = max(24, int((1000.0 * 1024.0 * 1024.0) / max(1.0, w * h * 1.5)))
        ranges = []
        s_f = 0
        while s_f < total_frames:
            e_f = min(total_frames, s_f + chunk_frames)
            ranges.append((s_f, e_f))
            s_f = e_f
        ranges.reverse()
        tmp_dir = tempfile.mkdtemp(prefix='gcut_rev_')
        try:
            chunk_files = []
            for idx, (sf, ef) in enumerate(ranges):
                c_out = os.path.join(tmp_dir, 'c_{:04d}.mp4'.format(idx))
                t_start = sf / fps_val
                t_end = ef / fps_val
                cmd = [
                    ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                    '-i', input_path,
                    '-map', '0:v:0',
                    '-vf', 'trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS,reverse'.format(sf, ef),
                ]
                if has_audio:
                    cmd.extend([
                        '-map', '0:a:0?',
                        '-af', 'atrim=start={:.6f}:end={:.6f},asetpts=PTS-STARTPTS,areverse'.format(t_start, t_end),
                        '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2',
                    ])
                else:
                    cmd.append('-an')
                cmd.extend([
                    '-c:v', 'libx264', '-crf', '10', '-preset', 'veryfast',
                    '-g', '12', '-keyint_min', '12', '-sc_threshold', '0',
                    '-pix_fmt', 'yuv420p',
                    c_out,
                ])
                res = subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
                if res.returncode != 0 or not os.path.isfile(c_out) or os.path.getsize(c_out) == 0:
                    err_txt = res.stderr.decode('utf-8', errors='replace').strip()
                    raise RuntimeError(err_txt[-400:] if err_txt else 'FFmpeg chunked reverse failed')
                chunk_files.append(c_out)
                pct = int(max(1, min(94, round(((idx + 1) / float(len(ranges))) * 94.0))))
                progress_cb(pct)
            list_file = os.path.join(tmp_dir, 'concat.txt')
            with open(list_file, 'w', encoding='utf-8', newline='\n') as lf:
                for cf in chunk_files:
                    lf.write("file '{}'\n".format(cf.replace("'", "'\\''")))
            cat_cmd = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-f', 'concat', '-safe', '0', '-i', list_file,
                '-c', 'copy', '-movflags', '+faststart', tmp_out,
            ]
            res_cat = subprocess.run(cat_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
            if res_cat.returncode != 0 or not os.path.isfile(tmp_out) or os.path.getsize(tmp_out) == 0:
                err_txt = res_cat.stderr.decode('utf-8', errors='replace').strip()
                raise RuntimeError(err_txt[-400:] if err_txt else 'FFmpeg reverse concat failed')
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    os.replace(tmp_out, out_path)
    out_meta = _probe_reverse_input_info(out_path)
    return out_meta


def _persist_source_reversed_entry(paths_obj, source_id, cache_key, variant, eng, cache_file, input_path, out_meta, variant_id='original'):
    try:
        st_in = os.stat(input_path)
        src_mtime_ms = int(st_in.st_mtime * 1000)
        src_size = int(st_in.st_size)
    except OSError:
        src_mtime_ms = None
        src_size = None
    created_at = iso_now()
    pid = paths_obj['id']
    vid = sanitize_variant_id(variant_id)
    if variant == '48' and eng:
        stream_url = '/api/projects/{}/stream/{}?variant=rev48&engine={}&v={}&r={}'.format(
            urllib.parse.quote(pid), urllib.parse.quote(source_id), eng, urllib.parse.quote(vid), urllib.parse.quote(created_at)
        )
    else:
        stream_url = '/api/projects/{}/stream/{}?variant=rev&v={}&r={}'.format(
            urllib.parse.quote(pid), urllib.parse.quote(source_id), urllib.parse.quote(vid), urllib.parse.quote(created_at)
        )
    entry = {
        'variant': variant,
        'engine': eng if variant == '48' else None,
        'cacheKey': cache_key,
        'cacheFile': cache_file,
        'streamUrl': stream_url,
        'durationSec': round(float(out_meta.get('durationSec') or 0.0), 4),
        'totalFrames': int(out_meta.get('totalFrames') or 0),
        'hasAudio': bool(out_meta.get('hasAudio')),
        'sourceMtimeMs': src_mtime_ms,
        'sourceSize': src_size,
        'createdAt': created_at,
    }
    with project_write_lock:
        fresh = read_project_json(paths_obj)
        if not fresh:
            return entry, None
        target = next((s for s in (fresh.get('sources') or []) if isinstance(s, dict) and s.get('id') == source_id), None)
        if not target:
            return entry, None
        if get_source_active_version_id(target) == vid:
            rmap = target.get('reversedCache') if isinstance(target.get('reversedCache'), dict) else {}
            rmap[cache_key] = entry
            target['reversedCache'] = rmap
        normalize_source_versions(target, paths_obj, pid)
        normalize_source_interpolated48(target, paths_obj, pid)
        normalize_source_reversed_cache(target, paths_obj, pid)
        fresh['updatedAt'] = iso_now()
        write_project_json_atomic(paths_obj, fresh)
        return entry, copy.deepcopy(target)


def _reverse_worker_loop():
    while True:
        job_id = reverse_queue.get()
        try:
            with reverse_jobs_lock:
                job = reverse_jobs.get(job_id)
                if not job or job.get('status') in ('completed', 'failed'):
                    continue
                job['status'] = 'running'
                job['startedAt'] = iso_now()
                job['percent'] = 1
                proj_id = job['projectId']
                source_id = job['sourceId']
                variant_id = job.get('variantId') or 'original'
                variant = job['variant']
                eng = job['engine']
                cache_key = job['cacheKey']
                input_path = job['inputPath']
                cache_path = job['cachePath']
                cache_file = job['cacheFile']

            paths_obj = get_project_paths(proj_id)
            if not paths_obj:
                raise RuntimeError('Invalid project id')
            ensure_project_dirs(paths_obj)

            def _on_pct(p):
                with reverse_jobs_lock:
                    jj = reverse_jobs.get(job_id)
                    if jj:
                        jj['percent'] = max(jj.get('percent', 0), min(99, int(p)))

            out_meta = _generate_reversed_video_file(input_path, cache_path, _on_pct)
            entry, updated_src = _persist_source_reversed_entry(
                paths_obj, source_id, cache_key, variant, eng, cache_file, input_path, out_meta, variant_id
            )
            with reverse_jobs_lock:
                jj = reverse_jobs.get(job_id)
                if jj:
                    jj['status'] = 'completed'
                    jj['percent'] = 100
                    jj['reversedCacheEntry'] = entry
                    jj['source'] = updated_src
                    jj['completedAt'] = iso_now()
        except Exception as exc:
            with reverse_jobs_lock:
                jj = reverse_jobs.get(job_id)
                if jj:
                    jj['status'] = 'failed'
                    jj['error'] = str(exc) or 'Reverse generation failed'
        finally:
            reverse_queue.task_done()


def _ensure_reverse_worker_started():
    global reverse_worker_started
    if not reverse_worker_started:
        t = threading.Thread(target=_reverse_worker_loop, daemon=True)
        t.start()
        reverse_worker_started = True


def _enqueue_source_reverse(paths_obj, source, variant='orig', engine=None):
    proj_id = paths_obj['id']
    source_id = source.get('id')
    variant_id = get_source_active_version_id(source)
    req_var = '48' if str(variant or '').strip().lower() == '48' else 'orig'
    req_eng = normalize_interpolation_engine(engine) if req_var == '48' else None

    input_path = source.get('path') or ''
    if req_var == '48':
        c48 = get_source_48_cache_path(paths_obj, source_id, req_eng, variant_id)
        if os.path.isfile(c48) and os.path.getsize(c48) > 0:
            input_path = c48
        else:
            req_var = 'orig'
            req_eng = None

    cache_key = get_source_rev_cache_key(req_var, req_eng)
    cache_file = get_source_rev_cache_filename(source_id, req_var, req_eng, variant_id)
    cache_path = get_source_rev_cache_path(paths_obj, source_id, req_var, req_eng, variant_id)

    rmap = source.get('reversedCache') if isinstance(source.get('reversedCache'), dict) else {}
    existing_entry = rmap.get(cache_key) if isinstance(rmap.get(cache_key), dict) else None
    cache_valid = False
    if os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0:
        if existing_entry and existing_entry.get('sourceMtimeMs') is not None and existing_entry.get('sourceSize') is not None:
            try:
                st_in = os.stat(input_path)
                cache_valid = (
                    int(st_in.st_size) == int(existing_entry['sourceSize'])
                    and abs(int(st_in.st_mtime * 1000) - int(existing_entry['sourceMtimeMs'])) <= 2000
                )
            except OSError:
                cache_valid = True
        else:
            cache_valid = True

    if cache_valid:
        if not existing_entry or not existing_entry.get('durationSec'):
            out_meta = _probe_reverse_input_info(cache_path)
            entry, updated_src = _persist_source_reversed_entry(
                paths_obj, source_id, cache_key, req_var, req_eng, cache_file, input_path, out_meta, variant_id
            )
        else:
            entry = existing_entry
            updated_src = copy.deepcopy(source)
        job_id = generate_id('rev', 6)
        now = iso_now()
        job = {
            'id': job_id, 'projectId': proj_id, 'sourceId': source_id, 'variantId': variant_id,
            'variant': req_var, 'engine': req_eng, 'cacheKey': cache_key,
            'status': 'completed', 'percent': 100, 'cached': True,
            'reversedCacheEntry': entry, 'source': updated_src, 'error': None,
            'createdAt': now, 'startedAt': now, 'completedAt': now,
        }
        with reverse_jobs_lock:
            reverse_jobs[job_id] = job
            return copy.deepcopy(job), False

    with reverse_jobs_lock:
        _ensure_reverse_worker_started()
        for existing in reverse_jobs.values():
            if (
                existing.get('projectId') == proj_id
                and existing.get('sourceId') == source_id
                and existing.get('variantId', 'original') == variant_id
                and existing.get('cacheKey') == cache_key
                and existing.get('status') in ('queued', 'running')
            ):
                pub = {k: v for k, v in existing.items() if k not in ('inputPath', 'cachePath', 'cacheFile')}
                return copy.deepcopy(pub), True
        job_id = generate_id('rev', 6)
        job = {
            'id': job_id, 'projectId': proj_id, 'sourceId': source_id, 'variantId': variant_id,
            'variant': req_var, 'engine': req_eng, 'cacheKey': cache_key,
            'inputPath': input_path, 'cachePath': cache_path, 'cacheFile': cache_file,
            'status': 'queued', 'percent': 0, 'cached': False,
            'reversedCacheEntry': None, 'source': None, 'error': None,
            'createdAt': iso_now(), 'startedAt': None, 'completedAt': None,
        }
        reverse_jobs[job_id] = job
        reverse_queue.put(job_id)
        pub = {k: v for k, v in job.items() if k not in ('inputPath', 'cachePath', 'cacheFile')}
        return copy.deepcopy(pub), True


# ---------------------------------------------------------------------------
# 2K Video Upscale / Downscale Pipeline (Non-Destructive Source Replacement)
# ---------------------------------------------------------------------------

SCALE2K_W = 2560
SCALE2K_H = 1440
ALLOWED_SCALE2K_ENGINES = ('realesrgan', 'realcugan', 'waifu2x', 'mpv_shaders', 'apple_metalfx', 'ffmpeg')


def _compute_2k_target_dims(w, h):
    sw = max(2, int(to_number(w, 1920)))
    sh = max(2, int(to_number(h, 1080)))
    scale = min(float(SCALE2K_W) / float(sw), float(SCALE2K_H) / float(sh))
    tw = max(2, (js_round(sw * scale) // 2) * 2)
    th = max(2, (js_round(sh * scale) // 2) * 2)
    return min(SCALE2K_W, tw), min(SCALE2K_H, th)


def _run_ffmpeg_monitored_scale2k(job_id, ffmpeg_args, cancel_event, on_time_cb=None, bin_override=None, env=None):
    stderr_tail = ''
    proc = subprocess.Popen(
        [bin_override or ffmpeg_path] + list(ffmpeg_args),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        env=env,
    )
    with scale2k_jobs_lock:
        rt = scale2k_job_runtime.get(job_id)
        if rt is not None:
            rt['proc'] = proc
    if cancel_event is not None and cancel_event.is_set():
        _terminate_process_gracefully(proc)
    carry = ''
    try:
        while True:
            chunk = proc.stderr.read(4096) if proc.stderr else b''
            if not chunk:
                break
            txt = chunk.decode('utf-8', errors='replace')
            stderr_tail = (stderr_tail + txt)[-6000:]
            lines = re.split(r'[\r\n]+', carry + txt)
            carry = lines.pop() if lines else ''
            if on_time_cb:
                for ln in lines:
                    t = parse_ffmpeg_time_to_seconds(ln)
                    if t is not None:
                        on_time_cb(t)
        proc.wait()
        if carry and on_time_cb:
            t = parse_ffmpeg_time_to_seconds(carry)
            if t is not None:
                on_time_cb(t)
        return proc.returncode, stderr_tail
    finally:
        with scale2k_jobs_lock:
            rt = scale2k_job_runtime.get(job_id)
            if rt is not None and rt.get('proc') is proc:
                rt['proc'] = None


def _run_cancellable_scale2k_cmd(cmd, timeout_sec, cancel_event, job_id, env=None):
    if cancel_event is not None and cancel_event.is_set():
        raise _ExportCancelledError('2K scaling cancelled by user')
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
    )
    with scale2k_jobs_lock:
        rt = scale2k_job_runtime.get(job_id)
        if rt is not None:
            rt['proc'] = proc
    if cancel_event is not None and cancel_event.is_set():
        _terminate_process_gracefully(proc)
    try:
        out, err = proc.communicate(timeout=timeout_sec)
        if cancel_event is not None and cancel_event.is_set():
            raise _ExportCancelledError('2K scaling cancelled by user')
        return proc.returncode, out.decode('utf-8', errors='replace'), err.decode('utf-8', errors='replace')
    except subprocess.TimeoutExpired:
        _terminate_process_gracefully(proc)
        raise RuntimeError('Upscaler timed out')
    finally:
        with scale2k_jobs_lock:
            rt = scale2k_job_runtime.get(job_id)
            if rt is not None and rt.get('proc') is proc:
                rt['proc'] = None


def _run_scale2k_ffmpeg_downscale(src_path, tmp_out, tw, th, info, cancel_event, job_id, progress_cb):
    dur = max(0.05, float(info.get('durationSec') or 1.0))
    args = [
        '-y', '-hide_banner',
        '-i', src_path,
        '-vf', 'scale={}:{}:flags=lanczos+accurate_rnd,setsar=1,format=yuv420p'.format(tw, th),
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12',
        '-pix_fmt', 'yuv420p',
    ]
    args.extend(['-c:a', 'copy'] if info.get('hasAudio') else ['-an'])
    args.extend(['-movflags', '+faststart', tmp_out])
    code, stderr_tail = _run_ffmpeg_monitored_scale2k(job_id, args, cancel_event, on_time_cb=lambda s: progress_cb(min(98, max(2, js_round((s / dur) * 96.0)))))
    if code != 0 and info.get('hasAudio'):
        args_re = [
            '-y', '-hide_banner', '-i', src_path,
            '-vf', 'scale={}:{}:flags=lanczos+accurate_rnd,setsar=1,format=yuv420p'.format(tw, th),
            '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '256k', '-ar', str(SAMPLE_RATE), '-ac', '2',
            '-movflags', '+faststart', tmp_out,
        ]
        code, stderr_tail = _run_ffmpeg_monitored_scale2k(job_id, args_re, cancel_event, on_time_cb=lambda s: progress_cb(min(98, max(2, js_round((s / dur) * 96.0)))))
    if cancel_event.is_set():
        raise _ExportCancelledError('2K scaling cancelled by user')
    if code != 0 or not os.path.isfile(tmp_out) or os.path.getsize(tmp_out) == 0:
        raise RuntimeError(stderr_tail.strip()[-400:] or 'FFmpeg 2K downscale failed')


def _run_scale2k_ncnn_video(src_path, tmp_out, tw, th, info, engine, cancel_event, job_id, progress_cb):
    snap = build_upscalers_snapshot().get(engine) or {}
    bin_path = snap.get('path')
    model_dir = snap.get('modelDir')
    model_name = snap.get('modelName')
    if not bin_path or not os.path.isfile(bin_path) or not model_dir:
        raise RuntimeError('{} binary or model files are not configured in Mastering Tools Setup.'.format(engine))

    fps = float(info.get('sourceFps') or 24.0)
    dur = max(0.05, float(info.get('durationSec') or 1.0))
    total_frames = max(1, int(info.get('totalFrames') or js_round(dur * fps)))
    chunk_size = 72
    work_dir = tempfile.mkdtemp(prefix='gcut_2k_{}_'.format(engine))
    chunk_paths = []
    try:
        a_frame = 0
        chunk_idx = 0
        while a_frame < total_frames:
            if cancel_event is not None and cancel_event.is_set():
                raise _ExportCancelledError('2K scaling cancelled by user')
            b_frame = min(total_frames, a_frame + chunk_size)
            in_dir = os.path.join(work_dir, 'in_{}'.format(chunk_idx))
            out_dir = os.path.join(work_dir, 'out_{}'.format(chunk_idx))
            os.makedirs(in_dir, exist_ok=True)
            os.makedirs(out_dir, exist_ok=True)

            ext_cmd = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-i', src_path,
                '-vf', 'trim=start_frame={}:end_frame={},setpts=PTS-STARTPTS'.format(a_frame, b_frame),
            ] + get_ffmpeg_fps_mode_passthrough_args() + [
                os.path.join(in_dir, '%08d.png'),
            ]
            rc, _o, e = _run_cancellable_scale2k_cmd(ext_cmd, 300, cancel_event, job_id)
            in_pngs = sorted(f for f in os.listdir(in_dir) if f.lower().endswith('.png'))
            if rc == 0 and not in_pngs and chunk_idx > 0:
                shutil.rmtree(in_dir, ignore_errors=True)
                shutil.rmtree(out_dir, ignore_errors=True)
                break
            if rc != 0 or not in_pngs:
                raise RuntimeError('Failed extracting frames for 2K upscale: {}'.format(e[:300]))

            prefix = [sys.executable, bin_path] if bin_path.lower().endswith('.py') else [bin_path]
            if engine == 'realesrgan':
                up_scale = str(realesrgan_model_scale or (4 if 'x4' in str(model_name or '') else 2))
                ncnn_cmd = prefix + ['-i', in_dir, '-o', out_dir, '-m', model_dir, '-n', model_name or 'realesr-animevideov3', '-s', up_scale, '-f', 'png']
            elif engine == 'realcugan':
                denoise_arg = '0' if str(model_name or '') == 'models-nose' else '-1'
                ncnn_cmd = prefix + ['-i', in_dir, '-o', out_dir, '-s', '2', '-n', denoise_arg, '-m', model_dir, '-f', 'png']
            else:
                ncnn_cmd = prefix + ['-i', in_dir, '-o', out_dir, '-s', '2', '-n', '1', '-m', model_dir, '-f', 'png']

            rc, _o, e = _run_cancellable_scale2k_cmd(ncnn_cmd, 1800, cancel_event, job_id)
            out_pngs = sorted(f for f in os.listdir(out_dir) if f.lower().endswith('.png'))
            if rc != 0 or not out_pngs:
                raise RuntimeError('{} failed: {}'.format(engine, (e or _o)[:350]))

            chunk_mp4 = os.path.join(work_dir, 'chunk_{:05d}.mp4'.format(chunk_idx))
            enc_cmd = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-framerate', '{:.6f}'.format(fps),
                '-i', os.path.join(out_dir, '%08d.png'),
                '-vf', 'scale={}:{}:flags=lanczos+accurate_rnd,setsar=1,format=yuv420p'.format(tw, th),
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12',
                '-pix_fmt', 'yuv420p',
                chunk_mp4,
            ]
            rc, _o, e = _run_cancellable_scale2k_cmd(enc_cmd, 600, cancel_event, job_id)
            if rc != 0 or not os.path.isfile(chunk_mp4):
                raise RuntimeError('Failed encoding upscaled chunk: {}'.format(e[:300]))
            chunk_paths.append(chunk_mp4)
            shutil.rmtree(in_dir, ignore_errors=True)
            shutil.rmtree(out_dir, ignore_errors=True)
            progress_cb(min(92, 5 + js_round((b_frame / float(total_frames)) * 87.0)))
            chunk_idx += 1
            a_frame = b_frame

        concat_txt = os.path.join(work_dir, 'chunks.txt')
        with open(concat_txt, 'w', encoding='utf-8', newline='\n') as f:
            for cp in chunk_paths:
                f.write(_format_ffmpeg_concat_line(cp))
        mux_cmd = [ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concat_txt]
        if info.get('hasAudio'):
            mux_cmd.extend(['-i', src_path, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'copy'])
        else:
            mux_cmd.extend(['-map', '0:v:0', '-c:v', 'copy', '-an'])
        mux_cmd.extend(['-movflags', '+faststart', tmp_out])
        rc, _o, e = _run_cancellable_scale2k_cmd(mux_cmd, 600, cancel_event, job_id)
        if (rc != 0 or not os.path.isfile(tmp_out)) and info.get('hasAudio'):
            mux_re = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-f', 'concat', '-safe', '0', '-i', concat_txt,
                '-i', src_path, '-map', '0:v:0', '-map', '1:a:0',
                '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', str(SAMPLE_RATE), '-ac', '2',
                '-movflags', '+faststart', tmp_out,
            ]
            rc, _o, e = _run_cancellable_scale2k_cmd(mux_re, 600, cancel_event, job_id)
        if rc != 0 or not os.path.isfile(tmp_out) or os.path.getsize(tmp_out) == 0:
            raise RuntimeError('Failed muxing upscaled 2K video: {}'.format(e[:300]))
        progress_cb(99)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _run_scale2k_mpv_shaders(src_path, tmp_out, tw, th, info, cancel_event, job_id, progress_cb):
    shaders = _find_mpv_shaders()
    dur = max(0.05, float(info.get('durationSec') or 1.0))
    sub_env = _vulkan_subproc_env()
    shader_opt = ''
    if shaders:
        esc = shaders[0].replace('\\', '/').replace(':', '\\:').replace("'", "\\'")
        shader_opt = ":custom_shader_path='{}'".format(esc)
    lp_err = ''
    lp_ffmpeg = _find_libplacebo_ffmpeg()
    if lp_ffmpeg:
        for use_shader in ([True, False] if shaders else [False]):
            lp = 'libplacebo=w={}:h={}:upscaler=ewa_lanczos{}'.format(tw, th, shader_opt if use_shader else '')
            args = [
                '-y', '-hide_banner', '-i', src_path,
                '-vf', '{},setsar=1,format=yuv420p'.format(lp),
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p',
            ]
            args.extend(['-c:a', 'aac', '-b:a', '256k', '-ar', str(SAMPLE_RATE), '-ac', '2'] if info.get('hasAudio') else ['-an'])
            args.extend(['-movflags', '+faststart', tmp_out])
            code, stderr_tail = _run_ffmpeg_monitored_scale2k(
                job_id,
                args,
                cancel_event,
                on_time_cb=lambda s: progress_cb(min(98, max(2, js_round((s / dur) * 96.0)))),
                bin_override=lp_ffmpeg,
                env=sub_env,
            )
            if code == 0 and os.path.isfile(tmp_out) and os.path.getsize(tmp_out) > 0:
                return
            lp_err = stderr_tail.strip()[-350:]
            try:
                if os.path.exists(tmp_out):
                    os.unlink(tmp_out)
            except Exception:
                pass
        if not mpv_path:
            raise RuntimeError(lp_err or 'FFmpeg libplacebo upscale failed')
    if mpv_path:
        work_dir = tempfile.mkdtemp(prefix='gcut_mpv2k_')
        tmp_vid = os.path.join(work_dir, 'out.mp4')
        try:
            base_mpv = [
                mpv_path, '--no-config', '--no-audio', '--no-terminal', '--hwdec=no',
                '--ovc=libx264', '--ovcopts=crf=12,g=12', '--of=mp4',
                '--o=' + tmp_vid,
            ]
            # Attempt 2a: mpv lavfi libplacebo (+ shader if available)
            vf_lp = '--vf=lavfi=[libplacebo=w={}:h={}:upscaler=ewa_lanczos{},setsar=1,format=yuv420p]'.format(tw, th, shader_opt)
            rc, _o, e = _run_cancellable_scale2k_cmd(base_mpv + [vf_lp, src_path], 1800, cancel_event, job_id, env=sub_env)
            if rc != 0 or not os.path.isfile(tmp_vid) or os.path.getsize(tmp_vid) == 0:
                try:
                    if os.path.exists(tmp_vid):
                        os.unlink(tmp_vid)
                except Exception:
                    pass
                # Attempt 2b: mpv lavfi lanczos + mild unsharp fallback (works even if mpv lacks libplacebo)
                vf_fb = '--vf=lavfi=[scale={}:{}:flags=lanczos+accurate_rnd,unsharp=3:3:0.35:3:3:0.0,setsar=1,format=yuv420p]'.format(tw, th)
                rc, _o, e = _run_cancellable_scale2k_cmd(base_mpv + [vf_fb, src_path], 1800, cancel_event, job_id, env=sub_env)
            if rc != 0 or not os.path.isfile(tmp_vid) or os.path.getsize(tmp_vid) == 0:
                diag = '\n'.join(p for p in (e.strip(), _o.strip()) if p)[-350:]
                raise RuntimeError('mpv shader upscale failed: {}'.format(diag or lp_err or 'unknown error'))
            mux_cmd = [ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error', '-i', tmp_vid]
            if info.get('hasAudio'):
                mux_cmd.extend(['-i', src_path, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k'])
            else:
                mux_cmd.extend(['-map', '0:v:0', '-c:v', 'copy', '-an'])
            mux_cmd.extend(['-movflags', '+faststart', tmp_out])
            rc, _o, e = _run_cancellable_scale2k_cmd(mux_cmd, 600, cancel_event, job_id)
            if rc != 0 or not os.path.isfile(tmp_out) or os.path.getsize(tmp_out) == 0:
                raise RuntimeError('Failed muxing mpv 2K output: {}'.format((e or _o)[:300]))
            progress_cb(99)
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)
        return
    raise RuntimeError('Neither FFmpeg libplacebo nor mpv is available.')


def _run_scale2k_apple_metalfx(src_path, tmp_out, tw, th, info, cancel_event, job_id, progress_cb):
    bin_p = _ensure_apple_metalfx_binary()
    work_dir = tempfile.mkdtemp(prefix='gcut_mfx_')
    tmp_vid = os.path.join(work_dir, 'out.mp4')
    try:
        progress_cb(10)
        rc, _o, e = _run_cancellable_scale2k_cmd([bin_p, src_path, tmp_vid, str(tw), str(th)], 1800, cancel_event, job_id)
        if rc != 0 or not os.path.isfile(tmp_vid):
            raise RuntimeError('Apple MetalFX upscale failed: {}'.format(e[:350]))
        progress_cb(92)
        mux_cmd = [ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error', '-i', tmp_vid]
        if info.get('hasAudio'):
            mux_cmd.extend(['-i', src_path, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k'])
        else:
            mux_cmd.extend(['-map', '0:v:0', '-c:v', 'copy', '-an'])
        mux_cmd.extend(['-movflags', '+faststart', tmp_out])
        rc, _o, e = _run_cancellable_scale2k_cmd(mux_cmd, 600, cancel_event, job_id)
        if rc != 0 or not os.path.isfile(tmp_out):
            raise RuntimeError('Failed muxing MetalFX 2K output: {}'.format(e[:300]))
        progress_cb(99)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def _scale2k_worker_loop():
    while True:
        job_id = scale2k_queue.get()
        tmp_out = None
        try:
            with scale2k_jobs_lock:
                job = scale2k_jobs.get(job_id)
                rt = scale2k_job_runtime.get(job_id)
                if not job or job.get('status') in ('completed', 'failed', 'cancelled'):
                    continue
                cancel_ev = rt['cancelEvent'] if rt else threading.Event()
                if cancel_ev.is_set():
                    job['status'] = 'cancelled'
                    job['completedAt'] = iso_now()
                    continue
                job['status'] = 'running'
                job['startedAt'] = iso_now()
                job['percent'] = 2
                proj_id = job['projectId']
                source_id = job['sourceId']
                mode = job['mode']
                engine = job['engine']
                src_path = job['inputPath']
                orig_w = job['origWidth']
                orig_h = job['origHeight']
                tw = job['targetWidth']
                th = job['targetHeight']

            paths_obj = get_project_paths(proj_id)
            if not paths_obj:
                raise RuntimeError('Invalid project id')
            ensure_project_dirs(paths_obj)
            info = _probe_reverse_input_info(src_path)
            tmp_out = os.path.join(paths_obj['sourcesDir'], '.tmp_2k_{}_{}.mp4'.format(source_id, secrets.token_hex(4)))

            def on_prog(pct):
                with scale2k_jobs_lock:
                    j = scale2k_jobs.get(job_id)
                    if j is not None and j.get('status') == 'running':
                        j['percent'] = max(j.get('percent', 0), min(99, int(pct)))

            if mode == 'downscale' or engine == 'ffmpeg':
                _run_scale2k_ffmpeg_downscale(src_path, tmp_out, tw, th, info, cancel_ev, job_id, on_prog)
            elif engine in ('realesrgan', 'realcugan', 'waifu2x'):
                _run_scale2k_ncnn_video(src_path, tmp_out, tw, th, info, engine, cancel_ev, job_id, on_prog)
            elif engine == 'mpv_shaders':
                _run_scale2k_mpv_shaders(src_path, tmp_out, tw, th, info, cancel_ev, job_id, on_prog)
            elif engine == 'apple_metalfx':
                _run_scale2k_apple_metalfx(src_path, tmp_out, tw, th, info, cancel_ev, job_id, on_prog)
            else:
                raise ValueError('Unsupported 2K engine: {}'.format(engine))

            if cancel_ev.is_set():
                raise _ExportCancelledError('2K scaling cancelled by user')

            hex_tok = secrets.token_hex(3)
            orig_stem = sanitize_filename_component(os.path.splitext(os.path.basename(src_path))[0]).strip() or source_id
            final_name = '{}_2k_{}.mp4'.format(orig_stem[:60], hex_tok)
            final_path = os.path.join(paths_obj['sourcesDir'], final_name)
            os.replace(tmp_out, final_path)
            tmp_out = None

            probed = _probe_reverse_input_info(final_path)
            thumb_path = os.path.join(paths_obj['cacheDir'], source_id + '.jpg')
            try:
                generate_thumbnail(final_path, thumb_path)
            except Exception:
                pass

            updated_src = None
            updated_proj = None
            with project_write_lock:
                proj = read_project_json(paths_obj)
                if not proj:
                    raise RuntimeError('Project deleted during 2K scaling')
                src_obj = next((s for s in (proj.get('sources') or []) if isinstance(s, dict) and s.get('id') == source_id), None)
                if not src_obj:
                    raise RuntimeError('Source deleted during 2K scaling')
                normalize_source_versions(src_obj, paths_obj, proj_id)
                bvs = src_obj.get('baseVersions') if isinstance(src_obj.get('baseVersions'), list) else []
                if not any(isinstance(b, dict) and b.get('id') == 'original' for b in bvs):
                    orig_sz = 0
                    if os.path.isfile(src_path):
                        try:
                            orig_sz = int(os.path.getsize(src_path))
                        except OSError:
                            orig_sz = int(to_number(src_obj.get('size'), 0))
                    bvs.insert(0, {
                        'id': 'original',
                        'kind': 'original',
                        'label': 'Original',
                        'engine': None,
                        'path': src_path,
                        'width': int(orig_w),
                        'height': int(orig_h),
                        'size': orig_sz,
                        'storageType': 'copied' if src_obj.get('storageType') == 'copied' else 'linked',
                        'origin': 'copied' if src_obj.get('origin') == 'copied' else 'linked',
                        'sourceFps': to_number(src_obj.get('sourceFps'), 24.0),
                        'createdAt': src_obj.get('addedAt') or iso_now(),
                    })
                new_ver_id = '2k_' + hex_tok
                new_size = int(os.path.getsize(final_path))
                new_w = int(probed.get('width') or tw)
                new_h = int(probed.get('height') or th)
                now_ts = iso_now()
                bvs.append({
                    'id': new_ver_id,
                    'kind': mode,
                    'label': _format_scale2k_version_label(mode, engine),
                    'engine': engine,
                    'path': final_path,
                    'width': new_w,
                    'height': new_h,
                    'size': new_size,
                    'storageType': 'copied',
                    'origin': 'copied',
                    'sourceFps': to_number(src_obj.get('sourceFps'), 24.0),
                    'createdAt': now_ts,
                })
                src_obj['baseVersions'] = bvs
                src_obj['activeVersionId'] = new_ver_id
                src_obj['path'] = final_path
                src_obj['storageType'] = 'copied'
                src_obj['origin'] = 'copied'
                src_obj['width'] = new_w
                src_obj['height'] = new_h
                src_obj['size'] = new_size
                if os.path.isfile(thumb_path):
                    src_obj['thumbnailUrl'] = '/api/projects/{}/cache/{}?v={}'.format(
                        urllib.parse.quote(proj_id), urllib.parse.quote(source_id + '.jpg'), int(time.time())
                    )
                src_obj['interpolated48'] = None
                src_obj['interpolated48Engines'] = {}
                src_obj['reversedCache'] = {}
                src_obj['scaled2k'] = {
                    'mode': mode,
                    'engine': engine,
                    'origWidth': int(orig_w),
                    'origHeight': int(orig_h),
                    'origPath': src_path,
                    'createdAt': now_ts,
                }
                normalize_source_versions(src_obj, paths_obj, proj_id)
                normalize_source_interpolated48(src_obj, paths_obj, proj_id)
                normalize_source_reversed_cache(src_obj, paths_obj, proj_id)
                proj['updatedAt'] = now_ts
                write_project_json_atomic(paths_obj, proj)
                verify_project_sources(proj, paths_obj)
                updated_src = copy.deepcopy(src_obj)
                updated_proj = copy.deepcopy(proj)

            with scale2k_jobs_lock:
                j = scale2k_jobs.get(job_id)
                if j is not None:
                    j['status'] = 'completed'
                    j['percent'] = 100
                    j['source'] = updated_src
                    j['project'] = updated_proj
                    j['completedAt'] = iso_now()
        except _ExportCancelledError:
            if tmp_out and os.path.exists(tmp_out):
                try:
                    os.unlink(tmp_out)
                except Exception:
                    pass
            with scale2k_jobs_lock:
                j = scale2k_jobs.get(job_id)
                if j is not None:
                    j['status'] = 'cancelled'
                    j['completedAt'] = iso_now()
        except Exception as exc:
            if tmp_out and os.path.exists(tmp_out):
                try:
                    os.unlink(tmp_out)
                except Exception:
                    pass
            with scale2k_jobs_lock:
                j = scale2k_jobs.get(job_id)
                if j is not None:
                    if cancel_ev.is_set() or j.get('status') == 'cancelled':
                        j['status'] = 'cancelled'
                        j['error'] = None
                    else:
                        j['status'] = 'failed'
                        j['error'] = str(exc)
                    j['completedAt'] = iso_now()
        finally:
            scale2k_queue.task_done()


def _ensure_scale2k_worker_started():
    global scale2k_worker_started
    if scale2k_worker_started:
        return
    t = threading.Thread(target=_scale2k_worker_loop, daemon=True)
    t.start()
    scale2k_worker_started = True


def enqueue_scale2k_job(proj_id, paths_obj, source, mode, engine):
    if mode not in ('upscale', 'downscale'):
        raise ValueError('mode must be "upscale" or "downscale"')
    src_path = source.get('path')
    if not src_path or not os.path.isfile(str(src_path)):
        raise ValueError('Source video file is missing on disk.')
    w = int(to_number(source.get('width'), 0))
    h = int(to_number(source.get('height'), 0))
    if mode == 'upscale' and not (w < SCALE2K_W and h < SCALE2K_H):
        raise ValueError('Video ({}×{}) is already 2K or larger.'.format(w, h))
    if mode == 'downscale' and not (w > SCALE2K_W or h > SCALE2K_H):
        raise ValueError('Video ({}×{}) is not larger than 2K.'.format(w, h))

    eff_engine = 'ffmpeg' if mode == 'downscale' else str(engine or 'realesrgan').strip().lower()
    if mode == 'upscale':
        if eff_engine not in UPSCALER_SLOTS:
            raise ValueError('Unknown upscaler engine: {}'.format(eff_engine))
        snap = build_upscalers_snapshot().get(eff_engine) or {}
        if not snap.get('available'):
            raise ValueError('{} is not ready: {}'.format(eff_engine, snap.get('detail') or 'Not installed'))

    tw, th = _compute_2k_target_dims(w, h)
    with scale2k_jobs_lock:
        _ensure_scale2k_worker_started()
        for existing in scale2k_jobs.values():
            if existing.get('projectId') == proj_id and existing.get('sourceId') == source['id'] and existing.get('status') in ('queued', 'running'):
                return None, 'conflict'
        job_id = generate_id('s2k', 6)
        job = {
            'id': job_id,
            'projectId': proj_id,
            'sourceId': source['id'],
            'sourceName': str(source.get('name') or ''),
            'mode': mode,
            'engine': eff_engine,
            'inputPath': src_path,
            'origWidth': w,
            'origHeight': h,
            'targetWidth': tw,
            'targetHeight': th,
            'status': 'queued',
            'percent': 0,
            'source': None,
            'project': None,
            'error': None,
            'createdAt': iso_now(),
            'startedAt': None,
            'completedAt': None,
        }
        scale2k_jobs[job_id] = job
        scale2k_job_runtime[job_id] = {'cancelEvent': threading.Event(), 'proc': None}
        scale2k_queue.put(job_id)
        pub = {k: v for k, v in job.items() if k != 'inputPath'}
        return copy.deepcopy(pub), 'ok'


# ---------------------------------------------------------------------------
# Integrated Hardware-Aware Song Mastering Pipeline (5 Stages)
# ---------------------------------------------------------------------------

MASTER_PRESETS = {
    'streaming': {
        'label': 'Streaming Modern (-14 LUFS)',
        'targetLufs': -14.0,
        'truePeak': -1.0,
        'targetLra': 11.0,
        'hpHz': 30.0,
        'lowMidCutDb': -1.5,
        'presenceDb': 1.5,
        'airDb': 1.5,
        'stereoWidthPct': 112.0,
        'monoBassEnabled': True,
        'compThresholdDb': -16.0,
        'compRatio': 2.0,
        'compAttackMs': 35.0,
        'compReleaseMs': 180.0,
        'warmthPct': 18.0,
    },
    'broadcast': {
        'label': 'Broadcast / Cinema (-16 LUFS)',
        'targetLufs': -16.0,
        'truePeak': -1.0,
        'targetLra': 11.0,
        'hpHz': 35.0,
        'lowMidCutDb': -2.0,
        'presenceDb': 1.0,
        'airDb': 0.8,
        'stereoWidthPct': 105.0,
        'monoBassEnabled': True,
        'compThresholdDb': -18.0,
        'compRatio': 1.8,
        'compAttackMs': 40.0,
        'compReleaseMs': 220.0,
        'warmthPct': 10.0,
    },
    'acoustic': {
        'label': 'Dynamic Acoustic (-18 LUFS)',
        'targetLufs': -18.0,
        'truePeak': -1.0,
        'targetLra': 13.0,
        'hpHz': 28.0,
        'lowMidCutDb': -0.8,
        'presenceDb': 0.6,
        'airDb': 1.0,
        'stereoWidthPct': 108.0,
        'monoBassEnabled': True,
        'compThresholdDb': -20.0,
        'compRatio': 1.5,
        'compAttackMs': 50.0,
        'compReleaseMs': 260.0,
        'warmthPct': 8.0,
    },
    'custom': {
        'label': 'Custom',
    },
}


def _clamp_num(val, lo, hi, default):
    num = to_number(val, default)
    return max(float(lo), min(float(hi), float(num)))


def normalize_master_settings(raw, preset_name=None):
    """Normalize mastering DSP and loudness parameters against a baseline preset."""
    raw_dict = raw if isinstance(raw, dict) else {}
    raw_preset = str(preset_name or raw_dict.get('preset') or 'streaming').strip().lower()
    if raw_preset not in MASTER_PRESETS:
        raw_preset = 'streaming'
    base_key = 'streaming' if raw_preset == 'custom' else raw_preset
    base = dict(MASTER_PRESETS[base_key])
    base['preset'] = raw_preset

    def pick(key, lo, hi):
        val = raw_dict.get(key, base[key])
        return round(_clamp_num(val, lo, hi, base[key]), 2)

    mono_raw = raw_dict.get('monoBassEnabled', base['monoBassEnabled'])
    mono_enabled = bool(mono_raw) if not isinstance(mono_raw, str) else mono_raw.strip().lower() in ('1', 'true', 'yes', 'on')

    return {
        'preset': raw_preset,
        'targetLufs': pick('targetLufs', -24.0, -8.0),
        'truePeak': pick('truePeak', -3.0, -0.2),
        'targetLra': pick('targetLra', 5.0, 18.0),
        'hpHz': pick('hpHz', 0.0, 120.0),
        'lowMidCutDb': pick('lowMidCutDb', -6.0, 3.0),
        'presenceDb': pick('presenceDb', -4.0, 6.0),
        'airDb': pick('airDb', -4.0, 6.0),
        'stereoWidthPct': pick('stereoWidthPct', 50.0, 160.0),
        'monoBassEnabled': mono_enabled,
        'compThresholdDb': pick('compThresholdDb', -36.0, -4.0),
        'compRatio': pick('compRatio', 1.0, 6.0),
        'compAttackMs': pick('compAttackMs', 5.0, 120.0),
        'compReleaseMs': pick('compReleaseMs', 40.0, 600.0),
        'warmthPct': pick('warmthPct', 0.0, 100.0),
    }


def normalize_stem_gains(raw):
    d = raw if isinstance(raw, dict) else {}
    return {
        k: round(_clamp_num(d.get(k, 0.0), -24.0, 12.0, 0.0), 2)
        for k in ('vocals', 'drums', 'bass', 'other')
    }


def parse_loudnorm_json(stderr_text):
    """Extract finite loudnorm EBU R128 JSON measurements from FFmpeg stderr."""
    text = str(stderr_text or '')
    matches = re.findall(r'\{[^{}]*"(?:input_i|output_i)"[^{}]*\}', text, flags=re.DOTALL)
    if not matches:
        return None
    try:
        parsed = json.loads(matches[-1])
    except Exception:
        return None

    def num_or_none(key):
        val = parsed.get(key)
        if val is None or isinstance(val, bool):
            return None
        try:
            f = float(val)
            return round(f, 3) if math.isfinite(f) else None
        except Exception:
            return None

    return {
        'input_i': num_or_none('input_i'),
        'input_tp': num_or_none('input_tp'),
        'input_lra': num_or_none('input_lra'),
        'input_thresh': num_or_none('input_thresh'),
        'output_i': num_or_none('output_i'),
        'output_tp': num_or_none('output_tp'),
        'output_lra': num_or_none('output_lra'),
        'output_thresh': num_or_none('output_thresh'),
        'target_offset': num_or_none('target_offset'),
    }


def build_master_dsp_filter_complex(settings):
    """Build Stage-3 FFmpeg filter_complex graph (EQ, stereo/mono-bass, compression, warmth, limiter)."""
    s = normalize_master_settings(settings)
    eq_parts = []
    if s['hpHz'] > 0.5:
        eq_parts.append('highpass=f={}'.format(fmt_num_trim(s['hpHz'], 1)))
    if abs(s['lowMidCutDb']) >= 0.05:
        eq_parts.append('equalizer=f=250:width_type=q:w=1.2:g={}'.format(fmt_num_trim(s['lowMidCutDb'], 2)))
    if abs(s['presenceDb']) >= 0.05:
        eq_parts.append('equalizer=f=3000:width_type=q:w=1.0:g={}'.format(fmt_num_trim(s['presenceDb'], 2)))
    if abs(s['airDb']) >= 0.05:
        eq_parts.append('treble=f=10000:g={}'.format(fmt_num_trim(s['airDb'], 2)))

    width_ratio = max(0.015625, min(4.0, s['stereoWidthPct'] / 100.0))
    if s['monoBassEnabled']:
        pre = ','.join(eq_parts) if eq_parts else 'anull'
        head_graph = (
            '[0:a]{},asplit=2[mlow][mhigh];'
            '[mlow]lowpass=f=120,stereotools=slev=0.015625[mlowm];'
            '[mhigh]highpass=f=120,stereotools=slev={}[mhighw];'
            '[mlowm][mhighw]amix=inputs=2:normalize=0:dropout_transition=0'
        ).format(pre, fmt_num_trim(width_ratio, 4))
    else:
        chain = list(eq_parts)
        if abs(s['stereoWidthPct'] - 100.0) >= 0.5:
            chain.append('stereotools=slev={}'.format(fmt_num_trim(width_ratio, 4)))
        head_graph = '[0:a]' + (','.join(chain) if chain else 'anull')

    post_parts = []
    if s['compRatio'] > 1.05:
        thresh_lin = max(0.001, min(1.0, 10.0 ** (s['compThresholdDb'] / 20.0)))
        post_parts.append(
            'acompressor=threshold={:.6f}:ratio={}:attack={}:release={}:knee=2.5:makeup=1'.format(
                thresh_lin,
                fmt_num_trim(s['compRatio'], 2),
                fmt_num_trim(s['compAttackMs'], 1),
                fmt_num_trim(s['compReleaseMs'], 1),
            )
        )
    if s['warmthPct'] > 0.5:
        soft_thresh = max(0.55, min(1.0, 1.0 - (s['warmthPct'] / 100.0) * 0.40))
        post_parts.append(
            'asoftclip=type=tanh:threshold={:.4f}:output=1:oversample=2'.format(soft_thresh)
        )
    limit_lin = max(0.0625, min(1.0, 10.0 ** (s['truePeak'] / 20.0)))
    post_parts.append('alimiter=limit={:.6f}:attack=5:release=50:level=0'.format(limit_lin))

    return '{},{}[outa]'.format(head_graph, ','.join(post_parts))


def _run_ffmpeg_master_cmd(args, timeout_sec=600):
    if not ffmpeg_path:
        raise RuntimeError('FFmpeg binary is not available')
    res = subprocess.run(
        [ffmpeg_path] + args,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout_sec,
        check=False,
    )
    stderr_text = (res.stderr or b'').decode('utf-8', errors='replace')
    if res.returncode != 0:
        tail = '\n'.join(stderr_text.strip().splitlines()[-10:])
        raise RuntimeError('FFmpeg mastering command failed (code {}): {}'.format(res.returncode, tail or 'unknown error'))
    return stderr_text


def _encode_mastered_audio_file(stage4_wav, out_path, target_fmt):
    fmt = str(target_fmt or 'm4a').strip().lower()
    if fmt not in ALLOWED_MASTER_FORMATS:
        fmt = 'm4a'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp_path = '{}.tmp_{}.{}'.format(os.path.splitext(out_path)[0], secrets.token_hex(4), fmt)
    try:
        if fmt == 'mp3':
            codec_args = ['-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '48000', '-ac', '2']
        elif fmt == 'wav':
            codec_args = ['-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2']
        else:
            codec_args = ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart']
        _run_ffmpeg_master_cmd(['-hide_banner', '-loglevel', 'error', '-y', '-i', stage4_wav, '-vn'] + codec_args + [tmp_path])
        os.replace(tmp_path, out_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except Exception:
                pass
        raise
    return out_path


def _find_demucs_stems_in_dir(root_dir):
    found = {}
    targets = {'vocals.wav': 'vocals', 'drums.wav': 'drums', 'bass.wav': 'bass', 'other.wav': 'other'}
    for cur, _dirs, files in os.walk(root_dir):
        for fn in files:
            key = targets.get(fn.lower())
            if key and key not in found:
                found[key] = os.path.join(cur, fn)
    return found


def _update_master_job(job_id, **fields):
    with master_jobs_lock:
        j = master_jobs.get(job_id)
        if j is not None:
            j.update(fields)


def _master_measure_loudnorm(wav_path, target_lufs, true_peak, target_lra):
    af = 'loudnorm=I={}:TP={}:LRA={}:print_format=json'.format(
        fmt_num_trim(target_lufs, 2),
        fmt_num_trim(true_peak, 2),
        fmt_num_trim(target_lra, 2),
    )
    stderr_text = _run_ffmpeg_master_cmd([
        '-hide_banner', '-nostats', '-i', wav_path, '-vn', '-af', af, '-f', 'null', '-'
    ])
    return parse_loudnorm_json(stderr_text)


def _run_master_pipeline_worker(job_id, plan):
    paths_obj = plan['pathsObj']
    job_dir = plan['jobDir']
    settings = plan['settings']
    stem_gains = plan['stemGains']
    hw = plan['hardware']
    os.makedirs(job_dir, exist_ok=True)
    os.makedirs(paths_obj['cacheDir'], exist_ok=True)

    stage1_wav = os.path.join(job_dir, 'stage1_f32.wav')
    stage2_wav = os.path.join(job_dir, 'stage2_stems_f32.wav')
    stage2_match_wav = os.path.join(job_dir, 'stage2_match_f32.wav')
    stage3_wav = os.path.join(job_dir, 'stage3_dsp_f32.wav')
    stage4_wav = os.path.join(job_dir, 'stage4_mastered_f32.wav')
    orig_preview_wav = os.path.join(job_dir, 'original_preview.wav')
    mast_preview_wav = os.path.join(job_dir, 'mastered_preview.wav')
    orig_peaks_leaf = '{}_orig_peaks.json'.format(job_id)
    mast_peaks_leaf = '{}_mast_peaks.json'.format(job_id)
    orig_peaks_path = os.path.join(paths_obj['cacheDir'], orig_peaks_leaf)
    mast_peaks_path = os.path.join(paths_obj['cacheDir'], mast_peaks_leaf)
    warnings = list(plan.get('warnings') or [])

    try:
        # Stage 1: 32-bit float decode + Original preview + Before EBU R128 measurement
        _update_master_job(
            job_id,
            stage='stage1_decode',
            stageLabel='Stage 1/4: Decoding to 32-bit float (48 kHz)...',
            percent=10,
        )
        _run_ffmpeg_master_cmd([
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', plan['inputPath'],
            '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
            stage1_wav,
        ])
        _run_ffmpeg_master_cmd([
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', stage1_wav,
            '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le',
            orig_preview_wav,
        ])
        generate_waveform_peaks(stage1_wav, orig_peaks_path, target_bins=800)
        orig_peaks_url = '/api/projects/{}/cache/{}'.format(
            urllib.parse.quote(paths_obj['id'], safe=''),
            urllib.parse.quote(orig_peaks_leaf, safe=''),
        ) if os.path.isfile(orig_peaks_path) else None

        before_raw = _master_measure_loudnorm(
            stage1_wav, settings['targetLufs'], settings['truePeak'], settings['targetLra']
        ) or {}
        before_metrics = {
            'integratedLufs': before_raw.get('input_i'),
            'truePeakDbtp': before_raw.get('input_tp'),
            'lraLu': before_raw.get('input_lra'),
            'thresholdLufs': before_raw.get('input_thresh'),
        }
        _update_master_job(
            job_id,
            metrics={'before': before_metrics, 'after': None},
            originalPeaksUrl=orig_peaks_url,
            percent=22,
        )

        current_wav = stage1_wav

        # Stage 2: Optional hardware-aware Stem Separation + Re-Balancing
        if plan.get('useStems'):
            _update_master_job(
                job_id,
                stage='stage2_stems',
                stageLabel='Stage 2/4: Separating 4 stems ({})...'.format(hw.get('stemModeLabel') or 'CPU'),
                percent=30,
            )
            stems_out_dir = os.path.join(job_dir, 'stems')
            os.makedirs(stems_out_dir, exist_ok=True)
            demucs_exe = plan['demucsPath']
            base_cmd = [sys.executable, demucs_exe] if demucs_exe.lower().endswith('.py') else [demucs_exe]
            jobs_n = max(1, int(hw.get('recommendedJobs') or 2))
            seg_len = int(hw.get('recommendedSegment') or 7)
            demucs_leaf = os.path.basename(demucs_exe).lower()

            if hw.get('isAppleSilicon'):
                if 'mlx' in demucs_leaf:
                    attempt_flags = [
                        ['-o', stems_out_dir, '--jobs', str(jobs_n), '--segment', str(seg_len), current_wav],
                        ['-d', 'cpu', '--jobs', str(jobs_n), '--segment', str(seg_len), '-o', stems_out_dir, current_wav],
                    ]
                else:
                    attempt_flags = [
                        ['-d', 'mps', '--jobs', str(jobs_n), '--segment', str(seg_len), '-o', stems_out_dir, current_wav],
                        ['-d', 'cpu', '--jobs', str(jobs_n), '--segment', str(seg_len), '-o', stems_out_dir, current_wav],
                    ]
            else:
                attempt_flags = [
                    ['-d', 'cpu', '--jobs', str(jobs_n), '--segment', str(seg_len), '-o', stems_out_dir, current_wav],
                ]

            demucs_ok = False
            demucs_args_used = []
            last_demucs_err = ''
            for idx, flags in enumerate(attempt_flags):
                cmd = base_cmd + flags
                demucs_args_used = list(flags)
                res = subprocess.run(
                    cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=1800, check=False
                )
                if res.returncode == 0:
                    demucs_ok = True
                    if idx > 0:
                        warnings.append('MPS stem execution fell back to multi-threaded CPU mode.')
                    break
                last_demucs_err = (res.stderr or res.stdout or b'').decode('utf-8', errors='replace').strip()

            if not demucs_ok:
                raise RuntimeError('Stem separation failed: {}'.format('\n'.join(last_demucs_err.splitlines()[-6:]) or 'unknown error'))

            _update_master_job(job_id, demucsArgsUsed=demucs_args_used, percent=48)
            stems_map = _find_demucs_stems_in_dir(stems_out_dir)
            ordered_stems = [(k, stems_map[k]) for k in ('vocals', 'drums', 'bass', 'other') if k in stems_map]
            if not ordered_stems:
                raise RuntimeError('Demucs completed but produced no recognized stem WAV files in {}'.format(stems_out_dir))

            sum_args = ['-hide_banner', '-loglevel', 'error', '-y']
            fc_lines = []
            mix_pads = []
            for s_idx, (stem_name, stem_path) in enumerate(ordered_stems):
                sum_args.extend(['-i', stem_path])
                gain_db = stem_gains.get(stem_name, 0.0)
                pad = 's{}'.format(s_idx)
                fc_lines.append('[{}:a]volume={}dB[{}]'.format(s_idx, fmt_num_trim(gain_db, 2), pad))
                mix_pads.append('[{}]'.format(pad))
            fc_lines.append('{}amix=inputs={}:normalize=0:dropout_transition=0,aresample=48000[stemsum]'.format(
                ''.join(mix_pads), len(ordered_stems)
            ))
            _run_ffmpeg_master_cmd(sum_args + [
                '-filter_complex', ';'.join(fc_lines),
                '-map', '[stemsum]',
                '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
                stage2_wav,
            ])
            current_wav = stage2_wav

        # Optional Matchering pre-stage if requested and registered
        if plan.get('useMatchering') and plan.get('matcheringPath') and plan.get('referencePath'):
            _update_master_job(
                job_id,
                stage='stage2_matchering',
                stageLabel='Applying Matchering reference curve...',
                percent=54,
            )
            m_exe = plan['matcheringPath']
            m_cmd = ([sys.executable, m_exe] if m_exe.lower().endswith('.py') else [m_exe]) + [
                current_wav, plan['referencePath'], stage2_match_wav
            ]
            m_res = subprocess.run(
                m_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600, check=False
            )
            if m_res.returncode == 0 and os.path.isfile(stage2_match_wav) and os.path.getsize(stage2_match_wav) > 0:
                current_wav = stage2_match_wav
            else:
                m_err = (m_res.stderr or m_res.stdout or b'').decode('utf-8', errors='replace').strip()
                warnings.append('Matchering pass skipped: {}'.format(m_err.splitlines()[-1] if m_err else 'non-zero exit'))

        # Stage 3: FFmpeg 32-bit float Mastering DSP filtergraph
        _update_master_job(
            job_id,
            stage='stage3_dsp',
            stageLabel='Stage 3/4: Applying Mastering EQ, Stereo, Glue Compression & Limiter...',
            percent=65,
            warnings=list(warnings),
        )
        fc_dsp = build_master_dsp_filter_complex(settings)
        _run_ffmpeg_master_cmd([
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', current_wav,
            '-filter_complex', fc_dsp,
            '-map', '[outa]',
            '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
            stage3_wav,
        ])

        # Stage 4: Two-Pass EBU R128 Loudness Normalization & Verification
        _update_master_job(
            job_id,
            stage='stage4_loudnorm',
            stageLabel='Stage 4/4: Running Two-Pass EBU R128 Loudness Normalization...',
            percent=82,
        )
        p1 = _master_measure_loudnorm(
            stage3_wav, settings['targetLufs'], settings['truePeak'], settings['targetLra']
        )
        linear_ready = bool(
            p1
            and p1.get('input_i') is not None
            and p1.get('input_tp') is not None
            and p1.get('input_lra') is not None
            and p1.get('input_thresh') is not None
            and p1.get('target_offset') is not None
        )
        if linear_ready:
            ln_filter = (
                'loudnorm=I={}:TP={}:LRA={}:measured_I={}:measured_TP={}:measured_LRA={}:'
                'measured_thresh={}:offset={}:linear=true:print_format=json'
            ).format(
                fmt_num_trim(settings['targetLufs'], 2),
                fmt_num_trim(settings['truePeak'], 2),
                fmt_num_trim(settings['targetLra'], 2),
                fmt_num_trim(p1['input_i'], 3),
                fmt_num_trim(p1['input_tp'], 3),
                fmt_num_trim(p1['input_lra'], 3),
                fmt_num_trim(p1['input_thresh'], 3),
                fmt_num_trim(p1['target_offset'], 3),
            )
        else:
            warnings.append('Input had near-silent measurements; applied single-pass loudnorm fallback.')
            ln_filter = 'loudnorm=I={}:TP={}:LRA={}:print_format=json'.format(
                fmt_num_trim(settings['targetLufs'], 2),
                fmt_num_trim(settings['truePeak'], 2),
                fmt_num_trim(settings['targetLra'], 2),
            )

        p2_stderr = _run_ffmpeg_master_cmd([
            '-hide_banner', '-nostats', '-y',
            '-i', stage3_wav,
            '-vn', '-af', ln_filter,
            '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le',
            stage4_wav,
        ])
        after_raw = parse_loudnorm_json(p2_stderr) or {}
        if after_raw.get('output_i') is None:
            verify_raw = _master_measure_loudnorm(
                stage4_wav, settings['targetLufs'], settings['truePeak'], settings['targetLra']
            ) or {}
            after_metrics = {
                'integratedLufs': verify_raw.get('input_i'),
                'truePeakDbtp': verify_raw.get('input_tp'),
                'lraLu': verify_raw.get('input_lra'),
                'thresholdLufs': verify_raw.get('input_thresh'),
            }
        else:
            after_metrics = {
                'integratedLufs': after_raw.get('output_i'),
                'truePeakDbtp': after_raw.get('output_tp'),
                'lraLu': after_raw.get('output_lra'),
                'thresholdLufs': after_raw.get('output_thresh'),
            }

        # Sample-accurate 24-bit WAV A/B preview & peaks + target export file
        _run_ffmpeg_master_cmd([
            '-hide_banner', '-loglevel', 'error', '-y',
            '-i', stage4_wav,
            '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le',
            mast_preview_wav,
        ])
        generate_waveform_peaks(stage4_wav, mast_peaks_path, target_bins=800)
        mast_peaks_url = '/api/projects/{}/cache/{}'.format(
            urllib.parse.quote(paths_obj['id'], safe=''),
            urllib.parse.quote(mast_peaks_leaf, safe=''),
        ) if os.path.isfile(mast_peaks_path) else None

        target_fmt = plan['targetFormat']
        target_out = os.path.join(job_dir, 'mastered_out.{}'.format(target_fmt))
        _encode_mastered_audio_file(stage4_wav, target_out, target_fmt)

        proj_q = urllib.parse.quote(paths_obj['id'], safe='')
        job_q = urllib.parse.quote(job_id, safe='')
        _update_master_job(
            job_id,
            status='completed',
            stage='completed',
            stageLabel='Mastering complete',
            percent=100,
            warnings=warnings,
            metrics={'before': before_metrics, 'after': after_metrics},
            masteredAudioUrl='/api/projects/{}/master/{}/audio/mastered'.format(proj_q, job_q),
            masteredPeaksUrl=mast_peaks_url,
            downloadUrl='/api/projects/{}/master/{}/download?format={}'.format(proj_q, job_q, target_fmt),
            stage4WavPath=stage4_wav,
            origPreviewPath=orig_preview_wav,
            mastPreviewPath=mast_preview_wav,
            completedAt=iso_now(),
        )
    except Exception as exc:
        _update_master_job(
            job_id,
            status='failed',
            stage='failed',
            stageLabel='Mastering failed',
            error=str(exc) or 'Song mastering failed',
            warnings=warnings,
            completedAt=iso_now(),
        )


# ---------------------------------------------------------------------------
# HTTP Request Handler & Server
# ---------------------------------------------------------------------------

RE_PROJECT_ROOT = re.compile(r'^/api/projects/([^/]+)$')
RE_PROJECT_DELETE_PREVIEW = re.compile(r'^/api/projects/([^/]+)/delete-preview$')
RE_PROJECT_CLEAN_PREVIEW = re.compile(r'^/api/projects/([^/]+)/clean-preview$')
RE_PROJECT_CLEAN = re.compile(r'^/api/projects/([^/]+)/clean$')
RE_PROJECT_TAG_ITEM = re.compile(r'^/api/tags/([^/]+)$')
RE_PROJECT_DUPLICATE = re.compile(r'^/api/projects/([^/]+)/duplicate$')
RE_PROJECT_MERGE_INTO = re.compile(r'^/api/projects/([^/]+)/merge-into$')
RE_PROJECT_EXPORT_ZIP = re.compile(r'^/api/projects/([^/]+)/export-zip$')
RE_PROJECT_SOURCES_UPLOAD = re.compile(r'^/api/projects/([^/]+)/sources/upload$')
RE_PROJECT_SOURCES_LINK = re.compile(r'^/api/projects/([^/]+)/sources/link$')
RE_PROJECT_SOURCES_SCREENSHOT = re.compile(r'^/api/projects/([^/]+)/sources/screenshot$')
RE_PROJECT_VERIFY_SOURCES = re.compile(r'^/api/projects/([^/]+)/verify-sources$')
RE_PROJECT_RELINK = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/relink$')
RE_PROJECT_EXTRACT_AUDIO = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/extract-audio$')
RE_PROJECT_AUDIO_MERGE_LOCKED = re.compile(r'^/api/projects/([^/]+)/audio/merge-locked$')
RE_PROJECT_EXTRACT_AUDIO_JOB = re.compile(r'^/api/projects/([^/]+)/extract-audio/([^/]+)$')
RE_PROJECT_DETECT_BEATS = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/detect-beats$')
RE_PROJECT_INTERPOLATE = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/interpolate$')
RE_PROJECT_INTERPOLATE_IN_USE = re.compile(r'^/api/projects/([^/]+)/interpolate-in-use$')
RE_PROJECT_INTERPOLATE_LIST = re.compile(r'^/api/projects/([^/]+)/interpolate$')
RE_PROJECT_INTERPOLATE_JOB = re.compile(r'^/api/projects/([^/]+)/interpolate/([^/]+)$')
RE_PROJECT_REVERSE = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/reverse$')
RE_PROJECT_REVERSE_LIST = re.compile(r'^/api/projects/([^/]+)/reverse$')
RE_PROJECT_REVERSE_JOB = re.compile(r'^/api/projects/([^/]+)/reverse/([^/]+)$')
RE_PROJECT_SCALE2K = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/scale-2k$')
RE_PROJECT_SELECT_VERSION = re.compile(r'^/api/projects/([^/]+)/sources/([^/]+)/select-version$')
RE_PROJECT_SCALE2K_LIST = re.compile(r'^/api/projects/([^/]+)/scale-2k$')
RE_PROJECT_SCALE2K_JOB = re.compile(r'^/api/projects/([^/]+)/scale-2k/([^/]+)$')
RE_PROJECT_SCALE2K_CANCEL_QUEUED = re.compile(r'^/api/projects/([^/]+)/scale-2k/cancel-queued$')
RE_PROJECT_SCALE2K_CANCEL_ALL = re.compile(r'^/api/projects/([^/]+)/scale-2k/cancel-all$')
RE_PROJECT_SCALE2K_CANCEL = re.compile(r'^/api/projects/([^/]+)/scale-2k/([^/]+)/cancel$')
RE_PROJECT_AI_MORPH_PROMOTE = re.compile(r'^/api/projects/([^/]+)/transitions/ai-morph/promote$')
RE_PROJECT_AI_MORPH = re.compile(r'^/api/projects/([^/]+)/transitions/ai-morph$')
RE_PROJECT_TEXT_ASSETS_CHECK = re.compile(r'^/api/projects/([^/]+)/text-assets/check$')
RE_PROJECT_TEXT_ASSETS = re.compile(r'^/api/projects/([^/]+)/text-assets$')
RE_CUSTOM_FONT_FILE = re.compile(r'^/api/fonts/file/([^/]+)$')
RE_CUSTOM_FONT_ITEM = re.compile(r'^/api/fonts/([^/]+)$')
RE_CUSTOM_LUT_FILE = re.compile(r'^/api/luts/file/([^/]+)$')
RE_CUSTOM_LUT_ITEM = re.compile(r'^/api/luts/([^/]+)$')
RE_TOOL_REGISTRY_ITEM = re.compile(r'^/api/tools/registry/([^/]+)$')
RE_PROJECT_MASTER_START = re.compile(r'^/api/projects/([^/]+)/master/start$')
RE_PROJECT_MASTER_UPLOAD = re.compile(r'^/api/projects/([^/]+)/master/upload$')
RE_PROJECT_MASTER_JOB = re.compile(r'^/api/projects/([^/]+)/master/([^/]+)$')
RE_PROJECT_MASTER_AUDIO = re.compile(r'^/api/projects/([^/]+)/master/([^/]+)/audio/([^/]+)$')
RE_PROJECT_MASTER_DOWNLOAD = re.compile(r'^/api/projects/([^/]+)/master/([^/]+)/download$')
RE_PROJECT_MASTER_APPLY = re.compile(r'^/api/projects/([^/]+)/master/([^/]+)/apply$')
RE_PROJECT_MEDIA_DELETE = re.compile(r'^/api/projects/([^/]+)/media/([^/]+)$')
RE_PROJECT_STREAM = re.compile(r'^/api/projects/([^/]+)/stream/([^/]+)$')
RE_PROJECT_CACHE = re.compile(r'^/api/projects/([^/]+)/cache/([^/]+)$')
RE_PROJECT_EXPORT = re.compile(r'^/api/projects/([^/]+)/export$')
RE_PROJECT_EXPORTS_LIST = re.compile(r'^/api/projects/([^/]+)/exports$')
RE_PROJECT_EXPORT_CHUNKS_ALL = re.compile(r'^/api/projects/([^/]+)/exports/chunks$')
RE_PROJECT_EXPORT_CHUNK_ITEM = re.compile(r'^/api/projects/([^/]+)/exports/chunks/([^/]+)$')
RE_PROJECT_EXPORT_FILE = re.compile(r'^/api/projects/([^/]+)/exports/file/([^/]+)$')
RE_PROJECT_EXPORT_CANCEL = re.compile(r'^/api/projects/([^/]+)/exports/([^/]+)/cancel$')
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

    def _add_security_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'SAMEORIGIN')
        self.send_header('Referrer-Policy', 'no-referrer')

    def _extract_host_only(self, raw_host):
        h = str(raw_host or '').strip()
        if not h:
            return ''
        if h.startswith('['):
            end = h.find(']')
            if end == -1:
                return ''
            return h[1:end].lower()
        if h.count(':') == 1:
            return h.split(':', 1)[0].strip().lower()
        return h.lower()

    def _is_allowed_host(self, raw_host):
        host_only = self._extract_host_only(raw_host)
        if not host_only:
            return False
        if host_only in ALLOWED_LOOPBACK_HOSTS:
            return True
        configured = str(os.environ.get('GCUT_HOST') or '').strip().lower().strip('[]')
        return bool(configured and configured not in ('0.0.0.0', '::') and host_only == configured)

    def _is_allowed_origin(self, raw_origin):
        try:
            parsed = urllib.parse.urlsplit(str(raw_origin or '').strip())
            if parsed.scheme != 'http':
                return False
            hostname = (parsed.hostname or '').lower()
            if not self._is_allowed_host(hostname):
                return False
            origin_port = parsed.port if parsed.port is not None else 80
            return origin_port == self._active_port()
        except Exception:
            return False

    def _reject_security(self, method, message, head_only=False):
        if method in ('POST', 'PUT', 'PATCH', 'DELETE'):
            if (self.headers.get('Transfer-Encoding') or '').lower() != 'chunked':
                self._drain_request_body()
        self.close_connection = True
        self.send_json(403, {'error': message}, head_only=head_only, close_conn=True)
        return False

    def _enforce_request_security(self, method, req_path, head_only=False):
        raw_host = self.headers.get('Host')
        if not self._is_allowed_host(raw_host):
            return self._reject_security(method, 'Forbidden: disallowed Host header', head_only=head_only)

        raw_origin = self.headers.get('Origin')
        if raw_origin and not self._is_allowed_origin(raw_origin):
            return self._reject_security(method, 'Forbidden: cross-origin request rejected', head_only=head_only)

        sec_fetch = str(self.headers.get('Sec-Fetch-Site') or '').strip().lower()
        if sec_fetch and req_path.startswith('/api/') and sec_fetch not in ('same-origin', 'none'):
            return self._reject_security(method, 'Forbidden: cross-site API request rejected', head_only=head_only)

        requires_csrf = method in ('POST', 'PUT', 'PATCH', 'DELETE') or req_path == '/api/fs/browse'
        if requires_csrf:
            sent_token = str(self.headers.get('X-gCut-Token') or '').strip()
            if not sent_token or not hmac.compare_digest(sent_token, SESSION_CSRF_TOKEN):
                return self._reject_security(method, 'Forbidden: missing or invalid session CSRF token', head_only=head_only)
        return True

    def send_json(self, status_code, payload, head_only=False, close_conn=False):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        try:
            self.send_response(status_code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            if close_conn:
                self.send_header('Connection', 'close')
            self._add_security_headers()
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
            self._add_security_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(body)
        except OSError as exc:
            if not _is_disconnect_error(exc):
                raise

    def send_file_response(self, file_path, content_type=None, no_store=False, download_name=None, head_only=False, cache_control=None):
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
            self._add_security_headers()
            if no_store:
                self._add_no_store_headers()
            elif cache_control:
                self.send_header('Cache-Control', cache_control)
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
        if not self._enforce_request_security('HEAD' if head_only else 'GET', req_path, head_only=head_only):
            return

        if req_path == '/api/fonts':
            return self._handle_list_custom_fonts(head_only=head_only)

        m = RE_CUSTOM_FONT_FILE.match(req_path)
        if m:
            return self._handle_get_custom_font_file(urllib.parse.unquote(m.group(1)), head_only=head_only)

        if req_path == '/api/luts':
            return self._handle_list_custom_luts(head_only=head_only)

        m = RE_CUSTOM_LUT_FILE.match(req_path)
        if m:
            return self._handle_get_custom_lut_file(urllib.parse.unquote(m.group(1)), head_only=head_only)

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
                'realesrganFound': bool(realesrgan_path and realesrgan_model_dir),
                'realesrganModelName': realesrgan_model_name,
                'upscalers': build_upscalers_snapshot(),
                'hwSupport': get_hw_support_snapshot(),
                'hostHardware': detect_host_hardware(),
                'localToolsDir': get_local_tools_paths()['root'],
                'toolRegistrySummary': {
                    k: {'verified': bool(v.get('verified')), 'path': v.get('path'), 'arch': v.get('arch'), 'rosettaWarning': bool(v.get('rosettaWarning'))}
                    for k, v in build_tool_registry_snapshot(run_live_verify=False)['tools'].items()
                },
                'downloadsDir': DOWNLOADS_DIR if os.path.exists(DOWNLOADS_DIR) else get_home_dir(),
                'projectsRoot': PROJECTS_ROOT,
                'csrfToken': SESSION_CSRF_TOKEN,
                'installHint': 'brew install ffmpeg',
            }, head_only=head_only)

        if req_path == '/api/tools/registry':
            return self.send_json(200, build_tool_registry_snapshot(run_live_verify=False), head_only=head_only)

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
            raw_full = str((query.get('full') or [''])[0] or '').strip().lower()
            full_export = raw_full in ('1', 'true', 'yes')
            return self._handle_export_project_zip(proj_id, head_only=head_only, full_export=full_export)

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

        m = RE_PROJECT_REVERSE_LIST.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            with reverse_jobs_lock:
                jobs = [
                    {k: v for k, v in copy.deepcopy(j).items() if k not in ('inputPath', 'cachePath', 'cacheFile')}
                    for j in reverse_jobs.values()
                    if j.get('projectId') == proj_id
                ]
            return self.send_json(200, {'jobs': jobs}, head_only=head_only)

        m = RE_PROJECT_REVERSE_JOB.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            job_id = urllib.parse.unquote(m.group(2))
            with reverse_jobs_lock:
                raw_j = copy.deepcopy(reverse_jobs.get(job_id))
            if not raw_j or raw_j.get('projectId') != proj_id:
                return self.send_json(404, {'error': 'Reverse job not found'}, head_only=head_only)
            job = {k: v for k, v in raw_j.items() if k not in ('inputPath', 'cachePath', 'cacheFile')}
            return self.send_json(200, {'job': job}, head_only=head_only)

        m = RE_PROJECT_SCALE2K_LIST.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            with scale2k_jobs_lock:
                jobs = [
                    copy.deepcopy({k: v for k, v in j.items() if k != 'inputPath'})
                    for j in scale2k_jobs.values()
                    if j.get('projectId') == proj_id
                ]
            return self.send_json(200, {'jobs': jobs}, head_only=head_only)

        m = RE_PROJECT_SCALE2K_JOB.match(req_path)
        if m:
            proj_id = urllib.parse.unquote(m.group(1))
            job_id = urllib.parse.unquote(m.group(2))
            with scale2k_jobs_lock:
                raw_j = copy.deepcopy(scale2k_jobs.get(job_id))
            if not raw_j or raw_j.get('projectId') != proj_id:
                return self.send_json(404, {'error': '2K scaling job not found'}, head_only=head_only)
            job = {k: v for k, v in raw_j.items() if k != 'inputPath'}
            return self.send_json(200, {'job': job}, head_only=head_only)

        m = RE_PROJECT_MASTER_AUDIO.match(req_path)
        if m:
            return self._handle_master_stream_audio(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
                urllib.parse.unquote(m.group(3)),
                head_only=head_only,
            )

        m = RE_PROJECT_MASTER_DOWNLOAD.match(req_path)
        if m:
            return self._handle_master_download(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
                query=query,
                head_only=head_only,
            )

        m = RE_PROJECT_MASTER_JOB.match(req_path)
        if m:
            return self._handle_master_get_job(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
                head_only=head_only,
            )

        m = RE_PROJECT_DELETE_PREVIEW.match(req_path)
        if m:
            return self._handle_project_delete_preview(urllib.parse.unquote(m.group(1)), head_only=head_only)

        m = RE_PROJECT_CLEAN_PREVIEW.match(req_path)
        if m:
            return self._handle_project_clean_preview(urllib.parse.unquote(m.group(1)), head_only=head_only)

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

    def _handle_list_custom_fonts(self, head_only=False):
        try:
            return self.send_json(200, {'fonts': _list_custom_fonts()}, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_get_custom_font_file(self, filename, head_only=False):
        safe_name = os.path.basename(str(filename or '').strip())
        if not safe_name or safe_name != filename or safe_name.startswith('.'):
            return self.send_text(400, 'Invalid font filename', head_only=head_only)
        _, ext = os.path.splitext(safe_name)
        ext_l = ext.lower()
        if ext_l not in ALLOWED_CUSTOM_FONT_EXTS:
            return self.send_text(404, 'Font not found', head_only=head_only)
        fonts_real = os.path.realpath(CUSTOM_FONTS_DIR)
        full = os.path.realpath(os.path.join(fonts_real, safe_name))
        if not full.startswith(fonts_real + os.sep) or not os.path.isfile(full):
            return self.send_text(404, 'Font not found', head_only=head_only)
        return self.send_file_response(
            full,
            content_type=_custom_font_mime(ext_l),
            no_store=False,
            cache_control='public, max-age=31536000, immutable',
            head_only=head_only,
        )

    def _handle_upload_custom_font(self):
        try:
            payload = self.read_json_body()
            raw_name = str(payload.get('filename') or '').strip()
            raw_b64 = str(payload.get('dataBase64') or '').strip()
            if not raw_name or not raw_b64:
                return self.send_json(400, {'error': 'filename and dataBase64 are required'})
            if ',' in raw_b64 and raw_b64.startswith('data:'):
                raw_b64 = raw_b64.split(',', 1)[1]
            stem, ext = os.path.splitext(os.path.basename(raw_name))
            ext_l = ext.lower()
            if ext_l not in ALLOWED_CUSTOM_FONT_EXTS:
                return self.send_json(400, {'error': 'Unsupported font extension. Use .ttf, .otf, .woff2, or .woff'})
            safe_stem = re.sub(r'[^a-zA-Z0-9_-]+', '_', stem).strip('_')[:60] or 'custom_font'
            safe_name = safe_stem + ext_l
            try:
                blob = base64.b64decode(raw_b64, validate=False)
            except Exception:
                return self.send_json(400, {'error': 'Invalid base64 font payload'})
            if not _validate_custom_font_bytes(ext_l, blob):
                return self.send_json(400, {'error': 'Invalid font file data or exceeds 12 MB limit'})
            os.makedirs(CUSTOM_FONTS_DIR, exist_ok=True)
            dest = os.path.join(CUSTOM_FONTS_DIR, safe_name)
            tmp = dest + '.tmp'
            with open(tmp, 'wb') as f:
                f.write(blob)
            os.replace(tmp, dest)
            label = re.sub(r'[_-]+', ' ', safe_stem).strip() or safe_stem
            return self.send_json(200, {
                'font': {
                    'id': 'custom_' + safe_stem.lower(),
                    'label': label,
                    'family': 'gCut Custom ' + label,
                    'filename': safe_name,
                    'format': ext_l.lstrip('.'),
                    'url': '/api/fonts/file/' + urllib.parse.quote(safe_name),
                    'sizeBytes': len(blob),
                }
            })
        except ValueError as exc:
            return self.send_json(413, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_custom_font(self, filename):
        safe_name = os.path.basename(str(filename or '').strip())
        if not safe_name or safe_name != filename or safe_name.startswith('.'):
            return self.send_json(400, {'error': 'Invalid font filename'})
        _, ext = os.path.splitext(safe_name)
        if ext.lower() not in ALLOWED_CUSTOM_FONT_EXTS:
            return self.send_json(404, {'error': 'Font not found'})
        fonts_real = os.path.realpath(CUSTOM_FONTS_DIR)
        full = os.path.realpath(os.path.join(fonts_real, safe_name))
        if not full.startswith(fonts_real + os.sep) or not os.path.isfile(full):
            return self.send_json(404, {'error': 'Font not found'})
        try:
            os.remove(full)
            return self.send_json(200, {'deleted': safe_name})
        except OSError as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_list_custom_luts(self, head_only=False):
        try:
            return self.send_json(200, {'luts': _list_custom_luts()}, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_get_custom_lut_file(self, filename, head_only=False):
        safe_name = normalize_lut_file(filename)
        if not safe_name or safe_name != filename:
            return self.send_text(400, 'Invalid LUT filename', head_only=head_only)
        full = _resolve_custom_lut_path(safe_name)
        if not full:
            return self.send_text(404, 'LUT not found', head_only=head_only)
        return self.send_file_response(
            full,
            content_type='text/plain; charset=utf-8',
            no_store=False,
            cache_control='public, max-age=31536000, immutable',
            head_only=head_only,
        )

    def _handle_upload_custom_lut(self):
        try:
            payload = self.read_json_body()
            raw_name = str(payload.get('filename') or '').strip()
            raw_text = payload.get('contentText')
            raw_b64 = str(payload.get('dataBase64') or '').strip()
            if not raw_name or (raw_text is None and not raw_b64):
                return self.send_json(400, {'error': 'filename and contentText (or dataBase64) are required'})
            base = os.path.basename(raw_name)
            stem, ext = os.path.splitext(base)
            if ext.lower() != '.cube':
                return self.send_json(400, {'error': 'Unsupported LUT extension. Please upload a .cube file'})
            safe_stem = re.sub(r'[^a-zA-Z0-9_-]+', '_', stem).strip('_')[:64] or 'custom_lut'
            safe_name = safe_stem + '.cube'
            if isinstance(raw_text, str) and len(raw_text) > 0:
                blob = raw_text.encode('utf-8')
            else:
                if ',' in raw_b64 and raw_b64.startswith('data:'):
                    raw_b64 = raw_b64.split(',', 1)[1]
                try:
                    blob = base64.b64decode(raw_b64, validate=False)
                except Exception:
                    return self.send_json(400, {'error': 'Invalid base64 LUT payload'})
            meta = _validate_cube_lut_bytes(blob)
            if not meta:
                return self.send_json(400, {'error': 'Invalid .cube LUT file or exceeds 16 MB limit'})
            os.makedirs(CUSTOM_LUTS_DIR, exist_ok=True)
            dest = os.path.join(CUSTOM_LUTS_DIR, safe_name)
            tmp = dest + '.tmp'
            with open(tmp, 'wb') as f:
                f.write(blob)
            os.replace(tmp, dest)
            label = re.sub(r'[_-]+', ' ', safe_stem).strip() or safe_stem
            return self.send_json(200, {
                'lut': {
                    'filename': safe_name,
                    'label': label,
                    'url': '/api/luts/file/' + urllib.parse.quote(safe_name),
                    'sizeBytes': len(blob),
                    'size': meta['size'],
                    'is1d': meta['is1d'],
                }
            })
        except ValueError as exc:
            return self.send_json(413, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_custom_lut(self, filename):
        safe_name = normalize_lut_file(filename)
        if not safe_name or safe_name != filename:
            return self.send_json(400, {'error': 'Invalid LUT filename'})
        full = _resolve_custom_lut_path(safe_name)
        if not full:
            return self.send_json(404, {'error': 'LUT not found'})
        try:
            os.remove(full)
            return self.send_json(200, {'deleted': safe_name})
        except OSError as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_check_text_assets(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
            self._drain_request_body()
            return self.send_json(404, {'error': 'Project not found'})
        ensure_project_dirs(paths_obj)
        try:
            payload = self.read_json_body()
            hashes = payload.get('hashes') if isinstance(payload.get('hashes'), list) else []
            existing = {}
            tdir = paths_obj['textAssetsDir']
            for h in hashes:
                if not isinstance(h, str) or not RE_SAFE_TEXT_ASSET_HASH.match(h):
                    continue
                mov_p = os.path.join(tdir, h + '.mov')
                png_p = os.path.join(tdir, h + '.png')
                if os.path.isfile(mov_p) and os.path.getsize(mov_p) > 0:
                    existing[h] = 'mov'
                elif os.path.isfile(png_p) and os.path.getsize(png_p) > 0:
                    existing[h] = 'png'
            return self.send_json(200, {'existing': existing})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_upload_text_asset(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
            self._drain_request_body()
            return self.send_json(404, {'error': 'Project not found'})
        ensure_project_dirs(paths_obj)
        try:
            payload = self.read_json_body()
            asset_hash = str(payload.get('assetHash') or '').strip()
            mode = str(payload.get('mode') or 'static').strip().lower()
            fps = 48 if int(to_number(payload.get('fps'), 24)) == 48 else 24
            if not RE_SAFE_TEXT_ASSET_HASH.match(asset_hash):
                return self.send_json(400, {'error': 'Invalid assetHash'})
            tdir = paths_obj['textAssetsDir']

            def _decode_png(b64_val):
                s = str(b64_val or '').strip()
                if ',' in s and s.startswith('data:'):
                    s = s.split(',', 1)[1]
                blob = base64.b64decode(s, validate=False)
                if len(blob) < 24 or blob[:8] != b'\x89PNG\r\n\x1a\n':
                    raise ValueError('Invalid PNG image payload')
                return blob

            if mode in ('static', 'credits_scroll'):
                blob = _decode_png(payload.get('pngBase64'))
                dest = os.path.join(tdir, asset_hash + '.png')
                tmp = dest + '.tmp'
                with open(tmp, 'wb') as f:
                    f.write(blob)
                os.replace(tmp, dest)
                return self.send_json(200, {'assetHash': asset_hash, 'kind': 'png', 'sizeBytes': len(blob)})

            if mode == 'kinetic':
                if not ffmpeg_path:
                    return self.send_json(503, {'error': 'FFmpeg is required to bake kinetic text assets'})
                intro_list = payload.get('introFrames') if isinstance(payload.get('introFrames'), list) else []
                outro_list = payload.get('outroFrames') if isinstance(payload.get('outroFrames'), list) else []
                mid_b64 = payload.get('midPngBase64')
                total_frames = max(1, js_round(to_number(payload.get('totalFrames'), len(intro_list) + len(outro_list))))
                mid_count = max(0, total_frames - len(intro_list) - len(outro_list))
                if not intro_list and not outro_list and not mid_b64:
                    return self.send_json(400, {'error': 'Kinetic text asset has no frames'})

                tmp_dir = tempfile.mkdtemp(prefix='gcut_ktxt_', dir=tdir)
                dest_mov = os.path.join(tdir, asset_hash + '.mov')
                tmp_mov = dest_mov + '.tmp.mov'
                try:
                    concat_lines = []
                    frame_dur = 1.0 / float(fps)
                    for i, b64_val in enumerate(intro_list):
                        fp = os.path.join(tmp_dir, 'in_{:05d}.png'.format(i))
                        with open(fp, 'wb') as f:
                            f.write(_decode_png(b64_val))
                        safe_fp = fp.replace('\\', '/').replace("'", "'\\''")
                        concat_lines.append("file '{}'\nduration {:.8f}\n".format(safe_fp, frame_dur))
                    if mid_b64 and mid_count > 0:
                        mp = os.path.join(tmp_dir, 'mid.png')
                        with open(mp, 'wb') as f:
                            f.write(_decode_png(mid_b64))
                        safe_mp = mp.replace('\\', '/').replace("'", "'\\''")
                        concat_lines.append("file '{}'\nduration {:.8f}\n".format(safe_mp, mid_count * frame_dur))
                    last_path = None
                    for i, b64_val in enumerate(outro_list):
                        fp = os.path.join(tmp_dir, 'out_{:05d}.png'.format(i))
                        with open(fp, 'wb') as f:
                            f.write(_decode_png(b64_val))
                        safe_fp = fp.replace('\\', '/').replace("'", "'\\''")
                        concat_lines.append("file '{}'\nduration {:.8f}\n".format(safe_fp, frame_dur))
                        last_path = safe_fp
                    if not last_path:
                        if mid_b64 and mid_count > 0:
                            last_path = os.path.join(tmp_dir, 'mid.png').replace('\\', '/').replace("'", "'\\''")
                        elif intro_list:
                            last_path = os.path.join(tmp_dir, 'in_{:05d}.png'.format(len(intro_list) - 1)).replace('\\', '/').replace("'", "'\\''")
                    if last_path:
                        concat_lines.append("file '{}'\n".format(last_path))
                    list_file = os.path.join(tmp_dir, 'list.txt')
                    with open(list_file, 'w', encoding='utf-8', newline='\n') as f:
                        f.writelines(concat_lines)

                    cmd = [
                        ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-y',
                        '-f', 'concat', '-safe', '0', '-i', list_file,
                        '-vf', 'fps={},format=rgba'.format(fps),
                        '-frames:v', str(total_frames),
                        '-c:v', 'png', '-pix_fmt', 'rgba', '-r', str(fps),
                        tmp_mov,
                    ]
                    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
                    if proc.returncode != 0 or not os.path.isfile(tmp_mov):
                        raise RuntimeError((proc.stderr or 'FFmpeg kinetic text bake failed').strip()[-400:])
                    os.replace(tmp_mov, dest_mov)
                    return self.send_json(200, {'assetHash': asset_hash, 'kind': 'mov', 'sizeBytes': os.path.getsize(dest_mov)})
                finally:
                    shutil.rmtree(tmp_dir, ignore_errors=True)
                    if os.path.exists(tmp_mov):
                        try:
                            os.remove(tmp_mov)
                        except OSError:
                            pass

            return self.send_json(400, {'error': 'Unsupported text asset mode'})
        except ValueError as exc:
            return self.send_json(400, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def do_POST(self):
        req_path, _ = self._parse_url()
        if not self._enforce_request_security('POST', req_path):
            return

        if req_path == '/api/fonts/upload':
            return self._handle_upload_custom_font()

        if req_path == '/api/luts/upload':
            return self._handle_upload_custom_lut()

        if req_path == '/api/system/update':
            return self._handle_system_update()

        if req_path == '/api/tools/registry/upload':
            return self._handle_tool_registry_upload()

        if req_path == '/api/tools/registry/register-path':
            return self._handle_tool_registry_register_path()

        if req_path == '/api/tools/registry/verify':
            return self._handle_tool_registry_verify()

        if req_path == '/api/tools/png1080/upload':
            return self._handle_png1080_upload()

        if req_path == '/api/tools/png1080/paths':
            return self._handle_png1080_paths()

        if req_path == '/api/tags':
            return self._handle_create_tag()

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

        m = RE_PROJECT_SOURCES_SCREENSHOT.match(req_path)
        if m:
            return self._handle_sources_screenshot(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_SOURCES_LINK.match(req_path)
        if m:
            return self._handle_sources_link(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_VERIFY_SOURCES.match(req_path)
        if m:
            return self._handle_verify_sources(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_CLEAN.match(req_path)
        if m:
            return self._handle_clean_project(urllib.parse.unquote(m.group(1)))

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

        m = RE_PROJECT_AUDIO_MERGE_LOCKED.match(req_path)
        if m:
            return self._handle_merge_locked_audio(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_DETECT_BEATS.match(req_path)
        if m:
            return self._handle_detect_beats(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_INTERPOLATE.match(req_path)
        if m:
            return self._handle_interpolate_source(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_REVERSE.match(req_path)
        if m:
            return self._handle_reverse_source(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_SCALE2K_CANCEL_QUEUED.match(req_path)
        if m:
            return self._handle_cancel_scale2k_queued(
                urllib.parse.unquote(m.group(1)),
            )

        m = RE_PROJECT_SCALE2K_CANCEL_ALL.match(req_path)
        if m:
            return self._handle_cancel_scale2k_all(
                urllib.parse.unquote(m.group(1)),
            )

        m = RE_PROJECT_SCALE2K_CANCEL.match(req_path)
        if m:
            return self._handle_cancel_scale2k(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_SELECT_VERSION.match(req_path)
        if m:
            return self._handle_select_source_version(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_SCALE2K.match(req_path)
        if m:
            return self._handle_scale2k_source(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_INTERPOLATE_IN_USE.match(req_path)
        if m:
            return self._handle_interpolate_in_use(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_AI_MORPH_PROMOTE.match(req_path)
        if m:
            return self._handle_promote_ai_morph(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_AI_MORPH.match(req_path)
        if m:
            return self._handle_generate_ai_morph(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_TEXT_ASSETS_CHECK.match(req_path)
        if m:
            return self._handle_check_text_assets(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_TEXT_ASSETS.match(req_path)
        if m:
            return self._handle_upload_text_asset(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_EXPORT_CANCEL.match(req_path)
        if m:
            return self._handle_cancel_export(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        m = RE_PROJECT_EXPORT.match(req_path)
        if m:
            return self._handle_start_export(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_MASTER_UPLOAD.match(req_path)
        if m:
            return self._handle_master_upload(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_MASTER_START.match(req_path)
        if m:
            return self._handle_master_start(urllib.parse.unquote(m.group(1)))

        m = RE_PROJECT_MASTER_APPLY.match(req_path)
        if m:
            return self._handle_master_apply(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )

        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_PUT(self):
        req_path, _ = self._parse_url()
        if not self._enforce_request_security('PUT', req_path):
            return
        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            return self._handle_put_project(urllib.parse.unquote(m.group(1)))
        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_PATCH(self):
        req_path, _ = self._parse_url()
        if not self._enforce_request_security('PATCH', req_path):
            return
        m = RE_PROJECT_ROOT.match(req_path)
        if m:
            return self._handle_patch_project(urllib.parse.unquote(m.group(1)))
        self._drain_request_body()
        return self.send_json(404, {'error': 'Not found'})

    def do_DELETE(self):
        req_path, query = self._parse_url()
        if not self._enforce_request_security('DELETE', req_path):
            return
        m = RE_CUSTOM_FONT_ITEM.match(req_path)
        if m:
            return self._handle_delete_custom_font(urllib.parse.unquote(m.group(1)))
        m = RE_CUSTOM_LUT_ITEM.match(req_path)
        if m:
            return self._handle_delete_custom_lut(urllib.parse.unquote(m.group(1)))
        m = RE_TOOL_REGISTRY_ITEM.match(req_path)
        if m:
            return self._handle_tool_registry_delete(urllib.parse.unquote(m.group(1)), query)
        m = RE_PROJECT_MEDIA_DELETE.match(req_path)
        if m:
            return self._handle_delete_media(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
                query,
            )
        m = RE_PROJECT_EXPORT_CHUNKS_ALL.match(req_path)
        if m:
            return self._handle_clean_export_chunks(urllib.parse.unquote(m.group(1)))
        m = RE_PROJECT_EXPORT_CHUNK_ITEM.match(req_path)
        if m:
            return self._handle_delete_export_chunk(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )
        m = RE_PROJECT_EXPORT_FILE.match(req_path)
        if m:
            return self._handle_delete_export_file(
                urllib.parse.unquote(m.group(1)),
                urllib.parse.unquote(m.group(2)),
            )
        m = RE_PROJECT_TAG_ITEM.match(req_path)
        if m:
            return self._handle_delete_tag(urllib.parse.unquote(m.group(1)))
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
        if os.path.abspath(candidate) == os.path.abspath(os.path.join(pub_real, 'index.html')):
            try:
                with open(candidate, 'r', encoding='utf-8') as f:
                    html = f.read()
                meta_tag = '  <meta name="gcut-csrf-token" content="{}" />\n</head>'.format(SESSION_CSRF_TOKEN)
                if '</head>' in html:
                    html = html.replace('</head>', meta_tag, 1)
                body = html.encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self._add_security_headers()
                self._add_no_store_headers()
                self.end_headers()
                if not head_only:
                    self.wfile.write(body)
                return
            except OSError as exc:
                if not _is_disconnect_error(exc):
                    return self.send_text(500, str(exc), head_only=head_only)
                return
        is_font = candidate.lower().endswith(('.woff2', '.woff'))
        return self.send_file_response(
            candidate,
            no_store=not is_font,
            cache_control='public, max-age=31536000, immutable' if is_font else None,
            head_only=head_only,
        )

    def _handle_fs_browse(self, query, head_only=False):
        try:
            home = get_home_dir()
            raw_dir = (query.get('dir') or [''])[0].strip()
            if not raw_dir:
                requested = DOWNLOADS_DIR if os.path.exists(DOWNLOADS_DIR) else home
            else:
                requested = raw_dir
            raw_filter = (query.get('filter') or [''])[0]
            browse_filter = 'png' if raw_filter == 'png' else ('tools' if raw_filter == 'tools' else 'media')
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
                        is_bundle = browse_filter == 'tools' and os.path.isdir(full_path) and ext_lower in ('.app', '.vst3', '.component')
                        if browse_filter == 'png':
                            matches = (ext_lower == '.png')
                        elif browse_filter == 'tools':
                            matches = (
                                ext_lower in TOOL_ARCHIVE_EXTS
                                or ext_lower in ('.py', '.sh', '.exe', '')
                                or os.access(full_path, os.X_OK)
                            )
                        else:
                            matches = has_allowed_extension(entry.name)
                        if is_bundle:
                            files.append({
                                'name': entry.name,
                                'path': full_path,
                                'isDirectory': False,
                                'isBundle': True,
                                'ext': ext_lower,
                                'size': st.st_size,
                                'changeMs': change_ms,
                                'mtime': iso_from_ts(st.st_mtime),
                            })
                        elif os.path.isdir(full_path):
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
            shortcut_candidates = [
                {'label': 'Downloads', 'path': os.path.join(home, 'Downloads')},
                {'label': 'Desktop', 'path': os.path.join(home, 'Desktop')},
                {'label': 'Documents', 'path': os.path.join(home, 'Documents')},
                {'label': 'Movies', 'path': os.path.join(home, 'Movies')},
                {'label': 'Home', 'path': home},
            ]
            if browse_filter == 'tools':
                shortcut_candidates.extend([
                    {'label': 'Applications', 'path': '/Applications'},
                    {'label': 'Audio Plug-Ins', 'path': os.path.join(home, 'Library', 'Audio', 'Plug-Ins')},
                    {'label': 'Local Tools', 'path': get_local_tools_paths()['root']},
                ])
            shortcuts = [
                s for s in shortcut_candidates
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

    def _handle_tool_registry_upload(self):
        uploaded_files = []

        def cleanup_tmp():
            for f in uploaded_files:
                try:
                    if f.get('path') and os.path.exists(f['path']):
                        os.unlink(f['path'])
                except Exception:
                    pass

        try:
            _, query = self._parse_url()
            tool_id = (query.get('tool') or [''])[0].strip()
            content_type = self.headers.get('Content-Type', '')
            content_length = int(self.headers.get('Content-Length', '0') or '0')
            os.makedirs(TOOL_TMP_UPLOAD_DIR, exist_ok=True)

            def file_factory(original_name):
                leaf = os.path.basename(original_name or 'tool')
                safe = sanitize_filename_component(leaf).strip() or 'tool'
                dest = os.path.join(TOOL_TMP_UPLOAD_DIR, 'gcut_tool_{}_{}'.format(secrets.token_hex(4), safe))
                return dest, open(dest, 'wb')

            uploaded_files = parse_multipart_stream(
                self.rfile, content_type, content_length, file_factory, expected_field=('file', 'files')
            )
            if tool_id not in TOOL_SLOTS:
                return self.send_json(400, {'error': 'Invalid tool slot: {}'.format(tool_id)})
            if not uploaded_files:
                return self.send_json(400, {'error': 'No tool file or archive uploaded'})

            f0 = uploaded_files[0]
            result = process_tool_registration_source(tool_id, f0['path'], orig_filename=f0.get('originalname') or '')
            status = 200 if result.get('ok') else int(result.get('status') or 400)
            return self.send_json(status, result)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})
        finally:
            cleanup_tmp()

    def _handle_tool_registry_register_path(self):
        try:
            body = self.read_json_body()
            tool_id = str(body.get('tool') or '').strip()
            raw_path = str(body.get('path') or '').strip()
            if tool_id not in TOOL_SLOTS:
                return self.send_json(400, {'error': 'Invalid tool slot: {}'.format(tool_id)})
            if not raw_path:
                return self.send_json(400, {'error': 'File or bundle path is required'})
            resolved = os.path.abspath(os.path.expanduser(raw_path))
            if not os.path.exists(resolved):
                return self.send_json(404, {'error': 'Path does not exist: {}'.format(resolved)})
            result = process_tool_registration_source(tool_id, resolved, orig_filename=os.path.basename(resolved))
            status = 200 if result.get('ok') else int(result.get('status') or 400)
            return self.send_json(status, result)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_tool_registry_verify(self):
        try:
            body = self.read_json_body()
            tool_id = str((body or {}).get('tool') or '').strip()
            host_hw = detect_host_hardware()
            paths = get_local_tools_paths()
            targets = [tool_id] if tool_id in TOOL_SLOTS else list(TOOL_SLOTS)

            reg = load_tool_registry()
            reg_tools = reg.setdefault('tools', {})
            for slot in targets:
                cur = reg_tools.get(slot)
                cand_path = str(cur.get('path')) if isinstance(cur, dict) and cur.get('path') else None
                if not cand_path or not os.path.exists(cand_path):
                    # Also discover manually placed files in ./local_tools/ via terminal command
                    if slot in ('ffmpeg', 'ffprobe'):
                        cand_path = find_binary(slot)
                    elif slot in ('demucs', 'matchering'):
                        for entry_dir in (paths['binDir'], paths['appsDir']):
                            if os.path.isdir(entry_dir):
                                files, bundles = _scan_tree_for_tools(entry_dir)
                                picked = _pick_tool_artifact(slot, files, bundles)
                                if picked:
                                    cand_path = picked
                                    break
                        if not cand_path:
                            det = _detect_default_tool_entry(slot, host_hw)
                            cand_path = det.get('path') if det else None
                    elif slot in ('vst3_dir', 'au_dir'):
                        sub = os.path.join(paths['pluginsDir'], 'vst3' if slot == 'vst3_dir' else 'au')
                        if os.path.isdir(sub):
                            cand_path = sub
                        else:
                            det = _detect_default_tool_entry(slot, host_hw)
                            cand_path = det.get('path') if det else None

                if cand_path and os.path.exists(cand_path):
                    try:
                        ver = verify_tool_target(slot, cand_path, host_hw)
                        reg_tools[slot] = {
                            'tool': slot,
                            'path': cand_path,
                            'source': 'local_tools' if os.path.abspath(cand_path).startswith(paths['root'] + os.sep) else 'system',
                            'arch': ver.get('arch', 'unknown'),
                            'rosettaWarning': bool(ver.get('rosettaWarning')),
                            'warning': ver.get('warning'),
                            'version': ver.get('version'),
                            'isAppBundle': bool(ver.get('isAppBundle')),
                            'bundleCount': ver.get('bundleCount'),
                            'verified': bool(ver.get('verified')),
                            'error': ver.get('error'),
                            'registeredAt': (cur.get('registeredAt') if isinstance(cur, dict) else None) or iso_now(),
                        }
                    except _NeedsManualFallbackError as exc:
                        reg_tools[slot] = {
                            'tool': slot,
                            'path': cand_path,
                            'verified': False,
                            'needsManualFallback': True,
                            'error': str(exc),
                        }
                elif isinstance(cur, dict):
                    reg_tools.pop(slot, None)

            save_tool_registry_atomic(reg)
            refresh_tool_binaries(reprobe_hw=True)
            return self.send_json(200, {
                'ok': True,
                'registry': build_tool_registry_snapshot(run_live_verify=False),
            })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_tool_registry_delete(self, tool_id, query=None):
        if tool_id not in TOOL_SLOTS:
            return self.send_json(400, {'error': 'Invalid tool slot: {}'.format(tool_id)})
        try:
            delete_file = bool(query and (query.get('deleteFile') or ['0'])[0] == '1')
            paths = get_local_tools_paths()
            reg = load_tool_registry()
            reg_tools = reg.setdefault('tools', {})
            removed = reg_tools.pop(tool_id, None)
            save_tool_registry_atomic(reg)

            if delete_file and isinstance(removed, dict) and removed.get('path'):
                p = os.path.abspath(str(removed['path']))
                root_prefix = os.path.abspath(paths['root']) + os.sep
                if p.startswith(root_prefix) and os.path.exists(p):
                    if os.path.isdir(p):
                        shutil.rmtree(p, ignore_errors=True)
                    else:
                        os.unlink(p)

            refresh_tool_binaries(reprobe_hw=True)
            return self.send_json(200, {
                'ok': True,
                'removed': tool_id,
                'registry': build_tool_registry_snapshot(run_live_verify=False),
            })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_system_update(self):
        backup_dir = tempfile.mkdtemp(prefix='gcut_assets_bak_')
        try:
            os.chmod(backup_dir, 0o700)
        except Exception:
            pass
        essential_assets = ['LOGO_W.png', 'LOGO_B.png', 'magnet.png']
        update_log_path = os.path.join(MONTAGE_ROOT, 'update.log')
        try:
            os.makedirs(MONTAGE_ROOT, exist_ok=True)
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
                    'if ! git diff --quiet || ! git diff --cached --quiet; then\n'
                    '  git stash push -m "gcut-auto-backup-$(date +%s)" >/dev/null 2>&1 || true\n'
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
                    'TMP_CLONE="$(mktemp -d)"\n'
                    'trap \'rm -rf "$TMP_CLONE"\' EXIT\n'
                    'chmod 700 "$TMP_CLONE"\n'
                    'git clone --branch main "$2" "$TMP_CLONE"\n'
                    'cp -a "$TMP_CLONE"/. "$1"/\n'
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
                'PIDS=$(lsof -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true)\n'
                'if [ -n "$PIDS" ]; then\n'
                '  echo "$PIDS" | xargs kill -TERM 2>/dev/null || true\n'
                'fi\n'
                'for _ in $(seq 1 25); do\n'
                '  if ! lsof -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; then\n'
                '    break\n'
                '  fi\n'
                '  sleep 0.15\n'
                'done\n'
                'STILL=$(lsof -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true)\n'
                'if [ -n "$STILL" ]; then\n'
                '  echo "$STILL" | xargs kill -9 2>/dev/null || true\n'
                '  sleep 0.15\n'
                'fi\n'
                'cd "$2"\n'
                'chmod +x ./start.command\n'
                'nohup env GCUT_NO_OPEN=1 PORT="$1" ./start.command >"$3" 2>&1 &\n'
            )

            def launch_restart():
                time.sleep(0.1)
                subprocess.Popen(
                    ['/bin/bash', '-c', restart_script, 'gcut-restart', str(active_port), APP_DIR, update_log_path],
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )

            threading.Thread(target=launch_restart, daemon=True).start()
        except Exception as exc:
            return self.send_json(500, {'error': str(exc) or 'Failed to update from GitHub'})
        finally:
            shutil.rmtree(backup_dir, ignore_errors=True)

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
            seen_global_inodes = set()
            all_projects_bytes = 0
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
                        total_disk_bytes, global_added_bytes = self._measure_project_dir_bytes(
                            paths_obj['root'], seen_global_inodes
                        )
                        all_projects_bytes += global_added_bytes
                        try:
                            clean_analysis = self._analyze_project_clean_targets(paths_obj, project)
                            clean_inodes = set()
                            clean_bytes = 0
                            for fp in clean_analysis.get('filesToDelete') or []:
                                if os.path.islink(fp) or not os.path.isfile(fp):
                                    continue
                                try:
                                    st = os.lstat(fp)
                                    ikey = (st.st_dev, st.st_ino) if getattr(st, 'st_ino', 0) else None
                                    if ikey is not None and ikey in clean_inodes:
                                        continue
                                    if ikey is not None:
                                        clean_inodes.add(ikey)
                                    clean_bytes += int(st.st_size)
                                except OSError:
                                    pass
                            used_assets_bytes = max(0, total_disk_bytes - clean_bytes)
                        except Exception:
                            used_assets_bytes = total_disk_bytes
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
                            'tags': normalize_project_tags(project.get('tags')),
                            'usedAssetsBytes': used_assets_bytes,
                            'totalDiskBytes': total_disk_bytes,
                        })
                    except Exception:
                        # Skip malformed directory
                        pass

            disk_total_bytes = 0
            disk_free_bytes = 0
            try:
                du = shutil.disk_usage(PROJECTS_ROOT)
                disk_total_bytes = int(du.total)
                disk_free_bytes = int(du.free)
            except OSError:
                pass

            proj_list.sort(key=lambda p: project_sort_key_ms(p.get('updatedAt')), reverse=True)
            available_tags = get_all_available_tags(proj_list)
            return self.send_json(200, {
                'projects': proj_list,
                'availableTags': available_tags,
                'storageStats': {
                    'allProjectsBytes': all_projects_bytes,
                    'diskTotalBytes': disk_total_bytes,
                    'diskFreeBytes': disk_free_bytes,
                },
            }, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_create_tag(self):
        try:
            body = self.read_json_body()
            raw_name = body.get('name') if isinstance(body, dict) else ''
            tag = normalize_single_project_tag(raw_name)
            if not tag:
                return self.send_json(400, {'error': 'Please enter a valid tag name (cannot be "All" or "No tag").'})
            catalog = register_project_tags([tag])
            canonical = next((t for t in catalog if t.lower() == tag.lower()), tag)
            return self.send_json(201, {'tag': canonical, 'availableTags': catalog})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_tag(self, raw_name):
        try:
            target = normalize_single_project_tag(raw_name)
            if not target:
                return self.send_json(400, {'error': 'Invalid tag name'})
            target_key = target.lower()
            with tags_catalog_lock:
                existing = _read_project_tags_catalog_unlocked()
                remaining = [t for t in existing if t.lower() != target_key]
                _save_project_tags_catalog_unlocked(remaining)
            with project_write_lock:
                if os.path.isdir(PROJECTS_ROOT):
                    with os.scandir(PROJECTS_ROOT) as it:
                        for entry in it:
                            if not entry.is_dir(follow_symlinks=False) or entry.name.startswith('.'):
                                continue
                            paths_obj = get_project_paths(entry.name)
                            if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
                                continue
                            try:
                                proj = read_project_json(paths_obj)
                                if not isinstance(proj, dict):
                                    continue
                                cur_tags = normalize_project_tags(proj.get('tags'))
                                next_tags = [t for t in cur_tags if t.lower() != target_key]
                                if len(next_tags) != len(cur_tags):
                                    proj['tags'] = next_tags
                                    write_project_json_atomic(paths_obj, proj)
                            except Exception:
                                pass
            all_tags = []
            try:
                proj_list = []
                if os.path.isdir(PROJECTS_ROOT):
                    with os.scandir(PROJECTS_ROOT) as it:
                        for entry in it:
                            if not entry.is_dir(follow_symlinks=False) or entry.name.startswith('.'):
                                continue
                            po = get_project_paths(entry.name)
                            if not po:
                                continue
                            try:
                                pr = read_project_json(po)
                                if isinstance(pr, dict):
                                    proj_list.append(pr)
                            except Exception:
                                pass
                all_tags = get_all_available_tags(proj_list)
            except Exception:
                all_tags = remaining
            return self.send_json(200, {'deleted': True, 'tag': target, 'availableTags': all_tags})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_create_project(self):
        try:
            body = self.read_json_body()
            name = str(body.get('name') or '').strip() or 'Untitled Montage'
            target_fps = normalize_target_fps(body.get('targetFps'))
            interp_engine = normalize_interpolation_engine(body.get('interpolationEngine'))
            tags = normalize_project_tags(body.get('tags')) if isinstance(body, dict) else []
            project_id = generate_project_id()
            paths_obj = get_project_paths(project_id)
            ensure_project_dirs(paths_obj)
            project = make_default_project(
                project_id, name, target_fps=target_fps, interpolation_engine=interp_engine, tags=tags
            )
            write_project_json_atomic(paths_obj, project)
            if tags:
                register_project_tags(tags)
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
                existing_sources_by_id = {
                    s.get('id'): s
                    for s in (existing.get('sources') or [])
                    if isinstance(s, dict) and s.get('id')
                }
                existing_interp_by_id = {
                    sid: s.get('interpolated48')
                    for sid, s in existing_sources_by_id.items()
                    if isinstance(s.get('interpolated48'), dict)
                }
                existing_interp_engines_by_id = {
                    sid: s.get('interpolated48Engines')
                    for sid, s in existing_sources_by_id.items()
                    if isinstance(s.get('interpolated48Engines'), dict)
                }
                existing_rev_by_id = {
                    sid: s.get('reversedCache')
                    for sid, s in existing_sources_by_id.items()
                    if isinstance(s.get('reversedCache'), dict)
                }
                existing_scaled2k_by_id = {
                    sid: s.get('scaled2k')
                    for sid, s in existing_sources_by_id.items()
                    if isinstance(s.get('scaled2k'), dict)
                }
                if isinstance(payload.get('sources'), list):
                    merged_sources = []
                    for s in payload['sources']:
                        if not isinstance(s, dict):
                            continue
                        sid = s.get('id')
                        if not sid or sid not in existing_sources_by_id:
                            # Reject client-fabricated sources on PUT to prevent arbitrary path injection
                            continue
                        base_src = existing_sources_by_id[sid]
                        s_copy = dict(s)
                        # Always preserve server-authoritative filesystem path, dimensions & version registry
                        s_copy['path'] = base_src.get('path')
                        s_copy['storageType'] = base_src.get('storageType')
                        s_copy['origin'] = base_src.get('origin')
                        if base_src.get('width') is not None:
                            s_copy['width'] = base_src.get('width')
                        if base_src.get('height') is not None:
                            s_copy['height'] = base_src.get('height')
                        if base_src.get('size') is not None:
                            s_copy['size'] = base_src.get('size')
                        if base_src.get('activeVersionId'):
                            s_copy['activeVersionId'] = base_src.get('activeVersionId')
                        if isinstance(base_src.get('baseVersions'), list):
                            s_copy['baseVersions'] = copy.deepcopy(base_src['baseVersions'])
                        if sid in existing_interp_by_id:
                            s_copy['interpolated48'] = dict(existing_interp_by_id[sid])
                        else:
                            s_copy.pop('interpolated48', None)
                        if sid in existing_interp_engines_by_id:
                            s_copy['interpolated48Engines'] = copy.deepcopy(existing_interp_engines_by_id[sid])
                        else:
                            s_copy['interpolated48Engines'] = {}
                        if sid in existing_rev_by_id:
                            s_copy['reversedCache'] = copy.deepcopy(existing_rev_by_id[sid])
                        else:
                            s_copy['reversedCache'] = {}
                        if sid in existing_scaled2k_by_id:
                            s_copy['scaled2k'] = dict(existing_scaled2k_by_id[sid])
                        else:
                            s_copy.pop('scaled2k', None)
                        merged_sources.append(s_copy)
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
                merged['texts'] = (
                    payload['texts']
                    if isinstance(payload.get('texts'), list)
                    else (existing.get('texts') or [])
                )
                merged['trackMuted'] = normalize_track_muted(
                    payload['trackMuted']
                    if isinstance(payload.get('trackMuted'), dict)
                    else existing.get('trackMuted')
                )
                if isinstance(payload.get('tags'), list):
                    merged['tags'] = normalize_project_tags(payload.get('tags'))
                else:
                    merged['tags'] = normalize_project_tags(existing.get('tags'))
                merged['updatedAt'] = iso_now()

                updated = normalize_project_data(merged)
                verify_project_sources(updated, paths_obj)
                write_project_json_atomic(paths_obj, updated)
                if isinstance(payload.get('tags'), list) and updated.get('tags'):
                    register_project_tags(updated['tags'])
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
            has_tags = 'tags' in body
            if not has_name and not has_target and not has_merged and not has_fps and not has_engine and not has_tags:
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
            if has_tags and not isinstance(body.get('tags'), list):
                return self.send_json(400, {'error': 'tags must be an array of strings'})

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
                if has_tags:
                    project['tags'] = normalize_project_tags(body.get('tags'))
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
                avail_tags = register_project_tags(project['tags']) if has_tags else load_project_tags_catalog()
                return self.send_json(200, {'project': project, 'availableTags': avail_tags})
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

    def _build_project_delete_preview(self, paths_obj):
        root_real = os.path.realpath(paths_obj['root'])
        project = None
        try:
            project = read_project_json(paths_obj)
        except Exception:
            project = None
        proj_name = (project.get('name') if isinstance(project, dict) else None) or paths_obj['id']
        linked_count = 0
        if isinstance(project, dict):
            for s in (project.get('sources') or []):
                if not isinstance(s, dict):
                    continue
                sp = s.get('path') or ''
                is_inside = False
                if sp:
                    try:
                        is_inside = os.path.realpath(str(sp)).startswith(root_real + os.sep)
                    except OSError:
                        is_inside = False
                if not is_inside or s.get('origin') != 'copied':
                    if not is_inside and sp:
                        linked_count += 1

        buckets = {
            'sources': {'key': 'sources', 'label': 'Project Media (sources/)', 'items': []},
            'exports': {'key': 'exports', 'label': 'Exported Videos (exports/)', 'items': []},
            'ai_morph': {'key': 'ai_morph', 'label': 'AI Morph Bridges', 'items': []},
            'cache': {'key': 'cache', 'label': 'Cache & Generated Files', 'items': []},
            'metadata': {'key': 'metadata', 'label': 'Project Data', 'items': []},
        }
        re_bridge = re.compile(r'^bridge_([0-9a-fA-F]{8,64})(?:\.mp4|_preview\.jpg|\.json)$')
        total_files = 0
        total_bytes = 0
        for rel_posix, full_p in _iter_regular_rel_files(root_real):
            try:
                sz = int(os.path.getsize(full_p))
            except OSError:
                sz = 0
            fname = os.path.basename(rel_posix)
            total_files += 1
            total_bytes += sz
            if rel_posix.startswith('sources/'):
                cat = 'sources'
            elif rel_posix.startswith('exports/'):
                cat = 'exports'
            elif rel_posix.startswith('cache/') and '/' not in rel_posix[6:] and (re_bridge.match(fname) or fname.startswith('.tmp_bridge_')):
                cat = 'ai_morph'
            elif rel_posix.startswith('cache/'):
                cat = 'cache'
            else:
                cat = 'metadata'
            buckets[cat]['items'].append({
                'name': fname,
                'relPath': rel_posix,
                'sizeBytes': sz,
                'detail': rel_posix if '/' in rel_posix else '',
            })

        groups = []
        for k in ('sources', 'exports', 'ai_morph', 'cache', 'metadata'):
            items = buckets[k]['items']
            if not items:
                continue
            groups.append({
                'key': k,
                'label': buckets[k]['label'],
                'count': len(items),
                'bytes': sum(i['sizeBytes'] for i in items),
                'items': items,
            })
        return {
            'projectId': paths_obj['id'],
            'projectName': proj_name,
            'totalFiles': total_files,
            'totalBytes': total_bytes,
            'linkedSourcesCount': linked_count,
            'groups': groups,
        }

    @staticmethod
    def _is_clean_protected_file(name_or_path):
        ext = os.path.splitext(str(name_or_path or ''))[1].lower()
        return ext in ('.png', '.json')

    @staticmethod
    def _measure_project_dir_bytes(root_dir, seen_global_inodes=None):
        total_bytes = 0
        global_added = 0
        local_seen = set()
        if not root_dir or not os.path.isdir(root_dir):
            return 0, 0
        for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
            dirnames[:] = [d for d in dirnames if not os.path.islink(os.path.join(dirpath, d))]
            for fname in filenames:
                full_p = os.path.join(dirpath, fname)
                if os.path.islink(full_p) or not os.path.isfile(full_p):
                    continue
                try:
                    st = os.lstat(full_p)
                except OSError:
                    continue
                sz = int(st.st_size)
                ikey = (st.st_dev, st.st_ino) if getattr(st, 'st_ino', 0) else None
                if ikey is None or ikey not in local_seen:
                    total_bytes += sz
                    if ikey is not None:
                        local_seen.add(ikey)
                if seen_global_inodes is not None:
                    if ikey is None or ikey not in seen_global_inodes:
                        global_added += sz
                        if ikey is not None:
                            seen_global_inodes.add(ikey)
        return total_bytes, global_added

    def _analyze_project_clean_targets(self, paths_obj, project):
        root_real = os.path.realpath(paths_obj['root'])
        sources_dir = paths_obj['sourcesDir']
        cache_dir = paths_obj['cacheDir']
        chunks_dir = paths_obj['exportChunksDir']
        text_dir = paths_obj.get('textAssetsDir')
        exports_dir = paths_obj['exportsDir']

        used_ids = collect_used_source_ids(project)
        sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
        used_disk_paths = set()
        for s in sources_list:
            if not isinstance(s, dict):
                continue
            if s.get('id') in used_ids:
                if s.get('path'):
                    try:
                        used_disk_paths.add(os.path.realpath(str(s['path'])))
                    except OSError:
                        pass
                for bv in (s.get('baseVersions') or []):
                    if isinstance(bv, dict) and bv.get('path'):
                        try:
                            used_disk_paths.add(os.path.realpath(str(bv['path'])))
                        except OSError:
                            pass
                s2k = s.get('scaled2k') if isinstance(s.get('scaled2k'), dict) else None
                if s2k and s2k.get('origPath'):
                    try:
                        used_disk_paths.add(os.path.realpath(str(s2k['origPath'])))
                    except OSError:
                        pass

        files_to_delete_map = {}

        def _queue_file(full_p):
            if not full_p:
                return 0
            try:
                rp = os.path.realpath(str(full_p))
            except OSError:
                return 0
            if not rp.startswith(root_real + os.sep):
                return 0
            if os.path.islink(full_p) or not os.path.isfile(rp):
                return 0
            if self._is_clean_protected_file(rp):
                return 0
            try:
                sz = int(os.path.getsize(rp))
            except OSError:
                sz = 0
            files_to_delete_map[rp] = sz
            return sz

        unused_source_ids = set()
        source_id_by_source_rel = {}
        rel_paths_by_source_id = {}

        def _record_source_rel(sid, rel_p):
            if not sid or not rel_p:
                return
            rel_paths_by_source_id.setdefault(sid, set()).add(rel_p)

        buckets = {
            'unused_sources': {'key': 'unused_sources', 'label': 'Unused Sources', 'items': []},
            'ai_morph': {'key': 'ai_morph', 'label': 'Removed AI Morph Bridges', 'items': []},
            'exports': {'key': 'exports', 'label': 'Exported Earlier Videos', 'items': []},
            'cache': {'key': 'cache', 'label': 'Stale Cache & Temp Files', 'items': []},
        }

        # 1. Unused sources in project['sources']
        for s in sources_list:
            if not isinstance(s, dict):
                continue
            sid = s.get('id')
            if not sid or sid in used_ids:
                continue
            sname = str(s.get('name') or sid)
            sp = str(s.get('path') or '').strip()
            if self._is_clean_protected_file(sname) or self._is_clean_protected_file(sp):
                continue
            unused_source_ids.add(sid)
            rp = ''
            is_inside = False
            if sp:
                try:
                    rp = os.path.realpath(sp)
                    is_inside = rp.startswith(root_real + os.sep)
                except OSError:
                    is_inside = False
            if is_inside and rp and rp not in used_disk_paths and os.path.isfile(rp):
                sz = _queue_file(rp)
                rel_p = os.path.relpath(rp, root_real).replace('\\', '/')
                source_id_by_source_rel[rel_p] = sid
                _record_source_rel(sid, rel_p)
                buckets['unused_sources']['items'].append({
                    'itemId': 'src:' + sid,
                    'sourceId': sid,
                    'name': sname,
                    'relPath': rel_p,
                    'sizeBytes': sz,
                    'detail': 'Copied in project (will be deleted)',
                })
            elif not is_inside and sp:
                buckets['unused_sources']['items'].append({
                    'itemId': 'src:' + sid,
                    'sourceId': sid,
                    'name': sname,
                    'relPath': '',
                    'sizeBytes': 0,
                    'detail': 'Linked file (removed from Sources only; disk file kept)',
                })
            else:
                buckets['unused_sources']['items'].append({
                    'itemId': 'src:' + sid,
                    'sourceId': sid,
                    'name': sname,
                    'relPath': '',
                    'sizeBytes': 0,
                    'detail': 'Missing / shared file (removed from Sources list)',
                })

        # 1b. Orphaned files in sources/
        if os.path.isdir(sources_dir):
            for rel_posix, full_p in _iter_regular_rel_files(sources_dir):
                if self._is_clean_protected_file(rel_posix):
                    continue
                try:
                    rp = os.path.realpath(full_p)
                except OSError:
                    continue
                if rp in used_disk_paths or rp in files_to_delete_map:
                    continue
                sz = _queue_file(rp)
                rel_p = 'sources/' + rel_posix
                buckets['unused_sources']['items'].append({
                    'itemId': 'file:' + rel_p,
                    'sourceId': '',
                    'name': os.path.basename(rel_posix),
                    'relPath': rel_p,
                    'sizeBytes': sz,
                    'detail': 'Orphaned file in sources/',
                })

        # 2. Active vs removed AI Morph bridges in cache/
        t1 = (project.get('tracks') or {}).get('track1') or []
        valid_pairs = set()
        for i in range(max(0, len(t1) - 1)):
            a, b = t1[i], t1[i + 1]
            if isinstance(a, dict) and isinstance(b, dict) and a.get('id') and b.get('id'):
                valid_pairs.add((a['id'], b['id']))
        active_bridge_hashes = set()
        for t in (project.get('transitions') or []):
            if not isinstance(t, dict) or t.get('type') != 'ai_morph':
                continue
            if (t.get('fromClipId'), t.get('toClipId')) not in valid_pairs:
                continue
            bh = str(t.get('bridgeHash') or '').strip().lower()
            if bh:
                active_bridge_hashes.add(bh)

        re_bridge = re.compile(r'^bridge_([0-9a-fA-F]{8,64})(?:\.mp4|_preview\.jpg|\.json)$')
        re_src_cache = re.compile(r'^(src_[a-zA-Z0-9_-]+?)(?:_v_|_rev_|_48fps_|_thumb|_peaks|\.)')
        if os.path.isdir(cache_dir):
            for fname in sorted(os.listdir(cache_dir)):
                if fname == '.DS_Store' or fname.startswith('._'):
                    continue
                if self._is_clean_protected_file(fname):
                    continue
                full_p = os.path.join(cache_dir, fname)
                if os.path.islink(full_p) or not os.path.isfile(full_p):
                    continue
                bm = re_bridge.match(fname)
                if bm:
                    if bm.group(1).lower() not in active_bridge_hashes:
                        sz = _queue_file(full_p)
                        rel_p = 'cache/' + fname
                        buckets['ai_morph']['items'].append({
                            'itemId': 'file:' + rel_p,
                            'sourceId': '',
                            'name': fname,
                            'relPath': rel_p,
                            'sizeBytes': sz,
                            'detail': 'Removed from timeline',
                        })
                    continue
                if fname.startswith('.tmp_bridge_'):
                    sz = _queue_file(full_p)
                    rel_p = 'cache/' + fname
                    buckets['ai_morph']['items'].append({
                        'itemId': 'file:' + rel_p,
                        'sourceId': '',
                        'name': fname,
                        'relPath': rel_p,
                        'sizeBytes': sz,
                        'detail': 'Temporary bridge file',
                    })
                    continue
                # Stale cache files belonging to unused or removed sources
                matched_uid = ''
                for uid in unused_source_ids:
                    if fname.startswith(uid + '_') or fname.startswith(uid + '.'):
                        matched_uid = uid
                        break
                is_unused_src_cache = bool(matched_uid)
                if not is_unused_src_cache:
                    sm = re_src_cache.match(fname)
                    if sm and sm.group(1) not in used_ids:
                        is_unused_src_cache = True
                        matched_uid = sm.group(1)
                if is_unused_src_cache:
                    sz = _queue_file(full_p)
                    rel_p = 'cache/' + fname
                    if matched_uid in unused_source_ids:
                        _record_source_rel(matched_uid, rel_p)
                    buckets['cache']['items'].append({
                        'itemId': 'file:' + rel_p,
                        'sourceId': matched_uid if matched_uid in unused_source_ids else '',
                        'name': fname,
                        'relPath': rel_p,
                        'sizeBytes': sz,
                        'detail': 'Cache for unused source',
                    })

        # 3. Exported earlier videos in exports/
        if os.path.isdir(exports_dir):
            for rel_posix, full_p in _iter_regular_rel_files(exports_dir):
                if self._is_clean_protected_file(rel_posix):
                    continue
                sz = _queue_file(full_p)
                rel_p = 'exports/' + rel_posix
                buckets['exports']['items'].append({
                    'itemId': 'file:' + rel_p,
                    'sourceId': '',
                    'name': os.path.basename(rel_posix),
                    'relPath': rel_p,
                    'sizeBytes': sz,
                    'detail': 'Previously exported video',
                })

        # 4. Stale export chunks
        if os.path.isdir(chunks_dir):
            for rel_posix, full_p in _iter_regular_rel_files(chunks_dir):
                if self._is_clean_protected_file(rel_posix):
                    continue
                sz = _queue_file(full_p)
                rel_p = 'cache/export_chunks/' + rel_posix
                buckets['cache']['items'].append({
                    'itemId': 'file:' + rel_p,
                    'sourceId': '',
                    'name': os.path.basename(rel_posix),
                    'relPath': rel_p,
                    'sizeBytes': sz,
                    'detail': 'Cached export chunk',
                })

        # 5. Unused baked text overlay assets (protects .png and .json)
        active_text_hashes = set()
        active_text_basenames = set()
        for tc in (project.get('texts') or []):
            if not isinstance(tc, dict):
                continue
            ah = str(tc.get('assetHash') or '').strip().lower()
            if ah:
                active_text_hashes.add(ah)
            ap = str(tc.get('assetPath') or '').strip()
            if ap:
                active_text_basenames.add(os.path.basename(ap))
        if text_dir and os.path.isdir(text_dir):
            for rel_posix, full_p in _iter_regular_rel_files(text_dir):
                if self._is_clean_protected_file(rel_posix):
                    continue
                fname = os.path.basename(rel_posix)
                stem = os.path.splitext(fname)[0].lower()
                if stem in active_text_hashes or fname in active_text_basenames:
                    continue
                sz = _queue_file(full_p)
                rel_p = 'cache/text_assets/' + rel_posix
                buckets['cache']['items'].append({
                    'itemId': 'file:' + rel_p,
                    'sourceId': '',
                    'name': fname,
                    'relPath': rel_p,
                    'sizeBytes': sz,
                    'detail': 'Unused text overlay asset',
                })

        groups = []
        total_items = 0
        for k in ('unused_sources', 'ai_morph', 'exports', 'cache'):
            items = buckets[k]['items']
            if not items:
                continue
            total_items += len(items)
            groups.append({
                'key': k,
                'label': buckets[k]['label'],
                'count': len(items),
                'bytes': sum(i['sizeBytes'] for i in items),
                'items': items,
            })

        total_bytes = sum(files_to_delete_map.values())
        return {
            'projectId': paths_obj['id'],
            'projectName': project.get('name') or paths_obj['id'],
            'totalItems': total_items,
            'totalFiles': len(files_to_delete_map),
            'totalBytes': total_bytes,
            'groups': groups,
            'unusedSourceIds': unused_source_ids,
            'sourceIdBySourceRelPath': source_id_by_source_rel,
            'relPathsBySourceId': rel_paths_by_source_id,
            'filesToDelete': sorted(files_to_delete_map.keys()),
        }

    def _handle_project_delete_preview(self, proj_id, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)
        if not os.path.exists(paths_obj['root']):
            return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)
        try:
            preview = self._build_project_delete_preview(paths_obj)
            return self.send_json(200, preview, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_project_clean_preview(self, proj_id, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)
            normalize_project_data(project)
            analysis = self._analyze_project_clean_targets(paths_obj, project)
            excluded = ('unusedSourceIds', 'sourceIdBySourceRelPath', 'relPathsBySourceId', 'filesToDelete')
            pub = {k: v for k, v in analysis.items() if k not in excluded}
            return self.send_json(200, pub, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_clean_project(self, proj_id):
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
        if str(body.get('confirm') or '').strip().lower() != 'clean':
            return self.send_json(400, {'error': 'Type "clean" to confirm deleting unused project files.'})

        raw_keep_rels = body.get('keepRelPaths') if isinstance(body.get('keepRelPaths'), list) else []
        raw_keep_sids = body.get('keepSourceIds') if isinstance(body.get('keepSourceIds'), list) else []
        keep_rel_set = set()
        for rr in raw_keep_rels:
            norm = str(rr or '').replace('\\', '/').lstrip('/').strip()
            if norm:
                keep_rel_set.add(norm)
        keep_sid_req = set(str(s or '').strip() for s in raw_keep_sids if str(s or '').strip())

        for ej in list(export_jobs.values()):
            if isinstance(ej, dict) and ej.get('projectId') == proj_id and ej.get('status') in ('running', 'cancelling'):
                return self.send_json(409, {'error': 'Cannot clean project while an export is running.'})

        try:
            with project_write_lock:
                project = read_project_json(paths_obj)
                if not project:
                    return self.send_json(404, {'error': 'Project not found'})
                normalize_project_data(project)
                analysis = self._analyze_project_clean_targets(paths_obj, project)
                root_real = os.path.realpath(paths_obj['root'])

                unused_ids = set(analysis['unusedSourceIds'])
                src_by_rel = analysis.get('sourceIdBySourceRelPath') or {}
                rels_by_src = analysis.get('relPathsBySourceId') or {}

                kept_source_ids = set(sid for sid in keep_sid_req if sid in unused_ids)
                for r_rel in keep_rel_set:
                    mapped_sid = src_by_rel.get(r_rel)
                    if mapped_sid and mapped_sid in unused_ids:
                        kept_source_ids.add(mapped_sid)

                kept_abs_paths = set()
                for r_rel in keep_rel_set:
                    try:
                        cand = os.path.realpath(os.path.join(root_real, r_rel))
                        if cand.startswith(root_real + os.sep):
                            kept_abs_paths.add(cand)
                    except OSError:
                        pass
                for sid in kept_source_ids:
                    for rel_p in rels_by_src.get(sid) or ():
                        keep_rel_set.add(rel_p)
                        try:
                            cand = os.path.realpath(os.path.join(root_real, rel_p))
                            if cand.startswith(root_real + os.sep):
                                kept_abs_paths.add(cand)
                        except OSError:
                            pass

                kept_count = 0
                for g in analysis.get('groups') or []:
                    for it in g.get('items') or []:
                        item_id = str(it.get('itemId') or '')
                        sid = str(it.get('sourceId') or '')
                        rp_rel = str(it.get('relPath') or '')
                        if (item_id.startswith('src:') and sid and sid in kept_source_ids) or (
                            rp_rel and rp_rel in keep_rel_set
                        ):
                            kept_count += 1

                deleted_count = 0
                freed_bytes = 0
                deleted_chunk_names = []
                deleted_export_names = []
                chunks_real = os.path.realpath(paths_obj['exportChunksDir'])
                exports_real = os.path.realpath(paths_obj['exportsDir'])
                for fp in analysis['filesToDelete']:
                    try:
                        rp = os.path.realpath(fp)
                        if not rp.startswith(root_real + os.sep) or os.path.islink(fp) or not os.path.isfile(rp):
                            continue
                        if rp in kept_abs_paths or self._is_clean_protected_file(rp):
                            continue
                        sz = int(os.path.getsize(rp))
                        os.unlink(rp)
                        deleted_count += 1
                        freed_bytes += sz
                        if rp.startswith(chunks_real + os.sep):
                            deleted_chunk_names.append(os.path.basename(rp))
                        elif rp.startswith(exports_real + os.sep):
                            deleted_export_names.append(os.path.basename(rp))
                    except OSError:
                        pass
                if deleted_chunk_names:
                    _prune_manifest_deleted_files(paths_obj['exportChunksDir'], deleted_chunk_names)
                if deleted_export_names:
                    _delete_export_meta(paths_obj['exportsDir'], deleted_export_names)

                to_remove_ids = unused_ids - kept_source_ids
                orig_sources = project.get('sources') if isinstance(project.get('sources'), list) else []
                next_sources = [s for s in orig_sources if isinstance(s, dict) and s.get('id') not in to_remove_ids]
                removed_sources_count = len(orig_sources) - len(next_sources)
                if removed_sources_count > 0:
                    project['sources'] = next_sources
                    project['updatedAt'] = iso_now()
                    write_project_json_atomic(paths_obj, project)
                verify_project_sources(project, paths_obj)
                return self.send_json(200, {
                    'ok': True,
                    'deletedFilesCount': deleted_count,
                    'removedSourcesCount': removed_sources_count,
                    'keptCount': kept_count,
                    'freedBytes': freed_bytes,
                    'project': project,
                })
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
            if cloned.get('tags'):
                register_project_tags(cloned['tags'])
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

                    dst_engines_map = {}
                    src_engines_map = new_src.get('interpolated48Engines') if isinstance(new_src.get('interpolated48Engines'), dict) else {}
                    meta48_legacy = new_src.get('interpolated48') if isinstance(new_src.get('interpolated48'), dict) else None
                    for eng48 in ('ffmpeg', 'rife'):
                        meta48 = src_engines_map.get(eng48) if isinstance(src_engines_map.get(eng48), dict) else None
                        if meta48 is None and meta48_legacy and normalize_interpolation_engine(meta48_legacy.get('engine')) == eng48:
                            meta48 = meta48_legacy
                        if meta48 is None:
                            std_cf = get_source_48_cache_filename(old_sid, eng48)
                            std_src_p = os.path.join(src_paths['cacheDir'], std_cf)
                            if os.path.isfile(std_src_p) and os.path.getsize(std_src_p) > 0:
                                meta48 = {'engine': eng48, 'cacheFile': std_cf}
                        if not isinstance(meta48, dict):
                            continue
                        old_cf48 = os.path.basename(str(meta48.get('cacheFile') or get_source_48_cache_filename(old_sid, eng48)))
                        src_cf48 = os.path.join(src_paths['cacheDir'], old_cf48) if old_cf48 else ''
                        if src_cf48 and os.path.isfile(src_cf48) and os.path.getsize(src_cf48) > 0:
                            dst_cf48 = get_source_48_cache_filename(new_sid, eng48)
                            shutil.copy2(src_cf48, os.path.join(dst_paths['cacheDir'], dst_cf48))
                            dst_engines_map[eng48] = {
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
                    new_src['interpolated48Engines'] = dst_engines_map
                    pref_e48 = normalize_interpolation_engine(meta48_legacy.get('engine')) if meta48_legacy else None
                    if pref_e48 and pref_e48 in dst_engines_map:
                        new_src['interpolated48'] = dst_engines_map[pref_e48]
                    elif 'rife' in dst_engines_map:
                        new_src['interpolated48'] = dst_engines_map['rife']
                    elif 'ffmpeg' in dst_engines_map:
                        new_src['interpolated48'] = dst_engines_map['ffmpeg']
                    else:
                        new_src['interpolated48'] = None

                    new_src['addedAt'] = iso_now()
                    dst_proj['sources'].append(new_src)

                clip_id_map = {}
                lock_group_map = {}
                av_lock_group_map = {}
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
                    old_gid = new_clip.get('lockGroupId')
                    if isinstance(old_gid, str) and old_gid.strip():
                        clean_gid = old_gid.strip()
                        if clean_gid not in lock_group_map:
                            lock_group_map[clean_gid] = generate_id('grp', 5)
                        new_clip['lockGroupId'] = lock_group_map[clean_gid]
                    else:
                        new_clip.pop('lockGroupId', None)
                    old_avgid = new_clip.get('avLockGroupId')
                    if isinstance(old_avgid, str) and old_avgid.strip():
                        clean_avgid = old_avgid.strip()
                        if clean_avgid not in av_lock_group_map:
                            av_lock_group_map[clean_avgid] = generate_id('avgrp', 5)
                        new_clip['avLockGroupId'] = av_lock_group_map[clean_avgid]
                    else:
                        new_clip.pop('avLockGroupId', None)
                    fe = normalize_forced_48_engine(new_clip.get('forced48Engine'))
                    if fe:
                        new_clip['forced48Engine'] = fe
                    else:
                        new_clip.pop('forced48Engine', None)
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
                        if tk == 'track0':
                            new_clip.pop('lockGroupId', None)
                            new_clip.pop('avLockGroupId', None)
                        else:
                            old_agid = new_clip.get('lockGroupId')
                            if isinstance(old_agid, str) and old_agid.strip():
                                clean_agid = old_agid.strip()
                                if clean_agid not in lock_group_map:
                                    lock_group_map[clean_agid] = generate_id('grp', 5)
                                new_clip['lockGroupId'] = lock_group_map[clean_agid]
                            else:
                                new_clip.pop('lockGroupId', None)
                            old_aavgid = new_clip.get('avLockGroupId')
                            if isinstance(old_aavgid, str) and old_aavgid.strip():
                                clean_aavgid = old_aavgid.strip()
                                if clean_aavgid not in av_lock_group_map:
                                    av_lock_group_map[clean_aavgid] = generate_id('avgrp', 5)
                                new_clip['avLockGroupId'] = av_lock_group_map[clean_aavgid]
                            else:
                                new_clip.pop('avLockGroupId', None)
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

                if not isinstance(dst_proj.get('texts'), list):
                    dst_proj['texts'] = []
                for tc in normalize_text_overlays(src_proj.get('texts')):
                    new_tc = copy.deepcopy(tc)
                    new_tc['id'] = generate_id('txt', 5)
                    new_tc['startFrame'] = max(0, js_round(to_number(tc.get('startFrame'), 0))) + offset_frames
                    dst_proj['texts'].append(new_tc)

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

    def _handle_sources_screenshot(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})
        try:
            raw_data = str(body.get('dataUrl') or body.get('pngBase64') or '').strip()
            if not raw_data:
                return self.send_json(400, {'error': 'Screenshot PNG data is required'})
            if raw_data.startswith('data:'):
                comma_idx = raw_data.find(',')
                if comma_idx == -1:
                    return self.send_json(400, {'error': 'Invalid screenshot dataUrl'})
                raw_b64 = raw_data[comma_idx + 1:].strip()
            else:
                raw_b64 = raw_data
            try:
                png_bytes = base64.b64decode(raw_b64, validate=True)
            except Exception:
                return self.send_json(400, {'error': 'Invalid base64 PNG payload'})
            if not png_bytes or len(png_bytes) > 32 * 1024 * 1024:
                return self.send_json(400, {'error': 'Screenshot PNG size out of allowed range (max 32 MB)'})
            if not png_bytes.startswith(b'\x89PNG\r\n\x1a\n'):
                return self.send_json(400, {'error': 'Payload is not a valid PNG image'})

            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            if not isinstance(project.get('sources'), list):
                project['sources'] = []
            ensure_project_dirs(paths_obj)

            raw_name = str(body.get('filename') or 'screenshot.png').strip()
            raw_stem = os.path.splitext(os.path.basename(raw_name))[0]
            safe_stem = sanitize_filename_component(raw_stem).strip('._ ') or 'screenshot'
            safe_stem = safe_stem[:96]
            existing_names = {str(s.get('name') or '').lower() for s in project['sources']}
            final_name = safe_stem + '.png'
            suffix = 2
            while final_name.lower() in existing_names or os.path.exists(os.path.join(paths_obj['sourcesDir'], final_name)):
                final_name = '{}_{}.png'.format(safe_stem, suffix)
                suffix += 1
            dest_path = os.path.join(paths_obj['sourcesDir'], final_name)
            tmp_path = os.path.join(paths_obj['sourcesDir'], '.tmp_shot_{}.png'.format(secrets.token_hex(4)))
            with open(tmp_path, 'wb') as wf:
                wf.write(png_bytes)
            os.replace(tmp_path, dest_path)

            source_obj = inspect_and_cache_source(paths_obj, proj_id, dest_path, final_name, 'copied')
            added, fresh_project = self._commit_added_sources(paths_obj, project, [source_obj], [])
            if not added:
                return self.send_json(409, {'error': 'Screenshot filename conflict; please try again.'})
            return self.send_json(200, {'ok': True, 'source': added[0], 'sources': fresh_project['sources']})
        except Exception as exc:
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
            updated_source['relinkedAt'] = iso_now()
            if os.path.isdir(paths_obj['cacheDir']) and source_id:
                try:
                    for entry in os.listdir(paths_obj['cacheDir']):
                        if (
                            entry.startswith(source_id + '_48fps_')
                            or entry.startswith(source_id + '_rev_')
                            or entry.startswith(source_id + '_v_')
                        ):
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
                for bv in (target_source.get('baseVersions') or []):
                    if isinstance(bv, dict) and bv.get('path'):
                        resolved_bv = os.path.abspath(str(bv['path']))
                        if resolved_bv.startswith(project_root_resolved + os.sep):
                            candidate_files.add(resolved_bv)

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
            if not has_allowed_extension(file_path):
                return self.send_text(403, 'Forbidden: unsupported media extension', head_only=head_only)
            req_variant = (query.get('variant') or [''])[0].strip().lower() if isinstance(query, dict) else ''
            if req_variant in ('48', 'rev', 'rev48'):
                req_eng = (query.get('engine') or [''])[0].strip().lower()
                cache_real = os.path.realpath(paths_obj['cacheDir'])
                candidates = []
                if req_variant == 'rev48':
                    if req_eng in ALLOWED_INTERP_ENGINES:
                        candidates.append(get_source_rev_cache_path(paths_obj, source_id, '48', req_eng, source))
                    candidates.append(get_source_rev_cache_path(paths_obj, source_id, 'orig', None, source))
                elif req_variant == 'rev':
                    candidates.append(get_source_rev_cache_path(paths_obj, source_id, 'orig', None, source))
                else:
                    if req_eng in ALLOWED_INTERP_ENGINES:
                        candidates.append(get_source_48_cache_path(paths_obj, source_id, req_eng, source))
                    else:
                        candidates.append(get_source_48_cache_path(paths_obj, source_id, project.get('interpolationEngine'), source))
                for cand in candidates:
                    if not cand:
                        continue
                    cand_real = os.path.realpath(cand)
                    if (
                        cand_real.startswith(cache_real + os.sep)
                        and has_allowed_extension(cand_real)
                        and os.path.isfile(cand_real)
                        and os.path.getsize(cand_real) > 0
                    ):
                        file_path = cand_real
                        break
            return self._send_range_media_file(file_path, head_only=head_only, cacheable=True)
        except OSError as exc:
            if not _is_disconnect_error(exc) and not headers_sent:
                self.send_text(500, str(exc), head_only=head_only)
        except Exception as exc:
            if not headers_sent:
                self.send_text(500, str(exc), head_only=head_only)

    def _send_range_media_file(self, file_path, content_type=None, head_only=False, cacheable=False):
        headers_sent = False
        MAX_OPEN_RANGE_CHUNK = 4 * 1024 * 1024
        try:
            if not file_path or not os.path.isfile(file_path):
                return self.send_text(404, 'Media file missing on disk', head_only=head_only)
            st = os.stat(file_path)
            total_size = st.st_size
            mtime_ns = getattr(st, 'st_mtime_ns', None)
            if mtime_ns is None:
                mtime_ns = int(st.st_mtime * 1000000000)
            etag = '"{}-{}"'.format(total_size, int(mtime_ns))
            cache_hdr = 'private, max-age=3600' if cacheable else 'no-store'
            _, ext = os.path.splitext(file_path)
            mime_type = content_type or get_mime_type_for_ext(ext)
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
                    end = int(end_str) if end_str else min(total_size - 1, start + MAX_OPEN_RANGE_CHUNK - 1)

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
                self.send_header('Content-Type', mime_type)
                self.send_header('Cache-Control', cache_hdr)
                self.send_header('ETag', etag)
                self._add_security_headers()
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
                        data = f.read(min(262144, remaining))
                        if not data:
                            break
                        self.wfile.write(data)
                        remaining -= len(data)
            else:
                if_none_match = (self.headers.get('If-None-Match') or '').strip()
                if cacheable and if_none_match and (
                    if_none_match == etag or etag in [x.strip() for x in if_none_match.split(',')]
                ):
                    self.send_response(304)
                    self.send_header('Accept-Ranges', 'bytes')
                    self.send_header('ETag', etag)
                    self.send_header('Cache-Control', cache_hdr)
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return

                self.send_response(200)
                self.send_header('Accept-Ranges', 'bytes')
                self.send_header('Content-Type', mime_type)
                self.send_header('Cache-Control', cache_hdr)
                self.send_header('ETag', etag)
                self._add_security_headers()
                self.send_header('Content-Length', str(total_size))
                self.end_headers()
                headers_sent = True
                if head_only:
                    return

                with open(file_path, 'rb') as f:
                    while True:
                        data = f.read(262144)
                        if not data:
                            break
                        self.wfile.write(data)
        except OSError as exc:
            if headers_sent:
                self.close_connection = True
            elif not _is_disconnect_error(exc):
                self.send_text(500, str(exc), head_only=head_only)
        except Exception as exc:
            if headers_sent:
                self.close_connection = True
            else:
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
            if not isinstance(options, dict):
                options = {}
            is_audio_only = bool(options.get('audioOnly'))
            if not is_audio_only:
                readiness = check_project_48_export_readiness(project, paths_obj)
                if not readiness['ready']:
                    return self.send_json(409, {
                        'error': readiness['error'],
                        'code': readiness['code'],
                        'convertingCount': readiness['convertingCount'],
                        'unconvertedCount': readiness['unconvertedCount'],
                    })
            plan = build_export_pipeline(project, paths_obj, options)
            job_id = generate_id('exp', 6)
            job = {
                'id': job_id,
                'projectId': paths_obj['id'],
                'status': 'running',
                'stage': 'audio_mux' if plan.get('audioOnly') else ('rife' if plan.get('rifeTasks') else ('ai_morph' if plan.get('aiMorphTasks') else 'encoding')),
                'percent': 0,
                'filename': plan['outFilename'],
                'outPath': plan['outPath'],
                'encoderUsed': plan['encoderUsed'],
                'targetFps': plan['targetFps'],
                'interpolationEngine': plan['interpolationEngine'],
                'totalSeconds': plan['totalVideoSeconds'],
                'chunked': bool(plan.get('chunked')),
                'audioOnly': bool(plan.get('audioOnly')),
                'baseExportFilename': plan.get('baseExportFilename'),
                'chunkCount': int(plan.get('chunkCount') or 0),
                'currentChunk': 0,
                'reusedChunks': 0,
                'error': None,
                'logs': [],
                'startedAt': iso_now(),
            }
            with export_jobs_lock:
                export_jobs[job_id] = job
                export_job_runtime[job_id] = {'cancelEvent': threading.Event(), 'proc': None}
                job_copy = copy.deepcopy(job)

            t = threading.Thread(target=_run_export_worker, args=(job_id, plan), daemon=True)
            t.start()
            return self.send_json(202, {'job': job_copy})
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

    def _handle_cancel_export(self, proj_id, job_id):
        self._drain_request_body()
        proc_to_stop = None
        with export_jobs_lock:
            job = export_jobs.get(job_id)
            if not job or job.get('projectId') != proj_id:
                return self.send_json(404, {'error': 'Export job not found'})
            if job.get('status') not in ('running', 'cancelling'):
                return self.send_json(200, {'ok': True, 'job': copy.deepcopy(job)})
            rt = export_job_runtime.get(job_id)
            if rt is not None:
                cancel_ev = rt.get('cancelEvent')
                if cancel_ev is not None:
                    cancel_ev.set()
                proc_to_stop = rt.get('proc')
            job['status'] = 'cancelling'
            job['stage'] = 'cancelling'
            job_copy = copy.deepcopy(job)
        if proc_to_stop is not None:
            _terminate_process_gracefully(proc_to_stop)
        return self.send_json(200, {'ok': True, 'job': job_copy})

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
                            meta = _get_or_probe_export_meta(exports_dir, entry.name, st)
                            items.append({
                                'filename': entry.name,
                                'size': st.st_size,
                                'mtimeMs': st.st_mtime * 1000.0,
                                'createdAt': iso_from_ts(st.st_mtime),
                                'downloadUrl': '/api/projects/{}/exports/file/{}'.format(
                                    paths_obj['id'], urllib.parse.quote(entry.name)
                                ),
                                'timelineFrames24': int(meta.get('timelineFrames24') or 0),
                                'videoFrames': int(meta.get('videoFrames') or 0),
                                'fps': int(meta.get('fps') or 24),
                                'width': int(meta.get('width') or 0),
                                'height': int(meta.get('height') or 0),
                                'codec': str(meta.get('codec') or 'h264'),
                                'durationSec': float(meta.get('durationSec') or 0.0),
                                'audioOnly': bool(meta.get('audioOnly')),
                                'baseExportFilename': meta.get('baseExportFilename'),
                            })
                        except Exception:
                            pass
            items.sort(key=lambda x: (-x['mtimeMs'], x['filename'].lower()))

            chunks_dir = paths_obj['exportChunksDir']
            chunks = []
            chunks_total_bytes = 0
            disk_chunk_names = set()
            if os.path.isdir(chunks_dir):
                with export_chunks_manifest_lock:
                    manifest = _read_export_chunks_manifest(chunks_dir)
                    with os.scandir(chunks_dir) as it:
                        for entry in it:
                            nm = entry.name
                            if nm.startswith('.') or '.tmp.' in nm or not nm.startswith('chunk_') or not nm.lower().endswith('.mov'):
                                continue
                            try:
                                if not entry.is_file(follow_symlinks=False):
                                    continue
                                st = entry.stat(follow_symlinks=False)
                                disk_chunk_names.add(nm)
                                m_info = manifest.get(nm) if isinstance(manifest.get(nm), dict) else {}
                                chunks_total_bytes += int(st.st_size)
                                chunks.append({
                                    'filename': nm,
                                    'hash': m_info.get('hash') or nm[len('chunk_'):-len('.mov')],
                                    'size': int(st.st_size),
                                    'mtimeMs': st.st_mtime * 1000.0,
                                    'createdAt': m_info.get('createdAt') or iso_from_ts(st.st_mtime),
                                    'segmentIndex': m_info.get('segmentIndex') if isinstance(m_info.get('segmentIndex'), int) else None,
                                    'startFrame': m_info.get('startFrame') if isinstance(m_info.get('startFrame'), int) else None,
                                    'endFrame': m_info.get('endFrame') if isinstance(m_info.get('endFrame'), int) else None,
                                    'durationFrames': m_info.get('durationFrames') if isinstance(m_info.get('durationFrames'), int) else None,
                                    'durationSec': float(m_info.get('durationSec') or 0.0),
                                    'outW': int(m_info.get('outW') or 0),
                                    'outH': int(m_info.get('outH') or 0),
                                    'outFps': int(m_info.get('outFps') or 0),
                                    'codec': str(m_info.get('codec') or ''),
                                    'encoderUsed': str(m_info.get('encoderUsed') or ''),
                                })
                            except Exception:
                                pass
                    dirty = False
                    for k in list(manifest.keys()):
                        if k not in disk_chunk_names:
                            manifest.pop(k, None)
                            dirty = True
                    if dirty:
                        try:
                            _write_export_chunks_manifest(chunks_dir, manifest)
                        except Exception:
                            pass

            chunks.sort(key=lambda c: (
                c['segmentIndex'] if isinstance(c.get('segmentIndex'), int) else 999999,
                -c['mtimeMs'],
                c['filename'].lower(),
            ))

            tracks = project.get('tracks') if isinstance(project.get('tracks'), dict) else {}
            t1 = tracks.get('track1') if isinstance(tracks.get('track1'), list) else []
            current_timeline_frames_24 = compute_track1_duration_frames(t1, project.get('transitions') or [])

            return self.send_json(200, {
                'exports': items,
                'exportsDir': exports_dir,
                'chunks': chunks,
                'chunksDir': chunks_dir,
                'chunksTotalBytes': chunks_total_bytes,
                'currentTimelineFrames24': int(current_timeline_frames_24),
            }, head_only=head_only)
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)}, head_only=head_only)

    def _handle_clean_export_chunks(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            with export_jobs_lock:
                is_running = any(
                    j.get('projectId') == paths_obj['id']
                    and j.get('status') in ('running', 'cancelling')
                    for j in export_jobs.values()
                )
            if is_running:
                return self.send_json(409, {'error': 'Cannot clean export chunks while an export is running.'})
            chunks_dir = paths_obj['exportChunksDir']
            chunks_real = os.path.realpath(chunks_dir)
            deleted_count = 0
            freed_bytes = 0
            if os.path.isdir(chunks_real):
                with export_chunks_manifest_lock:
                    with os.scandir(chunks_real) as it:
                        for entry in it:
                            nm = entry.name
                            if nm.startswith('.') or '.tmp.' in nm or not nm.startswith('chunk_') or not nm.lower().endswith('.mov'):
                                continue
                            try:
                                if not entry.is_file(follow_symlinks=False):
                                    continue
                                rp = os.path.realpath(entry.path)
                                if not rp.startswith(chunks_real + os.sep):
                                    continue
                                sz = int(os.path.getsize(rp))
                                os.unlink(rp)
                                deleted_count += 1
                                freed_bytes += sz
                            except OSError:
                                pass
                    try:
                        _write_export_chunks_manifest(chunks_dir, {})
                    except Exception:
                        pass
            return self.send_json(200, {'ok': True, 'deletedCount': deleted_count, 'freedBytes': freed_bytes})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_delete_export_chunk(self, proj_id, filename):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            safe_name = os.path.basename(filename or '')
            if (
                not safe_name
                or safe_name.startswith('.')
                or '.tmp.' in safe_name
                or not safe_name.startswith('chunk_')
                or not safe_name.lower().endswith('.mov')
            ):
                return self.send_json(400, {'error': 'Invalid chunk filename'})
            with export_jobs_lock:
                is_running = any(
                    j.get('projectId') == paths_obj['id']
                    and j.get('status') in ('running', 'cancelling')
                    for j in export_jobs.values()
                )
            if is_running:
                return self.send_json(409, {'error': 'Cannot delete export chunk while an export is running.'})
            chunks_dir = paths_obj['exportChunksDir']
            chunks_real = os.path.realpath(chunks_dir)
            target_real = os.path.realpath(os.path.join(chunks_real, safe_name))
            if not target_real.startswith(chunks_real + os.sep):
                return self.send_json(400, {'error': 'Invalid chunk path'})
            raw_target = os.path.join(chunks_real, safe_name)
            if os.path.islink(raw_target) or not os.path.isfile(target_real):
                return self.send_json(404, {'error': 'Chunk file not found'})
            sz = int(os.path.getsize(target_real))
            os.unlink(target_real)
            _prune_manifest_deleted_files(chunks_dir, [safe_name])
            return self.send_json(200, {'ok': True, 'deleted': safe_name, 'freedBytes': sz})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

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
                    and j.get('status') in ('running', 'cancelling')
                    and j.get('filename') == safe_name
                    for j in export_jobs.values()
                )
            if is_running:
                return self.send_json(409, {'error': 'Cannot delete file while export is still running'})

            os.unlink(target_real)
            _delete_export_meta(paths_obj['exportsDir'], [safe_name])
            return self.send_json(200, {'ok': True, 'deleted': safe_name})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_export_project_zip(self, proj_id, head_only=False, full_export=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_json(400, {'error': 'Invalid project id'}, head_only=head_only)

        tmp_zip_path = None
        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'}, head_only=head_only)

            tmp_zip_path = os.path.join(
                tempfile.gettempdir(),
                'gcut_export_{}_{}.zip'.format(paths_obj['id'], secrets.token_hex(4)),
            )
            build_project_export_zip(paths_obj, project, tmp_zip_path, full_export=full_export)

            proj_slug = sanitize_filename_component(project.get('name') or 'gcut_project').strip() or 'gcut_project'
            dl_name = proj_slug + ('_gcut_project_full.zip' if full_export else '_gcut_project.zip')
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
                if project.get('tags'):
                    register_project_tags(project['tags'])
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

    def _handle_merge_locked_audio(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg is required to merge locked audio clips.'})

        tmp_wav_path = None
        filter_script_path = None
        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
            lock_group_id = str(body.get('lockGroupId') or '').strip()
            av_lock_group_id = str(body.get('avLockGroupId') or '').strip()
            custom_name = str(body.get('name') or '').strip()
            if not lock_group_id and not av_lock_group_id:
                return self.send_json(400, {'error': 'lockGroupId or avLockGroupId is required.'})

            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            normalize_project_data(project)

            tracks = project.get('tracks') if isinstance(project.get('tracks'), dict) else {}
            matched = []
            for tk in MANUAL_AUDIO_TRACK_KEYS:
                clips = tracks.get(tk) if isinstance(tracks.get(tk), list) else []
                for c in clips:
                    if not isinstance(c, dict):
                        continue
                    if lock_group_id:
                        if str(c.get('lockGroupId') or '').strip() == lock_group_id:
                            matched.append((tk, c))
                    elif av_lock_group_id:
                        if str(c.get('avLockGroupId') or '').strip() == av_lock_group_id:
                            matched.append((tk, c))

            if len(matched) < 2:
                return self.send_json(400, {'error': 'At least 2 locked audio clips are required to merge.'})

            target_track_key = next(
                (tk for tk in MANUAL_AUDIO_TRACK_KEYS if any(m_tk == tk for m_tk, _ in matched)),
                'track2',
            )
            matched.sort(key=lambda item: (
                max(0, js_round(to_number(item[1].get('timelineStartFrame'), 0))),
                str(item[1].get('id') or ''),
            ))

            sources_by_id = {
                s.get('id'): s
                for s in (project.get('sources') or [])
                if isinstance(s, dict) and s.get('id')
            }

            min_start_frame = None
            max_end_frame = None
            prepared = []
            for tk, c in matched:
                raw_sp = to_number(c.get('speed'), 1.0)
                sp = raw_sp if raw_sp > 0 else 1.0
                in_f = max(0, js_round(to_number(c.get('inFrame'), 0)))
                out_f = max(in_f + 1, js_round(to_number(c.get('outFrame'), in_f + 1)))
                dur_f = max(1, int(math.floor((out_f - in_f) / sp)))
                start_f = max(0, js_round(to_number(c.get('timelineStartFrame'), 0)))
                end_f = start_f + dur_f
                min_start_frame = start_f if min_start_frame is None else min(min_start_frame, start_f)
                max_end_frame = end_f if max_end_frame is None else max(max_end_frame, end_f)
                prepared.append({
                    'trackKey': tk,
                    'clip': c,
                    'speed': sp,
                    'inFrame': in_f,
                    'outFrame': out_f,
                    'durFrames': dur_f,
                    'startFrame': start_f,
                    'endFrame': end_f,
                })

            span_frames = max(1, max_end_frame - min_start_frame)
            samples_per_frame = SAMPLE_RATE // FPS
            total_samples = span_frames * samples_per_frame

            audible_entries = []
            for item in prepared:
                c = item['clip']
                vol = to_number(c.get('volume'), 1.0) if c.get('volume') is not None else 1.0
                if c.get('muted') or vol <= 0.0001:
                    continue
                src = sources_by_id.get(c.get('sourceId'))
                src_path = str(src.get('path') or '') if isinstance(src, dict) else ''
                if not src or not src.get('hasAudio') or not src_path or not os.path.isfile(src_path):
                    bad_name = src.get('name') if isinstance(src, dict) and src.get('name') else str(c.get('sourceId') or 'unknown')
                    return self.send_json(400, {'error': 'Cannot merge: source file "{}" is missing on disk.'.format(bad_name)})
                audible_entries.append({
                    'item': item,
                    'source': src,
                    'path': src_path,
                    'volume': vol,
                    'fadeInSec': max(0.0, to_number(c.get('fadeInSec'), 0.0)),
                    'fadeOutSec': max(0.0, to_number(c.get('fadeOutSec'), 0.0)),
                })

            if len(audible_entries) == 0:
                return self.send_json(400, {'error': 'All locked audio clips are muted or silent.'})

            unique_input_paths = []
            path_to_idx = {}
            input_use_counts = {}
            for ae in audible_entries:
                p = ae['path']
                if p not in path_to_idx:
                    path_to_idx[p] = len(unique_input_paths)
                    unique_input_paths.append(p)
                idx = path_to_idx[p]
                ae['inputIdx'] = idx
                input_use_counts[idx] = input_use_counts.get(idx, 0) + 1

            filter_lines = []
            audio_pad_cursors = {}
            for idx, count in sorted(input_use_counts.items()):
                if count > 1:
                    outs = ''.join('[ain_{}_{}]'.format(idx, k) for k in range(count))
                    filter_lines.append('[{}:a]asplit={}{}'.format(idx, count, outs))
                    audio_pad_cursors[idx] = 0

            def next_in_pad(idx):
                if input_use_counts.get(idx, 0) > 1:
                    k = audio_pad_cursors[idx]
                    audio_pad_cursors[idx] = k + 1
                    return '[ain_{}_{}]'.format(idx, k)
                return '[{}:a]'.format(idx)

            a_seg_pads = []
            for j, ae in enumerate(audible_entries):
                it = ae['item']
                c = it['clip']
                sp = it['speed']
                in_f = it['inFrame']
                out_f = it['outFrame']
                in_pad = next_in_pad(ae['inputIdx'])
                out_pad = '[aseg_{}]'.format(j)

                start_sample = js_round((in_f / float(FPS)) * SAMPLE_RATE)
                end_sample = max(start_sample + 1, js_round((out_f / float(FPS)) * SAMPLE_RATE))
                clip_dur_sec = (out_f - in_f) / float(FPS * sp)
                fade_in = min(ae['fadeInSec'], clip_dur_sec)
                fade_out = min(ae['fadeOutSec'], max(0.0, clip_dur_sec - fade_in))

                pre_parts = [
                    'aresample={}'.format(SAMPLE_RATE),
                    'aformat=sample_fmts=fltp:channel_layouts=stereo',
                    'atrim=start_sample={}:end_sample={}'.format(start_sample, end_sample),
                    'asetpts=PTS-STARTPTS',
                ]
                if c.get('mirrored'):
                    pre_parts.append('pan=stereo|c0=c1|c1=c0')
                if c.get('reversed'):
                    pre_parts.extend(['areverse', 'asetpts=PTS-STARTPTS'])
                if abs(sp - 1.0) > 1e-4:
                    atempo_chain = build_atempo_chain(sp)
                    if atempo_chain:
                        pre_parts.append(atempo_chain)
                post_parts = []
                if abs(ae['volume'] - 1.0) > 1e-4:
                    post_parts.append('volume={:.3f}'.format(ae['volume']))
                if fade_in > 0.001:
                    post_parts.append('afade=t=in:st=0:d={:.3f}'.format(fade_in))
                if fade_out > 0.001:
                    fade_out_start = max(0.0, clip_dur_sec - fade_out)
                    post_parts.append('afade=t=out:st={:.3f}:d={:.3f}'.format(fade_out_start, fade_out))

                rel_frames = it['startFrame'] - min_start_frame
                if rel_frames > 0:
                    delay_samples = rel_frames * samples_per_frame
                    if delay_samples > 0:
                        post_parts.append('adelay={}S|{}S'.format(delay_samples, delay_samples))

                _append_audio_fx_filter_chain(
                    in_pad,
                    pre_parts,
                    normalize_audio_fx_list(c.get('audioFx')),
                    post_parts,
                    out_pad,
                    'afxmrg_{}'.format(j),
                    filter_lines,
                )
                a_seg_pads.append(out_pad)

            if len(a_seg_pads) > 1:
                filter_lines.append(
                    '{}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0,'
                    'alimiter=limit=0.98:level=disabled,'
                    'apad=whole_len={ts},atrim=start_sample=0:end_sample={ts},asetpts=PTS-STARTPTS[aout]'.format(
                        ''.join(a_seg_pads), len(a_seg_pads), ts=total_samples
                    )
                )
            else:
                filter_lines.append(
                    '{}alimiter=limit=0.98:level=disabled,'
                    'apad=whole_len={ts},atrim=start_sample=0:end_sample={ts},asetpts=PTS-STARTPTS[aout]'.format(
                        a_seg_pads[0], ts=total_samples
                    )
                )

            filter_complex = ';'.join(filter_lines)
            ensure_project_dirs(paths_obj)

            earliest_src = sources_by_id.get(prepared[0]['clip'].get('sourceId'))
            raw_stem = custom_name or (os.path.splitext(str(earliest_src.get('name') or ''))[0] if isinstance(earliest_src, dict) else '')
            stem = sanitize_filename_component(raw_stem).strip()
            stem = re.sub(r'_merged$', '', stem, flags=re.IGNORECASE).strip() or 'merged_audio'
            target_path = get_unique_dest_path(paths_obj['sourcesDir'], '{}_merged.wav'.format(stem))
            target_name = os.path.basename(target_path)
            tmp_wav_path = os.path.join(
                paths_obj['sourcesDir'],
                '.tmp_merge_{}_{}.wav'.format(os.getpid(), secrets.token_hex(4)),
            )

            args = [ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error']
            for p in unique_input_paths:
                args.extend(['-i', p])
            if len(filter_complex) > 24000:
                filter_script_path = os.path.join(
                    tempfile.gettempdir(),
                    'gcut_merge_audio_{}_{}.ffscript'.format(os.getpid(), secrets.token_hex(4)),
                )
                with open(filter_script_path, 'w', encoding='utf-8') as f:
                    f.write(filter_complex)
                args.extend([get_ffmpeg_filter_complex_file_flag(), filter_script_path])
            else:
                args.extend(['-filter_complex', filter_complex])

            args.extend([
                '-map', '[aout]',
                '-vn',
                '-c:a', 'pcm_s16le',
                '-ar', str(SAMPLE_RATE),
                '-ac', '2',
                tmp_wav_path,
            ])

            res = subprocess.run(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=300,
                check=False,
            )
            if res.returncode != 0 or not os.path.isfile(tmp_wav_path) or os.path.getsize(tmp_wav_path) == 0:
                err_msg = (res.stderr.decode('utf-8', errors='replace') or '').strip()
                raise RuntimeError(err_msg or 'FFmpeg exited with code {}'.format(res.returncode))

            os.replace(tmp_wav_path, target_path)
            tmp_wav_path = None

            src_obj = inspect_and_cache_source(
                paths_obj,
                paths_obj['id'],
                target_path,
                target_name,
                'copied',
            )
            with project_write_lock:
                fresh_proj = read_project_json(paths_obj)
                if not fresh_proj:
                    raise RuntimeError('Project not found while saving merged audio source')
                if not isinstance(fresh_proj.get('sources'), list):
                    fresh_proj['sources'] = []
                fresh_proj['sources'].append(src_obj)
                fresh_proj['updatedAt'] = iso_now()
                write_project_json_atomic(paths_obj, fresh_proj)

            return self.send_json(201, {
                'source': src_obj,
                'targetTrackKey': target_track_key,
                'timelineStartFrame': min_start_frame,
                'durationFrames': span_frames,
                'replacedClipIds': [it['clip'].get('id') for it in prepared if it['clip'].get('id')],
                'lockGroupId': lock_group_id or None,
                'avLockGroupId': av_lock_group_id or None,
            })
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})
        finally:
            if tmp_wav_path and os.path.exists(tmp_wav_path):
                try:
                    os.unlink(tmp_wav_path)
                except Exception:
                    pass
            if filter_script_path and os.path.exists(filter_script_path):
                try:
                    os.unlink(filter_script_path)
                except Exception:
                    pass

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

    def _handle_detect_beats(self, proj_id, source_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
            force = bool(isinstance(body, dict) and body.get('force'))
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source = next((s for s in sources_list if s.get('id') == source_id), None)
            if not source:
                return self.send_json(404, {'error': 'Source not found in project'})
            if not source.get('hasAudio'):
                return self.send_json(400, {'error': 'Selected clip has no audio stream'})
            src_path = source.get('path')
            if not src_path or not os.path.isfile(str(src_path)):
                return self.send_json(404, {'error': 'Source audio file is missing on disk'})
            if not ffmpeg_path:
                return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})

            ensure_project_dirs(paths_obj)
            cache_json_path = os.path.join(paths_obj['cacheDir'], f'beats_{source_id}.json')
            result = detect_audio_beats(str(src_path), cache_json_path, force=force)
            if result is None:
                return self.send_json(500, {'error': 'Beat detection failed while decoding audio'})
            return self.send_json(200, {
                'ok': True,
                'sourceId': source_id,
                'beats1': result['beats1'],
                'beats2': result['beats2'],
                'bpm': result['bpm'],
                'durationSec': result['durationSec'],
                'cached': result['cached'],
            })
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

            cache_path = get_source_48_cache_path(paths_obj, source_id, eng, source)
            has_cache = os.path.isfile(cache_path) and os.path.getsize(cache_path) > 0
            if eng == 'rife' and not is_source_natively_48fps(source) and not has_cache:
                if not (rife_path and rife_model_dir):
                    refresh_tool_binaries(reprobe_hw=False)
                if not (rife_path and rife_model_dir):
                    return self.send_json(400, {
                        'error': _format_rife_missing_error(for_morph=False)
                    })

            job, queued = _enqueue_source_interpolation(paths_obj, source, eng)
            return self.send_json(202 if queued else 200, {'job': job})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_select_source_version(self, proj_id, source_id):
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
                source = next((s for s in (project.get('sources') or []) if isinstance(s, dict) and s.get('id') == source_id), None)
                if not source:
                    return self.send_json(404, {'error': 'Source not found in project'})
                if source.get('mediaType') != 'video':
                    return self.send_json(400, {'error': 'Only video sources have selectable versions'})
                normalize_source_versions(source, paths_obj, proj_id)
                bvs = source.get('baseVersions') if isinstance(source.get('baseVersions'), list) else []
                req_base_id = sanitize_variant_id(body.get('baseVersionId') or source.get('activeVersionId') or 'original')
                bv = next((b for b in bvs if b.get('id') == req_base_id), None)
                if not bv:
                    return self.send_json(404, {'error': 'Requested video version not found'})
                bv_path = str(bv.get('path') or '')
                if not bv_path or not os.path.isfile(bv_path) or os.path.getsize(bv_path) <= 0:
                    return self.send_json(404, {'error': 'Selected video version file is missing on disk'})
                fps_mode = '48' if str(body.get('fpsMode') or 'base').strip().lower() == '48' else 'base'
                req_eng = None
                if fps_mode == '48':
                    raw_eng = str(body.get('engine') or '').strip().lower()
                    if raw_eng not in ALLOWED_INTERP_ENGINES:
                        return self.send_json(400, {'error': 'engine must be rife or ffmpeg for 48p version'})
                    req_eng = raw_eng
                    c48_path = get_source_48_cache_path(paths_obj, source_id, req_eng, bv['id'])
                    if not (os.path.isfile(c48_path) and os.path.getsize(c48_path) > 0):
                        return self.send_json(404, {'error': 'Selected 48 fps version cache is missing on disk'})

                source['activeVersionId'] = bv['id']
                source['path'] = bv_path
                source['storageType'] = bv.get('storageType') or 'linked'
                source['origin'] = bv.get('origin') or 'linked'
                source['width'] = int(to_number(bv.get('width'), source.get('width') or 0))
                source['height'] = int(to_number(bv.get('height'), source.get('height') or 0))
                try:
                    source['size'] = int(os.path.getsize(bv_path))
                except OSError:
                    source['size'] = int(to_number(bv.get('size'), 0))

                if bv.get('kind') == 'original':
                    source['scaled2k'] = None
                else:
                    orig_bv = next((b for b in bvs if b.get('id') == 'original'), None)
                    source['scaled2k'] = {
                        'mode': bv.get('kind') or 'upscale',
                        'engine': bv.get('engine') or 'ffmpeg',
                        'origWidth': int(to_number((orig_bv or {}).get('width'), source['width'])),
                        'origHeight': int(to_number((orig_bv or {}).get('height'), source['height'])),
                        'origPath': (orig_bv or {}).get('path') or bv_path,
                        'createdAt': bv.get('createdAt') or iso_now(),
                    }

                thumb_path = os.path.join(paths_obj['cacheDir'], source_id + '.jpg')
                try:
                    generate_thumbnail(bv_path, thumb_path)
                except Exception:
                    pass
                if os.path.isfile(thumb_path):
                    source['thumbnailUrl'] = '/api/projects/{}/cache/{}?v={}'.format(
                        urllib.parse.quote(proj_id), urllib.parse.quote(source_id + '.jpg'), int(time.time())
                    )

                source['interpolated48'] = None
                source['interpolated48Engines'] = {}
                source['reversedCache'] = {}
                normalize_source_versions(source, paths_obj, proj_id)
                normalize_source_interpolated48(source, paths_obj, proj_id)
                normalize_source_reversed_cache(source, paths_obj, proj_id)
                if fps_mode == '48' and req_eng and req_eng in (source.get('interpolated48Engines') or {}):
                    source['interpolated48'] = source['interpolated48Engines'][req_eng]

                # Update forced48Engine on target Track 1 clip(s)
                raw_clip_ids = body.get('clipIds')
                clip_id_set = {str(cid) for cid in raw_clip_ids if cid} if isinstance(raw_clip_ids, list) and raw_clip_ids else None
                t1 = (project.get('tracks') or {}).get('track1') or []
                proj_fps = normalize_target_fps(project.get('targetFps'))
                proj_eng = normalize_interpolation_engine(project.get('interpolationEngine'))
                for clip in t1:
                    if not isinstance(clip, dict) or clip.get('sourceId') != source_id:
                        continue
                    if clip_id_set is not None and clip.get('id') not in clip_id_set:
                        continue
                    if fps_mode == '48' and req_eng:
                        if proj_fps == 48 and proj_eng == req_eng:
                            clip.pop('forced48Engine', None)
                        else:
                            clip['forced48Engine'] = req_eng
                    else:
                        if proj_fps == 48 and not is_source_natively_48fps(source):
                            clip['forced48Engine'] = 'keep24'
                        else:
                            clip.pop('forced48Engine', None)

                project['updatedAt'] = iso_now()
                verify_project_sources(project, paths_obj)
                write_project_json_atomic(paths_obj, project)
                return self.send_json(200, {'ok': True, 'project': project, 'source': source})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_scale2k_source(self, proj_id, source_id):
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
            source = next((s for s in (project.get('sources') or []) if s.get('id') == source_id), None)
            if not source:
                return self.send_json(404, {'error': 'Source not found in project'})
            if source.get('mediaType') != 'video':
                return self.send_json(400, {'error': 'Only video sources can be scaled to 2K'})
            refresh_tool_binaries(reprobe_hw=False)
            mode = str(body.get('mode') or '').strip().lower()
            engine = str(body.get('engine') or 'realesrgan').strip().lower()
            job, status = enqueue_scale2k_job(proj_id, paths_obj, source, mode, engine)
            if status == 'conflict':
                return self.send_json(409, {'error': 'A 2K scaling job is already running for this source.'})
            return self.send_json(202, {'job': job})
        except ValueError as exc:
            return self.send_json(400, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_cancel_scale2k_queued(self, proj_id):
        self._drain_request_body()
        cancelled_ids = []
        running_id = None
        now_ts = iso_now()
        with scale2k_jobs_lock:
            for job_id, job in scale2k_jobs.items():
                if not job or job.get('projectId') != proj_id:
                    continue
                st = job.get('status')
                if st == 'running':
                    running_id = job_id
                elif st == 'queued':
                    rt = scale2k_job_runtime.get(job_id)
                    if rt is not None:
                        rt['cancelEvent'].set()
                    job['status'] = 'cancelled'
                    job['completedAt'] = now_ts
                    cancelled_ids.append(job_id)
        return self.send_json(200, {
            'ok': True,
            'cancelledCount': len(cancelled_ids),
            'cancelledIds': cancelled_ids,
            'runningJobId': running_id,
        })

    def _handle_cancel_scale2k_all(self, proj_id):
        self._drain_request_body()
        cancelled_ids = []
        procs_to_stop = []
        now_ts = iso_now()
        with scale2k_jobs_lock:
            for job_id, job in scale2k_jobs.items():
                if not job or job.get('projectId') != proj_id:
                    continue
                if job.get('status') in ('queued', 'running'):
                    rt = scale2k_job_runtime.get(job_id)
                    if rt is not None:
                        rt['cancelEvent'].set()
                        p = rt.get('proc')
                        if p is not None:
                            procs_to_stop.append(p)
                    job['status'] = 'cancelled'
                    job['completedAt'] = now_ts
                    cancelled_ids.append(job_id)
        for p in procs_to_stop:
            _terminate_process_gracefully(p)
        return self.send_json(200, {
            'ok': True,
            'cancelledCount': len(cancelled_ids),
            'cancelledIds': cancelled_ids,
        })

    def _handle_cancel_scale2k(self, proj_id, job_id):
        self._drain_request_body()
        proc_to_stop = None
        with scale2k_jobs_lock:
            job = scale2k_jobs.get(job_id)
            if not job or job.get('projectId') != proj_id:
                return self.send_json(404, {'error': '2K scaling job not found'})
            if job.get('status') not in ('queued', 'running'):
                pub = {k: v for k, v in job.items() if k != 'inputPath'}
                return self.send_json(200, {'ok': True, 'job': copy.deepcopy(pub)})
            rt = scale2k_job_runtime.get(job_id)
            if rt is not None:
                rt['cancelEvent'].set()
                proc_to_stop = rt.get('proc')
            job['status'] = 'cancelled'
            job['completedAt'] = iso_now()
            pub = {k: v for k, v in job.items() if k != 'inputPath'}
        if proc_to_stop is not None:
            _terminate_process_gracefully(proc_to_stop)
        return self.send_json(200, {'ok': True, 'job': copy.deepcopy(pub)})

    def _handle_reverse_source(self, proj_id, source_id):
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
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source = next((s for s in sources_list if s.get('id') == source_id), None)
            if not source:
                return self.send_json(404, {'error': 'Source not found in project'})
            if source.get('mediaType') != 'video':
                return self.send_json(400, {'error': 'Only video sources can be reversed'})
            if not source.get('path') or not os.path.isfile(str(source['path'])):
                return self.send_json(404, {'error': 'Source video file is missing on disk'})
            normalize_source_reversed_cache(source, paths_obj, proj_id)
            req_variant = '48' if str(body.get('variant') or 'orig').strip().lower() == '48' else 'orig'
            req_eng = normalize_interpolation_engine(body.get('engine') or project.get('interpolationEngine')) if req_variant == '48' else None
            job, queued = _enqueue_source_reverse(paths_obj, source, variant=req_variant, engine=req_eng)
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
                if not set_target and normalize_target_fps(project.get('targetFps')) != 48:
                    return self.send_json(400, {
                        'error': 'Switch project to 48 fps first before converting in-use videos to 48 fps.'
                    })

                sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
                source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}
                t1 = (project.get('tracks') or {}).get('track1') or []

                seen_pairs = set()
                in_use_pairs = []
                for clip in t1:
                    if not isinstance(clip, dict):
                        continue
                    sid = clip.get('sourceId')
                    if not sid:
                        continue
                    src = source_map.get(sid)
                    if src and src.get('mediaType') == 'video':
                        clip_forced = normalize_forced_48_engine(clip.get('forced48Engine'))
                        if clip_forced == 'keep24':
                            continue
                        clip_eng = clip_forced or eng
                        pair_key = (sid, clip_eng)
                        if pair_key not in seen_pairs:
                            seen_pairs.add(pair_key)
                            in_use_pairs.append((src, clip_eng))

                # Validate RIFE binary availability if any non-native, uncached source requires RIFE
                needs_rife = any(
                    pair_eng == 'rife'
                    and not is_source_natively_48fps(s)
                    and s.get('path')
                    and os.path.isfile(str(s['path']))
                    and not (
                        os.path.isfile(get_source_48_cache_path(paths_obj, s['id'], 'rife', s))
                        and os.path.getsize(get_source_48_cache_path(paths_obj, s['id'], 'rife', s)) > 0
                    )
                    for s, pair_eng in in_use_pairs
                )
                if needs_rife and not (rife_path and rife_model_dir):
                    refresh_tool_binaries(reprobe_hw=False)
                if needs_rife and not (rife_path and rife_model_dir):
                    return self.send_json(400, {
                        'error': _format_rife_missing_error(for_morph=False)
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

            for src, pair_eng in in_use_pairs:
                if not src.get('path') or not os.path.isfile(str(src['path'])):
                    errors.append('Missing source file on disk: {}'.format(src.get('name') or src.get('id')))
                    continue
                job, queued = _enqueue_source_interpolation(paths_obj, src, pair_eng)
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

    def _handle_generate_ai_morph(self, proj_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
            self._drain_request_body()
            return self.send_json(404 if paths_obj else 400, {'error': 'Project not found' if paths_obj else 'Invalid project id'})

        try:
            body = self.read_json_body() or {}
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}

            clip_a = body.get('clipA') if isinstance(body.get('clipA'), dict) else None
            clip_b = body.get('clipB') if isinstance(body.get('clipB'), dict) else None
            if not clip_a or not clip_b:
                t1 = (project.get('tracks') or {}).get('track1') or []
                from_id = body.get('fromClipId')
                to_id = body.get('toClipId')
                if not clip_a and from_id:
                    clip_a = next((c for c in t1 if c.get('id') == from_id), None)
                if not clip_b and to_id:
                    clip_b = next((c for c in t1 if c.get('id') == to_id), None)
            if not clip_a or not clip_b:
                return self.send_json(400, {'error': 'Adjacent clips clipA and clipB are required'})

            src_a = source_map.get(clip_a.get('sourceId'))
            src_b = source_map.get(clip_b.get('sourceId'))
            if not src_a or not src_b:
                return self.send_json(404, {'error': 'Source metadata not found for adjacent clip(s)'})

            ramp_frames = max(2, min(24, js_round(to_number(body.get('rampFrames'), 8))))
            morph_engine = normalize_morph_engine(body.get('morphEngine'))
            upscale_mode = normalize_morph_upscale_mode(body.get('upscaleMode'))
            target_fps = normalize_target_fps(body.get('targetFps') if body.get('targetFps') is not None else project.get('targetFps'))
            interp_engine = normalize_interpolation_engine(
                body.get('interpolationEngine') if body.get('interpolationEngine') is not None else project.get('interpolationEngine')
            )
            force = bool(body.get('force'))

            meta = _ensure_ai_morph_bridge(
                paths_obj,
                clip_a,
                src_a,
                clip_b,
                src_b,
                ramp_frames,
                target_fps,
                morph_engine=morph_engine,
                upscale_mode=upscale_mode,
                interp_engine=interp_engine,
                force=force,
            )
            return self.send_json(200, meta)
        except ValueError as exc:
            return self.send_json(400, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _handle_promote_ai_morph(self, proj_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Install via: brew install ffmpeg'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
            self._drain_request_body()
            return self.send_json(404 if paths_obj else 400, {'error': 'Project not found' if paths_obj else 'Invalid project id'})

        tmp_dest = None
        try:
            body = self.read_json_body() or {}
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            sources_list = project.get('sources') if isinstance(project.get('sources'), list) else []
            source_map = {s.get('id'): s for s in sources_list if isinstance(s, dict) and s.get('id')}

            clip_a = body.get('clipA') if isinstance(body.get('clipA'), dict) else None
            clip_b = body.get('clipB') if isinstance(body.get('clipB'), dict) else None
            if not clip_a or not clip_b:
                t1 = (project.get('tracks') or {}).get('track1') or []
                from_id = body.get('fromClipId')
                to_id = body.get('toClipId')
                if not clip_a and from_id:
                    clip_a = next((c for c in t1 if c.get('id') == from_id), None)
                if not clip_b and to_id:
                    clip_b = next((c for c in t1 if c.get('id') == to_id), None)
            if not clip_a or not clip_b:
                return self.send_json(400, {'error': 'Adjacent clips clipA and clipB are required'})

            src_a = source_map.get(clip_a.get('sourceId'))
            src_b = source_map.get(clip_b.get('sourceId'))
            if not src_a or not src_b:
                return self.send_json(404, {'error': 'Source metadata not found for adjacent clip(s)'})

            ramp_frames = max(2, min(24, js_round(to_number(body.get('rampFrames'), 8))))
            morph_engine = normalize_morph_engine(body.get('morphEngine'))
            upscale_mode = normalize_morph_upscale_mode(body.get('upscaleMode'))
            target_fps = normalize_target_fps(body.get('targetFps') if body.get('targetFps') is not None else project.get('targetFps'))
            interp_engine = normalize_interpolation_engine(
                body.get('interpolationEngine') if body.get('interpolationEngine') is not None else project.get('interpolationEngine')
            )

            meta = _ensure_ai_morph_bridge(
                paths_obj,
                clip_a,
                src_a,
                clip_b,
                src_b,
                ramp_frames,
                target_fps,
                morph_engine=morph_engine,
                upscale_mode=upscale_mode,
                interp_engine=interp_engine,
                force=False,
            )
            bridge_mp4 = os.path.join(paths_obj['cacheDir'], meta['videoFile'])
            if not os.path.isfile(bridge_mp4) or os.path.getsize(bridge_mp4) == 0:
                raise RuntimeError('Generated AI Morph MP4 is missing')

            tag = '2x' if upscale_mode == 'upscale_2x' else ('sharp' if upscale_mode == 'restore_1x' else 'raw')
            fps_tag = '_48p' if target_fps == 48 else ''
            desired_name = 'ai_morph_{}f_{}{}.mp4'.format(ramp_frames, tag, fps_tag)
            dest_path = get_unique_dest_path(paths_obj['sourcesDir'], desired_name)
            tmp_dest = os.path.join(paths_obj['sourcesDir'], '.tmp_promote_{}_{}.mp4'.format(os.getpid(), secrets.token_hex(4)))

            enc_args = [
                ffmpeg_path, '-y', '-hide_banner', '-loglevel', 'error',
                '-i', bridge_mp4,
                '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-g', '1',
                '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
                '-video_track_timescale', str(target_fps * 1000),
                '-an', tmp_dest,
            ]
            enc_res = _run_cancellable_capture(enc_args, timeout_sec=300)
            if enc_res.returncode != 0 or not os.path.isfile(tmp_dest) or os.path.getsize(tmp_dest) == 0:
                raise RuntimeError(enc_res.stderr.decode('utf-8', errors='replace').strip() or 'Failed encoding promoted AI Morph clip')
            os.replace(tmp_dest, dest_path)
            tmp_dest = None

            new_source = inspect_and_cache_source(paths_obj, proj_id, dest_path, os.path.basename(dest_path), 'copied')
            with project_write_lock:
                fresh = read_project_json(paths_obj) or project
                if not isinstance(fresh.get('sources'), list):
                    fresh['sources'] = []
                fresh['sources'].insert(0, new_source)
                fresh['updatedAt'] = iso_now()
                write_project_json_atomic(paths_obj, fresh)

            return self.send_json(201, {
                'source': new_source,
                'bridgeMeta': meta,
                'rampFrames': ramp_frames,
            })
        except ValueError as exc:
            return self.send_json(400, {'error': str(exc)})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})
        finally:
            if tmp_dest and os.path.exists(tmp_dest):
                try:
                    os.unlink(tmp_dest)
                except Exception:
                    pass

    def _handle_master_upload(self, proj_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj or not os.path.isfile(paths_obj['jsonFile']):
            self._drain_request_body()
            return self.send_json(404 if paths_obj else 400, {'error': 'Project not found' if paths_obj else 'Invalid project id'})

        uploaded_files = []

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
            os.makedirs(MASTER_TMP_UPLOAD_DIR, exist_ok=True)

            def file_factory(original_name):
                leaf = os.path.basename(original_name or 'song')
                safe = sanitize_filename_component(leaf).strip() or 'song'
                dest = os.path.join(MASTER_TMP_UPLOAD_DIR, 'gcut_master_{}_{}'.format(secrets.token_hex(4), safe))
                return dest, open(dest, 'wb')

            uploaded_files = parse_multipart_stream(
                self.rfile, content_type, content_length, file_factory, expected_field=('file', 'files')
            )
            if not uploaded_files:
                return self.send_json(400, {'error': 'No audio or media file uploaded'})

            f0 = uploaded_files[0]
            orig_name = os.path.basename(f0.get('originalname') or f0['path'])
            _, ext = os.path.splitext(orig_name)
            ext_low = ext.lower()
            if ext_low not in ALLOWED_MASTER_UPLOAD_EXTS:
                cleanup_tmp()
                return self.send_json(400, {'error': 'Unsupported song format: {}'.format(ext_low or orig_name)})

            for extra in uploaded_files[1:]:
                try:
                    if extra.get('path') and os.path.exists(extra['path']):
                        os.unlink(extra['path'])
                except Exception:
                    pass

            upload_id = generate_id('mup', 6)
            norm_fmt = ext_low.lstrip('.')
            if norm_fmt not in ALLOWED_MASTER_FORMATS:
                norm_fmt = 'm4a'
            size_bytes = os.path.getsize(f0['path'])
            with master_uploads_lock:
                master_uploads[upload_id] = {
                    'id': upload_id,
                    'projectId': paths_obj['id'],
                    'path': f0['path'],
                    'filename': orig_name,
                    'format': norm_fmt,
                    'sizeBytes': size_bytes,
                    'createdAt': iso_now(),
                }
            return self.send_json(200, {
                'ok': True,
                'uploadId': upload_id,
                'filename': orig_name,
                'format': norm_fmt,
                'sizeBytes': size_bytes,
            })
        except Exception as exc:
            cleanup_tmp()
            return self.send_json(500, {'error': str(exc)})

    def _handle_master_start(self, proj_id):
        if not ffmpeg_path:
            self._drain_request_body()
            return self.send_json(400, {'error': 'FFmpeg not found. Open Tools Setup to register static FFmpeg first.'})
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})

        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

        try:
            project = read_project_json(paths_obj)
            if not project:
                return self.send_json(404, {'error': 'Project not found'})
            ensure_project_dirs(paths_obj)

            job_id = generate_id('mst', 6)
            job_dir = os.path.join(paths_obj['cacheDir'], 'master_' + job_id)
            os.makedirs(job_dir, exist_ok=True)

            source_id = str(body.get('sourceId') or '').strip() or None
            upload_id = str(body.get('uploadId') or '').strip() or None
            input_path = None
            input_name = None
            input_media_type = 'audio'

            if source_id:
                src = next((s for s in (project.get('sources') or []) if isinstance(s, dict) and s.get('id') == source_id), None)
                if not src:
                    return self.send_json(404, {'error': 'Selected source was not found in project'})
                if not src.get('hasAudio'):
                    return self.send_json(400, {'error': 'Selected clip has no audio stream to master'})
                if not src.get('path') or not os.path.isfile(str(src['path'])):
                    return self.send_json(404, {'error': 'Source file is missing on disk'})
                input_path = str(src['path'])
                input_name = str(src.get('name') or os.path.basename(input_path))
                input_media_type = str(src.get('mediaType') or 'audio')
            elif upload_id:
                with master_uploads_lock:
                    up = master_uploads.get(upload_id)
                if not up or up.get('projectId') != paths_obj['id']:
                    return self.send_json(404, {'error': 'Uploaded song session not found or expired'})
                if not os.path.isfile(up['path']):
                    return self.send_json(404, {'error': 'Uploaded song file is no longer on disk'})
                input_name = up['filename']
                _, ext = os.path.splitext(input_name)
                copied_in = os.path.join(job_dir, 'uploaded_input{}'.format(ext.lower() or '.audio'))
                shutil.copy2(up['path'], copied_in)
                input_path = copied_in
                input_media_type = 'video' if ext.lower() in VIDEO_EXTENSIONS else 'audio'
            else:
                return self.send_json(400, {'error': 'Provide either sourceId or uploadId'})

            hw = detect_host_hardware()
            reg_tools = build_tool_registry_snapshot(run_live_verify=False).get('tools', {})
            use_stems = bool(body.get('useStems'))
            demucs_path = None
            if use_stems:
                d_entry = reg_tools.get('demucs') or {}
                if not d_entry.get('verified') or not d_entry.get('path') or not os.path.exists(str(d_entry['path'])):
                    return self.send_json(400, {
                        'error': 'Stem Separation requires a verified Demucs CLI tool in Tools Setup.'
                    })
                if d_entry.get('isAppBundle') or str(d_entry['path']).lower().endswith('.app'):
                    return self.send_json(400, {
                        'error': 'Registered stem tool is a GUI .app bundle; register CLI demucs or demucs-mlx for in-app stems.'
                    })
                demucs_path = str(d_entry['path'])

            use_matchering = bool(body.get('useMatchering'))
            matchering_path = None
            ref_path = None
            if use_matchering:
                m_entry = reg_tools.get('matchering') or {}
                if not m_entry.get('verified') or not m_entry.get('path') or not os.path.exists(str(m_entry['path'])):
                    return self.send_json(400, {
                        'error': 'Matchering requires a verified Matchering CLI tool in Tools Setup.'
                    })
                matchering_path = str(m_entry['path'])
                ref_sid = str(body.get('referenceSourceId') or '').strip()
                if ref_sid:
                    ref_src = next((s for s in (project.get('sources') or []) if isinstance(s, dict) and s.get('id') == ref_sid), None)
                    if ref_src and ref_src.get('path') and os.path.isfile(str(ref_src['path'])):
                        ref_path = str(ref_src['path'])
                elif body.get('referencePath') and os.path.isfile(str(body.get('referencePath'))):
                    ref_path = str(body.get('referencePath'))
                if not ref_path:
                    return self.send_json(400, {'error': 'Matchering requires selecting a valid reference track in the project'})

            raw_fmt = str(body.get('targetFormat') or '').strip().lower()
            if raw_fmt not in ALLOWED_MASTER_FORMATS:
                _, orig_ext = os.path.splitext(input_name or '')
                cand_fmt = orig_ext.lower().lstrip('.')
                raw_fmt = cand_fmt if cand_fmt in ALLOWED_MASTER_FORMATS else 'm4a'

            settings = normalize_master_settings(body.get('settings'), preset_name=body.get('preset'))
            stem_gains = normalize_stem_gains(body.get('stemGains'))

            proj_q = urllib.parse.quote(paths_obj['id'], safe='')
            job_q = urllib.parse.quote(job_id, safe='')
            job = {
                'id': job_id,
                'projectId': paths_obj['id'],
                'status': 'running',
                'stage': 'stage1_decode',
                'stageLabel': 'Queued for mastering...',
                'percent': 2,
                'inputName': input_name,
                'inputSourceId': source_id,
                'inputMediaType': input_media_type,
                'targetFormat': raw_fmt,
                'settings': settings,
                'useStems': use_stems,
                'stemGains': stem_gains,
                'useMatchering': use_matchering,
                'demucsArgsUsed': None,
                'hardware': hw,
                'metrics': {'before': None, 'after': None},
                'warnings': [],
                'originalAudioUrl': '/api/projects/{}/master/{}/audio/original'.format(proj_q, job_q),
                'masteredAudioUrl': None,
                'originalPeaksUrl': None,
                'masteredPeaksUrl': None,
                'downloadUrl': None,
                'error': None,
                'startedAt': iso_now(),
                'completedAt': None,
            }
            with master_jobs_lock:
                master_jobs[job_id] = job
                job_copy = copy.deepcopy(job)

            plan = {
                'pathsObj': paths_obj,
                'jobDir': job_dir,
                'inputPath': input_path,
                'inputName': input_name,
                'targetFormat': raw_fmt,
                'settings': settings,
                'useStems': use_stems,
                'stemGains': stem_gains,
                'demucsPath': demucs_path,
                'useMatchering': use_matchering,
                'matcheringPath': matchering_path,
                'referencePath': ref_path,
                'hardware': hw,
            }
            t = threading.Thread(target=_run_master_pipeline_worker, args=(job_id, plan), daemon=True)
            t.start()
            return self.send_json(202, {'job': job_copy})
        except Exception as exc:
            return self.send_json(500, {'error': str(exc)})

    def _public_master_job_view(self, job):
        out = copy.deepcopy(job)
        for priv_key in ('stage4WavPath', 'origPreviewPath', 'mastPreviewPath'):
            out.pop(priv_key, None)
        return out

    def _handle_master_get_job(self, proj_id, job_id, head_only=False):
        with master_jobs_lock:
            raw_job = master_jobs.get(job_id)
            job = self._public_master_job_view(raw_job) if raw_job else None
        if not job or job.get('projectId') != proj_id:
            return self.send_json(404, {'error': 'Mastering job not found'}, head_only=head_only)
        return self.send_json(200, {'job': job}, head_only=head_only)

    def _handle_master_stream_audio(self, proj_id, job_id, variant, head_only=False):
        with master_jobs_lock:
            job = copy.deepcopy(master_jobs.get(job_id))
        if not job or job.get('projectId') != proj_id:
            return self.send_text(404, 'Mastering job not found', head_only=head_only)
        var = str(variant or '').strip().lower()
        if var == 'original':
            target = job.get('origPreviewPath')
        elif var == 'mastered':
            target = job.get('mastPreviewPath')
        else:
            return self.send_text(400, 'Variant must be original or mastered', head_only=head_only)
        if not target or not os.path.isfile(str(target)):
            return self.send_text(404, 'Master preview audio not ready yet', head_only=head_only)
        return self._send_range_media_file(str(target), content_type='audio/wav', head_only=head_only)

    def _handle_master_download(self, proj_id, job_id, query=None, head_only=False):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            return self.send_text(400, 'Invalid project id', head_only=head_only)
        with master_jobs_lock:
            job = copy.deepcopy(master_jobs.get(job_id))
        if not job or job.get('projectId') != paths_obj['id']:
            return self.send_text(404, 'Mastering job not found', head_only=head_only)
        if job.get('status') != 'completed' or not job.get('stage4WavPath') or not os.path.isfile(str(job['stage4WavPath'])):
            return self.send_text(400, 'Mastered output is not ready yet', head_only=head_only)

        req_fmt = ((query or {}).get('format') or [job.get('targetFormat') or 'm4a'])[0].strip().lower()
        if req_fmt not in ALLOWED_MASTER_FORMATS:
            req_fmt = 'm4a'
        job_dir = os.path.dirname(str(job['stage4WavPath']))
        out_path = os.path.join(job_dir, 'mastered_out.{}'.format(req_fmt))
        try:
            if not os.path.isfile(out_path):
                _encode_mastered_audio_file(str(job['stage4WavPath']), out_path, req_fmt)
        except Exception as exc:
            return self.send_text(500, str(exc), head_only=head_only)

        stem = sanitize_filename_component(os.path.splitext(job.get('inputName') or 'song')[0]).strip() or 'song'
        dl_name = '{}_mastered.{}'.format(stem, req_fmt)
        return self.send_file_response(
            out_path,
            content_type=get_mime_type_for_ext('.' + req_fmt),
            download_name=dl_name,
            no_store=True,
            head_only=head_only,
        )

    def _handle_master_apply(self, proj_id, job_id):
        paths_obj = get_project_paths(proj_id)
        if not paths_obj:
            self._drain_request_body()
            return self.send_json(400, {'error': 'Invalid project id'})
        try:
            body = self.read_json_body()
            if not isinstance(body, dict):
                body = {}
        except Exception as exc:
            return self.send_json(400, {'error': str(exc)})

        with master_jobs_lock:
            job = copy.deepcopy(master_jobs.get(job_id))
        if not job or job.get('projectId') != paths_obj['id']:
            return self.send_json(404, {'error': 'Mastering job not found'})
        if job.get('status') != 'completed' or not job.get('stage4WavPath') or not os.path.isfile(str(job['stage4WavPath'])):
            return self.send_json(400, {'error': 'Mastering job is not completed yet'})

        mode = str(body.get('mode') or 'add_source').strip().lower()
        if mode not in ('add_source', 'replace_timeline_audio', 'mux_video'):
            return self.send_json(400, {'error': 'mode must be add_source, replace_timeline_audio, or mux_video'})

        req_fmt = str(body.get('format') or job.get('targetFormat') or 'm4a').strip().lower()
        if req_fmt not in ALLOWED_MASTER_FORMATS:
            req_fmt = 'm4a'

        try:
            ensure_project_dirs(paths_obj)
            stem = sanitize_filename_component(os.path.splitext(job.get('inputName') or 'song')[0]).strip() or 'song'
            desired_aud_name = '{}_mastered.{}'.format(stem, req_fmt)
            dest_aud_path = get_unique_dest_path(paths_obj['sourcesDir'], desired_aud_name)
            _encode_mastered_audio_file(str(job['stage4WavPath']), dest_aud_path, req_fmt)
            audio_source = inspect_and_cache_source(
                paths_obj, paths_obj['id'], dest_aud_path, os.path.basename(dest_aud_path), 'copied'
            )

            mux_source = None
            encoder_used = 'copy'
            if mode == 'mux_video':
                project_snap = read_project_json(paths_obj)
                if not project_snap:
                    return self.send_json(404, {'error': 'Project not found'})
                v_sid = str(body.get('videoSourceId') or job.get('inputSourceId') or '').strip()
                v_src = next((
                    s for s in (project_snap.get('sources') or [])
                    if isinstance(s, dict) and s.get('id') == v_sid and s.get('mediaType') == 'video'
                ), None)
                if not v_src or not v_src.get('path') or not os.path.isfile(str(v_src['path'])):
                    return self.send_json(400, {'error': 'Mux Video requires a valid video source in the project'})
                v_stem = sanitize_filename_component(os.path.splitext(v_src.get('name') or 'video')[0]).strip() or 'video'
                dest_mp4_path = get_unique_dest_path(paths_obj['sourcesDir'], '{}_mastered.mp4'.format(v_stem))
                reencode = bool(body.get('reencode'))
                req_codec = 'h265' if str(body.get('codec') or '').lower() == 'h265' else 'h264'
                hw_snap = get_hw_support_snapshot()

                def build_reencode_args():
                    if req_codec == 'h265' and hw_snap.get('hevc_videotoolbox'):
                        return (['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-q:v', '85', '-tag:v', 'hvc1'], 'hevc_videotoolbox')
                    if req_codec == 'h264' and hw_snap.get('h264_videotoolbox'):
                        return (['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-q:v', '85'], 'h264_videotoolbox')
                    return (['-c:v', 'libx264', '-preset', 'medium', '-crf', '16'], 'libx264')

                mux_done = False
                if not reencode:
                    copy_cmd = [
                        ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-y',
                        '-i', str(v_src['path']), '-i', dest_aud_path,
                        '-map', '0:v:0', '-map', '1:a:0',
                        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
                        '-shortest', '-movflags', '+faststart', dest_mp4_path,
                    ]
                    cres = subprocess.run(copy_cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600, check=False)
                    if cres.returncode == 0 and os.path.isfile(dest_mp4_path) and os.path.getsize(dest_mp4_path) > 0:
                        mux_done = True
                        encoder_used = 'copy'
                    elif os.path.exists(dest_mp4_path):
                        try:
                            os.unlink(dest_mp4_path)
                        except Exception:
                            pass

                if not mux_done:
                    v_args, encoder_used = build_reencode_args()
                    re_cmd = [
                        ffmpeg_path, '-hide_banner', '-loglevel', 'error', '-y',
                        '-i', str(v_src['path']), '-i', dest_aud_path,
                        '-map', '0:v:0', '-map', '1:a:0',
                    ] + v_args + ['-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', dest_mp4_path]
                    _run_ffmpeg_master_cmd(re_cmd[1:])

                mux_source = inspect_and_cache_source(
                    paths_obj, paths_obj['id'], dest_mp4_path, os.path.basename(dest_mp4_path), 'copied'
                )

            with project_write_lock:
                project = read_project_json(paths_obj)
                if not project:
                    return self.send_json(404, {'error': 'Project not found'})
                normalize_project_data(project)
                project.setdefault('sources', []).append(audio_source)
                if mux_source:
                    project['sources'].append(mux_source)

                if mode == 'replace_timeline_audio':
                    tracks = project.setdefault('tracks', {})
                    target_clip_id = str(body.get('targetClipId') or '').strip()
                    max_aud_frames = max(1, js_round((audio_source.get('durationSec') or 1.0) * FPS))
                    replaced = False

                    for tk in AUDIO_TRACK_KEYS:
                        for c in (tracks.get(tk) or []):
                            if isinstance(c, dict) and ((target_clip_id and c.get('id') == target_clip_id) or (not target_clip_id and job.get('inputSourceId') and c.get('sourceId') == job['inputSourceId'])):
                                c['sourceId'] = audio_source['id']
                                c['inFrame'] = min(max(0, js_round(c.get('inFrame', 0))), max_aud_frames - 1)
                                c['outFrame'] = min(max(c['inFrame'] + 1, js_round(c.get('outFrame', max_aud_frames))), max_aud_frames)
                                replaced = True

                    if not replaced:
                        v_targets = [
                            c for c in (tracks.get('track1') or [])
                            if isinstance(c, dict) and ((target_clip_id and c.get('id') == target_clip_id) or (not target_clip_id and job.get('inputSourceId') and c.get('sourceId') == job['inputSourceId']))
                        ]
                        t0 = tracks.setdefault('track0', [])
                        for vc in v_targets:
                            existing_a0 = next((c for c in t0 if isinstance(c, dict) and c.get('linkedVideoClipId') == vc.get('id')), None)
                            if existing_a0:
                                existing_a0['sourceId'] = audio_source['id']
                                existing_a0['inFrame'] = min(max(0, js_round(existing_a0.get('inFrame', 0))), max_aud_frames - 1)
                                existing_a0['outFrame'] = min(max(existing_a0['inFrame'] + 1, js_round(existing_a0.get('outFrame', max_aud_frames))), max_aud_frames)
                            else:
                                in_f = min(max(0, js_round(vc.get('inFrame', 0))), max_aud_frames - 1)
                                out_f = min(max(in_f + 1, js_round(vc.get('outFrame', max_aud_frames))), max_aud_frames)
                                t0.append({
                                    'id': generate_id('clip', 6),
                                    'sourceId': audio_source['id'],
                                    'inFrame': in_f,
                                    'outFrame': out_f,
                                    'timelineStartFrame': max(0, js_round(vc.get('timelineStartFrame', 0))),
                                    'linkedVideoClipId': vc.get('id'),
                                    'volume': to_number(vc.get('volume'), 1.0),
                                    'speed': to_number(vc.get('speed'), 1.0),
                                    'reversed': bool(vc.get('reversed')),
                                    'mirrored': bool(vc.get('mirrored')),
                                    'fadeInSec': 0.0,
                                    'fadeOutSec': 0.0,
                                    'muted': False,
                                })
                            replaced = True

                    if not replaced:
                        # Place mastered song on first free manual audio track (A1-A3) at frame 0
                        placed_track = None
                        for tk in MANUAL_AUDIO_TRACK_KEYS:
                            lane = tracks.setdefault(tk, [])
                            overlaps = any(
                                isinstance(c, dict) and js_round(c.get('timelineStartFrame', 0)) < max_aud_frames
                                and (js_round(c.get('timelineStartFrame', 0)) + max(1, js_round((c.get('outFrame', 1) - c.get('inFrame', 0)) / max(0.05, to_number(c.get('speed'), 1.0))))) > 0
                                for c in lane
                            )
                            if not overlaps:
                                placed_track = tk
                                break
                        if not placed_track:
                            placed_track = MANUAL_AUDIO_TRACK_KEYS[0]
                        tracks[placed_track].append({
                            'id': generate_id('clip', 6),
                            'sourceId': audio_source['id'],
                            'inFrame': 0,
                            'outFrame': max_aud_frames,
                            'timelineStartFrame': 0,
                            'volume': 1.0,
                            'speed': 1.0,
                            'reversed': False,
                            'mirrored': False,
                            'fadeInSec': 0.0,
                            'fadeOutSec': 0.0,
                            'muted': False,
                        })

                project['updatedAt'] = iso_now()
                normalize_project_data(project)
                verify_project_sources(project, paths_obj)
                write_project_json_atomic(paths_obj, project)

            return self.send_json(200, {
                'ok': True,
                'mode': mode,
                'source': mux_source or audio_source,
                'audioSource': audio_source,
                'encoderUsed': encoder_used,
                'project': project,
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
    _restore_stashed_local_tools_if_missing()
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
