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
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.wav', '.mp3', '.m4a']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv']);
const MANUAL_AUDIO_TRACK_KEYS = ['track2', 'track3', 'track4'];
const AUDIO_TRACK_KEYS = ['track0', 'track2', 'track3', 'track4'];
const ALL_TRACK_KEYS = ['track1', 'track0', 'track2', 'track3', 'track4'];
const VERSION_FILE = path.join(__dirname, 'version.json');
const REMOTE_VERSION_URL = 'https://raw.githubusercontent.com/archpawell/gCut/main/version.json';

const MONTAGE_ROOT = path.join(os.homedir(), 'Documents', 'MontageStudio');
const PROJECTS_ROOT = path.join(MONTAGE_ROOT, 'projects');
const DOWNLOADS_DIR = path.join(os.homedir(), 'Downloads');

const PUBLIC_DIR = path.join(__dirname, 'public');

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

app.use(express.json({ limit: '25mb' }));
app.use(
  express.static(PUBLIC_DIR, {
    etag: false,
    lastModified: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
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
// Binary Discovery & Hardware Acceleration Probe
// ---------------------------------------------------------------------------

function findBinary(name) {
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

const ffmpegPath = findBinary('ffmpeg');
const ffprobePath = findBinary('ffprobe');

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
    exportsDir: path.join(root, 'exports'),
  };
}

function ensureProjectDirs(pathsObj) {
  fs.mkdirSync(pathsObj.root, { recursive: true });
  fs.mkdirSync(pathsObj.sourcesDir, { recursive: true });
  fs.mkdirSync(pathsObj.cacheDir, { recursive: true });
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

function verifyProjectSources(project) {
  if (!Array.isArray(project.sources)) project.sources = [];
  for (const src of project.sources) {
    src.missing = !src.path || !fs.existsSync(src.path);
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

function clampHueGrade(val) {
  const n = Math.round(Number(val) || 0);
  return Math.max(-180, Math.min(180, n));
}

function getTransitionNetDelta(type) {
  if (type === 'transform') return -1;
  if (type === 'fade_black' || type === 'fade_white') return 1;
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
      exposure: clampColorGrade(clip.exposure),
      saturation: clampColorGrade(clip.saturation),
      contrast: clampColorGrade(clip.contrast),
      hue: clampHueGrade(clip.hue),
      red: clampColorGrade(clip.red),
      green: clampColorGrade(clip.green),
      blue: clampColorGrade(clip.blue),
      durationFrames,
      leftTransitionFrames: 0,
      rightTransitionFrames: 0,
      timelineStartFrame: 0,
    };
  });

  const transMap = new Map();
  for (const t of transList) {
    if (!t || typeof t.fromClipId !== 'string' || typeof t.toClipId !== 'string') continue;
    transMap.set(`${t.fromClipId}::${t.toClipId}`, t);
  }

  // First assign fixed 1-frame footprint for eligible transforms so ramp caps see them
  const junctionRaw = [];
  for (let i = 0; i < clips.length - 1; i += 1) {
    const a = clips[i];
    const b = clips[i + 1];
    const candidate = a.id && b.id ? transMap.get(`${a.id}::${b.id}`) : null;
    if (!candidate) {
      junctionRaw.push(null);
      continue;
    }
    if (candidate.type === 'transform' && a.durationFrames >= 3 && b.durationFrames >= 3) {
      junctionRaw.push({ fromClipId: a.id, toClipId: b.id, type: 'transform', rampFrames: 1 });
      a.rightTransitionFrames = 1;
      b.leftTransitionFrames = 1;
    } else if (
      (candidate.type === 'fade_black' || candidate.type === 'fade_white') &&
      a.durationFrames >= 7 &&
      b.durationFrames >= 7
    ) {
      junctionRaw.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: candidate.type,
        rampFrames: Math.max(1, Math.round(Number(candidate.rampFrames) || 1)),
      });
    } else {
      junctionRaw.push(null);
    }
  }

  // Second pass: clamp fade rampFrames leaving >= 1 body frame per clip
  const resolvedTransitions = [];
  for (let i = 0; i < junctionRaw.length; i += 1) {
    const t = junctionRaw[i];
    if (!t) {
      resolvedTransitions.push(null);
      continue;
    }
    if (t.type === 'transform') {
      resolvedTransitions.push(t);
      continue;
    }
    const a = clips[i];
    const b = clips[i + 1];
    // Reserve at least 1 frame for an unassigned downstream fade on B if needed
    const bNext = junctionRaw[i + 1];
    const bReservedRight =
      bNext && (bNext.type === 'fade_black' || bNext.type === 'fade_white') ? 1 : b.rightTransitionFrames;
    const maxRamp = Math.min(
      a.durationFrames - 1 - a.leftTransitionFrames,
      b.durationFrames - 1 - bReservedRight
    );
    if (maxRamp < 1) {
      resolvedTransitions.push(null);
      continue;
    }
    const ramp = Math.max(1, Math.min(t.rampFrames, maxRamp));
    a.rightTransitionFrames = ramp;
    b.leftTransitionFrames = ramp;
    resolvedTransitions.push({ ...t, rampFrames: ramp });
  }

  let cursorFrames = 0;
  for (let i = 0; i < clips.length; i += 1) {
    clips[i].timelineStartFrame = cursorFrames;
    cursorFrames += clips[i].durationFrames;
    if (i < resolvedTransitions.length && resolvedTransitions[i]) {
      cursorFrames += getTransitionNetDelta(resolvedTransitions[i].type);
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

function normalizeProjectData(project) {
  if (!project || typeof project !== 'object') return project;
  if (!project.tracks || typeof project.tracks !== 'object') {
    project.tracks = { track1: [], track0: [], track2: [], track3: [], track4: [] };
  }
  project.tracks.track1 = Array.isArray(project.tracks.track1)
    ? project.tracks.track1.map((c) => ({
        ...c,
        mirrored: Boolean(c.mirrored),
        exposure: clampColorGrade(c.exposure),
        saturation: clampColorGrade(c.saturation),
        contrast: clampColorGrade(c.contrast),
        hue: clampHueGrade(c.hue),
        red: clampColorGrade(c.red),
        green: clampColorGrade(c.green),
        blue: clampColorGrade(c.blue),
      }))
    : [];
  project.tracks.track0 = Array.isArray(project.tracks.track0)
    ? project.tracks.track0.map((c) => {
        const sp = Number(c && c.speed);
        return {
          ...c,
          speed: Number.isFinite(sp) && sp > 0 ? sp : 1,
          reversed: Boolean(c && c.reversed),
          mirrored: Boolean(c && c.mirrored),
          muted: Boolean(c && c.muted),
        };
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
          return next;
        })
      : [];
  }
  project.trackMuted = normalizeTrackMuted(project.trackMuted);
  project.mergedInto = normalizeMergedInto(project.mergedInto);
  project.isMergeTarget = project.mergedInto ? false : Boolean(project.isMergeTarget);
  project.transitions = Array.isArray(project.transitions)
    ? project.transitions.filter(
        (t) =>
          t &&
          typeof t.fromClipId === 'string' &&
          typeof t.toClipId === 'string' &&
          ['transform', 'fade_black', 'fade_white'].includes(t.type)
      )
    : [];
  return project;
}

function computeTrack1DurationFrames(track1, transitions = []) {
  return resolveTrack1LayoutAndTransitions(track1, transitions).totalFrames;
}

function makeDefaultProject(id, name) {
  const now = new Date().toISOString();
  return {
    id,
    name: name || 'Untitled Project',
    createdAt: now,
    updatedAt: now,
    fps: FPS,
    width: 1920,
    height: 1080,
    snapEnabled: true,
    rippleSyncAudio: false,
    trackMuted: { track0: false, track2: false, track3: false, track4: false },
    isMergeTarget: false,
    mergedInto: null,
    sources: [],
    tracks: {
      track1: [],
      track0: [],
      track2: [],
      track3: [],
      track4: [],
    },
    transitions: [],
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

async function inspectAndCacheSource(pathsObj, projectId, filePath, originalName, storageType, existingSourceId = null) {
  const probe = await runFfprobe(filePath);
  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const format = probe.format || {};

  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic === 1)
  );
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const ext = path.extname(originalName || filePath).toLowerCase();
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
    version: '1.2.4',
    scheme: { tiny: '+0.0.1', minor: '+0.1.0', major: '+1.0.0' },
    changelog: [],
  };
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const data = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
      if (data && typeof data === 'object') {
        const version = String(data.version || '1.2.4').replace(/^v/i, '').trim() || '1.2.4';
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
    hwSupport,
    downloadsDir: fs.existsSync(DOWNLOADS_DIR) ? DOWNLOADS_DIR : os.homedir(),
    projectsRoot: PROJECTS_ROOT,
    installHint: 'brew install ffmpeg',
  });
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
  const backupDir = '/tmp/gcut_assets_backup';
  const essentialAssets = ['LOGO_W.jpg', 'LOGO_B.jpg', 'magnet.png'];

  try {
    // 1. Back up essential UI image assets outside the repo before resetting/updating
    fs.mkdirSync(backupDir, { recursive: true });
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
        git fetch origin
        git reset --hard origin/main
      `;
      await runExecFile('/bin/bash', ['-c', updateScript, 'gcut-git-update', appDir, repoUrl], {
        timeout: 90000,
      });
    } else {
      const cloneScript = `
        set -e
        TMP_CLONE="/tmp/gcut_repo_clone_$$"
        rm -rf "$TMP_CLONE"
        git clone --branch main "$2" "$TMP_CLONE"
        cp -a "$TMP_CLONE"/. "$1"/
        rm -rf "$TMP_CLONE"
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

    // 5. Detached restart script: terminate active server on port and relaunch cleanly
    const { spawn } = require('child_process');
    const restartScript = `
      sleep 0.35
      PIDS=$(lsof -ti:"$1" 2>/dev/null || true)
      if [ -n "$PIDS" ]; then
        echo "$PIDS" | xargs kill -9 2>/dev/null || true
      fi
      for _ in $(seq 1 25); do
        if ! lsof -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; then
          break
        fi
        sleep 0.15
      done
      cd "$2"
      chmod +x ./start.command
      nohup env GCUT_NO_OPEN=1 PORT="$1" ./start.command >/tmp/gcut_update.log 2>&1 &
    `;
    setTimeout(() => {
      const child = spawn('/bin/bash', ['-c', restartScript, 'gcut-restart', String(activePort), appDir], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
    }, 100);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to update from GitHub' });
  }
});

app.get('/api/fs/browse', (req, res) => {
  try {
    const requested = typeof req.query.dir === 'string' && req.query.dir.trim()
      ? req.query.dir.trim()
      : (fs.existsSync(DOWNLOADS_DIR) ? DOWNLOADS_DIR : os.homedir());
    const browseFilter = req.query.filter === 'png' ? 'png' : 'media';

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
        const matchesFilter = browseFilter === 'png' ? ext === '.png' : hasAllowedExtension(entry.name);
        if (stat.isDirectory()) {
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
    const shortcuts = [
      { label: 'Downloads', path: path.join(home, 'Downloads') },
      { label: 'Desktop', path: path.join(home, 'Desktop') },
      { label: 'Documents', path: path.join(home, 'Documents') },
      { label: 'Movies', path: path.join(home, 'Movies') },
      { label: 'Home', path: home },
    ].filter((s) => fs.existsSync(s.path));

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
        list.push({
          id: project.id || entry.name,
          name: project.name || 'Untitled Project',
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          clipCount,
          sourceCount: Array.isArray(project.sources) ? project.sources.length : 0,
          durationSec: Number((totalFrames / FPS).toFixed(2)),
          isMergeTarget: mergedInto ? false : Boolean(project.isMergeTarget),
          mergedInto,
        });
      } catch {
        // Skip malformed directory
      }
    }

    list.sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    res.json({ projects: list });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/projects', (req, res) => {
  try {
    const name = (req.body?.name || '').trim() || 'Untitled Montage';
    const id = `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const pathsObj = getProjectPaths(id);
    ensureProjectDirs(pathsObj);
    const project = makeDefaultProject(id, name);
    writeProjectJsonAtomic(pathsObj, project);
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
    verifyProjectSources(project);
    writeProjectJsonAtomic(destPaths, project);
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
    normalizeProjectData(project);
    const usedIds = collectUsedSourceIds(project);
    const allSources = Array.isArray(project.sources) ? project.sources : [];
    const usedSources = allSources.filter((s) => s && usedIds.has(s.id));

    const stageSources = path.join(stagingDir, 'sources');
    const stageCache = path.join(stagingDir, 'cache');
    fs.mkdirSync(stageSources, { recursive: true });
    fs.mkdirSync(stageCache, { recursive: true });

    const exportProject = JSON.parse(JSON.stringify(project));
    const usedArcNames = new Set();
    const addedCache = new Set();

    exportProject.sources = usedSources.map((src) => {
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
        fs.copyFileSync(sCopy.path, path.join(stageSources, cand));
        sCopy.missing = false;
      } else {
        sCopy.missing = true;
      }
      sCopy.storageType = 'copied';
      sCopy.bundlePath = `sources/${cand}`;
      sCopy.path = `sources/${cand}`;

      const cacheNames = new Set();
      for (const uk of ['thumbnailUrl', 'peaksUrl']) {
        if (sCopy[uk]) cacheNames.add(path.basename(String(sCopy[uk]).split('?')[0]));
      }
      if (sCopy.id && fs.existsSync(pathsObj.cacheDir)) {
        for (const entry of fs.readdirSync(pathsObj.cacheDir)) {
          if (entry.startsWith(`${sCopy.id}.`) || entry.startsWith(`${sCopy.id}_`)) {
            cacheNames.add(entry);
          }
        }
      }
      for (const cf of cacheNames) {
        if (!cf || addedCache.has(cf)) continue;
        const cfSrc = path.join(pathsObj.cacheDir, cf);
        if (fs.existsSync(cfSrc) && fs.statSync(cfSrc).isFile()) {
          fs.copyFileSync(cfSrc, path.join(stageCache, cf));
          addedCache.add(cf);
        }
      }
      return sCopy;
    });

    fs.writeFileSync(path.join(stagingDir, 'project.json'), JSON.stringify(exportProject, null, 2), 'utf8');
    fs.writeFileSync(
      path.join(stagingDir, 'gcut_bundle.json'),
      JSON.stringify({
        format: 'gcut-project-bundle',
        version: 1,
        exportedAt: new Date().toISOString(),
        inUseOnly: true,
        exportedSourcesCount: exportProject.sources.length,
        excludedUnusedSourcesCount: Math.max(0, allSources.length - usedSources.length),
        excludesRenderedExports: true,
      }, null, 2),
      'utf8'
    );

    await runExecFile('/usr/bin/zip', ['-q', '-r', tmpZipPath, 'sources', 'cache', 'project.json', 'gcut_bundle.json'], { cwd: stagingDir, timeout: 180000 });
    const projSlug = String(project.name || 'gcut_project').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'gcut_project';
    res.download(tmpZipPath, `${projSlug}_gcut_project.zip`, () => cleanup());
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
    verifyProjectSources(project);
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
    const updated = normalizeProjectData({
      ...existing,
      name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : existing.name,
      snapEnabled: typeof payload.snapEnabled === 'boolean' ? payload.snapEnabled : existing.snapEnabled,
      rippleSyncAudio: typeof payload.rippleSyncAudio === 'boolean' ? payload.rippleSyncAudio : existing.rippleSyncAudio,
      sources: Array.isArray(payload.sources) ? payload.sources : existing.sources,
      tracks: payload.tracks && typeof payload.tracks === 'object' ? {
        track1: Array.isArray(payload.tracks.track1) ? payload.tracks.track1 : [],
        track0: Array.isArray(payload.tracks.track0) ? payload.tracks.track0 : [],
        track2: Array.isArray(payload.tracks.track2) ? payload.tracks.track2 : [],
        track3: Array.isArray(payload.tracks.track3) ? payload.tracks.track3 : [],
        track4: Array.isArray(payload.tracks.track4) ? payload.tracks.track4 : [],
      } : existing.tracks,
      transitions: Array.isArray(payload.transitions) ? payload.transitions : (existing.transitions || []),
      trackMuted: normalizeTrackMuted(
        payload.trackMuted && typeof payload.trackMuted === 'object' ? payload.trackMuted : existing.trackMuted
      ),
      updatedAt: new Date().toISOString(),
    });
    verifyProjectSources(updated);
    writeProjectJsonAtomic(pathsObj, updated);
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

    if (!hasName && !hasTarget && !hasMerged) {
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

    normalizeProjectData(project);
    verifyProjectSources(project);
    writeProjectJsonAtomic(pathsObj, project);
    res.json({ project });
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
    verifyProjectSources(cloned);
    writeProjectJsonAtomic(destPaths, cloned);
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

      newSrc.addedAt = new Date().toISOString();
      dstProj.sources.push(newSrc);
    }

    const clipIdMap = new Map();
    let addedClipsCount = 0;

    for (const clip of srcTracks.track1 || []) {
      if (!clip || typeof clip !== 'object') continue;
      const newCid = `clip_${crypto.randomBytes(6).toString('hex')}`;
      if (typeof clip.id === 'string' && clip.id) clipIdMap.set(clip.id, newCid);
      const newClip = JSON.parse(JSON.stringify(clip));
      newClip.id = newCid;
      if (sourceIdMap.has(newClip.sourceId)) newClip.sourceId = sourceIdMap.get(newClip.sourceId);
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

    const resolvedT1 = resolveTrack1LayoutAndTransitions(dstTracks.track1, dstProj.transitions || []);
    resolvedT1.clips.forEach((rc, idxC) => {
      if (dstTracks.track1[idxC] && typeof dstTracks.track1[idxC] === 'object') {
        dstTracks.track1[idxC].timelineStartFrame = rc.timelineStartFrame || 0;
      }
    });

    const now = new Date().toISOString();
    dstProj.updatedAt = now;
    normalizeProjectData(dstProj);
    verifyProjectSources(dstProj);
    writeProjectJsonAtomic(dstPaths, dstProj);

    srcProj.mergedInto = {
      projectId: dstPaths.id,
      projectName: dstProj.name || 'Untitled Project',
      mergedAt: now,
    };
    srcProj.isMergeTarget = false;
    normalizeProjectData(srcProj);
    verifyProjectSources(srcProj);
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
    verifyProjectSources(project);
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

    const stat = fs.statSync(source.path);
    const totalSize = stat.size;
    const contentType = getMimeTypeForExt(path.extname(source.path));
    const range = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');

    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (!match) {
        return res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      }
      let start = match[1] ? Number.parseInt(match[1], 10) : 0;
      let end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;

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
      fs.createReadStream(source.path, { start, end }).pipe(res);
    } else {
      res.status(200);
      res.setHeader('Content-Length', totalSize);
      fs.createReadStream(source.path).pipe(res);
    }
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

  const t1Resolved = layoutClips.map((clip) => {
    const source = sourceMap.get(clip.sourceId);
    if (!source) throw new Error(`Missing source metadata for Track 1 clip (${clip.sourceId})`);
    if (!source.path || !fs.existsSync(source.path)) {
      throw new Error(`Missing source file on disk: ${source.name}`);
    }
    return {
      ...clip,
      source,
    };
  });

  const totalVideoSeconds = totalTrack1Frames / FPS;

  const linkedVideoClipIds = new Set(
    track0
      .map((c) => (c && typeof c.linkedVideoClipId === 'string' ? c.linkedVideoClipId : ''))
      .filter(Boolean)
  );

  // Collect active audio segments from unlinked Track 1 clips and Tracks A0, A1, A2, A3
  const audioJobs = [];

  for (const clip of t1Resolved) {
    if (linkedVideoClipIds.has(clip.id)) continue;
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
        volume: vol,
        fadeInSec: Math.max(0, Number(clip.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(clip.fadeOutSec) || 0),
      });
    }
  }

  const trackMuted = normalizeTrackMuted(project.trackMuted);
  for (const [tk, trackList] of [['track0', track0], ['track2', track2], ['track3', track3], ['track4', track4]]) {
    if (trackMuted[tk]) continue;
    for (const clip of trackList) {
      if (!clip || typeof clip !== 'object' || clip.muted) continue;
      const startFrame = Math.max(0, Math.round(clip.timelineStartFrame || 0));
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
      audioJobs.push({
        clip,
        source,
        speed,
        reversed: Boolean(clip.reversed),
        mirrored: Boolean(clip.mirrored),
        inFrame,
        outFrame,
        timelineStartFrame: startFrame,
        volume: vol,
        fadeInSec: Math.max(0, Number(clip.fadeInSec) || 0),
        fadeOutSec: Math.max(0, Number(clip.fadeOutSec) || 0),
      });
    }
  }

  // Deduplicate -i inputs across all used sources
  const uniqueSources = [];
  const inputIndexBySourceId = new Map();
  const ensureInput = (source) => {
    if (!inputIndexBySourceId.has(source.id)) {
      inputIndexBySourceId.set(source.id, uniqueSources.length);
      uniqueSources.push(source);
    }
    return inputIndexBySourceId.get(source.id);
  };

  const videoUseCount = new Map();
  const audioUseCount = new Map();

  for (const item of t1Resolved) {
    const idx = ensureInput(item.source);
    videoUseCount.set(idx, (videoUseCount.get(idx) || 0) + 1);
  }
  for (const aj of audioJobs) {
    const idx = ensureInput(aj.source);
    audioUseCount.set(idx, (audioUseCount.get(idx) || 0) + 1);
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

  // Track 1 canonical video normalization & junction transitions graph
  t1Resolved.forEach((clip, i) => {
    const idx = inputIndexBySourceId.get(clip.source.id);
    const inPad = nextVideoPad(idx);
    const parts = [
      `fps=${FPS}`,
      `trim=start_frame=${clip.inFrame}:end_frame=${clip.outFrame}`,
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
    const exposure = clampColorGrade(clip.exposure);
    const saturation = clampColorGrade(clip.saturation);
    const contrast = clampColorGrade(clip.contrast);
    const hue = clampHueGrade(clip.hue);
    const red = clampColorGrade(clip.red);
    const green = clampColorGrade(clip.green);
    const blue = clampColorGrade(clip.blue);
    if (exposure !== 0) {
      const expFactor = (1 + exposure / 100).toFixed(3);
      parts.push(
        'format=yuv420p',
        `lutyuv=y='clip(16+(val-16)*${expFactor},16,235)'`
      );
    }
    if (contrast !== 0 || saturation !== 0) {
      const conFactor = (1 + contrast / 100).toFixed(3);
      const satFactor = (1 + saturation / 100).toFixed(3);
      parts.push(`eq=contrast=${conFactor}:saturation=${satFactor}`);
    }
    if (hue !== 0) {
      parts.push(`hue=h=${hue}`);
    }
    if (red !== 0 || green !== 0 || blue !== 0) {
      const rGain = Math.max(0, 1 + red / 100);
      const gGain = Math.max(0, 1 + green / 100);
      const bGain = Math.max(0, 1 + blue / 100);
      parts.push(
        `colorchannelmixer=rr=${rGain.toFixed(3)}:gg=${gGain.toFixed(3)}:bb=${bGain.toFixed(3)}`,
        'format=yuv420p'
      );
    }
    const tailPad = clip.speed < 1 ? Math.ceil(1 / clip.speed) + 1 : 1;
    parts.push(
      `fps=${FPS}`,
      `scale=${outW}:${outH}:flags=lanczos:force_original_aspect_ratio=decrease`,
      `pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:black`,
      'setsar=1',
      'format=yuv420p',
      `tpad=stop_mode=clone:stop=${tailPad}`,
      `trim=start_frame=0:end_frame=${clip.durationFrames}`,
      'setpts=PTS-STARTPTS'
    );

    const hasLeft = clip.leftTransitionFrames > 0;
    const hasRight = clip.rightTransitionFrames > 0;
    const sliceCount = (hasLeft ? 1 : 0) + 1 + (hasRight ? 1 : 0);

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
    filterLines.push(`${normPad}split=${sliceCount}${splitPads.join('')}`);

    const leftEnd = clip.leftTransitionFrames;
    const rightStart = clip.durationFrames - clip.rightTransitionFrames;

    if (hasLeft) {
      const inTrans = junctionTransitions[i - 1];
      if (inTrans && (inTrans.type === 'fade_black' || inTrans.type === 'fade_white')) {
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
      const outTrans = junctionTransitions[i];
      if (outTrans && (outTrans.type === 'fade_black' || outTrans.type === 'fade_white')) {
        const fadeColor = outTrans.type === 'fade_white' ? 'white' : 'black';
        const ramp = clip.rightTransitionFrames;
        filterLines.push(
          `[vsp_r_${i}]trim=start_frame=${rightStart}:end_frame=${clip.durationFrames},setpts=PTS-STARTPTS,` +
          `tpad=start=1:start_mode=clone,fade=t=out:start_frame=0:nb_frames=${ramp + 1}:color=${fadeColor},` +
          `trim=start_frame=1:end_frame=${ramp + 1},setpts=PTS-STARTPTS[v_right_${i}]`
        );
      } else {
        filterLines.push(
          `[vsp_r_${i}]trim=start_frame=${rightStart}:end_frame=${clip.durationFrames},setpts=PTS-STARTPTS[v_right_${i}]`
        );
      }
    }
  });

  // Assemble ordered video segments across clips and junctions
  const vConcatPads = [];
  for (let i = 0; i < t1Resolved.length; i += 1) {
    if (i > 0) {
      const prevTrans = junctionTransitions[i - 1];
      if (prevTrans && (prevTrans.type === 'fade_black' || prevTrans.type === 'fade_white')) {
        vConcatPads.push(`[v_left_${i}]`);
      }
    }
    vConcatPads.push(`[v_body_${i}]`);
    if (i < t1Resolved.length - 1) {
      const nextTrans = junctionTransitions[i];
      if (nextTrans && nextTrans.type === 'transform') {
        filterLines.push(
          `[v_right_${i}][v_left_${i + 1}]blend=all_expr='(A+B)/2',setpts=PTS-STARTPTS[vtrans_${i}]`
        );
        vConcatPads.push(`[vtrans_${i}]`);
      } else if (nextTrans && (nextTrans.type === 'fade_black' || nextTrans.type === 'fade_white')) {
        const fadeColor = nextTrans.type === 'fade_white' ? 'white' : 'black';
        filterLines.push(
          `color=c=${fadeColor}:s=${outW}x${outH}:r=${FPS}:d=0.1,trim=start_frame=0:end_frame=1,setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vcenter_${i}]`
        );
        vConcatPads.push(`[v_right_${i}]`, `[vcenter_${i}]`);
      }
    }
  }

  if (vConcatPads.length === 1) {
    filterLines.push(`${vConcatPads[0]}null[vout]`);
  } else {
    filterLines.push(`${vConcatPads.join('')}concat=n=${vConcatPads.length}:v=1:a=0[vout]`);
  }

  // Audio filter chains (48kHz stereo, exact sample trim, fades, adelay, amix + alimiter)
  const aSegPads = [];
  audioJobs.forEach((aj, j) => {
    const idx = inputIndexBySourceId.get(aj.source.id);
    const inPad = nextAudioPad(idx);
    const outPad = `[aseg_${j}]`;

    const startSample = Math.round((aj.inFrame / FPS) * SAMPLE_RATE);
    const endSample = Math.max(startSample + 1, Math.round((aj.outFrame / FPS) * SAMPLE_RATE));
    const speed = Number.isFinite(Number(aj.speed)) && Number(aj.speed) > 0 ? Number(aj.speed) : 1;
    const clipDurSec = (aj.outFrame - aj.inFrame) / (FPS * speed);

    const fadeIn = Math.min(aj.fadeInSec, clipDurSec);
    const fadeOut = Math.min(aj.fadeOutSec, Math.max(0, clipDurSec - fadeIn));
    const delayMs = Math.max(0, Math.round((aj.timelineStartFrame / FPS) * 1000));

    const parts = [
      `aresample=${SAMPLE_RATE}`,
      'aformat=sample_fmts=fltp:channel_layouts=stereo',
      `atrim=start_sample=${startSample}:end_sample=${endSample}`,
      'asetpts=PTS-STARTPTS',
    ];
    if (aj.mirrored) {
      parts.push('pan=stereo|c0=c1|c1=c0');
    }
    if (aj.reversed) {
      parts.push('areverse', 'asetpts=PTS-STARTPTS');
    }
    if (Math.abs(speed - 1) > 1e-4) {
      const atempoChain = buildAtempoChain(speed);
      if (atempoChain) parts.push(atempoChain);
    }
    if (Math.abs(aj.volume - 1) > 1e-4) {
      parts.push(`volume=${aj.volume.toFixed(3)}`);
    }
    if (fadeIn > 0.001) {
      parts.push(`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`);
    }
    if (fadeOut > 0.001) {
      const fadeOutStart = Math.max(0, clipDurSec - fadeOut);
      parts.push(`afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    if (delayMs > 0) {
      parts.push(`adelay=${delayMs}|${delayMs}`);
    }
    filterLines.push(`${inPad}${parts.join(',')}${outPad}`);
    aSegPads.push(outPad);
  });

  if (aSegPads.length > 1) {
    filterLines.push(
      `${aSegPads.join('')}amix=inputs=${aSegPads.length}:duration=longest:dropout_transition=0:normalize=0,alimiter=limit=0.98:level=disabled,atrim=0:${totalVideoSeconds.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
    );
  } else if (aSegPads.length === 1) {
    filterLines.push(
      `${aSegPads[0]}alimiter=limit=0.98:level=disabled,atrim=0:${totalVideoSeconds.toFixed(6)},asetpts=PTS-STARTPTS[aout]`
    );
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

  const filterComplex = filterLines.join(';');
  const ffmpegArgs = ['-y', '-hide_banner'];
  for (const src of uniqueSources) {
    ffmpegArgs.push('-i', src.path);
  }

  let filterScriptPath = null;
  if (filterComplex.length > 24000) {
    filterScriptPath = path.join(pathsObj.exportsDir, `.filter_${Date.now()}.txt`);
    fs.writeFileSync(filterScriptPath, filterComplex, 'utf8');
    ffmpegArgs.push('-filter_complex_script', filterScriptPath);
  } else {
    ffmpegArgs.push('-filter_complex', filterComplex);
  }

  ffmpegArgs.push('-map', '[vout]');
  if (aSegPads.length > 0) {
    ffmpegArgs.push('-map', '[aout]', '-c:a', 'aac', '-ar', String(SAMPLE_RATE), '-ac', '2', '-b:a', audioBitrate);
  } else {
    ffmpegArgs.push('-an');
  }

  ffmpegArgs.push(
    ...videoCodecArgs,
    '-pix_fmt', 'yuv420p',
    '-r', String(FPS),
    '-t', totalVideoSeconds.toFixed(6),
    '-movflags', '+faststart',
    outPath
  );

  return {
    ffmpegArgs,
    outFilename,
    outPath,
    totalVideoSeconds,
    filterScriptPath,
    encoderUsed: videoCodecArgs[1],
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

    const plan = buildExportPipeline(project, pathsObj, req.body || {});
    const jobId = `exp_${crypto.randomBytes(6).toString('hex')}`;
    const job = {
      id: jobId,
      projectId: pathsObj.id,
      status: 'running',
      percent: 0,
      filename: plan.outFilename,
      outPath: plan.outPath,
      encoderUsed: plan.encoderUsed,
      totalSeconds: plan.totalVideoSeconds,
      error: null,
      logs: [],
      startedAt: new Date().toISOString(),
    };
    exportJobs.set(jobId, job);

    const child = spawn(ffmpegPath, plan.ffmpegArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrTail = '';

    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-6000);
      const lines = text.split(/\r?\n|\r/);
      for (const line of lines) {
        const t = parseFfmpegTimeToSeconds(line);
        if (t !== null && plan.totalVideoSeconds > 0) {
          job.percent = Math.min(99, Math.max(job.percent, Math.round((t / plan.totalVideoSeconds) * 100)));
        }
      }
    });

    child.on('error', (err) => {
      if (plan.filterScriptPath && fs.existsSync(plan.filterScriptPath)) {
        try { fs.unlinkSync(plan.filterScriptPath); } catch {}
      }
      job.status = 'failed';
      job.error = err.message;
    });

    child.on('close', (code) => {
      if (plan.filterScriptPath && fs.existsSync(plan.filterScriptPath)) {
        try { fs.unlinkSync(plan.filterScriptPath); } catch {}
      }
      if (code === 0 && fs.existsSync(plan.outPath)) {
        job.status = 'completed';
        job.percent = 100;
        job.completedAt = new Date().toISOString();
      } else {
        job.status = 'failed';
        job.error = stderrTail.trim().split(/\r?\n/).slice(-6).join('\n') || `FFmpeg exited with code ${code}`;
      }
    });

    res.status(202).json({ job });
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
        items.push({
          filename: entry.name,
          size: st.size,
          mtimeMs: st.mtimeMs,
          createdAt: st.mtime.toISOString(),
          downloadUrl: `/api/projects/${pathsObj.id}/exports/file/${encodeURIComponent(entry.name)}`,
        });
      }
    }
    items.sort((a, b) => (b.mtimeMs - a.mtimeMs) || a.filename.localeCompare(b.filename));
    res.json({ exports: items, exportsDir: pathsObj.exportsDir });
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
      if (j.projectId === pathsObj.id && j.status === 'running' && j.filename === safeName) {
        return res.status(409).json({ error: 'Cannot delete file while export is still running' });
      }
    }
    fs.unlinkSync(targetReal);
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

app.get('/api/projects/:id/exports/:jobId', (req, res) => {
  const job = exportJobs.get(req.params.jobId);
  if (!job || job.projectId !== req.params.id) {
    return res.status(404).json({ error: 'Export job not found' });
  }
  res.json({ job });
});

// ---------------------------------------------------------------------------
// Error Handler & Start Server
// ---------------------------------------------------------------------------

app.use((err, _req, res, _next) => {
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`gCut running at http://localhost:${PORT}`);
  console.log(`Projects workspace: ${PROJECTS_ROOT}`);
  console.log(`FFmpeg: ${ffmpegPath || 'MISSING'} | FFprobe: ${ffprobePath || 'MISSING'}`);
});
