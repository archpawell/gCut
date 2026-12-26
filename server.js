'use strict';

const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { spawn, execFile, execFileSync } = require('child_process');

const app = express();
const PORT = Number(process.env.PORT) || 3456;
const FPS = 24;
const SAMPLE_RATE = 48000;
const MAX_IMPORT_BATCH = 10;
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.png', '.wav', '.mp3', '.m4a']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv']);
const IMAGE_EXTENSIONS = new Set(['.png']);
const AUDIO_FX_FFMPEG_MAP = {
  // 1. Devices & Speakers
  headphones_bleed: 'highpass=f=1350:p=2,lowpass=f=7500:p=1,equalizer=f=3400:width_type=q:w=1.8:g=6,pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1,volume=0.58',
  cell_phone: 'highpass=f=360:p=2,lowpass=f=4600:p=2,equalizer=f=1850:width_type=q:w=1.4:g=5.5,acompressor=threshold=0.14:ratio=4:attack=8:release=80:makeup=1.35,volume=0.95',
  phone_call: 'highpass=f=320:p=2,lowpass=f=3100:p=2,equalizer=f=1200:width_type=q:w=1.2:g=4,acompressor=threshold=0.12:ratio=5:attack=6:release=70:makeup=1.4,acrusher=bits=10:mode=log:aa=1:samples=2:mix=0.25',
  walkie_talkie: 'highpass=f=520:p=2,lowpass=f=2600:p=2,equalizer=f=1500:width_type=q:w=1.6:g=7,acompressor=threshold=0.08:ratio=8:attack=4:release=60:makeup=1.8,acrusher=bits=7:mode=log:aa=1:samples=3:mix=0.45,alimiter=limit=0.85',
  megaphone: 'highpass=f=680:p=2,lowpass=f=3400:p=2,equalizer=f=1900:width_type=q:w=1.5:g=8,acompressor=threshold=0.09:ratio=7:attack=5:release=70:makeup=1.7,aecho=0.8:0.75:95:0.32,alimiter=limit=0.88',
  old_tv: 'highpass=f=380:p=2,lowpass=f=3500:p=2,equalizer=f=950:width_type=q:w=1.1:g=4,vibrato=f=3.2:d=0.08,acrusher=bits=11:mode=log:aa=1:samples=2:mix=0.2',
  car_stereo_outside: 'lowpass=f=260:p=2,equalizer=f=75:width_type=q:w=1.0:g=6.5,volume=0.88',
  // 2. Obstacles, Distance & Environments
  underwater: 'lowpass=f=400:p=2,equalizer=f=190:width_type=q:w=1.3:g=3.5,aphaser=in_gain=0.7:out_gain=0.85:delay=3.5:decay=0.55:speed=0.45:type=t,volume=0.92',
  behind_door: 'lowpass=f=430:p=2,highpass=f=65:p=1,equalizer=f=240:width_type=q:w=1.1:g=2.5,volume=0.75',
  inside_helmet: 'highpass=f=180:p=1,lowpass=f=3200:p=2,equalizer=f=820:width_type=q:w=2.4:g=6,aecho=0.85:0.7:18|32:0.28|0.18,acompressor=threshold=0.14:ratio=3.5:attack=10:release=90:makeup=1.25',
  far_away: 'highpass=f=240:p=1,lowpass=f=2400:p=1,aecho=0.85:0.7:145:0.22,volume=0.55',
  club_outside: 'lowpass=f=280:p=2,equalizer=f=70:width_type=q:w=0.9:g=7,aecho=0.8:0.75:65|125:0.35|0.2,volume=0.82',
  // 3. Echo & Space (Reverb / Delay)
  small_room: 'aecho=0.85:0.8:22|43|68:0.36|0.26|0.16,equalizer=f=2600:width_type=q:w=1.2:g=2.5',
  hall_cathedral: 'aecho=0.8:0.85:60|125|210|320:0.45|0.36|0.26|0.18,lowpass=f=6500:p=1',
  cave_tunnel: 'lowpass=f=3600:p=1,aecho=0.78:0.86:95|215|360|520:0.52|0.38|0.26|0.16',
  canyon_echo: 'aecho=0.85:0.88:320|640|960:0.55|0.35|0.2',
  slapback_echo: 'aecho=0.88:0.85:115:0.42',
  // 4. Character, Mood & Stylized FX
  dream_flashback: 'lowpass=f=4800:p=1,aphaser=in_gain=0.75:out_gain=0.85:delay=2.5:decay=0.4:speed=0.6:type=t,aecho=0.8:0.88:75|165|270:0.44|0.32|0.22',
  ringing_ears: 'lowpass=f=320:p=2,equalizer=f=180:width_type=q:w=1.2:g=3,aecho=0.8:0.82:55|135:0.32|0.2,volume=0.72',
  robot_cyborg: 'flanger=delay=5:depth=2.5:regen=65:width=85:speed=0.8:shape=sinusoidal,aecho=0.8:0.85:12|24:0.55|0.35,equalizer=f=1600:width_type=q:w=1.8:g=4',
  deep_voice: 'asetrate=48000*0.7937,aresample=48000,atempo=1.2599',
  high_voice: 'asetrate=48000*1.3348,aresample=48000,atempo=0.7492',
  ghost_ethereal: 'highpass=f=480:p=1,aphaser=in_gain=0.7:out_gain=0.85:delay=3.0:decay=0.5:speed=0.55:type=t,aecho=0.75:0.88:90|195|330:0.48|0.35|0.22',
  lofi_vhs: 'highpass=f=110:p=1,lowpass=f=4200:p=1,vibrato=f=1.8:d=0.14,acrusher=bits=10:mode=log:aa=1:samples=2:mix=0.22',
};

function normalizeAudioFxList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!AUDIO_FX_FFMPEG_MAP[id] || seen.has(id)) continue;
    const num = Number(item.mix);
    const mix = Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : 100;
    if (mix <= 0) continue;
    seen.add(id);
    out.push({ id, mix });
    if (out.length >= 6) break;
  }
  return out;
}

function appendAudioFxFilterChain(inPad, preParts, audioFxList, postParts, outPad, tagPrefix, filterLines) {
  if (!audioFxList || audioFxList.length === 0) {
    filterLines.push(`${inPad}${[...preParts, ...postParts].join(',')}${outPad}`);
    return;
  }
  if (audioFxList.every((fx) => fx.mix >= 99)) {
    const chain = [...preParts];
    for (const fx of audioFxList) {
      const expr = AUDIO_FX_FFMPEG_MAP[fx.id];
      if (expr) {
        chain.push(expr, 'aformat=sample_fmts=fltp:channel_layouts=stereo');
      }
    }
    chain.push(...postParts);
    filterLines.push(`${inPad}${chain.join(',')}${outPad}`);
    return;
  }
  let curPad = `[${tagPrefix}__pre]`;
  filterLines.push(`${inPad}${preParts.join(',')}${curPad}`);
  audioFxList.forEach((fx, k) => {
    const expr = AUDIO_FX_FFMPEG_MAP[fx.id];
    if (!expr) return;
    const mix = Math.max(1, Math.min(100, Math.round(Number(fx.mix) || 100)));
    const nxtPad = `[${tagPrefix}__s${k}]`;
    if (mix >= 99) {
      filterLines.push(`${curPad}${expr},aformat=sample_fmts=fltp:channel_layouts=stereo${nxtPad}`);
    } else {
      const w = mix / 100;
      const d = 1 - w;
      const p = `${tagPrefix}_${k}`;
      filterLines.push(`${curPad}asplit=2[${p}_d][${p}_w]`);
      filterLines.push(`[${p}_d]volume=${d.toFixed(3)}[${p}_d2]`);
      filterLines.push(`[${p}_w]${expr},aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${w.toFixed(3)}[${p}_w2]`);
      filterLines.push(`[${p}_d2][${p}_w2]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,aformat=sample_fmts=fltp:channel_layouts=stereo${nxtPad}`);
    }
    curPad = nxtPad;
  });
  if (postParts.length > 0) filterLines.push(`${curPad}${postParts.join(',')}${outPad}`);
  else filterLines.push(`${curPad}anull${outPad}`);
}

const MANUAL_AUDIO_TRACK_KEYS = ['track2', 'track3', 'track4'];
const AUDIO_TRACK_KEYS = ['track0', 'track2', 'track3', 'track4'];
const ALL_TRACK_KEYS = ['track1', 'track0', 'track2', 'track3', 'track4'];
const FADE_TRANSITIONS = new Set(['fade_black', 'fade_white']);
const TIMELINE_START_ID = '__TIMELINE_START__';
const TIMELINE_END_ID = '__TIMELINE_END__';
const SLIDE_TRANSITIONS = new Set(['slide_left', 'slide_right', 'slide_up', 'slide_down']);
const WHIP_TRANSITIONS = new Set(['whip_left', 'whip_right', 'whip_up', 'whip_down']);
const ZOOM_TRANSITIONS = new Set(['zoom_in', 'zoom_out']);
const XFADE_TRANSITIONS_MAP = {
  dissolve: 'fade',
  circle_open: 'circleopen',
  circle_close: 'circleclose',
  radial: 'radial',
  pixelize: 'pixelize',
  squeeze: 'squeezeh',
};
const OVERLAP_TRANSITIONS = new Set([
  ...SLIDE_TRANSITIONS,
  ...WHIP_TRANSITIONS,
  ...ZOOM_TRANSITIONS,
  'glitch',
  ...Object.keys(XFADE_TRANSITIONS_MAP),
]);
const ALLOWED_TRACK_TRANSITIONS = new Set([
  'transform',
  'fast_forward',
  'fast_backward',
  'ai_morph',
  ...FADE_TRANSITIONS,
  ...OVERLAP_TRANSITIONS,
]);
const ALLOWED_MORPH_ENGINES = new Set(['auto', 'rife', 'ffmpeg']);
const ALLOWED_MORPH_UPSCALE_MODES = new Set(['none', 'restore_1x', 'upscale_2x']);
const AI_MORPH_CACHE_SCHEMA = 'ai_morph_v2';
const ALLOWED_VIDEO_FILTERS = new Set([
  'fog', 'sepia', 'bw',
  'shake', 'halo', 'chromatic', 'vhs', 'retro_dv', 'film_grain',
  'vignette', 'blur', 'blur_io', 'light_leak', 'film_dust', 'strobe',
]);
const ALLOWED_TARGET_FPS = new Set([24, 48]);
const ALLOWED_INTERP_ENGINES = new Set(['ffmpeg', 'rife']);
const ALLOWED_FORCED_48_MODES = new Set(['ffmpeg', 'rife', 'keep24']);
const DEFAULT_RIFE_CHUNK_FRAMES = 72;
const EXPORT_CHUNK_CACHE_SCHEMA = 1;
const DEFAULT_EXPORT_CHUNK_SECONDS = 300;
const DEFAULT_EXPORT_CHUNK_MAX_CLIPS = 30;
const VERSION_FILE = path.join(__dirname, 'version.json');
const REMOTE_VERSION_URL = 'https://raw.githubusercontent.com/archpawell/gCut/main/version.json';
const TOOL_SLOTS = [
  'ffmpeg', 'ffprobe', 'demucs', 'matchering', 'vst3_dir', 'au_dir',
  'realesrgan', 'realcugan', 'waifu2x', 'mpv_shaders', 'apple_metalfx',
];
const UPSCALER_SLOTS = ['realesrgan', 'realcugan', 'waifu2x', 'mpv_shaders', 'apple_metalfx'];
const SCALE2K_W = 2560;
const SCALE2K_H = 1440;
const scale2kJobs = new Map();
const scale2kJobRuntime = new Map();
const scale2kQueue = [];
let scale2kWorkerRunning = false;
const TOOL_ARCHIVE_EXTS = new Set(['.zip', '.7z', '.tar', '.gz', '.tgz', '.xz', '.bz2', '.dmg']);
const ALLOWED_MASTER_FORMATS = new Set(['m4a', 'mp3', 'wav']);
const ALLOWED_MASTER_UPLOAD_EXTS = new Set(['.m4a', '.mp3', '.wav', '.mp4', '.mov', '.mkv', '.aac', '.flac', '.ogg']);
const TOOL_TMP_UPLOAD_DIR = path.join(os.tmpdir(), 'gcut_tool_uploads');
const MASTER_TMP_UPLOAD_DIR = path.join(os.tmpdir(), 'gcut_master_uploads');
const masterJobs = new Map();
const masterUploads = new Map();
const aiMorphInflight = new Map();

const MONTAGE_ROOT = path.join(os.homedir(), 'Documents', 'MontageStudio');
const PROJECTS_ROOT = path.join(MONTAGE_ROOT, 'projects');
const PROJECT_TAGS_FILE = path.join(MONTAGE_ROOT, 'project_tags.json');
const CUSTOM_FONTS_DIR = path.join(MONTAGE_ROOT, 'fonts');
const CUSTOM_LUTS_DIR = path.join(MONTAGE_ROOT, 'luts');
const CUSTOM_LUTS_BLENDED_DIR = path.join(CUSTOM_LUTS_DIR, '.blended');
const MAX_CUSTOM_LUT_BYTES = 16 * 1024 * 1024;
const RE_SAFE_LUT_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._() +-]{0,95}\.cube$/i;
const RESERVED_PROJECT_TAGS = new Set(['all', 'no tag']);
const MAX_PROJECT_TAG_LEN = 32;
const MAX_TAGS_PER_PROJECT = 20;
const MAX_CATALOG_TAGS = 100;

function normalizeSingleProjectTag(rawTag) {
  if (typeof rawTag !== 'string') return '';
  let cleaned = rawTag.replace(/\s+/g, ' ').trim();
  if (cleaned.length > MAX_PROJECT_TAG_LEN) cleaned = cleaned.slice(0, MAX_PROJECT_TAG_LEN).trim();
  if (!cleaned || RESERVED_PROJECT_TAGS.has(cleaned.toLowerCase())) return '';
  return cleaned;
}

function normalizeProjectTags(rawTags, maxCount = MAX_TAGS_PER_PROJECT) {
  if (!Array.isArray(rawTags)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawTags) {
    const tag = normalizeSingleProjectTag(item);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= maxCount) break;
  }
  return out;
}

function loadProjectTagsCatalog() {
  if (!fs.existsSync(PROJECT_TAGS_FILE)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(PROJECT_TAGS_FILE, 'utf8'));
    const raw = data && typeof data === 'object' && Array.isArray(data.tags)
      ? data.tags
      : Array.isArray(data)
        ? data
        : [];
    const tags = normalizeProjectTags(raw, MAX_CATALOG_TAGS);
    tags.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    return tags;
  } catch {
    return [];
  }
}

function saveProjectTagsCatalogAtomic(tags) {
  fs.mkdirSync(MONTAGE_ROOT, { recursive: true });
  const cleaned = normalizeProjectTags(tags, MAX_CATALOG_TAGS);
  cleaned.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const tmpFile = `${PROJECT_TAGS_FILE}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpFile, JSON.stringify({ tags: cleaned }, null, 2), 'utf8');
  fs.renameSync(tmpFile, PROJECT_TAGS_FILE);
  return cleaned;
}

function registerProjectTags(tags) {
  const incoming = normalizeProjectTags(tags, MAX_CATALOG_TAGS);
  if (incoming.length === 0) return loadProjectTagsCatalog();
  const existing = loadProjectTagsCatalog();
  const seen = new Set(existing.map((t) => t.toLowerCase()));
  let changed = false;
  for (const tag of incoming) {
    if (!seen.has(tag.toLowerCase()) && existing.length < MAX_CATALOG_TAGS) {
      existing.push(tag);
      seen.add(tag.toLowerCase());
      changed = true;
    }
  }
  return changed ? saveProjectTagsCatalogAtomic(existing) : existing;
}

function getAllAvailableTags(projList = []) {
  const combined = loadProjectTagsCatalog();
  const seen = new Set(combined.map((t) => t.toLowerCase()));
  for (const p of Array.isArray(projList) ? projList : []) {
    for (const tag of normalizeProjectTags(p?.tags)) {
      if (!seen.has(tag.toLowerCase())) {
        combined.push(tag);
        seen.add(tag.toLowerCase());
      }
    }
  }
  combined.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return combined;
}
const ALLOWED_TEXT_TEMPLATES = new Set(['act_center', 'lower_third', 'credits_scroll', 'end_card', 'custom']);
const ALLOWED_TEXT_ANIMS = new Set([
  'none', 'fade', 'slide_left', 'slide_right', 'slide_up', 'slide_down',
  'wipe', 'blur_fade', 'zoom_in', 'zoom_out', 'pop', 'credits_scroll',
  'typewriter', 'tracking_expand',
]);
const KINETIC_TEXT_ANIMS = new Set(['typewriter', 'tracking_expand']);
const ALLOWED_TEXT_LAYERS = new Set(['above_fx', 'under_fx']);
const ALLOWED_TEXT_ALIGNS = new Set(['left', 'center', 'right']);
const ALLOWED_CUSTOM_FONT_EXTS = new Set(['.ttf', '.otf', '.woff2', '.woff']);
const MAX_CUSTOM_FONT_BYTES = 12 * 1024 * 1024;
const RE_SAFE_TEXT_ASSET_HASH = /^txta_[0-9a-f]{8,32}$/;
const DOWNLOADS_DIR = path.join(os.homedir(), 'Downloads');

const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_CSRF_TOKEN = crypto.randomBytes(32).toString('base64url');
const ALLOWED_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

function extractHostOnly(rawHost) {
  const h = String(rawHost || '').trim();
  if (!h) return '';
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end === -1 ? '' : h.slice(1, end).toLowerCase();
  }
  const parts = h.split(':');
  return parts.length === 2 ? parts[0].trim().toLowerCase() : h.toLowerCase();
}

function isAllowedHost(rawHost) {
  const hostOnly = extractHostOnly(rawHost);
  if (!hostOnly) return false;
  if (ALLOWED_LOOPBACK_HOSTS.has(hostOnly)) return true;
  const configured = String(process.env.GCUT_HOST || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return Boolean(configured && configured !== '0.0.0.0' && configured !== '::' && hostOnly === configured);
}

function isAllowedOrigin(rawOrigin, activePort) {
  try {
    const u = new URL(String(rawOrigin || '').trim());
    if (u.protocol !== 'http:') return false;
    const hostname = (u.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!isAllowedHost(hostname)) return false;
    const port = u.port ? Number(u.port) : 80;
    return port === activePort;
  } catch {
    return false;
  }
}

function safeTokenEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function hasAllowedMediaExtension(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function assertSafeZipArchive(zipPath) {
  const fd = fs.openSync(zipPath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;
    if (fileSize < 22) throw new Error('Invalid ZIP archive (file too small)');
    const tailLen = Math.min(fileSize, 65557);
    const tailBuf = Buffer.alloc(tailLen);
    fs.readSync(fd, tailBuf, 0, tailLen, fileSize - tailLen);
    let eocdOff = -1;
    for (let i = tailLen - 22; i >= 0; i -= 1) {
      if (tailBuf.readUInt32LE(i) === 0x06054b50) {
        eocdOff = i;
        break;
      }
    }
    if (eocdOff === -1) throw new Error('Invalid ZIP archive (missing End of Central Directory)');
    const cdSize = tailBuf.readUInt32LE(eocdOff + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdOff + 16);
    if (cdOffset === 0xffffffff || cdSize === 0xffffffff) {
      // ZIP64 fallback check: disallow blind extraction if header cannot be validated
      throw new Error('ZIP64 archives are not supported for automated extraction');
    }
    if (cdOffset + cdSize > fileSize) throw new Error('Corrupt ZIP Central Directory bounds');
    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);
    let pos = 0;
    while (pos + 46 <= cdBuf.length) {
      const sig = cdBuf.readUInt32LE(pos);
      if (sig !== 0x02014b50) throw new Error('Invalid ZIP Central Directory signature');
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const extAttr = cdBuf.readUInt32LE(pos + 38);
      const nameStart = pos + 46;
      if (nameStart + nameLen > cdBuf.length) throw new Error('Truncated ZIP entry filename');
      const entryName = cdBuf.slice(nameStart, nameStart + nameLen).toString('utf8');
      const norm = entryName.replace(/\\/g, '/');
      if (
        norm.includes('\0') ||
        norm.startsWith('/') ||
        /^[a-zA-Z]:/.test(norm) ||
        norm.split('/').includes('..')
      ) {
        throw new Error(`Unsafe path inside ZIP archive: ${entryName}`);
      }
      const fileType = (extAttr >>> 16) & 0o170000;
      if (fileType === 0o120000) {
        throw new Error(`Unsafe symlink inside ZIP archive: ${entryName}`);
      }
      pos = nameStart + nameLen + extraLen + commentLen;
    }
  } finally {
    fs.closeSync(fd);
  }
}

function assertSafeTarArchive(tarPath) {
  const out = execFileSync('tar', ['-tvf', tarPath], { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const typeChar = line[0];
    if (typeChar === 'l' || typeChar === 'h') {
      throw new Error('Unsafe symlink or hardlink inside TAR archive');
    }
    const toks = line.split(/\s+/);
    const entryName = toks[toks.length - 1] || '';
    const norm = entryName.replace(/\\/g, '/');
    if (norm.startsWith('/') || /^[a-zA-Z]:/.test(norm) || norm.split('/').includes('..')) {
      throw new Error(`Unsafe path inside TAR archive: ${entryName}`);
    }
  }
}

function syncAssetToPublic(filename) {
  try {
    const rootFile = path.join(__dirname, filename);
    const pubFile = path.join(PUBLIC_DIR, filename);
    if (fs.existsSync(rootFile) && !fs.existsSync(pubFile)) {
      fs.copyFileSync(rootFile, pubFile);
    } else if (fs.existsSync(pubFile) && !fs.existsSync(rootFile)) {
      fs.copyFileSync(pubFile, rootFile);
    }
  } catch {
    // Ignore asset sync errors on read-only paths
  }
}

fs.mkdirSync(PROJECTS_ROOT, { recursive: true });
syncAssetToPublic('magnet.png');

// Baseline HTTP security headers + Host/Origin/Sec-Fetch-Site/CSRF enforcement
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');

  if (!isAllowedHost(req.headers.host)) {
    return res.status(403).json({ error: 'Forbidden: disallowed Host header' });
  }
  const activePort = Number(process.env.PORT) || (req.socket && req.socket.localPort) || PORT;
  const rawOrigin = req.headers.origin;
  if (rawOrigin && !isAllowedOrigin(rawOrigin, activePort)) {
    return res.status(403).json({ error: 'Forbidden: cross-origin request rejected' });
  }
  const secFetch = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetch && req.path.startsWith('/api/') && secFetch !== 'same-origin' && secFetch !== 'none') {
    return res.status(403).json({ error: 'Forbidden: cross-site API request rejected' });
  }
  const method = String(req.method || 'GET').toUpperCase();
  const normPath = req.path === '/' ? '/' : req.path.replace(/\/+$/, '');
  const needsCsrf = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || normPath === '/api/fs/browse';
  if (needsCsrf && !safeTokenEqual(req.headers['x-gcut-token'], SESSION_CSRF_TOKEN)) {
    return res.status(403).json({ error: 'Forbidden: missing or invalid session CSRF token' });
  }
  return next();
});

app.get(['/', '/index.html'], (_req, res) => {
  try {
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    let html = fs.readFileSync(indexPath, 'utf8');
    const metaTag = `  <meta name="gcut-csrf-token" content="${SESSION_CSRF_TOKEN}" />\n</head>`;
    if (html.includes('</head>')) html = html.replace('</head>', metaTag);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return res.send(html);
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.use(express.json({ limit: '64mb' }));
app.use(
  express.static(PUBLIC_DIR, {
    etag: false,
    lastModified: false,
    setHeaders: (res, filePath) => {
      if (filePath && (filePath.toLowerCase().endsWith('.woff2') || filePath.toLowerCase().endsWith('.woff'))) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
    },
  })
);
app.get('/magnet.png', (req, res, next) => {
  const pubMagnet = path.join(PUBLIC_DIR, 'magnet.png');
  if (fs.existsSync(pubMagnet)) return res.sendFile(pubMagnet);
  const rootMagnet = path.join(__dirname, 'magnet.png');
  if (fs.existsSync(rootMagnet)) return res.sendFile(rootMagnet);
  return next();
});

// ---------------------------------------------------------------------------
// Binary Discovery, Host Hardware Detection & Local Tool Registry
// ---------------------------------------------------------------------------

function getLocalToolsPaths() {
  const root = path.resolve(String(process.env.GCUT_LOCAL_TOOLS_DIR || '').trim() || path.join(__dirname, 'local_tools'));
  return {
    root,
    binDir: path.join(root, 'bin'),
    appsDir: path.join(root, 'apps'),
    pluginsDir: path.join(root, 'plugins'),
    shadersDir: path.join(root, 'shaders'),
    registryFile: path.join(root, 'registry.json'),
  };
}

function loadToolRegistry() {
  const { registryFile } = getLocalToolsPaths();
  try {
    if (fs.existsSync(registryFile)) {
      const data = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      if (data && typeof data === 'object' && data.tools && typeof data.tools === 'object') {
        return { version: 1, tools: JSON.parse(JSON.stringify(data.tools)) };
      }
    }
  } catch {
    // Ignore malformed registry
  }
  return { version: 1, tools: {} };
}

function saveToolRegistryAtomic(registryData) {
  const { root, registryFile } = getLocalToolsPaths();
  fs.mkdirSync(root, { recursive: true });
  const tmpFile = `${registryFile}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    tools: (registryData && registryData.tools && typeof registryData.tools === 'object') ? registryData.tools : {},
  };
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpFile, registryFile);
}

let cachedStaticHw = null;

function runQuietStdout(cmd, args, timeout = 3000) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function probeStaticHardwareFields() {
  if (cachedStaticHw) return { ...cachedStaticHw };
  const plat = process.platform;
  const logicalCores = (os.cpus() || []).length || 2;
  let physicalCores = logicalCores > 1 ? Math.max(1, Math.floor(logicalCores / 2)) : 1;
  let cpuBrand = (os.cpus()[0]?.model || '').trim();
  let ramGb = null;
  const totalMem = os.totalmem();
  if (Number.isFinite(totalMem) && totalMem > 0) {
    const rawGb = Math.round((totalMem / (1024 ** 3)) * 10) / 10;
    ramGb = Math.abs(rawGb - Math.round(rawGb)) < 0.05 ? Math.round(rawGb) : rawGb;
  }
  let gpuSummary = '';

  if (plat === 'darwin') {
    const brand = runQuietStdout('sysctl', ['-n', 'machdep.cpu.brand_string']);
    if (brand) cpuBrand = brand;
    const phys = runQuietStdout('sysctl', ['-n', 'hw.physicalcpu']);
    if (/^\d+$/.test(phys) && Number(phys) > 0) physicalCores = Number(phys);
    const sp = runQuietStdout('system_profiler', ['SPDisplaysDataType'], 5000);
    const gpus = [];
    for (const line of sp.split(/\r?\n/)) {
      const m = /^\s*Chipset Model:\s*(.+)$/.exec(line);
      if (m && !gpus.includes(m[1].trim())) gpus.push(m[1].trim());
    }
    if (gpus.length) gpuSummary = gpus.join(', ');
  }

  cachedStaticHw = {
    platform: plat,
    physicalCores: Math.max(1, physicalCores),
    logicalCores: Math.max(1, logicalCores),
    cpuBrand,
    ramGb,
    gpuSummary,
  };
  return { ...cachedStaticHw };
}

function normalizeCpuArch(rawArch) {
  const s = String(rawArch || '').trim().toLowerCase();
  if (s === 'arm64' || s === 'aarch64' || s === 'arm64e') return 'arm64';
  if (s === 'x86_64' || s === 'x64' || s === 'amd64') return 'x86_64';
  return s || 'unknown';
}

function detectHostHardware() {
  const base = probeStaticHardwareFields();
  const envArch = String(process.env.GCUT_HOST_ARCH || '').trim();
  const arch = normalizeCpuArch(envArch || os.arch());
  const plat = base.platform;
  const isMacLike = plat === 'darwin' || Boolean(envArch);
  const isAppleSilicon = isMacLike && arch === 'arm64';
  const isIntelMac = isMacLike && arch === 'x86_64';
  const phys = base.physicalCores;

  let stemDevice = 'cpu';
  let stemModeLabel = 'CPU Mode';
  let recommendedJobs = Math.max(1, Math.min(phys, 8));
  let stemNote = `Stems run in bounded CPU mode (--jobs ${recommendedJobs} --segment 7).`;
  if (isAppleSilicon) {
    stemDevice = 'mps';
    stemModeLabel = 'Apple Silicon (MPS / MLX)';
    stemNote = 'Apple Silicon executes stems with MPS/MLX acceleration and VideoToolbox hardware encoding.';
  } else if (isIntelMac) {
    recommendedJobs = Math.max(1, Math.min(Math.max(1, phys - 1), 12));
    stemModeLabel = 'Intel CPU (AVX2 Multi-Threaded)';
    stemNote = `Intel Macs (including AMD Radeon GPUs) do not support PyTorch ROCm/CUDA on macOS; stem separation runs via multi-threaded AVX2 CPU (--jobs ${recommendedJobs} --segment 7).`;
  }

  const parts = [`${phys} cores`];
  if (base.ramGb) parts.push(`${base.ramGb} GB`);
  const osName = isMacLike ? 'macOS' : (plat === 'win32' ? 'Windows' : plat);
  const badgeLabel = isAppleSilicon
    ? `${osName} arm64 (Apple Silicon • ${parts.join(' • ')})`
    : (isIntelMac
      ? `${osName} x86_64 (Intel CPU • ${parts.join(' • ')} — CPU Stem Mode)`
      : `${osName} ${arch} (${parts.join(' • ')})`);

  return {
    platform: plat,
    arch,
    isAppleSilicon,
    isIntelMac,
    cpuBrand: base.cpuBrand || (isAppleSilicon ? 'Apple Silicon' : arch),
    physicalCores: phys,
    logicalCores: base.logicalCores,
    ramGb: base.ramGb,
    gpuSummary: base.gpuSummary,
    stemDevice,
    stemModeLabel,
    recommendedJobs,
    recommendedSegment: 7,
    stemNote,
    badgeLabel,
  };
}

function mapMachoCputype(cputype) {
  if (cputype === 0x0100000C) return 'arm64';
  if (cputype === 0x01000007) return 'x86_64';
  if (cputype === 7) return 'i386';
  return null;
}

function inspectMachoArches(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, head, 0, 4096, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return [];
    const buf = head.subarray(0, bytesRead);
    if (buf[0] === 0x23 && buf[1] === 0x21) return ['script'];
    if (buf[0] === 0x4D && buf[1] === 0x5A) return ['pe'];
    if (buf[0] === 0x7F && buf[1] === 0x45 && buf[2] === 0x4C && buf[3] === 0x46) return ['elf'];

    const magicBe = buf.readUInt32BE(0);
    const arches = [];
    if ((magicBe === 0xFEEDFACF || magicBe === 0xFEEDFACE) && bytesRead >= 8) {
      const mapped = mapMachoCputype(buf.readUInt32BE(4));
      if (mapped) arches.push(mapped);
    } else if ((magicBe === 0xCFFAEDFE || magicBe === 0xCEFAEDFE) && bytesRead >= 8) {
      const mapped = mapMachoCputype(buf.readUInt32LE(4));
      if (mapped) arches.push(mapped);
    } else if ((magicBe === 0xCAFEBABE || magicBe === 0xCAFEBABF) && bytesRead >= 8) {
      const nfat = buf.readUInt32BE(4);
      if (nfat >= 1 && nfat <= 16) {
        const entrySize = magicBe === 0xCAFEBABF ? 32 : 20;
        for (let i = 0; i < nfat; i++) {
          const off = 8 + i * entrySize;
          if (off + 4 <= bytesRead) {
            const mapped = mapMachoCputype(buf.readUInt32BE(off));
            if (mapped && !arches.includes(mapped)) arches.push(mapped);
          }
        }
      }
    }
    return arches;
  } catch {
    return [];
  }
}

function resolveBundleExecutable(bundlePath) {
  const macosDir = path.join(bundlePath, 'Contents', 'MacOS');
  if (!fs.existsSync(macosDir)) return null;
  try {
    const entries = fs.readdirSync(macosDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const p = path.join(macosDir, ent.name);
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    }
  } catch {
    // Ignore
  }
  return null;
}

function inspectBinaryArch(filePath) {
  const target = (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory())
    ? resolveBundleExecutable(filePath)
    : filePath;
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return { arch: 'unknown', arches: [], raw: '' };
  }
  let arches = inspectMachoArches(target);
  let raw = '';
  if (arches.length === 0 || process.platform === 'darwin') {
    raw = runQuietStdout('file', ['-bL', target], 5000);
    const low = raw.toLowerCase();
    if (arches.length === 0 && low) {
      const parsed = [];
      if (low.includes('arm64')) parsed.push('arm64');
      if (low.includes('x86_64') || low.includes('x86-64')) parsed.push('x86_64');
      if (parsed.length === 0 && (low.includes('text executable') || low.includes('script'))) parsed.push('script');
      arches = parsed;
    }
  }
  const arch = (arches.includes('arm64') && arches.includes('x86_64'))
    ? 'universal'
    : (arches[0] || 'unknown');
  return { arch, arches, raw };
}

function validateArchForHost(archInfo, hostHw) {
  const detected = archInfo?.arch || 'unknown';
  const hostArch = hostHw?.arch || 'unknown';
  if (hostArch === 'x86_64' && detected === 'arm64') {
    return {
      compatible: false,
      rosettaWarning: false,
      error: 'Architecture mismatch: this binary is Apple Silicon (arm64) only and cannot run on an Intel (x86_64) Mac. Please download the Intel (x86_64) build.',
      warning: null,
    };
  }
  if (hostArch === 'arm64' && detected === 'x86_64') {
    return {
      compatible: true,
      rosettaWarning: true,
      error: null,
      warning: 'Intel (x86_64) binary detected on Apple Silicon: it will run via Rosetta 2. For best speed, download the native arm64 build.',
    };
  }
  return { compatible: true, rosettaWarning: false, error: null, warning: null };
}

function findBinary(name) {
  const { registryFile, binDir } = getLocalToolsPaths();
  try {
    if (fs.existsSync(registryFile)) {
      const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      const entry = reg?.tools?.[name];
      if (entry && entry.path && fs.existsSync(entry.path) && fs.statSync(entry.path).isFile()) {
        return entry.path;
      }
    }
  } catch {
    // Fallback
  }
  const localNames = process.platform === 'win32' ? [`${name}.exe`, name] : [name];
  for (const lname of localNames) {
    const cand = path.join(binDir, lname);
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }

  const candidates = [
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (out) {
      return out.split(/\r?\n/)[0].trim();
    }
  } catch {
    // Binary not found in PATH
  }
  return null;
}

let ffmpegPath = findBinary('ffmpeg');
let ffprobePath = findBinary('ffprobe');

function isValidRifeModelDir(d) {
  if (!d || !fs.existsSync(d)) return false;
  try {
    if (!fs.statSync(d).isDirectory()) return false;
    let hasParam = false;
    let hasBin = false;
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const low = entry.name.toLowerCase();
      if (low.endsWith('.param')) hasParam = true;
      else if (low.endsWith('.bin')) hasBin = true;
      if (hasParam && hasBin) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function formatRifeMissingError(forMorph = false) {
  let base;
  if (!rifePath && !rifeModelDir) {
    base = 'RIFE AI engine selected, but rife-ncnn-vulkan and model files were not found.';
  } else if (!rifePath) {
    base = 'RIFE AI engine selected, but the rife-ncnn-vulkan binary was not found.';
  } else {
    base = `RIFE AI engine selected, but valid RIFE model files (.param/.bin) were not found near ${rifePath}.`;
  }
  return forMorph ? `${base} Switch AI Morph engine to Auto or FFmpeg.` : base;
}

function isStashedLocalToolRelpath(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm.startsWith('/') || norm.split('/').includes('..') || norm.includes(':')) {
    return false;
  }
  const low = norm.toLowerCase();
  return (
    low.startsWith('bin/') ||
    low.startsWith('models/') ||
    low.startsWith('rife') ||
    low.startsWith('realesrgan')
  );
}

function restoreStashedLocalToolsIfMissing(repoDir = __dirname) {
  const targetDir = path.resolve(repoDir);
  if (!fs.existsSync(path.join(targetDir, '.git'))) return 0;
  let restored = 0;
  const targetReal = fs.realpathSync(targetDir);
  const targetPrefix = targetReal + path.sep;
  try {
    const rawList = execFileSync('git', ['-C', targetDir, 'stash', 'list', '--format=%gd%x09%s'], {
      encoding: 'utf8',
      timeout: 10000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const candidates = [];
    for (const line of rawList.split(/\r?\n/)) {
      const tabIdx = line.indexOf('\t');
      if (tabIdx === -1) continue;
      const ref = line.slice(0, tabIdx).trim();
      const subj = line.slice(tabIdx + 1).trim();
      if (ref && subj.includes('gcut-auto-backup-')) candidates.push(ref);
      if (candidates.length >= 10) break;
    }
    for (const stashRef of candidates) {
      const uRef = `${stashRef}^3`;
      try {
        execFileSync('git', ['-C', targetDir, 'rev-parse', '--verify', '--quiet', uRef], {
          stdio: 'ignore',
          timeout: 10000,
        });
      } catch {
        continue;
      }
      const treeBuf = execFileSync('git', ['-C', targetDir, 'ls-tree', '-r', '-z', uRef], {
        timeout: 15000,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const raw of treeBuf.toString('utf8').split('\0')) {
        if (!raw) continue;
        const tabIdx = raw.indexOf('\t');
        if (tabIdx === -1) continue;
        const metaParts = raw.slice(0, tabIdx).split(/\s+/);
        if (metaParts.length < 3 || metaParts[1] !== 'blob') continue;
        const [modeStr, , shaStr] = metaParts;
        const relPath = raw.slice(tabIdx + 1);
        if (!isStashedLocalToolRelpath(relPath)) continue;
        const relParts = relPath.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
        if (relParts.length === 0 || relParts.some((p) => p === '..')) continue;
        const destPath = path.join(targetDir, ...relParts);
        if (fs.existsSync(destPath)) continue;
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        const parentReal = fs.realpathSync(path.dirname(destPath));
        if (parentReal !== targetReal && !parentReal.startsWith(targetPrefix)) continue;
        const blobBuf = execFileSync('git', ['-C', targetDir, 'cat-file', 'blob', shaStr], {
          timeout: 60000,
          maxBuffer: 512 * 1024 * 1024,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const tmpFile = `${destPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
        try {
          fs.writeFileSync(tmpFile, blobBuf);
          if (modeStr === '100755') {
            try { fs.chmodSync(tmpFile, 0o755); } catch {}
          }
          fs.renameSync(tmpFile, destPath);
          restored += 1;
        } finally {
          if (fs.existsSync(tmpFile)) {
            try { fs.unlinkSync(tmpFile); } catch {}
          }
        }
      }
    }
  } catch {
    // Ignore git recovery errors on startup
  }
  if (restored > 0) {
    console.log(`Restored ${restored} stashed local tool file(s) from git stash backup.`);
  }
  return restored;
}

function findRifeBinary() {
  const envPath = String(process.env.GCUT_RIFE_PATH || '').trim();
  if (envPath && fs.existsSync(envPath) && fs.statSync(envPath).isFile()) return envPath;
  const exeNames = process.platform === 'win32'
    ? ['rife-ncnn-vulkan.exe', 'rife-ncnn-vulkan']
    : ['rife-ncnn-vulkan'];
  const appBases = [path.join(__dirname, 'bin'), __dirname];
  for (const base of appBases) {
    for (const ename of exeNames) {
      const cand = path.join(base, ename);
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    }
    if (fs.existsSync(base) && fs.statSync(base).isDirectory()) {
      try {
        const dirs = fs.readdirSync(base, { withFileTypes: true })
          .filter((e) => e.isDirectory() && e.name.toLowerCase().startsWith('rife'))
          .sort((a, b) => a.name.localeCompare(b.name));
        for (const d of dirs) {
          for (const ename of exeNames) {
            const nested = path.join(base, d.name, ename);
            if (fs.existsSync(nested) && fs.statSync(nested).isFile()) return nested;
          }
        }
      } catch {}
    }
  }
  return findBinary('rife-ncnn-vulkan');
}

function findRifeModelDir(rifeBin = null) {
  const preferred = [
    'rife-v4.6', 'rife-v4.26', 'rife-v4.25', 'rife-v4.22',
    'rife-v4.15', 'rife-v4', 'rife-anime', 'rife-HD', 'rife-UHD',
  ];
  const envDir = String(process.env.GCUT_RIFE_MODEL_DIR || '').trim();
  if (envDir && fs.existsSync(envDir) && fs.statSync(envDir).isDirectory()) {
    if (isValidRifeModelDir(envDir)) return envDir;
    for (const name of preferred) {
      const cand = path.join(envDir, name);
      if (isValidRifeModelDir(cand)) return cand;
    }
  }
  const home = os.homedir();
  const localRoot = getLocalToolsPaths().root;
  const searchRoots = [
    path.join(__dirname, 'bin'),
    __dirname,
    path.join(localRoot, 'bin'),
    localRoot,
    '/opt/homebrew/share/rife-ncnn-vulkan',
    '/opt/homebrew/opt/rife-ncnn-vulkan/share',
    '/usr/local/share/rife-ncnn-vulkan',
    path.join(home, '.local', 'share', 'rife-ncnn-vulkan'),
    path.join(home, 'Applications', 'rife-ncnn-vulkan'),
  ];
  if (rifeBin) {
    const absDir = path.dirname(path.resolve(rifeBin));
    let realDir = absDir;
    try { realDir = path.dirname(fs.realpathSync(rifeBin)); } catch {}
    const binRoots = [
      realDir,
      path.dirname(realDir),
      path.join(path.dirname(realDir), 'share', 'rife-ncnn-vulkan'),
      absDir,
      path.dirname(absDir),
    ];
    for (const br of binRoots.reverse()) {
      if (br && !searchRoots.includes(br)) searchRoots.unshift(br);
    }
  }
  const seen = new Set();
  for (const root of searchRoots) {
    if (!root || !fs.existsSync(root)) continue;
    let key = root;
    try { key = fs.realpathSync(root); } catch {}
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      if (!fs.statSync(root).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const name of preferred) {
      const cand = path.join(root, name);
      if (isValidRifeModelDir(cand)) return cand;
    }
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.toLowerCase().startsWith('rife'))
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        const ep = path.join(root, e.name);
        if (isValidRifeModelDir(ep)) return ep;
        for (const name of preferred) {
          const nested = path.join(ep, name);
          if (isValidRifeModelDir(nested)) return nested;
        }
        try {
          const subs = fs.readdirSync(ep, { withFileTypes: true })
            .filter((s) => s.isDirectory() && s.name.toLowerCase().startsWith('rife'))
            .sort((a, b) => a.name.localeCompare(b.name));
          for (const s of subs) {
            const sp = path.join(ep, s.name);
            if (isValidRifeModelDir(sp)) return sp;
          }
        } catch {}
      }
    } catch {}
    if (isValidRifeModelDir(root)) return root;
  }
  return null;
}

function findRealesrganBinary() {
  const envPath = String(process.env.GCUT_REALESRGAN_PATH || '').trim();
  if (envPath && fs.existsSync(envPath) && fs.statSync(envPath).isFile()) return envPath;
  const candidates = [
    path.join(__dirname, 'bin', 'realesrgan-ncnn-vulkan'),
    path.join(__dirname, 'realesrgan-ncnn-vulkan'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return findBinary('realesrgan-ncnn-vulkan');
}

function findRealesrganModel(binPath = null) {
  const preferred = [
    { param: 'realesr-animevideov3-x2.param', name: 'realesr-animevideov3', scale: 2 },
    { param: 'realesrgan-x4plus-anime.param', name: 'realesrgan-x4plus-anime', scale: 4 },
    { param: 'realesrgan-x4plus.param', name: 'realesrgan-x4plus', scale: 4 },
  ];
  const dirs = [];
  const envDir = String(process.env.GCUT_REALESRGAN_MODEL_DIR || '').trim();
  if (envDir) dirs.push(envDir);
  if (binPath) {
    const bdir = path.dirname(path.resolve(binPath));
    let realBdir = bdir;
    try { realBdir = path.dirname(fs.realpathSync(binPath)); } catch {}
    dirs.push(path.join(realBdir, 'models'), realBdir, path.join(bdir, 'models'), bdir);
  }
  dirs.push(
    '/opt/homebrew/share/realesrgan-ncnn-vulkan/models',
    '/usr/local/share/realesrgan-ncnn-vulkan/models',
    path.join(os.homedir(), 'Applications', 'realesrgan-ncnn-vulkan', 'models')
  );
  for (const d of dirs) {
    if (!d || !fs.existsSync(d) || !fs.statSync(d).isDirectory()) continue;
    for (const p of preferred) {
      if (fs.existsSync(path.join(d, p.param))) {
        return { modelDir: d, modelName: p.name, modelScale: p.scale };
      }
    }
  }
  return { modelDir: null, modelName: null, modelScale: 2 };
}

let rifePath = findRifeBinary();
let rifeModelDir = findRifeModelDir(rifePath);
let realesrganPath = null;
let realesrganModelDir = null;
let realesrganModelName = null;
let realesrganModelScale = 2;
let realcuganPath = null;
let realcuganModelDir = null;
let realcuganModelName = null;
let waifu2xPath = null;
let waifu2xModelDir = null;
let waifu2xModelName = null;
let mpvPath = null;
let appleMetalfxPath = null;
const libplaceboCache = { ffmpegPath: null, bin: null, checked: false };

function findNcnnToolBinary(toolId, binName, envVar = '') {
  if (envVar) {
    const ep = String(process.env[envVar] || '').trim();
    if (ep && fs.existsSync(ep)) return ep;
  }
  const { root, binDir, registryFile } = getLocalToolsPaths();
  try {
    if (fs.existsSync(registryFile)) {
      const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      const entry = reg?.tools?.[toolId];
      if (entry?.path && fs.existsSync(entry.path)) return entry.path;
    }
  } catch {}
  const names = process.platform === 'win32' ? [`${binName}.exe`, binName, `${binName}.py`] : [binName, `${binName}.py`];
  for (const base of [path.join(binDir, toolId), binDir, path.join(__dirname, 'bin'), __dirname, root]) {
    for (const nm of names) {
      const cand = path.join(base, nm);
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    }
  }
  return findBinary(binName);
}

function isValidNcnnModelDir(d) {
  if (!d || !fs.existsSync(d) || !fs.statSync(d).isDirectory()) return false;
  let hasParam = false;
  let hasBin = false;
  try {
    for (const f of fs.readdirSync(d)) {
      const low = f.toLowerCase();
      if (low.endsWith('.param')) hasParam = true;
      else if (low.endsWith('.bin')) hasBin = true;
      if (hasParam && hasBin) return true;
    }
  } catch {}
  return false;
}

function findRealcuganModel(binPath) {
  const dirs = [];
  if (binPath) {
    try { dirs.push(path.dirname(fs.realpathSync(binPath))); } catch {}
    dirs.push(path.dirname(path.resolve(binPath)));
  }
  const { binDir } = getLocalToolsPaths();
  dirs.push(path.join(binDir, 'realcugan'), binDir, '/opt/homebrew/share/realcugan-ncnn-vulkan');
  for (const d of dirs) {
    if (!d || !fs.existsSync(d)) continue;
    for (const sub of ['models-pro', 'models-se', 'models-nose']) {
      const cand = path.join(d, sub);
      if (isValidNcnnModelDir(cand)) return { modelDir: cand, modelName: sub };
    }
  }
  return { modelDir: null, modelName: null };
}

function findWaifu2xModel(binPath) {
  const dirs = [];
  if (binPath) {
    try { dirs.push(path.dirname(fs.realpathSync(binPath))); } catch {}
    dirs.push(path.dirname(path.resolve(binPath)));
  }
  const { binDir } = getLocalToolsPaths();
  dirs.push(path.join(binDir, 'waifu2x'), binDir, '/opt/homebrew/share/waifu2x-ncnn-vulkan');
  for (const d of dirs) {
    if (!d || !fs.existsSync(d)) continue;
    for (const sub of ['models-cunet', 'models-upconv_7_anime_style_art_rgb', 'models-upconv_7_photo']) {
      const cand = path.join(d, sub);
      if (isValidNcnnModelDir(cand)) return { modelDir: cand, modelName: sub };
    }
  }
  return { modelDir: null, modelName: null };
}

function findMpvBinary() {
  const { registryFile } = getLocalToolsPaths();
  try {
    if (fs.existsSync(registryFile)) {
      const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      const ep = reg?.tools?.mpv_shaders?.path;
      if (ep && fs.existsSync(ep) && !String(ep).toLowerCase().endsWith('.glsl') && fs.statSync(ep).isFile()) return ep;
    }
  } catch {}
  return findBinary('mpv');
}

function findMpvShaders() {
  const { shadersDir, registryFile } = getLocalToolsPaths();
  const dirs = [shadersDir, path.join(os.homedir(), '.config', 'mpv', 'shaders')];
  try {
    if (fs.existsSync(registryFile)) {
      const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
      const ep = reg?.tools?.mpv_shaders?.path;
      if (ep && fs.existsSync(ep)) {
        if (String(ep).toLowerCase().endsWith('.glsl') && fs.statSync(ep).isFile()) return [ep];
        if (fs.statSync(ep).isDirectory()) dirs.unshift(ep);
      }
    }
  } catch {}
  const out = [];
  for (const d of dirs) {
    if (!d || !fs.existsSync(d) || !fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d).sort()) {
      if (f.toLowerCase().endsWith('.glsl')) out.push(path.join(d, f));
    }
  }
  return out;
}

function vulkanSubprocEnv() {
  if (process.platform !== 'darwin') return undefined;
  if (process.env.VK_ICD_FILENAMES || process.env.VK_DRIVER_FILES) return undefined;
  const cands = [
    '/opt/homebrew/share/vulkan/icd.d/MoltenVK_icd.json',
    '/usr/local/share/vulkan/icd.d/MoltenVK_icd.json',
  ];
  if (mpvPath) {
    try {
      const mpvPrefix = path.dirname(path.dirname(fs.realpathSync(mpvPath)));
      cands.push(path.join(mpvPrefix, 'share', 'vulkan', 'icd.d', 'MoltenVK_icd.json'));
    } catch {}
  }
  for (const icd of cands) {
    if (icd && fs.existsSync(icd)) {
      return { ...process.env, VK_ICD_FILENAMES: icd };
    }
  }
  return undefined;
}

function findLibplaceboFfmpeg() {
  if (libplaceboCache.checked && libplaceboCache.ffmpegPath === ffmpegPath) {
    return libplaceboCache.bin;
  }
  const cands = [];
  const seen = new Set();
  for (const p of [ffmpegPath, '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', findBinary('ffmpeg')]) {
    if (!p) continue;
    const ap = path.resolve(p);
    if (seen.has(ap) || !fs.existsSync(p)) continue;
    seen.add(ap);
    cands.push(p);
  }
  let foundBin = null;
  for (const cand of cands) {
    try {
      const out = execFileSync(cand, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] });
      if (/\blibplacebo\b/.test(out || '')) {
        foundBin = cand;
        break;
      }
    } catch {}
  }
  libplaceboCache.ffmpegPath = ffmpegPath;
  libplaceboCache.bin = foundBin;
  libplaceboCache.checked = true;
  return foundBin;
}

function ffmpegHasLibplacebo() {
  return Boolean(findLibplaceboFfmpeg());
}

function getAppleMetalfxBinPath() {
  return path.join(getLocalToolsPaths().binDir, 'gcut-metalfx-upscale');
}

function findAppleMetalfxBinary() {
  if (process.platform !== 'darwin') return null;
  const p = getAppleMetalfxBinPath();
  return fs.existsSync(p) ? p : null;
}

function buildUpscalersSnapshot() {
  const shaders = findMpvShaders();
  const hasPlacebo = ffmpegHasLibplacebo();
  const hasMpv = Boolean(mpvPath);
  const mpvAvail = hasPlacebo || hasMpv;
  let mpvDetail = 'Install mpv or FFmpeg with libplacebo';
  if (hasPlacebo && shaders.length) mpvDetail = `FFmpeg libplacebo + ${shaders.length} shader(s)`;
  else if (hasPlacebo) mpvDetail = 'FFmpeg libplacebo (ewa_lanczos)';
  else if (hasMpv && shaders.length) mpvDetail = `mpv + ${shaders.length} shader(s)`;
  else if (hasMpv) mpvDetail = 'mpv detected (add .glsl shaders optionally)';

  const swiftcPath = process.platform === 'darwin' ? findBinary('swiftc') : null;
  const mfxAvail = Boolean(process.platform === 'darwin' && (appleMetalfxPath || swiftcPath));
  let mfxDetail = 'macOS only (Apple MetalFX / VideoToolbox)';
  if (process.platform === 'darwin') {
    mfxDetail = appleMetalfxPath
      ? 'Native MetalFX helper ready'
      : (swiftcPath ? 'Ready to build via swiftc on first run' : 'Requires Xcode CLT (xcode-select --install)');
  }

  return {
    realesrgan: {
      id: 'realesrgan',
      available: Boolean(realesrganPath && realesrganModelDir),
      path: realesrganPath || null,
      modelDir: realesrganModelDir || null,
      modelName: realesrganModelName || null,
      detail: (realesrganPath && realesrganModelDir)
        ? `Ready (${realesrganModelName})`
        : (realesrganPath ? 'Binary found — missing model files' : 'Not installed — configure in Tools Setup'),
    },
    realcugan: {
      id: 'realcugan',
      available: Boolean(realcuganPath && realcuganModelDir),
      path: realcuganPath || null,
      modelDir: realcuganModelDir || null,
      modelName: realcuganModelName || null,
      detail: (realcuganPath && realcuganModelDir)
        ? `Ready (${realcuganModelName})`
        : (realcuganPath ? 'Binary found — missing model files' : 'Not installed — configure in Tools Setup'),
    },
    waifu2x: {
      id: 'waifu2x',
      available: Boolean(waifu2xPath && waifu2xModelDir),
      path: waifu2xPath || null,
      modelDir: waifu2xModelDir || null,
      modelName: waifu2xModelName || null,
      detail: (waifu2xPath && waifu2xModelDir)
        ? `Ready (${waifu2xModelName})`
        : (waifu2xPath ? 'Binary found — missing model files' : 'Not installed — configure in Tools Setup'),
    },
    mpv_shaders: {
      id: 'mpv_shaders',
      available: mpvAvail,
      path: mpvPath || findLibplaceboFfmpeg() || null,
      modelDir: shaders.length ? getLocalToolsPaths().shadersDir : null,
      modelName: shaders.length ? path.basename(shaders[0]) : (hasPlacebo ? 'libplacebo' : null),
      detail: mpvDetail,
    },
    apple_metalfx: {
      id: 'apple_metalfx',
      available: mfxAvail,
      path: appleMetalfxPath || swiftcPath || null,
      modelDir: null,
      modelName: mfxAvail ? 'MetalFX / CoreImage' : null,
      detail: mfxDetail,
    },
  };
}

function refreshToolBinaries(reprobeHw = false) {
  const prevFfmpeg = ffmpegPath;
  ffmpegPath = findBinary('ffmpeg');
  ffprobePath = findBinary('ffprobe');
  rifePath = findRifeBinary();
  rifeModelDir = findRifeModelDir(rifePath);
  realesrganPath = findNcnnToolBinary('realesrgan', 'realesrgan-ncnn-vulkan', 'GCUT_REALESRGAN_PATH');
  const esr = findRealesrganModel(realesrganPath);
  realesrganModelDir = esr.modelDir;
  realesrganModelName = esr.modelName;
  realesrganModelScale = esr.modelScale;
  realcuganPath = findNcnnToolBinary('realcugan', 'realcugan-ncnn-vulkan', 'GCUT_REALCUGAN_PATH');
  const rcug = findRealcuganModel(realcuganPath);
  realcuganModelDir = rcug.modelDir;
  realcuganModelName = rcug.modelName;
  waifu2xPath = findNcnnToolBinary('waifu2x', 'waifu2x-ncnn-vulkan', 'GCUT_WAIFU2X_PATH');
  const w2x = findWaifu2xModel(waifu2xPath);
  waifu2xModelDir = w2x.modelDir;
  waifu2xModelName = w2x.modelName;
  mpvPath = findMpvBinary();
  appleMetalfxPath = findAppleMetalfxBinary();
  if (ffmpegPath !== prevFfmpeg) {
    libplaceboCache.checked = false;
    libplaceboCache.bin = null;
    libplaceboCache.ffmpegPath = null;
  }
  if (reprobeHw && ffmpegPath && ffmpegPath !== prevFfmpeg) {
    probeHardwareEncoders();
  }
}
refreshToolBinaries(false);

const filterComplexFileFlagCache = { path: null, flag: null };

function getFfmpegFilterComplexFileFlag() {
  const binPath = ffmpegPath;
  if (binPath && filterComplexFileFlagCache.path === binPath && filterComplexFileFlagCache.flag) {
    return filterComplexFileFlagCache.flag;
  }
  if (!binPath) return '-/filter_complex';

  let detectedFlag = '-/filter_complex';
  const tmpScript = path.join(os.tmpdir(), `gcut_fc_probe_${process.pid}_${Date.now()}.txt`);
  try {
    fs.writeFileSync(tmpScript, '[0:v]null[vout]', 'utf8');
    for (const candidateFlag of ['-/filter_complex', '-filter_complex_script']) {
      try {
        execFileSync(
          binPath,
          [
            '-hide_banner',
            '-loglevel', 'error',
            '-f', 'lavfi',
            '-i', 'color=c=black:s=16x16:r=24:d=0.05',
            candidateFlag, tmpScript,
            '-map', '[vout]',
            '-f', 'null',
            '-',
          ],
          { stdio: 'ignore', timeout: 8000 }
        );
        detectedFlag = candidateFlag;
        break;
      } catch {
        // Try next flag candidate
      }
    }
  } catch {
    // Keep default -/filter_complex
  } finally {
    try {
      if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript);
    } catch {
      // Ignore cleanup errors
    }
  }

  if (ffmpegPath === binPath) {
    filterComplexFileFlagCache.path = binPath;
    filterComplexFileFlagCache.flag = detectedFlag;
  }
  return detectedFlag;
}

const fpsModePassthroughCache = { path: null, args: null };

function getFfmpegFpsModePassthroughArgs() {
  const binPath = ffmpegPath;
  if (binPath && fpsModePassthroughCache.path === binPath && Array.isArray(fpsModePassthroughCache.args)) {
    return [...fpsModePassthroughCache.args];
  }
  if (!binPath) return [];

  let detectedArgs = [];
  for (const candidateArgs of [['-fps_mode', 'passthrough'], ['-vsync', '0']]) {
    try {
      execFileSync(
        binPath,
        [
          '-hide_banner',
          '-loglevel', 'error',
          '-f', 'lavfi',
          '-i', 'color=c=black:s=16x16:r=24:d=0.05',
          ...candidateArgs,
          '-f', 'null',
          '-',
        ],
        { stdio: 'ignore', timeout: 8000 }
      );
      detectedArgs = [...candidateArgs];
      break;
    } catch {
      // Try next flag candidate
    }
  }

  if (ffmpegPath === binPath) {
    fpsModePassthroughCache.path = binPath;
    fpsModePassthroughCache.args = [...detectedArgs];
  }
  return [...detectedArgs];
}

function createManualFallbackError(msg) {
  const err = new Error(msg);
  err.needsManualFallback = true;
  return err;
}

function prepareMacExecutable(targetPath) {
  if (process.platform === 'darwin') {
    try {
      execFileSync('xattr', ['-cr', targetPath], { stdio: 'pipe', timeout: 15000 });
    } catch (err) {
      const msg = String(err.stderr || err.message || '');
      if (msg.toLowerCase().includes('operation not permitted') || msg.toLowerCase().includes('permission denied')) {
        throw createManualFallbackError(`Gatekeeper xattr -cr requires manual Terminal execution: ${msg}`);
      }
    }
  }
  try {
    if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
      const exe = resolveBundleExecutable(targetPath);
      if (exe) fs.chmodSync(exe, fs.statSync(exe).mode | 0o755);
    } else if (fs.existsSync(targetPath)) {
      fs.chmodSync(targetPath, fs.statSync(targetPath).mode | 0o755);
    }
  } catch (err) {
    if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
      throw createManualFallbackError(`chmod permission error: ${err.message}`);
    }
  }
}

function verifyToolTarget(toolId, targetPath, hostHw = null) {
  const hw = hostHw || detectHostHardware();
  if (!targetPath || !fs.existsSync(targetPath)) {
    return { verified: false, error: 'Registered path does not exist' };
  }

  if (toolId === 'vst3_dir' || toolId === 'au_dir') {
    const wantedExt = toolId === 'vst3_dir' ? '.vst3' : '.component';
    let bundles = [];
    if (fs.statSync(targetPath).isDirectory() && targetPath.toLowerCase().endsWith(wantedExt)) {
      bundles = [targetPath];
    } else if (fs.statSync(targetPath).isDirectory()) {
      bundles = fs.readdirSync(targetPath, { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.toLowerCase().endsWith(wantedExt))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => path.join(targetPath, e.name));
    }
    if (bundles.length === 0) {
      return { verified: false, error: `No ${wantedExt} plugin bundles found` };
    }
    let compatibleCount = 0;
    let rosettaAny = false;
    const bundleArches = [];
    for (const bp of bundles.slice(0, 40)) {
      const ai = inspectBinaryArch(bp);
      const av = validateArchForHost(ai, hw);
      bundleArches.push(ai.arch);
      if (av.compatible) compatibleCount++;
      if (av.rosettaWarning) rosettaAny = true;
    }
    if (compatibleCount === 0) {
      return {
        verified: false,
        archMismatch: true,
        arch: 'arm64',
        error: `Architecture mismatch: found ${bundles.length} bundle(s), all Apple Silicon (arm64) only on an Intel (x86_64) host.`,
      };
    }
    const uniq = [...new Set(bundleArches.filter((a) => a && a !== 'unknown'))];
    const summaryArch = uniq.length === 1 ? uniq[0] : (uniq.length > 1 ? 'universal' : 'unknown');
    return {
      verified: true,
      arch: summaryArch,
      rosettaWarning: rosettaAny,
      warning: rosettaAny ? 'One or more Intel (x86_64) plugins will run via Rosetta 2 on Apple Silicon.' : null,
      version: `${bundles.length} ${wantedExt} bundle${bundles.length === 1 ? '' : 's'}`,
      bundleCount: bundles.length,
    };
  }

  const archInfo = inspectBinaryArch(targetPath);
  const archVal = validateArchForHost(archInfo, hw);
  if (!archVal.compatible) {
    return { verified: false, archMismatch: true, arch: archInfo.arch, error: archVal.error };
  }

  if (fs.statSync(targetPath).isDirectory() && targetPath.toLowerCase().endsWith('.app')) {
    const exe = resolveBundleExecutable(targetPath);
    if (!exe) return { verified: false, error: 'macOS .app bundle is missing Contents/MacOS executable' };
    return {
      verified: true,
      arch: archInfo.arch,
      rosettaWarning: archVal.rosettaWarning,
      warning: archVal.warning,
      version: 'macOS App Bundle',
      isAppBundle: true,
    };
  }

  if (!fs.statSync(targetPath).isFile()) {
    return { verified: false, error: 'Selected tool path is not a binary file' };
  }

  if (toolId === 'realesrgan' || toolId === 'realcugan' || toolId === 'waifu2x') {
    prepareMacExecutable(targetPath);
    const isPy = targetPath.toLowerCase().endsWith('.py');
    const cmd = isPy ? (process.platform === 'win32' ? 'py' : 'python3') : targetPath;
    const baseArgs = isPy ? (process.platform === 'win32' ? ['-3', targetPath] : [targetPath]) : [];
    let lastErr = '';
    for (const flags of [['-h'], ['--help']]) {
      try {
        const res = spawnSync(cmd, [...baseArgs, ...flags], { encoding: 'utf8', timeout: 30000 });
        const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
        const line = combined.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
        if ([0, 1, 2, 255].includes(res.status) && line) {
          let mdir = null;
          let mname = null;
          if (toolId === 'realesrgan') ({ modelDir: mdir, modelName: mname } = findRealesrganModel(targetPath));
          else if (toolId === 'realcugan') ({ modelDir: mdir, modelName: mname } = findRealcuganModel(targetPath));
          else ({ modelDir: mdir, modelName: mname } = findWaifu2xModel(targetPath));
          return {
            verified: true,
            arch: archInfo.arch,
            rosettaWarning: archVal.rosettaWarning,
            warning: mdir ? archVal.warning : 'Binary verified, but model files (.param/.bin) were not found nearby.',
            version: mname ? `${line.slice(0, 90)} (model: ${mname})` : line.slice(0, 120),
            modelDir: mdir,
            modelName: mname,
            isAppBundle: false,
          };
        }
        lastErr = line || `Exited with code ${res.status}`;
      } catch (err) {
        lastErr = err.message;
      }
    }
    return { verified: false, arch: archInfo.arch, error: `Verification failed: ${lastErr}` };
  }
  if (toolId === 'mpv_shaders') {
    if (fs.statSync(targetPath).isDirectory()) {
      const shaders = fs.readdirSync(targetPath).filter((f) => f.toLowerCase().endsWith('.glsl'));
      if (shaders.length > 0) return { verified: true, arch: 'universal', rosettaWarning: false, warning: null, version: `${shaders.length} .glsl shader(s)`, isAppBundle: false };
      return { verified: false, error: 'No .glsl shader files found in directory.' };
    }
    if (targetPath.toLowerCase().endsWith('.glsl')) {
      return { verified: true, arch: 'universal', rosettaWarning: false, warning: null, version: `GLSL Shader (${path.basename(targetPath)})`, isAppBundle: false };
    }
  }
  if (toolId === 'apple_metalfx') {
    if (process.platform !== 'darwin') return { verified: false, arch: archInfo.arch, error: 'Apple MetalFX / VideoToolbox is available on macOS only.' };
    prepareMacExecutable(targetPath);
    return { verified: true, arch: archInfo.arch, rosettaWarning: archVal.rosettaWarning, warning: archVal.warning, version: 'macOS MetalFX / CoreImage Helper', isAppBundle: false };
  }

  prepareMacExecutable(targetPath);
  const flagSets = (toolId === 'ffmpeg' || toolId === 'ffprobe')
    ? [['-version']]
    : [['--help'], ['--version'], ['-h']];
  const isPy = targetPath.toLowerCase().endsWith('.py');
  const cmd = isPy ? (process.platform === 'win32' ? 'py' : 'python3') : targetPath;
  const baseArgs = isPy ? (process.platform === 'win32' ? ['-3', targetPath] : [targetPath]) : [];

  let lastErr = '';
  for (const flags of flagSets) {
    try {
      const stdout = execFileSync(cmd, [...baseArgs, ...flags], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
      const firstLine = (stdout || '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) || 'Verified';
      return {
        verified: true,
        arch: archInfo.arch,
        rosettaWarning: archVal.rosettaWarning,
        warning: archVal.warning,
        version: firstLine.slice(0, 140),
        isAppBundle: false,
      };
    } catch (err) {
      if (err && (err.code === 'EACCES' || err.code === 'EPERM')) {
        throw createManualFallbackError(`Permission denied executing ${targetPath}: ${err.message}`);
      }
      const combined = `${err.stdout || ''}\n${err.stderr || ''}`.trim();
      const line = combined.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '';
      if ((toolId === 'demucs' || toolId === 'matchering') && err.status === 2 && line) {
        return {
          verified: true,
          arch: archInfo.arch,
          rosettaWarning: archVal.rosettaWarning,
          warning: archVal.warning,
          version: line.slice(0, 140),
          isAppBundle: false,
        };
      }
      lastErr = line || err.message || 'Verification failed';
    }
  }
  return { verified: false, arch: archInfo.arch, error: `Verification failed: ${lastErr}` };
}

function detectDefaultToolEntry(toolId, hostHw) {
  const { root } = getLocalToolsPaths();
  if (toolId === 'ffmpeg' || toolId === 'ffprobe') {
    const p = findBinary(toolId);
    if (!p) return null;
    const ai = inspectBinaryArch(p);
    const av = validateArchForHost(ai, hostHw);
    return {
      tool: toolId,
      path: p,
      source: path.resolve(p).startsWith(root + path.sep) ? 'local_tools' : 'system',
      arch: ai.arch,
      rosettaWarning: Boolean(av.rosettaWarning),
      warning: av.warning,
      version: 'Detected on host',
      verified: Boolean(av.compatible),
      registeredAt: null,
    };
  }
  if (toolId === 'demucs' || toolId === 'matchering') {
    const names = toolId === 'demucs' ? ['demucs-mlx', 'demucs'] : ['matchering', 'mg'];
    for (const nm of names) {
      const p = findBinary(nm);
      if (p) {
        const ai = inspectBinaryArch(p);
        const av = validateArchForHost(ai, hostHw);
        return {
          tool: toolId,
          path: p,
          source: path.resolve(p).startsWith(root + path.sep) ? 'local_tools' : 'system',
          arch: ai.arch,
          rosettaWarning: Boolean(av.rosettaWarning),
          warning: av.warning,
          version: 'Detected on host',
          verified: Boolean(av.compatible),
          registeredAt: null,
        };
      }
    }
  }
  if (toolId === 'vst3_dir' || toolId === 'au_dir') {
    const stdDir = toolId === 'vst3_dir'
      ? path.join(os.homedir(), 'Library', 'Audio', 'Plug-Ins', 'VST3')
      : path.join(os.homedir(), 'Library', 'Audio', 'Plug-Ins', 'Components');
    if (fs.existsSync(stdDir) && fs.statSync(stdDir).isDirectory()) {
      const ver = verifyToolTarget(toolId, stdDir, hostHw);
      if (ver.verified) {
        return {
          tool: toolId,
          path: stdDir,
          source: 'system',
          arch: ver.arch || 'unknown',
          rosettaWarning: Boolean(ver.rosettaWarning),
          warning: ver.warning || null,
          version: ver.version,
          bundleCount: ver.bundleCount || 0,
          verified: true,
          registeredAt: null,
        };
      }
    }
  }
  if (UPSCALER_SLOTS.includes(toolId)) {
    const snap = buildUpscalersSnapshot()[toolId];
    if (snap && snap.path) {
      return {
        tool: toolId,
        path: snap.path,
        source: path.resolve(snap.path).startsWith(root + path.sep) ? 'local_tools' : 'system',
        arch: hostHw.arch || 'unknown',
        rosettaWarning: false,
        warning: snap.available ? null : snap.detail,
        version: snap.detail,
        verified: Boolean(snap.available),
        registeredAt: null,
      };
    }
  }
  return null;
}

function buildToolRegistrySnapshot(runLiveVerify = false) {
  const hostHardware = detectHostHardware();
  const reg = loadToolRegistry();
  const regTools = reg.tools || {};
  const tools = {};
  for (const slot of TOOL_SLOTS) {
    const entry = regTools[slot];
    if (entry && entry.path) {
      const copy = { ...entry };
      if (!fs.existsSync(copy.path)) {
        copy.verified = false;
        copy.error = 'Registered path no longer exists on disk';
      } else if (runLiveVerify) {
        try {
          Object.assign(copy, verifyToolTarget(slot, copy.path, hostHardware));
        } catch (err) {
          copy.verified = false;
          copy.error = err.message;
        }
      }
      tools[slot] = copy;
    } else {
      tools[slot] = detectDefaultToolEntry(slot, hostHardware) || {
        tool: slot,
        path: null,
        source: null,
        arch: null,
        rosettaWarning: false,
        warning: null,
        version: null,
        verified: false,
        registeredAt: null,
      };
    }
  }
  return {
    hostHardware,
    localToolsDir: getLocalToolsPaths().root,
    tools,
  };
}

function extractArchiveToDir(srcArchive, extractDir) {
  fs.mkdirSync(extractDir, { recursive: true });
  const low = srcArchive.toLowerCase();
  if (low.endsWith('.zip')) {
    // Validate ZIP Central Directory for Zip-Slip and symlink entries before extraction
    assertSafeZipArchive(srcArchive);
    try {
      execFileSync('unzip', ['-o', '-q', srcArchive, '-d', extractDir], { timeout: 120000 });
      return;
    } catch {
      try {
        const py = process.platform === 'win32' ? 'py' : 'python3';
        const args = process.platform === 'win32' ? ['-3', '-m', 'zipfile', '-e', srcArchive, extractDir] : ['-m', 'zipfile', '-e', srcArchive, extractDir];
        execFileSync(py, args, { timeout: 120000 });
        return;
      } catch (err) {
        throw createManualFallbackError(`Failed extracting ZIP archive: ${err.message}`);
      }
    }
  }
  if (low.endsWith('.tar.gz') || low.endsWith('.tgz') || low.endsWith('.tar.xz') || low.endsWith('.tar.bz2') || low.endsWith('.tar')) {
    assertSafeTarArchive(srcArchive);
    execFileSync('tar', ['-xf', srcArchive, '-C', extractDir], { timeout: 120000 });
    return;
  }
  if (low.endsWith('.7z')) {
    for (const cmd of ['7zz', '7z', '7za']) {
      const bin = findBinary(cmd);
      if (bin) {
        execFileSync(bin, ['x', '-y', `-o${extractDir}`, srcArchive], { timeout: 120000 });
        return;
      }
    }
    throw createManualFallbackError('No .7z extractor (7z/7zz) installed for automated extraction.');
  }
  if (low.endsWith('.dmg')) {
    if (process.platform !== 'darwin') {
      throw createManualFallbackError('DMG mounting requires macOS hdiutil.');
    }
    const mountDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_dmg_'));
    try {
      execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mountDir, srcArchive], { timeout: 60000 });
      for (const ent of fs.readdirSync(mountDir, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || ent.name === 'Applications') continue;
        execFileSync('ditto', [path.join(mountDir, ent.name), path.join(extractDir, ent.name)], { timeout: 120000 });
      }
    } finally {
      try { execFileSync('hdiutil', ['detach', mountDir, '-force'], { timeout: 30000 }); } catch {}
      try { fs.rmSync(mountDir, { recursive: true, force: true }); } catch {}
    }
    return;
  }
  throw new Error(`Unsupported archive format: ${path.basename(srcArchive)}`);
}

function scanTreeForTools(rootDir) {
  const files = [];
  const bundles = [];
  let rootReal = rootDir;
  try { rootReal = fs.realpathSync(rootDir); } catch { return { files, bundles }; }
  function walk(cur, depth) {
    if (depth > 5 || !fs.existsSync(cur)) return;
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === '__MACOSX' || ent.isSymbolicLink()) continue;
      const full = path.join(cur, ent.name);
      try {
        const entReal = fs.realpathSync(full);
        if (entReal !== rootReal && !entReal.startsWith(rootReal + path.sep)) continue;
      } catch {
        continue;
      }
      const low = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (low.endsWith('.app') || low.endsWith('.vst3') || low.endsWith('.component')) {
          bundles.push(full);
        } else if (!low.endsWith('.framework')) {
          walk(full, depth + 1);
        }
      } else if (ent.isFile()) {
        files.push(full);
      }
    }
  }
  walk(rootDir, 0);
  return { files, bundles };
}

function pickToolArtifact(toolId, files, bundles) {
  const matchName = (p, targets) => {
    const base = path.basename(p).toLowerCase();
    const stem = base.endsWith('.exe') ? base.slice(0, -4) : base;
    return targets.includes(stem) || targets.includes(base);
  };
  if (toolId === 'ffmpeg') return files.find((f) => matchName(f, ['ffmpeg'])) || (files.length === 1 ? files[0] : null);
  if (toolId === 'ffprobe') return files.find((f) => matchName(f, ['ffprobe'])) || (files.length === 1 ? files[0] : null);
  if (toolId === 'demucs') {
    return files.find((f) => matchName(f, ['demucs-mlx', 'demucs', 'demucs.py']))
      || bundles.find((b) => b.toLowerCase().endsWith('.app') && /uvr|vocal|demucs/i.test(b))
      || bundles.find((b) => b.toLowerCase().endsWith('.app'))
      || (files.length === 1 ? files[0] : null);
  }
  if (toolId === 'matchering') {
    return files.find((f) => matchName(f, ['matchering', 'mg', 'matchering.py'])) || (files.length === 1 ? files[0] : null);
  }
  if (toolId === 'vst3_dir') return bundles.filter((b) => b.toLowerCase().endsWith('.vst3'));
  if (toolId === 'au_dir') return bundles.filter((b) => b.toLowerCase().endsWith('.component'));
  if (toolId === 'realesrgan') return files.find((f) => matchName(f, ['realesrgan-ncnn-vulkan', 'realesrgan-ncnn-vulkan.py'])) || (files.length === 1 ? files[0] : null);
  if (toolId === 'realcugan') return files.find((f) => matchName(f, ['realcugan-ncnn-vulkan', 'realcugan-ncnn-vulkan.py'])) || (files.length === 1 ? files[0] : null);
  if (toolId === 'waifu2x') return files.find((f) => matchName(f, ['waifu2x-ncnn-vulkan', 'waifu2x-ncnn-vulkan.py'])) || (files.length === 1 ? files[0] : null);
  if (toolId === 'mpv_shaders') return files.find((f) => matchName(f, ['mpv'])) || files.find((f) => f.toLowerCase().endsWith('.glsl')) || (files.length === 1 ? files[0] : null);
  if (toolId === 'apple_metalfx') return files.find((f) => matchName(f, ['gcut-metalfx-upscale'])) || (files.length === 1 ? files[0] : null);
  return null;
}

function installToolArtifact(toolId, artifactPath, origFilename = '') {
  const { binDir, appsDir, pluginsDir, shadersDir } = getLocalToolsPaths();
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(appsDir, { recursive: true });
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(shadersDir, { recursive: true });

  if (fs.statSync(artifactPath).isDirectory()) {
    const leaf = path.basename(artifactPath);
    let dest;
    if (toolId === 'vst3_dir' || toolId === 'au_dir') {
      const sub = path.join(pluginsDir, toolId === 'vst3_dir' ? 'vst3' : 'au');
      fs.mkdirSync(sub, { recursive: true });
      dest = path.join(sub, leaf);
    } else if (toolId === 'mpv_shaders') {
      dest = path.join(shadersDir, leaf);
    } else {
      dest = path.join(appsDir, leaf);
    }
    if (path.resolve(artifactPath) !== path.resolve(dest)) {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(artifactPath, dest, { recursive: true });
    }
    prepareMacExecutable(dest);
    return dest;
  }

  const leafName = path.basename(artifactPath);
  const low = leafName.toLowerCase();
  if (toolId === 'realesrgan' || toolId === 'realcugan' || toolId === 'waifu2x') {
    const toolDir = path.join(binDir, toolId);
    fs.mkdirSync(toolDir, { recursive: true });
    const dest = path.join(toolDir, leafName);
    if (path.resolve(artifactPath) !== path.resolve(dest)) fs.copyFileSync(artifactPath, dest);
    const parent = path.dirname(path.resolve(artifactPath));
    if (parent !== path.resolve(toolDir) && fs.existsSync(parent)) {
      for (const ent of fs.readdirSync(parent, { withFileTypes: true })) {
        if (ent.isDirectory() && ent.name.toLowerCase().startsWith('model')) {
          const mdst = path.join(toolDir, ent.name);
          fs.rmSync(mdst, { recursive: true, force: true });
          fs.cpSync(path.join(parent, ent.name), mdst, { recursive: true });
        }
      }
    }
    prepareMacExecutable(dest);
    return dest;
  }
  if (toolId === 'mpv_shaders' && low.endsWith('.glsl')) {
    const dest = path.join(shadersDir, sanitizeFilenameComponent(leafName).trim() || 'shader.glsl');
    if (path.resolve(artifactPath) !== path.resolve(dest)) fs.copyFileSync(artifactPath, dest);
    return dest;
  }
  let targetName;
  if (toolId === 'ffmpeg' || toolId === 'ffprobe') {
    const ext = (low.endsWith('.exe') || (process.platform === 'win32' && (origFilename || '').toLowerCase().includes('.exe'))) ? '.exe' : '';
    targetName = toolId + ext;
  } else {
    targetName = sanitizeFilenameComponent(leafName).trim() || toolId;
    if (targetName.startsWith('gcut_tool_')) {
      targetName = sanitizeFilenameComponent(path.basename(origFilename || toolId)).trim() || toolId;
    }
  }
  const dest = path.join(binDir, targetName);
  if (path.resolve(artifactPath) !== path.resolve(dest)) {
    fs.copyFileSync(artifactPath, dest);
  }
  prepareMacExecutable(dest);
  return dest;
}

function registerAndVerifySingleTool(toolId, artifactPath, origFilename = '', sourceKind = 'local_tools', directDir = false) {
  const hw = detectHostHardware();
  const destPath = directDir ? path.resolve(artifactPath) : installToolArtifact(toolId, artifactPath, origFilename);
  if (directDir) prepareMacExecutable(destPath);

  const ver = verifyToolTarget(toolId, destPath, hw);
  if (!ver.verified) {
    if (!directDir) {
      try { fs.rmSync(destPath, { recursive: true, force: true }); } catch {}
    }
    return { record: null, ver };
  }

  const reg = loadToolRegistry();
  reg.tools = reg.tools || {};
  const record = {
    tool: toolId,
    path: destPath,
    source: sourceKind,
    arch: ver.arch || 'unknown',
    rosettaWarning: Boolean(ver.rosettaWarning),
    warning: ver.warning || null,
    version: ver.version || 'Verified',
    isAppBundle: Boolean(ver.isAppBundle),
    bundleCount: ver.bundleCount || null,
    verified: true,
    registeredAt: new Date().toISOString(),
  };
  reg.tools[toolId] = record;
  saveToolRegistryAtomic(reg);
  return { record, ver };
}

function processToolRegistrationSource(toolId, sourcePath, origFilename = '') {
  if (!TOOL_SLOTS.includes(toolId)) throw new Error(`Unknown tool slot: ${toolId}`);
  const hw = detectHostHardware();
  const cleanName = origFilename || path.basename(sourcePath);
  const low = cleanName.toLowerCase();
  const isArchive = ['.zip', '.tar.gz', '.tgz', '.tar.xz', '.tar.bz2', '.tar', '.7z', '.dmg'].some((ext) => low.endsWith(ext));
  let tmpExtract = null;

  try {
    if (fs.statSync(sourcePath).isDirectory()) {
      if (toolId === 'vst3_dir' || toolId === 'au_dir') {
        const wantedExt = toolId === 'vst3_dir' ? '.vst3' : '.component';
        if (sourcePath.toLowerCase().endsWith(wantedExt)) {
          const { record, ver } = registerAndVerifySingleTool(toolId, sourcePath, cleanName);
          if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
          const parentDir = path.dirname(record.path);
          const dirVer = verifyToolTarget(toolId, parentDir, hw);
          record.path = parentDir;
          record.bundleCount = dirVer.bundleCount || 1;
          record.version = dirVer.version || record.version;
          const reg = loadToolRegistry();
          reg.tools[toolId] = record;
          saveToolRegistryAtomic(reg);
        } else {
          const { record, ver } = registerAndVerifySingleTool(toolId, sourcePath, cleanName, 'linked_dir', true);
          if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
        }
        refreshToolBinaries(false);
        return { ok: true, entry: loadToolRegistry().tools[toolId], hostHardware: hw, registry: buildToolRegistrySnapshot(false) };
      }
      if (sourcePath.toLowerCase().endsWith('.app')) {
        const { record, ver } = registerAndVerifySingleTool(toolId, sourcePath, cleanName);
        if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
        refreshToolBinaries(false);
        return { ok: true, entry: record, hostHardware: hw, registry: buildToolRegistrySnapshot(false) };
      }
      const { files, bundles } = scanTreeForTools(sourcePath);
      const artifact = pickToolArtifact(toolId, files, bundles);
      if (!artifact) return { ok: false, status: 400, error: `No matching ${toolId} executable found inside folder.` };
      const { record, ver } = registerAndVerifySingleTool(toolId, artifact, path.basename(artifact));
      if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
      refreshToolBinaries(toolId === 'ffmpeg');
      return { ok: true, entry: record, hostHardware: hw, registry: buildToolRegistrySnapshot(false) };
    }

    let companionRegistered = null;
    let recOut = null;
    if (isArchive) {
      tmpExtract = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_tool_ext_'));
      extractArchiveToDir(sourcePath, tmpExtract);
      const { files, bundles } = scanTreeForTools(tmpExtract);
      const artifact = pickToolArtifact(toolId, files, bundles);
      if (toolId === 'vst3_dir' || toolId === 'au_dir') {
        if (!artifact || artifact.length === 0) return { ok: false, status: 400, error: 'No plugin bundles found in archive.' };
        let lastRec = null;
        for (const bp of artifact) {
          const { record, ver } = registerAndVerifySingleTool(toolId, bp, path.basename(bp));
          if (!record && ver.archMismatch) return { ok: false, status: 400, error: ver.error, archMismatch: true, detectedArch: ver.arch, hostHardware: hw };
          if (record) lastRec = record;
        }
        if (!lastRec) return { ok: false, status: 400, error: 'Failed to register plugin bundle(s) from archive.' };
        const pRoot = path.dirname(lastRec.path);
        const dirVer = verifyToolTarget(toolId, pRoot, hw);
        lastRec.path = pRoot;
        lastRec.bundleCount = dirVer.bundleCount || 1;
        lastRec.version = dirVer.version;
        const reg = loadToolRegistry();
        reg.tools[toolId] = lastRec;
        saveToolRegistryAtomic(reg);
        return { ok: true, entry: lastRec, hostHardware: hw, registry: buildToolRegistrySnapshot(false) };
      }
      if (!artifact) return { ok: false, status: 400, error: `Could not locate ${toolId} binary inside archive ${cleanName}` };
      const { record, ver } = registerAndVerifySingleTool(toolId, artifact, path.basename(artifact));
      if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
      recOut = record;

      if (toolId === 'ffmpeg' || toolId === 'ffprobe') {
        const otherId = toolId === 'ffmpeg' ? 'ffprobe' : 'ffmpeg';
        const otherArt = pickToolArtifact(otherId, files, bundles);
        if (otherArt) {
          const { record: otherRec } = registerAndVerifySingleTool(otherId, otherArt, path.basename(otherArt));
          if (otherRec) companionRegistered = otherId;
        }
      }
    } else {
      if (toolId === 'vst3_dir' || toolId === 'au_dir') {
        return { ok: false, status: 400, error: `Select a .vst3 / .component bundle, plugin folder, or archive for ${toolId}.` };
      }
      const { record, ver } = registerAndVerifySingleTool(toolId, sourcePath, cleanName);
      if (!record) return { ok: false, status: 400, error: ver.error, archMismatch: Boolean(ver.archMismatch), detectedArch: ver.arch, hostHardware: hw };
      recOut = record;
    }
    refreshToolBinaries(toolId === 'ffmpeg' || companionRegistered === 'ffmpeg');
    return { ok: true, entry: recOut, companionRegistered, hostHardware: hw, registry: buildToolRegistrySnapshot(false) };
  } catch (err) {
    if (err && err.needsManualFallback) {
      return { ok: false, status: 422, needsManualFallback: true, filename: cleanName, tool: toolId, error: err.message, hostHardware: hw };
    }
    throw err;
  } finally {
    if (tmpExtract) {
      try { fs.rmSync(tmpExtract, { recursive: true, force: true }); } catch {}
    }
  }
}

const hwSupport = {
  h264_videotoolbox: false,
  hevc_videotoolbox: false,
  probed: false,
};

function testVideoToolboxEncoder(encoder) {
  return new Promise((resolve) => {
    if (!ffmpegPath) return resolve(false);
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', 'color=c=black:s=64x64:r=24:d=0.1',
      '-c:v', encoder,
      '-allow_sw', '1',
      '-f', 'null',
      '-',
    ];
    execFile(ffmpegPath, args, { timeout: 8000 }, (err) => {
      resolve(!err);
    });
  });
}

async function probeHardwareEncoders() {
  if (!ffmpegPath) {
    hwSupport.probed = true;
    return;
  }
  const [h264Ok, hevcOk] = await Promise.all([
    testVideoToolboxEncoder('h264_videotoolbox'),
    testVideoToolboxEncoder('hevc_videotoolbox'),
  ]);
  hwSupport.h264_videotoolbox = h264Ok;
  hwSupport.hevc_videotoolbox = hevcOk;
  hwSupport.probed = true;
}

probeHardwareEncoders();

// ---------------------------------------------------------------------------
// Helpers & Project Persistence
// ---------------------------------------------------------------------------

function sanitizeProjectId(id) {
  if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{3,64}$/.test(id)) {
    return null;
  }
  return id;
}

function getProjectPaths(projectId) {
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) return null;
  const root = path.join(PROJECTS_ROOT, safeId);
  return {
    id: safeId,
    root,
    jsonFile: path.join(root, 'project.json'),
    sourcesDir: path.join(root, 'sources'),
    cacheDir: path.join(root, 'cache'),
    exportChunksDir: path.join(root, 'cache', 'export_chunks'),
    textAssetsDir: path.join(root, 'cache', 'text_assets'),
    exportsDir: path.join(root, 'exports'),
  };
}

function ensureProjectDirs(pathsObj) {
  fs.mkdirSync(pathsObj.root, { recursive: true });
  fs.mkdirSync(pathsObj.sourcesDir, { recursive: true });
  fs.mkdirSync(pathsObj.cacheDir, { recursive: true });
  fs.mkdirSync(pathsObj.exportChunksDir, { recursive: true });
  if (pathsObj.textAssetsDir) fs.mkdirSync(pathsObj.textAssetsDir, { recursive: true });
  fs.mkdirSync(pathsObj.exportsDir, { recursive: true });
}

function readProjectJson(pathsObj) {
  if (!fs.existsSync(pathsObj.jsonFile)) return null;
  const raw = fs.readFileSync(pathsObj.jsonFile, 'utf8');
  return JSON.parse(raw);
}

function writeProjectJsonAtomic(pathsObj, project) {
  const tmpFile = `${pathsObj.jsonFile}.tmp.${process.pid}`;
  fs.writeFileSync(tmpFile, JSON.stringify(project, null, 2), 'utf8');
  fs.renameSync(tmpFile, pathsObj.jsonFile);
}

function normalizeTargetFps(val) {
  return Math.round(Number(val) || 24) === 48 ? 48 : 24;
}

function normalizeInterpolationEngine(val) {
  return String(val || '').trim().toLowerCase() === 'rife' ? 'rife' : 'ffmpeg';
}

function normalizeForced48Engine(val) {
  if (typeof val !== 'string') return null;
  const clean = val.trim().toLowerCase();
  return ALLOWED_FORCED_48_MODES.has(clean) ? clean : null;
}

function normalizeMorphEngine(val) {
  const clean = String(val || 'auto').trim().toLowerCase();
  return ALLOWED_MORPH_ENGINES.has(clean) ? clean : 'auto';
}

function normalizeMorphUpscaleMode(val) {
  const clean = String(val || 'none').trim().toLowerCase();
  return ALLOWED_MORPH_UPSCALE_MODES.has(clean) ? clean : 'none';
}

function copyAiMorphMetaFields(srcObj, dstObj) {
  dstObj.morphEngine = normalizeMorphEngine(srcObj?.morphEngine);
  dstObj.upscaleMode = normalizeMorphUpscaleMode(srcObj?.upscaleMode);
  for (const k of ['bridgeHash', 'bridgeEngineUsed', 'bridgeUpscalerUsed', 'bridgeClientKey']) {
    if (typeof srcObj?.[k] === 'string' && srcObj[k].trim()) {
      dstObj[k] = srcObj[k].trim();
    }
  }
  if (srcObj?.bridgeMeta && typeof srcObj.bridgeMeta === 'object') {
    dstObj.bridgeMeta = JSON.parse(JSON.stringify(srcObj.bridgeMeta));
  }
  return dstObj;
}

function checkProject48ExportReadiness(project, pathsObj) {
  if (normalizeTargetFps(project?.targetFps) !== 48) {
    return {
      ready: true,
      convertingCount: 0,
      unconvertedCount: 0,
      keep24Count: 0,
      code: null,
      error: null,
    };
  }
  const projEngine = normalizeInterpolationEngine(project?.interpolationEngine);
  const projId = pathsObj?.id;
  const activeKeys = new Set();
  for (const j of interpJobs.values()) {
    if (!j || j.projectId !== projId) continue;
    if (j.status === 'queued' || j.status === 'running') {
      if (j.sourceId) activeKeys.add(`${j.sourceId}::${normalizeInterpolationEngine(j.engine)}`);
    }
  }

  const sourceMap = new Map((project.sources || []).filter((s) => s && s.id).map((s) => [s.id, s]));
  const t1 = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
  const convertingPairs = new Set();
  const unconvertedPairs = new Set();
  let keep24Count = 0;

  for (const clip of t1) {
    if (!clip || !clip.sourceId) continue;
    const src = sourceMap.get(clip.sourceId);
    if (!src || src.mediaType !== 'video') continue;
    if (!src.path || !fs.existsSync(src.path)) continue;
    const clipForced = normalizeForced48Engine(clip.forced48Engine);
    if (clipForced === 'keep24') {
      keep24Count += 1;
      continue;
    }
    if (isSourceNatively48fps(src)) continue;
    const clipEng = clipForced || projEngine;
    const pairKey = `${clip.sourceId}::${clipEng}`;
    if (activeKeys.has(pairKey)) {
      convertingPairs.add(pairKey);
    } else {
      const cache48 = getSource48CachePath(pathsObj, clip.sourceId, clipEng, src);
      if (!(fs.existsSync(cache48) && fs.statSync(cache48).size > 0)) {
        unconvertedPairs.add(pairKey);
      }
    }
  }

  if (convertingPairs.size > 0) {
    return {
      ready: false,
      convertingCount: convertingPairs.size,
      unconvertedCount: unconvertedPairs.size,
      keep24Count,
      code: 'INTERP_IN_PROGRESS',
      error:
        `Cannot start 48 fps export while ${convertingPairs.size} in-use video(s) are still converting to 48 fps. ` +
        'Wait for conversion to finish or set clips to "Keep 24p".',
    };
  }
  if (unconvertedPairs.size > 0) {
    return {
      ready: false,
      convertingCount: 0,
      unconvertedCount: unconvertedPairs.size,
      keep24Count,
      code: 'UNCONVERTED_48_CLIPS',
      error:
        `Cannot start 48 fps export: ${unconvertedPairs.size} in-use video(s) are still 24 fps. ` +
        'Click "Convert In-Use Videos to 48 fps" first or set clips to "Keep 24p".',
    };
  }
  return {
    ready: true,
    convertingCount: 0,
    unconvertedCount: 0,
    keep24Count,
    code: null,
    error: null,
  };
}

const SCALE2K_ENGINE_LABELS = {
  realesrgan: 'Real-ESRGAN',
  realcugan: 'Real-CUGAN',
  waifu2x: 'Waifu2x',
  mpv_shaders: 'mpv Shaders',
  apple_metalfx: 'MetalFX',
  ffmpeg: 'FFmpeg',
};

function sanitizeVariantId(raw) {
  const s = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!s || s.toLowerCase() === 'original') return 'original';
  return s.slice(0, 32);
}

function getSourceActiveVersionId(source) {
  if (source && typeof source === 'object') {
    return sanitizeVariantId(source.activeVersionId || 'original');
  }
  if (typeof source === 'string' && source.trim()) {
    return sanitizeVariantId(source);
  }
  return 'original';
}

function getSourceVariantCachePrefix(sourceId, variantOrSource = null) {
  const vid = getSourceActiveVersionId(variantOrSource);
  if (vid === 'original') return sourceId;
  return `${sourceId}_v_${vid}`;
}

function getSource48CacheFilename(sourceId, engine, variantOrSource = null) {
  const prefix = getSourceVariantCachePrefix(sourceId, variantOrSource);
  return `${prefix}_48fps_${normalizeInterpolationEngine(engine)}.mp4`;
}

function getSource48CachePath(pathsObj, sourceId, engine, variantOrSource = null) {
  return path.join(pathsObj.cacheDir, getSource48CacheFilename(sourceId, engine, variantOrSource));
}

function getSourceRevCacheKey(variant = 'orig', engine = null) {
  if (String(variant || '').trim().toLowerCase() === '48') {
    return `48_${normalizeInterpolationEngine(engine)}`;
  }
  return 'orig';
}

function getSourceRevCacheFilename(sourceId, variant = 'orig', engine = null, variantOrSource = null) {
  const prefix = getSourceVariantCachePrefix(sourceId, variantOrSource);
  if (String(variant || '').trim().toLowerCase() === '48') {
    return `${prefix}_rev_48_${normalizeInterpolationEngine(engine)}.mp4`;
  }
  return `${prefix}_rev_orig.mp4`;
}

function getSourceRevCachePath(pathsObj, sourceId, variant = 'orig', engine = null, variantOrSource = null) {
  return path.join(pathsObj.cacheDir, getSourceRevCacheFilename(sourceId, variant, engine, variantOrSource));
}

function formatScale2kVersionLabel(mode, engine) {
  if (String(mode || '').trim().toLowerCase() === 'downscale') return '2K Downscale';
  const engKey = String(engine || 'ffmpeg').trim().toLowerCase();
  return `2K ${SCALE2K_ENGINE_LABELS[engKey] || engKey}`;
}

function normalizeSourceVersions(source, pathsObj = null, projId = null) {
  if (!source || typeof source !== 'object' || source.mediaType !== 'video') return source;
  const sid = String(source.id || '').trim();
  const rawBvs = Array.isArray(source.baseVersions) ? source.baseVersions : [];
  const bvs = [];
  const seenIds = new Set();
  for (const item of rawBvs) {
    if (!item || typeof item !== 'object' || !item.path) continue;
    const vid = sanitizeVariantId(item.id || 'original');
    if (seenIds.has(vid)) continue;
    seenIds.add(vid);
    let kind = String(item.kind || (vid === 'original' ? 'original' : 'upscale')).trim().toLowerCase();
    if (!['original', 'upscale', 'downscale'].includes(kind)) {
      kind = vid === 'original' ? 'original' : 'upscale';
    }
    const eng = kind === 'original' ? null : String(item.engine || 'ffmpeg').trim().toLowerCase();
    const label = String(item.label || (kind === 'original' ? 'Original' : formatScale2kVersionLabel(kind, eng))).trim();
    bvs.push({
      id: vid,
      kind,
      label,
      engine: eng,
      path: String(item.path),
      width: Math.max(0, Math.round(Number(item.width ?? source.width ?? 0) || 0)),
      height: Math.max(0, Math.round(Number(item.height ?? source.height ?? 0) || 0)),
      size: Math.max(0, Math.round(Number(item.size || 0) || 0)),
      storageType: item.storageType === 'copied' ? 'copied' : 'linked',
      origin: item.origin === 'copied' ? 'copied' : 'linked',
      sourceFps: Number(item.sourceFps ?? source.sourceFps ?? 24) || 24,
      createdAt: item.createdAt || source.addedAt || new Date().toISOString(),
    });
  }

  let activeId = 'original';
  if (bvs.length === 0) {
    const s2k = source.scaled2k && typeof source.scaled2k === 'object' ? source.scaled2k : null;
    const curPath = String(source.path || '').trim();
    const origPath = String(s2k?.origPath || '').trim();
    if (s2k && origPath && curPath && path.resolve(origPath) !== path.resolve(curPath)) {
      let origSz = 0;
      try { if (fs.existsSync(origPath)) origSz = fs.statSync(origPath).size; } catch {}
      bvs.push({
        id: 'original',
        kind: 'original',
        label: 'Original',
        engine: null,
        path: origPath,
        width: Math.max(0, Math.round(Number(s2k.origWidth ?? source.width ?? 0) || 0)),
        height: Math.max(0, Math.round(Number(s2k.origHeight ?? source.height ?? 0) || 0)),
        size: origSz,
        storageType: 'linked',
        origin: 'linked',
        sourceFps: Number(source.sourceFps || 24) || 24,
        createdAt: source.addedAt || new Date().toISOString(),
      });
      const detId = `2k_${crypto.createHash('sha1').update(path.basename(curPath)).digest('hex').slice(0, 6)}`;
      const mode = s2k.mode === 'downscale' ? 'downscale' : 'upscale';
      const eng = String(s2k.engine || 'ffmpeg').trim().toLowerCase();
      bvs.push({
        id: detId,
        kind: mode,
        label: formatScale2kVersionLabel(mode, eng),
        engine: eng,
        path: curPath,
        width: Math.max(0, Math.round(Number(source.width || 0) || 0)),
        height: Math.max(0, Math.round(Number(source.height || 0) || 0)),
        size: Math.max(0, Math.round(Number(source.size || 0) || 0)),
        storageType: source.storageType === 'copied' ? 'copied' : 'linked',
        origin: source.origin === 'copied' ? 'copied' : 'linked',
        sourceFps: Number(source.sourceFps || 24) || 24,
        createdAt: s2k.createdAt || new Date().toISOString(),
      });
      activeId = detId;
    } else if (curPath) {
      bvs.push({
        id: 'original',
        kind: 'original',
        label: 'Original',
        engine: null,
        path: curPath,
        width: Math.max(0, Math.round(Number(source.width || 0) || 0)),
        height: Math.max(0, Math.round(Number(source.height || 0) || 0)),
        size: Math.max(0, Math.round(Number(source.size || 0) || 0)),
        storageType: source.storageType === 'copied' ? 'copied' : 'linked',
        origin: source.origin === 'copied' ? 'copied' : 'linked',
        sourceFps: Number(source.sourceFps || 24) || 24,
        createdAt: source.addedAt || new Date().toISOString(),
      });
      activeId = 'original';
    }
  } else {
    const rawActive = sanitizeVariantId(source.activeVersionId || '');
    if (bvs.some((bv) => bv.id === rawActive)) {
      activeId = rawActive;
    } else {
      const curAbs = source.path ? path.resolve(String(source.path)) : '';
      const matched = bvs.find((bv) => curAbs && path.resolve(String(bv.path)) === curAbs);
      if (matched) activeId = matched.id;
      else if (bvs.some((bv) => bv.id === 'original')) activeId = 'original';
      else activeId = bvs[0].id;
    }
  }

  source.baseVersions = bvs;
  source.activeVersionId = activeId;

  const avail = [];
  if (pathsObj && sid) {
    const nonOrig = bvs
      .filter((bv) => bv.id !== 'original')
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const origList = bvs.filter((bv) => bv.id === 'original');
    for (const bv of [...nonOrig, ...origList]) {
      const bpath = String(bv.path || '');
      let bsz = 0;
      try { if (bpath && fs.existsSync(bpath)) bsz = fs.statSync(bpath).size; } catch { bsz = 0; }
      if (bsz <= 0) continue;
      const w = Math.max(0, Math.round(Number(bv.width || source.width || 0) || 0));
      const h = Math.max(0, Math.round(Number(bv.height || source.height || 0) || 0));
      const resStr = w > 0 && h > 0 ? `${w}×${h}` : 'Video';
      const baseFps = Math.max(1, Math.round(Number(bv.sourceFps || source.sourceFps || 24) || 24));
      for (const [eng, engLabel] of [['rife', '48p RIFE'], ['ffmpeg', '48p FFmpeg']]) {
        const c48Fn = getSource48CacheFilename(sid, eng, bv.id);
        const c48Path = path.join(pathsObj.cacheDir, c48Fn);
        let c48Sz = 0;
        try { if (fs.existsSync(c48Path)) c48Sz = fs.statSync(c48Path).size; } catch { c48Sz = 0; }
        if (c48Sz > 0) {
          avail.push({
            versionKey: `${bv.id}:48:${eng}`,
            baseVersionId: bv.id,
            baseLabel: bv.label,
            kind: bv.kind,
            engine: eng,
            scaleEngine: bv.engine || null,
            fpsMode: '48',
            fpsLabel: engLabel,
            resolution: resStr,
            width: w,
            height: h,
            size: c48Sz,
            cacheFile: c48Fn,
          });
        }
      }
      avail.push({
        versionKey: `${bv.id}:base`,
        baseVersionId: bv.id,
        baseLabel: bv.label,
        kind: bv.kind,
        engine: null,
        scaleEngine: bv.engine || null,
        fpsMode: 'base',
        fpsLabel: `${baseFps}p`,
        resolution: resStr,
        width: w,
        height: h,
        size: bsz,
      });
    }
  }
  source.availableVersions = avail;
  return source;
}

function normalizeSourceReversedCache(source, pathsObj = null, projId = null) {
  if (!source || typeof source !== 'object') return source;
  const sid = String(source.id || '').trim();
  const pid = projId || (pathsObj ? pathsObj.id : '');
  const vid = getSourceActiveVersionId(source);
  const rawMap = source.reversedCache && typeof source.reversedCache === 'object' ? source.reversedCache : {};
  const revMap = {};
  const specs = [
    ['orig', 'orig', null],
    ['48_ffmpeg', '48', 'ffmpeg'],
    ['48_rife', '48', 'rife'],
  ];
  for (const [cacheKey, variant, eng] of specs) {
    const entry = rawMap[cacheKey] && typeof rawMap[cacheKey] === 'object' ? rawMap[cacheKey] : null;
    const expectedCf = sid ? getSourceRevCacheFilename(sid, variant, eng, vid) : '';
    const cacheFile = expectedCf;
    let valid = false;
    if (pathsObj && cacheFile) {
      const fullPath = path.join(pathsObj.cacheDir, cacheFile);
      try { valid = fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0; } catch { valid = false; }
    } else if (entry && entry.cacheFile && path.basename(String(entry.cacheFile)) === expectedCf) {
      valid = true;
    }
    if (valid) {
      const createdAt = (entry && entry.createdAt) || new Date().toISOString();
      let streamUrl = entry ? entry.streamUrl : null;
      if (pid && sid) {
        streamUrl = variant === '48' && eng
          ? `/api/projects/${encodeURIComponent(pid)}/stream/${encodeURIComponent(sid)}?variant=rev48&engine=${eng}&v=${encodeURIComponent(vid)}&r=${encodeURIComponent(String(createdAt))}`
          : `/api/projects/${encodeURIComponent(pid)}/stream/${encodeURIComponent(sid)}?variant=rev&v=${encodeURIComponent(vid)}&r=${encodeURIComponent(String(createdAt))}`;
      }
      const rec = { variant, engine: eng, cacheKey, cacheFile, streamUrl, createdAt };
      if (entry) {
        for (const optK of ['durationSec', 'totalFrames', 'hasAudio', 'sourceMtimeMs', 'sourceSize']) {
          if (entry[optK] !== undefined && entry[optK] !== null) rec[optK] = entry[optK];
        }
      }
      revMap[cacheKey] = rec;
    }
  }
  source.reversedCache = revMap;
  return source;
}

function isSourceNatively48fps(source) {
  return Boolean(source && Number(source.sourceFps) >= 47.5);
}

function normalizeSourceInterpolated48(source, pathsObj = null, projId = null) {
  if (!source || typeof source !== 'object') return source;
  const sid = String(source.id || '').trim();
  const pid = projId || (pathsObj ? pathsObj.id : '');
  const vid = getSourceActiveVersionId(source);
  const rawMap =
    source.interpolated48Engines && typeof source.interpolated48Engines === 'object'
      ? source.interpolated48Engines
      : {};
  const meta = source.interpolated48 && typeof source.interpolated48 === 'object' ? source.interpolated48 : null;

  const enginesMap = {};
  for (const eng of ['ffmpeg', 'rife']) {
    let entry = rawMap[eng] && typeof rawMap[eng] === 'object' ? rawMap[eng] : null;
    if (!entry && meta && normalizeInterpolationEngine(meta.engine) === eng) {
      entry = meta;
    }
    const expectedCf = sid ? getSource48CacheFilename(sid, eng, vid) : '';
    const cacheFile = expectedCf;
    let valid = false;
    if (pathsObj && cacheFile) {
      const fullPath = path.join(pathsObj.cacheDir, cacheFile);
      try { valid = fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0; } catch { valid = false; }
    } else if (entry && entry.cacheFile && path.basename(String(entry.cacheFile)) === expectedCf) {
      valid = true;
    }
    if (valid) {
      const streamUrl = pid && sid
        ? `/api/projects/${encodeURIComponent(pid)}/stream/${encodeURIComponent(sid)}?variant=48&engine=${eng}&v=${encodeURIComponent(vid)}`
        : entry?.streamUrl || null;
      enginesMap[eng] = {
        engine: eng,
        fps: 48,
        cacheFile,
        streamUrl,
        createdAt: entry?.createdAt || new Date().toISOString(),
      };
    }
  }

  source.interpolated48Engines = enginesMap;
  const prefEng = meta ? normalizeInterpolationEngine(meta.engine) : null;
  if (prefEng && enginesMap[prefEng]) {
    source.interpolated48 = enginesMap[prefEng];
  } else if (enginesMap.rife) {
    source.interpolated48 = enginesMap.rife;
  } else if (enginesMap.ffmpeg) {
    source.interpolated48 = enginesMap.ffmpeg;
  } else {
    source.interpolated48 = null;
  }
  return source;
}

function verifyProjectSources(project, pathsObj = null) {
  if (!Array.isArray(project.sources)) project.sources = [];
  const projId = project.id || (pathsObj ? pathsObj.id : '');
  for (const src of project.sources) {
    if (!src || typeof src !== 'object') continue;
    src.missing = !src.path || !fs.existsSync(src.path);
    if (pathsObj) {
      normalizeSourceVersions(src, pathsObj, projId);
      normalizeSourceInterpolated48(src, pathsObj, projId);
      normalizeSourceReversedCache(src, pathsObj, projId);
    }
  }
  return project;
}

function getPostSpeedDurationFrames(inFrame, outFrame, speed) {
  const safeSpeed = Number(speed) > 0 ? Number(speed) : 1;
  const safeIn = Math.max(0, Math.round(inFrame || 0));
  const safeOut = Math.max(safeIn + 1, Math.round(outFrame || safeIn + 1));
  const span = Math.max(1, safeOut - safeIn);
  return Math.max(1, Math.floor(span / safeSpeed));
}

function clampColorGrade(val) {
  const n = Math.round(Number(val) || 0);
  return Math.max(-100, Math.min(100, n));
}

function clampColorGrade0100(val, defaultVal = 0) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
    return Math.max(0, Math.min(100, Math.round(defaultVal)));
  }
  const num = Number(val);
  const n = Math.round(Number.isFinite(num) ? num : defaultVal);
  return Math.max(0, Math.min(100, n));
}

function clampHueGrade(val) {
  const n = Math.round(Number(val) || 0);
  return Math.max(-180, Math.min(180, n));
}

function normalizeLutFile(val) {
  if (typeof val !== 'string') return null;
  const s = val.trim();
  if (!s || s.includes('..') || s.includes('/') || s.includes('\\')) return null;
  if (path.basename(s) !== s) return null;
  if (!RE_SAFE_LUT_FILENAME.test(s)) return null;
  return s;
}

function normalizeClipColorFields(clip) {
  const c = clip && typeof clip === 'object' ? clip : {};
  return {
    exposure: clampColorGrade(c.exposure),
    brightness: clampColorGrade(c.brightness),
    contrast: clampColorGrade(c.contrast),
    gamma: clampColorGrade(c.gamma),
    highlights: clampColorGrade(c.highlights),
    shadows: clampColorGrade(c.shadows),
    whites: clampColorGrade(c.whites),
    blacks: clampColorGrade(c.blacks),
    fade: clampColorGrade0100(c.fade, 0),
    temperature: clampColorGrade(c.temperature),
    tint: clampColorGrade(c.tint),
    saturation: clampColorGrade(c.saturation),
    vibrance: clampColorGrade(c.vibrance),
    hue: clampHueGrade(c.hue),
    red: clampColorGrade(c.red),
    green: clampColorGrade(c.green),
    blue: clampColorGrade(c.blue),
    splitShadR: clampColorGrade(c.splitShadR),
    splitShadG: clampColorGrade(c.splitShadG),
    splitShadB: clampColorGrade(c.splitShadB),
    splitMidR: clampColorGrade(c.splitMidR),
    splitMidG: clampColorGrade(c.splitMidG),
    splitMidB: clampColorGrade(c.splitMidB),
    splitHighR: clampColorGrade(c.splitHighR),
    splitHighG: clampColorGrade(c.splitHighG),
    splitHighB: clampColorGrade(c.splitHighB),
    sharpen: clampColorGrade0100(c.sharpen, 0),
    vignette: clampColorGrade(c.vignette),
    lutFile: normalizeLutFile(c.lutFile),
    lutIntensity: clampColorGrade0100(c.lutIntensity, 100),
  };
}

function evalToneCurve(t, highlights, shadows, whites, blacks, fade) {
  let y = Number(t);
  if (blacks !== 0) y += (blacks / 100) * 0.22 * Math.pow(1 - t, 4);
  if (shadows !== 0) y += (shadows / 100) * 0.24 * Math.exp(-Math.pow((t - 0.25) / 0.22, 2)) * (1 - Math.exp(-t * 14));
  if (highlights !== 0) y += (highlights / 100) * 0.24 * Math.exp(-Math.pow((t - 0.75) / 0.22, 2)) * (1 - Math.exp(-(1 - t) * 14));
  if (whites !== 0) y += (whites / 100) * 0.22 * Math.pow(t, 4);
  y = Math.max(0, Math.min(1, y));
  if (fade > 0) {
    const fadeLift = (fade / 100) * 0.22;
    y = fadeLift + y * (1 - fadeLift * 0.65);
  }
  return Math.max(0, Math.min(1, y));
}

function escapeFfmpegFilterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function getTransitionNetDelta(trans) {
  if (!trans) return 0;
  const transType = typeof trans === 'object' ? trans.type : trans;
  const r = Math.max(1, Math.round(Number(typeof trans === 'object' ? trans.rampFrames : 1) || 1));
  if (transType === 'transform') return -1;
  if (FADE_TRANSITIONS.has(transType)) return 1;
  if (OVERLAP_TRANSITIONS.has(transType)) return -r;
  if (transType === 'fast_forward') return -6 * r;
  if (transType === 'fast_backward') return r;
  if (transType === 'ai_morph') return r;
  return 0;
}

function resolveTrack1LayoutAndTransitions(track1, rawTransitions) {
  const list = Array.isArray(track1) ? track1 : [];
  const transList = Array.isArray(rawTransitions) ? rawTransitions : [];

  const clips = list.map((clip) => {
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const inFrame = Math.max(0, Math.round(clip.inFrame || 0));
    const outFrame = Math.max(inFrame + 1, Math.round(clip.outFrame || inFrame + 1));
    const durationFrames = getPostSpeedDurationFrames(inFrame, outFrame, speed);
    return {
      ...clip,
      speed,
      inFrame,
      outFrame,
      reversed: Boolean(clip.reversed),
      mirrored: Boolean(clip.mirrored),
      ...normalizeClipColorFields(clip),
      durationFrames,
      leftTransitionFrames: 0,
      rightTransitionFrames: 0,
      startEdgeFade: null,
      endEdgeFade: null,
      timelineStartFrame: 0,
    };
  });

  const transMap = new Map();
  for (const t of transList) {
    if (!t || typeof t.fromClipId !== 'string' || typeof t.toClipId !== 'string') continue;
    transMap.set(`${t.fromClipId}::${t.toClipId}`, t);
  }

  // First pass: validate per-type eligibility and assign fixed Transform footprints
  const junctionRaw = [];
  for (let i = 0; i < clips.length - 1; i += 1) {
    const a = clips[i];
    const b = clips[i + 1];
    const candidate = a.id && b.id ? transMap.get(`${a.id}::${b.id}`) : null;
    if (!candidate) {
      junctionRaw.push(null);
      continue;
    }
    const cType = candidate.type;
    const rf = Math.round(Number(candidate.rampFrames) || 0);
    if (cType === 'transform' && a.durationFrames >= 3 && b.durationFrames >= 3) {
      junctionRaw.push({ fromClipId: a.id, toClipId: b.id, type: 'transform', rampFrames: 1 });
      a.rightTransitionFrames = 1;
      b.leftTransitionFrames = 1;
    } else if (FADE_TRANSITIONS.has(cType) && a.durationFrames >= 7 && b.durationFrames >= 7) {
      junctionRaw.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: cType,
        rampFrames: Math.max(1, rf > 0 ? rf : 1),
      });
    } else if (OVERLAP_TRANSITIONS.has(cType) && a.durationFrames >= 4 && b.durationFrames >= 4) {
      const defR = WHIP_TRANSITIONS.has(cType) || cType === 'glitch' ? 8 : ZOOM_TRANSITIONS.has(cType) ? 10 : 12;
      junctionRaw.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: cType,
        rampFrames: Math.max(2, Math.min(48, rf > 0 ? rf : defR)),
      });
    } else if (cType === 'fast_forward' && a.durationFrames >= 9 && b.durationFrames >= 9) {
      junctionRaw.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: 'fast_forward',
        rampFrames: Math.max(2, Math.min(12, rf > 0 ? rf : 4)),
      });
    } else if (cType === 'fast_backward' && a.durationFrames >= 8 && b.durationFrames >= 1) {
      junctionRaw.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: 'fast_backward',
        rampFrames: Math.max(2, Math.min(16, rf > 0 ? rf : 6)),
      });
    } else if (cType === 'ai_morph' && a.durationFrames >= 1 && b.durationFrames >= 1) {
      const mObj = {
        fromClipId: a.id,
        toClipId: b.id,
        type: 'ai_morph',
        rampFrames: Math.max(2, Math.min(24, rf > 0 ? rf : 8)),
      };
      copyAiMorphMetaFields(candidate, mObj);
      junctionRaw.push(mObj);
    } else {
      junctionRaw.push(null);
    }
  }

  // Second pass: clamp transition footprints leaving >= 1 body frame per clip
  const resolvedTransitions = [];
  for (let i = 0; i < junctionRaw.length; i += 1) {
    const t = junctionRaw[i];
    if (!t) {
      resolvedTransitions.push(null);
      continue;
    }
    const tType = t.type;
    if (tType === 'transform' || tType === 'ai_morph') {
      resolvedTransitions.push({ ...t });
      continue;
    }
    const a = clips[i];
    const b = clips[i + 1];
    if (tType === 'fast_backward') {
      const maxFb = Math.min(16, Math.floor(a.durationFrames / 4));
      if (maxFb < 2) {
        resolvedTransitions.push(null);
        continue;
      }
      const ramp = Math.max(2, Math.min(t.rampFrames, maxFb));
      resolvedTransitions.push({ ...t, rampFrames: ramp });
      continue;
    }

    const bNext = junctionRaw[i + 1];
    let bReservedRight = b.rightTransitionFrames;
    if (bNext) {
      if (FADE_TRANSITIONS.has(bNext.type)) bReservedRight = 1;
      else if (OVERLAP_TRANSITIONS.has(bNext.type)) bReservedRight = 2;
      else if (bNext.type === 'fast_forward') bReservedRight = 8;
    }
    const availA = a.durationFrames - 1 - a.leftTransitionFrames;
    const availB = b.durationFrames - 1 - bReservedRight;

    let ramp = 0;
    if (FADE_TRANSITIONS.has(tType)) {
      const maxRamp = Math.min(availA, availB);
      if (maxRamp < 1) {
        resolvedTransitions.push(null);
        continue;
      }
      ramp = Math.max(1, Math.min(t.rampFrames, maxRamp));
      a.rightTransitionFrames = ramp;
      b.leftTransitionFrames = ramp;
    } else if (OVERLAP_TRANSITIONS.has(tType)) {
      const maxRamp = Math.min(48, availA, availB);
      if (maxRamp < 2) {
        resolvedTransitions.push(null);
        continue;
      }
      ramp = Math.max(2, Math.min(t.rampFrames, maxRamp));
      a.rightTransitionFrames = ramp;
      b.leftTransitionFrames = ramp;
    } else if (tType === 'fast_forward') {
      const maxRamp = Math.min(12, Math.floor(availA / 4), Math.floor(availB / 4));
      if (maxRamp < 2) {
        resolvedTransitions.push(null);
        continue;
      }
      ramp = Math.max(2, Math.min(t.rampFrames, maxRamp));
      a.rightTransitionFrames = 4 * ramp;
      b.leftTransitionFrames = 4 * ramp;
    } else {
      resolvedTransitions.push(null);
      continue;
    }
    resolvedTransitions.push({ ...t, rampFrames: ramp });
  }

  // Third pass: resolve outer-edge Fade Black / Fade White on very first/last clip (0f duration delta)
  if (clips.length >= 1) {
    const firstC = clips[0];
    const lastC = clips[clips.length - 1];
    const firstId = typeof firstC.id === 'string' ? firstC.id : '';
    const lastId = typeof lastC.id === 'string' ? lastC.id : '';
    let startCand = firstId ? transMap.get(`${TIMELINE_START_ID}::${firstId}`) : null;
    let endCand = lastId ? transMap.get(`${lastId}::${TIMELINE_END_ID}`) : null;
    if (!startCand || !FADE_TRANSITIONS.has(startCand.type)) startCand = null;
    if (!endCand || !FADE_TRANSITIONS.has(endCand.type)) endCand = null;
    if (clips.length === 1 && startCand && endCand) {
      const dur0 = firstC.durationFrames;
      const reqS = Math.max(1, Math.round(Number(startCand.rampFrames) || 12));
      const reqE = Math.max(1, Math.round(Number(endCand.rampFrames) || 12));
      if (dur0 >= 3) {
        const sr = Math.max(1, Math.min(reqS, dur0 - 2));
        const er = Math.max(1, Math.min(reqE, dur0 - 1 - sr));
        firstC.startEdgeFade = { type: startCand.type, rampFrames: sr };
        firstC.endEdgeFade = { type: endCand.type, rampFrames: er };
      } else if (dur0 === 2) {
        firstC.startEdgeFade = { type: startCand.type, rampFrames: 1 };
      }
    } else {
      if (startCand) {
        const availS = firstC.durationFrames - 1 - firstC.rightTransitionFrames;
        if (availS >= 1) {
          const reqS = Math.max(1, Math.round(Number(startCand.rampFrames) || 12));
          firstC.startEdgeFade = { type: startCand.type, rampFrames: Math.max(1, Math.min(reqS, availS)) };
        }
      }
      if (endCand) {
        const availE = lastC.durationFrames - 1 - lastC.leftTransitionFrames;
        if (availE >= 1) {
          const reqE = Math.max(1, Math.round(Number(endCand.rampFrames) || 12));
          lastC.endEdgeFade = { type: endCand.type, rampFrames: Math.max(1, Math.min(reqE, availE)) };
        }
      }
    }
  }

  let cursorFrames = 0;
  for (let i = 0; i < clips.length; i += 1) {
    clips[i].timelineStartFrame = cursorFrames;
    cursorFrames += clips[i].durationFrames;
    if (i < resolvedTransitions.length && resolvedTransitions[i]) {
      cursorFrames += getTransitionNetDelta(resolvedTransitions[i]);
    }
  }

  return {
    clips,
    junctionTransitions: resolvedTransitions,
    totalFrames: Math.max(0, cursorFrames),
  };
}

function normalizeTrackMuted(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    track0: Boolean(src.track0),
    track2: Boolean(src.track2),
    track3: Boolean(src.track3),
    track4: Boolean(src.track4),
  };
}

function normalizeMergedInto(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const pid = typeof raw.projectId === 'string' ? raw.projectId.trim() : '';
  if (!pid) return null;
  const pname = String(raw.projectName || 'Untitled Project').trim() || 'Untitled Project';
  return {
    projectId: pid,
    projectName: pname,
    mergedAt: String(raw.mergedAt || ''),
  };
}

function computeAudioMaxEndFrame(tracks) {
  if (!tracks || typeof tracks !== 'object') return 0;
  let maxEnd = 0;
  for (const tk of AUDIO_TRACK_KEYS) {
    const list = Array.isArray(tracks[tk]) ? tracks[tk] : [];
    for (const c of list) {
      if (!c || typeof c !== 'object') continue;
      const startF = Math.max(0, Math.round(Number(c.timelineStartFrame) || 0));
      const inF = Math.max(0, Math.round(Number(c.inFrame) || 0));
      const rawOut = Number(c.outFrame);
      const outF = Number.isFinite(rawOut) && rawOut > 0 ? Math.round(rawOut) : inF + 1;
      const rawSp = Number(c.speed);
      const sp = Number.isFinite(rawSp) && rawSp > 0 ? rawSp : 1;
      const durF = Math.max(1, Math.floor(Math.max(1, outF - inF) / sp));
      maxEnd = Math.max(maxEnd, startF + durF);
    }
  }
  return maxEnd;
}

function normalizeFilterOpacity(val) {
  if (val === undefined || val === null || val === '' || typeof val === 'boolean') return 100;
  const n = Number(val);
  if (!Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(100, Math.round(n / 5) * 5));
}

function normalizeVideoFilters(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const fType = String(item.type || '').trim().toLowerCase();
    if (!ALLOWED_VIDEO_FILTERS.has(fType)) continue;
    const id = String(item.id || '').trim() || `flt_${crypto.randomBytes(4).toString('hex')}`;
    const startFrame = Math.max(0, Math.round(Number(item.startFrame) || 0));
    const rawDur = Number(item.durationFrames);
    const durationFrames = Math.max(1, Math.round(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : FPS));
    out.push({ id, type: fType, startFrame, durationFrames, opacity: normalizeFilterOpacity(item.opacity) });
  }
  return out;
}

function sanitizeTrack1LockGroups(track1) {
  if (!Array.isArray(track1) || track1.length === 0) return;
  const seenGroups = new Set();
  let i = 0;
  while (i < track1.length) {
    const clip = track1[i];
    if (!clip || typeof clip !== 'object') {
      i += 1;
      continue;
    }
    const rawGid = typeof clip.lockGroupId === 'string' ? clip.lockGroupId.trim() : '';
    if (!rawGid) {
      if ('lockGroupId' in clip) delete clip.lockGroupId;
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < track1.length) {
      const nextClip = track1[j];
      const nextGid = nextClip && typeof nextClip.lockGroupId === 'string' ? nextClip.lockGroupId.trim() : '';
      if (nextGid !== rawGid) break;
      j += 1;
    }
    if (j - i < 2 || seenGroups.has(rawGid)) {
      for (let k = i; k < j; k += 1) {
        if (track1[k] && typeof track1[k] === 'object') delete track1[k].lockGroupId;
      }
    } else {
      seenGroups.add(rawGid);
      for (let k = i; k < j; k += 1) {
        track1[k].lockGroupId = rawGid;
      }
    }
    i = j;
  }
}

function sanitizeAvLockGroups(tracks) {
  if (!tracks || typeof tracks !== 'object') return;
  if (Array.isArray(tracks.track0)) {
    for (const clip of tracks.track0) {
      if (clip && typeof clip === 'object') delete clip.avLockGroupId;
    }
  }

  const byGroup = new Map();
  if (Array.isArray(tracks.track1)) {
    for (const clip of tracks.track1) {
      if (!clip || typeof clip !== 'object') continue;
      const rawGid = typeof clip.avLockGroupId === 'string' ? clip.avLockGroupId.trim() : '';
      const hasMultiVideoLock = typeof clip.lockGroupId === 'string' && clip.lockGroupId.trim();
      if (!rawGid || hasMultiVideoLock) {
        delete clip.avLockGroupId;
        continue;
      }
      clip.avLockGroupId = rawGid;
      if (!byGroup.has(rawGid)) byGroup.set(rawGid, { videos: [], audios: [] });
      byGroup.get(rawGid).videos.push(clip);
    }
  }

  for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
    const list = tracks[tk];
    if (!Array.isArray(list)) continue;
    for (const clip of list) {
      if (!clip || typeof clip !== 'object') continue;
      const rawGid = typeof clip.avLockGroupId === 'string' ? clip.avLockGroupId.trim() : '';
      if (!rawGid) {
        delete clip.avLockGroupId;
        continue;
      }
      clip.avLockGroupId = rawGid;
      if (!byGroup.has(rawGid)) byGroup.set(rawGid, { videos: [], audios: [] });
      byGroup.get(rawGid).audios.push(clip);
    }
  }

  for (const [gid, entry] of byGroup.entries()) {
    if (entry.videos.length !== 1 || entry.audios.length < 1) {
      for (const c of entry.videos) delete c.avLockGroupId;
      for (const c of entry.audios) delete c.avLockGroupId;
      continue;
    }
    entry.videos[0].avLockGroupId = gid;
    for (const c of entry.audios) {
      c.avLockGroupId = gid;
      delete c.lockGroupId;
    }
  }
}

function sanitizeAudioLockGroups(tracks) {
  if (!tracks || typeof tracks !== 'object') return;
  if (Array.isArray(tracks.track0)) {
    for (const clip of tracks.track0) {
      if (clip && typeof clip === 'object') delete clip.lockGroupId;
    }
  }

  const byGroup = new Map();
  for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
    const list = tracks[tk];
    if (!Array.isArray(list)) continue;
    for (const clip of list) {
      if (!clip || typeof clip !== 'object') continue;
      const rawGid = typeof clip.lockGroupId === 'string' ? clip.lockGroupId.trim() : '';
      if (!rawGid) {
        delete clip.lockGroupId;
        continue;
      }
      clip.lockGroupId = rawGid;
      if (!byGroup.has(rawGid)) byGroup.set(rawGid, []);
      byGroup.get(rawGid).push({ trackKey: tk, clip });
    }
  }

  let movedAny = false;
  for (const [gid, entries] of byGroup.entries()) {
    if (entries.length < 2) {
      for (const entry of entries) {
        delete entry.clip.lockGroupId;
      }
      continue;
    }
    let targetTrackKey = entries[0].trackKey;
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      if (entries.some((e) => e.trackKey === tk)) {
        targetTrackKey = tk;
        break;
      }
    }
    const moveSet = new Set(entries.filter((e) => e.trackKey !== targetTrackKey).map((e) => e.clip));
    if (moveSet.size > 0) {
      movedAny = true;
      if (!Array.isArray(tracks[targetTrackKey])) tracks[targetTrackKey] = [];
      for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
        if (tk === targetTrackKey || !Array.isArray(tracks[tk])) continue;
        tracks[tk] = tracks[tk].filter((c) => !moveSet.has(c));
      }
      const targetSet = new Set(tracks[targetTrackKey]);
      for (const entry of entries) {
        if (entry.trackKey !== targetTrackKey && !targetSet.has(entry.clip)) {
          tracks[targetTrackKey].push(entry.clip);
          targetSet.add(entry.clip);
        }
      }
    }
    for (const entry of entries) {
      entry.clip.lockGroupId = gid;
    }
  }

  if (movedAny) {
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      if (!Array.isArray(tracks[tk])) continue;
      tracks[tk].sort(
        (a, b) =>
          (Number(a?.timelineStartFrame) || 0) - (Number(b?.timelineStartFrame) || 0) ||
          String(a?.id || '').localeCompare(String(b?.id || ''))
      );
    }
  }
}

function normalizeProjectData(project) {
  if (!project || typeof project !== 'object') return project;
  if (!project.tracks || typeof project.tracks !== 'object') {
    project.tracks = { track1: [], track0: [], track2: [], track3: [], track4: [] };
  }
  project.tracks.track1 = Array.isArray(project.tracks.track1)
    ? project.tracks.track1.map((c) => {
        const next = {
          ...c,
          mirrored: Boolean(c.mirrored),
          ...normalizeClipColorFields(c),
        };
        const gid = typeof c?.lockGroupId === 'string' ? c.lockGroupId.trim() : '';
        if (gid) next.lockGroupId = gid;
        else delete next.lockGroupId;
        const avGid = typeof c?.avLockGroupId === 'string' ? c.avLockGroupId.trim() : '';
        if (avGid) next.avLockGroupId = avGid;
        else delete next.avLockGroupId;
        const fe = normalizeForced48Engine(c?.forced48Engine);
        if (fe) next.forced48Engine = fe;
        else delete next.forced48Engine;
        if (c?.a0Removed) next.a0Removed = true;
        else delete next.a0Removed;
        return next;
      })
    : [];
  sanitizeTrack1LockGroups(project.tracks.track1);

  const normalizeClipBeatFields = (clip) => {
    if (!clip || typeof clip !== 'object') return;
    const cleanMode = clip.beatMode === 'beats1' || clip.beatMode === 'beats2' ? clip.beatMode : null;
    const rawTimes = cleanMode && Array.isArray(clip.beatTimesSec) ? clip.beatTimesSec : null;
    let cleanTimes = [];
    if (cleanMode && rawTimes) {
      const seen = new Set();
      for (const v of rawTimes) {
        const num = Number(v);
        if (Number.isFinite(num) && num >= 0) {
          const r = Number(num.toFixed(4));
          if (!seen.has(r)) {
            seen.add(r);
            cleanTimes.push(r);
            if (cleanTimes.length >= 20000) break;
          }
        }
      }
      cleanTimes.sort((a, b) => a - b);
    }
    if (cleanMode && cleanTimes.length > 0) {
      clip.beatMode = cleanMode;
      clip.beatTimesSec = cleanTimes;
      const bpm = Number(clip.beatBpm);
      if (Number.isFinite(bpm) && bpm > 0) clip.beatBpm = Number(bpm.toFixed(1));
      else delete clip.beatBpm;
    } else {
      delete clip.beatMode;
      delete clip.beatTimesSec;
      delete clip.beatBpm;
    }
  };
  const normalizeClipAudioFx = (clip) => {
    if (!clip || typeof clip !== 'object') return;
    const fx = normalizeAudioFxList(clip.audioFx);
    if (fx.length > 0) clip.audioFx = fx;
    else delete clip.audioFx;
  };

  project.tracks.track0 = Array.isArray(project.tracks.track0)
    ? project.tracks.track0.map((c) => {
        const sp = Number(c && c.speed);
        const next = {
          ...c,
          speed: Number.isFinite(sp) && sp > 0 ? sp : 1,
          reversed: Boolean(c && c.reversed),
          mirrored: Boolean(c && c.mirrored),
          muted: Boolean(c && c.muted),
        };
        delete next.lockGroupId;
        delete next.avLockGroupId;
        if (c && c.independentEdit) {
          next.independentEdit = true;
          const off = Number(c.linkedOffsetFrames);
          next.linkedOffsetFrames = Number.isFinite(off) ? Math.round(off) : 0;
        } else {
          delete next.independentEdit;
          delete next.linkedOffsetFrames;
        }
        normalizeClipBeatFields(next);
        normalizeClipAudioFx(next);
        return next;
      })
    : [];
  for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
    project.tracks[tk] = Array.isArray(project.tracks[tk])
      ? project.tracks[tk].map((c) => {
          if (!c || typeof c !== 'object') return c;
          const next = { ...c };
          if ('speed' in next) {
            const sp = Number(next.speed);
            next.speed = Number.isFinite(sp) && sp > 0 ? sp : 1;
          }
          if ('reversed' in next) next.reversed = Boolean(next.reversed);
          if ('mirrored' in next) next.mirrored = Boolean(next.mirrored);
          if ('muted' in next) next.muted = Boolean(next.muted);
          const gid = typeof next.lockGroupId === 'string' ? next.lockGroupId.trim() : '';
          if (gid) next.lockGroupId = gid;
          else delete next.lockGroupId;
          const avGid = typeof next.avLockGroupId === 'string' ? next.avLockGroupId.trim() : '';
          if (avGid) next.avLockGroupId = avGid;
          else delete next.avLockGroupId;
          normalizeClipBeatFields(next);
          normalizeClipAudioFx(next);
          return next;
        })
      : [];
  }
  sanitizeAvLockGroups(project.tracks);
  sanitizeAudioLockGroups(project.tracks);
  project.trackMuted = normalizeTrackMuted(project.trackMuted);
  project.mergedInto = normalizeMergedInto(project.mergedInto);
  project.isMergeTarget = project.mergedInto ? false : Boolean(project.isMergeTarget);
  project.targetFps = normalizeTargetFps(project.targetFps);
  project.interpolationEngine = normalizeInterpolationEngine(project.interpolationEngine);
  project.tags = normalizeProjectTags(project.tags);
  const t1Ids = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
  const firstT1Id = t1Ids.length > 0 && t1Ids[0] && typeof t1Ids[0].id === 'string' ? t1Ids[0].id : null;
  const lastT1Id = t1Ids.length > 0 && t1Ids[t1Ids.length - 1] && typeof t1Ids[t1Ids.length - 1].id === 'string' ? t1Ids[t1Ids.length - 1].id : null;
  project.transitions = Array.isArray(project.transitions)
    ? project.transitions
        .filter((t) => {
          if (!t || typeof t.fromClipId !== 'string' || typeof t.toClipId !== 'string') return false;
          if (t.fromClipId === TIMELINE_START_ID) {
            return FADE_TRANSITIONS.has(t.type) && Boolean(firstT1Id) && t.toClipId === firstT1Id;
          }
          if (t.toClipId === TIMELINE_END_ID) {
            return FADE_TRANSITIONS.has(t.type) && Boolean(lastT1Id) && t.fromClipId === lastT1Id;
          }
          return ALLOWED_TRACK_TRANSITIONS.has(t.type);
        })
        .map((t) => {
          if (t.fromClipId === TIMELINE_START_ID || t.toClipId === TIMELINE_END_ID) {
            return {
              fromClipId: t.fromClipId,
              toClipId: t.toClipId,
              type: t.type,
              rampFrames: Math.max(1, Math.round(Number(t.rampFrames) || 12)),
            };
          }
          if (t.type === 'ai_morph') {
            const rf = Math.round(Number(t.rampFrames) || 0);
            const tc = {
              fromClipId: t.fromClipId,
              toClipId: t.toClipId,
              type: 'ai_morph',
              rampFrames: Math.max(2, Math.min(24, rf > 0 ? rf : 8)),
            };
            copyAiMorphMetaFields(t, tc);
            return tc;
          }
          return {
            ...t,
            rampFrames: Math.max(1, Math.round(Number(t.rampFrames) || 1)),
          };
        })
    : [];
  project.filters = normalizeVideoFilters(project.filters);
  project.texts = normalizeTextOverlays(project.texts);
  return project;
}

function sanitizeTextColor(val, fallback) {
  if (typeof val !== 'string') return fallback;
  const s = val.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^rgba?\([0-9\s.,%]+\)$/.test(s)) return s;
  return fallback;
}

function clampFloat(val, lo, hi, fallback) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function isKineticTextOverlay(tc) {
  if (!tc || typeof tc !== 'object' || tc.template === 'credits_scroll') return false;
  return KINETIC_TEXT_ANIMS.has(tc.animIn) || KINETIC_TEXT_ANIMS.has(tc.animOut);
}

function normalizeTextOverlays(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawTpl = String(item.template || 'custom').trim().toLowerCase();
    const tpl = ALLOWED_TEXT_TEMPLATES.has(rawTpl) ? rawTpl : 'custom';
    const tid = (typeof item.id === 'string' && item.id.trim().slice(0, 80)) || `txt_${crypto.randomBytes(5).toString('hex')}`;
    const startF = Math.max(0, Math.round(Number(item.startFrame) || 0));
    const durF = Math.max(2, Math.round(Number.isFinite(Number(item.durationFrames)) ? Number(item.durationFrames) : 96));
    const maxAnim = Math.max(0, Math.floor(durF / 2));

    let animIn = String(item.animIn || 'fade').trim().toLowerCase();
    let animOut = String(item.animOut || 'fade').trim().toLowerCase();
    if (!ALLOWED_TEXT_ANIMS.has(animIn)) animIn = 'fade';
    if (!ALLOWED_TEXT_ANIMS.has(animOut)) animOut = 'fade';
    if (tpl === 'credits_scroll') {
      animIn = 'credits_scroll';
      animOut = 'none';
    } else if (animIn === 'credits_scroll') {
      animIn = 'fade';
    }
    if (animOut === 'credits_scroll') animOut = 'none';

    const animInF = tpl === 'credits_scroll' || animIn === 'none'
      ? 0
      : Math.max(0, Math.min(maxAnim, Math.round(Number.isFinite(Number(item.animInFrames)) ? Number(item.animInFrames) : 14)));
    const animOutF = tpl === 'credits_scroll' || animOut === 'none'
      ? 0
      : Math.max(0, Math.min(maxAnim, Math.round(Number.isFinite(Number(item.animOutFrames)) ? Number(item.animOutFrames) : 14)));

    const rawLayer = String(item.layer || 'above_fx').trim().toLowerCase();
    const layer = ALLOWED_TEXT_LAYERS.has(rawLayer) ? rawLayer : 'above_fx';
    const rawAlign = String(item.align || 'center').trim().toLowerCase();
    const align = ALLOWED_TEXT_ALIGNS.has(rawAlign) ? rawAlign : 'center';

    const entry = {
      id: tid,
      template: tpl,
      startFrame: startF,
      durationFrames: durF,
      text: typeof item.text === 'string' ? item.text.slice(0, 4000) : '',
      subtext: typeof item.subtext === 'string' ? item.subtext.slice(0, 1000) : '',
      fontFamily: String(item.fontFamily || 'gCut Montserrat').trim().slice(0, 120) || 'gCut Montserrat',
      fontWeight: Math.max(100, Math.min(900, Math.round(Number(item.fontWeight) || 700))),
      italic: Boolean(item.italic),
      uppercase: Boolean(item.uppercase),
      fontSize: Math.max(12, Math.min(260, Math.round(Number(item.fontSize) || 60))),
      subSize: Math.max(10, Math.min(160, Math.round(Number(item.subSize) || 26))),
      letterSpacing: Math.round(clampFloat(item.letterSpacing, -10, 60, 0) * 10) / 10,
      lineHeight: Math.round(clampFloat(item.lineHeight, 0.8, 3.0, 1.25) * 100) / 100,
      align,
      color: sanitizeTextColor(item.color, '#ffffff'),
      gradientEnabled: Boolean(item.gradientEnabled),
      gradientColor2: sanitizeTextColor(item.gradientColor2, '#d9b56c'),
      gradientAngle: Math.max(0, Math.min(360, Math.round(Number(item.gradientAngle) || 90))),
      opacity: Math.round(clampFloat(item.opacity, 0, 1, 1) * 100) / 100,
      strokeWidth: Math.round(clampFloat(item.strokeWidth, 0, 24, 0) * 10) / 10,
      strokeColor: sanitizeTextColor(item.strokeColor, '#000000'),
      shadowEnabled: item.shadowEnabled === undefined ? true : Boolean(item.shadowEnabled),
      shadowColor: sanitizeTextColor(item.shadowColor, 'rgba(0,0,0,0.65)'),
      shadowBlur: Math.max(0, Math.min(60, Math.round(Number.isFinite(Number(item.shadowBlur)) ? Number(item.shadowBlur) : 12))),
      shadowOffsetX: Math.max(-40, Math.min(40, Math.round(Number(item.shadowOffsetX) || 0))),
      shadowOffsetY: Math.max(-40, Math.min(40, Math.round(Number.isFinite(Number(item.shadowOffsetY)) ? Number(item.shadowOffsetY) : 3))),
      boxEnabled: Boolean(item.boxEnabled),
      boxColor: sanitizeTextColor(item.boxColor, '#0e1116'),
      boxOpacity: Math.round(clampFloat(item.boxOpacity, 0, 1, 0.7) * 100) / 100,
      boxPadding: Math.max(0, Math.min(80, Math.round(Number.isFinite(Number(item.boxPadding)) ? Number(item.boxPadding) : 16))),
      boxRadius: Math.max(0, Math.min(80, Math.round(Number.isFinite(Number(item.boxRadius)) ? Number(item.boxRadius) : 10))),
      accentBar: Boolean(item.accentBar),
      accentColor: sanitizeTextColor(item.accentColor, '#f5b942'),
      divider: Boolean(item.divider),
      dimBackdrop: Math.round(clampFloat(item.dimBackdrop, 0, 1, 0) * 100) / 100,
      x: Math.round(clampFloat(item.x, 0, 1, 0.5) * 10000) / 10000,
      y: Math.round(clampFloat(item.y, 0, 1, 0.5) * 10000) / 10000,
      layer,
      animIn,
      animOut,
      animInFrames: animInF,
      animOutFrames: animOutF,
    };
    if (typeof item.assetHash === 'string' && RE_SAFE_TEXT_ASSET_HASH.test(item.assetHash.trim())) {
      entry.assetHash = item.assetHash.trim();
    }
    out.push(entry);
  }
  return out;
}

function computeTextAssetKeyServer(tc, width, height, fps) {
  const kinetic = isKineticTextOverlay(tc);
  const payload = {
    v: 1,
    w: Math.round(Number(width) || 1920),
    h: Math.round(Number(height) || 1080),
    template: tc.template,
    text: tc.text,
    subtext: tc.subtext,
    fontFamily: tc.fontFamily,
    fontWeight: tc.fontWeight,
    italic: Boolean(tc.italic),
    uppercase: Boolean(tc.uppercase),
    fontSize: tc.fontSize,
    subSize: tc.subSize,
    letterSpacing: tc.letterSpacing,
    lineHeight: tc.lineHeight,
    align: tc.align,
    color: tc.color,
    gradientEnabled: Boolean(tc.gradientEnabled),
    gradientColor2: tc.gradientColor2,
    gradientAngle: tc.gradientAngle,
    opacity: tc.opacity,
    strokeWidth: tc.strokeWidth,
    strokeColor: tc.strokeColor,
    shadowEnabled: Boolean(tc.shadowEnabled),
    shadowColor: tc.shadowColor,
    shadowBlur: tc.shadowBlur,
    shadowOffsetX: tc.shadowOffsetX,
    shadowOffsetY: tc.shadowOffsetY,
    boxEnabled: Boolean(tc.boxEnabled),
    boxColor: tc.boxColor,
    boxOpacity: tc.boxOpacity,
    boxPadding: tc.boxPadding,
    boxRadius: tc.boxRadius,
    accentBar: Boolean(tc.accentBar),
    accentColor: tc.accentColor,
    divider: Boolean(tc.divider),
    dimBackdrop: tc.dimBackdrop,
    x: tc.x,
    y: tc.y,
  };
  if (kinetic) {
    payload.fps = Math.round(Number(fps) || 24);
    payload.animIn = tc.animIn;
    payload.animOut = tc.animOut;
    payload.animInFrames = tc.animInFrames;
    payload.animOutFrames = tc.animOutFrames;
    payload.durationFrames = tc.durationFrames;
  }
  return crypto.createHash('sha256').update(canonicalJsonStringify(payload), 'utf8').digest('hex').slice(0, 24);
}

function validateCustomFontBytes(ext, buf) {
  if (!buf || buf.length < 16 || buf.length > MAX_CUSTOM_FONT_BYTES) return false;
  const m = buf.slice(0, 4).toString('latin1');
  if (ext === '.woff2') return m === 'wOF2';
  if (ext === '.woff') return m === 'wOFF';
  if (ext === '.otf') return m === 'OTTO';
  if (ext === '.ttf') {
    return (buf[0] === 0 && buf[1] === 1 && buf[2] === 0 && buf[3] === 0) || m === 'true' || m === 'typ1';
  }
  return false;
}

function customFontMime(ext) {
  return ({ '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.ttf': 'font/ttf' })[ext] || 'application/octet-stream';
}

function listCustomFonts() {
  fs.mkdirSync(CUSTOM_FONTS_DIR, { recursive: true });
  const entries = fs.readdirSync(CUSTOM_FONTS_DIR).sort();
  const out = [];
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    const full = path.join(CUSTOM_FONTS_DIR, entry);
    let st;
    try { st = fs.statSync(full); } catch (_) { continue; }
    if (!st.isFile()) continue;
    const ext = path.extname(entry).toLowerCase();
    if (!ALLOWED_CUSTOM_FONT_EXTS.has(ext)) continue;
    const stem = path.basename(entry, ext);
    const label = stem.replace(/[_-]+/g, ' ').trim() || stem;
    out.push({
      id: 'custom_' + stem.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase(),
      label,
      family: 'gCut Custom ' + label,
      filename: entry,
      format: ext.slice(1),
      url: '/api/fonts/file/' + encodeURIComponent(entry),
      sizeBytes: st.size,
    });
  }
  return out;
}

function parseCubeLutText(text, includeData = false) {
  if (typeof text !== 'string' || text.includes('\0')) return null;
  let is1d = null;
  let size = 0;
  let title = null;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const triplets = includeData ? [] : null;
  let tripletCount = 0;
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith('TITLE')) {
      const m = line.match(/^TITLE\s+(.*)$/i);
      if (m) title = m[1].trim().replace(/^"|"$/g, '').slice(0, 120);
      continue;
    }
    if (upper.startsWith('LUT_3D_SIZE')) {
      if (is1d !== null) return null;
      const parts = line.split(/\s+/);
      if (parts.length !== 2) return null;
      const n = Number(parts[1]);
      if (!Number.isInteger(n) || n < 2 || n > 65) return null;
      is1d = false;
      size = n;
      continue;
    }
    if (upper.startsWith('LUT_1D_SIZE')) {
      if (is1d !== null) return null;
      const parts = line.split(/\s+/);
      if (parts.length !== 2) return null;
      const n = Number(parts[1]);
      if (!Number.isInteger(n) || n < 2 || n > 65536) return null;
      is1d = true;
      size = n;
      continue;
    }
    if (upper.startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/);
      if (parts.length !== 4) return null;
      const vals = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
      if (!vals.every(Number.isFinite)) return null;
      domainMin = vals;
      continue;
    }
    if (upper.startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/);
      if (parts.length !== 4) return null;
      const vals = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
      if (!vals.every(Number.isFinite)) return null;
      domainMax = vals;
      continue;
    }
    if (upper.startsWith('LUT_3D_INPUT_RANGE') || upper.startsWith('LUT_1D_INPUT_RANGE')) {
      const parts = line.split(/\s+/);
      if (parts.length !== 3) return null;
      const r0 = Number(parts[1]);
      const r1 = Number(parts[2]);
      if (!Number.isFinite(r0) || !Number.isFinite(r1)) return null;
      domainMin = [r0, r0, r0];
      domainMax = [r1, r1, r1];
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length !== 3) return null;
    const r = Number(parts[0]);
    const g = Number(parts[1]);
    const b = Number(parts[2]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
    tripletCount += 1;
    if (includeData) triplets.push([r, g, b]);
  }
  if (is1d === null || size < 2) return null;
  const expected = is1d ? size : size * size * size;
  if (tripletCount < expected) return null;
  return {
    is1d: Boolean(is1d),
    size,
    title,
    domainMin,
    domainMax,
    expected,
    triplets: includeData ? triplets.slice(0, expected) : null,
  };
}

function validateCubeLutBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_CUSTOM_LUT_BYTES) return null;
  if (buf.includes(0)) return null;
  let text = '';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
  const parsed = parseCubeLutText(text, false);
  if (!parsed) return null;
  return { is1d: parsed.is1d, size: parsed.size, title: parsed.title };
}

function listCustomLuts() {
  fs.mkdirSync(CUSTOM_LUTS_DIR, { recursive: true });
  const entries = fs.readdirSync(CUSTOM_LUTS_DIR).sort();
  const out = [];
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    if (!normalizeLutFile(entry)) continue;
    const full = path.join(CUSTOM_LUTS_DIR, entry);
    let st;
    try { st = fs.statSync(full); } catch { continue; }
    if (!st.isFile()) continue;
    const stem = path.basename(entry, path.extname(entry));
    const label = stem.replace(/[_-]+/g, ' ').trim() || stem;
    out.push({
      filename: entry,
      label,
      url: '/api/luts/file/' + encodeURIComponent(entry),
      sizeBytes: st.size,
    });
  }
  return out;
}

function resolveCustomLutPath(lutFile) {
  const safeName = normalizeLutFile(lutFile);
  if (!safeName) return null;
  let lutsReal = '';
  try { lutsReal = fs.realpathSync(CUSTOM_LUTS_DIR); } catch { return null; }
  const candidate = path.join(lutsReal, safeName);
  try {
    const full = fs.realpathSync(candidate);
    if (!full.startsWith(lutsReal + path.sep)) return null;
    if (!fs.statSync(full).isFile()) return null;
    return full;
  } catch {
    return null;
  }
}

function getBlendedLutPath(lutPath, intensity) {
  const inten = clampColorGrade0100(intensity, 100);
  if (inten <= 0 || !lutPath || !fs.existsSync(lutPath)) return { path: null, is1d: false };
  let st;
  let text = '';
  try {
    st = fs.statSync(lutPath);
    text = fs.readFileSync(lutPath, 'utf8');
  } catch {
    return { path: null, is1d: false };
  }
  if (inten >= 100) {
    const meta = parseCubeLutText(text, false);
    if (!meta) return { path: null, is1d: false };
    return { path: lutPath, is1d: meta.is1d };
  }
  const sigRaw = `${path.resolve(lutPath)}|${Math.trunc(st.mtimeMs * 1e6)}|${st.size}|${inten}`;
  const digest = crypto.createHash('sha256').update(sigRaw, 'utf8').digest('hex').slice(0, 20);
  const cachePath = path.join(CUSTOM_LUTS_BLENDED_DIR, `${digest}_${inten}.cube`);
  if (fs.existsSync(cachePath)) {
    try {
      if (fs.statSync(cachePath).size > 0) {
        const meta = parseCubeLutText(text, false);
        if (!meta) return { path: null, is1d: false };
        return { path: cachePath, is1d: meta.is1d };
      }
    } catch {}
  }
  const parsed = parseCubeLutText(text, true);
  if (!parsed) return { path: null, is1d: false };
  const { size: n, is1d, domainMin: dmin, domainMax: dmax, triplets } = parsed;
  const p = inten / 100;
  const invP = 1 - p;
  const lines = [];
  if (parsed.title) lines.push(`TITLE "${parsed.title.replace(/"/g, '')}"`);
  lines.push(`${is1d ? 'LUT_1D_SIZE' : 'LUT_3D_SIZE'} ${n}`);
  if (dmin[0] !== 0 || dmin[1] !== 0 || dmin[2] !== 0) {
    lines.push(`DOMAIN_MIN ${dmin[0].toFixed(6)} ${dmin[1].toFixed(6)} ${dmin[2].toFixed(6)}`);
  }
  if (dmax[0] !== 1 || dmax[1] !== 1 || dmax[2] !== 1) {
    lines.push(`DOMAIN_MAX ${dmax[0].toFixed(6)} ${dmax[1].toFixed(6)} ${dmax[2].toFixed(6)}`);
  }
  const denom = Math.max(1, n - 1);
  const spanR = dmax[0] - dmin[0];
  const spanG = dmax[1] - dmin[1];
  const spanB = dmax[2] - dmin[2];
  if (is1d) {
    for (let i = 0; i < n; i += 1) {
      const t = i / denom;
      const idR = dmin[0] + spanR * t;
      const idG = dmin[1] + spanG * t;
      const idB = dmin[2] + spanB * t;
      const [vr, vg, vb] = triplets[i];
      lines.push(`${(idR * invP + vr * p).toFixed(6)} ${(idG * invP + vg * p).toFixed(6)} ${(idB * invP + vb * p).toFixed(6)}`);
    }
  } else {
    let idx = 0;
    for (let bi = 0; bi < n; bi += 1) {
      const idB = dmin[2] + spanB * (bi / denom);
      for (let gi = 0; gi < n; gi += 1) {
        const idG = dmin[1] + spanG * (gi / denom);
        for (let ri = 0; ri < n; ri += 1) {
          const idR = dmin[0] + spanR * (ri / denom);
          const [vr, vg, vb] = triplets[idx];
          idx += 1;
          lines.push(`${(idR * invP + vr * p).toFixed(6)} ${(idG * invP + vg * p).toFixed(6)} ${(idB * invP + vb * p).toFixed(6)}`);
        }
      }
    }
  }
  fs.mkdirSync(CUSTOM_LUTS_BLENDED_DIR, { recursive: true });
  const tmpPath = `${cachePath}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\n') + '\n', 'utf8');
  fs.renameSync(tmpPath, cachePath);
  return { path: cachePath, is1d };
}

function resolveTextAssetPath(tc, textAssetsDir) {
  if (!textAssetsDir) return null;
  let tdirReal = '';
  try { tdirReal = fs.realpathSync(textAssetsDir); } catch { return null; }
  if (tc && typeof tc.assetPath === 'string' && tc.assetPath.trim()) {
    try {
      const candReal = fs.realpathSync(tc.assetPath.trim());
      if (candReal.startsWith(tdirReal + path.sep) && fs.statSync(candReal).isFile() && fs.statSync(candReal).size > 0) {
        return candReal;
      }
    } catch {}
  }
  const ah = tc && tc.assetHash ? String(tc.assetHash) : '';
  if (!ah || !RE_SAFE_TEXT_ASSET_HASH.test(ah)) return null;
  const ext = isKineticTextOverlay(tc) ? '.mov' : '.png';
  const candidate = path.join(tdirReal, `${ah}${ext}`);
  try {
    const candReal = fs.realpathSync(candidate);
    if (!candReal.startsWith(tdirReal + path.sep)) return null;
    const st = fs.statSync(candReal);
    if (st.isFile() && st.size > 0) return candReal;
  } catch (_) {}
  return null;
}

function computeTrack1DurationFrames(track1, transitions = []) {
  return resolveTrack1LayoutAndTransitions(track1, transitions).totalFrames;
}

function makeDefaultProject(id, name, targetFps = 24, interpolationEngine = 'ffmpeg', tags = []) {
  const now = new Date().toISOString();
  return {
    id,
    name: name || 'Untitled Project',
    createdAt: now,
    updatedAt: now,
    fps: FPS,
    targetFps: normalizeTargetFps(targetFps),
    interpolationEngine: normalizeInterpolationEngine(interpolationEngine),
    width: 1920,
    height: 1080,
    snapEnabled: true,
    rippleSyncAudio: false,
    trackMuted: { track0: false, track2: false, track3: false, track4: false },
    isMergeTarget: false,
    mergedInto: null,
    tags: normalizeProjectTags(tags),
    sources: [],
    tracks: {
      track1: [],
      track0: [],
      track2: [],
      track3: [],
      track4: [],
    },
    transitions: [],
    filters: [],
    texts: [],
  };
}

function collectUsedSourceIds(project) {
  const usedIds = new Set();
  const tracks = project?.tracks || {};
  for (const tk of ALL_TRACK_KEYS) {
    const clips = Array.isArray(tracks[tk]) ? tracks[tk] : [];
    for (const clip of clips) {
      if (clip && clip.sourceId) usedIds.add(clip.sourceId);
    }
  }
  return usedIds;
}

function copyFileFast(srcPath, dstPath) {
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  try {
    fs.copyFileSync(srcPath, dstPath, fs.constants.COPYFILE_FICLONE);
  } catch {
    fs.copyFileSync(srcPath, dstPath);
  }
}

function listRegularRelFiles(rootDir) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  const walk = (curDir) => {
    const entries = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === '.DS_Store' || entry.name === '__MACOSX' || entry.name.startsWith('._') || entry.name.startsWith('.tmp_')) {
        continue;
      }
      const fullPath = path.join(curDir, entry.name);
      const lst = fs.lstatSync(fullPath);
      if (lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        walk(fullPath);
      } else if (lst.isFile()) {
        const relPosix = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        out.push({ relPosix, fullPath });
      }
    }
  };
  walk(rootDir);
  out.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  return out;
}

function buildProjectExportStaging(pathsObj, project, stagingDir, fullExport = false) {
  normalizeProjectData(project);
  const usedIds = collectUsedSourceIds(project);
  const allSources = Array.isArray(project.sources) ? project.sources : [];
  const targetSources = fullExport ? allSources : allSources.filter((s) => s && usedIds.has(s.id));

  const stageSources = path.join(stagingDir, 'sources');
  const stageCache = path.join(stagingDir, 'cache');
  fs.mkdirSync(stageSources, { recursive: true });
  fs.mkdirSync(stageCache, { recursive: true });

  const exportProject = JSON.parse(JSON.stringify(project));
  const usedArcNames = new Set();
  const addedCache = new Set();
  let exportedSourceFilesCount = 0;
  let exportedCacheFilesCount = 0;

  if (fullExport) {
    const diskSourceRelByReal = new Map();
    for (const { relPosix, fullPath } of listRegularRelFiles(pathsObj.sourcesDir)) {
      copyFileFast(fullPath, path.join(stageSources, ...relPosix.split('/')));
      usedArcNames.add(relPosix.toLowerCase());
      diskSourceRelByReal.set(fs.realpathSync(fullPath), relPosix);
      exportedSourceFilesCount += 1;
    }

    exportProject.sources = targetSources
      .filter((s) => s && typeof s === 'object')
      .map((src) => {
        const sCopy = JSON.parse(JSON.stringify(src));
        if (sCopy.path && fs.existsSync(sCopy.path) && fs.statSync(sCopy.path).isFile()) {
          const realP = fs.realpathSync(sCopy.path);
          let relPosix = diskSourceRelByReal.get(realP);
          if (!relPosix) {
            const rawLeaf = path.basename(sCopy.name || sCopy.path || `${sCopy.id || 'media'}.bin`);
            const ext = path.extname(rawLeaf);
            const stem = path.basename(rawLeaf, ext).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'media';
            let cand = `${stem}${ext}`;
            let counter = 1;
            while (usedArcNames.has(cand.toLowerCase())) {
              cand = `${stem}_${counter}${ext}`;
              counter += 1;
            }
            usedArcNames.add(cand.toLowerCase());
            copyFileFast(sCopy.path, path.join(stageSources, cand));
            exportedSourceFilesCount += 1;
            relPosix = cand;
          }
          sCopy.missing = false;
          sCopy.storageType = 'copied';
          sCopy.bundlePath = `sources/${relPosix}`;
          sCopy.path = `sources/${relPosix}`;
        } else {
          sCopy.missing = true;
          sCopy.storageType = 'copied';
        }
        return sCopy;
      });

    for (const { relPosix, fullPath } of listRegularRelFiles(pathsObj.cacheDir)) {
      copyFileFast(fullPath, path.join(stageCache, ...relPosix.split('/')));
      exportedCacheFilesCount += 1;
    }
  } else {
    exportProject.sources = targetSources.map((src) => {
      const sCopy = JSON.parse(JSON.stringify(src));
      const rawLeaf = path.basename(sCopy.name || sCopy.path || `${sCopy.id || 'media'}.bin`);
      const ext = path.extname(rawLeaf);
      const stem = path.basename(rawLeaf, ext).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'media';
      let cand = `${stem}${ext}`;
      let counter = 1;
      while (usedArcNames.has(cand.toLowerCase())) {
        cand = `${stem}_${counter}${ext}`;
        counter += 1;
      }
      usedArcNames.add(cand.toLowerCase());

      if (sCopy.path && fs.existsSync(sCopy.path) && fs.statSync(sCopy.path).isFile()) {
        copyFileFast(sCopy.path, path.join(stageSources, cand));
        sCopy.missing = false;
        exportedSourceFilesCount += 1;
      } else {
        sCopy.missing = true;
      }
      sCopy.storageType = 'copied';
      sCopy.bundlePath = `sources/${cand}`;
      sCopy.path = `sources/${cand}`;
      delete sCopy.interpolated48;
      delete sCopy.interpolated48Engines;
      delete sCopy.reversedCache;

      const cacheNames = new Set();
      for (const uk of ['thumbnailUrl', 'peaksUrl']) {
        if (sCopy[uk]) cacheNames.add(path.basename(String(sCopy[uk]).split('?')[0]));
      }
      if (sCopy.id && fs.existsSync(pathsObj.cacheDir)) {
        for (const entry of fs.readdirSync(pathsObj.cacheDir)) {
          if (entry.includes('_48fps_') || entry.includes('_rev_')) continue;
          if (entry.startsWith(`${sCopy.id}.`) || entry.startsWith(`${sCopy.id}_`)) {
            cacheNames.add(entry);
          }
        }
      }
      for (const cf of cacheNames) {
        if (!cf || addedCache.has(cf)) continue;
        const cfSrc = path.join(pathsObj.cacheDir, cf);
        if (fs.existsSync(cfSrc) && fs.statSync(cfSrc).isFile()) {
          copyFileFast(cfSrc, path.join(stageCache, cf));
          addedCache.add(cf);
          exportedCacheFilesCount += 1;
        }
      }
      return sCopy;
    });
  }

  fs.writeFileSync(path.join(stagingDir, 'project.json'), JSON.stringify(exportProject, null, 2), 'utf8');
  const manifest = {
    format: 'gcut-project-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    fullExport: Boolean(fullExport),
    inUseOnly: !fullExport,
    exportedSourcesCount: exportProject.sources.length,
    excludedUnusedSourcesCount: fullExport ? 0 : Math.max(0, allSources.length - targetSources.length),
    exportedSourceFilesCount,
    exportedCacheFilesCount,
    excludesRenderedExports: true,
  };
  fs.writeFileSync(path.join(stagingDir, 'gcut_bundle.json'), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

function getExtractedM4aName(videoName) {
  const leaf = path.basename(videoName || 'audio');
  const ext = path.extname(leaf);
  const stem = path.basename(leaf, ext).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'audio';
  return `${stem}.m4a`;
}

function hasAllowedExtension(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function getUniqueDestPath(dir, desiredName) {
  const ext = path.extname(desiredName);
  const base = path.basename(desiredName, ext).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'media';
  let candidate = path.join(dir, `${base}${ext}`);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base}_${counter}${ext}`);
    counter += 1;
  }
  return candidate;
}

function getMimeTypeForExt(ext) {
  switch (ext.toLowerCase()) {
    case '.mp4': return 'video/mp4';
    case '.mov': return 'video/quicktime';
    case '.mkv': return 'video/x-matroska';
    case '.wav': return 'audio/wav';
    case '.mp3': return 'audio/mpeg';
    case '.m4a': return 'audio/mp4';
    default: return 'application/octet-stream';
  }
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function hardlinkDirFiles(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (!fs.existsSync(srcDir)) return;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      hardlinkDirFiles(srcPath, destPath);
    } else if (entry.isFile()) {
      try {
        fs.linkSync(srcPath, destPath);
      } catch (err) {
        if (err.code === 'EXDEV') {
          fs.copyFileSync(srcPath, destPath);
        } else {
          throw err;
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// FFprobe Media Inspection, Thumbnail & Waveform Peak Generation
// ---------------------------------------------------------------------------

function runFfprobe(filePath) {
  return new Promise((resolve, reject) => {
    if (!ffprobePath) {
      return reject(new Error('ffprobe binary not found. Install via: brew install ffmpeg'));
    }
    const args = [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      filePath,
    ];
    execFile(ffprobePath, args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      if (err) return reject(err);
      try {
        resolve(JSON.parse(stdout));
      } catch (parseErr) {
        reject(parseErr);
      }
    });
  });
}

function parseFrameRate(rateStr) {
  if (!rateStr || typeof rateStr !== 'string') return FPS;
  if (rateStr.includes('/')) {
    const [num, den] = rateStr.split('/').map(Number);
    if (den > 0 && num > 0) return Number((num / den).toFixed(3));
  }
  const parsed = Number(rateStr);
  return parsed > 0 ? Number(parsed.toFixed(3)) : FPS;
}

function generateThumbnail(filePath, outPath, _durationSec) {
  return new Promise((resolve) => {
    if (!ffmpegPath) return resolve(false);
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-ss', '0',
      '-i', filePath,
      '-frames:v', '1',
      '-vf', 'scale=320:-1',
      '-q:v', '4',
      outPath,
    ];
    execFile(ffmpegPath, args, { timeout: 20000 }, (err) => {
      resolve(!err && fs.existsSync(outPath));
    });
  });
}

function generateWaveformPeaks(filePath, outJsonPath, targetBins = 800) {
  return new Promise((resolve) => {
    if (!ffmpegPath) return resolve(false);
    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', filePath,
      '-vn',
      '-ac', '1',
      '-ar', '8000',
      '-f', 's16le',
      'pipe:1',
    ];
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];

    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => resolve(false));
    child.on('close', (code) => {
      if (code !== 0 || chunks.length === 0) {
        return resolve(false);
      }
      const buffer = Buffer.concat(chunks);
      const totalSamples = Math.floor(buffer.length / 2);
      if (totalSamples === 0) {
        fs.writeFileSync(outJsonPath, JSON.stringify({ peaks: new Array(targetBins).fill(0) }), 'utf8');
        return resolve(true);
      }
      const binCount = Math.min(targetBins, Math.max(1, totalSamples));
      const samplesPerBin = totalSamples / binCount;
      const rawPeaks = new Array(binCount).fill(0);
      let globalMax = 0;

      for (let i = 0; i < binCount; i += 1) {
        const startIdx = Math.floor(i * samplesPerBin);
        const endIdx = Math.min(totalSamples, Math.max(startIdx + 1, Math.floor((i + 1) * samplesPerBin)));
        let maxAbs = 0;
        for (let s = startIdx; s < endIdx; s += 1) {
          const sample = Math.abs(buffer.readInt16LE(s * 2)) / 32768;
          if (sample > maxAbs) maxAbs = sample;
        }
        rawPeaks[i] = maxAbs;
        if (maxAbs > globalMax) globalMax = maxAbs;
      }

      const normFactor = globalMax > 0.0001 ? 1 / globalMax : 1;
      const peaks = rawPeaks.map((v) => Number((v * normFactor).toFixed(4)));
      fs.writeFileSync(outJsonPath, JSON.stringify({ peaks }), 'utf8');
      resolve(true);
    });
  });
}

function analyzePcmBeats(pcmBuffer, sampleRate = 11025) {
  const totalSamples = Math.floor((pcmBuffer ? pcmBuffer.length : 0) / 2);
  const durationSec = totalSamples / sampleRate;
  if (totalSamples < Math.floor(sampleRate * 0.4)) {
    return { beats1: [], beats2: [], bpm: 0, durationSec: Number(durationSec.toFixed(4)) };
  }

  const hop = 128;
  const hopRate = sampleRate / hop;
  const nFrames = Math.floor(totalSamples / hop);
  if (nFrames < 16) {
    return { beats1: [], beats2: [], bpm: 0, durationSec: Number(durationSec.toFixed(4)) };
  }

  const alpha = (2 * Math.PI * 180) / (sampleRate + 2 * Math.PI * 180);
  let lpState = 0;
  const rmsLow = new Float64Array(nFrames);
  const rmsHigh = new Float64Array(nFrames);
  const localRms = new Float64Array(nFrames);
  let globalMaxRms = 0;
  const inv32768 = 1 / 32768;
  const invHop = 1 / hop;

  for (let f = 0; f < nFrames; f += 1) {
    const base = f * hop;
    let sumL2 = 0;
    let sumH2 = 0;
    let sumX2 = 0;
    for (let k = 0; k < hop; k += 1) {
      const x = pcmBuffer.readInt16LE((base + k) * 2) * inv32768;
      lpState += alpha * (x - lpState);
      const low = lpState;
      const high = x - low;
      sumL2 += low * low;
      sumH2 += high * high;
      sumX2 += x * x;
    }
    rmsLow[f] = Math.sqrt(sumL2 * invHop);
    rmsHigh[f] = Math.sqrt(sumH2 * invHop);
    const frameRms = Math.sqrt(sumX2 * invHop);
    localRms[f] = frameRms;
    if (frameRms > globalMaxRms) globalMaxRms = frameRms;
  }

  if (globalMaxRms < 0.002) {
    return { beats1: [], beats2: [], bpm: 0, durationSec: Number(durationSec.toFixed(4)) };
  }

  const flux = new Float64Array(nFrames);
  let prevEl = 0;
  let prevEh = 0;
  for (let f = 0; f < nFrames; f += 1) {
    const elVal = Math.log1p(50 * rmsLow[f]);
    const ehVal = Math.log1p(50 * rmsHigh[f]);
    const dl = elVal - prevEl;
    const dh = ehVal - prevEh;
    flux[f] = (dl > 0 ? 1.35 * dl : 0) + (dh > 0 ? 0.85 * dh : 0);
    prevEl = elVal;
    prevEh = ehVal;
  }

  const pref = new Float64Array(nFrames + 1);
  for (let f = 0; f < nFrames; f += 1) {
    pref[f + 1] = pref[f] + flux[f];
  }

  const winHalf = 30;
  const onset = new Float64Array(nFrames);
  let maxOnset = 0;
  for (let f = 0; f < nFrames; f += 1) {
    const lo = f - winHalf < 0 ? 0 : f - winHalf;
    const hi = f + winHalf >= nFrames ? nFrames - 1 : f + winHalf;
    const localMean = (pref[hi + 1] - pref[lo]) / (hi - lo + 1);
    const val = flux[f] - localMean;
    if (val > 0) {
      onset[f] = val;
      if (val > maxOnset) maxOnset = val;
    }
  }

  if (maxOnset < 1e-6) {
    return { beats1: [], beats2: [], bpm: 0, durationSec: Number(durationSec.toFixed(4)) };
  }

  const sortedOnset = Array.from(onset).sort((a, b) => a - b);
  const p98 = sortedOnset[Math.floor(0.98 * (nFrames - 1))];
  const normScale = Math.max(p98, 0.25 * maxOnset, 1e-6);
  const invScale = 1 / normScale;
  const nonzeroIdx = [];
  for (let f = 0; f < nFrames; f += 1) {
    const scaled = onset[f] * invScale;
    onset[f] = scaled > 3 ? 3 : scaled;
    if (onset[f] > 0) nonzeroIdx.push(f);
  }

  const lagMin = Math.max(1, Math.round((60 / 180) * hopRate));
  const lagMax = Math.min(nFrames - 2, Math.round((60 / 60) * hopRate));
  let bestPeriod = Math.max(1, Math.round(0.5 * hopRate));
  let bestAc = -1;
  if (lagMax >= lagMin) {
    for (let lag = lagMin; lag <= lagMax; lag += 1) {
      const bpmCand = (60 * hopRate) / lag;
      const logRatio = Math.log2(bpmCand / 120) / 0.55;
      const prior = Math.exp(-0.5 * logRatio * logRatio);
      let s = 0;
      for (let idx = 0; idx < nonzeroIdx.length; idx += 1) {
        const f = nonzeroIdx[idx];
        if (f >= lag) s += onset[f] * onset[f - lag];
      }
      const acScore = (prior * s) / Math.max(1, nFrames - lag);
      if (acScore > bestAc) {
        bestAc = acScore;
        bestPeriod = lag;
      }
    }
  }

  if (bestAc <= 0) {
    return { beats1: [], beats2: [], bpm: 0, durationSec: Number(durationSec.toFixed(4)) };
  }

  const bpm = Number(((60 * hopRate) / bestPeriod).toFixed(1));
  const period = bestPeriod;

  const dMin = Math.max(1, Math.round(0.5 * period));
  const dMax = Math.max(dMin + 1, Math.round(1.5 * period));
  const lam = 8.0;
  const penalties = new Float64Array(dMax - dMin + 1);
  for (let d = dMin; d <= dMax; d += 1) {
    const r = Math.log(d / period);
    penalties[d - dMin] = lam * r * r;
  }

  const score = new Float64Array(nFrames);
  const backptr = new Int32Array(nFrames);
  for (let t = 0; t < nFrames; t += 1) {
    let bestPrevScore = 0;
    let bestPrevIdx = -1;
    for (let d = dMin; d <= dMax; d += 1) {
      const prevT = t - d;
      if (prevT < 0) break;
      const cand = score[prevT] - penalties[d - dMin];
      if (cand > bestPrevScore) {
        bestPrevScore = cand;
        bestPrevIdx = prevT;
      }
    }
    score[t] = onset[t] + bestPrevScore;
    backptr[t] = bestPrevIdx;
  }

  const tailStart = Math.max(0, nFrames - Math.round(1.5 * period));
  let endT = tailStart;
  let bestEndVal = -1;
  for (let t = tailStart; t < nFrames; t += 1) {
    const v = score[t] + 1e-4 * onset[t];
    if (v > bestEndVal) {
      bestEndVal = v;
      endT = t;
    }
  }

  const rawFrames = [];
  let cur = endT;
  while (cur >= 0) {
    rawFrames.push(cur);
    cur = backptr[cur];
  }
  rawFrames.reverse();

  const rmsSilenceThresh = Math.max(0.003, 0.04 * globalMaxRms);
  const refinedBeats = [];
  const minGapSec = 0.22;
  for (const t of rawFrames) {
    let bestF = t;
    let bestO = onset[t];
    for (let j = Math.max(0, t - 2); j < Math.min(nFrames, t + 3); j += 1) {
      if (onset[j] > bestO) {
        bestO = onset[j];
        bestF = j;
      }
    }
    let nearRms = 0;
    for (let j = Math.max(0, bestF - 2); j < Math.min(nFrames, bestF + 3); j += 1) {
      if (localRms[j] > nearRms) nearRms = localRms[j];
    }
    if (nearRms < rmsSilenceThresh) continue;
    const tSec = Number(((bestF * hop) / sampleRate).toFixed(4));
    if (refinedBeats.length > 0 && tSec - refinedBeats[refinedBeats.length - 1][0] < minGapSec) {
      if (bestO > refinedBeats[refinedBeats.length - 1][1]) {
        refinedBeats[refinedBeats.length - 1] = [tSec, bestO];
      }
    } else {
      refinedBeats.push([tSec, bestO]);
    }
  }

  const beats1 = refinedBeats.map((x) => x[0]);

  let onsetSum = 0;
  let peakOnset = 0;
  for (let f = 0; f < nFrames; f += 1) {
    onsetSum += onset[f];
    if (onset[f] > peakOnset) peakOnset = onset[f];
  }
  const meanAll = nFrames > 0 ? onsetSum / nFrames : 0;
  const accentThresh = Math.max(0.28 * Math.min(1.5, peakOnset), 1.5 * meanAll);
  const accentRmsThresh = Math.max(0.005, 0.06 * globalMaxRms);

  const beats2 = beats1.slice();
  const minDetailGap = 0.14;
  for (let k = 0; k < nFrames; k += 1) {
    const ok = onset[k];
    if (ok < accentThresh) continue;
    let isPeak = true;
    for (let j = Math.max(0, k - 4); j < Math.min(nFrames, k + 5); j += 1) {
      if (onset[j] > ok) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    if (k > 0 && onset[k - 1] === ok) continue;
    let nearRms = 0;
    for (let j = Math.max(0, k - 2); j < Math.min(nFrames, k + 3); j += 1) {
      if (localRms[j] > nearRms) nearRms = localRms[j];
    }
    if (nearRms < accentRmsThresh) continue;
    const tSec = Number(((k * hop) / sampleRate).toFixed(4));
    if (beats2.every((existing) => Math.abs(tSec - existing) >= minDetailGap)) {
      beats2.push(tSec);
    }
  }

  const beats2Unique = Array.from(new Set(beats2)).sort((a, b) => a - b);
  return {
    beats1,
    beats2: beats2Unique,
    bpm,
    durationSec: Number(durationSec.toFixed(4)),
  };
}

function detectAudioBeats(filePath, cacheJsonPath, force = false) {
  return new Promise((resolve) => {
    if (!ffmpegPath || !filePath || !fs.existsSync(filePath)) return resolve(null);
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      return resolve(null);
    }
    const mtimeMs = Number(st.mtimeMs.toFixed(2));
    const fsize = Number(st.size);

    if (!force && cacheJsonPath && fs.existsSync(cacheJsonPath)) {
      try {
        const cachedData = JSON.parse(fs.readFileSync(cacheJsonPath, 'utf8'));
        if (
          cachedData &&
          typeof cachedData === 'object' &&
          cachedData.version === 1 &&
          cachedData.mtimeMs === mtimeMs &&
          cachedData.size === fsize &&
          Array.isArray(cachedData.beats1) &&
          Array.isArray(cachedData.beats2)
        ) {
          return resolve({
            beats1: cachedData.beats1,
            beats2: cachedData.beats2,
            bpm: Number(cachedData.bpm) || 0,
            durationSec: Number(cachedData.durationSec) || 0,
            cached: true,
          });
        }
      } catch {
        // Recompute on corrupt cache
      }
    }

    const args = [
      '-hide_banner',
      '-loglevel', 'error',
      '-i', filePath,
      '-vn',
      '-ac', '1',
      '-ar', '11025',
      '-f', 's16le',
      'pipe:1',
    ];
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch {}
    }, 90000);

    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut || code !== 0) return resolve(null);
      const buffer = Buffer.concat(chunks);
      const analyzed = analyzePcmBeats(buffer, 11025);
      const payload = {
        version: 1,
        mtimeMs,
        size: fsize,
        beats1: analyzed.beats1,
        beats2: analyzed.beats2,
        bpm: analyzed.bpm,
        durationSec: analyzed.durationSec,
      };
      if (cacheJsonPath) {
        try {
          fs.mkdirSync(path.dirname(cacheJsonPath), { recursive: true });
          const tmpPath = `${cacheJsonPath}.tmp`;
          fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
          fs.renameSync(tmpPath, cacheJsonPath);
        } catch {
          // Ignore non-fatal cache write error
        }
      }
      resolve({
        beats1: analyzed.beats1,
        beats2: analyzed.beats2,
        bpm: analyzed.bpm,
        durationSec: analyzed.durationSec,
        cached: false,
      });
    });
  });
}

async function inspectAndCacheSource(pathsObj, projectId, filePath, originalName, storageType, existingSourceId = null) {
  const ext = path.extname(originalName || filePath).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) {
    let width = 0;
    let height = 0;
    try {
      const dims = await probeImageDimensions(filePath);
      width = Number(dims?.width) || 0;
      height = Number(dims?.height) || 0;
    } catch {}
    if (width <= 0 || height <= 0) {
      try {
        const fd = fs.openSync(filePath, 'r');
        const hdr = Buffer.alloc(24);
        fs.readSync(fd, hdr, 0, 24, 0);
        fs.closeSync(fd);
        const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        if (hdr.subarray(0, 8).equals(sig) && hdr.subarray(12, 16).toString('ascii') === 'IHDR') {
          width = hdr.readUInt32BE(16);
          height = hdr.readUInt32BE(20);
        }
      } catch {}
    }
    if (width <= 0) width = 1920;
    if (height <= 0) height = 1080;
    const sourceId = existingSourceId || `src_${crypto.randomBytes(6).toString('hex')}`;
    const thumbFile = `${sourceId}.jpg`;
    const thumbOk = await generateThumbnail(filePath, path.join(pathsObj.cacheDir, thumbFile), 1);
    const thumbnailUrl = thumbOk
      ? `/api/projects/${projectId}/cache/${thumbFile}`
      : `/api/projects/${projectId}/stream/${sourceId}`;
    let fsize = 0;
    try { fsize = fs.statSync(filePath).size; } catch {}
    return {
      id: sourceId,
      name: originalName || path.basename(filePath),
      path: filePath,
      storageType,
      mediaType: 'image',
      width,
      height,
      size: fsize,
      sourceFps: FPS,
      durationSec: 1.0,
      totalFrames: FPS,
      hasAudio: false,
      sampleRate: 0,
      channels: 0,
      missing: false,
      addedAt: new Date().toISOString(),
      thumbnailUrl,
      peaksUrl: null,
    };
  }

  const probe = await runFfprobe(filePath);
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const format = probe.format || {};

  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic === 1)
  );
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const isVideo = Boolean(videoStream) && (VIDEO_EXTENSIONS.has(ext) || Number(videoStream.width) > 0);
  const mediaType = isVideo ? 'video' : 'audio';

  let durationSec = Number(format.duration);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    durationSec = Number(videoStream?.duration || audioStream?.duration || 0);
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    durationSec = 1;
  }

  const width = videoStream ? Number(videoStream.width) || 1920 : 0;
  const height = videoStream ? Number(videoStream.height) || 1080 : 0;
  const sourceFps = videoStream ? parseFrameRate(videoStream.r_frame_rate || videoStream.avg_frame_rate) : FPS;
  const totalFrames = Math.max(1, Math.round(durationSec * FPS));
  const hasAudio = Boolean(audioStream);
  const sampleRate = audioStream ? Number(audioStream.sample_rate) || 48000 : 0;
  const channels = audioStream ? Number(audioStream.channels) || 2 : 0;

  const sourceId = existingSourceId || `src_${crypto.randomBytes(6).toString('hex')}`;
  let thumbnailUrl = null;
  let peaksUrl = null;

  if (mediaType === 'video') {
    const thumbFile = `${sourceId}.jpg`;
    const thumbOk = await generateThumbnail(filePath, path.join(pathsObj.cacheDir, thumbFile), durationSec);
    if (thumbOk) {
      thumbnailUrl = `/api/projects/${projectId}/cache/${thumbFile}`;
    }
  }

  if (hasAudio) {
    const peaksFile = `${sourceId}_peaks.json`;
    const peaksOk = await generateWaveformPeaks(filePath, path.join(pathsObj.cacheDir, peaksFile), 800);
    if (peaksOk) {
      peaksUrl = `/api/projects/${projectId}/cache/${peaksFile}`;
    }
  }

  return {
    id: sourceId,
    name: originalName || path.basename(filePath),
    path: filePath,
    storageType, // 'copied' | 'linked'
    mediaType,   // 'video' | 'audio'
    width,
    height,
    sourceFps,
    durationSec: Number(durationSec.toFixed(4)),
    totalFrames,
    hasAudio,
    sampleRate,
    channels,
    missing: false,
    addedAt: new Date().toISOString(),
    thumbnailUrl,
    peaksUrl,
  };
}

// ---------------------------------------------------------------------------
// API: System Status & macOS Directory Browser
// ---------------------------------------------------------------------------

function loadLocalVersionInfo() {
  const fallback = {
    version: '1.8.2',
    scheme: { tiny: '+0.0.1', minor: '+0.1.0', major: '+1.0.0' },
    changelog: [],
  };
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const data = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
      if (data && typeof data === 'object') {
        const version = String(data.version || '1.8.2').replace(/^v/i, '').trim() || '1.8.2';
        const scheme = data.scheme && typeof data.scheme === 'object' ? data.scheme : fallback.scheme;
        const changelog = Array.isArray(data.changelog) ? data.changelog : [];
        return { version, scheme, changelog };
      }
    }
  } catch {
    // Use fallback on malformed version.json
  }
  return fallback;
}

function parseSemverTuple(versionStr) {
  const clean = String(versionStr || '').trim().replace(/^v/i, '');
  const parts = clean.split('.').slice(0, 3).map((p) => {
    const m = /^(\d+)/.exec(p.trim());
    return m ? Number(m[1]) : 0;
  });
  while (parts.length < 3) parts.push(0);
  return parts;
}

function isNewerVersion(remoteVersion, localVersion) {
  if (!remoteVersion || typeof remoteVersion !== 'string') return false;
  const r = parseSemverTuple(remoteVersion);
  const l = parseSemverTuple(localVersion);
  for (let i = 0; i < 3; i += 1) {
    if (r[i] !== l[i]) return r[i] > l[i];
  }
  return false;
}

function checkRemoteUpdate(remoteUrl = null, timeoutMs = 5000) {
  const localInfo = loadLocalVersionInfo();
  const currentVersion = localInfo.version;
  const targetUrl = String(remoteUrl || process.env.GCUT_REMOTE_VERSION_URL || REMOTE_VERSION_URL).trim();

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    try {
      const parsed = new URL(targetUrl);
      const client = parsed.protocol === 'http:' ? http : https;
      const req = client.get(
        parsed,
        {
          headers: {
            'User-Agent': 'gCut-Updater',
            Accept: 'application/json',
            'Cache-Control': 'no-cache',
          },
        },
        (resp) => {
          let raw = '';
          resp.setEncoding('utf8');
          resp.on('data', (chunk) => { raw += chunk; });
          resp.on('end', () => {
            try {
              if (resp.statusCode < 200 || resp.statusCode >= 300) {
                throw new Error(`HTTP ${resp.statusCode}`);
              }
              const data = JSON.parse(raw);
              if (!data || !data.version) {
                throw new Error('Remote version.json missing version field');
              }
              const latestVersion = String(data.version).replace(/^v/i, '').trim();
              const remoteLog = Array.isArray(data.changelog) ? data.changelog : [];
              finish({
                currentVersion,
                latestVersion,
                updateAvailable: isNewerVersion(latestVersion, currentVersion),
                latestEntry: remoteLog[0] || null,
                checkedAt: new Date().toISOString(),
                offline: false,
              });
            } catch (err) {
              finish({
                currentVersion,
                latestVersion: null,
                updateAvailable: false,
                latestEntry: null,
                checkedAt: new Date().toISOString(),
                offline: true,
                error: err.message,
              });
            }
          });
        }
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error('Request timed out'));
      });
      req.on('error', (err) => {
        finish({
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          latestEntry: null,
          checkedAt: new Date().toISOString(),
          offline: true,
          error: err.message,
        });
      });
    } catch (err) {
      finish({
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        latestEntry: null,
        checkedAt: new Date().toISOString(),
        offline: true,
        error: err.message,
      });
    }
  });
}

app.get('/api/system/status', (_req, res) => {
  const verInfo = loadLocalVersionInfo();
  res.json({
    version: verInfo.version,
    changelog: verInfo.changelog,
    ffmpegFound: Boolean(ffmpegPath),
    ffprobeFound: Boolean(ffprobePath),
    ffmpegPath,
    ffprobePath,
    rifeFound: Boolean(rifePath && rifeModelDir),
    rifeBinaryFound: Boolean(rifePath),
    rifePath,
    rifeModelDir,
    rifeModelName: rifeModelDir ? path.basename(rifeModelDir) : null,
    realesrganFound: Boolean(realesrganPath && realesrganModelDir),
    realesrganModelName: realesrganModelName || null,
    upscalers: buildUpscalersSnapshot(),
    hwSupport,
    hostHardware: detectHostHardware(),
    localToolsDir: getLocalToolsPaths().root,
    toolRegistrySummary: Object.fromEntries(
      Object.entries(buildToolRegistrySnapshot(false).tools).map(([k, v]) => [
        k,
        { verified: Boolean(v.verified), path: v.path, arch: v.arch, rosettaWarning: Boolean(v.rosettaWarning) },
      ])
    ),
    downloadsDir: fs.existsSync(DOWNLOADS_DIR) ? DOWNLOADS_DIR : os.homedir(),
    projectsRoot: PROJECTS_ROOT,
    csrfToken: SESSION_CSRF_TOKEN,
    installHint: 'brew install ffmpeg',
  });
});

app.get('/api/tools/registry', (_req, res) => {
  res.json(buildToolRegistrySnapshot(false));
});

const toolUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(TOOL_TMP_UPLOAD_DIR, { recursive: true });
    cb(null, TOOL_TMP_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const safe = sanitizeFilenameComponent(path.basename(file.originalname || 'tool')).trim() || 'tool';
    cb(null, `gcut_tool_${crypto.randomBytes(4).toString('hex')}_${safe}`);
  },
});
const toolUploadMiddleware = multer({ storage: toolUploadStorage });

app.post('/api/tools/registry/upload', toolUploadMiddleware.any(), (req, res) => {
  const uploaded = req.files || [];
  const cleanup = () => {
    for (const f of uploaded) {
      try { if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch {}
    }
  };
  try {
    const toolId = String(req.query.tool || '').trim();
    if (!TOOL_SLOTS.includes(toolId)) {
      cleanup();
      return res.status(400).json({ error: `Invalid tool slot: ${toolId}` });
    }
    if (uploaded.length === 0) {
      return res.status(400).json({ error: 'No tool file or archive uploaded' });
    }
    const f0 = uploaded[0];
    const result = processToolRegistrationSource(toolId, f0.path, f0.originalname || '');
    return res.status(result.ok ? 200 : (result.status || 400)).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  } finally {
    cleanup();
  }
});

app.post('/api/tools/registry/register-path', (req, res) => {
  try {
    const toolId = String(req.body?.tool || '').trim();
    const rawPath = String(req.body?.path || '').trim();
    if (!TOOL_SLOTS.includes(toolId)) return res.status(400).json({ error: `Invalid tool slot: ${toolId}` });
    if (!rawPath) return res.status(400).json({ error: 'File or bundle path is required' });
    const resolved = path.resolve(rawPath.startsWith('~/') ? path.join(os.homedir(), rawPath.slice(2)) : rawPath);
    if (!fs.existsSync(resolved)) return res.status(404).json({ error: `Path does not exist: ${resolved}` });
    const result = processToolRegistrationSource(toolId, resolved, path.basename(resolved));
    return res.status(result.ok ? 200 : (result.status || 400)).json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/tools/registry/verify', (req, res) => {
  try {
    const toolId = String(req.body?.tool || '').trim();
    const hw = detectHostHardware();
    const { root, binDir, appsDir, pluginsDir } = getLocalToolsPaths();
    const targets = TOOL_SLOTS.includes(toolId) ? [toolId] : [...TOOL_SLOTS];
    const reg = loadToolRegistry();
    reg.tools = reg.tools || {};

    for (const slot of targets) {
      const cur = reg.tools[slot];
      let candPath = (cur && cur.path) ? String(cur.path) : null;
      if (!candPath || !fs.existsSync(candPath)) {
        if (slot === 'ffmpeg' || slot === 'ffprobe') {
          candPath = findBinary(slot);
        } else if (slot === 'demucs' || slot === 'matchering') {
          for (const dir of [binDir, appsDir]) {
            if (fs.existsSync(dir)) {
              const { files, bundles } = scanTreeForTools(dir);
              const picked = pickToolArtifact(slot, files, bundles);
              if (picked) { candPath = picked; break; }
            }
          }
          if (!candPath) candPath = detectDefaultToolEntry(slot, hw)?.path || null;
        } else {
          const sub = path.join(pluginsDir, slot === 'vst3_dir' ? 'vst3' : 'au');
          candPath = fs.existsSync(sub) ? sub : (detectDefaultToolEntry(slot, hw)?.path || null);
        }
      }
      if (candPath && fs.existsSync(candPath)) {
        try {
          const ver = verifyToolTarget(slot, candPath, hw);
          reg.tools[slot] = {
            tool: slot,
            path: candPath,
            source: path.resolve(candPath).startsWith(root + path.sep) ? 'local_tools' : 'system',
            arch: ver.arch || 'unknown',
            rosettaWarning: Boolean(ver.rosettaWarning),
            warning: ver.warning || null,
            version: ver.version || null,
            isAppBundle: Boolean(ver.isAppBundle),
            bundleCount: ver.bundleCount || null,
            verified: Boolean(ver.verified),
            error: ver.error || null,
            registeredAt: cur?.registeredAt || new Date().toISOString(),
          };
        } catch (err) {
          reg.tools[slot] = { tool: slot, path: candPath, verified: false, needsManualFallback: true, error: err.message };
        }
      } else if (cur) {
        delete reg.tools[slot];
      }
    }

    saveToolRegistryAtomic(reg);
    refreshToolBinaries(true);
    res.json({ ok: true, registry: buildToolRegistrySnapshot(false) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/tools/registry/:toolId', (req, res) => {
  const toolId = String(req.params.toolId || '').trim();
  if (!TOOL_SLOTS.includes(toolId)) return res.status(400).json({ error: `Invalid tool slot: ${toolId}` });
  try {
    const deleteFile = String(req.query.deleteFile || '') === '1';
    const { root } = getLocalToolsPaths();
    const reg = loadToolRegistry();
    reg.tools = reg.tools || {};
    const removed = reg.tools[toolId];
    delete reg.tools[toolId];
    saveToolRegistryAtomic(reg);
    if (deleteFile && removed?.path) {
      const p = path.resolve(String(removed.path));
      if (p.startsWith(root + path.sep) && fs.existsSync(p)) {
        fs.rmSync(p, { recursive: true, force: true });
      }
    }
    refreshToolBinaries(true);
    res.json({ ok: true, removed: toolId, registry: buildToolRegistrySnapshot(false) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/system/version', (_req, res) => {
  res.json(loadLocalVersionInfo());
});

app.get('/api/system/check-update', async (_req, res) => {
  const result = await checkRemoteUpdate();
  res.json(result);
});

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    app: 'gCut',
    port: Number(process.env.PORT) || (req.socket && req.socket.localPort) || null,
    ts: Date.now(),
  });
});

function runExecFile(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || 'Command failed').trim();
        reject(new Error(msg));
        return;
      }
      resolve({ stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

app.post('/api/system/update', async (req, res) => {
  const appDir = __dirname;
  const repoUrl = 'https://github.com/archpawell/gCut.git';
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_assets_bak_'));
  try { fs.chmodSync(backupDir, 0o700); } catch {}
  const updateLogPath = path.join(MONTAGE_ROOT, 'update.log');
  const essentialAssets = ['LOGO_W.png', 'LOGO_B.png', 'magnet.png'];

  try {
    fs.mkdirSync(MONTAGE_ROOT, { recursive: true });
    // 1. Back up essential UI image assets into private 0700 temp directory before resetting/updating
    for (const assetName of essentialAssets) {
      const candidates = [
        path.join(appDir, 'public', assetName),
        path.join(appDir, assetName),
      ];
      const existing = candidates.find((p) => fs.existsSync(p));
      if (existing) {
        fs.copyFileSync(existing, path.join(backupDir, assetName));
      }
    }

    // 2. Pull latest from standalone GitHub repository without touching ~/Documents/MontageStudio/
    const hasGit = fs.existsSync(path.join(appDir, '.git'));
    if (hasGit) {
      const updateScript = `
        set -e
        cd "$1"
        if git remote get-url origin >/dev/null 2>&1; then
          git remote set-url origin "$2"
        else
          git remote add origin "$2"
        fi
        if ! git diff --quiet || ! git diff --cached --quiet; then
          git stash push -m "gcut-auto-backup-$(date +%s)" >/dev/null 2>&1 || true
        fi
        git fetch origin
        git reset --hard origin/main
      `;
      await runExecFile('/bin/bash', ['-c', updateScript, 'gcut-git-update', appDir, repoUrl], {
        timeout: 90000,
      });
    } else {
      const cloneScript = `
        set -e
        TMP_CLONE="$(mktemp -d)"
        trap 'rm -rf "$TMP_CLONE"' EXIT
        chmod 700 "$TMP_CLONE"
        git clone --branch main "$2" "$TMP_CLONE"
        cp -a "$TMP_CLONE"/. "$1"/
      `;
      await runExecFile('/bin/bash', ['-c', cloneScript, 'gcut-git-clone', appDir, repoUrl], {
        timeout: 120000,
      });
    }

    // 3. Ensure essential image assets exist in public/ (and root), restoring from backup if missing
    fs.mkdirSync(PUBLIC_DIR, { recursive: true });
    for (const assetName of essentialAssets) {
      const pubAsset = path.join(PUBLIC_DIR, assetName);
      const rootAsset = path.join(appDir, assetName);
      const bakAsset = path.join(backupDir, assetName);
      if (!fs.existsSync(pubAsset)) {
        if (fs.existsSync(rootAsset)) {
          fs.copyFileSync(rootAsset, pubAsset);
        } else if (fs.existsSync(bakAsset)) {
          fs.copyFileSync(bakAsset, pubAsset);
        }
      }
      if (!fs.existsSync(rootAsset) && fs.existsSync(pubAsset)) {
        fs.copyFileSync(pubAsset, rootAsset);
      }
    }

    // 4. Ensure start.command is executable
    const startCmdPath = path.join(appDir, 'start.command');
    if (fs.existsSync(startCmdPath)) {
      fs.chmodSync(startCmdPath, 0o755);
    }

    const activePort = Number(process.env.PORT) || (req.socket && req.socket.localPort) || 3456;
    res.json({ ok: true, status: 'restarting', port: activePort });

    // 5. Detached restart script: terminate only LISTEN server PID on port and relaunch cleanly
    const restartScript = `
      sleep 0.35
      PIDS=$(lsof -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true)
      if [ -n "$PIDS" ]; then
        echo "$PIDS" | xargs kill -TERM 2>/dev/null || true
      fi
      for _ in $(seq 1 25); do
        if ! lsof -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; then
          break
        fi
        sleep 0.15
      done
      STILL=$(lsof -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true)
      if [ -n "$STILL" ]; then
        echo "$STILL" | xargs kill -9 2>/dev/null || true
        sleep 0.15
      fi
      cd "$2"
      chmod +x ./start.command
      nohup env GCUT_NO_OPEN=1 PORT="$1" ./start.command >"$3" 2>&1 &
    `;
    setTimeout(() => {
      const child = spawn('/bin/bash', ['-c', restartScript, 'gcut-restart', String(activePort), appDir, updateLogPath], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    }, 100);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to update from GitHub' });
  } finally {
    try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch {}
  }
});

app.get('/api/fs/browse', (req, res) => {
  try {
    const requested = typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : (fs.existsSync(DOWNLOADS_DIR) ? DOWNLOADS_DIR : os.homedir());
    const rawFilter = String(req.query.filter || '');
    const browseFilter = rawFilter === 'png' ? 'png' : (rawFilter === 'tools' ? 'tools' : 'media');

    const resolvedDir = path.resolve(requested);
    if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
      return res.status(400).json({ error: `Directory not found: ${resolvedDir}` });
    }

    const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
    const directories = [];
    const files = [];

    for (const entry of entries) {
      // Strictly filter out hidden dotfiles such as .DS_Store
      if (entry.name.startsWith('.')) continue;

      const fullPath = path.join(resolvedDir, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        const changeMs = Math.max(Number(stat.mtimeMs) || 0, Number(stat.ctimeMs) || 0);
        const ext = path.extname(entry.name).toLowerCase();
        const isBundle = browseFilter === 'tools' && stat.isDirectory() && (ext === '.app' || ext === '.vst3' || ext === '.component');
        const matchesFilter = browseFilter === 'png'
          ? ext === '.png'
          : (browseFilter === 'tools'
            ? (TOOL_ARCHIVE_EXTS.has(ext) || ['.py', '.sh', '.exe', ''].includes(ext) || Boolean(stat.mode & 0o111))
            : hasAllowedExtension(entry.name));
        if (isBundle) {
          files.push({
            name: entry.name,
            path: fullPath,
            isDirectory: false,
            isBundle: true,
            ext,
            size: stat.size,
            changeMs,
            mtime: stat.mtime.toISOString(),
          });
        } else if (stat.isDirectory()) {
          directories.push({
            name: entry.name,
            path: fullPath,
            isDirectory: true,
            changeMs,
          });
        } else if (stat.isFile() && matchesFilter) {
          files.push({
            name: entry.name,
            path: fullPath,
            isDirectory: false,
            ext,
            size: stat.size,
            changeMs,
            mtime: stat.mtime.toISOString(),
          });
        }
      } catch {
        // Ignore unreadable permission-locked items or broken symlinks
      }
    }

    const cmpAlpha = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    directories.sort(cmpAlpha);
    files.sort(cmpAlpha);
    const combinedEntries = [...directories, ...files].sort(
      (a, b) => (b.changeMs - a.changeMs) || cmpAlpha(a, b)
    );

    const parentDir = path.dirname(resolvedDir);
    const home = os.homedir();
    const shortcutList = [
      { label: 'Downloads', path: path.join(home, 'Downloads') },
      { label: 'Desktop', path: path.join(home, 'Desktop') },
      { label: 'Documents', path: path.join(home, 'Documents') },
      { label: 'Movies', path: path.join(home, 'Movies') },
      { label: 'Home', path: home },
    ];
    if (browseFilter === 'tools') {
      shortcutList.push(
        { label: 'Applications', path: '/Applications' },
        { label: 'Audio Plug-Ins', path: path.join(home, 'Library', 'Audio', 'Plug-Ins') },
        { label: 'Local Tools', path: getLocalToolsPaths().root }
      );
    }
    const shortcuts = shortcutList.filter((s) => fs.existsSync(s.path));

    res.json({
      currentDir: resolvedDir,
      parentDir: parentDir !== resolvedDir ? parentDir : null,
      shortcuts,
      entries: combinedEntries,
      directories,
      files,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API: 4K PNG -> 1920x1080 PNG Converter
// ---------------------------------------------------------------------------

const MAX_PNG_CONVERT_BATCH = 50;
const PNG_TMP_UPLOAD_DIR = path.join(os.tmpdir(), 'gcut_png_uploads');
const convertedPngRegistry = new Map();

function registerConvertedPng(filePath) {
  const token = crypto.randomBytes(8).toString('hex');
  convertedPngRegistry.set(token, {
    filePath,
    filename: path.basename(filePath),
  });
  if (convertedPngRegistry.size > 200) {
    const oldestKey = convertedPngRegistry.keys().next().value;
    if (oldestKey) convertedPngRegistry.delete(oldestKey);
  }
  return token;
}

async function probeImageDimensions(filePath) {
  try {
    const info = await runFfprobe(filePath);
    const stream = (info.streams || []).find((s) => Number(s.width) > 0 && Number(s.height) > 0);
    return {
      width: Number(stream?.width) || 0,
      height: Number(stream?.height) || 0,
    };
  } catch {
    return { width: 0, height: 0 };
  }
}

function runFfmpegExec(args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      return reject(new Error('FFmpeg not found. Install via: brew install ffmpeg'));
    }
    execFile(ffmpegPath, args, { timeout: timeoutMs }, (err, _stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message || 'FFmpeg conversion failed').trim();
        return reject(new Error(msg));
      }
      resolve();
    });
  });
}

async function convertPngTo1080p(inputPath, outDir, originalName) {
  if (!ffmpegPath) {
    throw new Error('FFmpeg not found. Install via: brew install ffmpeg');
  }
  fs.mkdirSync(outDir, { recursive: true });
  const dims = await probeImageDimensions(inputPath);
  const rawName = originalName || path.basename(inputPath);
  const ext = path.extname(rawName);
  const base = path.basename(rawName, ext) || 'image';
  const outPath = getUniqueDestPath(outDir, `${base}_1080p.png`);

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel', 'error',
    '-i', inputPath,
    '-vf', 'scale=1920:1080:flags=lanczos:force_original_aspect_ratio=increase,crop=1920:1080',
    '-frames:v', '1',
    '-c:v', 'png',
    '-compression_level', '6',
    outPath,
  ];
  await runFfmpegExec(args, 60000);

  if (!fs.existsSync(outPath)) {
    throw new Error(`Failed to write converted PNG for ${rawName}`);
  }
  const outStat = fs.statSync(outPath);
  const token = registerConvertedPng(outPath);

  return {
    id: token,
    originalName: rawName,
    outputName: path.basename(outPath),
    outputPath: outPath,
    outputDir: outDir,
    origWidth: dims.width,
    origHeight: dims.height,
    width: 1920,
    height: 1080,
    size: outStat.size,
    downloadUrl: `/api/tools/png1080/download/${token}`,
  };
}

const pngUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(PNG_TMP_UPLOAD_DIR, { recursive: true });
    cb(null, PNG_TMP_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() === '.png' ? '.png' : '.img';
    cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const pngUploadMiddleware = multer({ storage: pngUploadStorage });

app.post('/api/tools/png1080/upload', pngUploadMiddleware.array('files'), async (req, res) => {
  const uploadedFiles = req.files || [];
  const cleanupTemp = () => {
    for (const f of uploadedFiles) {
      try {
        if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
      } catch {
        // Ignore temp file cleanup errors
      }
    }
  };

  if (!ffmpegPath) {
    cleanupTemp();
    return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  }
  if (uploadedFiles.length === 0) {
    return res.status(400).json({ error: 'No PNG files uploaded' });
  }
  if (uploadedFiles.length > MAX_PNG_CONVERT_BATCH) {
    cleanupTemp();
    return res.status(400).json({
      error: `Batch limit exceeded: maximum ${MAX_PNG_CONVERT_BATCH} PNG files can be converted at once.`,
    });
  }

  try {
    const targetDir = fs.existsSync(DOWNLOADS_DIR) ? DOWNLOADS_DIR : os.homedir();
    fs.mkdirSync(targetDir, { recursive: true });

    const converted = [];
    const errors = [];

    for (const file of uploadedFiles) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (ext !== '.png') {
        errors.push(`Skipped non-PNG file: ${file.originalname}`);
        continue;
      }
      try {
        const result = await convertPngTo1080p(file.path, targetDir, file.originalname);
        converted.push(result);
      } catch (err) {
        errors.push(`${file.originalname}: ${err.message}`);
      }
    }

    res.json({ converted, errors, outputDir: targetDir });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    cleanupTemp();
  }
});

app.post('/api/tools/png1080/paths', async (req, res) => {
  if (!ffmpegPath) {
    return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  }
  const inputPaths = Array.isArray(req.body?.paths) ? req.body.paths : [];
  if (inputPaths.length === 0) {
    return res.status(400).json({ error: 'No PNG file paths provided' });
  }
  if (inputPaths.length > MAX_PNG_CONVERT_BATCH) {
    return res.status(400).json({
      error: `Batch limit exceeded: maximum ${MAX_PNG_CONVERT_BATCH} PNG files can be converted at once.`,
    });
  }

  try {
    const converted = [];
    const errors = [];

    for (const rawPath of inputPaths) {
      const resolved = path.resolve(String(rawPath || ''));
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
        errors.push(`File not found: ${resolved}`);
        continue;
      }
      if (path.extname(resolved).toLowerCase() !== '.png') {
        errors.push(`Skipped non-PNG file: ${path.basename(resolved)}`);
        continue;
      }
      try {
        const outDir = path.dirname(resolved);
        const result = await convertPngTo1080p(resolved, outDir, path.basename(resolved));
        converted.push(result);
      } catch (err) {
        errors.push(`${path.basename(resolved)}: ${err.message}`);
      }
    }

    res.json({ converted, errors });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/tools/png1080/download/:token', (req, res) => {
  const token = String(req.params.token || '');
  const entry = convertedPngRegistry.get(token);
  if (!entry || !entry.filePath || !fs.existsSync(entry.filePath)) {
    return res.status(404).send('Converted PNG file not found');
  }
  res.download(entry.filePath, entry.filename);
});

// ---------------------------------------------------------------------------
// API: Multi-Project Management & APFS Hardlink Cloning
// ---------------------------------------------------------------------------

app.get('/api/projects', (_req, res) => {
  try {
    const entries = fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true });
    const list = [];
    const seenGlobalInodes = new Set();
    let allProjectsBytes = 0;

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const pathsObj = getProjectPaths(entry.name);
      if (!pathsObj) continue;
      try {
        const project = readProjectJson(pathsObj);
        if (!project) continue;
        const tracks = project.tracks || {};
        const clipCount =
          (Array.isArray(tracks.track1) ? tracks.track1.length : 0) +
          (Array.isArray(tracks.track0) ? tracks.track0.length : 0) +
          (Array.isArray(tracks.track2) ? tracks.track2.length : 0) +
          (Array.isArray(tracks.track3) ? tracks.track3.length : 0) +
          (Array.isArray(tracks.track4) ? tracks.track4.length : 0);
        const totalFrames = computeTrack1DurationFrames(tracks.track1 || [], project.transitions || []);
        const mergedInto = normalizeMergedInto(project.mergedInto);
        const { totalBytes: totalDiskBytes, globalAddedBytes } = measureProjectDirBytes(
          pathsObj.root,
          seenGlobalInodes
        );
        allProjectsBytes += globalAddedBytes;
        let usedAssetsBytes = totalDiskBytes;
        try {
          const cleanAnalysis = analyzeProjectCleanTargets(pathsObj, project);
          const cleanInodes = new Set();
          let cleanBytes = 0;
          for (const fp of cleanAnalysis.filesToDelete || []) {
            try {
              const lst = fs.lstatSync(fp);
              if (lst.isSymbolicLink() || !lst.isFile()) continue;
              const ikey = lst.ino ? `${lst.dev}:${lst.ino}` : null;
              if (ikey && cleanInodes.has(ikey)) continue;
              if (ikey) cleanInodes.add(ikey);
              cleanBytes += lst.size;
            } catch {}
          }
          usedAssetsBytes = Math.max(0, totalDiskBytes - cleanBytes);
        } catch {}
        list.push({
          id: project.id || entry.name,
          name: project.name || 'Untitled Project',
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          targetFps: normalizeTargetFps(project.targetFps),
          interpolationEngine: normalizeInterpolationEngine(project.interpolationEngine),
          clipCount,
          sourceCount: Array.isArray(project.sources) ? project.sources.length : 0,
          durationSec: Number((totalFrames / FPS).toFixed(2)),
          isMergeTarget: mergedInto ? false : Boolean(project.isMergeTarget),
          mergedInto,
          tags: normalizeProjectTags(project.tags),
          usedAssetsBytes,
          totalDiskBytes,
        });
      } catch {
        // Skip malformed directory
      }
    }

    let diskTotalBytes = 0;
    let diskFreeBytes = 0;
    try {
      if (typeof fs.statfsSync === 'function') {
        const sfs = fs.statfsSync(PROJECTS_ROOT);
        diskTotalBytes = Number(sfs.bsize) * Number(sfs.blocks);
        diskFreeBytes = Number(sfs.bsize) * Number(sfs.bavail);
      }
    } catch {}

    list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    res.json({
      projects: list,
      availableTags: getAllAvailableTags(list),
      storageStats: {
        allProjectsBytes,
        diskTotalBytes,
        diskFreeBytes,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/tags', (req, res) => {
  try {
    const tag = normalizeSingleProjectTag(req.body?.name);
    if (!tag) {
      return res.status(400).json({ error: 'Please enter a valid tag name (cannot be "All" or "No tag").' });
    }
    const catalog = registerProjectTags([tag]);
    const canonical = catalog.find((t) => t.toLowerCase() === tag.toLowerCase()) || tag;
    res.status(201).json({ tag: canonical, availableTags: catalog });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/tags/:name', (req, res) => {
  try {
    const target = normalizeSingleProjectTag(req.params.name);
    if (!target) return res.status(400).json({ error: 'Invalid tag name' });
    const targetKey = target.toLowerCase();
    const existing = loadProjectTagsCatalog();
    const remaining = existing.filter((t) => t.toLowerCase() !== targetKey);
    saveProjectTagsCatalogAtomic(remaining);

    const projList = [];
    if (fs.existsSync(PROJECTS_ROOT)) {
      const entries = fs.readdirSync(PROJECTS_ROOT, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const pathsObj = getProjectPaths(entry.name);
        if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) continue;
        try {
          const proj = readProjectJson(pathsObj);
          if (!proj || typeof proj !== 'object') continue;
          const curTags = normalizeProjectTags(proj.tags);
          const nextTags = curTags.filter((t) => t.toLowerCase() !== targetKey);
          if (nextTags.length !== curTags.length) {
            proj.tags = nextTags;
            writeProjectJsonAtomic(pathsObj, proj);
          }
          projList.push(proj);
        } catch {}
      }
    }
    res.json({ deleted: true, tag: target, availableTags: getAllAvailableTags(projList) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects', (req, res) => {
  try {
    const name = (req.body?.name || '').trim() || 'Untitled Montage';
    const targetFps = normalizeTargetFps(req.body?.targetFps);
    const interpolationEngine = normalizeInterpolationEngine(req.body?.interpolationEngine);
    const tags = normalizeProjectTags(req.body?.tags);
    const id = `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const pathsObj = getProjectPaths(id);
    ensureProjectDirs(pathsObj);
    const project = makeDefaultProject(id, name, targetFps, interpolationEngine, tags);
    writeProjectJsonAtomic(pathsObj, project);
    if (tags.length > 0) registerProjectTags(tags);
    res.status(201).json({ project });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const zipImportStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = path.join(os.tmpdir(), 'gcut_zip_imports');
    fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (_req, _file, cb) => {
    cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.zip`);
  },
});
const zipImportUpload = multer({ storage: zipImportStorage });

app.post('/api/projects/import-zip', zipImportUpload.any(), async (req, res) => {
  const uploaded = req.files && req.files[0];
  const tmpZipPath = uploaded?.path;
  const unpackDir = path.join(os.tmpdir(), `gcut_unpack_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  let createdProjectRoot = null;
  const cleanup = () => {
    try { if (tmpZipPath && fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath); } catch {}
    try { if (fs.existsSync(unpackDir)) fs.rmSync(unpackDir, { recursive: true, force: true }); } catch {}
  };

  if (!tmpZipPath || !fs.existsSync(tmpZipPath)) {
    cleanup();
    return res.status(400).json({ error: 'No ZIP archive uploaded' });
  }

  try {
    // Reject symlink entries and traversal paths before running unzip
    assertSafeZipArchive(tmpZipPath);
    const listRes = await runExecFile('/usr/bin/unzip', ['-Z', '-1', tmpZipPath], { timeout: 60000 });
    const entries = listRes.stdout.split(/\r?\n/).filter(Boolean);
    for (const rawName of entries) {
      const norm = rawName.replace(/\\/g, '/');
      if (norm.startsWith('/') || norm.split('/').includes('..')) {
        cleanup();
        return res.status(400).json({ error: `Unsafe path inside ZIP archive: ${rawName}` });
      }
    }

    fs.mkdirSync(unpackDir, { recursive: true });
    await runExecFile('/usr/bin/unzip', ['-q', '-o', tmpZipPath, '-d', unpackDir], { timeout: 180000 });

    let baseDir = unpackDir;
    if (!fs.existsSync(path.join(baseDir, 'project.json'))) {
      const topDirs = fs.readdirSync(unpackDir, { withFileTypes: true }).filter(
        (d) => d.isDirectory() && d.name !== '__MACOSX' && !d.name.startsWith('.')
      );
      const subCand = topDirs.find((d) => fs.existsSync(path.join(unpackDir, d.name, 'project.json')));
      if (subCand) baseDir = path.join(unpackDir, subCand.name);
    }

    const projJsonPath = path.join(baseDir, 'project.json');
    if (!fs.existsSync(projJsonPath)) {
      cleanup();
      return res.status(400).json({ error: 'Invalid gCut archive: project.json not found' });
    }

    const project = JSON.parse(fs.readFileSync(projJsonPath, 'utf8'));
    if (!project || typeof project !== 'object') {
      cleanup();
      return res.status(400).json({ error: 'Invalid project.json inside ZIP archive' });
    }

    const newId = `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const destPaths = getProjectPaths(newId);
    ensureProjectDirs(destPaths);
    createdProjectRoot = destPaths.root;

    const copyRegularFilesOnly = (srcRoot, dstRoot) => {
      if (!fs.existsSync(srcRoot)) return;
      fs.mkdirSync(dstRoot, { recursive: true });
      for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
        if (entry.name.startsWith('._')) continue;
        const sPath = path.join(srcRoot, entry.name);
        const dPath = path.join(dstRoot, entry.name);
        const lst = fs.lstatSync(sPath);
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) copyRegularFilesOnly(sPath, dPath);
        else if (lst.isFile()) fs.copyFileSync(sPath, dPath);
      }
    };

    copyRegularFilesOnly(path.join(baseDir, 'sources'), destPaths.sourcesDir);
    copyRegularFilesOnly(path.join(baseDir, 'cache'), destPaths.cacheDir);

    const now = new Date().toISOString();
    project.id = newId;
    project.name = String(project.name || '').trim() || 'Imported Project';
    project.createdAt = project.createdAt || now;
    project.updatedAt = now;

    project.sources = (Array.isArray(project.sources) ? project.sources : []).map((src) => {
      const sCopy = { ...src };
      const bundlePath = typeof sCopy.bundlePath === 'string' ? sCopy.bundlePath : null;
      delete sCopy.bundlePath;
      let leaf = '';
      if (bundlePath && bundlePath.replace(/\\/g, '/').startsWith('sources/')) {
        leaf = bundlePath.replace(/\\/g, '/').slice('sources/'.length);
      } else if (typeof sCopy.path === 'string' && sCopy.path.includes('/sources/')) {
        leaf = sCopy.path.replace(/\\/g, '/').split('/sources/').pop();
      } else if (sCopy.path) {
        leaf = path.basename(String(sCopy.path));
      } else if (sCopy.name) {
        leaf = path.basename(String(sCopy.name));
      }
      const resolvedSrc = leaf ? path.resolve(destPaths.sourcesDir, leaf) : '';
      const sourcesReal = path.resolve(destPaths.sourcesDir);
      if (resolvedSrc && resolvedSrc.startsWith(sourcesReal + path.sep) && fs.existsSync(resolvedSrc)) {
        sCopy.path = resolvedSrc;
      } else {
        const fb = leaf ? path.join(destPaths.sourcesDir, path.basename(leaf)) : '';
        sCopy.path = fb && fs.existsSync(fb) ? fb : '';
      }
      sCopy.storageType = 'copied';
      for (const uk of ['thumbnailUrl', 'peaksUrl']) {
        if (typeof sCopy[uk] === 'string' && sCopy[uk]) {
          const cf = path.basename(sCopy[uk].split('?')[0].replace(/\\/g, '/'));
          sCopy[uk] = cf && fs.existsSync(path.join(destPaths.cacheDir, cf))
            ? `/api/projects/${newId}/cache/${encodeURIComponent(cf)}`
            : null;
        }
      }
      return sCopy;
    });

    normalizeProjectData(project);
    verifyProjectSources(project, destPaths);
    writeProjectJsonAtomic(destPaths, project);
    if (Array.isArray(project.tags) && project.tags.length > 0) registerProjectTags(project.tags);
    createdProjectRoot = null;
    cleanup();
    res.status(201).json({ project });
  } catch (err) {
    if (createdProjectRoot && fs.existsSync(createdProjectRoot)) {
      try { fs.rmSync(createdProjectRoot, { recursive: true, force: true }); } catch {}
    }
    cleanup();
    res.status(500).json({ error: err.message || 'Failed to import project ZIP' });
  }
});

app.get('/api/projects/:id/export-zip', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  const stagingDir = path.join(os.tmpdir(), `gcut_stage_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  const tmpZipPath = path.join(os.tmpdir(), `gcut_export_${pathsObj.id}_${crypto.randomBytes(4).toString('hex')}.zip`);
  const cleanup = () => {
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    try { if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath); } catch {}
  };

  try {
    const project = readProjectJson(pathsObj);
    if (!project) {
      cleanup();
      return res.status(404).json({ error: 'Project not found' });
    }
    const rawFull = String(req.query?.full || '').trim().toLowerCase();
    const fullExport = rawFull === '1' || rawFull === 'true' || rawFull === 'yes';

    buildProjectExportStaging(pathsObj, project, stagingDir, fullExport);

    await runExecFile(
      '/usr/bin/zip',
      ['-q', '-r', '-n', '.mp4:.mov:.mkv:.m4a:.mp3:.jpg:.jpeg:.png:.webp', tmpZipPath, 'sources', 'cache', 'project.json', 'gcut_bundle.json'],
      { cwd: stagingDir, timeout: fullExport ? 600000 : 180000 }
    );
    const projSlug = String(project.name || 'gcut_project').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'gcut_project';
    const dlName = `${projSlug}${fullExport ? '_gcut_project_full.zip' : '_gcut_project.zip'}`;
    res.download(tmpZipPath, dlName, () => cleanup());
  } catch (err) {
    cleanup();
    res.status(500).json({ error: err.message || 'Failed to export project ZIP' });
  }
});

app.get('/api/projects/:id', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    verifyProjectSources(project, pathsObj);
    res.json({ project });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/projects/:id', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const existing = readProjectJson(pathsObj);
    if (!existing) return res.status(404).json({ error: 'Project not found' });

    const payload = req.body || {};
    const existingSourcesById = new Map(
      (existing.sources || [])
        .filter((s) => s && typeof s === 'object' && s.id)
        .map((s) => [s.id, s])
    );
    const existingInterpById = new Map();
    const existingInterpEnginesById = new Map();
    const existingRevById = new Map();
    const existingScaled2kById = new Map();
    for (const [sid, srcObj] of existingSourcesById.entries()) {
      if (srcObj.interpolated48 && typeof srcObj.interpolated48 === 'object') {
        existingInterpById.set(sid, srcObj.interpolated48);
      }
      if (srcObj.interpolated48Engines && typeof srcObj.interpolated48Engines === 'object') {
        existingInterpEnginesById.set(sid, srcObj.interpolated48Engines);
      }
      if (srcObj.reversedCache && typeof srcObj.reversedCache === 'object') {
        existingRevById.set(sid, srcObj.reversedCache);
      }
      if (srcObj.scaled2k && typeof srcObj.scaled2k === 'object') {
        existingScaled2kById.set(sid, srcObj.scaled2k);
      }
    }
    const mergedSources = Array.isArray(payload.sources)
      ? payload.sources
          .filter((s) => s && typeof s === 'object' && s.id && existingSourcesById.has(s.id))
          .map((s) => {
            const baseSrc = existingSourcesById.get(s.id);
            const next = {
              ...s,
              // Always preserve server-authoritative disk path, dimensions & version registry
              path: baseSrc.path,
              storageType: baseSrc.storageType,
              origin: baseSrc.origin,
              ...(baseSrc.width !== undefined ? { width: baseSrc.width } : {}),
              ...(baseSrc.height !== undefined ? { height: baseSrc.height } : {}),
              ...(baseSrc.size !== undefined ? { size: baseSrc.size } : {}),
              ...(baseSrc.activeVersionId ? { activeVersionId: baseSrc.activeVersionId } : {}),
              ...(Array.isArray(baseSrc.baseVersions) ? { baseVersions: JSON.parse(JSON.stringify(baseSrc.baseVersions)) } : {}),
            };
            if (existingInterpById.has(next.id)) {
              next.interpolated48 = { ...existingInterpById.get(next.id) };
            } else {
              delete next.interpolated48;
            }
            if (existingInterpEnginesById.has(next.id)) {
              next.interpolated48Engines = JSON.parse(JSON.stringify(existingInterpEnginesById.get(next.id)));
            } else {
              next.interpolated48Engines = {};
            }
            if (existingRevById.has(next.id)) {
              next.reversedCache = JSON.parse(JSON.stringify(existingRevById.get(next.id)));
            } else {
              next.reversedCache = {};
            }
            if (existingScaled2kById.has(next.id)) {
              next.scaled2k = { ...existingScaled2kById.get(next.id) };
            } else {
              delete next.scaled2k;
            }
            return next;
          })
      : existing.sources;
    const updated = normalizeProjectData({
      ...existing,
      name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : existing.name,
      snapEnabled: typeof payload.snapEnabled === 'boolean' ? payload.snapEnabled : existing.snapEnabled,
      rippleSyncAudio: typeof payload.rippleSyncAudio === 'boolean' ? payload.rippleSyncAudio : existing.rippleSyncAudio,
      targetFps: Object.prototype.hasOwnProperty.call(payload, 'targetFps')
        ? normalizeTargetFps(payload.targetFps)
        : existing.targetFps,
      interpolationEngine: Object.prototype.hasOwnProperty.call(payload, 'interpolationEngine')
        ? normalizeInterpolationEngine(payload.interpolationEngine)
        : existing.interpolationEngine,
      sources: mergedSources,
      tracks: payload.tracks && typeof payload.tracks === 'object' ? {
        track1: Array.isArray(payload.tracks.track1) ? payload.tracks.track1 : [],
        track0: Array.isArray(payload.tracks.track0) ? payload.tracks.track0 : [],
        track2: Array.isArray(payload.tracks.track2) ? payload.tracks.track2 : [],
        track3: Array.isArray(payload.tracks.track3) ? payload.tracks.track3 : [],
        track4: Array.isArray(payload.tracks.track4) ? payload.tracks.track4 : [],
      } : existing.tracks,
      transitions: Array.isArray(payload.transitions) ? payload.transitions : (existing.transitions || []),
      filters: Array.isArray(payload.filters) ? payload.filters : (existing.filters || []),
      texts: Array.isArray(payload.texts) ? payload.texts : (existing.texts || []),
      trackMuted: normalizeTrackMuted(
        payload.trackMuted && typeof payload.trackMuted === 'object' ? payload.trackMuted : existing.trackMuted
      ),
      tags: Array.isArray(payload.tags) ? normalizeProjectTags(payload.tags) : normalizeProjectTags(existing.tags),
      updatedAt: new Date().toISOString(),
    });
    verifyProjectSources(updated, pathsObj);
    writeProjectJsonAtomic(pathsObj, updated);
    if (Array.isArray(payload.tags) && updated.tags.length > 0) registerProjectTags(updated.tags);
    res.json({ project: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/projects/:id', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
    const hasTarget = Object.prototype.hasOwnProperty.call(body, 'isMergeTarget');
    const hasMerged = Object.prototype.hasOwnProperty.call(body, 'mergedInto');
    const hasFps = Object.prototype.hasOwnProperty.call(body, 'targetFps');
    const hasEngine = Object.prototype.hasOwnProperty.call(body, 'interpolationEngine');
    const hasTags = Object.prototype.hasOwnProperty.call(body, 'tags');

    if (!hasName && !hasTarget && !hasMerged && !hasFps && !hasEngine && !hasTags) {
      return res.status(400).json({ error: 'No valid fields provided to update' });
    }
    if (hasName) {
      const newName = String(body.name || '').trim();
      if (!newName) return res.status(400).json({ error: 'Project name is required' });
      project.name = newName;
      project.updatedAt = new Date().toISOString();
    }
    if (hasMerged) {
      if (body.mergedInto !== null) {
        return res.status(400).json({ error: 'mergedInto can only be cleared with null' });
      }
      project.mergedInto = null;
    }
    if (hasTarget) {
      if (typeof body.isMergeTarget !== 'boolean') {
        return res.status(400).json({ error: 'isMergeTarget must be a boolean' });
      }
      if (body.isMergeTarget && project.mergedInto) {
        return res.status(400).json({ error: 'Clear merged status before marking as a 3-circle target project' });
      }
      project.isMergeTarget = body.isMergeTarget;
    }
    if (hasTags) {
      if (!Array.isArray(body.tags)) {
        return res.status(400).json({ error: 'tags must be an array of strings' });
      }
      project.tags = normalizeProjectTags(body.tags);
    }
    if (hasFps) {
      const parsedFps = Math.round(Number(body.targetFps));
      if (!ALLOWED_TARGET_FPS.has(parsedFps)) {
        return res.status(400).json({ error: 'targetFps must be 24 or 48' });
      }
      project.targetFps = parsedFps;
      project.updatedAt = new Date().toISOString();
    }
    if (hasEngine) {
      const parsedEng = String(body.interpolationEngine || '').trim().toLowerCase();
      if (!ALLOWED_INTERP_ENGINES.has(parsedEng)) {
        return res.status(400).json({ error: 'interpolationEngine must be ffmpeg or rife' });
      }
      project.interpolationEngine = parsedEng;
      project.updatedAt = new Date().toISOString();
    }

    normalizeProjectData(project);
    verifyProjectSources(project, pathsObj);
    writeProjectJsonAtomic(pathsObj, project);
    const availableTags = hasTags ? registerProjectTags(project.tags) : loadProjectTagsCatalog();
    res.json({ project, availableTags });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function iterRegularRelFiles(rootDir) {
  const out = [];
  if (!rootDir || !fs.existsSync(rootDir)) return out;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const ent of entries) {
      if (ent.name === '__MACOSX' || ent.name === '.DS_Store' || ent.name.startsWith('._') || ent.name.startsWith('.tmp_')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        out.push({ relPosix: path.relative(rootDir, full).replace(/\\/g, '/'), fullPath: full });
      }
    }
  };
  walk(rootDir);
  out.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  return out;
}

function buildProjectDeletePreview(pathsObj) {
  const rootReal = fs.realpathSync(pathsObj.root);
  let project = null;
  try { project = readProjectJson(pathsObj); } catch {}
  const projName = (project && project.name) || pathsObj.id;
  let linkedCount = 0;
  if (project && Array.isArray(project.sources)) {
    for (const s of project.sources) {
      if (!s || typeof s !== 'object' || !s.path) continue;
      let isInside = false;
      try { isInside = fs.realpathSync(String(s.path)).startsWith(rootReal + path.sep); } catch {}
      if (!isInside) linkedCount += 1;
    }
  }
  const buckets = {
    sources: { key: 'sources', label: 'Project Media (sources/)', items: [] },
    exports: { key: 'exports', label: 'Exported Videos (exports/)', items: [] },
    ai_morph: { key: 'ai_morph', label: 'AI Morph Bridges', items: [] },
    cache: { key: 'cache', label: 'Cache & Generated Files', items: [] },
    metadata: { key: 'metadata', label: 'Project Data', items: [] },
  };
  const reBridge = /^bridge_([0-9a-fA-F]{8,64})(?:\.mp4|_preview\.jpg|\.json)$/;
  let totalFiles = 0;
  let totalBytes = 0;
  for (const { relPosix, fullPath } of iterRegularRelFiles(rootReal)) {
    let sz = 0;
    try { sz = fs.statSync(fullPath).size; } catch {}
    const fname = path.basename(relPosix);
    totalFiles += 1;
    totalBytes += sz;
    let cat = 'metadata';
    if (relPosix.startsWith('sources/')) cat = 'sources';
    else if (relPosix.startsWith('exports/')) cat = 'exports';
    else if (relPosix.startsWith('cache/') && !relPosix.slice(6).includes('/') && (reBridge.test(fname) || fname.startsWith('.tmp_bridge_'))) cat = 'ai_morph';
    else if (relPosix.startsWith('cache/')) cat = 'cache';
    buckets[cat].items.push({ name: fname, relPath: relPosix, sizeBytes: sz, detail: relPosix.includes('/') ? relPosix : '' });
  }
  const groups = ['sources', 'exports', 'ai_morph', 'cache', 'metadata']
    .filter((k) => buckets[k].items.length > 0)
    .map((k) => ({
      key: k,
      label: buckets[k].label,
      count: buckets[k].items.length,
      bytes: buckets[k].items.reduce((acc, it) => acc + it.sizeBytes, 0),
      items: buckets[k].items,
    }));
  return { projectId: pathsObj.id, projectName: projName, totalFiles, totalBytes, linkedSourcesCount: linkedCount, groups };
}

function isCleanProtectedFile(nameOrPath) {
  const ext = path.extname(String(nameOrPath || '')).toLowerCase();
  return ext === '.png' || ext === '.json';
}

function measureProjectDirBytes(rootDir, seenGlobalInodes = null) {
  let totalBytes = 0;
  let globalAddedBytes = 0;
  const localSeen = new Set();
  if (!rootDir || !fs.existsSync(rootDir)) return { totalBytes: 0, globalAddedBytes: 0 };
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        let lst;
        try { lst = fs.lstatSync(full); } catch { continue; }
        const ikey = lst.ino ? `${lst.dev}:${lst.ino}` : null;
        if (!ikey || !localSeen.has(ikey)) {
          totalBytes += lst.size;
          if (ikey) localSeen.add(ikey);
        }
        if (seenGlobalInodes) {
          if (!ikey || !seenGlobalInodes.has(ikey)) {
            globalAddedBytes += lst.size;
            if (ikey) seenGlobalInodes.add(ikey);
          }
        }
      }
    }
  };
  walk(rootDir);
  return { totalBytes, globalAddedBytes };
}

function analyzeProjectCleanTargets(pathsObj, project) {
  const rootReal = fs.realpathSync(pathsObj.root);
  const usedIds = collectUsedSourceIds(project);
  const sourcesList = Array.isArray(project.sources) ? project.sources : [];
  const usedDiskPaths = new Set();
  for (const s of sourcesList) {
    if (s && s.id && usedIds.has(s.id)) {
      if (s.path) {
        try { usedDiskPaths.add(fs.realpathSync(String(s.path))); } catch {}
      }
      for (const bv of (Array.isArray(s.baseVersions) ? s.baseVersions : [])) {
        if (bv && bv.path) {
          try { usedDiskPaths.add(fs.realpathSync(String(bv.path))); } catch {}
        }
      }
      if (s.scaled2k && typeof s.scaled2k === 'object' && s.scaled2k.origPath) {
        try { usedDiskPaths.add(fs.realpathSync(String(s.scaled2k.origPath))); } catch {}
      }
    }
  }
  const filesToDeleteMap = new Map();
  const queueFile = (fullP) => {
    if (!fullP) return 0;
    try {
      const lst = fs.lstatSync(fullP);
      if (lst.isSymbolicLink() || !lst.isFile()) return 0;
      const rp = fs.realpathSync(fullP);
      if (!rp.startsWith(rootReal + path.sep)) return 0;
      if (isCleanProtectedFile(rp)) return 0;
      const sz = lst.size;
      filesToDeleteMap.set(rp, sz);
      return sz;
    } catch { return 0; }
  };

  const unusedSourceIds = new Set();
  const sourceIdBySourceRelPath = new Map();
  const relPathsBySourceId = new Map();
  const recordSourceRel = (sid, relP) => {
    if (!sid || !relP) return;
    if (!relPathsBySourceId.has(sid)) relPathsBySourceId.set(sid, new Set());
    relPathsBySourceId.get(sid).add(relP);
  };

  const buckets = {
    unused_sources: { key: 'unused_sources', label: 'Unused Sources', items: [] },
    ai_morph: { key: 'ai_morph', label: 'Removed AI Morph Bridges', items: [] },
    exports: { key: 'exports', label: 'Exported Earlier Videos', items: [] },
    cache: { key: 'cache', label: 'Stale Cache & Temp Files', items: [] },
  };

  for (const s of sourcesList) {
    if (!s || !s.id || usedIds.has(s.id)) continue;
    const sname = String(s.name || s.id);
    const sp = String(s.path || '').trim();
    if (isCleanProtectedFile(sname) || isCleanProtectedFile(sp)) continue;
    unusedSourceIds.add(s.id);
    let rp = '';
    let isInside = false;
    if (sp) {
      try {
        rp = fs.realpathSync(sp);
        isInside = rp.startsWith(rootReal + path.sep);
      } catch {}
    }
    if (isInside && rp && !usedDiskPaths.has(rp) && fs.existsSync(rp)) {
      const sz = queueFile(rp);
      const relP = path.relative(rootReal, rp).replace(/\\/g, '/');
      sourceIdBySourceRelPath.set(relP, s.id);
      recordSourceRel(s.id, relP);
      buckets.unused_sources.items.push({ itemId: `src:${s.id}`, sourceId: s.id, name: sname, relPath: relP, sizeBytes: sz, detail: 'Copied in project (will be deleted)' });
    } else if (!isInside && sp) {
      buckets.unused_sources.items.push({ itemId: `src:${s.id}`, sourceId: s.id, name: sname, relPath: '', sizeBytes: 0, detail: 'Linked file (removed from Sources only; disk file kept)' });
    } else {
      buckets.unused_sources.items.push({ itemId: `src:${s.id}`, sourceId: s.id, name: sname, relPath: '', sizeBytes: 0, detail: 'Missing / shared file (removed from Sources list)' });
    }
  }

  if (fs.existsSync(pathsObj.sourcesDir)) {
    for (const { relPosix, fullPath } of iterRegularRelFiles(pathsObj.sourcesDir)) {
      if (isCleanProtectedFile(relPosix)) continue;
      let rp = '';
      try { rp = fs.realpathSync(fullPath); } catch { continue; }
      if (usedDiskPaths.has(rp) || filesToDeleteMap.has(rp)) continue;
      const sz = queueFile(rp);
      const relP = `sources/${relPosix}`;
      buckets.unused_sources.items.push({ itemId: `file:${relP}`, sourceId: '', name: path.basename(relPosix), relPath: relP, sizeBytes: sz, detail: 'Orphaned file in sources/' });
    }
  }

  const t1 = (project.tracks && Array.isArray(project.tracks.track1)) ? project.tracks.track1 : [];
  const validPairs = new Set();
  for (let i = 0; i < t1.length - 1; i += 1) {
    if (t1[i]?.id && t1[i + 1]?.id) validPairs.add(`${t1[i].id}::${t1[i + 1].id}`);
  }
  const activeBridgeHashes = new Set();
  for (const t of (Array.isArray(project.transitions) ? project.transitions : [])) {
    if (!t || t.type !== 'ai_morph') continue;
    if (!validPairs.has(`${t.fromClipId}::${t.toClipId}`)) continue;
    const bh = String(t.bridgeHash || '').trim().toLowerCase();
    if (bh) activeBridgeHashes.add(bh);
  }
  const reBridge = /^bridge_([0-9a-fA-F]{8,64})(?:\.mp4|_preview\.jpg|\.json)$/;
  const reSrcCache = /^(src_[a-zA-Z0-9_-]+?)(?:_v_|_rev_|_48fps_|_thumb|_peaks|\.)/;
  if (fs.existsSync(pathsObj.cacheDir)) {
    for (const fname of fs.readdirSync(pathsObj.cacheDir).sort()) {
      if (fname === '.DS_Store' || fname.startsWith('._')) continue;
      if (isCleanProtectedFile(fname)) continue;
      const fullP = path.join(pathsObj.cacheDir, fname);
      let lst;
      try { lst = fs.lstatSync(fullP); } catch { continue; }
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      const bm = fname.match(reBridge);
      if (bm) {
        if (!activeBridgeHashes.has(bm[1].toLowerCase())) {
          const sz = queueFile(fullP);
          const relP = `cache/${fname}`;
          buckets.ai_morph.items.push({ itemId: `file:${relP}`, sourceId: '', name: fname, relPath: relP, sizeBytes: sz, detail: 'Removed from timeline' });
        }
        continue;
      }
      if (fname.startsWith('.tmp_bridge_')) {
        const sz = queueFile(fullP);
        const relP = `cache/${fname}`;
        buckets.ai_morph.items.push({ itemId: `file:${relP}`, sourceId: '', name: fname, relPath: relP, sizeBytes: sz, detail: 'Temporary bridge file' });
        continue;
      }
      let matchedUid = '';
      for (const uid of unusedSourceIds) {
        if (fname.startsWith(`${uid}_`) || fname.startsWith(`${uid}.`)) { matchedUid = uid; break; }
      }
      let isUnusedCache = Boolean(matchedUid);
      if (!isUnusedCache) {
        const sm = fname.match(reSrcCache);
        if (sm && !usedIds.has(sm[1])) { isUnusedCache = true; matchedUid = sm[1]; }
      }
      if (isUnusedCache) {
        const sz = queueFile(fullP);
        const relP = `cache/${fname}`;
        const ownedByUnused = unusedSourceIds.has(matchedUid);
        if (ownedByUnused) recordSourceRel(matchedUid, relP);
        buckets.cache.items.push({ itemId: `file:${relP}`, sourceId: ownedByUnused ? matchedUid : '', name: fname, relPath: relP, sizeBytes: sz, detail: 'Cache for unused source' });
      }
    }
  }

  if (fs.existsSync(pathsObj.exportsDir)) {
    for (const { relPosix, fullPath } of iterRegularRelFiles(pathsObj.exportsDir)) {
      if (isCleanProtectedFile(relPosix)) continue;
      const sz = queueFile(fullPath);
      const relP = `exports/${relPosix}`;
      buckets.exports.items.push({ itemId: `file:${relP}`, sourceId: '', name: path.basename(relPosix), relPath: relP, sizeBytes: sz, detail: 'Previously exported video' });
    }
  }
  if (fs.existsSync(pathsObj.exportChunksDir)) {
    for (const { relPosix, fullPath } of iterRegularRelFiles(pathsObj.exportChunksDir)) {
      if (isCleanProtectedFile(relPosix)) continue;
      const sz = queueFile(fullPath);
      const relP = `cache/export_chunks/${relPosix}`;
      buckets.cache.items.push({ itemId: `file:${relP}`, sourceId: '', name: path.basename(relPosix), relPath: relP, sizeBytes: sz, detail: 'Cached export chunk' });
    }
  }
  const activeTextHashes = new Set();
  const activeTextBasenames = new Set();
  for (const tc of (Array.isArray(project.texts) ? project.texts : [])) {
    if (!tc) continue;
    if (tc.assetHash) activeTextHashes.add(String(tc.assetHash).trim().toLowerCase());
    if (tc.assetPath) activeTextBasenames.add(path.basename(String(tc.assetPath).trim()));
  }
  if (pathsObj.textAssetsDir && fs.existsSync(pathsObj.textAssetsDir)) {
    for (const { relPosix, fullPath } of iterRegularRelFiles(pathsObj.textAssetsDir)) {
      if (isCleanProtectedFile(relPosix)) continue;
      const fname = path.basename(relPosix);
      const stem = path.basename(fname, path.extname(fname)).toLowerCase();
      if (activeTextHashes.has(stem) || activeTextBasenames.has(fname)) continue;
      const sz = queueFile(fullPath);
      const relP = `cache/text_assets/${relPosix}`;
      buckets.cache.items.push({ itemId: `file:${relP}`, sourceId: '', name: fname, relPath: relP, sizeBytes: sz, detail: 'Unused text overlay asset' });
    }
  }

  const groups = ['unused_sources', 'ai_morph', 'exports', 'cache']
    .filter((k) => buckets[k].items.length > 0)
    .map((k) => ({
      key: k,
      label: buckets[k].label,
      count: buckets[k].items.length,
      bytes: buckets[k].items.reduce((acc, it) => acc + it.sizeBytes, 0),
      items: buckets[k].items,
    }));
  const totalItems = groups.reduce((acc, g) => acc + g.count, 0);
  const totalBytes = Array.from(filesToDeleteMap.values()).reduce((a, b) => a + b, 0);
  return {
    projectId: pathsObj.id,
    projectName: project.name || pathsObj.id,
    totalItems,
    totalFiles: filesToDeleteMap.size,
    totalBytes,
    groups,
    unusedSourceIds,
    sourceIdBySourceRelPath,
    relPathsBySourceId,
    filesToDelete: Array.from(filesToDeleteMap.keys()).sort(),
  };
}

app.get('/api/projects/:id/delete-preview', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  if (!fs.existsSync(pathsObj.root)) return res.status(404).json({ error: 'Project not found' });
  try {
    res.json(buildProjectDeletePreview(pathsObj));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/clean-preview', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    const {
      unusedSourceIds,
      sourceIdBySourceRelPath,
      relPathsBySourceId,
      filesToDelete,
      ...pub
    } = analyzeProjectCleanTargets(pathsObj, project);
    res.json(pub);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/clean', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (String(body.confirm || '').trim().toLowerCase() !== 'clean') {
    return res.status(400).json({ error: 'Type "clean" to confirm deleting unused project files.' });
  }
  const keepRelSet = new Set(
    (Array.isArray(body.keepRelPaths) ? body.keepRelPaths : [])
      .map((rr) => String(rr || '').replace(/\\/g, '/').replace(/^\/+/, '').trim())
      .filter(Boolean)
  );
  const keepSidReq = new Set(
    (Array.isArray(body.keepSourceIds) ? body.keepSourceIds : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
  );
  for (const ej of exportJobs.values()) {
    if (ej && ej.projectId === req.params.id && (ej.status === 'running' || ej.status === 'cancelling')) {
      return res.status(409).json({ error: 'Cannot clean project while an export is running.' });
    }
  }
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    const analysis = analyzeProjectCleanTargets(pathsObj, project);
    const rootReal = fs.realpathSync(pathsObj.root);

    const keptSourceIds = new Set();
    for (const sid of keepSidReq) {
      if (analysis.unusedSourceIds.has(sid)) keptSourceIds.add(sid);
    }
    for (const relP of keepRelSet) {
      const mappedSid = analysis.sourceIdBySourceRelPath.get(relP);
      if (mappedSid && analysis.unusedSourceIds.has(mappedSid)) keptSourceIds.add(mappedSid);
    }

    const keptAbsPaths = new Set();
    for (const relP of keepRelSet) {
      try {
        const cand = fs.realpathSync(path.join(rootReal, relP));
        if (cand.startsWith(rootReal + path.sep)) keptAbsPaths.add(cand);
      } catch {}
    }
    for (const sid of keptSourceIds) {
      const relSet = analysis.relPathsBySourceId.get(sid);
      if (!relSet) continue;
      for (const relP of relSet) {
        keepRelSet.add(relP);
        try {
          const cand = fs.realpathSync(path.join(rootReal, relP));
          if (cand.startsWith(rootReal + path.sep)) keptAbsPaths.add(cand);
        } catch {}
      }
    }

    let keptCount = 0;
    for (const g of analysis.groups || []) {
      for (const it of g.items || []) {
        const itemId = String(it.itemId || '');
        const sid = String(it.sourceId || '');
        const rpRel = String(it.relPath || '');
        if ((itemId.startsWith('src:') && sid && keptSourceIds.has(sid)) || (rpRel && keepRelSet.has(rpRel))) {
          keptCount += 1;
        }
      }
    }

    let deletedFilesCount = 0;
    let freedBytes = 0;
    const deletedChunkNames = [];
    const deletedExportNames = [];
    const chunksReal = fs.existsSync(pathsObj.exportChunksDir) ? fs.realpathSync(pathsObj.exportChunksDir) : path.resolve(pathsObj.exportChunksDir);
    const exportsReal = fs.existsSync(pathsObj.exportsDir) ? fs.realpathSync(pathsObj.exportsDir) : path.resolve(pathsObj.exportsDir);
    for (const fp of analysis.filesToDelete) {
      try {
        const lst = fs.lstatSync(fp);
        if (lst.isSymbolicLink() || !lst.isFile()) continue;
        const rp = fs.realpathSync(fp);
        if (!rp.startsWith(rootReal + path.sep)) continue;
        if (keptAbsPaths.has(rp) || isCleanProtectedFile(rp)) continue;
        fs.unlinkSync(rp);
        deletedFilesCount += 1;
        freedBytes += lst.size;
        if (rp.startsWith(chunksReal + path.sep)) deletedChunkNames.push(path.basename(rp));
        else if (rp.startsWith(exportsReal + path.sep)) deletedExportNames.push(path.basename(rp));
      } catch {}
    }
    if (deletedChunkNames.length > 0) pruneManifestDeletedFiles(pathsObj.exportChunksDir, deletedChunkNames);
    if (deletedExportNames.length > 0) deleteExportMeta(pathsObj.exportsDir, deletedExportNames);
    const origSources = Array.isArray(project.sources) ? project.sources : [];
    const nextSources = origSources.filter(
      (s) => s && (!analysis.unusedSourceIds.has(s.id) || keptSourceIds.has(s.id))
    );
    const removedSourcesCount = origSources.length - nextSources.length;
    if (removedSourcesCount > 0) {
      project.sources = nextSources;
      project.updatedAt = new Date().toISOString();
      writeProjectJsonAtomic(pathsObj, project);
    }
    verifyProjectSources(project, pathsObj);
    res.json({ ok: true, deletedFilesCount, removedSourcesCount, keptCount, freedBytes, project });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    if (!fs.existsSync(pathsObj.root)) {
      return res.status(404).json({ error: 'Project not found' });
    }
    fs.rmSync(pathsObj.root, { recursive: true, force: true });
    res.json({ deleted: true, id: pathsObj.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/duplicate', (req, res) => {
  const srcPaths = getProjectPaths(req.params.id);
  if (!srcPaths) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const origProject = readProjectJson(srcPaths);
    if (!origProject) return res.status(404).json({ error: 'Project not found' });

    const newId = `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const destPaths = getProjectPaths(newId);
    ensureProjectDirs(destPaths);

    // Clone cache files directly
    if (fs.existsSync(srcPaths.cacheDir)) {
      copyDirRecursive(srcPaths.cacheDir, destPaths.cacheDir);
    }

    // Create APFS/filesystem hardlinks for all copied files inside sources/
    if (fs.existsSync(srcPaths.sourcesDir)) {
      hardlinkDirFiles(srcPaths.sourcesDir, destPaths.sourcesDir);
    }

    const now = new Date().toISOString();
    const cloned = JSON.parse(JSON.stringify(origProject));
    cloned.id = newId;
    cloned.name = `${origProject.name || 'Untitled'} (Copy)`;
    cloned.createdAt = now;
    cloned.updatedAt = now;
    cloned.isMergeTarget = false;
    cloned.mergedInto = null;

    const oldSourcesPrefix = path.resolve(srcPaths.sourcesDir) + path.sep;
    cloned.sources = (cloned.sources || []).map((src) => {
      const updatedSrc = { ...src };
      if (updatedSrc.path) {
        const resolvedSrcPath = path.resolve(updatedSrc.path);
        if (resolvedSrcPath.startsWith(oldSourcesPrefix)) {
          const rel = resolvedSrcPath.slice(oldSourcesPrefix.length);
          updatedSrc.path = path.join(destPaths.sourcesDir, rel);
        }
      }
      if (updatedSrc.thumbnailUrl) {
        updatedSrc.thumbnailUrl = updatedSrc.thumbnailUrl.replace(
          `/api/projects/${srcPaths.id}/cache/`,
          `/api/projects/${newId}/cache/`
        );
      }
      if (updatedSrc.peaksUrl) {
        updatedSrc.peaksUrl = updatedSrc.peaksUrl.replace(
          `/api/projects/${srcPaths.id}/cache/`,
          `/api/projects/${newId}/cache/`
        );
      }
      return updatedSrc;
    });

    normalizeProjectData(cloned);
    verifyProjectSources(cloned, destPaths);
    writeProjectJsonAtomic(destPaths, cloned);
    if (Array.isArray(cloned.tags) && cloned.tags.length > 0) registerProjectTags(cloned.tags);
    res.status(201).json({ project: cloned });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/merge-into', (req, res) => {
  const srcPaths = getProjectPaths(req.params.id);
  if (!srcPaths) return res.status(400).json({ error: 'Invalid source project id' });

  const targetId = req.body && typeof req.body === 'object' ? req.body.targetProjectId : null;
  const dstPaths = getProjectPaths(targetId);
  if (!dstPaths) return res.status(400).json({ error: 'Invalid target project id' });
  if (srcPaths.id === dstPaths.id) {
    return res.status(400).json({ error: 'Cannot add a project into itself' });
  }

  try {
    const srcProj = readProjectJson(srcPaths);
    if (!srcProj) return res.status(404).json({ error: 'Source project not found' });
    const dstProj = readProjectJson(dstPaths);
    if (!dstProj) return res.status(404).json({ error: 'Target project not found' });

    normalizeProjectData(srcProj);
    normalizeProjectData(dstProj);

    if (srcProj.isMergeTarget) {
      return res.status(400).json({
        error: 'Marked (3-circle) projects cannot be added to another project. Remove the 3-circle mark first.',
      });
    }
    if (!dstProj.isMergeTarget) {
      return res.status(400).json({
        error: 'Target project must be marked with the 3-circle icon first.',
      });
    }

    const srcTracks = srcProj.tracks || {};
    const srcClipTotal = ALL_TRACK_KEYS.reduce(
      (sum, tk) => sum + (Array.isArray(srcTracks[tk]) ? srcTracks[tk].length : 0),
      0
    );
    if (srcClipTotal === 0) {
      return res.status(400).json({ error: 'Source project has no timeline clips to add.' });
    }

    ensureProjectDirs(dstPaths);

    const dstTracks = dstProj.tracks;
    const dstVideoFrames = computeTrack1DurationFrames(dstTracks.track1 || [], dstProj.transitions || []);
    const offsetFrames =
      dstVideoFrames > 0 || (Array.isArray(srcTracks.track1) && srcTracks.track1.length > 0)
        ? dstVideoFrames
        : computeAudioMaxEndFrame(dstTracks);

    const usedIds = collectUsedSourceIds(srcProj);
    const oldSourcesPrefix = path.resolve(srcPaths.sourcesDir) + path.sep;
    const sourceIdMap = new Map();

    for (const src of srcProj.sources || []) {
      if (!src || !src.id || !usedIds.has(src.id)) continue;
      const oldSid = src.id;
      const newSid = `src_${crypto.randomBytes(6).toString('hex')}`;
      sourceIdMap.set(oldSid, newSid);

      const newSrc = JSON.parse(JSON.stringify(src));
      newSrc.id = newSid;

      const rawPath = String(newSrc.path || '');
      const isLocalCopy =
        Boolean(rawPath) &&
        fs.existsSync(rawPath) &&
        (path.resolve(rawPath).startsWith(oldSourcesPrefix) || newSrc.storageType === 'copied');
      if (isLocalCopy) {
        const destFile = getUniqueDestPath(dstPaths.sourcesDir, path.basename(rawPath));
        try {
          fs.linkSync(rawPath, destFile);
        } catch {
          fs.copyFileSync(rawPath, destFile);
        }
        newSrc.path = destFile;
        newSrc.storageType = 'copied';
        newSrc.missing = false;
      }

      for (const urlKey of ['thumbnailUrl', 'peaksUrl']) {
        const rawUrl = newSrc[urlKey];
        if (typeof rawUrl === 'string' && rawUrl) {
          let cf = '';
          try {
            cf = path.basename(decodeURIComponent(rawUrl.split('?')[0]));
          } catch {
            cf = path.basename(rawUrl.split('?')[0]);
          }
          const srcCacheFile = cf ? path.join(srcPaths.cacheDir, cf) : '';
          if (srcCacheFile && fs.existsSync(srcCacheFile) && fs.statSync(srcCacheFile).isFile()) {
            const rawDstCache = cf.includes(oldSid) ? cf.replace(oldSid, newSid) : `${newSid}_${cf}`;
            const dstCachePath = getUniqueDestPath(dstPaths.cacheDir, rawDstCache);
            fs.copyFileSync(srcCacheFile, dstCachePath);
            newSrc[urlKey] = `/api/projects/${dstPaths.id}/cache/${encodeURIComponent(path.basename(dstCachePath))}`;
          } else {
            newSrc[urlKey] = null;
          }
        }
      }

      const dstEnginesMap = {};
      const srcEnginesMap =
        newSrc.interpolated48Engines && typeof newSrc.interpolated48Engines === 'object'
          ? newSrc.interpolated48Engines
          : {};
      const meta48Legacy = newSrc.interpolated48 && typeof newSrc.interpolated48 === 'object' ? newSrc.interpolated48 : null;
      for (const eng48 of ['ffmpeg', 'rife']) {
        let meta48 = srcEnginesMap[eng48] && typeof srcEnginesMap[eng48] === 'object' ? srcEnginesMap[eng48] : null;
        if (!meta48 && meta48Legacy && normalizeInterpolationEngine(meta48Legacy.engine) === eng48) {
          meta48 = meta48Legacy;
        }
        if (!meta48) {
          const stdCf = getSource48CacheFilename(oldSid, eng48);
          const stdSrcP = path.join(srcPaths.cacheDir, stdCf);
          if (fs.existsSync(stdSrcP) && fs.statSync(stdSrcP).isFile() && fs.statSync(stdSrcP).size > 0) {
            meta48 = { engine: eng48, cacheFile: stdCf };
          }
        }
        if (!meta48) continue;
        const oldCf48 = path.basename(String(meta48.cacheFile || getSource48CacheFilename(oldSid, eng48)));
        const srcCf48 = oldCf48 ? path.join(srcPaths.cacheDir, oldCf48) : '';
        if (srcCf48 && fs.existsSync(srcCf48) && fs.statSync(srcCf48).isFile() && fs.statSync(srcCf48).size > 0) {
          const dstCf48 = getSource48CacheFilename(newSid, eng48);
          fs.copyFileSync(srcCf48, path.join(dstPaths.cacheDir, dstCf48));
          dstEnginesMap[eng48] = {
            engine: eng48,
            fps: 48,
            cacheFile: dstCf48,
            streamUrl: `/api/projects/${encodeURIComponent(dstPaths.id)}/stream/${encodeURIComponent(newSid)}?variant=48&engine=${eng48}`,
            createdAt: meta48.createdAt || new Date().toISOString(),
          };
        }
      }
      newSrc.interpolated48Engines = dstEnginesMap;
      const prefE48 = meta48Legacy ? normalizeInterpolationEngine(meta48Legacy.engine) : null;
      if (prefE48 && dstEnginesMap[prefE48]) newSrc.interpolated48 = dstEnginesMap[prefE48];
      else if (dstEnginesMap.rife) newSrc.interpolated48 = dstEnginesMap.rife;
      else if (dstEnginesMap.ffmpeg) newSrc.interpolated48 = dstEnginesMap.ffmpeg;
      else newSrc.interpolated48 = null;

      newSrc.addedAt = new Date().toISOString();
      dstProj.sources.push(newSrc);
    }

    const clipIdMap = new Map();
    const lockGroupMap = new Map();
    const avLockGroupMap = new Map();
    let addedClipsCount = 0;

    for (const clip of srcTracks.track1 || []) {
      if (!clip || typeof clip !== 'object') continue;
      const newCid = `clip_${crypto.randomBytes(6).toString('hex')}`;
      if (typeof clip.id === 'string' && clip.id) clipIdMap.set(clip.id, newCid);
      const newClip = JSON.parse(JSON.stringify(clip));
      newClip.id = newCid;
      if (sourceIdMap.has(newClip.sourceId)) newClip.sourceId = sourceIdMap.get(newClip.sourceId);
      const rawGid = typeof newClip.lockGroupId === 'string' ? newClip.lockGroupId.trim() : '';
      if (rawGid) {
        if (!lockGroupMap.has(rawGid)) {
          lockGroupMap.set(rawGid, `grp_${crypto.randomBytes(5).toString('hex')}`);
        }
        newClip.lockGroupId = lockGroupMap.get(rawGid);
      } else {
        delete newClip.lockGroupId;
      }
      const rawAvGid = typeof newClip.avLockGroupId === 'string' ? newClip.avLockGroupId.trim() : '';
      if (rawAvGid) {
        if (!avLockGroupMap.has(rawAvGid)) {
          avLockGroupMap.set(rawAvGid, `avgrp_${crypto.randomBytes(5).toString('hex')}`);
        }
        newClip.avLockGroupId = avLockGroupMap.get(rawAvGid);
      } else {
        delete newClip.avLockGroupId;
      }
      const fe = normalizeForced48Engine(newClip.forced48Engine);
      if (fe) newClip.forced48Engine = fe;
      else delete newClip.forced48Engine;
      dstTracks.track1.push(newClip);
      addedClipsCount += 1;
    }

    for (const tk of AUDIO_TRACK_KEYS) {
      for (const clip of srcTracks[tk] || []) {
        if (!clip || typeof clip !== 'object') continue;
        const newCid = `clip_${crypto.randomBytes(6).toString('hex')}`;
        if (typeof clip.id === 'string' && clip.id) clipIdMap.set(clip.id, newCid);
        const newClip = JSON.parse(JSON.stringify(clip));
        newClip.id = newCid;
        if (sourceIdMap.has(newClip.sourceId)) newClip.sourceId = sourceIdMap.get(newClip.sourceId);
        if (typeof newClip.linkedVideoClipId === 'string' && clipIdMap.has(newClip.linkedVideoClipId)) {
          newClip.linkedVideoClipId = clipIdMap.get(newClip.linkedVideoClipId);
        }
        if (tk === 'track0') {
          delete newClip.lockGroupId;
          delete newClip.avLockGroupId;
        } else {
          const rawAgid = typeof newClip.lockGroupId === 'string' ? newClip.lockGroupId.trim() : '';
          if (rawAgid) {
            if (!lockGroupMap.has(rawAgid)) {
              lockGroupMap.set(rawAgid, `grp_${crypto.randomBytes(5).toString('hex')}`);
            }
            newClip.lockGroupId = lockGroupMap.get(rawAgid);
          } else {
            delete newClip.lockGroupId;
          }
          const rawAavgid = typeof newClip.avLockGroupId === 'string' ? newClip.avLockGroupId.trim() : '';
          if (rawAavgid) {
            if (!avLockGroupMap.has(rawAavgid)) {
              avLockGroupMap.set(rawAavgid, `avgrp_${crypto.randomBytes(5).toString('hex')}`);
            }
            newClip.avLockGroupId = avLockGroupMap.get(rawAavgid);
          } else {
            delete newClip.avLockGroupId;
          }
        }
        const origStart = Math.max(0, Math.round(Number(newClip.timelineStartFrame) || 0));
        newClip.timelineStartFrame = origStart + offsetFrames;
        dstTracks[tk].push(newClip);
        addedClipsCount += 1;
      }
    }

    for (const trans of srcProj.transitions || []) {
      if (!trans || typeof trans !== 'object') continue;
      const fId = clipIdMap.get(trans.fromClipId);
      const tId = clipIdMap.get(trans.toClipId);
      if (fId && tId) {
        const newTrans = JSON.parse(JSON.stringify(trans));
        newTrans.fromClipId = fId;
        newTrans.toClipId = tId;
        dstProj.transitions.push(newTrans);
      }
    }

    if (!Array.isArray(dstProj.filters)) dstProj.filters = [];
    for (const flt of srcProj.filters || []) {
      if (!flt || typeof flt !== 'object') continue;
      const fType = String(flt.type || '').trim().toLowerCase();
      if (!ALLOWED_VIDEO_FILTERS.has(fType)) continue;
      const startF = Math.max(0, Math.round(Number(flt.startFrame) || 0)) + offsetFrames;
      const rawDur = Number(flt.durationFrames);
      const durF = Math.max(1, Math.round(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : FPS));
      dstProj.filters.push({
        id: `flt_${crypto.randomBytes(4).toString('hex')}`,
        type: fType,
        startFrame: startF,
        durationFrames: durF,
        opacity: normalizeFilterOpacity(flt.opacity),
      });
    }

    if (!Array.isArray(dstProj.texts)) dstProj.texts = [];
    for (const tc of normalizeTextOverlays(srcProj.texts)) {
      const newTc = JSON.parse(JSON.stringify(tc));
      newTc.id = `txt_${crypto.randomBytes(5).toString('hex')}`;
      newTc.startFrame = Math.max(0, Math.round(Number(tc.startFrame) || 0)) + offsetFrames;
      dstProj.texts.push(newTc);
    }

    const resolvedT1 = resolveTrack1LayoutAndTransitions(dstTracks.track1, dstProj.transitions || []);
    resolvedT1.clips.forEach((rc, idxC) => {
      if (dstTracks.track1[idxC] && typeof dstTracks.track1[idxC] === 'object') {
        dstTracks.track1[idxC].timelineStartFrame = rc.timelineStartFrame || 0;
      }
    });

    const now = new Date().toISOString();
    dstProj.updatedAt = now;
    normalizeProjectData(dstProj);
    verifyProjectSources(dstProj, dstPaths);
    writeProjectJsonAtomic(dstPaths, dstProj);

    srcProj.mergedInto = {
      projectId: dstPaths.id,
      projectName: dstProj.name || 'Untitled Project',
      mergedAt: now,
    };
    srcProj.isMergeTarget = false;
    normalizeProjectData(srcProj);
    verifyProjectSources(srcProj, srcPaths);
    writeProjectJsonAtomic(srcPaths, srcProj);

    res.json({
      ok: true,
      targetProject: dstProj,
      sourceProject: srcProj,
      addedSourcesCount: sourceIdMap.size,
      addedClipsCount,
      offsetFrames,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API: Media Ingestion, Verification & Relinking
// ---------------------------------------------------------------------------

const dropUploadStorage = multer.diskStorage({
  destination: (req, _file, cb) => {
    const pathsObj = getProjectPaths(req.params.id);
    if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) {
      return cb(new Error('Project not found'));
    }
    ensureProjectDirs(pathsObj);
    cb(null, pathsObj.sourcesDir);
  },
  filename: (req, file, cb) => {
    const pathsObj = getProjectPaths(req.params.id);
    const targetPath = getUniqueDestPath(pathsObj.sourcesDir, file.originalname);
    cb(null, path.basename(targetPath));
  },
});

const uploadMiddleware = multer({ storage: dropUploadStorage });

app.post('/api/projects/:id/sources/upload', uploadMiddleware.array('files'), async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  const uploadedFiles = req.files || [];

  const cleanupUploaded = () => {
    for (const f of uploadedFiles) {
      try {
        if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  if (!pathsObj) {
    cleanupUploaded();
    return res.status(400).json({ error: 'Invalid project id' });
  }

  if (uploadedFiles.length === 0) {
    return res.status(400).json({ error: 'No files uploaded' });
  }

  if (uploadedFiles.length > MAX_IMPORT_BATCH) {
    cleanupUploaded();
    return res.status(400).json({
      error: `Import limit exceeded: maximum ${MAX_IMPORT_BATCH} clips can be imported at once.`,
    });
  }

  try {
    const project = readProjectJson(pathsObj);
    if (!project) {
      cleanupUploaded();
      return res.status(404).json({ error: 'Project not found' });
    }

    const added = [];
    const skipped = [];
    const errors = [];
    const existingNames = new Set(
      (project.sources || []).map((s) => String(s.name || '').toLowerCase())
    );
    const activeSourcePaths = new Set(
      (project.sources || [])
        .filter((s) => s.path)
        .map((s) => path.resolve(String(s.path)))
    );

    for (const file of uploadedFiles) {
      const originalLower = String(file.originalname || '').toLowerCase();
      if (existingNames.has(originalLower)) {
        if (
          file.path &&
          fs.existsSync(file.path) &&
          !activeSourcePaths.has(path.resolve(file.path))
        ) {
          fs.unlinkSync(file.path);
        }
        skipped.push(file.originalname);
        continue;
      }
      if (!hasAllowedExtension(file.originalname)) {
        if (
          file.path &&
          fs.existsSync(file.path) &&
          !activeSourcePaths.has(path.resolve(file.path))
        ) {
          fs.unlinkSync(file.path);
        }
        errors.push(`Unsupported extension: ${file.originalname}`);
        continue;
      }
      try {
        const sourceObj = await inspectAndCacheSource(
          pathsObj,
          pathsObj.id,
          file.path,
          file.originalname,
          'copied'
        );
        project.sources.push(sourceObj);
        added.push(sourceObj);
        existingNames.add(originalLower);
        if (sourceObj.path) activeSourcePaths.add(path.resolve(String(sourceObj.path)));
      } catch (err) {
        if (
          file.path &&
          fs.existsSync(file.path) &&
          !activeSourcePaths.has(path.resolve(file.path))
        ) {
          fs.unlinkSync(file.path);
        }
        errors.push(`Failed to inspect ${file.originalname}: ${err.message}`);
      }
    }

    project.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ added, skipped, errors, sources: project.sources });
  } catch (err) {
    cleanupUploaded();
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sources/screenshot', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const rawData = String(req.body?.dataUrl || req.body?.pngBase64 || '').trim();
    if (!rawData) return res.status(400).json({ error: 'Screenshot PNG data is required' });
    const rawB64 = rawData.startsWith('data:')
      ? (() => {
          const ci = rawData.indexOf(',');
          if (ci === -1) throw new Error('Invalid screenshot dataUrl');
          return rawData.slice(ci + 1).trim();
        })()
      : rawData;
    const pngBytes = Buffer.from(rawB64, 'base64');
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (!pngBytes.length || pngBytes.length > 32 * 1024 * 1024) {
      return res.status(400).json({ error: 'Screenshot PNG size out of allowed range (max 32 MB)' });
    }
    if (!pngBytes.subarray(0, 8).equals(pngSig)) {
      return res.status(400).json({ error: 'Payload is not a valid PNG image' });
    }
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    if (!Array.isArray(project.sources)) project.sources = [];
    ensureProjectDirs(pathsObj);
    const rawName = String(req.body?.filename || 'screenshot.png').trim();
    const rawStem = path.basename(rawName, path.extname(rawName));
    const safeStem = (sanitizeFilenameComponent(rawStem).replace(/^[._\s]+|[._\s]+$/g, '') || 'screenshot').slice(0, 96);
    const existingNames = new Set(project.sources.map((s) => String(s.name || '').toLowerCase()));
    let finalName = `${safeStem}.png`;
    let suffix = 2;
    while (existingNames.has(finalName.toLowerCase()) || fs.existsSync(path.join(pathsObj.sourcesDir, finalName))) {
      finalName = `${safeStem}_${suffix}.png`;
      suffix += 1;
    }
    const destPath = path.join(pathsObj.sourcesDir, finalName);
    const tmpPath = path.join(pathsObj.sourcesDir, `.tmp_shot_${crypto.randomBytes(4).toString('hex')}.png`);
    fs.writeFileSync(tmpPath, pngBytes);
    fs.renameSync(tmpPath, destPath);
    const sourceObj = await inspectAndCacheSource(pathsObj, pathsObj.id, destPath, finalName, 'copied');
    const fresh = readProjectJson(pathsObj) || project;
    if (!Array.isArray(fresh.sources)) fresh.sources = [];
    fresh.sources.push(sourceObj);
    fresh.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, fresh);
    res.json({ ok: true, source: sourceObj, sources: fresh.sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sources/link', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  const filePaths = Array.isArray(req.body?.paths) ? req.body.paths : [];
  if (filePaths.length === 0) {
    return res.status(400).json({ error: 'No files selected' });
  }
  if (filePaths.length > MAX_IMPORT_BATCH) {
    return res.status(400).json({
      error: `Import limit exceeded: maximum ${MAX_IMPORT_BATCH} clips can be imported at once.`,
    });
  }

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const added = [];
    const skipped = [];
    const errors = [];
    const existingNames = new Set(
      (project.sources || []).map((s) => String(s.name || '').toLowerCase())
    );

    for (const rawPath of filePaths) {
      const resolved = path.resolve(String(rawPath));
      const baseName = path.basename(resolved);
      const lowerName = baseName.toLowerCase();
      if (existingNames.has(lowerName)) {
        skipped.push(baseName);
        continue;
      }
      if (!hasAllowedExtension(resolved)) {
        errors.push(`Unsupported file type: ${baseName}`);
        continue;
      }
      if (!fs.existsSync(resolved)) {
        errors.push(`File not found: ${resolved}`);
        continue;
      }
      try {
        const sourceObj = await inspectAndCacheSource(
          pathsObj,
          pathsObj.id,
          resolved,
          baseName,
          'linked'
        );
        project.sources.push(sourceObj);
        added.push(sourceObj);
        existingNames.add(lowerName);
      } catch (err) {
        errors.push(`Failed to inspect ${baseName}: ${err.message}`);
      }
    }

    project.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ added, skipped, errors, sources: project.sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/verify-sources', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    verifyProjectSources(project, pathsObj);
    res.json({ sources: project.sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sources/:sourceId/relink', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  const newPathRaw = (req.body?.newPath || '').trim();
  if (!newPathRaw) return res.status(400).json({ error: 'newPath is required' });
  const newPath = path.resolve(newPathRaw);

  if (!fs.existsSync(newPath) || !fs.statSync(newPath).isFile()) {
    return res.status(404).json({ error: 'Target file does not exist' });
  }
  if (!hasAllowedExtension(newPath)) {
    return res.status(400).json({ error: 'Unsupported media file extension' });
  }

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const idx = (project.sources || []).findIndex((s) => s.id === req.params.sourceId);
    if (idx === -1) return res.status(404).json({ error: 'Source not found in project' });

    const existing = project.sources[idx];
    const updatedSource = await inspectAndCacheSource(
      pathsObj,
      pathsObj.id,
      newPath,
      path.basename(newPath),
      existing.storageType === 'copied' ? 'linked' : (existing.storageType || 'linked'),
      existing.id
    );
    if (existing.addedAt) updatedSource.addedAt = existing.addedAt;
    updatedSource.relinkedAt = new Date().toISOString();
    if (fs.existsSync(pathsObj.cacheDir) && req.params.sourceId) {
      try {
        for (const entry of fs.readdirSync(pathsObj.cacheDir)) {
          if (
            entry.startsWith(`${req.params.sourceId}_48fps_`) ||
            entry.startsWith(`${req.params.sourceId}_rev_`) ||
            entry.startsWith(`${req.params.sourceId}_v_`)
          ) {
            const cf = path.join(pathsObj.cacheDir, entry);
            if (fs.existsSync(cf)) fs.unlinkSync(cf);
          }
        }
      } catch {
        // Ignore stale 48fps cache cleanup errors
      }
    }
    project.sources[idx] = updatedSource;
    project.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ source: updatedSource, sources: project.sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const audioExtractJobs = new Map();

app.post('/api/projects/:id/sources/:sourceId/extract-audio', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const sourcesList = Array.isArray(project.sources) ? project.sources : [];
    const source = sourcesList.find((s) => s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (!source.hasAudio) return res.status(400).json({ error: 'Selected video has no audio stream' });
    if (!source.path || !fs.existsSync(source.path)) {
      return res.status(404).json({ error: 'Source video file is missing on disk' });
    }

    const targetName = getExtractedM4aName(source.name || source.path);
    const existing = sourcesList.find(
      (s) => s && String(s.name || '').toLowerCase() === targetName.toLowerCase() && s.path && fs.existsSync(s.path)
    );
    if (existing) {
      return res.json({ status: 'completed', reused: true, source: existing, sources: sourcesList });
    }

    for (const j of audioExtractJobs.values()) {
      if (j.projectId === pathsObj.id && j.status === 'running' && String(j.targetName || '').toLowerCase() === targetName.toLowerCase()) {
        return res.status(202).json({ job: j });
      }
    }

    ensureProjectDirs(pathsObj);
    const targetPath = path.join(pathsObj.sourcesDir, targetName);

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
      if (!ffprobePath) {
        return res.status(400).json({ error: 'FFprobe not found. Install via: brew install ffmpeg' });
      }
      const srcObj = await inspectAndCacheSource(pathsObj, pathsObj.id, targetPath, targetName, 'copied');
      const fresh = readProjectJson(pathsObj) || project;
      if (!Array.isArray(fresh.sources)) fresh.sources = [];
      const dup = fresh.sources.find(
        (s) => s && String(s.name || '').toLowerCase() === targetName.toLowerCase() && s.path && fs.existsSync(s.path)
      );
      let finalSrc = dup || srcObj;
      if (!dup) {
        fresh.sources.push(srcObj);
        fresh.updatedAt = new Date().toISOString();
        writeProjectJsonAtomic(pathsObj, fresh);
      }
      return res.json({ status: 'completed', reused: true, source: finalSrc, sources: fresh.sources });
    }

    if (!ffmpegPath || !ffprobePath) {
      return res.status(400).json({ error: 'FFmpeg or FFprobe not found. Install via: brew install ffmpeg' });
    }

    const jobId = `aud_${crypto.randomBytes(6).toString('hex')}`;
    const job = {
      id: jobId,
      projectId: pathsObj.id,
      sourceId: req.params.sourceId,
      targetName,
      status: 'running',
      reused: false,
      source: null,
      error: null,
      startedAt: new Date().toISOString(),
    };
    audioExtractJobs.set(jobId, job);

    const tmpPath = path.join(pathsObj.sourcesDir, `.tmp_extract_${process.pid}_${crypto.randomBytes(4).toString('hex')}.m4a`);
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', source.path,
      '-vn', '-c:a', 'aac', '-b:a', '192k', '-ar', String(SAMPLE_RATE), '-ac', '2',
      '-movflags', '+faststart',
      tmpPath,
    ];
    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrTail = '';
    child.stderr.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
    });
    child.on('error', (err) => {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      job.status = 'failed';
      job.error = err.message;
    });
    child.on('close', async (code) => {
      try {
        if (code !== 0 || !fs.existsSync(tmpPath) || fs.statSync(tmpPath).size === 0) {
          throw new Error(stderrTail.trim() || `FFmpeg exited with code ${code}`);
        }
        fs.renameSync(tmpPath, targetPath);
        const srcObj = await inspectAndCacheSource(pathsObj, pathsObj.id, targetPath, targetName, 'copied');
        const fresh = readProjectJson(pathsObj) || project;
        if (!Array.isArray(fresh.sources)) fresh.sources = [];
        const dup = fresh.sources.find(
          (s) => s && String(s.name || '').toLowerCase() === targetName.toLowerCase() && s.path && fs.existsSync(s.path)
        );
        let finalSrc = srcObj;
        let reusedFlag = false;
        if (dup) {
          finalSrc = dup;
          reusedFlag = true;
        } else {
          fresh.sources.push(srcObj);
          fresh.updatedAt = new Date().toISOString();
          writeProjectJsonAtomic(pathsObj, fresh);
        }
        job.status = 'completed';
        job.reused = reusedFlag;
        job.source = finalSrc;
        job.completedAt = new Date().toISOString();
      } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        job.status = 'failed';
        job.error = err.message || 'Audio extraction failed';
      }
    });

    res.status(202).json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/extract-audio/:jobId', (req, res) => {
  const job = audioExtractJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Audio extraction job not found' });
  }
  res.json({ job });
});

app.post('/api/projects/:id/sources/:sourceId/detect-beats', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const force = Boolean(req.body && req.body.force);
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const sourcesList = Array.isArray(project.sources) ? project.sources : [];
    const source = sourcesList.find((s) => s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (!source.hasAudio) return res.status(400).json({ error: 'Selected clip has no audio stream' });
    if (!source.path || !fs.existsSync(source.path)) {
      return res.status(404).json({ error: 'Source audio file is missing on disk' });
    }
    if (!ffmpegPath) {
      return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
    }

    ensureProjectDirs(pathsObj);
    const cacheJsonPath = path.join(pathsObj.cacheDir, `beats_${req.params.sourceId}.json`);
    const result = await detectAudioBeats(source.path, cacheJsonPath, force);
    if (!result) {
      return res.status(500).json({ error: 'Beat detection failed while decoding audio' });
    }
    res.json({
      ok: true,
      sourceId: req.params.sourceId,
      beats1: result.beats1,
      beats2: result.beats2,
      bpm: result.bpm,
      durationSec: result.durationSec,
      cached: result.cached,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API: 48 fps Video Interpolation Workers (FFmpeg Native & RIFE AI)
// ---------------------------------------------------------------------------

const interpJobs = new Map();
let interpQueueChain = Promise.resolve();

function getRifeChunkFrames() {
  const raw = Number(String(process.env.GCUT_RIFE_CHUNK_FRAMES || '').trim());
  if (Number.isFinite(raw) && raw > 0) return Math.max(2, Math.round(raw));
  return DEFAULT_RIFE_CHUNK_FRAMES;
}

function getFastCacheVideoCodecArgs() {
  if (hwSupport.h264_videotoolbox) {
    return ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-q:v', '85'];
  }
  return ['-c:v', 'libx264', '-preset', 'medium', '-crf', '14'];
}

function spawnAsync(cmd, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
    let stdout = '';
    let stderr = '';
    if (child.stdout) child.stdout.on('data', (c) => { stdout += c.toString('utf8'); });
    if (child.stderr) child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
    child.on('error', (err) => {
      resolve({ code: -1, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      resolve({ code: code === null ? -1 : code, stdout, stderr });
    });
  });
}

async function probeVideoInterpInfo(filePath) {
  const info = await runFfprobe(filePath);
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const fmt = info.format || {};
  const vStream = streams.find((s) => s.codec_type === 'video');
  if (!vStream) throw new Error('No video stream found in source file');
  const aStream = streams.find((s) => s.codec_type === 'audio');
  const dur = Number(fmt.duration) || Number(vStream.duration) || 1;
  const sourceFps = parseFrameRate(vStream.r_frame_rate || vStream.avg_frame_rate);
  return {
    durationSec: Math.max(0.05, dur),
    sourceFps,
    hasAudio: Boolean(aStream),
  };
}

function parseScdetCutFrames(stderrText) {
  const cuts = new Set();
  const re = /lavfi\.scd\.time:\s*([0-9]+(?:\.[0-9]+)?)/g;
  let m;
  while ((m = re.exec(stderrText || '')) !== null) {
    const idx = Math.round(Number(m[1]) * FPS);
    if (idx > 0) cuts.add(idx);
  }
  return cuts;
}

function interpolateVideoFfmpeg(srcPath, tmpOutPath, info, progressCb = null) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('FFmpeg not found. Install via: brew install ffmpeg'));
    const args = [
      '-y', '-hide_banner',
      '-i', srcPath,
      '-vf',
      `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2,` +
      'minterpolate=fps=48:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff:scd_threshold=10',
      ...getFastCacheVideoCodecArgs(),
      '-pix_fmt', 'yuv420p',
      '-r', '48',
      '-video_track_timescale', '48000',
    ];
    if (info.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', String(SAMPLE_RATE), '-ac', '2');
    } else {
      args.push('-an');
    }
    args.push('-movflags', '+faststart', tmpOutPath);

    const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrTail = '';
    const durSec = Math.max(0.05, Number(info.durationSec) || 1);
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-4000);
      if (progressCb) {
        for (const line of text.split(/\r?\n|\r/)) {
          const t = parseFfmpegTimeToSeconds(line);
          if (t !== null) {
            progressCb(Math.min(99, Math.max(1, Math.round((t / durSec) * 100))));
          }
        }
      }
    });
    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(tmpOutPath) && fs.statSync(tmpOutPath).size > 0) {
        resolve();
      } else {
        reject(new Error(stderrTail.trim() || `FFmpeg 48fps interpolation exited with code ${code}`));
      }
    });
  });
}

async function interpolateVideoRife(srcPath, tmpOutPath, info, progressCb = null) {
  if (!ffmpegPath) throw new Error('FFmpeg not found. Install via: brew install ffmpeg');
  if (!rifePath || !rifeModelDir) {
    throw new Error('RIFE AI interpolation is unavailable (rife-ncnn-vulkan or model directory not found)');
  }

  const chunkFrames = getRifeChunkFrames();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_rife_'));
  try {
    const norm24Path = path.join(workDir, 'norm24.mp4');
    const normRes = await spawnAsync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'info',
      '-i', srcPath, '-an',
      '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2,scdet=t=12`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-g', '1',
      '-pix_fmt', 'yuv420p', '-video_track_timescale', '24000',
      norm24Path,
    ]);
    if (normRes.code !== 0 || !fs.existsSync(norm24Path)) {
      throw new Error(normRes.stderr.trim() || 'Failed normalizing video to 24fps for RIFE');
    }

    const cutFrames = parseScdetCutFrames(normRes.stderr);
    const normProbe = await runFfprobe(norm24Path);
    const normV = (normProbe.streams || []).find((s) => s.codec_type === 'video') || {};
    let total24 = Number(normV.nb_frames) || 0;
    if (total24 <= 0) {
      const normDur = Number(normProbe.format?.duration) || info.durationSec;
      total24 = Math.max(1, Math.round(normDur * FPS));
    }

    if (progressCb) progressCb(10);

    const chunkPaths = [];
    const codecArgs = getFastCacheVideoCodecArgs();
    let chunkIdx = 0;
    for (let aFrame = 0; aFrame < total24;) {
      const bFrame = Math.min(total24, aFrame + chunkFrames);
      const chunkLen = bFrame - aFrame;
      const extractCount = bFrame < total24 ? chunkLen + 1 : chunkLen;

      const inDir = path.join(workDir, 'in');
      const outDir = path.join(workDir, 'out');
      fs.rmSync(inDir, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
      fs.mkdirSync(inDir, { recursive: true });
      fs.mkdirSync(outDir, { recursive: true });

      const ssSec = aFrame > 0 ? Math.max(0, (aFrame - 0.25) / FPS) : 0;
      const extRes = await spawnAsync(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-ss', ssSec.toFixed(6),
        '-i', norm24Path,
        '-frames:v', String(extractCount),
        path.join(inDir, '%08d.png'),
      ]);
      if (extRes.code !== 0) {
        throw new Error(extRes.stderr.trim() || 'Failed extracting RIFE frames');
      }

      const inFiles = fs.readdirSync(inDir).filter((f) => f.toLowerCase().endsWith('.png')).sort();
      if (inFiles.length === 0) throw new Error('RIFE chunk extraction yielded 0 frames');

      const expectedOut = chunkLen * 2;
      if (inFiles.length === 1) {
        const firstPng = path.join(inDir, inFiles[0]);
        fs.copyFileSync(firstPng, path.join(outDir, '00000001.png'));
        fs.copyFileSync(firstPng, path.join(outDir, '00000002.png'));
      } else {
        const rifeRes = await spawnAsync(rifePath, [
          '-i', inDir,
          '-o', outDir,
          '-m', rifeModelDir,
          '-f', '%08d.png',
          '-j', '2:2:2',
        ]);
        if (rifeRes.code !== 0) {
          throw new Error((rifeRes.stderr || rifeRes.stdout).trim() || `rife-ncnn-vulkan failed with code ${rifeRes.code}`);
        }
      }

      for (const fname of fs.readdirSync(outDir)) {
        const m = /^(\d+)\.png$/i.exec(fname);
        if (m && Number(m[1]) > expectedOut) {
          fs.unlinkSync(path.join(outDir, fname));
        }
      }

      for (const cutF of cutFrames) {
        if (cutF > aFrame && cutF <= bFrame) {
          const badIdx = 2 * (cutF - aFrame);
          const prevIdx = badIdx - 1;
          if (prevIdx >= 1 && badIdx <= expectedOut) {
            const prevPng = path.join(outDir, `${String(prevIdx).padStart(8, '0')}.png`);
            const badPng = path.join(outDir, `${String(badIdx).padStart(8, '0')}.png`);
            if (fs.existsSync(prevPng) && fs.existsSync(badPng)) {
              fs.copyFileSync(prevPng, badPng);
            }
          }
        }
      }

      const chunkMp4 = path.join(workDir, `chunk_${String(chunkIdx).padStart(5, '0')}.mp4`);
      const encRes = await spawnAsync(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-framerate', '48',
        '-i', path.join(outDir, '%08d.png'),
        '-frames:v', String(expectedOut),
        '-an',
        ...codecArgs,
        '-pix_fmt', 'yuv420p',
        '-r', '48',
        '-video_track_timescale', '48000',
        chunkMp4,
      ]);
      if (encRes.code !== 0 || !fs.existsSync(chunkMp4)) {
        throw new Error(encRes.stderr.trim() || 'Failed encoding RIFE chunk');
      }

      chunkPaths.push(chunkMp4);
      fs.rmSync(inDir, { recursive: true, force: true });
      fs.rmSync(outDir, { recursive: true, force: true });
      if (progressCb) {
        progressCb(Math.min(92, 10 + Math.round((bFrame / total24) * 82)));
      }
      chunkIdx += 1;
      aFrame = bFrame;
    }

    const concatTxt = path.join(workDir, 'chunks.txt');
    const lines = chunkPaths.map((cp) => `file '${cp.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
    fs.writeFileSync(concatTxt, `${lines.join('\n')}\n`, 'utf8');

    const concatArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', concatTxt];
    if (info.hasAudio) {
      concatArgs.push(
        '-i', srcPath,
        '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '192k', '-ar', String(SAMPLE_RATE), '-ac', '2'
      );
    } else {
      concatArgs.push('-map', '0:v:0', '-c:v', 'copy', '-an');
    }
    concatArgs.push('-movflags', '+faststart', tmpOutPath);

    const concatRes = await spawnAsync(ffmpegPath, concatArgs);
    if (concatRes.code !== 0 || !fs.existsSync(tmpOutPath) || fs.statSync(tmpOutPath).size === 0) {
      throw new Error(concatRes.stderr.trim() || 'Failed muxing RIFE 48fps video');
    }
    if (progressCb) progressCb(99);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function runSource48Generation(pathsObj, projId, sourceId, engine, progressCb = null) {
  const eng = normalizeInterpolationEngine(engine);
  const project = readProjectJson(pathsObj);
  if (!project) throw new Error('Project not found');
  const sources = Array.isArray(project.sources) ? project.sources : [];
  const source = sources.find((s) => s && s.id === sourceId);
  if (!source) throw new Error('Source not found in project');
  if (source.mediaType !== 'video') throw new Error('Only video sources can be interpolated to 48 fps');
  if (!source.path || !fs.existsSync(source.path)) throw new Error('Source video file is missing on disk');

  if (isSourceNatively48fps(source)) {
    return { source: JSON.parse(JSON.stringify(source)), reused: true, skippedNative: true };
  }

  ensureProjectDirs(pathsObj);
  const variantId = getSourceActiveVersionId(source);
  const variantPrefix = getSourceVariantCachePrefix(sourceId, variantId);
  const cacheFilename = getSource48CacheFilename(sourceId, eng, variantId);
  const cachePath = path.join(pathsObj.cacheDir, cacheFilename);
  const reused = fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0;

  if (!reused) {
    const tmpOut = path.join(
      pathsObj.cacheDir,
      `.tmp_48fps_${variantPrefix}_${eng}_${crypto.randomBytes(4).toString('hex')}.mp4`
    );
    try {
      const info = await probeVideoInterpInfo(source.path);
      if (eng === 'rife') {
        await interpolateVideoRife(source.path, tmpOut, info, progressCb);
      } else {
        await interpolateVideoFfmpeg(source.path, tmpOut, info, progressCb);
      }
      fs.renameSync(tmpOut, cachePath);
    } finally {
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
    }
  }

  const streamUrl = `/api/projects/${encodeURIComponent(projId)}/stream/${encodeURIComponent(sourceId)}?variant=48&engine=${eng}&v=${encodeURIComponent(variantId)}`;
  const meta = {
    engine: eng,
    fps: 48,
    cacheFile: cacheFilename,
    streamUrl,
    createdAt: new Date().toISOString(),
  };

  const freshProj = readProjectJson(pathsObj);
  if (!freshProj) throw new Error('Project deleted during interpolation');
  const freshSources = Array.isArray(freshProj.sources) ? freshProj.sources : [];
  const target = freshSources.find((s) => s && s.id === sourceId);
  if (!target) throw new Error('Source deleted during interpolation');
  if (getSourceActiveVersionId(target) === variantId) {
    target.interpolated48 = meta;
    target.interpolated48Engines =
      target.interpolated48Engines && typeof target.interpolated48Engines === 'object'
        ? { ...target.interpolated48Engines, [eng]: meta }
        : { [eng]: meta };
  }
  normalizeSourceVersions(target, pathsObj, projId);
  normalizeSourceInterpolated48(target, pathsObj, projId);
  normalizeSourceReversedCache(target, pathsObj, projId);
  freshProj.updatedAt = new Date().toISOString();
  writeProjectJsonAtomic(pathsObj, freshProj);
  return { source: JSON.parse(JSON.stringify(target)), reused, skippedNative: false };
}

async function enqueueSourceInterpolation(pathsObj, source, engine) {
  const projId = pathsObj.id;
  const sourceId = source.id;
  const eng = normalizeInterpolationEngine(engine);
  const variantId = getSourceActiveVersionId(source);

  if (isSourceNatively48fps(source)) {
    const jobId = `interp_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const job = {
      id: jobId, projectId: projId, sourceId, variantId, engine: eng, targetFps: 48,
      status: 'completed', percent: 100, reused: true, skippedNative: true,
      source: JSON.parse(JSON.stringify(source)), error: null,
      createdAt: now, startedAt: now, completedAt: now,
    };
    interpJobs.set(jobId, job);
    return { job: JSON.parse(JSON.stringify(job)), queued: false };
  }

  const cachePath = getSource48CachePath(pathsObj, sourceId, eng, variantId);
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0) {
    const res = await runSource48Generation(pathsObj, projId, sourceId, eng);
    const jobId = `interp_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const job = {
      id: jobId, projectId: projId, sourceId, variantId, engine: eng, targetFps: 48,
      status: 'completed', percent: 100, reused: true, skippedNative: false,
      source: res.source, error: null,
      createdAt: now, startedAt: now, completedAt: now,
    };
    interpJobs.set(jobId, job);
    return { job: JSON.parse(JSON.stringify(job)), queued: false };
  }

  for (const existing of interpJobs.values()) {
    if (
      existing.projectId === projId &&
      existing.sourceId === sourceId &&
      (existing.variantId || 'original') === variantId &&
      existing.engine === eng &&
      (existing.status === 'queued' || existing.status === 'running')
    ) {
      return { job: JSON.parse(JSON.stringify(existing)), queued: true };
    }
  }

  const jobId = `interp_${crypto.randomBytes(6).toString('hex')}`;
  const job = {
    id: jobId, projectId: projId, sourceId, variantId, engine: eng, targetFps: 48,
    status: 'queued', percent: 0, reused: false, skippedNative: false,
    source: null, error: null,
    createdAt: new Date().toISOString(), startedAt: null, completedAt: null,
  };
  interpJobs.set(jobId, job);

  interpQueueChain = interpQueueChain.then(async () => {
    const cur = interpJobs.get(jobId);
    if (!cur || cur.status === 'completed' || cur.status === 'failed') return;
    cur.status = 'running';
    cur.startedAt = new Date().toISOString();
    cur.percent = Math.max(cur.percent || 0, 1);
    try {
      const res = await runSource48Generation(pathsObj, projId, sourceId, eng, (pct) => {
        const j = interpJobs.get(jobId);
        if (j) j.percent = Math.max(j.percent || 0, Math.min(99, pct));
      });
      cur.status = 'completed';
      cur.percent = 100;
      cur.reused = Boolean(res.reused);
      cur.skippedNative = Boolean(res.skippedNative);
      cur.source = res.source;
      cur.completedAt = new Date().toISOString();
    } catch (err) {
      cur.status = 'failed';
      cur.error = err.message || '48 fps interpolation failed';
    }
  });

  return { job: JSON.parse(JSON.stringify(job)), queued: true };
}

const reverseJobs = new Map();
let reverseQueueChain = Promise.resolve();

function probeReverseInputInfo(filePath) {
  const info = { width: 1920, height: 1080, fps: 24, durationSec: 0, totalFrames: 0, hasAudio: false };
  if (!ffprobePath || !filePath || !fs.existsSync(filePath)) return info;
  try {
    const out = execFileSync(ffprobePath, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath], {
      encoding: 'utf8',
      timeout: 30000,
    });
    const data = JSON.parse(out || '{}');
    const streams = Array.isArray(data.streams) ? data.streams : [];
    const fmt = data.format && typeof data.format === 'object' ? data.format : {};
    const vs = streams.find((s) => s.codec_type === 'video');
    const aus = streams.find((s) => s.codec_type === 'audio');
    info.hasAudio = Boolean(aus);
    let dur = Number(fmt.duration) || 0;
    if (vs) {
      info.width = Math.max(2, Math.round(Number(vs.width) || 1920));
      info.height = Math.max(2, Math.round(Number(vs.height) || 1080));
      let fpsVal = 24;
      const rfr = String(vs.r_frame_rate || vs.avg_frame_rate || '').trim();
      if (rfr.includes('/')) {
        const [nS, dS] = rfr.split('/', 2);
        const nf = Number(nS) || 0;
        const df = Number(dS) || 1;
        if (nf > 0 && df > 0) fpsVal = nf / df;
      } else if (Number(rfr) > 0) {
        fpsVal = Number(rfr);
      }
      info.fps = Math.max(1, fpsVal);
      if (dur <= 0) dur = Number(vs.duration) || 0;
      const nb = Math.round(Number(vs.nb_frames) || 0);
      if (nb > 0) info.totalFrames = nb;
      else if (dur > 0) info.totalFrames = Math.max(1, Math.round(dur * info.fps));
    }
    info.durationSec = Math.max(0, dur);
  } catch {}
  return info;
}

function generateReversedVideoFile(inputPath, outPath, onProgress) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error('FFmpeg not found. Install via: brew install ffmpeg'));
    const meta = probeReverseInputInfo(inputPath);
    const { width: w, height: h, hasAudio } = meta;
    const fpsVal = meta.fps > 0 ? meta.fps : 24;
    const dur = meta.durationSec;
    const totalFrames = meta.totalFrames > 0 ? meta.totalFrames : Math.max(1, Math.round(dur * fpsVal));
    const estMb = (totalFrames * w * h * 1.5) / (1024 * 1024);
    const tmpOut = `${outPath}.tmp.mp4`;
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}

    const finish = () => {
      try {
        fs.renameSync(tmpOut, outPath);
        resolve(probeReverseInputInfo(outPath));
      } catch (err) {
        reject(err);
      }
    };

    if (estMb <= 1500 || totalFrames <= 30) {
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath, '-map', '0:v:0', '-vf', 'reverse'];
      if (hasAudio) args.push('-map', '0:a:0?', '-af', 'areverse', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2');
      else args.push('-an');
      args.push(
        '-c:v', 'libx264', '-crf', '10', '-preset', 'veryfast',
        '-g', '12', '-keyint_min', '12', '-sc_threshold', '0',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        '-progress', 'pipe:1', '-nostats', tmpOut
      );
      const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let errBuf = '';
      let outBuf = '';
      child.stdout.on('data', (chunk) => {
        outBuf += String(chunk);
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() || '';
        for (const ln of lines) {
          if (ln.startsWith('out_time_us=') && dur > 0) {
            const us = Number(ln.split('=', 2)[1]) || 0;
            if (us > 0) onProgress(Math.max(1, Math.min(98, Math.round((us / 1e6) / dur * 98))));
          }
        }
      });
      child.stderr.on('data', (chunk) => { if (errBuf.length < 2000) errBuf += String(chunk); });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0 || !fs.existsSync(tmpOut) || fs.statSync(tmpOut).size <= 0) {
          try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
          return reject(new Error(errBuf.slice(-400) || 'FFmpeg reverse encoding failed'));
        }
        finish();
      });
      return;
    }

    const chunkFrames = Math.max(24, Math.floor((1000 * 1024 * 1024) / Math.max(1, w * h * 1.5)));
    const ranges = [];
    for (let sf = 0; sf < totalFrames; sf += chunkFrames) {
      ranges.push([sf, Math.min(totalFrames, sf + chunkFrames)]);
    }
    ranges.reverse();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_rev_'));
    try {
      const chunkFiles = [];
      for (let idx = 0; idx < ranges.length; idx += 1) {
        const [sf, ef] = ranges[idx];
        const cOut = path.join(tmpDir, `c_${String(idx).padStart(4, '0')}.mp4`);
        const args = [
          '-y', '-hide_banner', '-loglevel', 'error', '-i', inputPath, '-map', '0:v:0',
          '-vf', `trim=start_frame=${sf}:end_frame=${ef},setpts=PTS-STARTPTS,reverse`,
        ];
        if (hasAudio) {
          args.push('-map', '0:a:0?', '-af', `atrim=start=${(sf / fpsVal).toFixed(6)}:end=${(ef / fpsVal).toFixed(6)},asetpts=PTS-STARTPTS,areverse`, '-c:a', 'aac', '-b:a', '320k', '-ar', '48000', '-ac', '2');
        } else {
          args.push('-an');
        }
        args.push('-c:v', 'libx264', '-crf', '10', '-preset', 'veryfast', '-g', '12', '-keyint_min', '12', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', cOut);
        execFileSync(ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        chunkFiles.push(cOut);
        onProgress(Math.max(1, Math.min(94, Math.round(((idx + 1) / ranges.length) * 94))));
      }
      const listFile = path.join(tmpDir, 'concat.txt');
      fs.writeFileSync(listFile, chunkFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') + '\n', 'utf8');
      execFileSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', tmpOut], { stdio: ['ignore', 'ignore', 'pipe'] });
      finish();
    } catch (err) {
      reject(err);
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });
}

function persistSourceReversedEntry(pathsObj, sourceId, cacheKey, variant, eng, cacheFile, inputPath, outMeta, variantId = 'original') {
  let sourceMtimeMs = null;
  let sourceSize = null;
  try {
    const st = fs.statSync(inputPath);
    sourceMtimeMs = Math.trunc(st.mtimeMs);
    sourceSize = st.size;
  } catch {}
  const createdAt = new Date().toISOString();
  const pid = pathsObj.id;
  const vid = sanitizeVariantId(variantId);
  const streamUrl = variant === '48' && eng
    ? `/api/projects/${encodeURIComponent(pid)}/stream/${encodeURIComponent(sourceId)}?variant=rev48&engine=${eng}&v=${encodeURIComponent(vid)}&r=${encodeURIComponent(createdAt)}`
    : `/api/projects/${encodeURIComponent(pid)}/stream/${encodeURIComponent(sourceId)}?variant=rev&v=${encodeURIComponent(vid)}&r=${encodeURIComponent(createdAt)}`;
  const entry = {
    variant,
    engine: variant === '48' ? eng : null,
    cacheKey,
    cacheFile,
    streamUrl,
    durationSec: Number((Number(outMeta?.durationSec) || 0).toFixed(4)),
    totalFrames: Number(outMeta?.totalFrames) || 0,
    hasAudio: Boolean(outMeta?.hasAudio),
    sourceMtimeMs,
    sourceSize,
    createdAt,
  };
  const fresh = readProjectJson(pathsObj);
  if (!fresh) return { entry, source: null };
  const target = (fresh.sources || []).find((s) => s && s.id === sourceId);
  if (!target) return { entry, source: null };
  if (getSourceActiveVersionId(target) === vid) {
    target.reversedCache = target.reversedCache && typeof target.reversedCache === 'object' ? { ...target.reversedCache, [cacheKey]: entry } : { [cacheKey]: entry };
  }
  normalizeSourceVersions(target, pathsObj, pid);
  normalizeSourceInterpolated48(target, pathsObj, pid);
  normalizeSourceReversedCache(target, pathsObj, pid);
  fresh.updatedAt = new Date().toISOString();
  writeProjectJsonAtomic(pathsObj, fresh);
  return { entry, source: JSON.parse(JSON.stringify(target)) };
}

function enqueueSourceReverse(pathsObj, source, variant = 'orig', engine = null) {
  const projId = pathsObj.id;
  const sourceId = source.id;
  const variantId = getSourceActiveVersionId(source);
  let reqVar = String(variant || '').trim().toLowerCase() === '48' ? '48' : 'orig';
  let reqEng = reqVar === '48' ? normalizeInterpolationEngine(engine) : null;
  let inputPath = source.path || '';
  if (reqVar === '48') {
    const c48 = getSource48CachePath(pathsObj, sourceId, reqEng, variantId);
    if (fs.existsSync(c48) && fs.statSync(c48).size > 0) inputPath = c48;
    else { reqVar = 'orig'; reqEng = null; }
  }
  const cacheKey = getSourceRevCacheKey(reqVar, reqEng);
  const cacheFile = getSourceRevCacheFilename(sourceId, reqVar, reqEng, variantId);
  const cachePath = getSourceRevCachePath(pathsObj, sourceId, reqVar, reqEng, variantId);
  const existingEntry = source.reversedCache && source.reversedCache[cacheKey] ? source.reversedCache[cacheKey] : null;
  let cacheValid = false;
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0) {
    if (existingEntry && existingEntry.sourceMtimeMs != null && existingEntry.sourceSize != null) {
      try {
        const st = fs.statSync(inputPath);
        cacheValid = st.size === Number(existingEntry.sourceSize) && Math.abs(Math.trunc(st.mtimeMs) - Number(existingEntry.sourceMtimeMs)) <= 2000;
      } catch { cacheValid = true; }
    } else {
      cacheValid = true;
    }
  }
  if (cacheValid) {
    let entry = existingEntry;
    let updatedSrc = JSON.parse(JSON.stringify(source));
    if (!existingEntry || !existingEntry.durationSec) {
      const outMeta = probeReverseInputInfo(cachePath);
      const persisted = persistSourceReversedEntry(pathsObj, sourceId, cacheKey, reqVar, reqEng, cacheFile, inputPath, outMeta, variantId);
      entry = persisted.entry;
      updatedSrc = persisted.source || updatedSrc;
    }
    const jobId = `rev_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const job = {
      id: jobId, projectId: projId, sourceId, variantId, variant: reqVar, engine: reqEng, cacheKey,
      status: 'completed', percent: 100, cached: true, reversedCacheEntry: entry, source: updatedSrc,
      error: null, createdAt: now, startedAt: now, completedAt: now,
    };
    reverseJobs.set(jobId, job);
    return { job: JSON.parse(JSON.stringify(job)), queued: false };
  }
  for (const existing of reverseJobs.values()) {
    if (existing.projectId === projId && existing.sourceId === sourceId && (existing.variantId || 'original') === variantId && existing.cacheKey === cacheKey && (existing.status === 'queued' || existing.status === 'running')) {
      return { job: JSON.parse(JSON.stringify(existing)), queued: true };
    }
  }
  const jobId = `rev_${crypto.randomBytes(6).toString('hex')}`;
  const job = {
    id: jobId, projectId: projId, sourceId, variantId, variant: reqVar, engine: reqEng, cacheKey,
    status: 'queued', percent: 0, cached: false, reversedCacheEntry: null, source: null,
    error: null, createdAt: new Date().toISOString(), startedAt: null, completedAt: null,
  };
  reverseJobs.set(jobId, job);
  reverseQueueChain = reverseQueueChain.then(async () => {
    const cur = reverseJobs.get(jobId);
    if (!cur || cur.status === 'completed' || cur.status === 'failed') return;
    cur.status = 'running';
    cur.startedAt = new Date().toISOString();
    cur.percent = 1;
    try {
      ensureProjectDirs(pathsObj);
      const outMeta = await generateReversedVideoFile(inputPath, cachePath, (pct) => {
        const j = reverseJobs.get(jobId);
        if (j) j.percent = Math.max(j.percent || 0, Math.min(99, pct));
      });
      const persisted = persistSourceReversedEntry(pathsObj, sourceId, cacheKey, reqVar, reqEng, cacheFile, inputPath, outMeta, variantId);
      cur.status = 'completed';
      cur.percent = 100;
      cur.reversedCacheEntry = persisted.entry;
      cur.source = persisted.source;
      cur.completedAt = new Date().toISOString();
    } catch (err) {
      cur.status = 'failed';
      cur.error = err.message || 'Reverse generation failed';
    }
  });
  return { job: JSON.parse(JSON.stringify(job)), queued: true };
}

app.get('/api/projects/:id/reverse', (req, res) => {
  const projId = req.params.id;
  const jobs = [];
  for (const j of reverseJobs.values()) {
    if (j.projectId === projId) jobs.push(JSON.parse(JSON.stringify(j)));
  }
  res.json({ jobs });
});

app.get('/api/projects/:id/reverse/:jobId', (req, res) => {
  const job = reverseJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) return res.status(404).json({ error: 'Reverse job not found' });
  res.json({ job: JSON.parse(JSON.stringify(job)) });
});

function compute2kTargetDims(w, h) {
  const sw = Math.max(2, Math.round(Number(w) || 1920));
  const sh = Math.max(2, Math.round(Number(h) || 1080));
  const scale = Math.min(SCALE2K_W / sw, SCALE2K_H / sh);
  return {
    tw: Math.min(SCALE2K_W, Math.max(2, Math.round((sw * scale) / 2) * 2)),
    th: Math.min(SCALE2K_H, Math.max(2, Math.round((sh * scale) / 2) * 2)),
  };
}

function runScale2kJobWorker() {
  if (scale2kWorkerRunning || scale2kQueue.length === 0) return;
  scale2kWorkerRunning = true;
  const jobId = scale2kQueue.shift();
  const job = scale2kJobs.get(jobId);
  const rt = scale2kJobRuntime.get(jobId) || { cancelled: false, child: null };
  (async () => {
    let tmpOut = null;
    try {
      if (!job || rt.cancelled) {
        if (job) { job.status = 'cancelled'; job.completedAt = new Date().toISOString(); }
        return;
      }
      job.status = 'running';
      job.startedAt = new Date().toISOString();
      job.percent = 2;
      const pathsObj = getProjectPaths(job.projectId);
      ensureProjectDirs(pathsObj);
      const info = probeReverseInputInfo(job.inputPath);
      tmpOut = path.join(pathsObj.sourcesDir, `.tmp_2k_${job.sourceId}_${crypto.randomBytes(4).toString('hex')}.mp4`);
      const args = [
        '-y', '-hide_banner', '-i', job.inputPath,
        '-vf', `scale=${job.targetWidth}:${job.targetHeight}:flags=lanczos+accurate_rnd,setsar=1,format=yuv420p`,
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p',
        ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '256k', '-ar', String(SAMPLE_RATE), '-ac', '2'] : ['-an']),
        '-movflags', '+faststart', tmpOut,
      ];
      const runChild = (bin, argv, extraEnv) => new Promise((resolve, reject) => {
        if (rt.cancelled) return reject(Object.assign(new Error('Cancelled'), { isCancel: true }));
        const child = spawn(bin, argv, { stdio: ['ignore', 'pipe', 'pipe'], env: extraEnv || process.env });
        rt.child = child;
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (c) => {
          stdout = (stdout + c.toString('utf8')).slice(-4000);
        });
        child.stderr.on('data', (c) => {
          const t = c.toString('utf8');
          stderr = (stderr + t).slice(-4000);
          const tm = parseFfmpegTimeToSeconds(t);
          if (tm !== null && info.durationSec > 0) {
            job.percent = Math.max(job.percent, Math.min(98, Math.round((tm / info.durationSec) * 96)));
          }
        });
        child.on('error', reject);
        child.on('close', (code) => { rt.child = null; resolve({ code, stdout, stderr }); });
      });
      if (job.mode === 'downscale' || job.engine === 'ffmpeg') {
        const res = await runChild(ffmpegPath, args);
        if (res.code !== 0 || !fs.existsSync(tmpOut)) throw new Error(res.stderr.slice(-400) || 'FFmpeg 2K downscale failed');
      } else {
        const snap = buildUpscalersSnapshot()[job.engine];
        if (!snap || !snap.available) throw new Error(`${job.engine} is not available`);
        // Full NCNN / mpv / libplacebo / MetalFX parity dispatch
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `gcut_2k_${job.engine}_`));
        try {
          if (job.engine === 'mpv_shaders') {
            const subEnv = vulkanSubprocEnv();
            const shaders = findMpvShaders();
            const shaderOpt = shaders.length ? `:custom_shader_path='${shaders[0].replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}'` : '';
            const lpFfmpeg = findLibplaceboFfmpeg();
            let lpDone = false;
            let lpErr = '';
            if (lpFfmpeg) {
              const attempts = shaders.length ? [true, false] : [false];
              for (const useShader of attempts) {
                const lp = `libplacebo=w=${job.targetWidth}:h=${job.targetHeight}:upscaler=ewa_lanczos${useShader ? shaderOpt : ''}`;
                const lpArgs = ['-y', '-hide_banner', '-i', job.inputPath, '-vf', `${lp},setsar=1,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p', ...(info.hasAudio ? ['-c:a', 'aac', '-b:a', '256k', '-ar', String(SAMPLE_RATE), '-ac', '2'] : ['-an']), '-movflags', '+faststart', tmpOut];
                const res = await runChild(lpFfmpeg, lpArgs, subEnv);
                if (res.code === 0 && fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 0) {
                  lpDone = true;
                  break;
                }
                lpErr = (res.stderr || res.stdout || '').trim().slice(-350);
                try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch {}
              }
              if (!lpDone && !mpvPath) throw new Error(lpErr || 'FFmpeg libplacebo upscale failed');
            }
            if (!lpDone) {
              if (!mpvPath) throw new Error('Neither FFmpeg libplacebo nor mpv is available.');
              const tmpVid = path.join(workDir, 'out.mp4');
              const baseMpv = ['--no-config', '--no-audio', '--no-terminal', '--hwdec=no', '--ovc=libx264', '--ovcopts=crf=12,g=12', '--of=mp4', `--o=${tmpVid}`];
              const vfLp = `--vf=lavfi=[libplacebo=w=${job.targetWidth}:h=${job.targetHeight}:upscaler=ewa_lanczos${shaderOpt},setsar=1,format=yuv420p]`;
              let mr = await runChild(mpvPath, [...baseMpv, vfLp, job.inputPath], subEnv);
              if (mr.code !== 0 || !fs.existsSync(tmpVid) || fs.statSync(tmpVid).size === 0) {
                try { if (fs.existsSync(tmpVid)) fs.unlinkSync(tmpVid); } catch {}
                const vfFb = `--vf=lavfi=[scale=${job.targetWidth}:${job.targetHeight}:flags=lanczos+accurate_rnd,unsharp=3:3:0.35:3:3:0.0,setsar=1,format=yuv420p]`;
                mr = await runChild(mpvPath, [...baseMpv, vfFb, job.inputPath], subEnv);
              }
              if (mr.code !== 0 || !fs.existsSync(tmpVid) || fs.statSync(tmpVid).size === 0) {
                const diag = [mr.stderr?.trim(), mr.stdout?.trim()].filter(Boolean).join('\n').slice(-350);
                throw new Error(`mpv shader upscale failed: ${diag || lpErr || 'unknown error'}`);
              }
              const muxArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-i', tmpVid, ...(info.hasAudio ? ['-i', job.inputPath, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k'] : ['-map', '0:v:0', '-c:v', 'copy', '-an']), '-movflags', '+faststart', tmpOut];
              const muxRes = await runChild(ffmpegPath, muxArgs);
              if (muxRes.code !== 0 || !fs.existsSync(tmpOut) || fs.statSync(tmpOut).size === 0) {
                throw new Error(`Failed muxing mpv 2K output: ${(muxRes.stderr || muxRes.stdout || '').slice(-300)}`);
              }
              job.percent = 99;
            }
          } else if (job.engine === 'realesrgan' || job.engine === 'realcugan' || job.engine === 'waifu2x') {
            const inDir = path.join(workDir, 'in');
            const outDir = path.join(workDir, 'out');
            fs.mkdirSync(inDir, { recursive: true });
            fs.mkdirSync(outDir, { recursive: true });
            await runChild(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', job.inputPath, ...getFfmpegFpsModePassthroughArgs(), path.join(inDir, '%08d.png')]);
            const isPy = snap.path.toLowerCase().endsWith('.py');
            const binCmd = isPy ? (process.platform === 'win32' ? 'py' : 'python3') : snap.path;
            const binPre = isPy ? (process.platform === 'win32' ? ['-3', snap.path] : [snap.path]) : [];
            const ncnnArgs = job.engine === 'realesrgan'
              ? [...binPre, '-i', inDir, '-o', outDir, '-m', snap.modelDir, '-n', snap.modelName || 'realesr-animevideov3', '-s', String(realesrganModelScale || (snap.modelName?.includes('x4') ? 4 : 2)), '-f', 'png']
              : job.engine === 'realcugan'
                ? [...binPre, '-i', inDir, '-o', outDir, '-s', '2', '-n', snap.modelName === 'models-nose' ? '0' : '-1', '-m', snap.modelDir, '-f', 'png']
                : [...binPre, '-i', inDir, '-o', outDir, '-s', '2', '-n', '1', '-m', snap.modelDir, '-f', 'png'];
            const nr = await runChild(binCmd, ncnnArgs);
            if (nr.code !== 0) throw new Error(nr.stderr.slice(-350) || `${job.engine} failed`);
            const encArgs = ['-y', '-hide_banner', '-loglevel', 'error', '-framerate', String(info.fps || 24), '-i', path.join(outDir, '%08d.png'), ...(info.hasAudio ? ['-i', job.inputPath, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '256k'] : ['-an']), '-vf', `scale=${job.targetWidth}:${job.targetHeight}:flags=lanczos+accurate_rnd,setsar=1,format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmpOut];
            const er = await runChild(ffmpegPath, encArgs);
            if (er.code !== 0) throw new Error(er.stderr.slice(-350) || 'Encoding upscaled frames failed');
          } else {
            throw new Error(`Engine ${job.engine} requires macOS native helper or mpv.`);
          }
        } finally {
          fs.rmSync(workDir, { recursive: true, force: true });
        }
      }
      if (rt.cancelled) throw Object.assign(new Error('Cancelled'), { isCancel: true });
      const hexTok = crypto.randomBytes(3).toString('hex');
      const origStem = sanitizeFilenameComponent(path.basename(job.inputPath, path.extname(job.inputPath))).trim() || job.sourceId;
      const finalName = `${origStem.slice(0, 60)}_2k_${hexTok}.mp4`;
      const finalPath = path.join(pathsObj.sourcesDir, finalName);
      fs.renameSync(tmpOut, finalPath);
      tmpOut = null;
      const probed = probeReverseInputInfo(finalPath);
      const thumbPath = path.join(pathsObj.cacheDir, `${job.sourceId}.jpg`);
      try { await generateThumbnail(finalPath, thumbPath); } catch {}
      const proj = readProjectJson(pathsObj);
      const srcObj = (proj.sources || []).find((s) => s && s.id === job.sourceId);
      if (srcObj) {
        normalizeSourceVersions(srcObj, pathsObj, job.projectId);
        const bvs = Array.isArray(srcObj.baseVersions) ? srcObj.baseVersions : [];
        if (!bvs.some((b) => b && b.id === 'original')) {
          let origSz = 0;
          try { if (fs.existsSync(job.inputPath)) origSz = fs.statSync(job.inputPath).size; } catch { origSz = Number(srcObj.size || 0) || 0; }
          bvs.unshift({
            id: 'original',
            kind: 'original',
            label: 'Original',
            engine: null,
            path: job.inputPath,
            width: Number(job.origWidth || 0),
            height: Number(job.origHeight || 0),
            size: origSz,
            storageType: srcObj.storageType === 'copied' ? 'copied' : 'linked',
            origin: srcObj.origin === 'copied' ? 'copied' : 'linked',
            sourceFps: Number(srcObj.sourceFps || 24) || 24,
            createdAt: srcObj.addedAt || new Date().toISOString(),
          });
        }
        const newVerId = `2k_${hexTok}`;
        const newSize = fs.statSync(finalPath).size;
        const newW = Number(probed.width || job.targetWidth);
        const newH = Number(probed.height || job.targetHeight);
        const nowTs = new Date().toISOString();
        bvs.push({
          id: newVerId,
          kind: job.mode,
          label: formatScale2kVersionLabel(job.mode, job.engine),
          engine: job.engine,
          path: finalPath,
          width: newW,
          height: newH,
          size: newSize,
          storageType: 'copied',
          origin: 'copied',
          sourceFps: Number(srcObj.sourceFps || 24) || 24,
          createdAt: nowTs,
        });
        srcObj.baseVersions = bvs;
        srcObj.activeVersionId = newVerId;
        srcObj.path = finalPath;
        srcObj.storageType = 'copied';
        srcObj.origin = 'copied';
        srcObj.width = newW;
        srcObj.height = newH;
        srcObj.size = newSize;
        if (fs.existsSync(thumbPath)) srcObj.thumbnailUrl = `/api/projects/${encodeURIComponent(job.projectId)}/cache/${encodeURIComponent(`${job.sourceId}.jpg`)}?v=${Math.floor(Date.now() / 1000)}`;
        srcObj.interpolated48 = null;
        srcObj.interpolated48Engines = {};
        srcObj.reversedCache = {};
        srcObj.scaled2k = { mode: job.mode, engine: job.engine, origWidth: job.origWidth, origHeight: job.origHeight, origPath: job.inputPath, createdAt: nowTs };
        normalizeSourceVersions(srcObj, pathsObj, job.projectId);
        normalizeSourceInterpolated48(srcObj, pathsObj, job.projectId);
        normalizeSourceReversedCache(srcObj, pathsObj, job.projectId);
        proj.updatedAt = nowTs;
        writeProjectJsonAtomic(pathsObj, proj);
        verifyProjectSources(proj, pathsObj);
        job.source = srcObj;
        job.project = proj;
      }
      job.status = 'completed';
      job.percent = 100;
      job.completedAt = new Date().toISOString();
    } catch (err) {
      if (tmpOut && fs.existsSync(tmpOut)) try { fs.unlinkSync(tmpOut); } catch {}
      job.status = (rt.cancelled || err?.isCancel) ? 'cancelled' : 'failed';
      job.error = (rt.cancelled || err?.isCancel) ? null : err.message;
      job.completedAt = new Date().toISOString();
    } finally {
      scale2kWorkerRunning = false;
      runScale2kJobWorker();
    }
  })();
}

app.post('/api/projects/:id/sources/:sourceId/select-version', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    const source = (project.sources || []).find((s) => s && s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (source.mediaType !== 'video') return res.status(400).json({ error: 'Only video sources have selectable versions' });

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    normalizeSourceVersions(source, pathsObj, req.params.id);
    const bvs = Array.isArray(source.baseVersions) ? source.baseVersions : [];
    const reqBaseId = sanitizeVariantId(body.baseVersionId || source.activeVersionId || 'original');
    const bv = bvs.find((b) => b && b.id === reqBaseId);
    if (!bv) return res.status(404).json({ error: 'Requested video version not found' });
    const bvPath = String(bv.path || '');
    if (!bvPath || !fs.existsSync(bvPath) || fs.statSync(bvPath).size <= 0) {
      return res.status(404).json({ error: 'Selected video version file is missing on disk' });
    }
    const fpsMode = String(body.fpsMode || 'base').trim().toLowerCase() === '48' ? '48' : 'base';
    let reqEng = null;
    if (fpsMode === '48') {
      const rawEng = String(body.engine || '').trim().toLowerCase();
      if (!ALLOWED_INTERP_ENGINES.has(rawEng)) {
        return res.status(400).json({ error: 'engine must be rife or ffmpeg for 48p version' });
      }
      reqEng = rawEng;
      const c48Path = getSource48CachePath(pathsObj, source.id, reqEng, bv.id);
      if (!(fs.existsSync(c48Path) && fs.statSync(c48Path).size > 0)) {
        return res.status(404).json({ error: 'Selected 48 fps version cache is missing on disk' });
      }
    }

    source.activeVersionId = bv.id;
    source.path = bvPath;
    source.storageType = bv.storageType || 'linked';
    source.origin = bv.origin || 'linked';
    source.width = Math.round(Number(bv.width || source.width || 0) || 0);
    source.height = Math.round(Number(bv.height || source.height || 0) || 0);
    try { source.size = fs.statSync(bvPath).size; } catch { source.size = Number(bv.size || 0) || 0; }

    if (bv.kind === 'original') {
      source.scaled2k = null;
    } else {
      const origBv = bvs.find((b) => b && b.id === 'original');
      source.scaled2k = {
        mode: bv.kind || 'upscale',
        engine: bv.engine || 'ffmpeg',
        origWidth: Math.round(Number(origBv?.width || source.width) || 0),
        origHeight: Math.round(Number(origBv?.height || source.height) || 0),
        origPath: origBv?.path || bvPath,
        createdAt: bv.createdAt || new Date().toISOString(),
      };
    }

    const thumbPath = path.join(pathsObj.cacheDir, `${source.id}.jpg`);
    try { await generateThumbnail(bvPath, thumbPath); } catch {}
    if (fs.existsSync(thumbPath)) {
      source.thumbnailUrl = `/api/projects/${encodeURIComponent(req.params.id)}/cache/${encodeURIComponent(`${source.id}.jpg`)}?v=${Math.floor(Date.now() / 1000)}`;
    }

    source.interpolated48 = null;
    source.interpolated48Engines = {};
    source.reversedCache = {};
    normalizeSourceVersions(source, pathsObj, req.params.id);
    normalizeSourceInterpolated48(source, pathsObj, req.params.id);
    normalizeSourceReversedCache(source, pathsObj, req.params.id);
    if (fpsMode === '48' && reqEng && source.interpolated48Engines && source.interpolated48Engines[reqEng]) {
      source.interpolated48 = source.interpolated48Engines[reqEng];
    }

    const rawClipIds = Array.isArray(body.clipIds) && body.clipIds.length > 0 ? new Set(body.clipIds.map(String)) : null;
    const t1 = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
    const projFps = normalizeTargetFps(project.targetFps);
    const projEng = normalizeInterpolationEngine(project.interpolationEngine);
    for (const clip of t1) {
      if (!clip || clip.sourceId !== source.id) continue;
      if (rawClipIds && !rawClipIds.has(clip.id)) continue;
      if (fpsMode === '48' && reqEng) {
        if (projFps === 48 && projEng === reqEng) delete clip.forced48Engine;
        else clip.forced48Engine = reqEng;
      } else {
        if (projFps === 48 && !isSourceNatively48fps(source)) clip.forced48Engine = 'keep24';
        else delete clip.forced48Engine;
      }
    }

    project.updatedAt = new Date().toISOString();
    verifyProjectSources(project, pathsObj);
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ ok: true, project, source });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sources/:sourceId/scale-2k', (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    const source = (project.sources || []).find((s) => s && s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (source.mediaType !== 'video') return res.status(400).json({ error: 'Only video sources can be scaled to 2K' });
    const mode = String(req.body?.mode || '').trim().toLowerCase();
    if (mode !== 'upscale' && mode !== 'downscale') return res.status(400).json({ error: 'mode must be "upscale" or "downscale"' });
    const w = Math.round(Number(source.width) || 0);
    const h = Math.round(Number(source.height) || 0);
    if (mode === 'upscale' && !(w < SCALE2K_W && h < SCALE2K_H)) return res.status(400).json({ error: `Video (${w}×${h}) is already 2K or larger.` });
    if (mode === 'downscale' && !(w > SCALE2K_W || h > SCALE2K_H)) return res.status(400).json({ error: `Video (${w}×${h}) is not larger than 2K.` });
    refreshToolBinaries(false);
    const effEngine = mode === 'downscale' ? 'ffmpeg' : String(req.body?.engine || 'realesrgan').trim().toLowerCase();
    if (mode === 'upscale') {
      const snap = buildUpscalersSnapshot()[effEngine];
      if (!snap || !snap.available) return res.status(400).json({ error: `${effEngine} is not ready: ${snap?.detail || 'Not installed'}` });
    }
    for (const ex of scale2kJobs.values()) {
      if (ex.projectId === req.params.id && ex.sourceId === source.id && (ex.status === 'queued' || ex.status === 'running')) {
        return res.status(409).json({ error: 'A 2K scaling job is already running for this source.' });
      }
    }
    const { tw, th } = compute2kTargetDims(w, h);
    const jobId = `s2k_${crypto.randomBytes(6).toString('hex')}`;
    const job = {
      id: jobId, projectId: req.params.id, sourceId: source.id, sourceName: String(source.name || ''), mode, engine: effEngine, inputPath: source.path,
      origWidth: w, origHeight: h, targetWidth: tw, targetHeight: th, status: 'queued', percent: 0,
      source: null, project: null, error: null, createdAt: new Date().toISOString(), startedAt: null, completedAt: null,
    };
    scale2kJobs.set(jobId, job);
    scale2kJobRuntime.set(jobId, { cancelled: false, child: null });
    scale2kQueue.push(jobId);
    runScale2kJobWorker();
    const { inputPath, ...pub } = job;
    res.status(202).json({ job: pub });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/projects/:id/scale-2k', (req, res) => {
  const jobs = [];
  for (const j of scale2kJobs.values()) {
    if (j.projectId === req.params.id) {
      const { inputPath, ...pub } = j;
      jobs.push(pub);
    }
  }
  res.json({ jobs });
});

app.get('/api/projects/:id/scale-2k/:jobId', (req, res) => {
  const j = scale2kJobs.get(req.params.jobId);
  if (!j || j.projectId !== req.params.id) return res.status(404).json({ error: '2K scaling job not found' });
  const { inputPath, ...pub } = j;
  res.json({ job: pub });
});

app.post('/api/projects/:id/scale-2k/cancel-queued', (req, res) => {
  const cancelledIds = [];
  let runningJobId = null;
  const nowTs = new Date().toISOString();
  for (const [jobId, j] of scale2kJobs.entries()) {
    if (!j || j.projectId !== req.params.id) continue;
    if (j.status === 'running') {
      runningJobId = jobId;
    } else if (j.status === 'queued') {
      const rt = scale2kJobRuntime.get(jobId);
      if (rt) rt.cancelled = true;
      j.status = 'cancelled';
      j.completedAt = nowTs;
      cancelledIds.push(jobId);
    }
  }
  res.json({ ok: true, cancelledCount: cancelledIds.length, cancelledIds, runningJobId });
});

app.post('/api/projects/:id/scale-2k/cancel-all', (req, res) => {
  const cancelledIds = [];
  const nowTs = new Date().toISOString();
  for (const [jobId, j] of scale2kJobs.entries()) {
    if (!j || j.projectId !== req.params.id) continue;
    if (j.status === 'queued' || j.status === 'running') {
      const rt = scale2kJobRuntime.get(jobId);
      if (rt) {
        rt.cancelled = true;
        if (rt.child) terminateExportChildGracefully(rt.child);
      }
      j.status = 'cancelled';
      j.completedAt = nowTs;
      cancelledIds.push(jobId);
    }
  }
  res.json({ ok: true, cancelledCount: cancelledIds.length, cancelledIds });
});

app.post('/api/projects/:id/scale-2k/:jobId/cancel', (req, res) => {
  const j = scale2kJobs.get(req.params.jobId);
  if (!j || j.projectId !== req.params.id) return res.status(404).json({ error: '2K scaling job not found' });
  const rt = scale2kJobRuntime.get(req.params.jobId);
  if (rt) {
    rt.cancelled = true;
    if (rt.child) terminateExportChildGracefully(rt.child);
  }
  if (j.status === 'queued' || j.status === 'running') {
    j.status = 'cancelled';
    j.completedAt = new Date().toISOString();
  }
  const { inputPath, ...pub } = j;
  res.json({ ok: true, job: pub });
});

app.post('/api/projects/:id/sources/:sourceId/reverse', (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    const source = (project.sources || []).find((s) => s && s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (source.mediaType !== 'video') return res.status(400).json({ error: 'Only video sources can be reversed' });
    if (!source.path || !fs.existsSync(source.path)) return res.status(404).json({ error: 'Source video file is missing on disk' });
    normalizeSourceReversedCache(source, pathsObj, req.params.id);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const reqVariant = String(body.variant || 'orig').trim().toLowerCase() === '48' ? '48' : 'orig';
    const reqEng = reqVariant === '48' ? normalizeInterpolationEngine(body.engine || project.interpolationEngine) : null;
    const { job, queued } = enqueueSourceReverse(pathsObj, source, reqVariant, reqEng);
    res.status(queued ? 202 : 200).json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/sources/:sourceId/interpolate', async (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hasEng = Object.prototype.hasOwnProperty.call(body, 'engine');
    if (hasEng && !ALLOWED_INTERP_ENGINES.has(String(body.engine || '').trim().toLowerCase())) {
      return res.status(400).json({ error: 'interpolationEngine must be ffmpeg or rife' });
    }
    const eng = normalizeInterpolationEngine(hasEng ? body.engine : project.interpolationEngine);

    const source = (project.sources || []).find((s) => s && s.id === req.params.sourceId);
    if (!source) return res.status(404).json({ error: 'Source not found in project' });
    if (source.mediaType !== 'video') {
      return res.status(400).json({ error: 'Only video sources can be interpolated to 48 fps' });
    }
    if (!source.path || !fs.existsSync(source.path)) {
      return res.status(404).json({ error: 'Source video file is missing on disk' });
    }

    const cachePath = getSource48CachePath(pathsObj, source.id, eng, source);
    const hasCache = fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0;
    if (eng === 'rife' && !isSourceNatively48fps(source) && !hasCache) {
      if (!rifePath || !rifeModelDir) refreshToolBinaries(false);
      if (!rifePath || !rifeModelDir) {
        return res.status(400).json({ error: formatRifeMissingError(false) });
      }
    }

    const { job, queued } = await enqueueSourceInterpolation(pathsObj, source, eng);
    res.status(queued ? 202 : 200).json({ job });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/interpolate-in-use', async (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const hasEng = Object.prototype.hasOwnProperty.call(body, 'engine');
    if (hasEng && !ALLOWED_INTERP_ENGINES.has(String(body.engine || '').trim().toLowerCase())) {
      return res.status(400).json({ error: 'interpolationEngine must be ffmpeg or rife' });
    }
    const eng = normalizeInterpolationEngine(hasEng ? body.engine : project.interpolationEngine);
    const setTarget = Object.prototype.hasOwnProperty.call(body, 'setProjectTargetFps')
      ? Boolean(body.setProjectTargetFps)
      : true;
    if (!setTarget && normalizeTargetFps(project.targetFps) !== 48) {
      return res.status(400).json({
        error: 'Switch project to 48 fps first before converting in-use videos to 48 fps.',
      });
    }

    const sourceMap = new Map((project.sources || []).filter((s) => s && s.id).map((s) => [s.id, s]));
    const t1 = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
    const seenPairs = new Set();
    const inUsePairs = [];
    for (const clip of t1) {
      if (!clip || !clip.sourceId) continue;
      const src = sourceMap.get(clip.sourceId);
      if (src && src.mediaType === 'video') {
        const clipForced = normalizeForced48Engine(clip.forced48Engine);
        if (clipForced === 'keep24') continue;
        const clipEng = clipForced || eng;
        const pairKey = `${clip.sourceId}::${clipEng}`;
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          inUsePairs.push({ src, engine: clipEng });
        }
      }
    }

    const needsRife = inUsePairs.some(({ src: s, engine: pairEng }) => {
      if (pairEng !== 'rife' || isSourceNatively48fps(s) || !s.path || !fs.existsSync(s.path)) return false;
      const cp = getSource48CachePath(pathsObj, s.id, 'rife', s);
      return !(fs.existsSync(cp) && fs.statSync(cp).size > 0);
    });
    if (needsRife && (!rifePath || !rifeModelDir)) refreshToolBinaries(false);
    if (needsRife && (!rifePath || !rifeModelDir)) {
      return res.status(400).json({ error: formatRifeMissingError(false) });
    }

    if (setTarget) project.targetFps = 48;
    project.interpolationEngine = eng;
    project.updatedAt = new Date().toISOString();
    verifyProjectSources(project, pathsObj);
    writeProjectJsonAtomic(pathsObj, project);
    const projSnapshot = JSON.parse(JSON.stringify(project));

    const jobs = [];
    const errors = [];
    let queuedCount = 0;
    let reusedCount = 0;
    let skippedNativeCount = 0;

    for (const { src, engine: pairEng } of inUsePairs) {
      if (!src.path || !fs.existsSync(src.path)) {
        errors.push(`Missing source file on disk: ${src.name || src.id}`);
        continue;
      }
      const { job, queued } = await enqueueSourceInterpolation(pathsObj, src, pairEng);
      jobs.push(job);
      if (queued) queuedCount += 1;
      else if (job.skippedNative) skippedNativeCount += 1;
      else reusedCount += 1;
    }

    res.status(queuedCount > 0 ? 202 : 200).json({
      jobs,
      queuedCount,
      reusedCount,
      skippedNativeCount,
      errors,
      project: projSnapshot,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function resolveEffectiveMorphEngine(requested) {
  const req = normalizeMorphEngine(requested);
  if (req === 'auto') return rifePath && rifeModelDir ? 'rife' : 'ffmpeg';
  if (req === 'rife') {
    if (!rifePath || !rifeModelDir) refreshToolBinaries(false);
    if (!rifePath || !rifeModelDir) {
      const err = new Error(formatRifeMissingError(true));
      err.statusCode = 400;
      throw err;
    }
    return 'rife';
  }
  return 'ffmpeg';
}

function buildClipGradeVfParts(clip, includeMirror = true) {
  const parts = [];
  if (includeMirror && clip?.mirrored) parts.push('hflip');
  const g = normalizeClipColorFields(clip);
  if (g.exposure !== 0) {
    const expFactor = (1 + g.exposure / 100).toFixed(3);
    parts.push('format=yuv420p', `lutyuv=y='clip(16+(val-16)*${expFactor},16,235)'`);
  }
  if (g.brightness !== 0 || g.contrast !== 0 || g.gamma !== 0 || g.saturation !== 0) {
    const eqArgs = [];
    if (g.contrast !== 0 || g.saturation !== 0) {
      eqArgs.push(`contrast=${(1 + g.contrast / 100).toFixed(3)}`);
      eqArgs.push(`saturation=${(1 + g.saturation / 100).toFixed(3)}`);
    }
    if (g.brightness !== 0) eqArgs.push(`brightness=${((g.brightness / 100) * 0.35).toFixed(3)}`);
    if (g.gamma !== 0) eqArgs.push(`gamma=${Math.pow(2, g.gamma / 100).toFixed(3)}`);
    parts.push(`eq=${eqArgs.join(':')}`);
  }
  if (g.highlights !== 0 || g.shadows !== 0 || g.whites !== 0 || g.blacks !== 0 || g.fade > 0) {
    const ts = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
    const pts = [];
    let prevY = 0;
    for (const t of ts) {
      let y = evalToneCurve(t, g.highlights, g.shadows, g.whites, g.blacks, g.fade);
      if (y < prevY) y = prevY;
      prevY = y;
      pts.push(`${t}/${y.toFixed(4)}`);
    }
    parts.push(`curves=all='${pts.join(' ')}':interp=pchip`);
  }
  if (g.vibrance !== 0) {
    parts.push(`vibrance=intensity=${(g.vibrance / 100).toFixed(3)}`);
  }
  if (g.hue !== 0) parts.push(`hue=h=${g.hue}`);
  if (g.temperature !== 0 || g.tint !== 0 || g.red !== 0 || g.green !== 0 || g.blue !== 0) {
    const temp = g.temperature / 100;
    const tn = g.tint / 100;
    const wbR = Math.max(0.2, Math.min(2.0, 1 + temp * 0.25 + tn * 0.12));
    const wbG = Math.max(0.2, Math.min(2.0, 1 - tn * 0.22));
    const wbB = Math.max(0.2, Math.min(2.0, 1 - temp * 0.25 + tn * 0.12));
    const rG = Math.max(0, (1 + g.red / 100) * wbR).toFixed(3);
    const gG = Math.max(0, (1 + g.green / 100) * wbG).toFixed(3);
    const bG = Math.max(0, (1 + g.blue / 100) * wbB).toFixed(3);
    parts.push(`colorchannelmixer=rr=${rG}:gg=${gG}:bb=${bG}`, 'format=yuv420p');
  }
  if (
    g.splitShadR !== 0 || g.splitShadG !== 0 || g.splitShadB !== 0 ||
    g.splitMidR !== 0 || g.splitMidG !== 0 || g.splitMidB !== 0 ||
    g.splitHighR !== 0 || g.splitHighG !== 0 || g.splitHighB !== 0
  ) {
    const sc = 0.55 / 100;
    parts.push(
      `colorbalance=rs=${(g.splitShadR * sc).toFixed(3)}:gs=${(g.splitShadG * sc).toFixed(3)}:bs=${(g.splitShadB * sc).toFixed(3)}:rm=${(g.splitMidR * sc).toFixed(3)}:gm=${(g.splitMidG * sc).toFixed(3)}:bm=${(g.splitMidB * sc).toFixed(3)}:rh=${(g.splitHighR * sc).toFixed(3)}:gh=${(g.splitHighG * sc).toFixed(3)}:bh=${(g.splitHighB * sc).toFixed(3)}:pl=1`,
      'format=yuv420p'
    );
  }
  if (g.lutFile && g.lutIntensity > 0) {
    const resolvedLut = resolveCustomLutPath(g.lutFile);
    if (resolvedLut) {
      const { path: effLut, is1d } = getBlendedLutPath(resolvedLut, g.lutIntensity);
      if (effLut) {
        const escLut = escapeFfmpegFilterPath(effLut);
        if (is1d) parts.push('format=rgb24', `lut1d=file='${escLut}'`, 'format=yuv420p');
        else parts.push('format=rgb24', `lut3d=file='${escLut}':interp=tetrahedral`, 'format=yuv420p');
      }
    }
  }
  if (g.sharpen > 0) {
    parts.push(`cas=strength=${(g.sharpen / 100).toFixed(3)}`);
  }
  if (g.vignette > 0) {
    const angle = 0.25 + (g.vignette / 100) * 1.15;
    parts.push(`vignette=angle=${angle.toFixed(4)}:mode=forward`);
  } else if (g.vignette < 0) {
    const angle = 0.25 + (Math.abs(g.vignette) / 100) * 0.95;
    parts.push(`vignette=angle=${angle.toFixed(4)}:mode=backward`);
  }
  return parts;
}

function resolveClipVideoInput(pathsObj, clip, source, targetFps, interpEngine) {
  const clipForced = normalizeForced48Engine(clip?.forced48Engine);
  const clipEngine = clipForced || normalizeInterpolationEngine(interpEngine);
  if (targetFps === 48 && clipForced === 'keep24') {
    return { videoPath: source?.path || '', is48: false, engine: 'keep24' };
  }
  if (targetFps === 48 && isSourceNatively48fps(source)) {
    return { videoPath: source?.path || '', is48: true, engine: null };
  }
  if (targetFps === 48 && !isSourceNatively48fps(source)) {
    const cache48 = getSource48CachePath(pathsObj, source.id, clipEngine, source);
    if (fs.existsSync(cache48) && fs.statSync(cache48).size > 0) {
      return { videoPath: cache48, is48: true, engine: clipEngine };
    }
    return { videoPath: source?.path || '', is48: false, engine: null };
  }
  return { videoPath: source?.path || '', is48: false, engine: null };
}

function computeAiMorphCanvasSize(srcA, srcB) {
  const wA = Math.max(0, Math.round(Number(srcA?.width) || 0));
  const hA = Math.max(0, Math.round(Number(srcA?.height) || 0));
  const wB = Math.max(0, Math.round(Number(srcB?.width) || 0));
  if (wA <= 0 || hA <= 0) return { bw: 1920, bh: 1080 };
  let bw = Math.min(3840, Math.max(wA, wB));
  bw = Math.max(2, Math.floor(bw / 2) * 2);
  let bh = Math.round(bw * (hA / wA));
  if (bh > 2160) {
    bh = 2160;
    bw = Math.round(bh * (wA / hA));
    bw = Math.max(2, Math.min(3840, Math.floor(bw / 2) * 2));
  }
  bh = Math.max(2, Math.floor(bh / 2) * 2);
  return { bw, bh };
}

function computeAiMorphHash({
  clipA,
  srcA,
  clipB,
  srcB,
  rampFrames,
  outFps,
  effectiveEngine,
  videoIs48A = false,
  videoEngA = null,
  videoIs48B = false,
  videoEngB = null,
  upscaleMode = 'none',
}) {
  const { bw, bh } = computeAiMorphCanvasSize(srcA, srcB);
  const safeUpscale = normalizeMorphUpscaleMode(upscaleMode);
  const useEsrgan = Boolean(safeUpscale !== 'none' && realesrganPath && realesrganModelDir && realesrganModelName);
  const clipSig = (clip, src, is48, vEng) => {
    const srcPath = src?.path || '';
    const spd = Number(clip?.speed);
    const speed = spd > 0 ? spd : 1;
    const inF = Math.max(0, Math.round(Number(clip?.inFrame) || 0));
    const rawOut = Number(clip?.outFrame) || 0;
    const outF = Math.max(inF + 1, Math.round(rawOut > 0 ? rawOut : inF + 1));
    return {
      sourcePath: srcPath ? path.resolve(String(srcPath)) : '',
      sourceStat: getFileStatSig(srcPath),
      videoInputIs48: Boolean(is48),
      videoInputEngine: vEng || null,
      inFrame: inF,
      outFrame: outF,
      speed: Number(speed.toFixed(6)),
      reversed: Boolean(clip?.reversed),
      mirrored: Boolean(clip?.mirrored),
      ...normalizeClipColorFields(clip),
      lutStat: getFileStatSig(resolveCustomLutPath(clip?.lutFile)),
    };
  };
  const payload = {
    schema: AI_MORPH_CACHE_SCHEMA,
    clipA: clipSig(clipA, srcA, videoIs48A, videoEngA),
    clipB: clipSig(clipB, srcB, videoIs48B, videoEngB),
    rampFrames: Math.max(2, Math.min(24, Math.round(Number(rampFrames) || 8))),
    outFps: outFps === 48 ? 48 : 24,
    effectiveEngine,
    rifeModelName: effectiveEngine === 'rife' && rifeModelDir ? path.basename(rifeModelDir) : null,
    upscaleMode: safeUpscale,
    upscalerHint: useEsrgan ? realesrganModelName : (safeUpscale !== 'none' ? 'ffmpeg_cas' : null),
    bw,
    bh,
  };
  return crypto.createHash('sha256').update(canonicalJsonStringify(payload), 'utf8').digest('hex').slice(0, 20);
}

function computeEasedMorphTimesteps(totalFrames) {
  const m = Math.max(1, Math.round(Number(totalFrames) || 1));
  const out = [];
  for (let k = 1; k <= m; k += 1) {
    const u = k / (m + 1);
    const t = 0.3 * u + 0.7 * (0.5 - 0.5 * Math.cos(Math.PI * u));
    out.push(Math.max(0.01, Math.min(0.99, t)));
  }
  return out;
}

async function extractClipBoundaryFrame(videoPath, is48, clip, whichEnd, outFps, bw, bh, outPng) {
  const inFps = is48 ? 48 : FPS;
  const fpsMult = outFps === 48 ? 2 : 1;
  const inF = Math.max(0, Math.round(Number(clip?.inFrame) || 0));
  const rawOut = Number(clip?.outFrame) || 0;
  const outF = Math.max(inF + 1, Math.round(rawOut > 0 ? rawOut : inF + 1));
  const spd = Number(clip?.speed);
  const speed = spd > 0 ? spd : 1;
  const rev = Boolean(clip?.reversed);
  const dur24 = getPostSpeedDurationFrames(inF, outF, speed);
  const durOut = Math.max(1, dur24 * fpsMult);
  const inSec = inF / FPS;
  const maxSec = Math.max(inSec, outF / FPS - 1 / inFps);
  let targetSec = inSec;
  if (whichEnd === 'first') {
    targetSec = rev ? maxSec : inSec;
  } else {
    const relSec = ((durOut - 1) / outFps) * speed;
    targetSec = rev
      ? Math.max(inSec, Math.min(maxSec, outF / FPS - relSec - 1 / inFps))
      : Math.max(inSec, Math.min(maxSec, inSec + relSec));
  }
  const vfParts = [
    ...buildClipGradeVfParts(clip),
    `scale=${bw}:${bh}:flags=lanczos:force_original_aspect_ratio=decrease`,
    `pad=${bw}:${bh}:(ow-iw)/2:(oh-ih)/2:black`,
    'setsar=1',
    'format=rgb24',
  ];
  const vfStr = vfParts.join(',');
  const isPng = String(videoPath || '').toLowerCase().endsWith('.png');
  const extractArgs = isPng
    ? ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoPath, '-frames:v', '1', '-vf', vfStr, outPng]
    : ['-y', '-hide_banner', '-loglevel', 'error', '-ss', Math.max(0, targetSec).toFixed(6), '-i', videoPath, '-frames:v', '1', '-vf', vfStr, outPng];
  const res = await spawnAsync(ffmpegPath, extractArgs);
  if (res.code === 0 && fs.existsSync(outPng) && fs.statSync(outPng).size > 0) return;
  const nearEof = (whichEnd === 'last' && !rev) || (whichEnd === 'first' && rev);
  const retryArgs = nearEof
    ? ['-y', '-hide_banner', '-loglevel', 'error', '-sseof', '-0.15', '-i', videoPath, '-update', '1', '-frames:v', '1', '-vf', vfStr, outPng]
    : ['-y', '-hide_banner', '-loglevel', 'error', '-ss', '0', '-i', videoPath, '-frames:v', '1', '-vf', vfStr, outPng];
  const retryRes = await spawnAsync(ffmpegPath, retryArgs);
  if (retryRes.code !== 0 || !fs.existsSync(outPng) || fs.statSync(outPng).size === 0) {
    throw new Error((retryRes.stderr || res.stderr || '').trim() || `Failed extracting ${whichEnd} boundary frame`);
  }
}

async function generateAiMorphFramesRifeDoubling(frameA, frameB, outFramesDir, totalFrames) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_morph_rife_d_'));
  try {
    let curDir = path.join(workDir, 'pass_0');
    fs.mkdirSync(curDir, { recursive: true });
    fs.copyFileSync(frameA, path.join(curDir, '00000001.png'));
    fs.copyFileSync(frameB, path.join(curDir, '00000002.png'));
    let curCount = 2;
    const depth = Math.min(5, Math.max(2, Math.ceil(Math.log2(Math.max(2, totalFrames + 1))) + 1));

    for (let pIdx = 0; pIdx < depth; pIdx += 1) {
      const nextDir = path.join(workDir, `pass_${pIdx + 1}`);
      fs.mkdirSync(nextDir, { recursive: true });
      const res = await spawnAsync(rifePath, ['-i', curDir, '-o', nextDir, '-m', rifeModelDir, '-f', '%08d.png', '-j', '2:2:2']);
      if (res.code !== 0) {
        throw new Error((res.stderr || res.stdout || '').trim() || `rife-ncnn-vulkan doubling failed with code ${res.code}`);
      }
      let outFiles = fs.readdirSync(nextDir).filter((f) => f.toLowerCase().endsWith('.png')).sort();
      const expectedSpan = Math.max(2, 2 * curCount - 1);
      if (outFiles.length > expectedSpan) {
        for (const extra of outFiles.slice(expectedSpan)) fs.unlinkSync(path.join(nextDir, extra));
        outFiles = outFiles.slice(0, expectedSpan);
      }
      curDir = nextDir;
      curCount = outFiles.length;
      if (curCount < 3) throw new Error('RIFE doubling produced fewer than 3 frames');
    }

    const finalFiles = fs.readdirSync(curDir).filter((f) => f.toLowerCase().endsWith('.png')).sort();
    const kTotal = finalFiles.length;
    const tList = computeEasedMorphTimesteps(totalFrames);
    fs.mkdirSync(outFramesDir, { recursive: true });
    tList.forEach((tVal, i) => {
      const pick = Math.max(1, Math.min(kTotal - 2, Math.round(tVal * (kTotal - 1))));
      fs.copyFileSync(path.join(curDir, finalFiles[pick]), path.join(outFramesDir, `${String(i + 1).padStart(8, '0')}.png`));
    });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

async function generateAiMorphFramesRife(frameA, frameB, outFramesDir, totalFrames) {
  if (!rifePath || !rifeModelDir) throw new Error('RIFE AI engine is unavailable');
  fs.mkdirSync(outFramesDir, { recursive: true });
  const modelName = path.basename(rifeModelDir).toLowerCase();
  if (modelName.includes('v4')) {
    const tList = computeEasedMorphTimesteps(totalFrames);
    let useDoubling = false;
    for (let k = 0; k < tList.length; k += 1) {
      const outPng = path.join(outFramesDir, `${String(k + 1).padStart(8, '0')}.png`);
      const res = await spawnAsync(rifePath, ['-0', frameA, '-1', frameB, '-o', outPng, '-m', rifeModelDir, '-s', tList[k].toFixed(6)]);
      if (res.code !== 0 || !fs.existsSync(outPng) || fs.statSync(outPng).size === 0) {
        if (k === 0) {
          useDoubling = true;
          break;
        }
        throw new Error((res.stderr || res.stdout || '').trim() || `rife-ncnn-vulkan frame ${k + 1} failed`);
      }
    }
    if (!useDoubling) return;
    for (const f of fs.readdirSync(outFramesDir)) {
      if (f.toLowerCase().endsWith('.png')) fs.unlinkSync(path.join(outFramesDir, f));
    }
  }
  await generateAiMorphFramesRifeDoubling(frameA, frameB, outFramesDir, totalFrames);
}

async function generateAiMorphFramesFfmpeg(frameA, frameB, outFramesDir, totalFrames) {
  if (!ffmpegPath) throw new Error('FFmpeg not found. Install via: brew install ffmpeg');
  const m = Math.max(1, Math.round(Number(totalFrames) || 1));
  fs.mkdirSync(outFramesDir, { recursive: true });
  const fc =
    `[0:v]format=yuv420p,split=2[a0][a1];` +
    `[1:v]format=yuv420p,split=2[b0][b1];` +
    `[a0][a1][b0][b1]concat=n=4:v=1:a=0,settb=1/1000,setpts=N*1000,` +
    `minterpolate=fps=${m + 1}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=none,` +
    `trim=start_frame=${m + 2}:end_frame=${2 * m + 2},setpts=PTS-STARTPTS`;
  const res = await spawnAsync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', frameA,
    '-i', frameB,
    '-filter_complex', fc,
    path.join(outFramesDir, '%08d.png'),
  ]);
  if (res.code !== 0) {
    throw new Error((res.stderr || '').trim() || `FFmpeg minterpolate morph failed with code ${res.code}`);
  }
  let produced = fs.readdirSync(outFramesDir).filter((f) => f.toLowerCase().endsWith('.png')).sort();
  if (!produced.length) throw new Error('FFmpeg minterpolate morph yielded 0 frames');
  if (produced.length > m) {
    for (const extra of produced.slice(m)) fs.unlinkSync(path.join(outFramesDir, extra));
    produced = produced.slice(0, m);
  }
  while (produced.length < m) {
    const dst = `${String(produced.length + 1).padStart(8, '0')}.png`;
    fs.copyFileSync(path.join(outFramesDir, produced[produced.length - 1]), path.join(outFramesDir, dst));
    produced.push(dst);
  }
}

function computeAiMorphOutputSize(bw, bh, upscaleMode) {
  const safeUp = normalizeMorphUpscaleMode(upscaleMode);
  if (safeUp !== 'upscale_2x') return { outW: bw, outH: bh };
  let upW = Math.max(2, Math.floor(Math.min(3840, bw * 2) / 2) * 2);
  let upH = Math.max(2, Math.floor(Math.round(upW * (bh / bw)) / 2) * 2);
  if (upH > 2160) {
    upH = 2160;
    upW = Math.max(2, Math.min(3840, Math.floor(Math.round(upH * (bw / bh)) / 2) * 2));
  }
  return { outW: upW, outH: upH };
}

async function applyAiMorphUpscale(framesDir, totalFrames, bw, bh, upscaleMode) {
  const safeUp = normalizeMorphUpscaleMode(upscaleMode);
  if (safeUp === 'none') return { outDir: framesDir, outW: bw, outH: bh, upscalerUsed: null };

  const { outW, outH } = computeAiMorphOutputSize(bw, bh, safeUp);
  const workParent = path.dirname(framesDir);
  const enhancedDir = path.join(workParent, 'frames_enhanced');
  fs.rmSync(enhancedDir, { recursive: true, force: true });
  fs.mkdirSync(enhancedDir, { recursive: true });

  if (realesrganPath && realesrganModelDir && realesrganModelName) {
    const esrDir = path.join(workParent, 'frames_esr');
    fs.rmSync(esrDir, { recursive: true, force: true });
    fs.mkdirSync(esrDir, { recursive: true });
    try {
      const esrRes = await spawnAsync(realesrganPath, [
        '-i', framesDir, '-o', esrDir, '-m', realesrganModelDir,
        '-n', realesrganModelName, '-s', String(realesrganModelScale), '-f', 'png',
      ]);
      const esrPngs = fs.readdirSync(esrDir).filter((f) => f.toLowerCase().endsWith('.png')).sort();
      if (esrRes.code === 0 && esrPngs.length >= totalFrames) {
        const scRes = await spawnAsync(ffmpegPath, [
          '-y', '-hide_banner', '-loglevel', 'error',
          '-i', path.join(esrDir, '%08d.png'),
          '-frames:v', String(totalFrames),
          '-vf', `scale=${outW}:${outH}:flags=lanczos+accurate_rnd,format=rgb24`,
          path.join(enhancedDir, '%08d.png'),
        ]);
        const scPngs = fs.readdirSync(enhancedDir).filter((f) => f.toLowerCase().endsWith('.png'));
        if (scRes.code === 0 && scPngs.length >= totalFrames) {
          return { outDir: enhancedDir, outW, outH, upscalerUsed: 'realesrgan' };
        }
      }
    } catch {
      // Fallback to built-in FFmpeg CAS pipeline
    }
    for (const f of fs.readdirSync(enhancedDir)) {
      if (f.toLowerCase().endsWith('.png')) fs.unlinkSync(path.join(enhancedDir, f));
    }
  }

  let vf = '';
  if (safeUp === 'restore_1x') {
    const ssW = Math.max(2, Math.floor(Math.min(3840, bw * 2) / 2) * 2);
    const ssH = Math.max(2, Math.floor(Math.min(2160, bh * 2) / 2) * 2);
    vf =
      `scale=${ssW}:${ssH}:flags=lanczos+accurate_rnd,` +
      `cas=strength=0.65,unsharp=5:5:0.45:3:3:0.0,` +
      `scale=${outW}:${outH}:flags=lanczos+accurate_rnd,cas=strength=0.25,format=rgb24`;
  } else {
    vf = `scale=${outW}:${outH}:flags=lanczos+accurate_rnd,cas=strength=0.72,unsharp=5:5:0.55:3:3:0.0,format=rgb24`;
  }
  const res = await spawnAsync(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', path.join(framesDir, '%08d.png'),
    '-frames:v', String(totalFrames),
    '-vf', vf,
    path.join(enhancedDir, '%08d.png'),
  ]);
  if (res.code !== 0) {
    throw new Error((res.stderr || '').trim() || `FFmpeg upscale/sharpen failed with code ${res.code}`);
  }
  const produced = fs.readdirSync(enhancedDir).filter((f) => f.toLowerCase().endsWith('.png'));
  if (!produced.length) throw new Error('FFmpeg upscale/sharpen yielded 0 frames');
  return { outDir: enhancedDir, outW, outH, upscalerUsed: 'ffmpeg' };
}

async function ensureAiMorphBridge({
  pathsObj,
  clipA,
  srcA,
  clipB,
  srcB,
  rampFrames,
  outFps,
  morphEngine = 'auto',
  upscaleMode = 'none',
  interpEngine = 'ffmpeg',
  force = false,
  explicitVideoA = null,
  explicitVideoB = null,
}) {
  ensureProjectDirs(pathsObj);
  const reqEngine = normalizeMorphEngine(morphEngine);
  const effEngine = resolveEffectiveMorphEngine(reqEngine);
  const safeUpscale = normalizeMorphUpscaleMode(upscaleMode);
  const safeRamp = Math.max(2, Math.min(24, Math.round(Number(rampFrames) || 8)));
  const safeOutFps = outFps === 48 ? 48 : 24;
  const fpsMult = safeOutFps === 48 ? 2 : 1;
  const totalFrames = safeRamp * fpsMult;
  const { bw, bh } = computeAiMorphCanvasSize(srcA, srcB);

  const vA = explicitVideoA || resolveClipVideoInput(pathsObj, clipA, srcA, safeOutFps, interpEngine);
  const vB = explicitVideoB || resolveClipVideoInput(pathsObj, clipB, srcB, safeOutFps, interpEngine);
  if (!vA.videoPath || !fs.existsSync(vA.videoPath)) {
    const err = new Error(`Missing video file for Clip A: ${srcA?.name || 'Clip A'}`);
    err.statusCode = 400;
    throw err;
  }
  if (!vB.videoPath || !fs.existsSync(vB.videoPath)) {
    const err = new Error(`Missing video file for Clip B: ${srcB?.name || 'Clip B'}`);
    err.statusCode = 400;
    throw err;
  }

  const bridgeHash = computeAiMorphHash({
    clipA,
    srcA,
    clipB,
    srcB,
    rampFrames: safeRamp,
    outFps: safeOutFps,
    effectiveEngine: effEngine,
    videoIs48A: vA.is48,
    videoEngA: vA.engine,
    videoIs48B: vB.is48,
    videoEngB: vB.engine,
    upscaleMode: safeUpscale,
  });

  const videoFile = `bridge_${bridgeHash}.mp4`;
  const previewFile = `bridge_${bridgeHash}_preview.jpg`;
  const metaFile = `bridge_${bridgeHash}.json`;
  const videoPath = path.join(pathsObj.cacheDir, videoFile);
  const previewPath = path.join(pathsObj.cacheDir, previewFile);
  const metaPath = path.join(pathsObj.cacheDir, metaFile);
  const previewUrl = `/api/projects/${encodeURIComponent(pathsObj.id)}/cache/${encodeURIComponent(previewFile)}`;

  if (!force && aiMorphInflight.has(bridgeHash)) {
    return aiMorphInflight.get(bridgeHash);
  }

  const runPromise = (async () => {
    if (
      !force &&
      fs.existsSync(videoPath) && fs.statSync(videoPath).size > 0 &&
      fs.existsSync(previewPath) && fs.statSync(previewPath).size > 0 &&
      fs.existsSync(metaPath) && fs.statSync(metaPath).size > 0
    ) {
      try {
        const cached = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (cached && cached.hash === bridgeHash) {
          return { ...cached, cached: true, previewUrl };
        }
      } catch {
        // Rebuild corrupt cache metadata
      }
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcut_morph_'));
    const tok = crypto.randomBytes(3).toString('hex');
    const tmpMp4 = path.join(pathsObj.cacheDir, `.tmp_bridge_${bridgeHash}_${tok}.mp4`);
    const tmpJpg = path.join(pathsObj.cacheDir, `.tmp_bridge_${bridgeHash}_${tok}.jpg`);
    const tmpJson = path.join(pathsObj.cacheDir, `.tmp_bridge_${bridgeHash}_${tok}.json`);
    try {
      const frameA = path.join(workDir, 'frame_a.png');
      const frameB = path.join(workDir, 'frame_b.png');
      const framesDir = path.join(workDir, 'frames');
      fs.mkdirSync(framesDir, { recursive: true });

      await extractClipBoundaryFrame(vA.videoPath, vA.is48, clipA, 'last', safeOutFps, bw, bh, frameA);
      await extractClipBoundaryFrame(vB.videoPath, vB.is48, clipB, 'first', safeOutFps, bw, bh, frameB);

      let engineUsed = effEngine;
      if (effEngine === 'rife') {
        try {
          await generateAiMorphFramesRife(frameA, frameB, framesDir, totalFrames);
        } catch (err) {
          if (reqEngine !== 'auto') throw err;
          for (const f of fs.readdirSync(framesDir)) {
            if (f.toLowerCase().endsWith('.png')) fs.unlinkSync(path.join(framesDir, f));
          }
          engineUsed = 'ffmpeg';
          await generateAiMorphFramesFfmpeg(frameA, frameB, framesDir, totalFrames);
        }
      } else {
        await generateAiMorphFramesFfmpeg(frameA, frameB, framesDir, totalFrames);
      }

      const { outDir: finalFramesDir, outW, outH, upscalerUsed } = await applyAiMorphUpscale(
        framesDir, totalFrames, bw, bh, safeUpscale
      );

      const encRes = await spawnAsync(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-framerate', String(safeOutFps),
        '-i', path.join(finalFramesDir, '%08d.png'),
        '-frames:v', String(totalFrames),
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '12',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
        '-video_track_timescale', String(safeOutFps * 1000),
        '-an', tmpMp4,
      ]);
      if (encRes.code !== 0 || !fs.existsSync(tmpMp4) || fs.statSync(tmpMp4).size === 0) {
        throw new Error((encRes.stderr || '').trim() || 'Failed encoding AI Morph bridge MP4');
      }

      const maxCellW = totalFrames <= 24 ? 1280 : 960;
      const cellW = Math.max(2, Math.floor(Math.min(maxCellW, outW) / 2) * 2);
      const cellH = Math.max(2, Math.floor(Math.round(cellW * (outH / outW)) / 2) * 2);
      const cols = Math.min(totalFrames <= 16 ? 4 : 6, totalFrames);
      const rows = Math.ceil(totalFrames / cols);
      const sprRes = await spawnAsync(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-framerate', String(safeOutFps),
        '-i', path.join(finalFramesDir, '%08d.png'),
        '-frames:v', String(totalFrames),
        '-vf', `scale=${cellW}:${cellH}:flags=lanczos,tile=${cols}x${rows}`,
        '-q:v', '2',
        tmpJpg,
      ]);
      if (sprRes.code !== 0 || !fs.existsSync(tmpJpg) || fs.statSync(tmpJpg).size === 0) {
        throw new Error((sprRes.stderr || '').trim() || 'Failed generating AI Morph preview sprite');
      }

      const meta = {
        cached: false,
        hash: bridgeHash,
        engineUsed,
        upscaleMode: safeUpscale,
        upscalerUsed,
        fps: safeOutFps,
        frames: totalFrames,
        cols,
        rows,
        cellW,
        cellH,
        width: outW,
        height: outH,
        videoFile,
        previewFile,
        previewUrl,
      };
      fs.writeFileSync(tmpJson, JSON.stringify(meta, null, 2), 'utf8');
      fs.renameSync(tmpMp4, videoPath);
      fs.renameSync(tmpJpg, previewPath);
      fs.renameSync(tmpJson, metaPath);
      return meta;
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
      for (const tp of [tmpMp4, tmpJpg, tmpJson]) {
        try {
          if (fs.existsSync(tp)) fs.unlinkSync(tp);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  })();

  aiMorphInflight.set(bridgeHash, runPromise);
  try {
    return await runPromise;
  } finally {
    if (aiMorphInflight.get(bridgeHash) === runPromise) {
      aiMorphInflight.delete(bridgeHash);
    }
  }
}

app.get('/api/fonts', (req, res) => {
  try {
    res.json({ fonts: listCustomFonts() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/fonts/file/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  const safeName = path.basename(filename.trim());
  if (!safeName || safeName !== filename || safeName.startsWith('.')) {
    return res.status(400).send('Invalid font filename');
  }
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_CUSTOM_FONT_EXTS.has(ext)) return res.status(404).send('Font not found');
  const fontsReal = path.resolve(CUSTOM_FONTS_DIR);
  const full = path.resolve(fontsReal, safeName);
  if (!full.startsWith(fontsReal + path.sep) || !fs.existsSync(full)) return res.status(404).send('Font not found');
  res.setHeader('Content-Type', customFontMime(ext));
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(full);
});

app.post('/api/fonts/upload', (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawName = String(body.filename || '').trim();
    let rawB64 = String(body.dataBase64 || '').trim();
    if (!rawName || !rawB64) return res.status(400).json({ error: 'filename and dataBase64 are required' });
    if (rawB64.startsWith('data:') && rawB64.includes(',')) rawB64 = rawB64.split(',', 2)[1];
    const base = path.basename(rawName);
    const ext = path.extname(base).toLowerCase();
    if (!ALLOWED_CUSTOM_FONT_EXTS.has(ext)) {
      return res.status(400).json({ error: 'Unsupported font extension. Use .ttf, .otf, .woff2, or .woff' });
    }
    const stem = path.basename(base, ext).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'custom_font';
    const safeName = stem + ext;
    const buf = Buffer.from(rawB64, 'base64');
    if (!validateCustomFontBytes(ext, buf)) {
      return res.status(400).json({ error: 'Invalid font file data or exceeds 12 MB limit' });
    }
    fs.mkdirSync(CUSTOM_FONTS_DIR, { recursive: true });
    const dest = path.join(CUSTOM_FONTS_DIR, safeName);
    const tmp = dest + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    const label = stem.replace(/[_-]+/g, ' ').trim() || stem;
    res.json({
      font: {
        id: 'custom_' + stem.toLowerCase(),
        label,
        family: 'gCut Custom ' + label,
        filename: safeName,
        format: ext.slice(1),
        url: '/api/fonts/file/' + encodeURIComponent(safeName),
        sizeBytes: buf.length,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/fonts/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  const safeName = path.basename(filename.trim());
  if (!safeName || safeName !== filename || safeName.startsWith('.')) {
    return res.status(400).json({ error: 'Invalid font filename' });
  }
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_CUSTOM_FONT_EXTS.has(ext)) return res.status(404).json({ error: 'Font not found' });
  const fontsReal = path.resolve(CUSTOM_FONTS_DIR);
  const full = path.resolve(fontsReal, safeName);
  if (!full.startsWith(fontsReal + path.sep) || !fs.existsSync(full)) return res.status(404).json({ error: 'Font not found' });
  try {
    fs.unlinkSync(full);
    res.json({ deleted: safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/luts', (req, res) => {
  try {
    res.json({ luts: listCustomLuts() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/luts/file/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  const safeName = normalizeLutFile(filename);
  if (!safeName || safeName !== filename) return res.status(400).send('Invalid LUT filename');
  const full = resolveCustomLutPath(safeName);
  if (!full) return res.status(404).send('LUT not found');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(full);
});

app.post('/api/luts/upload', (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const rawName = String(body.filename || '').trim();
    const rawText = body.contentText;
    let rawB64 = String(body.dataBase64 || '').trim();
    if (!rawName || (rawText === undefined && !rawB64)) {
      return res.status(400).json({ error: 'filename and contentText (or dataBase64) are required' });
    }
    const base = path.basename(rawName);
    const ext = path.extname(base).toLowerCase();
    if (ext !== '.cube') {
      return res.status(400).json({ error: 'Unsupported LUT extension. Please upload a .cube file' });
    }
    const stem = path.basename(base, path.extname(base)).replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64) || 'custom_lut';
    const safeName = stem + '.cube';
    let buf;
    if (typeof rawText === 'string' && rawText.length > 0) {
      buf = Buffer.from(rawText, 'utf8');
    } else {
      if (rawB64.startsWith('data:') && rawB64.includes(',')) rawB64 = rawB64.split(',', 2)[1];
      buf = Buffer.from(rawB64, 'base64');
    }
    const meta = validateCubeLutBytes(buf);
    if (!meta) return res.status(400).json({ error: 'Invalid .cube LUT file or exceeds 16 MB limit' });
    fs.mkdirSync(CUSTOM_LUTS_DIR, { recursive: true });
    const dest = path.join(CUSTOM_LUTS_DIR, safeName);
    const tmp = dest + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    const label = stem.replace(/[_-]+/g, ' ').trim() || stem;
    res.json({
      lut: {
        filename: safeName,
        label,
        url: '/api/luts/file/' + encodeURIComponent(safeName),
        sizeBytes: buf.length,
        size: meta.size,
        is1d: meta.is1d,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/luts/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  const safeName = normalizeLutFile(filename);
  if (!safeName || safeName !== filename) return res.status(400).json({ error: 'Invalid LUT filename' });
  const full = resolveCustomLutPath(safeName);
  if (!full) return res.status(404).json({ error: 'LUT not found' });
  try {
    fs.unlinkSync(full);
    res.json({ deleted: safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/text-assets/check', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) return res.status(404).json({ error: 'Project not found' });
  ensureProjectDirs(pathsObj);
  const hashes = Array.isArray(req.body?.hashes) ? req.body.hashes : [];
  const existing = {};
  for (const h of hashes) {
    if (typeof h !== 'string' || !RE_SAFE_TEXT_ASSET_HASH.test(h)) continue;
    const movP = path.join(pathsObj.textAssetsDir, `${h}.mov`);
    const pngP = path.join(pathsObj.textAssetsDir, `${h}.png`);
    if (fs.existsSync(movP) && fs.statSync(movP).size > 0) existing[h] = 'mov';
    else if (fs.existsSync(pngP) && fs.statSync(pngP).size > 0) existing[h] = 'png';
  }
  res.json({ existing });
});

app.post('/api/projects/:id/text-assets', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) return res.status(404).json({ error: 'Project not found' });
  ensureProjectDirs(pathsObj);
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const assetHash = String(body.assetHash || '').trim();
    const mode = String(body.mode || 'static').trim().toLowerCase();
    const fps = Number(body.fps) === 48 ? 48 : 24;
    if (!RE_SAFE_TEXT_ASSET_HASH.test(assetHash)) return res.status(400).json({ error: 'Invalid assetHash' });

    const decodePng = (val) => {
      let s = String(val || '').trim();
      if (s.startsWith('data:') && s.includes(',')) s = s.split(',', 2)[1];
      const buf = Buffer.from(s, 'base64');
      if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
        throw new Error('Invalid PNG image payload');
      }
      return buf;
    };

    const tdir = pathsObj.textAssetsDir;
    if (mode === 'static' || mode === 'credits_scroll') {
      const buf = decodePng(body.pngBase64);
      const dest = path.join(tdir, `${assetHash}.png`);
      const tmp = dest + '.tmp';
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, dest);
      return res.json({ assetHash, kind: 'png', sizeBytes: buf.length });
    }

    if (mode === 'kinetic') {
      if (!ffmpegPath) return res.status(503).json({ error: 'FFmpeg is required to bake kinetic text assets' });
      const introList = Array.isArray(body.introFrames) ? body.introFrames : [];
      const outroList = Array.isArray(body.outroFrames) ? body.outroFrames : [];
      const midB64 = body.midPngBase64;
      const totalFrames = Math.max(1, Math.round(Number(body.totalFrames) || (introList.length + outroList.length)));
      const midCount = Math.max(0, totalFrames - introList.length - outroList.length);
      if (!introList.length && !outroList.length && !midB64) {
        return res.status(400).json({ error: 'Kinetic text asset has no frames' });
      }
      const tmpDir = fs.mkdtempSync(path.join(tdir, 'gcut_ktxt_'));
      const destMov = path.join(tdir, `${assetHash}.mov`);
      const tmpMov = destMov + '.tmp.mov';
      try {
        const lines = [];
        const frameDur = 1 / fps;
        const esc = (p) => p.replace(/\\/g, '/').replace(/'/g, "'\\''");
        introList.forEach((b64, i) => {
          const fp = path.join(tmpDir, `in_${String(i).padStart(5, '0')}.png`);
          fs.writeFileSync(fp, decodePng(b64));
          lines.push(`file '${esc(fp)}'\nduration ${frameDur.toFixed(8)}\n`);
        });
        if (midB64 && midCount > 0) {
          const mp = path.join(tmpDir, 'mid.png');
          fs.writeFileSync(mp, decodePng(midB64));
          lines.push(`file '${esc(mp)}'\nduration ${(midCount * frameDur).toFixed(8)}\n`);
        }
        let lastPath = null;
        outroList.forEach((b64, i) => {
          const fp = path.join(tmpDir, `out_${String(i).padStart(5, '0')}.png`);
          fs.writeFileSync(fp, decodePng(b64));
          lines.push(`file '${esc(fp)}'\nduration ${frameDur.toFixed(8)}\n`);
          lastPath = esc(fp);
        });
        if (!lastPath) {
          if (midB64 && midCount > 0) lastPath = esc(path.join(tmpDir, 'mid.png'));
          else if (introList.length) lastPath = esc(path.join(tmpDir, `in_${String(introList.length - 1).padStart(5, '0')}.png`));
        }
        if (lastPath) lines.push(`file '${lastPath}'\n`);
        const listFile = path.join(tmpDir, 'list.txt');
        fs.writeFileSync(listFile, lines.join(''), 'utf8');
        const args = [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-f', 'concat', '-safe', '0', '-i', listFile,
          '-vf', `fps=${fps},format=rgba`,
          '-frames:v', String(totalFrames),
          '-c:v', 'png', '-pix_fmt', 'rgba', '-r', String(fps),
          tmpMov,
        ];
        const r = spawnSync(ffmpegPath, args, { encoding: 'utf8', timeout: 180000 });
        if (r.status !== 0 || !fs.existsSync(tmpMov)) {
          throw new Error(String(r.stderr || 'FFmpeg kinetic text bake failed').trim().slice(-400));
        }
        fs.renameSync(tmpMov, destMov);
        return res.json({ assetHash, kind: 'mov', sizeBytes: fs.statSync(destMov).size });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        if (fs.existsSync(tmpMov)) { try { fs.unlinkSync(tmpMov); } catch (_) {} }
      }
    }

    res.status(400).json({ error: 'Unsupported text asset mode' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/projects/:id/transitions/ai-morph', async (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) {
    return res.status(pathsObj ? 404 : 400).json({ error: pathsObj ? 'Project not found' : 'Invalid project id' });
  }
  try {
    const body = req.body || {};
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const sourceMap = new Map((project.sources || []).filter((s) => s && s.id).map((s) => [s.id, s]));
    const t1 = project.tracks?.track1 || [];
    const clipA = body.clipA || (body.fromClipId ? t1.find((c) => c.id === body.fromClipId) : null);
    const clipB = body.clipB || (body.toClipId ? t1.find((c) => c.id === body.toClipId) : null);
    if (!clipA || !clipB) return res.status(400).json({ error: 'Adjacent clips clipA and clipB are required' });
    const srcA = sourceMap.get(clipA.sourceId);
    const srcB = sourceMap.get(clipB.sourceId);
    if (!srcA || !srcB) return res.status(404).json({ error: 'Source metadata not found for adjacent clip(s)' });
    const rampFrames = Math.max(2, Math.min(24, Math.round(Number(body.rampFrames) || 8)));
    const morphEngine = normalizeMorphEngine(body.morphEngine);
    const upscaleMode = normalizeMorphUpscaleMode(body.upscaleMode);
    const targetFps = normalizeTargetFps(body.targetFps !== undefined ? body.targetFps : project.targetFps);
    const interpEngine = normalizeInterpolationEngine(
      body.interpolationEngine !== undefined ? body.interpolationEngine : project.interpolationEngine
    );
    const meta = await ensureAiMorphBridge({
      pathsObj,
      clipA,
      srcA,
      clipB,
      srcB,
      rampFrames,
      outFps: targetFps,
      morphEngine,
      upscaleMode,
      interpEngine,
      force: Boolean(body.force),
    });
    res.status(200).json(meta);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/transitions/ai-morph/promote', async (req, res) => {
  if (!ffmpegPath) return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) {
    return res.status(pathsObj ? 404 : 400).json({ error: pathsObj ? 'Project not found' : 'Invalid project id' });
  }
  let tmpDest = null;
  try {
    const body = req.body || {};
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const sourceMap = new Map((project.sources || []).filter((s) => s && s.id).map((s) => [s.id, s]));
    const t1 = project.tracks?.track1 || [];
    const clipA = body.clipA || (body.fromClipId ? t1.find((c) => c.id === body.fromClipId) : null);
    const clipB = body.clipB || (body.toClipId ? t1.find((c) => c.id === body.toClipId) : null);
    if (!clipA || !clipB) return res.status(400).json({ error: 'Adjacent clips clipA and clipB are required' });
    const srcA = sourceMap.get(clipA.sourceId);
    const srcB = sourceMap.get(clipB.sourceId);
    if (!srcA || !srcB) return res.status(404).json({ error: 'Source metadata not found for adjacent clip(s)' });
    const rampFrames = Math.max(2, Math.min(24, Math.round(Number(body.rampFrames) || 8)));
    const morphEngine = normalizeMorphEngine(body.morphEngine);
    const upscaleMode = normalizeMorphUpscaleMode(body.upscaleMode);
    const targetFps = normalizeTargetFps(body.targetFps !== undefined ? body.targetFps : project.targetFps);
    const interpEngine = normalizeInterpolationEngine(
      body.interpolationEngine !== undefined ? body.interpolationEngine : project.interpolationEngine
    );
    const meta = await ensureAiMorphBridge({
      pathsObj,
      clipA,
      srcA,
      clipB,
      srcB,
      rampFrames,
      outFps: targetFps,
      morphEngine,
      upscaleMode,
      interpEngine,
      force: false,
    });
    const bridgeMp4 = path.join(pathsObj.cacheDir, meta.videoFile);
    if (!fs.existsSync(bridgeMp4) || fs.statSync(bridgeMp4).size === 0) {
      throw new Error('Generated AI Morph MP4 is missing');
    }
    const tag = upscaleMode === 'upscale_2x' ? '2x' : upscaleMode === 'restore_1x' ? 'sharp' : 'raw';
    const fpsTag = targetFps === 48 ? '_48p' : '';
    const destPath = getUniqueDestPath(pathsObj.sourcesDir, `ai_morph_${rampFrames}f_${tag}${fpsTag}.mp4`);
    tmpDest = path.join(pathsObj.sourcesDir, `.tmp_promote_${process.pid}_${crypto.randomBytes(4).toString('hex')}.mp4`);
    const encRes = await spawnAsync(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', bridgeMp4,
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-g', '1',
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      '-video_track_timescale', String(targetFps * 1000),
      '-an', tmpDest,
    ]);
    if (encRes.code !== 0 || !fs.existsSync(tmpDest) || fs.statSync(tmpDest).size === 0) {
      throw new Error((encRes.stderr || '').trim() || 'Failed encoding promoted AI Morph clip');
    }
    fs.renameSync(tmpDest, destPath);
    tmpDest = null;

    const newSource = await inspectAndCacheSource(pathsObj, req.params.id, destPath, path.basename(destPath), 'copied');
    const fresh = readProjectJson(pathsObj) || project;
    if (!Array.isArray(fresh.sources)) fresh.sources = [];
    fresh.sources.unshift(newSource);
    fresh.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, fresh);

    res.status(201).json({ source: newSource, bridgeMeta: meta, rampFrames });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  } finally {
    if (tmpDest && fs.existsSync(tmpDest)) {
      try { fs.unlinkSync(tmpDest); } catch { /* ignore */ }
    }
  }
});

app.get('/api/projects/:id/interpolate', (req, res) => {
  const jobs = [];
  for (const j of interpJobs.values()) {
    if (j.projectId === req.params.id) jobs.push(JSON.parse(JSON.stringify(j)));
  }
  res.json({ jobs });
});

app.get('/api/projects/:id/interpolate/:jobId', (req, res) => {
  const job = interpJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Interpolation job not found' });
  }
  res.json({ job: JSON.parse(JSON.stringify(job)) });
});

app.delete('/api/projects/:id/media/:filename', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const requestedName = path.basename(decodeURIComponent(String(req.params.filename || '')));
    const requestedSourceId = req.query.sourceId ? String(req.query.sourceId) : null;
    if (!requestedName && !requestedSourceId) {
      return res.status(400).json({ error: 'Filename is required' });
    }

    const sourcesList = Array.isArray(project.sources) ? project.sources : [];
    const targetLower = requestedName.toLowerCase();
    let idx = -1;
    if (requestedSourceId) {
      idx = sourcesList.findIndex((s) => s.id === requestedSourceId);
    }
    if (idx === -1 && targetLower) {
      idx = sourcesList.findIndex(
        (s) => String(s.name || '').toLowerCase() === targetLower
      );
    }
    if (idx === -1) {
      return res.status(404).json({ error: `Media file not found: ${requestedName}` });
    }

    const targetSource = sourcesList[idx];

    // Re-verify across all tracks that this source is not referenced on the timeline
    const usedIds = collectUsedSourceIds(project);
    if (usedIds.has(targetSource.id)) {
      return res.status(409).json({
        error: 'Delete clips from timeline before deleting source file.',
      });
    }

    // Physically delete media file inside project directories (and cache artifacts)
    const projectRootResolved = path.resolve(pathsObj.root);
    const candidateFiles = new Set();
    if (targetSource.path) {
      const resolvedSrc = path.resolve(String(targetSource.path));
      if (
        resolvedSrc.startsWith(projectRootResolved + path.sep) ||
        targetSource.origin === 'copied'
      ) {
        // Safety guard: never delete external original files if origin is 'linked'
        if (resolvedSrc.startsWith(projectRootResolved + path.sep)) {
          candidateFiles.add(resolvedSrc);
        }
      }
    }
    if (targetSource.name) {
      candidateFiles.add(path.join(pathsObj.sourcesDir, path.basename(targetSource.name)));
      candidateFiles.add(path.join(pathsObj.root, 'media', path.basename(targetSource.name)));
    }
    if (targetSource.path && targetSource.origin === 'copied') {
      candidateFiles.add(path.join(pathsObj.sourcesDir, path.basename(String(targetSource.path))));
    }
    for (const bv of (Array.isArray(targetSource.baseVersions) ? targetSource.baseVersions : [])) {
      if (bv && bv.path) {
        const resolvedBv = path.resolve(String(bv.path));
        if (resolvedBv.startsWith(projectRootResolved + path.sep)) {
          candidateFiles.add(resolvedBv);
        }
      }
    }

    // Only unlink files that aren't still pointed to by another source entry
    const otherPaths = new Set(
      sourcesList
        .filter((s, sIdx) => sIdx !== idx && s.path)
        .map((s) => path.resolve(String(s.path)))
    );

    for (const fileToDelete of candidateFiles) {
      const resolvedDel = path.resolve(fileToDelete);
      if (
        resolvedDel.startsWith(projectRootResolved + path.sep) &&
        !otherPaths.has(resolvedDel) &&
        fs.existsSync(resolvedDel)
      ) {
        try {
          fs.unlinkSync(resolvedDel);
        } catch {
          // Ignore individual unlink failures if already removed
        }
      }
    }

    // Delete cache thumbnails / waveform peaks for this source
    if (fs.existsSync(pathsObj.cacheDir)) {
      try {
        const cacheEntries = fs.readdirSync(pathsObj.cacheDir);
        for (const entry of cacheEntries) {
          if (entry.startsWith(targetSource.id)) {
            const cacheFile = path.join(pathsObj.cacheDir, entry);
            if (fs.existsSync(cacheFile)) fs.unlinkSync(cacheFile);
          }
        }
      } catch {
        // Ignore cache cleanup errors
      }
    }

    project.sources.splice(idx, 1);
    project.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ ok: true, deletedId: targetSource.id, sources: project.sources });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// API: HTTP 206 Byte-Range Media Streaming & Cache Assets
// ---------------------------------------------------------------------------

function sendRangeMediaFile(req, res, filePath, contentTypeOverride = null, { cacheable = false } = {}) {
  const MAX_OPEN_RANGE_CHUNK = 4 * 1024 * 1024;
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).send('Media file missing on disk');
    }
    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const etag = `"${totalSize}-${Math.trunc(stat.mtimeMs)}"`;
    const cacheHdr = cacheable ? 'private, max-age=3600' : 'no-store';
    const contentType = contentTypeOverride || getMimeTypeForExt(path.extname(filePath));
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', cacheHdr);
    res.setHeader('ETag', etag);

    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (!match) {
        return res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      }
      let start = match[1] ? Number.parseInt(match[1], 10) : 0;
      let end = match[2]
        ? Number.parseInt(match[2], 10)
        : Math.min(totalSize - 1, start + MAX_OPEN_RANGE_CHUNK - 1);

      if (!match[1] && match[2]) {
        start = Math.max(0, totalSize - Number.parseInt(match[2], 10));
        end = totalSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        return res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      }

      end = Math.min(end, totalSize - 1);
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunkSize);
      const rs = fs.createReadStream(filePath, { start, end });
      res.on('close', () => {
        if (!res.writableEnded) rs.destroy();
      });
      rs.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else rs.destroy();
      });
      rs.pipe(res);
    } else {
      const ifNoneMatch = String(req.headers['if-none-match'] || '').trim();
      if (cacheable && ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch.split(',').map((x) => x.trim()).includes(etag))) {
        return res.status(304).end();
      }
      res.status(200);
      res.setHeader('Content-Length', totalSize);
      const rs = fs.createReadStream(filePath);
      res.on('close', () => {
        if (!res.writableEnded) rs.destroy();
      });
      rs.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else rs.destroy();
      });
      rs.pipe(res);
    }
  } catch (err) {
    if (!res.headersSent) res.status(500).send(err.message);
  }
}

app.get('/api/projects/:id/stream/:sourceId', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).send('Invalid project id');

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).send('Project not found');
    const source = (project.sources || []).find((s) => s.id === req.params.sourceId);
    if (!source || !source.path || !fs.existsSync(source.path)) {
      return res.status(404).send('Media source missing on disk');
    }

    let filePath = source.path;
    if (!hasAllowedMediaExtension(filePath)) {
      return res.status(403).send('Forbidden: unsupported media extension');
    }
    const reqVariant = String(req.query.variant || '').trim().toLowerCase();
    if (reqVariant === '48' || reqVariant === 'rev' || reqVariant === 'rev48') {
      const reqEng = String(req.query.engine || '').trim().toLowerCase();
      let cacheReal = '';
      try { cacheReal = fs.realpathSync(pathsObj.cacheDir); } catch {}
      const candidates = [];
      if (reqVariant === 'rev48') {
        if (ALLOWED_INTERP_ENGINES.has(reqEng)) {
          candidates.push(getSourceRevCachePath(pathsObj, source.id, '48', reqEng, source));
        }
        candidates.push(getSourceRevCachePath(pathsObj, source.id, 'orig', null, source));
      } else if (reqVariant === 'rev') {
        candidates.push(getSourceRevCachePath(pathsObj, source.id, 'orig', null, source));
      } else {
        if (ALLOWED_INTERP_ENGINES.has(reqEng)) {
          candidates.push(getSource48CachePath(pathsObj, source.id, reqEng, source));
        } else {
          candidates.push(getSource48CachePath(pathsObj, source.id, project.interpolationEngine, source));
        }
      }
      for (const cand of candidates) {
        if (!cand || !cacheReal) continue;
        try {
          const candReal = fs.realpathSync(cand);
          if (
            candReal.startsWith(cacheReal + path.sep) &&
            hasAllowedMediaExtension(candReal) &&
            fs.statSync(candReal).size > 0
          ) {
            filePath = candReal;
            break;
          }
        } catch {}
      }
    }

    return sendRangeMediaFile(req, res, filePath, null, { cacheable: true });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

app.get('/api/projects/:id/cache/:filename', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).send('Invalid project id');
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(pathsObj.cacheDir, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).send('Cached asset not found');
  res.sendFile(filePath);
});

// ---------------------------------------------------------------------------
// API: Single-Pass Deduplicated FFmpeg Export Engine
// ---------------------------------------------------------------------------

const exportJobs = new Map();
const exportJobRuntime = new Map();

function terminateExportChildGracefully(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const timer = setTimeout(() => {
    try {
      if (child.exitCode === null) child.kill('SIGKILL');
    } catch {
      // ignore
    }
  }, 1500);
  if (typeof timer.unref === 'function') timer.unref();
}

function buildAtempoChain(speed) {
  const filters = [];
  let remaining = speed;
  while (remaining > 2.0 + 1e-6) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 1e-6) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 1e-4) {
    filters.push(`atempo=${remaining.toFixed(6)}`);
  }
  return filters.join(',');
}

function parseFfmpegTimeToSeconds(line) {
  const match = /time=(\d{2}):(\d{2}):(\d{2}\.\d+)/.exec(line);
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  const secs = Number(match[3]);
  return hours * 3600 + mins * 60 + secs;
}

function getExportChunkTargetSeconds() {
  const raw = String(process.env.GCUT_EXPORT_CHUNK_SECONDS || '').trim();
  if (raw) {
    const v = Number(raw);
    if (Number.isFinite(v) && v >= 2) return v;
  }
  return DEFAULT_EXPORT_CHUNK_SECONDS;
}

function getExportChunkMaxClips() {
  const raw = String(process.env.GCUT_EXPORT_CHUNK_MAX_CLIPS || '').trim();
  if (raw) {
    const v = parseInt(raw, 10);
    if (Number.isFinite(v) && v >= 2) return v;
  }
  return DEFAULT_EXPORT_CHUNK_MAX_CLIPS;
}

function getFileStatSig(filePath) {
  try {
    const st = fs.statSync(String(filePath), { bigint: true });
    return [Number(st.size), st.mtimeNs ? st.mtimeNs.toString() : String(Math.round(Number(st.mtimeMs) * 1e6))];
  } catch {
    return null;
  }
}

function formatFfmpegConcatLine(filePath) {
  let absP = path.resolve(String(filePath));
  if (process.platform === 'win32') {
    absP = absP.replace(/\\/g, '/');
  }
  const escaped = absP.replace(/'/g, "'\\''");
  return `file '${escaped}'\n`;
}

function canonicalJsonStringify(val) {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val);
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const keys = Object.keys(val).sort();
  const parts = [];
  for (const k of keys) {
    if (val[k] === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${canonicalJsonStringify(val[k])}`);
  }
  return `{${parts.join(',')}}`;
}

function splitResolvedClipAtBodyFrame(clip, splitLocalFrame) {
  const dur = clip.durationFrames;
  const leftTf = clip.leftTransitionFrames || 0;
  const rightTf = clip.rightTransitionFrames || 0;
  const seR = clip.startEdgeFade ? Number(clip.startEdgeFade.rampFrames || 0) : 0;
  const eeR = clip.endEdgeFade ? Number(clip.endEdgeFade.rampFrames || 0) : 0;
  const leftGuard = Math.max(leftTf, seR);
  const rightGuard = Math.max(rightTf, eeR);
  if (!(leftGuard < splitLocalFrame && splitLocalFrame < dur - rightGuard)) {
    throw new Error(`Cannot split clip inside transition or out of bounds (${splitLocalFrame} vs [${leftGuard}..${dur - rightGuard}])`);
  }
  const leftClip = { ...clip };
  const rightClip = { ...clip };

  if (Math.abs(clip.speed - 1) <= 1e-4 && !clip.needsInlineMinterpolate && (clip.postTrimStart === undefined || clip.postTrimStart === null)) {
    const inF = clip.inFrame;
    const outF = clip.outFrame;
    if (clip.reversed) {
      const midF = outF - splitLocalFrame;
      leftClip.inFrame = midF;
      leftClip.outFrame = outF;
      rightClip.inFrame = inF;
      rightClip.outFrame = midF;
    } else {
      const midF = inF + splitLocalFrame;
      leftClip.inFrame = inF;
      leftClip.outFrame = midF;
      rightClip.inFrame = midF;
      rightClip.outFrame = outF;
    }
  } else {
    const origDur = clip.origDurationFrames || dur;
    const baseStart = clip.postTrimStart || 0;
    const baseEnd = clip.postTrimEnd || origDur;
    leftClip.origDurationFrames = origDur;
    leftClip.postTrimStart = baseStart;
    leftClip.postTrimEnd = baseStart + splitLocalFrame;
    rightClip.origDurationFrames = origDur;
    rightClip.postTrimStart = baseStart + splitLocalFrame;
    rightClip.postTrimEnd = baseEnd;
  }

  leftClip.durationFrames = splitLocalFrame;
  leftClip.rightTransitionFrames = 0;
  leftClip.endEdgeFade = null;

  rightClip.timelineStartFrame = clip.timelineStartFrame + splitLocalFrame;
  rightClip.durationFrames = dur - splitLocalFrame;
  rightClip.leftTransitionFrames = 0;
  rightClip.startEdgeFade = null;

  return [leftClip, rightClip];
}

function partitionTrack1IntoChunks(t1Resolved, junctionTransitions, targetFrames, graceFrames, maxClips) {
  if (!Array.isArray(t1Resolved) || t1Resolved.length === 0) return [];
  const workClips = t1Resolved.map((c) => ({ ...c }));
  const workTrans = junctionTransitions.map((t) => (t ? { ...t } : null));
  const maxSpan = targetFrames + graceFrames;

  const chunks = [];
  let startIdx = 0;
  while (startIdx < workClips.length) {
    const chunkStartFrame = workClips[startIdx].timelineStartFrame;
    let bestCleanEnd = null;
    let graceCleanEnd = null;
    let overflowIdx = null;

    for (let i = startIdx; i < workClips.length; i += 1) {
      const c = workClips[i];
      const clipEnd = c.timelineStartFrame + c.durationFrames;
      const span = clipEnd - chunkStartFrame;
      const cnt = i - startIdx + 1;
      const isLast = i === workClips.length - 1;
      const hasTransRight = !isLast && Boolean(workTrans[i]);

      if (span <= targetFrames && cnt <= maxClips) {
        if (!hasTransRight) bestCleanEnd = i;
      } else if (span <= maxSpan && cnt <= maxClips) {
        if (!hasTransRight) {
          if (graceCleanEnd === null) {
            graceCleanEnd = i;
          } else {
            const prevEnd = workClips[graceCleanEnd].timelineStartFrame + workClips[graceCleanEnd].durationFrames;
            if (Math.abs(span - targetFrames) < Math.abs((prevEnd - chunkStartFrame) - targetFrames)) {
              graceCleanEnd = i;
            }
          }
        }
      } else {
        overflowIdx = i;
        break;
      }
    }

    let chosenEnd = bestCleanEnd !== null ? bestCleanEnd : graceCleanEnd;
    if (chosenEnd === null) {
      if (overflowIdx !== null) {
        let splitCandidateIdx = overflowIdx;
        let cCand = workClips[splitCandidateIdx];
        const cSe = cCand.startEdgeFade ? Number(cCand.startEdgeFade.rampFrames || 0) : 0;
        const cEe = cCand.endEdgeFade ? Number(cCand.endEdgeFade.rampFrames || 0) : 0;
        let leftMin = cCand.timelineStartFrame + Math.max(cCand.leftTransitionFrames || 0, cSe) + 1;
        let rightMax = cCand.timelineStartFrame + cCand.durationFrames - Math.max(cCand.rightTransitionFrames || 0, cEe) - 1;

        if (splitCandidateIdx > startIdx && rightMax < leftMin) {
          for (let backIdx = overflowIdx - 1; backIdx >= startIdx; backIdx -= 1) {
            const cb = workClips[backIdx];
            const cbSe = cb.startEdgeFade ? Number(cb.startEdgeFade.rampFrames || 0) : 0;
            const cbEe = cb.endEdgeFade ? Number(cb.endEdgeFade.rampFrames || 0) : 0;
            const lm = cb.timelineStartFrame + Math.max(cb.leftTransitionFrames || 0, cbSe) + 1;
            const rm = cb.timelineStartFrame + cb.durationFrames - Math.max(cb.rightTransitionFrames || 0, cbEe) - 1;
            if (lm <= rm) {
              splitCandidateIdx = backIdx;
              cCand = cb;
              leftMin = lm;
              rightMax = rm;
              break;
            }
          }
        }

        if (leftMin <= rightMax) {
          const desiredGlobal = chunkStartFrame + targetFrames;
          const splitGlobal = Math.max(leftMin, Math.min(rightMax, desiredGlobal));
          const splitLocal = splitGlobal - cCand.timelineStartFrame;
          const [leftClip, rightClip] = splitResolvedClipAtBodyFrame(cCand, splitLocal);
          workClips.splice(splitCandidateIdx, 1, leftClip, rightClip);
          workTrans.splice(splitCandidateIdx, 0, null);
          chosenEnd = splitCandidateIdx;
        } else {
          chosenEnd = overflowIdx;
          while (chosenEnd < workClips.length - 1 && workTrans[chosenEnd]) {
            chosenEnd += 1;
          }
        }
      } else {
        chosenEnd = workClips.length - 1;
      }
    }

    const chunkClips = [];
    for (let idx = startIdx; idx <= chosenEnd; idx += 1) {
      chunkClips.push({
        ...workClips[idx],
        localStartFrame: workClips[idx].timelineStartFrame - chunkStartFrame,
      });
    }
    const chunkTrans = [];
    for (let idx = startIdx; idx < chosenEnd; idx += 1) {
      chunkTrans.push(workTrans[idx]);
    }
    const lastC = workClips[chosenEnd];
    const chunkEndFrame = lastC.timelineStartFrame + lastC.durationFrames;
    chunks.push({
      index: chunks.length,
      clips: chunkClips,
      junctionTransitions: chunkTrans,
      startFrame: chunkStartFrame,
      endFrame: chunkEndFrame,
      durationFrames: Math.max(1, chunkEndFrame - chunkStartFrame),
    });
    startIdx = chosenEnd + 1;
  }

  return chunks;
}

function sliceAudioJobsForWindow(audioJobs, windowStartFrame, windowEndFrame) {
  const chunkFrames = Math.max(1, windowEndFrame - windowStartFrame);
  const samplesPerFrame = Math.floor(SAMPLE_RATE / FPS);
  const sliced = [];
  for (const aj of audioJobs) {
    const rawSp = Number(aj.speed);
    const sp = Number.isFinite(rawSp) && rawSp > 0 ? rawSp : 1;
    const clipTotalSamples = Math.max(1, Math.round(((aj.outFrame - aj.inFrame) / (FPS * sp)) * SAMPLE_RATE));
    const localStart = aj.timelineStartFrame - windowStartFrame;
    if (localStart >= chunkFrames) continue;
    if (localStart < 0) {
      const skipSamples = (-localStart) * samplesPerFrame;
      if (skipSamples >= clipTotalSamples) continue;
    }

    const localAj = { ...aj, localStartFrame: localStart };
    if (aj.ffBounds && typeof aj.ffBounds === 'object') {
      const mb = aj.ffBounds.muteBeforeFrame;
      const ma = aj.ffBounds.muteAfterFrame;
      const mbLoc = mb !== null && mb !== undefined ? mb - windowStartFrame : null;
      const maLoc = ma !== null && ma !== undefined ? ma - windowStartFrame : null;
      const newMb = mbLoc !== null && mbLoc > 0 ? mbLoc : null;
      const newMa = maLoc !== null && maLoc < chunkFrames ? maLoc : null;
      if (newMb !== null || newMa !== null) {
        localAj.ffBounds = {
          muteBeforeFrame: newMb !== null ? Math.max(0, Math.min(chunkFrames, newMb)) : null,
          muteAfterFrame: newMa !== null ? Math.max(0, Math.min(chunkFrames, newMa)) : null,
        };
      } else {
        localAj.ffBounds = null;
      }
    }
    sliced.push(localAj);
  }
  return sliced;
}

function sliceFiltersForWindow(normFilters, windowStartFrame, windowEndFrame) {
  const chunkFrames = Math.max(1, windowEndFrame - windowStartFrame);
  const localFilters = [];
  for (const flt of normFilters) {
    const op = Number.isFinite(flt.opacity) ? flt.opacity : 100;
    if (op <= 0) continue;
    const sF = Math.max(0, flt.startFrame - windowStartFrame);
    const eF = Math.min(chunkFrames, flt.startFrame + flt.durationFrames - windowStartFrame);
    if (eF <= sF) continue;
    localFilters.push({
      type: flt.type,
      opacity: op,
      startFrame: sF,
      endFrame: eF,
      origStartFrame: flt.startFrame - windowStartFrame,
      origDurationFrames: Math.max(1, flt.durationFrames),
    });
  }
  return localFilters;
}

function sliceTextsForWindow(normTexts, windowStartFrame, windowEndFrame, textAssetsDir, outW, outH, outFps) {
  const chunkFrames = Math.max(1, windowEndFrame - windowStartFrame);
  const out = [];
  for (const tc of normTexts || []) {
    if ((Number(tc.opacity) ?? 1) <= 0.001) continue;
    const sRaw = tc.startFrame;
    const eRaw = tc.startFrame + tc.durationFrames;
    const sF = Math.max(0, sRaw - windowStartFrame);
    const eF = Math.min(chunkFrames, eRaw - windowStartFrame);
    if (eF <= sF) continue;
    const item = { ...tc, startFrame: sF, endFrame: eF, origStartFrame: sRaw - windowStartFrame, origDurationFrames: Math.max(2, tc.durationFrames) };
    const rp = resolveTextAssetPath(tc, textAssetsDir);
    if (rp) item.assetPath = rp;
    item.sigKey = computeTextAssetKeyServer(tc, outW || 1920, outH || 1080, outFps || 24);
    out.push(item);
  }
  return out;
}

function computeExportChunkHash(encodingSig, chunkDurationFrames, chunkClips, chunkTransitions, localFilters, localAudioJobs, localTexts = []) {
  const videoSig = chunkClips.map((c) => {
    const srcPath = c.source?.path || '';
    return {
      sourcePath: srcPath ? path.resolve(String(srcPath)) : '',
      sourceStat: getFileStatSig(srcPath),
      inFrame: c.inFrame,
      outFrame: c.outFrame,
      speed: Number(Number(c.speed).toFixed(6)),
      reversed: Boolean(c.reversed),
      mirrored: Boolean(c.mirrored),
      ...normalizeClipColorFields(c),
      lutStat: getFileStatSig(resolveCustomLutPath(c.lutFile)),
      durationFrames: c.durationFrames,
      origDurationFrames: c.origDurationFrames ?? null,
      postTrimStart: c.postTrimStart ?? null,
      postTrimEnd: c.postTrimEnd ?? null,
      leftTransitionFrames: c.leftTransitionFrames || 0,
      rightTransitionFrames: c.rightTransitionFrames || 0,
      startEdgeFade: c.startEdgeFade || null,
      endEdgeFade: c.endEdgeFade || null,
      videoInputIs48: Boolean(c.videoInputIs48),
      needsInlineMinterpolate: Boolean(c.needsInlineMinterpolate),
      effectiveInterpEngine: c.effectiveInterpEngine || null,
      videoInputPath: c.videoInputPath ? path.resolve(String(c.videoInputPath)) : '',
      activeVersionId: getSourceActiveVersionId(c.source),
      sourceWidth: Math.round(Number(c.source?.width || 0) || 0),
      sourceHeight: Math.round(Number(c.source?.height || 0) || 0),
      isImage: c.source?.mediaType === 'image',
    };
  });

  const transSig = chunkTransitions.map((t) =>
    t
      ? t.type === 'ai_morph'
        ? {
            type: t.type,
            rampFrames: t.rampFrames,
            morphEngine: normalizeMorphEngine(t.morphEngine),
            upscaleMode: normalizeMorphUpscaleMode(t.upscaleMode),
            bridgeHash: t.bridgeHash || '',
          }
        : { type: t.type, rampFrames: t.rampFrames }
      : null
  );
  const filtersSig = localFilters.map((f) => ({
    type: f.type,
    opacity: f.opacity,
    startFrame: f.startFrame,
    endFrame: f.endFrame,
    origStartFrame: f.origStartFrame !== undefined ? f.origStartFrame : f.startFrame,
    origDurationFrames: f.origDurationFrames !== undefined ? f.origDurationFrames : Math.max(1, f.endFrame - f.startFrame),
  }));
  const audioSig = localAudioJobs.map((aj) => {
    const srcPath = aj.source?.path || '';
    return {
      sourcePath: srcPath ? path.resolve(String(srcPath)) : '',
      sourceStat: getFileStatSig(srcPath),
      inFrame: aj.inFrame,
      outFrame: aj.outFrame,
      speed: Number(Number(aj.speed).toFixed(6)),
      reversed: Boolean(aj.reversed),
      mirrored: Boolean(aj.mirrored),
      volume: Number(Number(aj.volume).toFixed(4)),
      fadeInSec: Number(Number(aj.fadeInSec).toFixed(4)),
      fadeOutSec: Number(Number(aj.fadeOutSec).toFixed(4)),
      localStartFrame: aj.localStartFrame !== undefined ? aj.localStartFrame : aj.timelineStartFrame || 0,
      ffBounds: aj.ffBounds || null,
      audioFx: normalizeAudioFxList(aj.audioFx),
    };
  });

  const textsSig = (localTexts || []).map((tc) => ({
    sigKey: tc.sigKey || '',
    assetHash: tc.assetHash || '',
    assetStat: tc.assetPath ? getFileStatSig(tc.assetPath) : null,
    layer: tc.layer || 'above_fx',
    animIn: tc.animIn || 'none',
    animOut: tc.animOut || 'none',
    animInFrames: tc.animInFrames || 0,
    animOutFrames: tc.animOutFrames || 0,
    startFrame: tc.startFrame,
    endFrame: tc.endFrame,
    origStartFrame: tc.origStartFrame !== undefined ? tc.origStartFrame : tc.startFrame,
    origDurationFrames: tc.origDurationFrames !== undefined ? tc.origDurationFrames : Math.max(2, tc.endFrame - tc.startFrame),
    dimBackdrop: tc.dimBackdrop || 0,
  }));

  const payload = {
    encoding: encodingSig,
    durationFrames: chunkDurationFrames,
    clips: videoSig,
    transitions: transSig,
    filters: filtersSig,
    audio: audioSig,
    texts: textsSig,
  };
  return crypto.createHash('sha256').update(canonicalJsonStringify(payload), 'utf8').digest('hex').slice(0, 24);
}

function buildSegmentFfmpegSpec({
  chunkClips,
  chunkTransitions,
  localFilters,
  localAudioJobs,
  chunkDurationFrames,
  projectHasAudio,
  outW,
  outH,
  outFps,
  fpsMult,
  videoCodecArgs,
  audioBitrate,
  mode = 'final_mp4',
  localTexts = [],
}) {
  const samplesPerFrame = Math.floor(SAMPLE_RATE / FPS);
  const chunkSamples = Math.max(1, chunkDurationFrames * samplesPerFrame);
  const chunkSeconds = chunkDurationFrames / FPS;

  const uniqueInputs = [];
  const inputIndexByKey = new Map();
  const ensureInput = (sourceId, mediaPath, isImage = false, imageDurSec = 0) => {
    const key = `${sourceId}::${mediaPath}`;
    if (!inputIndexByKey.has(key)) {
      inputIndexByKey.set(key, uniqueInputs.length);
      uniqueInputs.push({ path: mediaPath, isImage: Boolean(isImage), imageDurSec: isImage ? imageDurSec : 0 });
    } else if (isImage) {
      const existing = uniqueInputs[inputIndexByKey.get(key)];
      existing.isImage = true;
      if (imageDurSec > existing.imageDurSec) existing.imageDurSec = imageDurSec;
    }
    return inputIndexByKey.get(key);
  };

  const videoUseCount = new Map();
  const audioUseCount = new Map();

  const vEntries = chunkClips.map((item) => {
    const copy = { ...item };
    const isImg = copy.source?.mediaType === 'image';
    const imgDur = isImg ? (Math.max(1, copy.origDurationFrames || copy.durationFrames) * fpsMult + 4) / outFps : 0;
    const idx = ensureInput(copy.source.id, copy.videoInputPath, isImg, imgDur);
    copy.videoInputIdx = idx;
    copy.isImageClip = isImg;
    videoUseCount.set(idx, (videoUseCount.get(idx) || 0) + 1);
    return copy;
  });

  const aEntries = localAudioJobs.map((aj) => {
    const copy = { ...aj };
    const idx = ensureInput(copy.source.id, copy.source.path);
    copy.audioInputIdx = idx;
    audioUseCount.set(idx, (audioUseCount.get(idx) || 0) + 1);
    return copy;
  });

  const tEntries = chunkTransitions.map((t) => {
    if (t && t.type === 'ai_morph') {
      const tCopy = { ...t };
      const bPath = tCopy.bridgeVideoPath || '';
      const bHash = tCopy.bridgeHash || bPath;
      const idx = ensureInput(`bridge::${bHash}`, bPath);
      tCopy.bridgeInputIdx = idx;
      videoUseCount.set(idx, (videoUseCount.get(idx) || 0) + 1);
      return tCopy;
    }
    return t;
  });

  const txtEntries = [];
  for (const tc of localTexts || []) {
    const ap = tc.assetPath || '';
    if (!ap || !fs.existsSync(ap)) continue;
    const tcCopy = { ...tc };
    const idx = ensureInput(`text::${tcCopy.assetHash || ap}`, ap);
    tcCopy.textInputIdx = idx;
    videoUseCount.set(idx, (videoUseCount.get(idx) || 0) + 1);
    txtEntries.push(tcCopy);
  }

  const filterLines = [];
  const videoPadCursor = new Map();
  const audioPadCursor = new Map();

  for (const [idx, count] of videoUseCount.entries()) {
    if (count > 1) {
      const outs = Array.from({ length: count }, (_, k) => `[vin_${idx}_${k}]`).join('');
      filterLines.push(`[${idx}:v]split=${count}${outs}`);
      videoPadCursor.set(idx, 0);
    }
  }
  for (const [idx, count] of audioUseCount.entries()) {
    if (count > 1) {
      const outs = Array.from({ length: count }, (_, k) => `[ain_${idx}_${k}]`).join('');
      filterLines.push(`[${idx}:a]asplit=${count}${outs}`);
      audioPadCursor.set(idx, 0);
    }
  }

  const nextVideoPad = (idx) => {
    if ((videoUseCount.get(idx) || 0) > 1) {
      const k = videoPadCursor.get(idx);
      videoPadCursor.set(idx, k + 1);
      return `[vin_${idx}_${k}]`;
    }
    return `[${idx}:v]`;
  };

  const nextAudioPad = (idx) => {
    if ((audioUseCount.get(idx) || 0) > 1) {
      const k = audioPadCursor.get(idx);
      audioPadCursor.set(idx, k + 1);
      return `[ain_${idx}_${k}]`;
    }
    return `[${idx}:a]`;
  };

  vEntries.forEach((clip, i) => {
    const idx = clip.videoInputIdx;
    const inPad = nextVideoPad(idx);
    const isImgClip = Boolean(clip.isImageClip);
    let parts;
    if (isImgClip) {
      parts = [`fps=${outFps}`, 'setpts=PTS-STARTPTS'];
      if (clip.mirrored) parts.push('hflip');
    } else {
      const inFps = clip.videoInputIs48 ? 48 : FPS;
      const inScale = clip.videoInputIs48 ? 2 : 1;
      parts = [
        `fps=${inFps}`,
        `trim=start_frame=${clip.inFrame * inScale}:end_frame=${clip.outFrame * inScale}`,
        'setpts=PTS-STARTPTS',
      ];
      if (clip.reversed) {
        parts.push('reverse', 'setpts=PTS-STARTPTS');
      }
      if (Math.abs(clip.speed - 1) > 1e-4) {
        parts.push(`setpts=${(1 / clip.speed).toFixed(6)}*PTS`);
      }
      if (clip.mirrored) {
        parts.push('hflip');
      }
      if (clip.needsInlineMinterpolate) {
        parts.push(
          'minterpolate=fps=48:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1:scd=fdiff:scd_threshold=10'
        );
      }
    }
    parts.push(...buildClipGradeVfParts(clip, false));
    const durOut = clip.durationFrames * fpsMult;
    const origDur = clip.origDurationFrames || clip.durationFrames;
    const fullDurOut = origDur * fpsMult;
    const tailPad = (!isImgClip && clip.speed < 1 ? Math.ceil(1 / clip.speed) + 1 : 1) * fpsMult;
    const clipSrcW = Math.round(Number(clip.source?.width || 0));
    const clipSrcH = Math.round(Number(clip.source?.height || 0));
    let scaleParts = [];
    if (!(clipSrcW === outW && clipSrcH === outH)) {
      let arDiff = 999;
      if (clipSrcW > 0 && clipSrcH > 0 && outW > 0 && outH > 0) {
        const targetAr = outW / outH;
        arDiff = Math.abs(clipSrcW / clipSrcH - targetAr) / targetAr;
      }
      scaleParts = arDiff <= 0.02
        ? [`scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=increase`, `crop=${outW}:${outH}`]
        : [`scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease`, `pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black`];
    }
    parts.push(
      `fps=${outFps}`,
      ...scaleParts,
      'setsar=1',
      'format=yuv420p',
      `tpad=stop_mode=clone:stop=${tailPad}`
    );
    if (clip.postTrimStart !== undefined && clip.postTrimStart !== null && clip.postTrimEnd !== undefined && clip.postTrimEnd !== null) {
      const ptS = clip.postTrimStart * fpsMult;
      const ptE = clip.postTrimEnd * fpsMult;
      parts.push(
        `trim=start_frame=0:end_frame=${fullDurOut}`,
        'setpts=PTS-STARTPTS',
        `trim=start_frame=${ptS}:end_frame=${ptE}`,
        'setpts=PTS-STARTPTS'
      );
    } else {
      parts.push(
        `trim=start_frame=0:end_frame=${durOut}`,
        'setpts=PTS-STARTPTS'
      );
    }

    const sfEdge = clip.startEdgeFade;
    if (sfEdge && FADE_TRANSITIONS.has(sfEdge.type)) {
      const ffS = Math.max(1, Math.min(Math.max(1, durOut - 1), Number(sfEdge.rampFrames || 1) * fpsMult));
      const fcS = sfEdge.type === 'fade_white' ? 'white' : 'black';
      parts.push(`fade=t=in:start_frame=0:nb_frames=${ffS}:color=${fcS}`);
    }
    const efEdge = clip.endEdgeFade;
    if (efEdge && FADE_TRANSITIONS.has(efEdge.type) && durOut > 1) {
      const ffE = Math.max(1, Math.min(durOut - 1, Number(efEdge.rampFrames || 1) * fpsMult));
      const fcE = efEdge.type === 'fade_white' ? 'white' : 'black';
      const fStartE = Math.max(0, durOut - ffE - 1);
      parts.push(`fade=t=out:start_frame=${fStartE}:nb_frames=${ffE}:color=${fcE}`);
    }

    const leftOut = clip.leftTransitionFrames * fpsMult;
    const rightOut = clip.rightTransitionFrames * fpsMult;
    const hasLeft = leftOut > 0;
    const hasRight = rightOut > 0;
    const outTransI = i < tEntries.length ? tEntries[i] : null;
    const hasFbRight = Boolean(outTransI && outTransI.type === 'fast_backward');
    const sliceCount = (hasLeft ? 1 : 0) + 1 + (hasRight ? 1 : 0) + (hasFbRight ? 1 : 0);

    if (sliceCount === 1) {
      filterLines.push(`${inPad}${parts.join(',')}[v_body_${i}]`);
      return;
    }

    const normPad = `[v_norm_${i}]`;
    filterLines.push(`${inPad}${parts.join(',')}${normPad}`);

    const splitPads = [];
    if (hasLeft) splitPads.push(`[vsp_l_${i}]`);
    splitPads.push(`[vsp_b_${i}]`);
    if (hasRight) splitPads.push(`[vsp_r_${i}]`);
    if (hasFbRight) splitPads.push(`[vsp_fb_${i}]`);
    filterLines.push(`${normPad}split=${sliceCount}${splitPads.join('')}`);

    const leftEnd = leftOut;
    const rightStart = durOut - rightOut;

    if (hasLeft) {
      const inTrans = tEntries[i - 1];
      if (inTrans && FADE_TRANSITIONS.has(inTrans.type)) {
        const fadeColor = inTrans.type === 'fade_white' ? 'white' : 'black';
        const ramp = leftEnd;
        filterLines.push(
          `[vsp_l_${i}]trim=start_frame=0:end_frame=${ramp},setpts=PTS-STARTPTS,` +
          `tpad=start=1:start_mode=clone,fade=t=in:start_frame=0:nb_frames=${ramp + 1}:color=${fadeColor},` +
          `trim=start_frame=1:end_frame=${ramp + 1},setpts=PTS-STARTPTS[v_left_${i}]`
        );
      } else {
        filterLines.push(`[vsp_l_${i}]trim=start_frame=0:end_frame=${leftEnd},setpts=PTS-STARTPTS[v_left_${i}]`);
      }
    }

    filterLines.push(
      `[vsp_b_${i}]trim=start_frame=${leftEnd}:end_frame=${rightStart},setpts=PTS-STARTPTS[v_body_${i}]`
    );

    if (hasRight) {
      if (outTransI && FADE_TRANSITIONS.has(outTransI.type)) {
        const fadeColor = outTransI.type === 'fade_white' ? 'white' : 'black';
        const ramp = rightOut;
        filterLines.push(
          `[vsp_r_${i}]trim=start_frame=${rightStart}:end_frame=${durOut},setpts=PTS-STARTPTS,` +
          `tpad=start=1:start_mode=clone,fade=t=out:start_frame=0:nb_frames=${ramp + 1}:color=${fadeColor},` +
          `trim=start_frame=1:end_frame=${ramp + 1},setpts=PTS-STARTPTS[v_right_${i}]`
        );
      } else {
        filterLines.push(
          `[vsp_r_${i}]trim=start_frame=${rightStart}:end_frame=${durOut},setpts=PTS-STARTPTS[v_right_${i}]`
        );
      }
    }

    if (hasFbRight) {
      const fbOut = outTransI.rampFrames * fpsMult;
      const fbSrcSpan = 4 * fbOut;
      const fbStart = Math.max(0, durOut - fbSrcSpan);
      filterLines.push(
        `[vsp_fb_${i}]trim=start_frame=${fbStart}:end_frame=${durOut},setpts=PTS-STARTPTS,` +
        `reverse,setpts=PTS-STARTPTS,tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,` +
        `fps=${outFps},trim=start_frame=0:end_frame=${fbOut},setpts=PTS-STARTPTS[v_fb_${i}]`
      );
    }
  });

  const vConcatPads = [];
  for (let i = 0; i < vEntries.length; i += 1) {
    if (i > 0) {
      const prevTrans = tEntries[i - 1];
      if (prevTrans && FADE_TRANSITIONS.has(prevTrans.type)) {
        vConcatPads.push(`[v_left_${i}]`);
      }
    }
    vConcatPads.push(`[v_body_${i}]`);
    if (i < vEntries.length - 1) {
      const nextTrans = tEntries[i];
      if (nextTrans && nextTrans.type === 'transform') {
        filterLines.push(
          `[v_right_${i}][v_left_${i + 1}]blend=all_expr='(A+B)/2',setpts=PTS-STARTPTS[vtrans_${i}]`
        );
        vConcatPads.push(`[vtrans_${i}]`);
      } else if (nextTrans && FADE_TRANSITIONS.has(nextTrans.type)) {
        const fadeColor = nextTrans.type === 'fade_white' ? 'white' : 'black';
        filterLines.push(
          `color=c=${fadeColor}:s=${outW}x${outH}:r=${outFps}:d=0.1,trim=start_frame=0:end_frame=${fpsMult},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vcenter_${i}]`
        );
        vConcatPads.push(`[v_right_${i}]`, `[vcenter_${i}]`);
      } else if (nextTrans && OVERLAP_TRANSITIONS.has(nextTrans.type)) {
        const nFrames = nextTrans.rampFrames * fpsMult;
        const durSec = (nFrames / outFps).toFixed(6);
        const ntType = nextTrans.type;
        if (SLIDE_TRANSITIONS.has(ntType) || WHIP_TRANSITIONS.has(ntType)) {
          const d1 = nFrames + 1;
          const easeExpr = `if(lt((n+1)/${d1},0.5),4*pow((n+1)/${d1},3),1-pow(-2*(n+1)/${d1}+2,3)/2)`;
          const isWhip = WHIP_TRANSITIONS.has(ntType);
          const baseDir = isWhip ? ntType.replace('whip_', 'slide_') : ntType;
          const blurTail = isWhip
            ? baseDir === 'slide_left' || baseDir === 'slide_right'
              ? `,avgblur=sizeX=${Math.max(6, Math.min(48, Math.floor(outW / 48)))}:sizeY=1`
              : `,avgblur=sizeX=1:sizeY=${Math.max(6, Math.min(48, Math.floor(outH / 32)))}`
            : '';
          if (baseDir === 'slide_left') {
            filterLines.push(
              `[v_right_${i}][v_left_${i + 1}]hstack=inputs=2,crop=w=${outW}:h=${outH}:x='trunc(${outW}*(${easeExpr})/2)*2':y=0${blurTail},setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
            );
          } else if (baseDir === 'slide_right') {
            filterLines.push(
              `[v_left_${i + 1}][v_right_${i}]hstack=inputs=2,crop=w=${outW}:h=${outH}:x='trunc(${outW}*(1-(${easeExpr}))/2)*2':y=0${blurTail},setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
            );
          } else if (baseDir === 'slide_up') {
            filterLines.push(
              `[v_right_${i}][v_left_${i + 1}]vstack=inputs=2,crop=w=${outW}:h=${outH}:x=0:y='trunc(${outH}*(${easeExpr})/2)*2'${blurTail},setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
            );
          } else {
            filterLines.push(
              `[v_left_${i + 1}][v_right_${i}]vstack=inputs=2,crop=w=${outW}:h=${outH}:x=0:y='trunc(${outH}*(1-(${easeExpr}))/2)*2'${blurTail},setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
            );
          }
        } else if (ntType === 'zoom_in') {
          filterLines.push(
            `[v_right_${i}][v_left_${i + 1}]xfade=transition=zoomin:duration=${durSec}:offset=0,` +
            `tpad=stop_mode=clone:stop=2,fps=${outFps},trim=start_frame=0:end_frame=${nFrames},` +
            `setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
          );
        } else if (ntType === 'zoom_out') {
          filterLines.push(`[v_left_${i + 1}]reverse,setpts=PTS-STARTPTS[vz_b_${i}]`);
          filterLines.push(`[v_right_${i}]reverse,setpts=PTS-STARTPTS[vz_a_${i}]`);
          filterLines.push(
            `[vz_b_${i}][vz_a_${i}]xfade=transition=zoomin:duration=${durSec}:offset=0,` +
            `tpad=stop_mode=clone:stop=2,fps=${outFps},trim=start_frame=0:end_frame=${nFrames},` +
            `reverse,setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
          );
        } else if (ntType === 'glitch') {
          const sx = Math.max(6, Math.floor(outW / 120));
          const sy = Math.max(2, Math.floor(outH / 320));
          filterLines.push(
            `[v_right_${i}][v_left_${i + 1}]xfade=transition=hlslice:duration=${durSec}:offset=0,` +
            `tpad=stop_mode=clone:stop=2,fps=${outFps},trim=start_frame=0:end_frame=${nFrames},` +
            `setpts=PTS-STARTPTS,format=gbrp,rgbashift=rh=-${sx}:bh=${sx}:rv=${sy}:bv=-${sy},` +
            `noise=alls=18:allf=t+u,eq=contrast=1.15:saturation=1.22,format=yuv420p[vtrans_${i}]`
          );
        } else {
          const xfName = XFADE_TRANSITIONS_MAP[ntType] || 'fade';
          filterLines.push(
            `[v_right_${i}][v_left_${i + 1}]xfade=transition=${xfName}:duration=${durSec}:offset=0,` +
            `tpad=stop_mode=clone:stop=2,fps=${outFps},trim=start_frame=0:end_frame=${nFrames},` +
            `setpts=PTS-STARTPTS,format=yuv420p[vtrans_${i}]`
          );
        }
        vConcatPads.push(`[vtrans_${i}]`);
      } else if (nextTrans && nextTrans.type === 'fast_forward') {
        const halfOut = nextTrans.rampFrames * fpsMult;
        filterLines.push(
          `[v_right_${i}]tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,fps=${outFps},trim=start_frame=0:end_frame=${halfOut},setpts=PTS-STARTPTS[vff_a_${i}]`
        );
        filterLines.push(
          `[v_left_${i + 1}]tmix=frames=3:weights='1 2 1',setpts=0.25*PTS,fps=${outFps},trim=start_frame=0:end_frame=${halfOut},setpts=PTS-STARTPTS[vff_b_${i}]`
        );
        vConcatPads.push(`[vff_a_${i}]`, `[vff_b_${i}]`);
      } else if (nextTrans && nextTrans.type === 'fast_backward') {
        vConcatPads.push(`[v_fb_${i}]`);
      } else if (nextTrans && nextTrans.type === 'ai_morph') {
        const bPad = nextVideoPad(nextTrans.bridgeInputIdx);
        const bridgeFramesOut = nextTrans.rampFrames * fpsMult;
        filterLines.push(
          `${bPad}fps=${outFps},scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease,` +
          `pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p,` +
          `tpad=stop_mode=clone:stop=2,trim=start_frame=0:end_frame=${bridgeFramesOut},` +
          `setpts=PTS-STARTPTS[vbridge_${i}]`
        );
        vConcatPads.push(`[vbridge_${i}]`);
      }
    }
  }

  const filterByOp = {};
  for (const k of ALLOWED_VIDEO_FILTERS) filterByOp[k] = new Map();
  const blurIoSegments = [];
  for (const flt of localFilters) {
    if (!ALLOWED_VIDEO_FILTERS.has(flt.type)) continue;
    const op = Number.isFinite(flt.opacity) ? flt.opacity : 100;
    if (op <= 0) continue;
    const sF = Math.max(0, flt.startFrame);
    const eF = Math.min(chunkDurationFrames, flt.endFrame);
    if (eF <= sF) continue;
    const t0 = sF / FPS;
    const t1 = Math.max(t0 + 0.001, (eF - 0.05) / FPS);
    const segExpr = `between(t,${t0.toFixed(6)},${t1.toFixed(6)})`;
    if (flt.type === 'blur_io') {
      const origSf = flt.origStartFrame !== undefined ? flt.origStartFrame : sF;
      const origDf = Math.max(1, flt.origDurationFrames !== undefined ? flt.origDurationFrames : eF - sF);
      blurIoSegments.push({ op, segExpr, tOrig0: origSf / FPS, origDur: origDf / FPS });
    } else {
      if (!filterByOp[flt.type].has(op)) filterByOp[flt.type].set(op, []);
      filterByOp[flt.type].get(op).push(segExpr);
    }
  }
  const hasAnyFilter =
    blurIoSegments.length > 0 || Object.values(filterByOp).some((m) => m.size > 0);
  const hasAnyText = txtEntries.length > 0;
  const vConcatOut = hasAnyFilter || hasAnyText ? '[vout_raw]' : '[vout]';

  if (vConcatPads.length === 1) {
    filterLines.push(`${vConcatPads[0]}null${vConcatOut}`);
  } else {
    filterLines.push(`${vConcatPads.join('')}concat=n=${vConcatPads.length}:v=1:a=0${vConcatOut}`);
  }

  const fxStages = [];
  if (hasAnyFilter) {
    const fxChain = [];
    for (const [op, exprs] of filterByOp.sepia.entries()) {
      const expr = exprs.join('+');
      if (op === 100) {
        fxChain.push(`colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131:0:enable='${expr}'`);
      } else {
        const p = op / 100;
        const rr = (1 - p + 0.393 * p).toFixed(3);
        const rg = (0.769 * p).toFixed(3);
        const rb = (0.189 * p).toFixed(3);
        const gr = (0.349 * p).toFixed(3);
        const gg = (1 - p + 0.686 * p).toFixed(3);
        const gb = (0.168 * p).toFixed(3);
        const br = (0.272 * p).toFixed(3);
        const bg = (0.534 * p).toFixed(3);
        const bb = (1 - p + 0.131 * p).toFixed(3);
        fxChain.push(`colorchannelmixer=${rr}:${rg}:${rb}:0:${gr}:${gg}:${gb}:0:${br}:${bg}:${bb}:0:enable='${expr}'`);
      }
    }
    for (const [op, exprs] of filterByOp.bw.entries()) {
      const expr = exprs.join('+');
      if (op === 100) {
        fxChain.push(`hue=s=0:enable='${expr}'`);
      } else {
        fxChain.push(`hue=s=${Math.max(0, 1 - op / 100).toFixed(2)}:enable='${expr}'`);
      }
    }
    for (const [op, exprs] of filterByOp.fog.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      if (op === 100) {
        fxChain.push(`eq=brightness=0.08:contrast=0.76:saturation=0.68:enable='${expr}'`);
      } else {
        fxChain.push(
          `eq=brightness=${(0.08 * p).toFixed(4)}:contrast=${(1 - 0.24 * p).toFixed(4)}:saturation=${(1 - 0.32 * p).toFixed(4)}:enable='${expr}'`
        );
      }
    }
    for (const [op, exprs] of filterByOp.vignette.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      fxChain.push(`vignette=angle=${(0.25 + 0.70 * p).toFixed(3)}:mode=forward:enable='${expr}'`);
    }
    for (const [op, exprs] of filterByOp.film_grain.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      fxChain.push(`noise=alls=${Math.max(2, Math.round(24 * p))}:allf=t+u:enable='${expr}'`);
    }
    for (const [op, exprs] of filterByOp.blur.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      const sigma = Math.max(0.8, 12.0 * p * (outW / 1920.0));
      fxChain.push(`gblur=sigma=${sigma.toFixed(2)}:steps=2:enable='${expr}'`);
    }
    for (const [op, exprs] of filterByOp.chromatic.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      const dx = Math.max(2, Math.round((outW / 140.0) * p));
      const dy = Math.max(1, Math.round((outH / 360.0) * p));
      fxChain.push(`format=gbrp,rgbashift=rh=-${dx}:bh=${dx}:rv=${dy}:bv=-${dy}:enable='${expr}',format=yuv420p`);
    }
    for (const [op, exprs] of filterByOp.retro_dv.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      const dvDx = Math.max(1, Math.round((outW / 380.0) * p));
      fxChain.push(
        `format=gbrp,rgbashift=rh=-${dvDx}:bh=${dvDx}:enable='${expr}',format=yuv420p,` +
        `eq=contrast=${(1 + 0.12 * p).toFixed(3)}:saturation=${(1 + 0.14 * p).toFixed(3)}:gamma_r=${(1 + 0.08 * p).toFixed(3)}:gamma_b=${(1 - 0.06 * p).toFixed(3)}:enable='${expr}',` +
        `unsharp=5:5:${(0.80 * p).toFixed(2)}:3:3:0.0:enable='${expr}',` +
        `noise=alls=${Math.max(2, Math.round(11 * p))}:allf=t+u:enable='${expr}',` +
        `vignette=angle=${(0.32 * p).toFixed(3)}:enable='${expr}'`
      );
    }
    for (const [op, exprs] of filterByOp.strobe.entries()) {
      const expr = exprs.join('+');
      const p = op / 100;
      fxChain.push(
        `eq=eval=frame:brightness='${(0.55 * p).toFixed(3)}*pow(max(0,sin(2*PI*t*4)),4)':` +
        `contrast='1+${(0.25 * p).toFixed(3)}*pow(max(0,sin(2*PI*t*4)),4)':enable='${expr}'`
      );
    }

    if (fxChain.length > 0) {
      const chainStr = fxChain.join(',');
      fxStages.push((inp, outp) => filterLines.push(`[${inp}]${chainStr},format=yuv420p[${outp}]`));
    }

    Array.from(filterByOp.fog.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      const veilPad = k === 0 ? 'v_fog_veil' : `v_fog_veil_${k}`;
      const alphaExpr =
        op === 100
          ? `clip(255*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,165)`
          : `clip(255*${p.toFixed(4)}*(0.14+0.34*min(1,hypot((X/W-0.5)*2,(Y/H-0.38)*2))+0.32*pow(Y/H,1.6)),0,${Math.max(1, Math.round(165 * p))})`;
      fxStages.push((inp, outp) => {
        filterLines.push(
          `color=c=black@0.0:s=160x90:r=${outFps}:d=0.1,format=rgba,` +
          `geq=r='220':g='232':b='244':a='${alphaExpr}',` +
          `trim=start_frame=0:end_frame=1,scale=${outW}:${outH}:flags=bilinear,setsar=1[${veilPad}]`
        );
        filterLines.push(`[${inp}][${veilPad}]overlay=0:0:repeatlast=1:enable='${expr}',format=yuv420p[${outp}]`);
      });
    });

    Array.from(filterByOp.halo.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      const sigma = Math.max(4.0, 22.0 * (outW / 1920.0));
      fxStages.push((inp, outp) => {
        const bp = `vfx_hb_${k}`;
        const hp = `vfx_hh_${k}`;
        const gp = `vfx_hg_${k}`;
        filterLines.push(`[${inp}]split=2[${bp}][${hp}]`);
        filterLines.push(
          `[${hp}]lutyuv=y='if(gt(val,165),(val-165)*2.4,0)':u=128:v=128:enable='${expr}',` +
          `gblur=sigma=${sigma.toFixed(2)}:steps=2:enable='${expr}'[${gp}]`
        );
        filterLines.push(
          `[${bp}][${gp}]blend=all_mode=screen:all_opacity=${(0.85 * p).toFixed(3)}:enable='${expr}',format=yuv420p[${outp}]`
        );
      });
    });

    Array.from(filterByOp.shake.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      const margin = Math.max(8, Math.floor(Math.round(outW * 0.035 * p) / 2) * 2);
      const amp = Math.max(2, margin - 2);
      const sw = outW + 2 * margin;
      const sh = outH + 2 * margin;
      fxStages.push((inp, outp) => {
        const bp = `vfx_skb_${k}`;
        const sp = `vfx_sks_${k}`;
        const cp = `vfx_skc_${k}`;
        filterLines.push(`[${inp}]split=2[${bp}][${sp}]`);
        filterLines.push(
          `[${sp}]scale=${sw}:${sh}:flags=bilinear,` +
          `crop=w=${outW}:h=${outH}:x='${margin}+${amp}*(0.65*sin(t*37)+0.35*cos(t*61))':` +
          `y='${margin}+${amp}*(0.65*cos(t*43)+0.35*sin(t*71))',setsar=1[${cp}]`
        );
        filterLines.push(`[${bp}][${cp}]overlay=0:0:enable='${expr}',format=yuv420p[${outp}]`);
      });
    });

    Array.from(filterByOp.vhs.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      const vdx = Math.max(2, Math.round((outW / 320.0) * p));
      const slA = Math.max(12, Math.round(95 * p));
      fxStages.push((inp, outp) => {
        const bp = `vfx_vb_${k}`;
        const sp = `vfx_vs_${k}`;
        const s1 = `vfx_v1_${k}`;
        const sl = `vfx_vsl_${k}`;
        const s2 = `vfx_v2_${k}`;
        filterLines.push(`[${inp}]split=2[${bp}][${sp}]`);
        filterLines.push(
          `[${sp}]eq=contrast=${(1 - 0.08 * p).toFixed(3)}:saturation=${(1 - 0.18 * p).toFixed(3)}:brightness=${(0.03 * p).toFixed(3)}:enable='${expr}',` +
          `format=gbrp,rgbashift=rh=-${vdx}:bh=${vdx}:rv=1:bv=-1:enable='${expr}',format=yuv420p,` +
          `noise=alls=${Math.max(4, Math.round(20 * p))}:allf=t+u:enable='${expr}'[${s1}]`
        );
        filterLines.push(
          `color=c=black@0.0:s=16x${outH}:r=${outFps}:d=0.1,format=rgba,` +
          `geq=r='0':g='0':b='0':a='if(eq(mod(Y,4),0),${slA},0)',` +
          `trim=start_frame=0:end_frame=1,scale=${outW}:${outH}:flags=neighbor,setsar=1[${sl}]`
        );
        filterLines.push(`[${s1}][${sl}]overlay=0:0:repeatlast=1[${s2}]`);
        filterLines.push(`[${bp}][${s2}]overlay=0:0:enable='${expr}',format=yuv420p[${outp}]`);
      });
    });

    blurIoSegments.forEach(({ op, segExpr, tOrig0, origDur }, k) => {
      const p = op / 100;
      const sigma = Math.max(1.0, 14.0 * p * (outW / 1920.0));
      fxStages.push((inp, outp) => {
        const oPad = `vfx_bio_o_${k}`;
        const bPad = `vfx_bio_b_${k}`;
        const gPad = `vfx_bio_g_${k}`;
        filterLines.push(`[${inp}]split=2[${oPad}][${bPad}]`);
        filterLines.push(`[${bPad}]gblur=sigma=${sigma.toFixed(2)}:steps=2:enable='${segExpr}'[${gPad}]`);
        filterLines.push(
          `[${oPad}][${gPad}]blend=all_expr='A*(1-sin(PI*clip((T-(${tOrig0.toFixed(6)}))/${origDur.toFixed(6)},0,1)))+` +
          `B*sin(PI*clip((T-(${tOrig0.toFixed(6)}))/${origDur.toFixed(6)},0,1))':enable='${segExpr}',format=yuv420p[${outp}]`
        );
      });
    });

    const loopFrames = 2 * outFps;
    Array.from(filterByOp.light_leak.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      const d1 = '((X/W-0.12-0.10*sin(PI*T))*(X/W-0.12-0.10*sin(PI*T))/0.09+(Y/H-0.45)*(Y/H-0.45)/0.35)';
      const d2 = '((X/W-0.88+0.08*cos(PI*T))*(X/W-0.88+0.08*cos(PI*T))/0.08+(Y/H-0.55)*(Y/H-0.55)/0.35)';
      fxStages.push((inp, outp) => {
        const llp = `vfx_ll_${k}`;
        filterLines.push(
          `color=c=black:s=96x54:r=${outFps}:d=2,format=gbrp,` +
          `geq=r='clip(255*(0.85*exp(-${d1})+0.55*exp(-${d2})),0,255)':` +
          `g='clip(255*(0.38*exp(-${d1})+0.18*exp(-${d2})),0,255)':` +
          `b='clip(255*(0.10*exp(-${d1})+0.45*exp(-${d2})),0,255)',` +
          `trim=start_frame=0:end_frame=${loopFrames},loop=loop=-1:size=${loopFrames}:start=0,` +
          `scale=${outW}:${outH}:flags=bilinear,setsar=1,format=yuv420p[${llp}]`
        );
        filterLines.push(
          `[${inp}][${llp}]blend=all_mode=screen:all_opacity=${(0.78 * p).toFixed(3)}:shortest=1:enable='${expr}',format=yuv420p[${outp}]`
        );
      });
    });

    Array.from(filterByOp.film_dust.entries()).forEach(([op, exprs], k) => {
      const expr = exprs.join('+');
      const p = op / 100;
      fxStages.push((inp, outp) => {
        const d1 = `vfx_fd1_${k}`;
        const d2 = `vfx_fd2_${k}`;
        const ds = `vfx_fds_${k}`;
        const dr = `vfx_fdr_${k}`;
        const dust = `vfx_fd_${k}`;
        filterLines.push(
          `color=c=black:s=320x180:r=${outFps}:d=2,format=gray,noise=alls=100:allf=t+u,split=2[${d1}][${d2}]`
        );
        filterLines.push(`[${d1}]lutyuv=y='if(gt(val,250),235,0)'[${ds}]`);
        filterLines.push(`[${d2}]lutyuv=y='if(gt(val,253),220,0)',avgblur=sizeX=1:sizeY=18[${dr}]`);
        filterLines.push(
          `[${ds}][${dr}]blend=all_mode=lighten,trim=start_frame=0:end_frame=${loopFrames},` +
          `loop=loop=-1:size=${loopFrames}:start=0,scale=${outW}:${outH}:flags=bilinear,setsar=1,format=yuv420p[${dust}]`
        );
        filterLines.push(
          `[${inp}][${dust}]blend=all_mode=screen:all_opacity=${(0.65 * p).toFixed(3)}:shortest=1:enable='${expr}',format=yuv420p[${outp}]`
        );
      });
    });

  }

  if (hasAnyFilter || hasAnyText) {
    const makeTextStage = (tc, idxT) => (inp, outp) => {
      const tInPad = nextVideoPad(tc.textInputIdx);
      const sF = Math.max(0, Math.round(tc.startFrame));
      const eF = Math.min(chunkDurationFrames, Math.round(tc.endFrame));
      const t0 = sF / FPS;
      const t1 = Math.max(t0 + 0.001, (eF - 0.05) / FPS);
      const origSF = tc.origStartFrame !== undefined ? Math.round(tc.origStartFrame) : sF;
      const origDF = Math.max(2, tc.origDurationFrames !== undefined ? Math.round(tc.origDurationFrames) : eF - sF);
      const to0 = origSF / FPS;
      const origDur = origDF / FPS;
      const skipSec = Math.max(0, -to0);
      const segDur = Math.max(0.04, (eF - sF) / FPS);
      const nOut = Math.max(1, Math.ceil(segDur * outFps));
      const loopCnt = Math.max(0, nOut - 1);
      const inSec = Math.min(origDur / 2, Math.max(0, Number(tc.animInFrames || 0) / FPS));
      const outSec = Math.min(origDur / 2, Math.max(0, Number(tc.animOutFrames || 0) / FPS));
      const animIn = String(tc.animIn || 'none');
      const animOut = String(tc.animOut || 'none');
      const tpl = String(tc.template || 'custom');
      const dimB = Math.max(0, Math.min(1, Number(tc.dimBackdrop || 0)));
      const enableExpr = `between(t,${t0.toFixed(6)},${t1.toFixed(6)})`;

      let basePad = inp;
      if (dimB > 0.005) {
        const dimPad = `vtxt_dim_${idxT}`;
        filterLines.push(`[${inp}]drawbox=c=black@${dimB.toFixed(3)}:t=fill:enable='${enableExpr}'[${dimPad}]`);
        basePad = dimPad;
      }

      if (tpl === 'credits_scroll') {
        const tr = `vtxt_r_${idxT}`;
        if (loopCnt > 0) {
          filterLines.push(`${tInPad}format=rgba,loop=loop=${loopCnt}:size=1:start=0,setpts=N/(${outFps}*TB)+${t0.toFixed(6)}/TB[${tr}]`);
        } else {
          filterLines.push(`${tInPad}format=rgba,setpts=PTS-STARTPTS+${t0.toFixed(6)}/TB[${tr}]`);
        }
        filterLines.push(`[${basePad}][${tr}]overlay=x=0:y='H-(H+h)*clip((t-(${to0.toFixed(6)}))/${origDur.toFixed(6)},0,1)':eof_action=pass:enable='${enableExpr}',format=yuv420p[${outp}]`);
        return;
      }

      if (isKineticTextOverlay(tc)) {
        const tr = `vtxt_r_${idxT}`;
        const trimStr = skipSec > 0.001 ? `trim=start=${skipSec.toFixed(6)}:duration=${segDur.toFixed(6)}` : `trim=duration=${segDur.toFixed(6)}`;
        filterLines.push(`${tInPad}fps=${outFps},format=rgba,${trimStr},setpts=PTS-STARTPTS+${t0.toFixed(6)}/TB[${tr}]`);
        filterLines.push(`[${basePad}][${tr}]overlay=x=0:y=0:eof_action=pass:enable='${enableExpr}',format=yuv420p[${outp}]`);
        return;
      }

      let curT = `vtxt_l0_${idxT}`;
      if (loopCnt > 0) {
        filterLines.push(`${tInPad}format=rgba,loop=loop=${loopCnt}:size=1:start=0,setpts=N/(${outFps}*TB)+${skipSec.toFixed(6)}/TB[${curT}]`);
      } else {
        filterLines.push(`${tInPad}format=rgba,setpts=PTS-STARTPTS+${skipSec.toFixed(6)}/TB[${curT}]`);
      }

      const hasIn = animIn !== 'none' && inSec > 0.001;
      const hasOut = animOut !== 'none' && outSec > 0.001;
      const dOutSt = Math.max(0, origDur - outSec);

      if ((hasIn && animIn === 'wipe') || (hasOut && animOut === 'wipe')) {
        const wt = [];
        const wEdge = [];
        if (hasIn && animIn === 'wipe') {
          wt.push(`(1-pow(1-clip(T/${inSec.toFixed(6)},0,1),3))`);
          wEdge.push(`lt(t,${inSec.toFixed(6)})`);
        }
        if (hasOut && animOut === 'wipe') {
          wt.push(`(1-pow(1-clip((${origDur.toFixed(6)}-T)/${outSec.toFixed(6)},0,1),3))`);
          wEdge.push(`gt(t,${dOutSt.toFixed(6)})`);
        }
        const wExpr = wt.length === 1 ? wt[0] : `min(${wt[0]},${wt[1]})`;
        const wEn = wEdge.join('+');
        const wc = `vtxt_wc_${idxT}`, wa = `vtxt_wa_${idxT}`, wm = `vtxt_wm_${idxT}`, wn = `vtxt_wn_${idxT}`;
        filterLines.push(`[${curT}]split=2[${wc}][${wa}]`);
        filterLines.push(`[${wa}]alphaextract,geq=lum='p(X,Y)*if(lte(X/W,${wExpr}),1,0)':enable='${wEn}'[${wm}]`);
        filterLines.push(`[${wc}][${wm}]alphamerge,format=rgba[${wn}]`);
        curT = wn;
      }

      if ((hasIn && animIn === 'blur_fade') || (hasOut && animOut === 'blur_fade')) {
        const bt = [];
        const bEdge = [];
        if (hasIn && animIn === 'blur_fade') {
          bt.push(`if(lt(T,${inSec.toFixed(6)}),pow(1-T/${inSec.toFixed(6)},3),0)`);
          bEdge.push(`lt(t,${inSec.toFixed(6)})`);
        }
        if (hasOut && animOut === 'blur_fade') {
          bt.push(`if(gt(T,${dOutSt.toFixed(6)}),pow(1-(${origDur.toFixed(6)}-T)/${outSec.toFixed(6)},3),0)`);
          bEdge.push(`gt(t,${dOutSt.toFixed(6)})`);
        }
        const bExpr = bt.length === 1 ? bt[0] : `max(${bt[0]},${bt[1]})`;
        const bEn = bEdge.join('+');
        const sigma = Math.max(2.0, 10.0 * (outW / 1920.0));
        const bc = `vtxt_bc_${idxT}`, bb = `vtxt_bb_${idxT}`, bg = `vtxt_bg_${idxT}`, bn = `vtxt_bn_${idxT}`;
        filterLines.push(`[${curT}]split=2[${bc}][${bb}]`);
        filterLines.push(`[${bb}]gblur=sigma=${sigma.toFixed(2)}:steps=2:enable='${bEn}'[${bg}]`);
        filterLines.push(`[${bc}][${bg}]blend=all_expr='A*(1-(${bExpr}))+B*(${bExpr})':enable='${bEn}',format=rgba[${bn}]`);
        curT = bn;
      }

      // Alpha fade MUST run before scale=eval=frame because fade rejects dynamic resolution changes.
      const fades = [];
      if (hasIn && animIn !== 'wipe' && animIn !== 'none') {
        const fdIn = animIn === 'fade' || animIn === 'blur_fade' ? inSec : Math.max(0.04, inSec * 0.65);
        fades.push(`fade=t=in:st=0:d=${fdIn.toFixed(6)}:alpha=1`);
      }
      if (hasOut && animOut !== 'wipe' && animOut !== 'none') {
        const fdOut = animOut === 'fade' || animOut === 'blur_fade' || animOut === 'pop' ? outSec : Math.max(0.04, outSec * 0.65);
        fades.push(`fade=t=out:st=${Math.max(0, origDur - fdOut).toFixed(6)}:d=${fdOut.toFixed(6)}:alpha=1`);
      }
      if (fades.length) {
        const fn = `vtxt_fd_${idxT}`;
        filterLines.push(`[${curT}]${fades.join(',')}[${fn}]`);
        curT = fn;
      }

      const scTerms = [];
      if (hasIn && ['zoom_in', 'zoom_out', 'pop'].includes(animIn)) {
        const pIn = `clip(t/${inSec.toFixed(6)},0,1)`;
        const eIn = `(1-pow(1-${pIn},3))`;
        if (animIn === 'zoom_in') scTerms.push(`if(lt(t,${inSec.toFixed(6)}),0.8+0.2*${eIn},1)`);
        else if (animIn === 'zoom_out') scTerms.push(`if(lt(t,${inSec.toFixed(6)}),1.24-0.24*${eIn},1)`);
        else scTerms.push(`if(lt(t,${inSec.toFixed(6)}),max(0.05,min(1.12,1+2.70158*pow(${pIn}-1,3)+1.70158*pow(${pIn}-1,2))),1)`);
      }
      if (hasOut && ['zoom_in', 'zoom_out', 'pop'].includes(animOut)) {
        const pOut = `clip((${origDur.toFixed(6)}-t)/${outSec.toFixed(6)},0,1)`;
        const eOut = `(1-pow(1-${pOut},3))`;
        if (animOut === 'zoom_in') scTerms.push(`if(gt(t,${dOutSt.toFixed(6)}),1.2-0.2*${eOut},1)`);
        else if (animOut === 'zoom_out') scTerms.push(`if(gt(t,${dOutSt.toFixed(6)}),0.8+0.2*${eOut},1)`);
        else scTerms.push(`if(gt(t,${dOutSt.toFixed(6)}),max(0.05,pow(${pOut},3)),1)`);
      }
      const scExpr = scTerms.length ? scTerms.join('*') : null;
      if (scExpr) {
        const sn = `vtxt_sc_${idxT}`;
        filterLines.push(`[${curT}]scale=w='max(2,trunc(iw*(${scExpr})/2)*2)':h='max(2,trunc(ih*(${scExpr})/2)*2)':eval=frame,format=rgba[${sn}]`);
        curT = sn;
      }

      const tr = `vtxt_r_${idxT}`;
      filterLines.push(`[${curT}]setpts=PTS-STARTPTS+${t0.toFixed(6)}/TB[${tr}]`);

      const lt = `(t-(${to0.toFixed(6)}))`;
      const xt = [], yt = [];
      if (hasIn && ['slide_left', 'slide_right', 'slide_up', 'slide_down'].includes(animIn)) {
        const eI = `(1-pow(1-clip(${lt}/${inSec.toFixed(6)},0,1),3))`;
        if (animIn === 'slide_left') xt.push(`if(lt(${lt},${inSec.toFixed(6)}),(1-${eI})*W*0.24,0)`);
        else if (animIn === 'slide_right') xt.push(`if(lt(${lt},${inSec.toFixed(6)}),-(1-${eI})*W*0.24,0)`);
        else if (animIn === 'slide_up') yt.push(`if(lt(${lt},${inSec.toFixed(6)}),(1-${eI})*H*0.18,0)`);
        else if (animIn === 'slide_down') yt.push(`if(lt(${lt},${inSec.toFixed(6)}),-(1-${eI})*H*0.18,0)`);
      }
      if (hasOut && ['slide_left', 'slide_right', 'slide_up', 'slide_down'].includes(animOut)) {
        const eO = `(1-pow(1-clip((${origDur.toFixed(6)}-${lt})/${outSec.toFixed(6)},0,1),3))`;
        if (animOut === 'slide_left') xt.push(`if(gt(${lt},${dOutSt.toFixed(6)}),-(1-${eO})*W*0.24,0)`);
        else if (animOut === 'slide_right') xt.push(`if(gt(${lt},${dOutSt.toFixed(6)}),(1-${eO})*W*0.24,0)`);
        else if (animOut === 'slide_up') yt.push(`if(gt(${lt},${dOutSt.toFixed(6)}),-(1-${eO})*H*0.18,0)`);
        else if (animOut === 'slide_down') yt.push(`if(gt(${lt},${dOutSt.toFixed(6)}),(1-${eO})*H*0.18,0)`);
      }
      const xExpr = (scExpr ? '(W-w)/2' : '0') + (xt.length ? '+' + xt.join('+') : '');
      const yExpr = (scExpr ? '(H-h)/2' : '0') + (yt.length ? '+' + yt.join('+') : '');
      filterLines.push(`[${basePad}][${tr}]overlay=x='${xExpr}':y='${yExpr}':eof_action=pass:enable='${enableExpr}',format=yuv420p[${outp}]`);
    };

    const underTextStages = [];
    const aboveTextStages = [];
    txtEntries.forEach((tc, idxT) => {
      if (tc.layer === 'under_fx') underTextStages.push(makeTextStage(tc, idxT));
      else aboveTextStages.push(makeTextStage(tc, idxT));
    });
    const allStages = [...underTextStages, ...fxStages, ...aboveTextStages];
    let curPad = 'vout_raw';
    allStages.forEach((fnStage, idxS) => {
      const nxtPad = idxS === allStages.length - 1 ? 'vout' : `vfx_s_${idxS}`;
      fnStage(curPad, nxtPad);
      curPad = nxtPad;
    });
  }

  const aSegPads = [];
  aEntries.forEach((aj, j) => {
    const idx = aj.audioInputIdx;
    const inPad = nextAudioPad(idx);
    const outPad = `[aseg_${j}]`;

    const startSample = Math.round((aj.inFrame / FPS) * SAMPLE_RATE);
    const endSample = Math.max(startSample + 1, Math.round((aj.outFrame / FPS) * SAMPLE_RATE));
    const speed = Number.isFinite(Number(aj.speed)) && Number(aj.speed) > 0 ? Number(aj.speed) : 1;
    const clipDurSec = (aj.outFrame - aj.inFrame) / (FPS * speed);

    const fadeIn = Math.min(aj.fadeInSec, clipDurSec);
    const fadeOut = Math.min(aj.fadeOutSec, Math.max(0, clipDurSec - fadeIn));
    const rawStartFrame = aj.localStartFrame !== undefined ? aj.localStartFrame : aj.timelineStartFrame || 0;

    const preParts = [
      `aresample=${SAMPLE_RATE}`,
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      `atrim=start_sample=${startSample}:end_sample=${endSample}`,
      'asetpts=PTS-STARTPTS',
    ];
    if (aj.mirrored) preParts.push('pan=stereo|c0=c1|c1=c0');
    if (aj.reversed) preParts.push('areverse', 'asetpts=PTS-STARTPTS');
    if (Math.abs(speed - 1) > 1e-4) {
      const atempoChain = buildAtempoChain(speed);
      if (atempoChain) preParts.push(atempoChain);
    }
    const postParts = [];
    if (Math.abs(aj.volume - 1) > 1e-4) {
      postParts.push(`volume=${aj.volume.toFixed(3)}`);
    }
    if (fadeIn > 0.001) {
      postParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    }
    if (fadeOut > 0.001) {
      const fadeOutStart = Math.max(0, clipDurSec - fadeOut);
      postParts.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    if (rawStartFrame < 0) {
      const skipSamples = (-rawStartFrame) * samplesPerFrame;
      postParts.push(`atrim=start_sample=${skipSamples}`, 'asetpts=PTS-STARTPTS');
    } else if (rawStartFrame > 0) {
      if (mode === 'cache_chunk_mov') {
        const delaySamples = rawStartFrame * samplesPerFrame;
        if (delaySamples > 0) postParts.push(`adelay=${delaySamples}S|${delaySamples}S`);
      } else {
        const delayMs = Math.max(0, Math.round((rawStartFrame / FPS) * 1000));
        if (delayMs > 0) postParts.push(`adelay=${delayMs}|${delayMs}`);
      }
    }
    if (aj.ffBounds && typeof aj.ffBounds === 'object') {
      const muteExprs = [];
      const mbF = aj.ffBounds.muteBeforeFrame;
      const maF = aj.ffBounds.muteAfterFrame;
      if (mbF !== null && mbF !== undefined && mbF > 0) {
        muteExprs.push(`lt(t,${Math.max(0, (mbF - 0.05) / FPS).toFixed(6)})`);
      }
      if (maF !== null && maF !== undefined) {
        muteExprs.push(`gte(t,${Math.max(0, (maF - 0.05) / FPS).toFixed(6)})`);
      }
      if (muteExprs.length > 0) postParts.push(`volume=0:enable='${muteExprs.join('+')}'`);
    }
    appendAudioFxFilterChain(inPad, preParts, normalizeAudioFxList(aj.audioFx), postParts, outPad, `afxseg_${j}`, filterLines);
    aSegPads.push(outPad);
  });

  let hasOutputAudio = false;
  if (mode === 'cache_chunk_mov') {
    if (projectHasAudio) {
      hasOutputAudio = true;
      if (aSegPads.length > 1) {
        filterLines.push(
          `${aSegPads.join('')}amix=inputs=${aSegPads.length}:duration=longest:dropout_transition=0:normalize=0,` +
          `alimiter=limit=0.98:level=disabled,apad=whole_len=${chunkSamples},atrim=start_sample=0:end_sample=${chunkSamples},asetpts=PTS-STARTPTS[aout]`
        );
      } else if (aSegPads.length === 1) {
        filterLines.push(
          `${aSegPads[0]}alimiter=limit=0.98:level=disabled,apad=whole_len=${chunkSamples},atrim=start_sample=0:end_sample=${chunkSamples},asetpts=PTS-STARTPTS[aout]`
        );
      } else {
        filterLines.push(
          `anullsrc=r=${SAMPLE_RATE}:cl=stereo,atrim=start_sample=0:end_sample=${chunkSamples},asetpts=PTS-STARTPTS[aout]`
        );
      }
    }
  } else if (aSegPads.length > 1) {
    hasOutputAudio = true;
    filterLines.push(
      `${aSegPads.join('')}amix=inputs=${aSegPads.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.98:level=disabled,atrim=0:${chunkSeconds.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
    );
  } else if (aSegPads.length === 1) {
    hasOutputAudio = true;
    filterLines.push(
      `${aSegPads[0]}alimiter=limit=0.98:level=disabled,atrim=0:${chunkSeconds.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
    );
  }

  const filterComplex = filterLines.join(';');
  const inputArgs = ['-y', '-hide_banner'];
  for (const inp of uniqueInputs) {
    if (inp.isImage) {
      inputArgs.push('-loop', '1', '-framerate', String(outFps), '-t', Math.max(0.1, inp.imageDurSec).toFixed(6), '-i', inp.path);
    } else {
      inputArgs.push('-i', inp.path);
    }
  }

  const tailArgs = ['-map', '[vout]'];
  if (mode === 'cache_chunk_mov') {
    if (hasOutputAudio) {
      tailArgs.push('-map', '[aout]', '-c:a', 'pcm_s16le', '-ar', String(SAMPLE_RATE), '-ac', '2');
    } else {
      tailArgs.push('-an');
    }
    tailArgs.push(
      ...videoCodecArgs,
      '-pix_fmt', 'yuv420p',
      '-r', String(outFps),
      '-video_track_timescale', String(outFps * 1000),
      '-t', chunkSeconds.toFixed(6)
    );
  } else {
    if (hasOutputAudio) {
      tailArgs.push('-map', '[aout]', '-c:a', 'aac', '-ar', String(SAMPLE_RATE), '-ac', '2', '-b:a', audioBitrate);
    } else {
      tailArgs.push('-an');
    }
    tailArgs.push(
      ...videoCodecArgs,
      '-pix_fmt', 'yuv420p',
      '-r', String(outFps),
      '-t', chunkSeconds.toFixed(6),
      '-movflags', '+faststart'
    );
  }

  return {
    inputArgs,
    filterComplex,
    tailArgs,
    hasOutputAudio,
    durationSeconds: chunkSeconds,
  };
}

const EXPORT_CHUNKS_MANIFEST_FILE = 'chunks_manifest.json';
const EXPORTS_META_FILE = '.exports_meta.json';

function exportChunkProfileKey(outW, outH, outFps, codec) {
  return `${Math.round(Number(outW) || 0)}x${Math.round(Number(outH) || 0)}@${Math.round(Number(outFps) || 0)}:${String(codec || 'h264').toLowerCase()}`;
}

function readExportChunksManifest(chunksDir) {
  const p = path.join(chunksDir, EXPORT_CHUNKS_MANIFEST_FILE);
  if (!fs.existsSync(p)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  return {};
}

function writeExportChunksManifest(chunksDir, manifest) {
  fs.mkdirSync(chunksDir, { recursive: true });
  const p = path.join(chunksDir, EXPORT_CHUNKS_MANIFEST_FILE);
  const tmp = path.join(chunksDir, `.tmp_chunks_manifest_${crypto.randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function recordChunkAndPruneOldSegment(chunksDir, chunkInfo, activePlanHashes) {
  if (!chunksDir || !chunkInfo || !chunkInfo.filename) return 0;
  const fname = String(chunkInfo.filename);
  if (!fname.startsWith('chunk_') || !fname.endsWith('.mov')) return 0;
  const activeSet = new Set(Array.from(activePlanHashes || []).map(String));
  const targetSeg = chunkInfo.segmentIndex;
  const targetProfile = exportChunkProfileKey(chunkInfo.outW, chunkInfo.outH, chunkInfo.outFps, chunkInfo.codec);
  let pruned = 0;
  const chunksReal = fs.existsSync(chunksDir) ? fs.realpathSync(chunksDir) : path.resolve(chunksDir);
  const manifest = readExportChunksManifest(chunksDir);
  manifest[fname] = chunkInfo;
  for (const oldFname of Object.keys(manifest)) {
    if (oldFname === fname) continue;
    const oldEntry = manifest[oldFname] || {};
    const oldPath = path.join(chunksReal, path.basename(oldFname));
    let lst;
    try { lst = fs.lstatSync(oldPath); } catch { delete manifest[oldFname]; continue; }
    if (lst.isSymbolicLink() || !lst.isFile()) { delete manifest[oldFname]; continue; }
    if (oldEntry.hash && activeSet.has(String(oldEntry.hash))) continue;
    const oldProfile = exportChunkProfileKey(oldEntry.outW, oldEntry.outH, oldEntry.outFps, oldEntry.codec);
    if (targetSeg !== null && targetSeg !== undefined && oldEntry.segmentIndex === targetSeg && oldProfile === targetProfile) {
      try {
        const rp = fs.realpathSync(oldPath);
        if (rp.startsWith(chunksReal + path.sep)) {
          fs.unlinkSync(rp);
          pruned += 1;
        }
      } catch {}
      delete manifest[oldFname];
    }
  }
  try { writeExportChunksManifest(chunksDir, manifest); } catch {}
  return pruned;
}

function pruneObsoleteTailChunks(chunksDir, chunkCount, profile, activePlanHashes) {
  if (!chunksDir) return 0;
  const activeSet = new Set(Array.from(activePlanHashes || []).map(String));
  const targetProfile = exportChunkProfileKey(profile.outW, profile.outH, profile.outFps, profile.codec);
  let pruned = 0;
  const chunksReal = fs.existsSync(chunksDir) ? fs.realpathSync(chunksDir) : path.resolve(chunksDir);
  const manifest = readExportChunksManifest(chunksDir);
  let dirty = false;
  for (const oldFname of Object.keys(manifest)) {
    const oldEntry = manifest[oldFname] || {};
    const oldPath = path.join(chunksReal, path.basename(oldFname));
    let lst;
    try { lst = fs.lstatSync(oldPath); } catch { delete manifest[oldFname]; dirty = true; continue; }
    if (lst.isSymbolicLink() || !lst.isFile()) { delete manifest[oldFname]; dirty = true; continue; }
    if (oldEntry.hash && activeSet.has(String(oldEntry.hash))) continue;
    const oldProfile = exportChunkProfileKey(oldEntry.outW, oldEntry.outH, oldEntry.outFps, oldEntry.codec);
    if (Number.isInteger(oldEntry.segmentIndex) && oldEntry.segmentIndex >= Number(chunkCount) && oldProfile === targetProfile) {
      try {
        const rp = fs.realpathSync(oldPath);
        if (rp.startsWith(chunksReal + path.sep)) {
          fs.unlinkSync(rp);
          pruned += 1;
        }
      } catch {}
      delete manifest[oldFname];
      dirty = true;
    }
  }
  if (dirty) {
    try { writeExportChunksManifest(chunksDir, manifest); } catch {}
  }
  return pruned;
}

function pruneManifestDeletedFiles(chunksDir, deletedBasenames) {
  if (!chunksDir || !Array.isArray(deletedBasenames) || deletedBasenames.length === 0) return;
  const bset = new Set(deletedBasenames.map((x) => path.basename(String(x || ''))));
  const manifest = readExportChunksManifest(chunksDir);
  let changed = false;
  for (const k of Object.keys(manifest)) {
    if (bset.has(k)) { delete manifest[k]; changed = true; }
  }
  if (changed) {
    try { writeExportChunksManifest(chunksDir, manifest); } catch {}
  }
}

function parseProbeFpsStr(rateStr) {
  const raw = String(rateStr || '').trim();
  if (!raw || raw === '0/0' || raw === 'N/A') return 0;
  if (raw.includes('/')) {
    const [n, d] = raw.split('/', 2);
    const nf = Number(n) || 0;
    const df = Number(d) || 0;
    return df > 0 ? nf / df : 0;
  }
  return Number(raw) || 0;
}

function probeExportVideoMeta(filePath) {
  const meta = { timelineFrames24: 0, videoFrames: 0, fps: 24, width: 0, height: 0, codec: 'h264', durationSec: 0 };
  if (!ffprobePath || !filePath || !fs.existsSync(filePath)) return meta;
  try {
    const out = execFileSync(ffprobePath, [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=nb_frames,r_frame_rate,avg_frame_rate,width,height,codec_name,duration',
      '-show_entries', 'format=duration',
      '-of', 'json',
      filePath,
    ], { encoding: 'utf8', timeout: 20000 });
    const data = JSON.parse(out || '{}');
    const vs = Array.isArray(data.streams) && data.streams[0] ? data.streams[0] : {};
    const fmt = data.format && typeof data.format === 'object' ? data.format : {};
    const fpsRaw = parseProbeFpsStr(vs.r_frame_rate) || parseProbeFpsStr(vs.avg_frame_rate);
    const fps = (fpsRaw >= 47 && fpsRaw <= 49) ? 48 : (fpsRaw >= 23 && fpsRaw <= 25) ? 24 : (fpsRaw > 0 ? Math.max(1, Math.round(fpsRaw)) : 24);
    const width = Math.max(0, Math.round(Number(vs.width) || 0));
    const height = Math.max(0, Math.round(Number(vs.height) || 0));
    const cname = String(vs.codec_name || '').toLowerCase();
    const codec = (cname.includes('hevc') || cname.includes('265')) ? 'h265' : 'h264';
    const durSec = Math.max(0, Number(vs.duration) || Number(fmt.duration) || 0);
    const nb = /^\d+$/.test(String(vs.nb_frames || '').trim()) ? Number(vs.nb_frames) : 0;
    const videoFrames = nb > 0 ? nb : (durSec > 0 ? Math.max(0, Math.round(durSec * fps)) : 0);
    const timelineFrames24 = (fps >= 47 && fps <= 49) ? Math.round(videoFrames / 2) : (fps >= 23 && fps <= 25) ? videoFrames : Math.max(0, Math.round(durSec * FPS));
    return { timelineFrames24, videoFrames, fps, width, height, codec, durationSec: Number(durSec.toFixed(3)) };
  } catch {
    return meta;
  }
}

function readExportsMeta(exportsDir) {
  const p = path.join(exportsDir, EXPORTS_META_FILE);
  if (!fs.existsSync(p)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  return {};
}

function writeExportsMeta(exportsDir, metaMap) {
  fs.mkdirSync(exportsDir, { recursive: true });
  const p = path.join(exportsDir, EXPORTS_META_FILE);
  const tmp = path.join(exportsDir, `.tmp_exports_meta_${crypto.randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(tmp, JSON.stringify(metaMap, null, 2), 'utf8');
  fs.renameSync(tmp, p);
}

function recordExportMeta(exportsDir, filename, metaFields) {
  if (!exportsDir || !filename) return;
  const fname = path.basename(filename);
  let st;
  try { st = fs.statSync(path.join(exportsDir, fname)); } catch { return; }
  const map = readExportsMeta(exportsDir);
  map[fname] = { ...(metaFields || {}), size: st.size, mtimeMs: Math.round(st.mtimeMs) };
  try { writeExportsMeta(exportsDir, map); } catch {}
}

function deleteExportMeta(exportsDir, filenames) {
  if (!exportsDir || !Array.isArray(filenames) || filenames.length === 0) return;
  const bset = new Set(filenames.map((x) => path.basename(String(x || ''))));
  const map = readExportsMeta(exportsDir);
  let changed = false;
  for (const k of Object.keys(map)) {
    if (bset.has(k)) { delete map[k]; changed = true; }
  }
  if (changed) {
    try { writeExportsMeta(exportsDir, map); } catch {}
  }
}

function getOrProbeExportMeta(exportsDir, filename, st) {
  const fname = path.basename(filename);
  const mtimeMs = Math.round(st.mtimeMs);
  const map = readExportsMeta(exportsDir);
  const cached = map[fname];
  if (cached && Number(cached.size) === st.size && Math.round(Number(cached.mtimeMs) || -1) === mtimeMs && Number(cached.timelineFrames24) > 0) {
    return cached;
  }
  const probed = probeExportVideoMeta(path.join(exportsDir, fname));
  recordExportMeta(exportsDir, fname, probed);
  return { ...probed, size: st.size, mtimeMs };
}

function buildAudioOnlyExportPipeline({
  pathsObj, options, totalTrack1Frames, totalVideoSeconds,
  audioJobs, audioBitrate, outFilename, outPath, targetFps, interpEngine,
}) {
  const exportsDir = pathsObj.exportsDir;
  const exportsReal = fs.existsSync(exportsDir) ? fs.realpathSync(exportsDir) : path.resolve(exportsDir);
  const baseName = path.basename(String(options.baseExportFilename || '').trim());
  if (!baseName || baseName.startsWith('.') || !baseName.toLowerCase().endsWith('.mp4')) {
    throw new Error('Select a valid exported MP4 video from History for audio-only export.');
  }
  const basePath = fs.realpathSync(path.join(exportsReal, baseName));
  if (!basePath.startsWith(exportsReal + path.sep) || !fs.existsSync(basePath) || !fs.statSync(basePath).isFile()) {
    throw new Error(`Selected base History video was not found: ${baseName}`);
  }
  const baseMeta = getOrProbeExportMeta(exportsDir, baseName, fs.statSync(basePath));
  if (Number(baseMeta.timelineFrames24 || 0) !== Number(totalTrack1Frames)) {
    throw new Error(`Selected History video length (${baseMeta.timelineFrames24 || 0}f) does not match current timeline (${totalTrack1Frames}f).`);
  }
  let finalOutName = outFilename;
  let finalOutPath = outPath;
  if (path.resolve(finalOutPath) === path.resolve(basePath)) {
    const ext = path.extname(outFilename) || '.mp4';
    const stem = path.basename(outFilename, ext);
    finalOutName = `${stem}_audio${ext}`;
    finalOutPath = path.join(exportsDir, finalOutName);
  }
  const codecTagArgs = baseMeta.codec === 'h265' ? ['-tag:v', 'hvc1'] : [];
  const samplesPerFrame = Math.round(SAMPLE_RATE / FPS);
  const totalSamples = Math.max(1, Number(totalTrack1Frames) * samplesPerFrame);
  let ffmpegArgs;
  let filterScriptPath = null;
  if (audioJobs.length === 0) {
    ffmpegArgs = ['-y', '-hide_banner', '-i', basePath, '-map', '0:v:0', '-c:v', 'copy', ...codecTagArgs, '-an', '-movflags', '+faststart', finalOutPath];
  } else {
    const uniqueAudioPaths = [];
    const audioIdxByPath = new Map();
    const audioUseCounts = new Map();
    const aEntries = audioJobs.map((aj) => {
      const sp = aj.source.path;
      if (!audioIdxByPath.has(sp)) {
        audioIdxByPath.set(sp, 1 + uniqueAudioPaths.length);
        uniqueAudioPaths.push(sp);
      }
      const idx = audioIdxByPath.get(sp);
      audioUseCounts.set(idx, (audioUseCounts.get(idx) || 0) + 1);
      return { ...aj, audioInputIdx: idx };
    });
    const filterLines = [];
    const nextPadCursor = new Map();
    for (const [idx, count] of audioUseCounts.entries()) {
      if (count > 1) {
        const outs = Array.from({ length: count }, (_, k) => `[a_in_${idx}_${k}]`).join('');
        filterLines.push(`[${idx}:a]asplit=${count}${outs}`);
        nextPadCursor.set(idx, 0);
      }
    }
    const aSegPads = [];
    aEntries.forEach((aj, j) => {
      const idx = aj.audioInputIdx;
      let inPad = `[${idx}:a]`;
      if (audioUseCounts.get(idx) > 1) {
        const cur = nextPadCursor.get(idx);
        nextPadCursor.set(idx, cur + 1);
        inPad = `[a_in_${idx}_${cur}]`;
      }
      const outPad = `[aseg_${j}]`;
      const startSample = Math.round((aj.inFrame / FPS) * SAMPLE_RATE);
      const endSample = Math.max(startSample + 1, Math.round((aj.outFrame / FPS) * SAMPLE_RATE));
      const speed = Number.isFinite(Number(aj.speed)) && Number(aj.speed) > 0 ? Number(aj.speed) : 1;
      const clipDurSec = (aj.outFrame - aj.inFrame) / (FPS * speed);
      const fadeIn = Math.min(aj.fadeInSec, clipDurSec);
      const fadeOut = Math.min(aj.fadeOutSec, Math.max(0, clipDurSec - fadeIn));
      const rawStartFrame = aj.timelineStartFrame || 0;
      const preParts = [
        `aresample=${SAMPLE_RATE}`,
        'aformat=sample_fmts=fltp:channel_layouts=stereo',
        `atrim=start_sample=${startSample}:end_sample=${endSample}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (aj.mirrored) preParts.push('pan=stereo|c0=c1|c1=c0');
      if (aj.reversed) preParts.push('areverse', 'asetpts=PTS-STARTPTS');
      if (Math.abs(speed - 1) > 1e-4) {
        const atempoChain = buildAtempoChain(speed);
        if (atempoChain) preParts.push(atempoChain);
      }
      const postParts = [];
      if (Math.abs(aj.volume - 1) > 1e-4) postParts.push(`volume=${aj.volume.toFixed(3)}`);
      if (fadeIn > 0.001) postParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
      if (fadeOut > 0.001) postParts.push(`afade=t=out:st=${Math.max(0, clipDurSec - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      if (rawStartFrame < 0) {
        postParts.push(`atrim=start_sample=${(-rawStartFrame) * samplesPerFrame}`, 'asetpts=PTS-STARTPTS');
      } else if (rawStartFrame > 0) {
        const delaySamples = rawStartFrame * samplesPerFrame;
        if (delaySamples > 0) postParts.push(`adelay=${delaySamples}S|${delaySamples}S`);
      }
      if (aj.ffBounds && typeof aj.ffBounds === 'object') {
        const muteExprs = [];
        if (aj.ffBounds.muteBeforeFrame !== null && aj.ffBounds.muteBeforeFrame !== undefined && aj.ffBounds.muteBeforeFrame > 0) {
          muteExprs.push(`lt(t,${Math.max(0, (aj.ffBounds.muteBeforeFrame - 0.05) / FPS).toFixed(6)})`);
        }
        if (aj.ffBounds.muteAfterFrame !== null && aj.ffBounds.muteAfterFrame !== undefined) {
          muteExprs.push(`gte(t,${Math.max(0, (aj.ffBounds.muteAfterFrame - 0.05) / FPS).toFixed(6)})`);
        }
        if (muteExprs.length > 0) postParts.push(`volume=0:enable='${muteExprs.join('+')}'`);
      }
      appendAudioFxFilterChain(inPad, preParts, normalizeAudioFxList(aj.audioFx), postParts, outPad, `afxao_${j}`, filterLines);
      aSegPads.push(outPad);
    });
    if (aSegPads.length > 1) {
      filterLines.push(
        `${aSegPads.join('')}amix=inputs=${aSegPads.length}:duration=longest:dropout_transition=0:normalize=0,` +
        `alimiter=limit=0.98:level=disabled,apad=whole_len=${totalSamples},atrim=start_sample=0:end_sample=${totalSamples},asetpts=PTS-STARTPTS[aout]`
      );
    } else {
      filterLines.push(
        `${aSegPads[0]}alimiter=limit=0.98:level=disabled,apad=whole_len=${totalSamples},atrim=start_sample=0:end_sample=${totalSamples},asetpts=PTS-STARTPTS[aout]`
      );
    }
    const filterComplex = filterLines.join(';');
    ffmpegArgs = ['-y', '-hide_banner', '-i', basePath];
    for (const mp of uniqueAudioPaths) ffmpegArgs.push('-i', mp);
    if (filterComplex.length > 24000) {
      fs.mkdirSync(exportsDir, { recursive: true });
      filterScriptPath = path.join(exportsDir, `.filter_audio_${Date.now()}.txt`);
      fs.writeFileSync(filterScriptPath, filterComplex, 'utf8');
      ffmpegArgs.push(getFfmpegFilterComplexFileFlag(), filterScriptPath);
    } else {
      ffmpegArgs.push('-filter_complex', filterComplex);
    }
    ffmpegArgs.push(
      '-map', '0:v:0', '-c:v', 'copy', ...codecTagArgs,
      '-map', '[aout]', '-c:a', 'aac', '-ar', String(SAMPLE_RATE), '-ac', '2', '-b:a', audioBitrate,
      '-movflags', '+faststart', finalOutPath
    );
  }
  return {
    chunked: false,
    audioOnly: true,
    baseExportFilename: baseName,
    baseMeta,
    chunkCount: 0,
    ffmpegArgs,
    outFilename: finalOutName,
    outPath: finalOutPath,
    totalVideoSeconds,
    filterScriptPath,
    encoderUsed: 'copy (video) + aac',
    targetFps: Number(baseMeta.fps || targetFps),
    outW: Number(baseMeta.width || 0),
    outH: Number(baseMeta.height || 0),
    codec: baseMeta.codec || 'h264',
    timelineFrames24: Number(totalTrack1Frames),
    interpolationEngine: interpEngine,
    rifeTasks: [],
    aiMorphTasks: [],
    pathsObj,
  };
}

function buildExportPipeline(project, pathsObj, options) {
  const RES_MAP = {
    '1920x1080': { w: 1920, h: 1080, tag: '1080p' },
    '1280x720': { w: 1280, h: 720, tag: '720p' },
    '2560x1440': { w: 2560, h: 1440, tag: '2k' },
    '3840x2160': { w: 3840, h: 2160, tag: '4k' },
  };
  const resSpec = RES_MAP[String(options.resolution || '1920x1080')] || RES_MAP['1920x1080'];
  const outW = resSpec.w;
  const outH = resSpec.h;

  const track1 = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
  const track0 = Array.isArray(project.tracks?.track0) ? project.tracks.track0 : [];
  const track2 = Array.isArray(project.tracks?.track2) ? project.tracks.track2 : [];
  const track3 = Array.isArray(project.tracks?.track3) ? project.tracks.track3 : [];
  const track4 = Array.isArray(project.tracks?.track4) ? project.tracks.track4 : [];

  if (track1.length === 0) {
    throw new Error('Track 1 must contain at least one video clip to export.');
  }

  const sourceMap = new Map((project.sources || []).map((s) => [s.id, s]));

  // Compute exact Track 1 clip offsets, adjacent transitions, and total frame count
  const { clips: layoutClips, junctionTransitions, totalFrames: totalTrack1Frames } =
    resolveTrack1LayoutAndTransitions(track1, project.transitions || []);

  // Export always uses the project's configured targetFps and interpolationEngine
  const targetFps = normalizeTargetFps(project.targetFps);
  const interpEngine = normalizeInterpolationEngine(project.interpolationEngine);
  const fpsMult = targetFps === 48 ? 2 : 1;
  const outFps = targetFps;

  const rifeNeededByClip = [];
  const t1Resolved = layoutClips.map((clip) => {
    const source = sourceMap.get(clip.sourceId);
    if (!source) throw new Error(`Missing source metadata for Track 1 clip (${clip.sourceId})`);
    if (!source.path || !fs.existsSync(source.path)) {
      throw new Error(`Missing source file on disk: ${source.name}`);
    }
    let videoInputPath = source.path;
    let videoInputIs48 = false;
    let needsInlineMinterpolate = false;
    let needsRife = false;
    const clipForced = normalizeForced48Engine(clip.forced48Engine);
    const clipEngine = clipForced || interpEngine;
    let effectiveInterpEngine = null;
    if (source.mediaType === 'image') {
      effectiveInterpEngine = null;
      videoInputPath = source.path;
      videoInputIs48 = false;
      needsInlineMinterpolate = false;
      needsRife = false;
    } else if (targetFps === 48 && clipForced === 'keep24') {
      effectiveInterpEngine = 'keep24';
      videoInputPath = source.path;
      videoInputIs48 = false;
      needsInlineMinterpolate = false;
      needsRife = false;
    } else if (targetFps === 48 && !isSourceNatively48fps(source)) {
      effectiveInterpEngine = clipEngine;
      const cache48 = getSource48CachePath(pathsObj, source.id, clipEngine, source);
      const hasCached48 = fs.existsSync(cache48) && fs.statSync(cache48).size > 0;
      if (clipEngine === 'rife' && !hasCached48) {
        if (!rifePath || !rifeModelDir) {
          throw new Error(
            'RIFE AI interpolation is selected, but rife-ncnn-vulkan or a model directory was not found. ' +
            'Switch interpolation engine to FFmpeg Native or install RIFE.'
          );
        }
        needsRife = true;
        videoInputPath = cache48;
        videoInputIs48 = true;
      } else if (hasCached48) {
        videoInputPath = cache48;
        videoInputIs48 = true;
      } else {
        videoInputPath = source.path;
        needsInlineMinterpolate = true;
      }
    } else if (targetFps === 48 && isSourceNatively48fps(source)) {
      videoInputPath = source.path;
      videoInputIs48 = true;
    }
    rifeNeededByClip.push(needsRife);
    return {
      ...clip,
      source,
      videoInputPath,
      videoInputIs48,
      needsInlineMinterpolate,
      effectiveInterpEngine,
    };
  });

  const totalVideoSeconds = totalTrack1Frames / FPS;

  const linkedVideoClipIds = new Set(
    track0
      .map((c) => (c && typeof c.linkedVideoClipId === 'string' ? c.linkedVideoClipId : ''))
      .filter(Boolean)
  );

  // Track 1 & linked A0 audio dip windows during fast_forward bursts
  const ffAudioBoundsByVideoId = new Map();
  t1Resolved.forEach((vClip, idxC) => {
    if (!vClip.id) return;
    let muteBeforeFrame = null;
    let muteAfterFrame = null;
    const prevT = idxC > 0 ? junctionTransitions[idxC - 1] : null;
    const nextT = idxC < junctionTransitions.length ? junctionTransitions[idxC] : null;
    if (prevT && prevT.type === 'fast_forward') {
      muteBeforeFrame = vClip.timelineStartFrame + 4 * prevT.rampFrames;
    }
    if (nextT && nextT.type === 'fast_forward') {
      muteAfterFrame = vClip.timelineStartFrame + vClip.durationFrames - 4 * nextT.rampFrames;
    }
    if (muteBeforeFrame !== null || muteAfterFrame !== null) {
      ffAudioBoundsByVideoId.set(vClip.id, { muteBeforeFrame, muteAfterFrame });
    }
  });

  // Collect active audio segments from unlinked Track 1 clips and Tracks A0, A1, A2, A3
  const audioJobs = [];

  for (const clip of t1Resolved) {
    if (linkedVideoClipIds.has(clip.id) || clip.a0Removed || clip.muted) continue;
    const vol = clip.volume !== undefined ? Number(clip.volume) : 1;
    if (clip.source.hasAudio && vol > 0.0001) {
      audioJobs.push({
        clip,
        source: clip.source,
        speed: clip.speed,
        reversed: Boolean(clip.reversed),
        mirrored: Boolean(clip.mirrored),
        inFrame: clip.inFrame,
        outFrame: clip.outFrame,
        timelineStartFrame: clip.timelineStartFrame,
        ffBounds: clip.id ? ffAudioBoundsByVideoId.get(clip.id) || null : null,
        volume: vol,
        fadeInSec: Math.max(0, Number(clip.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(clip.fadeOutSec) || 0),
        audioFx: normalizeAudioFxList(clip.audioFx),
      });
    }
  }

  const trackMuted = normalizeTrackMuted(project.trackMuted);
  for (const [tk, trackList] of [['track0', track0], ['track2', track2], ['track3', track3], ['track4', track4]]) {
    if (trackMuted[tk]) continue;
    for (const clip of trackList) {
      if (!clip || typeof clip !== 'object' || clip.muted) continue;
      const startFrame = tk === 'track0'
        ? Math.round(Number(clip.timelineStartFrame) || 0)
        : Math.max(0, Math.round(clip.timelineStartFrame || 0));
      if (startFrame >= totalTrack1Frames) continue;
      const source = sourceMap.get(clip.sourceId);
      if (!source) throw new Error(`Missing source metadata for audio clip (${clip.sourceId})`);
      if (!source.path || !fs.existsSync(source.path)) {
        throw new Error(`Missing audio source file on disk: ${source.name}`);
      }
      if (!source.hasAudio) continue;
      const vol = clip.volume !== undefined ? Number(clip.volume) : 1;
      if (vol <= 0.0001) continue;
      const inFrame = Math.max(0, Math.round(clip.inFrame || 0));
      const outFrame = Math.max(inFrame + 1, Math.round(clip.outFrame || inFrame + 1));
      const rawSp = Number(clip.speed);
      const speed = Number.isFinite(rawSp) && rawSp > 0 ? rawSp : 1;
      const linkedVid = clip.linkedVideoClipId;
      const ffBounds = tk === 'track0' && typeof linkedVid === 'string'
        ? ffAudioBoundsByVideoId.get(linkedVid) || null
        : null;
      audioJobs.push({
        clip,
        source,
        speed,
        reversed: Boolean(clip.reversed),
        mirrored: Boolean(clip.mirrored),
        inFrame,
        outFrame,
        timelineStartFrame: startFrame,
        ffBounds,
        volume: vol,
        fadeInSec: Math.max(0, Number(clip.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(clip.fadeOutSec) || 0),
        audioFx: normalizeAudioFxList(clip.audioFx),
      });
    }
  }

  const isAudioOnly = Boolean(options.audioOnly);
  const normFilters = normalizeVideoFilters(project.filters);
  const normTexts = normalizeTextOverlays(project.texts);
  const textAssetHashes = options.textAssetHashes && typeof options.textAssetHashes === 'object' ? options.textAssetHashes : {};
  const textAssetsDir = pathsObj.textAssetsDir;
  if (!isAudioOnly) {
    for (const tc of normTexts) {
      const ov = textAssetHashes[tc.id];
      if (typeof ov === 'string' && RE_SAFE_TEXT_ASSET_HASH.test(ov.trim())) {
        tc.assetHash = ov.trim();
      }
      if ((Number(tc.opacity) ?? 1) <= 0.001) continue;
      if (tc.startFrame >= totalTrack1Frames) continue;
      if (!resolveTextAssetPath(tc, textAssetsDir)) {
        throw new Error(`Missing baked text overlay asset for "${String(tc.text || tc.template || 'Text').split('\n')[0].slice(0, 40)}". Please retry Export from the gCut UI.`);
      }
    }
  }

  const codec = options.codec === 'h265' ? 'h265' : 'h264';
  const encoderMode = options.encoderMode === 'software' ? 'software' : 'hardware';
  const useVt =
    encoderMode === 'hardware' &&
    (codec === 'h265' ? hwSupport.hevc_videotoolbox : hwSupport.h264_videotoolbox);

  let rateArgs = [];
  if (options.rateControlMode === 'bitrate') {
    const mbps = Math.max(2, Math.min(80, Number(options.bitrateMbps) || 15));
    const maxRate = Number((mbps * 1.5).toFixed(2));
    const bufSize = Number((mbps * 2).toFixed(2));
    rateArgs = ['-b:v', `${mbps}M`, '-maxrate', `${maxRate}M`, '-bufsize', `${bufSize}M`];
  } else if (options.rateControlMode === 'crf') {
    const crfVal = Math.max(14, Math.min(32, Math.round(Number(options.crf) || 18)));
    const vtQ = Math.max(1, Math.min(100, Math.round(100 - crfVal * 1.8)));
    rateArgs = useVt ? ['-q:v', String(vtQ)] : ['-crf', String(crfVal)];
  } else {
    const quality = ['super', 'high', 'medium', 'low'].includes(options.quality) ? options.quality : 'high';
    const vtQualityMap = { super: '90', high: '85', medium: '75', low: '65' };
    const swCrfMap = { super: '11', high: '14', medium: '18', low: '23' };
    rateArgs = useVt ? ['-q:v', vtQualityMap[quality]] : ['-crf', swCrfMap[quality]];
  }

  let videoCodecArgs = [];
  if (codec === 'h265') {
    if (useVt) {
      videoCodecArgs = ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', ...rateArgs, '-tag:v', 'hvc1'];
    } else {
      videoCodecArgs = ['-c:v', 'libx265', '-preset', 'medium', ...rateArgs, '-tag:v', 'hvc1'];
    }
  } else if (useVt) {
    videoCodecArgs = ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', ...rateArgs];
  } else {
    videoCodecArgs = [
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      ...rateArgs,
      '-profile:v',
      'high',
      '-level',
      outW > 1920 ? '5.1' : '4.1',
    ];
  }

  const allowedAudioBitrates = new Set(['128k', '192k', '256k', '320k']);
  const normAudioBr = String(options.audioBitrate || '192k').toLowerCase().replace(/\s*kbps$/i, 'k');
  const audioBitrate = allowedAudioBitrates.has(normAudioBr) ? normAudioBr : '192k';

  const safeBaseName = (options.filename || project.name || 'export')
    .replace(/\.mp4$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim() || 'export';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outFilename = `${safeBaseName}_${timestamp}.mp4`;
  const outPath = path.join(pathsObj.exportsDir, outFilename);

  if (isAudioOnly) {
    return buildAudioOnlyExportPipeline({
      pathsObj, options, totalTrack1Frames, totalVideoSeconds,
      audioJobs, audioBitrate, outFilename, outPath, targetFps, interpEngine,
    });
  }

  for (let btI = 0; btI < junctionTransitions.length; btI += 1) {
    const bt = junctionTransitions[btI];
    if (!bt || bt.type !== 'ai_morph') continue;
    const ca = t1Resolved[btI];
    const cb = t1Resolved[btI + 1];
    const effMorphEng = resolveEffectiveMorphEngine(bt.morphEngine);
    const bh = computeAiMorphHash({
      clipA: ca,
      srcA: ca.source,
      clipB: cb,
      srcB: cb.source,
      rampFrames: bt.rampFrames,
      outFps,
      effectiveEngine: effMorphEng,
      videoIs48A: Boolean(ca.videoInputIs48),
      videoEngA: ca.effectiveInterpEngine || null,
      videoIs48B: Boolean(cb.videoInputIs48),
      videoEngB: cb.effectiveInterpEngine || null,
      upscaleMode: normalizeMorphUpscaleMode(bt.upscaleMode),
    });
    bt.bridgeHash = bh;
    bt.bridgeVideoPath = path.join(pathsObj.cacheDir, `bridge_${bh}.mp4`);
    bt.effectiveMorphEngine = effMorphEng;
    bt.upscaleMode = normalizeMorphUpscaleMode(bt.upscaleMode);
    bt._morphPairIdx = btI;
  }

  const targetChunkSec = getExportChunkTargetSeconds();
  const targetChunkFrames = Math.max(24, Math.round(targetChunkSec * FPS));
  const graceChunkFrames = Math.max(24, Math.round(targetChunkFrames * 0.3));
  const maxChunkClips = getExportChunkMaxClips();
  const shouldChunk = totalTrack1Frames > targetChunkFrames || t1Resolved.length > maxChunkClips;

  if (shouldChunk) {
    const chunks = partitionTrack1IntoChunks(
      t1Resolved,
      junctionTransitions,
      targetChunkFrames,
      graceChunkFrames,
      maxChunkClips
    );
    if (chunks.length >= 2) {
      const projectHasAudio = audioJobs.length > 0;
      const encodingSig = {
        schema: EXPORT_CHUNK_CACHE_SCHEMA,
        outW,
        outH,
        outFps,
        interpEngine,
        codec,
        encoderUsed: videoCodecArgs[1],
        videoCodecArgs,
        projectHasAudio,
      };
      const chunkPlans = [];
      const rifeTasks = [];
      const rifeSeenIds = new Set();
      const aiMorphTasks = [];
      const morphSeenHashes = new Set();

      for (const ch of chunks) {
        const localFilters = sliceFiltersForWindow(normFilters, ch.startFrame, ch.endFrame);
        const localTexts = sliceTextsForWindow(normTexts, ch.startFrame, ch.endFrame, textAssetsDir, outW, outH, outFps);
        const localAudio = sliceAudioJobsForWindow(audioJobs, ch.startFrame, ch.endFrame);
        const chunkHash = computeExportChunkHash(
          encodingSig,
          ch.durationFrames,
          ch.clips,
          ch.junctionTransitions,
          localFilters,
          localAudio,
          localTexts
        );
        const cachePath = path.join(pathsObj.exportChunksDir, `chunk_${chunkHash}.mov`);
        const isCached = fs.existsSync(cachePath) && fs.statSync(cachePath).size > 0;

        if (!isCached) {
          for (const c of ch.clips) {
            if (targetFps === 48 && c.effectiveInterpEngine === 'rife' && !isSourceNatively48fps(c.source)) {
              const sid = c.source.id;
              const cache48 = c.videoInputPath;
              if (!(fs.existsSync(cache48) && fs.statSync(cache48).size > 0) && !rifeSeenIds.has(sid)) {
                rifeSeenIds.add(sid);
                rifeTasks.push({
                  sourceId: sid,
                  sourcePath: c.source.path,
                  cachePath: cache48,
                  cacheFile: path.basename(cache48),
                });
              }
            }
          }
          for (const bt of ch.junctionTransitions) {
            if (bt && bt.type === 'ai_morph') {
              const bh = bt.bridgeHash || '';
              const bp = bt.bridgeVideoPath || '';
              const pIdx = bt._morphPairIdx;
              if (bp && !(fs.existsSync(bp) && fs.statSync(bp).size > 0) && !morphSeenHashes.has(bh) && pIdx !== undefined) {
                morphSeenHashes.add(bh);
                const ca = t1Resolved[pIdx];
                const cb = t1Resolved[pIdx + 1];
                aiMorphTasks.push({
                  hash: bh,
                  cachePath: bp,
                  clipA: ca,
                  sourceA: ca.source,
                  clipB: cb,
                  sourceB: cb.source,
                  rampFrames: bt.rampFrames,
                  outFps,
                  morphEngine: bt.morphEngine || 'auto',
                  upscaleMode: normalizeMorphUpscaleMode(bt.upscaleMode),
                  interpEngine,
                });
              }
            }
          }
        }

        const segSpec = buildSegmentFfmpegSpec({
          chunkClips: ch.clips,
          chunkTransitions: ch.junctionTransitions,
          localFilters,
          localAudioJobs: localAudio,
          chunkDurationFrames: ch.durationFrames,
          projectHasAudio,
          outW,
          outH,
          outFps,
          fpsMult,
          videoCodecArgs,
          audioBitrate,
          mode: 'cache_chunk_mov',
          localTexts,
        });

        chunkPlans.push({
          index: ch.index,
          startFrame: ch.startFrame,
          endFrame: ch.endFrame,
          durationFrames: ch.durationFrames,
          durationSeconds: segSpec.durationSeconds,
          hash: chunkHash,
          cachePath,
          isCached,
          outW,
          outH,
          outFps,
          codec,
          encoderUsed: videoCodecArgs[1],
          clipIds: ch.clips.map((c) => c.id).filter(Boolean),
          inputArgs: segSpec.inputArgs,
          filterComplex: segSpec.filterComplex,
          tailArgs: segSpec.tailArgs,
        });
      }

      return {
        chunked: true,
        chunkCount: chunkPlans.length,
        chunks: chunkPlans,
        projectHasAudio,
        codec,
        audioBitrate,
        outW,
        outH,
        outFps,
        timelineFrames24: Number(totalTrack1Frames),
        outFilename,
        outPath,
        totalVideoSeconds,
        encoderUsed: videoCodecArgs[1],
        targetFps,
        interpolationEngine: interpEngine,
        rifeTasks,
        aiMorphTasks,
        pathsObj,
      };
    }
  }

  // Single-pass export for <= 5 min projects (or unsplittable single chunk)
  const rifeTasks = [];
  const rifeSeenIds = new Set();
  t1Resolved.forEach((clip, idx) => {
    if (rifeNeededByClip[idx] && !rifeSeenIds.has(clip.source.id)) {
      rifeSeenIds.add(clip.source.id);
      rifeTasks.push({
        sourceId: clip.source.id,
        sourcePath: clip.source.path,
        cachePath: clip.videoInputPath,
        cacheFile: path.basename(clip.videoInputPath),
      });
    }
  });

  const aiMorphTasks = [];
  const morphSeenHashes = new Set();
  for (const bt of junctionTransitions) {
    if (bt && bt.type === 'ai_morph') {
      const bh = bt.bridgeHash || '';
      const bp = bt.bridgeVideoPath || '';
      const pIdx = bt._morphPairIdx;
      if (bp && !(fs.existsSync(bp) && fs.statSync(bp).size > 0) && !morphSeenHashes.has(bh) && pIdx !== undefined) {
        morphSeenHashes.add(bh);
        const ca = t1Resolved[pIdx];
        const cb = t1Resolved[pIdx + 1];
        aiMorphTasks.push({
          hash: bh,
          cachePath: bp,
          clipA: ca,
          sourceA: ca.source,
          clipB: cb,
          sourceB: cb.source,
          rampFrames: bt.rampFrames,
          outFps,
          morphEngine: bt.morphEngine || 'auto',
          upscaleMode: normalizeMorphUpscaleMode(bt.upscaleMode),
          interpEngine,
        });
      }
    }
  }

  const safeTotalFrames = Math.max(1, totalTrack1Frames);
  const localFilters = sliceFiltersForWindow(normFilters, 0, safeTotalFrames);
  const localTexts = sliceTextsForWindow(normTexts, 0, safeTotalFrames, textAssetsDir, outW, outH, outFps);
  const localAudio = sliceAudioJobsForWindow(audioJobs, 0, safeTotalFrames);
  const segSpec = buildSegmentFfmpegSpec({
    chunkClips: t1Resolved,
    chunkTransitions: junctionTransitions,
    localFilters,
    localAudioJobs: localAudio,
    chunkDurationFrames: safeTotalFrames,
    projectHasAudio: audioJobs.length > 0,
    outW,
    outH,
    outFps,
    fpsMult,
    videoCodecArgs,
    audioBitrate,
    mode: 'final_mp4',
    localTexts,
  });

  const ffmpegArgs = [...segSpec.inputArgs];
  const filterComplex = segSpec.filterComplex;
  let filterScriptPath = null;
  if (filterComplex.length > 24000) {
    fs.mkdirSync(pathsObj.exportsDir, { recursive: true });
    filterScriptPath = path.join(pathsObj.exportsDir, `.filter_${Date.now()}.txt`);
    fs.writeFileSync(filterScriptPath, filterComplex, 'utf8');
    ffmpegArgs.push(getFfmpegFilterComplexFileFlag(), filterScriptPath);
  } else {
    ffmpegArgs.push('-filter_complex', filterComplex);
  }
  ffmpegArgs.push(...segSpec.tailArgs, outPath);

  return {
    chunked: false,
    chunkCount: 0,
    ffmpegArgs,
    outFilename,
    outPath,
    totalVideoSeconds,
    filterScriptPath,
    encoderUsed: videoCodecArgs[1],
    targetFps,
    outW,
    outH,
    codec,
    timelineFrames24: Number(totalTrack1Frames),
    interpolationEngine: interpEngine,
    rifeTasks,
    aiMorphTasks,
    pathsObj,
  };
}

app.post('/api/projects/:id/export', (req, res) => {
  if (!ffmpegPath) {
    return res.status(400).json({ error: 'FFmpeg not found. Install via: brew install ffmpeg' });
  }
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    ensureProjectDirs(pathsObj);

    const options = req.body && typeof req.body === 'object' ? req.body : {};
    if (!options.audioOnly) {
      const readiness = checkProject48ExportReadiness(project, pathsObj);
      if (!readiness.ready) {
        return res.status(409).json({
          error: readiness.error,
          code: readiness.code,
          convertingCount: readiness.convertingCount,
          unconvertedCount: readiness.unconvertedCount,
        });
      }
    }

    const plan = buildExportPipeline(project, pathsObj, options);
    const jobId = `exp_${crypto.randomBytes(6).toString('hex')}`;
    const job = {
      id: jobId,
      projectId: pathsObj.id,
      status: 'running',
      stage: plan.audioOnly ? 'audio_mux' : (plan.rifeTasks.length > 0 ? 'rife' : (plan.aiMorphTasks?.length > 0 ? 'ai_morph' : 'encoding')),
      percent: 0,
      filename: plan.outFilename,
      outPath: plan.outPath,
      encoderUsed: plan.encoderUsed,
      targetFps: plan.targetFps,
      interpolationEngine: plan.interpolationEngine,
      totalSeconds: plan.totalVideoSeconds,
      chunked: Boolean(plan.chunked),
      audioOnly: Boolean(plan.audioOnly),
      baseExportFilename: plan.baseExportFilename || null,
      chunkCount: Number(plan.chunkCount) || 0,
      currentChunk: 0,
      reusedChunks: 0,
      error: null,
      logs: [],
      startedAt: new Date().toISOString(),
    };
    exportJobs.set(jobId, job);
    const rt = { cancelled: false, child: null };
    exportJobRuntime.set(jobId, rt);

    res.status(202).json({ job });

    const tempCleanupPaths = [];
    const cleanupTempPaths = () => {
      if (plan.filterScriptPath && fs.existsSync(plan.filterScriptPath)) {
        try { fs.unlinkSync(plan.filterScriptPath); } catch {}
      }
      for (const tp of tempCleanupPaths) {
        if (tp && fs.existsSync(tp)) {
          try { fs.unlinkSync(tp); } catch {}
        }
      }
    };

    const markCancelledAndCleanup = () => {
      cleanupTempPaths();
      if (plan.outPath && fs.existsSync(plan.outPath)) {
        try { fs.unlinkSync(plan.outPath); } catch {}
      }
      exportJobRuntime.delete(jobId);
      job.status = 'cancelled';
      job.stage = 'cancelled';
      job.error = null;
      job.cancelledAt = new Date().toISOString();
    };

    const runFfmpegMonitored = (args, onTimeCb) => new Promise((resolve, reject) => {
      if (rt.cancelled) {
        const err = new Error('Export cancelled by user');
        err.isCancel = true;
        return reject(err);
      }
      const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      rt.child = child;
      if (rt.cancelled) {
        terminateExportChildGracefully(child);
      }
      let stderrTail = '';
      let carry = '';
      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stderrTail = (stderrTail + text).slice(-6000);
        const lines = (carry + text).split(/\r?\n|\r/);
        carry = lines.pop() || '';
        if (onTimeCb) {
          for (const line of lines) {
            const t = parseFfmpegTimeToSeconds(line);
            if (t !== null) onTimeCb(t);
          }
        }
      });
      child.on('error', (err) => {
        rt.child = null;
        if (rt.cancelled) {
          const ce = new Error('Export cancelled by user');
          ce.isCancel = true;
          return reject(ce);
        }
        return reject(err);
      });
      child.on('close', (code) => {
        rt.child = null;
        if (carry && onTimeCb) {
          const t = parseFfmpegTimeToSeconds(carry);
          if (t !== null) onTimeCb(t);
        }
        if (rt.cancelled) {
          const ce = new Error('Export cancelled by user');
          ce.isCancel = true;
          return reject(ce);
        }
        return resolve({ code, stderrTail });
      });
    });

    (async () => {
      try {
        if (rt.cancelled) {
          markCancelledAndCleanup();
          return;
        }
        const rifeTasks = plan.rifeTasks || [];
        const aiMorphTasks = plan.aiMorphTasks || [];
        const isChunked = Boolean(plan.chunked);
        let rifeEndPct = 0;
        let ffmpegBasePct = 0;
        if (rifeTasks.length > 0 && aiMorphTasks.length > 0) {
          rifeEndPct = 45;
          ffmpegBasePct = isChunked ? 55 : 60;
        } else if (rifeTasks.length > 0) {
          rifeEndPct = isChunked ? 55 : 60;
          ffmpegBasePct = rifeEndPct;
        } else if (aiMorphTasks.length > 0) {
          rifeEndPct = 0;
          ffmpegBasePct = 25;
        }

        if (rifeTasks.length > 0) {
          const totalTasks = rifeTasks.length;
          for (let tIdx = 0; tIdx < totalTasks; tIdx += 1) {
            if (rt.cancelled) {
              markCancelledAndCleanup();
              return;
            }
            const task = rifeTasks[tIdx];
            if (!(fs.existsSync(task.cachePath) && fs.statSync(task.cachePath).size > 0)) {
              await runSource48Generation(plan.pathsObj, plan.pathsObj.id, task.sourceId, 'rife', (subPct) => {
                if (rt.cancelled || job.status !== 'running') return;
                const overall = Math.min(rifeEndPct - 1, Math.round(((tIdx + subPct / 100) / totalTasks) * rifeEndPct));
                job.stage = 'rife';
                job.percent = Math.max(job.percent, overall);
              });
            }
            if (rt.cancelled) {
              markCancelledAndCleanup();
              return;
            }
            const doneOverall = Math.min(rifeEndPct, Math.round(((tIdx + 1) / totalTasks) * rifeEndPct));
            if (job.status === 'running') {
              job.stage = 'rife';
              job.percent = Math.max(job.percent, doneOverall);
            }
          }
        }

        if (aiMorphTasks.length > 0) {
          const morphSpan = ffmpegBasePct - rifeEndPct;
          const totalM = aiMorphTasks.length;
          for (let mIdx = 0; mIdx < totalM; mIdx += 1) {
            if (rt.cancelled) {
              markCancelledAndCleanup();
              return;
            }
            const task = aiMorphTasks[mIdx];
            if (job.status === 'running') {
              job.stage = 'ai_morph';
              job.percent = Math.max(job.percent, rifeEndPct + Math.round((mIdx / totalM) * morphSpan));
            }
            await ensureAiMorphBridge({
              pathsObj: plan.pathsObj,
              clipA: task.clipA,
              srcA: task.sourceA,
              clipB: task.clipB,
              srcB: task.sourceB,
              rampFrames: task.rampFrames,
              outFps: task.outFps,
              morphEngine: task.morphEngine,
              upscaleMode: task.upscaleMode || 'none',
              interpEngine: task.interpEngine,
              explicitVideoA: {
                videoPath: task.clipA.videoInputPath,
                is48: Boolean(task.clipA.videoInputIs48),
                engine: task.clipA.effectiveInterpEngine || null,
              },
              explicitVideoB: {
                videoPath: task.clipB.videoInputPath,
                is48: Boolean(task.clipB.videoInputIs48),
                engine: task.clipB.effectiveInterpEngine || null,
              },
            });
            if (rt.cancelled) {
              markCancelledAndCleanup();
              return;
            }
            if (job.status === 'running') {
              job.stage = 'ai_morph';
              job.percent = Math.max(job.percent, Math.min(ffmpegBasePct, rifeEndPct + Math.round(((mIdx + 1) / totalM) * morphSpan)));
            }
          }
        }

        if (rt.cancelled) {
          markCancelledAndCleanup();
          return;
        }

        if (isChunked) {
          const chunks = plan.chunks;
          const activePlanHashes = new Set(chunks.map((c) => String(c.hash || '')).filter(Boolean));
          const chunksSpanPct = 94 - ffmpegBasePct;
          const totalVideoSec = Math.max(0.001, plan.totalVideoSeconds);
          let elapsedVideoSec = 0;
          let reusedChunks = 0;
          const chunksDir = plan.pathsObj.exportChunksDir;
          const exportsDir = plan.pathsObj.exportsDir;
          fs.mkdirSync(chunksDir, { recursive: true });
          fs.mkdirSync(exportsDir, { recursive: true });

          const makeChunkMeta = (chObj, idxObj) => ({
            filename: path.basename(chObj.cachePath),
            hash: chObj.hash,
            segmentIndex: Number.isInteger(chObj.index) ? chObj.index : idxObj,
            startFrame: Number(chObj.startFrame) || 0,
            endFrame: Number(chObj.endFrame) || 0,
            durationFrames: Number(chObj.durationFrames) || 0,
            durationSec: Number((Number(chObj.durationSeconds) || 0).toFixed(3)),
            clipIds: Array.isArray(chObj.clipIds) ? chObj.clipIds : [],
            outW: Number(chObj.outW || plan.outW || 0),
            outH: Number(chObj.outH || plan.outH || 0),
            outFps: Number(chObj.outFps || plan.outFps || plan.targetFps || 24),
            codec: String(chObj.codec || plan.codec || 'h264'),
            encoderUsed: String(chObj.encoderUsed || plan.encoderUsed || ''),
            createdAt: new Date().toISOString(),
          });

          for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
            if (rt.cancelled) {
              markCancelledAndCleanup();
              return;
            }
            const ch = chunks[cIdx];
            const chunkSec = ch.durationSeconds;

            if (fs.existsSync(ch.cachePath) && fs.statSync(ch.cachePath).size > 0) {
              try {
                const nowSec = new Date();
                fs.utimesSync(ch.cachePath, nowSec, nowSec);
              } catch {}
              recordChunkAndPruneOldSegment(chunksDir, makeChunkMeta(ch, cIdx), activePlanHashes);
              reusedChunks += 1;
              elapsedVideoSec += chunkSec;
              const pct = Math.min(94, Math.round(ffmpegBasePct + (Math.min(totalVideoSec, elapsedVideoSec) / totalVideoSec) * chunksSpanPct));
              if (job.status === 'running') {
                job.stage = 'encoding';
                job.currentChunk = cIdx + 1;
                job.reusedChunks = reusedChunks;
                job.percent = Math.max(job.percent, pct);
              }
              continue;
            }

            if (job.status === 'running') {
              job.stage = 'encoding';
              job.currentChunk = cIdx + 1;
              job.reusedChunks = reusedChunks;
              job.percent = Math.max(job.percent, ffmpegBasePct);
            }

            const tmpChunkPath = path.join(chunksDir, `chunk_${ch.hash}.tmp.${jobId}.${cIdx}.mov`);
            tempCleanupPaths.push(tmpChunkPath);

            const chunkArgs = [...ch.inputArgs];
            let chunkFilterPath = null;
            if (ch.filterComplex.length > 24000) {
              chunkFilterPath = path.join(exportsDir, `.filter_${jobId}_c${cIdx}.txt`);
              fs.writeFileSync(chunkFilterPath, ch.filterComplex, 'utf8');
              tempCleanupPaths.push(chunkFilterPath);
              chunkArgs.push(getFfmpegFilterComplexFileFlag(), chunkFilterPath);
            } else {
              chunkArgs.push('-filter_complex', ch.filterComplex);
            }
            chunkArgs.push(...ch.tailArgs, tmpChunkPath);

            const { code, stderrTail } = await runFfmpegMonitored(chunkArgs, (t) => {
              if (!rt.cancelled && job.status === 'running') {
                const curTotal = elapsedVideoSec + Math.min(chunkSec, Math.max(0, t));
                const sub = Math.min(1, Math.max(0, curTotal / totalVideoSec));
                const pct = Math.min(94, Math.round(ffmpegBasePct + sub * chunksSpanPct));
                job.percent = Math.max(job.percent, pct);
              }
            });

            if (chunkFilterPath && fs.existsSync(chunkFilterPath)) {
              try { fs.unlinkSync(chunkFilterPath); } catch {}
            }

            if (code !== 0 || !fs.existsSync(tmpChunkPath) || fs.statSync(tmpChunkPath).size === 0) {
              if (fs.existsSync(tmpChunkPath)) {
                try { fs.unlinkSync(tmpChunkPath); } catch {}
              }
              const tailErr = stderrTail.trim().split(/\r?\n/).slice(-6).join('\n') || `FFmpeg exited with code ${code}`;
              throw new Error(`Part ${cIdx + 1}/${chunks.length} failed: ${tailErr}`);
            }

            fs.renameSync(tmpChunkPath, ch.cachePath);
            recordChunkAndPruneOldSegment(chunksDir, makeChunkMeta(ch, cIdx), activePlanHashes);
            elapsedVideoSec += chunkSec;
            const donePct = Math.min(94, Math.round(ffmpegBasePct + (Math.min(totalVideoSec, elapsedVideoSec) / totalVideoSec) * chunksSpanPct));
            if (job.status === 'running') {
              job.percent = Math.max(job.percent, donePct);
            }
          }

          if (rt.cancelled) {
            markCancelledAndCleanup();
            return;
          }

          if (job.status === 'running') {
            job.stage = 'concat';
            job.reusedChunks = reusedChunks;
            job.percent = Math.max(job.percent, 94);
          }

          const concatListPath = path.join(exportsDir, `.concat_${jobId}.txt`);
          fs.writeFileSync(concatListPath, chunks.map((ch) => formatFfmpegConcatLine(ch.cachePath)).join(''), 'utf8');
          tempCleanupPaths.push(concatListPath);

          const concatArgs = [
            '-y', '-hide_banner',
            '-f', 'concat', '-safe', '0',
            '-i', concatListPath,
            '-map', '0:v:0',
            '-c:v', 'copy',
          ];
          if (plan.codec === 'h265') concatArgs.push('-tag:v', 'hvc1');
          if (plan.projectHasAudio) {
            concatArgs.push('-map', '0:a:0', '-c:a', 'aac', '-ar', String(SAMPLE_RATE), '-ac', '2', '-b:a', plan.audioBitrate);
          } else {
            concatArgs.push('-an');
          }
          concatArgs.push('-movflags', '+faststart', plan.outPath);

          const { code, stderrTail } = await runFfmpegMonitored(concatArgs, (t) => {
            if (!rt.cancelled && job.status === 'running') {
              const sub = Math.min(1, Math.max(0, t / totalVideoSec));
              job.percent = Math.max(job.percent, Math.min(99, 94 + Math.round(sub * 5)));
            }
          });

          cleanupTempPaths();
          exportJobRuntime.delete(jobId);
          if (code === 0 && fs.existsSync(plan.outPath)) {
            pruneObsoleteTailChunks(
              chunksDir,
              chunks.length,
              { outW: plan.outW, outH: plan.outH, outFps: plan.outFps || plan.targetFps, codec: plan.codec },
              activePlanHashes
            );
            const tlF24 = Number(plan.timelineFrames24) || 0;
            const outFpsV = Number(plan.outFps || plan.targetFps || 24);
            recordExportMeta(exportsDir, plan.outFilename, {
              timelineFrames24: tlF24,
              videoFrames: tlF24 * (outFpsV === 48 ? 2 : 1),
              fps: outFpsV,
              width: Number(plan.outW || 0),
              height: Number(plan.outH || 0),
              codec: String(plan.codec || 'h264'),
              durationSec: Number((Number(plan.totalVideoSeconds) || 0).toFixed(3)),
              audioOnly: false,
              baseExportFilename: null,
            });
            job.status = 'completed';
            job.stage = 'completed';
            job.percent = 100;
            job.reusedChunks = reusedChunks;
            job.completedAt = new Date().toISOString();
          } else {
            job.status = 'failed';
            job.stage = 'failed';
            job.error = stderrTail.trim().split(/\r?\n/).slice(-6).join('\n') || `FFmpeg concat exited with code ${code}`;
          }
          return;
        }

        // Single-pass / audio-only runner
        const ffmpegSpanPct = 100 - ffmpegBasePct;
        job.stage = plan.audioOnly ? 'audio_mux' : 'encoding';
        job.percent = Math.max(job.percent, ffmpegBasePct);

        const { code, stderrTail } = await runFfmpegMonitored(plan.ffmpegArgs, (t) => {
          if (plan.totalVideoSeconds > 0 && !rt.cancelled && job.status === 'running') {
            const sub = Math.min(1, Math.max(0, t / plan.totalVideoSeconds));
            const pct = Math.min(99, Math.round(ffmpegBasePct + sub * ffmpegSpanPct));
            job.percent = Math.max(job.percent, pct);
          }
        });

        cleanupTempPaths();
        exportJobRuntime.delete(jobId);
        if (code === 0 && fs.existsSync(plan.outPath)) {
          const tlF24 = Number(plan.timelineFrames24) || 0;
          const outFpsV = Number(plan.targetFps || 24);
          recordExportMeta(plan.pathsObj.exportsDir, plan.outFilename, {
            timelineFrames24: tlF24,
            videoFrames: Number(plan.baseMeta?.videoFrames || (tlF24 * (outFpsV === 48 ? 2 : 1))),
            fps: outFpsV,
            width: Number(plan.outW || 0),
            height: Number(plan.outH || 0),
            codec: String(plan.codec || 'h264'),
            durationSec: Number((Number(plan.totalVideoSeconds) || 0).toFixed(3)),
            audioOnly: Boolean(plan.audioOnly),
            baseExportFilename: plan.baseExportFilename || null,
          });
          job.status = 'completed';
          job.stage = 'completed';
          job.percent = 100;
          job.completedAt = new Date().toISOString();
        } else {
          job.status = 'failed';
          job.stage = 'failed';
          job.error = stderrTail.trim().split(/\r?\n/).slice(-6).join('\n') || `FFmpeg exited with code ${code}`;
        }
      } catch (err) {
        rt.child = null;
        if (rt.cancelled || err?.isCancel) {
          markCancelledAndCleanup();
          return;
        }
        cleanupTempPaths();
        exportJobRuntime.delete(jobId);
        job.status = 'failed';
        job.stage = 'failed';
        job.error = err.message || 'Export failed';
      }
    })();
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/projects/:id/exports', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const items = [];
    if (fs.existsSync(pathsObj.exportsDir)) {
      for (const entry of fs.readdirSync(pathsObj.exportsDir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || !entry.name.toLowerCase().endsWith('.mp4')) continue;
        if (!entry.isFile()) continue;
        const st = fs.statSync(path.join(pathsObj.exportsDir, entry.name));
        const meta = getOrProbeExportMeta(pathsObj.exportsDir, entry.name, st);
        items.push({
          filename: entry.name,
          size: st.size,
          mtimeMs: st.mtimeMs,
          createdAt: st.mtime.toISOString(),
          downloadUrl: `/api/projects/${pathsObj.id}/exports/file/${encodeURIComponent(entry.name)}`,
          timelineFrames24: Number(meta.timelineFrames24 || 0),
          videoFrames: Number(meta.videoFrames || 0),
          fps: Number(meta.fps || 24),
          width: Number(meta.width || 0),
          height: Number(meta.height || 0),
          codec: String(meta.codec || 'h264'),
          durationSec: Number(meta.durationSec || 0),
          audioOnly: Boolean(meta.audioOnly),
          baseExportFilename: meta.baseExportFilename || null,
        });
      }
    }
    items.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.filename.localeCompare(b.filename));

    const chunksDir = pathsObj.exportChunksDir;
    const chunks = [];
    let chunksTotalBytes = 0;
    const diskChunkNames = new Set();
    if (fs.existsSync(chunksDir)) {
      const manifest = readExportChunksManifest(chunksDir);
      for (const entry of fs.readdirSync(chunksDir, { withFileTypes: true })) {
        const nm = entry.name;
        if (nm.startsWith('.') || nm.includes('.tmp.') || !nm.startsWith('chunk_') || !nm.toLowerCase().endsWith('.mov')) continue;
        if (!entry.isFile()) continue;
        const st = fs.statSync(path.join(chunksDir, nm));
        diskChunkNames.add(nm);
        const mInfo = manifest[nm] && typeof manifest[nm] === 'object' ? manifest[nm] : {};
        chunksTotalBytes += st.size;
        chunks.push({
          filename: nm,
          hash: mInfo.hash || nm.slice('chunk_'.length, -'.mov'.length),
          size: st.size,
          mtimeMs: st.mtimeMs,
          createdAt: mInfo.createdAt || st.mtime.toISOString(),
          segmentIndex: Number.isInteger(mInfo.segmentIndex) ? mInfo.segmentIndex : null,
          startFrame: Number.isInteger(mInfo.startFrame) ? mInfo.startFrame : null,
          endFrame: Number.isInteger(mInfo.endFrame) ? mInfo.endFrame : null,
          durationFrames: Number.isInteger(mInfo.durationFrames) ? mInfo.durationFrames : null,
          durationSec: Number(mInfo.durationSec || 0),
          outW: Number(mInfo.outW || 0),
          outH: Number(mInfo.outH || 0),
          outFps: Number(mInfo.outFps || 0),
          codec: String(mInfo.codec || ''),
          encoderUsed: String(mInfo.encoderUsed || ''),
        });
      }
      let dirty = false;
      for (const k of Object.keys(manifest)) {
        if (!diskChunkNames.has(k)) { delete manifest[k]; dirty = true; }
      }
      if (dirty) {
        try { writeExportChunksManifest(chunksDir, manifest); } catch {}
      }
    }
    chunks.sort((a, b) => {
      const sa = Number.isInteger(a.segmentIndex) ? a.segmentIndex : 999999;
      const sb = Number.isInteger(b.segmentIndex) ? b.segmentIndex : 999999;
      return (sa - sb) || (b.mtimeMs - a.mtimeMs) || a.filename.localeCompare(b.filename);
    });
    const t1 = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
    const currentTimelineFrames24 = computeTrack1DurationFrames(t1, project.transitions || []);
    res.json({
      exports: items,
      exportsDir: pathsObj.exportsDir,
      chunks,
      chunksDir,
      chunksTotalBytes,
      currentTimelineFrames24,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/exports/chunks', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    for (const j of exportJobs.values()) {
      if (j.projectId === pathsObj.id && (j.status === 'running' || j.status === 'cancelling')) {
        return res.status(409).json({ error: 'Cannot clean export chunks while an export is running.' });
      }
    }
    const chunksDir = pathsObj.exportChunksDir;
    let deletedCount = 0;
    let freedBytes = 0;
    if (fs.existsSync(chunksDir)) {
      const chunksReal = fs.realpathSync(chunksDir);
      for (const entry of fs.readdirSync(chunksReal, { withFileTypes: true })) {
        const nm = entry.name;
        if (nm.startsWith('.') || nm.includes('.tmp.') || !nm.startsWith('chunk_') || !nm.toLowerCase().endsWith('.mov')) continue;
        if (entry.isSymbolicLink() || !entry.isFile()) continue;
        try {
          const rp = fs.realpathSync(path.join(chunksReal, nm));
          if (!rp.startsWith(chunksReal + path.sep)) continue;
          const sz = fs.statSync(rp).size;
          fs.unlinkSync(rp);
          deletedCount += 1;
          freedBytes += sz;
        } catch {}
      }
      try { writeExportChunksManifest(chunksDir, {}); } catch {}
    }
    res.json({ ok: true, deletedCount, freedBytes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/exports/chunks/:filename', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const safeName = path.basename(decodeURIComponent(String(req.params.filename || '')));
    if (!safeName || safeName.startsWith('.') || safeName.includes('.tmp.') || !safeName.startsWith('chunk_') || !safeName.toLowerCase().endsWith('.mov')) {
      return res.status(400).json({ error: 'Invalid chunk filename' });
    }
    for (const j of exportJobs.values()) {
      if (j.projectId === pathsObj.id && (j.status === 'running' || j.status === 'cancelling')) {
        return res.status(409).json({ error: 'Cannot delete export chunk while an export is running.' });
      }
    }
    const chunksDir = pathsObj.exportChunksDir;
    const chunksReal = fs.realpathSync(chunksDir);
    const rawTarget = path.join(chunksReal, safeName);
    let lst;
    try { lst = fs.lstatSync(rawTarget); } catch { return res.status(404).json({ error: 'Chunk file not found' }); }
    if (lst.isSymbolicLink() || !lst.isFile()) return res.status(404).json({ error: 'Chunk file not found' });
    const targetReal = fs.realpathSync(rawTarget);
    if (!targetReal.startsWith(chunksReal + path.sep)) return res.status(400).json({ error: 'Invalid chunk path' });
    fs.unlinkSync(targetReal);
    pruneManifestDeletedFiles(chunksDir, [safeName]);
    res.json({ ok: true, deleted: safeName, freedBytes: lst.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/projects/:id/exports/file/:filename', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    const safeName = path.basename(decodeURIComponent(String(req.params.filename || '')));
    if (!safeName || safeName.startsWith('.') || !safeName.toLowerCase().endsWith('.mp4')) {
      return res.status(400).json({ error: 'Invalid exported filename' });
    }
    const exportsReal = path.resolve(pathsObj.exportsDir);
    const targetReal = path.resolve(exportsReal, safeName);
    if (!targetReal.startsWith(exportsReal + path.sep)) {
      return res.status(400).json({ error: 'Invalid export path' });
    }
    if (!fs.existsSync(targetReal) || !fs.statSync(targetReal).isFile()) {
      return res.status(404).json({ error: 'Exported file not found' });
    }
    for (const j of exportJobs.values()) {
      if (j.projectId === pathsObj.id && (j.status === 'running' || j.status === 'cancelling') && j.filename === safeName) {
        return res.status(409).json({ error: 'Cannot delete file while export is still running' });
      }
    }
    fs.unlinkSync(targetReal);
    deleteExportMeta(pathsObj.exportsDir, [safeName]);
    res.json({ ok: true, deleted: safeName });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/exports/file/:filename', (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).send('Invalid project id');
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(pathsObj.exportsDir, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).send('Exported file not found');
  res.download(filePath, safeName);
});

app.post('/api/projects/:id/exports/:jobId/cancel', (req, res) => {
  const job = exportJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Export job not found' });
  }
  if (job.status !== 'running' && job.status !== 'cancelling') {
    return res.json({ ok: true, job });
  }
  const rt = exportJobRuntime.get(req.params.jobId);
  if (rt) {
    rt.cancelled = true;
    if (rt.child) terminateExportChildGracefully(rt.child);
  }
  job.status = 'cancelling';
  job.stage = 'cancelling';
  return res.json({ ok: true, job });
});

app.get('/api/projects/:id/exports/:jobId', (req, res) => {
  const job = exportJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Export job not found' });
  }
  res.json({ job });
});

// ---------------------------------------------------------------------------
// Integrated Hardware-Aware Song Mastering Pipeline (5 Stages)
// ---------------------------------------------------------------------------

const MASTER_PRESETS = {
  streaming: {
    label: 'Streaming Modern (-14 LUFS)',
    targetLufs: -14.0,
    truePeak: -1.0,
    targetLra: 11.0,
    hpHz: 30.0,
    lowMidCutDb: -1.5,
    presenceDb: 1.5,
    airDb: 1.5,
    stereoWidthPct: 112.0,
    monoBassEnabled: true,
    compThresholdDb: -16.0,
    compRatio: 2.0,
    compAttackMs: 35.0,
    compReleaseMs: 180.0,
    warmthPct: 18.0,
  },
  broadcast: {
    label: 'Broadcast / Cinema (-16 LUFS)',
    targetLufs: -16.0,
    truePeak: -1.0,
    targetLra: 11.0,
    hpHz: 35.0,
    lowMidCutDb: -2.0,
    presenceDb: 1.0,
    airDb: 0.8,
    stereoWidthPct: 105.0,
    monoBassEnabled: true,
    compThresholdDb: -18.0,
    compRatio: 1.8,
    compAttackMs: 40.0,
    compReleaseMs: 220.0,
    warmthPct: 10.0,
  },
  acoustic: {
    label: 'Dynamic Acoustic (-18 LUFS)',
    targetLufs: -18.0,
    truePeak: -1.0,
    targetLra: 13.0,
    hpHz: 28.0,
    lowMidCutDb: -0.8,
    presenceDb: 0.6,
    airDb: 1.0,
    stereoWidthPct: 108.0,
    monoBassEnabled: true,
    compThresholdDb: -20.0,
    compRatio: 1.5,
    compAttackMs: 50.0,
    compReleaseMs: 260.0,
    warmthPct: 8.0,
  },
  custom: { label: 'Custom' },
};

function fmtMasterNum(val, decimals = 2) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '0';
  let text = num.toFixed(decimals);
  if (text.includes('.')) text = text.replace(/0+$/, '').replace(/\.$/, '');
  return text === '-0' ? '0' : text;
}

function clampMasterNum(val, lo, hi, fallback) {
  if (val === undefined || val === null || typeof val === 'boolean') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(lo, Math.min(hi, num));
}

function normalizeMasterSettings(raw, presetName = null) {
  const src = raw && typeof raw === 'object' ? raw : {};
  let preset = String(presetName || src.preset || 'streaming').trim().toLowerCase();
  if (!MASTER_PRESETS[preset]) preset = 'streaming';
  const base = { ...MASTER_PRESETS[preset === 'custom' ? 'streaming' : preset], preset };
  const pick = (k, lo, hi) => Number(clampMasterNum(src[k], lo, hi, base[k]).toFixed(2));
  const monoRaw = src.monoBassEnabled !== undefined ? src.monoBassEnabled : base.monoBassEnabled;
  const monoEnabled = typeof monoRaw === 'string'
    ? ['1', 'true', 'yes', 'on'].includes(monoRaw.trim().toLowerCase())
    : Boolean(monoRaw);
  return {
    preset,
    targetLufs: pick('targetLufs', -24, -8),
    truePeak: pick('truePeak', -3, -0.2),
    targetLra: pick('targetLra', 5, 18),
    hpHz: pick('hpHz', 0, 120),
    lowMidCutDb: pick('lowMidCutDb', -6, 3),
    presenceDb: pick('presenceDb', -4, 6),
    airDb: pick('airDb', -4, 6),
    stereoWidthPct: pick('stereoWidthPct', 50, 160),
    monoBassEnabled: monoEnabled,
    compThresholdDb: pick('compThresholdDb', -36, -4),
    compRatio: pick('compRatio', 1, 6),
    compAttackMs: pick('compAttackMs', 5, 120),
    compReleaseMs: pick('compReleaseMs', 40, 600),
    warmthPct: pick('warmthPct', 0, 100),
  };
}

function normalizeStemGains(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const k of ['vocals', 'drums', 'bass', 'other']) {
    out[k] = Number(clampMasterNum(src[k], -24, 12, 0).toFixed(2));
  }
  return out;
}

function parseLoudnormJson(stderrText) {
  const matches = String(stderrText || '').match(/\{[^{}]*"(?:input_i|output_i)"[^{}]*\}/g);
  if (!matches || matches.length === 0) return null;
  try {
    const parsed = JSON.parse(matches[matches.length - 1]);
    const numOrNull = (key) => {
      const val = parsed[key];
      if (val === undefined || val === null || typeof val === 'boolean') return null;
      const f = Number(val);
      return Number.isFinite(f) ? Number(f.toFixed(3)) : null;
    };
    return {
      input_i: numOrNull('input_i'),
      input_tp: numOrNull('input_tp'),
      input_lra: numOrNull('input_lra'),
      input_thresh: numOrNull('input_thresh'),
      output_i: numOrNull('output_i'),
      output_tp: numOrNull('output_tp'),
      output_lra: numOrNull('output_lra'),
      output_thresh: numOrNull('output_thresh'),
      target_offset: numOrNull('target_offset'),
    };
  } catch {
    return null;
  }
}

function buildMasterDspFilterComplex(settings) {
  const s = normalizeMasterSettings(settings);
  const eqParts = [];
  if (s.hpHz > 0.5) eqParts.push(`highpass=f=${fmtMasterNum(s.hpHz, 1)}`);
  if (Math.abs(s.lowMidCutDb) >= 0.05) eqParts.push(`equalizer=f=250:width_type=q:w=1.2:g=${fmtMasterNum(s.lowMidCutDb, 2)}`);
  if (Math.abs(s.presenceDb) >= 0.05) eqParts.push(`equalizer=f=3000:width_type=q:w=1.0:g=${fmtMasterNum(s.presenceDb, 2)}`);
  if (Math.abs(s.airDb) >= 0.05) eqParts.push(`treble=f=10000:g=${fmtMasterNum(s.airDb, 2)}`);

  const widthRatio = Math.max(0.015625, Math.min(4.0, s.stereoWidthPct / 100.0));
  let headGraph;
  if (s.monoBassEnabled) {
    const pre = eqParts.length ? eqParts.join(',') : 'anull';
    headGraph =
      `[0:a]${pre},asplit=2[mlow][mhigh];` +
      `[mlow]lowpass=f=120,stereotools=slev=0.015625[mlowm];` +
      `[mhigh]highpass=f=120,stereotools=slev=${fmtMasterNum(widthRatio, 4)}[mhighw];` +
      `[mlowm][mhighw]amix=inputs=2:normalize=0:dropout_transition=0`;
  } else {
    const chain = [...eqParts];
    if (Math.abs(s.stereoWidthPct - 100) >= 0.5) {
      chain.push(`stereotools=slev=${fmtMasterNum(widthRatio, 4)}`);
    }
    headGraph = `[0:a]${chain.length ? chain.join(',') : 'anull'}`;
  }

  const postParts = [];
  if (s.compRatio > 1.05) {
    const threshLin = Math.max(0.001, Math.min(1.0, Math.pow(10, s.compThresholdDb / 20)));
    postParts.push(
      `acompressor=threshold=${threshLin.toFixed(6)}:ratio=${fmtMasterNum(s.compRatio, 2)}:attack=${fmtMasterNum(s.compAttackMs, 1)}:release=${fmtMasterNum(s.compReleaseMs, 1)}:knee=2.5:makeup=1`
    );
  }
  if (s.warmthPct > 0.5) {
    const softThresh = Math.max(0.55, Math.min(1.0, 1.0 - (s.warmthPct / 100.0) * 0.40));
    postParts.push(`asoftclip=type=tanh:threshold=${softThresh.toFixed(4)}:output=1:oversample=2`);
  }
  const limitLin = Math.max(0.0625, Math.min(1.0, Math.pow(10, s.truePeak / 20)));
  postParts.push(`alimiter=limit=${limitLin.toFixed(6)}:attack=5:release=50:level=0`);

  return `${headGraph},${postParts.join(',')}[outa]`;
}

async function runFfmpegMasterCmd(args) {
  if (!ffmpegPath) throw new Error('FFmpeg binary is not available');
  const res = await spawnAsync(ffmpegPath, args);
  if (res.code !== 0) {
    const tail = String(res.stderr || '').trim().split(/\r?\n/).slice(-10).join('\n');
    throw new Error(`FFmpeg mastering command failed (code ${res.code}): ${tail || 'unknown error'}`);
  }
  return res.stderr || '';
}

async function encodeMasteredAudioFile(stage4Wav, outPath, targetFmt) {
  const fmt = ALLOWED_MASTER_FORMATS.has(String(targetFmt || '').toLowerCase()) ? String(targetFmt).toLowerCase() : 'm4a';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const parsed = path.parse(outPath);
  const tmpPath = path.join(parsed.dir, `${parsed.name}.tmp_${crypto.randomBytes(4).toString('hex')}.${fmt}`);
  const codecArgs = fmt === 'mp3'
    ? ['-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '48000', '-ac', '2']
    : fmt === 'wav'
      ? ['-c:a', 'pcm_s24le', '-ar', '48000', '-ac', '2']
      : ['-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart'];
  try {
    await runFfmpegMasterCmd(['-hide_banner', '-loglevel', 'error', '-y', '-i', stage4Wav, '-vn', ...codecArgs, tmpPath]);
    fs.renameSync(tmpPath, outPath);
    return outPath;
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function findDemucsStemsInDir(rootDir) {
  const found = {};
  const wanted = { 'vocals.wav': 'vocals', 'drums.wav': 'drums', 'bass.wav': 'bass', 'other.wav': 'other' };
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        const k = wanted[ent.name.toLowerCase()];
        if (k && !found[k]) found[k] = full;
      }
    }
  };
  walk(rootDir);
  return found;
}

async function measureLoudnorm(wavPath, targetLufs, truePeak, targetLra) {
  const af = `loudnorm=I=${fmtMasterNum(targetLufs, 2)}:TP=${fmtMasterNum(truePeak, 2)}:LRA=${fmtMasterNum(targetLra, 2)}:print_format=json`;
  const stderrText = await runFfmpegMasterCmd(['-hide_banner', '-nostats', '-i', wavPath, '-vn', '-af', af, '-f', 'null', '-']);
  return parseLoudnormJson(stderrText);
}

async function runMasterPipelineWorker(jobId, plan) {
  const job = masterJobs.get(jobId);
  if (!job) return;
  const { pathsObj, jobDir, settings, stemGains, hardware: hw } = plan;
  fs.mkdirSync(jobDir, { recursive: true });
  fs.mkdirSync(pathsObj.cacheDir, { recursive: true });

  const stage1Wav = path.join(jobDir, 'stage1_f32.wav');
  const stage2Wav = path.join(jobDir, 'stage2_stems_f32.wav');
  const stage2MatchWav = path.join(jobDir, 'stage2_match_f32.wav');
  const stage3Wav = path.join(jobDir, 'stage3_dsp_f32.wav');
  const stage4Wav = path.join(jobDir, 'stage4_mastered_f32.wav');
  const origPreviewWav = path.join(jobDir, 'original_preview.wav');
  const mastPreviewWav = path.join(jobDir, 'mastered_preview.wav');
  const origPeaksLeaf = `${jobId}_orig_peaks.json`;
  const mastPeaksLeaf = `${jobId}_mast_peaks.json`;
  const origPeaksPath = path.join(pathsObj.cacheDir, origPeaksLeaf);
  const mastPeaksPath = path.join(pathsObj.cacheDir, mastPeaksLeaf);
  const warnings = [];

  try {
    job.stage = 'stage1_decode';
    job.stageLabel = 'Stage 1/4: Decoding to 32-bit float (48 kHz)...';
    job.percent = 10;
    await runFfmpegMasterCmd([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', plan.inputPath, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le', stage1Wav,
    ]);
    await runFfmpegMasterCmd([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', stage1Wav, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le', origPreviewWav,
    ]);
    await generateWaveformPeaks(stage1Wav, origPeaksPath, 800);
    const projEnc = encodeURIComponent(pathsObj.id);
    const jobEnc = encodeURIComponent(jobId);
    job.originalPeaksUrl = fs.existsSync(origPeaksPath) ? `/api/projects/${projEnc}/cache/${encodeURIComponent(origPeaksLeaf)}` : null;

    const beforeRaw = (await measureLoudnorm(stage1Wav, settings.targetLufs, settings.truePeak, settings.targetLra)) || {};
    const beforeMetrics = {
      integratedLufs: beforeRaw.input_i,
      truePeakDbtp: beforeRaw.input_tp,
      lraLu: beforeRaw.input_lra,
      thresholdLufs: beforeRaw.input_thresh,
    };
    job.metrics = { before: beforeMetrics, after: null };
    job.percent = 22;

    let currentWav = stage1Wav;

    if (plan.useStems) {
      job.stage = 'stage2_stems';
      job.stageLabel = `Stage 2/4: Separating 4 stems (${hw.stemModeLabel || 'CPU'})...`;
      job.percent = 30;
      const stemsOutDir = path.join(jobDir, 'stems');
      fs.mkdirSync(stemsOutDir, { recursive: true });
      const demucsExe = plan.demucsPath;
      const isPy = demucsExe.toLowerCase().endsWith('.py');
      const pyBin = process.platform === 'win32' ? 'python' : 'python3';
      const cmdBin = isPy ? pyBin : demucsExe;
      const jobsN = Math.max(1, Number(hw.recommendedJobs) || 2);
      const segLen = Number(hw.recommendedSegment) || 7;
      const demucsLeaf = path.basename(demucsExe).toLowerCase();

      const attemptFlags = hw.isAppleSilicon
        ? (demucsLeaf.includes('mlx')
            ? [
                ['-o', stemsOutDir, '--jobs', String(jobsN), '--segment', String(segLen), currentWav],
                ['-d', 'cpu', '--jobs', String(jobsN), '--segment', String(segLen), '-o', stemsOutDir, currentWav],
              ]
            : [
                ['-d', 'mps', '--jobs', String(jobsN), '--segment', String(segLen), '-o', stemsOutDir, currentWav],
                ['-d', 'cpu', '--jobs', String(jobsN), '--segment', String(segLen), '-o', stemsOutDir, currentWav],
              ])
        : [['-d', 'cpu', '--jobs', String(jobsN), '--segment', String(segLen), '-o', stemsOutDir, currentWav]];

      let demucsOk = false;
      let lastErr = '';
      for (let i = 0; i < attemptFlags.length; i += 1) {
        const flags = attemptFlags[i];
        job.demucsArgsUsed = flags;
        const fullArgs = isPy ? [demucsExe, ...flags] : flags;
        const res = await spawnAsync(cmdBin, fullArgs);
        if (res.code === 0) {
          demucsOk = true;
          if (i > 0) warnings.push('MPS stem execution fell back to multi-threaded CPU mode.');
          break;
        }
        lastErr = String(res.stderr || res.stdout || '').trim();
      }
      if (!demucsOk) {
        throw new Error(`Stem separation failed: ${lastErr.split(/\r?\n/).slice(-6).join('\n') || 'unknown error'}`);
      }

      job.percent = 48;
      const stemsMap = findDemucsStemsInDir(stemsOutDir);
      const ordered = ['vocals', 'drums', 'bass', 'other'].filter((k) => stemsMap[k]).map((k) => [k, stemsMap[k]]);
      if (ordered.length === 0) {
        throw new Error(`Demucs completed but produced no recognized stem WAV files in ${stemsOutDir}`);
      }
      const sumArgs = ['-hide_banner', '-loglevel', 'error', '-y'];
      const fcLines = [];
      const mixPads = [];
      ordered.forEach(([stemName, stemPath], idx) => {
        sumArgs.push('-i', stemPath);
        const pad = `s${idx}`;
        fcLines.push(`[${idx}:a]volume=${fmtMasterNum(stemGains[stemName] || 0, 2)}dB[${pad}]`);
        mixPads.push(`[${pad}]`);
      });
      fcLines.push(`${mixPads.join('')}amix=inputs=${ordered.length}:normalize=0:dropout_transition=0,aresample=48000[stemsum]`);
      await runFfmpegMasterCmd([...sumArgs, '-filter_complex', fcLines.join(';'), '-map', '[stemsum]', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le', stage2Wav]);
      currentWav = stage2Wav;
    }

    if (plan.useMatchering && plan.matcheringPath && plan.referencePath) {
      job.stage = 'stage2_matchering';
      job.stageLabel = 'Applying Matchering reference curve...';
      job.percent = 54;
      const mExe = plan.matcheringPath;
      const isPy = mExe.toLowerCase().endsWith('.py');
      const pyBin = process.platform === 'win32' ? 'python' : 'python3';
      const mRes = await spawnAsync(isPy ? pyBin : mExe, isPy ? [mExe, currentWav, plan.referencePath, stage2MatchWav] : [currentWav, plan.referencePath, stage2MatchWav]);
      if (mRes.code === 0 && fs.existsSync(stage2MatchWav) && fs.statSync(stage2MatchWav).size > 0) {
        currentWav = stage2MatchWav;
      } else {
        const tail = String(mRes.stderr || mRes.stdout || '').trim().split(/\r?\n/).slice(-1)[0];
        warnings.push(`Matchering pass skipped: ${tail || 'non-zero exit'}`);
      }
    }

    job.stage = 'stage3_dsp';
    job.stageLabel = 'Stage 3/4: Applying Mastering EQ, Stereo, Glue Compression & Limiter...';
    job.percent = 65;
    job.warnings = [...warnings];
    const fcDsp = buildMasterDspFilterComplex(settings);
    await runFfmpegMasterCmd([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', currentWav, '-filter_complex', fcDsp, '-map', '[outa]',
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le', stage3Wav,
    ]);

    job.stage = 'stage4_loudnorm';
    job.stageLabel = 'Stage 4/4: Running Two-Pass EBU R128 Loudness Normalization...';
    job.percent = 82;
    const p1 = await measureLoudnorm(stage3Wav, settings.targetLufs, settings.truePeak, settings.targetLra);
    const linearReady = Boolean(p1 && p1.input_i !== null && p1.input_tp !== null && p1.input_lra !== null && p1.input_thresh !== null && p1.target_offset !== null);
    let lnFilter;
    if (linearReady) {
      lnFilter =
        `loudnorm=I=${fmtMasterNum(settings.targetLufs, 2)}:TP=${fmtMasterNum(settings.truePeak, 2)}:LRA=${fmtMasterNum(settings.targetLra, 2)}:` +
        `measured_I=${fmtMasterNum(p1.input_i, 3)}:measured_TP=${fmtMasterNum(p1.input_tp, 3)}:measured_LRA=${fmtMasterNum(p1.input_lra, 3)}:` +
        `measured_thresh=${fmtMasterNum(p1.input_thresh, 3)}:offset=${fmtMasterNum(p1.target_offset, 3)}:linear=true:print_format=json`;
    } else {
      warnings.push('Input had near-silent measurements; applied single-pass loudnorm fallback.');
      lnFilter = `loudnorm=I=${fmtMasterNum(settings.targetLufs, 2)}:TP=${fmtMasterNum(settings.truePeak, 2)}:LRA=${fmtMasterNum(settings.targetLra, 2)}:print_format=json`;
    }
    const p2Stderr = await runFfmpegMasterCmd([
      '-hide_banner', '-nostats', '-y',
      '-i', stage3Wav, '-vn', '-af', lnFilter,
      '-ac', '2', '-ar', '48000', '-c:a', 'pcm_f32le', stage4Wav,
    ]);
    const afterRaw = parseLoudnormJson(p2Stderr) || {};
    let afterMetrics;
    if (afterRaw.output_i === null || afterRaw.output_i === undefined) {
      const verifyRaw = (await measureLoudnorm(stage4Wav, settings.targetLufs, settings.truePeak, settings.targetLra)) || {};
      afterMetrics = {
        integratedLufs: verifyRaw.input_i,
        truePeakDbtp: verifyRaw.input_tp,
        lraLu: verifyRaw.input_lra,
        thresholdLufs: verifyRaw.input_thresh,
      };
    } else {
      afterMetrics = {
        integratedLufs: afterRaw.output_i,
        truePeakDbtp: afterRaw.output_tp,
        lraLu: afterRaw.output_lra,
        thresholdLufs: afterRaw.output_thresh,
      };
    }

    await runFfmpegMasterCmd([
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', stage4Wav, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s24le', mastPreviewWav,
    ]);
    await generateWaveformPeaks(stage4Wav, mastPeaksPath, 800);
    const mastPeaksUrl = fs.existsSync(mastPeaksPath) ? `/api/projects/${projEnc}/cache/${encodeURIComponent(mastPeaksLeaf)}` : null;

    const targetFmt = plan.targetFormat;
    await encodeMasteredAudioFile(stage4Wav, path.join(jobDir, `mastered_out.${targetFmt}`), targetFmt);

    job.status = 'completed';
    job.stage = 'completed';
    job.stageLabel = 'Mastering complete';
    job.percent = 100;
    job.warnings = warnings;
    job.metrics = { before: beforeMetrics, after: afterMetrics };
    job.masteredAudioUrl = `/api/projects/${projEnc}/master/${jobEnc}/audio/mastered`;
    job.masteredPeaksUrl = mastPeaksUrl;
    job.downloadUrl = `/api/projects/${projEnc}/master/${jobEnc}/download?format=${targetFmt}`;
    job.stage4WavPath = stage4Wav;
    job.origPreviewPath = origPreviewWav;
    job.mastPreviewPath = mastPreviewWav;
    job.completedAt = new Date().toISOString();
  } catch (err) {
    job.status = 'failed';
    job.stage = 'failed';
    job.stageLabel = 'Mastering failed';
    job.error = err.message || 'Song mastering failed';
    job.warnings = warnings;
    job.completedAt = new Date().toISOString();
  }
}

function publicMasterJobView(job) {
  if (!job) return null;
  const copy = JSON.parse(JSON.stringify(job));
  delete copy.stage4WavPath;
  delete copy.origPreviewPath;
  delete copy.mastPreviewPath;
  return copy;
}

const masterUploadStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(MASTER_TMP_UPLOAD_DIR, { recursive: true });
    cb(null, MASTER_TMP_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const safe = sanitizeFilenameComponent(path.basename(file.originalname || 'song')).trim() || 'song';
    cb(null, `gcut_master_${crypto.randomBytes(4).toString('hex')}_${safe}`);
  },
});
const masterUploadMiddleware = multer({ storage: masterUploadStorage });

app.post('/api/projects/:id/master/upload', masterUploadMiddleware.any(), (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  const uploaded = req.files || [];
  const cleanup = () => {
    for (const f of uploaded) {
      try { if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch {}
    }
  };
  if (!pathsObj || !fs.existsSync(pathsObj.jsonFile)) {
    cleanup();
    return res.status(pathsObj ? 404 : 400).json({ error: pathsObj ? 'Project not found' : 'Invalid project id' });
  }
  if (uploaded.length === 0) {
    return res.status(400).json({ error: 'No audio or media file uploaded' });
  }
  const f0 = uploaded[0];
  for (const extra of uploaded.slice(1)) {
    try { if (extra.path && fs.existsSync(extra.path)) fs.unlinkSync(extra.path); } catch {}
  }
  const origName = path.basename(f0.originalname || f0.path);
  const extLow = path.extname(origName).toLowerCase();
  if (!ALLOWED_MASTER_UPLOAD_EXTS.has(extLow)) {
    cleanup();
    return res.status(400).json({ error: `Unsupported song format: ${extLow || origName}` });
  }
  const uploadId = `mup_${crypto.randomBytes(6).toString('hex')}`;
  const rawFmt = extLow.replace(/^\./, '');
  const normFmt = ALLOWED_MASTER_FORMATS.has(rawFmt) ? rawFmt : 'm4a';
  const sizeBytes = fs.statSync(f0.path).size;
  masterUploads.set(uploadId, {
    id: uploadId,
    projectId: pathsObj.id,
    path: f0.path,
    filename: origName,
    format: normFmt,
    sizeBytes,
    createdAt: new Date().toISOString(),
  });
  return res.json({ ok: true, uploadId, filename: origName, format: normFmt, sizeBytes });
});

app.post('/api/projects/:id/master/start', (req, res) => {
  if (!ffmpegPath) {
    return res.status(400).json({ error: 'FFmpeg not found. Open Tools Setup to register static FFmpeg first.' });
  }
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });

  try {
    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    ensureProjectDirs(pathsObj);

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const jobId = `mst_${crypto.randomBytes(6).toString('hex')}`;
    const jobDir = path.join(pathsObj.cacheDir, `master_${jobId}`);
    fs.mkdirSync(jobDir, { recursive: true });

    const sourceId = String(body.sourceId || '').trim() || null;
    const uploadId = String(body.uploadId || '').trim() || null;
    let inputPath = null;
    let inputName = null;
    let inputMediaType = 'audio';

    if (sourceId) {
      const src = (project.sources || []).find((s) => s && s.id === sourceId);
      if (!src) return res.status(404).json({ error: 'Selected source was not found in project' });
      if (!src.hasAudio) return res.status(400).json({ error: 'Selected clip has no audio stream to master' });
      if (!src.path || !fs.existsSync(String(src.path))) return res.status(404).json({ error: 'Source file is missing on disk' });
      inputPath = String(src.path);
      inputName = String(src.name || path.basename(inputPath));
      inputMediaType = String(src.mediaType || 'audio');
    } else if (uploadId) {
      const up = masterUploads.get(uploadId);
      if (!up || up.projectId !== pathsObj.id) return res.status(404).json({ error: 'Uploaded song session not found or expired' });
      if (!fs.existsSync(up.path)) return res.status(404).json({ error: 'Uploaded song file is no longer on disk' });
      inputName = up.filename;
      const ext = path.extname(inputName).toLowerCase() || '.audio';
      const copiedIn = path.join(jobDir, `uploaded_input${ext}`);
      fs.copyFileSync(up.path, copiedIn);
      inputPath = copiedIn;
      inputMediaType = VIDEO_EXTENSIONS.has(ext) ? 'video' : 'audio';
    } else {
      return res.status(400).json({ error: 'Provide either sourceId or uploadId' });
    }

    const hw = detectHostHardware();
    const regTools = buildToolRegistrySnapshot(false).tools || {};
    const useStems = Boolean(body.useStems);
    let demucsPath = null;
    if (useStems) {
      const dEntry = regTools.demucs || {};
      if (!dEntry.verified || !dEntry.path || !fs.existsSync(String(dEntry.path))) {
        return res.status(400).json({ error: 'Stem Separation requires a verified Demucs CLI tool in Tools Setup.' });
      }
      if (dEntry.isAppBundle || String(dEntry.path).toLowerCase().endsWith('.app')) {
        return res.status(400).json({ error: 'Registered stem tool is a GUI .app bundle; register CLI demucs or demucs-mlx for in-app stems.' });
      }
      demucsPath = String(dEntry.path);
    }

    const useMatchering = Boolean(body.useMatchering);
    let matcheringPath = null;
    let referencePath = null;
    if (useMatchering) {
      const mEntry = regTools.matchering || {};
      if (!mEntry.verified || !mEntry.path || !fs.existsSync(String(mEntry.path))) {
        return res.status(400).json({ error: 'Matchering requires a verified Matchering CLI tool in Tools Setup.' });
      }
      matcheringPath = String(mEntry.path);
      const refSid = String(body.referenceSourceId || '').trim();
      if (refSid) {
        const refSrc = (project.sources || []).find((s) => s && s.id === refSid);
        if (refSrc && refSrc.path && fs.existsSync(String(refSrc.path))) referencePath = String(refSrc.path);
      } else if (body.referencePath && fs.existsSync(String(body.referencePath))) {
        referencePath = String(body.referencePath);
      }
      if (!referencePath) return res.status(400).json({ error: 'Matchering requires selecting a valid reference track in the project' });
    }

    let rawFmt = String(body.targetFormat || '').trim().toLowerCase();
    if (!ALLOWED_MASTER_FORMATS.has(rawFmt)) {
      const origExtFmt = path.extname(inputName || '').toLowerCase().replace(/^\./, '');
      rawFmt = ALLOWED_MASTER_FORMATS.has(origExtFmt) ? origExtFmt : 'm4a';
    }

    const settings = normalizeMasterSettings(body.settings, body.preset);
    const stemGains = normalizeStemGains(body.stemGains);
    const projEnc = encodeURIComponent(pathsObj.id);
    const jobEnc = encodeURIComponent(jobId);

    const job = {
      id: jobId,
      projectId: pathsObj.id,
      status: 'running',
      stage: 'stage1_decode',
      stageLabel: 'Queued for mastering...',
      percent: 2,
      inputName,
      inputSourceId: sourceId,
      inputMediaType,
      targetFormat: rawFmt,
      settings,
      useStems,
      stemGains,
      useMatchering,
      demucsArgsUsed: null,
      hardware: hw,
      metrics: { before: null, after: null },
      warnings: [],
      originalAudioUrl: `/api/projects/${projEnc}/master/${jobEnc}/audio/original`,
      masteredAudioUrl: null,
      originalPeaksUrl: null,
      masteredPeaksUrl: null,
      downloadUrl: null,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    masterJobs.set(jobId, job);

    res.status(202).json({ job: publicMasterJobView(job) });
    runMasterPipelineWorker(jobId, {
      pathsObj,
      jobDir,
      inputPath,
      inputName,
      targetFormat: rawFmt,
      settings,
      useStems,
      stemGains,
      demucsPath,
      useMatchering,
      matcheringPath,
      referencePath,
      hardware: hw,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/projects/:id/master/:jobId/audio/:variant', (req, res) => {
  const job = masterJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) return res.status(404).send('Mastering job not found');
  const variant = String(req.params.variant || '').trim().toLowerCase();
  const target = variant === 'original' ? job.origPreviewPath : variant === 'mastered' ? job.mastPreviewPath : null;
  if (variant !== 'original' && variant !== 'mastered') return res.status(400).send('Variant must be original or mastered');
  if (!target || !fs.existsSync(target)) return res.status(404).send('Master preview audio not ready yet');
  return sendRangeMediaFile(req, res, target, 'audio/wav');
});

app.get('/api/projects/:id/master/:jobId/download', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).send('Invalid project id');
  const job = masterJobs.get(req.params.jobId);
  if (!job || job.projectId !== pathsObj.id) return res.status(404).send('Mastering job not found');
  if (job.status !== 'completed' || !job.stage4WavPath || !fs.existsSync(job.stage4WavPath)) {
    return res.status(400).send('Mastered output is not ready yet');
  }
  const reqFmt = ALLOWED_MASTER_FORMATS.has(String(req.query.format || '').trim().toLowerCase())
    ? String(req.query.format).trim().toLowerCase()
    : (job.targetFormat || 'm4a');
  const jobDir = path.dirname(job.stage4WavPath);
  const outPath = path.join(jobDir, `mastered_out.${reqFmt}`);
  try {
    if (!fs.existsSync(outPath)) await encodeMasteredAudioFile(job.stage4WavPath, outPath, reqFmt);
    const stem = sanitizeFilenameComponent(path.parse(job.inputName || 'song').name).trim() || 'song';
    return res.download(outPath, `${stem}_mastered.${reqFmt}`);
  } catch (err) {
    return res.status(500).send(err.message);
  }
});

app.get('/api/projects/:id/master/:jobId', (req, res) => {
  const job = masterJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Mastering job not found' });
  }
  res.json({ job: publicMasterJobView(job) });
});

app.post('/api/projects/:id/master/:jobId/apply', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  const job = masterJobs.get(req.params.jobId);
  if (!job || job.projectId !== pathsObj.id) return res.status(404).json({ error: 'Mastering job not found' });
  if (job.status !== 'completed' || !job.stage4WavPath || !fs.existsSync(job.stage4WavPath)) {
    return res.status(400).json({ error: 'Mastering job is not completed yet' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const mode = String(body.mode || 'add_source').trim().toLowerCase();
  if (!['add_source', 'replace_timeline_audio', 'mux_video'].includes(mode)) {
    return res.status(400).json({ error: 'mode must be add_source, replace_timeline_audio, or mux_video' });
  }
  const rawFmt = String(body.format || job.targetFormat || 'm4a').trim().toLowerCase();
  const reqFmt = ALLOWED_MASTER_FORMATS.has(rawFmt) ? rawFmt : 'm4a';

  try {
    ensureProjectDirs(pathsObj);
    const stem = sanitizeFilenameComponent(path.parse(job.inputName || 'song').name).trim() || 'song';
    const destAudPath = getUniqueDestPath(pathsObj.sourcesDir, `${stem}_mastered.${reqFmt}`);
    await encodeMasteredAudioFile(job.stage4WavPath, destAudPath, reqFmt);
    const audioSource = await inspectAndCacheSource(pathsObj, pathsObj.id, destAudPath, path.basename(destAudPath), 'copied');

    let muxSource = null;
    let encoderUsed = 'copy';
    if (mode === 'mux_video') {
      const snapProj = readProjectJson(pathsObj);
      if (!snapProj) return res.status(404).json({ error: 'Project not found' });
      const vSid = String(body.videoSourceId || job.inputSourceId || '').trim();
      const vSrc = (snapProj.sources || []).find((s) => s && s.id === vSid && s.mediaType === 'video');
      if (!vSrc || !vSrc.path || !fs.existsSync(String(vSrc.path))) {
        return res.status(400).json({ error: 'Mux Video requires a valid video source in the project' });
      }
      const vStem = sanitizeFilenameComponent(path.parse(vSrc.name || 'video').name).trim() || 'video';
      const destMp4Path = getUniqueDestPath(pathsObj.sourcesDir, `${vStem}_mastered.mp4`);
      const reencode = Boolean(body.reencode);
      const reqCodec = String(body.codec || '').toLowerCase() === 'h265' ? 'h265' : 'h264';

      let muxDone = false;
      if (!reencode) {
        const cres = await spawnAsync(ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', String(vSrc.path), '-i', destAudPath,
          '-map', '0:v:0', '-map', '1:a:0',
          '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k',
          '-shortest', '-movflags', '+faststart', destMp4Path,
        ]);
        if (cres.code === 0 && fs.existsSync(destMp4Path) && fs.statSync(destMp4Path).size > 0) {
          muxDone = true;
          encoderUsed = 'copy';
        } else if (fs.existsSync(destMp4Path)) {
          try { fs.unlinkSync(destMp4Path); } catch {}
        }
      }
      if (!muxDone) {
        let vArgs;
        if (reqCodec === 'h265' && hwSupport.hevc_videotoolbox) {
          vArgs = ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-q:v', '85', '-tag:v', 'hvc1'];
          encoderUsed = 'hevc_videotoolbox';
        } else if (reqCodec === 'h264' && hwSupport.h264_videotoolbox) {
          vArgs = ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-q:v', '85'];
          encoderUsed = 'h264_videotoolbox';
        } else {
          vArgs = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16'];
          encoderUsed = 'libx264';
        }
        await runFfmpegMasterCmd([
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', String(vSrc.path), '-i', destAudPath,
          '-map', '0:v:0', '-map', '1:a:0',
          ...vArgs, '-c:a', 'aac', '-b:a', '256k', '-shortest', '-movflags', '+faststart', destMp4Path,
        ]);
      }
      muxSource = await inspectAndCacheSource(pathsObj, pathsObj.id, destMp4Path, path.basename(destMp4Path), 'copied');
    }

    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);
    project.sources.push(audioSource);
    if (muxSource) project.sources.push(muxSource);

    if (mode === 'replace_timeline_audio') {
      const tracks = project.tracks;
      const targetClipId = String(body.targetClipId || '').trim();
      const maxAudFrames = Math.max(1, Math.round((Number(audioSource.durationSec) || 1) * FPS));
      let replaced = false;

      for (const tk of AUDIO_TRACK_KEYS) {
        for (const c of (tracks[tk] || [])) {
          if (c && ((targetClipId && c.id === targetClipId) || (!targetClipId && job.inputSourceId && c.sourceId === job.inputSourceId))) {
            c.sourceId = audioSource.id;
            c.inFrame = Math.min(Math.max(0, Math.round(Number(c.inFrame) || 0)), maxAudFrames - 1);
            c.outFrame = Math.min(Math.max(c.inFrame + 1, Math.round(Number(c.outFrame) || maxAudFrames)), maxAudFrames);
            replaced = true;
          }
        }
      }

      if (!replaced) {
        const vTargets = (tracks.track1 || []).filter(
          (c) => c && ((targetClipId && c.id === targetClipId) || (!targetClipId && job.inputSourceId && c.sourceId === job.inputSourceId))
        );
        for (const vc of vTargets) {
          const existingA0 = (tracks.track0 || []).find((c) => c && c.linkedVideoClipId === vc.id);
          if (existingA0) {
            existingA0.sourceId = audioSource.id;
            existingA0.inFrame = Math.min(Math.max(0, Math.round(Number(existingA0.inFrame) || 0)), maxAudFrames - 1);
            existingA0.outFrame = Math.min(Math.max(existingA0.inFrame + 1, Math.round(Number(existingA0.outFrame) || maxAudFrames)), maxAudFrames);
          } else {
            const inF = Math.min(Math.max(0, Math.round(Number(vc.inFrame) || 0)), maxAudFrames - 1);
            const outF = Math.min(Math.max(inF + 1, Math.round(Number(vc.outFrame) || maxAudFrames)), maxAudFrames);
            tracks.track0.push({
              id: `clip_${crypto.randomBytes(6).toString('hex')}`,
              sourceId: audioSource.id,
              inFrame: inF,
              outFrame: outF,
              timelineStartFrame: Math.max(0, Math.round(Number(vc.timelineStartFrame) || 0)),
              linkedVideoClipId: vc.id,
              volume: vc.volume !== undefined ? Number(vc.volume) : 1,
              speed: Number(vc.speed) > 0 ? Number(vc.speed) : 1,
              reversed: Boolean(vc.reversed),
              mirrored: Boolean(vc.mirrored),
              fadeInSec: 0,
              fadeOutSec: 0,
              muted: false,
            });
          }
          replaced = true;
        }
      }

      if (!replaced) {
        let placedTrack = MANUAL_AUDIO_TRACK_KEYS.find((tk) => !(tracks[tk] || []).some((c) => {
          if (!c) return false;
          const st = Math.round(Number(c.timelineStartFrame) || 0);
          const sp = Number(c.speed) > 0 ? Number(c.speed) : 1;
          const dur = Math.max(1, Math.round(((Number(c.outFrame) || 1) - (Number(c.inFrame) || 0)) / sp));
          return st < maxAudFrames && (st + dur) > 0;
        }));
        if (!placedTrack) placedTrack = MANUAL_AUDIO_TRACK_KEYS[0];
        tracks[placedTrack].push({
          id: `clip_${crypto.randomBytes(6).toString('hex')}`,
          sourceId: audioSource.id,
          inFrame: 0,
          outFrame: maxAudFrames,
          timelineStartFrame: 0,
          volume: 1,
          speed: 1,
          reversed: false,
          mirrored: false,
          fadeInSec: 0,
          fadeOutSec: 0,
          muted: false,
        });
      }
    }

    project.updatedAt = new Date().toISOString();
    normalizeProjectData(project);
    verifyProjectSources(project, pathsObj);
    writeProjectJsonAtomic(pathsObj, project);
    return res.json({
      ok: true,
      mode,
      source: muxSource || audioSource,
      audioSource,
      encoderUsed,
      project,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects/:id/audio/merge-locked', async (req, res) => {
  const pathsObj = getProjectPaths(req.params.id);
  if (!pathsObj) return res.status(400).json({ error: 'Invalid project id' });
  if (!ffmpegPath) {
    return res.status(400).json({ error: 'FFmpeg is required to merge locked audio clips.' });
  }

  let tmpWavPath = null;
  let filterScriptPath = null;
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const lockGroupId = String(body.lockGroupId || '').trim();
    const avLockGroupId = String(body.avLockGroupId || '').trim();
    const customName = String(body.name || '').trim();
    if (!lockGroupId && !avLockGroupId) {
      return res.status(400).json({ error: 'lockGroupId or avLockGroupId is required.' });
    }

    const project = readProjectJson(pathsObj);
    if (!project) return res.status(404).json({ error: 'Project not found' });
    normalizeProjectData(project);

    const tracks = project.tracks && typeof project.tracks === 'object' ? project.tracks : {};
    const matched = [];
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      const clips = Array.isArray(tracks[tk]) ? tracks[tk] : [];
      for (const c of clips) {
        if (!c || typeof c !== 'object') continue;
        if (lockGroupId) {
          if (String(c.lockGroupId || '').trim() === lockGroupId) matched.push({ trackKey: tk, clip: c });
        } else if (avLockGroupId) {
          if (String(c.avLockGroupId || '').trim() === avLockGroupId) matched.push({ trackKey: tk, clip: c });
        }
      }
    }

    if (matched.length < 2) {
      return res.status(400).json({ error: 'At least 2 locked audio clips are required to merge.' });
    }

    const targetTrackKey =
      MANUAL_AUDIO_TRACK_KEYS.find((tk) => matched.some((m) => m.trackKey === tk)) || 'track2';
    matched.sort((a, b) => {
      const sa = Math.max(0, Math.round(Number(a.clip.timelineStartFrame) || 0));
      const sb = Math.max(0, Math.round(Number(b.clip.timelineStartFrame) || 0));
      return sa !== sb ? sa - sb : String(a.clip.id || '').localeCompare(String(b.clip.id || ''));
    });

    const sourcesById = new Map(
      (Array.isArray(project.sources) ? project.sources : [])
        .filter((s) => s && typeof s === 'object' && s.id)
        .map((s) => [s.id, s])
    );

    let minStartFrame = Infinity;
    let maxEndFrame = -Infinity;
    const prepared = matched.map(({ trackKey, clip }) => {
      const rawSp = Number(clip.speed);
      const sp = Number.isFinite(rawSp) && rawSp > 0 ? rawSp : 1;
      const inFrame = Math.max(0, Math.round(Number(clip.inFrame) || 0));
      const outFrame = Math.max(inFrame + 1, Math.round(Number(clip.outFrame) || inFrame + 1));
      const durFrames = Math.max(1, Math.floor((outFrame - inFrame) / sp));
      const startFrame = Math.max(0, Math.round(Number(clip.timelineStartFrame) || 0));
      const endFrame = startFrame + durFrames;
      if (startFrame < minStartFrame) minStartFrame = startFrame;
      if (endFrame > maxEndFrame) maxEndFrame = endFrame;
      return { trackKey, clip, speed: sp, inFrame, outFrame, durFrames, startFrame, endFrame };
    });

    const spanFrames = Math.max(1, maxEndFrame - minStartFrame);
    const samplesPerFrame = Math.floor(SAMPLE_RATE / FPS);
    const totalSamples = spanFrames * samplesPerFrame;

    const audibleEntries = [];
    for (const item of prepared) {
      const c = item.clip;
      const vol = c.volume !== undefined && c.volume !== null ? Number(c.volume) : 1;
      if (c.muted || !Number.isFinite(vol) || vol <= 0.0001) continue;
      const src = sourcesById.get(c.sourceId);
      const srcPath = src && src.path ? String(src.path) : '';
      if (!src || !src.hasAudio || !srcPath || !fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) {
        const badName = src && src.name ? src.name : String(c.sourceId || 'unknown');
        return res.status(400).json({ error: `Cannot merge: source file "${badName}" is missing on disk.` });
      }
      audibleEntries.push({
        item,
        source: src,
        path: srcPath,
        volume: vol,
        fadeInSec: Math.max(0, Number(c.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(c.fadeOutSec) || 0),
      });
    }

    if (audibleEntries.length === 0) {
      return res.status(400).json({ error: 'All locked audio clips are muted or silent.' });
    }

    const uniqueInputPaths = [];
    const pathToIdx = new Map();
    const inputUseCounts = new Map();
    for (const ae of audibleEntries) {
      if (!pathToIdx.has(ae.path)) {
        pathToIdx.set(ae.path, uniqueInputPaths.length);
        uniqueInputPaths.push(ae.path);
      }
      const idx = pathToIdx.get(ae.path);
      ae.inputIdx = idx;
      inputUseCounts.set(idx, (inputUseCounts.get(idx) || 0) + 1);
    }

    const filterLines = [];
    const audioPadCursors = new Map();
    for (const [idx, count] of [...inputUseCounts.entries()].sort((a, b) => a[0] - b[0])) {
      if (count > 1) {
        const outs = Array.from({ length: count }, (_, k) => `[ain_${idx}_${k}]`).join('');
        filterLines.push(`[${idx}:a]asplit=${count}${outs}`);
        audioPadCursors.set(idx, 0);
      }
    }
    const nextInPad = (idx) => {
      if ((inputUseCounts.get(idx) || 0) > 1) {
        const k = audioPadCursors.get(idx);
        audioPadCursors.set(idx, k + 1);
        return `[ain_${idx}_${k}]`;
      }
      return `[${idx}:a]`;
    };

    const aSegPads = [];
    audibleEntries.forEach((ae, j) => {
      const it = ae.item;
      const c = it.clip;
      const sp = it.speed;
      const inPad = nextInPad(ae.inputIdx);
      const outPad = `[aseg_${j}]`;

      const startSample = Math.round((it.inFrame / FPS) * SAMPLE_RATE);
      const endSample = Math.max(startSample + 1, Math.round((it.outFrame / FPS) * SAMPLE_RATE));
      const clipDurSec = (it.outFrame - it.inFrame) / (FPS * sp);
      const fadeIn = Math.min(ae.fadeInSec, clipDurSec);
      const fadeOut = Math.min(ae.fadeOutSec, Math.max(0, clipDurSec - fadeIn));

      const preParts = [
        `aresample=${SAMPLE_RATE}`,
        'aformat=sample_fmts=fltp:channel_layouts=stereo',
        `atrim=start_sample=${startSample}:end_sample=${endSample}`,
        'asetpts=PTS-STARTPTS',
      ];
      if (c.mirrored) preParts.push('pan=stereo|c0=c1|c1=c0');
      if (c.reversed) preParts.push('areverse', 'asetpts=PTS-STARTPTS');
      if (Math.abs(sp - 1) > 1e-4) {
        const atempoChain = buildAtempoChain(sp);
        if (atempoChain) preParts.push(atempoChain);
      }
      const postParts = [];
      if (Math.abs(ae.volume - 1) > 1e-4) {
        postParts.push(`volume=${ae.volume.toFixed(3)}`);
      }
      if (fadeIn > 0.001) {
        postParts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
      }
      if (fadeOut > 0.001) {
        const fadeOutStart = Math.max(0, clipDurSec - fadeOut);
        postParts.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      }

      const relFrames = it.startFrame - minStartFrame;
      if (relFrames > 0) {
        const delaySamples = relFrames * samplesPerFrame;
        if (delaySamples > 0) postParts.push(`adelay=${delaySamples}S|${delaySamples}S`);
      }

      appendAudioFxFilterChain(inPad, preParts, normalizeAudioFxList(c.audioFx), postParts, outPad, `afxmrg_${j}`, filterLines);
      aSegPads.push(outPad);
    });

    if (aSegPads.length > 1) {
      filterLines.push(
        `${aSegPads.join('')}amix=inputs=${aSegPads.length}:duration=longest:dropout_transition=0:normalize=0,` +
        `alimiter=limit=0.98:level=disabled,` +
        `apad=whole_len=${totalSamples},atrim=start_sample=0:end_sample=${totalSamples},asetpts=PTS-STARTPTS[aout]`
      );
    } else {
      filterLines.push(
        `${aSegPads[0]}alimiter=limit=0.98:level=disabled,` +
        `apad=whole_len=${totalSamples},atrim=start_sample=0:end_sample=${totalSamples},asetpts=PTS-STARTPTS[aout]`
      );
    }

    const filterComplex = filterLines.join(';');
    ensureProjectDirs(pathsObj);

    const earliestSrc = sourcesById.get(prepared[0].clip.sourceId);
    const rawStem = customName || (earliestSrc && earliestSrc.name ? path.parse(String(earliestSrc.name)).name : '');
    let stem = sanitizeFilenameComponent(rawStem).trim().replace(/_merged$/i, '').trim() || 'merged_audio';
    const targetPath = getUniqueDestPath(pathsObj.sourcesDir, `${stem}_merged.wav`);
    const targetName = path.basename(targetPath);
    tmpWavPath = path.join(
      pathsObj.sourcesDir,
      `.tmp_merge_${process.pid}_${crypto.randomBytes(4).toString('hex')}.wav`
    );

    const args = ['-y', '-hide_banner', '-loglevel', 'error'];
    for (const p of uniqueInputPaths) args.push('-i', p);
    if (filterComplex.length > 24000) {
      filterScriptPath = path.join(
        os.tmpdir(),
        `gcut_merge_audio_${process.pid}_${crypto.randomBytes(4).toString('hex')}.ffscript`
      );
      fs.writeFileSync(filterScriptPath, filterComplex, 'utf8');
      args.push(getFfmpegFilterComplexFileFlag(), filterScriptPath);
    } else {
      args.push('-filter_complex', filterComplex);
    }
    args.push('-map', '[aout]', '-vn', '-c:a', 'pcm_s16le', '-ar', String(SAMPLE_RATE), '-ac', '2', tmpWavPath);

    const resFf = await spawnAsync(ffmpegPath, args);
    if (resFf.code !== 0 || !fs.existsSync(tmpWavPath) || fs.statSync(tmpWavPath).size === 0) {
      throw new Error((resFf.stderr || '').trim() || `FFmpeg exited with code ${resFf.code}`);
    }
    fs.renameSync(tmpWavPath, targetPath);
    tmpWavPath = null;

    const srcObj = await inspectAndCacheSource(pathsObj, pathsObj.id, targetPath, targetName, 'copied');
    const freshProj = readProjectJson(pathsObj);
    if (!freshProj) throw new Error('Project not found while saving merged audio source');
    if (!Array.isArray(freshProj.sources)) freshProj.sources = [];
    freshProj.sources.push(srcObj);
    freshProj.updatedAt = new Date().toISOString();
    writeProjectJsonAtomic(pathsObj, freshProj);

    return res.status(201).json({
      source: srcObj,
      targetTrackKey,
      timelineStartFrame: minStartFrame,
      durationFrames: spanFrames,
      replacedClipIds: prepared.map((it) => it.clip.id).filter(Boolean),
      lockGroupId: lockGroupId || null,
      avLockGroupId: avLockGroupId || null,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  } finally {
    if (tmpWavPath && fs.existsSync(tmpWavPath)) {
      try { fs.unlinkSync(tmpWavPath); } catch {}
    }
    if (filterScriptPath && fs.existsSync(filterScriptPath)) {
      try { fs.unlinkSync(filterScriptPath); } catch {}
    }
  }
});

// ---------------------------------------------------------------------------
// Error Handler & Start Server
// ---------------------------------------------------------------------------

app.use((err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

if (restoreStashedLocalToolsIfMissing() > 0) {
  refreshToolBinaries(false);
}
const HOST = process.env.GCUT_HOST || '127.0.0.1';
app.listen(PORT, HOST, () => {
  console.log(`gCut running at http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}`);
  console.log(`Projects workspace: ${PROJECTS_ROOT}`);
  console.log(`FFmpeg: ${ffmpegPath || 'MISSING'} | FFprobe: ${ffprobePath || 'MISSING'}`);
});
