(() => {
  'use strict';

  const FPS = 24;
  const MAX_IMPORT_BATCH = 10;
  const MAX_PNG_BATCH = 50;
  const SNAP_PX_THRESHOLD = 8;
  const ALLOWED_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.wav', '.mp3', '.m4a'];
  const MANUAL_AUDIO_TRACK_KEYS = ['track2', 'track3', 'track4'];
  const AUDIO_TRACK_KEYS = ['track0', 'track2', 'track3', 'track4'];
  const ALL_TRACK_KEYS = ['track1', 'track0', 'track2', 'track3', 'track4'];
  const FADE_TRANSITIONS = ['fade_black', 'fade_white'];
  const TIMELINE_START_ID = '__TIMELINE_START__';
  const TIMELINE_END_ID = '__TIMELINE_END__';
  const SLIDE_TRANSITIONS = ['slide_left', 'slide_right', 'slide_up', 'slide_down'];
  const WHIP_TRANSITIONS = ['whip_left', 'whip_right', 'whip_up', 'whip_down'];
  const ZOOM_TRANSITIONS = ['zoom_in', 'zoom_out'];
  const XFADE_TRANSITIONS = ['dissolve', 'circle_open', 'circle_close', 'radial', 'pixelize', 'squeeze'];
  const OVERLAP_TRANSITIONS = [
    ...SLIDE_TRANSITIONS,
    ...WHIP_TRANSITIONS,
    ...ZOOM_TRANSITIONS,
    'glitch',
    ...XFADE_TRANSITIONS,
  ];
  const ALLOWED_TRACK_TRANSITIONS = [
    'transform',
    ...FADE_TRANSITIONS,
    ...OVERLAP_TRANSITIONS,
    'fast_forward',
    'fast_backward',
    'ai_morph',
  ];
  const ALLOWED_MORPH_ENGINES = ['auto', 'rife', 'ffmpeg'];
  const ALLOWED_MORPH_UPSCALE_MODES = ['none', 'restore_1x', 'upscale_2x'];
  function normalizeMorphEngine(val) {
    const clean = String(val || 'auto').trim().toLowerCase();
    return ALLOWED_MORPH_ENGINES.includes(clean) ? clean : 'auto';
  }
  function normalizeMorphUpscaleMode(val) {
    const clean = String(val || 'none').trim().toLowerCase();
    return ALLOWED_MORPH_UPSCALE_MODES.includes(clean) ? clean : 'none';
  }
  function copyAiMorphMetaFields(srcObj, dstObj) {
    dstObj.morphEngine = normalizeMorphEngine(srcObj?.morphEngine);
    dstObj.upscaleMode = normalizeMorphUpscaleMode(srcObj?.upscaleMode);
    for (const k of ['bridgeHash', 'bridgeEngineUsed', 'bridgeUpscalerUsed', 'bridgeClientKey']) {
      if (typeof srcObj?.[k] === 'string' && srcObj[k].trim()) dstObj[k] = srcObj[k].trim();
    }
    if (srcObj?.bridgeMeta && typeof srcObj.bridgeMeta === 'object') {
      dstObj.bridgeMeta = JSON.parse(JSON.stringify(srcObj.bridgeMeta));
    }
    return dstObj;
  }
  const ALLOWED_VIDEO_FILTERS = [
    'fog', 'sepia', 'bw',
    'shake', 'halo', 'chromatic', 'vhs', 'retro_dv', 'film_grain',
    'vignette', 'blur', 'blur_io', 'light_leak', 'film_dust', 'strobe',
  ];
  const DEFAULT_FILTER_DURATION_FRAMES = 24;
  function isFadeTransition(type) {
    return FADE_TRANSITIONS.includes(type);
  }
  function isSlideTransition(type) {
    return SLIDE_TRANSITIONS.includes(type);
  }
  function isWhipTransition(type) {
    return WHIP_TRANSITIONS.includes(type);
  }
  function isZoomTransition(type) {
    return ZOOM_TRANSITIONS.includes(type);
  }
  function isOverlapTransition(type) {
    return OVERLAP_TRANSITIONS.includes(type);
  }
  const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
  const AUDIO_POOL_BEHIND_SEC = 1.5;
  const AUDIO_POOL_AHEAD_SEC = 4.0;

  function createEmptySlotState(loadToken = 0) {
    return {
      clipId: null,
      sourceId: null,
      streamUrl: null,
      preseekedSec: null,
      pendingSeekSec: null,
      transformStr: '',
      filterStr: '',
      svgValuesStr: '',
      toneRStr: '',
      toneGStr: '',
      toneBStr: '',
      sharpenStr: '',
      playPending: false,
      loadToken,
      frameReady: false,
      lastHardSeekAt: 0,
      activatedAt: 0,
      lastPlaybackTime: -1,
      lastProgressAt: 0,
    };
  }
  const THREE_CIRCLES_SVG =
    '<svg class="project-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">' +
    '<circle cx="12" cy="7.6" r="5" />' +
    '<circle cx="8.4" cy="14.3" r="5" />' +
    '<circle cx="15.6" cy="14.3" r="5" />' +
    '</svg>';
  const MERGED_ICON_SVG =
    '<svg class="project-svg-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M9 6.5 L12 3.5 L15 6.5" />' +
    '<path d="M7.7 13.5 C10.4 13.5 12 11.4 12 7.5 L12 3.5" />' +
    '<path d="M16.3 13.5 C13.6 13.5 12.4 11.6 12.1 8.8" />' +
    '<path d="M12 16.6 V11.4" />' +
    '<circle cx="5.5" cy="13.5" r="2.2" />' +
    '<circle cx="18.5" cy="13.5" r="2.2" />' +
    '<circle cx="12" cy="18.8" r="2.2" />' +
    '</svg>';

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------
  const SOURCES_USAGE_FILTER_STORAGE_KEY = 'gcut_sources_usage_filter';
  const SOURCES_TYPE_FILTER_STORAGE_KEY = 'gcut_sources_type_filter';
  const VALID_SOURCES_USAGE_FILTERS = new Set(['all', 'used', 'unused']);
  const VALID_SOURCES_TYPE_FILTERS = new Set(['all', 'video', 'audio']);

  function loadSavedSourcesFilters() {
    let usage = 'all';
    let type = 'all';
    try {
      const rawUsage = localStorage.getItem(SOURCES_USAGE_FILTER_STORAGE_KEY);
      const rawType = localStorage.getItem(SOURCES_TYPE_FILTER_STORAGE_KEY);
      if (VALID_SOURCES_USAGE_FILTERS.has(rawUsage)) usage = rawUsage;
      if (VALID_SOURCES_TYPE_FILTERS.has(rawType)) type = rawType;
    } catch {
      // Ignore storage access errors
    }
    return { usage, type };
  }

  function saveSourcesFilters(usage, type) {
    try {
      if (VALID_SOURCES_USAGE_FILTERS.has(usage)) {
        localStorage.setItem(SOURCES_USAGE_FILTER_STORAGE_KEY, usage);
      }
      if (VALID_SOURCES_TYPE_FILTERS.has(type)) {
        localStorage.setItem(SOURCES_TYPE_FILTER_STORAGE_KEY, type);
      }
    } catch {
      // Ignore storage write errors
    }
  }

  const initialSourcesFilters = loadSavedSourcesFilters();

  const LOGO_ASSET_VERSION = '20261224a';
  const state = {
    csrfToken: document.querySelector('meta[name="gcut-csrf-token"]')?.getAttribute('content') || '',
    systemStatus: {
      version: '1.8.3',
      changelog: [],
      ffmpegFound: true,
      ffprobeFound: true,
      rifeFound: false,
      rifeBinaryFound: false,
      rifeModelName: null,
      hwSupport: { h264_videotoolbox: false, hevc_videotoolbox: false },
      hostHardware: null,
      localToolsDir: './local_tools',
      toolRegistrySummary: null,
      downloadsDir: '',
    },
    appVersion: '1.8.3',
    changelog: [],
    toolRegistry: null,
    toolsScriptModeTouched: false,
    fsToolSlot: null,
    mastering: {
      uploadId: null,
      uploadFilename: null,
      job: null,
      pollTimer: null,
      origPeaks: null,
      mastPeaks: null,
      activeVariant: 'mastered',
      levelMatch: true,
      audioOrig: null,
      audioMast: null,
      srcOrig: null,
      srcMast: null,
      gainOrig: null,
      gainMast: null,
      audioCtx: null,
      isPlaying: false,
      rafId: null,
      targetClipId: null,
    },
    updateInfo: null,
    updateCheckTimer: null,
    sourcesFilterText: '',
    sourcesUsageFilter: initialSourcesFilters.usage,
    sourcesTypeFilter: initialSourcesFilters.type,
    pendingMergeSourceProject: null,
    project: null,
    projectsList: [],
    availableTags: [],
    projectTagFilter: '__all__',
    tagPopoverProjectId: null,
    historyByProject: new Map(), // projectId -> { undo: string[], redo: string[] }
    saveTimer: null,
    isDirty: false,

    selectedClip: null, // { trackKey, clipId }
    selectedTrack1ClipIds: [],
    selectedAudioClipIds: [],
    selectedFilterId: null,
    selectedTextId: null,
    expandedPreviewActive: false,
    interpQueueOpen: false,
    recentInterpHistory: new Map(),
    customFonts: [],
    textHitBounds: new Map(),
    lastTextRenderKey: null,
    textMenuOpen: false,
    textMenuTargetFrame: 0,
    activeTextContextId: null,
    textStageDrag: null,
    textInspectorUndoPending: false,
    playheadFrame: 0,
    isPlaying: false,
    pxPerFrame: 4.0,

    peaksCache: new Map(), // sourceId -> number[]
    beatsCache: new Map(), // sourceId -> { beats1, beats2, bpm, durationSec }
    detectingBeatsClipIds: new Set(),
    mergingLockedAudio: false,
    transitionGroupsOpen: null,
    aiMorphSetupContext: null,
    pendingSourceDelete: null,
    bridgePreviewCache: new Map(), // hash -> { status, img, meta }
    bridgeInflight: new Map(), // pairKey -> reqId
    bridgeDebounceTimers: new Map(), // pairKey -> timerId
    bridgeErrors: new Map(), // pairKey -> { message, clientKey }
    bridgePromotingPairKey: null,
    bridgeReqSeq: 0,
    lastBridgeDrawKey: null,

    // Audio / Master Clock
    audioCtx: null,
    masterGain: null,
    analyserL: null,
    analyserR: null,
    videoNodesReady: false,
    videoGainA: null,
    videoGainB: null,
    sourceAudioGain: null,
    audioNodePool: new Map(), // clipId -> { clipId, sourceId, audioEl, sourceNode, upmix, splitter, merger, normalGain, swapGain, gainNode, lastMirrored, lastGain, lastPlaybackRate }
    reversedAudioBuffers: new Map(), // sourceId -> { status, buffer }
    reversedActiveSources: new Map(), // clipId -> { node, startedAtAudio, startOffsetSec, playbackRate }
    lastAudioPoolSyncSec: null,
    slotGainCache: { A: null, B: null },
    lastFadeOverlayKey: null,
    lastVideoFilterKey: null,
    lastPreviewBadgeText: null,
    lastUiPlayheadFrame: null,
    lastUiPxPerFrame: null,
    lastUiTotalFrames: null,

    // Dual video playback state
    activeVideoSlot: 'A',
    pendingSwapClipId: null,
    pendingSwapSince: 0,
    pausedSwapTarget: null,
    slotState: {
      A: createEmptySlotState(0),
      B: createEmptySlotState(0),
    },
    playStartAudioTime: 0,
    playStartTimelineSec: 0,
    rafId: null,

    // Folder browser modal state
    fsMode: 'link', // 'link' | 'relink'
    relinkSourceId: null,
    fsCurrentDir: '',
    fsParentDir: null,
    fsSelectedPaths: [],
    fsSortMode: 'date', // 'date' (Change Date Newest First) | 'alpha' (Folders A-Z, Files A-Z)
    fsDirectories: [],
    fsFiles: [],

    // Drag / trim interaction state
    dragSourceId: null,
    exportPollTimer: null,
    activeExportJob: null, // { projectId, jobId, filename, cancelling }
    transitionPopover: null, // { fromClipId, toClipId }
    fullscreenActive: false,
    fullscreenHudTimer: null,
    cgPreDragSnapshot: null,
    lastRenderedColorClipId: null,
    customLuts: [],
    parsedLutCache: new Map(),
    copiedColorGrade: null,
    activeSplitZone: 'shad',
    cgGroupsOpen: null,
    pendingLutDelete: null,
    pendingDeleteProject: null,
    pendingCleanPreview: null,
    cleanKeptItemIds: new Set(),
    projectsStorageStats: null,
    deleteProjectBusy: false,
    cleanProjectBusy: false,
    lutRenderer: null,
    lastVignetteKey: '',
    autoMatchBusy: false,
    exportFilenameTouched: false,
    previewSourceId: null,
    previewSourceType: null, // 'video' | 'audio' | null
    sourceAudioState: { sourceId: null, streamUrl: null, pendingSeekSec: null },
    sourcePreviewPlaying: false,
    sourcePreviewRafId: null,
    sourcePreviewScrubbing: false,
    sourcePreviewWasPlaying: false,
    pendingDropAction: null, // { sourceId, targetClipId }
    pendingVideoDelete: null, // { clipId, attached }
    pendingAudioExtract: null, // { projectId, sourceId, videoName, targetName, trackKey, dropFrame }
    exportHistoryItems: [],
    exportChunksItems: [],
    exportHistoryLoadedForProjectId: null,
    exportHistoryMatchingVideos: [],
    activeAudioExtractions: new Map(),
    audioExtractionPromises: new Map(),
    activeInterpolations: new Map(), // `${sourceId}::${engine}` -> { jobId, sourceId, status, percent, engine }
    activeReversals: new Map(), // `${sourceId}::${cacheKey}` -> { jobId, sourceId, cacheKey, status, percent }
    activeScale2kJobs: new Map(), // sourceId -> job
    sourceContextSourceId: null,
    upscale2kSourceId: null,
    selectedUpscale2kEngine: 'realesrgan',
    a0MenuOpen: false,
    fxMenuOpen: false,
    fxMenuTargetFrame: 0,
    videoContextClipId: null,
    audioContextClipId: null,
    audioContextTrackKey: null,
    fxContextFilterId: null,
    pngResults: [],
    pngConverting: false,
  };

  // -------------------------------------------------------------------------
  // DOM Elements
  // -------------------------------------------------------------------------
  const el = {
    appFavicon: document.getElementById('app-favicon'),
    brandLogoImg: document.getElementById('brandLogoImg'),
    appVersionBtn: document.getElementById('appVersionBtn'),
    ffmpegBanner: document.getElementById('ffmpegBanner'),
    ffmpegBannerText: document.getElementById('ffmpegBannerText'),
    bannerOpenToolsBtn: document.getElementById('bannerOpenToolsBtn'),
    masterAudioBtn: document.getElementById('masterAudioBtn'),
    toolsSetupBtn: document.getElementById('toolsSetupBtn'),
    toolsSetupStatusDot: document.getElementById('toolsSetupStatusDot'),
    activeProjectName: document.getElementById('activeProjectName'),
    projectFpsBtn: document.getElementById('projectFpsBtn'),
    projectFpsBadgeText: document.getElementById('projectFpsBadgeText'),
    projectsBtn: document.getElementById('projectsBtn'),
    saveStatusBadge: document.getElementById('saveStatusBadge'),
    saveStatusIcon: document.getElementById('saveStatusIcon'),
    saveStatusText: document.getElementById('saveStatusText'),
    appStartupSplash: document.getElementById('appStartupSplash'),
    interpStatusBadge: document.getElementById('interpStatusBadge'),
    interpStatusText: document.getElementById('interpStatusText'),
    reverseStatusBadge: document.getElementById('reverseStatusBadge'),
    reverseStatusText: document.getElementById('reverseStatusText'),
    scale2kStatusBadge: document.getElementById('scale2kStatusBadge'),
    scale2kStatusText: document.getElementById('scale2kStatusText'),
    sourceContextMenu: document.getElementById('sourceContextMenu'),
    sourceCtxHeader: document.getElementById('sourceCtxHeader'),
    ctxSourceJumpTimelineBtn: document.getElementById('ctxSourceJumpTimelineBtn'),
    ctxSourceScaleDivider: document.getElementById('ctxSourceScaleDivider'),
    ctxSourceUpscale2kBtn: document.getElementById('ctxSourceUpscale2kBtn'),
    ctxSourceDownscale2kBtn: document.getElementById('ctxSourceDownscale2kBtn'),
    upscale2kModal: document.getElementById('upscale2kModal'),
    upscale2kModalTitle: document.getElementById('upscale2kModalTitle'),
    closeUpscale2kModalBtn: document.getElementById('closeUpscale2kModalBtn'),
    upscale2kSourceInfo: document.getElementById('upscale2kSourceInfo'),
    upscale2kEnginesList: document.getElementById('upscale2kEnginesList'),
    upscale2kOpenToolsBtn: document.getElementById('upscale2kOpenToolsBtn'),
    cancelUpscale2kBtn: document.getElementById('cancelUpscale2kBtn'),
    confirmUpscale2kBtn: document.getElementById('confirmUpscale2kBtn'),
    interpQueuePopover: document.getElementById('interpQueuePopover'),
    closeInterpQueueBtn: document.getElementById('closeInterpQueueBtn'),
    interpQueueList: document.getElementById('interpQueueList'),
    undoBtn: document.getElementById('undoBtn'),
    redoBtn: document.getElementById('redoBtn'),
    snapToggleBtn: document.getElementById('snapToggleBtn'),
    magSnapIcon: document.getElementById('magSnapIcon'),
    updateAppBtn: document.getElementById('updateAppBtn'),
    themeToggleBtn: document.getElementById('themeToggleBtn'),
    themeIcon: document.getElementById('themeIcon'),
    exportModalBtn: document.getElementById('exportModalBtn'),
    customExportBtn: document.getElementById('customExportBtn'),
    exportHistoryBtn: document.getElementById('exportHistoryBtn'),

    sourceCountPill: document.getElementById('sourceCountPill'),
    cleanProjectBtn: document.getElementById('cleanProjectBtn'),
    verifySourcesBtn: document.getElementById('verifySourcesBtn'),
    deleteProjectModal: document.getElementById('deleteProjectModal'),
    closeDeleteProjectModalBtn: document.getElementById('closeDeleteProjectModalBtn'),
    cancelDeleteProjectBtn: document.getElementById('cancelDeleteProjectBtn'),
    confirmDeleteProjectBtn: document.getElementById('confirmDeleteProjectBtn'),
    deleteProjectTargetName: document.getElementById('deleteProjectTargetName'),
    deleteProjectSummaryMeta: document.getElementById('deleteProjectSummaryMeta'),
    deleteProjectLinkedNote: document.getElementById('deleteProjectLinkedNote'),
    deleteProjectAssetsList: document.getElementById('deleteProjectAssetsList'),
    deleteProjectConfirmInput: document.getElementById('deleteProjectConfirmInput'),
    cleanProjectModal: document.getElementById('cleanProjectModal'),
    closeCleanProjectModalBtn: document.getElementById('closeCleanProjectModalBtn'),
    cancelCleanProjectBtn: document.getElementById('cancelCleanProjectBtn'),
    confirmCleanProjectBtn: document.getElementById('confirmCleanProjectBtn'),
    cleanProjectSummaryMeta: document.getElementById('cleanProjectSummaryMeta'),
    cleanProjectKeepHint: document.getElementById('cleanProjectKeepHint'),
    cleanProjectAssetsList: document.getElementById('cleanProjectAssetsList'),
    cleanProjectEmptyState: document.getElementById('cleanProjectEmptyState'),
    cleanProjectConfirmBlock: document.getElementById('cleanProjectConfirmBlock'),
    cleanProjectConfirmInput: document.getElementById('cleanProjectConfirmInput'),
    addFromDiskBtn: document.getElementById('addFromDiskBtn'),
    sourcesSearchInput: document.getElementById('sourcesSearchInput'),
    sourcesSearchClearBtn: document.getElementById('sourcesSearchClearBtn'),
    sourcesUsageFilterGroup: document.getElementById('sourcesUsageFilterGroup'),
    sourcesTypeFilterGroup: document.getElementById('sourcesTypeFilterGroup'),
    finderDropZone: document.getElementById('finderDropZone'),
    finderFileInput: document.getElementById('finderFileInput'),
    sourcesList: document.getElementById('sourcesList'),

    previewFullscreenContainer: document.getElementById('previewFullscreenContainer'),
    previewStage: document.getElementById('previewStage'),
    previewVideoLayer: document.getElementById('previewVideoLayer'),
    previewFilterOverlay: document.getElementById('previewFilterOverlay'),
    previewFxCanvas: document.getElementById('previewFxCanvas'),
    fxChromaticRedOffset: document.getElementById('fxChromaticRedOffset'),
    fxChromaticBlueOffset: document.getElementById('fxChromaticBlueOffset'),
    videoPlayerA: document.getElementById('videoPlayerA'),
    videoPlayerB: document.getElementById('videoPlayerB'),
    previewBridgeCanvas: document.getElementById('previewBridgeCanvas'),
    previewTextUnderCanvas: document.getElementById('previewTextUnderCanvas'),
    previewTextOverCanvas: document.getElementById('previewTextOverCanvas'),
    previewTextGuides: document.getElementById('previewTextGuides'),
    previewTextSelectionBox: document.getElementById('previewTextSelectionBox'),
    sourceAudioPlayer: document.getElementById('sourceAudioPlayer'),
    sourceAudioOverlay: document.getElementById('sourceAudioOverlay'),
    sourceAudioTitle: document.getElementById('sourceAudioTitle'),
    sourceAudioSub: document.getElementById('sourceAudioSub'),
    sourceAudioWaveCanvas: document.getElementById('sourceAudioWaveCanvas'),
    previewTransitionOverlay: document.getElementById('previewTransitionOverlay'),
    previewEmptyOverlay: document.getElementById('previewEmptyOverlay'),
    previewClipBadge: document.getElementById('previewClipBadge'),
    expandedPreviewHud: document.getElementById('expandedPreviewHud'),
    expPlayBtn: document.getElementById('expPlayBtn'),
    expPauseBtn: document.getElementById('expPauseBtn'),
    expTrimLeftBtn: document.getElementById('expTrimLeftBtn'),
    expSplitBtn: document.getElementById('expSplitBtn'),
    expTrimRightBtn: document.getElementById('expTrimRightBtn'),
    expTimecode: document.getElementById('expTimecode'),
    expExitBtn: document.getElementById('expExitBtn'),
    fullscreenHud: document.getElementById('fullscreenHud'),
    fsPlayPauseBtn: document.getElementById('fsPlayPauseBtn'),
    fsPlayPauseIcon: document.getElementById('fsPlayPauseIcon'),
    fsPlayPauseLabel: document.getElementById('fsPlayPauseLabel'),
    fsExitBtn: document.getElementById('fsExitBtn'),
    monitorRow: document.querySelector('.monitor-row'),
    colorGradingPanel: document.getElementById('colorGradingPanel'),
    textInspectorPanel: document.getElementById('textInspectorPanel'),
    txtDuplicateBtn: document.getElementById('txtDuplicateBtn'),
    txtCloseBtn: document.getElementById('txtCloseBtn'),
    txtTemplateSelect: document.getElementById('txtTemplateSelect'),
    txtLayerAboveBtn: document.getElementById('txtLayerAboveBtn'),
    txtLayerUnderBtn: document.getElementById('txtLayerUnderBtn'),
    txtMainLabel: document.getElementById('txtMainLabel'),
    txtMainInput: document.getElementById('txtMainInput'),
    txtSubWrap: document.getElementById('txtSubWrap'),
    txtSubInput: document.getElementById('txtSubInput'),
    txtFontSelect: document.getElementById('txtFontSelect'),
    txtUploadFontBtn: document.getElementById('txtUploadFontBtn'),
    txtDeleteFontBtn: document.getElementById('txtDeleteFontBtn'),
    customFontUploadInput: document.getElementById('customFontUploadInput'),
    txtWeightSelect: document.getElementById('txtWeightSelect'),
    txtItalicBtn: document.getElementById('txtItalicBtn'),
    txtUppercaseBtn: document.getElementById('txtUppercaseBtn'),
    txtAlignLeftBtn: document.getElementById('txtAlignLeftBtn'),
    txtAlignCenterBtn: document.getElementById('txtAlignCenterBtn'),
    txtAlignRightBtn: document.getElementById('txtAlignRightBtn'),
    txtFontSizeInput: document.getElementById('txtFontSizeInput'),
    txtSubSizeInput: document.getElementById('txtSubSizeInput'),
    txtLetterSpacingInput: document.getElementById('txtLetterSpacingInput'),
    txtLineHeightInput: document.getElementById('txtLineHeightInput'),
    txtColorInput: document.getElementById('txtColorInput'),
    txtGradientToggle: document.getElementById('txtGradientToggle'),
    txtGradientColor2Input: document.getElementById('txtGradientColor2Input'),
    txtOpacityInput: document.getElementById('txtOpacityInput'),
    txtStrokeWidthInput: document.getElementById('txtStrokeWidthInput'),
    txtStrokeColorInput: document.getElementById('txtStrokeColorInput'),
    txtShadowToggle: document.getElementById('txtShadowToggle'),
    txtShadowBlurInput: document.getElementById('txtShadowBlurInput'),
    txtBoxToggle: document.getElementById('txtBoxToggle'),
    txtBoxColorInput: document.getElementById('txtBoxColorInput'),
    txtBoxOpacityInput: document.getElementById('txtBoxOpacityInput'),
    txtBoxRadiusInput: document.getElementById('txtBoxRadiusInput'),
    txtAccentBarToggle: document.getElementById('txtAccentBarToggle'),
    txtAccentColorInput: document.getElementById('txtAccentColorInput'),
    txtDividerToggle: document.getElementById('txtDividerToggle'),
    txtDimBackdropInput: document.getElementById('txtDimBackdropInput'),
    txtPosXInput: document.getElementById('txtPosXInput'),
    txtPosYInput: document.getElementById('txtPosYInput'),
    txtAnimInSelect: document.getElementById('txtAnimInSelect'),
    txtAnimInFramesInput: document.getElementById('txtAnimInFramesInput'),
    txtAnimOutSelect: document.getElementById('txtAnimOutSelect'),
    txtAnimOutFramesInput: document.getElementById('txtAnimOutFramesInput'),
    txtKineticNote: document.getElementById('txtKineticNote'),
    cgClipTargetLabel: document.getElementById('cgClipTargetLabel'),
    cgResetAllBtn: document.getElementById('cgResetAllBtn'),
    cgCopyBtn: document.getElementById('cgCopyBtn'),
    cgPasteBtn: document.getElementById('cgPasteBtn'),
    cgAutoMatchBtn: document.getElementById('cgAutoMatchBtn'),
    cgExposureSlider: document.getElementById('cgExposureSlider'),
    cgExposureVal: document.getElementById('cgExposureVal'),
    cgBrightnessSlider: document.getElementById('cgBrightnessSlider'),
    cgBrightnessVal: document.getElementById('cgBrightnessVal'),
    cgContrastSlider: document.getElementById('cgContrastSlider'),
    cgContrastVal: document.getElementById('cgContrastVal'),
    cgGammaSlider: document.getElementById('cgGammaSlider'),
    cgGammaVal: document.getElementById('cgGammaVal'),
    cgHighlightsSlider: document.getElementById('cgHighlightsSlider'),
    cgHighlightsVal: document.getElementById('cgHighlightsVal'),
    cgShadowsSlider: document.getElementById('cgShadowsSlider'),
    cgShadowsVal: document.getElementById('cgShadowsVal'),
    cgWhitesSlider: document.getElementById('cgWhitesSlider'),
    cgWhitesVal: document.getElementById('cgWhitesVal'),
    cgBlacksSlider: document.getElementById('cgBlacksSlider'),
    cgBlacksVal: document.getElementById('cgBlacksVal'),
    cgFadeSlider: document.getElementById('cgFadeSlider'),
    cgFadeVal: document.getElementById('cgFadeVal'),
    cgTemperatureSlider: document.getElementById('cgTemperatureSlider'),
    cgTemperatureVal: document.getElementById('cgTemperatureVal'),
    cgTintSlider: document.getElementById('cgTintSlider'),
    cgTintVal: document.getElementById('cgTintVal'),
    cgSaturationSlider: document.getElementById('cgSaturationSlider'),
    cgSaturationVal: document.getElementById('cgSaturationVal'),
    cgVibranceSlider: document.getElementById('cgVibranceSlider'),
    cgVibranceVal: document.getElementById('cgVibranceVal'),
    cgHueSlider: document.getElementById('cgHueSlider'),
    cgHueVal: document.getElementById('cgHueVal'),
    cgRedSlider: document.getElementById('cgRedSlider'),
    cgRedVal: document.getElementById('cgRedVal'),
    cgGreenSlider: document.getElementById('cgGreenSlider'),
    cgGreenVal: document.getElementById('cgGreenVal'),
    cgBlueSlider: document.getElementById('cgBlueSlider'),
    cgBlueVal: document.getElementById('cgBlueVal'),
    cgSplitRSlider: document.getElementById('cgSplitRSlider'),
    cgSplitRVal: document.getElementById('cgSplitRVal'),
    cgSplitGSlider: document.getElementById('cgSplitGSlider'),
    cgSplitGVal: document.getElementById('cgSplitGVal'),
    cgSplitBSlider: document.getElementById('cgSplitBSlider'),
    cgSplitBVal: document.getElementById('cgSplitBVal'),
    cgSharpenSlider: document.getElementById('cgSharpenSlider'),
    cgSharpenVal: document.getElementById('cgSharpenVal'),
    cgVignetteSlider: document.getElementById('cgVignetteSlider'),
    cgVignetteVal: document.getElementById('cgVignetteVal'),
    cgLutSelect: document.getElementById('cgLutSelect'),
    cgLutUploadBtn: document.getElementById('cgLutUploadBtn'),
    cgLutDeleteBtn: document.getElementById('cgLutDeleteBtn'),
    cgLutFileInput: document.getElementById('cgLutFileInput'),
    cgLutIntensitySlider: document.getElementById('cgLutIntensitySlider'),
    cgLutIntensityVal: document.getElementById('cgLutIntensityVal'),
    lutDeleteConfirmPopover: document.getElementById('lutDeleteConfirmPopover'),
    lutDeleteConfirmFile: document.getElementById('lutDeleteConfirmFile'),
    lutDeleteCancelBtn: document.getElementById('lutDeleteCancelBtn'),
    lutDeleteConfirmBtn: document.getElementById('lutDeleteConfirmBtn'),
    previewLutCanvas: document.getElementById('previewLutCanvas'),
    previewClipVignetteOverlay: document.getElementById('previewClipVignetteOverlay'),
    clipRgbMatrixA: document.getElementById('clipRgbMatrixA'),
    clipRgbMatrixB: document.getElementById('clipRgbMatrixB'),
    clipToneFuncRA: document.getElementById('clipToneFuncRA'),
    clipToneFuncGA: document.getElementById('clipToneFuncGA'),
    clipToneFuncBA: document.getElementById('clipToneFuncBA'),
    clipToneFuncRB: document.getElementById('clipToneFuncRB'),
    clipToneFuncGB: document.getElementById('clipToneFuncGB'),
    clipToneFuncBB: document.getElementById('clipToneFuncBB'),
    clipSharpenMatrixA: document.getElementById('clipSharpenMatrixA'),
    clipSharpenMatrixB: document.getElementById('clipSharpenMatrixB'),
    vuMeterCanvas: document.getElementById('vuMeterCanvas'),

    currentTimecode: document.getElementById('currentTimecode'),
    totalTimecode: document.getElementById('totalTimecode'),
    frameCounterBadge: document.getElementById('frameCounterBadge'),
    jumpStartBtn: document.getElementById('jumpStartBtn'),
    stepBackBtn: document.getElementById('stepBackBtn'),
    playPauseBtn: document.getElementById('playPauseBtn'),
    playPauseIcon: document.getElementById('playPauseIcon'),
    stepForwardBtn: document.getElementById('stepForwardBtn'),
    trimLeftBtn: document.getElementById('trimLeftBtn'),
    splitBtn: document.getElementById('splitBtn'),
    trimRightBtn: document.getElementById('trimRightBtn'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),

    clipInspector: document.getElementById('clipInspector'),
    inspectorEmpty: document.getElementById('inspectorEmpty'),
    inspectorIdent: document.getElementById('inspectorIdent'),
    inspectorControls: document.getElementById('inspectorControls'),
    inspectorActions: document.getElementById('inspectorActions'),
    inspectorTrackBadge: document.getElementById('inspectorTrackBadge'),
    inspectorClipName: document.getElementById('inspectorClipName'),
    inspectorClipRange: document.getElementById('inspectorClipRange'),
    videoInspectorGroup: document.getElementById('videoInspectorGroup'),
    speedPresetSelect: document.getElementById('speedPresetSelect'),
    speedFineInput: document.getElementById('speedFineInput'),
    reverseToggleBtn: document.getElementById('reverseToggleBtn'),
    mirrorToggleBtn: document.getElementById('mirrorToggleBtn'),
    audioInspectorGroup: document.getElementById('audioInspectorGroup'),
    volumeRange: document.getElementById('volumeRange'),
    volumeMinusBtn: document.getElementById('volumeMinusBtn'),
    volumePlusBtn: document.getElementById('volumePlusBtn'),
    volumeLabel: document.getElementById('volumeLabel'),
    clipMuteToggleBtn: document.getElementById('clipMuteToggleBtn'),
    clipMuteIcon: document.getElementById('clipMuteIcon'),
    clipMuteLabel: document.getElementById('clipMuteLabel'),
    fadeInInput: document.getElementById('fadeInInput'),
    fadeOutInput: document.getElementById('fadeOutInput'),
    filterInspectorGroup: document.getElementById('filterInspectorGroup'),
    filterTypeSelect: document.getElementById('filterTypeSelect'),
    filterOpacityRange: document.getElementById('filterOpacityRange'),
    filterOpacityLabel: document.getElementById('filterOpacityLabel'),
    textBarInspectorGroup: document.getElementById('textBarInspectorGroup'),
    textBarTemplatePill: document.getElementById('textBarTemplatePill'),
    textBarLayerBtn: document.getElementById('textBarLayerBtn'),
    textBarLayerLabel: document.getElementById('textBarLayerLabel'),
    textBarDuplicateBtn: document.getElementById('textBarDuplicateBtn'),
    deleteClipBtn: document.getElementById('deleteClipBtn'),

    zoomFitBtn: document.getElementById('zoomFitBtn'),
    zoomSlider: document.getElementById('zoomSlider'),
    zoomScaleLabel: document.getElementById('zoomScaleLabel'),
    timelineViewport: document.getElementById('timelineViewport'),
    timelineInner: document.getElementById('timelineInner'),
    timelineRuler: document.getElementById('timelineRuler'),
    textLane: document.getElementById('textLane'),
    filterLane: document.getElementById('filterLane'),
    track1Lane: document.getElementById('track1Lane'),
    track0Lane: document.getElementById('track0Lane'),
    track2Lane: document.getElementById('track2Lane'),
    track3Lane: document.getElementById('track3Lane'),
    track4Lane: document.getElementById('track4Lane'),
    trackHeaderTxtBtn: document.getElementById('trackHeaderTxtBtn'),
    trackBtnText: document.getElementById('trackBtnText'),
    trackBtnFx: document.getElementById('trackBtnFx'),
    textMenuPopover: document.getElementById('textMenuPopover'),
    textClipContextMenu: document.getElementById('textClipContextMenu'),
    txtCtxDuplicateBtn: document.getElementById('txtCtxDuplicateBtn'),
    txtCtxToggleLayerBtn: document.getElementById('txtCtxToggleLayerBtn'),
    txtCtxToggleLayerLabel: document.getElementById('txtCtxToggleLayerLabel'),
    txtCtxDeleteBtn: document.getElementById('txtCtxDeleteBtn'),
    trackBtnV1: document.getElementById('trackBtnV1'),
    trackBtnA0: document.getElementById('trackBtnA0'),
    trackBtnA1: document.getElementById('trackBtnA1'),
    trackBtnA2: document.getElementById('trackBtnA2'),
    trackBtnA3: document.getElementById('trackBtnA3'),
    snapGuideLine: document.getElementById('snapGuideLine'),
    playheadEl: document.getElementById('playheadEl'),

    projectsModal: document.getElementById('projectsModal'),
    closeProjectsModalBtn: document.getElementById('closeProjectsModalBtn'),
    createProjectForm: document.getElementById('createProjectForm'),
    newProjectNameInput: document.getElementById('newProjectNameInput'),
    newProjectFpsSelect: document.getElementById('newProjectFpsSelect'),
    newProjectInterpEngineSelect: document.getElementById('newProjectInterpEngineSelect'),
    newProjectRifeHint: document.getElementById('newProjectRifeHint'),
    importProjectZipBtn: document.getElementById('importProjectZipBtn'),
    importProjectZipInput: document.getElementById('importProjectZipInput'),
    projectFullExportLabel: document.getElementById('projectFullExportLabel'),
    projectFullExportCheckbox: document.getElementById('projectFullExportCheckbox'),
    projectsZipHint: document.getElementById('projectsZipHint'),
    projectZipStatus: document.getElementById('projectZipStatus'),
    projectZipStatusText: document.getElementById('projectZipStatusText'),
    projectTagsBar: document.getElementById('projectTagsBar'),
    projectTagsPills: document.getElementById('projectTagsPills'),
    showNewTagInputBtn: document.getElementById('showNewTagInputBtn'),
    createTagInlineForm: document.getElementById('createTagInlineForm'),
    newProjectTagInput: document.getElementById('newProjectTagInput'),
    cancelNewTagBtn: document.getElementById('cancelNewTagBtn'),
    projectTagAssignPopover: document.getElementById('projectTagAssignPopover'),
    projectTagPopoverTitle: document.getElementById('projectTagPopoverTitle'),
    closeProjectTagPopoverBtn: document.getElementById('closeProjectTagPopoverBtn'),
    projectTagPopoverList: document.getElementById('projectTagPopoverList'),
    projectTagPopoverCreateForm: document.getElementById('projectTagPopoverCreateForm'),
    projectTagPopoverInput: document.getElementById('projectTagPopoverInput'),
    projectsDiskSummaryBar: document.getElementById('projectsDiskSummaryBar'),
    projectsDiskSummaryValues: document.getElementById('projectsDiskSummaryValues'),
    projectsDiskBarUsed: document.getElementById('projectsDiskBarUsed'),
    projectsDiskBarProjects: document.getElementById('projectsDiskBarProjects'),
    projectsList: document.getElementById('projectsList'),

    fsBrowserModal: document.getElementById('fsBrowserModal'),
    fsBrowserTitle: document.getElementById('fsBrowserTitle'),
    fsSortDateBtn: document.getElementById('fsSortDateBtn'),
    fsSortAlphaBtn: document.getElementById('fsSortAlphaBtn'),
    closeFsBrowserBtn: document.getElementById('closeFsBrowserBtn'),
    fsShortcuts: document.getElementById('fsShortcuts'),
    fsUpBtn: document.getElementById('fsUpBtn'),
    fsCurrentPath: document.getElementById('fsCurrentPath'),
    fsEntriesList: document.getElementById('fsEntriesList'),
    fsSelectionInfo: document.getElementById('fsSelectionInfo'),
    fsCancelBtn: document.getElementById('fsCancelBtn'),
    fsConfirmBtn: document.getElementById('fsConfirmBtn'),

    exportModal: document.getElementById('exportModal'),
    exportModalTitle: document.getElementById('exportModalTitle'),
    exportFormArea: document.getElementById('exportFormArea'),
    closeExportModalBtn: document.getElementById('closeExportModalBtn'),
    exportFilenameInput: document.getElementById('exportFilenameInput'),
    exportAudioOnlyBox: document.getElementById('exportAudioOnlyBox'),
    exportAudioOnlyLabel: document.getElementById('exportAudioOnlyLabel'),
    exportAudioOnlyCheckbox: document.getElementById('exportAudioOnlyCheckbox'),
    exportAudioOnlyMatchPill: document.getElementById('exportAudioOnlyMatchPill'),
    exportAudioOnlyHint: document.getElementById('exportAudioOnlyHint'),
    exportAudioOnlyTargetRow: document.getElementById('exportAudioOnlyTargetRow'),
    exportAudioOnlyVideoSelect: document.getElementById('exportAudioOnlyVideoSelect'),
    exportResolutionSelect: document.getElementById('exportResolutionSelect'),
    exportAudioBitrateSelect: document.getElementById('exportAudioBitrateSelect'),
    exportCodecSelect: document.getElementById('exportCodecSelect'),
    exportEncoderModeSelect: document.getElementById('exportEncoderModeSelect'),
    exportInterpNote: document.getElementById('exportInterpNote'),
    exportInterpNoteText: document.getElementById('exportInterpNoteText'),
    exportConvert48Btn: document.getElementById('exportConvert48Btn'),
    exportConvert48BtnLabel: document.getElementById('exportConvert48BtnLabel'),
    exportRateControlSelect: document.getElementById('exportRateControlSelect'),
    exportCrfRow: document.getElementById('exportCrfRow'),
    exportCrfSlider: document.getElementById('exportCrfSlider'),
    exportCrfInput: document.getElementById('exportCrfInput'),
    exportCrfMappedHint: document.getElementById('exportCrfMappedHint'),
    exportBitrateRow: document.getElementById('exportBitrateRow'),
    exportBitrateSlider: document.getElementById('exportBitrateSlider'),
    exportBitrateInput: document.getElementById('exportBitrateInput'),
    exportBitrateMappedHint: document.getElementById('exportBitrateMappedHint'),
    exportPresetRow: document.getElementById('exportPresetRow'),
    exportQualitySelect: document.getElementById('exportQualitySelect'),
    exportEncoderText: document.getElementById('exportEncoderText'),
    exportProgressArea: document.getElementById('exportProgressArea'),
    exportStatusText: document.getElementById('exportStatusText'),
    exportPercentText: document.getElementById('exportPercentText'),
    exportProgressBar: document.getElementById('exportProgressBar'),
    exportDoneActions: document.getElementById('exportDoneActions'),
    exportDownloadLink: document.getElementById('exportDownloadLink'),
    exportSavedPathNote: document.getElementById('exportSavedPathNote'),
    cancelExportBtn: document.getElementById('cancelExportBtn'),
    abortExportBtn: document.getElementById('abortExportBtn'),
    startExportBtn: document.getElementById('startExportBtn'),
    cancelExportConfirmModal: document.getElementById('cancelExportConfirmModal'),
    closeCancelExportConfirmBtn: document.getElementById('closeCancelExportConfirmBtn'),
    cancelExportConfirmMessage: document.getElementById('cancelExportConfirmMessage'),
    keepExportRunningBtn: document.getElementById('keepExportRunningBtn'),
    confirmCancelExportBtn: document.getElementById('confirmCancelExportBtn'),

    transitionPopover: document.getElementById('transitionPopover'),
    closeTransitionPopoverBtn: document.getElementById('closeTransitionPopoverBtn'),
    transitionPopoverTitleText: document.getElementById('transitionPopoverTitleText'),
    transitionPopoverMeta: document.getElementById('transitionPopoverMeta'),
    transOptTransformBtn: document.getElementById('transOptTransformBtn'),
    transOptTransformHint: document.getElementById('transOptTransformHint'),
    transOptFadeBlackBtn: document.getElementById('transOptFadeBlackBtn'),
    transOptFadeBlackHint: document.getElementById('transOptFadeBlackHint'),
    transOptFadeWhiteBtn: document.getElementById('transOptFadeWhiteBtn'),
    transOptFadeWhiteHint: document.getElementById('transOptFadeWhiteHint'),
    transOptSlideLeftBtn: document.getElementById('transOptSlideLeftBtn'),
    transOptSlideLeftHint: document.getElementById('transOptSlideLeftHint'),
    transOptSlideRightBtn: document.getElementById('transOptSlideRightBtn'),
    transOptSlideRightHint: document.getElementById('transOptSlideRightHint'),
    transOptSlideUpBtn: document.getElementById('transOptSlideUpBtn'),
    transOptSlideUpHint: document.getElementById('transOptSlideUpHint'),
    transOptSlideDownBtn: document.getElementById('transOptSlideDownBtn'),
    transOptSlideDownHint: document.getElementById('transOptSlideDownHint'),
    transOptFastForwardBtn: document.getElementById('transOptFastForwardBtn'),
    transOptFastForwardHint: document.getElementById('transOptFastForwardHint'),
    transOptFastBackwardBtn: document.getElementById('transOptFastBackwardBtn'),
    transOptFastBackwardHint: document.getElementById('transOptFastBackwardHint'),
    transitionRampRow: document.getElementById('transitionRampRow'),
    transitionRampLabelText: document.getElementById('transitionRampLabelText'),
    transitionRampMaxHint: document.getElementById('transitionRampMaxHint'),
    transitionRampMinusBtn: document.getElementById('transitionRampMinusBtn'),
    transitionRampInput: document.getElementById('transitionRampInput'),
    transitionRampPlusBtn: document.getElementById('transitionRampPlusBtn'),
    transOptAiMorphBtn: document.getElementById('transOptAiMorphBtn'),
    transOptAiMorphHint: document.getElementById('transOptAiMorphHint'),
    transitionAiMorphRow: document.getElementById('transitionAiMorphRow'),
    transitionAiMorphEngineSelect: document.getElementById('transitionAiMorphEngineSelect'),
    transitionAiMorphStatus: document.getElementById('transitionAiMorphStatus'),
    transitionAiMorphRegenBtn: document.getElementById('transitionAiMorphRegenBtn'),
    transitionAiMorphUpscaleSelect: document.getElementById('transitionAiMorphUpscaleSelect'),
    transitionAiMorphPromoteBtn: document.getElementById('transitionAiMorphPromoteBtn'),
    aiMorphSetupModal: document.getElementById('aiMorphSetupModal'),
    closeAiMorphSetupBtn: document.getElementById('closeAiMorphSetupBtn'),
    cancelAiMorphSetupBtn: document.getElementById('cancelAiMorphSetupBtn'),
    confirmAiMorphSetupBtn: document.getElementById('confirmAiMorphSetupBtn'),
    aiMorphSetupMeta: document.getElementById('aiMorphSetupMeta'),
    aiMorphSetupFramesHint: document.getElementById('aiMorphSetupFramesHint'),
    aiMorphSetupMinusBtn: document.getElementById('aiMorphSetupMinusBtn'),
    aiMorphSetupFramesInput: document.getElementById('aiMorphSetupFramesInput'),
    aiMorphSetupPlusBtn: document.getElementById('aiMorphSetupPlusBtn'),
    aiMorphSetupEngineRifeBtn: document.getElementById('aiMorphSetupEngineRifeBtn'),
    aiMorphSetupRifeSub: document.getElementById('aiMorphSetupRifeSub'),
    aiMorphSetupEngineFfmpegBtn: document.getElementById('aiMorphSetupEngineFfmpegBtn'),
    sourceDeleteConfirmPopover: document.getElementById('sourceDeleteConfirmPopover'),
    sourceDeleteConfirmTitle: document.getElementById('sourceDeleteConfirmTitle'),
    sourceDeleteConfirmFile: document.getElementById('sourceDeleteConfirmFile'),
    sourceDeleteConfirmDesc: document.getElementById('sourceDeleteConfirmDesc'),
    sourceDeleteCancelBtn: document.getElementById('sourceDeleteCancelBtn'),
    sourceDeleteConfirmBtn: document.getElementById('sourceDeleteConfirmBtn'),

    exportRenderingLoader: document.getElementById('exportRenderingLoader'),
    aiMorphMiniLoader: document.getElementById('aiMorphMiniLoader'),
    masterRunningLoader: document.getElementById('masterRunningLoader'),
    updateOverlay: document.getElementById('updateOverlay'),
    updateOverlayTitle: document.getElementById('updateOverlayTitle'),
    updateOverlaySub: document.getElementById('updateOverlaySub'),
    toastContainer: document.getElementById('toastContainer'),

    timelineSection: document.querySelector('.timeline-section'),
    dropActionModal: document.getElementById('dropActionModal'),
    closeDropActionBtn: document.getElementById('closeDropActionBtn'),
    dropActionSummary: document.getElementById('dropActionSummary'),
    dropActionDurationWarn: document.getElementById('dropActionDurationWarn'),
    dropActionDurationWarnText: document.getElementById('dropActionDurationWarnText'),
    dropActionTransitionNote: document.getElementById('dropActionTransitionNote'),
    dropActionTransitionNoteText: document.getElementById('dropActionTransitionNoteText'),
    dropReplaceBtn: document.getElementById('dropReplaceBtn'),
    dropReplaceHint: document.getElementById('dropReplaceHint'),
    dropInsertBeforeBtn: document.getElementById('dropInsertBeforeBtn'),
    dropInsertAfterBtn: document.getElementById('dropInsertAfterBtn'),
    dropCancelBtn: document.getElementById('dropCancelBtn'),

    pngConvertBtn: document.getElementById('pngConvertBtn'),
    pngConvertModal: document.getElementById('pngConvertModal'),
    closePngConvertBtn: document.getElementById('closePngConvertBtn'),
    pngDropZone: document.getElementById('pngDropZone'),
    pngFileInput: document.getElementById('pngFileInput'),
    pngBrowseDiskBtn: document.getElementById('pngBrowseDiskBtn'),
    pngConvertStatus: document.getElementById('pngConvertStatus'),
    pngConvertStatusText: document.getElementById('pngConvertStatusText'),
    pngResultsList: document.getElementById('pngResultsList'),
    pngClearResultsBtn: document.getElementById('pngClearResultsBtn'),
    pngCloseFooterBtn: document.getElementById('pngCloseFooterBtn'),

    gCropBtn: document.getElementById('gCropBtn'),
    gCropModal: document.getElementById('gCropModal'),
    closeGCropModalBtn: document.getElementById('closeGCropModalBtn'),
    gCropFrame: document.getElementById('gCropFrame'),
    gCropOpenTabLink: document.getElementById('gCropOpenTabLink'),

    sourceProgressBarWrap: document.getElementById('sourceProgressBarWrap'),
    sourceProgressCurrent: document.getElementById('sourceProgressCurrent'),
    sourceProgressSlider: document.getElementById('sourceProgressSlider'),
    sourceProgressDuration: document.getElementById('sourceProgressDuration'),
    exitSourcePreviewBtn: document.getElementById('exitSourcePreviewBtn'),

    exportHistoryModal: document.getElementById('exportHistoryModal'),
    refreshExportHistoryBtn: document.getElementById('refreshExportHistoryBtn'),
    closeExportHistoryBtn: document.getElementById('closeExportHistoryBtn'),
    exportHistoryFooterCloseBtn: document.getElementById('exportHistoryFooterCloseBtn'),
    exportHistoryPathNote: document.getElementById('exportHistoryPathNote'),
    exportHistoryCountPill: document.getElementById('exportHistoryCountPill'),
    exportHistoryList: document.getElementById('exportHistoryList'),
    exportChunksSection: document.getElementById('exportChunksSection'),
    exportChunksSummaryPill: document.getElementById('exportChunksSummaryPill'),
    cleanExportChunksBtn: document.getElementById('cleanExportChunksBtn'),
    cleanExportChunksConfirmBar: document.getElementById('cleanExportChunksConfirmBar'),
    cancelCleanChunksBtn: document.getElementById('cancelCleanChunksBtn'),
    confirmCleanChunksBtn: document.getElementById('confirmCleanChunksBtn'),
    exportChunksList: document.getElementById('exportChunksList'),

    deleteVideoAudioModal: document.getElementById('deleteVideoAudioModal'),
    closeDeleteVideoAudioBtn: document.getElementById('closeDeleteVideoAudioBtn'),
    deleteVideoAudioMessage: document.getElementById('deleteVideoAudioMessage'),
    deleteVideoAudioList: document.getElementById('deleteVideoAudioList'),
    deleteVideoKeepBlockedWarn: document.getElementById('deleteVideoKeepBlockedWarn'),
    deleteVideoKeepBlockedText: document.getElementById('deleteVideoKeepBlockedText'),
    cancelDeleteVideoAudioBtn: document.getElementById('cancelDeleteVideoAudioBtn'),
    deleteVideoOnlyBtn: document.getElementById('deleteVideoOnlyBtn'),
    deleteVideoWithAudioBtn: document.getElementById('deleteVideoWithAudioBtn'),

    a0MenuPopover: document.getElementById('a0MenuPopover'),
    a0MenuMuteBtn: document.getElementById('a0MenuMuteBtn'),
    a0MenuMuteLabel: document.getElementById('a0MenuMuteLabel'),
    a0MenuRecreateBtn: document.getElementById('a0MenuRecreateBtn'),
    fxMenuPopover: document.getElementById('fxMenuPopover'),
    fxAddFogBtn: document.getElementById('fxAddFogBtn'),
    fxAddSepiaBtn: document.getElementById('fxAddSepiaBtn'),
    fxAddBwBtn: document.getElementById('fxAddBwBtn'),
    fxClipContextMenu: document.getElementById('fxClipContextMenu'),
    fxCtxHeader: document.getElementById('fxCtxHeader'),
    fxCtxDeleteBtn: document.getElementById('fxCtxDeleteBtn'),
    videoClipContextMenu: document.getElementById('videoClipContextMenu'),
    videoCtxHeader: document.getElementById('videoCtxHeader'),
    ctxDuplicateVideoBtn: document.getElementById('ctxDuplicateVideoBtn'),
    ctxDuplicateVideoLabel: document.getElementById('ctxDuplicateVideoLabel'),
    ctxLockGroupBtn: document.getElementById('ctxLockGroupBtn'),
    ctxLockGroupLabel: document.getElementById('ctxLockGroupLabel'),
    ctxUnlockGroupBtn: document.getElementById('ctxUnlockGroupBtn'),
    ctxUnlockGroupLabel: document.getElementById('ctxUnlockGroupLabel'),
    ctxForce48RifeBtn: document.getElementById('ctxForce48RifeBtn'),
    ctxForce48RifeLabel: document.getElementById('ctxForce48RifeLabel'),
    ctxForce48FfmpegBtn: document.getElementById('ctxForce48FfmpegBtn'),
    ctxForce48FfmpegLabel: document.getElementById('ctxForce48FfmpegLabel'),
    ctxKeep24Btn: document.getElementById('ctxKeep24Btn'),
    ctxKeep24Label: document.getElementById('ctxKeep24Label'),
    ctxReset48DefaultBtn: document.getElementById('ctxReset48DefaultBtn'),
    ctxReset48DefaultLabel: document.getElementById('ctxReset48DefaultLabel'),
    ctxAddLinkA0Btn: document.getElementById('ctxAddLinkA0Btn'),
    ctxToggleA0MuteBtn: document.getElementById('ctxToggleA0MuteBtn'),
    ctxToggleA0MuteLabel: document.getElementById('ctxToggleA0MuteLabel'),
    audioClipContextMenu: document.getElementById('audioClipContextMenu'),
    audioCtxHeader: document.getElementById('audioCtxHeader'),
    ctxDuplicateAudioBtn: document.getElementById('ctxDuplicateAudioBtn'),
    ctxDuplicateAudioLabel: document.getElementById('ctxDuplicateAudioLabel'),
    ctxLockAudioGroupBtn: document.getElementById('ctxLockAudioGroupBtn'),
    ctxLockAudioGroupLabel: document.getElementById('ctxLockAudioGroupLabel'),
    ctxUnlockAudioGroupBtn: document.getElementById('ctxUnlockAudioGroupBtn'),
    ctxUnlockAudioGroupLabel: document.getElementById('ctxUnlockAudioGroupLabel'),
    ctxMergeAudioGroupBtn: document.getElementById('ctxMergeAudioGroupBtn'),
    ctxMergeAudioGroupLabel: document.getElementById('ctxMergeAudioGroupLabel'),
    ctxAudioManualDivider: document.getElementById('ctxAudioManualDivider'),
    ctxDetectBeats1Btn: document.getElementById('ctxDetectBeats1Btn'),
    ctxDetectBeats1Label: document.getElementById('ctxDetectBeats1Label'),
    ctxDetectBeats2Btn: document.getElementById('ctxDetectBeats2Btn'),
    ctxDetectBeats2Label: document.getElementById('ctxDetectBeats2Label'),
    ctxClearBeatsBtn: document.getElementById('ctxClearBeatsBtn'),
    ctxClearBeatsLabel: document.getElementById('ctxClearBeatsLabel'),
    ctxAudioBeatsDivider: document.getElementById('ctxAudioBeatsDivider'),
    ctxToggleAudioMuteBtn: document.getElementById('ctxToggleAudioMuteBtn'),
    ctxToggleAudioMuteLabel: document.getElementById('ctxToggleAudioMuteLabel'),
    ctxDeleteAudioBtn: document.getElementById('ctxDeleteAudioBtn'),
    ctxDeleteAudioLabel: document.getElementById('ctxDeleteAudioLabel'),

    extractAudioModal: document.getElementById('extractAudioModal'),
    closeExtractAudioBtn: document.getElementById('closeExtractAudioBtn'),
    extractAudioSummary: document.getElementById('extractAudioSummary'),
    cancelExtractAudioBtn: document.getElementById('cancelExtractAudioBtn'),
    confirmExtractAudioBtn: document.getElementById('confirmExtractAudioBtn'),

    mergeProjectModal: document.getElementById('mergeProjectModal'),
    mergeProjectModalTitle: document.getElementById('mergeProjectModalTitle'),
    closeMergeProjectModalBtn: document.getElementById('closeMergeProjectModalBtn'),
    mergeProjectSourceSummary: document.getElementById('mergeProjectSourceSummary'),
    mergeTargetList: document.getElementById('mergeTargetList'),
    cancelMergeProjectBtn: document.getElementById('cancelMergeProjectBtn'),

    changelogModal: document.getElementById('changelogModal'),
    closeChangelogModalBtn: document.getElementById('closeChangelogModalBtn'),
    changelogFooterCloseBtn: document.getElementById('changelogFooterCloseBtn'),
    changelogCurrentPill: document.getElementById('changelogCurrentPill'),
    changelogUpdateNotice: document.getElementById('changelogUpdateNotice'),
    changelogUpdateNoticeText: document.getElementById('changelogUpdateNoticeText'),
    changelogUpdateNowBtn: document.getElementById('changelogUpdateNowBtn'),
    changelogList: document.getElementById('changelogList'),

    projectSettingsModal: document.getElementById('projectSettingsModal'),
    closeProjectSettingsModalBtn: document.getElementById('closeProjectSettingsModalBtn'),
    projectSettingsFpsSelect: document.getElementById('projectSettingsFpsSelect'),
    projectSettingsEngineSelect: document.getElementById('projectSettingsEngineSelect'),
    projectSettingsRifeStatus: document.getElementById('projectSettingsRifeStatus'),
    projectSettingsRifeText: document.getElementById('projectSettingsRifeText'),
    projectSettingsConvertBox: document.getElementById('projectSettingsConvertBox'),
    projectSettingsInUseSummary: document.getElementById('projectSettingsInUseSummary'),
    convertProject48Btn: document.getElementById('convertProject48Btn'),
    projectSettingsCancelBtn: document.getElementById('projectSettingsCancelBtn'),
    projectSettingsSaveBtn: document.getElementById('projectSettingsSaveBtn'),

    toolsSetupModal: document.getElementById('toolsSetupModal'),
    closeToolsSetupBtn: document.getElementById('closeToolsSetupBtn'),
    toolsHwBadge: document.getElementById('toolsHwBadge'),
    toolsHwNote: document.getElementById('toolsHwNote'),
    toolsLocalDirLabel: document.getElementById('toolsLocalDirLabel'),
    reverifyAllToolsBtn: document.getElementById('reverifyAllToolsBtn'),
    toolsSlotsList: document.getElementById('toolsSlotsList'),
    toolsFallbackPanel: document.getElementById('toolsFallbackPanel'),
    toolsFallbackReason: document.getElementById('toolsFallbackReason'),
    toolsFallbackSlotSelect: document.getElementById('toolsFallbackSlotSelect'),
    toolsFallbackFileInput: document.getElementById('toolsFallbackFileInput'),
    toolsFallbackFileName: document.getElementById('toolsFallbackFileName'),
    toolsFallbackCmd: document.getElementById('toolsFallbackCmd'),
    copyFallbackCmdBtn: document.getElementById('copyFallbackCmdBtn'),
    reverifyFallbackBtn: document.getElementById('reverifyFallbackBtn'),
    toolsSetupDoneBtn: document.getElementById('toolsSetupDoneBtn'),

    toolsAutoScriptPanel: document.getElementById('toolsAutoScriptPanel'),
    toolsAutoScriptArchNote: document.getElementById('toolsAutoScriptArchNote'),
    toolsScriptModeSelect: document.getElementById('toolsScriptModeSelect'),
    toolsScriptChkFfmpeg: document.getElementById('toolsScriptChkFfmpeg'),
    toolsScriptChkDemucs: document.getElementById('toolsScriptChkDemucs'),
    toolsScriptChkMatchering: document.getElementById('toolsScriptChkMatchering'),
    toolsScriptChkRife: document.getElementById('toolsScriptChkRife'),
    toolsScriptChkPlugins: document.getElementById('toolsScriptChkPlugins'),
    toolsScriptChkRealesrgan: document.getElementById('toolsScriptChkRealesrgan'),
    toolsScriptChkRealcugan: document.getElementById('toolsScriptChkRealcugan'),
    toolsScriptChkWaifu2x: document.getElementById('toolsScriptChkWaifu2x'),
    toolsScriptChkMpv: document.getElementById('toolsScriptChkMpv'),
    toolsAutoScriptPre: document.getElementById('toolsAutoScriptPre'),
    copyAutoScriptBtn: document.getElementById('copyAutoScriptBtn'),
    downloadAutoScriptBtn: document.getElementById('downloadAutoScriptBtn'),
    reverifyAfterAutoScriptBtn: document.getElementById('reverifyAfterAutoScriptBtn'),

    masterAudioModal: document.getElementById('masterAudioModal'),
    closeMasterAudioModalBtn: document.getElementById('closeMasterAudioModalBtn'),
    masterCloseFooterBtn: document.getElementById('masterCloseFooterBtn'),
    masterHwBanner: document.getElementById('masterHwBanner'),
    masterSourceSelect: document.getElementById('masterSourceSelect'),
    masterDropZone: document.getElementById('masterDropZone'),
    masterFileInput: document.getElementById('masterFileInput'),
    masterDropFilename: document.getElementById('masterDropFilename'),
    masterPresetSelect: document.getElementById('masterPresetSelect'),
    masterTargetLufsRange: document.getElementById('masterTargetLufsRange'),
    masterTargetLufsVal: document.getElementById('masterTargetLufsVal'),
    masterTruePeakRange: document.getElementById('masterTruePeakRange'),
    masterTruePeakVal: document.getElementById('masterTruePeakVal'),
    masterStemsSection: document.getElementById('masterStemsSection'),
    masterUseStemsCheck: document.getElementById('masterUseStemsCheck'),
    masterStemsLockedNote: document.getElementById('masterStemsLockedNote'),
    masterOpenToolsLinkBtn: document.getElementById('masterOpenToolsLinkBtn'),
    masterStemVocalsRange: document.getElementById('masterStemVocalsRange'),
    masterStemVocalsVal: document.getElementById('masterStemVocalsVal'),
    masterStemDrumsRange: document.getElementById('masterStemDrumsRange'),
    masterStemDrumsVal: document.getElementById('masterStemDrumsVal'),
    masterStemBassRange: document.getElementById('masterStemBassRange'),
    masterStemBassVal: document.getElementById('masterStemBassVal'),
    masterStemOtherRange: document.getElementById('masterStemOtherRange'),
    masterStemOtherVal: document.getElementById('masterStemOtherVal'),
    masterMatcheringSection: document.getElementById('masterMatcheringSection'),
    masterUseMatcheringCheck: document.getElementById('masterUseMatcheringCheck'),
    masterMatcheringRefSelect: document.getElementById('masterMatcheringRefSelect'),
    masterMatcheringLockedNote: document.getElementById('masterMatcheringLockedNote'),
    masterHpHzRange: document.getElementById('masterHpHzRange'),
    masterHpHzVal: document.getElementById('masterHpHzVal'),
    masterLowMidRange: document.getElementById('masterLowMidRange'),
    masterLowMidVal: document.getElementById('masterLowMidVal'),
    masterPresenceRange: document.getElementById('masterPresenceRange'),
    masterPresenceVal: document.getElementById('masterPresenceVal'),
    masterAirRange: document.getElementById('masterAirRange'),
    masterAirVal: document.getElementById('masterAirVal'),
    masterWidthRange: document.getElementById('masterWidthRange'),
    masterWidthVal: document.getElementById('masterWidthVal'),
    masterMonoBassCheck: document.getElementById('masterMonoBassCheck'),
    masterCompThreshRange: document.getElementById('masterCompThreshRange'),
    masterCompThreshVal: document.getElementById('masterCompThreshVal'),
    masterCompRatioRange: document.getElementById('masterCompRatioRange'),
    masterCompRatioVal: document.getElementById('masterCompRatioVal'),
    masterCompAttackRange: document.getElementById('masterCompAttackRange'),
    masterCompAttackVal: document.getElementById('masterCompAttackVal'),
    masterCompReleaseRange: document.getElementById('masterCompReleaseRange'),
    masterCompReleaseVal: document.getElementById('masterCompReleaseVal'),
    masterWarmthRange: document.getElementById('masterWarmthRange'),
    masterWarmthVal: document.getElementById('masterWarmthVal'),
    masterFormatSelect: document.getElementById('masterFormatSelect'),
    runMasterBtn: document.getElementById('runMasterBtn'),
    masterProgressWrap: document.getElementById('masterProgressWrap'),
    masterProgressFill: document.getElementById('masterProgressFill'),
    masterStageText: document.getElementById('masterStageText'),
    masterWarningsList: document.getElementById('masterWarningsList'),
    masterBeforeLufs: document.getElementById('masterBeforeLufs'),
    masterBeforeTp: document.getElementById('masterBeforeTp'),
    masterBeforeLra: document.getElementById('masterBeforeLra'),
    masterAfterLufs: document.getElementById('masterAfterLufs'),
    masterAfterTp: document.getElementById('masterAfterTp'),
    masterAfterLra: document.getElementById('masterAfterLra'),
    masterWaveformCanvas: document.getElementById('masterWaveformCanvas'),
    masterPlayPauseBtn: document.getElementById('masterPlayPauseBtn'),
    masterPlayPauseIcon: document.getElementById('masterPlayPauseIcon'),
    masterTimeLabel: document.getElementById('masterTimeLabel'),
    masterAbOrigBtn: document.getElementById('masterAbOrigBtn'),
    masterAbMastBtn: document.getElementById('masterAbMastBtn'),
    masterLevelMatchCheck: document.getElementById('masterLevelMatchCheck'),
    masterDownloadBtn: document.getElementById('masterDownloadBtn'),
    masterApplySourceBtn: document.getElementById('masterApplySourceBtn'),
    masterApplyTimelineBtn: document.getElementById('masterApplyTimelineBtn'),
    masterApplyMuxBtn: document.getElementById('masterApplyMuxBtn'),
    masterMuxVideoSelect: document.getElementById('masterMuxVideoSelect'),
    masterMuxCodecSelect: document.getElementById('masterMuxCodecSelect'),
    masterMuxReencodeCheck: document.getElementById('masterMuxReencodeCheck'),
    masterMuxOptionsWrap: document.getElementById('masterMuxOptionsWrap'),
  };

  // -------------------------------------------------------------------------
  // Utilities & Formatting
  // -------------------------------------------------------------------------
  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 4200);
  }

  function gcutFetch(url, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const urlStr = String(url || '');
    const needsToken =
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ||
      urlStr === '/api/fs/browse' ||
      urlStr.startsWith('/api/fs/browse?');
    const headers = new Headers(options.headers || {});
    if (needsToken && state.csrfToken && !headers.has('X-gCut-Token')) {
      headers.set('X-gCut-Token', state.csrfToken);
    }
    return fetch(url, { ...options, headers });
  }

  async function apiJson(url, options = {}) {
    const res = await gcutFetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function framesToTimecode(totalFrames) {
    const f = Math.max(0, Math.round(totalFrames));
    const frames = f % FPS;
    const totalSecs = Math.floor(f / FPS);
    const secs = totalSecs % 60;
    const mins = Math.floor(totalSecs / 60) % 60;
    const hrs = Math.floor(totalSecs / 3600);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
  }

  function formatDurationShort(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(s / 60);
    const rem = (s % 60).toFixed(1).padStart(4, '0');
    return `${mins}:${rem}`;
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx += 1;
    }
    return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
  }

  function hasAllowedExtension(filename) {
    const lower = String(filename || '').toLowerCase();
    return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  }

  function makeClipId() {
    return `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function makeLockGroupId() {
    return `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function makeAvLockGroupId() {
    return `avgrp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function getSourceById(sourceId) {
    if (!state.project) return null;
    return (state.project.sources || []).find((s) => s.id === sourceId) || null;
  }

  const RE_SAFE_LUT_FILENAME = /^[a-zA-Z0-9][a-zA-Z0-9._() +-]{0,95}\.cube$/i;
  const CG_GROUPS_STORAGE_KEY = 'gcut_cg_groups_open';
  const CG_GROUPS_DEFAULT_OPEN = { tone: true, color: true, rgb: false, split: false, detail: false };

  function clampColorGrade(val) {
    const n = Math.round(Number(val) || 0);
    return Math.max(-100, Math.min(100, n));
  }

  function clampColorGrade0100(val, fallback = 0) {
    if (val === undefined || val === null || val === '' || typeof val === 'boolean') {
      return Math.max(0, Math.min(100, Math.round(fallback)));
    }
    const num = Number(val);
    const n = Math.round(Number.isFinite(num) ? num : fallback);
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
    if (!RE_SAFE_LUT_FILENAME.test(s)) return null;
    return s;
  }

  function formatSignedGrade(val) {
    const v = clampColorGrade(val);
    if (v === 0) return '';
    return v > 0 ? `+${v}` : String(v);
  }

  function formatSignedPercent(val) {
    const v = clampColorGrade0100(val, 0);
    if (v === 0) return '';
    return String(v);
  }

  function formatLutStrength(val) {
    return `${clampColorGrade0100(val, 100)}%`;
  }

  function formatSignedHue(val) {
    const v = clampHueGrade(val);
    if (v === 0) return '';
    return `${v > 0 ? `+${v}` : String(v)}°`;
  }

  const COLOR_GRADE_FIELDS = [
    { key: 'exposure', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'brightness', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'contrast', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'gamma', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'highlights', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'shadows', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'whites', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'blacks', group: 'tone', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'fade', group: 'tone', def: 0, clamp: (v) => clampColorGrade0100(v, 0), fmt: formatSignedPercent },
    { key: 'temperature', group: 'color', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'tint', group: 'color', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'saturation', group: 'color', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'vibrance', group: 'color', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'hue', group: 'color', def: 0, clamp: clampHueGrade, fmt: formatSignedHue },
    { key: 'red', group: 'rgb', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'green', group: 'rgb', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'blue', group: 'rgb', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitShadR', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitShadG', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitShadB', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitMidR', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitMidG', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitMidB', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitHighR', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitHighG', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'splitHighB', group: 'split', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
    { key: 'sharpen', group: 'detail', def: 0, clamp: (v) => clampColorGrade0100(v, 0), fmt: formatSignedPercent },
    { key: 'vignette', group: 'detail', def: 0, clamp: clampColorGrade, fmt: formatSignedGrade },
  ];

  const COLOR_GRADE_FIELD_MAP = new Map(COLOR_GRADE_FIELDS.map((f) => [f.key, f]));
  const COLOR_GRADE_GROUP_FIELDS = {
    tone: COLOR_GRADE_FIELDS.filter((f) => f.group === 'tone').map((f) => f.key),
    color: COLOR_GRADE_FIELDS.filter((f) => f.group === 'color').map((f) => f.key),
    rgb: COLOR_GRADE_FIELDS.filter((f) => f.group === 'rgb').map((f) => f.key),
    split: COLOR_GRADE_FIELDS.filter((f) => f.group === 'split').map((f) => f.key),
    detail: ['sharpen', 'vignette', 'lutFile', 'lutIntensity'],
  };
  const COLOR_GRADE_DEFAULTS = Object.freeze({
    exposure: 0,
    brightness: 0,
    contrast: 0,
    gamma: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    fade: 0,
    temperature: 0,
    tint: 0,
    saturation: 0,
    vibrance: 0,
    hue: 0,
    red: 0,
    green: 0,
    blue: 0,
    splitShadR: 0,
    splitShadG: 0,
    splitShadB: 0,
    splitMidR: 0,
    splitMidG: 0,
    splitMidB: 0,
    splitHighR: 0,
    splitHighG: 0,
    splitHighB: 0,
    sharpen: 0,
    vignette: 0,
    lutFile: null,
    lutIntensity: 100,
  });

  function normalizeClipColorFields(clip) {
    const c = clip && typeof clip === 'object' ? clip : {};
    const out = {};
    for (const f of COLOR_GRADE_FIELDS) {
      out[f.key] = f.clamp(c[f.key]);
    }
    out.lutFile = normalizeLutFile(c.lutFile);
    out.lutIntensity = clampColorGrade0100(c.lutIntensity, 100);
    return out;
  }

  function extractClipColorGrade(clip) {
    return normalizeClipColorFields(clip);
  }

  function applyClipColorGrade(clip, gradeObj) {
    if (!clip || !gradeObj) return;
    const norm = normalizeClipColorFields(gradeObj);
    Object.assign(clip, norm);
  }

  function isSplitZoneActive(clip, zone) {
    if (!clip) return false;
    const prefix = zone === 'mid' ? 'splitMid' : zone === 'high' ? 'splitHigh' : 'splitShad';
    return (
      clampColorGrade(clip[`${prefix}R`]) !== 0 ||
      clampColorGrade(clip[`${prefix}G`]) !== 0 ||
      clampColorGrade(clip[`${prefix}B`]) !== 0
    );
  }

  function isClipColorGroupDefault(clip, groupKey) {
    if (!clip) return true;
    const keys = COLOR_GRADE_GROUP_FIELDS[groupKey];
    if (!keys) return true;
    for (const k of keys) {
      if (k === 'lutFile') {
        if (normalizeLutFile(clip.lutFile)) return false;
      } else if (k === 'lutIntensity') {
        continue;
      } else {
        const meta = COLOR_GRADE_FIELD_MAP.get(k);
        if (meta && meta.clamp(clip[k]) !== meta.def) return false;
      }
    }
    return true;
  }

  function isClipColorDefault(clip) {
    if (!clip) return true;
    for (const f of COLOR_GRADE_FIELDS) {
      if (f.clamp(clip[f.key]) !== f.def) return false;
    }
    if (normalizeLutFile(clip.lutFile)) return false;
    return true;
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

  function getSplitZoneFieldKey(zone, channel) {
    const prefix = zone === 'mid' ? 'splitMid' : zone === 'high' ? 'splitHigh' : 'splitShad';
    return `${prefix}${String(channel || 'R').toUpperCase()}`;
  }

  function loadCgGroupsOpenState() {
    if (state.cgGroupsOpen) return state.cgGroupsOpen;
    let parsed = null;
    try {
      const raw = localStorage.getItem(CG_GROUPS_STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch {}
    state.cgGroupsOpen = {
      tone: parsed && typeof parsed.tone === 'boolean' ? parsed.tone : CG_GROUPS_DEFAULT_OPEN.tone,
      color: parsed && typeof parsed.color === 'boolean' ? parsed.color : CG_GROUPS_DEFAULT_OPEN.color,
      rgb: parsed && typeof parsed.rgb === 'boolean' ? parsed.rgb : CG_GROUPS_DEFAULT_OPEN.rgb,
      split: parsed && typeof parsed.split === 'boolean' ? parsed.split : CG_GROUPS_DEFAULT_OPEN.split,
      detail: parsed && typeof parsed.detail === 'boolean' ? parsed.detail : CG_GROUPS_DEFAULT_OPEN.detail,
    };
    return state.cgGroupsOpen;
  }

  function saveCgGroupsOpenState() {
    try {
      localStorage.setItem(CG_GROUPS_STORAGE_KEY, JSON.stringify(loadCgGroupsOpenState()));
    } catch {}
  }

  function applyCgGroupsOpenUI() {
    const openMap = loadCgGroupsOpenState();
    document.querySelectorAll('#colorGradingPanel .cg-section[data-cg-group]').forEach((sec) => {
      const gk = sec.dataset.cgGroup;
      const isOpen = Boolean(openMap[gk]);
      sec.classList.toggle('open', isOpen);
      const hdr = sec.querySelector('.cg-section-header');
      if (hdr) hdr.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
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
          delete track1[k].lockGroupId;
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

  function sanitizeAvLockGroups(project = state.project) {
    if (!project || !project.tracks || typeof project.tracks !== 'object') return;
    const t0 = project.tracks.track0;
    if (Array.isArray(t0)) {
      for (const c of t0) {
        if (c && typeof c === 'object' && 'avLockGroupId' in c) {
          delete c.avLockGroupId;
        }
      }
    }

    const byGroup = new Map();
    const t1 = project.tracks.track1;
    if (Array.isArray(t1)) {
      for (const clip of t1) {
        if (!clip || typeof clip !== 'object') continue;
        const rawGid = typeof clip.avLockGroupId === 'string' ? clip.avLockGroupId.trim() : '';
        const hasMultiVideoLock = typeof clip.lockGroupId === 'string' && clip.lockGroupId.trim();
        if (!rawGid || hasMultiVideoLock) {
          if ('avLockGroupId' in clip) delete clip.avLockGroupId;
          continue;
        }
        clip.avLockGroupId = rawGid;
        if (!byGroup.has(rawGid)) byGroup.set(rawGid, { videos: [], audios: [] });
        byGroup.get(rawGid).videos.push(clip);
      }
    }

    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      const list = project.tracks[tk];
      if (!Array.isArray(list)) continue;
      for (const clip of list) {
        if (!clip || typeof clip !== 'object') continue;
        const rawGid = typeof clip.avLockGroupId === 'string' ? clip.avLockGroupId.trim() : '';
        if (!rawGid) {
          if ('avLockGroupId' in clip) delete clip.avLockGroupId;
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

  function sanitizeAudioLockGroups(project = state.project) {
    if (!project || !project.tracks || typeof project.tracks !== 'object') return;
    const t0 = project.tracks.track0;
    if (Array.isArray(t0)) {
      for (const c of t0) {
        if (c && typeof c === 'object' && 'lockGroupId' in c) {
          delete c.lockGroupId;
        }
      }
    }

    const byGroup = new Map();
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      const list = project.tracks[tk];
      if (!Array.isArray(list)) continue;
      for (const clip of list) {
        if (!clip || typeof clip !== 'object') continue;
        const rawGid = typeof clip.lockGroupId === 'string' ? clip.lockGroupId.trim() : '';
        if (!rawGid) {
          if ('lockGroupId' in clip) delete clip.lockGroupId;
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
      // Locked audio groups always consolidate onto the topmost involved manual audio lane (A1 > A2 > A3)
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
        if (!Array.isArray(project.tracks[targetTrackKey])) {
          project.tracks[targetTrackKey] = [];
        }
        for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
          if (tk === targetTrackKey || !Array.isArray(project.tracks[tk])) continue;
          project.tracks[tk] = project.tracks[tk].filter((c) => !moveSet.has(c));
        }
        const targetSet = new Set(project.tracks[targetTrackKey]);
        for (const entry of entries) {
          if (entry.trackKey !== targetTrackKey && !targetSet.has(entry.clip)) {
            project.tracks[targetTrackKey].push(entry.clip);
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
        if (!Array.isArray(project.tracks[tk])) continue;
        project.tracks[tk].sort(
          (a, b) =>
            (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
            String(a.id || '').localeCompare(String(b.id || ''))
        );
      }
    }
  }

  function normalizeProjectModel(project) {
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
          const rawFe = typeof c?.forced48Engine === 'string' ? c.forced48Engine.trim().toLowerCase() : '';
          if (rawFe === 'rife' || rawFe === 'ffmpeg' || rawFe === 'keep24') next.forced48Engine = rawFe;
          else delete next.forced48Engine;
          return next;
        })
      : [];
    sanitizeTrack1LockGroups(project.tracks.track1);

    const normalizeClipBeatFields = (clip) => {
      if (!clip || typeof clip !== 'object') return;
      const cleanMode = clip.beatMode === 'beats1' || clip.beatMode === 'beats2' ? clip.beatMode : null;
      const rawTimes = cleanMode && Array.isArray(clip.beatTimesSec) ? clip.beatTimesSec : null;
      const cleanTimes = [];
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
          normalizeClipBeatFields(next);
          return next;
        })
      : [];
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      project.tracks[tk] = Array.isArray(project.tracks[tk])
        ? project.tracks[tk].map((c) => {
            if (!c || typeof c !== 'object') return c;
            const next = { ...c };
            const gid = typeof c.lockGroupId === 'string' ? c.lockGroupId.trim() : '';
            if (gid) next.lockGroupId = gid;
            else delete next.lockGroupId;
            const avGid = typeof c.avLockGroupId === 'string' ? c.avLockGroupId.trim() : '';
            if (avGid) next.avLockGroupId = avGid;
            else delete next.avLockGroupId;
            normalizeClipBeatFields(next);
            return next;
          })
        : [];
    }
    sanitizeAvLockGroups(project);
    sanitizeAudioLockGroups(project);
    const rawMuted = project.trackMuted && typeof project.trackMuted === 'object' ? project.trackMuted : {};
    project.trackMuted = {
      track0: Boolean(rawMuted.track0),
      track2: Boolean(rawMuted.track2),
      track3: Boolean(rawMuted.track3),
      track4: Boolean(rawMuted.track4),
    };
    const rawMerged = project.mergedInto && typeof project.mergedInto === 'object' ? project.mergedInto : null;
    project.mergedInto =
      rawMerged && typeof rawMerged.projectId === 'string' && rawMerged.projectId.trim()
        ? {
            projectId: rawMerged.projectId.trim(),
            projectName: String(rawMerged.projectName || 'Untitled Project').trim() || 'Untitled Project',
            mergedAt: String(rawMerged.mergedAt || ''),
          }
        : null;
    project.isMergeTarget = project.mergedInto ? false : Boolean(project.isMergeTarget);
    project.targetFps = Math.round(Number(project.targetFps)) === 48 ? 48 : 24;
    project.interpolationEngine = String(project.interpolationEngine || '').trim().toLowerCase() === 'rife' ? 'rife' : 'ffmpeg';
    const t1ListNorm = Array.isArray(project.tracks?.track1) ? project.tracks.track1 : [];
    const firstT1Id = t1ListNorm.length > 0 && t1ListNorm[0]?.id ? t1ListNorm[0].id : null;
    const lastT1Id = t1ListNorm.length > 0 && t1ListNorm[t1ListNorm.length - 1]?.id ? t1ListNorm[t1ListNorm.length - 1].id : null;
    project.transitions = Array.isArray(project.transitions)
      ? project.transitions
          .filter((t) => {
            if (!t || typeof t.fromClipId !== 'string' || typeof t.toClipId !== 'string') return false;
            if (t.fromClipId === TIMELINE_START_ID) {
              return isFadeTransition(t.type) && Boolean(firstT1Id) && t.toClipId === firstT1Id;
            }
            if (t.toClipId === TIMELINE_END_ID) {
              return isFadeTransition(t.type) && Boolean(lastT1Id) && t.fromClipId === lastT1Id;
            }
            return ALLOWED_TRACK_TRANSITIONS.includes(t.type);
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
              const out = {
                fromClipId: t.fromClipId,
                toClipId: t.toClipId,
                type: 'ai_morph',
                rampFrames: Math.max(2, Math.min(24, rf > 0 ? rf : 8)),
              };
              return copyAiMorphMetaFields(t, out);
            }
            return {
              fromClipId: t.fromClipId,
              toClipId: t.toClipId,
              type: t.type,
              rampFrames: t.type === 'transform' ? 1 : Math.max(1, Math.round(Number(t.rampFrames) || 1)),
            };
          })
      : [];
    project.filters = normalizeVideoFilters(project.filters);
    const tr = typeof window !== 'undefined' && window.gCutTextRenderer ? window.gCutTextRenderer : null;
    project.texts = Array.isArray(project.texts)
      ? project.texts.map((tc) => (tr ? tr.normalizeTextClip(tc) : tc)).filter(Boolean)
      : [];
    return project;
  }

  function makeFilterId() {
    return `flt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function clampFilterOpacity(val) {
    if (val === undefined || val === null || val === '' || typeof val === 'boolean') return 100;
    const n = Number(val);
    if (!Number.isFinite(n)) return 100;
    return Math.max(0, Math.min(100, Math.round(n / 5) * 5));
  }

  function normalizeVideoFilters(rawFilters) {
    if (!Array.isArray(rawFilters)) return [];
    const seenIds = new Set();
    const out = [];
    for (const item of rawFilters) {
      if (!item || typeof item !== 'object') continue;
      const type = String(item.type || '').trim();
      if (!ALLOWED_VIDEO_FILTERS.includes(type)) continue;
      const startFrame = Math.max(0, Math.round(Number(item.startFrame) || 0));
      const durationFrames = Math.max(
        1,
        Math.round(Number(item.durationFrames) || DEFAULT_FILTER_DURATION_FRAMES)
      );
      let fid = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : makeFilterId();
      while (seenIds.has(fid)) fid = makeFilterId();
      seenIds.add(fid);
      out.push({ id: fid, type, startFrame, durationFrames, opacity: clampFilterOpacity(item.opacity) });
    }
    out.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames || a.id.localeCompare(b.id));
    return out;
  }

  function getClipDurationFrames(clip, trackKey) {
    const span = Math.max(1, (clip.outFrame || 0) - (clip.inFrame || 0));
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    if (trackKey === 'track1' || Math.abs(speed - 1) > 1e-4) {
      return Math.max(1, Math.floor(span / speed));
    }
    return span;
  }

  function getMinTransitionRampFrames(type) {
    if (isOverlapTransition(type) || type === 'fast_forward' || type === 'fast_backward' || type === 'ai_morph') return 2;
    return 1;
  }

  function getTransitionNetDelta(transOrType, rampFrames = 1) {
    if (!transOrType) return 0;
    const type = typeof transOrType === 'object' ? transOrType.type : transOrType;
    const minR = getMinTransitionRampFrames(type);
    const r = Math.max(
      minR,
      Math.round(Number(typeof transOrType === 'object' ? transOrType.rampFrames : rampFrames) || minR)
    );
    if (type === 'transform') return -1;
    if (isFadeTransition(type)) return 1;
    if (isOverlapTransition(type)) return -r;
    if (type === 'fast_forward') return -6 * r;
    if (type === 'fast_backward') return r;
    if (type === 'ai_morph') return r;
    return 0;
  }

  function getTransitionFootprintFrames(t, side = 'both') {
    if (!t) return 0;
    if (t.type === 'transform') return 1;
    if (t.type === 'ai_morph') return 0;
    const minR = getMinTransitionRampFrames(t.type);
    const r = Math.max(minR, Math.round(Number(t.rampFrames) || minR));
    if (isFadeTransition(t.type) || isOverlapTransition(t.type)) return r;
    if (t.type === 'fast_forward') return 4 * r;
    if (t.type === 'fast_backward') return side === 'left' ? 0 : 4 * r;
    return 0;
  }

  function getAdjacentTransition(fromClipId, toClipId) {
    if (!state.project || !fromClipId || !toClipId) return null;
    return (
      (state.project.transitions || []).find(
        (t) => t.fromClipId === fromClipId && t.toClipId === toClipId
      ) || null
    );
  }

  function isEdgeTransition(t) {
    return Boolean(t && (t.fromClipId === TIMELINE_START_ID || t.toClipId === TIMELINE_END_ID));
  }

  function getTimelineStartFade(clipId) {
    if (!state.project || !clipId) return null;
    return (
      (state.project.transitions || []).find(
        (t) => t.fromClipId === TIMELINE_START_ID && t.toClipId === clipId && isFadeTransition(t.type)
      ) || null
    );
  }

  function getTimelineEndFade(clipId) {
    if (!state.project || !clipId) return null;
    return (
      (state.project.transitions || []).find(
        (t) => t.toClipId === TIMELINE_END_ID && t.fromClipId === clipId && isFadeTransition(t.type)
      ) || null
    );
  }

  function getMaxEdgeFadeFrames(clip, edge) {
    if (!clip || !state.project) return 0;
    const t1 = state.project.tracks?.track1 || [];
    const dur = getClipDurationFrames(clip, 'track1');
    if (dur < 2) return 0;
    const idx = t1.findIndex((c) => c.id === clip.id);
    if (t1.length === 1) {
      const other = edge === 'start' ? getTimelineEndFade(clip.id) : getTimelineStartFade(clip.id);
      if (other) {
        const otherR = Math.max(1, Math.round(Number(other.rampFrames) || 1));
        return Math.max(0, dur - 1 - otherR);
      }
      return Math.max(1, dur - 1);
    }
    if (edge === 'start') {
      const rightTrans = idx >= 0 && idx < t1.length - 1 ? getAdjacentTransition(clip.id, t1[idx + 1].id) : null;
      const rightFp = getTransitionFootprintFrames(rightTrans, 'right');
      return Math.max(0, dur - 1 - rightFp);
    }
    const leftTrans = idx > 0 ? getAdjacentTransition(t1[idx - 1].id, clip.id) : null;
    const leftFp = getTransitionFootprintFrames(leftTrans, 'left');
    return Math.max(0, dur - 1 - leftFp);
  }

  function getMinRequiredFramesForTransitions(leftTrans, rightTrans) {
    const leftFrames = getTransitionFootprintFrames(leftTrans, 'left');
    const isRightFb = Boolean(rightTrans && rightTrans.type === 'fast_backward');
    const rightFrames = getTransitionFootprintFrames(rightTrans, 'right');
    let minTypeFrames = 1;
    if (
      (leftTrans && isFadeTransition(leftTrans.type) && !isEdgeTransition(leftTrans)) ||
      (rightTrans && isFadeTransition(rightTrans.type) && !isEdgeTransition(rightTrans))
    ) {
      minTypeFrames = 7;
    } else if (
      (leftTrans && isFadeTransition(leftTrans.type) && isEdgeTransition(leftTrans)) ||
      (rightTrans && isFadeTransition(rightTrans.type) && isEdgeTransition(rightTrans))
    ) {
      minTypeFrames = 2;
    } else if (
      (leftTrans && leftTrans.type === 'fast_forward') ||
      (rightTrans && rightTrans.type === 'fast_forward')
    ) {
      minTypeFrames = 9;
    } else if (isRightFb) {
      minTypeFrames = 8;
    } else if (
      (leftTrans && isOverlapTransition(leftTrans.type)) ||
      (rightTrans && isOverlapTransition(rightTrans.type))
    ) {
      minTypeFrames = 4;
    } else if (
      (leftTrans && leftTrans.type === 'transform') ||
      (rightTrans && rightTrans.type === 'transform')
    ) {
      minTypeFrames = 3;
    }
    const rightNonFbFrames = isRightFb ? 0 : rightFrames;
    const rightFbMinFrames = isRightFb ? rightFrames : 0;
    return Math.max(minTypeFrames, leftFrames + rightNonFbFrames + 1, rightFbMinFrames);
  }

  function getClipTransitionInfo(clipId) {
    const t1 = state.project?.tracks?.track1 || [];
    const idx = t1.findIndex((c) => c.id === clipId);
    const leftTransition =
      idx > 0
        ? getAdjacentTransition(t1[idx - 1].id, clipId)
        : idx === 0
          ? getTimelineStartFade(clipId)
          : null;
    const rightTransition =
      idx >= 0 && idx < t1.length - 1
        ? getAdjacentTransition(clipId, t1[idx + 1].id)
        : idx >= 0 && idx === t1.length - 1
          ? getTimelineEndFade(clipId)
          : null;
    const leftTransitionFrames = getTransitionFootprintFrames(leftTransition, 'left');
    const rightTransitionFrames = getTransitionFootprintFrames(rightTransition, 'right');
    const minAllowedFrames = getMinRequiredFramesForTransitions(leftTransition, rightTransition);
    return {
      leftTransition,
      rightTransition,
      leftTransitionFrames,
      rightTransitionFrames,
      minAllowedFrames,
    };
  }

  function getMaxRampFrames(clipA, clipB, type = null) {
    if (!clipA || !clipB) return 0;
    const infoA = getClipTransitionInfo(clipA.id);
    const infoB = getClipTransitionInfo(clipB.id);
    const durA = getClipDurationFrames(clipA, 'track1');
    const durB = getClipDurationFrames(clipB, 'track1');
    if (type === 'transform') return durA >= 3 && durB >= 3 ? 1 : 0;
    if (type === 'ai_morph') return durA >= 1 && durB >= 1 ? 24 : 0;
    if (type === 'fast_backward') {
      return durB < 1 ? 0 : Math.min(16, Math.floor(durA / 4));
    }
    const rawAvail = Math.max(
      0,
      Math.min(durA - 1 - infoA.leftTransitionFrames, durB - 1 - infoB.rightTransitionFrames)
    );
    if (isOverlapTransition(type)) {
      return Math.min(48, rawAvail);
    }
    if (type === 'fast_forward') {
      return Math.min(12, Math.floor(rawAvail / 4));
    }
    return rawAvail;
  }

  function getDefaultTransitionRampFrames(type, maxRamp) {
    if (type === 'transform' || type === 'none') return 1;
    const minR = getMinTransitionRampFrames(type);
    let def = 4;
    if (type === 'ai_morph') def = 8;
    else if (isWhipTransition(type) || type === 'glitch') def = 8;
    else if (isZoomTransition(type)) def = 10;
    else if (isOverlapTransition(type)) def = 12;
    else if (type === 'fast_forward') def = 4;
    else if (type === 'fast_backward') def = 6;
    return Math.max(minR, Math.min(Math.max(minR, maxRamp), def));
  }

  function canUseTransitionType(type, durA, durB, maxRampForType) {
    if (type === 'none') return true;
    if (type === 'transform') return durA >= 3 && durB >= 3;
    if (type === 'ai_morph') return durA >= 1 && durB >= 1 && maxRampForType >= 2;
    if (isFadeTransition(type)) return durA >= 7 && durB >= 7 && maxRampForType >= 1;
    if (isOverlapTransition(type)) return durA >= 4 && durB >= 4 && maxRampForType >= 2;
    if (type === 'fast_forward') return durA >= 9 && durB >= 9 && maxRampForType >= 2;
    if (type === 'fast_backward') return durA >= 8 && durB >= 1 && maxRampForType >= 2;
    return false;
  }

  function getTransitionDisplayLabel(type) {
    switch (type) {
      case 'ai_morph':
        return 'AI Morph Bridge';
      case 'transform':
        return 'Transform';
      case 'dissolve':
        return 'Cross Dissolve';
      case 'fade_black':
        return 'Fade Black';
      case 'fade_white':
        return 'Fade White';
      case 'zoom_in':
        return 'Pull In';
      case 'zoom_out':
        return 'Pull Out';
      case 'whip_left':
        return 'Whip Left';
      case 'whip_right':
        return 'Whip Right';
      case 'whip_up':
        return 'Whip Up';
      case 'whip_down':
        return 'Whip Down';
      case 'glitch':
        return 'Glitch / RGB';
      case 'circle_open':
        return 'Circle Open';
      case 'circle_close':
        return 'Circle Close';
      case 'radial':
        return 'Radial';
      case 'pixelize':
        return 'Pixelize';
      case 'squeeze':
        return 'Squeeze';
      case 'slide_left':
        return 'Slide Left';
      case 'slide_right':
        return 'Slide Right';
      case 'slide_up':
        return 'Slide Up';
      case 'slide_down':
        return 'Slide Down';
      case 'fast_forward':
        return 'Fast Forward';
      case 'fast_backward':
        return 'Fast Backward';
      default:
        return String(type || 'Cut').replace(/_/g, ' ');
    }
  }

  function snapshotValidJunctions() {
    if (!state.project) return [];
    const t1 = state.project.tracks?.track1 || [];
    const snaps = [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const a = t1[i];
      const b = t1[i + 1];
      const t = getAdjacentTransition(a.id, b.id);
      if (!t) continue;
      snaps.push({
        fromClipId: a.id,
        toClipId: b.id,
        type: t.type,
        rampFrames: t.rampFrames,
        delta: getTransitionNetDelta(t),
        junctionFrame: b.timelineStartFrame || 0,
      });
    }
    return snaps;
  }

  function pruneInvalidTransitionsAndRestoreAudio(beforeJunctions = [], repackOpts = undefined) {
    if (!state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    const validPairs = new Set();
    for (let i = 0; i < t1.length - 1; i += 1) {
      validPairs.add(`${t1[i].id}::${t1[i + 1].id}`);
    }
    if (t1.length >= 1) {
      validPairs.add(`${TIMELINE_START_ID}::${t1[0].id}`);
      validPairs.add(`${t1[t1.length - 1].id}::${TIMELINE_END_ID}`);
    }

    const survivingKeys = new Set();
    const candidates = (state.project.transitions || []).filter((t) => {
      const key = `${t.fromClipId}::${t.toClipId}`;
      if (!validPairs.has(key)) return false;
      if (isEdgeTransition(t)) {
        if (!isFadeTransition(t.type)) return false;
        const targetClip = t.fromClipId === TIMELINE_START_ID ? t1[0] : t1[t1.length - 1];
        if (!targetClip || getClipDurationFrames(targetClip, 'track1') < 2) return false;
        survivingKeys.add(key);
        return true;
      }
      const a = t1.find((c) => c.id === t.fromClipId);
      const b = t1.find((c) => c.id === t.toClipId);
      if (!a || !b) return false;
      const durA = getClipDurationFrames(a, 'track1');
      const durB = getClipDurationFrames(b, 'track1');
      if (!canUseTransitionType(t.type, durA, durB, 99999)) return false;
      survivingKeys.add(key);
      return true;
    });
    state.project.transitions = candidates;
    // Clamp rampFrames in sequence so adjacent transitions never exceed clip room
    state.project.transitions = candidates.filter((t) => {
      if (isEdgeTransition(t)) {
        const edge = t.fromClipId === TIMELINE_START_ID ? 'start' : 'end';
        const targetClip = edge === 'start' ? t1[0] : t1[t1.length - 1];
        const maxR = getMaxEdgeFadeFrames(targetClip, edge);
        if (maxR < 1) {
          survivingKeys.delete(`${t.fromClipId}::${t.toClipId}`);
          return false;
        }
        t.rampFrames = Math.max(1, Math.min(maxR, Math.round(Number(t.rampFrames) || 12)));
        return true;
      }
      const a = t1.find((c) => c.id === t.fromClipId);
      const b = t1.find((c) => c.id === t.toClipId);
      if (!a || !b) return false;
      const durA = getClipDurationFrames(a, 'track1');
      const durB = getClipDurationFrames(b, 'track1');
      const maxR = getMaxRampFrames(a, b, t.type);
      if (!canUseTransitionType(t.type, durA, durB, maxR)) {
        survivingKeys.delete(`${t.fromClipId}::${t.toClipId}`);
        return false;
      }
      if (t.type === 'transform') t.rampFrames = 1;
      else {
        const minR = getMinTransitionRampFrames(t.type);
        t.rampFrames = Math.max(minR, Math.min(maxR, Math.round(Number(t.rampFrames) || minR)));
      }
      return true;
    });

    // Restore downstream audio for transitions that became invalid during reorder/insert
    const removed = beforeJunctions
      .filter((s) => !survivingKeys.has(`${s.fromClipId}::${s.toClipId}`))
      .sort((x, y) => y.junctionFrame - x.junctionFrame);
    for (const s of removed) {
      const restoreShift = -s.delta;
      if (restoreShift > 0) {
        shiftAudioFromSegmentStart(s.junctionFrame, restoreShift);
      } else if (restoreShift < 0) {
        applyAudioCutRipple(s.junctionFrame + restoreShift, s.junctionFrame);
      }
    }

    repackTrack1(repackOpts);
  }

  function getTotalTrack1Frames() {
    if (!state.project) return 0;
    const t1 = state.project.tracks?.track1 || [];
    let total = 0;
    for (let i = 0; i < t1.length; i += 1) {
      total += getClipDurationFrames(t1[i], 'track1');
      if (i < t1.length - 1) {
        const t = getAdjacentTransition(t1[i].id, t1[i + 1].id);
        if (t) total += getTransitionNetDelta(t);
      }
    }
    return Math.max(0, total);
  }

  function getTotalProjectFrames() {
    if (!state.project) return 0;
    let maxF = getTotalTrack1Frames();
    for (const tk of AUDIO_TRACK_KEYS) {
      for (const c of state.project.tracks?.[tk] || []) {
        const end = (c.timelineStartFrame || 0) + getClipDurationFrames(c, tk);
        if (end > maxF) maxF = end;
      }
    }
    for (const f of state.project.filters || []) {
      const fEnd = (f.startFrame || 0) + (f.durationFrames || 0);
      if (fEnd > maxF) maxF = fEnd;
    }
    for (const tc of state.project.texts || []) {
      const tEnd = (tc.startFrame || 0) + (tc.durationFrames || 0);
      if (tEnd > maxF) maxF = tEnd;
    }
    return maxF;
  }

  function getLinkedA0Clips(videoClipId) {
    if (!state.project || !videoClipId) return [];
    const t0 = state.project.tracks?.track0 || [];
    return t0.filter((c) => c && c.linkedVideoClipId === videoClipId);
  }

  function getLinkedA0Clip(videoClipId) {
    return getLinkedA0Clips(videoClipId)[0] || null;
  }

  function hasLinkedA0Clip(videoClipId) {
    return getLinkedA0Clips(videoClipId).length > 0;
  }

  function isVideoEmbeddedAudioSuppressed(vClip) {
    if (!vClip) return false;
    return Boolean(vClip.a0Removed || hasLinkedA0Clip(vClip.id));
  }

  function markA0ClipIndependent(aClip) {
    if (!aClip || !state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    const vClip = aClip.linkedVideoClipId ? t1.find((v) => v && v.id === aClip.linkedVideoClipId) : null;
    aClip.independentEdit = true;
    aClip.linkedOffsetFrames = vClip
      ? Math.round((aClip.timelineStartFrame || 0) - (vClip.timelineStartFrame || 0))
      : 0;
  }

  function syncLinkedA0ClipsToTrack1() {
    if (!state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    const t0 = state.project.tracks?.track0 || [];
    const vMap = new Map(t1.map((v) => [v.id, v]));

    state.project.tracks.track0 = t0.filter((aClip) => {
      if (!aClip || typeof aClip.linkedVideoClipId !== 'string') return false;
      const vClip = vMap.get(aClip.linkedVideoClipId);
      if (!vClip) return false;

      if (aClip.independentEdit) {
        const offset = Number.isFinite(Number(aClip.linkedOffsetFrames)) ? Math.round(Number(aClip.linkedOffsetFrames)) : 0;
        aClip.timelineStartFrame = Math.max(0, Math.round((vClip.timelineStartFrame || 0) + offset));
        return true;
      }

      const aSrc = getSourceById(aClip.sourceId);
      const maxAFrames = Math.max(1, Number(aSrc?.totalFrames) || Number(vClip.outFrame) || 24);
      const vIn = Math.max(0, Math.min(maxAFrames - 1, Math.round(vClip.inFrame || 0)));
      const vOut = Math.max(vIn + 1, Math.min(maxAFrames, Math.round(vClip.outFrame || vIn + 1)));

      aClip.timelineStartFrame = Math.round(vClip.timelineStartFrame || 0);
      aClip.inFrame = vIn;
      aClip.outFrame = vOut;
      aClip.speed = Number(vClip.speed) > 0 ? Number(vClip.speed) : 1;
      aClip.reversed = Boolean(vClip.reversed);
      aClip.mirrored = Boolean(vClip.mirrored);
      delete aClip.linkedOffsetFrames;
      return true;
    });
  }

  function repackTrack1({ syncAvLockedAudio = true } = {}) {
    if (!state.project) return;
    const t1 = state.project.tracks.track1;
    const prevAvStarts = new Map();
    if (syncAvLockedAudio) {
      for (const c of t1) {
        if (c && typeof c.avLockGroupId === 'string' && c.avLockGroupId.trim()) {
          prevAvStarts.set(c.id, Math.round(c.timelineStartFrame || 0));
        }
      }
    }
    let cursor = 0;
    for (let i = 0; i < t1.length; i += 1) {
      t1[i].timelineStartFrame = cursor;
      cursor += getClipDurationFrames(t1[i], 'track1');
      if (i < t1.length - 1) {
        const t = getAdjacentTransition(t1[i].id, t1[i + 1].id);
        if (t) cursor += getTransitionNetDelta(t);
      }
    }
    if (syncAvLockedAudio && prevAvStarts.size > 0) {
      for (const c of t1) {
        if (!prevAvStarts.has(c.id)) continue;
        const delta = Math.round(c.timelineStartFrame || 0) - prevAvStarts.get(c.id);
        if (delta === 0) continue;
        const avGrp = getAvLockGroup(c);
        if (!avGrp) continue;
        for (const it of avGrp.audioItems) {
          it.clip.timelineStartFrame = Math.max(0, Math.round((it.clip.timelineStartFrame || 0) + delta));
        }
      }
    }
    syncLinkedA0ClipsToTrack1();
  }

  function getManualAudioUnitsForRipple() {
    if (!state.project) return [];
    const groups = new Map();
    const singles = [];
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      for (const clip of state.project.tracks[tk] || []) {
        if (!clip) continue;
        if (hasAvLockGroup(clip)) continue;
        const gid = typeof clip.lockGroupId === 'string' ? clip.lockGroupId.trim() : '';
        if (gid) {
          if (!groups.has(gid)) groups.set(gid, []);
          groups.get(gid).push(clip);
        } else {
          singles.push([clip]);
        }
      }
    }
    const units = [];
    for (const members of groups.values()) {
      if (members.length >= 2) units.push(members);
      else for (const m of members) singles.push([m]);
    }
    return units.concat(singles);
  }

  function shiftAudioFromSegmentStart(segmentStartFrame, deltaFrames) {
    if (!state.project || deltaFrames === 0) return;
    for (const members of getManualAudioUnitsForRipple()) {
      let minStart = Infinity;
      for (const c of members) {
        const s = c.timelineStartFrame || 0;
        if (s < minStart) minStart = s;
      }
      if (minStart >= segmentStartFrame) {
        const clampedGroupDelta =
          deltaFrames < 0 ? Math.max(-minStart, Math.round(deltaFrames)) : Math.round(deltaFrames);
        for (const c of members) {
          c.timelineStartFrame = Math.max(0, Math.round((c.timelineStartFrame || 0) + clampedGroupDelta));
        }
      }
    }
  }

  function applyAudioCutRipple(cutStartFrame, cutEndFrame, excludeClipIds = null) {
    if (!state.project || cutEndFrame <= cutStartFrame) return;
    const removedFrames = cutEndFrame - cutStartFrame;
    const safeSnap = Math.max(0, Math.round(cutStartFrame));
    for (const members of getManualAudioUnitsForRipple()) {
      const activeMembers = excludeClipIds
        ? members.filter((c) => !excludeClipIds.has(c.id))
        : members;
      if (activeMembers.length === 0) continue;
      let minStart = Infinity;
      for (const c of activeMembers) {
        const s = c.timelineStartFrame || 0;
        if (s < minStart) minStart = s;
      }
      if (minStart < cutStartFrame) continue;
      const shift = minStart >= cutEndFrame ? -removedFrames : safeSnap - minStart;
      for (const c of activeMembers) {
        c.timelineStartFrame = Math.max(0, Math.round((c.timelineStartFrame || 0) + shift));
      }
    }
  }

  function buildSnapExcludeSet(excludeClipIdOrSet) {
    if (!excludeClipIdOrSet) return null;
    if (excludeClipIdOrSet instanceof Set) return excludeClipIdOrSet;
    if (Array.isArray(excludeClipIdOrSet)) return new Set(excludeClipIdOrSet.filter(Boolean));
    return new Set([excludeClipIdOrSet]);
  }

  function getClipBeatTimelineFrames(clip, trackKey) {
    if (
      !clip ||
      !AUDIO_TRACK_KEYS.includes(trackKey) ||
      !Array.isArray(clip.beatTimesSec) ||
      clip.beatTimesSec.length === 0
    ) {
      return [];
    }
    const clipStart = clip.timelineStartFrame || 0;
    const clipDur = getClipDurationFrames(clip, trackKey);
    const clipEnd = clipStart + clipDur;
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const inSec = (clip.inFrame || 0) / FPS;
    const outSec = (clip.outFrame || 0) / FPS;
    const reversed = Boolean(clip.reversed);
    const epsSec = 1e-4;
    const seenFrames = new Set();
    const dots = [];
    for (const rawT of clip.beatTimesSec) {
      const tSec = Number(rawT);
      if (!Number.isFinite(tSec) || tSec < inSec - epsSec || tSec > outSec + epsSec) continue;
      const relSec = reversed ? (outSec - tSec) / speed : (tSec - inSec) / speed;
      const frame = Math.max(clipStart, Math.min(clipEnd, Math.round(clipStart + relSec * FPS)));
      if (seenFrames.has(frame)) continue;
      seenFrames.add(frame);
      dots.push({ sourceSec: tSec, frame });
    }
    dots.sort((a, b) => a.frame - b.frame);
    return dots;
  }

  function getActiveBeatSnapFrames(excludeSet = null) {
    if (!state.project) return [];
    const frames = new Set();
    for (const tk of AUDIO_TRACK_KEYS) {
      for (const c of state.project.tracks?.[tk] || []) {
        if (!c || (excludeSet && excludeSet.has(c.id))) continue;
        if (!Array.isArray(c.beatTimesSec) || c.beatTimesSec.length === 0) continue;
        for (const dot of getClipBeatTimelineFrames(c, tk)) {
          frames.add(dot.frame);
        }
      }
    }
    return Array.from(frames);
  }

  function getSnapTargets(excludeClipId = null, { includePlayhead = true } = {}) {
    if (!state.project) return [];
    const excludeSet = buildSnapExcludeSet(excludeClipId);
    const targets = new Set(includePlayhead ? [0, state.playheadFrame] : [0]);
    for (const tk of ALL_TRACK_KEYS) {
      for (const c of state.project.tracks?.[tk] || []) {
        if (excludeSet && excludeSet.has(c.id)) continue;
        const start = c.timelineStartFrame || 0;
        const end = start + getClipDurationFrames(c, tk);
        targets.add(start);
        targets.add(end);
      }
    }
    for (const f of state.project.filters || []) {
      if (excludeSet && excludeSet.has(f.id)) continue;
      const start = f.startFrame || 0;
      const end = start + Math.max(1, f.durationFrames || 1);
      targets.add(start);
      targets.add(end);
    }
    for (const beatFrame of getActiveBeatSnapFrames(excludeSet)) {
      targets.add(beatFrame);
    }
    return Array.from(targets);
  }

  function snapFrameIfEnabled(rawFrame, excludeClipId = null, opts = {}) {
    const rounded = Math.max(0, Math.round(rawFrame));
    if (!state.project?.snapEnabled) {
      return { frame: rounded, snappedTo: null };
    }
    const frameThreshold = SNAP_PX_THRESHOLD / state.pxPerFrame;
    const targets = getSnapTargets(excludeClipId, opts);
    let bestFrame = rounded;
    let bestDist = Infinity;
    let snappedTo = null;

    for (const t of targets) {
      const dist = Math.abs(t - rounded);
      if (dist <= frameThreshold && dist < bestDist) {
        bestDist = dist;
        bestFrame = t;
        snappedTo = t;
      }
    }
    return { frame: bestFrame, snappedTo };
  }

  function showSnapGuide(snappedFrame) {
    Array.from(document.querySelectorAll('.tl-beat-dot.snap-active')).forEach((dotEl) => {
      dotEl.classList.remove('snap-active');
    });
    if (snappedFrame === null || snappedFrame === undefined) {
      el.snapGuideLine.classList.add('hidden');
      return;
    }
    el.snapGuideLine.style.left = `${snappedFrame * state.pxPerFrame}px`;
    el.snapGuideLine.classList.remove('hidden');
    Array.from(document.querySelectorAll(`.tl-beat-dot[data-beat-frame="${snappedFrame}"]`)).forEach((dotEl) => {
      dotEl.classList.add('snap-active');
    });
  }

  // -------------------------------------------------------------------------
  // Theme (Day / Night Mode persisted in localStorage) & Transparent Favicon
  // -------------------------------------------------------------------------
  const faviconDataUrlCache = new Map();
  const brandLogoDataUrlCache = new Map();

  function buildCircularBrandLogoDataUrl(img) {
    const size = 256;
    const workCanvas = document.createElement('canvas');
    workCanvas.width = size;
    workCanvas.height = size;
    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
    workCtx.drawImage(img, 0, 0, size, size);

    const imgData = workCtx.getImageData(0, 0, size, size);
    const data = imgData.data;

    const bgR = data[0];
    const bgG = data[1];
    const bgB = data[2];
    const tolerance = 34;

    const visited = new Uint8Array(size * size);
    const queue = new Int32Array(size * size);
    let head = 0;
    let tail = 0;

    const enqueueIfOuterBg = (idx) => {
      if (visited[idx]) return;
      const off = idx * 4;
      const dist = Math.hypot(data[off] - bgR, data[off + 1] - bgG, data[off + 2] - bgB);
      if (dist < tolerance) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    };

    enqueueIfOuterBg(0);
    enqueueIfOuterBg(size - 1);
    enqueueIfOuterBg((size - 1) * size);
    enqueueIfOuterBg(size * size - 1);

    while (head < tail) {
      const idx = queue[head++];
      data[idx * 4 + 3] = 0;

      const x = idx % size;
      const y = (idx - x) / size;
      if (x > 0) enqueueIfOuterBg(idx - 1);
      if (x < size - 1) enqueueIfOuterBg(idx + 1);
      if (y > 0) enqueueIfOuterBg(idx - size);
      if (y < size - 1) enqueueIfOuterBg(idx + size);
    }

    // Apply circular emblem boundary mask so no square corners survive in Dark Mode
    const cx = (size - 1) / 2;
    const cy = (size - 1) / 2;
    const innerR = 121.0;
    const outerR = 124.5;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > innerR) {
          const off = (y * size + x) * 4;
          if (d >= outerR) {
            data[off + 3] = 0;
          } else {
            const factor = Math.max(0, Math.min(1, (outerR - d) / (outerR - innerR)));
            data[off + 3] = Math.round(data[off + 3] * factor);
          }
        }
      }
    }

    workCtx.putImageData(imgData, 0, 0);
    return workCanvas.toDataURL('image/png');
  }

  function updateCircularBrandLogo(resolvedTheme) {
    if (!el.brandLogoImg) return;
    const srcUrl = `${resolvedTheme === 'light' ? '/LOGO_W.png' : '/LOGO_B.png'}?v=${LOGO_ASSET_VERSION}`;
    el.brandLogoImg.src = srcUrl;
  }

  function buildTransparentFaviconDataUrl(img) {
    const size = 256;
    const workCanvas = document.createElement('canvas');
    workCanvas.width = size;
    workCanvas.height = size;
    const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
    workCtx.drawImage(img, 0, 0, size, size);

    const imgData = workCtx.getImageData(0, 0, size, size);
    const data = imgData.data;

    const bgR = data[0];
    const bgG = data[1];
    const bgB = data[2];
    const tolerance = 25;

    const visited = new Uint8Array(size * size);
    const queue = new Int32Array(size * size);
    let head = 0;
    let tail = 0;

    const enqueueIfBg = (idx) => {
      if (visited[idx]) return;
      const off = idx * 4;
      const dist = Math.hypot(data[off] - bgR, data[off + 1] - bgG, data[off + 2] - bgB);
      if (dist < tolerance) {
        visited[idx] = 1;
        queue[tail++] = idx;
      }
    };

    // Seed all 4 corners to clear connected outer background only (skip if already transparent PNG)
    const cornersAlreadyTransparent =
      data[3] < 20 &&
      data[(size - 1) * 4 + 3] < 20 &&
      data[(size - 1) * size * 4 + 3] < 20 &&
      data[(size * size - 1) * 4 + 3] < 20;
    if (!cornersAlreadyTransparent) {
      enqueueIfBg(0);
      enqueueIfBg(size - 1);
      enqueueIfBg((size - 1) * size);
      enqueueIfBg(size * size - 1);

      while (head < tail) {
        const idx = queue[head++];
        data[idx * 4 + 3] = 0;

        const x = idx % size;
        const y = (idx - x) / size;
        if (x > 0) enqueueIfBg(idx - 1);
        if (x < size - 1) enqueueIfBg(idx + 1);
        if (y > 0) enqueueIfBg(idx - size);
        if (y < size - 1) enqueueIfBg(idx + size);
      }

      workCtx.putImageData(imgData, 0, 0);
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = 64;
    outCanvas.height = 64;
    const outCtx = outCanvas.getContext('2d');
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(workCanvas, 0, 0, 64, 64);

    return outCanvas.toDataURL('image/png');
  }

  function updateTransparentFavicon(resolvedTheme) {
    if (!el.appFavicon) return;
    if (faviconDataUrlCache.has(resolvedTheme)) {
      el.appFavicon.type = 'image/png';
      el.appFavicon.href = faviconDataUrlCache.get(resolvedTheme);
      return;
    }

    const srcUrl = `${resolvedTheme === 'light' ? '/LOGO_W.png' : '/LOGO_B.png'}?v=${LOGO_ASSET_VERSION}`;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const dataUrl = buildTransparentFaviconDataUrl(img);
      faviconDataUrlCache.set(resolvedTheme, dataUrl);
      if (document.documentElement.dataset.theme === resolvedTheme && el.appFavicon) {
        el.appFavicon.type = 'image/png';
        el.appFavicon.href = dataUrl;
      }
    };
    img.src = srcUrl;
  }

  function prepareMagSnapIcon() {
    if (!el.magSnapIcon) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const imgData = ctx.getImageData(0, 0, size, size);
        const data = imgData.data;

        const cornerAlpha = data[3];
        if (cornerAlpha >= 20) {
          // Opaque background: flood-fill 4 corners to clear light background cleanly
          const cr = data[0];
          const cg = data[1];
          const cb = data[2];
          const visited = new Uint8Array(size * size);
          const queue = [0, size - 1, (size - 1) * size, size * size - 1];
          let head = 0;
          while (head < queue.length) {
            const p = queue[head++];
            if (visited[p]) continue;
            visited[p] = 1;
            const i = p * 4;
            const dist = Math.hypot(data[i] - cr, data[i + 1] - cg, data[i + 2] - cb);
            if (dist < 42) {
              data[i + 3] = 0;
              const x = p % size;
              const y = (p - x) / size;
              if (x > 0 && !visited[p - 1]) queue.push(p - 1);
              if (x + 1 < size && !visited[p + 1]) queue.push(p + 1);
              if (y > 0 && !visited[p - size]) queue.push(p - size);
              if (y + 1 < size && !visited[p + size]) queue.push(p + size);
            }
          }
        }

        // Normalize all visible foreground artwork to pure black (#000000) so invert(1) works cleanly
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] > 0) {
            data[i] = 0;
            data[i + 1] = 0;
            data[i + 2] = 0;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        el.magSnapIcon.src = canvas.toDataURL('image/png');
      } catch {
        // Keep static /magnet.png fallback on error
      }
    };
    img.src = '/magnet.png';
  }

  function syncGCropTheme(theme) {
    const gCropTheme = theme === 'light' ? 'day' : 'night';
    if (el.gCropOpenTabLink) {
      el.gCropOpenTabLink.href = `/gcrop.html?theme=${gCropTheme}`;
    }
    if (el.gCropFrame && el.gCropFrame.getAttribute('src') && el.gCropFrame.contentWindow) {
      try {
        el.gCropFrame.contentWindow.postMessage(
          { type: 'gcut-theme', theme: gCropTheme },
          window.location.origin
        );
      } catch {
        // Ignore cross-frame timing errors before iframe loads
      }
    }
  }

  function applyTheme(theme) {
    const resolved = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem('montage_theme', resolved);
    el.themeIcon.textContent = resolved === 'dark' ? 'light_mode' : 'dark_mode';
    updateCircularBrandLogo(resolved);
    updateTransparentFavicon(resolved);
    syncGCropTheme(resolved);
    drawTimelineRuler();
    renderAllTimelineClips();
  }

  // -------------------------------------------------------------------------
  // Undo / Redo & Debounced Auto-Save (2 seconds)
  // -------------------------------------------------------------------------
  function getProjectHistory() {
    if (!state.project) return { undo: [], redo: [] };
    if (!state.historyByProject.has(state.project.id)) {
      state.historyByProject.set(state.project.id, { undo: [], redo: [] });
    }
    return state.historyByProject.get(state.project.id);
  }

  function updateUndoRedoButtons() {
    const hist = getProjectHistory();
    el.undoBtn.disabled = hist.undo.length === 0;
    el.redoBtn.disabled = hist.redo.length === 0;
  }

  function captureSnapshot() {
    if (!state.project) return '';
    return JSON.stringify({
      tracks: state.project.tracks,
      transitions: state.project.transitions || [],
      filters: state.project.filters || [],
      texts: state.project.texts || [],
      trackMuted: state.project.trackMuted || { track0: false, track2: false, track3: false, track4: false },
      snapEnabled: state.project.snapEnabled,
      rippleSyncAudio: state.project.rippleSyncAudio,
    });
  }

  function pushUndoState() {
    if (!state.project) return;
    const hist = getProjectHistory();
    hist.undo.push(captureSnapshot());
    if (hist.undo.length > 80) hist.undo.shift();
    hist.redo = [];
    updateUndoRedoButtons();
  }

  function restoreSnapshot(snapJson) {
    exitSourcePreview({ restorePreview: false });
    const snap = JSON.parse(snapJson);
    state.project.tracks = snap.tracks;
    state.project.transitions = Array.isArray(snap.transitions) ? snap.transitions : [];
    state.project.filters = Array.isArray(snap.filters) ? snap.filters : [];
    state.project.texts = Array.isArray(snap.texts) ? snap.texts : [];
    state.selectedFilterId = null;
    state.selectedTextId = null;
    closeTextMenuPopover();
    closeTextClipContextMenu();
    state.project.trackMuted = snap.trackMuted || { track0: false, track2: false, track3: false, track4: false };
    state.project.snapEnabled = snap.snapEnabled;
    state.project.rippleSyncAudio = snap.rippleSyncAudio;
    normalizeProjectModel(state.project);
    if (state.selectedClip) {
      const tk = state.selectedClip.trackKey;
      const exists = (state.project.tracks?.[tk] || []).some((c) => c.id === state.selectedClip.clipId);
      if (!exists && MANUAL_AUDIO_TRACK_KEYS.includes(tk)) {
        const relocated = findManualAudioClipById(state.selectedClip.clipId);
        if (relocated) state.selectedClip = { trackKey: relocated.trackKey, clipId: relocated.clip.id };
        else state.selectedClip = null;
      } else if (!exists) {
        state.selectedClip = null;
      }
    }
    const validT1Ids = new Set((state.project.tracks?.track1 || []).map((c) => c.id));
    state.selectedTrack1ClipIds = (state.selectedTrack1ClipIds || []).filter((id) => validT1Ids.has(id));
    const validAudioIds = new Set(getAllManualAudioItems().map((it) => it.clip.id));
    state.selectedAudioClipIds = (state.selectedAudioClipIds || []).filter((id) => validAudioIds.has(id));
    if (state.selectedClip?.trackKey === 'track1') {
      const cObj = (state.project.tracks.track1 || []).find((c) => c.id === state.selectedClip.clipId);
      const avGrp = cObj ? getAvLockGroup(cObj) : null;
      const grp = cObj ? getTrack1ClipLockGroup(cObj) : [];
      if (avGrp) {
        state.selectedTrack1ClipIds = [avGrp.videoClip.id];
        state.selectedAudioClipIds = avGrp.audioItems.map((it) => it.clip.id);
      } else if (grp.length >= 2) {
        state.selectedTrack1ClipIds = grp.map((c) => c.id);
        state.selectedAudioClipIds = [];
      } else if (state.selectedTrack1ClipIds.length === 0 && cObj) {
        state.selectedTrack1ClipIds = [cObj.id];
        state.selectedAudioClipIds = [];
      }
    } else if (state.selectedClip && MANUAL_AUDIO_TRACK_KEYS.includes(state.selectedClip.trackKey)) {
      const found = findManualAudioClipById(state.selectedClip.clipId);
      const avGrp = found ? getAvLockGroup(found.clip) : null;
      const grp = found ? getAudioClipLockGroup(found.clip) : [];
      if (avGrp) {
        state.selectedTrack1ClipIds = [avGrp.videoClip.id];
        state.selectedAudioClipIds = avGrp.audioItems.map((it) => it.clip.id);
      } else if (grp.length >= 2) {
        state.selectedAudioClipIds = grp.map((it) => it.clip.id);
        state.selectedTrack1ClipIds = [];
      } else if (state.selectedAudioClipIds.length === 0 && found) {
        state.selectedAudioClipIds = [found.clip.id];
        state.selectedTrack1ClipIds = [];
      }
    } else if (state.selectedClip) {
      state.selectedTrack1ClipIds = [];
      state.selectedAudioClipIds = [];
    }
    closeTransitionPopover();
    closeFxMenuPopover();
    closeFxClipContextMenu();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    repackTrack1({ syncAvLockedAudio: false });
    syncToolbarToggles();
    syncTrackMuteUI();
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
  }

  function performUndo() {
    if (!state.project) return;
    const hist = getProjectHistory();
    if (hist.undo.length === 0) return;
    hist.redo.push(captureSnapshot());
    const prev = hist.undo.pop();
    restoreSnapshot(prev);
    updateUndoRedoButtons();
  }

  function performRedo() {
    if (!state.project) return;
    const hist = getProjectHistory();
    if (hist.redo.length === 0) return;
    hist.undo.push(captureSnapshot());
    const next = hist.redo.pop();
    restoreSnapshot(next);
    updateUndoRedoButtons();
  }

  function clearProjectHistory() {
    if (!state.project) return;
    const hist = getProjectHistory();
    hist.undo.length = 0;
    hist.redo.length = 0;
    updateUndoRedoButtons();
  }

  function setSaveBadge(status) {
    el.saveStatusBadge.classList.remove('saved', 'saving');
    if (status === 'saving') {
      const tip = 'Saving...';
      el.saveStatusBadge.classList.add('saving');
      if (el.saveStatusIcon) el.saveStatusIcon.textContent = 'cloud_upload';
      el.saveStatusBadge.setAttribute('data-tooltip', tip);
      el.saveStatusBadge.setAttribute('aria-label', tip);
      el.saveStatusBadge.removeAttribute('title');
      if (el.saveStatusText) el.saveStatusText.textContent = tip;
    } else {
      const tip = 'Saved — Auto-saves 2s after edits';
      el.saveStatusBadge.classList.add('saved');
      if (el.saveStatusIcon) el.saveStatusIcon.textContent = 'cloud_done';
      el.saveStatusBadge.setAttribute('data-tooltip', tip);
      el.saveStatusBadge.setAttribute('aria-label', tip);
      el.saveStatusBadge.removeAttribute('title');
      if (el.saveStatusText) el.saveStatusText.textContent = 'Saved';
    }
  }

  async function flushProjectSaveNow() {
    if (!state.project) return;
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    const targetProjectId = state.project.id;
    setSaveBadge('saving');
    await apiJson(`/api/projects/${targetProjectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: state.project.name,
        snapEnabled: state.project.snapEnabled,
        rippleSyncAudio: state.project.rippleSyncAudio,
        targetFps: state.project.targetFps === 48 ? 48 : 24,
        interpolationEngine: state.project.interpolationEngine === 'rife' ? 'rife' : 'ffmpeg',
        sources: state.project.sources,
        tracks: state.project.tracks,
        trackMuted: state.project.trackMuted || { track0: false, track2: false, track3: false, track4: false },
        transitions: state.project.transitions || [],
        filters: state.project.filters || [],
        texts: state.project.texts || [],
      }),
    });
    state.isDirty = false;
    setSaveBadge('saved');
  }

  function scheduleAutoSave() {
    if (!state.project) return;
    state.isDirty = true;
    setSaveBadge('saving');
    if (state.saveTimer) clearTimeout(state.saveTimer);
    const targetProjectId = state.project.id;
    state.saveTimer = setTimeout(async () => {
      if (!state.project || state.project.id !== targetProjectId) return;
      try {
        await apiJson(`/api/projects/${targetProjectId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: state.project.name,
            snapEnabled: state.project.snapEnabled,
            rippleSyncAudio: state.project.rippleSyncAudio,
            targetFps: state.project.targetFps === 48 ? 48 : 24,
            interpolationEngine: state.project.interpolationEngine === 'rife' ? 'rife' : 'ffmpeg',
            sources: state.project.sources,
            tracks: state.project.tracks,
            trackMuted: state.project.trackMuted || { track0: false, track2: false, track3: false, track4: false },
            transitions: state.project.transitions || [],
            filters: state.project.filters || [],
          }),
        });
        state.isDirty = false;
        setSaveBadge('saved');
      } catch (err) {
        showToast(`Auto-save failed: ${err.message}`, 'error');
      }
    }, 2000);
  }

  // -------------------------------------------------------------------------
  // 48 fps Video Interpolation (Project Settings, Background Jobs & Batch Convert)
  // -------------------------------------------------------------------------
  function getProjectTargetFps() {
    return state.project?.targetFps === 48 ? 48 : 24;
  }

  function getProjectInterpEngine() {
    return state.project?.interpolationEngine === 'rife' ? 'rife' : 'ffmpeg';
  }

  function isSourceNatively48(src) {
    return Boolean(src && Number(src.sourceFps) >= 47.5);
  }

  function isSourceReady48(src, engine = getProjectInterpEngine()) {
    if (!src || src.mediaType !== 'video') return false;
    if (isSourceNatively48(src)) return true;
    const eng = engine === 'rife' ? 'rife' : 'ffmpeg';
    if (src.interpolated48Engines && src.interpolated48Engines[eng]?.cacheFile) {
      return true;
    }
    return Boolean(src.interpolated48 && src.interpolated48.engine === eng && src.interpolated48.cacheFile);
  }

  function getClipForced48Engine(clip) {
    if (!clip || typeof clip.forced48Engine !== 'string') return null;
    const clean = clip.forced48Engine.trim().toLowerCase();
    return clean === 'rife' || clean === 'ffmpeg' || clean === 'keep24' ? clean : null;
  }

  function getClipEffective48Config(clip) {
    const forced = getClipForced48Engine(clip);
    if (forced === 'keep24') {
      return { enabled: true, engine: 'keep24', forced: true, keep24: true };
    }
    if (forced) {
      return { enabled: true, engine: forced, forced: true, keep24: false };
    }
    if (getProjectTargetFps() === 48) {
      return { enabled: true, engine: getProjectInterpEngine(), forced: false, keep24: false };
    }
    return { enabled: false, engine: getProjectInterpEngine(), forced: false, keep24: false };
  }

  function getInterpJobKey(sourceId, engine = 'ffmpeg') {
    const eng = engine === 'rife' ? 'rife' : 'ffmpeg';
    return `${sourceId}::${eng}`;
  }

  function getActiveInterpJob(sourceId, engine = null) {
    if (!sourceId) return null;
    if (engine === 'rife' || engine === 'ffmpeg') {
      return state.activeInterpolations.get(getInterpJobKey(sourceId, engine)) || null;
    }
    for (const j of state.activeInterpolations.values()) {
      if (j && j.sourceId === sourceId && (j.status === 'queued' || j.status === 'running')) {
        return j;
      }
    }
    return null;
  }

  function getVideoContextTargetClips(clip) {
    if (!clip) return [];
    const groupClips = getTrack1ClipLockGroup(clip);
    if (groupClips.length >= 2) return groupClips;
    const selInfo = getContiguousSelectionInfo(getSelectedTrack1ClipIds());
    if (selInfo.clips.length >= 2 && selInfo.clips.some((c) => c.id === clip.id)) {
      return selInfo.clips;
    }
    return [clip];
  }

  async function forceConvertTrack1ClipsTo48(targetClips, engine) {
    if (!state.project || !Array.isArray(targetClips) || targetClips.length === 0) return false;
    const eng = engine === 'rife' ? 'rife' : 'ffmpeg';
    const validTargets = targetClips.filter((c) => {
      if (!c) return false;
      const src = getSourceById(c.sourceId);
      return Boolean(src && !src.missing && src.mediaType === 'video');
    });
    if (validTargets.length === 0) {
      showToast('No valid video source available to convert.', 'warn');
      return false;
    }
    if (eng === 'rife' && !state.systemStatus.rifeFound) {
      const needsRife = validTargets.some((c) => {
        const src = getSourceById(c.sourceId);
        return src && !isSourceNatively48(src) && !isSourceReady48(src, 'rife');
      });
      if (needsRife) {
        showToast('RIFE AI engine selected, but rife-ncnn-vulkan is not installed on this Mac.', 'warn');
        return false;
      }
    }

    pushUndoState();
    for (const c of validTargets) {
      c.forced48Engine = eng;
    }
    renderTimelineAndInspector();
    scheduleAutoSave();

    const uniqueSourceIds = Array.from(new Set(validTargets.map((c) => c.sourceId)));
    const allAlreadyReady = uniqueSourceIds.every((sid) => {
      const src = getSourceById(sid);
      return Boolean(src && isSourceReady48(src, eng));
    });
    if (allAlreadyReady) {
      syncPreviewAtCurrentFrame();
      showToast(
        `Locked ${validTargets.length} clip(s) to 48 fps (${eng === 'rife' ? 'RIFE AI' : 'FFmpeg'}).`,
        'success'
      );
      return true;
    }

    for (const sid of uniqueSourceIds) {
      const src = getSourceById(sid);
      if (src && !isSourceReady48(src, eng)) {
        await ensureSourceInterpolated48(sid, eng, { quiet: false });
      }
    }
    return true;
  }

  function forceKeep24Track1Clips(targetClips) {
    if (!state.project || !Array.isArray(targetClips) || targetClips.length === 0) return false;
    const validTargets = targetClips.filter((c) => {
      if (!c) return false;
      const src = getSourceById(c.sourceId);
      return Boolean(src && !src.missing && src.mediaType === 'video');
    });
    if (validTargets.length === 0) {
      showToast('No valid video source available to lock at 24 fps.', 'warn');
      return false;
    }

    pushUndoState();
    for (const c of validTargets) {
      c.forced48Engine = 'keep24';
    }
    renderTimelineAndInspector();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    if (el.exportModal && !el.exportModal.classList.contains('hidden') && !state.activeExportJob) {
      syncCustomExportModalHints(false);
    }
    showToast(
      `Kept ${validTargets.length} clip(s) at 24 fps (frames duplicated 1 1 2 2… on 48 fps export).`,
      'info'
    );
    return true;
  }

  function resetTrack1Clips48Override(targetClips) {
    if (!state.project || !Array.isArray(targetClips) || targetClips.length === 0) return false;
    const changed = targetClips.filter((c) => c && getClipForced48Engine(c));
    if (changed.length === 0) return false;

    pushUndoState();
    for (const c of changed) {
      delete c.forced48Engine;
    }
    renderTimelineAndInspector();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (getProjectTargetFps() === 48) {
      const projEng = getProjectInterpEngine();
      const uniqueIds = Array.from(new Set(changed.map((c) => c.sourceId)));
      for (const sid of uniqueIds) {
        ensureSourceInterpolated48(sid, projEng, { quiet: true });
      }
    }
    if (el.exportModal && !el.exportModal.classList.contains('hidden') && !state.activeExportJob) {
      syncCustomExportModalHints(false);
    }
    showToast(`Reset ${changed.length} clip(s) to follow project FPS settings.`, 'info');
    return true;
  }

  function getProject48ExportReadiness() {
    const is48Project = getProjectTargetFps() === 48;
    const projectEngine = getProjectInterpEngine();
    const t1Clips = state.project?.tracks?.track1 || [];
    let forcedRifeCount = 0;
    let forcedFfmpegCount = 0;
    let keep24Count = 0;
    let totalVideoClips = 0;
    let missingRife = false;
    let convertingPercent = 0;
    const convertingPairs = new Set();
    const unconvertedPairs = new Set();

    for (const clip of t1Clips) {
      if (!clip || !clip.sourceId) continue;
      const src = getSourceById(clip.sourceId);
      if (!src || src.missing || src.mediaType !== 'video') continue;
      totalVideoClips += 1;
      const forced = getClipForced48Engine(clip);
      if (forced === 'keep24') {
        keep24Count += 1;
        continue;
      }
      if (forced === 'rife') forcedRifeCount += 1;
      else if (forced === 'ffmpeg') forcedFfmpegCount += 1;
      if (!is48Project || isSourceNatively48(src)) continue;
      const clipEng = forced || projectEngine;
      const pairKey = `${clip.sourceId}::${clipEng}`;
      const activeJob = getActiveInterpJob(clip.sourceId, clipEng);
      if (activeJob && (activeJob.status === 'queued' || activeJob.status === 'running')) {
        convertingPairs.add(pairKey);
        const pct = Math.max(0, Math.min(99, Math.round(Number(activeJob.percent) || 0)));
        if (pct > convertingPercent) convertingPercent = pct;
      } else if (!isSourceReady48(src, clipEng)) {
        unconvertedPairs.add(pairKey);
        if (clipEng === 'rife' && !state.systemStatus.rifeFound) {
          missingRife = true;
        }
      }
    }

    const convertingCount = convertingPairs.size;
    const unconvertedCount = unconvertedPairs.size;
    const ready = !is48Project || (convertingCount === 0 && unconvertedCount === 0);
    return {
      is48Project,
      projectEngine,
      ready,
      convertingCount,
      unconvertedCount,
      keep24Count,
      forcedRifeCount,
      forcedFfmpegCount,
      totalVideoClips,
      missingRife,
      convertingPercent,
    };
  }

  function closeInterpQueuePopover() {
    state.interpQueueOpen = false;
    if (el.interpQueuePopover) el.interpQueuePopover.classList.add('hidden');
  }

  function renderInterpQueuePopover() {
    if (!el.interpQueueList) return;
    const active = Array.from(state.activeInterpolations.values()).filter(
      (j) => j && (j.status === 'queued' || j.status === 'running')
    );
    active.sort((a, b) => (a.status === 'running' ? 0 : 1) - (b.status === 'running' ? 0 : 1));
    const recent = Array.from(state.recentInterpHistory.values()).slice(-6).reverse();
    const rows = active.concat(recent);
    if (rows.length === 0) {
      el.interpQueueList.innerHTML = '<div class="interp-queue-empty">No 48 fps conversions active.</div>';
      return;
    }
    el.interpQueueList.innerHTML = rows
      .map((j) => {
        const src = getSourceById(j.sourceId);
        const name = escapeHtml(src?.name || j.sourceName || j.sourceId || 'Clip');
        const isRife = j.engine === 'rife';
        const engText = isRife ? 'RIFE' : 'FFmpeg';
        const pct = j.status === 'completed' ? 100 : Math.max(0, Math.min(99, Math.round(Number(j.percent) || 0)));
        const isRunning = j.status === 'running';
        const statusText =
          j.status === 'completed' ? 'Done' : j.status === 'failed' ? 'Failed' : isRunning ? `${pct}%` : 'Queued';
        const miniLoaderHtml = isRunning
          ? '<picture class="gcut-loader gcut-loader-xs" aria-hidden="true"><source media="(prefers-reduced-motion: reduce)" srcset="/gcut_loader_still.png?v=20261225a" /><img src="/gcut_loader.webp?v=20261225a" alt="" class="gcut-loader-img" /></picture>'
          : '';
        return `<div class="interp-queue-item">
          <div class="interp-queue-row">
            <span class="interp-queue-name-wrap">
              ${miniLoaderHtml}
              <span class="interp-queue-name" title="${name}">${name}</span>
            </span>
            <span class="interp-queue-meta">
              <span class="interp-queue-eng${isRife ? ' is-rife' : ''}">${engText}</span>
              <span>${statusText}</span>
            </span>
          </div>
          <div class="interp-queue-bar">
            <div class="interp-queue-bar-fill${isRife ? ' is-rife' : ''}" style="width:${pct}%"></div>
          </div>
        </div>`;
      })
      .join('');
  }

  function toggleInterpQueuePopover() {
    if (!el.interpQueuePopover || !el.interpStatusBadge) return;
    if (state.interpQueueOpen) {
      closeInterpQueuePopover();
      return;
    }
    closeTransitionPopover();
    closeFxMenuPopover();
    closeTextMenuPopover();
    state.interpQueueOpen = true;
    renderInterpQueuePopover();
    el.interpQueuePopover.classList.remove('hidden');
    const r = el.interpStatusBadge.getBoundingClientRect();
    const popW = el.interpQueuePopover.offsetWidth || 310;
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.left));
    el.interpQueuePopover.style.left = `${left}px`;
    el.interpQueuePopover.style.top = `${Math.round(r.bottom + 6)}px`;
  }

  function syncProjectFpsUI() {
    const fps = getProjectTargetFps();
    const eng = getProjectInterpEngine();
    const engLabel = eng === 'rife' ? 'RIFE AI' : 'FFmpeg';
    if (el.projectFpsBtn && el.projectFpsBadgeText) {
      el.projectFpsBadgeText.textContent = fps === 48 ? (eng === 'rife' ? 'RIFE' : 'FFmpeg') : '24 fps';
      el.projectFpsBtn.classList.toggle('is-48fps', fps === 48);
      el.projectFpsBtn.classList.toggle('is-rife', fps === 48 && eng === 'rife');
      el.projectFpsBtn.title = fps === 48
        ? `Project set to 48 fps (${engLabel}) — Click to configure or batch-convert clips`
        : 'Project set to 24 fps (Standard) — Click to configure 48 fps interpolation';
    }
    if (el.exportModalBtn) {
      el.exportModalBtn.title = fps === 48
        ? `One-click Export (1080p • 48 fps ${engLabel} • H.264 • 192k AAC)`
        : 'One-click Export (1080p • 24 fps • H.264 • High Quality • 192k AAC)';
    }
    if (el.interpStatusBadge && el.interpStatusText) {
      const jobs = Array.from(state.activeInterpolations.values()).filter(
        (j) => j && (j.status === 'queued' || j.status === 'running')
      );
      if (jobs.length === 0) {
        el.interpStatusBadge.classList.add('hidden');
        el.interpStatusBadge.classList.remove('is-rife');
        if (state.interpQueueOpen) closeInterpQueuePopover();
        state.recentInterpHistory.clear();
      } else {
        const running = jobs.find((j) => j.status === 'running') || jobs[0];
        const pct = Math.max(0, Math.min(99, Math.round(Number(running.percent) || 0)));
        el.interpStatusText.textContent = `48 fp ${pct}%`;
        el.interpStatusBadge.classList.toggle('is-rife', running.engine === 'rife');
        el.interpStatusBadge.classList.remove('hidden');
        el.interpStatusBadge.title =
          jobs.length > 1
            ? `${jobs.length} clips in 48 fps queue — click to view progress`
            : 'Click to view 48 fps conversion queue';
        if (state.interpQueueOpen) renderInterpQueuePopover();
      }
    }
    if (el.exportModal && !el.exportModal.classList.contains('hidden') && !state.activeExportJob) {
      syncCustomExportModalHints(false);
    }
  }

  function syncCreateProjectOptionsUI() {
    if (!el.newProjectFpsSelect || !el.newProjectInterpEngineSelect) return;
    const is48 = el.newProjectFpsSelect.value === '48';
    el.newProjectInterpEngineSelect.disabled = !is48;
    if (el.newProjectRifeHint) {
      if (!is48) {
        el.newProjectRifeHint.textContent = '';
        el.newProjectRifeHint.classList.remove('warn');
      } else if (el.newProjectInterpEngineSelect.value === 'rife' && !state.systemStatus.rifeFound) {
        el.newProjectRifeHint.textContent = 'RIFE AI not found on this Mac — see USER_MANUAL.md to install or choose FFmpeg Native.';
        el.newProjectRifeHint.classList.add('warn');
      } else if (state.systemStatus.rifeFound) {
        el.newProjectRifeHint.textContent = `RIFE ready (${state.systemStatus.rifeModelName || 'rife-ncnn-vulkan'})`;
        el.newProjectRifeHint.classList.remove('warn');
      } else {
        el.newProjectRifeHint.textContent = 'Clips added to timeline auto-interpolate to 48 fps in background.';
        el.newProjectRifeHint.classList.remove('warn');
      }
    }
  }

  const activeInterpPollers = new Map();
  const activeReversePollers = new Map();

  function getClipReverseTargetSpec(clip) {
    if (!clip || !state.project) return { variant: 'orig', engine: '', cacheKey: 'orig' };
    const src = getSourceById(clip.sourceId);
    if (!src || src.missing) return { variant: 'orig', engine: '', cacheKey: 'orig' };
    const cfg = getClipEffective48Config(clip);
    const use48 = cfg.enabled && !cfg.keep24 && !isSourceNatively48(src) && isSourceReady48(src, cfg.engine);
    if (use48 && cfg.engine) {
      return { variant: '48', engine: cfg.engine, cacheKey: `48_${cfg.engine}` };
    }
    return { variant: 'orig', engine: '', cacheKey: 'orig' };
  }

  function getReadyReversedCacheEntry(clip) {
    if (!clip || !clip.reversed || !state.project) return null;
    const src = getSourceById(clip.sourceId);
    if (!src || src.missing || !src.reversedCache || typeof src.reversedCache !== 'object') return null;
    const spec = getClipReverseTargetSpec(clip);
    if (src.reversedCache[spec.cacheKey] && src.reversedCache[spec.cacheKey].cacheFile) {
      return src.reversedCache[spec.cacheKey];
    }
    if (spec.cacheKey !== 'orig' && src.reversedCache.orig && src.reversedCache.orig.cacheFile) {
      return src.reversedCache.orig;
    }
    return null;
  }

  function isClipUsingReversedStream(clip) {
    return Boolean(clip && clip.reversed && getReadyReversedCacheEntry(clip));
  }

  function getReversedStreamDurationSec(clip, revEntry) {
    const d = Number(revEntry?.durationSec);
    if (Number.isFinite(d) && d > 0) return d;
    const src = getSourceById(clip?.sourceId);
    const totalF = Number(src?.totalFrames) || Number(clip?.outFrame) || 1;
    return Math.max(1 / FPS, totalF / FPS);
  }

  function mapOrigSecToStreamSec(clip, origSec) {
    const revEntry = getReadyReversedCacheEntry(clip);
    if (!revEntry) return origSec;
    const revDur = getReversedStreamDurationSec(clip, revEntry);
    return Math.max(0, Math.min(revDur, revDur - origSec));
  }

  function getClipEntrySrcSec(clip) {
    if (!clip) return 0;
    if (clip.reversed) {
      const origSec = (Number(clip.outFrame) || 0) / FPS;
      return isClipUsingReversedStream(clip) ? mapOrigSecToStreamSec(clip, origSec) : origSec;
    }
    return (Number(clip.inFrame) || 0) / FPS;
  }

  function syncReverseStatusBadgeUI() {
    if (!el.reverseStatusBadge || !el.reverseStatusText) return;
    const jobs = Array.from(state.activeReversals.values()).filter(
      (j) => j && (j.status === 'queued' || j.status === 'running')
    );
    if (jobs.length === 0) {
      el.reverseStatusBadge.classList.add('hidden');
      return;
    }
    const running = jobs.find((j) => j.status === 'running') || jobs[0];
    const pct = Math.max(0, Math.min(99, Math.round(Number(running.percent) || 0)));
    el.reverseStatusText.textContent = jobs.length > 1 ? `Reversing (${jobs.length}) ${pct}%` : `Reversing ${pct}%`;
    el.reverseStatusBadge.classList.remove('hidden');
  }

  function applyCompletedReverseEntry(projectId, sourceId, cacheKey, entry, updatedSrc = null) {
    if (!state.project || state.project.id !== projectId || !sourceId || !entry) return;
    const list = state.project.sources || [];
    const idx = list.findIndex((s) => s.id === sourceId);
    if (idx === -1) return;
    const prev = list[idx];
    const mergedRev = {
      ...(prev.reversedCache && typeof prev.reversedCache === 'object' ? prev.reversedCache : {}),
      ...(updatedSrc && updatedSrc.reversedCache && typeof updatedSrc.reversedCache === 'object' ? updatedSrc.reversedCache : {}),
      [cacheKey]: entry,
    };
    list[idx] = { ...prev, ...(updatedSrc ? { reversedCache: mergedRev } : { reversedCache: mergedRev }) };
    if (!state.isPlaying) {
      syncPreviewAtCurrentFrame();
    } else {
      // Force active video slot to hot-swap smoothly on next tick
      const t1 = state.project.tracks?.track1 || [];
      const curClip = t1.find((c) => c.id === state.slotState[state.activeVideoSlot]?.clipId);
      if (curClip && curClip.sourceId === sourceId && curClip.reversed) {
        syncPreviewAtCurrentFrame();
      }
    }
  }

  function trackAndPollReverseJob(projectId, initialJob) {
    if (!initialJob || !initialJob.id || !initialJob.sourceId) return;
    const cacheKey = initialJob.cacheKey || 'orig';
    const stateKey = `${initialJob.sourceId}::${cacheKey}`;
    const pollKey = `${projectId}::${stateKey}`;

    if (initialJob.status === 'completed') {
      state.activeReversals.delete(stateKey);
      if (initialJob.reversedCacheEntry) {
        applyCompletedReverseEntry(projectId, initialJob.sourceId, cacheKey, initialJob.reversedCacheEntry, initialJob.source);
      }
      syncReverseStatusBadgeUI();
      return;
    }

    state.activeReversals.set(stateKey, {
      jobId: initialJob.id,
      sourceId: initialJob.sourceId,
      cacheKey,
      status: initialJob.status || 'queued',
      percent: initialJob.percent || 0,
    });
    syncReverseStatusBadgeUI();
    if (activeReversePollers.has(pollKey)) return;

    const poller = (async () => {
      try {
        while (state.project && state.project.id === projectId) {
          await new Promise((r) => setTimeout(r, 450));
          const res = await apiJson(
            `/api/projects/${encodeURIComponent(projectId)}/reverse/${encodeURIComponent(initialJob.id)}`
          );
          const j = res?.job;
          if (!j) break;
          if (j.status === 'completed') {
            state.activeReversals.delete(stateKey);
            if (j.reversedCacheEntry) {
              applyCompletedReverseEntry(projectId, j.sourceId, j.cacheKey || cacheKey, j.reversedCacheEntry, j.source);
            }
            syncReverseStatusBadgeUI();
            if (!j.cached) {
              showToast('Reversed video ready — smooth playback enabled', 'success');
            }
            break;
          }
          if (j.status === 'failed') {
            state.activeReversals.delete(stateKey);
            syncReverseStatusBadgeUI();
            showToast(`Reverse video generation failed: ${j.error || 'Unknown error'}`, 'error');
            break;
          }
          state.activeReversals.set(stateKey, {
            jobId: j.id,
            sourceId: j.sourceId,
            cacheKey: j.cacheKey || cacheKey,
            status: j.status,
            percent: j.percent || 0,
          });
          syncReverseStatusBadgeUI();
        }
      } catch {
        state.activeReversals.delete(stateKey);
        syncReverseStatusBadgeUI();
      } finally {
        activeReversePollers.delete(pollKey);
      }
    })();
    activeReversePollers.set(pollKey, poller);
  }

  async function ensureReversedVideoForClips(clips) {
    if (!state.project || !Array.isArray(clips) || clips.length === 0) return;
    const projectId = state.project.id;
    const requested = new Set();
    for (const clip of clips) {
      if (!clip || !clip.reversed) continue;
      const src = getSourceById(clip.sourceId);
      if (!src || src.missing || src.mediaType !== 'video') continue;
      const spec = getClipReverseTargetSpec(clip);
      const stateKey = `${src.id}::${spec.cacheKey}`;
      if (requested.has(stateKey)) continue;
      requested.add(stateKey);
      // Reuse cached reversed file immediately — zero API call & zero regeneration
      if (src.reversedCache && src.reversedCache[spec.cacheKey] && src.reversedCache[spec.cacheKey].cacheFile) {
        continue;
      }
      if (state.activeReversals.has(stateKey)) continue;
      try {
        const res = await apiJson(
          `/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(src.id)}/reverse`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ variant: spec.variant, engine: spec.engine || undefined }),
          }
        );
        if (res?.job) trackAndPollReverseJob(projectId, res.job);
      } catch (err) {
        showToast(`Could not prepare reversed video: ${err.message}`, 'error');
      }
    }
  }

  function applyCompletedInterpSource(projectId, updatedSrc) {
    if (!state.project || state.project.id !== projectId || !updatedSrc) return;
    const list = state.project.sources || [];
    const idx = list.findIndex((s) => s.id === updatedSrc.id);
    if (idx !== -1) {
      const prev = list[idx];
      const mergedEngines = {
        ...(prev.interpolated48Engines && typeof prev.interpolated48Engines === 'object' ? prev.interpolated48Engines : {}),
        ...(updatedSrc.interpolated48Engines && typeof updatedSrc.interpolated48Engines === 'object' ? updatedSrc.interpolated48Engines : {}),
      };
      if (updatedSrc.interpolated48?.engine && updatedSrc.interpolated48?.cacheFile) {
        mergedEngines[updatedSrc.interpolated48.engine] = updatedSrc.interpolated48;
      }
      list[idx] = { ...prev, ...updatedSrc, interpolated48Engines: mergedEngines };
    }
    renderSourcesList();
    renderAllTimelineClips();
    const revClips = (state.project.tracks?.track1 || []).filter((c) => c.sourceId === updatedSrc.id && c.reversed);
    if (revClips.length > 0) ensureReversedVideoForClips(revClips);
    if (!state.isPlaying) {
      syncPreviewAtCurrentFrame();
    }
  }

  function trackAndPollInterpJob(projectId, initialJob, { quiet = false } = {}) {
    if (!initialJob || !initialJob.id || !initialJob.sourceId) return;
    const eng = initialJob.engine === 'rife' ? 'rife' : 'ffmpeg';
    const stateKey = getInterpJobKey(initialJob.sourceId, eng);
    const jobKey = `${projectId}::${initialJob.sourceId}::${eng}`;

    if (initialJob.status === 'completed') {
      state.activeInterpolations.delete(stateKey);
      if (initialJob.source) applyCompletedInterpSource(projectId, initialJob.source);
      syncProjectFpsUI();
      return;
    }

    state.activeInterpolations.set(stateKey, {
      jobId: initialJob.id,
      sourceId: initialJob.sourceId,
      status: initialJob.status || 'queued',
      percent: initialJob.percent || 0,
      engine: eng,
    });
    syncProjectFpsUI();
    renderSourcesList();
    renderAllTimelineClips();

    if (activeInterpPollers.has(jobKey)) return;
    const pollerPromise = (async () => {
      try {
        const deadline = Date.now() + 30 * 60 * 1000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 850));
          if (!state.project || state.project.id !== projectId) return;
          const res = await apiJson(`/api/projects/${projectId}/interpolate/${initialJob.id}`);
          const j = res?.job;
          if (!j) return;
          const jEng = j.engine === 'rife' ? 'rife' : 'ffmpeg';
          const jKey = getInterpJobKey(j.sourceId, jEng);

          if (j.status === 'completed') {
            state.activeInterpolations.delete(jKey);
            state.recentInterpHistory.set(jKey, {
              sourceId: j.sourceId,
              sourceName: j.source?.name || '',
              engine: jEng,
              status: 'completed',
              percent: 100,
            });
            if (j.source) applyCompletedInterpSource(projectId, j.source);
            syncProjectFpsUI();
            if (!quiet && !j.skippedNative) {
              const name = j.source?.name || 'clip';
              showToast(`48 fps ready (${jEng === 'rife' ? 'RIFE AI' : 'FFmpeg'}): "${name}"`, 'success');
            }
            return;
          }
          if (j.status === 'failed') {
            state.activeInterpolations.delete(jKey);
            state.recentInterpHistory.set(jKey, {
              sourceId: j.sourceId,
              sourceName: getSourceById(j.sourceId)?.name || '',
              engine: jEng,
              status: 'failed',
              percent: j.percent || 0,
            });
            syncProjectFpsUI();
            renderSourcesList();
            renderAllTimelineClips();
            showToast(`48 fps interpolation failed: ${j.error || 'Unknown error'}`, 'error');
            return;
          }
          state.activeInterpolations.set(jKey, {
            jobId: j.id,
            sourceId: j.sourceId,
            status: j.status,
            percent: j.percent || 0,
            engine: jEng,
          });
          syncProjectFpsUI();
          renderSourcesList();
        }
      } catch (err) {
        state.activeInterpolations.delete(stateKey);
        syncProjectFpsUI();
        renderSourcesList();
        renderAllTimelineClips();
      } finally {
        activeInterpPollers.delete(jobKey);
      }
    })();
    activeInterpPollers.set(jobKey, pollerPromise);
  }

  async function ensureSourceInterpolated48(sourceId, engineOverride = null, { quiet = false } = {}) {
    if (!state.project || !sourceId) return null;
    const projectId = state.project.id;
    const src = getSourceById(sourceId);
    if (!src || src.missing || src.mediaType !== 'video') return null;
    const eng = engineOverride === 'rife' || engineOverride === 'ffmpeg' ? engineOverride : getProjectInterpEngine();
    if (isSourceReady48(src, eng)) return null;
    if (eng === 'rife' && !state.systemStatus.rifeFound) {
      if (!quiet) {
        showToast('RIFE AI engine selected, but rife-ncnn-vulkan is not installed on this Mac.', 'warn');
      }
      return null;
    }

    const active = getActiveInterpJob(sourceId, eng);
    if (active && (active.status === 'queued' || active.status === 'running')) {
      return null;
    }

    try {
      const data = await apiJson(`/api/projects/${projectId}/sources/${sourceId}/interpolate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: eng }),
      });
      if (data?.job) {
        if (!quiet && (data.job.status === 'queued' || data.job.status === 'running')) {
          showToast(`Interpolating "${src.name}" to 48 fps (${eng === 'rife' ? 'RIFE AI' : 'FFmpeg'})...`, 'info');
        }
        trackAndPollInterpJob(projectId, data.job, { quiet });
        return data.job;
      }
    } catch (err) {
      if (!quiet) showToast(err.message, 'error');
    }
    return null;
  }

  async function resumeProjectInterpolations() {
    if (!state.project) return;
    const projectId = state.project.id;
    state.activeInterpolations.clear();
    try {
      const data = await apiJson(`/api/projects/${projectId}/interpolate`);
      for (const job of data.jobs || []) {
        if (job && (job.status === 'queued' || job.status === 'running')) {
          trackAndPollInterpJob(projectId, job, { quiet: true });
        }
      }
    } catch {
      // Non-fatal
    }
    syncProjectFpsUI();
  }

  function getUniqueInUseTrack1VideoSources() {
    if (!state.project) return [];
    const seen = new Set();
    const list = [];
    for (const clip of state.project.tracks?.track1 || []) {
      if (!clip || !clip.sourceId || seen.has(clip.sourceId)) continue;
      const src = getSourceById(clip.sourceId);
      if (src && src.mediaType === 'video') {
        seen.add(clip.sourceId);
        list.push(src);
      }
    }
    return list;
  }

  function syncProjectSettingsModalUI() {
    if (!el.projectSettingsModal || !state.project) return;
    const engine = el.projectSettingsEngineSelect?.value === 'rife' ? 'rife' : 'ffmpeg';
    const fps = el.projectSettingsFpsSelect?.value === '48' ? 48 : 24;
    if (el.projectSettingsEngineSelect) {
      el.projectSettingsEngineSelect.disabled = fps !== 48;
    }
    if (el.projectSettingsRifeStatus && el.projectSettingsRifeText) {
      el.projectSettingsRifeStatus.classList.toggle('is-rife', fps === 48 && engine === 'rife' && state.systemStatus.rifeFound);
      if (fps === 48 && engine === 'rife' && !state.systemStatus.rifeFound) {
        el.projectSettingsRifeStatus.classList.add('warn');
        el.projectSettingsRifeText.textContent =
          'rife-ncnn-vulkan or model files not found. See USER_MANUAL.md for manual installation, or choose FFmpeg Native.';
      } else if (state.systemStatus.rifeFound) {
        el.projectSettingsRifeStatus.classList.remove('warn');
        el.projectSettingsRifeText.textContent =
          fps === 48
            ? `RIFE AI available (${state.systemStatus.rifeModelName || 'rife-ncnn-vulkan'}) • Uses scdet cut protection.`
            : '24 fps Standard mode — Switch Project Target Frame Rate to 48 fps first to pick an engine or convert clips.';
      } else {
        el.projectSettingsRifeStatus.classList.remove('warn');
        el.projectSettingsRifeText.textContent =
          fps === 48
            ? 'FFmpeg Native (minterpolate AOBMC w/ scene-cut guard). Clips auto-interpolate on add.'
            : '24 fps Standard mode — Switch Project Target Frame Rate to 48 fps first to auto-interpolate and convert clips.';
      }
    }

    const pairSet = new Set();
    const pairs = [];
    let pinnedClipCount = 0;
    let keep24Count = 0;
    for (const clip of state.project.tracks?.track1 || []) {
      if (!clip || !clip.sourceId) continue;
      const src = getSourceById(clip.sourceId);
      if (!src || src.mediaType !== 'video') continue;
      const forced = getClipForced48Engine(clip);
      if (forced === 'keep24') {
        keep24Count += 1;
        continue;
      }
      if (forced) pinnedClipCount += 1;
      const clipEng = forced || engine;
      const key = `${clip.sourceId}::${clipEng}`;
      if (!pairSet.has(key)) {
        pairSet.add(key);
        pairs.push({ src, engine: clipEng });
      }
    }
    const readyCount = pairs.filter((p) => isSourceReady48(p.src, p.engine)).length;
    const needCount = Math.max(0, pairs.length - readyCount);
    const needRifeMissing =
      !state.systemStatus.rifeFound &&
      pairs.some((p) => p.engine === 'rife' && !isSourceReady48(p.src, 'rife'));
    if (el.projectSettingsInUseSummary) {
      if (fps !== 48) {
        el.projectSettingsInUseSummary.textContent =
          'Switch Project Target Frame Rate to 48 fps above first, then click "Convert In-Use Videos to 48 fps".';
      } else {
        const notes = [];
        if (pinnedClipCount > 0) notes.push(`${pinnedClipCount} clip(s) manually locked`);
        if (keep24Count > 0) notes.push(`${keep24Count} clip(s) set to Keep 24p`);
        const extraNote = notes.length > 0 ? ` (${notes.join(', ')})` : '';
        el.projectSettingsInUseSummary.textContent =
          pairs.length === 0
            ? keep24Count > 0
              ? `All ${keep24Count} in-use clip(s) are set to Keep 24p (no interpolation needed).`
              : 'No video clips currently on Video Track (VID).'
            : `${pairs.length} in-use video stream(s) • ${readyCount} already ready at 48 fps, ${needCount} need conversion${extraNote}.`;
      }
    }
    if (el.convertProject48Btn) {
      el.convertProject48Btn.classList.toggle('is-rife', engine === 'rife');
      el.convertProject48Btn.classList.toggle('is-ffmpeg', engine !== 'rife');
      el.convertProject48Btn.disabled = fps !== 48 || pairs.length === 0 || needRifeMissing;
    }
  }

  function openProjectSettingsModal() {
    if (!state.project || !el.projectSettingsModal) return;
    if (el.projectSettingsFpsSelect) {
      el.projectSettingsFpsSelect.value = String(getProjectTargetFps());
    }
    if (el.projectSettingsEngineSelect) {
      el.projectSettingsEngineSelect.value = getProjectInterpEngine();
    }
    syncProjectSettingsModalUI();
    el.projectSettingsModal.classList.remove('hidden');
  }

  function closeProjectSettingsModal() {
    el.projectSettingsModal?.classList.add('hidden');
  }

  async function saveProjectSettings() {
    if (!state.project) return;
    const nextFps = el.projectSettingsFpsSelect?.value === '48' ? 48 : 24;
    const nextEngine = el.projectSettingsEngineSelect?.value === 'rife' ? 'rife' : 'ffmpeg';
    if (el.projectSettingsSaveBtn) el.projectSettingsSaveBtn.disabled = true;
    try {
      const { project } = await apiJson(`/api/projects/${state.project.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetFps: nextFps, interpolationEngine: nextEngine }),
      });
      state.project.targetFps = project.targetFps === 48 ? 48 : 24;
      state.project.interpolationEngine = project.interpolationEngine === 'rife' ? 'rife' : 'ffmpeg';
      syncProjectFpsUI();
      renderSourcesList();
      renderAllTimelineClips();
      scheduleStaleAiMorphRegens();
      if (!state.isPlaying) syncPreviewAtCurrentFrame();
      closeProjectSettingsModal();
      showToast(
        state.project.targetFps === 48
          ? `Project set to 48 fps (${state.project.interpolationEngine === 'rife' ? 'RIFE AI' : 'FFmpeg Native'})`
          : 'Project set to 24 fps (Standard)',
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (el.projectSettingsSaveBtn) el.projectSettingsSaveBtn.disabled = false;
    }
  }

  async function convertProjectInUseTo48Fps(opts = {}) {
    if (!state.project) return;
    const fromExport = Boolean(opts && opts.fromExport);
    if (!fromExport && el.projectSettingsFpsSelect?.value !== '48') {
      showToast('Switch Project Target Frame Rate to 48 fps first.', 'warn');
      return;
    }
    if (fromExport && getProjectTargetFps() !== 48) {
      showToast('Switch project to 48 fps in Project Settings first.', 'warn');
      return;
    }
    const projectId = state.project.id;
    const engine = fromExport
      ? getProjectInterpEngine()
      : (el.projectSettingsEngineSelect?.value === 'rife' ? 'rife' : 'ffmpeg');
    if (el.convertProject48Btn) el.convertProject48Btn.disabled = true;
    if (el.exportConvert48Btn) el.exportConvert48Btn.disabled = true;
    try {
      await flushProjectSaveNow();
      const data = await apiJson(`/api/projects/${projectId}/interpolate-in-use`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine, setProjectTargetFps: !fromExport }),
      });
      if (data.project) {
        state.project.targetFps = data.project.targetFps === 48 ? 48 : 24;
        state.project.interpolationEngine = data.project.interpolationEngine === 'rife' ? 'rife' : 'ffmpeg';
        if (Array.isArray(data.project.sources)) state.project.sources = data.project.sources;
      }
      for (const job of data.jobs || []) {
        trackAndPollInterpJob(projectId, job, { quiet: false });
      }
      syncProjectFpsUI();
      renderSourcesList();
      renderAllTimelineClips();
      scheduleStaleAiMorphRegens();
      if (!state.isPlaying) syncPreviewAtCurrentFrame();
      if (!fromExport) {
        closeProjectSettingsModal();
      } else {
        syncCustomExportModalHints(false);
      }
      const msg =
        data.queuedCount > 0
          ? `Queued ${data.queuedCount} in-use video(s) for 48 fps (${engine === 'rife' ? 'RIFE AI' : 'FFmpeg'})...`
          : `All in-use videos are already ready at 48 fps!`;
      showToast(msg, data.queuedCount > 0 ? 'info' : 'success');
      if (data.errors?.length) showToast(data.errors.join(' | '), 'warn');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (fromExport) {
        syncCustomExportModalHints(false);
      } else {
        syncProjectSettingsModalUI();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Project Management & Projects Hub Modal
  // -------------------------------------------------------------------------
  async function loadProject(projectId) {
    stopPlayback();
    exitSourcePreview({ restorePreview: false });
    releaseAllMediaBuffers();

    const { project } = await apiJson(`/api/projects/${projectId}`);
    state.beatsCache.clear();
    state.detectingBeatsClipIds.clear();
    for (const timer of state.bridgeDebounceTimers.values()) clearTimeout(timer);
    state.bridgeDebounceTimers.clear();
    state.bridgePreviewCache.clear();
    state.bridgeInflight.clear();
    state.bridgeErrors.clear();
    state.lastBridgeDrawKey = null;
    state.project = normalizeProjectModel(project);
    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    state.selectedFilterId = null;
    state.selectedTextId = null;
    closeTransitionPopover();
    closeFxMenuPopover();
    closeFxClipContextMenu();
    closeTextMenuPopover();
    closeTextClipContextMenu();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeSourceDeleteConfirmPopover();
    closeAiMorphSetupModal();
    state.playheadFrame = 0;
    state.sourcesFilterText = '';
    const savedSourcesFilters = loadSavedSourcesFilters();
    state.sourcesUsageFilter = savedSourcesFilters.usage;
    state.sourcesTypeFilter = savedSourcesFilters.type;
    if (el.sourcesSearchInput) el.sourcesSearchInput.value = '';
    if (el.sourcesSearchClearBtn) el.sourcesSearchClearBtn.classList.add('hidden');
    syncSourcesFilterButtons();
    localStorage.setItem('montage_last_project', project.id);

    repackTrack1({ syncAvLockedAudio: false });
    el.activeProjectName.textContent = project.name;
    syncProjectFpsUI();
    syncToolbarToggles();
    syncTrackMuteUI();
    updateUndoRedoButtons();
    setSaveBadge('saved');

    await preloadMissingPeaks();
    renderSourcesList();
    fitTimelineToProject();
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    resumeProjectInterpolations();
    scheduleStaleAiMorphRegens();
    state.activeReversals.clear();
    syncReverseStatusBadgeUI();
    ensureReversedVideoForClips((state.project.tracks?.track1 || []).filter((c) => c && c.reversed));
  }

  function normalizeClientTag(rawTag) {
    if (typeof rawTag !== 'string') return '';
    let cleaned = rawTag.replace(/\s+/g, ' ').trim();
    if (cleaned.length > 32) cleaned = cleaned.slice(0, 32).trim();
    const low = cleaned.toLowerCase();
    if (!cleaned || low === 'all' || low === 'no tag') return '';
    return cleaned;
  }

  function getMergedAvailableTags() {
    const out = [];
    const seen = new Set();
    const add = (t) => {
      const c = normalizeClientTag(t);
      if (!c) return;
      const k = c.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      out.push(c);
    };
    for (const t of state.availableTags || []) add(t);
    for (const p of state.projectsList || []) {
      for (const t of Array.isArray(p.tags) ? p.tags : []) add(t);
    }
    out.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
    return out;
  }

  function closeProjectTagPopover() {
    state.tagPopoverProjectId = null;
    if (el.projectTagAssignPopover) el.projectTagAssignPopover.classList.add('hidden');
  }

  function hideInlineNewTagForm() {
    if (el.createTagInlineForm) el.createTagInlineForm.classList.add('hidden');
    if (el.showNewTagInputBtn) el.showNewTagInputBtn.classList.remove('hidden');
    if (el.newProjectTagInput) el.newProjectTagInput.value = '';
  }

  async function createCustomProjectTag(rawName) {
    const tag = normalizeClientTag(rawName);
    if (!tag) {
      showToast('Enter a valid tag name (cannot be "All" or "No tag").', 'warn');
      return null;
    }
    try {
      const data = await apiJson('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: tag }),
      });
      if (Array.isArray(data.availableTags)) {
        state.availableTags = data.availableTags;
      }
      renderProjectTagsBar();
      return data.tag || tag;
    } catch (err) {
      showToast(err.message || 'Failed to create tag.', 'error');
      return null;
    }
  }

  async function deleteCustomProjectTag(tagName, count = 0) {
    const msg = count > 0
      ? `Delete tag "${tagName}"?\n\nIt will be removed from ${count} project(s).`
      : `Delete tag "${tagName}"?`;
    if (!window.confirm(msg)) return;
    try {
      const data = await apiJson(`/api/tags/${encodeURIComponent(tagName)}`, { method: 'DELETE' });
      if (Array.isArray(data.availableTags)) state.availableTags = data.availableTags;
      if (
        state.projectTagFilter &&
        state.projectTagFilter !== '__all__' &&
        state.projectTagFilter !== '__untagged__' &&
        state.projectTagFilter.toLowerCase() === tagName.toLowerCase()
      ) {
        state.projectTagFilter = '__all__';
      }
      closeProjectTagPopover();
      await refreshProjectsModalList();
      showToast(`Deleted tag "${tagName}".`, 'info');
    } catch (err) {
      showToast(err.message || 'Failed to delete tag.', 'error');
    }
  }

  async function updateProjectTags(proj, nextTags) {
    if (!proj || !proj.id) return false;
    try {
      const data = await apiJson(`/api/projects/${encodeURIComponent(proj.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: nextTags }),
      });
      const updatedTags = Array.isArray(data.project?.tags) ? data.project.tags : nextTags;
      proj.tags = updatedTags;
      const inList = state.projectsList.find((p) => p.id === proj.id);
      if (inList) inList.tags = updatedTags;
      if (state.project?.id === proj.id) state.project.tags = updatedTags.slice();
      if (Array.isArray(data.availableTags)) state.availableTags = data.availableTags;
      renderProjectTagsBar();
      renderProjectsListRows();
      if (state.tagPopoverProjectId === proj.id) {
        renderProjectTagPopoverContent(proj);
      }
      return true;
    } catch (err) {
      showToast(err.message || 'Failed to update project tags.', 'error');
      return false;
    }
  }

  function renderProjectTagsBar() {
    if (!el.projectTagsPills) return;
    const allTags = getMergedAvailableTags();
    const projects = state.projectsList || [];
    const counts = new Map();
    let untaggedCount = 0;
    for (const p of projects) {
      const pTags = Array.isArray(p.tags) ? p.tags.filter(Boolean) : [];
      if (pTags.length === 0) {
        untaggedCount += 1;
      } else {
        const seenProj = new Set();
        for (const t of pTags) {
          const key = String(t).toLowerCase();
          if (seenProj.has(key)) continue;
          seenProj.add(key);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
    }

    if (
      state.projectTagFilter !== '__all__' &&
      state.projectTagFilter !== '__untagged__' &&
      !allTags.some((t) => t.toLowerCase() === String(state.projectTagFilter || '').toLowerCase())
    ) {
      state.projectTagFilter = '__all__';
    }

    el.projectTagsPills.innerHTML = '';

    // 1. Default "All" pill (first)
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = `project-tag-pill${state.projectTagFilter === '__all__' ? ' active' : ''}`;
    allBtn.dataset.tagFilter = '__all__';
    allBtn.textContent = `All \u22C5 ${projects.length}`;
    allBtn.onclick = () => {
      state.projectTagFilter = '__all__';
      renderProjectTagsBar();
      renderProjectsListRows();
    };
    el.projectTagsPills.appendChild(allBtn);

    // 2. Custom tag pills (alphabetical)
    for (const tag of allTags) {
      const count = counts.get(tag.toLowerCase()) || 0;
      const isActive =
        state.projectTagFilter !== '__all__' &&
        state.projectTagFilter !== '__untagged__' &&
        String(state.projectTagFilter).toLowerCase() === tag.toLowerCase();
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `project-tag-pill${isActive ? ' active' : ''}`;
      pill.dataset.tagFilter = tag;
      const label = document.createElement('span');
      label.textContent = `${tag} \u22C5 ${count}`;
      pill.appendChild(label);

      const rmBtn = document.createElement('span');
      rmBtn.className = 'project-tag-pill-remove';
      rmBtn.title = `Delete tag "${tag}"`;
      rmBtn.textContent = '\u00D7';
      rmBtn.setAttribute('role', 'button');
      rmBtn.setAttribute('aria-label', `Delete tag ${tag}`);
      rmBtn.onclick = (ev) => {
        ev.stopPropagation();
        deleteCustomProjectTag(tag, count);
      };
      pill.appendChild(rmBtn);
      pill.onclick = () => {
        state.projectTagFilter = tag;
        renderProjectTagsBar();
        renderProjectsListRows();
      };
      el.projectTagsPills.appendChild(pill);
    }

    // 3. "No tag" pill (always last)
    const noTagBtn = document.createElement('button');
    noTagBtn.type = 'button';
    noTagBtn.className = `project-tag-pill is-untagged${state.projectTagFilter === '__untagged__' ? ' active' : ''}`;
    noTagBtn.dataset.tagFilter = '__untagged__';
    noTagBtn.textContent = `No tag \u22C5 ${untaggedCount}`;
    noTagBtn.onclick = () => {
      state.projectTagFilter = '__untagged__';
      renderProjectTagsBar();
      renderProjectsListRows();
    };
    el.projectTagsPills.appendChild(noTagBtn);
  }

  function renderProjectTagPopoverContent(proj) {
    if (!el.projectTagPopoverList || !proj) return;
    if (el.projectTagPopoverTitle) el.projectTagPopoverTitle.textContent = `Tags: ${proj.name}`;
    el.projectTagPopoverList.innerHTML = '';
    const allTags = getMergedAvailableTags();
    const curSet = new Set((Array.isArray(proj.tags) ? proj.tags : []).map((t) => String(t).toLowerCase()));
    if (allTags.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'project-tag-popover-empty';
      empty.textContent = 'No tags yet. Create one below.';
      el.projectTagPopoverList.appendChild(empty);
      return;
    }
    for (const tag of allTags) {
      const row = document.createElement('label');
      row.className = 'project-tag-popover-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = curSet.has(tag.toLowerCase());
      cb.onchange = async () => {
        const current = Array.isArray(proj.tags) ? proj.tags.slice() : [];
        let next;
        if (cb.checked) {
          next = current.some((t) => t.toLowerCase() === tag.toLowerCase()) ? current : [...current, tag];
        } else {
          next = current.filter((t) => t.toLowerCase() !== tag.toLowerCase());
        }
        await updateProjectTags(proj, next);
      };
      const span = document.createElement('span');
      span.textContent = tag;
      row.append(cb, span);
      el.projectTagPopoverList.appendChild(row);
    }
  }

  function openProjectTagPopover(proj, anchorBtn) {
    if (!el.projectTagAssignPopover || !proj) return;
    state.tagPopoverProjectId = proj.id;
    renderProjectTagPopoverContent(proj);
    el.projectTagAssignPopover.classList.remove('hidden');
    if (el.projectTagPopoverInput) el.projectTagPopoverInput.value = '';
    const rect = anchorBtn.getBoundingClientRect();
    const popW = el.projectTagAssignPopover.offsetWidth || 240;
    const popH = el.projectTagAssignPopover.offsetHeight || 180;
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, rect.left));
    const top = rect.bottom + 6 + popH > window.innerHeight - 8
      ? Math.max(8, rect.top - popH - 6)
      : rect.bottom + 6;
    el.projectTagAssignPopover.style.left = `${left}px`;
    el.projectTagAssignPopover.style.top = `${top}px`;
  }

  function getFilteredProjectsList() {
    const projects = state.projectsList || [];
    const filter = state.projectTagFilter || '__all__';
    if (filter === '__all__') return projects;
    if (filter === '__untagged__') {
      return projects.filter((p) => !Array.isArray(p.tags) || p.tags.length === 0);
    }
    const targetKey = String(filter).toLowerCase();
    return projects.filter((p) =>
      Array.isArray(p.tags) && p.tags.some((t) => String(t).toLowerCase() === targetKey)
    );
  }

  function renderProjectsListRows() {
    el.projectsList.innerHTML = '';

    if (state.projectsList.length === 0) {
      el.projectsList.innerHTML = '<div class="empty-hint">No projects yet. Create your first project above.</div>';
      return;
    }

    const filtered = getFilteredProjectsList();
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'projects-empty-filtered';
      empty.textContent = state.projectTagFilter === '__untagged__'
        ? 'All projects are tagged.'
        : `No projects with tag "${state.projectTagFilter}" yet.`;
      el.projectsList.appendChild(empty);
      return;
    }

    for (const proj of filtered) {
      const row = document.createElement('div');
      row.className = `project-row ${state.project?.id === proj.id ? 'active' : ''}`;

      const modDate = proj.updatedAt ? new Date(proj.updatedAt).toLocaleString() : 'Unknown';
      const clipLabel = proj.clipCount === 1 ? 'clip' : 'clips';

      // Line 1: Clickable project name (opens project)
      const header = document.createElement('div');
      header.className = 'project-row-header';
      const nameBtn = document.createElement('button');
      nameBtn.type = 'button';
      nameBtn.className = 'project-name-btn';
      nameBtn.title = `Open "${proj.name}"`;
      nameBtn.textContent = proj.name;
      nameBtn.onclick = async () => {
        await loadProject(proj.id);
        closeProjectsModal();
      };
      header.appendChild(nameBtn);

      // Line 2: Modified, length, number of clips, disk usage
      const metaLine = document.createElement('div');
      metaLine.className = 'project-row-meta';
      metaLine.textContent = `Modified: ${modDate} • ${formatDurationShort(proj.durationSec)} • ${proj.clipCount} ${clipLabel}`;
      if (typeof proj.totalDiskBytes === 'number') {
        const sep = document.createTextNode(' • ');
        const diskSpan = document.createElement('span');
        diskSpan.className = 'project-row-disk';
        diskSpan.title = 'Used assets / Total project folder size';
        diskSpan.textContent = `${formatBytes(proj.usedAssetsBytes || 0)} / ${formatBytes(proj.totalDiskBytes || 0)}`;
        metaLine.append(sep, diskSpan);
      }

      // Line 2b: Project Tags
      const tagsLine = document.createElement('div');
      tagsLine.className = 'project-row-tags';
      const projTags = Array.isArray(proj.tags) ? proj.tags : [];
      for (const tag of projTags) {
        const chip = document.createElement('span');
        chip.className = 'project-tag-chip';
        const txt = document.createElement('span');
        txt.textContent = tag;
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'project-tag-chip-remove';
        rm.title = `Remove tag "${tag}" from "${proj.name}"`;
        rm.textContent = '\u00D7';
        rm.onclick = async (ev) => {
          ev.stopPropagation();
          await updateProjectTags(proj, projTags.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
        };
        chip.append(txt, rm);
        tagsLine.appendChild(chip);
      }
      const addTagBtn = document.createElement('button');
      addTagBtn.type = 'button';
      addTagBtn.className = 'project-tag-add-btn';
      addTagBtn.title = `Manage tags for "${proj.name}"`;
      addTagBtn.textContent = '+ Tag';
      addTagBtn.onclick = (ev) => {
        ev.stopPropagation();
        if (state.tagPopoverProjectId === proj.id && el.projectTagAssignPopover && !el.projectTagAssignPopover.classList.contains('hidden')) {
          closeProjectTagPopover();
        } else {
          openProjectTagPopover(proj, addTagBtn);
        }
      };
      tagsLine.appendChild(addTagBtn);

      // Line 3: All buttons
      const actions = document.createElement('div');
      actions.className = 'project-row-actions';

      const fpsIcon = document.createElement('span');
      const is48 = proj.targetFps === 48;
      const isRife = is48 && proj.interpolationEngine === 'rife';
      fpsIcon.className = `project-fps-icon ${is48 ? (isRife ? 'fps-48-rife' : 'fps-48-ffmpeg') : 'fps-24'}`;
      fpsIcon.textContent = is48 ? '48' : '24';
      fpsIcon.title = is48
        ? (isRife ? '48 fps — RIFE AI (GPU)' : '48 fps — FFmpeg native (CPU)')
        : '24 fps (no interpolation)';
      fpsIcon.setAttribute('aria-label', fpsIcon.title);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn btn-tonal btn-sm';
      openBtn.innerHTML = '<span class="material-symbols-rounded">folder_open</span><span>Open</span>';
      openBtn.onclick = async () => {
        await loadProject(proj.id);
        closeProjectsModal();
      };

      const addToProjBtn = document.createElement('button');
      addToProjBtn.type = 'button';
      addToProjBtn.className = 'btn btn-outlined btn-sm project-add-btn';
      addToProjBtn.textContent = '+ Project';
      if (proj.isMergeTarget) {
        addToProjBtn.disabled = true;
        addToProjBtn.title = '3-circle projects cannot be added to other projects. Remove the 3-circle mark first.';
      } else {
        addToProjBtn.title = 'Add this project (in-use assets & timeline) to the end of a marked (3-circle) project';
        addToProjBtn.onclick = () => openMergeProjectModal(proj);
      }

      let statusActionBtn;
      if (proj.mergedInto && proj.mergedInto.projectId) {
        statusActionBtn = document.createElement('button');
        statusActionBtn.type = 'button';
        statusActionBtn.className = 'icon-btn icon-btn-sm project-merged-btn';
        statusActionBtn.title = `Merged into "${proj.mergedInto.projectName}" — Click to clear merged status`;
        statusActionBtn.setAttribute('aria-label', `Merged into ${proj.mergedInto.projectName}`);
        statusActionBtn.innerHTML = MERGED_ICON_SVG;
        statusActionBtn.onclick = () => resetProjectMergedStatus(proj, statusActionBtn);
      } else {
        statusActionBtn = document.createElement('button');
        statusActionBtn.type = 'button';
        statusActionBtn.className = `icon-btn icon-btn-sm project-target-btn${proj.isMergeTarget ? ' active' : ''}`;
        statusActionBtn.setAttribute('aria-pressed', proj.isMergeTarget ? 'true' : 'false');
        statusActionBtn.title = proj.isMergeTarget
          ? 'Marked as merge target — Click to unmark'
          : 'Mark (3-circle) so other projects can be added to this project';
        statusActionBtn.setAttribute('aria-label', 'Toggle merge target mark');
        statusActionBtn.innerHTML = THREE_CIRCLES_SVG;
        statusActionBtn.onclick = () => toggleProjectMergeTarget(proj, statusActionBtn);
      }

      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'btn btn-outlined btn-sm';
      dupBtn.title = 'Duplicate with APFS Hardlinks';
      dupBtn.innerHTML = '<span class="material-symbols-rounded">content_copy</span><span>Duplicate</span>';
      dupBtn.onclick = async () => {
        try {
          await apiJson(`/api/projects/${proj.id}/duplicate`, { method: 'POST' });
          showToast(`Duplicated "${proj.name}" using APFS hardlinks`, 'success');
          await refreshProjectsModalList();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'icon-btn icon-btn-sm';
      renameBtn.title = 'Rename Project';
      renameBtn.innerHTML = '<span class="material-symbols-rounded">edit</span>';
      renameBtn.onclick = async () => {
        const nextName = window.prompt('Rename project:', proj.name);
        if (!nextName || !nextName.trim()) return;
        try {
          const { project } = await apiJson(`/api/projects/${proj.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: nextName.trim() }),
          });
          if (state.project?.id === proj.id) {
            state.project.name = project.name;
            el.activeProjectName.textContent = project.name;
          }
          await refreshProjectsModalList();
        } catch (err) {
          showToast(err.message, 'error');
        }
      };

      const zipBtn = document.createElement('button');
      zipBtn.type = 'button';
      zipBtn.className = 'btn btn-outlined btn-sm project-zip-export-btn';
      zipBtn.title = isFullProjectExportEnabled()
        ? 'Full Export ZIP (all sources + cache incl. 48p FFmpeg & RIFE, excludes exports/)'
        : 'Export Project ZIP (in-use assets only, excludes rendered MP4s)';
      zipBtn.innerHTML = '<span class="material-symbols-rounded">folder_zip</span><span>Export</span>';
      zipBtn.onclick = () => exportProjectZip(proj, zipBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn icon-btn-sm';
      delBtn.title = 'Delete Project';
      delBtn.style.color = 'var(--accent-red)';
      delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span>';
      delBtn.onclick = () => openDeleteProjectModal(proj);

      actions.append(fpsIcon, openBtn, addToProjBtn, statusActionBtn, dupBtn, zipBtn, renameBtn, delBtn);
      row.append(header, metaLine, tagsLine, actions);
      el.projectsList.appendChild(row);
    }
  }

  function renderProjectsDiskSummary() {
    if (!el.projectsDiskSummaryBar || !el.projectsDiskSummaryValues) return;
    const stats = state.projectsStorageStats;
    if (!stats || typeof stats !== 'object') {
      el.projectsDiskSummaryBar.classList.add('hidden');
      return;
    }
    const allProj = Math.max(0, Number(stats.allProjectsBytes) || 0);
    const total = Math.max(0, Number(stats.diskTotalBytes) || 0);
    const free = Math.max(0, Number(stats.diskFreeBytes) || 0);
    const totalText = total > 0 ? formatBytes(total) : '—';
    const freeText = total > 0 ? formatBytes(free) : '—';
    el.projectsDiskSummaryValues.textContent = `All Projects: ${formatBytes(allProj)} / Total Disk: ${totalText} / Free: ${freeText}`;
    if (el.projectsDiskBarUsed) {
      const usedPct = total > 0 ? Math.min(100, Math.max(0, ((total - free) / total) * 100)) : 0;
      el.projectsDiskBarUsed.style.width = `${usedPct.toFixed(1)}%`;
    }
    if (el.projectsDiskBarProjects) {
      const projPct = total > 0 ? Math.min(100, Math.max(allProj > 0 ? 0.5 : 0, (allProj / total) * 100)) : 0;
      el.projectsDiskBarProjects.style.width = `${projPct.toFixed(1)}%`;
    }
    el.projectsDiskSummaryBar.classList.remove('hidden');
  }

  function renderDangerAssetGroups(containerEl, groups, options = null) {
    if (!containerEl) return;
    if (!Array.isArray(groups) || groups.length === 0) {
      containerEl.innerHTML = '';
      return;
    }
    const selectable = Boolean(options && options.selectable);
    const keptIds = (options && options.keptIds) || new Set();
    containerEl.innerHTML = groups
      .map((g) => {
        const rowsHtml = (g.items || [])
          .map((it) => {
            const name = escapeHtml(it.name || it.relPath || 'File');
            const detail = it.detail ? `<span class="danger-asset-detail" title="${escapeHtml(it.detail)}">${escapeHtml(it.detail)}</span>` : '';
            const sz = Number(it.sizeBytes) > 0 ? formatBytes(Number(it.sizeBytes)) : '—';
            const itemId = String(it.itemId || (it.relPath ? `file:${it.relPath}` : ''));
            const isKept = selectable && itemId && keptIds.has(itemId);
            const keepHtml = selectable && itemId
              ? `<label class="clean-keep-toggle" title="Check to keep this file and prevent removal">
                  <input type="checkbox" class="clean-keep-checkbox" data-item-id="${escapeHtml(itemId)}" ${isKept ? 'checked' : ''} />
                  <span>Keep</span>
                </label>`
              : '';
            return `<div class="danger-asset-row${isKept ? ' is-kept' : ''}" data-item-id="${escapeHtml(itemId)}" data-rel-path="${escapeHtml(it.relPath || '')}" data-source-id="${escapeHtml(it.sourceId || '')}">
              ${keepHtml}
              <div class="danger-asset-info">
                <span class="danger-asset-name" title="${name}">${name}</span>
                ${detail}
              </div>
              <span class="danger-asset-size">${sz}</span>
            </div>`;
          })
          .join('');
        const gBytes = Number(g.bytes) > 0 ? ` • ${formatBytes(Number(g.bytes))}` : '';
        return `<div class="danger-asset-group" data-group-key="${escapeHtml(g.key)}">
          <div class="danger-asset-group-head">
            <span>${escapeHtml(g.label || g.key)}</span>
            <span class="danger-asset-group-meta" data-group-meta="${escapeHtml(g.key)}">${g.count || 0} item${g.count === 1 ? '' : 's'}${gBytes}</span>
          </div>
          ${rowsHtml}
        </div>`;
      })
      .join('');
  }

  function closeDeleteProjectModal() {
    state.pendingDeleteProject = null;
    state.deleteProjectBusy = false;
    if (el.deleteProjectModal) el.deleteProjectModal.classList.add('hidden');
    if (el.deleteProjectConfirmInput) el.deleteProjectConfirmInput.value = '';
    if (el.confirmDeleteProjectBtn) el.confirmDeleteProjectBtn.disabled = true;
  }

  function syncDeleteProjectConfirmBtn() {
    if (!el.confirmDeleteProjectBtn || !el.deleteProjectConfirmInput) return;
    const ok = !state.deleteProjectBusy && Boolean(state.pendingDeleteProject) &&
      el.deleteProjectConfirmInput.value.trim().toLowerCase() === 'delete';
    el.confirmDeleteProjectBtn.disabled = !ok;
  }

  async function openDeleteProjectModal(proj) {
    if (!proj || !el.deleteProjectModal) return;
    state.pendingDeleteProject = proj;
    state.deleteProjectBusy = false;
    if (el.deleteProjectTargetName) el.deleteProjectTargetName.textContent = proj.name || proj.id;
    if (el.deleteProjectSummaryMeta) el.deleteProjectSummaryMeta.textContent = 'Scanning project files...';
    if (el.deleteProjectLinkedNote) el.deleteProjectLinkedNote.classList.add('hidden');
    if (el.deleteProjectAssetsList) el.deleteProjectAssetsList.innerHTML = '<div class="empty-hint">Loading file list...</div>';
    if (el.deleteProjectConfirmInput) el.deleteProjectConfirmInput.value = '';
    if (el.confirmDeleteProjectBtn) el.confirmDeleteProjectBtn.disabled = true;
    el.deleteProjectModal.classList.remove('hidden');
    setTimeout(() => el.deleteProjectConfirmInput?.focus(), 30);

    try {
      const preview = await apiJson(`/api/projects/${encodeURIComponent(proj.id)}/delete-preview`);
      if (!state.pendingDeleteProject || state.pendingDeleteProject.id !== proj.id) return;
      if (el.deleteProjectTargetName) el.deleteProjectTargetName.textContent = preview.projectName || proj.name;
      if (el.deleteProjectSummaryMeta) {
        el.deleteProjectSummaryMeta.textContent = `${preview.totalFiles || 0} file${preview.totalFiles === 1 ? '' : 's'} • ${formatBytes(preview.totalBytes || 0)}`;
      }
      if (el.deleteProjectLinkedNote) {
        const lc = Number(preview.linkedSourcesCount) || 0;
        if (lc > 0) {
          el.deleteProjectLinkedNote.textContent = `${lc} external linked source file${lc === 1 ? '' : 's'} outside this project folder will NOT be deleted from disk.`;
          el.deleteProjectLinkedNote.classList.remove('hidden');
        } else {
          el.deleteProjectLinkedNote.classList.add('hidden');
        }
      }
      renderDangerAssetGroups(el.deleteProjectAssetsList, preview.groups || []);
      syncDeleteProjectConfirmBtn();
    } catch (err) {
      if (el.deleteProjectSummaryMeta) el.deleteProjectSummaryMeta.textContent = 'Preview unavailable';
      if (el.deleteProjectAssetsList) {
        el.deleteProjectAssetsList.innerHTML = `<div class="empty-hint">Could not list files: ${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function executeDeleteProject() {
    const proj = state.pendingDeleteProject;
    if (!proj || state.deleteProjectBusy) return;
    if (!el.deleteProjectConfirmInput || el.deleteProjectConfirmInput.value.trim().toLowerCase() !== 'delete') return;
    state.deleteProjectBusy = true;
    syncDeleteProjectConfirmBtn();
    try {
      await apiJson(`/api/projects/${encodeURIComponent(proj.id)}`, { method: 'DELETE' });
      const wasActive = state.project?.id === proj.id;
      closeDeleteProjectModal();
      if (wasActive) {
        state.project = null;
        el.activeProjectName.textContent = 'No Project';
      }
      await refreshProjectsModalList();
      if (!state.project && state.projectsList.length > 0) {
        await loadProject(state.projectsList[0].id);
      }
      showToast(`Deleted project "${proj.name}"`, 'info');
    } catch (err) {
      state.deleteProjectBusy = false;
      syncDeleteProjectConfirmBtn();
      showToast(err.message, 'error');
    }
  }

  function getCleanSelectionStats() {
    const preview = state.pendingCleanPreview;
    const groups = preview?.groups || [];
    const directKeepSids = new Set();
    const keepRelPaths = new Set();
    for (const g of groups) {
      for (const it of g.items || []) {
        const id = String(it.itemId || (it.relPath ? `file:${it.relPath}` : ''));
        if (!id || !state.cleanKeptItemIds.has(id)) continue;
        if (id.startsWith('src:') && it.sourceId) directKeepSids.add(String(it.sourceId));
        if (it.relPath) keepRelPaths.add(String(it.relPath));
      }
    }
    const keepSourceIds = new Set(directKeepSids);
    // Keep a copied source's record if its sources/ file was checked directly
    for (const g of groups) {
      if (g.key !== 'unused_sources') continue;
      for (const it of g.items || []) {
        if (it.sourceId && it.relPath && keepRelPaths.has(String(it.relPath))) {
          keepSourceIds.add(String(it.sourceId));
        }
      }
    }
    // Auto-keep copied source files and cache files tied to any kept sourceId
    for (const g of groups) {
      for (const it of g.items || []) {
        if (it.sourceId && keepSourceIds.has(String(it.sourceId)) && it.relPath) {
          keepRelPaths.add(String(it.relPath));
        }
      }
    }
    let removeItems = 0;
    let keptItems = 0;
    const removeRelPaths = new Set();
    let removeBytes = 0;
    const groupStats = new Map();
    for (const g of groups) {
      let gRem = 0;
      let gKept = 0;
      let gRemBytes = 0;
      for (const it of g.items || []) {
        const id = String(it.itemId || (it.relPath ? `file:${it.relPath}` : ''));
        const isKept = Boolean(
          (id.startsWith('src:') && it.sourceId && keepSourceIds.has(String(it.sourceId))) ||
          (it.relPath && keepRelPaths.has(String(it.relPath)))
        );
        if (isKept) {
          keptItems += 1;
          gKept += 1;
        } else {
          removeItems += 1;
          gRem += 1;
          if (it.relPath && !removeRelPaths.has(it.relPath)) {
            removeRelPaths.add(it.relPath);
            removeBytes += Number(it.sizeBytes) || 0;
          }
          gRemBytes += Number(it.sizeBytes) || 0;
        }
      }
      groupStats.set(g.key, { remove: gRem, kept: gKept, removeBytes: gRemBytes });
    }
    return {
      keepSourceIds: Array.from(keepSourceIds),
      keepRelPaths: Array.from(keepRelPaths),
      removeItems,
      removeFiles: removeRelPaths.size,
      removeBytes,
      keptItems,
      groupStats,
    };
  }

  function closeCleanProjectModal() {
    state.pendingCleanPreview = null;
    state.cleanKeptItemIds = new Set();
    state.cleanProjectBusy = false;
    if (el.cleanProjectModal) el.cleanProjectModal.classList.add('hidden');
    if (el.cleanProjectKeepHint) el.cleanProjectKeepHint.classList.add('hidden');
    if (el.cleanProjectConfirmInput) el.cleanProjectConfirmInput.value = '';
    if (el.confirmCleanProjectBtn) el.confirmCleanProjectBtn.disabled = true;
  }

  function syncCleanProjectConfirmBtn() {
    if (!el.confirmCleanProjectBtn || !el.cleanProjectConfirmInput) return;
    const stats = state.pendingCleanPreview ? getCleanSelectionStats() : null;
    const hasRemovable = Boolean(stats && stats.removeItems > 0);
    const ok = !state.cleanProjectBusy && hasRemovable &&
      el.cleanProjectConfirmInput.value.trim().toLowerCase() === 'clean';
    el.confirmCleanProjectBtn.disabled = !ok;
  }

  function syncCleanSummaryAndConfirm() {
    const preview = state.pendingCleanPreview;
    if (!preview) {
      syncCleanProjectConfirmBtn();
      return;
    }
    const totalItems = Number(preview.totalItems) || 0;
    const stats = getCleanSelectionStats();
    const keepSidSet = new Set(stats.keepSourceIds);
    const keepRelSet = new Set(stats.keepRelPaths);

    if (el.cleanProjectSummaryMeta) {
      if (totalItems === 0) {
        el.cleanProjectSummaryMeta.textContent = 'Already clean';
      } else if (stats.removeItems === 0) {
        el.cleanProjectSummaryMeta.textContent = `All ${stats.keptItems} item${stats.keptItems === 1 ? '' : 's'} kept (0 to remove)`;
      } else {
        const keptSuffix = stats.keptItems > 0 ? ` • ${stats.keptItems} kept` : '';
        el.cleanProjectSummaryMeta.textContent = `${stats.removeItems} to remove (${stats.removeFiles} file${stats.removeFiles === 1 ? '' : 's'}) • ${formatBytes(stats.removeBytes)}${keptSuffix}`;
      }
    }

    if (el.cleanProjectAssetsList) {
      for (const row of el.cleanProjectAssetsList.querySelectorAll('.danger-asset-row')) {
        const itemId = row.dataset.itemId || '';
        const relPath = row.dataset.relPath || '';
        const sourceId = row.dataset.sourceId || '';
        const directlyKept = Boolean(itemId && state.cleanKeptItemIds.has(itemId));
        const effectivelyKept = Boolean(
          (itemId.startsWith('src:') && sourceId && keepSidSet.has(sourceId)) ||
          (relPath && keepRelSet.has(relPath))
        );
        const autoKept = effectivelyKept && !directlyKept;
        row.classList.toggle('is-kept', effectivelyKept);
        const cb = row.querySelector('.clean-keep-checkbox');
        if (cb) {
          cb.checked = effectivelyKept;
          cb.disabled = autoKept;
        }
      }
      for (const metaEl of el.cleanProjectAssetsList.querySelectorAll('.danger-asset-group-meta[data-group-meta]')) {
        const gKey = metaEl.dataset.groupMeta;
        const gs = stats.groupStats.get(gKey);
        if (!gs) continue;
        const keptTxt = gs.kept > 0 ? ` (${gs.kept} kept)` : '';
        const bytesTxt = gs.removeBytes > 0 ? ` • ${formatBytes(gs.removeBytes)}` : '';
        metaEl.textContent = `${gs.remove} to remove${keptTxt}${bytesTxt}`;
      }
    }
    syncCleanProjectConfirmBtn();
  }

  async function openCleanProjectModal() {
    if (!state.project || !el.cleanProjectModal) return;
    state.pendingCleanPreview = null;
    state.cleanKeptItemIds = new Set();
    state.cleanProjectBusy = false;
    if (el.cleanProjectSummaryMeta) el.cleanProjectSummaryMeta.textContent = 'Scanning unused assets...';
    if (el.cleanProjectKeepHint) el.cleanProjectKeepHint.classList.add('hidden');
    if (el.cleanProjectEmptyState) el.cleanProjectEmptyState.classList.add('hidden');
    if (el.cleanProjectConfirmBlock) el.cleanProjectConfirmBlock.classList.add('hidden');
    if (el.cleanProjectAssetsList) {
      el.cleanProjectAssetsList.classList.remove('hidden');
      el.cleanProjectAssetsList.innerHTML = '<div class="empty-hint">Scanning sources, AI Morph bridges, cache &amp; exports...</div>';
    }
    if (el.cleanProjectConfirmInput) el.cleanProjectConfirmInput.value = '';
    if (el.confirmCleanProjectBtn) el.confirmCleanProjectBtn.disabled = true;
    el.cleanProjectModal.classList.remove('hidden');

    try {
      await flushProjectSaveNow();
      const preview = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/clean-preview`);
      state.pendingCleanPreview = preview;
      const totalItems = Number(preview.totalItems) || 0;
      if (totalItems === 0) {
        if (el.cleanProjectSummaryMeta) el.cleanProjectSummaryMeta.textContent = 'Already clean';
        if (el.cleanProjectKeepHint) el.cleanProjectKeepHint.classList.add('hidden');
        if (el.cleanProjectAssetsList) el.cleanProjectAssetsList.classList.add('hidden');
        if (el.cleanProjectConfirmBlock) el.cleanProjectConfirmBlock.classList.add('hidden');
        if (el.cleanProjectEmptyState) el.cleanProjectEmptyState.classList.remove('hidden');
      } else {
        if (el.cleanProjectEmptyState) el.cleanProjectEmptyState.classList.add('hidden');
        if (el.cleanProjectKeepHint) el.cleanProjectKeepHint.classList.remove('hidden');
        if (el.cleanProjectAssetsList) el.cleanProjectAssetsList.classList.remove('hidden');
        renderDangerAssetGroups(el.cleanProjectAssetsList, preview.groups || [], {
          selectable: true,
          keptIds: state.cleanKeptItemIds,
        });
        if (el.cleanProjectConfirmBlock) el.cleanProjectConfirmBlock.classList.remove('hidden');
        syncCleanSummaryAndConfirm();
        setTimeout(() => el.cleanProjectConfirmInput?.focus(), 30);
      }
      syncCleanProjectConfirmBtn();
    } catch (err) {
      if (el.cleanProjectSummaryMeta) el.cleanProjectSummaryMeta.textContent = 'Scan failed';
      if (el.cleanProjectAssetsList) {
        el.cleanProjectAssetsList.innerHTML = `<div class="empty-hint">Could not scan project: ${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function executeCleanProject() {
    if (!state.project || state.cleanProjectBusy || !state.pendingCleanPreview) return;
    const stats = getCleanSelectionStats();
    if (stats.removeItems === 0) return;
    if (!el.cleanProjectConfirmInput || el.cleanProjectConfirmInput.value.trim().toLowerCase() !== 'clean') return;
    state.cleanProjectBusy = true;
    syncCleanProjectConfirmBtn();
    try {
      const res = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/clean`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirm: 'clean',
          keepRelPaths: stats.keepRelPaths,
          keepSourceIds: stats.keepSourceIds,
        }),
      });
      if (res && res.project) {
        state.project = normalizeProjectModel(res.project);
      }
      // Drop cached preview sprites for removed AI Morph bridges
      const activeHashes = new Set(
        (state.project?.transitions || [])
          .filter((t) => t && t.type === 'ai_morph' && t.bridgeHash)
          .map((t) => String(t.bridgeHash))
      );
      for (const h of Array.from(state.bridgePreviewCache.keys())) {
        if (!activeHashes.has(h)) state.bridgePreviewCache.delete(h);
      }
      state.exportHistoryItems = [];
      closeCleanProjectModal();
      renderSourcesList();
      renderTimelineAndInspector();
      syncPreviewAtCurrentFrame();
      const df = Number(res?.deletedFilesCount) || 0;
      const rs = Number(res?.removedSourcesCount) || 0;
      const kc = Number(res?.keptCount) || 0;
      const fb = formatBytes(Number(res?.freedBytes) || 0);
      showToast(
        `Cleaned ${df} file${df === 1 ? '' : 's'}${rs > 0 ? ` and ${rs} unused source${rs === 1 ? '' : 's'}` : ''} — freed ${fb}${kc > 0 ? ` (${kc} kept)` : ''}`,
        'success'
      );
    } catch (err) {
      state.cleanProjectBusy = false;
      syncCleanProjectConfirmBtn();
      showToast(err.message, 'error');
    }
  }

  async function refreshProjectsModalList() {
    const data = await apiJson('/api/projects');
    state.projectsList = data.projects || [];
    state.availableTags = Array.isArray(data.availableTags) ? data.availableTags : [];
    state.projectsStorageStats = data.storageStats || null;
    renderProjectsDiskSummary();
    renderProjectTagsBar();
    renderProjectsListRows();
  }

  async function toggleProjectMergeTarget(proj, triggerBtn = null) {
    if (!proj || !proj.id) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const nextVal = !Boolean(proj.isMergeTarget);
      const { project } = await apiJson(`/api/projects/${encodeURIComponent(proj.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMergeTarget: nextVal }),
      });
      if (state.project?.id === proj.id) {
        state.project.isMergeTarget = Boolean(project.isMergeTarget);
      }
      await refreshProjectsModalList();
      showToast(
        project.isMergeTarget
          ? `"${proj.name}" marked with 3-circle icon (can receive + Project merges)`
          : `Removed 3-circle mark from "${proj.name}"`,
        'info'
      );
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function resetProjectMergedStatus(proj, triggerBtn = null) {
    if (!proj || !proj.id || !proj.mergedInto) return;
    const confirmed = window.confirm(
      `Clear merged indicator ("Merged into ${proj.mergedInto.projectName}") on "${proj.name}"?\nTimeline clips and media files remain untouched.`
    );
    if (!confirmed) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      await apiJson(`/api/projects/${encodeURIComponent(proj.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mergedInto: null }),
      });
      if (state.project?.id === proj.id) {
        state.project.mergedInto = null;
      }
      await refreshProjectsModalList();
      showToast(`Cleared merged indicator on "${proj.name}"`, 'info');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  function closeMergeProjectModal() {
    state.pendingMergeSourceProject = null;
    el.mergeProjectModal?.classList.add('hidden');
  }

  function openMergeProjectModal(sourceProj) {
    if (!sourceProj || !sourceProj.id) return;
    if (sourceProj.isMergeTarget) {
      showToast('Marked (3-circle) projects cannot be added to other projects. Remove the 3-circle mark first.', 'warn');
      return;
    }
    state.pendingMergeSourceProject = sourceProj;
    if (el.mergeProjectModalTitle) {
      el.mergeProjectModalTitle.textContent = `Add "${sourceProj.name}" to Project`;
    }
    if (el.mergeProjectSourceSummary) {
      const clipLabel = sourceProj.clipCount === 1 ? 'clip' : 'clips';
      el.mergeProjectSourceSummary.textContent = `Select a marked (3-circle) project to append "${sourceProj.name}" (${formatDurationShort(sourceProj.durationSec)}, ${sourceProj.clipCount} ${clipLabel}) to the end of its timeline. "${sourceProj.name}" will remain unchanged.`;
    }
    if (el.mergeTargetList) {
      const targets = (state.projectsList || []).filter(
        (p) => p && p.id !== sourceProj.id && Boolean(p.isMergeTarget)
      );
      el.mergeTargetList.innerHTML = '';
      if (targets.length === 0) {
        el.mergeTargetList.innerHTML =
          '<div class="empty-hint">No 3-circle marked target projects available yet. Close this dialog and click the 3-circle icon on a destination project first.</div>';
      } else {
        for (const target of targets) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'merge-target-row';
          const clipWord = target.clipCount === 1 ? 'clip' : 'clips';
          const modDate = target.updatedAt ? new Date(target.updatedAt).toLocaleString() : 'Unknown';
          btn.innerHTML = `
            <div class="merge-target-info">
              <strong>${escapeHtml(target.name)}</strong>
              <span>Modified: ${escapeHtml(modDate)} • ${formatDurationShort(target.durationSec)} • ${target.clipCount} ${clipWord}</span>
            </div>
            <span class="btn btn-primary btn-sm">+ Add Here</span>
          `;
          btn.onclick = () => mergeProjectIntoTarget(sourceProj, target, btn);
          el.mergeTargetList.appendChild(btn);
        }
      }
    }
    el.mergeProjectModal?.classList.remove('hidden');
  }

  async function mergeProjectIntoTarget(sourceProj, targetProj, triggerBtn = null) {
    if (!sourceProj || !targetProj) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      if (
        state.isDirty &&
        state.project &&
        (state.project.id === sourceProj.id || state.project.id === targetProj.id)
      ) {
        await flushProjectSaveNow();
      }
      const res = await apiJson(`/api/projects/${encodeURIComponent(sourceProj.id)}/merge-into`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetProjectId: targetProj.id }),
      });
      state.historyByProject.delete(targetProj.id);
      closeMergeProjectModal();
      el.projectsModal?.classList.add('hidden');
      await loadProject(targetProj.id);
      showToast(
        `Added "${sourceProj.name}" to "${targetProj.name}" (${res.addedClipsCount} clips, +${res.addedSourcesCount} in-use sources)`,
        'success'
      );
    } catch (err) {
      showToast(err.message || 'Failed to add project', 'error');
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  function isFullProjectExportEnabled() {
    return Boolean(el.projectFullExportCheckbox && el.projectFullExportCheckbox.checked);
  }

  function syncProjectFullExportUI() {
    const isFull = isFullProjectExportEnabled();
    if (el.projectFullExportLabel) {
      el.projectFullExportLabel.classList.toggle('is-active', isFull);
    }
    if (el.projectsZipHint) {
      el.projectsZipHint.innerHTML = isFull
        ? 'Full Export enabled — ZIP includes all files in <code>sources/</code> + <code>cache/</code> (unused sources, 48 fps FFmpeg &amp; RIFE caches), excluding <code>exports/</code>'
        : 'Project ZIP bundles only in-use timeline assets &amp; edits (excludes rendered <code>exports/*.mp4</code>)';
    }
    if (el.projectsList) {
      const btnTitle = isFull
        ? 'Full Export ZIP (all sources + cache incl. 48p FFmpeg & RIFE, excludes exports/)'
        : 'Export Project ZIP (in-use assets only, excludes rendered MP4s)';
      for (const btn of el.projectsList.querySelectorAll('.project-zip-export-btn')) {
        btn.title = btnTitle;
      }
    }
  }

  async function exportProjectZip(proj, triggerBtn = null) {
    if (!proj || !proj.id) return;
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      if (state.project?.id === proj.id && state.isDirty) {
        await flushProjectSaveNow();
      }
      const isFull = isFullProjectExportEnabled();
      const link = document.createElement('a');
      link.href = `/api/projects/${encodeURIComponent(proj.id)}/export-zip${isFull ? '?full=1' : ''}`;
      link.download = `${(proj.name || 'gcut_project').replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')}${isFull ? '_gcut_project_full.zip' : '_gcut_project.zip'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      showToast(
        isFull
          ? `Full Exporting "${proj.name}" ZIP (all sources + cache incl. 48p FFmpeg & RIFE, excluding exports/)...`
          : `Exporting "${proj.name}" ZIP (in-use assets only, excluding MP4s)...`,
        'info'
      );
    } catch (err) {
      showToast(`Export ZIP failed: ${err.message}`, 'error');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function importProjectZipFile(file) {
    if (!file) return;
    if (!String(file.name || '').toLowerCase().endsWith('.zip')) {
      showToast('Please select a valid .zip project archive.', 'error');
      return;
    }
    if (el.importProjectZipBtn) el.importProjectZipBtn.disabled = true;
    if (el.projectZipStatus) el.projectZipStatus.classList.remove('hidden');
    if (el.projectZipStatusText) el.projectZipStatusText.textContent = `Importing "${file.name}"...`;

    try {
      const formData = new FormData();
      formData.append('file', file);
      const data = await apiJson('/api/projects/import-zip', {
        method: 'POST',
        body: formData,
      });
      await refreshProjectsModalList();
      if (data?.project?.id) {
        await loadProject(data.project.id);
        closeProjectsModal();
        showToast(`Imported project "${data.project.name}"`, 'success');
      }
    } catch (err) {
      showToast(`Import ZIP failed: ${err.message}`, 'error');
    } finally {
      if (el.importProjectZipBtn) el.importProjectZipBtn.disabled = false;
      if (el.projectZipStatus) el.projectZipStatus.classList.add('hidden');
    }
  }

  function syncExpandedPreviewHud() {
    if (!el.expandedPreviewHud) return;
    el.expandedPreviewHud.classList.toggle('hidden', !state.expandedPreviewActive);
    if (el.expPlayBtn) el.expPlayBtn.classList.toggle('active', Boolean(state.isPlaying));
    if (el.expPauseBtn) el.expPauseBtn.classList.toggle('active', !state.isPlaying);
    if (el.expTimecode) el.expTimecode.textContent = framesToTimecode(state.playheadFrame);
  }

  function enterExpandedPreviewMode() {
    if (!state.project || state.previewSourceId || state.fullscreenActive) return;
    if (state.expandedPreviewActive) return;
    closeInterpQueuePopover();
    state.expandedPreviewActive = true;
    document.body.classList.add('is-expanded-preview');
    syncExpandedPreviewHud();
    drawTimelineRuler();
    renderAllTimelineClips();
    updatePlayheadUI(true);
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
  }

  function exitExpandedPreviewMode() {
    if (!state.expandedPreviewActive) return;
    state.expandedPreviewActive = false;
    document.body.classList.remove('is-expanded-preview');
    syncExpandedPreviewHud();
    drawTimelineRuler();
    renderAllTimelineClips();
    updatePlayheadUI(true);
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
  }

  function toggleExpandedPreviewMode() {
    if (state.expandedPreviewActive) exitExpandedPreviewMode();
    else enterExpandedPreviewMode();
  }

  function openProjectsModal() {
    exitExpandedPreviewMode();
    closeInterpQueuePopover();
    closeProjectTagPopover();
    hideInlineNewTagForm();
    state.projectTagFilter = '__all__';
    el.projectsModal.classList.remove('hidden');
    refreshProjectsModalList().catch((err) => showToast(err.message, 'error'));
  }

  function closeProjectsModal() {
    if (!state.project) {
      showToast('Create or open a project first.', 'warn');
      return;
    }
    closeProjectTagPopover();
    hideInlineNewTagForm();
    el.projectsModal.classList.add('hidden');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // -------------------------------------------------------------------------
  // Sources Media Bin, Waveform Peaks & Missing File Relink
  // -------------------------------------------------------------------------
  async function preloadMissingPeaks() {
    if (!state.project) return;
    const tasks = [];
    for (const src of state.project.sources || []) {
      if (src.hasAudio && src.peaksUrl && !state.peaksCache.has(src.id)) {
        tasks.push(
          fetch(src.peaksUrl)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data && Array.isArray(data.peaks)) {
                state.peaksCache.set(src.id, data.peaks);
              }
            })
            .catch(() => {})
        );
      }
    }
    await Promise.all(tasks);
  }

  function drawWaveformOnCanvas(canvas, peaks, color, fadeInFrac = 0, fadeOutFrac = 0) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!peaks || peaks.length === 0) return;

    ctx.fillStyle = color;
    const midY = h / 2;
    const barCount = Math.max(1, Math.min(w, peaks.length));
    const step = w / barCount;

    for (let i = 0; i < barCount; i += 1) {
      const peakIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
      const normX = i / barCount;
      let env = 1;
      if (fadeInFrac > 0 && normX < fadeInFrac) {
        env *= normX / fadeInFrac;
      }
      if (fadeOutFrac > 0 && normX > 1 - fadeOutFrac) {
        env *= (1 - normX) / fadeOutFrac;
      }
      const amp = Math.max(0.03, peaks[peakIdx] * env);
      const barH = amp * (h * 0.84);
      ctx.fillRect(i * step, midY - barH / 2, Math.max(1, step * 0.72), barH);
    }

    // Visual fade slope overlay lines
    if (fadeInFrac > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, h - 2);
      ctx.lineTo(w * fadeInFrac, 3);
      ctx.stroke();
    }
    if (fadeOutFrac > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(w * (1 - fadeOutFrac), 3);
      ctx.lineTo(w, h - 2);
      ctx.stroke();
    }
  }

  function isSourceUsedOnTimeline(sourceId) {
    const tracks = state.project?.tracks;
    if (!tracks || !sourceId) return false;
    for (const tk of ALL_TRACK_KEYS) {
      const clips = tracks[tk] || [];
      if (clips.some((c) => c.sourceId === sourceId)) return true;
    }
    return false;
  }

  function filterDuplicateFilesByName(items, getName) {
    const existingNames = new Set(
      (state.project?.sources || []).map((s) => String(s.name || '').toLowerCase())
    );
    const accepted = [];
    const skipped = [];
    for (const item of items) {
      const name = String(getName(item) || '');
      const lower = name.toLowerCase();
      if (existingNames.has(lower)) {
        skipped.push(name);
      } else {
        existingNames.add(lower);
        accepted.push(item);
      }
    }
    return { accepted, skipped };
  }

  function closeSourceDeleteConfirmPopover() {
    state.pendingSourceDelete = null;
    if (el.sourceDeleteConfirmPopover) el.sourceDeleteConfirmPopover.classList.add('hidden');
  }

  function openSourceDeleteConfirmPopover(src, triggerBtn, clickEvent = null) {
    if (!el.sourceDeleteConfirmPopover || !src) return;
    state.pendingSourceDelete = { src, triggerBtn };
    const isCopied = src.storageType === 'copied';
    if (el.sourceDeleteConfirmTitle) {
      el.sourceDeleteConfirmTitle.textContent = isCopied ? 'Delete from Sources?' : 'Remove from Sources?';
    }
    if (el.sourceDeleteConfirmFile) {
      el.sourceDeleteConfirmFile.textContent = src.name;
      el.sourceDeleteConfirmFile.title = src.name;
    }
    if (el.sourceDeleteConfirmDesc) {
      el.sourceDeleteConfirmDesc.textContent = isCopied
        ? 'This will permanently remove the copied media file from this project.'
        : 'The original file on your Mac will not be deleted.';
    }
    if (el.sourceDeleteConfirmBtn) {
      el.sourceDeleteConfirmBtn.textContent = isCopied ? 'Delete' : 'Remove';
    }
    el.sourceDeleteConfirmPopover.classList.remove('hidden');
    const popRect = el.sourceDeleteConfirmPopover.getBoundingClientRect();
    const popW = popRect.width || 272;
    const popH = popRect.height || 136;
    let cx = clickEvent && Number(clickEvent.clientX) ? Number(clickEvent.clientX) : 0;
    let cy = clickEvent && Number(clickEvent.clientY) ? Number(clickEvent.clientY) : 0;
    if (!cx && !cy && triggerBtn) {
      const br = triggerBtn.getBoundingClientRect();
      cx = br.left + br.width / 2;
      cy = br.top + br.height / 2;
    }
    const left = Math.max(8, Math.min(window.innerWidth - popW - 8, Math.round(cx - popW / 2)));
    const top = Math.max(8, Math.min(window.innerHeight - popH - 8, Math.round(cy - popH / 2)));
    el.sourceDeleteConfirmPopover.style.left = `${left}px`;
    el.sourceDeleteConfirmPopover.style.top = `${top}px`;
  }

  async function executeDeleteUnusedSource(src, triggerBtn) {
    if (!state.project || !src) return;
    if (isSourceUsedOnTimeline(src.id)) {
      showToast('Delete clips from timeline before deleting source file.', 'warn');
      renderSourcesList();
      return;
    }
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      await flushProjectSaveNow();
      const url = `/api/projects/${state.project.id}/media/${encodeURIComponent(src.name)}?sourceId=${encodeURIComponent(src.id)}`;
      const data = await apiJson(url, { method: 'DELETE' });
      if (state.previewSourceId === src.id) {
        exitSourcePreview({ restorePreview: true });
      }
      state.peaksCache.delete(src.id);
      state.project.sources = Array.isArray(data.sources)
        ? data.sources
        : (state.project.sources || []).filter((s) => s.id !== src.id);
      clearProjectHistory();
      state.isDirty = false;
      setSaveBadge('saved');
      renderSourcesList();
      showToast(`Deleted unused media: ${src.name}`, 'success');
    } catch (err) {
      if (triggerBtn) triggerBtn.disabled = false;
      showToast(err.message || 'Failed to delete media file.', 'error');
    }
  }

  async function deleteUnusedSource(src, triggerBtn, clickEvent = null) {
    if (!state.project || !src) return;
    if (isSourceUsedOnTimeline(src.id)) {
      showToast('Delete clips from timeline before deleting source file.', 'warn');
      renderSourcesList();
      return;
    }
    openSourceDeleteConfirmPopover(src, triggerBtn, clickEvent);
  }

  function syncSourcesFilterButtons() {
    if (el.sourcesUsageFilterGroup) {
      el.sourcesUsageFilterGroup.querySelectorAll('[data-usage-filter]').forEach((btn) => {
        btn.classList.toggle('active', (btn.dataset.usageFilter || 'all') === (state.sourcesUsageFilter || 'all'));
      });
    }
    if (el.sourcesTypeFilterGroup) {
      el.sourcesTypeFilterGroup.querySelectorAll('[data-type-filter]').forEach((btn) => {
        btn.classList.toggle('active', (btn.dataset.typeFilter || 'all') === (state.sourcesTypeFilter || 'all'));
      });
    }
  }

  function getSourcesNewestFirst(sources) {
    return (sources || [])
      .map((src, idx) => ({ src, idx }))
      .filter((entry) => Boolean(entry.src))
      .sort((a, b) => {
        const tsA = a.src.addedAt ? Date.parse(a.src.addedAt) : NaN;
        const tsB = b.src.addedAt ? Date.parse(b.src.addedAt) : NaN;
        const hasA = Number.isFinite(tsA);
        const hasB = Number.isFinite(tsB);
        if (hasA && hasB && tsA !== tsB) return tsB - tsA;
        if (hasA !== hasB) return hasA ? -1 : 1;
        return b.idx - a.idx;
      })
      .map((entry) => entry.src);
  }

  function renderSourcesList() {
    if (!state.project) return;
    const sources = state.project.sources || [];
    const orderedSources = getSourcesNewestFirst(sources);
    const query = String(state.sourcesFilterText || '').trim().toLowerCase();
    const usageFilter = state.sourcesUsageFilter || 'all';
    const typeFilter = state.sourcesTypeFilter || 'all';
    const hasActiveFilter = query.length > 0 || usageFilter !== 'all' || typeFilter !== 'all';

    const filteredSources = orderedSources.filter((s) => {
      if (!s) return false;
      if (query && !String(s.name || '').toLowerCase().includes(query)) return false;
      if (typeFilter === 'video' && s.mediaType !== 'video') return false;
      if (typeFilter === 'audio' && s.mediaType !== 'audio') return false;
      if (usageFilter !== 'all') {
        const used = isSourceUsedOnTimeline(s.id);
        if (usageFilter === 'used' && !used) return false;
        if (usageFilter === 'unused' && used) return false;
      }
      return true;
    });

    if (el.sourcesSearchClearBtn) {
      el.sourcesSearchClearBtn.classList.toggle('hidden', query.length === 0);
    }
    syncSourcesFilterButtons();
    el.sourceCountPill.textContent = hasActiveFilter
      ? `${filteredSources.length}/${sources.length}`
      : String(sources.length);
    el.sourcesList.innerHTML = '';

    if (sources.length === 0) {
      el.sourcesList.innerHTML = '<div class="empty-hint">No media in this project yet. Drop up to 10 files from Finder or click "+ Add".</div>';
      return;
    }

    if (filteredSources.length === 0) {
      const msg = query
        ? `No sources matching "${escapeHtml(state.sourcesFilterText.trim())}" with current filters.`
        : 'No sources matching the selected filters.';
      el.sourcesList.innerHTML = `<div class="empty-hint">${msg}</div>`;
      return;
    }

    for (const src of filteredSources) {
      const inUse = isSourceUsedOnTimeline(src.id);
      const card = document.createElement('div');
      card.className = `source-card ${src.missing ? 'is-missing' : ''}${
        state.previewSourceId === src.id ? ' previewing' : ''
      }`;
      card.dataset.sourceId = src.id;
      card.draggable = !src.missing;

      card.addEventListener('dragstart', (e) => {
        if (src.missing) {
          e.preventDefault();
          return;
        }
        state.dragSourceId = src.id;
        e.dataTransfer.setData('text/plain', JSON.stringify({ kind: 'source', sourceId: src.id }));
        e.dataTransfer.effectAllowed = 'copy';
      });

      if (!src.missing && (src.mediaType === 'video' || src.mediaType === 'audio')) {
        card.title =
          src.mediaType === 'video'
            ? (inUse ? 'Click to preview • Right-click for Timeline / 2K options' : 'Click to preview video • Drag to add to timeline')
            : 'Click to preview audio • Drag to add to timeline';
        card.addEventListener('click', () => startSourcePreview(src.id));
        if (src.mediaType === 'video' && inUse) {
          card.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            openSourceContextMenu(e, src);
          });
        }
      }

      const thumbBox = document.createElement('div');
      thumbBox.className = 'source-thumb-box';
      if (src.mediaType === 'video' && src.thumbnailUrl && !src.missing) {
        const img = document.createElement('img');
        img.src = src.thumbnailUrl;
        img.alt = src.name;
        img.draggable = false;
        thumbBox.appendChild(img);
      } else if (src.hasAudio && !src.missing) {
        const canvas = document.createElement('canvas');
        canvas.width = 144;
        canvas.height = 64;
        thumbBox.appendChild(canvas);
        const peaks = state.peaksCache.get(src.id);
        drawWaveformOnCanvas(canvas, peaks, '#81C995');
      } else {
        thumbBox.innerHTML = `<span class="material-symbols-rounded" style="color:#9AA0A6">${src.mediaType === 'video' ? 'movie' : 'audiotrack'}</span>`;
      }

      const meta = document.createElement('div');
      meta.className = 'source-meta';
      const resLabel = src.mediaType === 'video'
        ? `${src.height || 1080}p • ${src.sourceFps || 24}fps`
        : `${Math.round((src.sampleRate || 48000) / 1000)}kHz ${src.channels === 1 ? 'Mono' : 'Stereo'}`;

      const badges = document.createElement('div');
      badges.className = 'source-badges';
      badges.innerHTML = `
        <span class="meta-badge ${src.mediaType === 'video' ? 'video' : 'audio'}">${src.mediaType === 'video' ? 'VIDEO' : 'AUDIO'}</span>
        <span class="meta-badge">${formatDurationShort(src.durationSec)}</span>
        <span class="meta-badge">${resLabel}</span>
        <span class="meta-badge">${src.storageType === 'linked' ? 'Linked' : 'Copied'}</span>
      `;

      if (inUse) {
        const inUseBadge = document.createElement('span');
        inUseBadge.className = 'meta-badge in-use';
        inUseBadge.title = 'Referenced by timeline clip(s) — delete clips from timeline to unlock deletion';
        inUseBadge.textContent = 'In use';
        badges.appendChild(inUseBadge);
      }

      if (src.mediaType === 'video' && src.hasAudio && state.project?.id) {
        const exKey = `${state.project.id}::${getExtractedM4aName(src.name).toLowerCase()}`;
        if (state.activeAudioExtractions.has(exKey)) {
          const exBadge = document.createElement('span');
          exBadge.className = 'meta-badge source-badge-extracting';
          exBadge.textContent = 'Extracting .m4a...';
          badges.appendChild(exBadge);
        }
      }

      if (src.mediaType === 'video') {
        const activeS2k = state.activeScale2kJobs.get(src.id);
        if (activeS2k && (activeS2k.status === 'queued' || activeS2k.status === 'running')) {
          const sBadge = document.createElement('span');
          sBadge.className = 'meta-badge scale2k-busy';
          const spct = Math.max(0, Math.min(99, Math.round(Number(activeS2k.percent) || 0)));
          sBadge.textContent = `2K ${spct}%`;
          sBadge.title = `${activeS2k.mode === 'downscale' ? 'Downscaling' : 'Upscaling'} to 2K (${activeS2k.engine})`;
          badges.appendChild(sBadge);
        } else if (src.scaled2k && typeof src.scaled2k === 'object') {
          const kBadge = document.createElement('span');
          kBadge.className = 'meta-badge scaled-2k';
          kBadge.textContent = '2K';
          kBadge.title = `${src.scaled2k.mode === 'downscale' ? 'Downscaled' : 'Upscaled'} to ${src.width}×${src.height} (${src.scaled2k.engine || '2K'}) — original kept untouched`;
          badges.appendChild(kBadge);
        }
        const activeInterp = getActiveInterpJob(src.id);
        if (activeInterp && (activeInterp.status === 'queued' || activeInterp.status === 'running')) {
          const busyBadge = document.createElement('span');
          busyBadge.className = 'meta-badge fps48-busy';
          const pct = Math.max(0, Math.min(99, Math.round(Number(activeInterp.percent) || 0)));
          busyBadge.textContent = `48p ${pct}%`;
          busyBadge.title = `Interpolating to 48 fps (${activeInterp.engine === 'rife' ? 'RIFE AI' : 'FFmpeg Native'})`;
          badges.appendChild(busyBadge);
        } else if (isSourceNatively48(src)) {
          const natBadge = document.createElement('span');
          natBadge.className = 'meta-badge fps48-ready';
          natBadge.textContent = '48p+';
          natBadge.title = `Native ${src.sourceFps} fps source`;
          badges.appendChild(natBadge);
        } else {
          const hasRife = isSourceReady48(src, 'rife');
          const hasFfmpeg = isSourceReady48(src, 'ffmpeg');
          if (hasRife) {
            const rBadge = document.createElement('span');
            rBadge.className = 'meta-badge fps48-ready is-rife';
            rBadge.textContent = '48p RIFE';
            rBadge.title = 'Cached 48 fps stream (RIFE AI)';
            badges.appendChild(rBadge);
          }
          if (hasFfmpeg) {
            const fBadge = document.createElement('span');
            fBadge.className = 'meta-badge fps48-ready';
            fBadge.textContent = '48p FFmpeg';
            fBadge.title = 'Cached 48 fps stream (FFmpeg Native)';
            badges.appendChild(fBadge);
          }
        }
      }

      if (src.missing) {
        const missingBadge = document.createElement('span');
        missingBadge.className = 'meta-badge missing';
        missingBadge.textContent = 'Missing';
        badges.appendChild(missingBadge);
      }

      const nameEl = document.createElement('div');
      nameEl.className = 'source-name';
      nameEl.title = src.path || src.name;
      nameEl.textContent = src.name;

      meta.append(nameEl, badges);
      card.append(thumbBox, meta);

      if (src.missing) {
        const relinkBtn = document.createElement('button');
        relinkBtn.className = 'btn btn-tonal btn-sm';
        relinkBtn.textContent = 'Relocate...';
        relinkBtn.onclick = (ev) => {
          ev.stopPropagation();
          openFsBrowser('relink', src.id);
        };
        card.appendChild(relinkBtn);
      }

      if (!src.missing && (src.mediaType === 'audio' || src.hasAudio)) {
        const mastBtn = document.createElement('button');
        mastBtn.type = 'button';
        mastBtn.className = 'icon-btn icon-btn-sm source-master-btn';
        mastBtn.title = `Master Audio: ${src.name}`;
        mastBtn.setAttribute('aria-label', `Master ${src.name}`);
        mastBtn.innerHTML = '<span class="material-symbols-rounded">graphic_eq</span>';
        mastBtn.draggable = false;
        mastBtn.onmousedown = (ev) => ev.stopPropagation();
        mastBtn.onclick = (ev) => {
          ev.stopPropagation();
          openMasterAudioModal({ sourceId: src.id });
        };
        card.appendChild(mastBtn);
      }

      if (!inUse) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'source-delete-btn';
        delBtn.title = `Delete unused file: ${src.name}`;
        delBtn.setAttribute('aria-label', `Delete ${src.name}`);
        delBtn.textContent = 'X';
        delBtn.draggable = false;
        delBtn.onmousedown = (ev) => ev.stopPropagation();
        delBtn.onclick = (ev) => {
          ev.stopPropagation();
          deleteUnusedSource(src, delBtn, ev);
        };
        card.appendChild(delBtn);
      }

      el.sourcesList.appendChild(card);
    }
  }

  async function uploadFinderFiles(fileList) {
    if (!state.project) return;
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const { accepted, skipped } = filterDuplicateFilesByName(files, (f) => f.name);
    if (skipped.length > 0) {
      for (const name of skipped) {
        showToast(`Skipped duplicate filename: ${name}`, 'warn');
      }
    }
    if (accepted.length === 0) return;

    if (accepted.length > MAX_IMPORT_BATCH) {
      showToast(`Batch limit exceeded: you dropped ${accepted.length} clips. Maximum is ${MAX_IMPORT_BATCH} clips at once.`, 'error');
      return;
    }

    const invalid = accepted.filter((f) => !hasAllowedExtension(f.name));
    if (invalid.length > 0) {
      showToast(`Unsupported extension(s): ${invalid.map((f) => f.name).join(', ')}`, 'error');
      return;
    }

    const formData = new FormData();
    for (const f of accepted) {
      formData.append('files', f);
    }

    try {
      showToast(`Inspecting & importing ${accepted.length} clip(s)...`, 'info');
      const data = await apiJson(`/api/projects/${state.project.id}/sources/upload`, {
        method: 'POST',
        body: formData,
      });
      state.project.sources = data.sources;
      await preloadMissingPeaks();
      renderSourcesList();
      if (data.added?.length && el.sourcesList) el.sourcesList.scrollTop = 0;
      if (data.skipped?.length) {
        for (const name of data.skipped) {
          showToast(`Skipped duplicate filename: ${name}`, 'warn');
        }
      }
      if (data.errors?.length) {
        showToast(data.errors.join(' | '), 'warn');
      } else if (data.added?.length) {
        showToast(`Imported ${data.added.length} clip(s) into project sources/`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // -------------------------------------------------------------------------
  // macOS Folder Browser Modal (Add from Disk / Relocate Missing)
  // -------------------------------------------------------------------------
  function formatFsChangeDate(ms) {
    const n = Number(ms) || 0;
    if (!n) return '';
    const d = new Date(n);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function syncFsSortButtons() {
    const isDate = state.fsSortMode !== 'alpha';
    if (el.fsSortDateBtn) el.fsSortDateBtn.classList.toggle('active', isDate);
    if (el.fsSortAlphaBtn) el.fsSortAlphaBtn.classList.toggle('active', !isDate);
  }

  function renderFsEntriesList() {
    el.fsEntriesList.innerHTML = '';

    // Always pin ".." parent navigation at the top regardless of sort mode
    if (state.fsParentDir) {
      const parentRow = document.createElement('div');
      parentRow.className = 'fs-entry fs-entry-parent';
      parentRow.dataset.path = state.fsParentDir;
      parentRow.innerHTML = `
        <div class="fs-entry-left">
          <span class="material-symbols-rounded" style="color:var(--accent-amber)">drive_folder_upload</span>
          <span class="fs-entry-name">..</span>
        </div>
        <div class="fs-entry-right">
          <span class="fs-entry-meta">Parent Folder</span>
        </div>
      `;
      parentRow.onclick = () => loadFsDirectory(state.fsParentDir);
      el.fsEntriesList.appendChild(parentRow);
    }

    const cmpAlpha = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    let orderedEntries = [];
    if (state.fsSortMode === 'alpha') {
      const dirsSorted = [...state.fsDirectories].sort(cmpAlpha);
      const filesSorted = [...state.fsFiles].sort(cmpAlpha);
      orderedEntries = [...dirsSorted, ...filesSorted];
    } else {
      orderedEntries = [...state.fsDirectories, ...state.fsFiles].sort((a, b) => {
        const diff = (Number(b.changeMs) || 0) - (Number(a.changeMs) || 0);
        if (diff !== 0) return diff;
        return cmpAlpha(a, b);
      });
    }

    if (orderedEntries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-hint';
      empty.textContent = 'No subfolders or supported media files in this directory.';
      el.fsEntriesList.appendChild(empty);
      updateFsFooter();
      return;
    }

    for (const item of orderedEntries) {
      const dateStr = formatFsChangeDate(item.changeMs);
      if (item.isDirectory) {
        const row = document.createElement('div');
        row.className = 'fs-entry';
        row.dataset.path = item.path;
        row.innerHTML = `
          <div class="fs-entry-left">
            <span class="material-symbols-rounded" style="color:var(--accent-amber)">folder</span>
            <span class="fs-entry-name">${escapeHtml(item.name)}</span>
          </div>
          <div class="fs-entry-right">
            ${dateStr ? `<span class="fs-entry-date">${escapeHtml(dateStr)}</span>` : ''}
            <span class="fs-entry-meta">Folder</span>
          </div>
        `;
        row.onclick = () => loadFsDirectory(item.path);
        el.fsEntriesList.appendChild(row);
      } else {
        const isSelected = state.fsSelectedPaths.includes(item.path);
        const row = document.createElement('div');
        row.className = `fs-entry${isSelected ? ' selected' : ''}`;
        row.dataset.path = item.path;
        const isPng = item.ext === '.png';
        const isVideo = ['.mp4', '.mov', '.mkv'].includes(item.ext);
        const isToolMode = state.fsMode === 'tool_register' || item.isBundle;
        const iconName = isToolMode
          ? (item.isBundle ? 'apps' : ['.zip', '.7z', '.dmg', '.tar', '.gz', '.tgz', '.xz', '.bz2'].includes(item.ext) ? 'folder_zip' : 'build')
          : (isPng ? 'image' : isVideo ? 'movie' : 'audiotrack');
        const iconColor = isToolMode ? 'var(--accent-cyan)' : (isPng || isVideo ? 'var(--accent-blue)' : 'var(--accent-green)');
        row.innerHTML = `
          <div class="fs-entry-left">
            <input type="checkbox" class="fs-entry-checkbox" ${isSelected ? 'checked' : ''} aria-label="Select ${escapeHtml(item.name)}" />
            <span class="material-symbols-rounded" style="color:${iconColor}">
              ${iconName}
            </span>
            <span class="fs-entry-name">${escapeHtml(item.name)}</span>
          </div>
          <div class="fs-entry-right">
            ${dateStr ? `<span class="fs-entry-date">${escapeHtml(dateStr)}</span>` : ''}
            <span class="fs-entry-meta">${item.isBundle ? 'macOS Bundle' : formatBytes(item.size)}</span>
          </div>
        `;

        const checkbox = row.querySelector('.fs-entry-checkbox');
        const toggleSelection = () => {
          if (state.fsMode === 'relink' || state.fsMode === 'tool_register') {
            state.fsSelectedPaths = state.fsSelectedPaths[0] === item.path && state.fsMode === 'tool_register'
              ? []
              : [item.path];
            Array.from(el.fsEntriesList.children).forEach((c) => {
              c.classList.remove('selected');
              const cb = c.querySelector('.fs-entry-checkbox');
              if (cb) cb.checked = false;
            });
            const nowSelected = state.fsSelectedPaths.includes(item.path);
            row.classList.toggle('selected', nowSelected);
            if (checkbox) checkbox.checked = nowSelected;
          } else {
            const idx = state.fsSelectedPaths.indexOf(item.path);
            if (idx >= 0) {
              state.fsSelectedPaths.splice(idx, 1);
              row.classList.remove('selected');
              if (checkbox) checkbox.checked = false;
            } else {
              const batchLimit = state.fsMode === 'png' ? MAX_PNG_BATCH : MAX_IMPORT_BATCH;
              if (state.fsSelectedPaths.length >= batchLimit) {
                if (checkbox) checkbox.checked = false;
                showToast(
                  `Maximum ${batchLimit} ${state.fsMode === 'png' ? 'PNG files' : 'clips'} can be processed at once.`,
                  'warn'
                );
                return;
              }
              state.fsSelectedPaths.push(item.path);
              row.classList.add('selected');
              if (checkbox) checkbox.checked = true;
            }
          }
          updateFsFooter();
        };

        row.onclick = (ev) => {
          if (ev.target === checkbox) return;
          toggleSelection();
        };
        if (checkbox) {
          checkbox.onclick = (ev) => ev.stopPropagation();
          checkbox.onchange = toggleSelection;
        }
        el.fsEntriesList.appendChild(row);
      }
    }

    updateFsFooter();
  }

  async function loadFsDirectory(dirPath = '') {
    const params = new URLSearchParams();
    if (dirPath) params.set('dir', dirPath);
    if (state.fsMode === 'png') params.set('filter', 'png');
    else if (state.fsMode === 'tool_register') params.set('filter', 'tools');
    const qs = params.toString();
    const data = await apiJson(`/api/fs/browse${qs ? `?${qs}` : ''}`);
    state.fsCurrentDir = data.currentDir;
    state.fsParentDir = data.parentDir;
    state.fsSelectedPaths = [];
    state.fsDirectories = (data.directories || []).map((d) => ({ ...d, isDirectory: true }));
    state.fsFiles = (data.files || []).map((f) => ({ ...f, isDirectory: false }));

    el.fsCurrentPath.textContent = data.currentDir;
    el.fsUpBtn.disabled = !data.parentDir;

    el.fsShortcuts.innerHTML = '';
    for (const sc of data.shortcuts || []) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-tonal btn-sm';
      btn.textContent = sc.label;
      btn.onclick = () => loadFsDirectory(sc.path);
      el.fsShortcuts.appendChild(btn);
    }

    renderFsEntriesList();
  }

  function updateFsFooter() {
    const count = state.fsSelectedPaths.length;
    if (state.fsMode === 'relink') {
      el.fsSelectionInfo.textContent = count ? '1 replacement file selected' : 'Select replacement media file';
      el.fsConfirmBtn.textContent = 'Relocate File';
      el.fsConfirmBtn.disabled = count !== 1;
    } else if (state.fsMode === 'tool_register') {
      const isPluginDir = state.fsToolSlot === 'vst3_dir' || state.fsToolSlot === 'au_dir';
      if (count === 1) {
        el.fsSelectionInfo.textContent = '1 item selected for tool registration';
        el.fsConfirmBtn.textContent = 'Register Selected';
        el.fsConfirmBtn.disabled = false;
      } else if (isPluginDir) {
        el.fsSelectionInfo.textContent = `Current folder: ${state.fsCurrentDir || ''}`;
        el.fsConfirmBtn.textContent = 'Use Current Folder';
        el.fsConfirmBtn.disabled = false;
      } else {
        el.fsSelectionInfo.textContent = 'Select binary, archive, or .app bundle';
        el.fsConfirmBtn.textContent = 'Register Tool';
        el.fsConfirmBtn.disabled = true;
      }
    } else if (state.fsMode === 'png') {
      el.fsSelectionInfo.textContent = `${count} PNG(s) selected (max ${MAX_PNG_BATCH})`;
      el.fsConfirmBtn.textContent = 'Convert Selected';
      el.fsConfirmBtn.disabled = count === 0;
    } else {
      el.fsSelectionInfo.textContent = `${count} selected (max ${MAX_IMPORT_BATCH} clips)`;
      el.fsConfirmBtn.textContent = 'Link Selected';
      el.fsConfirmBtn.disabled = count === 0;
    }
  }

  function openFsBrowser(mode = 'link', relinkSourceId = null, toolSlot = null) {
    state.fsMode = mode;
    state.relinkSourceId = relinkSourceId;
    state.fsToolSlot = toolSlot;
    state.fsSortMode = 'date';
    syncFsSortButtons();
    if (mode === 'relink') {
      el.fsBrowserTitle.textContent = 'Relocate Missing Media File';
    } else if (mode === 'tool_register') {
      el.fsBrowserTitle.textContent = 'Select Downloaded Binary, Archive, or Bundle';
    } else if (mode === 'png') {
      el.fsBrowserTitle.textContent = 'Select 4K PNG Files from macOS Disk';
    } else {
      el.fsBrowserTitle.textContent = 'Add Media from macOS Disk';
    }
    el.fsBrowserModal.classList.remove('hidden');
    loadFsDirectory(state.systemStatus.downloadsDir || '').catch((err) => showToast(err.message, 'error'));
  }

  function closeFsBrowser() {
    el.fsBrowserModal.classList.add('hidden');
  }

  // -------------------------------------------------------------------------
  // 4K PNG -> 1920x1080 PNG Converter Modal
  // -------------------------------------------------------------------------
  function setPngConvertBusy(busy, message = 'Converting PNG files...') {
    state.pngConverting = busy;
    if (el.pngConvertStatus) {
      el.pngConvertStatus.classList.toggle('hidden', !busy);
    }
    if (el.pngConvertStatusText && busy) {
      el.pngConvertStatusText.textContent = message;
    }
    if (el.pngBrowseDiskBtn) el.pngBrowseDiskBtn.disabled = busy;
  }

  function renderPngResultsList() {
    if (!el.pngResultsList) return;
    const list = state.pngResults || [];
    if (el.pngClearResultsBtn) {
      el.pngClearResultsBtn.disabled = list.length === 0;
    }
    el.pngResultsList.innerHTML = '';
    if (list.length === 0) {
      el.pngResultsList.innerHTML =
        '<div class="empty-hint">No PNGs converted yet. Drop PNG files above or click "Browse Mac Disk".</div>';
      return;
    }

    for (const item of list) {
      const row = document.createElement('div');
      row.className = 'png-result-row';
      const origDimLabel =
        item.origWidth > 0 && item.origHeight > 0
          ? `${item.origWidth}×${item.origHeight} → 1920×1080`
          : '1920×1080 PNG';

      row.innerHTML = `
        <div class="png-result-left">
          <img class="png-result-thumb" src="${escapeHtml(item.downloadUrl)}" alt="" loading="lazy" />
          <div class="png-result-info">
            <div class="png-result-name" title="${escapeHtml(item.outputPath)}">${escapeHtml(item.outputName)}</div>
            <div class="png-result-badges">
              <span class="meta-badge video">${origDimLabel}</span>
              <span class="meta-badge">${formatBytes(item.size)}</span>
            </div>
            <div class="png-result-path" title="${escapeHtml(item.outputPath)}">Saved: ${escapeHtml(item.outputPath)}</div>
          </div>
        </div>
        <a href="${escapeHtml(item.downloadUrl)}" download="${escapeHtml(item.outputName)}" class="btn btn-tonal btn-sm">
          <span class="material-symbols-rounded">download</span>
          <span>Download</span>
        </a>
      `;
      el.pngResultsList.appendChild(row);
    }
  }

  function openPngConvertModal() {
    if (!el.pngConvertModal) return;
    renderPngResultsList();
    el.pngConvertModal.classList.remove('hidden');
  }

  function closePngConvertModal() {
    if (!el.pngConvertModal) return;
    el.pngConvertModal.classList.add('hidden');
  }

  function openGCropModal() {
    if (!el.gCropModal || !el.gCropFrame) return;
    const isLight = document.documentElement.dataset.theme === 'light';
    const gCropTheme = isLight ? 'day' : 'night';
    if (!el.gCropFrame.getAttribute('src')) {
      el.gCropFrame.src = `/gcrop.html?embedded=1&theme=${gCropTheme}`;
    }
    el.gCropModal.classList.remove('hidden');
    syncGCropTheme(document.documentElement.dataset.theme);
    requestAnimationFrame(() => {
      if (el.gCropFrame?.contentWindow) {
        try {
          el.gCropFrame.contentWindow.postMessage({ type: 'gcut-resize' }, window.location.origin);
        } catch {
          // Ignore resize postMessage before initial load
        }
      }
    });
  }

  function closeGCropModal() {
    if (!el.gCropModal) return;
    el.gCropModal.classList.add('hidden');
  }

  async function convertUploadedPngFiles(fileList) {
    const rawFiles = Array.from(fileList || []);
    if (rawFiles.length === 0) return;

    const pngFiles = rawFiles.filter((f) => String(f.name || '').toLowerCase().endsWith('.png'));
    const skippedCount = rawFiles.length - pngFiles.length;
    if (skippedCount > 0) {
      showToast(`Skipped ${skippedCount} non-PNG file(s).`, 'warn');
    }
    if (pngFiles.length === 0) return;

    if (pngFiles.length > MAX_PNG_BATCH) {
      showToast(`Maximum ${MAX_PNG_BATCH} PNG files can be converted at once.`, 'error');
      return;
    }

    const formData = new FormData();
    for (const f of pngFiles) {
      formData.append('files', f);
    }

    setPngConvertBusy(true, `Converting ${pngFiles.length} PNG file(s) to 1920×1080...`);
    try {
      const data = await apiJson('/api/tools/png1080/upload', {
        method: 'POST',
        body: formData,
      });
      const converted = Array.isArray(data.converted) ? data.converted : [];
      if (converted.length > 0) {
        state.pngResults = [...converted.reverse(), ...state.pngResults];
        renderPngResultsList();
        showToast(
          `Converted ${converted.length} PNG(s) to 1920×1080 in ${data.outputDir || '~/Downloads'}`,
          'success'
        );
      }
      if (data.errors?.length) {
        showToast(data.errors.join(' | '), 'warn');
      }
    } catch (err) {
      showToast(err.message || 'PNG conversion failed', 'error');
    } finally {
      setPngConvertBusy(false);
    }
  }

  async function convertDiskPngPaths(paths) {
    const list = Array.isArray(paths) ? paths : [];
    if (list.length === 0) return;

    setPngConvertBusy(true, `Converting ${list.length} PNG file(s) to 1920×1080...`);
    try {
      const data = await apiJson('/api/tools/png1080/paths', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: list }),
      });
      const converted = Array.isArray(data.converted) ? data.converted : [];
      if (converted.length > 0) {
        state.pngResults = [...converted.reverse(), ...state.pngResults];
        renderPngResultsList();
        showToast(`Converted ${converted.length} PNG(s) next to their source files.`, 'success');
      }
      if (data.errors?.length) {
        showToast(data.errors.join(' | '), 'warn');
      }
    } catch (err) {
      showToast(err.message || 'PNG conversion failed', 'error');
    } finally {
      setPngConvertBusy(false);
    }
  }

  // -------------------------------------------------------------------------
  // Timeline Editing, Trimming, Splitting & Zoom
  // -------------------------------------------------------------------------
  function getTrackShortBadge(trackKey) {
    if (trackKey === 'track1') return 'V1';
    if (trackKey === 'track0') return 'A0';
    if (trackKey === 'track2') return 'A1';
    if (trackKey === 'track3') return 'A2';
    if (trackKey === 'track4') return 'A3';
    return 'TRK';
  }

  function getTrackDisplayLabel(trackKey) {
    if (trackKey === 'track1') return 'Video Track';
    if (trackKey === 'track0') return 'Audio A0';
    if (trackKey === 'track2') return 'Audio 1';
    if (trackKey === 'track3') return 'Audio 2';
    if (trackKey === 'track4') return 'Audio 3';
    return trackKey;
  }

  function getExtractedM4aName(videoName) {
    const rawLeaf = String(videoName || 'audio').split(/[/\\]/).pop() || 'audio';
    const dotIdx = rawLeaf.lastIndexOf('.');
    const stem = (dotIdx > 0 ? rawLeaf.slice(0, dotIdx) : rawLeaf).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim() || 'audio';
    return `${stem}.m4a`;
  }

  function closeExtractAudioModal() {
    state.pendingAudioExtract = null;
    if (el.extractAudioModal) {
      el.extractAudioModal.classList.add('hidden');
    }
  }

  function openExtractAudioModal(sourceObj, trackKey, dropFrame, targetName) {
    if (!state.project || !el.extractAudioModal) return;
    if (el.extractAudioSummary) {
      el.extractAudioSummary.innerHTML =
        `Extract audio from <strong>${escapeHtml(sourceObj.name)}</strong> into <strong>${escapeHtml(targetName)}</strong>, ` +
        `add it to Sources, and automatically place it on <strong>${escapeHtml(getTrackDisplayLabel(trackKey))}</strong>?`;
    }
    state.pendingAudioExtract = {
      projectId: state.project.id,
      sourceId: sourceObj.id,
      videoName: sourceObj.name,
      targetName,
      trackKey,
      dropFrame,
    };
    el.extractAudioModal.classList.remove('hidden');
  }

  async function handleExtractedAudioReady(projectId, newSource, trackKey, dropFrame, reused) {
    if (!newSource || !state.project || state.project.id !== projectId) return;
    if (!Array.isArray(state.project.sources)) state.project.sources = [];
    if (!newSource.addedAt) newSource.addedAt = new Date().toISOString();
    const idx = state.project.sources.findIndex((s) => s.id === newSource.id);
    if (idx === -1) {
      state.project.sources.push(newSource);
    } else {
      state.project.sources[idx] = newSource;
    }
    await preloadMissingPeaks();
    renderSourcesList();
    addSourceToTrack(newSource.id, trackKey, dropFrame);
    showToast(
      reused
        ? `Added existing "${newSource.name}" to ${getTrackDisplayLabel(trackKey)}.`
        : `Extracted "${newSource.name}" and added to ${getTrackDisplayLabel(trackKey)}.`,
      'success'
    );
  }

  async function startBackgroundAudioExtraction(req) {
    if (!req) return;
    const { projectId, sourceId, targetName, trackKey, dropFrame } = req;
    const exKey = `${projectId}::${String(targetName || '').toLowerCase()}`;
    if (state.activeAudioExtractions.has(exKey)) {
      showToast(`Audio extraction for "${targetName}" is already running in background...`, 'info');
      return;
    }
    state.activeAudioExtractions.set(exKey, true);
    renderSourcesList();
    showToast(`Extracting "${targetName}" in background...`, 'info');

    try {
      const startRes = await apiJson(`/api/projects/${projectId}/sources/${sourceId}/extract-audio`, {
        method: 'POST',
      });
      if (startRes?.status === 'completed' && startRes.source) {
        await handleExtractedAudioReady(projectId, startRes.source, trackKey, dropFrame, Boolean(startRes.reused));
        return;
      }
      const job = startRes?.job;
      if (!job || !job.id) {
        throw new Error('Unexpected response from audio extractor');
      }

      const deadline = Date.now() + 300000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 450));
        const poll = await apiJson(`/api/projects/${projectId}/extract-audio/${job.id}`);
        const j = poll?.job;
        if (!j) throw new Error('Audio extraction job disappeared');
        if (j.status === 'completed' && j.source) {
          await handleExtractedAudioReady(projectId, j.source, trackKey, dropFrame, Boolean(j.reused));
          return;
        }
        if (j.status === 'failed') {
          throw new Error(j.error || 'Background audio extraction failed');
        }
      }
      throw new Error('Timed out waiting for background audio extraction');
    } catch (err) {
      showToast(`Audio extraction failed: ${err.message}`, 'error');
    } finally {
      state.activeAudioExtractions.delete(exKey);
      renderSourcesList();
    }
  }

  async function ensureProjectM4aSource(videoSrc, { silent = false } = {}) {
    if (!state.project || !videoSrc || videoSrc.missing || !videoSrc.hasAudio) return null;
    if (videoSrc.mediaType === 'audio') return videoSrc;

    const projectId = state.project.id;
    const targetName = getExtractedM4aName(videoSrc.name);
    const existing = (state.project.sources || []).find(
      (s) => !s.missing && String(s.name || '').toLowerCase() === targetName.toLowerCase()
    );
    if (existing) return existing;

    const exKey = `${projectId}::${targetName.toLowerCase()}`;
    if (state.audioExtractionPromises.has(exKey)) {
      return state.audioExtractionPromises.get(exKey);
    }

    const workPromise = (async () => {
      state.activeAudioExtractions.set(exKey, true);
      renderSourcesList();
      if (!silent) {
        showToast(`Extracting "${targetName}" for A0 in background...`, 'info');
      }
      try {
        const startRes = await apiJson(`/api/projects/${projectId}/sources/${videoSrc.id}/extract-audio`, {
          method: 'POST',
        });
        let readySource = null;
        if (startRes?.status === 'completed' && startRes.source) {
          readySource = startRes.source;
        } else {
          const job = startRes?.job;
          if (!job || !job.id) {
            throw new Error('Unexpected response from audio extractor');
          }
          const deadline = Date.now() + 300000;
          while (Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 400));
            const poll = await apiJson(`/api/projects/${projectId}/extract-audio/${job.id}`);
            const j = poll?.job;
            if (!j) throw new Error('Audio extraction job disappeared');
            if (j.status === 'completed' && j.source) {
              readySource = j.source;
              break;
            }
            if (j.status === 'failed') {
              throw new Error(j.error || 'Background audio extraction failed');
            }
          }
          if (!readySource) throw new Error('Timed out waiting for background audio extraction');
        }

        if (state.project && state.project.id === projectId) {
          if (!Array.isArray(state.project.sources)) state.project.sources = [];
          if (!readySource.addedAt) readySource.addedAt = new Date().toISOString();
          const idx = state.project.sources.findIndex((s) => s.id === readySource.id);
          if (idx === -1) state.project.sources.push(readySource);
          else state.project.sources[idx] = readySource;
          await preloadMissingPeaks();
          renderSourcesList();
        }
        return readySource;
      } finally {
        state.activeAudioExtractions.delete(exKey);
        state.audioExtractionPromises.delete(exKey);
        renderSourcesList();
      }
    })();

    state.audioExtractionPromises.set(exKey, workPromise);
    return workPromise;
  }

  async function ensureAndLinkA0ForVideoClip(videoClip, { silent = false, forceReplace = false, withUndo = false } = {}) {
    if (!state.project || !videoClip || !videoClip.id) return null;
    const projectId = state.project.id;
    const curVClip = (state.project.tracks?.track1 || []).find((c) => c.id === videoClip.id);
    if (!curVClip) return null;
    const vidSrc = getSourceById(curVClip.sourceId);
    if (!vidSrc || vidSrc.missing || !vidSrc.hasAudio) return null;

    const existingA0s = getLinkedA0Clips(curVClip.id);
    const existingA0 = existingA0s[0] || null;
    const existingSrc = existingA0 ? getSourceById(existingA0.sourceId) : null;
    if (existingA0s.length > 0 && existingSrc && !existingSrc.missing && !forceReplace) {
      delete curVClip.a0Removed;
      syncLinkedA0ClipsToTrack1();
      renderTimelineAndInspector();
      syncAudioPool();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      return existingA0;
    }

    try {
      const m4aSrc = await ensureProjectM4aSource(vidSrc, { silent });
      if (!m4aSrc || !state.project || state.project.id !== projectId) return null;
      const freshVClip = (state.project.tracks?.track1 || []).find((c) => c.id === curVClip.id);
      if (!freshVClip) return null;

      if (withUndo) pushUndoState();
      delete freshVClip.a0Removed;
      if (!Array.isArray(state.project.tracks.track0)) state.project.tracks.track0 = [];
      let linked = getLinkedA0Clip(freshVClip.id);
      if (forceReplace) {
        state.project.tracks.track0 = state.project.tracks.track0.filter((c) => !c || c.linkedVideoClipId !== freshVClip.id);
        linked = null;
      }
      if (linked) {
        linked.sourceId = m4aSrc.id;
        delete linked.independentEdit;
        delete linked.linkedOffsetFrames;
      } else {
        linked = {
          id: makeClipId(),
          sourceId: m4aSrc.id,
          linkedVideoClipId: freshVClip.id,
          inFrame: 0,
          outFrame: Math.max(1, freshVClip.outFrame || m4aSrc.totalFrames || 24),
          speed: Number(freshVClip.speed) > 0 ? Number(freshVClip.speed) : 1,
          reversed: Boolean(freshVClip.reversed),
          mirrored: Boolean(freshVClip.mirrored),
          muted: false,
          timelineStartFrame: Math.max(0, Math.round(freshVClip.timelineStartFrame || 0)),
          volume: freshVClip.volume !== undefined ? freshVClip.volume : 1.0,
          fadeInSec: Number(freshVClip.fadeInSec || 0),
          fadeOutSec: Number(freshVClip.fadeOutSec || 0),
        };
        state.project.tracks.track0.push(linked);
      }

      syncLinkedA0ClipsToTrack1();
      renderTimelineAndInspector();
      syncAudioPool();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      if (!silent) {
        showToast(`Linked "${m4aSrc.name}" on A0`, 'success');
      }
      return linked;
    } catch (err) {
      if (!silent) {
        showToast(`Failed to extract A0 audio: ${err.message}`, 'error');
      }
      return null;
    }
  }

  async function recreateAndRelinkAllA0Audio() {
    if (!state.project) return;
    const t1 = [...(state.project.tracks?.track1 || [])];
    const audioBearing = t1.filter((c) => {
      const s = getSourceById(c.sourceId);
      return s && !s.missing && s.hasAudio;
    });
    if (audioBearing.length === 0) {
      syncLinkedA0ClipsToTrack1();
      renderTimelineAndInspector();
      syncAudioPool();
      scheduleAutoSave();
      showToast('No video clips with audio streams found on Video Track.', 'info');
      return;
    }
    pushUndoState();
    syncLinkedA0ClipsToTrack1();
    let linkedCount = 0;
    for (const vClip of audioBearing) {
      const res = await ensureAndLinkA0ForVideoClip(vClip, { silent: true, forceReplace: true, withUndo: false });
      if (res) linkedCount += 1;
    }
    showToast(`Re-created & linked A0 audio for ${linkedCount} video clip(s).`, 'success');
  }

  function addSourceToTrack(sourceId, trackKey, dropFrame = 0) {
    if (!state.project) return;
    if (trackKey === 'track0') {
      showToast('A0 is automatically managed from Video Track. Drop audio onto A1–A3 instead.', 'warn');
      return;
    }
    const src = getSourceById(sourceId);
    if (!src) return;
    if (src.missing) {
      showToast(`"${src.name}" is missing. Relocate it first.`, 'error');
      return;
    }

    if (trackKey === 'track1' && src.mediaType !== 'video') {
      showToast('Video Track accepts video clips only. Drop audio onto Audio 1–3.', 'warn');
      return;
    }
    if (MANUAL_AUDIO_TRACK_KEYS.includes(trackKey) && !src.hasAudio) {
      showToast('Selected source has no audio stream.', 'warn');
      return;
    }

    exitSourcePreview({ restorePreview: false });
    closeTransitionPopover();
    pushUndoState();

    const newClip = {
      id: makeClipId(),
      sourceId: src.id,
      inFrame: 0,
      outFrame: Math.max(1, src.totalFrames || 24),
      speed: 1.0,
      reversed: false,
      mirrored: false,
      ...COLOR_GRADE_DEFAULTS,
      timelineStartFrame: Math.max(0, Math.round(dropFrame)),
      volume: 1.0,
      fadeInSec: 0.0,
      fadeOutSec: 0.0,
    };

    if (trackKey === 'track1') {
      const beforeJunctions = snapshotValidJunctions();
      const t1 = state.project.tracks.track1;
      let insertIndex = t1.length;
      for (let i = 0; i < t1.length; i += 1) {
        const c = t1[i];
        const mid = (c.timelineStartFrame || 0) + getClipDurationFrames(c, 'track1') / 2;
        if (dropFrame < mid) {
          insertIndex = i;
          break;
        }
      }
      insertIndex = getTrack1BoundarySafeInsertIndex(insertIndex);
      const insertAtFrame = insertIndex < t1.length
        ? (t1[insertIndex].timelineStartFrame || 0)
        : getTotalTrack1Frames();
      t1.splice(insertIndex, 0, newClip);
      pruneInvalidTransitionsAndRestoreAudio(beforeJunctions);
      shiftAudioFromSegmentStart(insertAtFrame, getClipDurationFrames(newClip, 'track1'));
    } else {
      if (!Array.isArray(state.project.tracks[trackKey])) state.project.tracks[trackKey] = [];
      state.project.tracks[trackKey].push(newClip);
    }

    state.selectedFilterId = null;
    state.selectedClip = { trackKey, clipId: newClip.id };
    state.selectedTrack1ClipIds = trackKey === 'track1' ? [newClip.id] : [];
    state.selectedAudioClipIds = MANUAL_AUDIO_TRACK_KEYS.includes(trackKey) ? [newClip.id] : [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (trackKey === 'track1' && src.hasAudio) {
      ensureAndLinkA0ForVideoClip(newClip);
    }
    if (trackKey === 'track1' && getProjectTargetFps() === 48) {
      ensureSourceInterpolated48(src.id);
    }
  }

  function findTrack1ClipAtClientX(clientX, targetEl) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    if (t1.length === 0) return null;

    const directClipEl = targetEl && targetEl.closest ? targetEl.closest('.tl-clip.v1') : null;
    if (directClipEl && directClipEl.dataset.clipId) {
      const hit = t1.find((c) => c.id === directClipEl.dataset.clipId);
      if (hit) return hit;
    }

    const rect = el.track1Lane.getBoundingClientRect();
    const dropX = clientX - rect.left;
    for (const c of t1) {
      const leftPx = (c.timelineStartFrame || 0) * state.pxPerFrame;
      const widthPx = Math.max(8, getClipDurationFrames(c, 'track1') * state.pxPerFrame);
      if (dropX >= leftPx && dropX <= leftPx + widthPx) {
        return c;
      }
    }
    return null;
  }

  function clearTrack1DropHover() {
    if (!el.track1Lane) return;
    Array.from(el.track1Lane.querySelectorAll('.tl-clip.v1.drop-hover')).forEach((n) =>
      n.classList.remove('drop-hover')
    );
  }

  function closeDropActionModal() {
    state.pendingDropAction = null;
    if (el.dropActionModal) {
      el.dropActionModal.classList.add('hidden');
    }
  }

  function computeVideoReplacementSpec(oldClip, oldSrc, newSrc) {
    const oldIn = Math.max(0, Math.round(oldClip?.inFrame || 0));
    const oldOut = Math.max(oldIn + 1, Math.round(oldClip?.outFrame || oldIn + 1));
    const oldSpan = oldOut - oldIn;
    const oldSpeed = Number(oldClip?.speed) > 0 ? Number(oldClip.speed) : 1;
    const oldTimelineFrames = getClipDurationFrames(oldClip, 'track1');
    const oldSourceTotalFrames = Math.max(oldOut, Math.round(oldSrc?.totalFrames || oldOut));
    const newSourceTotalFrames = Math.max(1, Math.round(newSrc?.totalFrames || 0));
    const requiredTotalFrames = oldOut;
    const hasEnoughFrames = newSourceTotalFrames >= requiredTotalFrames;
    const missingFrames = Math.max(0, requiredTotalFrames - newSourceTotalFrames);
    const isDifferentLength = newSourceTotalFrames !== oldSourceTotalFrames;
    const isLockedGroup = getTrack1ClipLockGroup(oldClip).length >= 2;
    return {
      oldIn,
      oldOut,
      oldSpan,
      oldSpeed,
      oldTimelineFrames,
      oldSourceTotalFrames,
      newSourceTotalFrames,
      requiredTotalFrames,
      hasEnoughFrames,
      missingFrames,
      isDifferentLength,
      isLockedGroup,
    };
  }

  function openDropActionModal(sourceId, targetClipId) {
    if (!state.project || !el.dropActionModal) return;
    const t1 = state.project.tracks?.track1 || [];
    const targetIdx = t1.findIndex((c) => c.id === targetClipId);
    const newSrc = getSourceById(sourceId);
    if (targetIdx === -1 || !newSrc) return;

    const targetClip = t1[targetIdx];
    const oldSrc = getSourceById(targetClip.sourceId);
    const spec = computeVideoReplacementSpec(targetClip, oldSrc, newSrc);
    const prevClip = targetIdx > 0 ? t1[targetIdx - 1] : null;
    const nextClip = targetIdx < t1.length - 1 ? t1[targetIdx + 1] : null;
    const leftTrans = prevClip ? getAdjacentTransition(prevClip.id, targetClip.id) : null;
    const rightTrans = nextClip ? getAdjacentTransition(targetClip.id, nextClip.id) : null;

    if (el.dropActionSummary) {
      el.dropActionSummary.innerHTML =
        `Dropped <strong>${escapeHtml(newSrc.name)}</strong> (${formatDurationShort(spec.newSourceTotalFrames / FPS)}, ${spec.newSourceTotalFrames}f) over ` +
        `<strong>${escapeHtml(oldSrc ? oldSrc.name : 'Track 1 Clip')}</strong> (trim ${spec.oldIn}f → ${spec.oldOut}f, ${spec.oldSpan}f / ${formatDurationShort(spec.oldTimelineFrames / FPS)}).`;
    }

    if (el.dropReplaceBtn) {
      el.dropReplaceBtn.disabled = spec.isLockedGroup || !spec.hasEnoughFrames;
    }
    if (el.dropReplaceHint) {
      if (spec.isLockedGroup) {
        el.dropReplaceHint.textContent = 'Blocked: unlock the video group first to replace an individual clip.';
      } else if (!spec.hasEnoughFrames) {
        el.dropReplaceHint.textContent =
          `Blocked: requires ${spec.requiredTotalFrames}f (${spec.oldIn}f start trim + ${spec.oldSpan}f clip); new video has ${spec.newSourceTotalFrames}f.`;
      } else {
        el.dropReplaceHint.textContent =
          `Keeps trim (${spec.oldIn}f → ${spec.oldOut}f, ${spec.oldSpan}f) and existing junction connectors.`;
      }
    }

    if (el.dropActionDurationWarn && el.dropActionDurationWarnText) {
      if (spec.isLockedGroup) {
        el.dropActionDurationWarn.classList.add('is-error');
        el.dropActionDurationWarnText.textContent =
          'Target clip belongs to a locked video group. Unlock the group first before replacing, or use Insert Before / Insert After.';
        el.dropActionDurationWarn.classList.remove('hidden');
      } else if (!spec.hasEnoughFrames) {
        el.dropActionDurationWarn.classList.add('is-error');
        el.dropActionDurationWarnText.textContent =
          `Not enough frames to replace: new video has ${spec.newSourceTotalFrames}f (${spec.missingFrames}f short). Keeping start trim ${spec.oldIn}f and ${spec.oldSpan}f requires at least ${spec.requiredTotalFrames}f. Insert Before and Insert After remain available.`;
        el.dropActionDurationWarn.classList.remove('hidden');
      } else if (spec.isDifferentLength) {
        el.dropActionDurationWarn.classList.remove('is-error');
        const diffFrames = spec.newSourceTotalFrames - spec.oldSourceTotalFrames;
        const absFrames = Math.abs(diffFrames);
        const relWord = diffFrames < 0 ? 'shorter' : 'longer';
        el.dropActionDurationWarnText.textContent =
          `Source length differs: new video is ${formatDurationShort(absFrames / FPS)} (${absFrames}f) ${relWord} than original (${spec.oldSourceTotalFrames}f → ${spec.newSourceTotalFrames}f). Replacement will keep the same start trim (${spec.oldIn}f) and frame count (${spec.oldSpan}f).`;
        el.dropActionDurationWarn.classList.remove('hidden');
      } else {
        el.dropActionDurationWarn.classList.remove('is-error');
        el.dropActionDurationWarn.classList.add('hidden');
      }
    }

    if (el.dropActionTransitionNote && el.dropActionTransitionNoteText) {
      if (!spec.isLockedGroup && spec.hasEnoughFrames && (leftTrans || rightTrans)) {
        const preservedFrames = spec.oldTimelineFrames;
        const notices = [];
        if (leftTrans) {
          const prevFrames = getClipDurationFrames(prevClip, 'track1');
          const prevLeftReserved = getClipTransitionInfo(prevClip.id).leftTransitionFrames;
          const rawAvail = Math.max(0, Math.min(prevFrames - 1 - prevLeftReserved, preservedFrames - 1));
          const maxR =
            leftTrans.type === 'transform'
              ? (preservedFrames >= 3 && prevFrames >= 3 ? 1 : 0)
              : leftTrans.type === 'ai_morph'
                ? (preservedFrames >= 1 && prevFrames >= 1 ? 24 : 0)
                : isOverlapTransition(leftTrans.type)
                  ? Math.min(48, rawAvail)
                  : leftTrans.type === 'fast_forward'
                    ? Math.min(12, Math.floor(rawAvail / 4))
                    : leftTrans.type === 'fast_backward'
                      ? (preservedFrames >= 1 ? Math.min(16, Math.floor(prevFrames / 4)) : 0)
                      : rawAvail;
          const ok = canUseTransitionType(leftTrans.type, prevFrames, preservedFrames, maxR);
          const lbl = getTransitionDisplayLabel(leftTrans.type);
          notices.push(ok ? `Incoming ${lbl} preserved` : `Incoming ${lbl} will be removed (clip too short)`);
        }
        if (rightTrans) {
          const nextFrames = getClipDurationFrames(nextClip, 'track1');
          const nextRightReserved = getClipTransitionInfo(nextClip.id).rightTransitionFrames;
          const rawAvail = Math.max(0, Math.min(preservedFrames - 1, nextFrames - 1 - nextRightReserved));
          const maxR =
            rightTrans.type === 'transform'
              ? (preservedFrames >= 3 && nextFrames >= 3 ? 1 : 0)
              : rightTrans.type === 'ai_morph'
                ? (preservedFrames >= 1 && nextFrames >= 1 ? 24 : 0)
                : isOverlapTransition(rightTrans.type)
                  ? Math.min(48, rawAvail)
                  : rightTrans.type === 'fast_forward'
                    ? Math.min(12, Math.floor(rawAvail / 4))
                    : rightTrans.type === 'fast_backward'
                      ? (nextFrames >= 1 ? Math.min(16, Math.floor(preservedFrames / 4)) : 0)
                      : rawAvail;
          const ok = canUseTransitionType(rightTrans.type, preservedFrames, nextFrames, maxR);
          const lbl = getTransitionDisplayLabel(rightTrans.type);
          notices.push(ok ? `Outgoing ${lbl} preserved` : `Outgoing ${lbl} will be removed (clip too short)`);
        }
        el.dropActionTransitionNoteText.textContent =
          `Junction Connectors: ${notices.join('; ')}. Existing trim (${spec.oldIn}f → ${spec.oldOut}f) will be preserved.`;
        el.dropActionTransitionNote.classList.remove('hidden');
      } else {
        el.dropActionTransitionNote.classList.add('hidden');
      }
    }

    state.pendingDropAction = { sourceId, targetClipId };
    el.dropActionModal.classList.remove('hidden');
  }

  function makeFreshTrack1Clip(src, timelineStartFrame = 0) {
    return {
      id: makeClipId(),
      sourceId: src.id,
      inFrame: 0,
      outFrame: Math.max(1, src.totalFrames || 24),
      speed: 1.0,
      reversed: false,
      mirrored: false,
      ...COLOR_GRADE_DEFAULTS,
      timelineStartFrame: Math.max(0, Math.round(timelineStartFrame)),
      volume: 1.0,
      fadeInSec: 0.0,
      fadeOutSec: 0.0,
    };
  }

  function insertSourceRelativeToTrack1Clip(targetClipId, sourceId, position) {
    if (!state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    const targetIdx = t1.findIndex((c) => c.id === targetClipId);
    const newSrc = getSourceById(sourceId);
    if (targetIdx === -1 || !newSrc || newSrc.missing || newSrc.mediaType !== 'video') return;

    exitSourcePreview({ restorePreview: false });
    closeTransitionPopover();
    closeDropActionModal();
    pushUndoState();

    const beforeJunctions = snapshotValidJunctions();
    const rawTarget = t1[targetIdx];
    const targetGroup = getTrack1ClipLockGroup(rawTarget);
    const anchorIdx = targetGroup.length >= 2
      ? (position === 'before'
          ? t1.findIndex((c) => c.id === targetGroup[0].id)
          : t1.findIndex((c) => c.id === targetGroup[targetGroup.length - 1].id))
      : targetIdx;
    const targetClip = t1[anchorIdx];
    const insertIdx = position === 'before' ? anchorIdx : anchorIdx + 1;
    const insertAtFrame =
      position === 'before'
        ? (targetClip.timelineStartFrame || 0)
        : anchorIdx < t1.length - 1
          ? (t1[anchorIdx + 1].timelineStartFrame || 0)
          : (targetClip.timelineStartFrame || 0) + getClipDurationFrames(targetClip, 'track1');

    const newClip = makeFreshTrack1Clip(newSrc, insertAtFrame);
    t1.splice(insertIdx, 0, newClip);
    pruneInvalidTransitionsAndRestoreAudio(beforeJunctions);
    shiftAudioFromSegmentStart(insertAtFrame, getClipDurationFrames(newClip, 'track1'));

    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: newClip.id };
    state.selectedTrack1ClipIds = [newClip.id];
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (newSrc.hasAudio) {
      ensureAndLinkA0ForVideoClip(newClip);
    }
    if (getProjectTargetFps() === 48) {
      ensureSourceInterpolated48(newSrc.id);
    }
  }

  function replaceTrack1ClipWithSource(targetClipId, sourceId) {
    if (!state.project) return false;
    const t1 = state.project.tracks?.track1 || [];
    const targetIdx = t1.findIndex((c) => c.id === targetClipId);
    const newSrc = getSourceById(sourceId);
    if (targetIdx === -1 || !newSrc || newSrc.missing || newSrc.mediaType !== 'video') return false;

    const oldClip = t1[targetIdx];
    const oldSrc = getSourceById(oldClip.sourceId);
    const spec = computeVideoReplacementSpec(oldClip, oldSrc, newSrc);
    if (spec.isLockedGroup) {
      closeDropActionModal();
      showToast('Unlock the group first to replace an individual clip.', 'warn');
      return false;
    }
    if (!spec.hasEnoughFrames) {
      closeDropActionModal();
      showToast(
        `Cannot replace: "${newSrc.name}" has ${spec.newSourceTotalFrames}f, but keeping trim (${spec.oldIn}f → ${spec.oldOut}f) requires at least ${spec.requiredTotalFrames}f.`,
        'error'
      );
      return false;
    }
    const prevClip = targetIdx > 0 ? t1[targetIdx - 1] : null;
    const nextClip = targetIdx < t1.length - 1 ? t1[targetIdx + 1] : null;
    const oldStart = oldClip.timelineStartFrame || 0;
    const oldDur = spec.oldTimelineFrames;
    const oldRightBoundary = nextClip ? (nextClip.timelineStartFrame || 0) : (oldStart + oldDur);

    const oldLeftTrans = prevClip ? getAdjacentTransition(prevClip.id, oldClip.id) : null;
    const oldRightTrans = nextClip ? getAdjacentTransition(oldClip.id, nextClip.id) : null;

    exitSourcePreview({ restorePreview: false });
    closeTransitionPopover();
    closeDropActionModal();
    pushUndoState();

    // Remove transitions and linked A0 audio bound to the old clip and replace keeping trim & timing settings
    state.project.transitions = (state.project.transitions || []).filter(
      (t) => t.fromClipId !== oldClip.id && t.toClipId !== oldClip.id
    );
    state.project.tracks.track0 = (state.project.tracks.track0 || []).filter(
      (c) => c.linkedVideoClipId !== oldClip.id
    );

    const newClip = {
      ...makeFreshTrack1Clip(newSrc, oldStart),
      inFrame: spec.oldIn,
      outFrame: spec.oldOut,
      speed: spec.oldSpeed,
      reversed: Boolean(oldClip.reversed),
      mirrored: Boolean(oldClip.mirrored),
      ...(oldClip.avLockGroupId ? { avLockGroupId: oldClip.avLockGroupId } : {}),
      ...(getClipForced48Engine(oldClip) ? { forced48Engine: getClipForced48Engine(oldClip) } : {}),
    };
    t1.splice(targetIdx, 1, newClip);

    // Apply existing Junction Transition rules onto the replacement clip
    const newDur = getClipDurationFrames(newClip, 'track1');
    const transAlerts = [];
    let newLeftFrames = 0;
    let newRightFrames = 0;

    let candLeft = oldLeftTrans
      ? {
          fromClipId: prevClip.id,
          toClipId: newClip.id,
          type: oldLeftTrans.type,
          rampFrames: oldLeftTrans.rampFrames,
          ...(oldLeftTrans.type === 'ai_morph'
            ? {
                morphEngine: normalizeMorphEngine(oldLeftTrans.morphEngine),
                upscaleMode: normalizeMorphUpscaleMode(oldLeftTrans.upscaleMode),
              }
            : {}),
        }
      : null;
    let candRight = oldRightTrans
      ? {
          fromClipId: newClip.id,
          toClipId: nextClip.id,
          type: oldRightTrans.type,
          rampFrames: oldRightTrans.rampFrames,
          ...(oldRightTrans.type === 'ai_morph'
            ? {
                morphEngine: normalizeMorphEngine(oldRightTrans.morphEngine),
                upscaleMode: normalizeMorphUpscaleMode(oldRightTrans.upscaleMode),
              }
            : {}),
        }
      : null;

    if (candLeft && candLeft.type === 'transform') {
      const prevDur = getClipDurationFrames(prevClip, 'track1');
      if (prevDur >= 3 && newDur >= 3) {
        newLeftFrames = 1;
        state.project.transitions.push({ ...candLeft, rampFrames: 1 });
      } else {
        transAlerts.push('removed incoming Transform (< 3 frames)');
      }
      candLeft = null;
    }

    if (candRight && candRight.type === 'transform') {
      const nextDur = getClipDurationFrames(nextClip, 'track1');
      if (newDur >= 3 && nextDur >= 3) {
        newRightFrames = 1;
        state.project.transitions.push({ ...candRight, rampFrames: 1 });
      } else {
        transAlerts.push('removed outgoing Transform (< 3 frames)');
      }
      candRight = null;
    }

    if (candLeft) {
      const prevDur = getClipDurationFrames(prevClip, 'track1');
      const prevLeftReserved = getClipTransitionInfo(prevClip.id).leftTransitionFrames;
      const newReservedRight = candRight
        ? (candRight.type === 'fast_forward' ? 8 : isOverlapTransition(candRight.type) ? 2 : (candRight.type === 'fast_backward' || candRight.type === 'ai_morph') ? 0 : 1)
        : newRightFrames;
      const rawAvail = Math.max(0, Math.min(prevDur - 1 - prevLeftReserved, newDur - 1 - newReservedRight));
      let maxRamp = rawAvail;
      if (candLeft.type === 'ai_morph') maxRamp = prevDur >= 1 && newDur >= 1 ? 24 : 0;
      else if (isOverlapTransition(candLeft.type)) maxRamp = Math.min(48, rawAvail);
      else if (candLeft.type === 'fast_forward') maxRamp = Math.min(12, Math.floor(rawAvail / 4));
      else if (candLeft.type === 'fast_backward') maxRamp = newDur >= 1 ? Math.min(16, Math.floor(prevDur / 4)) : 0;
      const label = getTransitionDisplayLabel(candLeft.type);
      const minR = getMinTransitionRampFrames(candLeft.type);
      if (canUseTransitionType(candLeft.type, prevDur, newDur, maxRamp)) {
        const defRamp = getDefaultTransitionRampFrames(candLeft.type, maxRamp);
        const origRamp = Number(candLeft.rampFrames) || defRamp;
        const clampedRamp = Math.max(minR, Math.min(maxRamp, origRamp));
        if (clampedRamp < origRamp) transAlerts.push(`clamped incoming ${label} to ${clampedRamp}f`);
        const nextObj = { ...candLeft, rampFrames: clampedRamp };
        newLeftFrames = getTransitionFootprintFrames(nextObj, 'left');
        state.project.transitions.push(nextObj);
      } else {
        transAlerts.push(`removed incoming ${label} (clip too short)`);
      }
    }

    if (candRight) {
      const nextDur = getClipDurationFrames(nextClip, 'track1');
      const nextRightReserved = getClipTransitionInfo(nextClip.id).rightTransitionFrames;
      const rawAvail = Math.max(0, Math.min(newDur - 1 - newLeftFrames, nextDur - 1 - nextRightReserved));
      let maxRamp = rawAvail;
      if (candRight.type === 'ai_morph') maxRamp = newDur >= 1 && nextDur >= 1 ? 24 : 0;
      else if (isOverlapTransition(candRight.type)) maxRamp = Math.min(48, rawAvail);
      else if (candRight.type === 'fast_forward') maxRamp = Math.min(12, Math.floor(rawAvail / 4));
      else if (candRight.type === 'fast_backward') maxRamp = nextDur >= 1 ? Math.min(16, Math.floor(newDur / 4)) : 0;
      const label = getTransitionDisplayLabel(candRight.type);
      const minR = getMinTransitionRampFrames(candRight.type);
      if (canUseTransitionType(candRight.type, newDur, nextDur, maxRamp)) {
        const defRamp = getDefaultTransitionRampFrames(candRight.type, maxRamp);
        const origRamp = Number(candRight.rampFrames) || defRamp;
        const clampedRamp = Math.max(minR, Math.min(maxRamp, origRamp));
        if (clampedRamp < origRamp) transAlerts.push(`clamped outgoing ${label} to ${clampedRamp}f`);
        state.project.transitions.push({ ...candRight, rampFrames: clampedRamp });
      } else {
        transAlerts.push(`removed outgoing ${label} (clip too short)`);
      }
    }

    repackTrack1();
    const newRightBoundary = nextClip
      ? (nextClip.timelineStartFrame || 0)
      : (newClip.timelineStartFrame || 0) + newDur;
    const boundaryDelta = newRightBoundary - oldRightBoundary;
    if (boundaryDelta > 0) {
      shiftAudioFromSegmentStart(oldRightBoundary, boundaryDelta);
    } else if (boundaryDelta < 0) {
      applyAudioCutRipple(newRightBoundary, oldRightBoundary);
    }

    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: newClip.id };
    state.selectedTrack1ClipIds = [newClip.id];
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    const lenNote = spec.isDifferentLength
      ? ` (source length changed ${spec.oldSourceTotalFrames}f → ${spec.newSourceTotalFrames}f; kept trim ${spec.oldIn}f → ${spec.oldOut}f, ${spec.oldSpan}f)`
      : ` (kept trim ${spec.oldIn}f → ${spec.oldOut}f)`;
    const transNote = transAlerts.length > 0 ? ` • ${transAlerts.join(', ')}` : '';
    const toastKind = spec.isDifferentLength || transAlerts.length > 0 ? 'warn' : 'success';
    showToast(`Replaced with "${newSrc.name}"${lenNote}${transNote}`, toastKind);

    if (newSrc.hasAudio) {
      ensureAndLinkA0ForVideoClip(newClip);
    }
    const newForcedEng = getClipForced48Engine(newClip);
    if (newForcedEng === 'rife' || newForcedEng === 'ffmpeg') {
      ensureSourceInterpolated48(newSrc.id, newForcedEng);
    } else if (!newForcedEng && getProjectTargetFps() === 48) {
      ensureSourceInterpolated48(newSrc.id);
    }
    return true;
  }

  function getSelectedClipObj() {
    if (!state.project || !state.selectedClip) return null;
    const list = state.project.tracks?.[state.selectedClip.trackKey] || [];
    const clip = list.find((c) => c.id === state.selectedClip.clipId);
    if (!clip) return null;
    return { trackKey: state.selectedClip.trackKey, clip, source: getSourceById(clip.sourceId) };
  }

  function findManualAudioClipById(clipId, project = state.project) {
    if (!project || !clipId) return null;
    for (let laneIdx = 0; laneIdx < MANUAL_AUDIO_TRACK_KEYS.length; laneIdx += 1) {
      const tk = MANUAL_AUDIO_TRACK_KEYS[laneIdx];
      const list = project.tracks?.[tk] || [];
      const index = list.findIndex((c) => c && c.id === clipId);
      if (index !== -1) {
        return { trackKey: tk, laneIdx, index, clip: list[index] };
      }
    }
    return null;
  }

  function getAllManualAudioItems(project = state.project) {
    if (!project) return [];
    const items = [];
    for (let laneIdx = 0; laneIdx < MANUAL_AUDIO_TRACK_KEYS.length; laneIdx += 1) {
      const tk = MANUAL_AUDIO_TRACK_KEYS[laneIdx];
      for (const clip of project.tracks?.[tk] || []) {
        if (!clip || !clip.id) continue;
        const startFrame = clip.timelineStartFrame || 0;
        const endFrame = startFrame + getClipDurationFrames(clip, tk);
        items.push({ trackKey: tk, laneIdx, clip, startFrame, endFrame });
      }
    }
    items.sort(
      (a, b) =>
        a.startFrame - b.startFrame ||
        a.laneIdx - b.laneIdx ||
        a.endFrame - b.endFrame ||
        String(a.clip.id || '').localeCompare(String(b.clip.id || ''))
    );
    return items;
  }

  function getAudioLockGroupItems(lockGroupId, project = state.project) {
    if (!project || typeof lockGroupId !== 'string' || !lockGroupId.trim()) return [];
    const gid = lockGroupId.trim();
    const items = getAllManualAudioItems(project)
      .filter((it) => it.clip.lockGroupId === gid)
      .map(({ trackKey, clip }) => ({ trackKey, clip }));
    return items.length >= 2 ? items : [];
  }

  function getAudioClipLockGroup(clip, project = state.project) {
    if (!clip || typeof clip.lockGroupId !== 'string' || !clip.lockGroupId.trim()) return [];
    return getAudioLockGroupItems(clip.lockGroupId, project);
  }

  function getAudioLockGroupOuterEdges(groupItems) {
    const list = Array.isArray(groupItems) ? groupItems.filter((it) => it && it.clip) : [];
    if (list.length === 0) {
      return {
        minStart: 0,
        maxEnd: 0,
        leadingItems: [],
        trailingItems: [],
        uniqueLeftId: null,
        uniqueRightId: null,
      };
    }
    let minStart = Infinity;
    let maxEnd = -Infinity;
    const withBounds = list.map((it) => {
      const startFrame = it.clip.timelineStartFrame || 0;
      const endFrame = startFrame + getClipDurationFrames(it.clip, it.trackKey);
      if (startFrame < minStart) minStart = startFrame;
      if (endFrame > maxEnd) maxEnd = endFrame;
      return { ...it, startFrame, endFrame };
    });
    const leadingItems = withBounds.filter((it) => it.startFrame === minStart);
    const trailingItems = withBounds.filter((it) => it.endFrame === maxEnd);
    return {
      minStart,
      maxEnd,
      leadingItems,
      trailingItems,
      uniqueLeftId: leadingItems.length === 1 ? leadingItems[0].clip.id : null,
      uniqueRightId: trailingItems.length === 1 ? trailingItems[0].clip.id : null,
    };
  }

  function getActiveAudioTargetItems(clipOrNull = null) {
    let trackKey = null;
    let clip = null;
    if (clipOrNull) {
      const manualFound = findManualAudioClipById(clipOrNull.id);
      if (manualFound) {
        trackKey = manualFound.trackKey;
        clip = manualFound.clip;
      } else {
        const t0 = state.project?.tracks?.track0 || [];
        const a0Found = t0.find((c) => c && c.id === clipOrNull.id);
        if (a0Found) return [{ trackKey: 'track0', clip: a0Found }];
        return [];
      }
    } else {
      const sel = getSelectedClipObj();
      if (!sel || !AUDIO_TRACK_KEYS.includes(sel.trackKey)) return [];
      trackKey = sel.trackKey;
      clip = sel.clip;
    }
    if (!clip) return [];
    if (!MANUAL_AUDIO_TRACK_KEYS.includes(trackKey)) return [{ trackKey, clip }];
    const grp = getAudioClipLockGroup(clip);
    return grp.length >= 2 ? grp : [{ trackKey, clip }];
  }

  function getAvLockGroupById(avLockGroupId, project = state.project) {
    if (!project || typeof avLockGroupId !== 'string' || !avLockGroupId.trim()) return null;
    const gid = avLockGroupId.trim();
    const t1 = project.tracks?.track1 || [];
    const videos = t1.filter((c) => c && c.avLockGroupId === gid);
    if (videos.length !== 1) return null;
    if (getTrack1ClipLockGroup(videos[0]).length >= 2) return null;
    const audioItems = getAllManualAudioItems(project)
      .filter((it) => it.clip.avLockGroupId === gid)
      .map(({ trackKey, clip }) => ({ trackKey, clip }));
    if (audioItems.length < 1) return null;
    return { avLockGroupId: gid, videoClip: videos[0], audioItems };
  }

  function getAvLockGroup(clip, project = state.project) {
    if (!clip || typeof clip.avLockGroupId !== 'string' || !clip.avLockGroupId.trim()) return null;
    return getAvLockGroupById(clip.avLockGroupId, project);
  }

  function hasAvLockGroup(clip, project = state.project) {
    return Boolean(getAvLockGroup(clip, project));
  }

  function getAvSelectionInfo(t1Ids = null, audioIds = null) {
    const t1 = state.project?.tracks?.track1 || [];
    const resolvedT1Ids = Array.isArray(t1Ids) ? t1Ids : getSelectedTrack1ClipIds();
    const t1Set = new Set(resolvedT1Ids);
    const videoClips = t1.filter((c) => c && t1Set.has(c.id));
    const resolvedAudioIds = Array.isArray(audioIds) ? audioIds : getSelectedAudioClipIds();
    const audioItems = getAudioSelectionInfo(resolvedAudioIds).items;
    let singleAvGroupId = null;
    if (videoClips.length === 1 && audioItems.length >= 1) {
      const grp = getAvLockGroup(videoClips[0]);
      if (grp && grp.audioItems.length === audioItems.length) {
        const grpAudioIds = new Set(grp.audioItems.map((it) => it.clip.id));
        if (audioItems.every((it) => grpAudioIds.has(it.clip.id))) {
          singleAvGroupId = grp.avLockGroupId;
        }
      }
    }
    const videoHasMultiVideoLock =
      videoClips.length === 1 && getTrack1ClipLockGroup(videoClips[0]).length >= 2;
    const isCrossTrack = videoClips.length > 0 && audioItems.length > 0;
    const canLockAv =
      videoClips.length === 1 &&
      audioItems.length >= 1 &&
      !videoHasMultiVideoLock &&
      !singleAvGroupId;
    return {
      videoClips,
      audioItems,
      singleAvGroupId,
      videoHasMultiVideoLock,
      isCrossTrack,
      canLockAv,
    };
  }

  function snapshotAvLockGroup(avGroup) {
    if (!avGroup || !avGroup.videoClip) return null;
    const v = avGroup.videoClip;
    const origVStart = Math.round(v.timelineStartFrame || 0);
    const origVDur = getClipDurationFrames(v, 'track1');
    return {
      avLockGroupId: avGroup.avLockGroupId,
      videoClip: v,
      origVStart,
      origVDur,
      origVEnd: origVStart + origVDur,
      origVIn: v.inFrame,
      origVOut: v.outFrame,
      vSpeed: Number(v.speed) > 0 ? Number(v.speed) : 1,
      vReversed: Boolean(v.reversed),
      audioItems: avGroup.audioItems.map((it) => {
        const a = it.clip;
        const src = getSourceById(a.sourceId);
        const origStart = Math.round(a.timelineStartFrame || 0);
        const origDur = getClipDurationFrames(a, it.trackKey);
        return {
          trackKey: it.trackKey,
          clip: a,
          origStart,
          origIn: Math.round(a.inFrame || 0),
          origOut: Math.max(Math.round(a.inFrame || 0) + 1, Math.round(a.outFrame || 1)),
          origDur,
          origEnd: origStart + origDur,
          speed: Number(a.speed) > 0 ? Number(a.speed) : 1,
          maxSourceFrames: Math.max(2, Number(src?.totalFrames) || Math.round(a.outFrame || 2)),
        };
      }),
    };
  }

  function computeAvTrimMaxInwardFrames(avSnap, side) {
    if (!avSnap || !Array.isArray(avSnap.audioItems) || avSnap.audioItems.length === 0) {
      return Infinity;
    }
    let maxInward = Infinity;
    for (const item of avSnap.audioItems) {
      let cap = Infinity;
      if (side === 'left') {
        if (item.origEnd <= avSnap.origVStart) {
          cap = Infinity;
        } else if (item.origStart >= avSnap.origVStart) {
          cap = Math.max(0, item.origEnd - 1 - avSnap.origVStart);
        } else {
          cap = Math.max(0, item.origDur - 1);
        }
      } else {
        if (item.origStart >= avSnap.origVEnd) {
          cap = Infinity;
        } else if (item.origEnd <= avSnap.origVEnd) {
          cap = Math.max(0, avSnap.origVEnd - (item.origStart + 1));
        } else {
          cap = Math.max(0, item.origDur - 1);
        }
      }
      if (cap < maxInward) maxInward = cap;
    }
    return maxInward;
  }

  function applyAvLockGroupTrimFromSnapshot(avSnap, side, deltaTimelineFrames) {
    if (!avSnap || !Array.isArray(avSnap.audioItems)) return;
    const delta = Math.round(deltaTimelineFrames || 0);
    const { origVStart, origVEnd } = avSnap;

    for (const item of avSnap.audioItems) {
      const { clip: a, origStart, origIn, origOut, origEnd, speed, maxSourceFrames } = item;
      if (delta === 0) {
        a.timelineStartFrame = origStart;
        a.inFrame = origIn;
        a.outFrame = origOut;
        continue;
      }

      if (side === 'left') {
        if (delta > 0) {
          const origCutLeft = origVStart + delta;
          if (origEnd <= origVStart || origStart >= origCutLeft) {
            a.timelineStartFrame = Math.max(0, origStart - delta);
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else if (origStart >= origVStart && origStart < origCutLeft) {
            const trimAmt = origCutLeft - origStart;
            a.inFrame = Math.min(origOut - 1, origIn + Math.round(trimAmt * speed));
            a.timelineStartFrame = origVStart;
            a.outFrame = origOut;
          } else {
            a.inFrame = Math.min(origOut - 1, origIn + Math.round(delta * speed));
            a.timelineStartFrame = origStart;
            a.outFrame = origOut;
          }
        } else {
          const ext = -delta;
          if (origEnd <= origVStart || origStart > origVStart) {
            a.timelineStartFrame = origStart + ext;
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else {
            const availExt = Math.min(ext, Math.floor(origIn / speed));
            a.inFrame = Math.max(0, origIn - Math.round(availExt * speed));
            a.timelineStartFrame = origStart + (ext - availExt);
            a.outFrame = origOut;
          }
        }
      } else {
        if (delta < 0) {
          const cutAmt = -delta;
          const newVEnd = origVEnd - cutAmt;
          if (origStart >= origVEnd) {
            a.timelineStartFrame = Math.max(0, origStart - cutAmt);
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else if (origEnd <= newVEnd) {
            a.timelineStartFrame = origStart;
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else if (origEnd <= origVEnd && origEnd > newVEnd) {
            const newDur = Math.max(1, newVEnd - origStart);
            a.outFrame = Math.max(origIn + 1, Math.min(maxSourceFrames, origIn + Math.round(newDur * speed)));
            a.timelineStartFrame = origStart;
            a.inFrame = origIn;
          } else {
            a.outFrame = Math.max(origIn + 1, Math.min(maxSourceFrames, origOut - Math.round(cutAmt * speed)));
            a.timelineStartFrame = origStart;
            a.inFrame = origIn;
          }
        } else {
          const ext = delta;
          if (origStart >= origVEnd) {
            a.timelineStartFrame = origStart + ext;
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else if (origEnd < origVEnd) {
            a.timelineStartFrame = origStart;
            a.inFrame = origIn;
            a.outFrame = origOut;
          } else {
            a.outFrame = Math.min(maxSourceFrames, origOut + Math.round(ext * speed));
            a.timelineStartFrame = origStart;
            a.inFrame = origIn;
          }
        }
      }
    }
  }

  function getSelectedAudioClipIds() {
    if (!state.project) return [];
    const ordered = getAllManualAudioItems();
    const validSet = new Set(ordered.map((it) => it.clip.id));
    const raw = Array.isArray(state.selectedAudioClipIds)
      ? state.selectedAudioClipIds.filter((id) => validSet.has(id))
      : [];
    if (raw.length > 0) {
      const rawSet = new Set(raw);
      return ordered.filter((it) => rawSet.has(it.clip.id)).map((it) => it.clip.id);
    }
    if (
      state.selectedClip &&
      MANUAL_AUDIO_TRACK_KEYS.includes(state.selectedClip.trackKey) &&
      validSet.has(state.selectedClip.clipId)
    ) {
      const found = findManualAudioClipById(state.selectedClip.clipId);
      const avGrp = found ? getAvLockGroup(found.clip) : null;
      if (avGrp) return avGrp.audioItems.map((it) => it.clip.id);
      const grp = found ? getAudioClipLockGroup(found.clip) : [];
      return grp.length >= 2 ? grp.map((it) => it.clip.id) : found ? [found.clip.id] : [];
    }
    return [];
  }

  function getAudioSelectionInfo(clipIds = null) {
    const ordered = getAllManualAudioItems();
    const idSet = new Set(Array.isArray(clipIds) ? clipIds : getSelectedAudioClipIds());
    const items = [];
    for (const it of ordered) {
      if (idSet.has(it.clip.id)) {
        items.push({ trackKey: it.trackKey, clip: it.clip });
      }
    }
    const trackKeySet = new Set(items.map((it) => it.trackKey));
    const trackKeys = MANUAL_AUDIO_TRACK_KEYS.filter((tk) => trackKeySet.has(tk));
    const targetTrackKey = trackKeys.length > 0 ? trackKeys[0] : 'track2';
    const firstGid = items[0]?.clip?.lockGroupId || null;
    const allSameGroup =
      Boolean(firstGid) && items.length >= 2 && items.every((it) => it.clip.lockGroupId === firstGid);
    const fullGroup = allSameGroup ? getAudioLockGroupItems(firstGid) : [];
    const singleLockGroupId = allSameGroup && fullGroup.length === items.length ? firstGid : null;
    let minStart = items.length > 0 ? Infinity : 0;
    let maxEnd = 0;
    for (const it of items) {
      const s = it.clip.timelineStartFrame || 0;
      const e = s + getClipDurationFrames(it.clip, it.trackKey);
      if (s < minStart) minStart = s;
      if (e > maxEnd) maxEnd = e;
    }
    return {
      items,
      clips: items.map((it) => it.clip),
      ids: items.map((it) => it.clip.id),
      trackKeys,
      targetTrackKey,
      allSameGroup,
      singleLockGroupId,
      canLock: items.length >= 2 && !singleLockGroupId,
      minStart,
      maxEnd,
    };
  }

  function selectAudioClipOrGroup(trackKey, clipId, { additive = false, range = false, toggle = false } = {}) {
    if (!state.project) return;
    if (!MANUAL_AUDIO_TRACK_KEYS.includes(trackKey)) {
      if (additive || range || toggle) {
        showToast('A0 audio follows video clips on V1. Select clips on A1–A3 to lock audio together.', 'warn');
        return;
      }
      const t0 = state.project.tracks?.track0 || [];
      const clip0 = t0.find((c) => c && c.id === clipId);
      if (!clip0) return;
      state.selectedFilterId = null;
      state.selectedTextId = null;
      Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
      state.selectedTrack1ClipIds = [];
      state.selectedAudioClipIds = [];
      state.selectedClip = { trackKey: 'track0', clipId: clip0.id };
      syncTrack1SelectionClasses();
      renderInspector();
      return;
    }

    const found = findManualAudioClipById(clipId);
    if (!found) return;
    state.selectedFilterId = null;
    state.selectedTextId = null;
    Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
    if (!additive && !range) {
      state.selectedTrack1ClipIds = [];
    }

    const ordered = getAllManualAudioItems();
    const clickedAvGrp = getAvLockGroup(found.clip);
    const clickedGrp = clickedAvGrp ? [] : getAudioClipLockGroup(found.clip);
    const unitItems = clickedAvGrp
      ? clickedAvGrp.audioItems
      : clickedGrp.length >= 2
        ? clickedGrp
        : [{ trackKey: found.trackKey, clip: found.clip }];
    const unitIds = unitItems.map((it) => it.clip.id);

    if (!additive && !range) {
      if (clickedAvGrp) {
        state.selectedTrack1ClipIds = [clickedAvGrp.videoClip.id];
      }
      state.selectedAudioClipIds = unitIds;
      state.selectedClip = { trackKey: found.trackKey, clipId: found.clip.id };
    } else if (range) {
      state.selectedTrack1ClipIds = [];
      const currentIds = getSelectedAudioClipIds();
      const anchorId =
        state.selectedClip && MANUAL_AUDIO_TRACK_KEYS.includes(state.selectedClip.trackKey)
          ? state.selectedClip.clipId
          : currentIds[0] || found.clip.id;
      const aIdx = ordered.findIndex((it) => it.clip.id === anchorId);
      const bIdx = ordered.findIndex((it) => it.clip.id === found.clip.id);
      const lo = aIdx === -1 ? bIdx : Math.min(aIdx, bIdx);
      const hi = aIdx === -1 ? bIdx : Math.max(aIdx, bIdx);
      const nextSet = new Set(currentIds);
      for (let idx = lo; idx <= hi; idx += 1) {
        const it = ordered[idx];
        const grp = getAudioClipLockGroup(it.clip);
        if (grp.length >= 2) {
          for (const g of grp) nextSet.add(g.clip.id);
        } else {
          nextSet.add(it.clip.id);
        }
      }
      state.selectedAudioClipIds = ordered.filter((it) => nextSet.has(it.clip.id)).map((it) => it.clip.id);
      state.selectedClip = { trackKey: found.trackKey, clipId: found.clip.id };
    } else {
      const currentT1Ids = Array.isArray(state.selectedTrack1ClipIds)
        ? state.selectedTrack1ClipIds.slice()
        : [];
      const currentSet = new Set(getSelectedAudioClipIds());
      const allUnitSelected = unitIds.every((id) => currentSet.has(id));
      if (toggle && allUnitSelected) {
        for (const id of unitIds) currentSet.delete(id);
        if (clickedAvGrp) {
          state.selectedTrack1ClipIds = currentT1Ids.filter((id) => id !== clickedAvGrp.videoClip.id);
        }
      } else {
        for (const id of unitIds) currentSet.add(id);
        if (clickedAvGrp && !currentT1Ids.includes(clickedAvGrp.videoClip.id)) {
          state.selectedTrack1ClipIds = [...currentT1Ids, clickedAvGrp.videoClip.id];
        }
      }
      const nextItems = ordered.filter((it) => currentSet.has(it.clip.id));
      state.selectedAudioClipIds = nextItems.map((it) => it.clip.id);
      if (nextItems.length === 0 && state.selectedTrack1ClipIds.length === 0) {
        state.selectedClip = null;
      } else if (nextItems.length === 0 && state.selectedTrack1ClipIds.length > 0) {
        state.selectedClip = { trackKey: 'track1', clipId: state.selectedTrack1ClipIds[0] };
      } else if (!toggle || !allUnitSelected) {
        state.selectedClip = { trackKey: found.trackKey, clipId: found.clip.id };
      } else if (!state.selectedClip || !currentSet.has(state.selectedClip.clipId)) {
        state.selectedClip = { trackKey: nextItems[0].trackKey, clipId: nextItems[0].clip.id };
      }
    }

    syncTrack1SelectionClasses();
    renderInspector();
  }

  function lockSelectedAudioClips(clipIds = null) {
    if (!state.project) return null;
    const info = getAudioSelectionInfo(clipIds);
    if (info.items.length < 2) {
      showToast('Select at least 2 audio clips across A1–A3 (Cmd/Ctrl+Click) to lock together.', 'warn');
      return null;
    }
    if (info.items.some((it) => hasAvLockGroup(it.clip))) {
      showToast('Unlock the Video + Audio group first before creating an audio-only lock group.', 'warn');
      return null;
    }
    if (info.singleLockGroupId) {
      showToast('Selected audio clips are already locked together.', 'info');
      return info.singleLockGroupId;
    }

    closeAudioClipContextMenu();
    pushUndoState();

    const targetTrackKey = info.targetTrackKey;
    if (!Array.isArray(state.project.tracks[targetTrackKey])) {
      state.project.tracks[targetTrackKey] = [];
    }
    const newGroupId = makeLockGroupId();
    const moveClipSet = new Set(
      info.items.filter((it) => it.trackKey !== targetTrackKey).map((it) => it.clip)
    );
    const movedFromOtherLanes = moveClipSet.size > 0;

    if (movedFromOtherLanes) {
      for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
        if (tk === targetTrackKey || !Array.isArray(projectTrackList(tk))) continue;
        state.project.tracks[tk] = state.project.tracks[tk].filter((c) => !moveClipSet.has(c));
      }
      const existingTargetSet = new Set(state.project.tracks[targetTrackKey]);
      for (const it of info.items) {
        if (it.trackKey !== targetTrackKey && !existingTargetSet.has(it.clip)) {
          state.project.tracks[targetTrackKey].push(it.clip);
          existingTargetSet.add(it.clip);
        }
      }
    }

    for (const it of info.items) {
      it.clip.lockGroupId = newGroupId;
    }
    sanitizeAudioLockGroups();
    if (Array.isArray(state.project.tracks[targetTrackKey])) {
      state.project.tracks[targetTrackKey].sort(
        (a, b) =>
          (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      );
    }

    const updatedGroup = getAudioLockGroupItems(newGroupId);
    state.selectedFilterId = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = updatedGroup.map((it) => it.clip.id);
    state.selectedClip =
      updatedGroup.length > 0
        ? { trackKey: updatedGroup[0].trackKey, clipId: updatedGroup[0].clip.id }
        : null;

    renderTimelineAndInspector();
    syncAudioPool();
    scheduleAutoSave();
    showToast(
      movedFromOtherLanes
        ? `Locked ${info.items.length} audio clips onto ${getTrackShortBadge(targetTrackKey)}.`
        : `Locked ${info.items.length} audio clips together on ${getTrackShortBadge(targetTrackKey)}.`,
      'success'
    );
    return newGroupId;
  }

  function projectTrackList(tk) {
    return state.project?.tracks?.[tk] || null;
  }

  async function mergeLockedAudioGroup({ lockGroupId = null, avLockGroupId = null } = {}) {
    if (!state.project || state.mergingLockedAudio) return null;
    const cleanLockId = typeof lockGroupId === 'string' ? lockGroupId.trim() : '';
    const cleanAvId = typeof avLockGroupId === 'string' ? avLockGroupId.trim() : '';
    if (!cleanLockId && !cleanAvId) return null;

    const targetItems = [];
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      for (const c of state.project.tracks?.[tk] || []) {
        if (!c) continue;
        if (cleanLockId && String(c.lockGroupId || '').trim() === cleanLockId) targetItems.push(c);
        else if (cleanAvId && String(c.avLockGroupId || '').trim() === cleanAvId) targetItems.push(c);
      }
    }
    if (targetItems.length < 2) {
      showToast('Select at least 2 locked audio clips to merge.', 'warn');
      return null;
    }

    state.mergingLockedAudio = true;
    closeAudioClipContextMenu();
    showToast(`Merging ${targetItems.length} locked audio clips into 1 file...`, 'info');
    try {
      await flushProjectSaveNow();
      const payload = cleanLockId ? { lockGroupId: cleanLockId } : { avLockGroupId: cleanAvId };
      const data = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/audio/merge-locked`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!data || !data.source) {
        throw new Error('Server did not return merged audio source.');
      }

      if (!Array.isArray(state.project.sources)) state.project.sources = [];
      if (!state.project.sources.some((s) => s && s.id === data.source.id)) {
        state.project.sources.push(data.source);
      }

      pushUndoState();
      const removeIds = new Set(Array.isArray(data.replacedClipIds) ? data.replacedClipIds : targetItems.map((c) => c.id));
      for (const cid of removeIds) {
        silenceClipAudio(cid);
      }
      for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
        if (!Array.isArray(state.project.tracks[tk])) continue;
        state.project.tracks[tk] = state.project.tracks[tk].filter((c) => c && !removeIds.has(c.id));
      }

      const targetTk = MANUAL_AUDIO_TRACK_KEYS.includes(data.targetTrackKey) ? data.targetTrackKey : 'track2';
      if (!Array.isArray(state.project.tracks[targetTk])) state.project.tracks[targetTk] = [];
      const durFrames = Math.max(1, Number(data.durationFrames) || Number(data.source.totalFrames) || 1);
      const maxSrcFrames = Math.max(durFrames, Number(data.source.totalFrames) || durFrames);
      const newClip = {
        id: makeClipId(),
        sourceId: data.source.id,
        inFrame: 0,
        outFrame: Math.min(maxSrcFrames, durFrames),
        timelineStartFrame: Math.max(0, Math.round(Number(data.timelineStartFrame) || 0)),
        volume: 1.0,
        speed: 1.0,
        reversed: false,
        mirrored: false,
        fadeInSec: 0,
        fadeOutSec: 0,
        muted: false,
        ...(data.avLockGroupId ? { avLockGroupId: data.avLockGroupId } : {}),
      };
      state.project.tracks[targetTk].push(newClip);
      state.project.tracks[targetTk].sort(
        (a, b) =>
          (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      );
      sanitizeAudioLockGroups();
      sanitizeAvLockGroups();

      state.selectedFilterId = null;
      state.selectedTextId = null;
      state.selectedTrack1ClipIds = [];
      state.selectedAudioClipIds = [newClip.id];
      state.selectedClip = { trackKey: targetTk, clipId: newClip.id };

      renderSourcesList();
      renderTimelineAndInspector();
      syncAudioPool();
      syncPreviewAtCurrentFrame();
      state.isDirty = true;
      await flushProjectSaveNow();
      showToast(`Merged ${removeIds.size} clips into "${data.source.name}"`, 'success');
      return newClip;
    } catch (err) {
      showToast(err.message || 'Failed to merge locked audio clips.', 'error');
      return null;
    } finally {
      state.mergingLockedAudio = false;
    }
  }

  function unlockAudioGroup(lockGroupId) {
    if (!state.project || typeof lockGroupId !== 'string' || !lockGroupId.trim()) return false;
    const groupItems = getAudioLockGroupItems(lockGroupId);
    if (groupItems.length === 0) return false;

    closeAudioClipContextMenu();
    pushUndoState();
    for (const it of groupItems) {
      delete it.clip.lockGroupId;
    }
    sanitizeAudioLockGroups();

    state.selectedFilterId = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = groupItems.map((it) => it.clip.id);
    state.selectedClip = { trackKey: groupItems[0].trackKey, clipId: groupItems[0].clip.id };

    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast(`Unlocked ${groupItems.length} audio clips.`, 'info');
    return true;
  }

  function duplicateAudioClips(clipIdOrIds = null, { asNewLockGroup = false } = {}) {
    if (!state.project) return [];
    let ids = [];
    if (Array.isArray(clipIdOrIds)) {
      ids = clipIdOrIds.filter(Boolean);
    } else if (typeof clipIdOrIds === 'string' && clipIdOrIds) {
      const found = findManualAudioClipById(clipIdOrIds);
      if (found) {
        const grp = getAudioClipLockGroup(found.clip);
        ids = grp.length >= 2 ? grp.map((it) => it.clip.id) : [found.clip.id];
      }
    } else {
      ids = getSelectedAudioClipIds();
    }

    const info = getAudioSelectionInfo(ids);
    if (info.items.length === 0) return [];

    closeAudioClipContextMenu();
    pushUndoState();

    const shouldLock = (asNewLockGroup || Boolean(info.singleLockGroupId)) && info.items.length >= 2;
    const newGroupId = shouldLock ? makeLockGroupId() : null;
    const spanLen = Math.max(1, info.maxEnd - info.minStart);
    const clonedItems = [];

    for (const it of info.items) {
      const targetTk = newGroupId ? info.targetTrackKey : it.trackKey;
      if (!Array.isArray(state.project.tracks[targetTk])) {
        state.project.tracks[targetTk] = [];
      }
      const clone = {
        ...it.clip,
        ...(Array.isArray(it.clip.beatTimesSec) ? { beatTimesSec: it.clip.beatTimesSec.slice() } : {}),
        id: makeClipId(),
        timelineStartFrame: Math.max(0, Math.round((it.clip.timelineStartFrame || 0) + spanLen)),
      };
      if (newGroupId) {
        clone.lockGroupId = newGroupId;
      } else {
        delete clone.lockGroupId;
      }
      state.project.tracks[targetTk].push(clone);
      clonedItems.push({ trackKey: targetTk, clip: clone });
    }

    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      if (!Array.isArray(state.project.tracks[tk])) continue;
      state.project.tracks[tk].sort(
        (a, b) =>
          (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      );
    }

    state.selectedFilterId = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = clonedItems.map((it) => it.clip.id);
    state.selectedClip = { trackKey: clonedItems[0].trackKey, clipId: clonedItems[0].clip.id };

    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (newGroupId) {
      showToast(`Duplicated locked audio group (${clonedItems.length} clips).`, 'success');
    } else if (clonedItems.length > 1) {
      showToast(`Duplicated ${clonedItems.length} audio clips.`, 'success');
    } else {
      showToast('Duplicated audio clip.', 'success');
    }
    return clonedItems.map((it) => it.clip);
  }

  function silenceClipAudio(clipId) {
    if (!clipId) return;
    stopReversedAudioSource(clipId);
    const entry = state.audioNodePool.get(clipId);
    if (entry) {
      if (!entry.audioEl.paused) entry.audioEl.pause();
      entry.lastGain = 0;
      if (state.audioCtx) entry.gainNode.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.01);
    }
  }

  function deleteManualAudioClips(clipIdOrIds = null) {
    if (!state.project) return false;
    let rawIds = [];
    if (Array.isArray(clipIdOrIds)) rawIds = clipIdOrIds.filter(Boolean);
    else if (typeof clipIdOrIds === 'string' && clipIdOrIds) rawIds = [clipIdOrIds];
    else rawIds = getSelectedAudioClipIds();

    const info = getAudioSelectionInfo(rawIds);
    if (info.items.length === 0) return false;

    const idSet = new Set(info.ids);
    const isLockedGroup = Boolean(info.singleLockGroupId);
    closeAudioClipContextMenu();
    pushUndoState();

    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      if (!Array.isArray(state.project.tracks[tk])) continue;
      state.project.tracks[tk] = state.project.tracks[tk].filter((c) => !idSet.has(c.id));
    }
    for (const id of idSet) {
      silenceClipAudio(id);
    }
    sanitizeAudioLockGroups();

    state.selectedAudioClipIds = [];
    if (state.selectedClip && MANUAL_AUDIO_TRACK_KEYS.includes(state.selectedClip.trackKey)) {
      if (idSet.has(state.selectedClip.clipId)) {
        state.selectedClip = null;
      }
    }

    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (info.items.length > 1) {
      showToast(
        `Deleted ${isLockedGroup ? 'locked audio group' : 'selected audio clips'} (${info.items.length} clips).`,
        'info'
      );
    } else {
      showToast('Deleted audio clip.', 'info');
    }
    return true;
  }

  function getLockGroupClips(lockGroupId) {
    if (!state.project || typeof lockGroupId !== 'string' || !lockGroupId.trim()) return [];
    const gid = lockGroupId.trim();
    const t1 = state.project.tracks?.track1 || [];
    const clips = t1.filter((c) => c && c.lockGroupId === gid);
    return clips.length >= 2 ? clips : [];
  }

  function getTrack1ClipLockGroup(clip) {
    if (!clip || typeof clip.lockGroupId !== 'string' || !clip.lockGroupId.trim()) return [];
    return getLockGroupClips(clip.lockGroupId);
  }

  function getActiveTrack1TargetClips(clipOrNull = null) {
    let baseClip = clipOrNull;
    if (!baseClip) {
      const sel = getSelectedClipObj();
      if (!sel || sel.trackKey !== 'track1') return [];
      baseClip = sel.clip;
    }
    if (!baseClip) return [];
    const grp = getTrack1ClipLockGroup(baseClip);
    return grp.length >= 2 ? grp : [baseClip];
  }

  function getSelectedTrack1ClipIds() {
    if (!state.project) return [];
    const t1 = state.project.tracks?.track1 || [];
    const validSet = new Set(t1.map((c) => c.id));
    const raw = Array.isArray(state.selectedTrack1ClipIds)
      ? state.selectedTrack1ClipIds.filter((id) => validSet.has(id))
      : [];
    if (raw.length > 0) {
      const rawSet = new Set(raw);
      return t1.filter((c) => rawSet.has(c.id)).map((c) => c.id);
    }
    if (state.selectedClip?.trackKey === 'track1' && validSet.has(state.selectedClip.clipId)) {
      const clip = t1.find((c) => c.id === state.selectedClip.clipId);
      const grp = getTrack1ClipLockGroup(clip);
      return grp.length >= 2 ? grp.map((c) => c.id) : clip ? [clip.id] : [];
    }
    return [];
  }

  function getContiguousSelectionInfo(clipIds = null) {
    const t1 = state.project?.tracks?.track1 || [];
    const idSet = new Set(Array.isArray(clipIds) ? clipIds : getSelectedTrack1ClipIds());
    const indices = [];
    const clips = [];
    for (let i = 0; i < t1.length; i += 1) {
      if (idSet.has(t1[i].id)) {
        indices.push(i);
        clips.push(t1[i]);
      }
    }
    const isContiguous =
      indices.length >= 2 && indices.every((v, idx) => idx === 0 || v === indices[idx - 1] + 1);
    const firstGid = clips[0]?.lockGroupId || null;
    const allSameGroup = Boolean(firstGid) && clips.length >= 2 && clips.every((c) => c.lockGroupId === firstGid);
    const fullGroup = allSameGroup ? getLockGroupClips(firstGid) : [];
    const singleLockGroupId = allSameGroup && fullGroup.length === clips.length ? firstGid : null;
    return {
      clips,
      indices,
      startIdx: indices.length > 0 ? indices[0] : -1,
      endIdx: indices.length > 0 ? indices[indices.length - 1] : -1,
      isContiguous,
      singleLockGroupId,
    };
  }

  function syncTrack1SelectionClasses() {
    const t1SelIds = new Set(getSelectedTrack1ClipIds());
    const audioSelIds = new Set(getSelectedAudioClipIds());
    const activeClip = state.selectedClip;
    const isCrossTrackUnlocked =
      t1SelIds.size > 0 &&
      audioSelIds.size > 0 &&
      !getAvSelectionInfo(Array.from(t1SelIds), Array.from(audioSelIds)).singleAvGroupId;
    const isT1MultiUnlocked =
      isCrossTrackUnlocked ||
      (t1SelIds.size >= 2 && !getContiguousSelectionInfo(Array.from(t1SelIds)).singleLockGroupId);
    const isAudioMultiUnlocked =
      isCrossTrackUnlocked ||
      (audioSelIds.size >= 2 && !getAudioSelectionInfo(Array.from(audioSelIds)).singleLockGroupId);
    const activeAudioGroupIds = new Set();
    for (const id of audioSelIds) {
      const found = findManualAudioClipById(id);
      if (found?.clip?.lockGroupId && getAudioClipLockGroup(found.clip).length >= 2) {
        activeAudioGroupIds.add(found.clip.lockGroupId);
      }
    }
    Array.from(document.querySelectorAll('.tl-clip')).forEach((node) => {
      node.classList.remove('selected', 'multi-selected');
      const cid = node.dataset?.clipId;
      if (!cid) return;
      const isA0 = node.classList.contains('a0');
      const isManualAudio =
        node.classList.contains('a1') ||
        node.classList.contains('a2') ||
        node.classList.contains('a3');
      if (isA0) {
        if (activeClip && activeClip.trackKey === 'track0' && activeClip.clipId === cid) {
          node.classList.add('selected');
        }
        return;
      }
      if (isManualAudio) {
        if (audioSelIds.has(cid)) {
          node.classList.add('selected');
          if (isAudioMultiUnlocked && !node.classList.contains('locked-member')) {
            node.classList.add('multi-selected');
          }
        }
        return;
      }
      if (t1SelIds.has(cid)) {
        node.classList.add('selected');
        if (isT1MultiUnlocked && !node.classList.contains('av-locked-member')) {
          node.classList.add('multi-selected');
        }
      }
    });
    Array.from(document.querySelectorAll('.tl-audio-lock-span')).forEach((spanEl) => {
      spanEl.classList.toggle('selected', activeAudioGroupIds.has(spanEl.dataset?.lockGroupId));
    });
  }

  function selectTrack1ClipOrGroup(clip) {
    state.selectedFilterId = null;
    state.selectedTextId = null;
    Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
    Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
    if (!clip) {
      state.selectedClip = null;
      state.selectedTrack1ClipIds = [];
      state.selectedAudioClipIds = [];
      return;
    }
    const avGrp = getAvLockGroup(clip);
    if (avGrp) {
      state.selectedClip = { trackKey: 'track1', clipId: avGrp.videoClip.id };
      state.selectedTrack1ClipIds = [avGrp.videoClip.id];
      state.selectedAudioClipIds = avGrp.audioItems.map((it) => it.clip.id);
      return;
    }
    state.selectedAudioClipIds = [];
    const grp = getTrack1ClipLockGroup(clip);
    if (grp.length >= 2) {
      state.selectedClip = { trackKey: 'track1', clipId: grp[0].id };
      state.selectedTrack1ClipIds = grp.map((c) => c.id);
    } else {
      state.selectedClip = { trackKey: 'track1', clipId: clip.id };
      state.selectedTrack1ClipIds = [clip.id];
    }
  }

  function getTrack1BoundarySafeInsertIndex(rawInsertIndex) {
    const t1 = state.project?.tracks?.track1 || [];
    if (rawInsertIndex <= 0 || rawInsertIndex >= t1.length) return rawInsertIndex;
    const prev = t1[rawInsertIndex - 1];
    const next = t1[rawInsertIndex];
    if (prev?.lockGroupId && prev.lockGroupId === next?.lockGroupId) {
      const gid = prev.lockGroupId;
      let firstIdx = rawInsertIndex - 1;
      while (firstIdx > 0 && t1[firstIdx - 1]?.lockGroupId === gid) firstIdx -= 1;
      let lastIdx = rawInsertIndex;
      while (lastIdx < t1.length - 1 && t1[lastIdx + 1]?.lockGroupId === gid) lastIdx += 1;
      return rawInsertIndex - firstIdx <= lastIdx + 1 - rawInsertIndex ? firstIdx : lastIdx + 1;
    }
    return rawInsertIndex;
  }

  function lockSelectedTrack1Clips() {
    if (!state.project) return false;
    const info = getContiguousSelectionInfo(getSelectedTrack1ClipIds());
    if (info.clips.length < 2 || !info.isContiguous) {
      showToast('Select 2 or more adjacent video clips to lock them together.', 'warn');
      return false;
    }
    if (info.singleLockGroupId) {
      return false;
    }
    closeTransitionPopover();
    closeVideoClipContextMenu();
    pushUndoState();
    const gid = makeLockGroupId();
    for (const c of info.clips) {
      c.lockGroupId = gid;
    }
    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: info.clips[0].id };
    state.selectedTrack1ClipIds = info.clips.map((c) => c.id);
    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast(`Locked ${info.clips.length} video clips into one group.`, 'success');
    return true;
  }

  function unlockTrack1Group(lockGroupId, focusClipId = null) {
    if (!state.project) return false;
    const grp = getLockGroupClips(lockGroupId);
    if (grp.length === 0) return false;
    closeTransitionPopover();
    closeVideoClipContextMenu();
    pushUndoState();
    for (const c of grp) {
      delete c.lockGroupId;
    }
    const targetId = focusClipId && grp.some((c) => c.id === focusClipId) ? focusClipId : grp[0].id;
    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: targetId };
    state.selectedTrack1ClipIds = [targetId];
    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast('Unlocked video group.', 'info');
    return true;
  }

  function lockSelectedVideoAndAudio(t1Ids = null, audioIds = null) {
    if (!state.project) return null;
    const avSel = getAvSelectionInfo(t1Ids, audioIds);
    if (avSel.videoClips.length !== 1 || avSel.audioItems.length < 1) {
      showToast('Select 1 video clip and 1 or more audio clips (Cmd/Ctrl+Click) to lock together.', 'warn');
      return null;
    }
    if (avSel.videoHasMultiVideoLock) {
      showToast('Unlock the multi-video group first before locking a video clip with audio.', 'warn');
      return null;
    }
    if (avSel.singleAvGroupId) {
      return avSel.singleAvGroupId;
    }

    closeTransitionPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    pushUndoState();

    const videoClip = avSel.videoClips[0];
    const oldVideoAvGid = typeof videoClip.avLockGroupId === 'string' ? videoClip.avLockGroupId.trim() : '';
    if (oldVideoAvGid) {
      for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
        for (const c of state.project.tracks?.[tk] || []) {
          if (c && c.avLockGroupId === oldVideoAvGid) {
            delete c.avLockGroupId;
          }
        }
      }
    }

    const gid = makeAvLockGroupId();
    videoClip.avLockGroupId = gid;
    for (const it of avSel.audioItems) {
      it.clip.avLockGroupId = gid;
      delete it.clip.lockGroupId;
    }
    sanitizeAvLockGroups();
    sanitizeAudioLockGroups();

    const lockedGrp = getAvLockGroupById(gid);
    state.selectedFilterId = null;
    state.selectedTrack1ClipIds = lockedGrp ? [lockedGrp.videoClip.id] : [videoClip.id];
    state.selectedAudioClipIds = lockedGrp
      ? lockedGrp.audioItems.map((it) => it.clip.id)
      : avSel.audioItems.map((it) => it.clip.id);
    state.selectedClip = { trackKey: 'track1', clipId: videoClip.id };

    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast(`Locked video with ${state.selectedAudioClipIds.length} audio clip(s).`, 'success');
    return gid;
  }

  function unlockAvLockGroup(avLockGroupId, focusTarget = null) {
    if (!state.project || typeof avLockGroupId !== 'string' || !avLockGroupId.trim()) return false;
    const grp = getAvLockGroupById(avLockGroupId);
    if (!grp) return false;

    closeTransitionPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    pushUndoState();

    delete grp.videoClip.avLockGroupId;
    for (const it of grp.audioItems) {
      delete it.clip.avLockGroupId;
    }
    sanitizeAvLockGroups();

    state.selectedFilterId = null;
    if (focusTarget && focusTarget.trackKey && focusTarget.clipId) {
      state.selectedClip = { trackKey: focusTarget.trackKey, clipId: focusTarget.clipId };
      if (focusTarget.trackKey === 'track1') {
        state.selectedTrack1ClipIds = [focusTarget.clipId];
        state.selectedAudioClipIds = [];
      } else {
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [focusTarget.clipId];
      }
    } else {
      state.selectedClip = { trackKey: 'track1', clipId: grp.videoClip.id };
      state.selectedTrack1ClipIds = [grp.videoClip.id];
      state.selectedAudioClipIds = [];
    }

    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast('Unlocked Video + Audio group.', 'info');
    return true;
  }

  function duplicateAvLockGroup(avLockGroupId) {
    if (!state.project || typeof avLockGroupId !== 'string' || !avLockGroupId.trim()) return null;
    const grp = getAvLockGroupById(avLockGroupId);
    if (!grp) return null;
    const t1 = state.project.tracks?.track1 || [];
    const origIdx = t1.findIndex((c) => c && c.id === grp.videoClip.id);
    if (origIdx === -1) return null;

    const origV = grp.videoClip;
    const origVStart = Math.round(origV.timelineStartFrame || 0);
    const spanEnd = origVStart + getClipDurationFrames(origV, 'track1');
    const origNextClip = origIdx < t1.length - 1 ? t1[origIdx + 1] : null;
    const downstreamOldStart = origNextClip ? (origNextClip.timelineStartFrame || 0) : spanEnd;
    const beforeJunctions = snapshotValidJunctions();

    closeTransitionPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    pushUndoState();

    const newAvGid = makeAvLockGroupId();
    const clonedV = {
      ...origV,
      id: makeClipId(),
      avLockGroupId: newAvGid,
    };
    delete clonedV.lockGroupId;
    t1.splice(origIdx + 1, 0, clonedV);

    if (!Array.isArray(state.project.tracks.track0)) state.project.tracks.track0 = [];
    const origA0s = getLinkedA0Clips(origV.id);
    for (const origA0 of origA0s) {
      state.project.tracks.track0.push({
        ...origA0,
        ...(Array.isArray(origA0.beatTimesSec) ? { beatTimesSec: origA0.beatTimesSec.slice() } : {}),
        id: makeClipId(),
        linkedVideoClipId: clonedV.id,
      });
    }

    pruneInvalidTransitionsAndRestoreAudio(beforeJunctions);

    const cloneSpanStart = Math.round(clonedV.timelineStartFrame || 0);
    const cloneSpanEnd = cloneSpanStart + getClipDurationFrames(clonedV, 'track1');
    const insertedDuration = Math.max(0, cloneSpanEnd - cloneSpanStart);
    const downstreamShift = cloneSpanEnd - downstreamOldStart;

    if (insertedDuration !== 0) {
      shiftAudioFromSegmentStart(cloneSpanStart, insertedDuration);
    }

    const clonedAudios = [];
    for (const it of grp.audioItems) {
      if (!Array.isArray(state.project.tracks[it.trackKey])) {
        state.project.tracks[it.trackKey] = [];
      }
      const offset = Math.round(it.clip.timelineStartFrame || 0) - origVStart;
      const clonedA = {
        ...it.clip,
        ...(Array.isArray(it.clip.beatTimesSec) ? { beatTimesSec: it.clip.beatTimesSec.slice() } : {}),
        id: makeClipId(),
        timelineStartFrame: Math.max(0, Math.round(cloneSpanStart + offset)),
        avLockGroupId: newAvGid,
      };
      delete clonedA.lockGroupId;
      state.project.tracks[it.trackKey].push(clonedA);
      clonedAudios.push({ trackKey: it.trackKey, clip: clonedA });
    }
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      if (!Array.isArray(state.project.tracks[tk])) continue;
      state.project.tracks[tk].sort(
        (a, b) =>
          (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
          String(a.id || '').localeCompare(String(b.id || ''))
      );
    }

    // Clone overlapping FX filters onto duplicate video span and shift downstream FX filters
    const origFilters = Array.isArray(state.project.filters) ? state.project.filters : [];
    const nextFilters = [];
    for (const f of origFilters) {
      if (!f) continue;
      const fStart = Math.max(0, Math.round(f.startFrame || 0));
      const fDur = Math.max(1, Math.round(f.durationFrames || 1));
      const fEnd = fStart + fDur;
      const op = clampFilterOpacity(f.opacity);

      if (fEnd <= origVStart) {
        nextFilters.push(f);
      } else if (fStart >= spanEnd) {
        nextFilters.push({
          ...f,
          startFrame: Math.max(0, Math.round(fStart + downstreamShift)),
        });
      } else {
        const ovStart = Math.max(origVStart, fStart);
        const ovEnd = Math.min(spanEnd, fEnd);
        const ovDur = Math.max(1, ovEnd - ovStart);
        if (fEnd <= spanEnd) {
          nextFilters.push(f);
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(0, Math.round(cloneSpanStart + (ovStart - origVStart))),
            durationFrames: ovDur,
            opacity: op,
          });
        } else {
          nextFilters.push({
            ...f,
            durationFrames: Math.max(1, spanEnd - fStart),
          });
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(0, Math.round(cloneSpanStart + (ovStart - origVStart))),
            durationFrames: ovDur,
            opacity: op,
          });
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(cloneSpanEnd, Math.round(spanEnd + downstreamShift)),
            durationFrames: Math.max(1, fEnd - spanEnd),
            opacity: op,
          });
        }
      }
    }
    nextFilters.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames);
    state.project.filters = nextFilters;

    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: clonedV.id };
    state.selectedTrack1ClipIds = [clonedV.id];
    state.selectedAudioClipIds = clonedAudios.map((it) => it.clip.id);
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    showToast(`Duplicated locked Video + Audio (${1 + clonedAudios.length} clips).`, 'success');
    return { videoClip: clonedV, audioItems: clonedAudios };
  }

  function duplicateTrack1Clips(sourceClips, { asNewLockGroup = false } = {}) {
    if (!state.project || !Array.isArray(sourceClips) || sourceClips.length === 0) return [];
    const t1 = state.project.tracks?.track1 || [];
    const srcIds = new Set(sourceClips.map((c) => c.id));
    const indices = [];
    for (let i = 0; i < t1.length; i += 1) {
      if (srcIds.has(t1[i].id)) indices.push(i);
    }
    if (indices.length === 0) return [];
    const isContig = indices.every((v, idx) => idx === 0 || v === indices[idx - 1] + 1);
    if (!isContig) {
      showToast('Select adjacent clips to duplicate together.', 'warn');
      return [];
    }
    const startIdx = indices[0];
    const endIdx = indices[indices.length - 1];
    const orderedOrig = t1.slice(startIdx, endIdx + 1);

    const spanStart = orderedOrig[0].timelineStartFrame || 0;
    const lastOrig = orderedOrig[orderedOrig.length - 1];
    const spanEnd = (lastOrig.timelineStartFrame || 0) + getClipDurationFrames(lastOrig, 'track1');
    const origNextClip = endIdx < t1.length - 1 ? t1[endIdx + 1] : null;
    const downstreamOldStart = origNextClip ? (origNextClip.timelineStartFrame || 0) : spanEnd;
    const beforeJunctions = snapshotValidJunctions();

    closeTransitionPopover();
    closeVideoClipContextMenu();
    pushUndoState();

    const newGroupId = asNewLockGroup && orderedOrig.length >= 2 ? makeLockGroupId() : null;
    const oldToNewId = new Map();
    const clonedClips = orderedOrig.map((orig) => {
      const clone = {
        ...orig,
        id: makeClipId(),
      };
      if (newGroupId) {
        clone.lockGroupId = newGroupId;
      } else {
        delete clone.lockGroupId;
      }
      oldToNewId.set(orig.id, clone.id);
      return clone;
    });

    t1.splice(endIdx + 1, 0, ...clonedClips);

    // Clone internal transitions inside the duplicated slice
    const existingTrans = Array.isArray(state.project.transitions) ? state.project.transitions.slice() : [];
    for (const t of existingTrans) {
      if (oldToNewId.has(t.fromClipId) && oldToNewId.has(t.toClipId)) {
        state.project.transitions.push({
          ...t,
          fromClipId: oldToNewId.get(t.fromClipId),
          toClipId: oldToNewId.get(t.toClipId),
        });
      }
    }

    // Clone linked A0 audio clips for every duplicated video clip
    if (!Array.isArray(state.project.tracks.track0)) state.project.tracks.track0 = [];
    for (const orig of orderedOrig) {
      const origA0s = getLinkedA0Clips(orig.id);
      for (const origA0 of origA0s) {
        state.project.tracks.track0.push({
          ...origA0,
          ...(Array.isArray(origA0.beatTimesSec) ? { beatTimesSec: origA0.beatTimesSec.slice() } : {}),
          id: makeClipId(),
          linkedVideoClipId: oldToNewId.get(orig.id),
        });
      }
    }

    // Remove the broken seam transition (if any) & recompute exact frame coordinates
    pruneInvalidTransitionsAndRestoreAudio(beforeJunctions);

    const cloneSpanStart = clonedClips[0].timelineStartFrame || 0;
    const lastClone = clonedClips[clonedClips.length - 1];
    const cloneSpanEnd = (lastClone.timelineStartFrame || 0) + getClipDurationFrames(lastClone, 'track1');
    const insertedDuration = Math.max(0, cloneSpanEnd - cloneSpanStart);
    const downstreamShift = cloneSpanEnd - downstreamOldStart;

    if (insertedDuration !== 0) {
      shiftAudioFromSegmentStart(cloneSpanStart, insertedDuration);
    }

    // Clone overlapping FX filters onto the duplicate span and shift downstream FX filters
    const origFilters = Array.isArray(state.project.filters) ? state.project.filters : [];
    const nextFilters = [];
    for (const f of origFilters) {
      if (!f) continue;
      const fStart = Math.max(0, Math.round(f.startFrame || 0));
      const fDur = Math.max(1, Math.round(f.durationFrames || 1));
      const fEnd = fStart + fDur;
      const op = clampFilterOpacity(f.opacity);

      if (fEnd <= spanStart) {
        nextFilters.push(f);
      } else if (fStart >= spanEnd) {
        nextFilters.push({
          ...f,
          startFrame: Math.max(0, Math.round(fStart + downstreamShift)),
        });
      } else {
        const ovStart = Math.max(spanStart, fStart);
        const ovEnd = Math.min(spanEnd, fEnd);
        const ovDur = Math.max(1, ovEnd - ovStart);
        if (fEnd <= spanEnd) {
          nextFilters.push(f);
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(0, Math.round(cloneSpanStart + (ovStart - spanStart))),
            durationFrames: ovDur,
            opacity: op,
          });
        } else {
          nextFilters.push({
            ...f,
            durationFrames: Math.max(1, spanEnd - fStart),
          });
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(0, Math.round(cloneSpanStart + (ovStart - spanStart))),
            durationFrames: ovDur,
            opacity: op,
          });
          nextFilters.push({
            id: makeFilterId(),
            type: f.type,
            startFrame: Math.max(cloneSpanEnd, Math.round(spanEnd + downstreamShift)),
            durationFrames: Math.max(1, fEnd - spanEnd),
            opacity: op,
          });
        }
      }
    }
    nextFilters.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames);
    state.project.filters = nextFilters;

    state.selectedFilterId = null;
    state.selectedClip = { trackKey: 'track1', clipId: clonedClips[0].id };
    state.selectedTrack1ClipIds = clonedClips.map((c) => c.id);
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (newGroupId) {
      showToast(`Duplicated locked group (${clonedClips.length} clips).`, 'success');
    } else if (clonedClips.length > 1) {
      showToast(`Duplicated ${clonedClips.length} video clips.`, 'success');
    } else {
      showToast('Duplicated video clip.', 'success');
    }
    return clonedClips;
  }

  function getTrack1ClipSpans() {
    if (!state.project) return [];
    const t1 = state.project.tracks?.track1 || [];
    const spans = [];
    for (let i = 0; i < t1.length; i += 1) {
      const clip = t1[i];
      const startFrame = clip.timelineStartFrame || 0;
      const endFrame =
        i < t1.length - 1
          ? (t1[i + 1].timelineStartFrame || 0)
          : startFrame + getClipDurationFrames(clip, 'track1');
      spans.push({ clip, index: i, startFrame, endFrame });
    }
    return spans;
  }

  function findFreeManualAudioTrackForRange(startFrame, endFrame) {
    if (!state.project) return null;
    const s0 = Math.max(0, Math.round(startFrame || 0));
    const e0 = Math.max(s0 + 1, Math.round(endFrame || s0 + 1));
    for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
      const list = state.project.tracks?.[tk] || [];
      const overlaps = list.some((c) => {
        const cs = Math.max(0, Math.round(c.timelineStartFrame || 0));
        const ce = cs + getClipDurationFrames(c, tk);
        return cs < e0 && ce > s0;
      });
      if (!overlaps) return tk;
    }
    return null;
  }

  function getAudioClipsAttachedToVideoClip(videoClipId, { includeManual = true, includeLinkedA0 = true } = {}) {
    if (!state.project) return [];
    const span = getTrack1ClipSpans().find((s) => s.clip.id === videoClipId);
    if (!span) return [];
    const attached = [];
    if (includeLinkedA0) {
      for (const linkedA0 of getLinkedA0Clips(videoClipId)) {
        const aSrc = getSourceById(linkedA0.sourceId);
        const aStart = linkedA0.timelineStartFrame || 0;
        attached.push({
          trackKey: 'track0',
          trackBadge: getTrackShortBadge('track0'),
          trackLabel: getTrackDisplayLabel('track0'),
          clip: linkedA0,
          sourceName: aSrc ? aSrc.name : 'Auto A0 Audio',
          startFrame: aStart,
          offsetFrames: aStart - span.startFrame,
          isLinkedA0: true,
        });
      }
    }
    if (includeManual) {
      const seenManualIds = new Set();
      const avGrp = getAvLockGroup(span.clip);
      if (avGrp) {
        for (const it of avGrp.audioItems) {
          if (seenManualIds.has(it.clip.id)) continue;
          seenManualIds.add(it.clip.id);
          const gSrc = getSourceById(it.clip.sourceId);
          const gStart = it.clip.timelineStartFrame || 0;
          attached.push({
            trackKey: it.trackKey,
            trackBadge: getTrackShortBadge(it.trackKey),
            trackLabel: getTrackDisplayLabel(it.trackKey),
            clip: it.clip,
            sourceName: gSrc ? gSrc.name : 'Audio Clip',
            startFrame: gStart,
            offsetFrames: gStart - span.startFrame,
            isLinkedA0: false,
            isAvLocked: true,
          });
        }
      }
      for (const tk of MANUAL_AUDIO_TRACK_KEYS) {
        const clips = state.project.tracks?.[tk] || [];
        for (const clip of clips) {
          if (!clip || seenManualIds.has(clip.id)) continue;
          if (hasAvLockGroup(clip)) {
            seenManualIds.add(clip.id);
            continue;
          }
          const grp = getAudioClipLockGroup(clip);
          if (grp.length >= 2) {
            const edges = getAudioLockGroupOuterEdges(grp);
            if (edges.minStart >= span.startFrame && edges.minStart < span.endFrame) {
              for (const it of grp) {
                if (seenManualIds.has(it.clip.id)) continue;
                seenManualIds.add(it.clip.id);
                const gSrc = getSourceById(it.clip.sourceId);
                const gStart = it.clip.timelineStartFrame || 0;
                attached.push({
                  trackKey: it.trackKey,
                  trackBadge: getTrackShortBadge(it.trackKey),
                  trackLabel: getTrackDisplayLabel(it.trackKey),
                  clip: it.clip,
                  sourceName: gSrc ? gSrc.name : 'Audio Clip',
                  startFrame: gStart,
                  offsetFrames: gStart - span.startFrame,
                  isLinkedA0: false,
                });
              }
            } else {
              for (const it of grp) seenManualIds.add(it.clip.id);
            }
          } else {
            seenManualIds.add(clip.id);
            const aStart = clip.timelineStartFrame || 0;
            if (aStart >= span.startFrame && aStart < span.endFrame) {
              const src = getSourceById(clip.sourceId);
              attached.push({
                trackKey: tk,
                trackBadge: getTrackShortBadge(tk),
                trackLabel: getTrackDisplayLabel(tk),
                clip,
                sourceName: src ? src.name : 'Audio Clip',
                startFrame: aStart,
                offsetFrames: aStart - span.startFrame,
                isLinkedA0: false,
              });
            }
          }
        }
      }
    }
    attached.sort((a, b) => a.startFrame - b.startFrame || a.trackKey.localeCompare(b.trackKey));
    return attached;
  }

  function closeDeleteVideoAudioModal() {
    state.pendingVideoDelete = null;
    if (el.deleteVideoAudioModal) {
      el.deleteVideoAudioModal.classList.add('hidden');
    }
  }

  function openDeleteVideoAudioModal(videoClipOrClips, attached) {
    if (!el.deleteVideoAudioModal) return;
    const targetClips = Array.isArray(videoClipOrClips) ? videoClipOrClips.filter(Boolean) : [videoClipOrClips].filter(Boolean);
    if (targetClips.length === 0) return;
    const primaryClip = targetClips[0];
    const vidSrc = getSourceById(primaryClip.sourceId);
    const linkedItems = attached.filter((a) => a.isLinkedA0);
    let freeKeepTrack = null;
    let keepBlocked = false;
    if (linkedItems.length > 0) {
      let minStart = Infinity;
      let maxEnd = 0;
      for (const li of linkedItems) {
        const s = li.clip.timelineStartFrame || 0;
        const e = s + getClipDurationFrames(li.clip, 'track0');
        if (s < minStart) minStart = s;
        if (e > maxEnd) maxEnd = e;
      }
      freeKeepTrack = findFreeManualAudioTrackForRange(minStart, maxEnd);
      keepBlocked = !freeKeepTrack;
    }

    const isLockedGroup =
      targetClips.length > 1 &&
      Boolean(getContiguousSelectionInfo(targetClips.map((c) => c.id)).singleLockGroupId);
    if (el.deleteVideoAudioMessage) {
      if (targetClips.length > 1) {
        const targetDesc = isLockedGroup
          ? `Locked group (<strong>${targetClips.length} video clips</strong>) has`
          : `Selected <strong>${targetClips.length} video clips</strong> have`;
        el.deleteVideoAudioMessage.innerHTML =
          `${targetDesc} ${attached.length} connected audio clip(s). Delete connected audio or keep it?`;
      } else {
        el.deleteVideoAudioMessage.innerHTML =
          `Video clip <strong>${escapeHtml(vidSrc ? vidSrc.name : 'Video Clip')}</strong> has ${attached.length} connected audio clip(s). ` +
          `Delete connected audio or keep it?`;
      }
    }
    if (el.deleteVideoAudioList) {
      el.deleteVideoAudioList.innerHTML = '';
      for (const item of attached) {
        const row = document.createElement('div');
        row.className = 'attached-audio-row';
        const pillCls =
          item.trackKey === 'track0'
            ? 'a0'
            : item.trackKey === 'track2'
              ? 'a1'
              : item.trackKey === 'track3'
                ? 'a2'
                : 'a3';
        row.innerHTML = `
          <div class="attached-audio-left">
            <span class="track-pill ${pillCls}">${escapeHtml(item.trackBadge)}</span>
            <span class="attached-audio-name">${escapeHtml(item.sourceName)}</span>
          </div>
          <span class="attached-audio-time">${escapeHtml(framesToTimecode(item.startFrame))}</span>
        `;
        el.deleteVideoAudioList.appendChild(row);
      }
    }

    if (el.deleteVideoKeepBlockedWarn) {
      el.deleteVideoKeepBlockedWarn.classList.toggle('hidden', !keepBlocked);
    }
    if (el.deleteVideoKeepBlockedText && keepBlocked) {
      el.deleteVideoKeepBlockedText.textContent =
        'All manual audio lines (A1–A3) are occupied in this time range, so A0 audio cannot be kept here. Free a line first or delete video & audio together.';
    }
    if (el.deleteVideoOnlyBtn) {
      el.deleteVideoOnlyBtn.disabled = keepBlocked;
      el.deleteVideoOnlyBtn.textContent = keepBlocked
        ? 'Keep Audio (No Free Line)'
        : linkedItems.length > 0
          ? `Keep Audio (Move A0 → ${getTrackShortBadge(freeKeepTrack)})`
          : 'Delete Video Only (Keep Audio)';
    }

    state.pendingVideoDelete = {
      clipId: primaryClip.id,
      clipIds: targetClips.map((c) => c.id),
      attached,
      freeKeepTrack,
      keepBlocked,
    };
    el.deleteVideoAudioModal.classList.remove('hidden');
  }

  function executeTrack1ClipDeletion(clipIdOrIds, { removeAttachedAudio = false } = {}) {
    if (!state.project) return;
    const rawIds = Array.isArray(clipIdOrIds) ? clipIdOrIds : [clipIdOrIds];
    const idSet = new Set(rawIds.filter(Boolean));
    if (idSet.size === 0) return;

    const list = state.project.tracks.track1 || [];
    const indices = [];
    const targetClips = [];
    for (let i = 0; i < list.length; i += 1) {
      if (idSet.has(list[i].id)) {
        indices.push(i);
        targetClips.push(list[i]);
      }
    }
    if (indices.length === 0) return;

    const isLockedGroup =
      targetClips.length > 1 &&
      Boolean(getContiguousSelectionInfo(targetClips.map((c) => c.id)).singleLockGroupId);

    // Group sorted indices into contiguous runs before mutating list so both
    // contiguous and non-contiguous multi-selections ripple subsequent audio cleanly.
    const deletedRuns = [];
    let runStartIdx = indices[0];
    let runEndIdx = indices[0];
    const pushRun = (startIdx, endIdx) => {
      const firstClip = list[startIdx];
      const lastClip = list[endIdx];
      const cutStart = firstClip.timelineStartFrame || 0;
      const cutEnd =
        endIdx < list.length - 1
          ? (list[endIdx + 1].timelineStartFrame || 0)
          : (lastClip.timelineStartFrame || 0) + getClipDurationFrames(lastClip, 'track1');
      deletedRuns.push({ firstIdx: startIdx, lastIdx: endIdx, cutStart, cutEnd });
    };
    for (let k = 1; k < indices.length; k += 1) {
      if (indices[k] === runEndIdx + 1) {
        runEndIdx = indices[k];
      } else {
        pushRun(runStartIdx, runEndIdx);
        runStartIdx = indices[k];
        runEndIdx = indices[k];
      }
    }
    pushRun(runStartIdx, runEndIdx);
    const firstIdx = indices[0];
    const lastIdx = indices[indices.length - 1];
    const linkedA0Clips = targetClips.flatMap((c) => getLinkedA0Clips(c.id));

    const attached = [];
    if (removeAttachedAudio) {
      const seenAttached = new Set();
      for (const tc of targetClips) {
        for (const item of getAudioClipsAttachedToVideoClip(tc.id)) {
          const key = `${item.trackKey}:${item.clip.id}`;
          if (!seenAttached.has(key)) {
            seenAttached.add(key);
            attached.push(item);
          }
        }
      }
    }

    let freeKeepTrack = null;
    if (!removeAttachedAudio && linkedA0Clips.length > 0) {
      let minStart = Infinity;
      let maxEnd = 0;
      for (const a0 of linkedA0Clips) {
        const s = a0.timelineStartFrame || 0;
        const e = s + getClipDurationFrames(a0, 'track0');
        if (s < minStart) minStart = s;
        if (e > maxEnd) maxEnd = e;
      }
      freeKeepTrack = findFreeManualAudioTrackForRange(minStart, maxEnd);
      if (!freeKeepTrack) {
        showToast('No free audio line (A1–A3) available to keep connected A0 audio.', 'warn');
        return;
      }
    }

    closeDeleteVideoAudioModal();
    closeTransitionPopover();
    closeVideoClipContextMenu();
    pushUndoState();

    const lastTarget = list[lastIdx];
    const oldRightBoundary =
      lastIdx < list.length - 1
        ? (list[lastIdx + 1].timelineStartFrame || 0)
        : (lastTarget.timelineStartFrame || 0) + getClipDurationFrames(lastTarget, 'track1');

    const remaining = list.filter((c) => !idSet.has(c.id));
    list.splice(0, list.length, ...remaining);
    state.project.transitions = (state.project.transitions || []).filter(
      (t) => !idSet.has(t.fromClipId) && !idSet.has(t.toClipId)
    );

    const preserveMovedIds = new Set();
    if (removeAttachedAudio && attached.length > 0) {
      const removeIds = new Set(attached.map((a) => a.clip.id));
      for (const tk of AUDIO_TRACK_KEYS) {
        state.project.tracks[tk] = (state.project.tracks[tk] || []).filter((c) => !removeIds.has(c.id));
      }
    } else if (!removeAttachedAudio && linkedA0Clips.length > 0 && freeKeepTrack) {
      const linkedIdSet = new Set(linkedA0Clips.map((c) => c.id));
      state.project.tracks.track0 = (state.project.tracks.track0 || []).filter((c) => !linkedIdSet.has(c.id));
      if (!Array.isArray(state.project.tracks[freeKeepTrack])) {
        state.project.tracks[freeKeepTrack] = [];
      }
      for (const linkedA0 of linkedA0Clips) {
        delete linkedA0.linkedVideoClipId;
        delete linkedA0.independentEdit;
        delete linkedA0.linkedOffsetFrames;
        state.project.tracks[freeKeepTrack].push(linkedA0);
        preserveMovedIds.add(linkedA0.id);
      }
    }

    sanitizeTrack1LockGroups(list);
    sanitizeAvLockGroups();
    sanitizeAudioLockGroups();
    repackTrack1();
    if (deletedRuns.length === 1) {
      const newRightBoundary =
        firstIdx < list.length ? (list[firstIdx].timelineStartFrame || 0) : getTotalTrack1Frames();
      if (oldRightBoundary > newRightBoundary) {
        applyAudioCutRipple(newRightBoundary, oldRightBoundary, preserveMovedIds);
      }
    } else {
      for (let r = deletedRuns.length - 1; r >= 0; r -= 1) {
        const run = deletedRuns[r];
        if (run.cutEnd > run.cutStart) {
          applyAudioCutRipple(run.cutStart, run.cutEnd, preserveMovedIds);
        }
      }
    }

    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();

    if (!removeAttachedAudio && linkedA0Clips.length > 0 && freeKeepTrack) {
      showToast(
        targetClips.length > 1
          ? `Deleted ${isLockedGroup ? 'locked group' : 'selected video clips'} (${targetClips.length} clips) and moved A0 audio to ${getTrackShortBadge(freeKeepTrack)}.`
          : `Deleted video clip and moved A0 audio to ${getTrackShortBadge(freeKeepTrack)}.`,
        'info'
      );
    } else if (targetClips.length > 1) {
      showToast(
        `Deleted ${isLockedGroup ? 'locked group' : 'selected video clips'} (${targetClips.length} clips).`,
        'info'
      );
    }
  }

  function deleteA0Clip(clipId) {
    if (!state.project || !clipId) return false;
    const t0 = state.project.tracks?.track0 || [];
    const idx = t0.findIndex((c) => c && c.id === clipId);
    if (idx === -1) return false;
    const removed = t0[idx];
    const vId = removed.linkedVideoClipId;
    closeTransitionPopover();
    closeAudioClipContextMenu();
    pushUndoState();
    t0.splice(idx, 1);
    silenceClipAudio(clipId);
    if (vId && getLinkedA0Clips(vId).length === 0) {
      const vClip = (state.project.tracks?.track1 || []).find((c) => c && c.id === vId);
      if (vClip) vClip.a0Removed = true;
    }
    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    showToast('Deleted A0 audio clip.', 'info');
    return true;
  }

  function duplicateA0Clip(clipId) {
    if (!state.project || !clipId) return null;
    const t0 = state.project.tracks?.track0 || [];
    const orig = t0.find((c) => c && c.id === clipId);
    if (!orig) return null;
    const dur = Math.max(1, getClipDurationFrames(orig, 'track0'));
    const nextStart = Math.max(0, Math.round((orig.timelineStartFrame || 0) + dur));
    const vClip = orig.linkedVideoClipId
      ? (state.project.tracks?.track1 || []).find((v) => v && v.id === orig.linkedVideoClipId)
      : null;
    closeAudioClipContextMenu();
    pushUndoState();
    const clone = {
      ...orig,
      ...(Array.isArray(orig.beatTimesSec) ? { beatTimesSec: orig.beatTimesSec.slice() } : {}),
      id: makeClipId(),
      timelineStartFrame: nextStart,
      independentEdit: true,
      linkedOffsetFrames: vClip ? Math.round(nextStart - (vClip.timelineStartFrame || 0)) : 0,
    };
    t0.push(clone);
    t0.sort(
      (a, b) =>
        (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
        String(a.id || '').localeCompare(String(b.id || ''))
    );
    state.selectedFilterId = null;
    state.selectedTextId = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    state.selectedClip = { trackKey: 'track0', clipId: clone.id };
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    showToast('Duplicated A0 audio clip.', 'success');
    return clone;
  }

  function deleteSelectedClip() {
    if (state.selectedTextId) {
      deleteSelectedText();
      return;
    }
    if (state.selectedFilterId) {
      deleteSelectedFilter();
      return;
    }
    const t1Ids = getSelectedTrack1ClipIds();
    const audioIds = getSelectedAudioClipIds();
    const sel = getSelectedClipObj();
    if (!sel && t1Ids.length === 0 && audioIds.length === 0) return;
    if (sel && sel.trackKey === 'track0') {
      deleteA0Clip(sel.clip.id);
      return;
    }
    if ((sel && sel.trackKey === 'track1') || (!sel && t1Ids.length > 0)) {
      const selInfo = getContiguousSelectionInfo(t1Ids);
      const targetClips =
        selInfo.clips.length >= 2 ? selInfo.clips : getActiveTrack1TargetClips(sel?.clip || null);
      if (targetClips.length === 0) return;
      const attached = [];
      const seenAttached = new Set();
      for (const tc of targetClips) {
        for (const item of getAudioClipsAttachedToVideoClip(tc.id)) {
          const key = `${item.trackKey}:${item.clip.id}`;
          if (!seenAttached.has(key)) {
            seenAttached.add(key);
            attached.push(item);
          }
        }
      }
      if (attached.length > 0) {
        openDeleteVideoAudioModal(targetClips, attached);
        return;
      }
      executeTrack1ClipDeletion(targetClips.map((c) => c.id), { removeAttachedAudio: false });
      return;
    }

    if ((sel && MANUAL_AUDIO_TRACK_KEYS.includes(sel.trackKey)) || audioIds.length > 0) {
      if (sel && MANUAL_AUDIO_TRACK_KEYS.includes(sel.trackKey)) {
        const avGrp = getAvLockGroup(sel.clip);
        if (avGrp) {
          const attached = getAudioClipsAttachedToVideoClip(avGrp.videoClip.id);
          if (attached.length > 0) {
            openDeleteVideoAudioModal([avGrp.videoClip], attached);
            return;
          }
          executeTrack1ClipDeletion([avGrp.videoClip.id], { removeAttachedAudio: false });
          return;
        }
      }
      const selInfo = getAudioSelectionInfo(audioIds);
      const targetIds =
        selInfo.items.length >= 2
          ? selInfo.ids
          : getActiveAudioTargetItems(sel?.clip || null).map((it) => it.clip.id);
      if (targetIds.length === 0) return;
      deleteManualAudioClips(targetIds);
      return;
    }

    closeTransitionPopover();
    pushUndoState();
    const list = state.project.tracks[sel.trackKey];
    const idx = list.findIndex((c) => c.id === sel.clip.id);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
  }

  function resolvePlayheadCutTarget(mode) {
    if (!state.project) return null;
    const frame = state.playheadFrame;

    let target = getSelectedClipObj();
    if (target) {
      const start = target.clip.timelineStartFrame || 0;
      const end = start + getClipDurationFrames(target.clip, target.trackKey);
      if (frame >= start && frame <= end) {
        if (frame === start || frame === end) {
          return null; // Boundary on explicitly selected clip -> safe no-op
        }
        return { ...target, start, end };
      }
    }

    for (const tk of ['track1', ...MANUAL_AUDIO_TRACK_KEYS]) {
      for (const c of state.project.tracks[tk] || []) {
        const start = c.timelineStartFrame || 0;
        const end = start + getClipDurationFrames(c, tk);
        if (frame > start && frame < end) {
          return { trackKey: tk, clip: c, source: getSourceById(c.sourceId), start, end };
        }
      }
    }
    if (mode === 'split') {
      showToast('Move the playhead inside a clip to split it.', 'warn');
    }
    return null;
  }

  function computeSplitSegments(target, frame) {
    const { trackKey, clip, start } = target;
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const offsetTimelineFrames = frame - start;

    let splitSourceFrame = clip.reversed
      ? Math.round(clip.outFrame - offsetTimelineFrames * speed)
      : Math.round(clip.inFrame + offsetTimelineFrames * speed);

    splitSourceFrame = Math.max(clip.inFrame, Math.min(clip.outFrame, splitSourceFrame));
    if (splitSourceFrame <= clip.inFrame || splitSourceFrame >= clip.outFrame) {
      return null;
    }

    const baseGrades = trackKey === 'track1' ? normalizeClipColorFields(clip) : {};

    if (clip.reversed) {
      return {
        leftSeg: {
          ...clip,
          ...(Array.isArray(clip.beatTimesSec) ? { beatTimesSec: clip.beatTimesSec.slice() } : {}),
          ...baseGrades,
          inFrame: splitSourceFrame,
          outFrame: clip.outFrame,
          fadeOutSec: 0,
        },
        rightSeg: {
          ...clip,
          ...(Array.isArray(clip.beatTimesSec) ? { beatTimesSec: clip.beatTimesSec.slice() } : {}),
          ...baseGrades,
          id: makeClipId(),
          inFrame: clip.inFrame,
          outFrame: splitSourceFrame,
          timelineStartFrame: frame,
          fadeInSec: 0,
        },
      };
    }

    return {
      leftSeg: {
        ...clip,
        ...(Array.isArray(clip.beatTimesSec) ? { beatTimesSec: clip.beatTimesSec.slice() } : {}),
        ...baseGrades,
        inFrame: clip.inFrame,
        outFrame: splitSourceFrame,
        fadeOutSec: 0,
      },
      rightSeg: {
        ...clip,
        ...(Array.isArray(clip.beatTimesSec) ? { beatTimesSec: clip.beatTimesSec.slice() } : {}),
        ...baseGrades,
        id: makeClipId(),
        inFrame: splitSourceFrame,
        outFrame: clip.outFrame,
        timelineStartFrame: frame,
        fadeInSec: 0,
      },
    };
  }

  function splitAtPlayhead() {
    const frame = state.playheadFrame;
    const target = resolvePlayheadCutTarget('split');
    if (!target) return;

    if (target.trackKey === 'track1' && getTrack1ClipLockGroup(target.clip).length >= 2) {
      showToast('Unlock the group first to split inside it.', 'warn');
      return;
    }
    if (hasAvLockGroup(target.clip)) {
      showToast('Unlock the Video + Audio group first to split.', 'warn');
      return;
    }
    if (MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey) && getAudioClipLockGroup(target.clip).length >= 2) {
      showToast('Unlock the audio group first to split inside it.', 'warn');
      return;
    }

    const segs = computeSplitSegments(target, frame);
    if (!segs) {
      showToast('Clip segment is too short to split at this frame.', 'warn');
      return;
    }

    if (target.trackKey === 'track1') {
      const info = getClipTransitionInfo(target.clip.id);
      const leftMin = getMinRequiredFramesForTransitions(info.leftTransition, null);
      const rightMin = getMinRequiredFramesForTransitions(null, info.rightTransition);
      const leftDur = getClipDurationFrames(segs.leftSeg, 'track1');
      const rightDur = getClipDurationFrames(segs.rightSeg, 'track1');
      if (leftDur < leftMin || rightDur < rightMin) {
        showToast(
          `Split blocked: attached transitions require at least ${leftMin}f (left) and ${rightMin}f (right).`,
          'warn'
        );
        return;
      }
    }

    closeTransitionPopover();
    pushUndoState();
    const totalBefore = target.trackKey === 'track1' ? getTotalTrack1Frames() : 0;
    const list = state.project.tracks[target.trackKey];
    const idx = list.findIndex((c) => c.id === target.clip.id);
    if (target.trackKey === 'track0') {
      markA0ClipIndependent(segs.leftSeg);
      markA0ClipIndependent(segs.rightSeg);
      list.splice(idx, 1, segs.leftSeg, segs.rightSeg);
    } else {
      list.splice(idx, 1, segs.leftSeg, segs.rightSeg);
    }

    if (target.trackKey === 'track1') {
      // Transfer any outgoing transition ownership from original clip ID to rightSeg
      for (const t of state.project.transitions || []) {
        if (t.fromClipId === target.clip.id) {
          t.fromClipId = segs.rightSeg.id;
        }
      }
      // Split/re-link ALL linked A0 clips so both video segments stay properly synced
      const linkedA0s = getLinkedA0Clips(target.clip.id);
      for (const linkedA0 of linkedA0s) {
        if (!linkedA0.independentEdit) {
          const rightA0 = {
            ...linkedA0,
            ...(Array.isArray(linkedA0.beatTimesSec) ? { beatTimesSec: linkedA0.beatTimesSec.slice() } : {}),
            id: makeClipId(),
            linkedVideoClipId: segs.rightSeg.id,
            fadeInSec: 0,
          };
          linkedA0.fadeOutSec = 0;
          state.project.tracks.track0.push(rightA0);
        } else {
          const aStart = Math.round(linkedA0.timelineStartFrame || 0);
          const aDur = getClipDurationFrames(linkedA0, 'track0');
          const aEnd = aStart + aDur;
          if (aEnd <= frame) {
            linkedA0.linkedVideoClipId = segs.leftSeg.id;
            linkedA0.linkedOffsetFrames = Math.round(aStart - target.start);
          } else if (aStart >= frame) {
            linkedA0.linkedVideoClipId = segs.rightSeg.id;
            linkedA0.linkedOffsetFrames = Math.round(aStart - frame);
          } else {
            const aSegs = computeSplitSegments({ trackKey: 'track0', clip: linkedA0, start: aStart, end: aEnd }, frame);
            if (aSegs) {
              const t0List = state.project.tracks.track0;
              const aIdx = t0List.findIndex((c) => c && c.id === linkedA0.id);
              const leftA0 = {
                ...aSegs.leftSeg,
                linkedVideoClipId: segs.leftSeg.id,
                independentEdit: true,
                linkedOffsetFrames: Math.round(aStart - target.start),
              };
              const rightA0 = {
                ...aSegs.rightSeg,
                linkedVideoClipId: segs.rightSeg.id,
                independentEdit: true,
                linkedOffsetFrames: 0,
              };
              if (aIdx !== -1) t0List.splice(aIdx, 1, leftA0, rightA0);
              else t0List.push(rightA0);
            } else {
              linkedA0.linkedVideoClipId = segs.leftSeg.id;
              linkedA0.linkedOffsetFrames = Math.round(aStart - target.start);
            }
          }
        }
      }
      repackTrack1();
      const totalAfter = getTotalTrack1Frames();
      if (totalAfter < totalBefore) {
        applyAudioCutRipple(target.end - (totalBefore - totalAfter), target.end);
      }
    }

    state.selectedFilterId = null;
    state.selectedClip = { trackKey: target.trackKey, clipId: segs.rightSeg.id };
    state.selectedTrack1ClipIds = target.trackKey === 'track1' ? [segs.rightSeg.id] : [];
    state.selectedAudioClipIds = MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey) ? [segs.rightSeg.id] : [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
  }

  function trimLeftAtPlayhead() {
    const frame = state.playheadFrame;
    let target = resolvePlayheadCutTarget('trimLeft');
    if (!target) return;

    if (MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey)) {
      const avFromAudio = getAvLockGroup(target.clip);
      if (avFromAudio) {
        const vClip = avFromAudio.videoClip;
        const vStart = Math.round(vClip.timelineStartFrame || 0);
        const vEnd = vStart + getClipDurationFrames(vClip, 'track1');
        if (frame <= vStart || frame >= vEnd) {
          showToast('Move playhead inside the locked video clip to trim.', 'warn');
          return;
        }
        target = {
          trackKey: 'track1',
          clip: vClip,
          source: getSourceById(vClip.sourceId),
          start: vStart,
          end: vEnd,
        };
      }
    }

    const lockGroup = target.trackKey === 'track1' ? getTrack1ClipLockGroup(target.clip) : [];
    if (lockGroup.length >= 2 && lockGroup[0].id !== target.clip.id) {
      showToast('Trim Left on a locked group only applies to its first clip.', 'warn');
      return;
    }
    const avGroup = target.trackKey === 'track1' ? getAvLockGroup(target.clip) : null;
    const avSnap = avGroup ? snapshotAvLockGroup(avGroup) : null;
    const audioLockGroup = MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey)
      ? getAudioClipLockGroup(target.clip)
      : [];
    if (audioLockGroup.length >= 2 && getAudioLockGroupOuterEdges(audioLockGroup).uniqueLeftId !== target.clip.id) {
      showToast('Trim Left on a locked audio group only applies to a unique leading clip.', 'warn');
      return;
    }

    const segs = computeSplitSegments(target, frame);
    if (!segs) return;

    const { trackKey, clip, start } = target;
    const rightSeg = trackKey === 'track1' || audioLockGroup.length >= 2 ? { ...segs.rightSeg, id: clip.id } : segs.rightSeg;
    const oldDur = getClipDurationFrames(clip, trackKey);
    if (trackKey === 'track1') {
      const info = getClipTransitionInfo(clip.id);
      const newDur = getClipDurationFrames(rightSeg, 'track1');
      if (newDur < info.minAllowedFrames) {
        showToast(
          `Trim Left blocked: attached transition requires at least ${info.minAllowedFrames} frames.`,
          'warn'
        );
        return;
      }
      if (avSnap) {
        const removed = oldDur - newDur;
        const maxInward = computeAvTrimMaxInwardFrames(avSnap, 'left');
        if (removed > maxInward) {
          showToast('Trim Left blocked: would collapse a locked audio clip below 1 frame.', 'warn');
          return;
        }
      }
    }

    closeTransitionPopover();
    pushUndoState();
    const list = state.project.tracks[trackKey];
    const idx = list.findIndex((c) => c.id === clip.id);
    list.splice(idx, 1, rightSeg);

    if (trackKey === 'track1') {
      const linkedA0sBefore = getLinkedA0Clips(clip.id);
      const t0List = state.project.tracks.track0 || [];
      for (const a0 of linkedA0sBefore) {
        if (!a0.independentEdit) continue;
        const aStart = Math.round(a0.timelineStartFrame || 0);
        const aDur = getClipDurationFrames(a0, 'track0');
        const aEnd = aStart + aDur;
        const aIdx = t0List.findIndex((c) => c && c.id === a0.id);
        if (aIdx === -1) continue;
        if (aEnd <= frame) {
          t0List.splice(aIdx, 1);
        } else if (aStart >= frame) {
          a0.linkedOffsetFrames = Math.round(aStart - frame);
        } else {
          const aSegs = computeSplitSegments({ trackKey: 'track0', clip: a0, start: aStart, end: aEnd }, frame);
          if (aSegs) {
            t0List.splice(aIdx, 1, {
              ...aSegs.rightSeg,
              id: a0.id,
              linkedVideoClipId: rightSeg.id,
              independentEdit: true,
              linkedOffsetFrames: 0,
              timelineStartFrame: frame,
            });
          } else {
            t0List.splice(aIdx, 1);
          }
        }
      }
      if (linkedA0sBefore.length > 0 && getLinkedA0Clips(rightSeg.id).length === 0) {
        rightSeg.a0Removed = true;
      }
      repackTrack1();
      const newDur = getClipDurationFrames(rightSeg, 'track1');
      const removedFrames = oldDur - newDur;
      if (avSnap) {
        applyAvLockGroupTrimFromSnapshot(avSnap, 'left', removedFrames);
      }
      if (removedFrames > 0) {
        applyAudioCutRipple(start, start + removedFrames);
      } else if (removedFrames < 0) {
        shiftAudioFromSegmentStart(start, -removedFrames);
      }
      state.playheadFrame = rightSeg.timelineStartFrame;
    } else if (trackKey === 'track0') {
      rightSeg.timelineStartFrame = frame;
      markA0ClipIndependent(rightSeg);
    } else {
      rightSeg.timelineStartFrame = frame;
    }

    state.selectedFilterId = null;
    state.selectedClip = { trackKey, clipId: rightSeg.id };
    state.selectedTrack1ClipIds =
      trackKey === 'track1'
        ? getActiveTrack1TargetClips(rightSeg).map((c) => c.id)
        : [];
    state.selectedAudioClipIds =
      avGroup
        ? avGroup.audioItems.map((it) => it.clip.id)
        : MANUAL_AUDIO_TRACK_KEYS.includes(trackKey)
          ? getActiveAudioTargetItems(rightSeg).map((it) => it.clip.id)
          : [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
  }

  function trimRightAtPlayhead() {
    const frame = state.playheadFrame;
    let target = resolvePlayheadCutTarget('trimRight');
    if (!target) return;

    if (MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey)) {
      const avFromAudio = getAvLockGroup(target.clip);
      if (avFromAudio) {
        const vClip = avFromAudio.videoClip;
        const vStart = Math.round(vClip.timelineStartFrame || 0);
        const vEnd = vStart + getClipDurationFrames(vClip, 'track1');
        if (frame <= vStart || frame >= vEnd) {
          showToast('Move playhead inside the locked video clip to trim.', 'warn');
          return;
        }
        target = {
          trackKey: 'track1',
          clip: vClip,
          source: getSourceById(vClip.sourceId),
          start: vStart,
          end: vEnd,
        };
      }
    }

    const lockGroup = target.trackKey === 'track1' ? getTrack1ClipLockGroup(target.clip) : [];
    if (lockGroup.length >= 2 && lockGroup[lockGroup.length - 1].id !== target.clip.id) {
      showToast('Trim Right on a locked group only applies to its last clip.', 'warn');
      return;
    }
    const avGroup = target.trackKey === 'track1' ? getAvLockGroup(target.clip) : null;
    const avSnap = avGroup ? snapshotAvLockGroup(avGroup) : null;
    const audioLockGroup = MANUAL_AUDIO_TRACK_KEYS.includes(target.trackKey)
      ? getAudioClipLockGroup(target.clip)
      : [];
    if (audioLockGroup.length >= 2 && getAudioLockGroupOuterEdges(audioLockGroup).uniqueRightId !== target.clip.id) {
      showToast('Trim Right on a locked audio group only applies to a unique trailing clip.', 'warn');
      return;
    }

    const segs = computeSplitSegments(target, frame);
    if (!segs) return;

    const { trackKey, clip, start } = target;
    const leftSeg = segs.leftSeg;
    const oldDur = getClipDurationFrames(clip, trackKey);
    if (trackKey === 'track1') {
      const info = getClipTransitionInfo(clip.id);
      const newDur = getClipDurationFrames(leftSeg, 'track1');
      if (newDur < info.minAllowedFrames) {
        showToast(
          `Trim Right blocked: attached transition requires at least ${info.minAllowedFrames} frames.`,
          'warn'
        );
        return;
      }
      if (avSnap) {
        const removed = oldDur - newDur;
        const maxInward = computeAvTrimMaxInwardFrames(avSnap, 'right');
        if (removed > maxInward) {
          showToast('Trim Right blocked: would collapse a locked audio clip below 1 frame.', 'warn');
          return;
        }
      }
    }

    closeTransitionPopover();
    pushUndoState();
    const list = state.project.tracks[trackKey];
    const idx = list.findIndex((c) => c.id === clip.id);
    list.splice(idx, 1, leftSeg);

    if (trackKey === 'track1') {
      const linkedA0sBefore = getLinkedA0Clips(clip.id);
      const t0List = state.project.tracks.track0 || [];
      for (const a0 of linkedA0sBefore) {
        if (!a0.independentEdit) continue;
        const aStart = Math.round(a0.timelineStartFrame || 0);
        const aDur = getClipDurationFrames(a0, 'track0');
        const aEnd = aStart + aDur;
        const aIdx = t0List.findIndex((c) => c && c.id === a0.id);
        if (aIdx === -1) continue;
        if (aStart >= frame) {
          t0List.splice(aIdx, 1);
        } else if (aEnd > frame) {
          const aSegs = computeSplitSegments({ trackKey: 'track0', clip: a0, start: aStart, end: aEnd }, frame);
          if (aSegs) {
            t0List.splice(aIdx, 1, {
              ...aSegs.leftSeg,
              linkedVideoClipId: leftSeg.id,
              independentEdit: true,
              linkedOffsetFrames: Math.round(aStart - start),
            });
          } else {
            t0List.splice(aIdx, 1);
          }
        }
      }
      if (linkedA0sBefore.length > 0 && getLinkedA0Clips(leftSeg.id).length === 0) {
        leftSeg.a0Removed = true;
      }
      repackTrack1();
      const newDur = getClipDurationFrames(leftSeg, 'track1');
      const removedFrames = oldDur - newDur;
      if (avSnap) {
        applyAvLockGroupTrimFromSnapshot(avSnap, 'right', -removedFrames);
      }
      if (removedFrames > 0) {
        applyAudioCutRipple(start + newDur, start + oldDur);
      } else if (removedFrames < 0) {
        shiftAudioFromSegmentStart(start + oldDur, -removedFrames);
      }
    } else if (trackKey === 'track0') {
      leftSeg.timelineStartFrame = start;
      markA0ClipIndependent(leftSeg);
    } else {
      leftSeg.timelineStartFrame = start;
    }

    state.selectedFilterId = null;
    state.selectedClip = { trackKey, clipId: leftSeg.id };
    state.selectedTrack1ClipIds =
      trackKey === 'track1'
        ? getActiveTrack1TargetClips(leftSeg).map((c) => c.id)
        : [];
    state.selectedAudioClipIds =
      avGroup
        ? avGroup.audioItems.map((it) => it.clip.id)
        : MANUAL_AUDIO_TRACK_KEYS.includes(trackKey)
          ? getActiveAudioTargetItems(leftSeg).map((it) => it.clip.id)
          : [];
    renderTimelineAndInspector();
    syncAudioPool();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
  }

  function updateZoomFromSlider(sliderVal, anchorOnPlayhead = true) {
    // Exponential map from 0.25 px/frame up to 20 px/frame
    const minPx = 0.25;
    const maxPx = 20.0;
    const t = Number(sliderVal) / 100;
    const newPx = Number((minPx * Math.pow(maxPx / minPx, t)).toFixed(3));
    setZoomScale(newPx, anchorOnPlayhead);
  }

  function setZoomScale(newPxPerFrame, anchorOnPlayhead = true) {
    const clamped = Math.max(0.25, Math.min(20, newPxPerFrame));
    const oldPx = state.pxPerFrame;
    const viewport = el.timelineViewport;
    const playheadViewportX = state.playheadFrame * oldPx - viewport.scrollLeft;

    state.pxPerFrame = clamped;
    const t = Math.log(clamped / 0.25) / Math.log(20 / 0.25);
    el.zoomSlider.value = String(Math.round(Math.max(0, Math.min(100, t * 100))));
    el.zoomScaleLabel.textContent = `${clamped.toFixed(1)} px/f`;

    renderAllTimelineClips();
    drawTimelineRuler();
    updatePlayheadUI();

    if (anchorOnPlayhead) {
      const targetPlayheadViewportX =
        playheadViewportX >= 0 && playheadViewportX <= viewport.clientWidth
          ? playheadViewportX
          : viewport.clientWidth * 0.45;
      viewport.scrollLeft = Math.max(0, state.playheadFrame * clamped - targetPlayheadViewportX);
    }
  }

  function fitTimelineToProject() {
    const totalFrames = Math.max(240, getTotalProjectFrames() + 48);
    const availWidth = Math.max(400, el.timelineViewport.clientWidth - 40);
    setZoomScale(availWidth / totalFrames, false);
    el.timelineViewport.scrollLeft = 0;
  }

  // -------------------------------------------------------------------------
  // Timeline Rendering, Dragging & Trimming
  // -------------------------------------------------------------------------
  function drawTimelineRuler() {
    const canvas = el.timelineRuler;
    const width = Math.max(el.timelineViewport.clientWidth, Math.ceil((getTotalProjectFrames() + 240) * state.pxPerFrame));
    canvas.width = width;
    canvas.height = 28;
    el.timelineInner.style.width = `${width}px`;

    const ctx = canvas.getContext('2d');
    const isDark = document.documentElement.dataset.theme === 'dark';
    ctx.clearRect(0, 0, width, 28);
    ctx.fillStyle = isDark ? '#9AA0A6' : '#5F6368';
    ctx.strokeStyle = isDark ? '#444746' : '#DADCE0';
    ctx.font = '10.5px "Google Sans Mono", monospace';

    // Choose readable step in frames based on actual rendered label width
    const sampleWidth = ctx.measureText('00:00:00:00').width;
    const minLabelGapPx = Math.ceil(sampleWidth + 28);
    const stepCandidates = [
      12,            // 0.5s
      24,            // 1s
      48,            // 2s
      120,           // 5s
      240,           // 10s
      360,           // 15s
      720,           // 30s
      1440,          // 1m
      2880,          // 2m
      7200,          // 5m
      14400,         // 10m
      21600,         // 15m
      43200,         // 30m
      86400,         // 1h
      172800,        // 2h
    ];
    let majorStep = stepCandidates[stepCandidates.length - 1];
    for (const candidate of stepCandidates) {
      if (candidate * state.pxPerFrame >= minLabelGapPx) {
        majorStep = candidate;
        break;
      }
    }
    while (majorStep * state.pxPerFrame < minLabelGapPx) {
      majorStep *= 2;
    }

    let minorDiv = 4;
    if ((majorStep / 4) * state.pxPerFrame < 8) minorDiv = 2;
    if ((majorStep / 2) * state.pxPerFrame < 8) minorDiv = 1;
    const minorStep = Math.max(1, Math.floor(majorStep / minorDiv));
    const maxFrames = Math.ceil(width / state.pxPerFrame);

    let lastLabelRightPx = -Infinity;
    for (let f = 0; f <= maxFrames; f += minorStep) {
      const x = Math.round(f * state.pxPerFrame) + 0.5;
      const isMajor = f % majorStep === 0;
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? 10 : 20);
      ctx.lineTo(x, 28);
      ctx.stroke();

      if (isMajor) {
        const label = `${framesToTimecode(f)}`;
        const labelX = x + 4;
        if (labelX >= lastLabelRightPx + 14) {
          ctx.fillText(label, labelX, 12);
          lastLabelRightPx = labelX + ctx.measureText(label).width;
        }
      }
    }
  }

  function updatePlayheadUI(force = false) {
    const totalFrames = getTotalProjectFrames();
    if (
      !force &&
      state.lastUiPlayheadFrame === state.playheadFrame &&
      state.lastUiPxPerFrame === state.pxPerFrame &&
      state.lastUiTotalFrames === totalFrames
    ) {
      return;
    }
    const x = state.playheadFrame * state.pxPerFrame;
    if (force || state.lastUiPlayheadFrame !== state.playheadFrame || state.lastUiPxPerFrame !== state.pxPerFrame) {
      el.playheadEl.style.transform = `translate3d(${x}px, 0, 0)`;
    }
    if (force || state.lastUiPlayheadFrame !== state.playheadFrame) {
      el.currentTimecode.textContent = framesToTimecode(state.playheadFrame);
      el.frameCounterBadge.textContent = `Frame ${state.playheadFrame}`;
      if (el.expTimecode) el.expTimecode.textContent = framesToTimecode(state.playheadFrame);
    }
    if (force || state.lastUiTotalFrames !== totalFrames) {
      el.totalTimecode.textContent = framesToTimecode(totalFrames);
    }
    state.lastUiPlayheadFrame = state.playheadFrame;
    state.lastUiPxPerFrame = state.pxPerFrame;
    state.lastUiTotalFrames = totalFrames;
  }

  // -------------------------------------------------------------------------
  // VID clip end-frame strip: first frame at left, last frame at right, gray gap between
  // -------------------------------------------------------------------------
  const clipFrameCache = new Map();
  const clipFrameQueue = [];
  let clipFrameBusy = false;
  let clipFrameVideo = null;

  function waitForVideoEvent(video, evt, ms = 8000) {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(t);
        video.removeEventListener(evt, ok);
        video.removeEventListener('error', onErr);
      };
      const ok = () => {
        cleanup();
        resolve();
      };
      const onErr = () => {
        cleanup();
        reject(new Error('video error'));
      };
      const t = setTimeout(() => {
        cleanup();
        reject(new Error('timeout'));
      }, ms);
      video.addEventListener(evt, ok, { once: true });
      video.addEventListener('error', onErr, { once: true });
    });
  }

  function buildSourceStreamUrl(projectId, srcOrId, { use48 = false, engine = '', useRev = false, revToken = '' } = {}) {
    const src = srcOrId && typeof srcOrId === 'object' ? srcOrId : null;
    const sourceId = src ? src.id : srcOrId;
    const base = `/api/projects/${encodeURIComponent(projectId)}/stream/${encodeURIComponent(sourceId)}`;
    const params = [];
    if (useRev) {
      if (use48 && engine) {
        params.push('variant=rev48', `engine=${encodeURIComponent(engine)}`);
      } else {
        params.push('variant=rev');
      }
    } else if (use48 && engine) {
      params.push('variant=48', `engine=${encodeURIComponent(engine)}`);
    }
    const rev = revToken || (src ? (src.relinkedAt || src.addedAt || '') : '');
    if (rev) {
      params.push(`r=${encodeURIComponent(rev)}`);
    }
    return params.length > 0 ? `${base}?${params.join('&')}` : base;
  }

  function buildVideoClipStreamUrl(clip) {
    if (!clip || !state.project) return '';
    const src = getSourceById(clip.sourceId);
    if (!src || src.missing) return '';
    if (clip.reversed) {
      const revEntry = getReadyReversedCacheEntry(clip);
      if (revEntry) {
        return buildSourceStreamUrl(state.project.id, src, {
          useRev: true,
          use48: revEntry.variant === '48',
          engine: revEntry.engine || '',
          revToken: revEntry.createdAt || '',
        });
      }
    }
    const cfg = getClipEffective48Config(clip);
    const use48Stream = cfg.enabled && !cfg.keep24 && !isSourceNatively48(src) && isSourceReady48(src, cfg.engine);
    return buildSourceStreamUrl(state.project.id, src, { use48: Boolean(use48Stream), engine: cfg.engine });
  }

  function releaseClipFrameVideo() {
    if (!clipFrameVideo) return;
    clipFrameVideo.pause();
    clipFrameVideo.removeAttribute('src');
    clipFrameVideo.dataset.url = '';
    clipFrameVideo.load();
  }

  async function extractClipFrame(projectId, sourceId, frame) {
    if (!clipFrameVideo) {
      clipFrameVideo = document.createElement('video');
      clipFrameVideo.muted = true;
      clipFrameVideo.preload = 'auto';
      clipFrameVideo.crossOrigin = 'anonymous';
    }
    const v = clipFrameVideo;
    const srcObj = getSourceById(sourceId);
    const url = buildSourceStreamUrl(projectId, srcObj || sourceId);
    if (v.dataset.url !== url) {
      v.dataset.url = '';
      const ready = waitForVideoEvent(v, 'loadeddata');
      v.src = url;
      await ready;
      v.dataset.url = url;
    }
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : (frame + 1) / FPS;
    const t = Math.max(0, Math.min(Math.max(0, dur - 0.02), (frame + 0.25) / FPS));
    if (Math.abs(v.currentTime - t) > 0.001) {
      const seeked = waitForVideoEvent(v, 'seeked');
      v.currentTime = t;
      await seeked;
    }
    if (v.readyState < 2) {
      await waitForVideoEvent(v, 'loadeddata');
    }
    const h = 120;
    const w = Math.max(1, Math.round((h * (v.videoWidth || 16)) / (v.videoHeight || 9)));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(v, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.75);
  }

  async function drainClipFrameQueue() {
    if (clipFrameBusy || state.isPlaying) {
      if (state.isPlaying && !clipFrameBusy) releaseClipFrameVideo();
      return;
    }
    clipFrameBusy = true;
    while (clipFrameQueue.length) {
      if (state.isPlaying) {
        clipFrameBusy = false;
        releaseClipFrameVideo();
        return;
      }
      const job = clipFrameQueue.shift();
      if (clipFrameCache.has(job.key)) {
        job.cbs.forEach((cb) => cb(clipFrameCache.get(job.key)));
        continue;
      }
      try {
        const data = await extractClipFrame(job.projectId, job.sourceId, job.frame);
        clipFrameCache.set(job.key, data);
        job.cbs.forEach((cb) => cb(data));
      } catch {
        // leave gray gap if the frame cannot be decoded
      }
    }
    clipFrameBusy = false;
    releaseClipFrameVideo();
  }

  function requestClipFrame(sourceId, frame, cb) {
    if (!state.project) return;
    const projectId = state.project.id;
    const key = `${projectId}:${sourceId}:${frame}`;
    if (clipFrameCache.has(key)) {
      cb(clipFrameCache.get(key));
      return;
    }
    const pending = clipFrameQueue.find((j) => j.key === key);
    if (pending) {
      pending.cbs.push(cb);
    } else {
      clipFrameQueue.push({ key, projectId, sourceId, frame, cbs: [cb] });
    }
    drainClipFrameQueue();
  }

  function layoutClipEndFrame(clipEl, src, clip, widthPx) {
    const h = clipEl.clientHeight || 59;
    const innerW = clipEl.clientWidth || Math.max(0, widthPx - 3);
    const ratio = src && src.width && src.height ? src.width / src.height : 16 / 9;
    const fw = h * ratio;
    const thumbImg = clipEl.querySelector('.tl-clip-thumb');
    if (thumbImg) {
      thumbImg.style.width = `${fw}px`;
      thumbImg.style.objectFit = 'cover';
      if (clip.mirrored) thumbImg.style.transform = 'scaleX(-1)';
      if (clip.inFrame > 0 || clip.reversed) {
        const firstFrame = clip.reversed ? Math.max(clip.inFrame, clip.outFrame - 1) : clip.inFrame;
        requestClipFrame(src.id, firstFrame, (dataUrl) => {
          thumbImg.src = dataUrl;
        });
      }
    }
    const remaining = innerW - fw;
    if (!(h > 0) || remaining < 1) return; // too short: cropped first frame only
    const box = document.createElement('div');
    box.className = 'tl-clip-lastframe';
    box.style.width = `${Math.min(fw, remaining)}px`;
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.style.width = `${fw}px`;
    img.style.objectFit = 'cover';
    if (clip.mirrored) img.style.transform = 'scaleX(-1)';
    box.appendChild(img);
    clipEl.appendChild(box);
    const lastFrame = clip.reversed ? clip.inFrame : Math.max(clip.inFrame, clip.outFrame - 1);
    requestClipFrame(src.id, lastFrame, (dataUrl) => {
      img.src = dataUrl;
      box.classList.add('ready');
    });
  }

  function renderAllTimelineClips() {
    if (!state.project) return;
    const lanes = [
      { key: 'track1', el: el.track1Lane, cls: 'v1', hint: 'Drop Video Clips Here (Sequential Magnetic Track)' },
      { key: 'track0', el: el.track0Lane, cls: 'a0', hint: 'Auto Video Audio (A0 — linked automatically from Video Track)' },
      { key: 'track2', el: el.track2Lane, cls: 'a1', hint: 'Drop Audio 1 Clips Here' },
      { key: 'track3', el: el.track3Lane, cls: 'a2', hint: 'Drop Audio 2 Clips Here' },
      { key: 'track4', el: el.track4Lane, cls: 'a3', hint: 'Drop Audio 3 Clips Here' },
    ];

    const totalWidth = Math.max(
      el.timelineViewport.clientWidth,
      Math.ceil((getTotalProjectFrames() + 240) * state.pxPerFrame)
    );
    el.timelineInner.style.width = `${totalWidth}px`;

    for (const lane of lanes) {
      if (!lane.el) continue;
      lane.el.innerHTML = `<div class="lane-drop-hint">${lane.hint}</div>`;
      const clips = state.project.tracks[lane.key] || [];
      const isManualAudioLane = MANUAL_AUDIO_TRACK_KEYS.includes(lane.key);
      const track1SelSet = lane.key === 'track1' ? new Set(getSelectedTrack1ClipIds()) : null;
      const track1MultiUnlocked =
        lane.key === 'track1' &&
        track1SelSet &&
        track1SelSet.size >= 2 &&
        !getContiguousSelectionInfo(Array.from(track1SelSet)).singleLockGroupId;
      const audioSelSet = isManualAudioLane ? new Set(getSelectedAudioClipIds()) : null;
      const audioSelInfo = isManualAudioLane ? getAudioSelectionInfo(Array.from(audioSelSet)) : null;
      const audioMultiUnlocked =
        isManualAudioLane &&
        audioSelSet &&
        audioSelSet.size >= 2 &&
        !audioSelInfo?.singleLockGroupId;

      const laneAudioGroups = new Map();
      if (isManualAudioLane) {
        const seenGids = new Set();
        for (const c of clips) {
          const rawGid = typeof c?.lockGroupId === 'string' ? c.lockGroupId.trim() : '';
          if (!rawGid || seenGids.has(rawGid)) continue;
          seenGids.add(rawGid);
          const grpItems = getAudioLockGroupItems(rawGid);
          if (grpItems.length >= 2) {
            const edges = getAudioLockGroupOuterEdges(grpItems);
            laneAudioGroups.set(rawGid, { items: grpItems, edges });
            const visMinStart = Math.max(0, edges.minStart);
            const spanW = Math.max(10, (edges.maxEnd - visMinStart) * state.pxPerFrame);
            const spanEl = document.createElement('div');
            const isSpanSelected = grpItems.some((it) => audioSelSet.has(it.clip.id));
            spanEl.className = `tl-audio-lock-span${isSpanSelected ? ' selected' : ''}`;
            spanEl.dataset.lockGroupId = rawGid;
            spanEl.style.left = `${visMinStart * state.pxPerFrame}px`;
            spanEl.style.width = `${spanW}px`;
            lane.el.appendChild(spanEl);
          }
        }
      }

      for (let i = 0; i < clips.length; i += 1) {
        const clip = clips[i];
        const src = getSourceById(clip.sourceId);
        const durFrames = getClipDurationFrames(clip, lane.key);
        const rawStart = clip.timelineStartFrame || 0;
        const visStart = Math.max(0, rawStart);
        const visDur = Math.max(1, durFrames - (visStart - rawStart));
        const widthPx = Math.max(8, visDur * state.pxPerFrame);
        const leftPx = visStart * state.pxPerFrame;

        const linkedA0 = lane.key === 'track1' && hasLinkedA0Clip(clip.id);
        const v1LockGroup = lane.key === 'track1' ? getTrack1ClipLockGroup(clip) : [];
        const avLockGroup =
          lane.key === 'track1' || isManualAudioLane ? getAvLockGroup(clip) : null;
        const audioGroupMeta =
          isManualAudioLane && !avLockGroup && clip.lockGroupId
            ? laneAudioGroups.get(clip.lockGroupId) || null
            : null;
        const audioLockGroup = audioGroupMeta ? audioGroupMeta.items : [];
        const isV1Locked = v1LockGroup.length >= 2;
        const isAvLocked = Boolean(avLockGroup);
        const isAudioLocked = audioLockGroup.length >= 2;
        const lockGroup = isV1Locked ? v1LockGroup : audioLockGroup;
        const isLocked = isV1Locked || isAudioLocked || isAvLocked;
        const gid = isV1Locked || isAudioLocked ? clip.lockGroupId : null;
        const prevSame = isV1Locked && i > 0 && clips[i - 1]?.lockGroupId === gid;
        const nextSame = isV1Locked && i < clips.length - 1 && clips[i + 1]?.lockGroupId === gid;
        const isFirstInGroup = isV1Locked && !prevSame;
        const isLastInGroup = isV1Locked && !nextSame;
        const isMidInGroup = isV1Locked && prevSame && nextSame;

        const isSelected =
          lane.key === 'track1'
            ? Boolean(track1SelSet && track1SelSet.has(clip.id))
            : isManualAudioLane
              ? Boolean(audioSelSet && audioSelSet.has(clip.id))
              : state.selectedClip?.trackKey === lane.key && state.selectedClip?.clipId === clip.id;
        const isCrossTrackSel =
          Boolean(
            (lane.key === 'track1' &&
              track1SelSet?.size > 0 &&
              getSelectedAudioClipIds().length > 0 &&
              !getAvSelectionInfo().singleAvGroupId) ||
            (isManualAudioLane &&
              audioSelSet?.size > 0 &&
              getSelectedTrack1ClipIds().length > 0 &&
              !getAvSelectionInfo().singleAvGroupId)
          );
        const isMultiUnlocked =
          lane.key === 'track1'
            ? isSelected && !isAvLocked && (track1MultiUnlocked || isCrossTrackSel)
            : isManualAudioLane
              ? isSelected && !isAvLocked && !isAudioLocked && (audioMultiUnlocked || isCrossTrackSel)
              : false;
        const beatDots = AUDIO_TRACK_KEYS.includes(lane.key) ? getClipBeatTimelineFrames(clip, lane.key) : [];

        const clipEl = document.createElement('div');
        clipEl.className = `tl-clip ${lane.cls}${linkedA0 ? ' has-linked-a0' : ''}${
          beatDots.length > 0 ? ' has-beats' : ''
        }${clip.muted ? ' clip-muted' : ''}${
          isSelected ? ' selected' : ''
        }${isMultiUnlocked ? ' multi-selected' : ''}${
          isLocked ? ' locked-member' : ''
        }${isAvLocked ? ' av-locked-member' : ''}${isFirstInGroup ? ' locked-first' : ''}${isMidInGroup ? ' locked-mid' : ''}${
          isLastInGroup ? ' locked-last' : ''
        }`;
        clipEl.dataset.clipId = clip.id;
        clipEl.dataset.trackKey = lane.key;
        clipEl.style.left = `${leftPx}px`;
        clipEl.style.width = `${widthPx}px`;

        if (lane.key === 'track1' && src && src.thumbnailUrl && !src.missing) {
          clipEl.classList.add('has-thumb');
          const thumbImg = document.createElement('img');
          thumbImg.className = 'tl-clip-thumb';
          thumbImg.src = src.thumbnailUrl;
          thumbImg.alt = '';
          thumbImg.draggable = false;
          clipEl.appendChild(thumbImg);
        }

        if (src && src.hasAudio && !linkedA0) {
          const isAudioLane = AUDIO_TRACK_KEYS.includes(lane.key);
          const waveCanvas = document.createElement('canvas');
          waveCanvas.className = 'tl-clip-waveform';
          waveCanvas.width = Math.max(32, Math.min(800, Math.round(widthPx)));
          waveCanvas.height = isAudioLane ? 30 : 60;
          clipEl.appendChild(waveCanvas);

          const fullPeaks = state.peaksCache.get(src.id) || [];
          const totalSrcFrames = Math.max(1, src.totalFrames || 1);
          const startIdx = Math.floor((clip.inFrame / totalSrcFrames) * fullPeaks.length);
          const endIdx = Math.max(startIdx + 1, Math.ceil((clip.outFrame / totalSrcFrames) * fullPeaks.length));
          let slicePeaks = fullPeaks.slice(startIdx, endIdx);
          if (clip.reversed) slicePeaks = slicePeaks.slice().reverse();

          const durSec = durFrames / FPS;
          const fadeInFrac = Math.min(1, Math.max(0, (clip.fadeInSec || 0) / Math.max(0.01, durSec)));
          const fadeOutFrac = Math.min(1 - fadeInFrac, Math.max(0, (clip.fadeOutSec || 0) / Math.max(0.01, durSec)));
          const color =
            lane.key === 'track0'
              ? '#4DD0E1'
              : lane.key === 'track2'
                ? '#81C995'
                : lane.key === 'track3'
                  ? '#FDD663'
                  : lane.key === 'track4'
                    ? '#C58AF9'
                    : '#8AB4F8';
          drawWaveformOnCanvas(waveCanvas, slicePeaks, color, fadeInFrac, fadeOutFrac);
        }

        const header = document.createElement('div');
        header.className = 'tl-clip-header';
        const title = document.createElement('span');
        title.className = 'tl-clip-title';
        title.textContent = src ? src.name : 'Unknown';

        const pills = document.createElement('div');
        pills.className = 'tl-clip-pills';
        if (lane.key === 'track1') {
          if (isAvLocked && avLockGroup) {
            const lk = document.createElement('span');
            lk.className = 'tl-badge av-lock-badge';
            lk.title = `Locked with ${avLockGroup.audioItems.length} audio clip(s)`;
            lk.innerHTML = `<span class="material-symbols-rounded">lock</span>+${avLockGroup.audioItems.length}A`;
            pills.appendChild(lk);
          } else if (isFirstInGroup) {
            const lk = document.createElement('span');
            lk.className = 'tl-badge lock-badge';
            lk.title = `Locked Group (${lockGroup.length} clips)`;
            lk.innerHTML = `<span class="material-symbols-rounded">lock</span>${lockGroup.length}`;
            pills.appendChild(lk);
          }
          if (Math.abs((clip.speed || 1) - 1) > 0.001) {
            const sp = document.createElement('span');
            sp.className = 'tl-badge';
            sp.textContent = `${Number(clip.speed).toFixed(2).replace(/\.?0+$/, '')}x`;
            pills.appendChild(sp);
          }
          if (clip.reversed) {
            const rev = document.createElement('span');
            rev.className = 'tl-badge';
            rev.textContent = 'REV';
            pills.appendChild(rev);
          }
          if (clip.mirrored) {
            const mir = document.createElement('span');
            mir.className = 'tl-badge mirror-badge';
            mir.textContent = 'MIR';
            pills.appendChild(mir);
          }
          const cfg48 = getClipEffective48Config(clip);
          if (cfg48.keep24 && src) {
            const fpsPill = document.createElement('span');
            fpsPill.className = 'tl-clip-fps-badge is-keep24 is-forced';
            fpsPill.textContent = '24p🔒';
            fpsPill.title = 'Keep 24p (duplicates frames 1 1 2 2 3 3… on 48 fps export — no interpolation)';
            pills.appendChild(fpsPill);
          } else if (cfg48.enabled && src) {
            const native48 = isSourceNatively48(src);
            const ready = isSourceReady48(src, cfg48.engine);
            const usedRife = cfg48.engine === 'rife' && (ready ? !native48 : cfg48.forced);
            const activeJob = getActiveInterpJob(src.id, cfg48.engine);
            const fpsPill = document.createElement('span');
            fpsPill.className = `tl-clip-fps-badge${usedRife ? ' is-rife' : ''}${cfg48.forced ? ' is-forced' : ''}${!ready ? ' pending' : ''}`;
            fpsPill.textContent = ready
              ? (cfg48.forced ? '48p🔒' : '48p')
              : (activeJob ? '48p…' : (cfg48.forced ? '48p!' : '24p'));
            const engText = usedRife || cfg48.engine === 'rife' ? 'RIFE AI' : 'FFmpeg Native';
            fpsPill.title = ready
              ? native48
                ? `Native ${src.sourceFps} fps source`
                : cfg48.forced
                  ? `Locked to 48 fps (${engText}) — overrides project settings`
                  : `48 fps ready (${engText})`
              : activeJob
                ? `Interpolating 48 fps in background (${activeJob.engine === 'rife' ? 'RIFE AI' : 'FFmpeg Native'})...`
                : cfg48.forced
                  ? `Locked to 48 fps (${engText}) — conversion pending`
                  : 'Not yet interpolated for 48 fps';
            pills.appendChild(fpsPill);
          }
        } else if (AUDIO_TRACK_KEYS.includes(lane.key)) {
          if (isAvLocked && avLockGroup) {
            const lk = document.createElement('span');
            lk.className = 'tl-badge av-lock-badge';
            lk.title = 'Locked with Video Track clip';
            lk.innerHTML = `<span class="material-symbols-rounded">lock</span>VID`;
            pills.appendChild(lk);
          } else if (isAudioLocked && audioGroupMeta.items[0]?.clip?.id === clip.id) {
            const lk = document.createElement('span');
            lk.className = 'tl-badge lock-badge';
            lk.title = `Locked Audio Group (${audioLockGroup.length} clips)`;
            lk.innerHTML = `<span class="material-symbols-rounded">lock</span>${audioLockGroup.length}`;
            pills.appendChild(lk);
          }
          if (Math.abs((clip.speed || 1) - 1) > 0.001) {
            const sp = document.createElement('span');
            sp.className = 'tl-badge';
            sp.textContent = `${Number(clip.speed).toFixed(2).replace(/\.?0+$/, '')}x`;
            pills.appendChild(sp);
          }
          if (clip.reversed) {
            const rev = document.createElement('span');
            rev.className = 'tl-badge';
            rev.textContent = 'REV';
            pills.appendChild(rev);
          }
          if (clip.mirrored) {
            const mir = document.createElement('span');
            mir.className = 'tl-badge mirror-badge';
            mir.textContent = 'L↔R';
            pills.appendChild(mir);
          }
          if (clip.muted) {
            const mutedBadge = document.createElement('span');
            mutedBadge.className = 'tl-badge';
            mutedBadge.textContent = 'MUTED';
            pills.appendChild(mutedBadge);
          }
        }
        header.append(title, pills);

        const footer = document.createElement('div');
        footer.className = 'tl-clip-footer';
        footer.textContent = `${durFrames}f (${formatDurationShort(durFrames / FPS)})`;

        let leftTrim = null;
        let rightTrim = null;
        if (lane.key === 'track1' && isV1Locked) {
          clipEl.append(header, footer);
          if (isFirstInGroup) {
            leftTrim = document.createElement('div');
            leftTrim.className = 'trim-handle left';
            clipEl.appendChild(leftTrim);
          }
          if (isLastInGroup) {
            rightTrim = document.createElement('div');
            rightTrim.className = 'trim-handle right';
            clipEl.appendChild(rightTrim);
          }
        } else if (isManualAudioLane && isAvLocked && avLockGroup) {
          clipEl.append(header, footer);
          const vClip = avLockGroup.videoClip;
          const vStart = Math.round(vClip.timelineStartFrame || 0);
          const vEnd = vStart + getClipDurationFrames(vClip, 'track1');
          const aStart = Math.round(rawStart);
          const aEnd = aStart + durFrames;
          if (aStart <= vStart) {
            leftTrim = document.createElement('div');
            leftTrim.className = 'trim-handle left';
            clipEl.appendChild(leftTrim);
          }
          if (aEnd >= vEnd) {
            rightTrim = document.createElement('div');
            rightTrim.className = 'trim-handle right';
            clipEl.appendChild(rightTrim);
          }
        } else if (isManualAudioLane && isAudioLocked) {
          clipEl.append(header, footer);
          if (audioGroupMeta.edges.uniqueLeftId === clip.id) {
            leftTrim = document.createElement('div');
            leftTrim.className = 'trim-handle left';
            clipEl.appendChild(leftTrim);
          }
          if (audioGroupMeta.edges.uniqueRightId === clip.id) {
            rightTrim = document.createElement('div');
            rightTrim.className = 'trim-handle right';
            clipEl.appendChild(rightTrim);
          }
        } else {
          leftTrim = document.createElement('div');
          leftTrim.className = 'trim-handle left';
          rightTrim = document.createElement('div');
          rightTrim.className = 'trim-handle right';
          clipEl.append(header, footer, leftTrim, rightTrim);
        }

        // Select, Multi-Select & Move Clip
        clipEl.addEventListener('mousedown', (e) => {
          if (e.target === leftTrim || e.target === rightTrim) return;
          e.stopPropagation();

          if (lane.key === 'track1') {
            const curIds = getSelectedTrack1ClipIds();
            if (e.button === 2) {
              state.selectedFilterId = null;
              state.selectedTextId = null;
              Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
              Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
              if (!curIds.includes(clip.id)) {
                selectTrack1ClipOrGroup(clip);
                syncTrack1SelectionClasses();
                renderInspector();
              }
              return;
            }
            if (e.button === 0 && e.shiftKey) {
              const t1 = state.project.tracks.track1 || [];
              const anchorId =
                state.selectedClip?.trackKey === 'track1' && t1.some((c) => c.id === state.selectedClip.clipId)
                  ? state.selectedClip.clipId
                  : curIds[0] || clip.id;
              const anchorIdx = t1.findIndex((c) => c.id === anchorId);
              const clickIdx = t1.findIndex((c) => c.id === clip.id);
              if (anchorIdx !== -1 && clickIdx !== -1) {
                let lo = Math.min(anchorIdx, clickIdx);
                let hi = Math.max(anchorIdx, clickIdx);
                if (t1[lo]?.lockGroupId) {
                  const loGid = t1[lo].lockGroupId;
                  while (lo > 0 && t1[lo - 1]?.lockGroupId === loGid) lo -= 1;
                }
                if (t1[hi]?.lockGroupId) {
                  const hiGid = t1[hi].lockGroupId;
                  while (hi < t1.length - 1 && t1[hi + 1]?.lockGroupId === hiGid) hi += 1;
                }
                state.selectedFilterId = null;
                state.selectedTextId = null;
                Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
                Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
                state.selectedClip = { trackKey: 'track1', clipId: anchorId };
                state.selectedTrack1ClipIds = t1.slice(lo, hi + 1).map((c) => c.id);
                state.selectedAudioClipIds = [];
                syncTrack1SelectionClasses();
                renderInspector();
              }
              return;
            }
            if (e.button === 0 && (e.metaKey || e.ctrlKey)) {
              const t1 = state.project.tracks.track1 || [];
              const clickedAvGrp = getAvLockGroup(clip);
              const toggledClips = clickedAvGrp ? [clickedAvGrp.videoClip] : getActiveTrack1TargetClips(clip);
              const toggleSet = new Set(toggledClips.map((c) => c.id));
              const nextSet = new Set(curIds);
              const nextAudioSet = new Set(getSelectedAudioClipIds());
              const allPresent = toggledClips.every((c) => nextSet.has(c.id));
              if (allPresent && (nextSet.size > toggledClips.length || nextAudioSet.size > 0)) {
                for (const id of toggleSet) nextSet.delete(id);
                if (clickedAvGrp) {
                  for (const it of clickedAvGrp.audioItems) nextAudioSet.delete(it.clip.id);
                }
              } else {
                for (const id of toggleSet) nextSet.add(id);
                if (clickedAvGrp) {
                  for (const it of clickedAvGrp.audioItems) nextAudioSet.add(it.clip.id);
                }
              }
              const ordered = t1.filter((c) => nextSet.has(c.id)).map((c) => c.id);
              const orderedAudio = getAllManualAudioItems()
                .filter((it) => nextAudioSet.has(it.clip.id))
                .map((it) => it.clip.id);
              state.selectedFilterId = null;
              state.selectedTextId = null;
              Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
              Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
              state.selectedTrack1ClipIds = ordered;
              state.selectedAudioClipIds = orderedAudio;
              if (ordered.length === 0 && orderedAudio.length === 0) {
                state.selectedClip = null;
              } else if (ordered.length === 0 && orderedAudio.length > 0) {
                const fAud = findManualAudioClipById(orderedAudio[0]);
                state.selectedClip = fAud ? { trackKey: fAud.trackKey, clipId: fAud.clip.id } : null;
              } else {
                const fallbackAnchor =
                  state.selectedClip?.trackKey === 'track1' && nextSet.has(state.selectedClip.clipId)
                    ? state.selectedClip.clipId
                    : ordered[0];
                state.selectedClip = { trackKey: 'track1', clipId: fallbackAnchor };
              }
              syncTrack1SelectionClasses();
              renderInspector();
              return;
            }
            if (e.button === 0) {
              selectTrack1ClipOrGroup(clip);
              syncTrack1SelectionClasses();
              renderInspector();
              startClipDrag(e, 'track1', clip, clipEl);
            }
            return;
          }

          if (isManualAudioLane) {
            const curAudioIds = getSelectedAudioClipIds();
            if (e.button === 2) {
              state.selectedFilterId = null;
              state.selectedTextId = null;
              Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
              Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
              if (!curAudioIds.includes(clip.id)) {
                selectAudioClipOrGroup(lane.key, clip.id);
              }
              return;
            }
            if (e.button === 0 && e.shiftKey) {
              selectAudioClipOrGroup(lane.key, clip.id, { range: true });
              return;
            }
            if (e.button === 0 && (e.metaKey || e.ctrlKey)) {
              selectAudioClipOrGroup(lane.key, clip.id, { additive: true, toggle: true });
              return;
            }
            if (e.button === 0) {
              selectAudioClipOrGroup(lane.key, clip.id);
              startClipDrag(e, lane.key, clip, clipEl);
            }
            return;
          }

          if (e.button === 0 && (e.metaKey || e.ctrlKey || e.shiftKey)) {
            showToast('A0 audio follows video clips on V1. Select clips on A1–A3 to lock audio together.', 'warn');
            return;
          }
          selectAudioClipOrGroup(lane.key, clip.id);
          if (e.button === 0) {
            startClipDrag(e, lane.key, clip, clipEl);
          }
        });

        if (lane.key === 'track1') {
          clipEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            state.selectedFilterId = null;
            state.selectedTextId = null;
            Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
            Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
            const curIds = getSelectedTrack1ClipIds();
            const curAudioIds = getSelectedAudioClipIds();
            if (!curIds.includes(clip.id) || (curIds.length <= 1 && curAudioIds.length === 0)) {
              selectTrack1ClipOrGroup(clip);
            }
            syncTrack1SelectionClasses();
            renderInspector();
            openVideoClipContextMenu(e, clip);
          });
        } else if (isManualAudioLane) {
          clipEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            state.selectedFilterId = null;
            state.selectedTextId = null;
            Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
            Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
            const curIds = getSelectedAudioClipIds();
            if (!curIds.includes(clip.id)) {
              selectAudioClipOrGroup(lane.key, clip.id);
            }
            syncTrack1SelectionClasses();
            renderInspector();
            openAudioClipContextMenu(e, clip, lane.key);
          });
        } else if (lane.key === 'track0') {
          clipEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            selectAudioClipOrGroup(lane.key, clip.id);
            openAudioClipContextMenu(e, clip, lane.key);
          });
        }

        // Trim Left / Right Edge (1-frame precision; disabled on auto A0 and interior locked edges)
        if (leftTrim) {
          leftTrim.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            if (lane.key === 'track1') {
              selectTrack1ClipOrGroup(clip);
              state.selectedClip = { trackKey: 'track1', clipId: clip.id };
            } else if (isManualAudioLane) {
              selectAudioClipOrGroup(lane.key, clip.id);
              state.selectedClip = { trackKey: lane.key, clipId: clip.id };
            } else {
              state.selectedFilterId = null;
              Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
              state.selectedClip = { trackKey: lane.key, clipId: clip.id };
              state.selectedTrack1ClipIds = [];
              state.selectedAudioClipIds = [];
            }
            syncTrack1SelectionClasses();
            renderInspector();
            startClipTrim(e, lane.key, clip, 'left');
          });
        }

        if (rightTrim) {
          rightTrim.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            if (lane.key === 'track1') {
              selectTrack1ClipOrGroup(clip);
              state.selectedClip = { trackKey: 'track1', clipId: clip.id };
            } else if (isManualAudioLane) {
              selectAudioClipOrGroup(lane.key, clip.id);
              state.selectedClip = { trackKey: lane.key, clipId: clip.id };
            } else {
              state.selectedFilterId = null;
              Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
              state.selectedClip = { trackKey: lane.key, clipId: clip.id };
              state.selectedTrack1ClipIds = [];
              state.selectedAudioClipIds = [];
            }
            syncTrack1SelectionClasses();
            renderInspector();
            startClipTrim(e, lane.key, clip, 'right');
          });
        }

        lane.el.appendChild(clipEl);
        if (beatDots.length > 0) {
          const beatOverlay = document.createElement('div');
          beatOverlay.className = 'tl-beat-overlay';
          beatOverlay.dataset.clipId = clip.id;
          beatOverlay.style.left = `${leftPx}px`;
          beatOverlay.style.width = `${widthPx}px`;
          const beatLine = document.createElement('div');
          beatLine.className = 'tl-beat-line';
          beatOverlay.appendChild(beatLine);

          let lastRenderedDotPx = -Infinity;
          for (const dot of beatDots) {
            const relLeftPx = (dot.frame - visStart) * state.pxPerFrame;
            if (relLeftPx < -1 || relLeftPx > widthPx + 1) continue;
            if (relLeftPx - lastRenderedDotPx < 6) continue;
            lastRenderedDotPx = relLeftPx;
            const dotEl = document.createElement('div');
            dotEl.className = 'tl-beat-dot';
            dotEl.dataset.beatFrame = String(dot.frame);
            dotEl.dataset.clipId = clip.id;
            dotEl.style.left = `${relLeftPx}px`;
            dotEl.title = `Beat (${framesToTimecode(dot.frame)} • f${dot.frame}) — Click to jump playhead`;
            dotEl.addEventListener('mousedown', (e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              exitSourcePreview({ restorePreview: false });
              stopPlayback();
              state.playheadFrame = dot.frame;
              updatePlayheadUI();
              syncPreviewAtCurrentFrame();
            });
            beatOverlay.appendChild(dotEl);
          }
          lane.el.appendChild(beatOverlay);
        }
        if (lane.key === 'track1' && clipEl.classList.contains('has-thumb')) {
          layoutClipEndFrame(clipEl, src, clip, widthPx);
        }
      }

      if (lane.key === 'track1' && clips.length > 1) {
        for (let i = 0; i < clips.length - 1; i += 1) {
          const clipA = clips[i];
          const clipB = clips[i + 1];
          const durA = getClipDurationFrames(clipA, 'track1');
          const endA = (clipA.timelineStartFrame || 0) + durA;
          const t = getAdjacentTransition(clipA.id, clipB.id);
          const r = t ? Math.max(1, Math.round(Number(t.rampFrames) || 1)) : 0;

          let boundaryFrame = endA;
          if (t && t.type === 'transform') boundaryFrame = endA - 0.5;
          else if (t && isFadeTransition(t.type)) boundaryFrame = endA + 0.5;
          else if (t && isOverlapTransition(t.type)) boundaryFrame = Math.max(0.5, endA - r / 2);
          else if (t && t.type === 'fast_forward') boundaryFrame = Math.max(0.5, endA - 3 * r);
          else if (t && t.type === 'fast_backward') boundaryFrame = endA + r / 2;
          else if (t && t.type === 'ai_morph') boundaryFrame = endA + r / 2;

          const morphPairKey = getAiMorphPairKey(clipA.id, clipB.id);
          const isMorphPromoting = Boolean(t && t.type === 'ai_morph' && state.bridgePromotingPairKey === morphPairKey);
          const isMorphBusy = Boolean(t && t.type === 'ai_morph' && (state.bridgeInflight.has(morphPairKey) || isMorphPromoting));

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'tl-junction-btn';
          btn.style.left = `${boundaryFrame * state.pxPerFrame}px`;

          const JUNCTION_UI = {
            ai_morph: {
              cls: isMorphBusy ? ['active', 'ai-morph', 'generating'] : ['active', 'ai-morph'],
              icon: 'auto_awesome',
              title: () =>
                isMorphPromoting
                  ? `AI Morph Bridge (+${r}f — Converting to Segment…)`
                  : isMorphBusy
                    ? `AI Morph Bridge (+${r}f — Generating…)`
                    : `AI Morph Bridge (+${r}f • ${t?.bridgeEngineUsed === 'rife' ? 'RIFE AI' : t?.bridgeEngineUsed === 'ffmpeg' ? 'FFmpeg Flow' : 'Pending'})`,
            },
            transform: { cls: ['active'], icon: 'blur_on', title: () => 'Transform (1f 50/50 Mix)' },
            dissolve: { cls: ['active', 'xfade'], icon: 'transition_dissolve', title: () => `Cross Dissolve (${r}f overlap)` },
            fade_black: { cls: ['active', 'fade-black'], icon: 'contrast', title: () => `Fade Black (±${r}f)` },
            fade_white: { cls: ['active', 'fade-white'], icon: 'brightness_high', title: () => `Fade White (±${r}f)` },
            zoom_in: { cls: ['active', 'zoom'], icon: 'zoom_in', title: () => `Pull In (${r}f overlap)` },
            zoom_out: { cls: ['active', 'zoom'], icon: 'zoom_out', title: () => `Pull Out (${r}f overlap)` },
            whip_left: { cls: ['active', 'whip'], icon: 'keyboard_double_arrow_left', title: () => `Whip Left (${r}f overlap)` },
            whip_right: { cls: ['active', 'whip'], icon: 'keyboard_double_arrow_right', title: () => `Whip Right (${r}f overlap)` },
            whip_up: { cls: ['active', 'whip'], icon: 'keyboard_double_arrow_up', title: () => `Whip Up (${r}f overlap)` },
            whip_down: { cls: ['active', 'whip'], icon: 'keyboard_double_arrow_down', title: () => `Whip Down (${r}f overlap)` },
            glitch: { cls: ['active', 'glitch'], icon: 'bolt', title: () => `Glitch / RGB (${r}f overlap)` },
            circle_open: { cls: ['active', 'xfade'], icon: 'radio_button_unchecked', title: () => `Circle Open (${r}f overlap)` },
            circle_close: { cls: ['active', 'xfade'], icon: 'adjust', title: () => `Circle Close (${r}f overlap)` },
            radial: { cls: ['active', 'xfade'], icon: 'donut_large', title: () => `Radial (${r}f overlap)` },
            pixelize: { cls: ['active', 'xfade'], icon: 'grid_on', title: () => `Pixelize (${r}f overlap)` },
            squeeze: { cls: ['active', 'xfade'], icon: 'compress', title: () => `Squeeze (${r}f overlap)` },
            slide_left: { cls: ['active', 'slide'], icon: 'arrow_back', title: () => `Slide Left (${r}f overlap)` },
            slide_right: { cls: ['active', 'slide'], icon: 'arrow_forward', title: () => `Slide Right (${r}f overlap)` },
            slide_up: { cls: ['active', 'slide'], icon: 'arrow_upward', title: () => `Slide Up (${r}f overlap)` },
            slide_down: { cls: ['active', 'slide'], icon: 'arrow_downward', title: () => `Slide Down (${r}f overlap)` },
            fast_forward: { cls: ['active', 'fast-forward'], icon: 'fast_forward', title: () => `Fast Forward (4x, ${2 * r}f burst)` },
            fast_backward: { cls: ['active', 'fast-backward'], icon: 'fast_rewind', title: () => `Fast Backward (4x rewind, +${r}f)` },
          };
          const jSpec = t ? JUNCTION_UI[t.type] : null;
          let iconName = 'commit';
          let titleText = 'Add transition between clips';
          if (jSpec) {
            btn.classList.add(...jSpec.cls);
            iconName = jSpec.icon;
            titleText = jSpec.title();
          }

          if (
            state.transitionPopover &&
            state.transitionPopover.fromClipId === clipA.id &&
            state.transitionPopover.toClipId === clipB.id
          ) {
            btn.classList.add('open');
          }

          const isInternalLocked = Boolean(
            clipA.lockGroupId && clipA.lockGroupId === clipB.lockGroupId
          );
          if (isInternalLocked) {
            if (jSpec) {
              btn.classList.add('locked-internal');
              titleText = `${titleText} (Locked — unlock group to edit)`;
            } else {
              btn.classList.add('locked-internal-empty');
            }
          }

          btn.title = titleText;
          if (t && t.type === 'ai_morph') {
            btn.innerHTML = isMorphBusy
              ? '<picture class="gcut-loader tl-ai-morph-loader" aria-hidden="true"><source media="(prefers-reduced-motion: reduce)" srcset="/gcut_loader_still.png?v=20261225a" /><img src="/gcut_loader.webp?v=20261225a" alt="" class="gcut-loader-img" /></picture>'
              : '<img src="/gcut_loader_still.png?v=20261225a" alt="" class="tl-ai-morph-icon" aria-hidden="true" />';
          } else {
            btn.innerHTML = `<span class="material-symbols-rounded">${iconName}</span>`;
          }
          btn.addEventListener('mousedown', (e) => e.stopPropagation());
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isInternalLocked) {
              showToast('Unlock the group first to edit internal transitions.', 'warn');
              return;
            }
            openTransitionPopover(clipA, clipB, btn);
          });
          lane.el.appendChild(btn);

          if (t && t.type === 'ai_morph') {
            const spanEl = document.createElement('div');
            const spanW = Math.max(4, r * state.pxPerFrame);
            spanEl.className = `tl-bridge-span${isMorphBusy ? ' generating' : ''}`;
            spanEl.style.left = `${endA * state.pxPerFrame}px`;
            spanEl.style.width = `${spanW}px`;
            spanEl.title = titleText;
            spanEl.textContent = spanW >= 44 ? `AI +${r}f` : spanW >= 20 ? `+${r}f` : '';
            spanEl.addEventListener('mousedown', (e) => e.stopPropagation());
            spanEl.addEventListener('click', (e) => {
              e.stopPropagation();
              if (isInternalLocked) {
                showToast('Unlock the group first to edit internal transitions.', 'warn');
                return;
              }
              openTransitionPopover(clipA, clipB, btn);
            });
            lane.el.appendChild(spanEl);
          }
        }
      }
    }
    if (state.project && Array.isArray(state.project.tracks?.track1) && state.project.tracks.track1.length >= 1) {
      const v1Lane = el.track1Lane;
      const t1 = state.project.tracks.track1;
      if (v1Lane) {
        const makeEdgeBtn = (edge, clip) => {
          const t = edge === 'start' ? getTimelineStartFade(clip.id) : getTimelineEndFade(clip.id);
          const r = t ? Math.max(1, Math.round(Number(t.rampFrames) || 1)) : 0;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `tl-junction-btn tl-junction-edge-${edge}`;
          const posPx = edge === 'start'
            ? 2
            : Math.max(24, ((clip.timelineStartFrame || 0) + getClipDurationFrames(clip, 'track1')) * state.pxPerFrame);
          btn.style.left = `${posPx}px`;
          let iconName = 'contrast';
          let titleText = edge === 'start'
            ? 'Add Fade Black / Fade White to first frames'
            : 'Add Fade Black / Fade White to last frames';
          if (t && t.type === 'fade_black') {
            btn.classList.add('active', 'fade-black');
            iconName = 'contrast';
            titleText = edge === 'start' ? `Fade In Black (first ${r}f)` : `Fade Out Black (last ${r}f)`;
          } else if (t && t.type === 'fade_white') {
            btn.classList.add('active', 'fade-white');
            iconName = 'brightness_high';
            titleText = edge === 'start' ? `Fade In White (first ${r}f)` : `Fade Out White (last ${r}f)`;
          }
          const fid = edge === 'start' ? TIMELINE_START_ID : clip.id;
          const tid = edge === 'start' ? clip.id : TIMELINE_END_ID;
          if (
            state.transitionPopover &&
            state.transitionPopover.fromClipId === fid &&
            state.transitionPopover.toClipId === tid
          ) {
            btn.classList.add('open');
          }
          btn.title = titleText;
          if (t && t.type === 'ai_morph') {
            btn.innerHTML = isMorphBusy
              ? '<picture class="gcut-loader tl-ai-morph-loader" aria-hidden="true"><source media="(prefers-reduced-motion: reduce)" srcset="/gcut_loader_still.png?v=20261225a" /><img src="/gcut_loader.webp?v=20261225a" alt="" class="gcut-loader-img" /></picture>'
              : '<img src="/gcut_loader_still.png?v=20261225a" alt="" class="tl-ai-morph-icon" aria-hidden="true" />';
          } else {
            btn.innerHTML = `<span class="material-symbols-rounded">${iconName}</span>`;
          }
          btn.addEventListener('mousedown', (e) => e.stopPropagation());
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openEdgeTransitionPopover(edge, clip, btn);
          });
          v1Lane.appendChild(btn);
        };
        makeEdgeBtn('start', t1[0]);
        makeEdgeBtn('end', t1[t1.length - 1]);
      }
    }
    renderFilterLaneClips();
    renderTextLaneClips();
    scheduleStaleAiMorphRegens();
  }

  function closeTransitionPopover() {
    state.transitionPopover = null;
    if (el.transitionPopover) {
      el.transitionPopover.classList.add('hidden');
      el.transitionPopover.classList.remove('is-edge-mode');
    }
    if (el.transitionPopoverTitleText) {
      el.transitionPopoverTitleText.textContent = 'Junction Transition';
    }
    Array.from(document.querySelectorAll('.tl-junction-btn.open')).forEach((b) =>
      b.classList.remove('open')
    );
  }

  function refreshTransitionPopoverUI() {
    if (!state.transitionPopover || !state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    if (state.transitionPopover.edge) {
      const edge = state.transitionPopover.edge;
      const clip = edge === 'start' ? t1[0] : t1[t1.length - 1];
      const expectedFrom = edge === 'start' ? TIMELINE_START_ID : clip?.id;
      const expectedTo = edge === 'start' ? clip?.id : TIMELINE_END_ID;
      if (!clip || expectedFrom !== state.transitionPopover.fromClipId || expectedTo !== state.transitionPopover.toClipId) {
        closeTransitionPopover();
        return;
      }
      const src = getSourceById(clip.sourceId);
      const dur = getClipDurationFrames(clip, 'track1');
      const maxEdgeRamp = getMaxEdgeFadeFrames(clip, edge);
      const canEdgeFade = maxEdgeRamp >= 1;
      const activeTrans = edge === 'start' ? getTimelineStartFade(clip.id) : getTimelineEndFade(clip.id);
      const activeType = activeTrans ? activeTrans.type : 'none';
      el.transitionPopover.classList.add('is-edge-mode');
      if (el.transitionPopoverTitleText) {
        el.transitionPopoverTitleText.textContent = edge === 'start' ? 'Start Fade (First Video)' : 'End Fade (Last Video)';
      }
      el.transitionPopoverMeta.textContent = `${src?.name || (edge === 'start' ? 'First Clip' : 'Last Clip')} (${dur}f)`;
      el.transOptFadeBlackBtn.disabled = !canEdgeFade;
      el.transOptFadeBlackHint.textContent = canEdgeFade
        ? (edge === 'start' ? 'Fades first X frames from black (0f duration change)' : 'Fades last X frames to black (0f duration change)')
        : 'Requires >= 2 frames available';
      el.transOptFadeWhiteBtn.disabled = !canEdgeFade;
      el.transOptFadeWhiteHint.textContent = canEdgeFade
        ? (edge === 'start' ? 'Fades first X frames from white (0f duration change)' : 'Fades last X frames to white (0f duration change)')
        : 'Requires >= 2 frames available';
      Array.from(el.transitionPopover.querySelectorAll('.transition-opt-btn')).forEach((b) => {
        b.classList.toggle('selected', b.dataset.transitionType === activeType);
      });
      const showRamp = isFadeTransition(activeType) && canEdgeFade;
      el.transitionRampRow.classList.toggle('hidden', !showRamp);
      if (showRamp) {
        const rampVal = Math.max(1, Math.min(maxEdgeRamp, Number(activeTrans.rampFrames) || Math.min(12, maxEdgeRamp)));
        el.transitionRampInput.min = '1';
        el.transitionRampInput.max = String(maxEdgeRamp);
        el.transitionRampInput.value = String(rampVal);
        if (el.transitionRampLabelText) {
          el.transitionRampLabelText.textContent = edge === 'start' ? 'Fade frames (first X):' : 'Fade frames (last X):';
        }
        el.transitionRampMaxHint.textContent = `Max: ${maxEdgeRamp}f (${(rampVal / FPS).toFixed(2)}s)`;
        el.transitionRampMinusBtn.disabled = rampVal <= 1;
        el.transitionRampPlusBtn.disabled = rampVal >= maxEdgeRamp;
      }
      if (el.transitionAiMorphRow) el.transitionAiMorphRow.classList.add('hidden');
      return;
    }

    el.transitionPopover.classList.remove('is-edge-mode');
    if (el.transitionPopoverTitleText) {
      el.transitionPopoverTitleText.textContent = 'Junction Transition';
    }
    const idx = t1.findIndex((c) => c.id === state.transitionPopover.fromClipId);
    if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== state.transitionPopover.toClipId) {
      closeTransitionPopover();
      return;
    }

    const clipA = t1[idx];
    const clipB = t1[idx + 1];
    const srcA = getSourceById(clipA.sourceId);
    const srcB = getSourceById(clipB.sourceId);
    const durA = getClipDurationFrames(clipA, 'track1');
    const durB = getClipDurationFrames(clipB, 'track1');
    const activeTrans = getAdjacentTransition(clipA.id, clipB.id);
    const activeType = activeTrans ? activeTrans.type : 'none';

    el.transitionPopoverMeta.textContent = `${srcA?.name || 'Clip A'} (${durA}f) → ${srcB?.name || 'Clip B'} (${durB}f)`;

    const canTransform = canUseTransitionType('transform', durA, durB, 1);
    const maxFadeRamp = getMaxRampFrames(clipA, clipB, 'fade_black');
    const canFade = canUseTransitionType('fade_black', durA, durB, maxFadeRamp);
    const maxSlideRamp = getMaxRampFrames(clipA, clipB, 'slide_left');
    const canSlide = canUseTransitionType('slide_left', durA, durB, maxSlideRamp);
    const maxFFRamp = getMaxRampFrames(clipA, clipB, 'fast_forward');
    const canFF = canUseTransitionType('fast_forward', durA, durB, maxFFRamp);
    const maxFBRamp = getMaxRampFrames(clipA, clipB, 'fast_backward');
    const canFB = canUseTransitionType('fast_backward', durA, durB, maxFBRamp);
    const maxMorphRamp = getMaxRampFrames(clipA, clipB, 'ai_morph');
    const canMorph = canUseTransitionType('ai_morph', durA, durB, maxMorphRamp);
    const defMorphR = getDefaultTransitionRampFrames('ai_morph', Math.max(2, maxMorphRamp));
    if (el.transOptAiMorphBtn) el.transOptAiMorphBtn.disabled = !canMorph;
    if (el.transOptAiMorphHint) {
      const fpsNote = getProjectTargetFps() === 48 ? ' (choose frames & engine)' : '';
      el.transOptAiMorphHint.textContent = canMorph
        ? (activeType === 'ai_morph' ? 'Click to change frames & engine' : `Choose frames & RIFE / FFmpeg${fpsNote}`)
        : 'Requires >= 1 frame on both clips';
    }

    el.transOptTransformBtn.disabled = !canTransform;
    el.transOptTransformHint.textContent = canTransform
      ? 'Blends last & first frame (-1f duration)'
      : 'Requires >= 3 frames on both clips';

    el.transOptFadeBlackBtn.disabled = !canFade;
    el.transOptFadeBlackHint.textContent = canFade
      ? 'Symmetrical ramp + 1f black (+1f duration)'
      : 'Requires >= 7 frames each + body room';

    el.transOptFadeWhiteBtn.disabled = !canFade;
    el.transOptFadeWhiteHint.textContent = canFade
      ? 'Symmetrical ramp + 1f white (+1f duration)'
      : 'Requires >= 7 frames each + body room';

    const defSlideR = getDefaultTransitionRampFrames('slide_left', Math.max(2, maxSlideRamp));
    const slideHintText = canSlide ? `Overlap −${defSlideR}f (${(defSlideR / FPS).toFixed(2)}s)` : 'Needs >= 4f + room';
    [
      [el.transOptSlideLeftBtn, el.transOptSlideLeftHint],
      [el.transOptSlideRightBtn, el.transOptSlideRightHint],
      [el.transOptSlideUpBtn, el.transOptSlideUpHint],
      [el.transOptSlideDownBtn, el.transOptSlideDownHint],
    ].forEach(([b, h]) => {
      if (b) b.disabled = !canSlide;
      if (h) h.textContent = slideHintText;
    });

    const defFFR = getDefaultTransitionRampFrames('fast_forward', Math.max(2, maxFFRamp));
    if (el.transOptFastForwardBtn) el.transOptFastForwardBtn.disabled = !canFF;
    if (el.transOptFastForwardHint) {
      el.transOptFastForwardHint.textContent = canFF
        ? `4× scrub both ends (${2 * defFFR}f burst, −${6 * defFFR}f)`
        : 'Requires >= 9f each + 4×frames room';
    }

    const defFBR = getDefaultTransitionRampFrames('fast_backward', Math.max(2, maxFBRamp));
    if (el.transOptFastBackwardBtn) el.transOptFastBackwardBtn.disabled = !canFB;
    if (el.transOptFastBackwardHint) {
      el.transOptFastBackwardHint.textContent = canFB
        ? `4× rewind Clip A tail (+${defFBR}f)`
        : 'Requires >= 8f on Clip A';
    }

    Array.from(el.transitionPopover.querySelectorAll('.transition-opt-btn')).forEach((b) => {
      const bt = b.dataset.transitionType;
      b.classList.toggle('selected', bt === activeType);
      if (isOverlapTransition(bt) && !isSlideTransition(bt)) {
        b.disabled = !canSlide;
        const hintEl = b.querySelector('.transition-opt-hint');
        if (hintEl) {
          const defR = getDefaultTransitionRampFrames(bt, Math.max(2, maxSlideRamp));
          hintEl.textContent = canSlide ? `Overlap −${defR}f (${(defR / FPS).toFixed(2)}s)` : 'Needs >= 4f + room';
        }
      }
    });

    syncTransitionGroupsUI(activeType);
    const hasRamp = activeType !== 'none' && activeType !== 'transform';
    const activeMinRamp = hasRamp ? getMinTransitionRampFrames(activeType) : 1;
    const activeMaxRamp = hasRamp ? getMaxRampFrames(clipA, clipB, activeType) : 0;
    el.transitionRampRow.classList.toggle('hidden', !hasRamp || activeMaxRamp < activeMinRamp);
    if (hasRamp && activeMaxRamp >= activeMinRamp) {
      const rampVal = Math.max(
        activeMinRamp,
        Math.min(activeMaxRamp, activeTrans.rampFrames || getDefaultTransitionRampFrames(activeType, activeMaxRamp))
      );
      el.transitionRampInput.min = String(activeMinRamp);
      el.transitionRampInput.max = String(activeMaxRamp);
      el.transitionRampInput.value = String(rampVal);
      if (el.transitionRampLabelText) {
        if (activeType === 'ai_morph') el.transitionRampLabelText.textContent = 'Extra frames inserted:';
        else if (isFadeTransition(activeType)) el.transitionRampLabelText.textContent = 'Ramp frames (each side):';
        else if (isOverlapTransition(activeType)) el.transitionRampLabelText.textContent = `${getTransitionDisplayLabel(activeType)} (overlap):`;
        else if (activeType === 'fast_forward') el.transitionRampLabelText.textContent = 'Burst frames (per side):';
        else el.transitionRampLabelText.textContent = 'Rewind frames (4× burst):';
      }
      if (activeType === 'ai_morph') {
        const fps48Note = getProjectTargetFps() === 48 ? ` (=${rampVal * 2}f @ 48p)` : '';
        el.transitionRampMaxHint.textContent = `Max: ${activeMaxRamp}f (+${rampVal}f, ${(rampVal / FPS).toFixed(2)}s)${fps48Note}`;
      } else if (isFadeTransition(activeType)) {
        el.transitionRampMaxHint.textContent = `Max: ${activeMaxRamp}f (span ${2 * rampVal + 1}f)`;
      } else if (isOverlapTransition(activeType)) {
        el.transitionRampMaxHint.textContent = `Max: ${activeMaxRamp}f (−${rampVal}f, ${(rampVal / FPS).toFixed(2)}s)`;
      } else if (activeType === 'fast_forward') {
        el.transitionRampMaxHint.textContent = `Max: ${activeMaxRamp}f (${2 * rampVal}f burst, −${6 * rampVal}f)`;
      } else {
        el.transitionRampMaxHint.textContent = `Max: ${activeMaxRamp}f (${4 * rampVal}f src, +${rampVal}f)`;
      }
      el.transitionRampMinusBtn.disabled = rampVal <= activeMinRamp;
      el.transitionRampPlusBtn.disabled = rampVal >= activeMaxRamp;
    }

    const isMorphActive = activeType === 'ai_morph';
    if (el.transitionAiMorphRow) {
      el.transitionAiMorphRow.classList.toggle('hidden', !isMorphActive);
    }
    if (isMorphActive && el.transitionAiMorphRow) {
      const rampVal = Math.max(2, Math.min(24, Number(activeTrans.rampFrames) || 8));
      Array.from(el.transitionAiMorphRow.querySelectorAll('.ai-morph-preset-btn')).forEach((pb) => {
        pb.classList.toggle('active', Number(pb.dataset.morphFrames) === rampVal);
      });
      if (el.transitionAiMorphEngineSelect) {
        el.transitionAiMorphEngineSelect.value = normalizeMorphEngine(activeTrans.morphEngine);
      }
      if (el.transitionAiMorphUpscaleSelect) {
        el.transitionAiMorphUpscaleSelect.value = normalizeMorphUpscaleMode(activeTrans.upscaleMode);
      }
      const pairKey = getAiMorphPairKey(clipA.id, clipB.id);
      const isBusy = state.bridgeInflight.has(pairKey);
      const isPromoting = state.bridgePromotingPairKey === pairKey;
      const errMsg = state.bridgeErrors.get(pairKey)?.message;
      const expectedKey = computeAiMorphClientKey(clipA, clipB, activeTrans);
      const isFresh = activeTrans.bridgeClientKey === expectedKey && Boolean(activeTrans.bridgeMeta);
      if (el.transitionAiMorphRegenBtn) el.transitionAiMorphRegenBtn.disabled = isBusy || isPromoting;
      if (el.transitionAiMorphPromoteBtn) el.transitionAiMorphPromoteBtn.disabled = isBusy || isPromoting;
      if (el.aiMorphMiniLoader) el.aiMorphMiniLoader.classList.toggle('hidden', !(isBusy || isPromoting));
      if (el.transitionAiMorphStatus) {
        el.transitionAiMorphStatus.classList.remove('ready', 'busy', 'error');
        if (isPromoting) {
          el.transitionAiMorphStatus.classList.add('busy');
          el.transitionAiMorphStatus.textContent = 'Converting to separate clip in Sources…';
        } else if (isBusy) {
          el.transitionAiMorphStatus.classList.add('busy');
          el.transitionAiMorphStatus.textContent = 'Generating smooth bridge frames…';
        } else if (errMsg) {
          el.transitionAiMorphStatus.classList.add('error');
          el.transitionAiMorphStatus.textContent = `Error: ${errMsg}`;
        } else if (isFresh) {
          const engLabel = activeTrans.bridgeEngineUsed === 'rife' ? 'RIFE AI' : 'FFmpeg Flow';
          const upMode = normalizeMorphUpscaleMode(activeTrans.upscaleMode);
          const upTag =
            upMode === 'none'
              ? ''
              : ` + ${activeTrans.bridgeUpscalerUsed === 'realesrgan' ? 'Real-ESRGAN' : 'FFmpeg CAS'} (${upMode === 'upscale_2x' ? '2×' : '1×'})`;
          const resNote = activeTrans.bridgeMeta.width && activeTrans.bridgeMeta.height
            ? ` ${activeTrans.bridgeMeta.width}×${activeTrans.bridgeMeta.height}`
            : '';
          el.transitionAiMorphStatus.classList.add('ready');
          el.transitionAiMorphStatus.textContent = `Ready • ${engLabel}${upTag} • ${activeTrans.bridgeMeta.frames}f${resNote} cached`;
        } else {
          el.transitionAiMorphStatus.textContent = 'Queued for generation…';
        }
      }
    }
  }

  function openEdgeTransitionPopover(edge, clip, anchorBtn) {
    const fromClipId = edge === 'start' ? TIMELINE_START_ID : clip.id;
    const toClipId = edge === 'start' ? clip.id : TIMELINE_END_ID;
    if (
      state.transitionPopover &&
      state.transitionPopover.fromClipId === fromClipId &&
      state.transitionPopover.toClipId === toClipId
    ) {
      closeTransitionPopover();
      return;
    }
    closeFxMenuPopover();
    closeTextMenuPopover();
    closeInterpQueuePopover();
    state.transitionPopover = { fromClipId, toClipId, edge };
    el.transitionPopover.classList.remove('hidden');
    refreshTransitionPopoverUI();

    const btnRect = anchorBtn.getBoundingClientRect();
    const popRect = el.transitionPopover.getBoundingClientRect();
    const popW = popRect.width || 288;
    const popH = popRect.height || 220;
    let left = Math.round(btnRect.left + btnRect.width / 2 - popW / 2);
    left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));
    let top = Math.round(btnRect.top - popH - 10);
    if (top < 8) top = Math.round(btnRect.bottom + 10);
    top = Math.max(8, Math.min(window.innerHeight - popH - 8, top));
    el.transitionPopover.style.left = `${left}px`;
    el.transitionPopover.style.top = `${top}px`;

    Array.from(document.querySelectorAll('.tl-junction-btn')).forEach((b) =>
      b.classList.toggle('open', b === anchorBtn)
    );
  }

  function openTransitionPopover(clipA, clipB, anchorBtn) {
    if (
      state.transitionPopover &&
      state.transitionPopover.fromClipId === clipA.id &&
      state.transitionPopover.toClipId === clipB.id
    ) {
      closeTransitionPopover();
      return;
    }

    closeFxMenuPopover();
    closeInterpQueuePopover();
    state.transitionPopover = { fromClipId: clipA.id, toClipId: clipB.id, edge: null };
    el.transitionPopover.classList.remove('hidden');
    refreshTransitionPopoverUI();

    const btnRect = anchorBtn.getBoundingClientRect();
    const popRect = el.transitionPopover.getBoundingClientRect();
    const popW = popRect.width || 288;
    const popH = popRect.height || 260;

    let left = Math.round(btnRect.left + btnRect.width / 2 - popW / 2);
    left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));

    let top = Math.round(btnRect.top - popH - 10);
    if (top < 8) {
      top = Math.round(btnRect.bottom + 10);
    }
    top = Math.max(8, Math.min(window.innerHeight - popH - 8, top));

    el.transitionPopover.style.left = `${left}px`;
    el.transitionPopover.style.top = `${top}px`;

    Array.from(document.querySelectorAll('.tl-junction-btn')).forEach((b) =>
      b.classList.toggle('open', b === anchorBtn)
    );
  }

  const TRANSITION_GROUPS_STORAGE_KEY = 'gcut_transition_groups_open';
  const AI_MORPH_PREFS_STORAGE_KEY = 'gcut_ai_morph_prefs';
  const DEFAULT_TRANSITION_GROUPS_OPEN = {
    zoom: false,
    whip: false,
    shapes: false,
    slide: false,
    speed: false,
  };
  const TRANSITION_GROUP_TYPES = {
    zoom: ['zoom_in', 'zoom_out'],
    whip: ['whip_left', 'whip_right', 'whip_up', 'whip_down'],
    shapes: ['glitch', 'circle_open', 'circle_close', 'radial', 'pixelize', 'squeeze'],
    slide: ['slide_left', 'slide_right', 'slide_up', 'slide_down'],
    speed: ['fast_forward', 'fast_backward'],
  };

  function loadTransitionGroupsOpen() {
    const out = { ...DEFAULT_TRANSITION_GROUPS_OPEN };
    try {
      const raw = JSON.parse(localStorage.getItem(TRANSITION_GROUPS_STORAGE_KEY) || '{}');
      if (raw && typeof raw === 'object') {
        for (const k of Object.keys(out)) {
          if (typeof raw[k] === 'boolean') out[k] = raw[k];
        }
      }
    } catch {}
    return out;
  }

  function saveTransitionGroupsOpen() {
    try {
      localStorage.setItem(TRANSITION_GROUPS_STORAGE_KEY, JSON.stringify(state.transitionGroupsOpen || DEFAULT_TRANSITION_GROUPS_OPEN));
    } catch {}
  }

  function syncTransitionGroupsUI(activeType = null) {
    if (!state.transitionGroupsOpen) state.transitionGroupsOpen = loadTransitionGroupsOpen();
    if (!el.transitionPopover) return;
    let curActive = activeType;
    if (curActive === null && state.transitionPopover && !state.transitionPopover.edge && state.project) {
      const t = getAdjacentTransition(state.transitionPopover.fromClipId, state.transitionPopover.toClipId);
      curActive = t ? t.type : 'none';
    }
    el.transitionPopover.querySelectorAll('.transition-group[data-transition-group]').forEach((grp) => {
      const key = grp.dataset.transitionGroup;
      const isOpen = Boolean(state.transitionGroupsOpen[key]);
      grp.classList.toggle('is-open', isOpen);
      const toggleBtn = grp.querySelector('.transition-group-toggle');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      const dot = grp.querySelector('.transition-group-dot');
      if (dot) {
        const hasActive = Boolean(curActive && (TRANSITION_GROUP_TYPES[key] || []).includes(curActive));
        dot.classList.toggle('hidden', isOpen || !hasActive);
      }
    });
  }

  function clampTransitionPopoverToViewport() {
    if (!el.transitionPopover || el.transitionPopover.classList.contains('hidden')) return;
    const popRect = el.transitionPopover.getBoundingClientRect();
    const popW = popRect.width || 344;
    const popH = popRect.height || 260;
    const curLeft = parseFloat(el.transitionPopover.style.left) || popRect.left || 8;
    const curTop = parseFloat(el.transitionPopover.style.top) || popRect.top || 8;
    const nextLeft = Math.max(8, Math.min(window.innerWidth - popW - 8, Math.round(curLeft)));
    const nextTop = Math.max(8, Math.min(window.innerHeight - popH - 8, Math.round(curTop)));
    el.transitionPopover.style.left = `${nextLeft}px`;
    el.transitionPopover.style.top = `${nextTop}px`;
  }

  function loadAiMorphSetupPrefs() {
    const fallbackEngine = state.systemStatus?.rifeFound ? 'rife' : 'ffmpeg';
    try {
      const raw = JSON.parse(localStorage.getItem(AI_MORPH_PREFS_STORAGE_KEY) || '{}');
      const f = Math.max(2, Math.min(24, Math.round(Number(raw.frames) || 8)));
      const eng = raw.engine === 'rife' || raw.engine === 'ffmpeg' ? raw.engine : fallbackEngine;
      return { frames: f, engine: eng === 'rife' && !state.systemStatus?.rifeFound ? 'ffmpeg' : eng };
    } catch {
      return { frames: 8, engine: fallbackEngine };
    }
  }

  function saveAiMorphSetupPrefs(frames, engine) {
    try {
      localStorage.setItem(AI_MORPH_PREFS_STORAGE_KEY, JSON.stringify({
        frames: Math.max(2, Math.min(24, Math.round(Number(frames) || 8))),
        engine: engine === 'rife' ? 'rife' : 'ffmpeg',
      }));
    } catch {}
  }

  function closeAiMorphSetupModal() {
    state.aiMorphSetupContext = null;
    if (el.aiMorphSetupModal) el.aiMorphSetupModal.classList.add('hidden');
  }

  function renderAiMorphSetupModalUI() {
    const ctx = state.aiMorphSetupContext;
    if (!ctx || !el.aiMorphSetupModal) return;
    const rifeFound = Boolean(state.systemStatus?.rifeFound);
    const maxR = Math.max(2, Math.min(24, Number(ctx.maxRamp) || 24));
    ctx.frames = Math.max(2, Math.min(maxR, Math.round(Number(ctx.frames) || 8)));
    if (ctx.engine === 'rife' && !rifeFound) ctx.engine = 'ffmpeg';

    if (el.aiMorphSetupFramesInput) {
      el.aiMorphSetupFramesInput.min = '2';
      el.aiMorphSetupFramesInput.max = String(maxR);
      el.aiMorphSetupFramesInput.value = String(ctx.frames);
    }
    if (el.aiMorphSetupMinusBtn) el.aiMorphSetupMinusBtn.disabled = ctx.frames <= 2;
    if (el.aiMorphSetupPlusBtn) el.aiMorphSetupPlusBtn.disabled = ctx.frames >= maxR;
    if (el.aiMorphSetupFramesHint) {
      const fps48Note = getProjectTargetFps() === 48 ? ` (= ${ctx.frames * 2}f @ 48p)` : '';
      el.aiMorphSetupFramesHint.textContent = `${ctx.frames} frames (${(ctx.frames / FPS).toFixed(2)}s)${fps48Note}`;
    }
    el.aiMorphSetupModal.querySelectorAll('.ai-morph-setup-preset').forEach((pb) => {
      const n = Number(pb.dataset.setupFrames) || 8;
      pb.disabled = n > maxR;
      pb.classList.toggle('active', n === ctx.frames);
    });
    if (el.aiMorphSetupEngineRifeBtn) {
      el.aiMorphSetupEngineRifeBtn.disabled = !rifeFound;
      el.aiMorphSetupEngineRifeBtn.classList.toggle('selected', ctx.engine === 'rife' && rifeFound);
    }
    if (el.aiMorphSetupRifeSub) {
      el.aiMorphSetupRifeSub.textContent = rifeFound ? 'Fast GPU neural frames' : 'Not installed';
    }
    if (el.aiMorphSetupEngineFfmpegBtn) {
      el.aiMorphSetupEngineFfmpegBtn.classList.toggle('selected', ctx.engine === 'ffmpeg');
    }
  }

  function openAiMorphSetupModal() {
    if (!state.transitionPopover || state.transitionPopover.edge || !state.project || !el.aiMorphSetupModal) return;
    const { fromClipId, toClipId } = state.transitionPopover;
    const t1 = state.project.tracks?.track1 || [];
    const idx = t1.findIndex((c) => c.id === fromClipId);
    if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== toClipId) return;
    const clipA = t1[idx];
    const clipB = t1[idx + 1];
    const srcA = getSourceById(clipA.sourceId);
    const srcB = getSourceById(clipB.sourceId);
    const durA = getClipDurationFrames(clipA, 'track1');
    const durB = getClipDurationFrames(clipB, 'track1');
    const maxRamp = getMaxRampFrames(clipA, clipB, 'ai_morph');
    if (!canUseTransitionType('ai_morph', durA, durB, maxRamp)) {
      showToast('AI Morph Bridge requires at least 1 frame on both adjacent clips.', 'warn');
      return;
    }

    const activeTrans = getAdjacentTransition(clipA.id, clipB.id);
    const prefs = loadAiMorphSetupPrefs();
    const initFrames = activeTrans && activeTrans.type === 'ai_morph'
      ? Math.max(2, Math.min(maxRamp, Number(activeTrans.rampFrames) || 8))
      : Math.max(2, Math.min(maxRamp, prefs.frames));
    let initEngine = prefs.engine;
    if (activeTrans && activeTrans.type === 'ai_morph') {
      const ae = normalizeMorphEngine(activeTrans.morphEngine);
      if (ae === 'rife' || ae === 'ffmpeg') initEngine = ae;
    }
    if (initEngine === 'rife' && !state.systemStatus?.rifeFound) initEngine = 'ffmpeg';

    state.aiMorphSetupContext = {
      fromClipId,
      toClipId,
      frames: initFrames,
      engine: initEngine,
      maxRamp,
    };
    if (el.aiMorphSetupMeta) {
      el.aiMorphSetupMeta.textContent = `${srcA?.name || 'Clip A'} (${durA}f) → ${srcB?.name || 'Clip B'} (${durB}f)`;
    }
    renderAiMorphSetupModalUI();
    el.aiMorphSetupModal.classList.remove('hidden');
  }

  function applyJunctionTransition(nextType, explicitRamp = null, explicitMorphEngine = null) {
    if (!state.transitionPopover || !state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    if (state.transitionPopover.edge) {
      if (nextType !== 'none' && !isFadeTransition(nextType)) return;
      const edge = state.transitionPopover.edge;
      const clip = edge === 'start' ? t1[0] : t1[t1.length - 1];
      if (!clip) {
        closeTransitionPopover();
        return;
      }
      const fromClipId = edge === 'start' ? TIMELINE_START_ID : clip.id;
      const toClipId = edge === 'start' ? clip.id : TIMELINE_END_ID;
      const maxEdgeRamp = getMaxEdgeFadeFrames(clip, edge);
      if (nextType !== 'none' && maxEdgeRamp < 1) {
        showToast('Fade requires at least 2 available frames on this clip.', 'warn');
        return;
      }
      const existingIdx = (state.project.transitions || []).findIndex(
        (t) => t.fromClipId === fromClipId && t.toClipId === toClipId
      );
      const existing = existingIdx !== -1 ? state.project.transitions[existingIdx] : null;
      const desiredRamp = nextType === 'none'
        ? 0
        : Math.max(1, Math.min(maxEdgeRamp, Math.round(
            explicitRamp !== null
              ? Number(explicitRamp)
              : existing && isFadeTransition(existing.type)
                ? Number(existing.rampFrames)
                : Math.min(12, maxEdgeRamp)
          ) || 1));
      if (
        (nextType === 'none' && !existing) ||
        (existing && existing.type === nextType && existing.rampFrames === desiredRamp)
      ) {
        if (nextType === 'none') closeTransitionPopover();
        return;
      }
      pushUndoState();
      if (!Array.isArray(state.project.transitions)) state.project.transitions = [];
      if (nextType === 'none') {
        if (existingIdx !== -1) state.project.transitions.splice(existingIdx, 1);
      } else {
        const nextObj = { fromClipId, toClipId, type: nextType, rampFrames: desiredRamp };
        if (existingIdx !== -1) state.project.transitions[existingIdx] = nextObj;
        else state.project.transitions.push(nextObj);
      }
      renderTimelineAndInspector();
      if (nextType === 'none') closeTransitionPopover();
      else refreshTransitionPopoverUI();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      return;
    }
    const idx = t1.findIndex((c) => c.id === state.transitionPopover.fromClipId);
    if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== state.transitionPopover.toClipId) {
      closeTransitionPopover();
      return;
    }

    const clipA = t1[idx];
    const clipB = t1[idx + 1];
    const durA = getClipDurationFrames(clipA, 'track1');
    const durB = getClipDurationFrames(clipB, 'track1');
    const maxRamp = getMaxRampFrames(clipA, clipB, nextType);

    if (!canUseTransitionType(nextType, durA, durB, maxRamp)) {
      if (nextType === 'transform') {
        showToast('Transform requires both adjacent clips to be at least 3 frames.', 'warn');
      } else if (isFadeTransition(nextType)) {
        showToast('Fade transitions require both adjacent clips to be at least 7 frames.', 'warn');
      } else if (isOverlapTransition(nextType)) {
        showToast('Overlap transitions require at least 4 frames and available body room on both clips.', 'warn');
      } else if (nextType === 'fast_forward') {
        showToast('Fast Forward requires at least 9 frames and 4×burst room on both clips.', 'warn');
      } else if (nextType === 'fast_backward') {
        showToast('Fast Backward requires at least 8 frames on Clip A.', 'warn');
      } else if (nextType === 'ai_morph') {
        showToast('AI Morph Bridge requires at least 1 frame on both adjacent clips.', 'warn');
      }
      return;
    }

    const existingIdx = (state.project.transitions || []).findIndex(
      (t) => t.fromClipId === clipA.id && t.toClipId === clipB.id
    );
    const existing = existingIdx !== -1 ? state.project.transitions[existingIdx] : null;
    const oldDelta = getTransitionNetDelta(existing);
    const oldClipBStart = clipB.timelineStartFrame || 0;

    let desiredRamp = 1;
    const hasRampType = nextType !== 'none' && nextType !== 'transform';
    if (hasRampType) {
      const minR = getMinTransitionRampFrames(nextType);
      const sameCategory =
        existing &&
        (existing.type === nextType ||
          (isOverlapTransition(existing.type) && isOverlapTransition(nextType)) ||
          (isFadeTransition(existing.type) && isFadeTransition(nextType)));
      const baseRamp =
        explicitRamp !== null
          ? Number(explicitRamp)
          : sameCategory
            ? existing.rampFrames
            : getDefaultTransitionRampFrames(nextType, maxRamp);
      desiredRamp = Math.max(minR, Math.min(maxRamp, Math.round(baseRamp) || minR));
    }
    const newDelta = getTransitionNetDelta(nextType, desiredRamp);

    const desiredMorphEngine = nextType === 'ai_morph'
      ? (explicitMorphEngine
          ? normalizeMorphEngine(explicitMorphEngine)
          : (existing && existing.type === 'ai_morph' ? normalizeMorphEngine(existing.morphEngine) : 'auto'))
      : null;
    const sameMorphEngine = nextType !== 'ai_morph' ||
      !existing ||
      existing.type !== 'ai_morph' ||
      normalizeMorphEngine(existing.morphEngine) === desiredMorphEngine;

    if (
      (nextType === 'none' && !existing) ||
      (existing && existing.type === nextType && (!hasRampType || existing.rampFrames === desiredRamp) && sameMorphEngine)
    ) {
      if (nextType === 'none' || nextType === 'transform') closeTransitionPopover();
      return;
    }

    pushUndoState();
    if (!Array.isArray(state.project.transitions)) state.project.transitions = [];
    let appliedTransObj = null;
    if (nextType === 'none') {
      if (existingIdx !== -1) state.project.transitions.splice(existingIdx, 1);
    } else {
      const nextObj = {
        fromClipId: clipA.id,
        toClipId: clipB.id,
        type: nextType,
        rampFrames: desiredRamp,
      };
      if (nextType === 'ai_morph') {
        nextObj.morphEngine = desiredMorphEngine || 'auto';
        nextObj.upscaleMode =
          existing && existing.type === 'ai_morph' ? normalizeMorphUpscaleMode(existing.upscaleMode) : 'none';
        if (
          existing &&
          existing.type === 'ai_morph' &&
          existing.rampFrames === desiredRamp &&
          normalizeMorphEngine(existing.morphEngine) === nextObj.morphEngine &&
          normalizeMorphUpscaleMode(existing.upscaleMode) === nextObj.upscaleMode
        ) {
          copyAiMorphMetaFields(existing, nextObj);
        }
      }
      appliedTransObj = nextObj;
      if (existingIdx !== -1) state.project.transitions[existingIdx] = nextObj;
      else state.project.transitions.push(nextObj);
    }

    repackTrack1();
    const netDelta = newDelta - oldDelta;
    if (netDelta > 0) {
      shiftAudioFromSegmentStart(oldClipBStart, netDelta);
    } else if (netDelta < 0) {
      applyAudioCutRipple(oldClipBStart + netDelta, oldClipBStart);
    }

    renderTimelineAndInspector();
    if (nextType === 'none' || nextType === 'transform') {
      closeTransitionPopover();
    } else {
      refreshTransitionPopoverUI();
    }
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    if (nextType === 'ai_morph' && appliedTransObj) {
      const expectedKey = computeAiMorphClientKey(clipA, clipB, appliedTransObj);
      if (appliedTransObj.bridgeClientKey === expectedKey && appliedTransObj.bridgeHash && appliedTransObj.bridgeMeta) {
        loadBridgePreviewSprite(state.project.id, appliedTransObj.bridgeHash, appliedTransObj.bridgeMeta);
      } else {
        requestAiMorphBridgeGeneration(clipA, clipB, appliedTransObj);
      }
    }
  }

  function startClipDrag(downEvent, trackKey, clip, clipEl) {
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    const isA0 = trackKey === 'track0';
    const isManualAudio = MANUAL_AUDIO_TRACK_KEYS.includes(trackKey);
    const avGroup = trackKey === 'track1' || isManualAudio ? getAvLockGroup(clip) : null;
    const isAvAudioDriven = Boolean(isManualAudio && avGroup);
    const origStartFrame = clip.timelineStartFrame || 0;
    const origA0Dur = isA0 ? getClipDurationFrames(clip, 'track0') : 0;
    const beforeJunctions = trackKey === 'track1' || isAvAudioDriven ? snapshotValidJunctions() : [];

    const audioDragItems = isManualAudio && !isAvAudioDriven
      ? getActiveAudioTargetItems(clip).map((it) => ({
          clip: it.clip,
          origStart: it.clip.timelineStartFrame || 0,
          durationFrames: getClipDurationFrames(it.clip, it.trackKey),
        }))
      : [];
    const audioOrigMinStart =
      audioDragItems.length > 0 ? Math.min(...audioDragItems.map((it) => it.origStart)) : origStartFrame;
    const audioOrigMaxEnd =
      audioDragItems.length > 0
        ? Math.max(...audioDragItems.map((it) => it.origStart + it.durationFrames))
        : origStartFrame + getClipDurationFrames(clip, trackKey);
    const audioGroupSpan = Math.max(1, audioOrigMaxEnd - audioOrigMinStart);
    const audioDragIdSet = new Set(audioDragItems.map((it) => it.clip.id));
    const audioLockGroupId =
      audioDragItems.length >= 2 && typeof clip.lockGroupId === 'string' ? clip.lockGroupId.trim() : null;
    let currentAudioTrackKey = trackKey;
    const manualAudioLaneEls = [
      { key: 'track2', el: el.track2Lane },
      { key: 'track3', el: el.track3Lane },
      { key: 'track4', el: el.track4Lane },
    ];
    const getAudioLaneEl = (tk) => manualAudioLaneEls.find((s) => s.key === tk)?.el || null;

    const dragAudioLinks = new Map();
    if (trackKey === 'track1' || isAvAudioDriven) {
      for (const s of getTrack1ClipSpans()) {
        const linked = getAudioClipsAttachedToVideoClip(s.clip.id);
        if (linked.length > 0) {
          dragAudioLinks.set(
            s.clip.id,
            linked.map((item) => ({ clip: item.clip, offsetFrames: item.offsetFrames }))
          );
        }
      }
    }
    const syncDraggedVideoLinkedAudio = () => {
      if ((trackKey !== 'track1' && !isAvAudioDriven) || dragAudioLinks.size === 0) return;
      for (const vClip of state.project.tracks.track1 || []) {
        const links = dragAudioLinks.get(vClip.id);
        if (!links) continue;
        const vStart = vClip.timelineStartFrame || 0;
        for (const item of links) {
          item.clip.timelineStartFrame = Math.max(0, Math.round(vStart + item.offsetFrames));
        }
      }
    };
    let pushedUndo = false;

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      const movedEnough = trackKey === 'track1' ? Math.abs(dx) >= 3 : Math.abs(dx) >= 3 || Math.abs(dy) >= 8;
      if (!movedEnough && !pushedUndo) return;
      if (!pushedUndo) {
        closeTransitionPopover();
        closeAudioClipContextMenu();
        pushUndoState();
        pushedUndo = true;
      }

      if (isA0) {
        const deltaFrames = Math.round(dx / state.pxPerFrame);
        const rawStart = Math.max(0, origStartFrame + deltaFrames);
        const snapStart = snapFrameIfEnabled(rawStart, clip.id);
        const snapEnd = snapFrameIfEnabled(rawStart + origA0Dur, clip.id);
        let finalStart = rawStart;
        let guide = null;
        if (
          snapStart.snappedTo !== null &&
          (snapEnd.snappedTo === null ||
            Math.abs(snapStart.frame - rawStart) <= Math.abs(snapEnd.frame - (rawStart + origA0Dur)))
        ) {
          finalStart = snapStart.frame;
          guide = snapStart.snappedTo;
        } else if (snapEnd.snappedTo !== null) {
          finalStart = Math.max(0, snapEnd.frame - origA0Dur);
          guide = snapEnd.snappedTo;
        }
        clip.timelineStartFrame = Math.max(0, Math.round(finalStart));
        markA0ClipIndependent(clip);
        if (el.track0Lane) {
          const node = el.track0Lane.querySelector(`.tl-clip[data-clip-id="${clip.id}"]`);
          if (node) node.style.left = `${clip.timelineStartFrame * state.pxPerFrame}px`;
          const beatOv = el.track0Lane.querySelector(`.tl-beat-overlay[data-clip-id="${clip.id}"]`);
          if (beatOv) beatOv.style.left = `${clip.timelineStartFrame * state.pxPerFrame}px`;
        } else if (clipEl) {
          clipEl.style.left = `${clip.timelineStartFrame * state.pxPerFrame}px`;
        }
        showSnapGuide(guide);
      } else if (trackKey === 'track1' || isAvAudioDriven) {
        if (isAvAudioDriven) {
          let hoveredLaneKey = currentAudioTrackKey;
          for (const spec of manualAudioLaneEls) {
            if (!spec.el) continue;
            const lRect = spec.el.getBoundingClientRect();
            if (moveEvent.clientY >= lRect.top - 2 && moveEvent.clientY <= lRect.bottom + 2) {
              hoveredLaneKey = spec.key;
              break;
            }
          }
          if (hoveredLaneKey !== currentAudioTrackKey) {
            const prevList = state.project.tracks[currentAudioTrackKey] || [];
            state.project.tracks[currentAudioTrackKey] = prevList.filter((c) => c.id !== clip.id);
            if (!Array.isArray(state.project.tracks[hoveredLaneKey])) {
              state.project.tracks[hoveredLaneKey] = [];
            }
            state.project.tracks[hoveredLaneKey].push(clip);
            currentAudioTrackKey = hoveredLaneKey;
            if (state.selectedClip && state.selectedClip.clipId === clip.id) {
              state.selectedClip = { trackKey: currentAudioTrackKey, clipId: clip.id };
            }
            renderAllTimelineClips();
            renderInspector();
          }
        }

        if (Math.abs(dx) < 3) return;
        const rect = el.track1Lane.getBoundingClientRect();
        const relX = moveEvent.clientX - rect.left;
        const t1 = state.project.tracks.track1;
        const anchorVideoClip = isAvAudioDriven ? avGroup.videoClip : clip;
        const dragBlock = isAvAudioDriven ? [anchorVideoClip] : getActiveTrack1TargetClips(anchorVideoClip);
        const dragIds = new Set(dragBlock.map((c) => c.id));
        const currFirstIdx = t1.findIndex((c) => dragIds.has(c.id));
        if (currFirstIdx === -1) return;

        // Partition remaining clips into atomic units (individual clip or whole locked group)
        const remaining = t1.filter((c) => !dragIds.has(c.id));
        const units = [];
        let u = 0;
        while (u < remaining.length) {
          const c = remaining[u];
          const gid = c.lockGroupId || null;
          let end = u + 1;
          if (gid) {
            while (end < remaining.length && remaining[end]?.lockGroupId === gid) end += 1;
          }
          const first = remaining[u];
          const last = remaining[end - 1];
          const uStart = first.timelineStartFrame || 0;
          const uEnd = (last.timelineStartFrame || 0) + getClipDurationFrames(last, 'track1');
          units.push({ insertIdx: u, midX: ((uStart + uEnd) / 2) * state.pxPerFrame });
          u = end;
        }

        let targetInsertIdx = remaining.length;
        for (const unit of units) {
          if (relX < unit.midX) {
            targetInsertIdx = unit.insertIdx;
            break;
          }
        }
        if (targetInsertIdx !== currFirstIdx) {
          const movedBlock = t1.splice(currFirstIdx, dragBlock.length);
          t1.splice(targetInsertIdx, 0, ...movedBlock);
          repackTrack1({ syncAvLockedAudio: false });
          syncDraggedVideoLinkedAudio();
          renderAllTimelineClips();
        }
      } else {
        // Vertical lane switching across A1–A3
        let hoveredLaneKey = currentAudioTrackKey;
        for (const spec of manualAudioLaneEls) {
          if (!spec.el) continue;
          const rect = spec.el.getBoundingClientRect();
          if (moveEvent.clientY >= rect.top - 2 && moveEvent.clientY <= rect.bottom + 2) {
            hoveredLaneKey = spec.key;
            break;
          }
        }
        if (hoveredLaneKey !== currentAudioTrackKey) {
          const prevList = state.project.tracks[currentAudioTrackKey] || [];
          state.project.tracks[currentAudioTrackKey] = prevList.filter((c) => !audioDragIdSet.has(c.id));
          if (!Array.isArray(state.project.tracks[hoveredLaneKey])) {
            state.project.tracks[hoveredLaneKey] = [];
          }
          for (const it of audioDragItems) {
            state.project.tracks[hoveredLaneKey].push(it.clip);
          }
          currentAudioTrackKey = hoveredLaneKey;
          if (state.selectedClip && audioDragIdSet.has(state.selectedClip.clipId)) {
            state.selectedClip = { trackKey: currentAudioTrackKey, clipId: state.selectedClip.clipId };
          }
          renderAllTimelineClips();
          renderInspector();
        }

        const deltaFrames = Math.round(dx / state.pxPerFrame);
        const rawMinStart = Math.max(0, audioOrigMinStart + deltaFrames);

        // Snap outer start or outer end without self-snapping any member
        const snapStart = snapFrameIfEnabled(rawMinStart, audioDragIdSet);
        const snapEnd = snapFrameIfEnabled(rawMinStart + audioGroupSpan, audioDragIdSet);
        let finalMinStart = rawMinStart;
        let guide = null;

        if (
          snapStart.snappedTo !== null &&
          (snapEnd.snappedTo === null ||
            Math.abs(snapStart.frame - rawMinStart) <= Math.abs(snapEnd.frame - (rawMinStart + audioGroupSpan)))
        ) {
          finalMinStart = snapStart.frame;
          guide = snapStart.snappedTo;
        } else if (snapEnd.snappedTo !== null) {
          finalMinStart = Math.max(0, snapEnd.frame - audioGroupSpan);
          guide = snapEnd.snappedTo;
        }

        const appliedDelta = finalMinStart - audioOrigMinStart;
        const activeLaneEl = getAudioLaneEl(currentAudioTrackKey);
        for (const it of audioDragItems) {
          const nextStart = Math.max(0, Math.round(it.origStart + appliedDelta));
          it.clip.timelineStartFrame = nextStart;
          if (activeLaneEl) {
            const node = activeLaneEl.querySelector(`.tl-clip[data-clip-id="${it.clip.id}"]`);
            if (node) node.style.left = `${nextStart * state.pxPerFrame}px`;
            const beatOv = activeLaneEl.querySelector(`.tl-beat-overlay[data-clip-id="${it.clip.id}"]`);
            if (beatOv) beatOv.style.left = `${nextStart * state.pxPerFrame}px`;
          } else if (clipEl && it.clip.id === clip.id) {
            clipEl.style.left = `${nextStart * state.pxPerFrame}px`;
          }
        }
        if (audioLockGroupId && activeLaneEl) {
          const spanEl = activeLaneEl.querySelector(`.tl-audio-lock-span[data-lock-group-id="${audioLockGroupId}"]`);
          if (spanEl) {
            spanEl.style.left = `${Math.max(0, finalMinStart) * state.pxPerFrame}px`;
          }
        }
        showSnapGuide(guide);
      }
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        if (trackKey === 'track1' || isAvAudioDriven) {
          pruneInvalidTransitionsAndRestoreAudio(beforeJunctions, { syncAvLockedAudio: false });
          syncDraggedVideoLinkedAudio();
          if (isAvAudioDriven && MANUAL_AUDIO_TRACK_KEYS.includes(currentAudioTrackKey)) {
            const list = state.project.tracks[currentAudioTrackKey];
            if (Array.isArray(list)) {
              list.sort(
                (a, b) =>
                  (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
                  String(a.id || '').localeCompare(String(b.id || ''))
              );
            }
          }
        } else if (isA0) {
          const list = state.project.tracks.track0;
          if (Array.isArray(list)) {
            list.sort(
              (a, b) =>
                (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
                String(a.id || '').localeCompare(String(b.id || ''))
            );
          }
        } else if (MANUAL_AUDIO_TRACK_KEYS.includes(currentAudioTrackKey)) {
          const list = state.project.tracks[currentAudioTrackKey];
          if (Array.isArray(list)) {
            list.sort(
              (a, b) =>
                (a.timelineStartFrame || 0) - (b.timelineStartFrame || 0) ||
                String(a.id || '').localeCompare(String(b.id || ''))
            );
          }
        }
        renderTimelineAndInspector();
        syncAudioPool();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startClipTrim(downEvent, trackKey, clip, side) {
    const drivenClip = clip;
    const origDrivenStart = Math.round(clip.timelineStartFrame || 0);
    const origDrivenEnd = origDrivenStart + getClipDurationFrames(clip, trackKey);
    const avFromAudio = MANUAL_AUDIO_TRACK_KEYS.includes(trackKey) ? getAvLockGroup(clip) : null;
    if (avFromAudio) {
      trackKey = 'track1';
      clip = avFromAudio.videoClip;
    }
    const isAvAudioHandle = Boolean(avFromAudio);
    if (trackKey === 'track1') {
      const grp = getTrack1ClipLockGroup(clip);
      if (grp.length >= 2) {
        if (side === 'left' && grp[0].id !== clip.id) return;
        if (side === 'right' && grp[grp.length - 1].id !== clip.id) return;
      }
    }
    const avGroup = trackKey === 'track1' ? getAvLockGroup(clip) : null;
    const avSnap = avGroup ? snapshotAvLockGroup(avGroup) : null;
    const audioGrp = MANUAL_AUDIO_TRACK_KEYS.includes(trackKey) ? getAudioClipLockGroup(clip) : [];
    if (audioGrp.length >= 2) {
      const edges = getAudioLockGroupOuterEdges(audioGrp);
      if (side === 'left' && edges.uniqueLeftId !== clip.id) return;
      if (side === 'right' && edges.uniqueRightId !== clip.id) return;
    }
    const audioExcludeSnap = audioGrp.length >= 2 ? new Set(audioGrp.map((it) => it.clip.id)) : clip.id;
    let track1TrimExcludeSet = clip.id;
    const downstreamAvSnaps = [];
    if (trackKey === 'track1') {
      const ex = new Set([clip.id]);
      if (avGroup) {
        for (const it of avGroup.audioItems) ex.add(it.clip.id);
      }
      const t1List = state.project?.tracks?.track1 || [];
      const clipIdx = t1List.findIndex((c) => c.id === clip.id);
      if (clipIdx !== -1) {
        const linkedStartIdx = side === 'left' ? clipIdx : clipIdx + 1;
        for (let k = clipIdx + 1; k < t1List.length; k += 1) {
          ex.add(t1List[k].id);
        }
        for (let k = linkedStartIdx; k < t1List.length; k += 1) {
          for (const a0 of getLinkedA0Clips(t1List[k].id)) {
            ex.add(a0.id);
          }
        }
      }
      for (const v of t1List) {
        if (!v || v.id === clip.id) continue;
        const otherGrp = getAvLockGroup(v);
        if (!otherGrp) continue;
        downstreamAvSnaps.push({
          videoClip: v,
          origVStart: Math.round(v.timelineStartFrame || 0),
          audioItems: otherGrp.audioItems.map((it) => ({
            clip: it.clip,
            origStart: Math.round(it.clip.timelineStartFrame || 0),
          })),
        });
      }
      track1TrimExcludeSet = ex;
    }
    const src = getSourceById(clip.sourceId);
    const maxSourceFrames = Math.max(2, src?.totalFrames || clip.outFrame);
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const minAllowedFrames = trackKey === 'track1' ? getClipTransitionInfo(clip.id).minAllowedFrames : 1;
    const startX = downEvent.clientX;
    const origIn = clip.inFrame;
    const origOut = clip.outFrame;
    const origTlStart = clip.timelineStartFrame || 0;
    const origTlDur = getClipDurationFrames(clip, trackKey);
    const independentA0Snaps = [];
    const hadLinkedA0Before = trackKey === 'track1' && getLinkedA0Clips(clip.id).length > 0;
    if (trackKey === 'track1') {
      for (const a0 of getLinkedA0Clips(clip.id)) {
        if (a0.independentEdit) {
          independentA0Snaps.push({
            clip: a0,
            origStart: Math.round(a0.timelineStartFrame || 0),
            origIn: a0.inFrame,
            origOut: a0.outFrame,
            speed: Number(a0.speed) > 0 ? Number(a0.speed) : 1,
            reversed: Boolean(a0.reversed),
            origDur: Math.max(1, getClipDurationFrames(a0, 'track0')),
            dropped: false,
          });
        }
      }
    }
    const maxAvInward = avSnap ? computeAvTrimMaxInwardFrames(avSnap, side) : Infinity;
    const avMinAllowedFrames = Number.isFinite(maxAvInward) ? Math.max(1, origTlDur - maxAvInward) : 1;
    const effectiveMinAllowedFrames = Math.max(minAllowedFrames, avMinAllowedFrames);
    let pushedUndo = false;
    let warnedMinTrim = false;
    let warnedAvTrim = false;

    const minSrcSpanForMinFrames = () => {
      if (trackKey !== 'track1' || effectiveMinAllowedFrames <= 1) return 1;
      let s = Math.max(1, Math.ceil(effectiveMinAllowedFrames * speed));
      while (s > 1 && Math.floor((s - 1) / speed) >= effectiveMinAllowedFrames) s -= 1;
      while (Math.floor(s / speed) < effectiveMinAllowedFrames) s += 1;
      return s;
    };
    const minSrcSpan = minSrcSpanForMinFrames();

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 2 && !pushedUndo) return;
      if (!pushedUndo) {
        closeTransitionPopover();
        pushUndoState();
        pushedUndo = true;
      }

      const rawDeltaTimelineFrames = Math.round(dx / state.pxPerFrame);
      let trimSnapGuide = null;

      if (trackKey === 'track1') {
        let deltaSrc = Math.round(rawDeltaTimelineFrames * speed);
        let nextIn = clip.inFrame;
        let nextOut = clip.outFrame;

        if (side === 'left') {
          const targetCursorRaw = isAvAudioHandle
            ? Math.max(0, origDrivenStart + rawDeltaTimelineFrames)
            : Math.max(0, origTlStart + rawDeltaTimelineFrames);
          const snap = snapFrameIfEnabled(targetCursorRaw, track1TrimExcludeSet);
          if (snap.snappedTo !== null) {
            const snapDeltaTl = isAvAudioHandle ? snap.frame - origDrivenStart : snap.frame - origTlStart;
            deltaSrc = Math.round(snapDeltaTl * speed);
          }
          if (clip.reversed) {
            nextOut = Math.min(maxSourceFrames, Math.max(clip.inFrame + minSrcSpan, origOut - deltaSrc));
          } else {
            nextIn = Math.max(0, Math.min(clip.outFrame - minSrcSpan, origIn + deltaSrc));
          }
          const actualDeltaTimeline = clip.reversed
            ? Math.round((origOut - nextOut) / speed)
            : Math.round((nextIn - origIn) / speed);
          const snappedCursor = (isAvAudioHandle ? origDrivenStart : origTlStart) + actualDeltaTimeline;
          if (snap.snappedTo !== null && snappedCursor === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        } else {
          const targetEndRaw = isAvAudioHandle
            ? origDrivenEnd + rawDeltaTimelineFrames
            : Math.max(
                origTlStart + effectiveMinAllowedFrames,
                origTlStart + origTlDur + rawDeltaTimelineFrames
              );
          const snap = snapFrameIfEnabled(targetEndRaw, track1TrimExcludeSet);
          if (snap.snappedTo !== null) {
            const desiredTlDur = isAvAudioHandle
              ? Math.max(effectiveMinAllowedFrames, origTlDur + (snap.frame - origDrivenEnd))
              : Math.max(effectiveMinAllowedFrames, snap.frame - origTlStart);
            let targetSrcSpan = Math.max(minSrcSpan, Math.round(desiredTlDur * speed));
            while (targetSrcSpan > minSrcSpan && Math.floor((targetSrcSpan - 1) / speed) >= desiredTlDur) {
              targetSrcSpan -= 1;
            }
            while (Math.floor(targetSrcSpan / speed) < desiredTlDur) {
              targetSrcSpan += 1;
            }
            deltaSrc = targetSrcSpan - (origOut - origIn);
          }
          if (clip.reversed) {
            nextIn = Math.max(0, Math.min(clip.outFrame - minSrcSpan, origIn - deltaSrc));
          } else {
            nextOut = Math.min(maxSourceFrames, Math.max(clip.inFrame + minSrcSpan, origOut + deltaSrc));
          }
          const actualTlDur = Math.max(1, Math.floor((nextOut - nextIn) / speed));
          const snappedEnd = isAvAudioHandle
            ? origDrivenEnd + (actualTlDur - origTlDur)
            : origTlStart + actualTlDur;
          if (snap.snappedTo !== null && snappedEnd === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        }
        const hitMinClamp =
          effectiveMinAllowedFrames > 1 &&
          nextOut - nextIn === minSrcSpan &&
          Math.floor((origOut - origIn) / speed) >= effectiveMinAllowedFrames &&
          ((side === 'left' && ((clip.reversed && origOut - deltaSrc < clip.inFrame + minSrcSpan) || (!clip.reversed && origIn + deltaSrc > clip.outFrame - minSrcSpan))) ||
           (side === 'right' && ((clip.reversed && origIn - deltaSrc > clip.outFrame - minSrcSpan) || (!clip.reversed && origOut + deltaSrc < clip.inFrame + minSrcSpan))));
        if (hitMinClamp) {
          if (avSnap && avMinAllowedFrames >= minAllowedFrames && avMinAllowedFrames > 1) {
            if (!warnedAvTrim) {
              warnedAvTrim = true;
              showToast('Trim limited: locked audio clips cannot shrink below 1 frame.', 'warn');
            }
          } else if (!warnedMinTrim) {
            warnedMinTrim = true;
            showToast(`Trim limited: attached transition requires at least ${minAllowedFrames} frames.`, 'warn');
          }
        }
        clip.inFrame = nextIn;
        clip.outFrame = nextOut;
        if (independentA0Snaps.length > 0) {
          const newTlDurPre = getClipDurationFrames(clip, 'track1');
          const vStartPre = origTlStart;
          const vEndPre = vStartPre + newTlDurPre;
          const deltaLeft = side === 'left' ? origTlDur - newTlDurPre : 0;
          for (const s of independentA0Snaps) {
            const relStart = s.origStart - origTlStart - deltaLeft;
            const unclampedStart = vStartPre + relStart;
            const unclampedEnd = unclampedStart + s.origDur;
            if (side === 'left') {
              if (unclampedEnd <= vStartPre) {
                s.dropped = true;
              } else if (deltaLeft > 0 && unclampedStart < vStartPre) {
                s.dropped = false;
                const cutTl = vStartPre - unclampedStart;
                const cutSrc = Math.round(cutTl * s.speed);
                if (s.reversed) {
                  s.clip.inFrame = s.origIn;
                  s.clip.outFrame = Math.max(s.origIn + 1, s.origOut - cutSrc);
                } else {
                  s.clip.inFrame = Math.min(s.origOut - 1, s.origIn + cutSrc);
                  s.clip.outFrame = s.origOut;
                }
                s.clip.linkedOffsetFrames = 0;
                s.clip.timelineStartFrame = vStartPre;
              } else {
                s.dropped = false;
                s.clip.inFrame = s.origIn;
                s.clip.outFrame = s.origOut;
                s.clip.linkedOffsetFrames = Math.max(0, Math.round(relStart));
                s.clip.timelineStartFrame = vStartPre + s.clip.linkedOffsetFrames;
              }
            } else {
              if (unclampedStart >= vEndPre) {
                s.dropped = true;
              } else if (unclampedEnd > vEndPre) {
                s.dropped = false;
                const keepTl = Math.max(1, vEndPre - unclampedStart);
                const keepSrc = Math.max(1, Math.round(keepTl * s.speed));
                if (s.reversed) {
                  s.clip.inFrame = Math.max(0, s.origOut - keepSrc);
                  s.clip.outFrame = s.origOut;
                } else {
                  s.clip.inFrame = s.origIn;
                  s.clip.outFrame = Math.min(s.origOut, s.origIn + keepSrc);
                }
                s.clip.linkedOffsetFrames = Math.round(s.origStart - origTlStart);
                s.clip.timelineStartFrame = unclampedStart;
              } else {
                s.dropped = false;
                s.clip.inFrame = s.origIn;
                s.clip.outFrame = s.origOut;
                s.clip.linkedOffsetFrames = Math.round(s.origStart - origTlStart);
                s.clip.timelineStartFrame = unclampedStart;
              }
            }
          }
        }
        repackTrack1({ syncAvLockedAudio: false });
        if (avSnap) {
          const newTlDur = getClipDurationFrames(clip, 'track1');
          const actualDelta = side === 'left' ? origTlDur - newTlDur : newTlDur - origTlDur;
          applyAvLockGroupTrimFromSnapshot(avSnap, side, actualDelta);
        }
        for (const ds of downstreamAvSnaps) {
          const dsShift = Math.round(ds.videoClip.timelineStartFrame || 0) - ds.origVStart;
          for (const a of ds.audioItems) {
            a.clip.timelineStartFrame = Math.max(0, Math.round(a.origStart + dsShift));
          }
        }
      } else if (trackKey === 'track0') {
        if (side === 'left') {
          const targetStartRaw = Math.max(0, origTlStart + rawDeltaTimelineFrames);
          const snap = snapFrameIfEnabled(targetStartRaw, clip.id);
          const actualDeltaTl = snap.frame - origTlStart;
          const deltaSrc = Math.round(actualDeltaTl * speed);
          if (clip.reversed) {
            clip.outFrame = Math.min(maxSourceFrames, Math.max(clip.inFrame + 1, origOut - deltaSrc));
          } else {
            clip.inFrame = Math.max(0, Math.min(clip.outFrame - 1, origIn + deltaSrc));
          }
          const appliedTlDelta = clip.reversed
            ? Math.round((origOut - clip.outFrame) / speed)
            : Math.round((clip.inFrame - origIn) / speed);
          clip.timelineStartFrame = Math.max(0, origTlStart + appliedTlDelta);
          if (snap.snappedTo !== null && clip.timelineStartFrame === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        } else {
          const targetEndRaw = origTlStart + origTlDur + rawDeltaTimelineFrames;
          const snap = snapFrameIfEnabled(targetEndRaw, clip.id);
          const desiredDur = Math.max(1, snap.frame - origTlStart);
          if (clip.reversed) {
            clip.inFrame = Math.max(0, Math.min(clip.outFrame - 1, origOut - Math.round(desiredDur * speed)));
          } else {
            clip.outFrame = Math.max(clip.inFrame + 1, Math.min(maxSourceFrames, origIn + Math.round(desiredDur * speed)));
          }
          if (snap.snappedTo !== null && origTlStart + getClipDurationFrames(clip, 'track0') === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        }
        markA0ClipIndependent(clip);
      } else {
        // Free audio track: left edge trims inFrame + shifts timelineStartFrame; right edge trims outFrame
        if (side === 'left') {
          const targetStartRaw = Math.max(0, origTlStart + rawDeltaTimelineFrames);
          const snap = snapFrameIfEnabled(targetStartRaw, audioExcludeSnap);
          const maxShift = origOut - origIn - 1;
          const clampedShift = Math.max(-origIn, Math.min(maxShift, snap.frame - origTlStart));
          clip.inFrame = origIn + clampedShift;
          clip.timelineStartFrame = Math.max(0, origTlStart + clampedShift);
          if (snap.snappedTo !== null && clip.timelineStartFrame === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        } else {
          const targetEndRaw = origTlStart + origTlDur + rawDeltaTimelineFrames;
          const snap = snapFrameIfEnabled(targetEndRaw, audioExcludeSnap);
          const desiredDur = Math.max(1, snap.frame - origTlStart);
          clip.outFrame = Math.max(clip.inFrame + 1, Math.min(maxSourceFrames, origIn + Math.round(desiredDur * speed)));
          if (snap.snappedTo !== null && origTlStart + getClipDurationFrames(clip, trackKey) === snap.frame) {
            trimSnapGuide = snap.snappedTo;
          }
        }
      }
      renderAllTimelineClips();
      renderInspector();
      showSnapGuide(trimSnapGuide);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        if (trackKey === 'track1') {
          if (independentA0Snaps.length > 0) {
            const dropIds = new Set(independentA0Snaps.filter((s) => s.dropped).map((s) => s.clip.id));
            if (dropIds.size > 0) {
              state.project.tracks.track0 = (state.project.tracks.track0 || []).filter((c) => !dropIds.has(c.id));
            }
            if (hadLinkedA0Before && getLinkedA0Clips(clip.id).length === 0) {
              clip.a0Removed = true;
            }
          }
          const newTlDur = getClipDurationFrames(clip, 'track1');
          const deltaDur = newTlDur - origTlDur;
          if (deltaDur < 0) {
            const removed = -deltaDur;
            if (side === 'left') {
              applyAudioCutRipple(origTlStart, origTlStart + removed);
            } else {
              applyAudioCutRipple(origTlStart + newTlDur, origTlStart + origTlDur);
            }
          } else if (deltaDur > 0) {
            if (side === 'left') {
              shiftAudioFromSegmentStart(origTlStart, deltaDur);
            } else {
              shiftAudioFromSegmentStart(origTlStart + origTlDur, deltaDur);
            }
          }
        }
        renderTimelineAndInspector();
        syncAudioPool();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  // -------------------------------------------------------------------------
  // Video Filters Strip (5px FX Track, Drag/Resize, Popover & Preview)
  // -------------------------------------------------------------------------
  function getFilterDisplayLabel(type) {
    switch (type) {
      case 'fog': return 'Fog';
      case 'sepia': return 'Sepia';
      case 'bw': return 'Black & White';
      case 'shake': return 'Camera / Beat Shake';
      case 'halo': return 'Halo / Dreamy Glow';
      case 'chromatic': return 'Chromatic Aberration';
      case 'vhs': return 'Retro VHS';
      case 'retro_dv': return 'Retro DV';
      case 'film_grain': return 'Film Grain';
      case 'vignette': return 'Vignette';
      case 'blur': return 'Gaussian / Lens Blur';
      case 'blur_io': return 'Blur In-Out';
      case 'light_leak': return 'Light Leaks';
      case 'film_dust': return 'Film Dust';
      case 'strobe': return 'Strobe / Flash Pulse';
      default: return String(type || 'Filter');
    }
  }

  function getSelectedFilterObj() {
    if (!state.project || !state.selectedFilterId) return null;
    return (state.project.filters || []).find((f) => f.id === state.selectedFilterId) || null;
  }

  function getActiveVideoFiltersAtFrame(frame, timelineSec = null) {
    const res = {};
    for (const k of ALLOWED_VIDEO_FILTERS) res[k] = 0;
    res.blurIoWeight = 0;
    res.timeSec = timelineSec !== null ? timelineSec : (Number(frame) || 0) / FPS;
    if (!state.project) return res;
    const posFrame = timelineSec !== null ? timelineSec * FPS : frame;
    for (const f of state.project.filters || []) {
      const sf = f.startFrame || 0;
      const dur = Math.max(1, f.durationFrames || 1);
      const ef = sf + dur;
      if (posFrame >= sf && posFrame < ef && ALLOWED_VIDEO_FILTERS.includes(f.type)) {
        const op = clampFilterOpacity(f.opacity);
        if (op > res[f.type]) res[f.type] = op;
        if (f.type === 'blur_io') {
          const prog = Math.max(0, Math.min(1, (posFrame - sf) / dur));
          const w = op * Math.sin(Math.PI * prog);
          if (w > res.blurIoWeight) res.blurIoWeight = w;
        }
      }
    }
    return res;
  }

  function applyVideoFiltersOverlay(activeFilters) {
    const af = activeFilters || {};
    const v = {};
    for (const k of ALLOWED_VIDEO_FILTERS) {
      v[k] = Math.max(0, Math.min(100, Number(af[k]) || 0));
    }
    const blurIoWeight = Math.max(0, Math.min(100, Number(af.blurIoWeight) || 0));
    const timeSec = Number.isFinite(af.timeSec) ? af.timeSec : 0;
    const hasAnimated =
      v.shake > 0 || v.blur_io > 0 || v.strobe > 0 || v.vhs > 0 || v.retro_dv > 0 ||
      v.film_grain > 0 || v.light_leak > 0 || v.film_dust > 0;
    const key = hasAnimated
      ? `${v.sepia}|${v.bw}|${v.fog}|${v.shake}|${v.halo}|${v.chromatic}|${v.vhs}|${v.retro_dv}|${v.film_grain}|${v.vignette}|${v.blur}|${blurIoWeight.toFixed(1)}|${v.light_leak}|${v.film_dust}|${v.strobe}|${timeSec.toFixed(3)}`
      : `${v.sepia}|${v.bw}|${v.fog}|${v.halo}|${v.chromatic}|${v.vignette}|${v.blur}`;
    if (state.lastVideoFilterKey === key) return;
    state.lastVideoFilterKey = key;

    const pChromatic = Math.max(v.chromatic, v.vhs * 0.55, v.retro_dv * 0.35) / 100;
    if (pChromatic > 0 && el.fxChromaticRedOffset && el.fxChromaticBlueOffset) {
      const dx = Math.max(1, Number((5.5 * pChromatic).toFixed(2)));
      const dy = v.chromatic > 0 ? Number((1.5 * (v.chromatic / 100)).toFixed(2)) : (v.vhs > 0 ? 1 : 0);
      el.fxChromaticRedOffset.setAttribute('dx', String(-dx));
      el.fxChromaticRedOffset.setAttribute('dy', String(dy));
      el.fxChromaticBlueOffset.setAttribute('dx', String(dx));
      el.fxChromaticBlueOffset.setAttribute('dy', String(-dy));
    }

    if (el.previewVideoLayer) {
      const parts = [];
      let brMul = 1;
      let conMul = 1;
      let satMul = 1;
      if (v.sepia > 0) parts.push(`sepia(${(v.sepia / 100).toFixed(2)})`);
      if (v.bw > 0) parts.push(`grayscale(${(v.bw / 100).toFixed(2)})`);
      if (v.fog > 0) {
        const p = v.fog / 100;
        brMul *= 1 + 0.08 * p;
        conMul *= 1 - 0.24 * p;
        satMul *= 1 - 0.32 * p;
      }
      if (v.halo > 0) {
        const p = v.halo / 100;
        brMul *= 1 + 0.08 * p;
        conMul *= 1 + 0.04 * p;
      }
      if (v.vhs > 0) {
        const p = v.vhs / 100;
        brMul *= 1 + 0.04 * p;
        conMul *= 1 - 0.08 * p;
        satMul *= 1 - 0.18 * p;
      }
      if (v.retro_dv > 0) {
        const p = v.retro_dv / 100;
        conMul *= 1 + 0.12 * p;
        satMul *= 1 + 0.14 * p;
      }
      if (v.strobe > 0) {
        const p = v.strobe / 100;
        const pulse = Math.pow(Math.max(0, Math.sin(2 * Math.PI * timeSec * 4)), 4);
        brMul *= 1 + 0.9 * p * pulse;
        conMul *= 1 + 0.25 * p * pulse;
      }
      if (Math.abs(brMul - 1) > 0.002) parts.push(`brightness(${brMul.toFixed(4)})`);
      if (Math.abs(conMul - 1) > 0.002) parts.push(`contrast(${conMul.toFixed(4)})`);
      if (Math.abs(satMul - 1) > 0.002) parts.push(`saturate(${satMul.toFixed(4)})`);
      const totalBlurPx = (v.blur / 100) * 10 + (blurIoWeight / 100) * 12;
      if (totalBlurPx > 0.05) parts.push(`blur(${totalBlurPx.toFixed(2)}px)`);
      if (pChromatic > 0) parts.push('url(#fx-chromatic-filter)');
      el.previewVideoLayer.style.filter = parts.join(' ');

      if (v.shake > 0) {
        const p = v.shake / 100;
        const amp = 14 * p;
        const sx = (amp * (0.65 * Math.sin(timeSec * 37) + 0.35 * Math.cos(timeSec * 61))).toFixed(2);
        const sy = (amp * (0.65 * Math.cos(timeSec * 43) + 0.35 * Math.sin(timeSec * 71))).toFixed(2);
        el.previewVideoLayer.style.transform = `scale(${(1 + 0.06 * p).toFixed(3)}) translate3d(${sx}px, ${sy}px, 0)`;
      } else if (el.previewVideoLayer.style.transform) {
        el.previewVideoLayer.style.transform = '';
      }
    }

    if (el.previewFilterOverlay) {
      el.previewFilterOverlay.classList.toggle('is-fog', v.fog > 0);
      el.previewFilterOverlay.style.opacity = v.fog > 0 ? (v.fog / 100).toFixed(2) : '0';
    }

    const needCanvas =
      v.vignette > 0 || v.halo > 0 || v.vhs > 0 || v.retro_dv > 0 ||
      v.film_grain > 0 || v.light_leak > 0 || v.film_dust > 0 || v.strobe > 0;
    if (el.previewFxCanvas) {
      el.previewFxCanvas.classList.toggle('hidden', !needCanvas);
      if (needCanvas && el.previewFxCanvas.getContext) {
        const cv = el.previewFxCanvas;
        const ctx = cv.getContext('2d');
        if (ctx) {
          const w = cv.width || 320;
          const h = cv.height || 180;
          ctx.clearRect(0, 0, w, h);

          if (v.halo > 0 && ctx.createRadialGradient) {
            const p = v.halo / 100;
            const g = ctx.createRadialGradient(w * 0.5, h * 0.45, w * 0.05, w * 0.5, h * 0.5, w * 0.65);
            g.addColorStop(0, `rgba(255, 248, 220, ${(0.28 * p).toFixed(3)})`);
            g.addColorStop(0.55, `rgba(255, 232, 180, ${(0.14 * p).toFixed(3)})`);
            g.addColorStop(1, 'rgba(255, 220, 150, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
          }

          if (v.light_leak > 0 && ctx.createRadialGradient) {
            const p = v.light_leak / 100;
            const x1 = w * (0.12 + 0.1 * Math.sin(Math.PI * timeSec));
            const g1 = ctx.createRadialGradient(x1, h * 0.45, 4, x1, h * 0.45, w * 0.55);
            g1.addColorStop(0, `rgba(255, 118, 38, ${(0.62 * p).toFixed(3)})`);
            g1.addColorStop(0.55, `rgba(255, 72, 24, ${(0.22 * p).toFixed(3)})`);
            g1.addColorStop(1, 'rgba(255, 60, 0, 0)');
            ctx.fillStyle = g1;
            ctx.fillRect(0, 0, w, h);

            const x2 = w * (0.88 - 0.08 * Math.cos(Math.PI * timeSec));
            const g2 = ctx.createRadialGradient(x2, h * 0.55, 4, x2, h * 0.55, w * 0.48);
            g2.addColorStop(0, `rgba(220, 72, 185, ${(0.45 * p).toFixed(3)})`);
            g2.addColorStop(1, 'rgba(180, 40, 140, 0)');
            ctx.fillStyle = g2;
            ctx.fillRect(0, 0, w, h);
          }

          if (v.vhs > 0) {
            const p = v.vhs / 100;
            ctx.fillStyle = `rgba(0, 0, 0, ${(0.32 * p).toFixed(3)})`;
            for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
            const barY = ((timeSec * 48) % h);
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.12 * p).toFixed(3)})`;
            ctx.fillRect(0, barY, w, 4);
          }

          const grainPow = Math.max(v.film_grain, v.vhs * 0.7, v.retro_dv * 0.45) / 100;
          if (grainPow > 0) {
            const count = Math.round(90 * grainPow);
            const seed = Math.floor(timeSec * 24) * 1664525 + 1013904223;
            let s = seed >>> 0;
            const rand = () => {
              s = (Math.imul(1664525, s) + 1013904223) >>> 0;
              return s / 4294967296;
            };
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.16 * grainPow).toFixed(3)})`;
            for (let i = 0; i < count; i += 1) {
              ctx.fillRect(Math.floor(rand() * w), Math.floor(rand() * h), 2, 1);
            }
          }

          if (v.film_dust > 0) {
            const p = v.film_dust / 100;
            let s = (Math.floor(timeSec * 12) * 2246822519 + 3266489917) >>> 0;
            const rand = () => {
              s = (Math.imul(1664525, s) + 1013904223) >>> 0;
              return s / 4294967296;
            };
            ctx.fillStyle = `rgba(245, 240, 232, ${(0.72 * p).toFixed(3)})`;
            for (let i = 0; i < 18; i += 1) {
              const rx = Math.floor(rand() * w);
              const ry = Math.floor(rand() * h);
              ctx.fillRect(rx, ry, rand() > 0.7 ? 2 : 1, rand() > 0.7 ? 2 : 1);
            }
            const scX = Math.floor(rand() * w);
            ctx.fillStyle = `rgba(245, 240, 232, ${(0.38 * p).toFixed(3)})`;
            ctx.fillRect(scX, 0, 1, h);
          }

          const vigPow = Math.max(v.vignette, v.retro_dv * 0.45) / 100;
          if (vigPow > 0 && ctx.createRadialGradient) {
            const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.22, w * 0.5, h * 0.5, w * 0.62);
            g.addColorStop(0, 'rgba(0, 0, 0, 0)');
            g.addColorStop(1, `rgba(0, 0, 0, ${(0.82 * vigPow).toFixed(3)})`);
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
          }

          if (v.strobe > 0) {
            const p = v.strobe / 100;
            const pulse = Math.pow(Math.max(0, Math.sin(2 * Math.PI * timeSec * 4)), 4);
            if (pulse > 0.01) {
              ctx.fillStyle = `rgba(255, 255, 255, ${(0.45 * p * pulse).toFixed(3)})`;
              ctx.fillRect(0, 0, w, h);
            }
          }
        }
      }
    }
  }

  function closeFxMenuPopover() {
    if (el.fxMenuPopover) el.fxMenuPopover.classList.add('hidden');
    state.fxMenuOpen = false;
  }

  function openFxMenuPopover(targetFrame, anchorEl, clientX = null) {
    if (!el.fxMenuPopover || !state.project) return;
    if (state.fxMenuOpen && clientX === null) {
      closeFxMenuPopover();
      return;
    }
    closeA0MenuPopover();
    closeVideoClipContextMenu();
    closeFxClipContextMenu();
    closeTransitionPopover();

    state.fxMenuTargetFrame = Math.max(0, Math.round(targetFrame || 0));
    el.fxMenuPopover.classList.remove('hidden');

    const popW = el.fxMenuPopover.offsetWidth || 220;
    const popH = el.fxMenuPopover.offsetHeight || 140;
    const rect = anchorEl ? anchorEl.getBoundingClientRect() : { left: 80, right: 120, top: 200, bottom: 214 };

    let left = clientX !== null ? Math.round(clientX - popW / 2) : Math.round(rect.left);
    let top = Math.round(rect.top - popH - 6);
    if (top < 8) top = Math.round(rect.bottom + 6);
    left = Math.max(8, Math.min(window.innerWidth - popW - 8, left));
    top = Math.max(8, Math.min(window.innerHeight - popH - 8, top));

    el.fxMenuPopover.style.left = `${left}px`;
    el.fxMenuPopover.style.top = `${top}px`;
    state.fxMenuOpen = true;
  }

  function addVideoFilter(type, startFrame) {
    if (!state.project || !ALLOWED_VIDEO_FILTERS.includes(type)) return;
    closeFxMenuPopover();
    pushUndoState();
    if (!Array.isArray(state.project.filters)) state.project.filters = [];
    const safeStart = Math.max(0, Math.round(startFrame || 0));
    const flt = {
      id: makeFilterId(),
      type,
      startFrame: safeStart,
      durationFrames: DEFAULT_FILTER_DURATION_FRAMES,
      opacity: 100,
    };
    state.project.filters.push(flt);
    state.project.filters.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames);
    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    state.selectedFilterId = flt.id;
    renderTimelineAndInspector();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    showToast(`Added ${getFilterDisplayLabel(type)} filter at frame ${safeStart} (${DEFAULT_FILTER_DURATION_FRAMES}f)`, 'success');
  }

  function deleteFilterById(filterId) {
    if (!state.project || !filterId) return false;
    const list = state.project.filters || [];
    const idx = list.findIndex((f) => f.id === filterId);
    if (idx === -1) {
      if (state.selectedFilterId === filterId) state.selectedFilterId = null;
      closeFxClipContextMenu();
      return false;
    }
    const label = getFilterDisplayLabel(list[idx].type);
    pushUndoState();
    list.splice(idx, 1);
    closeFxClipContextMenu();
    if (state.selectedFilterId === filterId) state.selectedFilterId = null;
    renderTimelineAndInspector();
    syncPreviewAtCurrentFrame();
    scheduleAutoSave();
    showToast(`Deleted ${label} filter.`, 'info');
    return true;
  }

  function deleteSelectedFilter() {
    if (!state.project || !state.selectedFilterId) return;
    deleteFilterById(state.selectedFilterId);
  }

  function startFilterDrag(downEvent, flt, fltEl) {
    const startX = downEvent.clientX;
    const origStart = flt.startFrame || 0;
    const origDur = Math.max(1, flt.durationFrames || 1);
    let pushedUndo = false;

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 2 && !pushedUndo) return;
      if (!pushedUndo) {
        closeFxMenuPopover();
        closeFxClipContextMenu();
        closeTransitionPopover();
        pushUndoState();
        pushedUndo = true;
      }
      const deltaFrames = Math.round(dx / state.pxPerFrame);
      const rawStart = Math.max(0, origStart + deltaFrames);
      const snapStart = snapFrameIfEnabled(rawStart, flt.id);
      const snapEnd = snapFrameIfEnabled(rawStart + origDur, flt.id);
      let finalStart = rawStart;
      let guide = null;
      if (
        snapStart.snappedTo !== null &&
        (snapEnd.snappedTo === null || Math.abs(snapStart.frame - rawStart) <= Math.abs(snapEnd.frame - (rawStart + origDur)))
      ) {
        finalStart = snapStart.frame;
        guide = snapStart.snappedTo;
      } else if (snapEnd.snappedTo !== null) {
        finalStart = Math.max(0, snapEnd.frame - origDur);
        guide = snapEnd.snappedTo;
      }
      flt.startFrame = finalStart;
      fltEl.style.left = `${finalStart * state.pxPerFrame}px`;
      showSnapGuide(guide);
      renderInspector();
      syncPreviewAtCurrentFrame();
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        state.project.filters.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames);
        renderTimelineAndInspector();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startFilterTrim(downEvent, flt, side) {
    const startX = downEvent.clientX;
    const origStart = flt.startFrame || 0;
    const origDur = Math.max(1, flt.durationFrames || 1);
    const origEnd = origStart + origDur;
    let pushedUndo = false;

    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 2 && !pushedUndo) return;
      if (!pushedUndo) {
        closeFxMenuPopover();
        closeFxClipContextMenu();
        closeTransitionPopover();
        pushUndoState();
        pushedUndo = true;
      }
      const rawDeltaFrames = Math.round(dx / state.pxPerFrame);
      if (side === 'left') {
        const targetStartRaw = Math.max(0, Math.min(origEnd - 1, origStart + rawDeltaFrames));
        const snap = snapFrameIfEnabled(targetStartRaw, flt.id);
        const finalStart = Math.max(0, Math.min(origEnd - 1, snap.frame));
        flt.startFrame = finalStart;
        flt.durationFrames = Math.max(1, origEnd - finalStart);
        showSnapGuide(snap.snappedTo);
      } else {
        const targetEndRaw = Math.max(origStart + 1, origEnd + rawDeltaFrames);
        const snap = snapFrameIfEnabled(targetEndRaw, flt.id);
        const finalEnd = Math.max(origStart + 1, snap.frame);
        flt.durationFrames = Math.max(1, finalEnd - origStart);
        showSnapGuide(snap.snappedTo);
      }
      renderFilterLaneClips();
      renderInspector();
      syncPreviewAtCurrentFrame();
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        state.project.filters.sort((a, b) => a.startFrame - b.startFrame || a.durationFrames - b.durationFrames);
        renderTimelineAndInspector();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function renderFilterLaneClips() {
    if (!el.filterLane) return;
    el.filterLane.innerHTML = '<div class="fx-lane-rail"></div>';
    if (!state.project) return;
    const filters = state.project.filters || [];
    for (const flt of filters) {
      const startF = flt.startFrame || 0;
      const durF = Math.max(1, flt.durationFrames || 1);
      const op = clampFilterOpacity(flt.opacity);
      const leftPx = startF * state.pxPerFrame;
      const widthPx = Math.max(10, durF * state.pxPerFrame);

      const fltEl = document.createElement('div');
      fltEl.className = `tl-filter-clip${state.selectedFilterId === flt.id ? ' selected' : ''}`;
      fltEl.dataset.filterId = flt.id;
      fltEl.style.left = `${leftPx}px`;
      fltEl.style.width = `${widthPx}px`;
      fltEl.title = `${getFilterDisplayLabel(flt.type)} (${op}%): ${startF}f → ${startF + durF}f (${durF}f / ${formatDurationShort(durF / FPS)}) — Drag to move, drag edges to resize, right-click to delete`;

      const bar = document.createElement('div');
      bar.className = `tl-filter-bar fx-${flt.type}`;
      bar.style.opacity = String((0.25 + 0.75 * (op / 100)).toFixed(2));
      const leftHandle = document.createElement('div');
      leftHandle.className = 'fx-trim-handle left';
      const rightHandle = document.createElement('div');
      rightHandle.className = 'fx-trim-handle right';
      if (widthPx < 22) {
        const hw = `${Math.max(2, Math.min(7, Math.floor(widthPx / 4)))}px`;
        leftHandle.style.width = hw;
        rightHandle.style.width = hw;
      }
      fltEl.append(bar, leftHandle, rightHandle);

      fltEl.addEventListener('mousedown', (e) => {
        if (e.target === leftHandle || e.target === rightHandle) return;
        e.stopPropagation();
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedTextId = null;
        state.selectedFilterId = flt.id;
        Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
        syncTrack1SelectionClasses();
        Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
        fltEl.classList.add('selected');
        renderInspector();
        if (e.button === 0) startFilterDrag(e, flt, fltEl);
      });
      fltEl.addEventListener('click', (e) => e.stopPropagation());
      fltEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedTextId = null;
        state.selectedFilterId = flt.id;
        Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
        syncTrack1SelectionClasses();
        Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
        fltEl.classList.add('selected');
        renderInspector();
        openFxClipContextMenu(e, flt);
      });

      leftHandle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedTextId = null;
        state.selectedFilterId = flt.id;
        syncTrack1SelectionClasses();
        renderFilterLaneClips();
        renderInspector();
        startFilterTrim(e, flt, 'left');
      });
      rightHandle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedTextId = null;
        state.selectedFilterId = flt.id;
        syncTrack1SelectionClasses();
        renderFilterLaneClips();
        renderInspector();
        startFilterTrim(e, flt, 'right');
      });

      el.filterLane.appendChild(fltEl);
    }
  }

  // -------------------------------------------------------------------------
  // Text & Titles Track, Inspector, Custom Fonts & Canvas2D Live Overlay (v1.8.0)
  // -------------------------------------------------------------------------
  function getTextRenderer() {
    return typeof window !== 'undefined' && window.gCutTextRenderer ? window.gCutTextRenderer : null;
  }

  function getSelectedTextObj() {
    if (!state.project || !state.selectedTextId) return null;
    return (state.project.texts || []).find((t) => t.id === state.selectedTextId) || null;
  }

  function closeTextMenuPopover() {
    state.textMenuOpen = false;
    if (el.textMenuPopover) el.textMenuPopover.classList.add('hidden');
  }

  function closeTextClipContextMenu() {
    state.activeTextContextId = null;
    if (el.textClipContextMenu) el.textClipContextMenu.classList.add('hidden');
  }

  function openTextMenuPopover(targetFrame, anchorEl, clientXOverride) {
    if (!el.textMenuPopover) return;
    closeFxMenuPopover();
    closeFxClipContextMenu();
    closeA0MenuPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeTransitionPopover();
    closeTextClipContextMenu();
    state.textMenuTargetFrame = Math.max(0, Math.round(Number(targetFrame) || 0));
    state.textMenuOpen = true;
    el.textMenuPopover.classList.remove('hidden');
    const rect = anchorEl && typeof anchorEl.getBoundingClientRect === 'function' ? anchorEl.getBoundingClientRect() : { left: 100, top: 100, bottom: 120 };
    const menuW = el.textMenuPopover.offsetWidth || 250;
    const menuH = el.textMenuPopover.offsetHeight || 240;
    const x = clientXOverride !== undefined ? clientXOverride : rect.left;
    const topPos = rect.top > menuH + 16 ? rect.top - menuH - 6 : rect.bottom + 6;
    el.textMenuPopover.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, x))}px`;
    el.textMenuPopover.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, topPos))}px`;
  }

  function openTextClipContextMenu(e, tc) {
    if (!el.textClipContextMenu || !tc) return;
    closeTextMenuPopover();
    closeFxMenuPopover();
    closeFxClipContextMenu();
    closeA0MenuPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeTransitionPopover();
    state.activeTextContextId = tc.id;
    if (el.txtCtxToggleLayerLabel) {
      el.txtCtxToggleLayerLabel.textContent = tc.layer === 'under_fx' ? 'Bring Above FX' : 'Send Under FX';
    }
    el.textClipContextMenu.classList.remove('hidden');
    const menuW = el.textClipContextMenu.offsetWidth || 210;
    const menuH = el.textClipContextMenu.offsetHeight || 110;
    el.textClipContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
    el.textClipContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
  }

  function populateTextFontAndAnimOptions() {
    const tr = getTextRenderer();
    if (el.txtFontSelect && tr) {
      const prevVal = el.txtFontSelect.value;
      el.txtFontSelect.innerHTML = '';
      const builtGroup = document.createElement('optgroup');
      builtGroup.label = 'Built-in Latin Fonts';
      for (const f of tr.BUILTIN_TEXT_FONTS || []) {
        const opt = document.createElement('option');
        opt.value = f.family;
        opt.textContent = `${f.label} — ${f.category}`;
        builtGroup.appendChild(opt);
      }
      el.txtFontSelect.appendChild(builtGroup);
      if (state.customFonts && state.customFonts.length > 0) {
        const custGroup = document.createElement('optgroup');
        custGroup.label = 'Custom Uploaded Fonts';
        for (const f of state.customFonts) {
          const opt = document.createElement('option');
          opt.value = f.family;
          opt.textContent = f.label;
          custGroup.appendChild(opt);
        }
        el.txtFontSelect.appendChild(custGroup);
      }
      if (prevVal) el.txtFontSelect.value = prevVal;
    }

    if (tr && el.txtAnimInSelect && el.txtAnimOutSelect) {
      const fillAnim = (selEl, isCredits) => {
        const prev = selEl.value;
        selEl.innerHTML = '';
        for (const key of tr.ALLOWED_TEXT_ANIMS || []) {
          if (isCredits && selEl === el.txtAnimInSelect && key !== 'credits_scroll') continue;
          if (isCredits && selEl === el.txtAnimOutSelect && key !== 'none') continue;
          if (!isCredits && key === 'credits_scroll') continue;
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = tr.ANIM_LABELS?.[key] || key;
          selEl.appendChild(opt);
        }
        if (prev) selEl.value = prev;
      };
      const cur = getSelectedTextObj();
      const isCredits = Boolean(cur && cur.template === 'credits_scroll');
      fillAnim(el.txtAnimInSelect, isCredits);
      fillAnim(el.txtAnimOutSelect, isCredits);
    }
  }

  function parseCubeLutText(text) {
    if (typeof text !== 'string' || text.includes('\0')) return null;
    let is1d = null;
    let size = 0;
    let domainMin = [0, 0, 0];
    let domainMax = [1, 1, 1];
    const triplets = [];
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const upper = line.toUpperCase();
      if (upper.startsWith('TITLE')) continue;
      if (upper.startsWith('LUT_3D_SIZE')) {
        const parts = line.split(/\s+/);
        const n = Number(parts[1]);
        if (is1d !== null || !Number.isInteger(n) || n < 2 || n > 65) return null;
        is1d = false;
        size = n;
        continue;
      }
      if (upper.startsWith('LUT_1D_SIZE')) {
        const parts = line.split(/\s+/);
        const n = Number(parts[1]);
        if (is1d !== null || !Number.isInteger(n) || n < 2 || n > 65536) return null;
        is1d = true;
        size = n;
        continue;
      }
      if (upper.startsWith('DOMAIN_MIN')) {
        const p = line.split(/\s+/);
        if (p.length === 4) domainMin = [Number(p[1]), Number(p[2]), Number(p[3])];
        continue;
      }
      if (upper.startsWith('DOMAIN_MAX')) {
        const p = line.split(/\s+/);
        if (p.length === 4) domainMax = [Number(p[1]), Number(p[2]), Number(p[3])];
        continue;
      }
      if (upper.startsWith('LUT_3D_INPUT_RANGE') || upper.startsWith('LUT_1D_INPUT_RANGE')) {
        const p = line.split(/\s+/);
        if (p.length === 3) {
          const r0 = Number(p[1]);
          const r1 = Number(p[2]);
          domainMin = [r0, r0, r0];
          domainMax = [r1, r1, r1];
        }
        continue;
      }
      const p = line.split(/\s+/);
      if (p.length !== 3) return null;
      const r = Number(p[0]);
      const g = Number(p[1]);
      const b = Number(p[2]);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
      triplets.push(r, g, b);
    }
    if (is1d === null || size < 2) return null;
    const expected = is1d ? size : size * size * size;
    if (triplets.length < expected * 3) return null;
    const data = new Float32Array(triplets.slice(0, expected * 3));
    const diagR = new Float32Array(65);
    const diagG = new Float32Array(65);
    const diagB = new Float32Array(65);
    for (let i = 0; i < 65; i += 1) {
      const t = i / 64;
      if (is1d) {
        const fi = t * (size - 1);
        const i0 = Math.floor(fi);
        const i1 = Math.min(size - 1, i0 + 1);
        const f = fi - i0;
        diagR[i] = data[i0 * 3] * (1 - f) + data[i1 * 3] * f;
        diagG[i] = data[i0 * 3 + 1] * (1 - f) + data[i1 * 3 + 1] * f;
        diagB[i] = data[i0 * 3 + 2] * (1 - f) + data[i1 * 3 + 2] * f;
      } else {
        const fi = t * (size - 1);
        const i0 = Math.floor(fi);
        const i1 = Math.min(size - 1, i0 + 1);
        const f = fi - i0;
        const idx0 = (i0 + i0 * size + i0 * size * size) * 3;
        const idx1 = (i1 + i1 * size + i1 * size * size) * 3;
        diagR[i] = data[idx0] * (1 - f) + data[idx1] * f;
        diagG[i] = data[idx0 + 1] * (1 - f) + data[idx1 + 1] * f;
        diagB[i] = data[idx0 + 2] * (1 - f) + data[idx1 + 2] * f;
      }
    }
    return { is3D: !is1d, is1d: Boolean(is1d), size, domainMin, domainMax, data, diagR, diagG, diagB };
  }

  function buildLutAtlasBytes(lut) {
    const n = lut.size;
    if (lut.is1d) {
      const bytes = new Uint8Array(n * 4);
      for (let i = 0; i < n; i += 1) {
        bytes[i * 4] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3] * 255)));
        bytes[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 1] * 255)));
        bytes[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 2] * 255)));
        bytes[i * 4 + 3] = 255;
      }
      return { width: n, height: 1, bytes };
    }
    const width = n * n;
    const height = n;
    const bytes = new Uint8Array(width * height * 4);
    for (let bi = 0; bi < n; bi += 1) {
      for (let gi = 0; gi < n; gi += 1) {
        for (let ri = 0; ri < n; ri += 1) {
          const srcIdx = (ri + gi * n + bi * n * n) * 3;
          const x = bi * n + ri;
          const y = gi;
          const dstIdx = (y * width + x) * 4;
          bytes[dstIdx] = Math.max(0, Math.min(255, Math.round(lut.data[srcIdx] * 255)));
          bytes[dstIdx + 1] = Math.max(0, Math.min(255, Math.round(lut.data[srcIdx + 1] * 255)));
          bytes[dstIdx + 2] = Math.max(0, Math.min(255, Math.round(lut.data[srcIdx + 2] * 255)));
          bytes[dstIdx + 3] = 255;
        }
      }
    }
    return { width, height, bytes };
  }

  function getOrCreateLutRenderer() {
    if (state.lutRenderer) return state.lutRenderer;
    const canvas = el.previewLutCanvas;
    if (!canvas) return null;
    let gl = null;
    try {
      gl = canvas.getContext('webgl', { premultipliedAlpha: false, alpha: false, antialias: false, preserveDrawingBuffer: false })
        || canvas.getContext('experimental-webgl', { premultipliedAlpha: false, alpha: false, antialias: false });
    } catch {
      gl = null;
    }
    if (!gl) {
      state.lutRenderer = { unavailable: true };
      return state.lutRenderer;
    }
    const vsSrc = `
      attribute vec2 aPos;
      varying vec2 vUv;
      void main() {
        vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;
    const fsSrc = `
      precision mediump float;
      varying vec2 vUv;
      uniform sampler2D uVideo;
      uniform sampler2D uLut;
      uniform float uSize;
      uniform float uIs3d;
      uniform float uIntensity;
      uniform vec3 uDomainMin;
      uniform vec3 uDomainMax;

      vec3 sampleLut3D(vec3 c) {
        vec3 span = max(uDomainMax - uDomainMin, vec3(0.0001));
        vec3 n = clamp((c - uDomainMin) / span, 0.0, 1.0);
        float maxIdx = uSize - 1.0;
        float width = uSize * uSize;
        float bScaled = n.b * maxIdx;
        float b0 = floor(bScaled);
        float b1 = min(maxIdx, b0 + 1.0);
        float bf = bScaled - b0;
        float rx = n.r * maxIdx + 0.5;
        float gy = (n.g * maxIdx + 0.5) / uSize;
        vec2 uv0 = vec2((b0 * uSize + rx) / width, gy);
        vec2 uv1 = vec2((b1 * uSize + rx) / width, gy);
        vec3 col0 = texture2D(uLut, uv0).rgb;
        vec3 col1 = texture2D(uLut, uv1).rgb;
        return mix(col0, col1, bf);
      }

      vec3 sampleLut1D(vec3 c) {
        vec3 span = max(uDomainMax - uDomainMin, vec3(0.0001));
        vec3 n = clamp((c - uDomainMin) / span, 0.0, 1.0);
        float r = texture2D(uLut, vec2((n.r * (uSize - 1.0) + 0.5) / uSize, 0.5)).r;
        float g = texture2D(uLut, vec2((n.g * (uSize - 1.0) + 0.5) / uSize, 0.5)).g;
        float b = texture2D(uLut, vec2((n.b * (uSize - 1.0) + 0.5) / uSize, 0.5)).b;
        return vec3(r, g, b);
      }

      void main() {
        vec4 src = texture2D(uVideo, vUv);
        vec3 graded = uIs3d > 0.5 ? sampleLut3D(src.rgb) : sampleLut1D(src.rgb);
        vec3 outRgb = mix(src.rgb, graded, uIntensity);
        gl_FragColor = vec4(outRgb, 1.0);
      }
    `;
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    if (!vs || !fs) {
      state.lutRenderer = { unavailable: true };
      return state.lutRenderer;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      state.lutRenderer = { unavailable: true };
      return state.lutRenderer;
    }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const makeTex = (unit) => {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    };
    const videoTex = makeTex(0);
    const lutTex = makeTex(1);

    state.lutRenderer = {
      unavailable: false,
      canvas,
      gl,
      prog,
      videoTex,
      lutTex,
      uploadedLutKey: null,
      uVideo: gl.getUniformLocation(prog, 'uVideo'),
      uLut: gl.getUniformLocation(prog, 'uLut'),
      uSize: gl.getUniformLocation(prog, 'uSize'),
      uIs3d: gl.getUniformLocation(prog, 'uIs3d'),
      uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
      uDomainMin: gl.getUniformLocation(prog, 'uDomainMin'),
      uDomainMax: gl.getUniformLocation(prog, 'uDomainMax'),
    };
    gl.uniform1i(state.lutRenderer.uVideo, 0);
    gl.uniform1i(state.lutRenderer.uLut, 1);
    return state.lutRenderer;
  }

  function hideLutPreviewCanvas() {
    if (el.previewLutCanvas && !el.previewLutCanvas.classList.contains('hidden')) {
      el.previewLutCanvas.classList.add('hidden');
    }
  }

  function ensureLutLoaded(lutFile) {
    const safe = normalizeLutFile(lutFile);
    if (!safe) return null;
    const cached = state.parsedLutCache.get(safe);
    if (cached) {
      return cached.status === 'ready' ? cached.lut : null;
    }
    state.parsedLutCache.set(safe, { status: 'loading', lut: null });
    fetch(`/api/luts/file/${encodeURIComponent(safe)}`)
      .then((res) => {
        if (!res.ok) throw new Error('LUT fetch failed');
        return res.text();
      })
      .then((text) => {
        const parsed = parseCubeLutText(text);
        if (!parsed) throw new Error('Invalid LUT file');
        state.parsedLutCache.set(safe, { status: 'ready', lut: parsed });
        const target = getColorGradeTargetClip();
        if (target && target.clip && normalizeLutFile(target.clip.lutFile) === safe) {
          applyLiveColorFilterToActiveSlots(target.clip);
        }
        renderActiveLutPreviewFrame();
      })
      .catch(() => {
        state.parsedLutCache.set(safe, { status: 'error', lut: null });
      });
    return null;
  }

  function getActiveClipForLutPreview() {
    if (!state.project || state.previewSourceId) return null;
    const t1 = state.project.tracks?.track1 || [];
    if (t1.length === 0) return null;
    const activeSlot = state.activeVideoSlot;
    const clipId = state.slotState[activeSlot]?.clipId;
    if (!clipId) return null;
    return t1.find((c) => c.id === clipId) || null;
  }

  function renderActiveLutPreviewFrame(explicitClip = null) {
    const canvas = el.previewLutCanvas;
    if (!canvas) return false;
    if (state.previewSourceId || !state.project) {
      hideLutPreviewCanvas();
      return false;
    }
    if (el.previewBridgeCanvas && !el.previewBridgeCanvas.classList.contains('hidden')) {
      hideLutPreviewCanvas();
      return false;
    }
    if (el.videoPlayerA.classList.contains('blending') || el.videoPlayerB.classList.contains('blending') ||
        el.videoPlayerA.classList.contains('sliding') || el.videoPlayerB.classList.contains('sliding')) {
      hideLutPreviewCanvas();
      return false;
    }
    const activeSlot = state.activeVideoSlot;
    const player = activeSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const clip = explicitClip || getActiveClipForLutPreview();
    if (!clip || !player || player.readyState < 2 || player.videoWidth <= 0 || player.videoHeight <= 0) {
      hideLutPreviewCanvas();
      return false;
    }
    const lutFile = normalizeLutFile(clip.lutFile);
    const intensity = clampColorGrade0100(clip.lutIntensity, 100);
    if (!lutFile || intensity <= 0) {
      hideLutPreviewCanvas();
      return false;
    }
    const lut = ensureLutLoaded(lutFile);
    if (!lut) {
      hideLutPreviewCanvas();
      return false;
    }
    const renderer = getOrCreateLutRenderer();
    if (!renderer || renderer.unavailable) {
      hideLutPreviewCanvas();
      return false;
    }
    const { gl } = renderer;
    if (canvas.width !== player.videoWidth || canvas.height !== player.videoHeight) {
      canvas.width = player.videoWidth;
      canvas.height = player.videoHeight;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    try {
      gl.useProgram(renderer.prog);
      if (renderer.uploadedLutKey !== lutFile) {
        const atlas = buildLutAtlasBytes(lut);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, renderer.lutTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlas.width, atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.bytes);
        renderer.uploadedLutKey = lutFile;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, renderer.videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, player);

      gl.uniform1f(renderer.uSize, lut.size);
      gl.uniform1f(renderer.uIs3d, lut.is3D ? 1.0 : 0.0);
      gl.uniform1f(renderer.uIntensity, intensity / 100.0);
      gl.uniform3f(renderer.uDomainMin, lut.domainMin[0], lut.domainMin[1], lut.domainMin[2]);
      gl.uniform3f(renderer.uDomainMax, lut.domainMax[0], lut.domainMax[1], lut.domainMax[2]);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      canvas.style.filter = player.style.filter || '';
      canvas.style.transform = player.style.transform || '';
      canvas.classList.remove('hidden');
      return true;
    } catch {
      hideLutPreviewCanvas();
      return false;
    }
  }

  function populateLutSelect() {
    if (!el.cgLutSelect) return;
    const target = getColorGradeTargetClip();
    const activeLut = target && target.clip ? normalizeLutFile(target.clip.lutFile) : null;
    const prevList = Array.isArray(state.customLuts) ? state.customLuts : [];
    el.cgLutSelect.innerHTML = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = 'No LUT (.cube)';
    el.cgLutSelect.appendChild(noneOpt);

    const seen = new Set();
    for (const item of prevList) {
      if (!item || !item.filename) continue;
      seen.add(item.filename);
      const opt = document.createElement('option');
      opt.value = item.filename;
      opt.textContent = item.label || item.filename;
      el.cgLutSelect.appendChild(opt);
    }
    if (activeLut && !seen.has(activeLut)) {
      const missOpt = document.createElement('option');
      missOpt.value = activeLut;
      missOpt.textContent = `${activeLut} (missing)`;
      el.cgLutSelect.appendChild(missOpt);
    }
    el.cgLutSelect.value = activeLut || '';
    if (el.cgLutDeleteBtn) {
      el.cgLutDeleteBtn.disabled = !activeLut || !seen.has(activeLut);
    }
  }

  async function loadCustomLuts() {
    try {
      const res = await apiJson('/api/luts');
      state.customLuts = Array.isArray(res?.luts) ? res.luts : [];
      populateLutSelect();
    } catch {
      // Non-fatal if server lacks LUT endpoint
    }
  }

  function closeLutDeleteConfirmPopover() {
    state.pendingLutDelete = null;
    if (el.lutDeleteConfirmPopover) el.lutDeleteConfirmPopover.classList.add('hidden');
  }

  function openLutDeleteConfirmPopover(lutItem, triggerBtn, clickEvent = null) {
    if (!el.lutDeleteConfirmPopover || !lutItem) return;
    closeSourceDeleteConfirmPopover();
    state.pendingLutDelete = { filename: lutItem.filename, label: lutItem.label || lutItem.filename };
    if (el.lutDeleteConfirmFile) el.lutDeleteConfirmFile.textContent = lutItem.filename;
    el.lutDeleteConfirmPopover.classList.remove('hidden');
    const popRect = el.lutDeleteConfirmPopover.getBoundingClientRect();
    let x = clickEvent && clickEvent.clientX ? clickEvent.clientX : 0;
    let y = clickEvent && clickEvent.clientY ? clickEvent.clientY : 0;
    if ((!x && !y) && triggerBtn) {
      const r = triggerBtn.getBoundingClientRect();
      x = r.left;
      y = r.bottom + 6;
    }
    const left = Math.max(8, Math.min(window.innerWidth - popRect.width - 8, x - popRect.width + 20));
    const top = Math.max(8, Math.min(window.innerHeight - popRect.height - 8, y + 8));
    el.lutDeleteConfirmPopover.style.left = `${left}px`;
    el.lutDeleteConfirmPopover.style.top = `${top}px`;
  }

  async function loadCustomFonts() {
    try {
      const res = await apiJson('/api/fonts');
      const list = Array.isArray(res?.fonts) ? res.fonts : [];
      state.customFonts = list;
      if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
        for (const f of list) {
          try {
            const exists = Array.from(document.fonts).some((ff) => ff.family.replace(/"/g, '') === f.family);
            if (!exists) {
              const face = new FontFace(f.family, `url("${f.url}")`);
              const loaded = await face.load();
              document.fonts.add(loaded);
            }
          } catch (_) {
            // Non-fatal custom font load failure
          }
        }
      }
      populateTextFontAndAnimOptions();
    } catch (_) {
      // Non-fatal when server lacks fonts
    }
  }

  function addTextClipAtPlayhead(template, frameOverride) {
    if (!state.project) return null;
    const tr = getTextRenderer();
    if (!tr) return null;
    closeTextMenuPopover();
    closeTextClipContextMenu();
    pushUndoState();
    const startFrame = Math.max(0, Math.round(frameOverride !== undefined ? frameOverride : state.playheadFrame));
    const tc = tr.makeDefaultTextClip(template || 'custom', startFrame);
    if (!Array.isArray(state.project.texts)) state.project.texts = [];
    state.project.texts.push(tc);
    state.selectedClip = null;
    state.selectedTrack1ClipIds = [];
    state.selectedAudioClipIds = [];
    state.selectedFilterId = null;
    state.selectedTextId = tc.id;
    syncTrack1SelectionClasses();
    renderTextLaneClips();
    renderInspector();
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    scheduleAutoSave();
    return tc;
  }

  function duplicateTextById(textId) {
    if (!state.project || !textId) return null;
    const tr = getTextRenderer();
    const orig = (state.project.texts || []).find((t) => t.id === textId);
    if (!orig) return null;
    pushUndoState();
    const copy = JSON.parse(JSON.stringify(orig));
    delete copy.id;
    delete copy.assetHash;
    delete copy.assetPath;
    copy.startFrame = (orig.startFrame || 0) + Math.max(2, orig.durationFrames || 72);
    const norm = tr ? tr.normalizeTextClip(copy, copy.startFrame) : copy;
    state.project.texts.push(norm);
    state.selectedTextId = norm.id;
    state.selectedFilterId = null;
    state.selectedClip = null;
    renderTextLaneClips();
    renderInspector();
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    scheduleAutoSave();
    return norm;
  }

  function deleteTextById(textId) {
    if (!state.project || !textId) return;
    const list = state.project.texts || [];
    const idx = list.findIndex((t) => t.id === textId);
    if (idx === -1) return;
    pushUndoState();
    list.splice(idx, 1);
    if (state.selectedTextId === textId) state.selectedTextId = null;
    closeTextClipContextMenu();
    renderTextLaneClips();
    renderInspector();
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    scheduleAutoSave();
  }

  function deleteSelectedText() {
    if (!state.selectedTextId) return;
    deleteTextById(state.selectedTextId);
  }

  function toggleTextLayerById(textId) {
    if (!state.project || !textId) return;
    const tc = (state.project.texts || []).find((t) => t.id === textId);
    if (!tc) return;
    pushUndoState();
    tc.layer = tc.layer === 'under_fx' ? 'above_fx' : 'under_fx';
    renderTextLaneClips();
    renderInspector();
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    scheduleAutoSave();
  }

  function toHex6Input(val, fallback) {
    const s = typeof val === 'string' ? val.trim() : '';
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return fallback || '#ffffff';
  }

  function setMonitorTextEditingMode(active) {
    if (!el.monitorRow) return;
    const isActive = Boolean(active);
    const wasActive = el.monitorRow.classList.contains('is-text-editing');
    el.monitorRow.classList.toggle('is-text-editing', isActive);
    if (wasActive !== isActive && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        state.lastTextRenderKey = null;
        renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
      });
    }
  }

  function renderTextInspectorPanel() {
    const tc = getSelectedTextObj();
    const tr = getTextRenderer();
    if (!tc || !el.textInspectorPanel || !tr) {
      if (el.textInspectorPanel) el.textInspectorPanel.classList.add('hidden');
      if (el.colorGradingPanel) el.colorGradingPanel.classList.remove('hidden');
      setMonitorTextEditingMode(false);
      return;
    }
    if (el.colorGradingPanel) el.colorGradingPanel.classList.add('hidden');
    el.textInspectorPanel.classList.remove('hidden');
    setMonitorTextEditingMode(true);
    populateTextFontAndAnimOptions();

    const isCredits = tc.template === 'credits_scroll';
    if (el.txtTemplateSelect) el.txtTemplateSelect.value = tc.template;
    if (el.txtLayerAboveBtn) el.txtLayerAboveBtn.classList.toggle('active', tc.layer !== 'under_fx');
    if (el.txtLayerUnderBtn) el.txtLayerUnderBtn.classList.toggle('active', tc.layer === 'under_fx');
    if (el.txtMainLabel) el.txtMainLabel.textContent = isCredits ? 'Credits Lines (# Section, Role | Name)' : 'Main Text';
    if (el.txtMainInput && document.activeElement !== el.txtMainInput) el.txtMainInput.value = tc.text || '';
    if (el.txtSubWrap) el.txtSubWrap.classList.toggle('hidden', isCredits);
    if (el.txtSubInput && document.activeElement !== el.txtSubInput) el.txtSubInput.value = tc.subtext || '';
    if (el.txtFontSelect) el.txtFontSelect.value = tc.fontFamily;
    const isCustomFont = (state.customFonts || []).some((f) => f.family === tc.fontFamily);
    if (el.txtDeleteFontBtn) el.txtDeleteFontBtn.classList.toggle('hidden', !isCustomFont);
    if (el.txtWeightSelect) el.txtWeightSelect.value = String(tc.fontWeight || 700);
    if (el.txtItalicBtn) el.txtItalicBtn.classList.toggle('active', Boolean(tc.italic));
    if (el.txtUppercaseBtn) el.txtUppercaseBtn.classList.toggle('active', Boolean(tc.uppercase));
    [el.txtAlignLeftBtn, el.txtAlignCenterBtn, el.txtAlignRightBtn].forEach((b) => {
      if (b) b.classList.toggle('active', b.dataset.align === tc.align);
    });
    if (el.txtFontSizeInput) el.txtFontSizeInput.value = String(tc.fontSize);
    if (el.txtSubSizeInput) el.txtSubSizeInput.value = String(tc.subSize);
    if (el.txtLetterSpacingInput) el.txtLetterSpacingInput.value = String(tc.letterSpacing);
    if (el.txtLineHeightInput) el.txtLineHeightInput.value = String(tc.lineHeight);
    if (el.txtColorInput) el.txtColorInput.value = toHex6Input(tc.color, '#ffffff');
    if (el.txtGradientToggle) el.txtGradientToggle.checked = Boolean(tc.gradientEnabled);
    if (el.txtGradientColor2Input) el.txtGradientColor2Input.value = toHex6Input(tc.gradientColor2, '#d9b56c');
    if (el.txtOpacityInput) el.txtOpacityInput.value = String(Math.round((tc.opacity ?? 1) * 100));
    if (el.txtStrokeWidthInput) el.txtStrokeWidthInput.value = String(tc.strokeWidth || 0);
    if (el.txtStrokeColorInput) el.txtStrokeColorInput.value = toHex6Input(tc.strokeColor, '#000000');
    if (el.txtShadowToggle) el.txtShadowToggle.checked = Boolean(tc.shadowEnabled);
    if (el.txtShadowBlurInput) el.txtShadowBlurInput.value = String(tc.shadowBlur || 0);
    if (el.txtBoxToggle) el.txtBoxToggle.checked = Boolean(tc.boxEnabled);
    if (el.txtBoxColorInput) el.txtBoxColorInput.value = toHex6Input(tc.boxColor, '#0e1116');
    if (el.txtBoxOpacityInput) el.txtBoxOpacityInput.value = String(Math.round((tc.boxOpacity ?? 0.7) * 100));
    if (el.txtBoxRadiusInput) el.txtBoxRadiusInput.value = String(tc.boxRadius || 0);
    if (el.txtAccentBarToggle) el.txtAccentBarToggle.checked = Boolean(tc.accentBar);
    if (el.txtAccentColorInput) el.txtAccentColorInput.value = toHex6Input(tc.accentColor, '#f5b942');
    if (el.txtDividerToggle) el.txtDividerToggle.checked = Boolean(tc.divider);
    if (el.txtDimBackdropInput) el.txtDimBackdropInput.value = String(Math.round((tc.dimBackdrop || 0) * 100));
    if (el.txtPosXInput) el.txtPosXInput.value = String(Math.round((tc.x ?? 0.5) * 100));
    if (el.txtPosYInput) el.txtPosYInput.value = String(Math.round((tc.y ?? 0.5) * 100));
    if (el.txtAnimInSelect) {
      el.txtAnimInSelect.value = tc.animIn;
      el.txtAnimInSelect.disabled = isCredits;
    }
    if (el.txtAnimOutSelect) {
      el.txtAnimOutSelect.value = tc.animOut;
      el.txtAnimOutSelect.disabled = isCredits;
    }
    if (el.txtAnimInFramesInput) {
      el.txtAnimInFramesInput.value = String(tc.animInFrames || 0);
      el.txtAnimInFramesInput.disabled = isCredits || tc.animIn === 'none';
    }
    if (el.txtAnimOutFramesInput) {
      el.txtAnimOutFramesInput.value = String(tc.animOutFrames || 0);
      el.txtAnimOutFramesInput.disabled = isCredits || tc.animOut === 'none';
    }
    if (el.txtKineticNote) {
      el.txtKineticNote.classList.toggle('hidden', !tr.isKineticTextClip(tc));
    }
  }

  function applyTextClipMutation(patch, opts = {}) {
    const tc = getSelectedTextObj();
    const tr = getTextRenderer();
    if (!tc || !tr) return;
    if (!opts.skipUndo) {
      pushUndoState();
    }
    const merged = tr.normalizeTextClip(Object.assign({}, tc, patch), tc.startFrame);
    delete merged.assetHash;
    delete merged.assetPath;
    Object.assign(tc, merged);
    delete tc.assetHash;
    delete tc.assetPath;
    if (!opts.skipLane) renderTextLaneClips();
    if (!opts.skipInspector) renderInspector();
    state.lastTextRenderKey = null;
    renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    if (!opts.skipSave) scheduleAutoSave();
  }

  function getFittedStageRect() {
    if (!el.previewStage) return { left: 0, top: 0, width: 1, height: 1, stageW: 1, stageH: 1 };
    const sw = el.previewStage.clientWidth || 1;
    const sh = el.previewStage.clientHeight || 1;
    const targetAspect = 16 / 9;
    const stageAspect = sw / sh;
    let w = sw, h = sh, left = 0, top = 0;
    if (stageAspect > targetAspect) {
      w = sh * targetAspect;
      left = (sw - w) / 2;
    } else {
      h = sw / targetAspect;
      top = (sh - h) / 2;
    }
    return { left, top, width: Math.max(1, w), height: Math.max(1, h), stageW: sw, stageH: sh };
  }

  function hideTextOverlayCanvases() {
    if (el.previewTextUnderCanvas) el.previewTextUnderCanvas.classList.add('hidden');
    if (el.previewTextOverCanvas) el.previewTextOverCanvas.classList.add('hidden');
    if (el.previewTextGuides) el.previewTextGuides.classList.add('hidden');
    if (el.previewTextSelectionBox) el.previewTextSelectionBox.classList.add('hidden');
    state.lastTextRenderKey = null;
    state.textHitBounds.clear();
  }

  function renderTextOverlaysAtTime(timelineSec, opts = {}) {
    const tr = getTextRenderer();
    const underCanvas = el.previewTextUnderCanvas;
    const overCanvas = el.previewTextOverCanvas;
    if (!tr || !state.project || state.previewSourceId || (!underCanvas && !overCanvas)) {
      hideTextOverlayCanvases();
      return;
    }
    const texts = state.project.texts || [];
    const active = [];
    for (const tc of texts) {
      const sSec = (tc.startFrame || 0) / FPS;
      const dSec = Math.max(2 / FPS, (tc.durationFrames || 2) / FPS);
      if (timelineSec >= sSec && timelineSec < sSec + dSec) {
        active.push({ tc, localSec: timelineSec - sSec, durSec: dSec });
      }
    }
    if (active.length === 0) {
      if (state.lastTextRenderKey !== 'EMPTY') {
        if (underCanvas) {
          const ctxU = underCanvas.getContext('2d');
          if (ctxU) ctxU.clearRect(0, 0, underCanvas.width, underCanvas.height);
          underCanvas.classList.add('hidden');
        }
        if (overCanvas) {
          const ctxO = overCanvas.getContext('2d');
          if (ctxO) ctxO.clearRect(0, 0, overCanvas.width, overCanvas.height);
          overCanvas.classList.add('hidden');
        }
        if (el.previewTextGuides) el.previewTextGuides.classList.add('hidden');
        if (el.previewTextSelectionBox) el.previewTextSelectionBox.classList.add('hidden');
        state.textHitBounds.clear();
        state.lastTextRenderKey = 'EMPTY';
      }
      return;
    }

    const rKey = `${timelineSec.toFixed(4)}|${state.selectedTextId || ''}|${state.isPlaying ? 1 : 0}|${active.map((a) => `${a.tc.id}:${a.tc.layer}:${a.tc.x}:${a.tc.y}:${a.tc.text.length}`).join(',')}`;
    if (!opts.force && state.lastTextRenderKey === rKey) return;
    state.lastTextRenderKey = rKey;
    state.textHitBounds.clear();

    const underItems = active.filter((a) => a.tc.layer === 'under_fx');
    const overItems = active.filter((a) => a.tc.layer !== 'under_fx');

    const drawLayer = (canvas, items) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (items.length === 0) {
        canvas.classList.add('hidden');
        return;
      }
      canvas.classList.remove('hidden');
      for (const item of items) {
        const bounds = tr.drawTextClipFrame(ctx, item.tc, canvas.width, canvas.height, item.localSec, item.durSec, { fps: FPS });
        if (bounds) state.textHitBounds.set(item.tc.id, bounds);
      }
    };

    drawLayer(underCanvas, underItems);
    drawLayer(overCanvas, overItems);

    // Selection box & center guides when paused and editing selected text clip
    const selBounds = !state.isPlaying && !state.fullscreenActive && state.selectedTextId
      ? state.textHitBounds.get(state.selectedTextId)
      : null;
    if (el.previewTextSelectionBox && selBounds) {
      const fit = getFittedStageRect();
      const sx = fit.width / 1920;
      const sy = fit.height / 1080;
      el.previewTextSelectionBox.style.left = `${fit.left + selBounds.x * sx}px`;
      el.previewTextSelectionBox.style.top = `${fit.top + selBounds.y * sy}px`;
      el.previewTextSelectionBox.style.width = `${Math.max(12, selBounds.w * sx)}px`;
      el.previewTextSelectionBox.style.height = `${Math.max(12, selBounds.h * sy)}px`;
      el.previewTextSelectionBox.classList.remove('hidden');
    } else if (el.previewTextSelectionBox) {
      el.previewTextSelectionBox.classList.add('hidden');
    }
    if (el.previewTextGuides) {
      const showGuides = Boolean(state.textStageDrag || selBounds);
      el.previewTextGuides.classList.toggle('hidden', !showGuides);
      const gv = el.previewTextGuides.querySelector('.text-guide-v');
      const gh = el.previewTextGuides.querySelector('.text-guide-h');
      if (gv) gv.style.opacity = state.textStageDrag?.snapX ? '1' : '0';
      if (gh) gh.style.opacity = state.textStageDrag?.snapY ? '1' : '0';
    }
  }

  function startTextDrag(downEvent, tc, txtEl) {
    const startX = downEvent.clientX;
    const origStart = tc.startFrame || 0;
    let pushedUndo = false;
    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 2 && !pushedUndo) return;
      if (!pushedUndo) {
        closeTextMenuPopover();
        closeTextClipContextMenu();
        pushUndoState();
        pushedUndo = true;
      }
      const deltaFrames = Math.round(dx / state.pxPerFrame);
      const rawStart = Math.max(0, origStart + deltaFrames);
      const snap = snapFrameIfEnabled(rawStart, tc.id);
      const durF = Math.max(2, tc.durationFrames || 2);
      const endSnap = snapFrameIfEnabled(rawStart + durF, tc.id);
      let finalStart = snap.frame;
      let guide = snap.snappedTo;
      if (snap.snappedTo === null && endSnap.snappedTo !== null) {
        finalStart = Math.max(0, endSnap.frame - durF);
        guide = endSnap.snappedTo;
      }
      tc.startFrame = Math.max(0, finalStart);
      if (txtEl) txtEl.style.left = `${tc.startFrame * state.pxPerFrame}px`;
      showSnapGuide(guide);
      renderInspector();
      state.lastTextRenderKey = null;
      renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        renderTimelineAndInspector();
        state.lastTextRenderKey = null;
        renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
        scheduleAutoSave();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function startTextTrim(downEvent, tc, side) {
    const startX = downEvent.clientX;
    const origStart = tc.startFrame || 0;
    const origDur = Math.max(2, tc.durationFrames || 2);
    const origEnd = origStart + origDur;
    let pushedUndo = false;
    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      if (Math.abs(dx) < 2 && !pushedUndo) return;
      if (!pushedUndo) {
        closeTextMenuPopover();
        closeTextClipContextMenu();
        pushUndoState();
        pushedUndo = true;
      }
      const deltaFrames = Math.round(dx / state.pxPerFrame);
      if (side === 'left') {
        const raw = Math.max(0, Math.min(origEnd - 2, origStart + deltaFrames));
        const snap = snapFrameIfEnabled(raw, tc.id);
        tc.startFrame = Math.max(0, Math.min(origEnd - 2, snap.frame));
        tc.durationFrames = Math.max(2, origEnd - tc.startFrame);
        showSnapGuide(snap.snappedTo);
      } else {
        const raw = Math.max(origStart + 2, origEnd + deltaFrames);
        const snap = snapFrameIfEnabled(raw, tc.id);
        const finalEnd = Math.max(origStart + 2, snap.frame);
        tc.durationFrames = Math.max(2, finalEnd - origStart);
        showSnapGuide(snap.snappedTo);
      }
      const maxAnim = Math.max(0, Math.floor(tc.durationFrames / 2));
      if (tc.animInFrames > maxAnim) tc.animInFrames = maxAnim;
      if (tc.animOutFrames > maxAnim) tc.animOutFrames = maxAnim;
      delete tc.assetHash;
      delete tc.assetPath;
      renderTextLaneClips();
      renderInspector();
      state.lastTextRenderKey = null;
      renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      showSnapGuide(null);
      if (pushedUndo) {
        renderTimelineAndInspector();
        state.lastTextRenderKey = null;
        renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
        scheduleAutoSave();
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function renderTextLaneClips() {
    if (!el.textLane) return;
    el.textLane.innerHTML = '<div class="lane-drop-hint lane-drop-hint-txt">Click Add Text or right-click here to add Titles &amp; Credits</div>';
    if (!state.project) return;
    const tr = getTextRenderer();
    const texts = state.project.texts || [];
    for (const tc of texts) {
      const startF = tc.startFrame || 0;
      const durF = Math.max(2, tc.durationFrames || 2);
      const leftPx = startF * state.pxPerFrame;
      const widthPx = Math.max(14, durF * state.pxPerFrame);

      const txtEl = document.createElement('div');
      txtEl.className = `tl-text-clip${tc.layer === 'under_fx' ? ' is-under-fx' : ''}${state.selectedTextId === tc.id ? ' selected' : ''}`;
      txtEl.dataset.textId = tc.id;
      txtEl.style.left = `${leftPx}px`;
      txtEl.style.width = `${widthPx}px`;
      const firstLine = String(tc.text || '').split(/\r?\n/)[0].trim() || (tr?.TEMPLATE_META?.[tc.template]?.shortLabel || 'Text');
      txtEl.title = `${firstLine} (${tc.layer === 'under_fx' ? 'Under FX' : 'Above FX'}) • ${startF}f → ${startF + durF}f (${durF}f)`;

      const labelSpan = document.createElement('span');
      labelSpan.className = 'tl-text-clip-label';
      labelSpan.textContent = firstLine;
      txtEl.appendChild(labelSpan);

      if (tc.layer === 'under_fx') {
        const tag = document.createElement('span');
        tag.className = 'tl-text-layer-tag';
        tag.textContent = '↓FX';
        txtEl.appendChild(tag);
      }

      const leftHandle = document.createElement('div');
      leftHandle.className = 'tl-text-trim-handle left';
      const rightHandle = document.createElement('div');
      rightHandle.className = 'tl-text-trim-handle right';
      if (widthPx < 24) {
        const hw = `${Math.max(2, Math.min(6, Math.floor(widthPx / 4)))}px`;
        leftHandle.style.width = hw;
        rightHandle.style.width = hw;
      }
      txtEl.append(leftHandle, rightHandle);

      const selectThis = () => {
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedFilterId = null;
        state.selectedTextId = tc.id;
        syncTrack1SelectionClasses();
        Array.from(document.querySelectorAll('.tl-filter-clip.selected')).forEach((n) => n.classList.remove('selected'));
        Array.from(document.querySelectorAll('.tl-text-clip.selected')).forEach((n) => n.classList.remove('selected'));
        txtEl.classList.add('selected');
        renderInspector();
        state.lastTextRenderKey = null;
        renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
      };

      txtEl.addEventListener('mousedown', (e) => {
        if (e.target === leftHandle || e.target === rightHandle) return;
        e.stopPropagation();
        selectThis();
        if (e.button === 0) startTextDrag(e, tc, txtEl);
      });
      txtEl.addEventListener('click', (e) => e.stopPropagation());
      txtEl.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        selectThis();
        openTextClipContextMenu(e, tc);
      });
      leftHandle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        selectThis();
        startTextTrim(e, tc, 'left');
      });
      rightHandle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        selectThis();
        startTextTrim(e, tc, 'right');
      });

      el.textLane.appendChild(txtEl);
    }
  }

  // -------------------------------------------------------------------------
  // Inspector Bar
  // -------------------------------------------------------------------------
  function renderInspector() {
    const selText = getSelectedTextObj();
    if (selText) {
      el.clipInspector?.classList.remove('hidden');
      el.inspectorEmpty.classList.add('hidden');
      el.inspectorIdent?.classList.remove('hidden');
      el.inspectorControls.classList.remove('hidden');
      el.inspectorActions?.classList.remove('hidden');
      el.videoInspectorGroup.classList.add('hidden');
      el.audioInspectorGroup.classList.add('hidden');
      if (el.filterInspectorGroup) el.filterInspectorGroup.classList.add('hidden');
      if (el.textBarInspectorGroup) el.textBarInspectorGroup.classList.remove('hidden');

      el.inspectorTrackBadge.className = 'track-pill txt-pill';
      el.inspectorTrackBadge.textContent = 'TXT';
      const firstLine = String(selText.text || '').split(/\r?\n/)[0].trim() || 'Text';
      el.inspectorClipName.textContent = firstLine.slice(0, 28);
      const sf = selText.startFrame || 0;
      const df = Math.max(2, selText.durationFrames || 2);
      el.inspectorClipRange.textContent = `${sf}f → ${sf + df}f (${df}f, ${formatDurationShort(df / FPS)})`;

      const tr = getTextRenderer();
      if (el.textBarTemplatePill) el.textBarTemplatePill.textContent = tr?.TEMPLATE_META?.[selText.template]?.shortLabel || 'Text';
      if (el.textBarLayerBtn) el.textBarLayerBtn.classList.toggle('active', selText.layer === 'under_fx');
      if (el.textBarLayerLabel) el.textBarLayerLabel.textContent = selText.layer === 'under_fx' ? 'Under FX' : 'Above FX';
      if (el.deleteClipBtn) {
        el.deleteClipBtn.disabled = false;
        el.deleteClipBtn.title = 'Delete Selected Text (Delete / Backspace)';
      }
      renderTextInspectorPanel();
      return;
    }
    if (el.textBarInspectorGroup) el.textBarInspectorGroup.classList.add('hidden');
    if (el.textInspectorPanel) el.textInspectorPanel.classList.add('hidden');
    if (el.colorGradingPanel) el.colorGradingPanel.classList.remove('hidden');
    setMonitorTextEditingMode(false);

    const selFilter = getSelectedFilterObj();
    if (selFilter) {
      el.clipInspector?.classList.remove('hidden');
      el.inspectorEmpty.classList.add('hidden');
      el.inspectorIdent?.classList.remove('hidden');
      el.inspectorControls.classList.remove('hidden');
      el.inspectorActions?.classList.remove('hidden');
      el.videoInspectorGroup.classList.add('hidden');
      el.audioInspectorGroup.classList.add('hidden');
      if (el.filterInspectorGroup) el.filterInspectorGroup.classList.remove('hidden');

      el.inspectorTrackBadge.className = 'track-pill fx';
      el.inspectorTrackBadge.textContent = 'FX';
      el.inspectorClipName.textContent = getFilterDisplayLabel(selFilter.type);
      const sf = selFilter.startFrame || 0;
      const df = Math.max(1, selFilter.durationFrames || 1);
      el.inspectorClipRange.textContent = `${sf}f → ${sf + df}f (${df}f, ${formatDurationShort(df / FPS)})`;
      if (el.filterTypeSelect) el.filterTypeSelect.value = selFilter.type;
      const op = clampFilterOpacity(selFilter.opacity);
      if (el.filterOpacityRange) el.filterOpacityRange.value = String(op);
      if (el.filterOpacityLabel) el.filterOpacityLabel.textContent = `${op}%`;
      if (el.deleteClipBtn) {
        el.deleteClipBtn.disabled = false;
        el.deleteClipBtn.title = 'Delete Selected Filter (Delete / Backspace)';
      }
      renderColorGradingPanel();
      return;
    }

    if (el.filterInspectorGroup) el.filterInspectorGroup.classList.add('hidden');
    const sel = getSelectedClipObj();
    if (!sel) {
      el.clipInspector?.classList.remove('hidden');
      el.inspectorEmpty.classList.remove('hidden');
      el.inspectorIdent?.classList.add('hidden');
      el.inspectorControls.classList.add('hidden');
      el.inspectorActions?.classList.add('hidden');
      renderColorGradingPanel();
      return;
    }

    const { trackKey, clip, source } = sel;
    const lockGroupClips = trackKey === 'track1' ? getTrack1ClipLockGroup(clip) : [];
    const isLockGroup = lockGroupClips.length >= 2;
    const t1SelIds = trackKey === 'track1' ? getSelectedTrack1ClipIds() : [];
    const selInfo = trackKey === 'track1' && !isLockGroup && t1SelIds.length >= 2 ? getContiguousSelectionInfo(t1SelIds) : null;
    const isMultiUnlocked = Boolean(selInfo && selInfo.clips.length >= 2);

    const isManualAudio = MANUAL_AUDIO_TRACK_KEYS.includes(trackKey);
    const avLockGroup = trackKey === 'track1' || isManualAudio ? getAvLockGroup(clip) : null;
    const isAvLockGroup = Boolean(avLockGroup);
    const avSelInfo = getAvSelectionInfo();
    const isCrossTrackMultiUnlocked = avSelInfo.isCrossTrack && !avSelInfo.singleAvGroupId;
    const audioLockGroupItems = isManualAudio && !isAvLockGroup ? getAudioClipLockGroup(clip) : [];
    const isAudioLockGroup = audioLockGroupItems.length >= 2;
    const audioSelIds = isManualAudio ? getSelectedAudioClipIds() : [];
    const audioSelInfo =
      isManualAudio && !isAudioLockGroup && !isAvLockGroup && audioSelIds.length >= 2
        ? getAudioSelectionInfo(audioSelIds)
        : null;
    const isAudioMultiUnlocked = Boolean(audioSelInfo && audioSelInfo.items.length >= 2);

    el.clipInspector?.classList.remove('hidden');
    el.inspectorEmpty.classList.add('hidden');
    el.inspectorIdent?.classList.remove('hidden');
    el.inspectorControls.classList.toggle(
      'hidden',
      isCrossTrackMultiUnlocked || isMultiUnlocked || isAudioMultiUnlocked
    );
    el.inspectorActions?.classList.remove('hidden');

    el.inspectorTrackBadge.className = `track-pill ${
      isAvLockGroup || isLockGroup || isAudioLockGroup
        ? 'lock'
        : trackKey === 'track0'
          ? 'a0'
          : trackKey === 'track2'
            ? 'a1'
            : trackKey === 'track3'
              ? 'a2'
              : trackKey === 'track4'
                ? 'a3'
                : ''
    }`;
    el.inspectorTrackBadge.textContent = isCrossTrackMultiUnlocked
      ? `V1+${avSelInfo.audioItems.length > 1 ? 'A' : getTrackShortBadge(avSelInfo.audioItems[0].trackKey)}`
      : isAvLockGroup
        ? trackKey === 'track1'
          ? 'V1+A 🔒'
          : `${getTrackShortBadge(trackKey)} 🔒`
        : isLockGroup
          ? 'V1 🔒'
          : isAudioLockGroup
            ? `${getTrackShortBadge(trackKey)} 🔒`
            : isAudioMultiUnlocked
              ? audioSelInfo.trackKeys.map((tk) => getTrackShortBadge(tk)).join('+')
              : getTrackShortBadge(trackKey);
    el.inspectorClipName.textContent = isCrossTrackMultiUnlocked
      ? `${avSelInfo.videoClips.length}V + ${avSelInfo.audioItems.length}A Selected`
      : isAvLockGroup
        ? `Locked Video + Audio (${1 + avLockGroup.audioItems.length} clips)`
        : isLockGroup
          ? `Locked Group (${lockGroupClips.length} clips)`
          : isMultiUnlocked
            ? `${selInfo.clips.length} Clips Selected`
            : isAudioLockGroup
              ? `Locked Audio (${audioLockGroupItems.length} clips)`
              : isAudioMultiUnlocked
                ? `${audioSelInfo.items.length} Audio Clips Selected`
                : source
                  ? source.name
                  : 'Clip';

    if (isCrossTrackMultiUnlocked) {
      el.inspectorClipRange.textContent = avSelInfo.canLockAv
        ? 'Right-click → Lock Video & Audio'
        : 'Select 1 Video + Audio to Lock';
    } else if (isAvLockGroup) {
      const v = avLockGroup.videoClip;
      const gStart = Math.round(v.timelineStartFrame || 0);
      const gEnd = gStart + getClipDurationFrames(v, 'track1');
      const gDur = Math.max(1, gEnd - gStart);
      el.inspectorClipRange.textContent = `${gStart}f → ${gEnd}f (${formatDurationShort(gDur / FPS)})`;
    } else if (isLockGroup) {
      const gStart = lockGroupClips[0].timelineStartFrame || 0;
      const gLast = lockGroupClips[lockGroupClips.length - 1];
      const gEnd = (gLast.timelineStartFrame || 0) + getClipDurationFrames(gLast, 'track1');
      const gDur = Math.max(1, gEnd - gStart);
      el.inspectorClipRange.textContent = `${gStart}f → ${gEnd}f (${formatDurationShort(gDur / FPS)})`;
    } else if (isMultiUnlocked) {
      el.inspectorClipRange.textContent = selInfo.isContiguous
        ? 'Right-click → Lock Selected Clips'
        : 'Select adjacent clips to Lock';
    } else if (isAudioLockGroup) {
      const gEdges = getAudioLockGroupOuterEdges(audioLockGroupItems);
      const gDur = Math.max(1, gEdges.maxEnd - gEdges.minStart);
      el.inspectorClipRange.textContent = `${gEdges.minStart}f → ${gEdges.maxEnd}f (${formatDurationShort(gDur / FPS)})`;
    } else if (isAudioMultiUnlocked) {
      el.inspectorClipRange.textContent = 'Right-click → Lock Audio Together';
    } else {
      const durFrames = getClipDurationFrames(clip, trackKey);
      el.inspectorClipRange.textContent = `${clip.inFrame}f → ${clip.outFrame}f (${formatDurationShort(durFrames / FPS)})`;
    }

    if (trackKey === 'track1' && !isMultiUnlocked && !isCrossTrackMultiUnlocked) {
      const targetClips = isLockGroup ? lockGroupClips : [clip];
      el.videoInspectorGroup.classList.remove('hidden');
      const sp = Number(clip.speed) || 1;
      const allSameSpeed = targetClips.every((tc) => Math.abs((Number(tc.speed) || 1) - sp) < 0.001);
      let maxValidSpeed = 4.0;
      for (const tc of targetClips) {
        const tcSpan = Math.max(1, (tc.outFrame || 0) - (tc.inFrame || 0));
        const { minAllowedFrames: tcMin } = getClipTransitionInfo(tc.id);
        maxValidSpeed = Math.min(maxValidSpeed, tcSpan / tcMin);
      }

      Array.from(el.speedPresetSelect.options).forEach((o) => {
        if (o.value === 'custom') {
          o.disabled = false;
        } else {
          const optSpeed = Number(o.value);
          o.disabled = targetClips.some((tc) => {
            const tcSpan = Math.max(1, (tc.outFrame || 0) - (tc.inFrame || 0));
            const { minAllowedFrames: tcMin } = getClipTransitionInfo(tc.id);
            return Math.max(1, Math.floor(tcSpan / optSpeed)) < tcMin;
          });
        }
      });

      const steppedMax = Math.max(0.25, Math.min(4.0, Math.floor((maxValidSpeed + 1e-6) * 20) / 20));
      el.speedFineInput.max = steppedMax.toFixed(2);
      el.speedFineInput.value = sp.toFixed(2);
      const presetOpt = allSameSpeed
        ? Array.from(el.speedPresetSelect.options).find((o) => Number(o.value) === sp)
        : null;
      el.speedPresetSelect.value = presetOpt ? presetOpt.value : 'custom';
      const avBlockedReverse = targetClips.some((tc) => hasAvLockGroup(tc));
      el.reverseToggleBtn.disabled = avBlockedReverse;
      el.reverseToggleBtn.title = avBlockedReverse
        ? 'Reverse cannot be used while video is locked with audio — unlock first'
        : 'Toggle Reverse Playback';
      el.reverseToggleBtn.classList.toggle('active', targetClips.every((tc) => Boolean(tc.reversed)));
      el.mirrorToggleBtn.classList.toggle('active', targetClips.every((tc) => Boolean(tc.mirrored)));

      // Hide audio controls when in a locked group, silent, or managed on linked A0
      if (!isLockGroup && source && source.hasAudio && !hasLinkedA0Clip(clip.id)) {
        el.audioInspectorGroup.classList.remove('hidden');
      } else {
        el.audioInspectorGroup.classList.add('hidden');
      }
    } else {
      el.videoInspectorGroup.classList.add('hidden');
      el.audioInspectorGroup.classList.toggle('hidden', trackKey === 'track1' || isCrossTrackMultiUnlocked);
    }

    const isAudioTrack = AUDIO_TRACK_KEYS.includes(trackKey);
    const activeAudioItems = isAudioTrack ? getActiveAudioTargetItems(clip) : [];
    if (el.clipMuteToggleBtn) {
      el.clipMuteToggleBtn.classList.toggle('hidden', !isAudioTrack || isAudioMultiUnlocked || isCrossTrackMultiUnlocked);
      const isClipMuted = isAudioLockGroup
        ? activeAudioItems.length > 0 && activeAudioItems.every((it) => Boolean(it.clip.muted))
        : Boolean(clip.muted);
      el.clipMuteToggleBtn.classList.toggle('active', isClipMuted);
      if (el.clipMuteIcon) el.clipMuteIcon.textContent = isClipMuted ? 'volume_off' : 'volume_up';
      if (el.clipMuteLabel) el.clipMuteLabel.textContent = isClipMuted ? 'Muted' : 'Mute';
    }
    if (el.deleteClipBtn) {
      el.deleteClipBtn.disabled = false;
      el.deleteClipBtn.title =
        trackKey === 'track0'
          ? 'Delete A0 Audio Clip (Delete / Backspace)'
          : isAvLockGroup
            ? 'Delete Locked Video + Audio Group (Delete / Backspace)'
            : isLockGroup
              ? 'Delete Locked Group (Delete / Backspace)'
              : isAudioLockGroup
                ? 'Delete Locked Audio Group (Delete / Backspace)'
                : isCrossTrackMultiUnlocked || isMultiUnlocked || isAudioMultiUnlocked
                  ? 'Delete Selected Clips (Delete / Backspace)'
                  : 'Delete Selected Clip';
    }

    const gEdges = isAudioLockGroup ? getAudioLockGroupOuterEdges(audioLockGroupItems) : null;
    const volPct = Math.round((clip.volume !== undefined ? clip.volume : 1) * 100);
    el.volumeRange.value = String(volPct);
    el.volumeLabel.textContent = `${volPct}%`;
    const fadeInShow = gEdges ? Number(gEdges.leadingItems[0]?.clip?.fadeInSec || 0) : Number(clip.fadeInSec || 0);
    const fadeOutShow = gEdges ? Number(gEdges.trailingItems[0]?.clip?.fadeOutSec || 0) : Number(clip.fadeOutSec || 0);
    el.fadeInInput.value = fadeInShow.toFixed(1);
    el.fadeOutInput.value = fadeOutShow.toFixed(1);
    renderColorGradingPanel();
  }

  function syncTrackMuteUI() {
    const mutedMap = state.project?.trackMuted || {};
    const specs = [
      { key: 'track0', btn: el.trackBtnA0, lane: el.track0Lane, label: 'Audio A0' },
      { key: 'track2', btn: el.trackBtnA1, lane: el.track2Lane, label: 'Audio 1' },
      { key: 'track3', btn: el.trackBtnA2, lane: el.track3Lane, label: 'Audio 2' },
      { key: 'track4', btn: el.trackBtnA3, lane: el.track4Lane, label: 'Audio 3' },
    ];
    if (el.a0MenuMuteLabel) {
      el.a0MenuMuteLabel.textContent = mutedMap.track0 ? 'Unmute A0 Track' : 'Mute A0 Track';
    }
    for (const { key, btn, lane, label } of specs) {
      const isMuted = Boolean(mutedMap[key]);
      if (btn) {
        btn.classList.toggle('muted', isMuted);
        btn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
        btn.title = isMuted
          ? `${label} (Muted) — Click to unmute`
          : `${label} — Click to mute/unmute`;
      }
      if (lane) {
        lane.classList.toggle('track-muted', isMuted);
      }
    }
  }

  function toggleTrackMute(trackKey) {
    if (!state.project || !AUDIO_TRACK_KEYS.includes(trackKey)) return;
    pushUndoState();
    if (!state.project.trackMuted || typeof state.project.trackMuted !== 'object') {
      state.project.trackMuted = { track0: false, track2: false, track3: false, track4: false };
    }
    const nextMuted = !Boolean(state.project.trackMuted[trackKey]);
    state.project.trackMuted[trackKey] = nextMuted;
    syncTrackMuteUI();

    if (nextMuted) {
      for (const clip of state.project.tracks?.[trackKey] || []) {
        stopReversedAudioSource(clip.id);
        const entry = state.audioNodePool.get(clip.id);
        if (entry) {
          if (!entry.audioEl.paused) entry.audioEl.pause();
          entry.lastGain = 0;
          if (state.audioCtx) {
            entry.gainNode.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.01);
          }
        }
      }
    }
    scheduleAutoSave();
    showToast(`${getTrackDisplayLabel(trackKey)} ${nextMuted ? 'muted' : 'unmuted'}`, 'info');
  }

  function renderTimelineAndInspector() {
    drawTimelineRuler();
    renderAllTimelineClips();
    syncTrackMuteUI();
    updatePlayheadUI();
    renderInspector();
    renderColorGradingPanel();
    renderSourcesList();
  }

  function getColorGradeTargetClip() {
    const sel = getSelectedClipObj();
    if (sel && sel.trackKey === 'track1') {
      const clips = getActiveTrack1TargetClips(sel.clip);
      const groupClips = getTrack1ClipLockGroup(sel.clip);
      return {
        clip: sel.clip,
        clips: clips.length > 0 ? clips : [sel.clip],
        source: sel.source,
        lockGroupId: groupClips.length >= 2 ? sel.clip.lockGroupId : null,
        mode: 'selected',
      };
    }
    const timelineSec = (state.playheadFrame + 0.01) / FPS;
    const { active } = getTrack1ClipAtTime(timelineSec);
    if (active && active.clip) {
      const clips = getActiveTrack1TargetClips(active.clip);
      const groupClips = getTrack1ClipLockGroup(active.clip);
      return {
        clip: active.clip,
        clips: clips.length > 0 ? clips : [active.clip],
        source: getSourceById(active.clip.sourceId),
        lockGroupId: groupClips.length >= 2 ? active.clip.lockGroupId : null,
        mode: 'playhead',
      };
    }
    return null;
  }

  function renderColorGradingPanel() {
    applyCgGroupsOpenUI();
    if (!el.cgExposureSlider || !el.cgSaturationSlider || !el.cgContrastSlider) return;
    const signBtns = Array.from(document.querySelectorAll('#colorGradingPanel .cg-sign-btn'));
    const splitSliders = [el.cgSplitRSlider, el.cgSplitGSlider, el.cgSplitBSlider];
    const allStaticSliders = COLOR_GRADE_FIELDS
      .filter((f) => f.group !== 'split')
      .map((f) => ({ meta: f, slider: document.getElementById(`cg${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}Slider`), badge: document.getElementById(`cg${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}Val`) }));

    const target = getColorGradeTargetClip();
    const hasCopied = Boolean(state.copiedColorGrade);
    if (!target || !target.clip) {
      state.lastRenderedColorClipId = null;
      if (el.cgClipTargetLabel) el.cgClipTargetLabel.textContent = 'No video clip';
      for (const { meta, slider, badge } of allStaticSliders) {
        if (slider) {
          slider.value = String(meta.def);
          slider.disabled = true;
        }
        if (badge) badge.textContent = '';
      }
      for (const s of splitSliders) {
        if (s) {
          s.value = '0';
          s.disabled = true;
        }
      }
      if (el.cgSplitRVal) el.cgSplitRVal.textContent = '';
      if (el.cgSplitGVal) el.cgSplitGVal.textContent = '';
      if (el.cgSplitBVal) el.cgSplitBVal.textContent = '';
      if (el.cgLutSelect) {
        el.cgLutSelect.value = '';
        el.cgLutSelect.disabled = true;
      }
      if (el.cgLutDeleteBtn) el.cgLutDeleteBtn.disabled = true;
      if (el.cgLutIntensitySlider) {
        el.cgLutIntensitySlider.value = '100';
        el.cgLutIntensitySlider.disabled = true;
      }
      if (el.cgLutIntensityVal) el.cgLutIntensityVal.textContent = '';
      for (const btn of signBtns) btn.disabled = true;
      if (el.cgResetAllBtn) el.cgResetAllBtn.disabled = true;
      if (el.cgCopyBtn) el.cgCopyBtn.disabled = true;
      if (el.cgPasteBtn) el.cgPasteBtn.disabled = true;
      if (el.cgAutoMatchBtn) el.cgAutoMatchBtn.disabled = true;
      document.querySelectorAll('#colorGradingPanel [data-cg-group-dot]').forEach((d) => d.classList.add('hidden'));
      document.querySelectorAll('#colorGradingPanel [data-cg-group-reset]').forEach((b) => b.classList.add('hidden'));
      document.querySelectorAll('#colorGradingPanel [data-split-dot]').forEach((d) => d.classList.add('hidden'));
      return;
    }

    const { clip, clips = [clip], source, lockGroupId } = target;
    state.lastRenderedColorClipId = lockGroupId || clip.id;

    if (el.cgClipTargetLabel) {
      el.cgClipTargetLabel.textContent = lockGroupId
        ? `Locked Group (${clips.length} clips)`
        : source
          ? source.name
          : 'Track 1 Clip';
      el.cgClipTargetLabel.title = el.cgClipTargetLabel.textContent;
    }

    for (const { meta, slider, badge } of allStaticSliders) {
      const val = meta.clamp(clip[meta.key]);
      if (slider) {
        slider.disabled = false;
        slider.value = String(val);
      }
      if (badge) badge.textContent = meta.fmt(val);
    }

    const zone = state.activeSplitZone || 'shad';
    document.querySelectorAll('#colorGradingPanel .cg-split-tab').forEach((tab) => {
      const active = tab.dataset.splitZone === zone;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    for (const z of ['shad', 'mid', 'high']) {
      const dot = document.querySelector(`#colorGradingPanel [data-split-dot="${z}"]`);
      if (dot) dot.classList.toggle('hidden', clips.every((c) => !isSplitZoneActive(c, z)));
    }
    const rKey = getSplitZoneFieldKey(zone, 'R');
    const gKey = getSplitZoneFieldKey(zone, 'G');
    const bKey = getSplitZoneFieldKey(zone, 'B');
    const sr = clampColorGrade(clip[rKey]);
    const sg = clampColorGrade(clip[gKey]);
    const sb = clampColorGrade(clip[bKey]);
    if (el.cgSplitRSlider) { el.cgSplitRSlider.disabled = false; el.cgSplitRSlider.value = String(sr); }
    if (el.cgSplitGSlider) { el.cgSplitGSlider.disabled = false; el.cgSplitGSlider.value = String(sg); }
    if (el.cgSplitBSlider) { el.cgSplitBSlider.disabled = false; el.cgSplitBSlider.value = String(sb); }
    if (el.cgSplitRVal) el.cgSplitRVal.textContent = formatSignedGrade(sr);
    if (el.cgSplitGVal) el.cgSplitGVal.textContent = formatSignedGrade(sg);
    if (el.cgSplitBVal) el.cgSplitBVal.textContent = formatSignedGrade(sb);

    const activeLut = normalizeLutFile(clip.lutFile);
    const lutInt = clampColorGrade0100(clip.lutIntensity, 100);
    if (el.cgLutSelect) {
      el.cgLutSelect.disabled = false;
      populateLutSelect();
    }
    if (el.cgLutIntensitySlider) {
      el.cgLutIntensitySlider.disabled = !activeLut;
      el.cgLutIntensitySlider.value = String(lutInt);
    }
    if (el.cgLutIntensityVal) {
      el.cgLutIntensityVal.textContent = activeLut ? formatLutStrength(lutInt) : '';
    }

    for (const btn of signBtns) {
      if (btn.dataset.cgField === 'lutIntensity') {
        btn.disabled = !activeLut;
      } else {
        btn.disabled = false;
      }
    }
    if (el.cgCopyBtn) el.cgCopyBtn.disabled = false;
    if (el.cgPasteBtn) el.cgPasteBtn.disabled = !hasCopied;
    if (el.cgAutoMatchBtn) el.cgAutoMatchBtn.disabled = state.autoMatchBusy || (state.project?.tracks?.track1?.length || 0) < 2;
    if (el.cgResetAllBtn) {
      el.cgResetAllBtn.disabled = clips.every((c) => isClipColorDefault(c));
    }

    for (const gk of Object.keys(COLOR_GRADE_GROUP_FIELDS)) {
      const isDefault = clips.every((c) => isClipColorGroupDefault(c, gk));
      const dot = document.querySelector(`#colorGradingPanel [data-cg-group-dot="${gk}"]`);
      const resetBtn = document.querySelector(`#colorGradingPanel [data-cg-group-reset="${gk}"]`);
      if (dot) dot.classList.toggle('hidden', isDefault);
      if (resetBtn) resetBtn.classList.toggle('hidden', isDefault);
    }
  }

  function syncToolbarToggles() {
    if (!state.project) return;
    el.snapToggleBtn.classList.toggle('active', Boolean(state.project.snapEnabled));
  }

  // -------------------------------------------------------------------------
  // Web Audio Node Pool, VU Meter & Dual-Player Master Clock Sync
  // -------------------------------------------------------------------------
  function ensureAudioContext() {
    if (!state.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      state.audioCtx = new Ctx();
      state.masterGain = state.audioCtx.createGain();
      state.masterGain.gain.value = 1.0;

      const splitter = state.audioCtx.createChannelSplitter(2);
      state.analyserL = state.audioCtx.createAnalyser();
      state.analyserR = state.audioCtx.createAnalyser();
      state.analyserL.fftSize = 256;
      state.analyserR.fftSize = 256;

      state.masterGain.connect(state.audioCtx.destination);
      state.masterGain.connect(splitter);
      splitter.connect(state.analyserL, 0);
      splitter.connect(state.analyserR, 1);

      if (!state.videoNodesReady) {
        const srcA = state.audioCtx.createMediaElementSource(el.videoPlayerA);
        const srcB = state.audioCtx.createMediaElementSource(el.videoPlayerB);
        state.videoGainA = state.audioCtx.createGain();
        state.videoGainB = state.audioCtx.createGain();
        srcA.connect(state.videoGainA).connect(state.masterGain);
        srcB.connect(state.videoGainB).connect(state.masterGain);
        if (el.sourceAudioPlayer) {
          const srcAudio = state.audioCtx.createMediaElementSource(el.sourceAudioPlayer);
          state.sourceAudioGain = state.audioCtx.createGain();
          state.sourceAudioGain.gain.value = 0;
          srcAudio.connect(state.sourceAudioGain).connect(state.masterGain);
        }
        state.videoNodesReady = true;
      }
    }
    if (state.audioCtx.state === 'suspended') {
      state.audioCtx.resume().catch(() => {});
    }
  }

  function closeA0MenuPopover() {
    if (el.a0MenuPopover) el.a0MenuPopover.classList.add('hidden');
    state.a0MenuOpen = false;
  }

  const UPSCALE_2K_ENGINE_STORAGE_KEY = 'gcut_upscale2k_engine';
  const UPSCALE_2K_ENGINES_META = [
    {
      id: 'realesrgan',
      title: 'Real-ESRGAN (realesrgan-ncnn-vulkan)',
      desc: 'Best sharp detail for animated & 3D cartoon video via Vulkan/MoltenVK GPU.',
    },
    {
      id: 'realcugan',
      title: 'Real-CUGAN (realcugan-ncnn-vulkan)',
      desc: 'Preserves smooth cartoon shading & gradients without over-sharpening.',
    },
    {
      id: 'waifu2x',
      title: 'Waifu2x (waifu2x-ncnn-vulkan)',
      desc: 'Fast, conservative 2× NCNN/Vulkan upscaling with gentle denoising.',
    },
    {
      id: 'mpv_shaders',
      title: 'GPU Shaders (mpv / FFmpeg libplacebo)',
      desc: 'Near real-time shader scaling (Anime4K / FSRCNNX / ewa_lanczos).',
    },
    {
      id: 'apple_metalfx',
      title: 'Apple MetalFX / VideoToolbox',
      desc: 'Native macOS GPU spatial scaler with CoreImage Metal fallback.',
    },
  ];
  const activeScale2kPollers = new Set();

  function closeSourceContextMenu() {
    if (el.sourceContextMenu) el.sourceContextMenu.classList.add('hidden');
    state.sourceContextSourceId = null;
  }

  function openSourceContextMenu(e, src) {
    if (!el.sourceContextMenu || !src || src.mediaType !== 'video' || !isSourceUsedOnTimeline(src.id)) return;
    closeA0MenuPopover();
    closeFxMenuPopover();
    closeTextMenuPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeFxClipContextMenu();
    closeTextClipContextMenu();
    state.sourceContextSourceId = src.id;
    const w = Math.round(Number(src.width) || 0);
    const h = Math.round(Number(src.height) || 0);
    const canUp = w > 0 && h > 0 && w < 2560 && h < 1440;
    const canDown = w > 2560 || h > 1440;
    const isBusy = Boolean(state.activeScale2kJobs.get(src.id) && ['queued', 'running'].includes(state.activeScale2kJobs.get(src.id).status));
    if (el.sourceCtxHeader) {
      el.sourceCtxHeader.textContent = `${src.name} (${w}×${h})`;
    }
    if (el.ctxSourceUpscale2kBtn) {
      el.ctxSourceUpscale2kBtn.classList.toggle('hidden', !canUp);
      el.ctxSourceUpscale2kBtn.disabled = isBusy;
    }
    if (el.ctxSourceDownscale2kBtn) {
      el.ctxSourceDownscale2kBtn.classList.toggle('hidden', !canDown);
      el.ctxSourceDownscale2kBtn.disabled = isBusy;
    }
    if (el.ctxSourceScaleDivider) {
      el.ctxSourceScaleDivider.classList.toggle('hidden', !canUp && !canDown);
    }
    el.sourceContextMenu.classList.remove('hidden');
    const menuW = el.sourceContextMenu.offsetWidth || 190;
    const menuH = el.sourceContextMenu.offsetHeight || 110;
    el.sourceContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
    el.sourceContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
  }

  function jumpTimelineToSource(sourceId) {
    if (!state.project || !sourceId) return;
    const t1 = state.project.tracks?.track1 || [];
    const firstClip = t1.find((c) => c && c.sourceId === sourceId);
    if (!firstClip) {
      showToast('This video is no longer on the Track 1 timeline.', 'warn');
      return;
    }
    if (state.previewSourceId) exitSourcePreviewMode();
    state.playheadFrame = Math.max(0, Math.round(firstClip.timelineStartFrame || 0));
    if (el.timelineScroll) {
      el.timelineScroll.scrollLeft = Math.max(0, state.playheadFrame * state.pxPerFrame - 120);
    }
    updatePlayheadUI();
    syncPreviewAtCurrentFrame();
    renderAllTimelineClips();
  }

  function loadRememberedUpscale2kEngine() {
    try {
      const saved = String(localStorage.getItem(UPSCALE_2K_ENGINE_STORAGE_KEY) || '').trim();
      if (UPSCALE_2K_ENGINES_META.some((m) => m.id === saved)) return saved;
    } catch {}
    return 'realesrgan';
  }

  function saveRememberedUpscale2kEngine(eng) {
    try { localStorage.setItem(UPSCALE_2K_ENGINE_STORAGE_KEY, String(eng || 'realesrgan')); } catch {}
  }

  function closeUpscale2kModal() {
    state.upscale2kSourceId = null;
    if (el.upscale2kModal) el.upscale2kModal.classList.add('hidden');
  }

  function renderUpscale2kEngines() {
    if (!el.upscale2kEnginesList) return;
    const upscalers = state.systemStatus?.upscalers || {};
    el.upscale2kEnginesList.innerHTML = '';
    const remembered = state.selectedUpscale2kEngine || loadRememberedUpscale2kEngine();
    state.selectedUpscale2kEngine = remembered;
    let selectedAvailable = false;

    for (const meta of UPSCALE_2K_ENGINES_META) {
      const st = upscalers[meta.id] || { available: false, detail: 'Not installed — configure in Tools Setup' };
      const avail = Boolean(st.available);
      const isSelected = state.selectedUpscale2kEngine === meta.id;
      if (isSelected && avail) selectedAvailable = true;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `upscale2k-engine-card${isSelected ? ' selected' : ''}${avail ? '' : ' unavailable'}`;
      card.dataset.upscaleEngine = meta.id;
      card.disabled = !avail;
      card.innerHTML = `
        <div class="upscale2k-engine-main">
          <div class="upscale2k-engine-title">${escapeHtml(meta.title)}</div>
          <div class="upscale2k-engine-desc">${escapeHtml(meta.desc)}</div>
          <div class="upscale2k-engine-detail">${escapeHtml(st.detail || '')}</div>
        </div>
        <span class="upscale2k-status-pill ${avail ? 'ready' : 'missing'}">${avail ? 'Ready' : 'Not Installed'}</span>
      `;
      card.onclick = () => {
        if (!avail) return;
        state.selectedUpscale2kEngine = meta.id;
        saveRememberedUpscale2kEngine(meta.id);
        renderUpscale2kEngines();
      };
      el.upscale2kEnginesList.appendChild(card);
    }

    if (el.confirmUpscale2kBtn) {
      el.confirmUpscale2kBtn.disabled = !selectedAvailable || !state.upscale2kSourceId;
    }
  }

  async function openUpscale2kModal(src) {
    if (!src || !el.upscale2kModal) return;
    state.upscale2kSourceId = src.id;
    state.selectedUpscale2kEngine = loadRememberedUpscale2kEngine();
    const w = Math.round(Number(src.width) || 0);
    const h = Math.round(Number(src.height) || 0);
    const sc = Math.min(2560 / Math.max(1, w), 1440 / Math.max(1, h));
    const tw = Math.min(2560, Math.max(2, Math.round((w * sc) / 2) * 2));
    const th = Math.min(1440, Math.max(2, Math.round((h * sc) / 2) * 2));
    if (el.upscale2kSourceInfo) {
      el.upscale2kSourceInfo.textContent = `${src.name} • ${w}×${h} → ${tw}×${th} (2K) • Original file is kept untouched on disk; project switches to the 2K copy.`;
    }
    renderUpscale2kEngines();
    el.upscale2kModal.classList.remove('hidden');
    await refreshSystemStatusSnapshot();
    if (state.upscale2kSourceId === src.id) renderUpscale2kEngines();
  }

  function syncScale2kStatusBadgeUI() {
    if (!el.scale2kStatusBadge || !el.scale2kStatusText) return;
    const jobs = Array.from(state.activeScale2kJobs.values()).filter((j) => j && (j.status === 'queued' || j.status === 'running'));
    if (jobs.length === 0) {
      el.scale2kStatusBadge.classList.add('hidden');
      return;
    }
    const active = jobs.find((j) => j.status === 'running') || jobs[0];
    const pct = Math.max(0, Math.min(99, Math.round(Number(active.percent) || 0)));
    el.scale2kStatusText.textContent = `2K ${pct}%`;
    el.scale2kStatusBadge.title = `${active.mode === 'downscale' ? 'Downscaling' : 'Upscaling'} to 2K (${active.engine}) — click to cancel`;
    el.scale2kStatusBadge.classList.remove('hidden');
  }

  function pollScale2kJob(projectId, sourceId, jobId) {
    if (activeScale2kPollers.has(jobId)) return;
    activeScale2kPollers.add(jobId);
    (async () => {
      try {
        while (state.project && state.project.id === projectId) {
          await new Promise((r) => setTimeout(r, 600));
          const data = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/scale-2k/${encodeURIComponent(jobId)}`);
          const j = data?.job;
          if (!j) break;
          state.activeScale2kJobs.set(sourceId, j);
          syncScale2kStatusBadgeUI();
          renderSourcesList();
          if (j.status === 'completed') {
            state.activeScale2kJobs.delete(sourceId);
            syncScale2kStatusBadgeUI();
            if (j.project && state.project && state.project.id === projectId) {
              state.project = normalizeProjectModel(j.project);
            }
            // Clear video slot src so next render loads the new 2K file
            ['A', 'B'].forEach((slot) => {
              const st = state.slotState[slot];
              if (st && st.sourceId === sourceId) {
                st.streamUrl = null;
                st.sourceId = null;
              }
            });
            renderSourcesList();
            renderTimelineAndInspector();
            syncPreviewAtCurrentFrame();
            showToast(
              `${j.mode === 'downscale' ? 'Downscaled' : 'Upscaled'} to ${j.targetWidth}×${j.targetHeight} (2K) — original file kept untouched!`,
              'success'
            );
            // Regenerate 48p or reversed caches automatically if needed
            const updatedSrc = getSourceById(sourceId);
            if (updatedSrc && getProjectTargetFps() === 48 && !isSourceNatively48(updatedSrc)) {
              enqueueSource48(sourceId, getProjectInterpEngine());
            }
            const revClips = (state.project?.tracks?.track1 || []).filter((c) => c && c.sourceId === sourceId && c.reversed);
            if (revClips.length > 0) ensureReversedVideoForClips(revClips);
            break;
          }
          if (j.status === 'failed' || j.status === 'cancelled') {
            state.activeScale2kJobs.delete(sourceId);
            syncScale2kStatusBadgeUI();
            renderSourcesList();
            if (j.status === 'failed') {
              showToast(`2K scaling failed: ${j.error || 'Unknown error'}`, 'error');
            } else {
              showToast('2K scaling cancelled.', 'info');
            }
            break;
          }
        }
      } catch (err) {
        state.activeScale2kJobs.delete(sourceId);
        syncScale2kStatusBadgeUI();
        renderSourcesList();
        showToast(err.message, 'error');
      } finally {
        activeScale2kPollers.delete(jobId);
      }
    })();
  }

  async function startSourceScale2k(sourceId, mode, engine = 'ffmpeg') {
    if (!state.project || !sourceId) return;
    const projectId = state.project.id;
    try {
      const res = await apiJson(
        `/api/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}/scale-2k`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, engine }),
        }
      );
      if (res?.job) {
        state.activeScale2kJobs.set(sourceId, res.job);
        syncScale2kStatusBadgeUI();
        renderSourcesList();
        showToast(`Started ${mode === 'downscale' ? 'Downscale' : 'Upscale'} to 2K (${engine})...`, 'info');
        pollScale2kJob(projectId, sourceId, res.job.id);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function closeVideoClipContextMenu() {
    if (el.videoClipContextMenu) el.videoClipContextMenu.classList.add('hidden');
    state.videoContextClipId = null;
  }

  function closeAudioClipContextMenu() {
    if (el.audioClipContextMenu) el.audioClipContextMenu.classList.add('hidden');
    state.audioContextClipId = null;
    state.audioContextTrackKey = null;
  }

  function closeFxClipContextMenu() {
    if (el.fxClipContextMenu) el.fxClipContextMenu.classList.add('hidden');
    state.fxContextFilterId = null;
  }

  function openFxClipContextMenu(e, flt) {
    if (!el.fxClipContextMenu || !flt) return;
    closeA0MenuPopover();
    closeFxMenuPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeTransitionPopover();
    state.fxContextFilterId = flt.id;
    if (el.fxCtxHeader) {
      el.fxCtxHeader.textContent = `${getFilterDisplayLabel(flt.type)} (${clampFilterOpacity(flt.opacity)}%)`;
    }
    el.fxClipContextMenu.classList.remove('hidden');
    const menuW = el.fxClipContextMenu.offsetWidth || 220;
    const menuH = el.fxClipContextMenu.offsetHeight || 80;
    el.fxClipContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
    el.fxClipContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
  }

  function openA0MenuPopover() {
    if (!el.a0MenuPopover || !el.trackBtnA0) return;
    if (state.a0MenuOpen) {
      closeA0MenuPopover();
      return;
    }
    closeFxMenuPopover();
    closeVideoClipContextMenu();
    closeAudioClipContextMenu();
    closeFxClipContextMenu();
    if (el.a0MenuMuteLabel) {
      el.a0MenuMuteLabel.textContent = state.project?.trackMuted?.track0 ? 'Unmute A0 Track' : 'Mute A0 Track';
    }
    el.a0MenuPopover.classList.remove('hidden');
    const rect = el.trackBtnA0.getBoundingClientRect();
    const menuW = el.a0MenuPopover.offsetWidth;
    const menuH = el.a0MenuPopover.offsetHeight;
    el.a0MenuPopover.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.right + 8))}px`;
    el.a0MenuPopover.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, rect.top))}px`;
    state.a0MenuOpen = true;
  }

  function openVideoClipContextMenu(e, clip) {
    if (!el.videoClipContextMenu || !clip) return;
    closeA0MenuPopover();
    closeFxClipContextMenu();
    closeAudioClipContextMenu();
    state.videoContextClipId = clip.id;
    const src = getSourceById(clip.sourceId);
    const groupClips = getTrack1ClipLockGroup(clip);
    const avGroup = getAvLockGroup(clip);
    const isLockedGroup = groupClips.length >= 2;
    const isAvLocked = Boolean(avGroup);
    const selInfo = getContiguousSelectionInfo(getSelectedTrack1ClipIds());
    const avSel = getAvSelectionInfo();
    const isMulti = selInfo.clips.length >= 2;

    if (el.videoCtxHeader) {
      if (avSel.isCrossTrack && !avSel.singleAvGroupId) {
        el.videoCtxHeader.textContent = `${avSel.videoClips.length}V + ${avSel.audioItems.length}A Selected`;
      } else if (isAvLocked && avGroup) {
        el.videoCtxHeader.textContent = `Locked Video + Audio (${1 + avGroup.audioItems.length} clips)`;
      } else if (isLockedGroup && (!isMulti || selInfo.singleLockGroupId === clip.lockGroupId)) {
        el.videoCtxHeader.textContent = `Locked Group (${groupClips.length} clips)`;
      } else if (isMulti) {
        el.videoCtxHeader.textContent = `${selInfo.clips.length} Clips Selected`;
      } else {
        el.videoCtxHeader.textContent = src ? src.name : 'Video Clip';
      }
    }

    if (el.ctxDuplicateVideoBtn) {
      el.ctxDuplicateVideoBtn.disabled = false;
      if (el.ctxDuplicateVideoLabel) {
        if (isAvLocked && avGroup && (!avSel.isCrossTrack || avSel.singleAvGroupId === clip.avLockGroupId)) {
          el.ctxDuplicateVideoLabel.textContent = `Duplicate Locked Video + Audio (${1 + avGroup.audioItems.length} clips)`;
        } else if (isLockedGroup && (!isMulti || selInfo.singleLockGroupId === clip.lockGroupId)) {
          el.ctxDuplicateVideoLabel.textContent = `Duplicate Locked Group (${groupClips.length} clips)`;
        } else if (isMulti && selInfo.isContiguous && selInfo.clips.some((c) => c.id === clip.id)) {
          el.ctxDuplicateVideoLabel.textContent = `Duplicate Selected (${selInfo.clips.length} clips)`;
        } else {
          el.ctxDuplicateVideoLabel.textContent = 'Duplicate Video';
        }
      }
    }

    if (el.ctxLockGroupBtn) {
      const showAvLock = avSel.isCrossTrack && !avSel.singleAvGroupId;
      const showLock = showAvLock || (isMulti && !selInfo.singleLockGroupId);
      el.ctxLockGroupBtn.classList.toggle('hidden', !showLock);
      if (showAvLock) {
        el.ctxLockGroupBtn.disabled = !avSel.canLockAv;
        if (el.ctxLockGroupLabel) {
          el.ctxLockGroupLabel.textContent = avSel.canLockAv
            ? `Lock Video & Audio (${avSel.audioItems.length} audio)`
            : avSel.videoHasMultiVideoLock
              ? 'Unlock Video Group First'
              : 'Lock Video & Audio (Select 1 Video)';
        }
      } else {
        el.ctxLockGroupBtn.disabled = !selInfo.isContiguous;
        if (el.ctxLockGroupLabel) {
          el.ctxLockGroupLabel.textContent = selInfo.isContiguous
            ? `Lock Selected (${selInfo.clips.length} clips)`
            : 'Lock Group (Select Adjacent Clips)';
        }
      }
    }

    if (el.ctxUnlockGroupBtn) {
      el.ctxUnlockGroupBtn.classList.toggle('hidden', !isLockedGroup && !isAvLocked);
      if (el.ctxUnlockGroupLabel) {
        if (isAvLocked && avGroup) {
          el.ctxUnlockGroupLabel.textContent = `Unlock Video & Audio (${avGroup.audioItems.length} audio)`;
        } else if (isLockedGroup) {
          el.ctxUnlockGroupLabel.textContent = `Unlock Group (${groupClips.length} clips)`;
        }
      }
    }

    const fpsTargets = getVideoContextTargetClips(clip);
    const validFpsTargets = fpsTargets.filter((c) => {
      const s = getSourceById(c.sourceId);
      return Boolean(s && !s.missing && s.mediaType === 'video');
    });
    const allForcedRife = validFpsTargets.length > 0 && validFpsTargets.every((c) => getClipForced48Engine(c) === 'rife');
    const allForcedFfmpeg = validFpsTargets.length > 0 && validFpsTargets.every((c) => getClipForced48Engine(c) === 'ffmpeg');
    const allKeep24 = validFpsTargets.length > 0 && validFpsTargets.every((c) => getClipForced48Engine(c) === 'keep24');
    const anyForced = fpsTargets.some((c) => Boolean(getClipForced48Engine(c)));
    const rifeBusy = validFpsTargets.some((c) => {
      const j = getActiveInterpJob(c.sourceId, 'rife');
      return Boolean(j && (j.status === 'queued' || j.status === 'running'));
    });
    const ffmpegBusy = validFpsTargets.some((c) => {
      const j = getActiveInterpJob(c.sourceId, 'ffmpeg');
      return Boolean(j && (j.status === 'queued' || j.status === 'running'));
    });
    const rifeMissingForTargets =
      !state.systemStatus.rifeFound &&
      validFpsTargets.some((c) => {
        const s = getSourceById(c.sourceId);
        return Boolean(s && !isSourceNatively48(s) && !isSourceReady48(s, 'rife'));
      });
    const suffixCount = fpsTargets.length > 1 ? ` (${fpsTargets.length})` : '';

    if (el.ctxForce48RifeBtn) {
      el.ctxForce48RifeBtn.disabled = validFpsTargets.length === 0 || rifeMissingForTargets;
      if (el.ctxForce48RifeLabel) {
        el.ctxForce48RifeLabel.textContent = rifeBusy
          ? `Force 48p RIFE${suffixCount}…`
          : allForcedRife
            ? `Force 48p RIFE${suffixCount} ✓`
            : `Force 48p RIFE${suffixCount}`;
      }
    }
    if (el.ctxForce48FfmpegBtn) {
      el.ctxForce48FfmpegBtn.disabled = validFpsTargets.length === 0;
      if (el.ctxForce48FfmpegLabel) {
        el.ctxForce48FfmpegLabel.textContent = ffmpegBusy
          ? `Force 48p FFmpeg${suffixCount}…`
          : allForcedFfmpeg
            ? `Force 48p FFmpeg${suffixCount} ✓`
            : `Force 48p FFmpeg${suffixCount}`;
      }
    }
    if (el.ctxKeep24Btn) {
      el.ctxKeep24Btn.disabled = validFpsTargets.length === 0;
      if (el.ctxKeep24Label) {
        el.ctxKeep24Label.textContent = allKeep24
          ? `Keep 24p${suffixCount} ✓`
          : `Keep 24p${suffixCount}`;
      }
    }
    if (el.ctxReset48DefaultBtn) {
      el.ctxReset48DefaultBtn.classList.toggle('hidden', !anyForced);
      if (el.ctxReset48DefaultLabel && anyForced) {
        const defText = getProjectTargetFps() === 48
          ? `48p ${getProjectInterpEngine() === 'rife' ? 'RIFE' : 'FFmpeg'}`
          : '24p';
        el.ctxReset48DefaultLabel.textContent = `Use Project Default (${defText})`;
      }
    }

    const linkedA0s = getLinkedA0Clips(clip.id);
    const linkedA0 = linkedA0s[0] || null;
    const groupA0s = isLockedGroup
      ? groupClips.flatMap((c) => getLinkedA0Clips(c.id))
      : linkedA0s;
    if (el.ctxAddLinkA0Btn) {
      el.ctxAddLinkA0Btn.disabled = !src || src.missing || !src.hasAudio;
      const lbl = el.ctxAddLinkA0Btn.querySelector('span:not(.material-symbols-rounded)');
      if (lbl) lbl.textContent = linkedA0 ? 'Re-link A0 Audio' : 'Add & Link A0 Audio';
    }
    if (el.ctxToggleA0MuteBtn) el.ctxToggleA0MuteBtn.classList.toggle('hidden', groupA0s.length === 0);
    if (el.ctxToggleA0MuteLabel) {
      const allMuted = groupA0s.length > 0 && groupA0s.every((a) => Boolean(a.muted));
      if (isLockedGroup) {
        el.ctxToggleA0MuteLabel.textContent = allMuted ? 'Unmute Group A0 Audio' : 'Mute Group A0 Audio';
      } else {
        el.ctxToggleA0MuteLabel.textContent = allMuted ? 'Unmute Linked A0 Audio' : 'Mute Linked A0 Audio';
      }
    }
    el.videoClipContextMenu.classList.remove('hidden');
    const menuW = el.videoClipContextMenu.offsetWidth || 230;
    const menuH = el.videoClipContextMenu.offsetHeight || 140;
    el.videoClipContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
    el.videoClipContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
  }

  function openAudioClipContextMenu(e, clip, trackKey) {
    if (!el.audioClipContextMenu || !clip || !AUDIO_TRACK_KEYS.includes(trackKey)) return;
    closeA0MenuPopover();
    closeFxMenuPopover();
    closeFxClipContextMenu();
    closeVideoClipContextMenu();
    closeTransitionPopover();

    state.audioContextClipId = clip.id;
    state.audioContextTrackKey = trackKey;
    const isA0 = trackKey === 'track0';
    const src = getSourceById(clip.sourceId);
    const avGroup = isA0 ? null : getAvLockGroup(clip);
    const isAvLocked = Boolean(avGroup);
    const avSel = isA0
      ? { isCrossTrack: false, canLockAv: false, singleAvGroupId: null, videoClips: [], audioItems: [], videoHasMultiVideoLock: false }
      : getAvSelectionInfo();
    const groupItems = isA0 || isAvLocked ? [] : getAudioClipLockGroup(clip);
    const isLockedGroup = groupItems.length >= 2;
    const selInfo = isA0 ? { items: [], singleLockGroupId: null, canLock: false } : getAudioSelectionInfo(getSelectedAudioClipIds());
    const isMulti = !isA0 && selInfo.items.length >= 2;
    const useAvGroup = !isA0 && isAvLocked && (!avSel.isCrossTrack || avSel.singleAvGroupId === clip.avLockGroupId);
    const useGroup = !isA0 && isLockedGroup && (!isMulti || selInfo.singleLockGroupId === clip.lockGroupId);
    const useMulti = !isA0 && !useAvGroup && !useGroup && isMulti && selInfo.items.some((it) => it.clip.id === clip.id);
    const targetItems = isA0
      ? [{ trackKey: 'track0', clip }]
      : useAvGroup && avGroup
        ? avGroup.audioItems
        : useGroup
          ? groupItems
          : useMulti
            ? selInfo.items
            : [{ trackKey, clip }];

    if (el.audioCtxHeader) {
      if (isA0) {
        el.audioCtxHeader.textContent = src ? `A0 • ${src.name}` : 'A0 Linked Audio';
      } else if (avSel.isCrossTrack && !avSel.singleAvGroupId) {
        el.audioCtxHeader.textContent = `${avSel.videoClips.length}V + ${avSel.audioItems.length}A Selected`;
      } else if (useAvGroup && avGroup) {
        el.audioCtxHeader.textContent = `Locked Video + Audio (${1 + avGroup.audioItems.length} clips)`;
      } else if (useGroup) {
        el.audioCtxHeader.textContent = `Locked Audio Group (${groupItems.length} clips)`;
      } else if (useMulti) {
        el.audioCtxHeader.textContent = `${selInfo.items.length} Audio Clips Selected`;
      } else {
        el.audioCtxHeader.textContent = src ? src.name : 'Audio Clip';
      }
    }

    if (el.ctxDuplicateAudioBtn) {
      el.ctxDuplicateAudioBtn.classList.remove('hidden');
      el.ctxDuplicateAudioBtn.disabled = false;
      if (el.ctxDuplicateAudioLabel) {
        if (isA0) {
          el.ctxDuplicateAudioLabel.textContent = 'Duplicate A0 Audio';
        } else if (useAvGroup && avGroup) {
          el.ctxDuplicateAudioLabel.textContent = `Duplicate Locked Video + Audio (${1 + avGroup.audioItems.length} clips)`;
        } else if (useGroup) {
          el.ctxDuplicateAudioLabel.textContent = `Duplicate Locked Group (${groupItems.length} clips)`;
        } else if (useMulti) {
          el.ctxDuplicateAudioLabel.textContent = `Duplicate Selected (${selInfo.items.length} clips)`;
        } else {
          el.ctxDuplicateAudioLabel.textContent = 'Duplicate Audio';
        }
      }
    }

    if (el.ctxLockAudioGroupBtn) {
      const showAvLock = !isA0 && avSel.isCrossTrack && !avSel.singleAvGroupId;
      const showLock = showAvLock || (!isA0 && isMulti && !selInfo.singleLockGroupId && !isAvLocked);
      el.ctxLockAudioGroupBtn.classList.toggle('hidden', !showLock);
      if (showAvLock) {
        el.ctxLockAudioGroupBtn.disabled = !avSel.canLockAv;
        if (el.ctxLockAudioGroupLabel) {
          el.ctxLockAudioGroupLabel.textContent = avSel.canLockAv
            ? `Lock Video & Audio (${avSel.audioItems.length} audio)`
            : avSel.videoHasMultiVideoLock
              ? 'Unlock Video Group First'
              : 'Lock Video & Audio (Select 1 Video)';
        }
      } else {
        el.ctxLockAudioGroupBtn.disabled = !selInfo.canLock;
        if (el.ctxLockAudioGroupLabel && showLock) {
          el.ctxLockAudioGroupLabel.textContent = `Lock Audio Together (${selInfo.items.length} clips → ${getTrackShortBadge(selInfo.targetTrackKey)})`;
        }
      }
    }

    if (el.ctxMergeAudioGroupBtn) {
      const canMergeAv = !isA0 && isAvLocked && avGroup && avGroup.audioItems.length >= 2;
      const canMerge = !isA0 && (isLockedGroup || canMergeAv);
      el.ctxMergeAudioGroupBtn.classList.toggle('hidden', !canMerge);
      el.ctxMergeAudioGroupBtn.disabled = Boolean(state.mergingLockedAudio);
      if (el.ctxMergeAudioGroupLabel && canMerge) {
        if (canMergeAv) {
          el.ctxMergeAudioGroupLabel.textContent = `Merge Locked Audio to 1 File (${avGroup.audioItems.length} clips)`;
        } else {
          el.ctxMergeAudioGroupLabel.textContent = `Merge to 1 Audio File (${groupItems.length} clips)`;
        }
      }
    }

    if (el.ctxUnlockAudioGroupBtn) {
      el.ctxUnlockAudioGroupBtn.classList.toggle('hidden', isA0 || (!isLockedGroup && !isAvLocked));
      if (el.ctxUnlockAudioGroupLabel && !isA0) {
        if (isAvLocked && avGroup) {
          el.ctxUnlockAudioGroupLabel.textContent = `Unlock Video & Audio (${avGroup.audioItems.length} audio)`;
        } else if (isLockedGroup) {
          el.ctxUnlockAudioGroupLabel.textContent = `Unlock Audio Group (${groupItems.length} clips)`;
        }
      }
    }

    if (el.ctxAudioManualDivider) {
      el.ctxAudioManualDivider.classList.toggle('hidden', isA0);
    }

    const hasValidAudio = targetItems.some((it) => {
      const s = getSourceById(it.clip.sourceId);
      return Boolean(s && !s.missing && s.hasAudio);
    });
    const isDetecting = targetItems.some((it) => state.detectingBeatsClipIds.has(it.clip.id));
    const allBeats1 =
      targetItems.length > 0 &&
      targetItems.every((it) => it.clip.beatMode === 'beats1' && Array.isArray(it.clip.beatTimesSec) && it.clip.beatTimesSec.length > 0);
    const allBeats2 =
      targetItems.length > 0 &&
      targetItems.every((it) => it.clip.beatMode === 'beats2' && Array.isArray(it.clip.beatTimesSec) && it.clip.beatTimesSec.length > 0);
    const hasAnyBeats = targetItems.some((it) => Array.isArray(it.clip.beatTimesSec) && it.clip.beatTimesSec.length > 0);

    if (el.ctxDetectBeats1Btn) {
      el.ctxDetectBeats1Btn.disabled = !hasValidAudio || isDetecting;
      if (el.ctxDetectBeats1Label) {
        el.ctxDetectBeats1Label.textContent = isDetecting
          ? 'Detecting Beats…'
          : allBeats1
            ? 'Detect Beats (Main) ✓'
            : 'Detect Beats (Main)';
      }
    }
    if (el.ctxDetectBeats2Btn) {
      el.ctxDetectBeats2Btn.disabled = !hasValidAudio || isDetecting;
      if (el.ctxDetectBeats2Label) {
        el.ctxDetectBeats2Label.textContent = isDetecting
          ? 'Detecting Beats…'
          : allBeats2
            ? 'Detect Beats (Detailed) ✓'
            : 'Detect Beats (Detailed)';
      }
    }
    if (el.ctxClearBeatsBtn) {
      el.ctxClearBeatsBtn.classList.toggle('hidden', !hasAnyBeats);
      if (el.ctxClearBeatsLabel) {
        el.ctxClearBeatsLabel.textContent = targetItems.length > 1 ? 'Clear Beat Dots (Group)' : 'Clear Beat Dots';
      }
    }

    if (el.ctxToggleAudioMuteBtn) {
      const allMuted = targetItems.length > 0 && targetItems.every((it) => Boolean(it.clip.muted));
      const iconEl = el.ctxToggleAudioMuteBtn.querySelector('.material-symbols-rounded');
      if (iconEl) iconEl.textContent = allMuted ? 'volume_up' : 'volume_off';
      if (el.ctxToggleAudioMuteLabel) {
        if (isA0) {
          el.ctxToggleAudioMuteLabel.textContent = allMuted ? 'Unmute Linked A0 Audio' : 'Mute Linked A0 Audio';
        } else if (useGroup) {
          el.ctxToggleAudioMuteLabel.textContent = allMuted ? 'Unmute Group Audio' : 'Mute Group Audio';
        } else if (targetItems.length > 1) {
          el.ctxToggleAudioMuteLabel.textContent = allMuted ? 'Unmute Selected Audio' : 'Mute Selected Audio';
        } else {
          el.ctxToggleAudioMuteLabel.textContent = allMuted ? 'Unmute Audio' : 'Mute Audio';
        }
      }
    }

    if (el.ctxDeleteAudioBtn) {
      el.ctxDeleteAudioBtn.classList.remove('hidden');
    }
    if (el.ctxDeleteAudioLabel) {
      if (isA0) {
        el.ctxDeleteAudioLabel.textContent = 'Delete A0 Audio';
      } else if (useAvGroup) {
        el.ctxDeleteAudioLabel.textContent = 'Delete Locked Video + Audio';
      } else if (useGroup) {
        el.ctxDeleteAudioLabel.textContent = `Delete Locked Group (${groupItems.length})`;
      } else if (targetItems.length > 1) {
        el.ctxDeleteAudioLabel.textContent = `Delete Selected (${targetItems.length} clips)`;
      } else {
        el.ctxDeleteAudioLabel.textContent = 'Delete Audio';
      }
    }

    el.audioClipContextMenu.classList.remove('hidden');
    const menuW = el.audioClipContextMenu.offsetWidth || 250;
    const menuH = el.audioClipContextMenu.offsetHeight || 160;
    el.audioClipContextMenu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuW - 8, e.clientX))}px`;
    el.audioClipContextMenu.style.top = `${Math.max(8, Math.min(window.innerHeight - menuH - 8, e.clientY))}px`;
  }

  async function detectBeatsForAudioClips(targetItems, mode = 'beats1') {
    if (!state.project || !Array.isArray(targetItems) || targetItems.length === 0) return null;
    const cleanMode = mode === 'beats2' ? 'beats2' : 'beats1';
    const validItems = targetItems.filter((it) => {
      if (!it || !it.clip) return false;
      const src = getSourceById(it.clip.sourceId);
      return Boolean(src && !src.missing && src.hasAudio);
    });
    if (validItems.length === 0) {
      showToast('Selected audio clip has no available audio stream for beat detection.', 'warn');
      return null;
    }
    for (const it of validItems) {
      state.detectingBeatsClipIds.add(it.clip.id);
    }
    try {
      const sourceIds = Array.from(new Set(validItems.map((it) => it.clip.sourceId)));
      const resultsBySource = new Map();
      for (const sid of sourceIds) {
        let cached = state.beatsCache.get(sid);
        if (!cached) {
          const res = await apiJson(
            `/api/projects/${encodeURIComponent(state.project.id)}/sources/${encodeURIComponent(sid)}/detect-beats`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ force: false }),
            }
          );
          cached = {
            beats1: Array.isArray(res.beats1) ? res.beats1 : [],
            beats2: Array.isArray(res.beats2) ? res.beats2 : [],
            bpm: Number(res.bpm) || 0,
            durationSec: Number(res.durationSec) || 0,
          };
          state.beatsCache.set(sid, cached);
        }
        resultsBySource.set(sid, cached);
      }

      pushUndoState();
      let updatedCount = 0;
      let totalBeatsShown = 0;
      let lastBpm = 0;
      for (const it of validItems) {
        const res = resultsBySource.get(it.clip.sourceId);
        if (!res) continue;
        const times = (cleanMode === 'beats2' ? res.beats2 : res.beats1).slice();
        if (times.length === 0) {
          delete it.clip.beatMode;
          delete it.clip.beatTimesSec;
          delete it.clip.beatBpm;
        } else {
          it.clip.beatMode = cleanMode;
          it.clip.beatTimesSec = times;
          if (res.bpm > 0) {
            it.clip.beatBpm = res.bpm;
            lastBpm = res.bpm;
          } else {
            delete it.clip.beatBpm;
          }
          updatedCount += 1;
        }
        totalBeatsShown += getClipBeatTimelineFrames(it.clip, it.trackKey).length;
      }

      renderTimelineAndInspector();
      scheduleAutoSave();

      if (updatedCount === 0) {
        showToast('No distinct rhythm beats were found in the selected audio.', 'warn');
      } else {
        const bpmNote = lastBpm > 0 ? ` • ${lastBpm} BPM` : '';
        const modeLabel = cleanMode === 'beats2' ? 'Detailed' : 'Main';
        showToast(
          `Detected ${totalBeatsShown} beat dot${totalBeatsShown === 1 ? '' : 's'} (${modeLabel}${bpmNote}).`,
          'success'
        );
      }
      return { updatedCount, totalBeatsShown, bpm: lastBpm };
    } catch (err) {
      showToast(`Beat detection failed: ${err.message}`, 'error');
      return null;
    } finally {
      for (const it of validItems) {
        state.detectingBeatsClipIds.delete(it.clip.id);
      }
    }
  }

  function clearBeatsForAudioClips(targetItems) {
    if (!state.project || !Array.isArray(targetItems) || targetItems.length === 0) return false;
    const withBeats = targetItems.filter(
      (it) => it && it.clip && (it.clip.beatMode || (Array.isArray(it.clip.beatTimesSec) && it.clip.beatTimesSec.length > 0))
    );
    if (withBeats.length === 0) return false;
    pushUndoState();
    for (const it of withBeats) {
      delete it.clip.beatMode;
      delete it.clip.beatTimesSec;
      delete it.clip.beatBpm;
    }
    renderTimelineAndInspector();
    scheduleAutoSave();
    showToast(
      withBeats.length > 1
        ? `Cleared beat dots on ${withBeats.length} audio clips.`
        : 'Cleared beat dots.',
      'info'
    );
    return true;
  }

  function stopReversedAudioSource(clipId) {
    const active = state.reversedActiveSources.get(clipId);
    if (!active) return;
    state.reversedActiveSources.delete(clipId);
    try {
      active.node.onended = null;
      active.node.stop();
    } catch {
      // already stopped
    }
    try {
      active.node.disconnect();
    } catch {
      // already disconnected
    }
  }

  const reversedBufferPromises = new Map();
  function ensureReversedAudioBuffer(sourceId) {
    const cached = state.reversedAudioBuffers.get(sourceId);
    if (cached) return Promise.resolve(cached);
    if (reversedBufferPromises.has(sourceId)) return reversedBufferPromises.get(sourceId);
    if (!state.audioCtx || !state.project) return Promise.resolve(null);
    const projectId = state.project.id;
    const p = (async () => {
      try {
        const srcObj = getSourceById(sourceId);
        const res = await fetch(buildSourceStreamUrl(projectId, srcObj || sourceId));
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        const decoded = await state.audioCtx.decodeAudioData(arr);
        const rev = state.audioCtx.createBuffer(decoded.numberOfChannels, decoded.length, decoded.sampleRate);
        for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
          const srcData = decoded.getChannelData(ch);
          const dst = rev.getChannelData(ch);
          const len = srcData.length;
          for (let i = 0; i < len; i++) dst[i] = srcData[len - 1 - i];
        }
        state.reversedAudioBuffers.set(sourceId, rev);
        return rev;
      } catch {
        return null;
      } finally {
        reversedBufferPromises.delete(sourceId);
      }
    })();
    reversedBufferPromises.set(sourceId, p);
    return p;
  }

  function releaseClipAudioNode(nodeEntry) {
    try {
      stopReversedAudioSource(nodeEntry.clipId);
      nodeEntry.audioEl.pause();
      nodeEntry.audioEl.removeAttribute('src');
      nodeEntry.audioEl.load();
      nodeEntry.sourceNode.disconnect();
      for (const k of ['upmix', 'splitter', 'merger', 'normalGain', 'swapGain', 'gainNode']) {
        try {
          nodeEntry[k]?.disconnect();
        } catch {
          // ignore
        }
      }
    } catch {
      // Ignore already disconnected nodes
    }
  }

  function clearBlendAndOverlay() {
    el.videoPlayerA.classList.remove('blending', 'sliding', 'preloading');
    el.videoPlayerB.classList.remove('blending', 'sliding', 'preloading');
    hideLutPreviewCanvas();
    updateClipVignetteOverlay(null);
    hideBridgePreviewCanvas();
    hideTextOverlayCanvases();
    state.lastFadeOverlayKey = null;
    if (el.previewTransitionOverlay) {
      el.previewTransitionOverlay.style.opacity = '0';
    }
    applyVideoFiltersOverlay(null);
  }

  function updateClipVignetteOverlay(clip) {
    const ov = el.previewClipVignetteOverlay;
    if (!ov) return;
    const vig = clip ? clampColorGrade(clip.vignette) : 0;
    const key = vig === 0 ? '0' : String(vig);
    if (state.lastVignetteKey === key) return;
    state.lastVignetteKey = key;
    if (vig === 0) {
      ov.style.opacity = '0';
      ov.style.background = 'none';
    } else if (vig > 0) {
      const inner = Math.max(12, 68 - vig * 0.42).toFixed(1);
      const alpha = Math.min(0.92, 0.18 + vig * 0.0074).toFixed(3);
      ov.style.background = `radial-gradient(ellipse at center, rgba(0,0,0,0) ${inner}%, rgba(0,0,0,${alpha}) 100%)`;
      ov.style.opacity = '1';
    } else {
      const av = Math.abs(vig);
      const inner = Math.max(12, 68 - av * 0.42).toFixed(1);
      const alpha = Math.min(0.92, 0.18 + av * 0.0074).toFixed(3);
      ov.style.background = `radial-gradient(ellipse at center, rgba(255,255,255,0) ${inner}%, rgba(255,255,255,${alpha}) 100%)`;
      ov.style.opacity = '1';
    }
  }

  function updateSlotSvgMatrix(slot, clip) {
    const playerKey = String(slot || 'A').toLowerCase() === 'b' ? 'b' : 'a';
    const slotKey = playerKey === 'b' ? 'B' : 'A';
    const st = state.slotState[slotKey];
    const matrixEl = playerKey === 'b' ? el.clipRgbMatrixB : el.clipRgbMatrixA;
    const funcR = playerKey === 'b' ? el.clipToneFuncRB : el.clipToneFuncRA;
    const funcG = playerKey === 'b' ? el.clipToneFuncGB : el.clipToneFuncGA;
    const funcB = playerKey === 'b' ? el.clipToneFuncBB : el.clipToneFuncBA;
    const sharpEl = playerKey === 'b' ? el.clipSharpenMatrixB : el.clipSharpenMatrixA;
    if (!matrixEl || !st) return;

    const g = normalizeClipColorFields(clip);
    // 1. Combined WB + RGB + Vibrance 3x3 matrix
    const temp = g.temperature / 100;
    const tn = g.tint / 100;
    const wbR = Math.max(0.2, Math.min(2.0, 1 + temp * 0.25 + tn * 0.12));
    const wbG = Math.max(0.2, Math.min(2.0, 1 - tn * 0.22));
    const wbB = Math.max(0.2, Math.min(2.0, 1 - temp * 0.25 + tn * 0.12));
    const rGain = Math.max(0, (1 + g.red / 100) * wbR);
    const gGain = Math.max(0, (1 + g.green / 100) * wbG);
    const bGain = Math.max(0, (1 + g.blue / 100) * wbB);
    const vSat = 1 + (g.vibrance / 100) * 0.48;
    const lr = 0.2126 * (1 - vSat);
    const lg = 0.7152 * (1 - vSat);
    const lb = 0.0722 * (1 - vSat);
    const m00 = (rGain * (lr + vSat)).toFixed(4);
    const m01 = (rGain * lg).toFixed(4);
    const m02 = (rGain * lb).toFixed(4);
    const m10 = (gGain * lr).toFixed(4);
    const m11 = (gGain * (lg + vSat)).toFixed(4);
    const m12 = (gGain * lb).toFixed(4);
    const m20 = (bGain * lr).toFixed(4);
    const m21 = (bGain * lg).toFixed(4);
    const m22 = (bGain * (lb + vSat)).toFixed(4);
    const valuesStr = `${m00} ${m01} ${m02} 0 0  ${m10} ${m11} ${m12} 0 0  ${m20} ${m21} ${m22} 0 0  0 0 0 1 0`;
    if (st.svgValuesStr !== valuesStr) {
      st.svgValuesStr = valuesStr;
      matrixEl.setAttribute('values', valuesStr);
    }

    // 2. 65-step per-channel Tone + Brightness + Gamma + Split Tone (+ 1D LUT fallback when WebGL unavailable)
    const fallbackLut =
      clip && g.lutFile && g.lutIntensity > 0 && state.lutRenderer && state.lutRenderer.unavailable
        ? ensureLutLoaded(g.lutFile)
        : null;
    const lutMix = fallbackLut ? g.lutIntensity / 100 : 0;
    const needsTone =
      g.brightness !== 0 || g.gamma !== 0 || g.highlights !== 0 || g.shadows !== 0 || g.whites !== 0 || g.blacks !== 0 || g.fade > 0 ||
      g.splitShadR !== 0 || g.splitShadG !== 0 || g.splitShadB !== 0 ||
      g.splitMidR !== 0 || g.splitMidG !== 0 || g.splitMidB !== 0 ||
      g.splitHighR !== 0 || g.splitHighG !== 0 || g.splitHighB !== 0 ||
      Boolean(fallbackLut);

    if (funcR && funcG && funcB) {
      if (!needsTone) {
        if (st.toneRStr !== '0 1') { st.toneRStr = '0 1'; funcR.setAttribute('tableValues', '0 1'); }
        if (st.toneGStr !== '0 1') { st.toneGStr = '0 1'; funcG.setAttribute('tableValues', '0 1'); }
        if (st.toneBStr !== '0 1') { st.toneBStr = '0 1'; funcB.setAttribute('tableValues', '0 1'); }
      } else {
        const bOff = (g.brightness / 100) * 0.35;
        const gammaExp = 1 / Math.pow(2, g.gamma / 100);
        const sc = 0.55 / 100;
        const rsArr = [];
        const gsArr = [];
        const bsArr = [];
        for (let i = 0; i < 65; i += 1) {
          const t = i / 64;
          let base = Math.max(0, Math.min(1, t + bOff));
          if (g.gamma !== 0) base = Math.pow(base, gammaExp);
          base = evalToneCurve(base, g.highlights, g.shadows, g.whites, g.blacks, g.fade);
          const wS = (1 - base) * (1 - base);
          const wM = 4 * base * (1 - base);
          const wH = base * base;
          let vr = Math.max(0, Math.min(1, base + (g.splitShadR * wS + g.splitMidR * wM + g.splitHighR * wH) * sc));
          let vg = Math.max(0, Math.min(1, base + (g.splitShadG * wS + g.splitMidG * wM + g.splitHighG * wH) * sc));
          let vb = Math.max(0, Math.min(1, base + (g.splitShadB * wS + g.splitMidB * wM + g.splitHighB * wH) * sc));
          if (fallbackLut && lutMix > 0) {
            const sample1d = (arr, v) => {
              const fi = v * 64;
              const i0 = Math.floor(fi);
              const i1 = Math.min(64, i0 + 1);
              const f = fi - i0;
              return arr[i0] * (1 - f) + arr[i1] * f;
            };
            vr = vr * (1 - lutMix) + sample1d(fallbackLut.diagR, vr) * lutMix;
            vg = vg * (1 - lutMix) + sample1d(fallbackLut.diagG, vg) * lutMix;
            vb = vb * (1 - lutMix) + sample1d(fallbackLut.diagB, vb) * lutMix;
          }
          rsArr.push(vr.toFixed(4));
          gsArr.push(vg.toFixed(4));
          bsArr.push(vb.toFixed(4));
        }
        const rStr = rsArr.join(' ');
        const gStr = gsArr.join(' ');
        const bStr = bsArr.join(' ');
        if (st.toneRStr !== rStr) { st.toneRStr = rStr; funcR.setAttribute('tableValues', rStr); }
        if (st.toneGStr !== gStr) { st.toneGStr = gStr; funcG.setAttribute('tableValues', gStr); }
        if (st.toneBStr !== bStr) { st.toneBStr = bStr; funcB.setAttribute('tableValues', bStr); }
      }
    }

    // 3. Sharpen convolve kernel
    if (sharpEl) {
      const k = g.sharpen > 0 ? (g.sharpen / 100) * 0.65 : 0;
      const ks = k > 0
        ? `0 ${(-k).toFixed(4)} 0 ${(-k).toFixed(4)} ${(1 + 4 * k).toFixed(4)} ${(-k).toFixed(4)} 0 ${(-k).toFixed(4)} 0`
        : '0 0 0 0 1 0 0 0 0';
      if (st.sharpenStr !== ks) {
        st.sharpenStr = ks;
        sharpEl.setAttribute('kernelMatrix', ks);
      }
    }
  }

  function buildClipCssFilter(clip, slot = 'A') {
    const playerKey = String(slot || 'A').toLowerCase() === 'b' ? 'b' : 'a';
    if (!clip || isClipColorDefault(clip)) return '';
    const g = normalizeClipColorFields(clip);
    const expGain = Math.max(0.05, 1 + g.exposure / 100);
    const satGain = Math.max(0, 1 + g.saturation / 100);
    const conGain = Math.max(0, 1 + g.contrast / 100);
    const fallbackLutActive = Boolean(g.lutFile && g.lutIntensity > 0 && state.lutRenderer && state.lutRenderer.unavailable);
    const needsSvgGrade =
      g.brightness !== 0 || g.gamma !== 0 || g.highlights !== 0 || g.shadows !== 0 || g.whites !== 0 || g.blacks !== 0 || g.fade > 0 ||
      g.temperature !== 0 || g.tint !== 0 || g.vibrance !== 0 ||
      g.red !== 0 || g.green !== 0 || g.blue !== 0 ||
      g.splitShadR !== 0 || g.splitShadG !== 0 || g.splitShadB !== 0 ||
      g.splitMidR !== 0 || g.splitMidG !== 0 || g.splitMidB !== 0 ||
      g.splitHighR !== 0 || g.splitHighG !== 0 || g.splitHighB !== 0 ||
      fallbackLutActive;
    const needsSharpen = g.sharpen > 0;
    let cssFilter = `brightness(${expGain}) contrast(${conGain}) saturate(${satGain}) hue-rotate(${g.hue}deg)`;
    if (needsSvgGrade || needsSharpen) {
      updateSlotSvgMatrix(slot, clip);
    }
    if (needsSvgGrade) {
      cssFilter += ` url(#clip-rgb-filter-${playerKey})`;
    }
    if (needsSharpen) {
      cssFilter += ` url(#clip-sharpen-filter-${playerKey})`;
    }
    return cssFilter;
  }

  function applyLiveColorFilterToActiveSlots(clip) {
    if (!clip) return;
    if (state.slotState.A.clipId === clip.id) {
      const nextFilter = buildClipCssFilter(clip, 'A');
      if (state.slotState.A.filterStr !== nextFilter) {
        state.slotState.A.filterStr = nextFilter;
        el.videoPlayerA.style.filter = nextFilter;
      }
      if (state.activeVideoSlot === 'A') {
        updateClipVignetteOverlay(clip);
        renderActiveLutPreviewFrame(clip);
      }
    }
    if (state.slotState.B.clipId === clip.id) {
      const nextFilter = buildClipCssFilter(clip, 'B');
      if (state.slotState.B.filterStr !== nextFilter) {
        state.slotState.B.filterStr = nextFilter;
        el.videoPlayerB.style.filter = nextFilter;
      }
      if (state.activeVideoSlot === 'B') {
        updateClipVignetteOverlay(clip);
        renderActiveLutPreviewFrame(clip);
      }
    }
  }

  function applyVideoSlotMirror(slot, clip, extraTransform = '', extraBlur = '') {
    const player = slot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const st = state.slotState[slot];
    const parts = [];
    if (extraTransform) parts.push(extraTransform);
    if (clip && clip.mirrored) parts.push('scaleX(-1)');
    const nextTransform = parts.join(' ');
    const baseFilter = buildClipCssFilter(clip, slot);
    const nextFilter = extraBlur
      ? (baseFilter ? `${baseFilter} ${extraBlur}` : extraBlur)
      : baseFilter;
    if (st.transformStr !== nextTransform) {
      st.transformStr = nextTransform;
      player.style.transform = nextTransform;
    }
    if (st.filterStr !== nextFilter) {
      st.filterStr = nextFilter;
      player.style.filter = nextFilter;
    }
    if (slot === state.activeVideoSlot) {
      updateClipVignetteOverlay(clip);
    }
  }

  function releaseAllMediaBuffers() {
    if (state.sourcePreviewRafId) {
      cancelAnimationFrame(state.sourcePreviewRafId);
      state.sourcePreviewRafId = null;
    }
    state.previewSourceId = null;
    state.previewSourceType = null;
    state.sourcePreviewPlaying = false;
    state.sourcePreviewScrubbing = false;
    state.sourcePreviewWasPlaying = false;
    state.lastAudioPoolSyncSec = null;
    state.slotGainCache = { A: null, B: null };
    state.lastFadeOverlayKey = null;
    state.lastVideoFilterKey = null;
    state.lastPreviewBadgeText = null;
    applyVideoFiltersOverlay(null);
    if (el.sourceProgressBarWrap) el.sourceProgressBarWrap.classList.add('hidden');
    if (el.sourceAudioOverlay) el.sourceAudioOverlay.classList.add('hidden');
    el.previewClipBadge?.classList.remove('source-mode');
    updateSourcesPreviewHighlight();

    if (el.sourceAudioPlayer) {
      el.sourceAudioPlayer.pause();
      el.sourceAudioPlayer.removeAttribute('src');
      el.sourceAudioPlayer.load();
    }
    state.sourceAudioState = { sourceId: null, streamUrl: null, pendingSeekSec: null };
    if (state.sourceAudioGain && state.audioCtx) {
      state.sourceAudioGain.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.008);
    }

    for (const cid of Array.from(state.reversedActiveSources.keys())) {
      stopReversedAudioSource(cid);
    }
    state.reversedAudioBuffers.clear();
    clipFrameQueue.length = 0;
    releaseClipFrameVideo();
    for (const entry of state.audioNodePool.values()) {
      releaseClipAudioNode(entry);
    }
    state.audioNodePool.clear();
    state.pausedSwapTarget = null;
    state.pendingSwapClipId = null;
    state.pendingSwapSince = 0;

    for (const [slot, player] of [['A', el.videoPlayerA], ['B', el.videoPlayerB]]) {
      player.pause();
      player.removeAttribute('src');
      player.load();
      player.style.transform = '';
      player.style.filter = '';
      updateSlotSvgMatrix(slot, null);
      player.classList.remove('blending', 'sliding', 'preloading');
      state.slotState[slot] = createEmptySlotState((state.slotState[slot]?.loadToken || 0) + 1);
    }
    if (el.previewTransitionOverlay) {
      el.previewTransitionOverlay.style.opacity = '0';
    }
  }

  function syncAudioPool(centerSec = null) {
    if (!state.project) return;
    const refSec = typeof centerSec === 'number' && Number.isFinite(centerSec) ? centerSec : state.playheadFrame / FPS;
    const winStart = refSec - AUDIO_POOL_BEHIND_SEC;
    const winEnd = refSec + AUDIO_POOL_AHEAD_SEC;
    const activeClipIds = new Set();

    for (const tk of AUDIO_TRACK_KEYS) {
      for (const clip of state.project.tracks[tk] || []) {
        const src = getSourceById(clip.sourceId);
        if (!src || src.missing || !src.hasAudio) continue;
        const startSec = (clip.timelineStartFrame || 0) / FPS;
        const durSec = getClipDurationFrames(clip, tk) / FPS;
        const endSec = startSec + durSec;
        if (endSec < winStart || startSec > winEnd) continue;
        activeClipIds.add(clip.id);

        const existing = state.audioNodePool.get(clip.id);
        if (existing && existing.sourceId !== src.id) {
          releaseClipAudioNode(existing);
          state.audioNodePool.delete(clip.id);
        }

        if (!state.audioNodePool.has(clip.id) && state.audioCtx) {
          const audioEl = new Audio();
          audioEl.crossOrigin = 'anonymous';
          audioEl.preload = 'auto';
          audioEl.src = buildSourceStreamUrl(state.project.id, src);
          const sourceNode = state.audioCtx.createMediaElementSource(audioEl);
          const normalGain = state.audioCtx.createGain();
          normalGain.gain.value = 1;
          const swapGain = state.audioCtx.createGain();
          swapGain.gain.value = 0;
          const upmix = state.audioCtx.createGain();
          upmix.channelCount = 2;
          upmix.channelCountMode = 'explicit';
          upmix.channelInterpretation = 'speakers';
          const splitter = state.audioCtx.createChannelSplitter(2);
          const merger = state.audioCtx.createChannelMerger(2);
          const gainNode = state.audioCtx.createGain();
          gainNode.gain.value = 0;
          sourceNode.connect(normalGain);
          normalGain.connect(gainNode);
          sourceNode.connect(upmix);
          upmix.connect(splitter);
          splitter.connect(merger, 0, 1);
          splitter.connect(merger, 1, 0);
          merger.connect(swapGain);
          swapGain.connect(gainNode);
          gainNode.connect(state.masterGain);
          state.audioNodePool.set(clip.id, {
            clipId: clip.id,
            sourceId: src.id,
            audioEl,
            sourceNode,
            upmix,
            splitter,
            merger,
            normalGain,
            swapGain,
            gainNode,
            lastMirrored: null,
            lastGain: 0,
            lastPlaybackRate: 1,
          });
        }
        if (clip.reversed && state.audioCtx) ensureReversedAudioBuffer(src.id);
      }
    }

    for (const [clipId, entry] of state.audioNodePool.entries()) {
      if (!activeClipIds.has(clipId)) {
        releaseClipAudioNode(entry);
        state.audioNodePool.delete(clipId);
      }
    }
    state.lastAudioPoolSyncSec = refSec;
  }

  function computeEnvelopeGain(clip, elapsedInClipSec, clipDurSec) {
    const baseVol = clip.volume !== undefined ? Number(clip.volume) : 1.0;
    const fadeIn = Math.min(Math.max(0, Number(clip.fadeInSec) || 0), clipDurSec);
    const fadeOut = Math.min(Math.max(0, Number(clip.fadeOutSec) || 0), Math.max(0, clipDurSec - fadeIn));
    let env = 1.0;
    if (fadeIn > 0.001 && elapsedInClipSec < fadeIn) {
      env *= Math.max(0, elapsedInClipSec / fadeIn);
    }
    if (fadeOut > 0.001 && elapsedInClipSec > clipDurSec - fadeOut) {
      env *= Math.max(0, (clipDurSec - elapsedInClipSec) / fadeOut);
    }
    return baseVol * env;
  }

  function getTrack1ClipAtTime(timelineSec) {
    if (!state.project) return { active: null, next: null };
    const t1 = state.project.tracks.track1 || [];
    for (let i = 0; i < t1.length; i += 1) {
      const clip = t1[i];
      const leftTrans = i > 0 ? getAdjacentTransition(t1[i - 1].id, clip.id) : null;
      const rightTrans = i < t1.length - 1 ? getAdjacentTransition(clip.id, t1[i + 1].id) : null;
      const leftCutFrames =
        leftTrans && leftTrans.type === 'fast_forward'
          ? 4 * Math.max(1, Math.round(Number(leftTrans.rampFrames) || 1))
          : 0;
      const rightCutFrames =
        rightTrans && rightTrans.type === 'fast_forward'
          ? 4 * Math.max(1, Math.round(Number(rightTrans.rampFrames) || 1))
          : 0;
      const startSec = (clip.timelineStartFrame || 0) / FPS;
      const durFrames = getClipDurationFrames(clip, 'track1');
      const durSec = durFrames / FPS;
      const endSec = startSec + durSec;
      const bodyStartSec = startSec + leftCutFrames / FPS;
      const bodyEndSec = Math.max(bodyStartSec, endSec - rightCutFrames / FPS);
      if (timelineSec >= bodyStartSec && timelineSec < bodyEndSec) {
        const nextClip = t1[i + 1] || null;
        const nextEntrySec = nextClip
          ? rightTrans && rightTrans.type === 'fast_forward'
            ? bodyEndSec
            : (nextClip.timelineStartFrame || 0) / FPS
          : bodyEndSec;
        return {
          active: { clip, startSec, endSec, bodyStartSec, bodyEndSec, durSec },
          next: nextClip
            ? {
                clip: nextClip,
                startSec: (nextClip.timelineStartFrame || 0) / FPS,
                entrySec: nextEntrySec,
              }
            : null,
        };
      }
    }
    return { active: null, next: null };
  }

  function clampSeekSecForPlayer(player, sec) {
    const raw = Math.max(0, Number(sec) || 0);
    if (player && Number.isFinite(player.duration) && player.duration > 0.05) {
      return Math.min(Math.max(0, player.duration - 0.02), raw);
    }
    return raw;
  }

  function isSlotFrameReady(slot, player) {
    const p = player || (slot === 'A' ? el.videoPlayerA : el.videoPlayerB);
    const st = state.slotState[slot];
    if (!p || !st) return false;
    if (st.pendingSeekSec !== null && st.pendingSeekSec !== undefined) return false;
    return Boolean(p.readyState >= 2 && !p.seeking && (st.frameReady || p.videoWidth > 0));
  }

  function setVideoSlotSource(slot, clip) {
    const player = slot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const st = state.slotState[slot];
    if (!clip || !state.project) {
      if (st.sourceId !== null || st.clipId !== null || st.streamUrl !== null) {
        player.pause();
        player.removeAttribute('src');
        player.load();
        player.style.transform = '';
        player.style.filter = '';
        player.classList.remove('preloading');
        updateSlotSvgMatrix(slot, null);
        state.slotState[slot] = createEmptySlotState((st.loadToken || 0) + 1);
      }
      return player;
    }

    const src = getSourceById(clip.sourceId);
    if (!src || src.missing) return player;
    const url = buildVideoClipStreamUrl(clip);
    if (st.sourceId !== src.id || st.streamUrl !== url) {
      st.loadToken = (st.loadToken || 0) + 1;
      st.frameReady = false;
      st.playPending = false;
      st.lastHardSeekAt = 0;
      st.activatedAt = 0;
      st.lastPlaybackTime = -1;
      st.lastProgressAt = 0;
      player.pause();
      player.src = url;
      player.load();
      st.sourceId = src.id;
      st.streamUrl = url;
      st.preseekedSec = null;
      st.pendingSeekSec = null;
    } else if (st.clipId !== clip.id) {
      st.preseekedSec = null;
      st.lastHardSeekAt = 0;
      st.activatedAt = 0;
    }
    st.clipId = clip.id;
    applyVideoSlotMirror(slot, clip);
    return player;
  }

  function seekVideoSlot(slot, targetSec) {
    const player = slot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const st = state.slotState[slot];
    const clamped = clampSeekSecForPlayer(player, targetSec);
    if (player.readyState >= 1) {
      st.pendingSeekSec = null;
      if (!player.seeking && Math.abs(player.currentTime - clamped) > 0.01) {
        st.frameReady = false;
        player.currentTime = clamped;
      } else if (player.readyState >= 2 && !player.seeking) {
        st.frameReady = true;
      }
    } else {
      st.frameReady = false;
      st.pendingSeekSec = Math.max(0.001, Math.max(0, Number(targetSec) || 0));
    }
  }

  function preloadVideoSlot(slot, clip, targetSec, urgent = false) {
    if (!clip || !state.project) return null;
    const player = setVideoSlotSource(slot, clip);
    const st = state.slotState[slot];
    if (!player.paused) player.pause();
    player.muted = true;
    setSlotVideoGain(slot, 0, 0.008);
    if (slot !== state.activeVideoSlot) {
      player.classList.add('preloading');
    }
    const desiredRaw = Math.max(0.001, Number(targetSec) || 0);
    const desired = clampSeekSecForPlayer(player, desiredRaw);
    if (player.readyState >= 1) {
      st.pendingSeekSec = null;
      const needsSeek =
        st.preseekedSec === null ||
        Math.abs(st.preseekedSec - desired) > 0.01 ||
        (urgent && Math.abs(player.currentTime - desired) > 0.05);
      if (needsSeek && !player.seeking) {
        if (Math.abs(player.currentTime - desired) > 0.0005) {
          st.frameReady = false;
          player.currentTime = desired;
        } else if (player.readyState >= 2) {
          st.frameReady = true;
        }
        st.preseekedSec = desired;
      } else if (st.preseekedSec === null) {
        st.preseekedSec = desired;
      }
    } else {
      st.frameReady = false;
      st.pendingSeekSec = desiredRaw;
      st.preseekedSec = desiredRaw;
    }
    return player;
  }

  function swapActiveVideoSlot(nextSlot) {
    state.activeVideoSlot = nextSlot;
    if (nextSlot === 'A') el.videoPlayerA.classList.remove('preloading');
    else el.videoPlayerB.classList.remove('preloading');
    el.videoPlayerA.classList.toggle('active', nextSlot === 'A');
    el.videoPlayerB.classList.toggle('active', nextSlot === 'B');
  }

  function getSourceSecForClipOffset(clip, offsetFrames) {
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const durFrames = getClipDurationFrames(clip, 'track1');
    const clampedOffset = Math.max(0, Math.min(durFrames - 1, Number(offsetFrames) || 0));
    const elapsedInClip = clampedOffset / FPS;
    const origSec = clip.reversed
      ? Math.max(clip.inFrame / FPS, clip.outFrame / FPS - elapsedInClip * speed)
      : Math.min(clip.outFrame / FPS, clip.inFrame / FPS + elapsedInClip * speed);
    return mapOrigSecToStreamSec(clip, origSec);
  }

  function getSourceSecForClipFrame(clip, timelineFrame) {
    return getSourceSecForClipOffset(clip, timelineFrame - (clip.timelineStartFrame || 0));
  }

  function easeInOutCubic(p) {
    const t = Math.max(0, Math.min(1, Number(p) || 0));
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function getSlideTransformForType(type, p, isIncoming) {
    const e = easeInOutCubic(p);
    const outPct = e * 100;
    const inPct = (1 - e) * 100;
    if (type === 'slide_left') {
      return `translate3d(${(isIncoming ? inPct : -outPct).toFixed(4)}%, 0, 0)`;
    }
    if (type === 'slide_right') {
      return `translate3d(${(isIncoming ? -inPct : outPct).toFixed(4)}%, 0, 0)`;
    }
    if (type === 'slide_up') {
      return `translate3d(0, ${(isIncoming ? inPct : -outPct).toFixed(4)}%, 0)`;
    }
    if (type === 'slide_down') {
      return `translate3d(0, ${(isIncoming ? -inPct : outPct).toFixed(4)}%, 0)`;
    }
    return '';
  }

  function clearSlotTransitionVisuals(slot) {
    const player = slot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    if (!player || !player.style) return;
    player.style.opacity = '';
    player.style.clipPath = '';
    player.style.maskImage = '';
    player.style.webkitMaskImage = '';
    player.style.zIndex = '';
  }

  function applyOverlapTransitionPreview(slotA, slotB, clipA, clipB, type, progress) {
    const playerA = slotA === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const playerB = slotB === 'A' ? el.videoPlayerA : el.videoPlayerB;
    clearSlotTransitionVisuals(slotA);
    clearSlotTransitionVisuals(slotB);
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    const e = easeInOutCubic(p);

    if (isSlideTransition(type)) {
      applyVideoSlotMirror(slotA, clipA, getSlideTransformForType(type, p, false), '');
      applyVideoSlotMirror(slotB, clipB, getSlideTransformForType(type, p, true), '');
      return;
    }
    if (isWhipTransition(type)) {
      const slideType = type.replace('whip_', 'slide_');
      const blurPx = (14 * Math.sin(Math.PI * p)).toFixed(2);
      applyVideoSlotMirror(slotA, clipA, getSlideTransformForType(slideType, p, false), `blur(${blurPx}px)`);
      applyVideoSlotMirror(slotB, clipB, getSlideTransformForType(slideType, p, true), `blur(${blurPx}px)`);
      return;
    }
    if (type === 'zoom_in') {
      playerA.style.zIndex = '1';
      playerB.style.zIndex = '2';
      playerA.style.opacity = (1 - e).toFixed(3);
      playerB.style.opacity = e.toFixed(3);
      applyVideoSlotMirror(slotA, clipA, `scale(${(1 + 0.55 * e).toFixed(3)})`, `blur(${(3 * e).toFixed(2)}px)`);
      applyVideoSlotMirror(slotB, clipB, `scale(${(0.7 + 0.3 * e).toFixed(3)})`, '');
      return;
    }
    if (type === 'zoom_out') {
      playerA.style.zIndex = '2';
      playerB.style.zIndex = '1';
      playerA.style.opacity = (1 - e).toFixed(3);
      playerB.style.opacity = '1';
      applyVideoSlotMirror(slotA, clipA, `scale(${(1 - 0.32 * e).toFixed(3)})`, `blur(${(2.5 * e).toFixed(2)}px)`);
      applyVideoSlotMirror(slotB, clipB, `scale(${(1.42 - 0.42 * e).toFixed(3)})`, '');
      return;
    }
    if (type === 'glitch') {
      const flip = p >= 0.5;
      const jitX = Math.round(14 * Math.sin(p * 47));
      playerA.style.opacity = flip ? '0' : '1';
      playerB.style.opacity = flip ? '1' : '0';
      const gx = `contrast(1.22) saturate(1.35) hue-rotate(${Math.round(40 * Math.sin(p * 31))}deg)`;
      applyVideoSlotMirror(slotA, clipA, `translate3d(${jitX}px, 0, 0)`, gx);
      applyVideoSlotMirror(slotB, clipB, `translate3d(${-jitX}px, 0, 0)`, gx);
      return;
    }
    if (type === 'dissolve') {
      playerA.style.zIndex = '1';
      playerB.style.zIndex = '2';
      playerA.style.opacity = '1';
      playerB.style.opacity = e.toFixed(3);
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');
      return;
    }
    if (type === 'circle_open') {
      playerA.style.zIndex = '1';
      playerB.style.zIndex = '2';
      playerB.style.clipPath = `circle(${(e * 78).toFixed(2)}% at 50% 50%)`;
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');
      return;
    }
    if (type === 'circle_close') {
      playerB.style.zIndex = '1';
      playerA.style.zIndex = '2';
      playerA.style.clipPath = `circle(${((1 - e) * 78).toFixed(2)}% at 50% 50%)`;
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');
      return;
    }
    if (type === 'radial') {
      playerA.style.zIndex = '1';
      playerB.style.zIndex = '2';
      const deg = (e * 360).toFixed(1);
      const mask = `conic-gradient(#000 0deg ${deg}deg, transparent ${deg}deg 360deg)`;
      playerB.style.maskImage = mask;
      playerB.style.webkitMaskImage = mask;
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');
      return;
    }
    if (type === 'pixelize') {
      const blurAmt = (16 * Math.sin(Math.PI * p)).toFixed(2);
      playerA.style.zIndex = '1';
      playerB.style.zIndex = '2';
      playerA.style.opacity = (1 - e).toFixed(3);
      playerB.style.opacity = e.toFixed(3);
      applyVideoSlotMirror(slotA, clipA, '', `blur(${blurAmt}px)`);
      applyVideoSlotMirror(slotB, clipB, '', `blur(${blurAmt}px)`);
      return;
    }
    if (type === 'squeeze') {
      const sxA = Math.max(0.01, 1 - e).toFixed(3);
      const sxB = Math.max(0.01, e).toFixed(3);
      applyVideoSlotMirror(slotA, clipA, `translate3d(${(-e * 50).toFixed(2)}%, 0, 0) scaleX(${sxA})`, '');
      applyVideoSlotMirror(slotB, clipB, `translate3d(${((1 - e) * 50).toFixed(2)}%, 0, 0) scaleX(${sxB})`, '');
      return;
    }
    applyVideoSlotMirror(slotA, clipA, '', '');
    applyVideoSlotMirror(slotB, clipB, '', '');
  }

  async function promoteAiMorphToSegment() {
    if (!state.transitionPopover || !state.project) return;
    const projectId = state.project.id;
    const { fromClipId, toClipId } = state.transitionPopover;
    const t1 = state.project.tracks?.track1 || [];
    const idx = t1.findIndex((c) => c.id === fromClipId);
    if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== toClipId) return;
    const clipA = t1[idx];
    const clipB = t1[idx + 1];
    const trans = getAdjacentTransition(fromClipId, toClipId);
    if (!trans || trans.type !== 'ai_morph') return;

    const pairKey = getAiMorphPairKey(fromClipId, toClipId);
    if (state.bridgePromotingPairKey === pairKey) return;
    const rampFrames = Math.max(2, Math.min(24, Math.round(Number(trans.rampFrames) || 8)));
    state.bridgePromotingPairKey = pairKey;
    renderAllTimelineClips();
    refreshTransitionPopoverUI();

    try {
      const data = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/transitions/ai-morph/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromClipId,
          toClipId,
          clipA,
          clipB,
          rampFrames,
          morphEngine: normalizeMorphEngine(trans.morphEngine),
          upscaleMode: normalizeMorphUpscaleMode(trans.upscaleMode),
          targetFps: getProjectTargetFps(),
          interpolationEngine: getProjectInterpEngine(),
        }),
      });
      if (!state.project || state.project.id !== projectId || !data || !data.source) return;

      const liveT1 = state.project.tracks?.track1 || [];
      const liveIdx = liveT1.findIndex((c) => c.id === fromClipId);
      if (liveIdx === -1 || !liveT1[liveIdx + 1] || liveT1[liveIdx + 1].id !== toClipId) return;

      pushUndoState();
      if (!Array.isArray(state.project.sources)) state.project.sources = [];
      state.project.sources = state.project.sources.filter((s) => s.id !== data.source.id);
      state.project.sources.unshift(data.source);

      const pendingTimer = state.bridgeDebounceTimers.get(pairKey);
      if (pendingTimer) {
        clearTimeout(pendingTimer);
        state.bridgeDebounceTimers.delete(pairKey);
      }
      state.bridgeInflight.delete(pairKey);
      state.bridgeErrors.delete(pairKey);

      state.project.transitions = (state.project.transitions || []).filter(
        (t) => !(t.fromClipId === fromClipId && t.toClipId === toClipId)
      );

      const endA = (liveT1[liveIdx].timelineStartFrame || 0) + getClipDurationFrames(liveT1[liveIdx], 'track1');
      const newClip = makeFreshTrack1Clip(data.source, endA);
      newClip.inFrame = 0;
      newClip.outFrame = Math.max(1, Math.min(data.source.totalFrames || rampFrames, rampFrames));
      liveT1.splice(liveIdx + 1, 0, newClip);

      repackTrack1();
      state.selectedFilterId = null;
      state.selectedClip = { trackKey: 'track1', clipId: newClip.id };
      state.selectedTrack1ClipIds = [newClip.id];
      state.selectedAudioClipIds = [];
      const newStart = newClip.timelineStartFrame || 0;
      const newEnd = newStart + getClipDurationFrames(newClip, 'track1');
      if (state.playheadFrame < newStart || state.playheadFrame >= newEnd) {
        state.playheadFrame = newStart;
      }

      closeTransitionPopover();
      renderSourcesList();
      renderTimelineAndInspector();
      renderColorGradingPanel();
      syncAudioPool();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      showToast('Created separate video segment — Color, Exposure & clip controls are now unlocked!', 'success');
    } catch (err) {
      showToast(`Failed converting AI Morph to segment: ${err.message}`, 'error');
    } finally {
      if (state.bridgePromotingPairKey === pairKey) {
        state.bridgePromotingPairKey = null;
      }
      renderAllTimelineClips();
      refreshTransitionPopoverUI();
    }
  }

  function getAiMorphPairKey(clipAId, clipBId) {
    return `${clipAId}::${clipBId}`;
  }

  function computeAiMorphClientKey(clipA, clipB, trans) {
    if (!clipA || !clipB || !trans) return '';
    const part = (c) =>
      [
        c.sourceId || '',
        Math.round(Number(c.inFrame) || 0),
        Math.round(Number(c.outFrame) || 0),
        Number(Number(c.speed) > 0 ? c.speed : 1).toFixed(4),
        c.reversed ? 1 : 0,
        c.mirrored ? 1 : 0,
        ...COLOR_GRADE_FIELDS.map((f) => f.clamp(c[f.key])),
        normalizeLutFile(c.lutFile) || '',
        clampColorGrade0100(c.lutIntensity, 100),
        getClipForced48Engine(c) || '',
      ].join(',');
    return [
      part(clipA),
      part(clipB),
      Math.max(2, Math.min(24, Math.round(Number(trans.rampFrames) || 8))),
      normalizeMorphEngine(trans.morphEngine),
      normalizeMorphUpscaleMode(trans.upscaleMode),
      getProjectTargetFps(),
      getProjectInterpEngine(),
    ].join('|');
  }

  function hideBridgePreviewCanvas() {
    if (el.previewBridgeCanvas && !el.previewBridgeCanvas.classList.contains('hidden')) {
      el.previewBridgeCanvas.classList.add('hidden');
    }
    state.lastBridgeDrawKey = null;
  }

  function loadBridgePreviewSprite(projectId, hash, meta) {
    if (!projectId || !hash || !meta || !meta.previewFile) return null;
    const existing = state.bridgePreviewCache.get(hash);
    if (existing && (existing.status === 'ready' || existing.status === 'loading')) {
      return existing;
    }
    const entry = { status: 'loading', img: null, meta };
    state.bridgePreviewCache.set(hash, entry);
    const img = new Image();
    img.onload = () => {
      entry.status = 'ready';
      entry.img = img;
      state.lastBridgeDrawKey = null;
      if (state.project && state.project.id === projectId && !state.isPlaying) {
        syncPreviewAtCurrentFrame();
      }
    };
    img.onerror = () => {
      entry.status = 'error';
      state.bridgePreviewCache.delete(hash);
    };
    img.src = `/api/projects/${encodeURIComponent(projectId)}/cache/${encodeURIComponent(meta.previewFile)}`;
    return entry;
  }

  async function requestAiMorphBridgeGeneration(clipA, clipB, trans, { force = false } = {}) {
    if (!state.project || !clipA || !clipB || !trans || trans.type !== 'ai_morph') return;
    const projectId = state.project.id;
    const pairKey = getAiMorphPairKey(clipA.id, clipB.id);
    const pendingTimer = state.bridgeDebounceTimers.get(pairKey);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      state.bridgeDebounceTimers.delete(pairKey);
    }

    const clientKey = computeAiMorphClientKey(clipA, clipB, trans);
    const reqId = (state.bridgeReqSeq += 1);
    state.bridgeInflight.set(pairKey, reqId);
    state.bridgeErrors.delete(pairKey);
    renderAllTimelineClips();
    refreshTransitionPopoverUI();

    try {
      const meta = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/transitions/ai-morph`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromClipId: clipA.id,
          toClipId: clipB.id,
          clipA,
          clipB,
          rampFrames: Math.max(2, Math.min(24, Math.round(Number(trans.rampFrames) || 8))),
          morphEngine: normalizeMorphEngine(trans.morphEngine),
          upscaleMode: normalizeMorphUpscaleMode(trans.upscaleMode),
          targetFps: getProjectTargetFps(),
          interpolationEngine: getProjectInterpEngine(),
          force: Boolean(force),
        }),
      });
      if (!state.project || state.project.id !== projectId) return;
      if (state.bridgeInflight.get(pairKey) !== reqId) return;
      state.bridgeInflight.delete(pairKey);

      const liveTrans = getAdjacentTransition(clipA.id, clipB.id);
      if (liveTrans && liveTrans.type === 'ai_morph') {
        liveTrans.bridgeHash = meta.hash;
        liveTrans.bridgeEngineUsed = meta.engineUsed;
        liveTrans.bridgeUpscalerUsed = meta.upscalerUsed || null;
        liveTrans.bridgeMeta = meta;
        liveTrans.bridgeClientKey = clientKey;
        loadBridgePreviewSprite(projectId, meta.hash, meta);
        scheduleAutoSave();
      }
      renderAllTimelineClips();
      refreshTransitionPopoverUI();
      if (!state.isPlaying) syncPreviewAtCurrentFrame();
    } catch (err) {
      if (state.bridgeInflight.get(pairKey) !== reqId) return;
      state.bridgeInflight.delete(pairKey);
      state.bridgeErrors.set(pairKey, { message: err.message || 'Generation failed', clientKey });
      showToast(`AI Morph Bridge failed: ${err.message}`, 'error');
      renderAllTimelineClips();
      refreshTransitionPopoverUI();
    }
  }

  function scheduleStaleAiMorphRegens() {
    if (!state.project) return;
    const t1 = state.project.tracks?.track1 || [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (!t || t.type !== 'ai_morph') continue;
      const pairKey = getAiMorphPairKey(clipA.id, clipB.id);
      const expectedKey = computeAiMorphClientKey(clipA, clipB, t);
      if (t.bridgeClientKey === expectedKey && t.bridgeHash && t.bridgeMeta) {
        loadBridgePreviewSprite(state.project.id, t.bridgeHash, t.bridgeMeta);
        continue;
      }
      const prevErr = state.bridgeErrors.get(pairKey);
      if (prevErr && prevErr.clientKey === expectedKey) continue;
      if (state.bridgeInflight.has(pairKey) || state.bridgeDebounceTimers.has(pairKey)) continue;
      const projectId = state.project.id;
      const timerId = setTimeout(() => {
        state.bridgeDebounceTimers.delete(pairKey);
        if (!state.project || state.project.id !== projectId) return;
        const curT1 = state.project.tracks?.track1 || [];
        const curIdx = curT1.findIndex((c) => c.id === clipA.id);
        if (curIdx === -1 || !curT1[curIdx + 1] || curT1[curIdx + 1].id !== clipB.id) return;
        const curTrans = getAdjacentTransition(clipA.id, clipB.id);
        if (!curTrans || curTrans.type !== 'ai_morph') return;
        const curKey = computeAiMorphClientKey(curT1[curIdx], curT1[curIdx + 1], curTrans);
        if (curTrans.bridgeClientKey === curKey && curTrans.bridgeHash && curTrans.bridgeMeta) {
          loadBridgePreviewSprite(projectId, curTrans.bridgeHash, curTrans.bridgeMeta);
          return;
        }
        requestAiMorphBridgeGeneration(curT1[curIdx], curT1[curIdx + 1], curTrans);
      }, 400);
      state.bridgeDebounceTimers.set(pairKey, timerId);
    }
  }

  function getActiveAiMorphAtFrame(frame, timelineSec = null) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (t && t.type === 'ai_morph') {
        const r = Math.max(2, Math.min(24, Math.round(Number(t.rampFrames) || 8)));
        const endA = (clipA.timelineStartFrame || 0) + getClipDurationFrames(clipA, 'track1');
        const bridgeStart = endA;
        const bridgeEnd = endA + r;
        if (timelineSec !== null) {
          const sSec = bridgeStart / FPS;
          const eSec = bridgeEnd / FPS;
          if (timelineSec >= sSec && timelineSec < eSec) {
            const p = (timelineSec - sSec) / Math.max(1e-6, eSec - sSec);
            return { clipA, clipB, trans: t, rampFrames: r, bridgeStart, bridgeEnd, progress: Math.max(0, Math.min(0.999999, p)) };
          }
        } else if (frame >= bridgeStart && frame < bridgeEnd) {
          const p = (frame - bridgeStart + 0.5) / r;
          return { clipA, clipB, trans: t, rampFrames: r, bridgeStart, bridgeEnd, progress: Math.max(0, Math.min(0.999999, p)) };
        }
      }
    }
    return null;
  }

  function renderAiMorphPreview(bridgeInfo, isPlaying) {
    const { clipA, clipB, trans, rampFrames, progress } = bridgeInfo;
    const srcA = getSourceById(clipA.sourceId);
    const srcB = getSourceById(clipB.sourceId);
    const hash = trans.bridgeHash;
    const meta = trans.bridgeMeta;
    const expectedKey = computeAiMorphClientKey(clipA, clipB, trans);
    const isFresh = Boolean(hash && meta && trans.bridgeClientKey === expectedKey);
    const cacheEntry = isFresh ? loadBridgePreviewSprite(state.project.id, hash, meta) : null;

    if (el.previewStage) el.previewStage.style.background = '';
    if (isPlaying) {
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
    } else {
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
    }

    const { slotA, slotB } = getSlotPairForTransform(clipA);
    const playerA = setVideoSlotSource(slotA, clipA);
    const playerB = setVideoSlotSource(slotB, clipB);
    const entrySecB = getClipEntrySrcSec(clipB);
    const exitSecA = getSourceSecForClipOffset(clipA, Math.max(0, getClipDurationFrames(clipA, 'track1') - 1));
    playerA.pause();
    playerB.pause();
    playerA.muted = true;
    playerB.muted = true;
    if (state.audioCtx) {
      setSlotVideoGain('A', 0, 0.008);
      setSlotVideoGain('B', 0, 0.008);
    }

    if (cacheEntry && cacheEntry.status === 'ready' && cacheEntry.img && el.previewBridgeCanvas) {
      const totalF = Math.max(1, Number(meta.frames) || rampFrames);
      const idx = Math.max(0, Math.min(totalF - 1, Math.floor(progress * totalF)));
      const cols = Math.max(1, Number(meta.cols) || Math.min(8, totalF));
      const cellW = Math.max(2, Number(meta.cellW) || 320);
      const cellH = Math.max(2, Number(meta.cellH) || 180);
      const drawKey = `${hash}:${idx}`;
      if (state.lastBridgeDrawKey !== drawKey || el.previewBridgeCanvas.classList.contains('hidden')) {
        if (el.previewBridgeCanvas.width !== cellW) el.previewBridgeCanvas.width = cellW;
        if (el.previewBridgeCanvas.height !== cellH) el.previewBridgeCanvas.height = cellH;
        const ctx = el.previewBridgeCanvas.getContext('2d');
        if (ctx) {
          const sx = (idx % cols) * cellW;
          const sy = Math.floor(idx / cols) * cellH;
          ctx.drawImage(cacheEntry.img, sx, sy, cellW, cellH, 0, 0, cellW, cellH);
        }
        el.previewBridgeCanvas.classList.remove('hidden');
        state.lastBridgeDrawKey = drawKey;
      }
      preloadVideoSlot(slotB, clipB, entrySecB, true);
      const engLabel = trans.bridgeEngineUsed === 'rife' ? 'RIFE AI' : 'FFmpeg Flow';
      setPreviewClipBadge(`${srcA?.name || 'Clip A'} ✦ ${srcB?.name || 'Clip B'} • AI Morph (+${rampFrames}f • ${engLabel})`);
      if (state.lastRenderedColorClipId !== clipA.id) renderColorGradingPanel();
      return;
    }

    hideBridgePreviewCanvas();
    playerA.classList.add('active', 'sliding');
    playerA.classList.remove('blending', 'preloading');
    playerB.classList.add('active', 'sliding');
    playerB.classList.remove('blending', 'preloading');
    playerA.style.zIndex = '1';
    playerB.style.zIndex = '2';
    playerA.style.opacity = '1';
    playerB.style.opacity = Math.max(0, Math.min(1, progress)).toFixed(3);
    applyVideoSlotMirror(slotA, clipA, '', '');
    applyVideoSlotMirror(slotB, clipB, '', '');
    seekVideoSlot(slotA, exitSecA);
    seekVideoSlot(slotB, entrySecB);
    setPreviewClipBadge(`${srcA?.name || 'Clip A'} ✦ ${srcB?.name || 'Clip B'} • AI Morph • Generating…`);
    if (state.lastRenderedColorClipId !== clipA.id) renderColorGradingPanel();
  }

  function getActiveSlideAtFrame(frame, timelineSec = null) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (t && isOverlapTransition(t.type)) {
        const r = Math.max(1, Math.round(Number(t.rampFrames) || 1));
        const endA = (clipA.timelineStartFrame || 0) + getClipDurationFrames(clipA, 'track1');
        const overlapStartFrame = endA - r;
        const overlapEndFrame = endA;
        if (timelineSec !== null) {
          const overlapStartSec = overlapStartFrame / FPS;
          const overlapEndSec = overlapEndFrame / FPS;
          if (timelineSec >= overlapStartSec && timelineSec < overlapEndSec) {
            const p = (timelineSec - overlapStartSec) / Math.max(1e-6, overlapEndSec - overlapStartSec);
            return { clipA, clipB, type: t.type, rampFrames: r, progress: Math.max(0, Math.min(1, p)) };
          }
        } else if (frame >= overlapStartFrame && frame < overlapEndFrame) {
          const p = (frame - overlapStartFrame + 1) / (r + 1);
          return { clipA, clipB, type: t.type, rampFrames: r, progress: Math.max(0, Math.min(1, p)) };
        }
      }
    }
    return null;
  }

  function getActiveSpeedBurstAtFrame(frame, timelineSec = null) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (!t) continue;
      const r = Math.max(1, Math.round(Number(t.rampFrames) || 1));
      const durA = getClipDurationFrames(clipA, 'track1');
      const endA = (clipA.timelineStartFrame || 0) + durA;
      if (t.type === 'fast_forward') {
        const ffStart = endA - 4 * r;
        const ffMid = endA - 3 * r;
        const ffEnd = endA - 2 * r;
        const posFrame = timelineSec !== null ? timelineSec * FPS : frame;
        if (posFrame >= ffStart && posFrame < ffEnd) {
          if (posFrame < ffMid) {
            const burstF = posFrame - ffStart;
            const offsetFrames = durA - 4 * r + burstF * 4;
            return {
              type: 'fast_forward',
              part: 'A',
              clip: clipA,
              nextClip: clipB,
              nextOffsetFrames: 0,
              offsetFrames,
              rateMultiplier: 4,
              reverseDir: Boolean(clipA.reversed),
            };
          }
          const burstF = posFrame - ffMid;
          const offsetFrames = burstF * 4;
          return {
            type: 'fast_forward',
            part: 'B',
            clip: clipB,
            nextClip: i + 2 < t1.length ? t1[i + 2] : null,
            nextOffsetFrames: 0,
            offsetFrames,
            rateMultiplier: 4,
            reverseDir: Boolean(clipB.reversed),
          };
        }
      } else if (t.type === 'fast_backward') {
        const fbStart = endA;
        const fbEnd = endA + r;
        const posFrame = timelineSec !== null ? timelineSec * FPS : frame;
        if (posFrame >= fbStart && posFrame < fbEnd) {
          const burstF = posFrame - fbStart;
          const offsetFrames = Math.max(0, durA - 1 - burstF * 4);
          return {
            type: 'fast_backward',
            part: 'A',
            clip: clipA,
            nextClip: clipB,
            nextOffsetFrames: 0,
            offsetFrames,
            rateMultiplier: -4,
            reverseDir: !clipA.reversed,
          };
        }
      }
    }
    return null;
  }

  function getClipAudioFastForwardBounds(videoClipId) {
    if (!state.project || !videoClipId) return null;
    const t1 = state.project.tracks?.track1 || [];
    const idx = t1.findIndex((c) => c.id === videoClipId);
    if (idx === -1) return null;
    const vClip = t1[idx];
    const durFrames = getClipDurationFrames(vClip, 'track1');
    const leftTrans = idx > 0 ? getAdjacentTransition(t1[idx - 1].id, videoClipId) : null;
    const rightTrans = idx < t1.length - 1 ? getAdjacentTransition(videoClipId, t1[idx + 1].id) : null;
    const muteBeforeFrame =
      leftTrans && leftTrans.type === 'fast_forward'
        ? 4 * Math.max(1, Math.round(Number(leftTrans.rampFrames) || 1))
        : 0;
    const rightCut =
      rightTrans && rightTrans.type === 'fast_forward'
        ? 4 * Math.max(1, Math.round(Number(rightTrans.rampFrames) || 1))
        : 0;
    const muteAfterFrame = durFrames - rightCut;
    if (muteBeforeFrame <= 0 && muteAfterFrame >= durFrames) return null;
    return { muteBeforeFrame, muteAfterFrame };
  }

  function getActiveTransformAtFrame(frame) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (t && t.type === 'transform') {
        const blendFrame = clipB.timelineStartFrame || 0;
        if (frame === blendFrame) {
          return { clipA, clipB, blendFrame };
        }
      }
    }
    return null;
  }

  function getActiveFadeOverlayAtFrame(frame) {
    if (!state.project) return null;
    const t1 = state.project.tracks?.track1 || [];
    if (t1.length >= 1) {
      const startFade = getTimelineStartFade(t1[0].id);
      if (startFade) {
        const xS = Math.max(1, Math.min(getMaxEdgeFadeFrames(t1[0], 'start') || 1, Math.round(Number(startFade.rampFrames) || 1)));
        if (frame >= 0 && frame < xS) {
          return {
            color: startFade.type === 'fade_white' ? '#FFFFFF' : '#000000',
            opacity: (xS - frame) / xS,
            isCenter: false,
          };
        }
      }
      const totalT1 = getTotalTrack1Frames();
      const endFade = getTimelineEndFade(t1[t1.length - 1].id);
      if (endFade && totalT1 > 1) {
        const xE = Math.max(1, Math.min(getMaxEdgeFadeFrames(t1[t1.length - 1], 'end') || 1, Math.round(Number(endFade.rampFrames) || 1)));
        const fadeStart = totalT1 - xE;
        if (frame >= fadeStart && frame < totalT1) {
          return {
            color: endFade.type === 'fade_white' ? '#FFFFFF' : '#000000',
            opacity: (frame - fadeStart + 1) / xE,
            isCenter: false,
          };
        }
      }
    }
    for (let i = 0; i < t1.length - 1; i += 1) {
      const clipA = t1[i];
      const clipB = t1[i + 1];
      const t = getAdjacentTransition(clipA.id, clipB.id);
      if (t && (t.type === 'fade_black' || t.type === 'fade_white')) {
        const centerFrame = (clipA.timelineStartFrame || 0) + getClipDurationFrames(clipA, 'track1');
        const ramp = Math.max(1, Math.round(Number(t.rampFrames) || 1));
        const dist = Math.abs(frame - centerFrame);
        if (dist <= ramp) {
          const opacity = dist === 0 ? 1 : (ramp + 1 - dist) / (ramp + 1);
          return {
            color: t.type === 'fade_white' ? '#FFFFFF' : '#000000',
            opacity,
            isCenter: dist === 0,
            clipA,
            clipB,
          };
        }
      }
    }
    return null;
  }

  function applyFadeOverlay(fadeInfo) {
    if (!el.previewTransitionOverlay) return;
    const key = fadeInfo ? `${fadeInfo.color}|${fadeInfo.opacity}` : 'none';
    if (state.lastFadeOverlayKey === key) return;
    state.lastFadeOverlayKey = key;
    if (!fadeInfo) {
      el.previewTransitionOverlay.style.opacity = '0';
      return;
    }
    el.previewTransitionOverlay.style.background = fadeInfo.color;
    el.previewTransitionOverlay.style.opacity = String(fadeInfo.opacity);
  }

  function setSlotVideoGain(slot, targetGain, tc = 0.015) {
    const gainParam = slot === 'A' ? state.videoGainA?.gain : state.videoGainB?.gain;
    if (!gainParam || !state.audioCtx) return;
    if (state.slotGainCache[slot] !== null && Math.abs(state.slotGainCache[slot] - targetGain) <= 0.002) {
      return;
    }
    state.slotGainCache[slot] = targetGain;
    gainParam.setTargetAtTime(targetGain, state.audioCtx.currentTime, tc);
  }

  function setPreviewClipBadge(text) {
    if (!el.previewClipBadge || state.lastPreviewBadgeText === text) return;
    state.lastPreviewBadgeText = text;
    el.previewClipBadge.textContent = text;
    el.previewClipBadge.classList.remove('hidden');
  }

  function getSlotPairForTransform(clipA) {
    const other = state.activeVideoSlot === 'A' ? 'B' : 'A';
    if (state.slotState[state.activeVideoSlot].clipId === clipA.id) {
      return { slotA: state.activeVideoSlot, slotB: other };
    }
    if (state.slotState[other].clipId === clipA.id) {
      swapActiveVideoSlot(other);
      return { slotA: other, slotB: state.activeVideoSlot === 'A' ? 'B' : 'A' };
    }
    return { slotA: state.activeVideoSlot, slotB: other };
  }

  function formatClipBadgeText(clip, src) {
    const speed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    return `${src.name} • ${speed}x${clip.reversed ? ' • REV' : ''}${clip.mirrored ? ' • MIR' : ''}`;
  }

  function hasAudioTrackClips() {
    return AUDIO_TRACK_KEYS.some((tk) => (state.project?.tracks?.[tk]?.length || 0) > 0);
  }

  function showBlackScreenPreview() {
    el.previewEmptyOverlay.classList.add('hidden');
    state.lastPreviewBadgeText = null;
    el.previewClipBadge.classList.add('hidden');
    state.pausedSwapTarget = null;
    state.pendingSwapClipId = null;
    state.pendingSwapSince = 0;
    clearBlendAndOverlay();
    el.videoPlayerA.classList.remove('active', 'blending', 'sliding', 'preloading');
    el.videoPlayerB.classList.remove('active', 'blending', 'sliding', 'preloading');
    el.videoPlayerA.pause();
    el.videoPlayerB.pause();
    if (state.audioCtx) {
      setSlotVideoGain('A', 0, 0.008);
      setSlotVideoGain('B', 0, 0.008);
    }
    if (el.previewStage) {
      el.previewStage.style.background = '#000000';
    }
    if (state.lastRenderedColorClipId !== null) {
      renderColorGradingPanel();
    }
  }

  function syncPreviewAtCurrentFrame() {
    if (!state.project || state.previewSourceId) return;
    el.previewClipBadge?.classList.remove('source-mode');
    const t1 = state.project.tracks.track1 || [];
    const hasAudio = hasAudioTrackClips();

    if (t1.length === 0 && !hasAudio) {
      el.previewEmptyOverlay.classList.remove('hidden');
      state.lastPreviewBadgeText = null;
      el.previewClipBadge.classList.add('hidden');
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      if (el.previewStage) el.previewStage.style.background = '';
      clearBlendAndOverlay();
      setVideoSlotSource('A', null);
      setVideoSlotSource('B', null);
      renderColorGradingPanel();
      return;
    }

    if (t1.length === 0 && hasAudio) {
      setVideoSlotSource('A', null);
      setVideoSlotSource('B', null);
      showBlackScreenPreview();
      renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
      renderColorGradingPanel();
      return;
    }

    el.previewEmptyOverlay.classList.add('hidden');
    const totalT1 = getTotalTrack1Frames();
    if (state.playheadFrame >= totalT1 && hasAudio) {
      el.videoPlayerA.pause();
      el.videoPlayerB.pause();
      showBlackScreenPreview();
      renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
      renderColorGradingPanel();
      return;
    }

    const clampedFrame = Math.max(0, Math.min(Math.max(0, totalT1 - 1), state.playheadFrame));
    const fadeInfo = getActiveFadeOverlayAtFrame(clampedFrame);
    applyFadeOverlay(fadeInfo);
    applyVideoFiltersOverlay(getActiveVideoFiltersAtFrame(clampedFrame));
    renderTextOverlaysAtTime(clampedFrame / FPS);

    const bridgeInfo = getActiveAiMorphAtFrame(clampedFrame);
    if (bridgeInfo) {
      renderAiMorphPreview(bridgeInfo, false);
      return;
    }
    hideBridgePreviewCanvas();

    const slideInfo = getActiveSlideAtFrame(clampedFrame);
    if (slideInfo) {
      if (el.previewStage) el.previewStage.style.background = '';
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      const { clipA, clipB, type, progress } = slideInfo;
      const srcA = getSourceById(clipA.sourceId);
      const srcB = getSourceById(clipB.sourceId);
      const { slotA, slotB } = getSlotPairForTransform(clipA);
      const playerA = setVideoSlotSource(slotA, clipA);
      const playerB = setVideoSlotSource(slotB, clipB);

      playerA.classList.add('active', 'sliding');
      playerA.classList.remove('blending', 'preloading');
      playerB.classList.add('active', 'sliding');
      playerB.classList.remove('blending', 'preloading');

      applyOverlapTransitionPreview(slotA, slotB, clipA, clipB, type, progress);

      playerA.pause();
      playerB.pause();
      seekVideoSlot(slotA, getSourceSecForClipFrame(clipA, clampedFrame));
      seekVideoSlot(slotB, getSourceSecForClipFrame(clipB, clampedFrame));

      setPreviewClipBadge(`${srcA?.name || 'Clip A'} ⇄ ${srcB?.name || 'Clip B'} • ${getTransitionDisplayLabel(type)}`);
      if (state.lastRenderedColorClipId !== clipA.id) renderColorGradingPanel();
      return;
    }

    const speedInfo = getActiveSpeedBurstAtFrame(clampedFrame);
    if (speedInfo) {
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      if (el.previewStage) el.previewStage.style.background = '';
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      const { clip, nextClip, nextOffsetFrames, offsetFrames, type } = speedInfo;
      const src = getSourceById(clip.sourceId);
      const { slotA: activeSlot, slotB: inactiveSlot } = getSlotPairForTransform(clip);
      const activePlayer = setVideoSlotSource(activeSlot, clip);
      activePlayer.classList.add('active');
      activePlayer.classList.remove('blending', 'sliding', 'preloading');
      applyVideoSlotMirror(activeSlot, clip, '', 'blur(1.25px)');
      activePlayer.pause();
      seekVideoSlot(activeSlot, getSourceSecForClipOffset(clip, offsetFrames));

      const inactivePlayer = setVideoSlotSource(inactiveSlot, nextClip || null);
      if (inactivePlayer) {
        inactivePlayer.classList.remove('active', 'blending', 'sliding', 'preloading');
        inactivePlayer.pause();
        if (nextClip) {
          preloadVideoSlot(inactiveSlot, nextClip, getSourceSecForClipOffset(nextClip, nextOffsetFrames || 0), true);
        }
      }

      const burstLabel = type === 'fast_backward' ? '4× Fast Backward' : '4× Fast Forward';
      setPreviewClipBadge(`${src?.name || 'Clip'} • ${burstLabel}`);
      if (state.lastRenderedColorClipId !== clip.id) renderColorGradingPanel();
      return;
    }

    const transInfo = getActiveTransformAtFrame(clampedFrame);
    if (transInfo) {
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      if (el.previewStage) el.previewStage.style.background = '';
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      const { clipA, clipB } = transInfo;
      const srcA = getSourceById(clipA.sourceId);
      const srcB = getSourceById(clipB.sourceId);
      const { slotA, slotB } = getSlotPairForTransform(clipA);
      const playerA = setVideoSlotSource(slotA, clipA);
      const playerB = setVideoSlotSource(slotB, clipB);

      playerA.classList.add('active');
      playerA.classList.remove('blending', 'sliding', 'preloading');
      playerB.classList.remove('active', 'sliding', 'preloading');
      playerB.classList.add('blending');
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');

      playerA.pause();
      playerB.pause();
      seekVideoSlot(slotA, getSourceSecForClipFrame(clipA, clampedFrame));
      seekVideoSlot(slotB, getSourceSecForClipFrame(clipB, clampedFrame));

      setPreviewClipBadge(`${srcA?.name || 'Clip A'} ⟷ ${srcB?.name || 'Clip B'} • 50/50 Transform`);
      if (state.lastRenderedColorClipId !== clipA.id) renderColorGradingPanel();
      return;
    }

    clearSlotTransitionVisuals('A');
    clearSlotTransitionVisuals('B');
    el.videoPlayerA.classList.remove('blending', 'sliding');
    el.videoPlayerB.classList.remove('blending', 'sliding');

    if (fadeInfo && fadeInfo.isCenter) {
      if (el.previewStage) el.previewStage.style.background = '';
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      el.videoPlayerA.classList.remove('preloading');
      el.videoPlayerB.classList.remove('preloading');
      const playerA = setVideoSlotSource(state.activeVideoSlot, fadeInfo.clipA);
      playerA.pause();
      const nextSlot = state.activeVideoSlot === 'A' ? 'B' : 'A';
      preloadVideoSlot(nextSlot, fadeInfo.clipB, getClipEntrySrcSec(fadeInfo.clipB), true);
      setPreviewClipBadge(fadeInfo.color === '#FFFFFF' ? 'Fade White (Center)' : 'Fade Black (Center)');
      return;
    }

    const timelineSec = (clampedFrame + 0.01) / FPS;
    const { active, next } = getTrack1ClipAtTime(timelineSec);
    if (!active) {
      state.pausedSwapTarget = null;
      return;
    }

    if (el.previewStage) el.previewStage.style.background = '';
    const { clip } = active;
    const src = getSourceById(clip.sourceId);
    if (!src || src.missing) return;

    const activeSlot = state.activeVideoSlot;
    const inactiveSlot = activeSlot === 'A' ? 'B' : 'A';
    const actSt = state.slotState[activeSlot];
    const inSt = state.slotState[inactiveSlot];
    const targetUrl = buildVideoClipStreamUrl(clip);
    const targetSrcSec = getSourceSecForClipFrame(clip, clampedFrame);
    const activePlayer = activeSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const inactivePlayer = inactiveSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;

    if (!actSt.sourceId || (actSt.sourceId === clip.sourceId && actSt.streamUrl === targetUrl)) {
      state.pausedSwapTarget = null;
      inactivePlayer.classList.remove('preloading');
      const player = setVideoSlotSource(activeSlot, clip);
      swapActiveVideoSlot(activeSlot);
      applyVideoSlotMirror(activeSlot, clip, '', '');
      player.pause();
      seekVideoSlot(activeSlot, targetSrcSec);
    } else if (inSt.sourceId === clip.sourceId && inSt.streamUrl === targetUrl) {
      const nextPlayer = setVideoSlotSource(inactiveSlot, clip);
      applyVideoSlotMirror(inactiveSlot, clip, '', '');
      nextPlayer.pause();
      seekVideoSlot(inactiveSlot, targetSrcSec);
      if (isSlotFrameReady(inactiveSlot, nextPlayer)) {
        state.pausedSwapTarget = null;
        activePlayer.pause();
        swapActiveVideoSlot(inactiveSlot);
      } else {
        nextPlayer.classList.add('preloading');
        state.pausedSwapTarget = {
          slot: inactiveSlot,
          clipId: clip.id,
          loadToken: state.slotState[inactiveSlot].loadToken,
        };
      }
    } else {
      const nextPlayer = setVideoSlotSource(inactiveSlot, clip);
      applyVideoSlotMirror(inactiveSlot, clip, '', '');
      nextPlayer.pause();
      nextPlayer.muted = true;
      setSlotVideoGain(inactiveSlot, 0, 0.008);
      nextPlayer.classList.add('preloading');
      seekVideoSlot(inactiveSlot, targetSrcSec);
      state.pausedSwapTarget = {
        slot: inactiveSlot,
        clipId: clip.id,
        loadToken: state.slotState[inactiveSlot].loadToken,
      };
    }

    if (!state.pausedSwapTarget) {
      const finalActiveSlot = state.activeVideoSlot;
      const finalStandbySlot = finalActiveSlot === 'A' ? 'B' : 'A';
      if (next && next.clip) {
        const nextStartSrc = getClipEntrySrcSec(next.clip);
        preloadVideoSlot(finalStandbySlot, next.clip, nextStartSrc, false);
      } else {
        setVideoSlotSource(finalStandbySlot, null);
      }
    }

    setPreviewClipBadge(formatClipBadgeText(clip, src));
    if (state.lastRenderedColorClipId !== clip.id) renderColorGradingPanel();
    renderActiveLutPreviewFrame(clip);
  }

  function syncSlotDuringPlayback(
    slot,
    clip,
    elapsedInClip,
    { rateMultiplier = 1, forceMute = false, gainScale = 1, explicitTargetSrcSec = null } = {}
  ) {
    const player = slot === 'A' ? el.videoPlayerA : el.videoPlayerB;
    const st = state.slotState[slot];
    const src = getSourceById(clip.sourceId);
    const baseSpeed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
    const absRate = Math.max(0.25, Math.min(8, baseSpeed * Math.abs(rateMultiplier)));
    const durSec = getClipDurationFrames(clip, 'track1') / FPS;
    const usingRevStream = isClipUsingReversedStream(clip);
    const scrubbingReverse = (clip.reversed && !usingRevStream) || rateMultiplier < 0;
    const now = performance.now();

    if (scrubbingReverse) {
      if (!player.paused) player.pause();
      player.muted = true;
      setSlotVideoGain(slot, 0, 0.01);
      const rawTarget =
        explicitTargetSrcSec !== null
          ? explicitTargetSrcSec
          : usingRevStream
            ? mapOrigSecToStreamSec(clip, Math.max(clip.inFrame / FPS, clip.outFrame / FPS - elapsedInClip * baseSpeed))
            : Math.max(clip.inFrame / FPS, clip.outFrame / FPS - elapsedInClip * baseSpeed);
      const targetSrcSec = clampSeekSecForPlayer(player, rawTarget);
      if (player.readyState >= 1 && !player.seeking && Math.abs(player.currentTime - targetSrcSec) >= 0.45 / FPS) {
        player.currentTime = targetSrcSec;
      }
      return;
    }

    const hasAudio = !forceMute && Boolean(src && src.hasAudio && !isVideoEmbeddedAudioSuppressed(clip));
    if (player.muted === hasAudio) player.muted = !hasAudio;
    const g = hasAudio ? computeEnvelopeGain(clip, Math.max(0, elapsedInClip), durSec) * gainScale : 0;
    setSlotVideoGain(slot, g, 0.015);

    const rawTargetSrcSec =
      explicitTargetSrcSec !== null
        ? explicitTargetSrcSec
        : usingRevStream
          ? Math.min(
              mapOrigSecToStreamSec(clip, clip.inFrame / FPS),
              mapOrigSecToStreamSec(clip, clip.outFrame / FPS) + Math.max(0, elapsedInClip) * baseSpeed
            )
          : Math.min(clip.outFrame / FPS, clip.inFrame / FPS + Math.max(0, elapsedInClip) * baseSpeed);
    const targetSrcSec = clampSeekSecForPlayer(player, rawTargetSrcSec);

    if (player.paused) {
      if (player.readyState < 1) {
        st.pendingSeekSec = Math.max(0.001, Math.max(0, Number(rawTargetSrcSec) || 0));
        return;
      }
      if (player.readyState === 1) {
        if (!player.seeking && Math.abs(player.currentTime - targetSrcSec) > 0.08 && now - st.lastHardSeekAt >= 400) {
          st.frameReady = false;
          st.lastHardSeekAt = now;
          player.currentTime = targetSrcSec;
        }
        if (!st.playPending) {
          st.playPending = true;
          const tok = st.loadToken;
          if (!st.activatedAt) st.activatedAt = now;
          player
            .play()
            .then(() => {
              if (st.loadToken === tok) {
                st.playPending = false;
                if (player.readyState >= 2) st.frameReady = true;
              }
            })
            .catch(() => {
              if (st.loadToken === tok) st.playPending = false;
            });
        }
        return;
      }
      if (!player.seeking && Math.abs(player.currentTime - targetSrcSec) > 0.12 && now - st.lastHardSeekAt >= 400) {
        st.frameReady = false;
        st.lastHardSeekAt = now;
        player.currentTime = targetSrcSec;
      }
      if (Math.abs(player.playbackRate - absRate) > 0.002) {
        player.playbackRate = absRate;
        player.preservesPitch = true;
      }
      if (!st.playPending) {
        st.playPending = true;
        const tok = st.loadToken;
        if (!st.activatedAt) st.activatedAt = now;
        player
          .play()
          .then(() => {
            if (st.loadToken === tok) {
              st.playPending = false;
              st.frameReady = true;
            }
          })
          .catch(() => {
            if (st.loadToken === tok) st.playPending = false;
          });
      }
      return;
    }

    if (!player.seeking) {
      if (Math.abs(player.currentTime - st.lastPlaybackTime) > 0.005) {
        st.lastPlaybackTime = player.currentTime;
        st.lastProgressAt = now;
      }
      const drift = player.currentTime - targetSrcSec;
      const isFastBurst = Math.abs(rateMultiplier) > 1.5;
      const hardDriftLimit = isFastBurst ? 0.2 : 0.65;
      const hardSeekCooldownMs = isFastBurst ? 300 : 1200;
      const inStartupGrace = !isFastBurst && st.activatedAt > 0 && now - st.activatedAt < 700;
      const severeDrift = Math.abs(drift) > (isFastBurst ? 0.45 : 1.5);
      const canHardSeek =
        Math.abs(drift) > hardDriftLimit &&
        now - st.lastHardSeekAt >= hardSeekCooldownMs &&
        (!inStartupGrace || severeDrift) &&
        (isFastBurst || player.readyState >= 3 || severeDrift);

      if (canHardSeek) {
        st.lastHardSeekAt = now;
        player.currentTime = clampSeekSecForPlayer(
          player,
          targetSrcSec + (isFastBurst ? 0 : 0.08 * absRate)
        );
        if (Math.abs(player.playbackRate - absRate) > 0.002) {
          player.playbackRate = absRate;
          player.preservesPitch = true;
        }
      } else if (Math.abs(drift) > 0.06) {
        const targetRate = Math.max(0.25, Math.min(8, absRate * Math.max(0.85, Math.min(1.18, 1 - drift * 0.6))));
        if (Math.abs(player.playbackRate - targetRate) > 0.002) {
          player.playbackRate = targetRate;
          player.preservesPitch = true;
        }
      } else if (Math.abs(player.playbackRate - absRate) > 0.002) {
        player.playbackRate = absRate;
        player.preservesPitch = true;
      }

      if (
        !isFastBurst &&
        player.readyState < 3 &&
        st.lastProgressAt > 0 &&
        now - st.lastProgressAt > 1800 &&
        now - st.lastHardSeekAt >= 1800
      ) {
        st.lastHardSeekAt = now;
        st.lastProgressAt = now;
        player.currentTime = clampSeekSecForPlayer(player, targetSrcSec + 0.05);
      }
    }
  }

  function updateMasterPlaybackLoop() {
    if (!state.isPlaying || !state.project) return;

    const totalFrames = getTotalProjectFrames();
    const totalSec = totalFrames / FPS;
    const elapsedSincePlay = state.audioCtx.currentTime - state.playStartAudioTime;
    const timelineSec = state.playStartTimelineSec + elapsedSincePlay;

    if (totalFrames === 0 || timelineSec >= totalSec) {
      state.playheadFrame = Math.max(0, totalFrames);
      clearBlendAndOverlay();
      updatePlayheadUI(true);
      stopPlayback();
      return;
    }

    if (state.lastAudioPoolSyncSec === null || Math.abs(timelineSec - state.lastAudioPoolSyncSec) >= 0.75) {
      syncAudioPool(timelineSec);
    }

    const frame = Math.min(Math.max(0, totalFrames - 1), Math.floor(timelineSec * FPS));
    state.playheadFrame = frame;
    if (!state.fullscreenActive) {
      updatePlayheadUI();
    }

    const fadeInfo = getActiveFadeOverlayAtFrame(frame);
    applyFadeOverlay(fadeInfo);
    applyVideoFiltersOverlay(getActiveVideoFiltersAtFrame(frame, timelineSec));
    renderTextOverlaysAtTime(timelineSec);

    const bridgeInfo = getActiveAiMorphAtFrame(frame, timelineSec);
    const slideInfo = bridgeInfo ? null : getActiveSlideAtFrame(frame, timelineSec);
    const speedInfo = bridgeInfo || slideInfo ? null : getActiveSpeedBurstAtFrame(frame, timelineSec);
    const transInfo = bridgeInfo || slideInfo || speedInfo ? null : getActiveTransformAtFrame(frame);

    // 1. Track 1 Dual-Player Gap-Free Video Sync & Transitions
    if (bridgeInfo) {
      renderAiMorphPreview(bridgeInfo, true);
    } else if (slideInfo) {
      hideBridgePreviewCanvas();
      if (el.previewStage) el.previewStage.style.background = '';
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      const { clipA, clipB, type, progress } = slideInfo;
      const srcA = getSourceById(clipA.sourceId);
      const srcB = getSourceById(clipB.sourceId);
      const { slotA, slotB } = getSlotPairForTransform(clipA);
      const playerA = setVideoSlotSource(slotA, clipA);
      const playerB = setVideoSlotSource(slotB, clipB);

      playerA.classList.add('active', 'sliding');
      playerA.classList.remove('blending', 'preloading');
      playerB.classList.add('active', 'sliding');
      playerB.classList.remove('blending', 'preloading');

      applyOverlapTransitionPreview(slotA, slotB, clipA, clipB, type, progress);

      const elapsedA = Math.max(0, timelineSec - (clipA.timelineStartFrame || 0) / FPS);
      const elapsedB = Math.max(0, timelineSec - (clipB.timelineStartFrame || 0) / FPS);
      syncSlotDuringPlayback(slotA, clipA, elapsedA, { gainScale: 1 - progress });
      syncSlotDuringPlayback(slotB, clipB, elapsedB, { gainScale: progress });

      setPreviewClipBadge(`${srcA?.name || 'Clip A'} ⇄ ${srcB?.name || 'Clip B'} • ${getTransitionDisplayLabel(type)}`);
      if (state.lastRenderedColorClipId !== clipA.id) renderColorGradingPanel();
    } else if (speedInfo) {
      hideBridgePreviewCanvas();
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      if (el.previewStage) el.previewStage.style.background = '';
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      const { clip, nextClip, nextOffsetFrames, offsetFrames, type, rateMultiplier } = speedInfo;
      const src = getSourceById(clip.sourceId);
      const { slotA: activeSlot, slotB: nextSlot } = getSlotPairForTransform(clip);
      const activePlayer = setVideoSlotSource(activeSlot, clip);
      activePlayer.classList.add('active');
      activePlayer.classList.remove('blending', 'sliding', 'preloading');
      if (nextClip) {
        preloadVideoSlot(nextSlot, nextClip, getSourceSecForClipOffset(nextClip, nextOffsetFrames || 0), true);
      } else {
        const nextPlayer = setVideoSlotSource(nextSlot, null);
        if (nextPlayer) {
          nextPlayer.classList.remove('active', 'blending', 'sliding', 'preloading');
          if (!nextPlayer.paused) nextPlayer.pause();
          nextPlayer.muted = true;
          setSlotVideoGain(nextSlot, 0, 0.008);
        }
      }

      applyVideoSlotMirror(activeSlot, clip, '', 'blur(1.25px)');
      const targetSrcSec = getSourceSecForClipOffset(clip, offsetFrames);
      syncSlotDuringPlayback(activeSlot, clip, offsetFrames / FPS, {
        rateMultiplier,
        forceMute: true,
        explicitTargetSrcSec: targetSrcSec,
      });

      const burstLabel = type === 'fast_backward' ? '4× Fast Backward' : '4× Fast Forward';
      setPreviewClipBadge(`${src?.name || 'Clip'} • ${burstLabel}`);
      if (state.lastRenderedColorClipId !== clip.id) renderColorGradingPanel();
    } else if (transInfo) {
      hideBridgePreviewCanvas();
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      if (el.previewStage) el.previewStage.style.background = '';
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      // Transform 1-frame 50/50 blend: render A (opacity: 1) + B (opacity: 0.5) simultaneously
      const { clipA, clipB } = transInfo;
      const srcA = getSourceById(clipA.sourceId);
      const srcB = getSourceById(clipB.sourceId);
      const { slotA, slotB } = getSlotPairForTransform(clipA);
      const playerA = setVideoSlotSource(slotA, clipA);
      const playerB = setVideoSlotSource(slotB, clipB);

      playerA.classList.add('active');
      playerA.classList.remove('blending', 'sliding', 'preloading');
      playerB.classList.remove('active', 'sliding', 'preloading');
      playerB.classList.add('blending');
      applyVideoSlotMirror(slotA, clipA, '', '');
      applyVideoSlotMirror(slotB, clipB, '', '');

      const entrySecB = getClipEntrySrcSec(clipB);
      if (!playerB.paused) playerB.pause();
      playerB.muted = true;
      if (!playerB.seeking && playerB.readyState >= 1 && Math.abs(playerB.currentTime - entrySecB) > 0.01) {
        playerB.currentTime = entrySecB;
      }

      const speedA = Number(clipA.speed) > 0 ? Number(clipA.speed) : 1;
      const targetSecA = getSourceSecForClipFrame(clipA, frame);
      const clipARevStream = isClipUsingReversedStream(clipA);
      if (clipA.reversed && !clipARevStream) {
        if (!playerA.paused) playerA.pause();
        if (!playerA.seeking && playerA.readyState >= 1 && Math.abs(playerA.currentTime - targetSecA) >= 0.5 / FPS) {
          playerA.currentTime = targetSecA;
        }
      } else {
        playerA.playbackRate = speedA;
        if (playerA.paused && playerA.readyState >= 2 && !state.slotState[slotA].playPending) {
          playerA.play().catch(() => {});
        }
      }

      setSlotVideoGain(slotB, 0, 0.008);
      if (isVideoEmbeddedAudioSuppressed(clipA)) playerA.muted = true;
      if (!srcA || !srcA.hasAudio || (clipA.reversed && !clipARevStream) || isVideoEmbeddedAudioSuppressed(clipA)) {
        setSlotVideoGain(slotA, 0, 0.01);
      }

      setPreviewClipBadge(`${srcA?.name || 'Clip A'} ⟷ ${srcB?.name || 'Clip B'} • 50/50 Transform`);
    } else if (fadeInfo && fadeInfo.isCenter) {
      hideBridgePreviewCanvas();
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      if (el.previewStage) el.previewStage.style.background = '';
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      el.videoPlayerA.classList.remove('blending', 'sliding', 'preloading');
      el.videoPlayerB.classList.remove('blending', 'sliding', 'preloading');
      setSlotVideoGain('A', 0, 0.008);
      setSlotVideoGain('B', 0, 0.008);
      el.videoPlayerA.pause();
      el.videoPlayerB.pause();

      // Keep incoming clip pre-parked and paused for next frame
      const nextSlot = state.activeVideoSlot === 'A' ? 'B' : 'A';
      const nextStartSrc = getClipEntrySrcSec(fadeInfo.clipB);
      preloadVideoSlot(nextSlot, fadeInfo.clipB, nextStartSrc, true);

      setPreviewClipBadge(fadeInfo.color === '#FFFFFF' ? 'Fade White (Center)' : 'Fade Black (Center)');
    } else {
      hideBridgePreviewCanvas();
      clearSlotTransitionVisuals('A');
      clearSlotTransitionVisuals('B');
      el.videoPlayerA.classList.remove('blending', 'sliding');
      el.videoPlayerB.classList.remove('blending', 'sliding');

      const { active, next } = getTrack1ClipAtTime(timelineSec);
      if (active) {
        if (el.previewStage) el.previewStage.style.background = '';
        const { clip, startSec } = active;
        const src = getSourceById(clip.sourceId);
        const currentActiveSlot = state.activeVideoSlot;
        const inactiveSlot = currentActiveSlot === 'A' ? 'B' : 'A';
        const nowMs = performance.now();
        let playingSlot = currentActiveSlot;
        let syncedPlayingSlot = false;
        let waitingForSwap = false;

        if (state.slotState[currentActiveSlot].clipId !== clip.id) {
          const curPlayer = currentActiveSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;
          const actSt = state.slotState[currentActiveSlot];
          if (!actSt.sourceId && state.slotState[inactiveSlot].clipId !== clip.id) {
            state.pendingSwapClipId = null;
            state.pendingSwapSince = 0;
            curPlayer.classList.remove('preloading');
            setVideoSlotSource(currentActiveSlot, clip);
            state.slotState[currentActiveSlot].activatedAt = nowMs;
            applyVideoSlotMirror(currentActiveSlot, clip, '', '');
            playingSlot = currentActiveSlot;
          } else {
            if (state.pendingSwapClipId !== clip.id) {
              state.pendingSwapClipId = clip.id;
              state.pendingSwapSince = nowMs;
            }
            if (!curPlayer.paused) curPlayer.pause();
            curPlayer.muted = true;
            setSlotVideoGain(currentActiveSlot, 0, 0.008);

            const inPlayer = setVideoSlotSource(inactiveSlot, clip);
            applyVideoSlotMirror(inactiveSlot, clip, '', '');
            inPlayer.classList.add('preloading');

            const elapsedInClip = Math.max(0, timelineSec - startSec);
            syncSlotDuringPlayback(inactiveSlot, clip, elapsedInClip);
            syncedPlayingSlot = true;

            const readyToShow = isSlotFrameReady(inactiveSlot, inPlayer);
            const timedOut = nowMs - state.pendingSwapSince >= 1500;
            if (readyToShow || timedOut) {
              state.pendingSwapClipId = null;
              state.pendingSwapSince = 0;
              state.slotState[inactiveSlot].activatedAt = nowMs;
              swapActiveVideoSlot(inactiveSlot);
              playingSlot = inactiveSlot;
            } else {
              waitingForSwap = true;
              playingSlot = inactiveSlot;
            }
          }
        } else {
          state.pendingSwapClipId = null;
          state.pendingSwapSince = 0;
          swapActiveVideoSlot(currentActiveSlot);
          setVideoSlotSource(currentActiveSlot, clip);
          applyVideoSlotMirror(currentActiveSlot, clip, '', '');
          playingSlot = currentActiveSlot;
        }

        const standbySlot = playingSlot === 'A' ? 'B' : 'A';
        setSlotVideoGain(standbySlot, 0, 0.008);

        const elapsedInClip = Math.max(0, timelineSec - startSec);
        if (!syncedPlayingSlot) {
          syncSlotDuringPlayback(playingSlot, clip, elapsedInClip);
        }

        if (!waitingForSwap) {
          const activeEl = playingSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;
          const remainingToNextSec = next ? next.entrySec - timelineSec : Infinity;
          if (next && next.clip && (remainingToNextSec <= 6.0 || (elapsedInClip >= 0.4 && activeEl.readyState >= 3))) {
            const nextStartSrc = getClipEntrySrcSec(next.clip);
            preloadVideoSlot(standbySlot, next.clip, nextStartSrc, remainingToNextSec <= 1.0);
          } else if (!next || !next.clip) {
            setVideoSlotSource(standbySlot, null);
          }
        }

        if (src) {
          setPreviewClipBadge(formatClipBadgeText(clip, src));
        }
        if (state.lastRenderedColorClipId !== clip.id) {
          renderColorGradingPanel();
        }
        renderActiveLutPreviewFrame(clip);
      } else {
        showBlackScreenPreview();
      }
    }

    // 2. Windowed Audio Node Pool Sync (honoring per-track, per-clip & FF dip mute)
    const audioNow = state.audioCtx.currentTime;
    const mutedMap = state.project.trackMuted || {};
    for (const tk of AUDIO_TRACK_KEYS) {
      const trackIsMuted = Boolean(mutedMap[tk]);
      for (const clip of state.project.tracks[tk] || []) {
        const entry = state.audioNodePool.get(clip.id);
        if (!entry) continue;
        const startSec = (clip.timelineStartFrame || 0) / FPS;
        const durSec = getClipDurationFrames(clip, tk) / FPS;
        const endSec = startSec + durSec;
        const { audioEl, gainNode } = entry;
        const ffBounds = tk === 'track0' && clip.linkedVideoClipId ? getClipAudioFastForwardBounds(clip.linkedVideoClipId) : null;
        const elapsedFrames = (timelineSec - startSec) * FPS;
        const dippedByFF = Boolean(
          ffBounds && (elapsedFrames < ffBounds.muteBeforeFrame || elapsedFrames >= ffBounds.muteAfterFrame)
        );
        const isClipMuted = trackIsMuted || Boolean(clip.muted) || dippedByFF;
        const clipSpeed = Number(clip.speed) > 0 ? Number(clip.speed) : 1;
        const mirrored = Boolean(clip.mirrored);
        if (entry.lastMirrored !== mirrored) {
          entry.lastMirrored = mirrored;
          entry.normalGain.gain.setTargetAtTime(mirrored ? 0 : 1, audioNow, 0.005);
          entry.swapGain.gain.setTargetAtTime(mirrored ? 1 : 0, audioNow, 0.005);
        }

        if (!isClipMuted && timelineSec >= startSec && timelineSec < endSec) {
          const elapsedInClip = timelineSec - startSec;
          const g = computeEnvelopeGain(clip, elapsedInClip, durSec);
          if (Math.abs(g - entry.lastGain) > 0.002) {
            entry.lastGain = g;
            gainNode.gain.setTargetAtTime(g, audioNow, 0.015);
          }
          if (clip.reversed) {
            if (!audioEl.paused) audioEl.pause();
            const revBuf = state.reversedAudioBuffers.get(clip.sourceId);
            if (!revBuf) {
              ensureReversedAudioBuffer(clip.sourceId);
            } else {
              const srcSec = clip.outFrame / FPS - elapsedInClip * clipSpeed;
              const revOffset = Math.max(0, Math.min(revBuf.duration - 0.005, revBuf.duration - srcSec));
              const remainingSrcSec = Math.max(0.01, (clip.outFrame - clip.inFrame) / FPS - elapsedInClip * clipSpeed);
              const active = state.reversedActiveSources.get(clip.id);
              const predicted = active
                ? active.startedRevOffset + (audioNow - active.startedAudioCtxTime) * active.speed
                : 0;
              if (
                !active ||
                active.sourceId !== clip.sourceId ||
                Math.abs(active.speed - clipSpeed) > 0.001 ||
                Math.abs(predicted - revOffset) > 0.08
              ) {
                stopReversedAudioSource(clip.id);
                const bufSrc = state.audioCtx.createBufferSource();
                bufSrc.buffer = revBuf;
                bufSrc.playbackRate.value = clipSpeed;
                bufSrc.connect(entry.normalGain);
                bufSrc.connect(entry.upmix);
                bufSrc.start(audioNow, revOffset, Math.min(revBuf.duration - revOffset, remainingSrcSec));
                const rec = {
                  node: bufSrc,
                  sourceId: clip.sourceId,
                  startedAudioCtxTime: audioNow,
                  startedRevOffset: revOffset,
                  speed: clipSpeed,
                };
                bufSrc.onended = () => {
                  if (state.reversedActiveSources.get(clip.id) === rec) {
                    state.reversedActiveSources.delete(clip.id);
                  }
                };
                state.reversedActiveSources.set(clip.id, rec);
              }
            }
          } else {
            stopReversedAudioSource(clip.id);
            const targetSrcSec = clip.inFrame / FPS + elapsedInClip * clipSpeed;
            if (Math.abs(entry.lastPlaybackRate - clipSpeed) > 0.002) {
              entry.lastPlaybackRate = clipSpeed;
              audioEl.playbackRate = clipSpeed;
              audioEl.preservesPitch = true;
            }
            if (audioEl.paused && audioEl.readyState >= 2) {
              if (Math.abs(audioEl.currentTime - targetSrcSec) > 0.05) {
                audioEl.currentTime = targetSrcSec;
              }
              audioEl.play().catch(() => {});
            } else if (!audioEl.paused && !audioEl.seeking && Math.abs(audioEl.currentTime - targetSrcSec) > 0.15) {
              audioEl.currentTime = targetSrcSec;
            }
          }
        } else {
          if (!audioEl.paused) audioEl.pause();
          stopReversedAudioSource(clip.id);
          if (Math.abs(entry.lastGain) > 0.002) {
            entry.lastGain = 0;
            gainNode.gain.setTargetAtTime(0, audioNow, 0.01);
          }
        }
      }
    }

    drawVuMeter();
    state.rafId = requestAnimationFrame(updateMasterPlaybackLoop);
  }

  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function isPreviewFullscreen() {
    return Boolean(el.previewFullscreenContainer && getFullscreenElement() === el.previewFullscreenContainer);
  }

  function updateFullscreenHudPlayIcon() {
    const activePlaying = state.isPlaying || state.sourcePreviewPlaying;
    if (el.fsPlayPauseIcon) {
      el.fsPlayPauseIcon.textContent = activePlaying ? 'pause' : 'play_arrow';
    }
    if (el.fsPlayPauseLabel) {
      el.fsPlayPauseLabel.textContent = activePlaying ? 'Pause' : 'Play';
    }
  }

  function showFullscreenHudTemporarily() {
    if (!el.fullscreenHud) return;
    el.fullscreenHud.classList.remove('hud-idle');
    if (state.fullscreenHudTimer) {
      clearTimeout(state.fullscreenHudTimer);
      state.fullscreenHudTimer = null;
    }
    const activePlaying = state.isPlaying || state.sourcePreviewPlaying;
    if (state.fullscreenActive && activePlaying) {
      state.fullscreenHudTimer = setTimeout(() => {
        if (state.fullscreenActive && (state.isPlaying || state.sourcePreviewPlaying) && el.fullscreenHud) {
          el.fullscreenHud.classList.add('hud-idle');
        }
      }, 2000);
    }
  }

  function syncFullscreenUI() {
    const active = isPreviewFullscreen();
    state.fullscreenActive = active;
    document.body.classList.toggle('is-fullscreen', active);
    if (el.fullscreenHud) {
      el.fullscreenHud.classList.toggle('hidden', !active);
    }
    updateFullscreenHudPlayIcon();
    if (active) {
      showFullscreenHudTemporarily();
    } else {
      if (state.fullscreenHudTimer) {
        clearTimeout(state.fullscreenHudTimer);
        state.fullscreenHudTimer = null;
        el.fullscreenHud?.classList.remove('hud-idle');
      }
      updatePlayheadUI(true);
    }
  }

  async function enterPreviewFullscreen() {
    exitExpandedPreviewMode();
    const container = el.previewFullscreenContainer;
    if (!container) return;
    try {
      if (container.requestFullscreen) {
        await container.requestFullscreen();
      } else if (container.webkitRequestFullscreen) {
        container.webkitRequestFullscreen();
      }
    } catch (err) {
      showToast(`Unable to enter full screen: ${err.message}`, 'warn');
    }
  }

  async function exitPreviewFullscreen() {
    if (!getFullscreenElement()) return;
    try {
      if (document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch {
      // Ignore fullscreen exit errors
    }
  }

  async function triggerAppUpdate() {
    if (
      !window.confirm(
        'Pull the latest gCut update from GitHub and restart? Current edits will be saved before restarting.'
      )
    ) {
      return;
    }

    if (el.updateAppBtn) el.updateAppBtn.disabled = true;
    try {
      if (state.project) {
        await flushProjectSaveNow();
      }
      if (el.updateOverlayTitle) {
        el.updateOverlayTitle.textContent = 'Updating gCut and restarting...';
      }
      if (el.updateOverlaySub) {
        el.updateOverlaySub.textContent =
          'Pulling latest version from GitHub and waiting for server relaunch...';
      }
      el.updateOverlay?.classList.remove('hidden');

      await apiJson('/api/system/update', { method: 'POST' });

      // Wait briefly for shutdown, then poll /api/health every 1 second until server returns
      await new Promise((r) => setTimeout(r, 1000));
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline) {
        try {
          const res = await fetch('/api/health', { cache: 'no-store' });
          if (res.ok) {
            const payload = await res.json().catch(() => null);
            if (payload && payload.ok) {
              if (el.updateOverlayTitle) {
                el.updateOverlayTitle.textContent = 'Update complete! Reloading gCut...';
              }
              window.location.reload();
              return;
            }
          }
        } catch {
          // Server is restarting; keep polling every 1 second
        }
        await new Promise((r) => setTimeout(r, 1000));
      }

      if (el.updateOverlayTitle) {
        el.updateOverlayTitle.textContent = 'Server is taking longer than expected...';
      }
      if (el.updateOverlaySub) {
        el.updateOverlaySub.textContent =
          'Please refresh the page manually or check /tmp/gcut_update.log.';
      }
      if (el.updateAppBtn) el.updateAppBtn.disabled = false;
    } catch (err) {
      el.updateOverlay?.classList.add('hidden');
      if (el.updateAppBtn) el.updateAppBtn.disabled = false;
      showToast(`Update failed: ${err.message}`, 'error');
    }
  }

  function renderVersionUI() {
    const ver = String(state.appVersion || '1.8.2').replace(/^v/i, '');
    if (el.appVersionBtn) {
      el.appVersionBtn.textContent = `v${ver}`;
      el.appVersionBtn.title = `gCut v${ver} — View Version Changelog`;
    }
    if (el.changelogCurrentPill) {
      el.changelogCurrentPill.textContent = `v${ver}`;
    }
  }

  // -------------------------------------------------------------------------
  // Mastering Tools Setup (Zero-Console Registration & Terminal Fallback)
  // -------------------------------------------------------------------------
  function shellSingleQuote(val) {
    return `'${String(val ?? '').replace(/'/g, "'\\''")}'`;
  }

  function buildToolFallbackCommand(toolId, fileName, hostHw, localToolsDir = './local_tools') {
    const safeToolId = String(toolId || 'ffmpeg').replace(/[^a-zA-Z0-9_-]/g, '') || 'ffmpeg';
    const cleanFile = String(fileName || '').trim() || '<downloaded-file>';
    const baseDir = String(localToolsDir || './local_tools').trim() || './local_tools';
    const binDirQ = shellSingleQuote(`${baseDir}/bin`);
    const appsDirQ = shellSingleQuote(`${baseDir}/apps`);
    const isPlugin = safeToolId === 'vst3_dir' || safeToolId === 'au_dir';
    const pluginSub = safeToolId === 'vst3_dir' ? 'vst3' : 'au';
    const pluginDestQ = shellSingleQuote(`${baseDir}/plugins/${pluginSub}`);
    const srcExpr = cleanFile.startsWith('/')
      ? shellSingleQuote(cleanFile)
      : cleanFile.startsWith('~/')
        ? `"$HOME/"${shellSingleQuote(cleanFile.slice(2))}`
        : `"$HOME/Downloads/"${shellSingleQuote(cleanFile)}`;
    const leaf = cleanFile.split(/[/\\]/).pop() || cleanFile;
    const low = leaf.toLowerCase();
    const archTag = (hostHw && hostHw.arch) ? String(hostHw.arch).replace(/[^a-zA-Z0-9_-]/g, '') : 'arm64';
    const targetBinName = safeToolId === 'ffmpeg' || safeToolId === 'ffprobe'
      ? safeToolId
      : leaf.replace(/\.(zip|7z|tar\.gz|tgz|tar\.xz|tar\.bz2|tar|dmg)$/i, '') || safeToolId;
    const header = `# macOS (${archTag}) manual install for ${safeToolId} — click "Re-verify Tool" in gCut afterward`;
    const binFileQ = shellSingleQuote(`${baseDir}/bin/${targetBinName}`);
    const appDestQ = shellSingleQuote(`${baseDir}/apps/${leaf}`);
    const pluginFileDestQ = shellSingleQuote(`${baseDir}/plugins/${pluginSub}/${leaf}`);
    const bundleDestQ = isPlugin ? pluginDestQ : appsDirQ;

    if (low.endsWith('.zip')) {
      return `${header}\nmkdir -p ${binDirQ} ${appsDirQ} ${pluginDestQ}\nTMP_EXT=$(mktemp -d) && ditto -xk ${srcExpr} "$TMP_EXT"\nxattr -cr "$TMP_EXT"\nfind "$TMP_EXT" -type f -perm +111 ! -name ".*" -exec cp {} ${binDirQ}/ \\;\nchmod +x ${binDirQ}/* 2>/dev/null || true\nrm -rf "$TMP_EXT"`;
    }
    if (low.endsWith('.7z')) {
      return `${header}\nmkdir -p ${binDirQ} ${appsDirQ}\nTMP_EXT=$(mktemp -d)\nif command -v 7zz >/dev/null 2>&1; then 7zz x -y -o"$TMP_EXT" ${srcExpr}; elif command -v 7z >/dev/null 2>&1; then 7z x -y -o"$TMP_EXT" ${srcExpr}; else unar -o "$TMP_EXT" ${srcExpr}; fi\nxattr -cr "$TMP_EXT"\nfind "$TMP_EXT" -type f -perm +111 ! -name ".*" -exec cp {} ${binDirQ}/ \\;\nchmod +x ${binDirQ}/* 2>/dev/null || true\nrm -rf "$TMP_EXT"`;
    }
    if (/\.(tar\.gz|tgz|tar\.xz|tar\.bz2|tar)$/i.test(low)) {
      return `${header}\nmkdir -p ${binDirQ}\nTMP_EXT=$(mktemp -d) && tar -xf ${srcExpr} -C "$TMP_EXT"\nxattr -cr "$TMP_EXT"\nfind "$TMP_EXT" -type f -perm +111 ! -name ".*" -exec cp {} ${binDirQ}/ \\;\nchmod +x ${binDirQ}/* 2>/dev/null || true\nrm -rf "$TMP_EXT"`;
    }
    if (low.endsWith('.dmg')) {
      return `${header}\nmkdir -p ${binDirQ} ${appsDirQ} ${pluginDestQ}\nMNT=$(hdiutil attach -nobrowse -readonly ${srcExpr} | grep -o '/Volumes/.*' | head -n 1)\nditto "$MNT" ${bundleDestQ}\nhdiutil detach "$MNT" -force\nxattr -cr ${bundleDestQ}`;
    }
    if (low.endsWith('.app')) {
      return `${header}\nmkdir -p ${appsDirQ}\nditto ${srcExpr} ${appDestQ}\nxattr -cr ${appDestQ}`;
    }
    if (low.endsWith('.vst3') || low.endsWith('.component')) {
      return `${header}\nmkdir -p ${pluginDestQ}\nditto ${srcExpr} ${pluginFileDestQ}\nxattr -cr ${pluginFileDestQ}`;
    }
    return `${header}\nmkdir -p ${binDirQ}\ncp ${srcExpr} ${binFileQ}\nxattr -cr ${binFileQ}\nchmod +x ${binFileQ}`;
  }

  function buildToolsInstallBashScript(options, hostHw, localToolsDir = './local_tools') {
    const opts = options && typeof options === 'object' ? options : {};
    const mode = String(opts.mode || 'brew').trim().toLowerCase() === 'static' ? 'static' : 'brew';
    const wantFfmpeg = Boolean(opts.ffmpeg);
    const wantDemucs = Boolean(opts.demucs);
    const wantMatchering = Boolean(opts.matchering);
    const wantRife = Boolean(opts.rife);
    const wantPlugins = Boolean(opts.plugins);
    const wantRealesrgan = Boolean(opts.realesrgan);
    const wantRealcugan = Boolean(opts.realcugan);
    const wantWaifu2x = Boolean(opts.waifu2x);
    const wantMpv = Boolean(opts.mpv);
    const rawLocalDir = String(localToolsDir || './local_tools').trim() || './local_tools';
    const safeDirQ = shellSingleQuote(rawLocalDir);
    const detectedArch = (hostHw && hostHw.arch) ? String(hostHw.arch).replace(/[^a-zA-Z0-9_-]/g, '') : 'auto';

    if (!wantFfmpeg && !wantDemucs && !wantMatchering && !wantRife && !wantPlugins && !wantRealesrgan && !wantRealcugan && !wantWaifu2x && !wantMpv) {
      return [
        '#!/usr/bin/env bash',
        '# Select at least one tool checkbox above to generate a macOS setup script.',
      ].join('\n');
    }

    const lines = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      '',
      `# gCut Mastering Tools Auto-Installer (${mode === 'brew' ? 'Homebrew/Hybrid + Python 3.11 venv' : 'Static curl + Python 3.11 venv'}, detected host: ${detectedArch})`,
      'if [ "$(id -u)" -eq 0 ]; then',
      '  echo "ERROR: Do not run this script with sudo or as root (Homebrew rejects root)."',
      '  echo "Run it as your normal macOS user:  bash \\"$0\\""',
      '  exit 1',
      'fi',
      '',
      'ARCH="$(uname -m)"',
      `LOCAL_TOOLS_DIR=${safeDirQ}`,
      'mkdir -p "$LOCAL_TOOLS_DIR/bin"',
      'echo "Host macOS architecture: $ARCH | Installing into: $LOCAL_TOOLS_DIR"',
      '',
    ];

    if (wantFfmpeg) {
      lines.push(
        'install_static_ffmpeg() {',
        '  TMP_FF=$(mktemp -d)',
        '  if [ "$ARCH" = "arm64" ]; then',
        '    FFMPEG_URL="https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip"',
        '    FFPROBE_URL="https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip"',
        '  else',
        '    FFMPEG_URL="https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip"',
        '    FFPROBE_URL="https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffprobe.zip"',
        '  fi',
        '  rm -f "$LOCAL_TOOLS_DIR/bin/ffmpeg" "$LOCAL_TOOLS_DIR/bin/ffprobe"',
        '  curl -fSL "$FFMPEG_URL" -o "$TMP_FF/ffmpeg.zip"',
        '  ditto -xk "$TMP_FF/ffmpeg.zip" "$TMP_FF/ff"',
        '  find "$TMP_FF/ff" -type f -name "ffmpeg" -exec cp {} "$LOCAL_TOOLS_DIR/bin/ffmpeg" \\;',
        '  curl -fSL "$FFPROBE_URL" -o "$TMP_FF/ffprobe.zip"',
        '  ditto -xk "$TMP_FF/ffprobe.zip" "$TMP_FF/fp"',
        '  find "$TMP_FF/fp" -type f -name "ffprobe" -exec cp {} "$LOCAL_TOOLS_DIR/bin/ffprobe" \\;',
        '  chmod +x "$LOCAL_TOOLS_DIR/bin/ffmpeg" "$LOCAL_TOOLS_DIR/bin/ffprobe"',
        '  xattr -cr "$LOCAL_TOOLS_DIR/bin/ffmpeg" "$LOCAL_TOOLS_DIR/bin/ffprobe" 2>/dev/null || true',
        '  rm -rf "$TMP_FF"',
        '}',
        '',
        'EXISTING_FF="$(command -v ffmpeg 2>/dev/null || true)"',
        'if [ -z "$EXISTING_FF" ] && [ -x /opt/homebrew/bin/ffmpeg ]; then EXISTING_FF="/opt/homebrew/bin/ffmpeg"; fi',
        'if [ -z "$EXISTING_FF" ] && [ -x /usr/local/bin/ffmpeg ]; then EXISTING_FF="/usr/local/bin/ffmpeg"; fi',
        'EXISTING_FP="$(command -v ffprobe 2>/dev/null || true)"',
        'if [ -z "$EXISTING_FP" ] && [ -x /opt/homebrew/bin/ffprobe ]; then EXISTING_FP="/opt/homebrew/bin/ffprobe"; fi',
        'if [ -z "$EXISTING_FP" ] && [ -x /usr/local/bin/ffprobe ]; then EXISTING_FP="/usr/local/bin/ffprobe"; fi',
        ''
      );
      if (mode === 'brew') {
        lines.push(
          '# --- 1. FFmpeg & FFprobe (Reuse Existing -> Homebrew arm64 / Static Intel fallback) ---',
          'if ! command -v brew >/dev/null 2>&1; then',
          '  if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; fi',
          '  if [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi',
          'fi',
          'if [ -x "$LOCAL_TOOLS_DIR/bin/ffmpeg" ] && [ -x "$LOCAL_TOOLS_DIR/bin/ffprobe" ]; then',
          '  echo "Using existing FFmpeg & FFprobe in $LOCAL_TOOLS_DIR/bin"',
          'elif [ -n "$EXISTING_FF" ] && [ -n "$EXISTING_FP" ]; then',
          '  echo "Linking existing system FFmpeg ($EXISTING_FF) & FFprobe ($EXISTING_FP)..."',
          '  if [ "$EXISTING_FF" != "$LOCAL_TOOLS_DIR/bin/ffmpeg" ]; then ln -sf "$EXISTING_FF" "$LOCAL_TOOLS_DIR/bin/ffmpeg"; fi',
          '  if [ "$EXISTING_FP" != "$LOCAL_TOOLS_DIR/bin/ffprobe" ]; then ln -sf "$EXISTING_FP" "$LOCAL_TOOLS_DIR/bin/ffprobe"; fi',
          'elif [ "$ARCH" = "x86_64" ]; then',
          '  echo "Intel macOS detected (Homebrew dropped Intel binary bottles) — downloading fast static FFmpeg & FFprobe..."',
          '  install_static_ffmpeg',
          'else',
          '  if ! command -v brew >/dev/null 2>&1; then',
          '    echo "Homebrew not found — installing official Homebrew..."',
          '    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
          '    if [ -x /opt/homebrew/bin/brew ]; then eval "$(/opt/homebrew/bin/brew shellenv)"; fi',
          '    if [ -x /usr/local/bin/brew ]; then eval "$(/usr/local/bin/brew shellenv)"; fi',
          '  fi',
          '  if HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install ffmpeg; then',
          '    BREW_PREFIX="$(brew --prefix)"',
          '    ln -sf "$BREW_PREFIX/bin/ffmpeg" "$LOCAL_TOOLS_DIR/bin/ffmpeg"',
          '    ln -sf "$BREW_PREFIX/bin/ffprobe" "$LOCAL_TOOLS_DIR/bin/ffprobe"',
          '  else',
          '    echo "Homebrew FFmpeg install failed — falling back to static FFmpeg & FFprobe..."',
          '    install_static_ffmpeg',
          '  fi',
          'fi',
          ''
        );
      } else {
        lines.push(
          '# --- 1. Static FFmpeg & FFprobe (Reuse Existing or No-Homebrew Download) ---',
          'if [ -x "$LOCAL_TOOLS_DIR/bin/ffmpeg" ] && [ -x "$LOCAL_TOOLS_DIR/bin/ffprobe" ]; then',
          '  echo "Using existing FFmpeg & FFprobe in $LOCAL_TOOLS_DIR/bin"',
          'elif [ -n "$EXISTING_FF" ] && [ -n "$EXISTING_FP" ]; then',
          '  echo "Linking existing system FFmpeg ($EXISTING_FF) & FFprobe ($EXISTING_FP)..."',
          '  if [ "$EXISTING_FF" != "$LOCAL_TOOLS_DIR/bin/ffmpeg" ]; then ln -sf "$EXISTING_FF" "$LOCAL_TOOLS_DIR/bin/ffmpeg"; fi',
          '  if [ "$EXISTING_FP" != "$LOCAL_TOOLS_DIR/bin/ffprobe" ]; then ln -sf "$EXISTING_FP" "$LOCAL_TOOLS_DIR/bin/ffprobe"; fi',
          'else',
          '  install_static_ffmpeg',
          'fi',
          ''
        );
      }
    }

    if (wantDemucs || wantMatchering) {
      lines.push(
        '# --- Isolated Python 3.11 Virtual Environment (PyTorch/Demucs require Python 3.10-3.11) ---',
        'if [ -x "$LOCAL_TOOLS_DIR/venv/bin/python" ]; then',
        '  if ! "$LOCAL_TOOLS_DIR/venv/bin/python" -c "import platform, sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 11) and platform.machine() == sys.argv[1] else 1)" "$ARCH" 2>/dev/null; then',
        '    echo "Removing incompatible venv (requires Python 3.10-3.11 matching $ARCH)..."',
        '    rm -rf "$LOCAL_TOOLS_DIR/venv"',
        '  fi',
        'elif [ -d "$LOCAL_TOOLS_DIR/venv" ]; then',
        '  rm -rf "$LOCAL_TOOLS_DIR/venv"',
        'fi',
        '',
        'if [ ! -d "$LOCAL_TOOLS_DIR/venv" ]; then',
        '  PYTHON_BIN=""',
        '  for PY_CAND in \\',
        '    python3.11 \\',
        '    /opt/homebrew/bin/python3.11 \\',
        '    /usr/local/bin/python3.11 \\',
        '    /Library/Frameworks/Python.framework/Versions/3.11/bin/python3.11 \\',
        '    python3.10 \\',
        '    /opt/homebrew/bin/python3.10 \\',
        '    /usr/local/bin/python3.10 \\',
        '    python3',
        '  do',
        '    if command -v "$PY_CAND" >/dev/null 2>&1; then',
        '      PY_PATH="$(command -v "$PY_CAND")"',
        '      if "$PY_PATH" -c "import platform, sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 11) and platform.machine() == sys.argv[1] else 1)" "$ARCH" 2>/dev/null; then',
        '        PYTHON_BIN="$PY_PATH"',
        '        break',
        '      fi',
        '    fi',
        '  done',
        '  if [ -n "$PYTHON_BIN" ]; then',
        '    echo "Creating Python venv with $PYTHON_BIN..."',
        '    "$PYTHON_BIN" -m venv "$LOCAL_TOOLS_DIR/venv"',
        '  else',
        '    echo "No local Python 3.10-3.11 found — downloading standalone Python 3.11 via Astral uv..."',
        '    UV_BIN="$(command -v uv 2>/dev/null || true)"',
        '    if [ -z "$UV_BIN" ] && [ -x "$LOCAL_TOOLS_DIR/uv-bin/uv" ]; then',
        '      UV_BIN="$LOCAL_TOOLS_DIR/uv-bin/uv"',
        '    fi',
        '    if [ -z "$UV_BIN" ]; then',
        '      mkdir -p "$LOCAL_TOOLS_DIR/uv-bin"',
        '      curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="$LOCAL_TOOLS_DIR/uv-bin" UV_NO_MODIFY_PATH=1 sh',
        '      UV_BIN="$LOCAL_TOOLS_DIR/uv-bin/uv"',
        '    fi',
        '    mkdir -p "$LOCAL_TOOLS_DIR/uv-python"',
        '    UV_PYTHON_INSTALL_DIR="$LOCAL_TOOLS_DIR/uv-python" "$UV_BIN" venv --seed --python 3.11 "$LOCAL_TOOLS_DIR/venv"',
        '  fi',
        'fi',
        '"$LOCAL_TOOLS_DIR/venv/bin/python" -m pip install --upgrade pip setuptools wheel',
        ''
      );
    }

    if (wantDemucs) {
      lines.push(
        '# --- Demucs Stem Separator (Intel x86_64: torch 2.0.1 + demucs 4.0.1 | Apple Silicon: torch 2.5.1 + demucs 4.1.0) ---',
        'if [ "$ARCH" = "x86_64" ]; then',
        '  "$LOCAL_TOOLS_DIR/venv/bin/python" -m pip install "numpy==1.26.4" "torch==2.0.1" "torchaudio==2.0.2" "soundfile>=0.12.1" "demucs==4.0.1"',
        'else',
        '  "$LOCAL_TOOLS_DIR/venv/bin/python" -m pip install "numpy==1.26.4" "torch==2.5.1" "torchaudio==2.5.1" "soundfile>=0.12.1" "demucs==4.1.0"',
        'fi',
        'ln -sf "$LOCAL_TOOLS_DIR/venv/bin/demucs" "$LOCAL_TOOLS_DIR/bin/demucs"',
        'chmod +x "$LOCAL_TOOLS_DIR/bin/demucs"',
        '"$LOCAL_TOOLS_DIR/venv/bin/python" -c "import sys, numpy, torch, torchaudio, demucs; print(\'Demucs ready — Python\', sys.version.split()[0], \'| torch\', torch.__version__, \'| numpy\', numpy.__version__)"',
        ''
      );
    }

    if (wantMatchering) {
      lines.push(
        '# --- Matchering Reference Mastering CLI Wrapper (pinned prebuilt wheels) ---',
        '"$LOCAL_TOOLS_DIR/venv/bin/python" -m pip install --only-binary=llvmlite,numba "numpy==1.26.4" "llvmlite==0.45.1" "numba==0.62.1" "soundfile>=0.12.1" matchering',
        'rm -f "$LOCAL_TOOLS_DIR/bin/matchering"',
        'cat > "$LOCAL_TOOLS_DIR/bin/matchering" <<EOF',
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'if [ "\\${1:-}" = "--help" ] || [ "\\${1:-}" = "-h" ]; then',
        '  echo "gCut Matchering CLI wrapper (target.wav reference.wav output.wav)"',
        '  exit 0',
        'fi',
        'if [ "\\$#" -lt 3 ]; then',
        '  echo "Usage: matchering <target.wav> <reference.wav> <output.wav>" >&2',
        '  exit 1',
        'fi',
        'exec "$LOCAL_TOOLS_DIR/venv/bin/python" -c "import sys, matchering as mg; mg.process(target=sys.argv[1], reference=sys.argv[2], results=[mg.pcm24(sys.argv[3])])" "\\$1" "\\$2" "\\$3"',
        'EOF',
        'chmod +x "$LOCAL_TOOLS_DIR/bin/matchering"',
        '"$LOCAL_TOOLS_DIR/venv/bin/python" -c "import matchering; print(\'Matchering ready\')"',
        ''
      );
    }

    if (wantRife) {
      lines.push(
        '# --- RIFE AI 48 fps Frame Interpolation (rife-ncnn-vulkan) ---',
        'TMP_RIFE=$(mktemp -d)',
        'RIFE_ZIP_URL=$(curl -fsSL "https://api.github.com/repos/nihui/rife-ncnn-vulkan/releases/latest" | python3 -c "import json,sys; data=json.load(sys.stdin); print(next((a[\'browser_download_url\'] for a in data.get(\'assets\',[]) if \'macos\' in a.get(\'name\',\'\').lower() and a.get(\'name\',\'\').lower().endswith(\'.zip\')), \'\'))")',
        'if [ -n "$RIFE_ZIP_URL" ]; then',
        '  curl -fSL "$RIFE_ZIP_URL" -o "$TMP_RIFE/rife.zip"',
        '  ditto -xk "$TMP_RIFE/rife.zip" "$TMP_RIFE/out"',
        '  rm -f "$LOCAL_TOOLS_DIR/bin/rife-ncnn-vulkan"',
        '  find "$TMP_RIFE/out" -type f -name "rife-ncnn-vulkan" -exec cp {} "$LOCAL_TOOLS_DIR/bin/rife-ncnn-vulkan" \\;',
        '  RIFE_MODEL=$(find "$TMP_RIFE/out" -type d -name "rife-v4.6" | head -n 1)',
        '  if [ -z "$RIFE_MODEL" ]; then RIFE_MODEL=$(find "$TMP_RIFE/out" -type d -name "rife*" | head -n 1); fi',
        '  if [ -n "$RIFE_MODEL" ]; then ditto "$RIFE_MODEL" "$LOCAL_TOOLS_DIR/bin/$(basename "$RIFE_MODEL")"; fi',
        '  chmod +x "$LOCAL_TOOLS_DIR/bin/rife-ncnn-vulkan" 2>/dev/null || true',
        'fi',
        'rm -rf "$TMP_RIFE"',
        ''
      );
    }

    if (wantPlugins) {
      lines.push(
        '# --- VST3 & Audio Units (.component) Plugin Folders ---',
        'mkdir -p "$LOCAL_TOOLS_DIR/plugins/vst3" "$LOCAL_TOOLS_DIR/plugins/au" "$HOME/Library/Audio/Plug-Ins/VST3" "$HOME/Library/Audio/Plug-Ins/Components"',
        ''
      );
    }

    if (wantRealesrgan) {
      lines.push(
        '# --- Real-ESRGAN 2K Upscaler (realesrgan-ncnn-vulkan) ---',
        'TMP_ESR=$(mktemp -d)',
        'ESR_URL=$(curl -fsSL "https://api.github.com/repos/xinntao/Real-ESRGAN/releases/latest" | python3 -c "import json,sys; d=json.load(sys.stdin); print(next((a[\'browser_download_url\'] for a in d.get(\'assets\',[]) if \'macos\' in a.get(\'name\',\'\').lower() and a.get(\'name\',\'\').lower().endswith(\'.zip\')), \'\'))")',
        'if [ -n "$ESR_URL" ]; then',
        '  curl -fSL "$ESR_URL" -o "$TMP_ESR/esr.zip" && ditto -xk "$TMP_ESR/esr.zip" "$TMP_ESR/out"',
        '  mkdir -p "$LOCAL_TOOLS_DIR/bin/realesrgan"',
        '  ESR_BIN=$(find "$TMP_ESR/out" -type f -name "realesrgan-ncnn-vulkan" | head -n 1)',
        '  if [ -n "$ESR_BIN" ]; then cp "$ESR_BIN" "$LOCAL_TOOLS_DIR/bin/realesrgan/" && chmod +x "$LOCAL_TOOLS_DIR/bin/realesrgan/realesrgan-ncnn-vulkan"; fi',
        '  ESR_MOD=$(find "$TMP_ESR/out" -type d -name "models" | head -n 1)',
        '  if [ -n "$ESR_MOD" ]; then ditto "$ESR_MOD" "$LOCAL_TOOLS_DIR/bin/realesrgan/models"; fi',
        'fi',
        'rm -rf "$TMP_ESR"',
        ''
      );
    }

    if (wantRealcugan) {
      lines.push(
        '# --- Real-CUGAN 2K Upscaler (realcugan-ncnn-vulkan) ---',
        'TMP_CUG=$(mktemp -d)',
        'CUG_URL=$(curl -fsSL "https://api.github.com/repos/nihui/realcugan-ncnn-vulkan/releases/latest" | python3 -c "import json,sys; d=json.load(sys.stdin); print(next((a[\'browser_download_url\'] for a in d.get(\'assets\',[]) if \'macos\' in a.get(\'name\',\'\').lower() and a.get(\'name\',\'\').lower().endswith(\'.zip\')), \'\'))")',
        'if [ -n "$CUG_URL" ]; then',
        '  curl -fSL "$CUG_URL" -o "$TMP_CUG/cug.zip" && ditto -xk "$TMP_CUG/cug.zip" "$TMP_CUG/out"',
        '  mkdir -p "$LOCAL_TOOLS_DIR/bin/realcugan"',
        '  CUG_BIN=$(find "$TMP_CUG/out" -type f -name "realcugan-ncnn-vulkan" | head -n 1)',
        '  if [ -n "$CUG_BIN" ]; then cp "$CUG_BIN" "$LOCAL_TOOLS_DIR/bin/realcugan/" && chmod +x "$LOCAL_TOOLS_DIR/bin/realcugan/realcugan-ncnn-vulkan"; fi',
        '  find "$TMP_CUG/out" -type d -name "models-*" -exec sh -c \'ditto "$1" "$2/$(basename "$1")"\' _ {} "$LOCAL_TOOLS_DIR/bin/realcugan" \\;',
        'fi',
        'rm -rf "$TMP_CUG"',
        ''
      );
    }

    if (wantWaifu2x) {
      lines.push(
        '# --- Waifu2x 2K Upscaler (waifu2x-ncnn-vulkan) ---',
        'TMP_W2X=$(mktemp -d)',
        'W2X_URL=$(curl -fsSL "https://api.github.com/repos/nihui/waifu2x-ncnn-vulkan/releases/latest" | python3 -c "import json,sys; d=json.load(sys.stdin); print(next((a[\'browser_download_url\'] for a in d.get(\'assets\',[]) if \'macos\' in a.get(\'name\',\'\').lower() and a.get(\'name\',\'\').lower().endswith(\'.zip\')), \'\'))")',
        'if [ -n "$W2X_URL" ]; then',
        '  curl -fSL "$W2X_URL" -o "$TMP_W2X/w2x.zip" && ditto -xk "$TMP_W2X/w2x.zip" "$TMP_W2X/out"',
        '  mkdir -p "$LOCAL_TOOLS_DIR/bin/waifu2x"',
        '  W2X_BIN=$(find "$TMP_W2X/out" -type f -name "waifu2x-ncnn-vulkan" | head -n 1)',
        '  if [ -n "$W2X_BIN" ]; then cp "$W2X_BIN" "$LOCAL_TOOLS_DIR/bin/waifu2x/" && chmod +x "$LOCAL_TOOLS_DIR/bin/waifu2x/waifu2x-ncnn-vulkan"; fi',
        '  find "$TMP_W2X/out" -type d -name "models-*" -exec sh -c \'ditto "$1" "$2/$(basename "$1")"\' _ {} "$LOCAL_TOOLS_DIR/bin/waifu2x" \\;',
        'fi',
        'rm -rf "$TMP_W2X"',
        ''
      );
    }

    if (wantMpv) {
      lines.push(
        '# --- mpv + GLSL Shaders (Anime4K / FSRCNNX) ---',
        'mkdir -p "$LOCAL_TOOLS_DIR/shaders"',
        'if command -v brew >/dev/null 2>&1; then',
        '  HOMEBREW_NO_AUTO_UPDATE=1 brew install mpv || true',
        'fi',
        ''
      );
    }

    lines.push(
      'xattr -cr "$LOCAL_TOOLS_DIR/bin" 2>/dev/null || true',
      'echo ""',
      'echo "Done! Installed tools in $LOCAL_TOOLS_DIR/bin:"',
      'ls -lh "$LOCAL_TOOLS_DIR/bin"',
      'echo "Return to gCut -> Tools Setup and click Re-verify All Tools."'
    );

    return lines.join('\n').replace(/\r/g, '');
  }

  function computeAbLevelMatchGains(beforeLufs, afterLufs, enabled) {
    if (!enabled) return { gainOrig: 1.0, gainMast: 1.0 };
    const b = Number(beforeLufs);
    const a = Number(afterLufs);
    if (!Number.isFinite(b) || !Number.isFinite(a)) return { gainOrig: 1.0, gainMast: 1.0 };
    if (a > b) {
      const atten = Math.max(0.05, Math.min(1.0, Math.pow(10, (b - a) / 20)));
      return { gainOrig: 1.0, gainMast: Number(atten.toFixed(4)) };
    }
    if (b > a) {
      const atten = Math.max(0.05, Math.min(1.0, Math.pow(10, (a - b) / 20)));
      return { gainOrig: Number(atten.toFixed(4)), gainMast: 1.0 };
    }
    return { gainOrig: 1.0, gainMast: 1.0 };
  }

  window.__gcutMasterHelpers = { buildToolFallbackCommand, buildToolsInstallBashScript, computeAbLevelMatchGains };

  function syncToolStatusIndicators() {
    const sys = state.systemStatus || {};
    const ffOk = Boolean(sys.ffmpegFound);
    const fpOk = Boolean(sys.ffprobeFound);
    if (el.toolsSetupStatusDot) {
      el.toolsSetupStatusDot.classList.remove('verified', 'partial', 'missing');
      if (ffOk && fpOk) {
        el.toolsSetupStatusDot.classList.add('verified');
        el.toolsSetupStatusDot.title = 'FFmpeg & FFprobe verified';
      } else if (ffOk || fpOk) {
        el.toolsSetupStatusDot.classList.add('partial');
        el.toolsSetupStatusDot.title = 'Partial setup: register remaining FFmpeg/FFprobe binary';
      } else {
        el.toolsSetupStatusDot.classList.add('missing');
        el.toolsSetupStatusDot.title = 'FFmpeg & FFprobe missing — click Tools Setup';
      }
    }
    if (el.ffmpegBanner) {
      if (!ffOk || !fpOk) {
        el.ffmpegBanner.classList.remove('hidden');
        if (el.ffmpegBannerText) {
          el.ffmpegBannerText.innerHTML =
            'FFmpeg or FFprobe was not found. Register static binaries in <strong>Tools Setup</strong> (no Homebrew required) or install via <code>brew install ffmpeg</code>.';
        }
      } else {
        el.ffmpegBanner.classList.add('hidden');
      }
    }
  }

  async function refreshSystemStatusSnapshot() {
    try {
      state.systemStatus = await apiJson('/api/system/status');
      if (state.systemStatus && state.systemStatus.csrfToken) {
        state.csrfToken = state.systemStatus.csrfToken;
      }
      syncToolStatusIndicators();
    } catch {
      // Keep current status on transient error
    }
  }

  function getToolSlotsMeta(hostHw) {
    const isIntel = Boolean(hostHw && hostHw.isIntelMac);
    const archTag = isIntel ? 'Intel (x86_64)' : 'Apple Silicon (arm64)';
    return [
      {
        id: 'ffmpeg',
        title: 'FFmpeg Binary',
        required: true,
        accept: '.zip,.7z,.tar,.gz,.tgz,.xz,.dmg,*',
        hint: isIntel
          ? 'Intel x86_64: download static amd64 FFmpeg build (Martin Riedl — macos/amd64 at ffmpeg.martin-riedl.de) — .zip or raw binary.'
          : 'Apple Silicon arm64: download static arm64 FFmpeg build (Martin Riedl) — .zip or raw binary.',
      },
      {
        id: 'ffprobe',
        title: 'FFprobe Binary',
        required: true,
        accept: '.zip,.7z,.tar,.gz,.tgz,.xz,.dmg,*',
        hint: `Matching ${archTag} static ffprobe binary (auto-registered too if included alongside ffmpeg).`,
      },
      {
        id: 'demucs',
        title: 'Demucs / Stem Separator',
        required: false,
        accept: '.zip,.7z,.dmg,.app,.py,*',
        hint: isIntel
          ? 'Optional: x86_64 Demucs CLI or Intel UVR .app (AMD GPUs lack ROCm/CUDA on macOS — CPU --jobs --segment 7 used automatically).'
          : 'Optional: arm64 demucs-mlx / Demucs CLI (MPS/MLX) or arm64 UVR .app bundle.',
      },
      {
        id: 'matchering',
        title: 'Matchering CLI',
        required: false,
        accept: '.zip,.tar,.gz,.py,*',
        hint: `Optional: Matchering reference-matching CLI script or ${archTag} executable.`,
      },
      {
        id: 'vst3_dir',
        title: 'VST3 Plugins Folder',
        required: false,
        accept: '.vst3,.zip,.dmg,.pkg',
        hint: `Optional: Drop Universal or ${archTag} .vst3 bundles or select a VST3 folder on disk.`,
      },
      {
        id: 'au_dir',
        title: 'Audio Units (.component) Folder',
        required: false,
        accept: '.component,.zip,.dmg',
        hint: `Optional: Drop Universal or ${archTag} .component AU plugins or select ~/Library/Audio/Plug-Ins/Components.`,
      },
      {
        id: 'realesrgan',
        title: 'Real-ESRGAN (2K Upscaler)',
        required: false,
        section: 'upscalers',
        accept: '.zip,.tar,.gz,.tgz,.py,*',
        hint: 'Optional: realesrgan-ncnn-vulkan binary + sibling models/ folder (realesr-animevideov3 recommended for cartoons).',
      },
      {
        id: 'realcugan',
        title: 'Real-CUGAN (2K Upscaler)',
        required: false,
        section: 'upscalers',
        accept: '.zip,.tar,.gz,.tgz,.py,*',
        hint: 'Optional: realcugan-ncnn-vulkan binary + sibling models-pro/ or models-se/ folder.',
      },
      {
        id: 'waifu2x',
        title: 'Waifu2x (2K Upscaler)',
        required: false,
        section: 'upscalers',
        accept: '.zip,.tar,.gz,.tgz,.py,*',
        hint: 'Optional: waifu2x-ncnn-vulkan binary + sibling models-cunet/ or models-upconv_7_* folder.',
      },
      {
        id: 'mpv_shaders',
        title: 'GPU Shaders (mpv / libplacebo)',
        required: false,
        section: 'upscalers',
        accept: '.glsl,.zip,*',
        hint: 'Optional: Drop Anime4K / FSRCNNX .glsl shaders or register the mpv binary. FFmpeg libplacebo is used automatically when available.',
      },
      {
        id: 'apple_metalfx',
        title: 'Apple MetalFX / VideoToolbox',
        required: false,
        section: 'upscalers',
        accept: '*',
        hint: 'macOS only: Native GPU spatial scaler compiled on demand via Xcode Command Line Tools (xcode-select --install).',
      },
    ];
  }

  function showToolFallbackCommand(slotId, fileName, reason = '') {
    if (el.toolsFallbackSlotSelect && slotId) el.toolsFallbackSlotSelect.value = slotId;
    if (el.toolsFallbackFileName) el.toolsFallbackFileName.textContent = fileName || 'Select downloaded archive/binary...';
    if (el.toolsFallbackReason) {
      el.toolsFallbackReason.textContent = reason || 'Run in macOS Terminal, then click "Re-verify Tool".';
    }
    const hw = state.toolRegistry?.hostHardware || state.systemStatus?.hostHardware;
    const localDir = state.toolRegistry?.localToolsDir || state.systemStatus?.localToolsDir || './local_tools';
    if (el.toolsFallbackCmd) {
      el.toolsFallbackCmd.textContent = buildToolFallbackCommand(slotId || 'ffmpeg', fileName, hw, localDir);
    }
  }

  async function uploadToolFileForSlot(slotId, file) {
    if (!file) return;
    const formData = new FormData();
    formData.append('files', file);
    showToast(`Inspecting ${file.name} for ${slotId}...`, 'info');
    try {
      const res = await gcutFetch(`/api/tools/registry/upload?tool=${encodeURIComponent(slotId)}`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        if (data.needsManualFallback || data.archMismatch) {
          showToolFallbackCommand(slotId, file.name, data.error || 'Manual Terminal step required');
        }
        throw new Error(data.error || `Tool registration failed (${res.status})`);
      }
      state.toolRegistry = data.registry;
      await refreshSystemStatusSnapshot();
      renderToolsSetupModal();
      if (data.companionRegistered) {
        showToast(`Registered ${slotId} + companion ${data.companionRegistered}!`, 'success');
      } else {
        showToast(`Registered & verified ${slotId}.`, 'success');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function registerToolByPath(slotId, targetPath) {
    try {
      const res = await gcutFetch('/api/tools/registry/register-path', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: slotId, path: targetPath }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const leaf = String(targetPath).split(/[/\\]/).pop() || '';
        if (data.needsManualFallback || data.archMismatch) {
          showToolFallbackCommand(slotId, leaf, data.error || 'Manual Terminal step required');
        }
        throw new Error(data.error || `Path registration failed (${res.status})`);
      }
      state.toolRegistry = data.registry;
      await refreshSystemStatusSnapshot();
      renderToolsSetupModal();
      showToast(`Registered ${slotId} from disk.`, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function verifyToolsOnBackend(slotId = '') {
    try {
      const data = await apiJson('/api/tools/registry/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(slotId ? { tool: slotId } : {}),
      });
      state.toolRegistry = data.registry;
      await refreshSystemStatusSnapshot();
      renderToolsSetupModal();
      showToast(slotId ? `Re-verified ${slotId}.` : 'Re-verified all registered tools.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function removeRegisteredTool(slotId) {
    try {
      const data = await apiJson(`/api/tools/registry/${encodeURIComponent(slotId)}`, { method: 'DELETE' });
      state.toolRegistry = data.registry;
      await refreshSystemStatusSnapshot();
      renderToolsSetupModal();
      showToast(`Cleared registered entry for ${slotId}.`, 'info');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderToolsSetupModal() {
    const reg = state.toolRegistry;
    if (!reg || !el.toolsSlotsList) return;
    const hw = reg.hostHardware || {};
    if (el.toolsHwBadge) el.toolsHwBadge.textContent = hw.badgeLabel || 'macOS Host';
    if (el.toolsHwNote) el.toolsHwNote.textContent = hw.stemNote || 'Ready for local tools.';
    if (el.toolsLocalDirLabel) el.toolsLocalDirLabel.textContent = reg.localToolsDir || './local_tools';

    const tools = reg.tools || {};
    const slotsMeta = getToolSlotsMeta(hw);
    el.toolsSlotsList.innerHTML = '';
    let addedUpscalerDivider = false;

    for (const meta of slotsMeta) {
      if (meta.section === 'upscalers' && !addedUpscalerDivider) {
        addedUpscalerDivider = true;
        const div = document.createElement('div');
        div.className = 'tools-section-divider';
        div.innerHTML = '<span class="material-symbols-rounded">auto_awesome</span><span>Video Upscalers (2K)</span>';
        el.toolsSlotsList.appendChild(div);
      }
      const entry = tools[meta.id] || {};
      const card = document.createElement('div');
      card.className = 'tool-slot-card';

      let badgeClass = 'missing';
      let badgeLabel = 'Not Registered';
      if (entry.error && !entry.verified) {
        badgeClass = 'error';
        badgeLabel = entry.archMismatch ? 'Arch Mismatch' : 'Verification Error';
      } else if (entry.verified && entry.rosettaWarning) {
        badgeClass = 'rosetta';
        badgeLabel = `Rosetta 2 (${entry.arch || 'x86_64'})`;
      } else if (entry.verified) {
        badgeClass = 'verified';
        badgeLabel = `Registered & Verified (${entry.arch || 'ok'})`;
      }

      card.innerHTML = `
        <div class="tool-slot-head">
          <div class="tool-slot-title-wrap">
            <span class="tool-slot-title">${escapeHtml(meta.title)}</span>
            ${meta.required ? '<span class="tool-required-tag">Required</span>' : ''}
          </div>
          <span class="tool-badge ${badgeClass}">${escapeHtml(badgeLabel)}</span>
        </div>
        <div class="tool-hint-box">${escapeHtml(meta.hint)}</div>
        ${entry.path ? `<div class="tool-meta-path" title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}${entry.version ? ` • ${escapeHtml(entry.version)}` : ''}</div>` : ''}
        ${entry.warning ? `<div class="tool-warn-line">${escapeHtml(entry.warning)}</div>` : ''}
        ${entry.error ? `<div class="tool-error-line">${escapeHtml(entry.error)}</div>` : ''}
        <div class="tool-dropzone" tabindex="0">
          <span class="material-symbols-rounded">upload_file</span>
          <span>Drop archive (.zip/.7z/.dmg), .app, or binary here — or click to pick</span>
          <input type="file" hidden />
        </div>
        <div class="tool-slot-actions">
          <button type="button" class="btn btn-outlined btn-xs tool-browse-btn">Browse Disk</button>
          <button type="button" class="btn btn-tonal btn-xs tool-verify-btn">Re-verify</button>
          ${entry.path && entry.source !== 'system' ? '<button type="button" class="btn btn-outlined btn-xs tool-remove-btn">Unregister</button>' : ''}
        </div>
      `;

      const dz = card.querySelector('.tool-dropzone');
      const fileInput = dz.querySelector('input[type="file"]');
      fileInput.accept = meta.accept;
      dz.onclick = () => fileInput.click();
      dz.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      };
      fileInput.onchange = () => {
        if (fileInput.files && fileInput.files[0]) {
          const f = fileInput.files[0];
          showToolFallbackCommand(meta.id, f.name);
          uploadToolFileForSlot(meta.id, f);
          fileInput.value = '';
        }
      };
      dz.addEventListener('dragover', (e) => {
        e.preventDefault();
        dz.classList.add('drag-over');
      });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dz.classList.remove('drag-over');
        const f = e.dataTransfer?.files?.[0];
        if (f) {
          showToolFallbackCommand(meta.id, f.name);
          uploadToolFileForSlot(meta.id, f);
        }
      });

      card.querySelector('.tool-browse-btn').onclick = () => openFsBrowser('tool_register', null, meta.id);
      card.querySelector('.tool-verify-btn').onclick = () => verifyToolsOnBackend(meta.id);
      const rmBtn = card.querySelector('.tool-remove-btn');
      if (rmBtn) rmBtn.onclick = () => removeRegisteredTool(meta.id);

      el.toolsSlotsList.appendChild(card);
    }

    if (el.masterAudioModal && !el.masterAudioModal.classList.contains('hidden')) {
      syncMasterToolAvailabilityUI();
    }
    renderToolsAutoScript();
  }

  function renderToolsAutoScript() {
    if (!el.toolsAutoScriptPre) return;
    const hw = state.toolRegistry?.hostHardware || state.systemStatus?.hostHardware;
    const localDir = state.toolRegistry?.localToolsDir || state.systemStatus?.localToolsDir || './local_tools';
    if (hw && el.toolsScriptModeSelect && !state.toolsScriptModeTouched) {
      el.toolsScriptModeSelect.value = hw.isIntelMac ? 'static' : 'brew';
    }
    if (el.toolsAutoScriptArchNote && hw) {
      el.toolsAutoScriptArchNote.textContent = hw.isIntelMac
        ? `Target: Intel (${hw.arch}) — Static FFmpeg + Python 3.11 (PyTorch 2.0.1 / Demucs 4.0.1)`
        : `Target: Apple Silicon (${hw.arch || 'arm64'}) — Python 3.11 (PyTorch 2.5.1 MPS)`;
    }
    el.toolsAutoScriptPre.textContent = buildToolsInstallBashScript(
      {
        mode: el.toolsScriptModeSelect?.value || 'brew',
        ffmpeg: Boolean(el.toolsScriptChkFfmpeg?.checked),
        demucs: Boolean(el.toolsScriptChkDemucs?.checked),
        matchering: Boolean(el.toolsScriptChkMatchering?.checked),
        rife: Boolean(el.toolsScriptChkRife?.checked),
        plugins: Boolean(el.toolsScriptChkPlugins?.checked),
        realesrgan: Boolean(el.toolsScriptChkRealesrgan?.checked),
        realcugan: Boolean(el.toolsScriptChkRealcugan?.checked),
        waifu2x: Boolean(el.toolsScriptChkWaifu2x?.checked),
        mpv: Boolean(el.toolsScriptChkMpv?.checked),
      },
      hw,
      localDir
    );
  }

  async function openToolsSetupModal() {
    if (!el.toolsSetupModal) return;
    el.toolsSetupModal.classList.remove('hidden');
    try {
      state.toolRegistry = await apiJson('/api/tools/registry');
      renderToolsSetupModal();
    } catch (err) {
      showToast(`Failed to load tool registry: ${err.message}`, 'error');
    }
  }

  function closeToolsSetupModal() {
    if (el.toolsSetupModal) el.toolsSetupModal.classList.add('hidden');
    if (el.upscale2kModal && !el.upscale2kModal.classList.contains('hidden')) {
      refreshSystemStatusSnapshot().then(() => renderUpscale2kEngines());
    }
  }

  // -------------------------------------------------------------------------
  // Master Audio Studio & Sample-Accurate Loudness-Matched A/B Player
  // -------------------------------------------------------------------------
  const MASTER_UI_PRESETS = {
    streaming: { targetLufs: -14, truePeak: -1.0, hpHz: 30, lowMidCutDb: -1.5, presenceDb: 1.5, airDb: 1.5, stereoWidthPct: 112, monoBassEnabled: true, compThresholdDb: -16, compRatio: 2.0, compAttackMs: 35, compReleaseMs: 180, warmthPct: 18 },
    broadcast: { targetLufs: -16, truePeak: -1.0, hpHz: 35, lowMidCutDb: -2.0, presenceDb: 1.0, airDb: 0.8, stereoWidthPct: 105, monoBassEnabled: true, compThresholdDb: -18, compRatio: 1.8, compAttackMs: 40, compReleaseMs: 220, warmthPct: 10 },
    acoustic: { targetLufs: -18, truePeak: -1.0, hpHz: 28, lowMidCutDb: -0.8, presenceDb: 0.6, airDb: 1.0, stereoWidthPct: 108, monoBassEnabled: true, compThresholdDb: -20, compRatio: 1.5, compAttackMs: 50, compReleaseMs: 260, warmthPct: 8 },
  };

  function syncMasterSliderLabels() {
    const fmtSigned = (v, unit) => `${Number(v) > 0 ? '+' : ''}${Number(v).toFixed(1)} ${unit}`;
    if (el.masterTargetLufsVal && el.masterTargetLufsRange) el.masterTargetLufsVal.textContent = `${Number(el.masterTargetLufsRange.value).toFixed(1)} LUFS`;
    if (el.masterTruePeakVal && el.masterTruePeakRange) el.masterTruePeakVal.textContent = `${Number(el.masterTruePeakRange.value).toFixed(1)} dBTP`;
    if (el.masterHpHzVal && el.masterHpHzRange) el.masterHpHzVal.textContent = `${Math.round(Number(el.masterHpHzRange.value))} Hz`;
    if (el.masterLowMidVal && el.masterLowMidRange) el.masterLowMidVal.textContent = fmtSigned(el.masterLowMidRange.value, 'dB');
    if (el.masterPresenceVal && el.masterPresenceRange) el.masterPresenceVal.textContent = fmtSigned(el.masterPresenceRange.value, 'dB');
    if (el.masterAirVal && el.masterAirRange) el.masterAirVal.textContent = fmtSigned(el.masterAirRange.value, 'dB');
    if (el.masterWidthVal && el.masterWidthRange) el.masterWidthVal.textContent = `${Math.round(Number(el.masterWidthRange.value))}%`;
    if (el.masterCompThreshVal && el.masterCompThreshRange) el.masterCompThreshVal.textContent = `${Number(el.masterCompThreshRange.value).toFixed(1)} dB`;
    if (el.masterCompRatioVal && el.masterCompRatioRange) el.masterCompRatioVal.textContent = `${Number(el.masterCompRatioRange.value).toFixed(1)}:1`;
    if (el.masterCompAttackVal && el.masterCompAttackRange) el.masterCompAttackVal.textContent = `${Math.round(Number(el.masterCompAttackRange.value))} ms`;
    if (el.masterCompReleaseVal && el.masterCompReleaseRange) el.masterCompReleaseVal.textContent = `${Math.round(Number(el.masterCompReleaseRange.value))} ms`;
    if (el.masterWarmthVal && el.masterWarmthRange) el.masterWarmthVal.textContent = `${Math.round(Number(el.masterWarmthRange.value))}%`;
    if (el.masterStemVocalsVal && el.masterStemVocalsRange) el.masterStemVocalsVal.textContent = fmtSigned(el.masterStemVocalsRange.value, 'dB');
    if (el.masterStemDrumsVal && el.masterStemDrumsRange) el.masterStemDrumsVal.textContent = fmtSigned(el.masterStemDrumsRange.value, 'dB');
    if (el.masterStemBassVal && el.masterStemBassRange) el.masterStemBassVal.textContent = fmtSigned(el.masterStemBassRange.value, 'dB');
    if (el.masterStemOtherVal && el.masterStemOtherRange) el.masterStemOtherVal.textContent = fmtSigned(el.masterStemOtherRange.value, 'dB');
  }

  function applyMasterPresetToControls(presetName) {
    const p = MASTER_UI_PRESETS[presetName];
    if (!p) return;
    if (el.masterTargetLufsRange) el.masterTargetLufsRange.value = String(p.targetLufs);
    if (el.masterTruePeakRange) el.masterTruePeakRange.value = String(p.truePeak);
    if (el.masterHpHzRange) el.masterHpHzRange.value = String(p.hpHz);
    if (el.masterLowMidRange) el.masterLowMidRange.value = String(p.lowMidCutDb);
    if (el.masterPresenceRange) el.masterPresenceRange.value = String(p.presenceDb);
    if (el.masterAirRange) el.masterAirRange.value = String(p.airDb);
    if (el.masterWidthRange) el.masterWidthRange.value = String(p.stereoWidthPct);
    if (el.masterMonoBassCheck) el.masterMonoBassCheck.checked = Boolean(p.monoBassEnabled);
    if (el.masterCompThreshRange) el.masterCompThreshRange.value = String(p.compThresholdDb);
    if (el.masterCompRatioRange) el.masterCompRatioRange.value = String(p.compRatio);
    if (el.masterCompAttackRange) el.masterCompAttackRange.value = String(p.compAttackMs);
    if (el.masterCompReleaseRange) el.masterCompReleaseRange.value = String(p.compReleaseMs);
    if (el.masterWarmthRange) el.masterWarmthRange.value = String(p.warmthPct);
    syncMasterSliderLabels();
  }

  function collectMasterSettingsFromUI() {
    return {
      preset: el.masterPresetSelect ? el.masterPresetSelect.value : 'streaming',
      targetLufs: Number(el.masterTargetLufsRange?.value || -14),
      truePeak: Number(el.masterTruePeakRange?.value || -1),
      hpHz: Number(el.masterHpHzRange?.value || 30),
      lowMidCutDb: Number(el.masterLowMidRange?.value || 0),
      presenceDb: Number(el.masterPresenceRange?.value || 0),
      airDb: Number(el.masterAirRange?.value || 0),
      stereoWidthPct: Number(el.masterWidthRange?.value || 100),
      monoBassEnabled: Boolean(el.masterMonoBassCheck?.checked),
      compThresholdDb: Number(el.masterCompThreshRange?.value || -16),
      compRatio: Number(el.masterCompRatioRange?.value || 2),
      compAttackMs: Number(el.masterCompAttackRange?.value || 35),
      compReleaseMs: Number(el.masterCompReleaseRange?.value || 180),
      warmthPct: Number(el.masterWarmthRange?.value || 0),
    };
  }

  function syncMasterToolAvailabilityUI() {
    const tools = state.toolRegistry?.tools || state.systemStatus?.toolRegistrySummary || {};
    const demucsEntry = tools.demucs || {};
    const demucsCliReady = Boolean(demucsEntry.verified && !demucsEntry.isAppBundle);
    const matchEntry = tools.matchering || {};
    const matchReady = Boolean(matchEntry.verified && !matchEntry.isAppBundle);

    const stemsGrid = el.masterStemsSection?.querySelector('.master-stems-grid');
    if (el.masterUseStemsCheck) {
      el.masterUseStemsCheck.disabled = !demucsCliReady;
      if (!demucsCliReady) el.masterUseStemsCheck.checked = false;
    }
    if (el.masterStemsLockedNote) el.masterStemsLockedNote.classList.toggle('hidden', demucsCliReady);
    if (stemsGrid) stemsGrid.classList.toggle('disabled', !demucsCliReady || !el.masterUseStemsCheck?.checked);

    if (el.masterUseMatcheringCheck) {
      el.masterUseMatcheringCheck.disabled = !matchReady;
      if (!matchReady) el.masterUseMatcheringCheck.checked = false;
    }
    if (el.masterMatcheringRefSelect) {
      el.masterMatcheringRefSelect.disabled = !matchReady || !el.masterUseMatcheringCheck?.checked;
    }
    if (el.masterMatcheringLockedNote) {
      el.masterMatcheringLockedNote.classList.toggle('hidden', matchReady);
    }

    const hw = state.toolRegistry?.hostHardware || state.systemStatus?.hostHardware;
    if (el.masterHwBanner && hw) {
      el.masterHwBanner.textContent = hw.isIntelMac
        ? `Intel ${hw.arch} • ${hw.physicalCores}c • CPU Stem Mode`
        : `Apple Silicon ${hw.arch} • ${hw.physicalCores}c • MPS/VideoToolbox`;
    }
  }

  function populateMasterSourceDropdowns(preferredSourceId = null) {
    const sources = (state.project && Array.isArray(state.project.sources)) ? state.project.sources : [];
    const audioCapable = sources.filter((s) => s && !s.missing && (s.mediaType === 'audio' || s.hasAudio));
    const videoSources = sources.filter((s) => s && !s.missing && s.mediaType === 'video');

    if (el.masterSourceSelect) {
      const prev = preferredSourceId || el.masterSourceSelect.value;
      el.masterSourceSelect.innerHTML = '';
      if (audioCapable.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '-- No project audio sources yet (drop a song below) --';
        el.masterSourceSelect.appendChild(opt);
      } else {
        for (const s of audioCapable) {
          const opt = document.createElement('option');
          opt.value = s.id;
          opt.textContent = `${s.name} (${s.mediaType === 'video' ? 'Video Audio' : 'Audio'})`;
          el.masterSourceSelect.appendChild(opt);
        }
        if (prev && audioCapable.some((s) => s.id === prev)) {
          el.masterSourceSelect.value = prev;
        }
      }
      const chosen = audioCapable.find((s) => s.id === el.masterSourceSelect.value);
      if (chosen && el.masterFormatSelect) {
        const ext = String(chosen.name || '').split('.').pop().toLowerCase();
        if (['m4a', 'mp3', 'wav'].includes(ext)) el.masterFormatSelect.value = ext;
      }
    }

    if (el.masterMatcheringRefSelect) {
      el.masterMatcheringRefSelect.innerHTML = '<option value="">Reference track...</option>';
      for (const s of audioCapable) {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        el.masterMatcheringRefSelect.appendChild(opt);
      }
    }

    if (el.masterMuxVideoSelect) {
      el.masterMuxVideoSelect.innerHTML = '';
      if (videoSources.length === 0) {
        el.masterMuxVideoSelect.innerHTML = '<option value="">-- No video source in project --</option>';
      } else {
        for (const v of videoSources) {
          const opt = document.createElement('option');
          opt.value = v.id;
          opt.textContent = v.name;
          el.masterMuxVideoSelect.appendChild(opt);
        }
        if (preferredSourceId && videoSources.some((v) => v.id === preferredSourceId)) {
          el.masterMuxVideoSelect.value = preferredSourceId;
        }
      }
    }
  }

  function stopMasterAbPlayback(destroyElements = false) {
    const m = state.mastering;
    m.isPlaying = false;
    if (m.rafId) {
      cancelAnimationFrame(m.rafId);
      m.rafId = null;
    }
    if (el.masterPlayPauseIcon) el.masterPlayPauseIcon.textContent = 'play_arrow';
    if (m.audioOrig) {
      try { m.audioOrig.pause(); } catch {}
      if (destroyElements) {
        try { m.srcOrig?.disconnect(); } catch {}
        try { m.gainOrig?.disconnect(); } catch {}
        m.audioOrig.src = '';
        m.audioOrig = null;
        m.srcOrig = null;
        m.gainOrig = null;
      }
    }
    if (m.audioMast) {
      try { m.audioMast.pause(); } catch {}
      if (destroyElements) {
        try { m.srcMast?.disconnect(); } catch {}
        try { m.gainMast?.disconnect(); } catch {}
        m.audioMast.src = '';
        m.audioMast = null;
        m.srcMast = null;
        m.gainMast = null;
      }
    }
  }

  function applyMasterAbGains() {
    const m = state.mastering;
    if (!m.audioCtx || !m.gainOrig || !m.gainMast) return;
    const beforeLufs = m.job?.metrics?.before?.integratedLufs;
    const afterLufs = m.job?.metrics?.after?.integratedLufs;
    const { gainOrig, gainMast } = computeAbLevelMatchGains(beforeLufs, afterLufs, Boolean(m.levelMatch));
    const origTarget = m.activeVariant === 'original' ? gainOrig : 0.0;
    const mastTarget = m.activeVariant === 'mastered' ? gainMast : 0.0;
    const now = m.audioCtx.currentTime;
    m.gainOrig.gain.setTargetAtTime(origTarget, now, 0.015);
    m.gainMast.gain.setTargetAtTime(mastTarget, now, 0.015);
    if (el.masterAbOrigBtn) el.masterAbOrigBtn.classList.toggle('active', m.activeVariant === 'original');
    if (el.masterAbMastBtn) el.masterAbMastBtn.classList.toggle('active', m.activeVariant === 'mastered');
  }

  function drawMasterWaveform() {
    const canvas = el.masterWaveformCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const m = state.mastering;
    const orig = Array.isArray(m.origPeaks) ? m.origPeaks : [];
    const mast = Array.isArray(m.mastPeaks) ? m.mastPeaks : [];
    const primary = m.activeVariant === 'original' ? orig : (mast.length ? mast : orig);
    const secondary = m.activeVariant === 'original' ? mast : orig;
    const midY = h / 2;

    const drawSeries = (peaks, color, alpha) => {
      if (!peaks.length) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      const step = w / peaks.length;
      const barW = Math.max(1, step * 0.72);
      for (let i = 0; i < peaks.length; i += 1) {
        const val = Math.max(0.02, Math.min(1, Number(peaks[i]) || 0));
        const bh = Math.max(2, val * (h * 0.86));
        ctx.fillRect(i * step, midY - bh / 2, barW, bh);
      }
      ctx.restore();
    };

    if (secondary.length) drawSeries(secondary, '#94a3b8', 0.25);
    if (primary.length) {
      drawSeries(primary, m.activeVariant === 'original' ? '#8ab4f8' : '#81c995', 0.92);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = '12px sans-serif';
      ctx.fillText('Run mastering to render before/after waveforms and launch A/B preview.', 16, midY + 4);
    }

    const dur = (m.audioMast && Number.isFinite(m.audioMast.duration) && m.audioMast.duration > 0)
      ? m.audioMast.duration
      : (m.audioOrig && Number.isFinite(m.audioOrig.duration) ? m.audioOrig.duration : 0);
    const cur = (m.audioMast && Number.isFinite(m.audioMast.currentTime)) ? m.audioMast.currentTime : 0;
    if (dur > 0) {
      const px = Math.max(0, Math.min(w - 1, (cur / dur) * w));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(px, 0, 2, h);
    }
    if (el.masterTimeLabel) {
      el.masterTimeLabel.textContent = `${formatDurationShort(cur)} / ${formatDurationShort(dur)}`;
    }
  }

  function setupMasterAbAudioElements(job) {
    stopMasterAbPlayback(true);
    const m = state.mastering;
    if (!job || !job.originalAudioUrl || !job.masteredAudioUrl) return;
    if (!m.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      m.audioCtx = new Ctx();
    }
    const aOrig = new Audio(job.originalAudioUrl);
    const aMast = new Audio(job.masteredAudioUrl);
    aOrig.preload = 'auto';
    aMast.preload = 'auto';
    const srcO = m.audioCtx.createMediaElementSource(aOrig);
    const srcM = m.audioCtx.createMediaElementSource(aMast);
    const gO = m.audioCtx.createGain();
    const gM = m.audioCtx.createGain();
    srcO.connect(gO).connect(m.audioCtx.destination);
    srcM.connect(gM).connect(m.audioCtx.destination);

    m.audioOrig = aOrig;
    m.audioMast = aMast;
    m.srcOrig = srcO;
    m.srcMast = srcM;
    m.gainOrig = gO;
    m.gainMast = gM;
    applyMasterAbGains();

    aMast.addEventListener('ended', () => {
      stopMasterAbPlayback(false);
      drawMasterWaveform();
    });
    aMast.addEventListener('loadedmetadata', () => drawMasterWaveform());
    if (el.masterPlayPauseBtn) el.masterPlayPauseBtn.disabled = false;
    if (el.masterAbOrigBtn) el.masterAbOrigBtn.disabled = false;
    if (el.masterAbMastBtn) el.masterAbMastBtn.disabled = false;
  }

  async function renderMasterJobState(job) {
    state.mastering.job = job;
    const isMasterBusy = job && (job.status === 'queued' || job.status === 'running');
    if (el.masterRunningLoader) el.masterRunningLoader.classList.toggle('hidden', !isMasterBusy);
    if (el.masterProgressFill) el.masterProgressFill.style.width = `${Math.max(0, Math.min(100, Number(job.percent) || 0))}%`;
    if (el.masterStageText) {
      el.masterStageText.textContent = job.status === 'failed'
        ? `Failed: ${job.error || 'Unknown error'}`
        : `${job.stageLabel || job.stage || 'Processing'} (${job.percent || 0}%)`;
    }

    if (el.masterWarningsList) {
      const warns = Array.isArray(job.warnings) ? job.warnings.filter(Boolean) : [];
      el.masterWarningsList.classList.toggle('hidden', warns.length === 0);
      el.masterWarningsList.innerHTML = warns.map((w) => `<div>• ${escapeHtml(w)}</div>`).join('');
    }

    const fmtMetric = (v, unit) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? `${Number(v).toFixed(1)} ${unit}` : `-- ${unit}`);
    const b = job.metrics?.before || {};
    const a = job.metrics?.after || {};
    if (el.masterBeforeLufs) el.masterBeforeLufs.textContent = fmtMetric(b.integratedLufs, 'LUFS');
    if (el.masterBeforeTp) el.masterBeforeTp.textContent = fmtMetric(b.truePeakDbtp, 'dBTP');
    if (el.masterBeforeLra) el.masterBeforeLra.textContent = fmtMetric(b.lraLu, 'LU');
    if (el.masterAfterLufs) el.masterAfterLufs.textContent = fmtMetric(a.integratedLufs, 'LUFS');
    if (el.masterAfterTp) el.masterAfterTp.textContent = fmtMetric(a.truePeakDbtp, 'dBTP');
    if (el.masterAfterLra) el.masterAfterLra.textContent = fmtMetric(a.lraLu, 'LU');

    if (job.originalPeaksUrl && !state.mastering.origPeaks) {
      try {
        const pd = await apiJson(job.originalPeaksUrl);
        state.mastering.origPeaks = pd.peaks || [];
        drawMasterWaveform();
      } catch {}
    }

    const done = job.status === 'completed';
    if (done) {
      if (job.masteredPeaksUrl && !state.mastering.mastPeaks) {
        try {
          const mp = await apiJson(job.masteredPeaksUrl);
          state.mastering.mastPeaks = mp.peaks || [];
        } catch {}
      }
      if (!state.mastering.audioMast) {
        setupMasterAbAudioElements(job);
      }
      drawMasterWaveform();
      if (el.masterDownloadBtn) el.masterDownloadBtn.disabled = false;
      if (el.masterApplySourceBtn) el.masterApplySourceBtn.disabled = false;
      if (el.masterApplyTimelineBtn) el.masterApplyTimelineBtn.disabled = false;
      if (el.masterApplyMuxBtn) el.masterApplyMuxBtn.disabled = !el.masterMuxVideoSelect?.value;
    }
  }

  function startMasterJobPolling(projId, jobId) {
    if (state.mastering.pollTimer) clearInterval(state.mastering.pollTimer);
    state.mastering.pollTimer = setInterval(async () => {
      try {
        const data = await apiJson(`/api/projects/${encodeURIComponent(projId)}/master/${encodeURIComponent(jobId)}`);
        const job = data.job;
        await renderMasterJobState(job);
        if (job.status === 'completed' || job.status === 'failed') {
          clearInterval(state.mastering.pollTimer);
          state.mastering.pollTimer = null;
          if (el.runMasterBtn) el.runMasterBtn.disabled = false;
          if (job.status === 'completed') showToast('Song mastering completed!', 'success');
          else showToast(job.error || 'Song mastering failed', 'error');
        }
      } catch (err) {
        clearInterval(state.mastering.pollTimer);
        state.mastering.pollTimer = null;
        if (el.runMasterBtn) el.runMasterBtn.disabled = false;
        showToast(err.message, 'error');
      }
    }, 500);
  }

  async function uploadMasterSongFile(file) {
    if (!state.project || !file) return;
    const formData = new FormData();
    formData.append('files', file);
    if (el.masterDropFilename) el.masterDropFilename.textContent = `Uploading ${file.name}...`;
    try {
      const data = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/master/upload`, {
        method: 'POST',
        body: formData,
      });
      state.mastering.uploadId = data.uploadId;
      state.mastering.uploadFilename = data.filename;
      if (el.masterDropFilename) el.masterDropFilename.textContent = `Uploaded: ${data.filename}`;
      if (el.masterSourceSelect) el.masterSourceSelect.value = '';
      if (el.masterFormatSelect && data.format) el.masterFormatSelect.value = data.format;
      showToast(`Loaded "${data.filename}" for mastering.`, 'success');
    } catch (err) {
      if (el.masterDropFilename) el.masterDropFilename.textContent = 'Drop .m4a, .mp3, or .wav song here';
      showToast(err.message, 'error');
    }
  }

  async function runMasterPipelineJob() {
    if (!state.project) return;
    const sourceId = el.masterSourceSelect?.value || '';
    const uploadId = state.mastering.uploadId || '';
    if (!sourceId && !uploadId) {
      showToast('Select a project source or drop a song file first.', 'warn');
      return;
    }

    stopMasterAbPlayback(true);
    state.mastering.origPeaks = null;
    state.mastering.mastPeaks = null;
    if (el.runMasterBtn) el.runMasterBtn.disabled = true;
    if (el.masterDownloadBtn) el.masterDownloadBtn.disabled = true;
    if (el.masterApplySourceBtn) el.masterApplySourceBtn.disabled = true;
    if (el.masterApplyTimelineBtn) el.masterApplyTimelineBtn.disabled = true;
    if (el.masterApplyMuxBtn) el.masterApplyMuxBtn.disabled = true;
    if (el.masterPlayPauseBtn) el.masterPlayPauseBtn.disabled = true;

    const payload = {
      sourceId: sourceId || undefined,
      uploadId: (!sourceId && uploadId) ? uploadId : undefined,
      preset: el.masterPresetSelect?.value || 'streaming',
      settings: collectMasterSettingsFromUI(),
      useStems: Boolean(el.masterUseStemsCheck?.checked),
      stemGains: {
        vocals: Number(el.masterStemVocalsRange?.value || 0),
        drums: Number(el.masterStemDrumsRange?.value || 0),
        bass: Number(el.masterStemBassRange?.value || 0),
        other: Number(el.masterStemOtherRange?.value || 0),
      },
      useMatchering: Boolean(el.masterUseMatcheringCheck?.checked),
      referenceSourceId: el.masterMatcheringRefSelect?.value || undefined,
      targetFormat: el.masterFormatSelect?.value || 'm4a',
    };

    try {
      const data = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/master/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      await renderMasterJobState(data.job);
      startMasterJobPolling(state.project.id, data.job.id);
    } catch (err) {
      if (el.runMasterBtn) el.runMasterBtn.disabled = false;
      showToast(err.message, 'error');
    }
  }

  async function applyMasterResultToProject(mode) {
    const job = state.mastering.job;
    if (!state.project || !job || job.status !== 'completed') return;
    const fmt = el.masterFormatSelect?.value || 'm4a';
    const body = {
      mode,
      format: fmt,
      targetClipId: state.mastering.targetClipId || undefined,
      videoSourceId: mode === 'mux_video' ? (el.masterMuxVideoSelect?.value || undefined) : undefined,
      reencode: Boolean(el.masterMuxReencodeCheck?.checked),
      codec: el.masterMuxCodecSelect?.value || 'h264',
    };
    try {
      if (mode === 'replace_timeline_audio') pushUndoState();
      const data = await apiJson(
        `/api/projects/${encodeURIComponent(state.project.id)}/master/${encodeURIComponent(job.id)}/apply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      state.project = data.project;
      await preloadMissingPeaks();
      renderSourcesList();
      renderTimelineAndInspector();
      syncAudioPool();
      syncPreviewAtCurrentFrame();
      populateMasterSourceDropdowns();
      showToast(
        mode === 'mux_video'
          ? `Muxed mastered MP4 (${data.encoderUsed || 'copy'}) added to Sources!`
          : mode === 'replace_timeline_audio'
            ? 'Mastered audio applied to timeline!'
            : 'Mastered song added to Sources!',
        'success'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function openMasterAudioModal(opts = {}) {
    if (!state.project) {
      showToast('Open or create a project before mastering audio.', 'warn');
      return;
    }
    if (!el.masterAudioModal) return;
    state.mastering.targetClipId = opts.targetClipId || null;
    if (!state.toolRegistry) {
      try {
        state.toolRegistry = await apiJson('/api/tools/registry');
      } catch {}
    }
    populateMasterSourceDropdowns(opts.sourceId || null);
    syncMasterToolAvailabilityUI();
    syncMasterSliderLabels();
    drawMasterWaveform();
    el.masterAudioModal.classList.remove('hidden');
  }

  function closeMasterAudioModal() {
    stopMasterAbPlayback(true);
    if (state.mastering.pollTimer) {
      clearInterval(state.mastering.pollTimer);
      state.mastering.pollTimer = null;
    }
    if (el.masterAudioModal) el.masterAudioModal.classList.add('hidden');
    if (el.masterRunningLoader) el.masterRunningLoader.classList.add('hidden');
  }

  function applyUpdateAvailabilityUI(info) {
    state.updateInfo = info || null;
    const available = Boolean(info && info.updateAvailable && info.latestVersion);
    if (el.updateAppBtn) {
      el.updateAppBtn.classList.toggle('update-available', available);
      el.updateAppBtn.title = available
        ? `Update available: v${info.latestVersion} (current v${info.currentVersion || state.appVersion}). Click to pull from GitHub and restart.`
        : 'Pull latest updates from GitHub and restart';
    }
    if (el.changelogUpdateNotice) {
      el.changelogUpdateNotice.classList.toggle('hidden', !available);
    }
    if (el.changelogUpdateNoticeText && available) {
      el.changelogUpdateNoticeText.textContent = `Update available: v${info.latestVersion} (current v${info.currentVersion || state.appVersion})`;
    }
  }

  async function checkForAppUpdate() {
    try {
      const info = await apiJson('/api/system/check-update');
      applyUpdateAvailabilityUI(info);
      return info;
    } catch {
      return null;
    }
  }

  function renderChangelogModal() {
    renderVersionUI();
    if (!el.changelogList) return;
    const entries = Array.isArray(state.changelog) ? state.changelog : [];
    if (!entries.length) {
      el.changelogList.innerHTML = '<div class="empty-inline">No changelog entries found.</div>';
      return;
    }
    const allowedTypes = new Set(['major', 'minor', 'tiny']);
    el.changelogList.innerHTML = entries
      .map((entry) => {
        const ver = escapeHtml(String(entry.version || '').replace(/^v/i, ''));
        const rawType = String(entry.type || 'minor').toLowerCase();
        const badgeType = allowedTypes.has(rawType) ? rawType : 'minor';
        const typeLabel = escapeHtml(rawType.toUpperCase());
        const title = entry.title ? `<strong>${escapeHtml(entry.title)}</strong>` : '';
        const date = entry.date ? `<span class="changelog-date">${escapeHtml(entry.date)}</span>` : '';
        const items = Array.isArray(entry.changes)
          ? entry.changes.map((item) => `<li>${escapeHtml(String(item || ''))}</li>`).join('')
          : '';
        return `
          <div class="changelog-entry">
            <div class="changelog-entry-header">
              <div class="changelog-entry-title">
                <span class="changelog-version-tag">v${ver}</span>
                <span class="changelog-type-badge ${badgeType}">${typeLabel}</span>
                ${title}
              </div>
              ${date}
            </div>
            ${items ? `<ul class="changelog-items">${items}</ul>` : ''}
          </div>`;
      })
      .join('');
  }

  async function openChangelogModal() {
    if (!state.changelog || !state.changelog.length) {
      try {
        const verData = await apiJson('/api/system/version');
        if (verData && verData.version) state.appVersion = String(verData.version);
        if (verData && Array.isArray(verData.changelog)) state.changelog = verData.changelog;
      } catch {
        // Non-fatal
      }
    }
    renderChangelogModal();
    applyUpdateAvailabilityUI(state.updateInfo);
    el.changelogModal?.classList.remove('hidden');
  }

  function closeChangelogModal() {
    el.changelogModal?.classList.add('hidden');
  }

  function updateSourcesPreviewHighlight() {
    if (!el.sourcesList) return;
    Array.from(el.sourcesList.querySelectorAll('.source-card[data-source-id]')).forEach((card) => {
      card.classList.toggle('previewing', Boolean(state.previewSourceId) && card.dataset.sourceId === state.previewSourceId);
    });
  }

  function getActiveSourcePreviewPlayer() {
    return state.previewSourceType === 'audio' ? el.sourceAudioPlayer : el.videoPlayerA;
  }

  function drawSourceAudioPreviewWaveform(curSec = 0, totalSec = 1) {
    const canvas = el.sourceAudioWaveCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const safeTotal = Math.max(0.01, Number(totalSec) || 0.01);
    const progressFrac = Math.max(0, Math.min(1, (Number(curSec) || 0) / safeTotal));
    const peaks = state.previewSourceId ? state.peaksCache.get(state.previewSourceId) : null;
    const midY = h / 2;

    if (peaks && peaks.length > 0) {
      const barCount = Math.max(1, Math.min(w, peaks.length));
      const step = w / barCount;
      const barW = Math.max(1, step * 0.72);
      for (let i = 0; i < barCount; i += 1) {
        const peakIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
        const normX = (i + 0.5) / barCount;
        ctx.fillStyle = normX <= progressFrac ? '#81C995' : 'rgba(129, 201, 149, 0.28)';
        const amp = Math.max(0.04, peaks[peakIdx]);
        const barH = amp * (h * 0.84);
        ctx.fillRect(i * step, midY - barH / 2, barW, barH);
      }
    } else {
      ctx.fillStyle = 'rgba(129, 201, 149, 0.28)';
      ctx.fillRect(0, midY - 2, w, 4);
      ctx.fillStyle = '#81C995';
      ctx.fillRect(0, midY - 2, Math.round(w * progressFrac), 4);
    }

    const headX = Math.max(1, Math.min(w - 1, progressFrac * w));
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(headX - 1, 2, 2, h - 4);
  }

  function getSourcePreviewTotalSec() {
    const src = state.previewSourceId ? getSourceById(state.previewSourceId) : null;
    const activePlayer = getActiveSourcePreviewPlayer();
    const dur = Number(activePlayer?.duration);
    if (Number.isFinite(dur) && dur > 0) return dur;
    if (src && Number(src.durationSec) > 0) return Number(src.durationSec);
    return Math.max(0.1, (src?.totalFrames || 24) / FPS);
  }

  function updateSourceProgressUI(curSec, totalSec, { forceSliderValue = false } = {}) {
    const safeTotal = Math.max(0.01, Number(totalSec) || 0.01);
    const clampedSec = Math.max(0, Math.min(safeTotal, Number(curSec) || 0));
    const curFrame = Math.max(0, Math.round(clampedSec * FPS));
    const totalFrames = Math.max(1, Math.round(safeTotal * FPS));
    const pct = Math.max(0, Math.min(100, (clampedSec / safeTotal) * 100));

    if (el.sourceProgressSlider) {
      el.sourceProgressSlider.max = String(safeTotal);
      if (!state.sourcePreviewScrubbing || forceSliderValue) {
        el.sourceProgressSlider.value = String(clampedSec);
      }
      el.sourceProgressSlider.style.setProperty('--progress-pct', `${pct.toFixed(2)}%`);
    }
    if (state.previewSourceType === 'audio') {
      drawSourceAudioPreviewWaveform(clampedSec, safeTotal);
    }
    const curTc = framesToTimecode(curFrame);
    const totTc = framesToTimecode(totalFrames);
    if (el.sourceProgressCurrent) el.sourceProgressCurrent.textContent = curTc;
    if (el.sourceProgressDuration) el.sourceProgressDuration.textContent = totTc;
    el.currentTimecode.textContent = curTc;
    el.frameCounterBadge.textContent = `Source • Frame ${curFrame}`;
    el.totalTimecode.textContent = totTc;
  }

  function updateSourcePreviewLoop() {
    if (!state.previewSourceId || !state.sourcePreviewPlaying) return;
    const activePlayer = getActiveSourcePreviewPlayer();
    const curSec = Number(activePlayer?.currentTime) || 0;
    const totalSec = getSourcePreviewTotalSec();
    updateSourceProgressUI(curSec, totalSec);
    drawVuMeter();
    state.sourcePreviewRafId = requestAnimationFrame(updateSourcePreviewLoop);
  }

  function startSourcePreview(sourceId) {
    if (!state.project) return;
    exitExpandedPreviewMode();
    const src = getSourceById(sourceId);
    if (!src || src.missing || (src.mediaType !== 'video' && src.mediaType !== 'audio')) return;
    if (src.mediaType === 'audio' && !src.hasAudio) {
      showToast('Selected source has no audio stream.', 'warn');
      return;
    }

    stopPlayback();
    if (state.sourcePreviewRafId) {
      cancelAnimationFrame(state.sourcePreviewRafId);
      state.sourcePreviewRafId = null;
    }

    ensureAudioContext();
    state.previewSourceId = src.id;
    state.previewSourceType = src.mediaType;
    state.sourcePreviewPlaying = true;
    state.sourcePreviewScrubbing = false;
    state.sourcePreviewWasPlaying = false;
    updateSourcesPreviewHighlight();

    clearBlendAndOverlay();
    el.previewEmptyOverlay.classList.add('hidden');
    el.previewClipBadge.classList.add('source-mode');
    setPreviewClipBadge(`SOURCE • ${src.name}`);
    if (el.sourceProgressBarWrap) el.sourceProgressBarWrap.classList.remove('hidden');

    const url = buildSourceStreamUrl(state.project.id, src);

    if (src.mediaType === 'audio') {
      el.videoPlayerA.pause();
      el.videoPlayerB.pause();
      el.videoPlayerA.classList.remove('active', 'blending', 'sliding', 'preloading');
      el.videoPlayerB.classList.remove('active', 'blending', 'sliding', 'preloading');
      if (state.audioCtx) {
        setSlotVideoGain('A', 0, 0.008);
        setSlotVideoGain('B', 0, 0.008);
        if (state.sourceAudioGain) {
          state.sourceAudioGain.gain.setTargetAtTime(1.0, state.audioCtx.currentTime, 0.01);
        }
      }
      if (el.sourceAudioTitle) el.sourceAudioTitle.textContent = src.name;
      if (el.sourceAudioSub) {
        const srK = Math.round((src.sampleRate || 48000) / 1000);
        const chLabel = src.channels === 1 ? 'Mono' : 'Stereo';
        el.sourceAudioSub.textContent = `${formatDurationShort(src.durationSec)} • ${srK}kHz ${chLabel}`;
      }
      if (el.sourceAudioOverlay) el.sourceAudioOverlay.classList.remove('hidden');

      if (!state.peaksCache.has(src.id) && src.peaksUrl) {
        fetch(src.peaksUrl)
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data && Array.isArray(data.peaks)) {
              state.peaksCache.set(src.id, data.peaks);
              if (state.previewSourceId === src.id && state.previewSourceType === 'audio') {
                drawSourceAudioPreviewWaveform(
                  Number(el.sourceAudioPlayer?.currentTime) || 0,
                  getSourcePreviewTotalSec()
                );
              }
            }
          })
          .catch(() => {});
      }

      const audioPlayer = el.sourceAudioPlayer;
      if (audioPlayer) {
        const stAud = state.sourceAudioState;
        if (stAud.sourceId !== src.id || stAud.streamUrl !== url) {
          audioPlayer.pause();
          audioPlayer.src = url;
          audioPlayer.load();
          stAud.sourceId = src.id;
          stAud.streamUrl = url;
        }
        audioPlayer.playbackRate = 1.0;
        audioPlayer.preservesPitch = true;
        audioPlayer.muted = false;
        audioPlayer.volume = 1.0;
        if (audioPlayer.readyState >= 1) {
          stAud.pendingSeekSec = null;
          audioPlayer.currentTime = 0;
        } else {
          stAud.pendingSeekSec = 0;
        }
        audioPlayer.play().catch(() => {});
      }
    } else {
      if (el.sourceAudioPlayer) {
        el.sourceAudioPlayer.pause();
      }
      if (state.sourceAudioGain && state.audioCtx) {
        state.sourceAudioGain.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.008);
      }
      if (el.sourceAudioOverlay) el.sourceAudioOverlay.classList.add('hidden');
      if (el.previewStage) el.previewStage.style.background = '';

      swapActiveVideoSlot('A');
      el.videoPlayerB.pause();
      el.videoPlayerA.classList.remove('blending', 'sliding', 'preloading');
      el.videoPlayerB.classList.remove('active', 'blending', 'sliding', 'preloading');
      state.pausedSwapTarget = null;
      state.pendingSwapClipId = null;
      state.pendingSwapSince = 0;
      if (!clipFrameBusy) releaseClipFrameVideo();
      if (state.videoGainB && state.audioCtx) {
        setSlotVideoGain('B', 0, 0.008);
      }

      const player = el.videoPlayerA;
      const st = state.slotState.A;
      if (st.sourceId !== src.id || st.streamUrl !== url) {
        st.loadToken = (st.loadToken || 0) + 1;
        st.frameReady = false;
        st.playPending = false;
        player.pause();
        player.src = url;
        player.load();
        st.sourceId = src.id;
        st.streamUrl = url;
      }
      st.clipId = null;
      st.preseekedSec = null;
      st.transformStr = '';
      st.filterStr = '';
      player.style.transform = '';
      player.style.filter = '';
      updateSlotSvgMatrix('A', null);
      player.playbackRate = 1.0;
      player.preservesPitch = true;
      player.muted = !src.hasAudio;
      if (state.videoGainA && state.audioCtx) {
        setSlotVideoGain('A', src.hasAudio ? 1.0 : 0, 0.01);
      }

      if (player.readyState >= 1) {
        st.pendingSeekSec = null;
        player.currentTime = 0;
      } else {
        st.pendingSeekSec = 0;
      }
      player.play().catch(() => {});
    }

    el.playPauseIcon.textContent = 'pause';
    updateFullscreenHudPlayIcon();
    showFullscreenHudTemporarily();

    updateSourceProgressUI(0, getSourcePreviewTotalSec(), { forceSliderValue: true });
    state.sourcePreviewRafId = requestAnimationFrame(updateSourcePreviewLoop);
  }

  function pauseSourcePreview() {
    state.sourcePreviewPlaying = false;
    if (state.sourcePreviewRafId) {
      cancelAnimationFrame(state.sourcePreviewRafId);
      state.sourcePreviewRafId = null;
    }
    const activePlayer = getActiveSourcePreviewPlayer();
    if (activePlayer) activePlayer.pause();
    el.playPauseIcon.textContent = 'play_arrow';
    syncExpandedPreviewHud();
    updateFullscreenHudPlayIcon();
    showFullscreenHudTemporarily();
    drawVuMeter(true);
  }

  function resumeSourcePreview() {
    if (!state.previewSourceId) return;
    ensureAudioContext();
    const activePlayer = getActiveSourcePreviewPlayer();
    if (!activePlayer) return;
    if (state.previewSourceType === 'audio' && state.sourceAudioGain && state.audioCtx) {
      state.sourceAudioGain.gain.setTargetAtTime(1.0, state.audioCtx.currentTime, 0.01);
    }
    if (
      activePlayer.ended ||
      (Number.isFinite(activePlayer.duration) && activePlayer.duration > 0 && activePlayer.currentTime >= activePlayer.duration - 0.02)
    ) {
      activePlayer.currentTime = 0;
    }
    state.sourcePreviewPlaying = true;
    el.playPauseIcon.textContent = 'pause';
    updateFullscreenHudPlayIcon();
    showFullscreenHudTemporarily();
    activePlayer.play().catch(() => {});
    state.sourcePreviewRafId = requestAnimationFrame(updateSourcePreviewLoop);
  }

  function exitSourcePreview({ restorePreview = true } = {}) {
    if (!state.previewSourceId) return;
    if (state.sourcePreviewRafId) {
      cancelAnimationFrame(state.sourcePreviewRafId);
      state.sourcePreviewRafId = null;
    }
    state.previewSourceId = null;
    state.previewSourceType = null;
    state.sourcePreviewPlaying = false;
    state.sourcePreviewScrubbing = false;
    state.sourcePreviewWasPlaying = false;
    el.videoPlayerA.pause();
    if (el.sourceAudioPlayer) el.sourceAudioPlayer.pause();
    if (state.sourceAudioGain && state.audioCtx) {
      state.sourceAudioGain.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.008);
    }
    state.slotState.A.clipId = null;
    state.slotState.A.preseekedSec = null;
    state.pausedSwapTarget = null;
    state.sourceAudioState.pendingSeekSec = null;
    if (el.sourceAudioOverlay) el.sourceAudioOverlay.classList.add('hidden');
    if (el.sourceProgressBarWrap) el.sourceProgressBarWrap.classList.add('hidden');
    el.previewClipBadge?.classList.remove('source-mode');
    el.playPauseIcon.textContent = 'play_arrow';
    syncExpandedPreviewHud();
    updateFullscreenHudPlayIcon();
    drawVuMeter(true);
    updateSourcesPreviewHighlight();
    updatePlayheadUI(true);
    if (restorePreview) {
      syncPreviewAtCurrentFrame();
    }
  }

  function startPlayback() {
    if (!state.project) return;
    exitSourcePreview({ restorePreview: false });
    const totalFrames = getTotalProjectFrames();
    if (totalFrames === 0) {
      showToast('Add a video or audio clip to the timeline to preview playback.', 'warn');
      return;
    }

    ensureAudioContext();
    if (state.playheadFrame >= totalFrames) {
      state.playheadFrame = 0;
    }
    state.pausedSwapTarget = null;
    state.pendingSwapClipId = null;
    state.pendingSwapSince = 0;
    const nowMs = performance.now();
    for (const slot of ['A', 'B']) {
      const st = state.slotState[slot];
      if (!st) continue;
      st.playPending = false;
      st.lastHardSeekAt = 0;
      st.activatedAt = nowMs;
      st.lastPlaybackTime = -1;
      st.lastProgressAt = nowMs;
    }
    if (!clipFrameBusy) releaseClipFrameVideo();
    syncAudioPool(state.playheadFrame / FPS);
    el.previewEmptyOverlay.classList.add('hidden');

    state.isPlaying = true;
    el.playPauseIcon.textContent = 'pause';
    syncExpandedPreviewHud();
    updateFullscreenHudPlayIcon();
    showFullscreenHudTemporarily();
    state.playStartAudioTime = state.audioCtx.currentTime;
    state.playStartTimelineSec = state.playheadFrame / FPS;
    state.rafId = requestAnimationFrame(updateMasterPlaybackLoop);
  }

  function stopPlayback() {
    state.isPlaying = false;
    state.pendingSwapClipId = null;
    state.pendingSwapSince = 0;
    for (const slot of ['A', 'B']) {
      if (state.slotState[slot]) state.slotState[slot].playPending = false;
    }
    el.videoPlayerA.classList.remove('preloading');
    el.videoPlayerB.classList.remove('preloading');
    el.playPauseIcon.textContent = 'play_arrow';
    syncExpandedPreviewHud();
    updateFullscreenHudPlayIcon();
    showFullscreenHudTemporarily();
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    el.videoPlayerA.pause();
    el.videoPlayerB.pause();
    for (const entry of state.audioNodePool.values()) {
      entry.audioEl.pause();
    }
    for (const cid of Array.from(state.reversedActiveSources.keys())) {
      stopReversedAudioSource(cid);
    }
    updatePlayheadUI(true);
    drawVuMeter(true);
    if (clipFrameQueue.length > 0) drainClipFrameQueue();
  }

  function togglePlayback() {
    if (state.previewSourceId) {
      if (state.sourcePreviewPlaying) pauseSourcePreview();
      else resumeSourcePreview();
      return;
    }
    if (state.isPlaying) stopPlayback();
    else startPlayback();
  }

  function stepFrames(delta) {
    if (!state.project) return;
    exitSourcePreview({ restorePreview: false });
    stopPlayback();
    const maxFrame = Math.max(0, getTotalProjectFrames() - 1);
    state.playheadFrame = Math.max(0, Math.min(maxFrame, state.playheadFrame + delta));
    updatePlayheadUI();
    syncPreviewAtCurrentFrame();
  }

  let vuBufL = null;
  let vuBufR = null;
  let vuBarGrad = null;
  let vuBarGradH = 0;

  function drawVuMeter(zeroOut = false) {
    if (!zeroOut && state.fullscreenActive) return;
    const canvas = el.vuMeterCanvas;
    if (!canvas) return;
    const targetW = Math.max(44, Math.round(canvas.clientWidth || canvas.width || 54));
    const targetH = Math.max(120, Math.round(canvas.clientHeight || canvas.height || 180));
    if (canvas.clientHeight > 0 && (canvas.width !== targetW || canvas.height !== targetH)) {
      canvas.width = targetW;
      canvas.height = targetH;
      vuBarGrad = null;
      vuBarGradH = 0;
    }
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = '#101214';
    ctx.fillRect(0, 0, w, h);

    let levelL = 0;
    let levelR = 0;

    if (!zeroOut && state.analyserL && state.analyserR) {
      if (!vuBufL || vuBufL.length !== state.analyserL.fftSize) {
        vuBufL = new Float32Array(state.analyserL.fftSize);
      }
      if (!vuBufR || vuBufR.length !== state.analyserR.fftSize) {
        vuBufR = new Float32Array(state.analyserR.fftSize);
      }
      const calcPeak = (analyser, buf) => {
        analyser.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i += 1) {
          const a = Math.abs(buf[i]);
          if (a > peak) peak = a;
        }
        return Math.min(1, peak);
      };
      levelL = calcPeak(state.analyserL, vuBufL);
      levelR = calcPeak(state.analyserR, vuBufR);
    }

    if (!vuBarGrad || vuBarGradH !== h) {
      vuBarGradH = h;
      vuBarGrad = ctx.createLinearGradient(0, h, 0, 0);
      vuBarGrad.addColorStop(0.0, '#1E8E3E');
      vuBarGrad.addColorStop(0.7, '#F9AB00');
      vuBarGrad.addColorStop(0.95, '#D93025');
    }

    const drawBar = (x, barW, level) => {
      ctx.fillStyle = '#1E2226';
      ctx.fillRect(x, 6, barW, h - 12);

      const fillH = Math.round((h - 12) * level);
      ctx.fillStyle = vuBarGrad;
      ctx.fillRect(x, h - 6 - fillH, barW, fillH);
    };

    const padX = Math.max(6, Math.round(w * 0.15));
    const barGap = Math.max(6, Math.round(w * 0.14));
    const barW = Math.max(10, Math.floor((w - padX * 2 - barGap) / 2));
    drawBar(padX, barW, levelL);
    drawBar(padX + barW + barGap, barW, levelR);
  }

  // -------------------------------------------------------------------------
  // Export Modal & Progress Polling (Quick Export + Custom Export Settings)
  // -------------------------------------------------------------------------
  const DEFAULT_EXPORT_PREFS = {
    resolution: '1920x1080',
    codec: 'h264',
    encoderMode: 'hardware',
    rateControlMode: 'crf',
    crf: 18,
    bitrateMbps: 15,
    quality: 'high',
    audioBitrate: '192k',
  };

  function loadCustomExportPrefs(projectId) {
    try {
      const projRaw = projectId ? localStorage.getItem(`gcut_export_prefs_${projectId}`) : null;
      const sessRaw = sessionStorage.getItem('gcut_export_prefs_session') || localStorage.getItem('gcut_export_prefs_last');
      const parsed = JSON.parse(projRaw || sessRaw || '{}');
      return { ...DEFAULT_EXPORT_PREFS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    } catch {
      return { ...DEFAULT_EXPORT_PREFS };
    }
  }

  function saveCustomExportPrefs(projectId, prefs) {
    try {
      const serialized = JSON.stringify(prefs);
      if (projectId) localStorage.setItem(`gcut_export_prefs_${projectId}`, serialized);
      localStorage.setItem('gcut_export_prefs_last', serialized);
      sessionStorage.setItem('gcut_export_prefs_session', serialized);
    } catch {
      // Ignore storage quota errors
    }
  }

  function getResolutionTag(resolution) {
    if (resolution === '1280x720') return '720p';
    if (resolution === '2560x1440') return '2k';
    if (resolution === '3840x2160') return '4k';
    return '1080p';
  }

  function buildDefaultExportFilename(resolution, codec, targetFps = 24) {
    const rawName = (state.project?.name || 'gcut').trim() || 'gcut';
    const slug = rawName.replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_').replace(/\s+/g, '_');
    const resTag = getResolutionTag(resolution);
    const codecTag = codec === 'h265' ? 'h265' : 'h264';
    const fpsTag = targetFps === 48 ? '_48fps' : '';
    return `${slug}_${resTag}_${codecTag}${fpsTag}.mp4`;
  }

  function syncCustomExportModalHints(forceFilenameSync = false) {
    if (!el.exportCodecSelect || !el.exportResolutionSelect) return;
    const hw = state.systemStatus.hwSupport || {};
    const resolution = el.exportResolutionSelect.value || '1920x1080';
    const codec = el.exportCodecSelect.value === 'h265' ? 'h265' : 'h264';
    const encoderMode = el.exportEncoderModeSelect?.value === 'software' ? 'software' : 'hardware';
    const rateMode = el.exportRateControlSelect?.value || 'crf';
    const targetFps = getProjectTargetFps();
    const interpEngine = getProjectInterpEngine();
    const readiness = getProject48ExportReadiness();

    const isAudioOnly = Boolean(el.exportAudioOnlyCheckbox?.checked);
    const hasVt = codec === 'h265' ? hw.hevc_videotoolbox : hw.h264_videotoolbox;
    const audioBitrate = el.exportAudioBitrateSelect?.value || '192k';

    // Dim/disable video-only controls when Audio only export is checked
    document.querySelectorAll('#exportFormArea .export-video-only-field').forEach((node) => {
      node.classList.toggle('is-audio-only-disabled', isAudioOnly);
      node.querySelectorAll('input, select, button').forEach((ctrl) => {
        ctrl.disabled = isAudioOnly;
      });
    });
    if (el.exportAudioOnlyVideoSelect) {
      el.exportAudioOnlyVideoSelect.disabled = !isAudioOnly || state.exportHistoryMatchingVideos.length === 0;
    }

    if (isAudioOnly) {
      el.exportEncoderText.textContent = `Audio-only export: Video copied unchanged (-c:v copy), replacing all audio with AAC ${audioBitrate}`;
      el.exportConvert48Btn?.classList.add('hidden');
      el.exportInterpNote?.classList.add('hidden');
      if (el.startExportBtn) {
        el.startExportBtn.disabled = Boolean(state.activeExportJob) || !el.exportAudioOnlyVideoSelect?.value;
      }
      if (el.exportFilenameInput && (forceFilenameSync || !state.exportFilenameTouched)) {
        const baseName = el.exportAudioOnlyVideoSelect?.value || '';
        const stem = baseName.replace(/\.mp4$/i, '').trim() || 'export';
        el.exportFilenameInput.value = `${stem}_audio.mp4`;
      }
      return;
    }

    if (encoderMode === 'software') {
      el.exportEncoderText.textContent = `Software encoder selected (${codec === 'h265' ? 'libx265 • -tag:v hvc1' : 'libx264 High Profile'})`;
    } else if (hasVt) {
      el.exportEncoderText.textContent = `Hardware VideoToolbox ready (${codec === 'h265' ? 'hevc_videotoolbox • -tag:v hvc1' : 'h264_videotoolbox'} w/ SW fallback)`;
    } else {
      el.exportEncoderText.textContent = `VideoToolbox unavailable — automatic software fallback (${codec === 'h265' ? 'libx265' : 'libx264'})`;
    }

    if (el.exportConvert48Btn) {
      el.exportConvert48Btn.classList.toggle('is-rife', interpEngine === 'rife');
      el.exportConvert48Btn.classList.toggle('is-ffmpeg', interpEngine !== 'rife');
    }

    if (el.exportInterpNote && el.exportInterpNoteText) {
      if (targetFps !== 48) {
        el.exportConvert48Btn?.classList.add('hidden');
        const forced48Count = readiness.forcedRifeCount + readiness.forcedFfmpegCount;
        if (forced48Count > 0) {
          el.exportInterpNote.classList.remove('hidden', 'is-rife');
          el.exportInterpNote.classList.add('warn');
          el.exportInterpNoteText.textContent =
            `${forced48Count} clip(s) are locked to 48 fps, but this project is 24 fps. To export at 48 fps, switch Project Settings to 48 fps and click "Convert In-Use Videos to 48 fps".`;
        } else {
          el.exportInterpNote.classList.add('hidden');
          el.exportInterpNote.classList.remove('warn', 'is-rife');
        }
      } else {
        el.exportInterpNote.classList.remove('hidden');
        if (readiness.convertingCount > 0) {
          el.exportInterpNote.classList.add('warn');
          el.exportInterpNote.classList.remove('is-rife');
          if (readiness.unconvertedCount > 0) {
            el.exportInterpNoteText.textContent =
              `Export locked: ${readiness.convertingCount} in-use video(s) are converting to 48 fps and ${readiness.unconvertedCount} more are still 24 fps. Click "Convert In-Use Videos to 48 fps" below or right-click clips → "Keep 24p".`;
            if (el.exportConvert48Btn) {
              el.exportConvert48Btn.classList.remove('hidden');
              el.exportConvert48Btn.disabled = Boolean(state.activeExportJob) || readiness.missingRife;
            }
          } else {
            const pctStr = readiness.convertingPercent > 0 ? ` (${readiness.convertingPercent}%)` : '';
            el.exportInterpNoteText.textContent =
              `Export locked: ${readiness.convertingCount} in-use video(s) are still converting to 48 fps${pctStr}… Export will unlock automatically when finished.`;
            el.exportConvert48Btn?.classList.add('hidden');
          }
        } else if (readiness.unconvertedCount > 0) {
          el.exportInterpNote.classList.add('warn');
          el.exportInterpNote.classList.remove('is-rife');
          if (readiness.missingRife) {
            el.exportInterpNoteText.textContent =
              `RIFE AI is not installed on this Mac and ${readiness.unconvertedCount} in-use video(s) require RIFE 48 fps conversion. Install RIFE, switch project engine to FFmpeg Native, or right-click clips → "Keep 24p".`;
            if (el.exportConvert48Btn) {
              el.exportConvert48Btn.classList.remove('hidden');
              el.exportConvert48Btn.disabled = true;
            }
          } else {
            el.exportInterpNoteText.textContent =
              `${readiness.unconvertedCount} in-use video(s) are still 24 fps — click "Convert In-Use Videos to 48 fps" below before exporting, or right-click clips → "Keep 24p" to duplicate frames.`;
            if (el.exportConvert48Btn) {
              el.exportConvert48Btn.classList.remove('hidden');
              el.exportConvert48Btn.disabled = Boolean(state.activeExportJob);
            }
          }
        } else {
          el.exportConvert48Btn?.classList.add('hidden');
          el.exportInterpNote.classList.remove('warn');
          el.exportInterpNote.classList.toggle('is-rife', interpEngine === 'rife');
          const extraNotes = [];
          if (readiness.keep24Count > 0) {
            extraNotes.push(`${readiness.keep24Count} clip(s) set to Keep 24p will duplicate frames 1 1 2 2…`);
          }
          if (readiness.forcedRifeCount > 0 || readiness.forcedFfmpegCount > 0) {
            extraNotes.push(`Locked clips: ${readiness.forcedRifeCount} RIFE, ${readiness.forcedFfmpegCount} FFmpeg.`);
          }
          const suffix = extraNotes.length > 0 ? ` ${extraNotes.join(' ')}` : '';
          el.exportInterpNoteText.textContent =
            `48 fps Export Ready (${interpEngine === 'rife' ? 'RIFE AI' : 'FFmpeg Native'}) — all in-use clips prepared.${suffix}`;
        }
      }
    }

    if (el.startExportBtn) {
      el.startExportBtn.disabled = Boolean(state.activeExportJob) || !readiness.ready;
    }

    el.exportCrfRow?.classList.toggle('hidden', rateMode !== 'crf');
    el.exportBitrateRow?.classList.toggle('hidden', rateMode !== 'bitrate');
    el.exportPresetRow?.classList.toggle('hidden', rateMode !== 'preset');

    if (el.exportCrfSlider && el.exportCrfInput && el.exportCrfMappedHint) {
      const crfVal = Math.max(14, Math.min(32, Math.round(Number(el.exportCrfInput.value) || 18)));
      const vtQ = Math.max(1, Math.min(100, Math.round(100 - crfVal * 1.8)));
      el.exportCrfMappedHint.textContent = `CRF ${crfVal} • VideoToolbox -q:v ${vtQ}`;
    }

    if (el.exportBitrateSlider && el.exportBitrateInput && el.exportBitrateMappedHint) {
      const mbps = Math.max(2, Math.min(80, Math.round(Number(el.exportBitrateInput.value) || 15)));
      const maxRate = Number((mbps * 1.5).toFixed(2));
      const bufSize = Number((mbps * 2).toFixed(2));
      el.exportBitrateMappedHint.textContent = `-b:v ${mbps}M -maxrate ${maxRate}M -bufsize ${bufSize}M`;
    }

    if (el.exportFilenameInput && (forceFilenameSync || !state.exportFilenameTouched)) {
      el.exportFilenameInput.value = buildDefaultExportFilename(resolution, codec, targetFps);
    }
  }

  function collectCustomExportPrefs() {
    const crf = Math.max(14, Math.min(32, Math.round(Number(el.exportCrfInput?.value) || 18)));
    const bitrateMbps = Math.max(2, Math.min(80, Math.round(Number(el.exportBitrateInput?.value) || 15)));
    return {
      resolution: el.exportResolutionSelect?.value || '1920x1080',
      codec: el.exportCodecSelect?.value === 'h265' ? 'h265' : 'h264',
      encoderMode: el.exportEncoderModeSelect?.value === 'software' ? 'software' : 'hardware',
      rateControlMode: el.exportRateControlSelect?.value || 'crf',
      crf,
      bitrateMbps,
      quality: el.exportQualitySelect?.value || 'high',
      audioBitrate: el.exportAudioBitrateSelect?.value || '192k',
    };
  }

  function syncAudioOnlyExportUI(items, currentFrames24) {
    if (!el.exportAudioOnlyCheckbox || !el.exportAudioOnlyLabel || !el.exportAudioOnlyMatchPill) return;
    const list = Array.isArray(items) ? items : [];
    const targetF = Math.max(0, Math.round(Number(currentFrames24) || 0));
    const matching = list.filter((it) => Number(it.timelineFrames24) > 0 && Number(it.timelineFrames24) === targetF);
    state.exportHistoryMatchingVideos = matching;

    if (matching.length === 0) {
      el.exportAudioOnlyCheckbox.checked = false;
      el.exportAudioOnlyCheckbox.disabled = true;
      el.exportAudioOnlyLabel.classList.add('is-disabled');
      el.exportAudioOnlyMatchPill.textContent = `0 matching (${targetF}f)`;
      el.exportAudioOnlyMatchPill.classList.remove('has-matches');
      if (el.exportAudioOnlyTargetRow) el.exportAudioOnlyTargetRow.classList.add('hidden');
      if (el.exportAudioOnlyVideoSelect) {
        el.exportAudioOnlyVideoSelect.innerHTML = '';
        el.exportAudioOnlyVideoSelect.disabled = true;
      }
      if (el.exportAudioOnlyHint) {
        el.exportAudioOnlyHint.textContent = `No exported video in History has the same length (${targetF}f). Export a full video first.`;
      }
    } else {
      el.exportAudioOnlyCheckbox.disabled = false;
      el.exportAudioOnlyLabel.classList.remove('is-disabled');
      el.exportAudioOnlyMatchPill.textContent = `${matching.length} matching (${targetF}f)`;
      el.exportAudioOnlyMatchPill.classList.add('has-matches');
      if (el.exportAudioOnlyTargetRow) el.exportAudioOnlyTargetRow.classList.remove('hidden');
      if (el.exportAudioOnlyVideoSelect) {
        const prevVal = el.exportAudioOnlyVideoSelect.value;
        el.exportAudioOnlyVideoSelect.innerHTML = '';
        for (const it of matching) {
          const opt = document.createElement('option');
          opt.value = it.filename;
          const resLabel = it.height ? `${it.height}p` : (it.width ? `${it.width}w` : '');
          const metaParts = [`${it.timelineFrames24}f`];
          if (resLabel) metaParts.push(resLabel);
          if (it.fps) metaParts.push(`${it.fps}fps`);
          metaParts.push(formatBytes(it.size || 0));
          opt.textContent = `${it.filename} (${metaParts.join(' • ')})`;
          el.exportAudioOnlyVideoSelect.appendChild(opt);
        }
        if (prevVal && matching.some((m) => m.filename === prevVal)) {
          el.exportAudioOnlyVideoSelect.value = prevVal;
        }
        el.exportAudioOnlyVideoSelect.disabled = !el.exportAudioOnlyCheckbox.checked;
      }
      if (el.exportAudioOnlyHint) {
        el.exportAudioOnlyHint.textContent = 'Replaces all audio on the selected History video while keeping video packets unchanged.';
      }
    }
    syncCustomExportModalHints(false);
  }

  async function loadAudioOnlyHistoryMatches(projectId) {
    if (!projectId) return;
    const currentFrames24 = getTotalTrack1Frames();
    if (el.exportAudioOnlyMatchPill) {
      el.exportAudioOnlyMatchPill.textContent = 'Checking history…';
      el.exportAudioOnlyMatchPill.classList.remove('has-matches');
    }
    if (el.exportAudioOnlyCheckbox) {
      el.exportAudioOnlyCheckbox.checked = false;
      el.exportAudioOnlyCheckbox.disabled = true;
    }
    if (el.exportAudioOnlyLabel) el.exportAudioOnlyLabel.classList.add('is-disabled');
    if (el.exportAudioOnlyTargetRow) el.exportAudioOnlyTargetRow.classList.add('hidden');
    state.exportHistoryMatchingVideos = [];
    try {
      const data = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/exports`);
      if (state.project?.id !== projectId) return;
      state.exportHistoryItems = Array.isArray(data.exports) ? data.exports : [];
      state.exportChunksItems = Array.isArray(data.chunks) ? data.chunks : [];
      state.exportHistoryLoadedForProjectId = projectId;
      syncAudioOnlyExportUI(state.exportHistoryItems, Number(data.currentTimelineFrames24) || currentFrames24);
    } catch {
      if (state.project?.id !== projectId) return;
      syncAudioOnlyExportUI([], currentFrames24);
    }
  }

  function openCustomExportModal() {
    if (!state.project) return;
    if ((state.project.tracks?.track1 || []).length === 0) {
      showToast('Add at least one clip to Track 1 before exporting.', 'warn');
      return;
    }
    if (state.activeExportJob) {
      syncExportModalRunningUI(true);
      el.exportModal.classList.remove('hidden');
      return;
    }

    const prefs = loadCustomExportPrefs(state.project.id);
    if (el.exportModalTitle) {
      el.exportModalTitle.textContent =
        getProjectTargetFps() === 48
          ? `Custom Export Settings (48 fps • ${getProjectInterpEngine() === 'rife' ? 'RIFE AI' : 'FFmpeg'})`
          : 'Custom Export Settings (24 fps)';
    }
    el.exportFormArea?.classList.remove('hidden');
    el.startExportBtn.classList.remove('hidden');
    el.startExportBtn.disabled = false;
    el.exportProgressArea.classList.add('hidden');
    el.exportDoneActions.classList.add('hidden');
    el.exportProgressBar?.classList.remove('cancelled');
    syncExportModalRunningUI(false);

    if (el.exportResolutionSelect) el.exportResolutionSelect.value = prefs.resolution;
    if (el.exportCodecSelect) el.exportCodecSelect.value = prefs.codec;
    if (el.exportEncoderModeSelect) el.exportEncoderModeSelect.value = prefs.encoderMode;
    if (el.exportRateControlSelect) el.exportRateControlSelect.value = prefs.rateControlMode;
    if (el.exportCrfSlider) el.exportCrfSlider.value = String(prefs.crf);
    if (el.exportCrfInput) el.exportCrfInput.value = String(prefs.crf);
    if (el.exportBitrateSlider) el.exportBitrateSlider.value = String(prefs.bitrateMbps);
    if (el.exportBitrateInput) el.exportBitrateInput.value = String(prefs.bitrateMbps);
    if (el.exportQualitySelect) el.exportQualitySelect.value = prefs.quality;
    if (el.exportAudioBitrateSelect) el.exportAudioBitrateSelect.value = prefs.audioBitrate;
    if (el.exportAudioOnlyCheckbox) {
      el.exportAudioOnlyCheckbox.checked = false;
      el.exportAudioOnlyCheckbox.disabled = true;
    }
    if (el.exportAudioOnlyLabel) el.exportAudioOnlyLabel.classList.add('is-disabled');
    if (el.exportAudioOnlyTargetRow) el.exportAudioOnlyTargetRow.classList.add('hidden');

    state.exportFilenameTouched = false;
    syncCustomExportModalHints(true);
    el.exportModal.classList.remove('hidden');
    loadAudioOnlyHistoryMatches(state.project.id);
  }

  function syncExportModalRunningUI(isRunning) {
    const running = Boolean(isRunning);
    if (el.exportRenderingLoader) {
      el.exportRenderingLoader.classList.toggle('hidden', !running);
    }
    if (el.abortExportBtn) {
      el.abortExportBtn.classList.toggle('hidden', !running);
      el.abortExportBtn.disabled = !running || Boolean(state.activeExportJob?.cancelling);
    }
    if (el.cancelExportBtn) {
      el.cancelExportBtn.classList.toggle('hidden', running);
    }
    if (el.startExportBtn) {
      const isAudioOnly = Boolean(el.exportAudioOnlyCheckbox?.checked);
      const canStart = isAudioOnly
        ? Boolean(el.exportAudioOnlyVideoSelect?.value)
        : getProject48ExportReadiness().ready;
      el.startExportBtn.disabled = running || !canStart;
    }
    if (el.exportConvert48Btn && running) {
      el.exportConvert48Btn.disabled = true;
    }
  }

  function closeCancelExportConfirmModal() {
    if (el.cancelExportConfirmModal) {
      el.cancelExportConfirmModal.classList.add('hidden');
    }
  }

  function openCancelExportConfirmModal() {
    if (!state.activeExportJob || state.activeExportJob.cancelling) return;
    if (!el.cancelExportConfirmModal) return;
    const fname = state.activeExportJob.filename;
    if (el.cancelExportConfirmMessage) {
      el.cancelExportConfirmMessage.innerHTML = fname
        ? `Are you sure you want to stop rendering <strong>${escapeHtml(fname)}</strong>? Any unfinished video file will be deleted.`
        : 'Are you sure you want to stop rendering? Any unfinished video file will be deleted.';
    }
    if (el.confirmCancelExportBtn) el.confirmCancelExportBtn.disabled = false;
    el.cancelExportConfirmModal.classList.remove('hidden');
  }

  function finishExportUIAsCancelled() {
    if (state.exportPollTimer) {
      clearInterval(state.exportPollTimer);
      state.exportPollTimer = null;
    }
    state.activeExportJob = null;
    closeCancelExportConfirmModal();
    if (el.exportStatusText) el.exportStatusText.textContent = 'Export cancelled.';
    el.exportProgressBar?.classList.add('cancelled');
    syncExportModalRunningUI(false);
    showToast('Video export cancelled.', 'info');
  }

  async function confirmCancelActiveExport() {
    closeCancelExportConfirmModal();
    const active = state.activeExportJob;
    if (!active || active.cancelling) return;
    active.cancelling = true;
    syncExportModalRunningUI(true);
    if (el.exportStatusText) el.exportStatusText.textContent = 'Cancelling export...';

    if (!active.jobId) {
      // Export is still flushing/saving before POST /export resolves
      return;
    }

    try {
      const res = await apiJson(
        `/api/projects/${encodeURIComponent(active.projectId)}/exports/${encodeURIComponent(active.jobId)}/cancel`,
        { method: 'POST' }
      );
      if (res?.job?.status === 'cancelled' && state.activeExportJob === active) {
        finishExportUIAsCancelled();
      }
    } catch (err) {
      if (state.activeExportJob === active) {
        finishExportUIAsCancelled();
      }
      if (err && err.message && !String(err.message).toLowerCase().includes('not found')) {
        showToast(err.message, 'error');
      }
    }
  }

  async function runExportJob(exportPayload) {
    if (!state.project) return;
    const activeProjectId = state.project.id;
    state.activeExportJob = {
      projectId: activeProjectId,
      jobId: null,
      filename: exportPayload.filename || '',
      cancelling: false,
    };
    el.exportProgressArea.classList.remove('hidden');
    el.exportDoneActions.classList.add('hidden');
    el.exportProgressBar?.classList.remove('cancelled');
    el.exportStatusText.textContent = 'Saving latest edits and starting FFmpeg...';
    el.exportPercentText.textContent = '0%';
    el.exportProgressBar.style.width = '0%';
    syncExportModalRunningUI(true);

    try {
      await flushProjectSaveNow();
      if (!state.activeExportJob || state.activeExportJob.cancelling) {
        finishExportUIAsCancelled();
        return;
      }

      // Pre-bake active text overlays (Canvas2D -> PNG / kinetic RGBA .mov) before starting FFmpeg export
      const tr = getTextRenderer();
      const totalT1ForText = getTotalTrack1Frames();
      const activeTexts = (!exportPayload.audioOnly && tr)
        ? (state.project.texts || []).filter(
            (tc) => (Number(tc.opacity ?? 1) > 0.001) && (tc.startFrame || 0) < totalT1ForText
          )
        : [];
      if (activeTexts.length > 0 && tr) {
        const resParts = String(exportPayload.resolution || '1920x1080').split('x');
        const outW = parseInt(resParts[0], 10) || 1920;
        const outH = parseInt(resParts[1], 10) || 1080;
        const outFps = state.project.targetFps === 48 ? 48 : 24;
        const hashByTextId = {};
        const clipByHash = new Map();
        for (const tc of activeTexts) {
          const ah = tr.computeTextAssetKey(tc, outW, outH, outFps);
          hashByTextId[tc.id] = ah;
          if (!clipByHash.has(ah)) clipByHash.set(ah, tc);
        }
        const uniqueHashes = Array.from(clipByHash.keys());
        let existingMap = {};
        try {
          const checkRes = await apiJson(`/api/projects/${activeProjectId}/text-assets/check`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ hashes: uniqueHashes }),
          });
          existingMap = checkRes?.existing || {};
        } catch (_) {
          existingMap = {};
        }
        const missingHashes = uniqueHashes.filter((h) => !existingMap[h]);
        for (let i = 0; i < missingHashes.length; i += 1) {
          if (!state.activeExportJob || state.activeExportJob.cancelling) {
            finishExportUIAsCancelled();
            return;
          }
          const h = missingHashes[i];
          const tc = clipByHash.get(h);
          el.exportStatusText.textContent = `Rendering text overlays (${i + 1}/${missingHashes.length})...`;
          const baked = await tr.bakeTextAssetForExport(tc, outW, outH, outFps);
          await apiJson(`/api/projects/${activeProjectId}/text-assets`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(baked),
          });
        }
        exportPayload.textAssetHashes = hashByTextId;
      }

      const { job } = await apiJson(`/api/projects/${activeProjectId}/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(exportPayload),
      });

      if (state.activeExportJob) {
        state.activeExportJob.jobId = job.id;
        state.activeExportJob.filename = job.filename || state.activeExportJob.filename;
      }

      if (state.activeExportJob?.cancelling) {
        try {
          const cancelRes = await apiJson(
            `/api/projects/${encodeURIComponent(activeProjectId)}/exports/${encodeURIComponent(job.id)}/cancel`,
            { method: 'POST' }
          );
          if (cancelRes?.job?.status === 'cancelled') {
            finishExportUIAsCancelled();
            return;
          }
        } catch {
          finishExportUIAsCancelled();
          return;
        }
      }

      const formatExportStatus = (j) => {
        if (state.activeExportJob?.cancelling || j.status === 'cancelling') {
          return 'Cancelling export...';
        }
        if (j.stage === 'audio_mux' || j.audioOnly) {
          return 'Replacing audio (video copied unchanged)...';
        }
        if (j.stage === 'rife') {
          return `RIFE AI interpolating clips (${j.percent || 0}%)...`;
        }
        if (j.stage === 'ai_morph') {
          return `Generating AI Morph bridges (${j.percent || 0}%)...`;
        }
        const reusedNote = j.reusedChunks > 0 ? ` (${j.reusedChunks} cached)` : '';
        if (j.stage === 'concat') {
          return `Joining ${j.chunkCount} parts into final MP4${reusedNote}...`;
        }
        const fpsLabel = j.targetFps === 48 ? '48 fps ' : '';
        if (j.chunked && j.chunkCount > 1) {
          return `Rendering part ${j.currentChunk || 1}/${j.chunkCount}${reusedNote} ${fpsLabel}(${j.encoderUsed})...`;
        }
        return `Rendering ${fpsLabel}(${j.encoderUsed})...`;
      };

      el.exportStatusText.textContent = formatExportStatus(job);

      if (state.exportPollTimer) clearInterval(state.exportPollTimer);
      state.exportPollTimer = setInterval(async () => {
        try {
          const data = await apiJson(`/api/projects/${activeProjectId}/exports/${job.id}`);
          const j = data.job;
          el.exportPercentText.textContent = `${j.percent}%`;
          el.exportProgressBar.style.width = `${j.percent}%`;

          if (j.status === 'running') {
            el.exportStatusText.textContent = formatExportStatus(j);
          } else if (j.status === 'cancelling') {
            if (state.activeExportJob) state.activeExportJob.cancelling = true;
            syncExportModalRunningUI(true);
            el.exportStatusText.textContent = 'Cancelling export...';
          } else if (j.status === 'cancelled') {
            finishExportUIAsCancelled();
          } else if (j.status === 'completed') {
            clearInterval(state.exportPollTimer);
            state.exportPollTimer = null;
            state.activeExportJob = null;
            closeCancelExportConfirmModal();
            el.exportStatusText.textContent = j.audioOnly
              ? 'Audio replaced! (Video unchanged)'
              : j.chunked
                ? `Export complete! (${j.chunkCount} parts${j.reusedChunks > 0 ? `, ${j.reusedChunks} reused from cache` : ''})`
                : 'Export complete!';
            el.exportDownloadLink.href = `/api/projects/${activeProjectId}/exports/file/${encodeURIComponent(j.filename)}`;
            el.exportSavedPathNote.textContent = `Saved in project exports/${j.filename}`;
            el.exportDoneActions.classList.remove('hidden');
            syncExportModalRunningUI(false);
            showToast(`Exported ${j.filename}`, 'success');
          } else if (j.status === 'failed') {
            clearInterval(state.exportPollTimer);
            state.exportPollTimer = null;
            state.activeExportJob = null;
            closeCancelExportConfirmModal();
            el.exportStatusText.textContent = `Export failed: ${j.error || 'Unknown error'}`;
            syncExportModalRunningUI(false);
            showToast('FFmpeg export failed', 'error');
          }
        } catch (err) {
          clearInterval(state.exportPollTimer);
          state.exportPollTimer = null;
          state.activeExportJob = null;
          closeCancelExportConfirmModal();
          el.exportStatusText.textContent = `Error: ${err.message}`;
          syncExportModalRunningUI(false);
        }
      }, 450);
    } catch (err) {
      if (state.activeExportJob?.cancelling) {
        finishExportUIAsCancelled();
        return;
      }
      state.activeExportJob = null;
      closeCancelExportConfirmModal();
      el.exportStatusText.textContent = `Export error: ${err.message}`;
      syncExportModalRunningUI(false);
      showToast(err.message, 'error');
    }
  }

  function triggerQuickExport() {
    if (!state.project) return;
    if ((state.project.tracks?.track1 || []).length === 0) {
      showToast('Add at least one clip to Track 1 before exporting.', 'warn');
      return;
    }
    if (state.activeExportJob) {
      syncExportModalRunningUI(true);
      el.exportModal.classList.remove('hidden');
      return;
    }
    const targetFps = getProjectTargetFps();
    const interpolationEngine = getProjectInterpEngine();
    const readiness = getProject48ExportReadiness();
    if (targetFps === 48 && !readiness.ready) {
      openCustomExportModal();
      const msg =
        readiness.convertingCount > 0
          ? `Cannot start export while ${readiness.convertingCount} video(s) are still converting to 48 fps.`
          : `${readiness.unconvertedCount} in-use video(s) are still 24 fps — click "Convert In-Use Videos to 48 fps" first or set clips to "Keep 24p".`;
      showToast(msg, 'warn');
      return;
    }
    const forced48Count = readiness.forcedRifeCount + readiness.forcedFfmpegCount;
    if (targetFps === 24 && forced48Count > 0) {
      showToast(
        `${forced48Count} clip(s) are locked to 48 fps, but this project is 24 fps. Switch Project Settings to 48 fps and convert to export at 48 fps.`,
        'warn'
      );
    }
    if (el.exportModalTitle) {
      el.exportModalTitle.textContent =
        targetFps === 48
          ? `Export Final gCut Video (1080p • 48 fps ${interpolationEngine === 'rife' ? 'RIFE' : 'FFmpeg'} • H.264)`
          : 'Export Final gCut Video (1080p • H.264 • 192k AAC)';
    }
    el.exportFormArea?.classList.add('hidden');
    el.startExportBtn.classList.add('hidden');
    el.exportModal.classList.remove('hidden');

    runExportJob({
      resolution: '1920x1080',
      codec: 'h264',
      encoderMode: 'hardware',
      rateControlMode: 'preset',
      quality: 'high',
      audioBitrate: '192k',
      filename: buildDefaultExportFilename('1920x1080', 'h264', targetFps),
    });
  }

  function closeExportHistoryModal() {
    if (el.cleanExportChunksConfirmBar) el.cleanExportChunksConfirmBar.classList.add('hidden');
    if (el.exportHistoryModal) {
      el.exportHistoryModal.classList.add('hidden');
    }
  }

  function renderExportHistoryList(items, exportsDir = '') {
    if (el.exportHistoryPathNote) {
      el.exportHistoryPathNote.innerHTML = exportsDir
        ? `<span class="material-symbols-rounded">folder_open</span><span>Folder: <code>${escapeHtml(exportsDir)}</code></span>`
        : `<span class="material-symbols-rounded">folder_open</span><span>Rendered MP4 deliverables saved in active project <code>exports/</code></span>`;
    }
    if (el.exportHistoryCountPill) {
      el.exportHistoryCountPill.textContent = String((items || []).length);
    }
    if (!el.exportHistoryList) return;
    el.exportHistoryList.innerHTML = '';
    if (!items || items.length === 0) {
      el.exportHistoryList.innerHTML = '<div class="empty-hint">No exported MP4 files found for this project yet.</div>';
      return;
    }

    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'export-history-row';

      const info = document.createElement('div');
      info.className = 'export-history-info';
      const dateStr = item.createdAt ? new Date(item.createdAt).toLocaleString() : 'Unknown';
      const tags = [];
      if (Number(item.timelineFrames24) > 0) tags.push(`<span class="export-chunk-tag">${Number(item.timelineFrames24)}f</span>`);
      if (Number(item.width) > 0 && Number(item.height) > 0) tags.push(`<span class="export-chunk-tag">${item.width}×${item.height}</span>`);
      if (Number(item.fps) > 0) tags.push(`<span class="export-chunk-tag">${item.fps} fps</span>`);
      if (item.codec) tags.push(`<span class="export-chunk-tag">${escapeHtml(String(item.codec).toUpperCase())}</span>`);
      if (item.audioOnly) tags.push('<span class="export-chunk-tag">Audio Replaced</span>');
      info.innerHTML = `
        <div class="export-history-name" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</div>
        <div class="export-history-meta">${escapeHtml(dateStr)} • ${formatBytes(item.size)}${tags.length ? `<span class="export-history-row-badges">${tags.join('')}</span>` : ''}</div>
      `;

      const actions = document.createElement('div');
      actions.className = 'export-history-actions';

      const dlLink = document.createElement('a');
      dlLink.href = item.downloadUrl;
      dlLink.download = item.filename;
      dlLink.className = 'btn btn-tonal btn-sm';
      dlLink.innerHTML = '<span class="material-symbols-rounded">download</span><span>Download</span>';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-sm';
      delBtn.title = `Delete "${item.filename}" from disk`;
      delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span><span>Delete</span>';
      delBtn.onclick = async () => {
        if (!state.project) return;
        if (!window.confirm(`Permanently delete "${item.filename}" from disk? This cannot be undone.`)) {
          return;
        }
        delBtn.disabled = true;
        try {
          await apiJson(
            `/api/projects/${state.project.id}/exports/file/${encodeURIComponent(item.filename)}`,
            { method: 'DELETE' }
          );
          showToast(`Deleted "${item.filename}" from disk`, 'success');
          await refreshExportHistoryList();
        } catch (err) {
          delBtn.disabled = false;
          showToast(`Failed to delete export: ${err.message}`, 'error');
        }
      };

      actions.append(dlLink, delBtn);
      row.append(info, actions);
      el.exportHistoryList.appendChild(row);
    }
  }

  function formatChunkTimecode(frameIdx) {
    const totalSec = Math.max(0, (Number(frameIdx) || 0) / FPS);
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function renderExportChunksList(chunks, totalBytes = 0) {
    const list = Array.isArray(chunks) ? chunks : [];
    const bytesNum = Number(totalBytes) || list.reduce((acc, c) => acc + (Number(c.size) || 0), 0);
    if (el.exportChunksSummaryPill) {
      el.exportChunksSummaryPill.textContent = list.length === 0
        ? '0 chunks'
        : `${list.length} chunk${list.length === 1 ? '' : 's'} • ${formatBytes(bytesNum)}`;
    }
    if (el.cleanExportChunksBtn) {
      el.cleanExportChunksBtn.disabled = list.length === 0;
    }
    if (list.length === 0 && el.cleanExportChunksConfirmBar) {
      el.cleanExportChunksConfirmBar.classList.add('hidden');
    }
    if (!el.exportChunksList) return;
    el.exportChunksList.innerHTML = '';
    if (list.length === 0) {
      el.exportChunksList.innerHTML = '<div class="empty-hint">No saved export chunks yet. Long exports store reusable parts here.</div>';
      return;
    }
    for (const ch of list) {
      const row = document.createElement('div');
      row.className = 'export-chunk-row';

      const info = document.createElement('div');
      info.className = 'export-chunk-info';
      const hasSeg = Number.isInteger(ch.segmentIndex);
      const hasSpan = Number.isInteger(ch.startFrame) && Number.isInteger(ch.endFrame);
      const titleText = hasSeg
        ? `Part ${ch.segmentIndex + 1}${hasSpan ? ` (${formatChunkTimecode(ch.startFrame)} → ${formatChunkTimecode(ch.endFrame)})` : ''}`
        : ch.filename;
      const dateStr = ch.createdAt ? new Date(ch.createdAt).toLocaleString() : 'Unknown';
      const tags = [`<span class="export-chunk-tag" title="${escapeHtml(ch.filename)}">${escapeHtml(ch.filename)}</span>`];
      if (Number(ch.outW) > 0 && Number(ch.outH) > 0) tags.push(`<span class="export-chunk-tag">${ch.outW}×${ch.outH}</span>`);
      if (Number(ch.outFps) > 0) tags.push(`<span class="export-chunk-tag">${ch.outFps} fps</span>`);
      if (ch.codec) tags.push(`<span class="export-chunk-tag">${escapeHtml(String(ch.codec).toUpperCase())}</span>`);
      tags.push(`<span class="export-chunk-tag">${formatBytes(ch.size || 0)}</span>`);
      tags.push(`<span>${escapeHtml(dateStr)}</span>`);
      info.innerHTML = `
        <div class="export-chunk-title" title="${escapeHtml(ch.filename)}">${escapeHtml(titleText)}</div>
        <div class="export-chunk-meta-tags">${tags.join('')}</div>
      `;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-outlined btn-sm';
      delBtn.title = `Delete chunk "${ch.filename}"`;
      delBtn.innerHTML = '<span class="material-symbols-rounded">delete</span>';
      delBtn.onclick = async () => {
        if (!state.project) return;
        delBtn.disabled = true;
        try {
          await apiJson(
            `/api/projects/${encodeURIComponent(state.project.id)}/exports/chunks/${encodeURIComponent(ch.filename)}`,
            { method: 'DELETE' }
          );
          showToast(`Deleted chunk "${ch.filename}"`, 'success');
          await refreshExportHistoryList();
        } catch (err) {
          delBtn.disabled = false;
          showToast(`Failed to delete chunk: ${err.message}`, 'error');
        }
      };

      row.append(info, delBtn);
      el.exportChunksList.appendChild(row);
    }
  }

  async function refreshExportHistoryList() {
    if (!state.project) return;
    try {
      const data = await apiJson(`/api/projects/${state.project.id}/exports`);
      state.exportHistoryItems = Array.isArray(data.exports) ? data.exports : [];
      state.exportChunksItems = Array.isArray(data.chunks) ? data.chunks : [];
      state.exportHistoryLoadedForProjectId = state.project.id;
      renderExportHistoryList(state.exportHistoryItems, data.exportsDir || '');
      renderExportChunksList(state.exportChunksItems, Number(data.chunksTotalBytes) || 0);
    } catch (err) {
      if (el.exportHistoryList) {
        el.exportHistoryList.innerHTML = `<div class="empty-hint">Failed to load export history: ${escapeHtml(err.message)}</div>`;
      }
      showToast(err.message, 'error');
    }
  }

  function openExportHistoryModal() {
    if (!state.project) {
      showToast('Open a project first.', 'warn');
      return;
    }
    if (!el.exportHistoryModal) return;
    if (el.cleanExportChunksConfirmBar) el.cleanExportChunksConfirmBar.classList.add('hidden');
    el.exportHistoryModal.classList.remove('hidden');
    if (el.exportHistoryList) {
      el.exportHistoryList.innerHTML = '<div class="empty-hint">Loading export history...</div>';
    }
    if (el.exportChunksList) {
      el.exportChunksList.innerHTML = '<div class="empty-hint">Loading saved export chunks...</div>';
    }
    refreshExportHistoryList();
  }

  function startExport() {
    if (!state.project) return;
    const prefs = collectCustomExportPrefs();
    saveCustomExportPrefs(state.project.id, prefs);

    if (el.exportAudioOnlyCheckbox?.checked) {
      const baseExportFilename = el.exportAudioOnlyVideoSelect?.value || '';
      if (!baseExportFilename) {
        showToast('Select a matching History video first.', 'warn');
        return;
      }
      const stem = baseExportFilename.replace(/\.mp4$/i, '').trim() || 'export';
      const filename = el.exportFilenameInput?.value.trim() || `${stem}_audio.mp4`;
      runExportJob({
        audioOnly: true,
        baseExportFilename,
        audioBitrate: prefs.audioBitrate,
        filename,
      });
      return;
    }

    const readiness = getProject48ExportReadiness();
    if (!readiness.ready) {
      syncCustomExportModalHints(false);
      const msg =
        readiness.convertingCount > 0
          ? `Cannot start export while ${readiness.convertingCount} video(s) are still converting to 48 fps.`
          : `${readiness.unconvertedCount} in-use video(s) are still 24 fps — click "Convert In-Use Videos to 48 fps" first or set clips to "Keep 24p".`;
      showToast(msg, 'warn');
      return;
    }
    const filename =
      el.exportFilenameInput?.value.trim() ||
      buildDefaultExportFilename(prefs.resolution, prefs.codec, getProjectTargetFps());
    runExportJob({
      ...prefs,
      filename,
    });
  }

  // -------------------------------------------------------------------------
  // Event Wiring
  // -------------------------------------------------------------------------
  function wireEvents() {
    [['A', el.videoPlayerA], ['B', el.videoPlayerB]].forEach(([slot, player]) => {
      const completePausedSwap = () => {
        const st = state.slotState[slot];
        const target = state.pausedSwapTarget;
        if (
          !state.isPlaying &&
          !state.previewSourceId &&
          target &&
          target.slot === slot &&
          target.loadToken === st?.loadToken &&
          isSlotFrameReady(slot, player)
        ) {
          state.pausedSwapTarget = null;
          const oldSlot = slot === 'A' ? 'B' : 'A';
          const oldPlayer = oldSlot === 'A' ? el.videoPlayerA : el.videoPlayerB;
          if (!oldPlayer.paused) oldPlayer.pause();
          oldPlayer.classList.remove('preloading');
          swapActiveVideoSlot(slot);
        }
      };

      player.addEventListener('loadedmetadata', () => {
        const st = state.slotState[slot];
        if (!st) return;
        const pending = st.pendingSeekSec;
        if (pending !== null && pending !== undefined && !player.seeking) {
          const clamped = clampSeekSecForPlayer(player, pending);
          st.pendingSeekSec = null;
          st.preseekedSec = clamped;
          if (Math.abs(player.currentTime - clamped) > 0.0005) {
            st.frameReady = false;
            player.currentTime = clamped;
          } else if (player.readyState >= 2) {
            st.frameReady = true;
          }
        }
        if (slot === 'A' && state.previewSourceId && state.previewSourceType === 'video') {
          updateSourceProgressUI(player.currentTime || 0, getSourcePreviewTotalSec());
          if (state.sourcePreviewPlaying && player.paused) {
            player.play().catch(() => {});
          }
        }
        completePausedSwap();
      });

      const onFrameReadyEvent = () => {
        const st = state.slotState[slot];
        if (!st) return;
        if (player.readyState >= 2 && !player.seeking) {
          st.frameReady = true;
        }
        completePausedSwap();
        if (slot === state.activeVideoSlot) renderActiveLutPreviewFrame();
      };
      player.addEventListener('loadeddata', onFrameReadyEvent);
      player.addEventListener('canplay', onFrameReadyEvent);
      player.addEventListener('seeked', onFrameReadyEvent);

      player.addEventListener('playing', () => {
        const st = state.slotState[slot];
        if (!st) return;
        st.playPending = false;
        st.frameReady = true;
        st.lastProgressAt = performance.now();
        st.lastPlaybackTime = player.currentTime || 0;
      });
      player.addEventListener('pause', () => {
        const st = state.slotState[slot];
        if (st) st.playPending = false;
      });

      if (slot === 'A') {
        player.addEventListener('ended', () => {
          if (state.previewSourceId && state.previewSourceType === 'video') {
            updateSourceProgressUI(getSourcePreviewTotalSec(), getSourcePreviewTotalSec(), { forceSliderValue: true });
            pauseSourcePreview();
          }
        });
      }
    });

    if (el.sourceAudioPlayer) {
      el.sourceAudioPlayer.addEventListener('loadedmetadata', () => {
        const pending = state.sourceAudioState?.pendingSeekSec;
        if (pending !== null && pending !== undefined && !el.sourceAudioPlayer.seeking) {
          el.sourceAudioPlayer.currentTime = pending;
          state.sourceAudioState.pendingSeekSec = null;
        }
        if (state.previewSourceId && state.previewSourceType === 'audio') {
          updateSourceProgressUI(el.sourceAudioPlayer.currentTime || 0, getSourcePreviewTotalSec());
          if (state.sourcePreviewPlaying && el.sourceAudioPlayer.paused) {
            el.sourceAudioPlayer.play().catch(() => {});
          }
        }
      });
      el.sourceAudioPlayer.addEventListener('ended', () => {
        if (state.previewSourceId && state.previewSourceType === 'audio') {
          updateSourceProgressUI(getSourcePreviewTotalSec(), getSourcePreviewTotalSec(), { forceSliderValue: true });
          pauseSourcePreview();
        }
      });
    }

    if (el.exitSourcePreviewBtn) {
      el.exitSourcePreviewBtn.onclick = () => exitSourcePreview({ restorePreview: true });
    }
    const seekActiveSourcePreview = (targetSec) => {
      if (!state.previewSourceId) return;
      const totalSec = getSourcePreviewTotalSec();
      const clampedSec = Math.max(0, Math.min(totalSec, Number(targetSec) || 0));
      const activePlayer = getActiveSourcePreviewPlayer();
      const pendingTarget = state.previewSourceType === 'audio' ? state.sourceAudioState : state.slotState.A;
      if (activePlayer && activePlayer.readyState >= 1) {
        activePlayer.currentTime = clampedSec;
        if (pendingTarget) pendingTarget.pendingSeekSec = null;
      } else if (pendingTarget) {
        pendingTarget.pendingSeekSec = clampedSec;
      }
      updateSourceProgressUI(clampedSec, totalSec, { forceSliderValue: true });
    };
    if (el.sourceProgressSlider) {
      const finishSourceScrub = () => {
        if (!state.sourcePreviewScrubbing) return;
        const shouldResume = state.sourcePreviewWasPlaying && Boolean(state.previewSourceId);
        state.sourcePreviewScrubbing = false;
        state.sourcePreviewWasPlaying = false;
        if (shouldResume) {
          resumeSourcePreview();
        }
      };
      el.sourceProgressSlider.addEventListener('pointerdown', () => {
        if (!state.previewSourceId) return;
        state.sourcePreviewScrubbing = true;
        state.sourcePreviewWasPlaying = state.sourcePreviewPlaying;
        if (state.sourcePreviewPlaying) {
          pauseSourcePreview();
        }
      });
      el.sourceProgressSlider.addEventListener('input', () => {
        if (!state.previewSourceId) return;
        seekActiveSourcePreview(el.sourceProgressSlider.value);
      });
      el.sourceProgressSlider.addEventListener('pointerup', finishSourceScrub);
      el.sourceProgressSlider.addEventListener('change', finishSourceScrub);
      window.addEventListener('mouseup', finishSourceScrub);
    }
    if (el.sourceAudioWaveCanvas) {
      const seekCanvasClientX = (clientX) => {
        if (!state.previewSourceId || state.previewSourceType !== 'audio') return;
        const rect = el.sourceAudioWaveCanvas.getBoundingClientRect();
        const frac = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
        seekActiveSourcePreview(frac * getSourcePreviewTotalSec());
      };
      el.sourceAudioWaveCanvas.addEventListener('pointerdown', (e) => {
        if (!state.previewSourceId || state.previewSourceType !== 'audio') return;
        e.preventDefault();
        state.sourcePreviewScrubbing = true;
        state.sourcePreviewWasPlaying = state.sourcePreviewPlaying;
        if (state.sourcePreviewPlaying) {
          pauseSourcePreview();
        }
        seekCanvasClientX(e.clientX);
        const onMove = (me) => seekCanvasClientX(me.clientX);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          const shouldResume = state.sourcePreviewWasPlaying && Boolean(state.previewSourceId);
          state.sourcePreviewScrubbing = false;
          state.sourcePreviewWasPlaying = false;
          if (shouldResume) {
            resumeSourcePreview();
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    }

    if (el.timelineSection) {
      el.timelineSection.addEventListener(
        'mousedown',
        () => {
          if (state.previewSourceId) {
            exitSourcePreview({ restorePreview: true });
          }
        },
        true
      );
    }

    el.themeToggleBtn.onclick = () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
    };

    el.projectsBtn.onclick = openProjectsModal;
    el.closeProjectsModalBtn.onclick = closeProjectsModal;
    if (el.showNewTagInputBtn && el.createTagInlineForm && el.newProjectTagInput) {
      el.showNewTagInputBtn.onclick = () => {
        el.showNewTagInputBtn.classList.add('hidden');
        el.createTagInlineForm.classList.remove('hidden');
        el.newProjectTagInput.value = '';
        el.newProjectTagInput.focus();
      };
      if (el.cancelNewTagBtn) {
        el.cancelNewTagBtn.onclick = hideInlineNewTagForm;
      }
      el.createTagInlineForm.onsubmit = async (e) => {
        e.preventDefault();
        const raw = el.newProjectTagInput.value;
        const created = await createCustomProjectTag(raw);
        if (created) {
          hideInlineNewTagForm();
          showToast(`Created tag "${created}".`, 'success');
        }
      };
    }
    if (el.closeProjectTagPopoverBtn) {
      el.closeProjectTagPopoverBtn.onclick = closeProjectTagPopover;
    }
    if (el.projectTagPopoverCreateForm && el.projectTagPopoverInput) {
      el.projectTagPopoverCreateForm.onsubmit = async (e) => {
        e.preventDefault();
        const proj = state.projectsList.find((p) => p.id === state.tagPopoverProjectId);
        const created = await createCustomProjectTag(el.projectTagPopoverInput.value);
        if (created) {
          el.projectTagPopoverInput.value = '';
          if (proj) {
            const cur = Array.isArray(proj.tags) ? proj.tags.slice() : [];
            if (!cur.some((t) => t.toLowerCase() === created.toLowerCase())) {
              await updateProjectTags(proj, [...cur, created]);
            } else {
              renderProjectTagPopoverContent(proj);
            }
          }
        }
      };
    }
    if (el.importProjectZipBtn && el.importProjectZipInput) {
      el.importProjectZipBtn.onclick = () => el.importProjectZipInput.click();
      el.importProjectZipInput.onchange = async (e) => {
        const file = e.target.files?.[0];
        el.importProjectZipInput.value = '';
        if (file) await importProjectZipFile(file);
      };
    }
    if (el.projectFullExportCheckbox) {
      el.projectFullExportCheckbox.onchange = syncProjectFullExportUI;
      syncProjectFullExportUI();
    }
    if (el.newProjectFpsSelect) {
      el.newProjectFpsSelect.onchange = syncCreateProjectOptionsUI;
    }
    if (el.newProjectInterpEngineSelect) {
      el.newProjectInterpEngineSelect.onchange = syncCreateProjectOptionsUI;
    }
    if (el.projectFpsBtn) {
      el.projectFpsBtn.onclick = openProjectSettingsModal;
    }
    if (el.interpStatusBadge) {
      el.interpStatusBadge.onclick = (e) => {
        e.stopPropagation();
        toggleInterpQueuePopover();
      };
    }
    if (el.closeInterpQueueBtn) {
      el.closeInterpQueueBtn.onclick = closeInterpQueuePopover;
    }
    if (el.previewStage) {
      el.previewStage.addEventListener('dblclick', (e) => {
        if (state.previewSourceId || state.fullscreenActive || !state.project) return;
        if (e.target && e.target.closest && e.target.closest('#expandedPreviewHud, #fullscreenHud, .source-audio-overlay')) return;
        toggleExpandedPreviewMode();
      });
    }
    if (el.expandedPreviewHud) {
      ['mousedown', 'click', 'dblclick'].forEach((ev) => {
        el.expandedPreviewHud.addEventListener(ev, (e) => e.stopPropagation());
      });
      if (el.expPlayBtn) el.expPlayBtn.onclick = () => { if (!state.isPlaying) startPlayback(); };
      if (el.expPauseBtn) el.expPauseBtn.onclick = () => { if (state.isPlaying) stopPlayback(); };
      if (el.expTrimLeftBtn) el.expTrimLeftBtn.onclick = () => trimLeftAtPlayhead();
      if (el.expSplitBtn) el.expSplitBtn.onclick = () => splitAtPlayhead();
      if (el.expTrimRightBtn) el.expTrimRightBtn.onclick = () => trimRightAtPlayhead();
      if (el.expExitBtn) el.expExitBtn.onclick = () => exitExpandedPreviewMode();
    }
    if (el.closeProjectSettingsModalBtn) {
      el.closeProjectSettingsModalBtn.onclick = closeProjectSettingsModal;
    }
    if (el.projectSettingsCancelBtn) {
      el.projectSettingsCancelBtn.onclick = closeProjectSettingsModal;
    }
    if (el.projectSettingsSaveBtn) {
      el.projectSettingsSaveBtn.onclick = saveProjectSettings;
    }
    if (el.convertProject48Btn) {
      el.convertProject48Btn.onclick = () => convertProjectInUseTo48Fps({ fromExport: false });
    }
    if (el.projectSettingsFpsSelect) {
      el.projectSettingsFpsSelect.onchange = syncProjectSettingsModalUI;
    }
    if (el.projectSettingsEngineSelect) {
      el.projectSettingsEngineSelect.onchange = syncProjectSettingsModalUI;
    }
    if (el.projectSettingsModal) {
      el.projectSettingsModal.addEventListener('mousedown', (e) => {
        if (e.target === el.projectSettingsModal) closeProjectSettingsModal();
      });
    }

    el.createProjectForm.onsubmit = async (e) => {
      e.preventDefault();
      const name = el.newProjectNameInput.value.trim();
      if (!name) return;
      const targetFps = el.newProjectFpsSelect?.value === '48' ? 48 : 24;
      const interpolationEngine = el.newProjectInterpEngineSelect?.value === 'rife' ? 'rife' : 'ffmpeg';
      try {
        const { project } = await apiJson('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, targetFps, interpolationEngine }),
        });
        el.newProjectNameInput.value = '';
        await loadProject(project.id);
        closeProjectsModal();
        showToast(
          targetFps === 48
            ? `Created 48 fps project "${project.name}" (${interpolationEngine === 'rife' ? 'RIFE AI' : 'FFmpeg'})`
            : `Created project "${project.name}"`,
          'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    el.undoBtn.onclick = performUndo;
    el.redoBtn.onclick = performRedo;

    el.snapToggleBtn.onclick = () => {
      if (!state.project) return;
      pushUndoState();
      state.project.snapEnabled = !state.project.snapEnabled;
      syncToolbarToggles();
      scheduleAutoSave();
    };

    // Finder Drag-and-Drop
    el.finderDropZone.onclick = () => el.finderFileInput.click();
    el.finderFileInput.onchange = async (e) => {
      try {
        await uploadFinderFiles(e.target.files);
      } finally {
        el.finderFileInput.value = '';
      }
    };
    el.finderDropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.finderDropZone.classList.add('drag-over');
    });
    el.finderDropZone.addEventListener('dragleave', () => {
      el.finderDropZone.classList.remove('drag-over');
    });
    el.finderDropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      el.finderDropZone.classList.remove('drag-over');
      if (e.dataTransfer?.files?.length) {
        uploadFinderFiles(e.dataTransfer.files);
      }
    });

    el.addFromDiskBtn.onclick = () => openFsBrowser('link');
    if (el.cleanProjectBtn) el.cleanProjectBtn.onclick = openCleanProjectModal;
    if (el.closeDeleteProjectModalBtn) el.closeDeleteProjectModalBtn.onclick = closeDeleteProjectModal;
    if (el.cancelDeleteProjectBtn) el.cancelDeleteProjectBtn.onclick = closeDeleteProjectModal;
    if (el.confirmDeleteProjectBtn) el.confirmDeleteProjectBtn.onclick = executeDeleteProject;
    if (el.deleteProjectConfirmInput) {
      el.deleteProjectConfirmInput.addEventListener('input', syncDeleteProjectConfirmBtn);
      el.deleteProjectConfirmInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !el.confirmDeleteProjectBtn?.disabled) {
          ev.preventDefault();
          executeDeleteProject();
        }
      });
    }
    if (el.deleteProjectModal) {
      el.deleteProjectModal.addEventListener('mousedown', (ev) => {
        if (ev.target === el.deleteProjectModal) closeDeleteProjectModal();
      });
    }
    if (el.closeCleanProjectModalBtn) el.closeCleanProjectModalBtn.onclick = closeCleanProjectModal;
    if (el.cancelCleanProjectBtn) el.cancelCleanProjectBtn.onclick = closeCleanProjectModal;
    if (el.confirmCleanProjectBtn) el.confirmCleanProjectBtn.onclick = executeCleanProject;
    if (el.cleanProjectConfirmInput) {
      el.cleanProjectConfirmInput.addEventListener('input', syncCleanProjectConfirmBtn);
      el.cleanProjectConfirmInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !el.confirmCleanProjectBtn?.disabled) {
          ev.preventDefault();
          executeCleanProject();
        }
      });
    }
    if (el.cleanProjectAssetsList) {
      el.cleanProjectAssetsList.addEventListener('change', (ev) => {
        const cb = ev.target?.closest?.('.clean-keep-checkbox');
        if (!cb) return;
        const itemId = cb.dataset.itemId || '';
        if (!itemId) return;
        if (cb.checked) state.cleanKeptItemIds.add(itemId);
        else state.cleanKeptItemIds.delete(itemId);
        syncCleanSummaryAndConfirm();
      });
    }
    if (el.cleanProjectModal) {
      el.cleanProjectModal.addEventListener('mousedown', (ev) => {
        if (ev.target === el.cleanProjectModal) closeCleanProjectModal();
      });
    }
    el.verifySourcesBtn.onclick = async () => {
      if (!state.project) return;
      try {
        const data = await apiJson(`/api/projects/${state.project.id}/verify-sources`, { method: 'POST' });
        state.project.sources = data.sources;
        renderSourcesList();
        const missingCount = data.sources.filter((s) => s.missing).length;
        showToast(
          missingCount > 0 ? `${missingCount} source file(s) missing on disk.` : 'All source files verified.',
          missingCount > 0 ? 'warn' : 'success'
        );
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    // Folder Browser Modal
    el.closeFsBrowserBtn.onclick = closeFsBrowser;
    el.fsCancelBtn.onclick = closeFsBrowser;
    el.fsUpBtn.onclick = () => {
      if (state.fsParentDir) loadFsDirectory(state.fsParentDir);
    };
    if (el.fsSortDateBtn) {
      el.fsSortDateBtn.onclick = () => {
        if (state.fsSortMode === 'date') return;
        state.fsSortMode = 'date';
        syncFsSortButtons();
        renderFsEntriesList();
      };
    }
    if (el.fsSortAlphaBtn) {
      el.fsSortAlphaBtn.onclick = () => {
        if (state.fsSortMode === 'alpha') return;
        state.fsSortMode = 'alpha';
        syncFsSortButtons();
        renderFsEntriesList();
      };
    }
    el.fsConfirmBtn.onclick = async () => {
      const allowPluginFolder =
        state.fsMode === 'tool_register' &&
        (state.fsToolSlot === 'vst3_dir' || state.fsToolSlot === 'au_dir') &&
        Boolean(state.fsCurrentDir);
      if (state.fsSelectedPaths.length === 0 && !allowPluginFolder) return;
      if (state.fsMode !== 'png' && state.fsMode !== 'tool_register' && !state.project) return;
      el.fsConfirmBtn.disabled = true;
      try {
        if (state.fsMode === 'tool_register') {
          const picked = state.fsSelectedPaths[0] || state.fsCurrentDir;
          await registerToolByPath(state.fsToolSlot, picked);
          closeFsBrowser();
          return;
        }
        if (state.fsMode === 'png') {
          const selectedPngs = [...state.fsSelectedPaths];
          closeFsBrowser();
          openPngConvertModal();
          await convertDiskPngPaths(selectedPngs);
          return;
        }
        if (state.fsMode === 'relink') {
          const data = await apiJson(
            `/api/projects/${state.project.id}/sources/${state.relinkSourceId}/relink`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newPath: state.fsSelectedPaths[0] }),
            }
          );
          state.project.sources = data.sources;
          await preloadMissingPeaks();
          renderSourcesList();
          renderTimelineAndInspector();
          syncAudioPool();
          syncPreviewAtCurrentFrame();
          showToast('Relocated missing file successfully.', 'success');
        } else {
          const { accepted, skipped } = filterDuplicateFilesByName(
            state.fsSelectedPaths,
            (p) => String(p).split(/[/\\]/).pop()
          );
          if (skipped.length > 0) {
            for (const name of skipped) {
              showToast(`Skipped duplicate filename: ${name}`, 'warn');
            }
          }
          if (accepted.length > 0) {
            const data = await apiJson(`/api/projects/${state.project.id}/sources/link`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ paths: accepted }),
            });
            state.project.sources = data.sources;
            await preloadMissingPeaks();
            renderSourcesList();
            if (data.added?.length && el.sourcesList) el.sourcesList.scrollTop = 0;
            if (data.skipped?.length) {
              for (const name of data.skipped) {
                showToast(`Skipped duplicate filename: ${name}`, 'warn');
              }
            }
            if (data.errors?.length) showToast(data.errors.join(' | '), 'warn');
            else if (data.added?.length) showToast(`Linked ${data.added.length} file(s)`, 'success');
          }
        }
        closeFsBrowser();
      } catch (err) {
        showToast(err.message, 'error');
        el.fsConfirmBtn.disabled = false;
      }
    };

    // Transport Controls
    el.jumpStartBtn.onclick = () => {
      exitSourcePreview({ restorePreview: false });
      stopPlayback();
      state.playheadFrame = 0;
      updatePlayheadUI();
      syncPreviewAtCurrentFrame();
    };
    el.stepBackBtn.onclick = () => stepFrames(-1);
    el.stepForwardBtn.onclick = () => stepFrames(1);
    el.playPauseBtn.onclick = togglePlayback;
    el.trimLeftBtn.onclick = trimLeftAtPlayhead;
    el.splitBtn.onclick = splitAtPlayhead;
    el.trimRightBtn.onclick = trimRightAtPlayhead;

    // Ruler & Unused Timeline Lane Scrubbing (1-frame precision; snaps to beat dots & clip edges)
    const scrubToClientX = (clientX) => {
      const rect = el.timelineRuler.getBoundingClientRect();
      const rawFrame = Math.max(0, Math.round((clientX - rect.left) / state.pxPerFrame));
      const snap = snapFrameIfEnabled(rawFrame, null, { includePlayhead: false });
      state.playheadFrame = snap.frame;
      showSnapGuide(snap.snappedTo);
      updatePlayheadUI();
      syncPreviewAtCurrentFrame();
    };

    const startTimelineScrub = (e) => {
      if (e.button !== 0) return;
      exitSourcePreview({ restorePreview: false });
      stopPlayback();
      scrubToClientX(e.clientX);
      const onMove = (me) => scrubToClientX(me.clientX);
      const onUp = () => {
        showSnapGuide(null);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    };

    el.timelineRuler.addEventListener('mousedown', startTimelineScrub);

    [
      el.textLane,
      el.filterLane,
      el.track1Lane,
      el.track0Lane,
      el.track2Lane,
      el.track3Lane,
      el.track4Lane,
    ].forEach((lane) => {
      if (!lane) return;
      lane.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target && e.target.closest && e.target.closest('.tl-clip, .tl-junction-btn, .tl-filter-clip, .tl-text-clip, .tl-beat-dot')) return;
        startTimelineScrub(e);
      });
    });

    // Drop from Sources Bin onto 4 Timeline Lanes (Video Track + Audio 1-3)
    [
      { lane: el.track1Lane, key: 'track1' },
      { lane: el.track0Lane, key: 'track0' },
      { lane: el.track2Lane, key: 'track2' },
      { lane: el.track3Lane, key: 'track3' },
      { lane: el.track4Lane, key: 'track4' },
    ].forEach(({ lane, key }) => {
      if (!lane) return;
      lane.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (key === 'track0') {
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
          return;
        }
        lane.classList.add('drag-target');
        if (key === 'track1') {
          clearTrack1DropHover();
          const dragSrc = state.dragSourceId ? getSourceById(state.dragSourceId) : null;
          if (!dragSrc || dragSrc.mediaType === 'video') {
            const hitClip = findTrack1ClipAtClientX(e.clientX, e.target);
            if (hitClip) {
              const clipNode = lane.querySelector(`.tl-clip.v1[data-clip-id="${hitClip.id}"]`);
              if (clipNode) clipNode.classList.add('drop-hover');
            }
          }
        }
      });
      lane.addEventListener('dragleave', (e) => {
        if (!e.relatedTarget || !lane.contains(e.relatedTarget)) {
          lane.classList.remove('drag-target');
          if (key === 'track1') clearTrack1DropHover();
        }
      });
      lane.addEventListener('drop', (e) => {
        e.preventDefault();
        lane.classList.remove('drag-target');
        if (key === 'track1') clearTrack1DropHover();
        let sourceId = state.dragSourceId;
        try {
          const parsed = JSON.parse(e.dataTransfer.getData('text/plain'));
          if (parsed && parsed.kind === 'source') sourceId = parsed.sourceId;
        } catch {
          // Use fallback state.dragSourceId
        }
        state.dragSourceId = null;
        if (key === 'track0') {
          showToast('A0 is managed automatically from Video Track clips. Drop audio onto A1–A3 instead.', 'warn');
          return;
        }
        if (!sourceId) return;

        if (key === 'track1') {
          const src = getSourceById(sourceId);
          if (src && !src.missing && src.mediaType === 'video') {
            const hitClip = findTrack1ClipAtClientX(e.clientX, e.target);
            if (hitClip) {
              openDropActionModal(sourceId, hitClip.id);
              return;
            }
          }
        }

        const rect = lane.getBoundingClientRect();
        const rawFrame = Math.max(0, Math.round((e.clientX - rect.left) / state.pxPerFrame));
        const snapped = key === 'track1' ? rawFrame : snapFrameIfEnabled(rawFrame).frame;

        if (MANUAL_AUDIO_TRACK_KEYS.includes(key)) {
          const src = getSourceById(sourceId);
          if (!src || src.missing) {
            addSourceToTrack(sourceId, key, snapped);
            return;
          }
          if (!src.hasAudio) {
            showToast('Selected source has no audio stream.', 'warn');
            return;
          }
          if (src.mediaType === 'video') {
            const targetM4aName = getExtractedM4aName(src.name);
            const existingM4a = (state.project?.sources || []).find(
              (s) => !s.missing && String(s.name || '').toLowerCase() === targetM4aName.toLowerCase()
            );
            if (existingM4a) {
              addSourceToTrack(existingM4a.id, key, snapped);
              showToast(`Using existing "${existingM4a.name}" on ${getTrackDisplayLabel(key)}.`, 'info');
              return;
            }
            openExtractAudioModal(src, key, snapped, targetM4aName);
            return;
          }
        }

        addSourceToTrack(sourceId, key, snapped);
      });
    });

    // Delete Video With Attached Audio Warning Modal Wiring
    if (el.closeDeleteVideoAudioBtn) el.closeDeleteVideoAudioBtn.onclick = closeDeleteVideoAudioModal;
    if (el.cancelDeleteVideoAudioBtn) el.cancelDeleteVideoAudioBtn.onclick = closeDeleteVideoAudioModal;
    if (el.deleteVideoAudioModal) {
      el.deleteVideoAudioModal.addEventListener('mousedown', (e) => {
        if (e.target === el.deleteVideoAudioModal) closeDeleteVideoAudioModal();
      });
    }
    if (el.deleteVideoOnlyBtn) {
      el.deleteVideoOnlyBtn.onclick = () => {
        if (!state.pendingVideoDelete) return;
        const targetIds = state.pendingVideoDelete.clipIds || state.pendingVideoDelete.clipId;
        executeTrack1ClipDeletion(targetIds, { removeAttachedAudio: false });
      };
    }
    if (el.deleteVideoWithAudioBtn) {
      el.deleteVideoWithAudioBtn.onclick = () => {
        if (!state.pendingVideoDelete) return;
        const targetIds = state.pendingVideoDelete.clipIds || state.pendingVideoDelete.clipId;
        executeTrack1ClipDeletion(targetIds, { removeAttachedAudio: true });
      };
    }

    // Extract Audio to .m4a Confirmation Modal Wiring
    if (el.closeExtractAudioBtn) el.closeExtractAudioBtn.onclick = closeExtractAudioModal;
    if (el.cancelExtractAudioBtn) el.cancelExtractAudioBtn.onclick = closeExtractAudioModal;
    if (el.extractAudioModal) {
      el.extractAudioModal.addEventListener('mousedown', (e) => {
        if (e.target === el.extractAudioModal) closeExtractAudioModal();
      });
    }
    if (el.confirmExtractAudioBtn) {
      el.confirmExtractAudioBtn.onclick = () => {
        if (!state.pendingAudioExtract) return;
        const req = state.pendingAudioExtract;
        closeExtractAudioModal();
        const existingM4a = (state.project?.sources || []).find(
          (s) => !s.missing && String(s.name || '').toLowerCase() === String(req.targetName || '').toLowerCase()
        );
        if (existingM4a && state.project?.id === req.projectId) {
          addSourceToTrack(existingM4a.id, req.trackKey, req.dropFrame);
          showToast(`Using existing "${existingM4a.name}" on ${getTrackDisplayLabel(req.trackKey)}.`, 'info');
          return;
        }
        startBackgroundAudioExtraction(req);
      };
    }

    // Drop Action Modal Wiring (Replace / Insert Before / Insert After)
    if (el.closeDropActionBtn) el.closeDropActionBtn.onclick = closeDropActionModal;
    if (el.dropCancelBtn) el.dropCancelBtn.onclick = closeDropActionModal;
    if (el.dropActionModal) {
      el.dropActionModal.addEventListener('mousedown', (e) => {
        if (e.target === el.dropActionModal) closeDropActionModal();
      });
    }
    if (el.dropReplaceBtn) {
      el.dropReplaceBtn.onclick = () => {
        if (!state.pendingDropAction) return;
        const { sourceId, targetClipId } = state.pendingDropAction;
        replaceTrack1ClipWithSource(targetClipId, sourceId);
      };
    }
    if (el.dropInsertBeforeBtn) {
      el.dropInsertBeforeBtn.onclick = () => {
        if (!state.pendingDropAction) return;
        const { sourceId, targetClipId } = state.pendingDropAction;
        insertSourceRelativeToTrack1Clip(targetClipId, sourceId, 'before');
      };
    }
    if (el.dropInsertAfterBtn) {
      el.dropInsertAfterBtn.onclick = () => {
        if (!state.pendingDropAction) return;
        const { sourceId, targetClipId } = state.pendingDropAction;
        insertSourceRelativeToTrack1Clip(targetClipId, sourceId, 'after');
      };
    }

    // Inspector Controls
    const applySpeedChange = (newSpeed) => {
      const sel = getSelectedClipObj();
      if (!sel || sel.trackKey !== 'track1') return;
      const targetClips = getActiveTrack1TargetClips(sel.clip);
      const clamped = Math.max(0.25, Math.min(4.0, Number(newSpeed) || 1));

      for (const tc of targetClips) {
        const span = Math.max(1, (tc.outFrame || 0) - (tc.inFrame || 0));
        const candidateDur = Math.max(1, Math.floor(span / clamped));
        const { minAllowedFrames } = getClipTransitionInfo(tc.id);
        if (candidateDur < minAllowedFrames) {
          showToast(
            `Speed ${clamped.toFixed(2)}x blocked: attached transition requires at least ${minAllowedFrames} frames.`,
            'warn'
          );
          renderInspector();
          return;
        }
      }

      closeTransitionPopover();
      pushUndoState();
      const totalBefore = getTotalTrack1Frames();
      const lastTarget = targetClips[targetClips.length - 1];
      const segEndBefore =
        (lastTarget.timelineStartFrame || 0) + getClipDurationFrames(lastTarget, 'track1');

      for (const tc of targetClips) {
        tc.speed = Number(clamped.toFixed(3));
      }
      repackTrack1();
      const netDelta = getTotalTrack1Frames() - totalBefore;
      if (netDelta < 0) {
        applyAudioCutRipple(segEndBefore + netDelta, segEndBefore);
      } else if (netDelta > 0) {
        shiftAudioFromSegmentStart(segEndBefore, netDelta);
      }
      syncAudioPool();
      renderTimelineAndInspector();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      const newlyReversed = getActiveTrack1TargetClips(sel.clip).filter((c) => c && c.reversed);
      if (newlyReversed.length > 0) {
        ensureReversedVideoForClips(newlyReversed);
      }
    };

    el.speedPresetSelect.onchange = () => {
      if (el.speedPresetSelect.value !== 'custom') {
        applySpeedChange(Number(el.speedPresetSelect.value));
      }
    };
    el.speedFineInput.onchange = () => applySpeedChange(Number(el.speedFineInput.value));

    const flipDirectionalTransitionType = (type) => {
      if (type === 'slide_left') return 'slide_right';
      if (type === 'slide_right') return 'slide_left';
      if (type === 'slide_up') return 'slide_down';
      if (type === 'slide_down') return 'slide_up';
      if (type === 'whip_left') return 'whip_right';
      if (type === 'whip_right') return 'whip_left';
      if (type === 'whip_up') return 'whip_down';
      if (type === 'whip_down') return 'whip_up';
      if (type === 'zoom_in') return 'zoom_out';
      if (type === 'zoom_out') return 'zoom_in';
      return type;
    };

    el.reverseToggleBtn.onclick = () => {
      const sel = getSelectedClipObj();
      if (!sel || sel.trackKey !== 'track1') return;
      const targetClips = getActiveTrack1TargetClips(sel.clip);
      if (targetClips.some((tc) => hasAvLockGroup(tc))) {
        showToast('Reverse cannot be used for a video locked with audio. Unlock first.', 'warn');
        return;
      }
      closeTransitionPopover();
      pushUndoState();

      if (targetClips.length <= 1) {
        sel.clip.reversed = !sel.clip.reversed;
        syncLinkedA0ClipsToTrack1();
      } else {
        const t1 = state.project.tracks.track1;
        const startIdx = t1.findIndex((c) => c.id === targetClips[0].id);
        if (startIdx !== -1) {
          const totalBefore = getTotalTrack1Frames();
          const k = targetClips.length;
          const oldFirstId = targetClips[0].id;
          const oldLastId = targetClips[k - 1].id;
          const segEndBefore =
            (targetClips[k - 1].timelineStartFrame || 0) +
            getClipDurationFrames(targetClips[k - 1], 'track1');
          const groupIdSet = new Set(targetClips.map((c) => c.id));

          const reversedSlice = targetClips.slice().reverse();
          for (const c of reversedSlice) {
            c.reversed = !Boolean(c.reversed);
          }
          t1.splice(startIdx, k, ...reversedSlice);

          const newFirstId = reversedSlice[0].id;
          const newLastId = reversedSlice[k - 1].id;
          for (const t of state.project.transitions || []) {
            const fromIn = groupIdSet.has(t.fromClipId);
            const toIn = groupIdSet.has(t.toClipId);
            if (fromIn && toIn) {
              const prevFrom = t.fromClipId;
              t.fromClipId = t.toClipId;
              t.toClipId = prevFrom;
              t.type = flipDirectionalTransitionType(t.type);
              if (t.type === 'ai_morph') {
                delete t.bridgeClientKey;
                delete t.bridgeHash;
                delete t.bridgeEngineUsed;
                delete t.bridgeUpscalerUsed;
                delete t.bridgeMeta;
              }
            } else if (!fromIn && t.toClipId === oldFirstId) {
              t.toClipId = newFirstId;
            } else if (fromIn && t.fromClipId === oldLastId && !toIn) {
              t.fromClipId = newLastId;
            }
          }

          // Validate & clamp transitions against the reversed adjacent order
          const validPairs = new Set();
          for (let i = 0; i < t1.length - 1; i += 1) {
            validPairs.add(`${t1[i].id}::${t1[i + 1].id}`);
          }
          state.project.transitions = (state.project.transitions || []).filter((t) => {
            if (!validPairs.has(`${t.fromClipId}::${t.toClipId}`)) return false;
            if (!groupIdSet.has(t.fromClipId) && !groupIdSet.has(t.toClipId)) return true;
            const a = t1.find((c) => c.id === t.fromClipId);
            const b = t1.find((c) => c.id === t.toClipId);
            if (!a || !b) return false;
            const durA = getClipDurationFrames(a, 'track1');
            const durB = getClipDurationFrames(b, 'track1');
            const maxR = getMaxRampFrames(a, b, t.type);
            if (!canUseTransitionType(t.type, durA, durB, maxR)) return false;
            if (t.type === 'transform') t.rampFrames = 1;
            else {
              const minR = getMinTransitionRampFrames(t.type);
              t.rampFrames = Math.max(minR, Math.min(maxR, Math.round(Number(t.rampFrames) || minR)));
            }
            return true;
          });

          repackTrack1();
          const netDelta = getTotalTrack1Frames() - totalBefore;
          if (netDelta < 0) {
            applyAudioCutRipple(segEndBefore + netDelta, segEndBefore);
          } else if (netDelta > 0) {
            shiftAudioFromSegmentStart(segEndBefore, netDelta);
          }
          state.selectedClip = { trackKey: 'track1', clipId: reversedSlice[0].id };
          state.selectedTrack1ClipIds = reversedSlice.map((c) => c.id);
        }
      }

      syncAudioPool();
      renderTimelineAndInspector();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      const newlyReversed = getActiveTrack1TargetClips(sel.clip).filter((c) => c && c.reversed);
      if (newlyReversed.length > 0) {
        ensureReversedVideoForClips(newlyReversed);
      }
    };

    el.mirrorToggleBtn.onclick = () => {
      const sel = getSelectedClipObj();
      if (!sel || sel.trackKey !== 'track1') return;
      const targetClips = getActiveTrack1TargetClips(sel.clip);
      const nextMirrored = !targetClips.every((tc) => Boolean(tc.mirrored));
      pushUndoState();
      for (const tc of targetClips) {
        tc.mirrored = nextMirrored;
      }
      syncLinkedA0ClipsToTrack1();
      syncAudioPool();
      renderTimelineAndInspector();
      syncPreviewAtCurrentFrame();
      scheduleAutoSave();
      const newlyReversed = getActiveTrack1TargetClips(sel.clip).filter((c) => c && c.reversed);
      if (newlyReversed.length > 0) {
        ensureReversedVideoForClips(newlyReversed);
      }
    };

    // Junction Transition Popover Wiring
    el.closeTransitionPopoverBtn.onclick = closeTransitionPopover;
    state.transitionGroupsOpen = loadTransitionGroupsOpen();
    syncTransitionGroupsUI('none');
    Array.from(el.transitionPopover.querySelectorAll('.transition-group-toggle')).forEach((tgl) => {
      tgl.onclick = () => {
        const grp = tgl.closest('.transition-group');
        const key = grp?.dataset?.transitionGroup;
        if (!key) return;
        state.transitionGroupsOpen[key] = !state.transitionGroupsOpen[key];
        saveTransitionGroupsOpen();
        syncTransitionGroupsUI();
        clampTransitionPopoverToViewport();
      };
    });
    Array.from(el.transitionPopover.querySelectorAll('.transition-opt-btn')).forEach((btn) => {
      btn.onclick = () => {
        if (btn.dataset.transitionType === 'ai_morph') {
          openAiMorphSetupModal();
          return;
        }
        applyJunctionTransition(btn.dataset.transitionType);
      };
    });
    if (el.closeAiMorphSetupBtn) el.closeAiMorphSetupBtn.onclick = closeAiMorphSetupModal;
    if (el.cancelAiMorphSetupBtn) el.cancelAiMorphSetupBtn.onclick = closeAiMorphSetupModal;
    if (el.aiMorphSetupModal) {
      el.aiMorphSetupModal.addEventListener('mousedown', (e) => {
        if (e.target === el.aiMorphSetupModal) closeAiMorphSetupModal();
      });
      el.aiMorphSetupModal.querySelectorAll('.ai-morph-setup-preset').forEach((pb) => {
        pb.onclick = () => {
          if (!state.aiMorphSetupContext) return;
          state.aiMorphSetupContext.frames = Number(pb.dataset.setupFrames) || 8;
          renderAiMorphSetupModalUI();
        };
      });
    }
    if (el.aiMorphSetupMinusBtn) {
      el.aiMorphSetupMinusBtn.onclick = () => {
        if (!state.aiMorphSetupContext) return;
        state.aiMorphSetupContext.frames -= 1;
        renderAiMorphSetupModalUI();
      };
    }
    if (el.aiMorphSetupPlusBtn) {
      el.aiMorphSetupPlusBtn.onclick = () => {
        if (!state.aiMorphSetupContext) return;
        state.aiMorphSetupContext.frames += 1;
        renderAiMorphSetupModalUI();
      };
    }
    if (el.aiMorphSetupFramesInput) {
      el.aiMorphSetupFramesInput.oninput = () => {
        if (!state.aiMorphSetupContext) return;
        state.aiMorphSetupContext.frames = Number(el.aiMorphSetupFramesInput.value) || 8;
        renderAiMorphSetupModalUI();
      };
    }
    if (el.aiMorphSetupEngineRifeBtn) {
      el.aiMorphSetupEngineRifeBtn.onclick = () => {
        if (!state.aiMorphSetupContext || !state.systemStatus?.rifeFound) return;
        state.aiMorphSetupContext.engine = 'rife';
        renderAiMorphSetupModalUI();
      };
    }
    if (el.aiMorphSetupEngineFfmpegBtn) {
      el.aiMorphSetupEngineFfmpegBtn.onclick = () => {
        if (!state.aiMorphSetupContext) return;
        state.aiMorphSetupContext.engine = 'ffmpeg';
        renderAiMorphSetupModalUI();
      };
    }
    if (el.confirmAiMorphSetupBtn) {
      el.confirmAiMorphSetupBtn.onclick = () => {
        const ctx = state.aiMorphSetupContext;
        if (!ctx) return;
        const { fromClipId, toClipId, frames, engine } = ctx;
        saveAiMorphSetupPrefs(frames, engine);
        closeAiMorphSetupModal();
        state.transitionPopover = { fromClipId, toClipId };
        el.transitionPopover.classList.remove('hidden');
        applyJunctionTransition('ai_morph', frames, engine);
        clampTransitionPopoverToViewport();
      };
    }
    if (el.sourceDeleteCancelBtn) el.sourceDeleteCancelBtn.onclick = closeSourceDeleteConfirmPopover;
    if (el.sourceDeleteConfirmBtn) {
      el.sourceDeleteConfirmBtn.onclick = () => {
        const pending = state.pendingSourceDelete;
        closeSourceDeleteConfirmPopover();
        if (pending && pending.src) executeDeleteUnusedSource(pending.src, pending.triggerBtn);
      };
    }
    const applyPopoverRamp = (nextRamp) => {
      if (!state.transitionPopover || !state.project) return;
      if (state.transitionPopover.edge) {
        const edge = state.transitionPopover.edge;
        const t1 = state.project.tracks?.track1 || [];
        const clip = edge === 'start' ? t1[0] : t1[t1.length - 1];
        const t = clip ? (edge === 'start' ? getTimelineStartFade(clip.id) : getTimelineEndFade(clip.id)) : null;
        if (!t || !isFadeTransition(t.type)) return;
        applyJunctionTransition(t.type, Math.max(1, Math.round(Number(nextRamp) || 1)));
        return;
      }
      const t = getAdjacentTransition(state.transitionPopover.fromClipId, state.transitionPopover.toClipId);
      if (!t || t.type === 'transform' || t.type === 'none') return;
      const minR = getMinTransitionRampFrames(t.type);
      applyJunctionTransition(t.type, Math.max(minR, Math.round(Number(nextRamp) || minR)));
    };
    el.transitionRampMinusBtn.onclick = () => {
      applyPopoverRamp((Number(el.transitionRampInput.value) || 1) - 1);
    };
    el.transitionRampPlusBtn.onclick = () => {
      applyPopoverRamp((Number(el.transitionRampInput.value) || 1) + 1);
    };
    el.transitionRampInput.onchange = () => {
      applyPopoverRamp(Number(el.transitionRampInput.value) || 1);
    };
    if (el.transitionAiMorphRow) {
      Array.from(el.transitionAiMorphRow.querySelectorAll('.ai-morph-preset-btn')).forEach((pb) => {
        pb.onclick = () => {
          const n = Math.max(2, Math.min(24, Number(pb.dataset.morphFrames) || 8));
          applyJunctionTransition('ai_morph', n);
        };
      });
    }
    if (el.transitionAiMorphEngineSelect) {
      el.transitionAiMorphEngineSelect.onchange = () => {
        if (!state.transitionPopover || !state.project) return;
        const { fromClipId, toClipId } = state.transitionPopover;
        const t1 = state.project.tracks?.track1 || [];
        const idx = t1.findIndex((c) => c.id === fromClipId);
        if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== toClipId) return;
        const trans = getAdjacentTransition(fromClipId, toClipId);
        if (!trans || trans.type !== 'ai_morph') return;
        const nextEng = normalizeMorphEngine(el.transitionAiMorphEngineSelect.value);
        if (normalizeMorphEngine(trans.morphEngine) === nextEng) return;
        pushUndoState();
        trans.morphEngine = nextEng;
        delete trans.bridgeClientKey;
        delete trans.bridgeHash;
        delete trans.bridgeEngineUsed;
        delete trans.bridgeUpscalerUsed;
        delete trans.bridgeMeta;
        refreshTransitionPopoverUI();
        scheduleAutoSave();
        requestAiMorphBridgeGeneration(t1[idx], t1[idx + 1], trans);
      };
    }
    if (el.transitionAiMorphUpscaleSelect) {
      el.transitionAiMorphUpscaleSelect.onchange = () => {
        if (!state.transitionPopover || !state.project) return;
        const { fromClipId, toClipId } = state.transitionPopover;
        const t1 = state.project.tracks?.track1 || [];
        const idx = t1.findIndex((c) => c.id === fromClipId);
        if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== toClipId) return;
        const trans = getAdjacentTransition(fromClipId, toClipId);
        if (!trans || trans.type !== 'ai_morph') return;
        const nextUp = normalizeMorphUpscaleMode(el.transitionAiMorphUpscaleSelect.value);
        if (normalizeMorphUpscaleMode(trans.upscaleMode) === nextUp) return;
        pushUndoState();
        trans.upscaleMode = nextUp;
        delete trans.bridgeClientKey;
        delete trans.bridgeHash;
        delete trans.bridgeEngineUsed;
        delete trans.bridgeUpscalerUsed;
        delete trans.bridgeMeta;
        refreshTransitionPopoverUI();
        scheduleAutoSave();
        requestAiMorphBridgeGeneration(t1[idx], t1[idx + 1], trans);
      };
    }
    if (el.transitionAiMorphPromoteBtn) {
      el.transitionAiMorphPromoteBtn.onclick = () => {
        promoteAiMorphToSegment();
      };
    }
    if (el.transitionAiMorphRegenBtn) {
      el.transitionAiMorphRegenBtn.onclick = () => {
        if (!state.transitionPopover || !state.project) return;
        const { fromClipId, toClipId } = state.transitionPopover;
        const t1 = state.project.tracks?.track1 || [];
        const idx = t1.findIndex((c) => c.id === fromClipId);
        if (idx === -1 || !t1[idx + 1] || t1[idx + 1].id !== toClipId) return;
        const trans = getAdjacentTransition(fromClipId, toClipId);
        if (!trans || trans.type !== 'ai_morph') return;
        requestAiMorphBridgeGeneration(t1[idx], t1[idx + 1], trans, { force: true });
      };
    }
    document.addEventListener('mousedown', (e) => {
      if (state.transitionPopover) {
        const insidePop = el.transitionPopover.contains(e.target);
        const insideSetup = el.aiMorphSetupModal && !el.aiMorphSetupModal.classList.contains('hidden') && el.aiMorphSetupModal.contains(e.target);
        const onTrigger = e.target.closest && e.target.closest('.tl-junction-btn, .tl-bridge-span');
        if (!insidePop && !insideSetup && !onTrigger) {
          closeTransitionPopover();
        }
      }
      if (
        state.pendingSourceDelete &&
        el.sourceDeleteConfirmPopover &&
        !el.sourceDeleteConfirmPopover.contains(e.target) &&
        !(e.target.closest && e.target.closest('.source-delete-btn'))
      ) {
        closeSourceDeleteConfirmPopover();
      }
      if (
        state.pendingLutDelete &&
        el.lutDeleteConfirmPopover &&
        !el.lutDeleteConfirmPopover.contains(e.target) &&
        !(e.target.closest && e.target.closest('#cgLutDeleteBtn'))
      ) {
        closeLutDeleteConfirmPopover();
      }
    });

    let volumeUndoPending = false;
    el.volumeRange.oninput = () => {
      const sel = getSelectedClipObj();
      if (!sel) return;
      if (!volumeUndoPending) {
        pushUndoState();
        volumeUndoPending = true;
      }
      const val = Number(el.volumeRange.value) / 100;
      if (AUDIO_TRACK_KEYS.includes(sel.trackKey)) {
        for (const it of getActiveAudioTargetItems(sel.clip)) {
          it.clip.volume = val;
        }
      } else {
        sel.clip.volume = val;
      }
      el.volumeLabel.textContent = `${Math.round(val * 100)}%`;
      syncAudioPool();
    };
    el.volumeRange.onchange = () => {
      volumeUndoPending = false;
      scheduleAutoSave();
    };
    const stepSelectedClipVolume = (stepPct) => {
      const sel = getSelectedClipObj();
      if (!sel || !Number.isFinite(stepPct) || stepPct === 0) return;
      const targetItems = AUDIO_TRACK_KEYS.includes(sel.trackKey)
        ? getActiveAudioTargetItems(sel.clip)
        : [{ trackKey: sel.trackKey, clip: sel.clip }];
      if (targetItems.length === 0) return;
      const curPct = Math.round((sel.clip.volume !== undefined ? sel.clip.volume : 1) * 100);
      const nextPct = Math.max(0, Math.min(200, curPct + stepPct));
      if (
        targetItems.every(
          (it) => Math.round((it.clip.volume !== undefined ? it.clip.volume : 1) * 100) === nextPct
        )
      ) {
        return;
      }
      const val = Number((nextPct / 100).toFixed(2));
      pushUndoState();
      for (const it of targetItems) {
        it.clip.volume = val;
      }
      el.volumeRange.value = String(nextPct);
      el.volumeLabel.textContent = `${nextPct}%`;
      syncAudioPool();
      scheduleAutoSave();
    };
    if (el.volumeMinusBtn) {
      el.volumeMinusBtn.onclick = () => stepSelectedClipVolume(-1);
    }
    if (el.volumePlusBtn) {
      el.volumePlusBtn.onclick = () => stepSelectedClipVolume(1);
    }

    const applyFadeChange = (field, rawVal) => {
      const sel = getSelectedClipObj();
      if (!sel) return;
      const stepped = Math.round(Math.max(0, Number(rawVal) || 0) * 10) / 10;
      const otherField = field === 'fadeInSec' ? 'fadeOutSec' : 'fadeInSec';

      const isManualAudio = MANUAL_AUDIO_TRACK_KEYS.includes(sel.trackKey);
      const audioGrp = isManualAudio ? getAudioClipLockGroup(sel.clip) : [];
      if (audioGrp.length >= 2) {
        const edges = getAudioLockGroupOuterEdges(audioGrp);
        const targetItems = field === 'fadeInSec' ? edges.leadingItems : edges.trailingItems;
        if (targetItems.length === 0) return;
        let maxAllowed = Infinity;
        for (const it of targetItems) {
          const durSec = getClipDurationFrames(it.clip, it.trackKey) / FPS;
          const otherVal = Number(it.clip[otherField]) || 0;
          const cap = Math.max(0, Math.floor((durSec - otherVal) * 10) / 10);
          if (cap < maxAllowed) maxAllowed = cap;
        }
        const clamped = Math.min(stepped, Number.isFinite(maxAllowed) ? maxAllowed : stepped);
        pushUndoState();
        for (const it of targetItems) {
          it.clip[field] = Number(clamped.toFixed(1));
        }
        renderTimelineAndInspector();
        syncAudioPool();
        scheduleAutoSave();
        return;
      }

      const durSec = getClipDurationFrames(sel.clip, sel.trackKey) / FPS;
      // Round strictly to 0.1s steps and clamp safely to clip duration
      const otherVal = Number(sel.clip[otherField]) || 0;
      const maxAllowed = Math.max(0, Math.floor((durSec - otherVal) * 10) / 10);
      const clamped = Math.min(stepped, maxAllowed);

      pushUndoState();
      sel.clip[field] = Number(clamped.toFixed(1));
      renderTimelineAndInspector();
      syncAudioPool();
      scheduleAutoSave();
    };

    el.fadeInInput.onchange = () => applyFadeChange('fadeInSec', el.fadeInInput.value);
    el.fadeOutInput.onchange = () => applyFadeChange('fadeOutSec', el.fadeOutInput.value);
    if (el.filterTypeSelect) {
      el.filterTypeSelect.onchange = () => {
        const flt = getSelectedFilterObj();
        const nextType = el.filterTypeSelect.value;
        if (!flt || !ALLOWED_VIDEO_FILTERS.includes(nextType) || flt.type === nextType) return;
        pushUndoState();
        flt.type = nextType;
        renderTimelineAndInspector();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      };
    }
    let filterOpacityUndoPending = false;
    if (el.filterOpacityRange) {
      el.filterOpacityRange.oninput = () => {
        const flt = getSelectedFilterObj();
        if (!flt) return;
        if (!filterOpacityUndoPending) {
          pushUndoState();
          filterOpacityUndoPending = true;
        }
        const op = clampFilterOpacity(el.filterOpacityRange.value);
        flt.opacity = op;
        if (el.filterOpacityLabel) el.filterOpacityLabel.textContent = `${op}%`;
        const fltEl = el.filterLane?.querySelector(`.tl-filter-clip[data-filter-id="${flt.id}"]`);
        if (fltEl) {
          const bar = fltEl.querySelector('.tl-filter-bar');
          if (bar) bar.style.opacity = String((0.25 + 0.75 * (op / 100)).toFixed(2));
          const sf = flt.startFrame || 0;
          const df = Math.max(1, flt.durationFrames || 1);
          fltEl.title = `${getFilterDisplayLabel(flt.type)} (${op}%): ${sf}f → ${sf + df}f (${df}f / ${formatDurationShort(df / FPS)}) — Drag to move, drag edges to resize, right-click to delete`;
        }
        applyVideoFiltersOverlay(getActiveVideoFiltersAtFrame(state.playheadFrame));
      };
      el.filterOpacityRange.onchange = () => {
        filterOpacityUndoPending = false;
        renderFilterLaneClips();
        scheduleAutoSave();
      };
    }
    el.deleteClipBtn.onclick = deleteSelectedClip;

    // Video Filters (FX) 5px Strip & Add Filter Popover
    if (el.trackBtnFx) {
      el.trackBtnFx.onclick = (e) => {
        e.stopPropagation();
        openFxMenuPopover(state.playheadFrame, el.trackBtnFx);
      };
    }
    if (el.filterLane) {
      el.filterLane.addEventListener('contextmenu', (e) => {
        if (e.target && e.target.closest && e.target.closest('.tl-filter-clip')) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = el.filterLane.getBoundingClientRect();
        const clickFrame = Math.max(0, Math.round((e.clientX - rect.left) / state.pxPerFrame));
        openFxMenuPopover(clickFrame, el.filterLane, e.clientX);
      });
    }
    if (el.fxMenuPopover) {
      Array.from(el.fxMenuPopover.querySelectorAll('[data-filter-type]')).forEach((btn) => {
        btn.onclick = () => addVideoFilter(btn.dataset.filterType, state.fxMenuTargetFrame);
      });
    }
    if (el.fxCtxDeleteBtn) {
      el.fxCtxDeleteBtn.onclick = () => {
        const fid = state.fxContextFilterId;
        closeFxClipContextMenu();
        if (fid) deleteFilterById(fid);
      };
    }

    // Text & Titles Track, Popover, Context Menu & Inspector Wiring (v1.8.0)
    populateTextFontAndAnimOptions();
    if (el.trackBtnText) {
      el.trackBtnText.onclick = (e) => {
        e.stopPropagation();
        openTextMenuPopover(state.playheadFrame, el.trackBtnText);
      };
    }
    if (el.trackHeaderTxtBtn) {
      el.trackHeaderTxtBtn.onclick = (e) => {
        e.stopPropagation();
        openTextMenuPopover(state.playheadFrame, el.trackHeaderTxtBtn);
      };
    }
    if (el.textLane) {
      el.textLane.addEventListener('contextmenu', (e) => {
        if (e.target && e.target.closest && e.target.closest('.tl-text-clip')) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = el.textLane.getBoundingClientRect();
        const clickFrame = Math.max(0, Math.round((e.clientX - rect.left) / state.pxPerFrame));
        openTextMenuPopover(clickFrame, el.textLane, e.clientX);
      });
    }
    if (el.textMenuPopover) {
      Array.from(el.textMenuPopover.querySelectorAll('[data-text-template]')).forEach((btn) => {
        btn.onclick = () => addTextClipAtPlayhead(btn.dataset.textTemplate, state.textMenuTargetFrame);
      });
    }
    if (el.txtCtxDuplicateBtn) {
      el.txtCtxDuplicateBtn.onclick = () => {
        const tid = state.activeTextContextId;
        closeTextClipContextMenu();
        if (tid) duplicateTextById(tid);
      };
    }
    if (el.txtCtxToggleLayerBtn) {
      el.txtCtxToggleLayerBtn.onclick = () => {
        const tid = state.activeTextContextId;
        closeTextClipContextMenu();
        if (tid) toggleTextLayerById(tid);
      };
    }
    if (el.txtCtxDeleteBtn) {
      el.txtCtxDeleteBtn.onclick = () => {
        const tid = state.activeTextContextId;
        closeTextClipContextMenu();
        if (tid) deleteTextById(tid);
      };
    }
    if (el.textBarLayerBtn) {
      el.textBarLayerBtn.onclick = () => {
        const tc = getSelectedTextObj();
        if (tc) toggleTextLayerById(tc.id);
      };
    }
    if (el.textBarDuplicateBtn) {
      el.textBarDuplicateBtn.onclick = () => {
        const tc = getSelectedTextObj();
        if (tc) duplicateTextById(tc.id);
      };
    }
    if (el.txtDuplicateBtn) {
      el.txtDuplicateBtn.onclick = () => {
        const tc = getSelectedTextObj();
        if (tc) duplicateTextById(tc.id);
      };
    }
    if (el.txtCloseBtn) {
      el.txtCloseBtn.onclick = () => {
        state.selectedTextId = null;
        renderTextLaneClips();
        renderInspector();
        state.lastTextRenderKey = null;
        renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
      };
    }
    if (el.txtTemplateSelect) {
      el.txtTemplateSelect.onchange = () => {
        const tr = getTextRenderer();
        const tc = getSelectedTextObj();
        if (!tr || !tc) return;
        const tpl = el.txtTemplateSelect.value;
        const meta = tr.TEMPLATE_META?.[tpl];
        if (!meta) return;
        const patch = Object.assign({}, meta.defaults);
        if (tpl !== 'credits_scroll' && tc.template !== 'credits_scroll') {
          patch.text = tc.text;
          patch.subtext = tc.subtext;
        }
        applyTextClipMutation(patch);
      };
    }
    if (el.txtLayerAboveBtn) el.txtLayerAboveBtn.onclick = () => applyTextClipMutation({ layer: 'above_fx' });
    if (el.txtLayerUnderBtn) el.txtLayerUnderBtn.onclick = () => applyTextClipMutation({ layer: 'under_fx' });

    const bindTextInputLive = (node, buildPatch, isInspectorSync = false) => {
      if (!node) return;
      node.addEventListener('focus', () => { state.textInspectorUndoPending = true; });
      node.addEventListener('input', () => {
        const doUndo = state.textInspectorUndoPending;
        if (doUndo) state.textInspectorUndoPending = false;
        applyTextClipMutation(buildPatch(node), { skipUndo: !doUndo, skipInspector: !isInspectorSync });
      });
      node.addEventListener('change', () => {
        state.textInspectorUndoPending = false;
        renderInspector();
        scheduleAutoSave();
      });
    };
    bindTextInputLive(el.txtMainInput, (n) => ({ text: n.value }));
    bindTextInputLive(el.txtSubInput, (n) => ({ subtext: n.value }));
    if (el.txtFontSelect) el.txtFontSelect.onchange = () => applyTextClipMutation({ fontFamily: el.txtFontSelect.value });
    if (el.txtWeightSelect) el.txtWeightSelect.onchange = () => applyTextClipMutation({ fontWeight: Number(el.txtWeightSelect.value) || 700 });
    if (el.txtItalicBtn) el.txtItalicBtn.onclick = () => { const tc = getSelectedTextObj(); if (tc) applyTextClipMutation({ italic: !tc.italic }); };
    if (el.txtUppercaseBtn) el.txtUppercaseBtn.onclick = () => { const tc = getSelectedTextObj(); if (tc) applyTextClipMutation({ uppercase: !tc.uppercase }); };
    [el.txtAlignLeftBtn, el.txtAlignCenterBtn, el.txtAlignRightBtn].forEach((b) => {
      if (b) b.onclick = () => applyTextClipMutation({ align: b.dataset.align });
    });
    bindTextInputLive(el.txtFontSizeInput, (n) => ({ fontSize: Number(n.value) || 60 }));
    bindTextInputLive(el.txtSubSizeInput, (n) => ({ subSize: Number(n.value) || 24 }));
    bindTextInputLive(el.txtLetterSpacingInput, (n) => ({ letterSpacing: Number(n.value) || 0 }));
    bindTextInputLive(el.txtLineHeightInput, (n) => ({ lineHeight: Number(n.value) || 1.25 }));
    bindTextInputLive(el.txtColorInput, (n) => ({ color: n.value }));
    if (el.txtGradientToggle) el.txtGradientToggle.onchange = () => applyTextClipMutation({ gradientEnabled: el.txtGradientToggle.checked });
    bindTextInputLive(el.txtGradientColor2Input, (n) => ({ gradientColor2: n.value }));
    bindTextInputLive(el.txtOpacityInput, (n) => ({ opacity: Math.max(0, Math.min(100, Number(n.value))) / 100 }));
    bindTextInputLive(el.txtStrokeWidthInput, (n) => ({ strokeWidth: Math.max(0, Number(n.value) || 0) }));
    bindTextInputLive(el.txtStrokeColorInput, (n) => ({ strokeColor: n.value }));
    if (el.txtShadowToggle) el.txtShadowToggle.onchange = () => applyTextClipMutation({ shadowEnabled: el.txtShadowToggle.checked });
    bindTextInputLive(el.txtShadowBlurInput, (n) => ({ shadowBlur: Math.max(0, Number(n.value) || 0) }));
    if (el.txtBoxToggle) el.txtBoxToggle.onchange = () => applyTextClipMutation({ boxEnabled: el.txtBoxToggle.checked });
    bindTextInputLive(el.txtBoxColorInput, (n) => ({ boxColor: n.value }));
    bindTextInputLive(el.txtBoxOpacityInput, (n) => ({ boxOpacity: Math.max(0, Math.min(100, Number(n.value))) / 100 }));
    bindTextInputLive(el.txtBoxRadiusInput, (n) => ({ boxRadius: Math.max(0, Number(n.value) || 0) }));
    if (el.txtAccentBarToggle) el.txtAccentBarToggle.onchange = () => applyTextClipMutation({ accentBar: el.txtAccentBarToggle.checked });
    bindTextInputLive(el.txtAccentColorInput, (n) => ({ accentColor: n.value }));
    if (el.txtDividerToggle) el.txtDividerToggle.onchange = () => applyTextClipMutation({ divider: el.txtDividerToggle.checked });
    bindTextInputLive(el.txtDimBackdropInput, (n) => ({ dimBackdrop: Math.max(0, Math.min(100, Number(n.value) || 0)) / 100 }));
    bindTextInputLive(el.txtPosXInput, (n) => ({ x: Math.max(0, Math.min(100, Number(n.value) || 0)) / 100 }));
    bindTextInputLive(el.txtPosYInput, (n) => ({ y: Math.max(0, Math.min(100, Number(n.value) || 0)) / 100 }));
    Array.from(document.querySelectorAll('.txt-preset-btn')).forEach((btn) => {
      btn.onclick = () => applyTextClipMutation({
        x: Number(btn.dataset.posX),
        y: Number(btn.dataset.posY),
        align: btn.dataset.posAlign || 'center',
      });
    });
    if (el.txtAnimInSelect) el.txtAnimInSelect.onchange = () => applyTextClipMutation({ animIn: el.txtAnimInSelect.value }, { skipInspector: false });
    if (el.txtAnimOutSelect) el.txtAnimOutSelect.onchange = () => applyTextClipMutation({ animOut: el.txtAnimOutSelect.value }, { skipInspector: false });
    bindTextInputLive(el.txtAnimInFramesInput, (n) => ({ animInFrames: Math.max(0, Number(n.value) || 0) }));
    bindTextInputLive(el.txtAnimOutFramesInput, (n) => ({ animOutFrames: Math.max(0, Number(n.value) || 0) }));

    if (el.txtUploadFontBtn && el.customFontUploadInput) {
      el.txtUploadFontBtn.onclick = () => el.customFontUploadInput.click();
      el.customFontUploadInput.onchange = async () => {
        const file = el.customFontUploadInput.files?.[0];
        el.customFontUploadInput.value = '';
        if (!file) return;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read font file'));
            reader.readAsDataURL(file);
          });
          const res = await apiJson('/api/fonts/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name, dataBase64: dataUrl }),
          });
          await loadCustomFonts();
          if (res?.font?.family) {
            applyTextClipMutation({ fontFamily: res.font.family });
            showToast(`Loaded custom font: ${res.font.label}`, 'success');
          }
        } catch (err) {
          showToast(`Font upload failed: ${err.message}`, 'error');
        }
      };
    }
    if (el.txtDeleteFontBtn) {
      el.txtDeleteFontBtn.onclick = async () => {
        const tc = getSelectedTextObj();
        if (!tc) return;
        const match = (state.customFonts || []).find((f) => f.family === tc.fontFamily);
        if (!match) return;
        try {
          await apiJson(`/api/fonts/${encodeURIComponent(match.filename)}`, { method: 'DELETE' });
          await loadCustomFonts();
          applyTextClipMutation({ fontFamily: 'gCut Montserrat' });
          showToast(`Deleted custom font: ${match.label}`, 'info');
        } catch (err) {
          showToast(`Could not delete font: ${err.message}`, 'error');
        }
      };
    }

    // Direct drag-to-position text overlays on #previewStage
    if (el.previewStage) {
      el.previewStage.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || state.isPlaying || state.previewSourceId || !state.project) return;
        if (state.textHitBounds.size === 0) return;
        const stageRect = el.previewStage.getBoundingClientRect();
        const fit = getFittedStageRect();
        const px = ((e.clientX - stageRect.left) - fit.left) * (1920 / fit.width);
        const py = ((e.clientY - stageRect.top) - fit.top) * (1080 / fit.height);
        const entries = Array.from(state.textHitBounds.entries()).reverse();
        const hit = entries.find(([, b]) => px >= b.x - 16 && px <= b.x + b.w + 16 && py >= b.y - 16 && py <= b.y + b.h + 16);
        if (!hit) return;
        const [textId] = hit;
        const tc = (state.project.texts || []).find((t) => t.id === textId);
        if (!tc || tc.template === 'credits_scroll') return;
        e.preventDefault();
        e.stopPropagation();
        state.selectedClip = null;
        state.selectedTrack1ClipIds = [];
        state.selectedAudioClipIds = [];
        state.selectedFilterId = null;
        state.selectedTextId = tc.id;
        syncTrack1SelectionClasses();
        renderTextLaneClips();
        renderInspector();
        pushUndoState();
        state.textStageDrag = { id: tc.id, startX: e.clientX, startY: e.clientY, origX: tc.x, origY: tc.y, snapX: false, snapY: false };
        const onMove = (me) => {
          if (!state.textStageDrag) return;
          let nx = Math.max(0, Math.min(1, state.textStageDrag.origX + (me.clientX - state.textStageDrag.startX) / fit.width));
          let ny = Math.max(0, Math.min(1, state.textStageDrag.origY + (me.clientY - state.textStageDrag.startY) / fit.height));
          const sx = Math.abs(nx - 0.5) < 0.012;
          const sy = Math.abs(ny - 0.5) < 0.012;
          if (sx) nx = 0.5;
          if (sy) ny = 0.5;
          state.textStageDrag.snapX = sx;
          state.textStageDrag.snapY = sy;
          tc.x = Math.round(nx * 10000) / 10000;
          tc.y = Math.round(ny * 10000) / 10000;
          delete tc.assetHash;
          delete tc.assetPath;
          if (el.txtPosXInput) el.txtPosXInput.value = String(Math.round(tc.x * 100));
          if (el.txtPosYInput) el.txtPosYInput.value = String(Math.round(tc.y * 100));
          state.lastTextRenderKey = null;
          renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          state.textStageDrag = null;
          state.lastTextRenderKey = null;
          renderTextOverlaysAtTime(state.playheadFrame / FPS, { force: true });
          scheduleAutoSave();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    }

    if (el.clipMuteToggleBtn) {
      el.clipMuteToggleBtn.onclick = () => {
        const sel = getSelectedClipObj();
        if (!sel || !AUDIO_TRACK_KEYS.includes(sel.trackKey)) return;
        const targetItems = getActiveAudioTargetItems(sel.clip);
        if (targetItems.length === 0) return;
        const nextMuted = !targetItems.every((it) => Boolean(it.clip.muted));
        pushUndoState();
        for (const it of targetItems) {
          it.clip.muted = nextMuted;
          if (it.clip.muted) silenceClipAudio(it.clip.id);
        }
        renderTimelineAndInspector();
        syncAudioPool();
        scheduleAutoSave();
      };
    }

    // A0 track popover & video clip context menu
    if (el.trackBtnA0) {
      el.trackBtnA0.onclick = (e) => {
        e.stopPropagation();
        openA0MenuPopover();
      };
    }
    if (el.a0MenuMuteBtn) {
      el.a0MenuMuteBtn.onclick = () => {
        closeA0MenuPopover();
        toggleTrackMute('track0');
      };
    }
    if (el.a0MenuRecreateBtn) {
      el.a0MenuRecreateBtn.onclick = async () => {
        closeA0MenuPopover();
        await recreateAndRelinkAllA0Audio();
      };
    }
    if (el.ctxDuplicateVideoBtn) {
      el.ctxDuplicateVideoBtn.onclick = () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        const avGrp = getAvLockGroup(clip);
        if (avGrp) {
          duplicateAvLockGroup(avGrp.avLockGroupId);
          return;
        }
        const groupClips = getTrack1ClipLockGroup(clip);
        const selInfo = getContiguousSelectionInfo(getSelectedTrack1ClipIds());
        if (groupClips.length >= 2 && (selInfo.clips.length <= groupClips.length || selInfo.singleLockGroupId === clip.lockGroupId)) {
          duplicateTrack1Clips(groupClips, { asNewLockGroup: true });
        } else if (selInfo.isContiguous && selInfo.clips.length >= 2 && selInfo.clips.some((c) => c.id === clipId)) {
          duplicateTrack1Clips(selInfo.clips, { asNewLockGroup: false });
        } else {
          duplicateTrack1Clips([clip], { asNewLockGroup: false });
        }
      };
    }
    if (el.ctxLockGroupBtn) {
      el.ctxLockGroupBtn.onclick = () => {
        closeVideoClipContextMenu();
        if (getAvSelectionInfo().isCrossTrack) {
          lockSelectedVideoAndAudio();
        } else {
          lockSelectedTrack1Clips();
        }
      };
    }
    if (el.ctxUnlockGroupBtn) {
      el.ctxUnlockGroupBtn.onclick = () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        const avGrp = getAvLockGroup(clip);
        if (avGrp) {
          unlockAvLockGroup(avGrp.avLockGroupId, { trackKey: 'track1', clipId: clip.id });
        } else if (clip.lockGroupId) {
          unlockTrack1Group(clip.lockGroupId, clip.id);
        }
      };
    }
    if (el.ctxForce48RifeBtn) {
      el.ctxForce48RifeBtn.onclick = async () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        await forceConvertTrack1ClipsTo48(getVideoContextTargetClips(clip), 'rife');
      };
    }
    if (el.ctxForce48FfmpegBtn) {
      el.ctxForce48FfmpegBtn.onclick = async () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        await forceConvertTrack1ClipsTo48(getVideoContextTargetClips(clip), 'ffmpeg');
      };
    }
    if (el.ctxKeep24Btn) {
      el.ctxKeep24Btn.onclick = () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        forceKeep24Track1Clips(getVideoContextTargetClips(clip));
      };
    }
    if (el.ctxReset48DefaultBtn) {
      el.ctxReset48DefaultBtn.onclick = () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        resetTrack1Clips48Override(getVideoContextTargetClips(clip));
      };
    }
    if (el.ctxAddLinkA0Btn) {
      el.ctxAddLinkA0Btn.onclick = async () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        await ensureAndLinkA0ForVideoClip(clip, { forceReplace: true, withUndo: true });
      };
    }
    if (el.ctxToggleA0MuteBtn) {
      el.ctxToggleA0MuteBtn.onclick = () => {
        const clipId = state.videoContextClipId;
        closeVideoClipContextMenu();
        const clip = (state.project?.tracks?.track1 || []).find((c) => c.id === clipId);
        if (!clip) return;
        const targetClips = getActiveTrack1TargetClips(clip);
        const linkedList = targetClips.flatMap((c) => getLinkedA0Clips(c.id));
        if (linkedList.length === 0) return;
        const nextMuted = !linkedList.every((a) => Boolean(a.muted));
        pushUndoState();
        for (const linked of linkedList) {
          linked.muted = nextMuted;
          if (linked.muted) silenceClipAudio(linked.id);
        }
        renderTimelineAndInspector();
        scheduleAutoSave();
      };
    }

    const resolveAudioContextTargetIds = () => {
      const clipId = state.audioContextClipId;
      if (!clipId) return [];
      const found = findManualAudioClipById(clipId);
      if (!found) return [];
      const grp = getAudioClipLockGroup(found.clip);
      const selIds = getSelectedAudioClipIds();
      if (selIds.length >= 2 && selIds.includes(clipId)) return selIds;
      if (grp.length >= 2) return grp.map((it) => it.clip.id);
      return [found.clip.id];
    };

    const resolveAudioContextTargetItems = () => {
      const clipId = state.audioContextClipId;
      if (!clipId) return [];
      if (state.audioContextTrackKey === 'track0') {
        const a0Clip = (state.project?.tracks?.track0 || []).find((c) => c && c.id === clipId);
        return a0Clip ? [{ trackKey: 'track0', clip: a0Clip }] : [];
      }
      const ids = resolveAudioContextTargetIds();
      return getAudioSelectionInfo(ids).items;
    };

    if (el.ctxDuplicateAudioBtn) {
      el.ctxDuplicateAudioBtn.onclick = () => {
        const clipId = state.audioContextClipId;
        const tk = state.audioContextTrackKey;
        if (tk === 'track0') {
          closeAudioClipContextMenu();
          if (clipId) duplicateA0Clip(clipId);
          return;
        }
        const found = clipId ? findManualAudioClipById(clipId) : null;
        const avGrp = found ? getAvLockGroup(found.clip) : null;
        const targetIds = resolveAudioContextTargetIds();
        closeAudioClipContextMenu();
        if (avGrp) {
          duplicateAvLockGroup(avGrp.avLockGroupId);
          return;
        }
        if (targetIds.length === 0) return;
        duplicateAudioClips(targetIds);
      };
    }
    if (el.ctxLockAudioGroupBtn) {
      el.ctxLockAudioGroupBtn.onclick = () => {
        const selIds = getSelectedAudioClipIds();
        closeAudioClipContextMenu();
        if (getAvSelectionInfo().isCrossTrack) {
          lockSelectedVideoAndAudio();
        } else {
          lockSelectedAudioClips(selIds);
        }
      };
    }
    if (el.ctxMergeAudioGroupBtn) {
      el.ctxMergeAudioGroupBtn.onclick = () => {
        const found = state.audioContextClipId ? findManualAudioClipById(state.audioContextClipId) : null;
        closeAudioClipContextMenu();
        if (!found) return;
        const avGrp = getAvLockGroup(found.clip);
        if (avGrp && avGrp.audioItems.length >= 2) {
          mergeLockedAudioGroup({ avLockGroupId: avGrp.avLockGroupId });
        } else if (found.clip.lockGroupId) {
          mergeLockedAudioGroup({ lockGroupId: found.clip.lockGroupId });
        }
      };
    }
    if (el.ctxUnlockAudioGroupBtn) {
      el.ctxUnlockAudioGroupBtn.onclick = () => {
        const found = state.audioContextClipId ? findManualAudioClipById(state.audioContextClipId) : null;
        closeAudioClipContextMenu();
        if (!found) return;
        const avGrp = getAvLockGroup(found.clip);
        if (avGrp) {
          unlockAvLockGroup(avGrp.avLockGroupId, { trackKey: found.trackKey, clipId: found.clip.id });
        } else if (found.clip.lockGroupId) {
          unlockAudioGroup(found.clip.lockGroupId);
        }
      };
    }
    if (el.ctxDetectBeats1Btn) {
      el.ctxDetectBeats1Btn.onclick = () => {
        const targetItems = resolveAudioContextTargetItems();
        closeAudioClipContextMenu();
        if (targetItems.length > 0) detectBeatsForAudioClips(targetItems, 'beats1');
      };
    }
    if (el.ctxDetectBeats2Btn) {
      el.ctxDetectBeats2Btn.onclick = () => {
        const targetItems = resolveAudioContextTargetItems();
        closeAudioClipContextMenu();
        if (targetItems.length > 0) detectBeatsForAudioClips(targetItems, 'beats2');
      };
    }
    if (el.ctxClearBeatsBtn) {
      el.ctxClearBeatsBtn.onclick = () => {
        const targetItems = resolveAudioContextTargetItems();
        closeAudioClipContextMenu();
        if (targetItems.length > 0) clearBeatsForAudioClips(targetItems);
      };
    }
    if (el.ctxToggleAudioMuteBtn) {
      el.ctxToggleAudioMuteBtn.onclick = () => {
        const targetItems = resolveAudioContextTargetItems();
        closeAudioClipContextMenu();
        if (targetItems.length === 0) return;
        const nextMuted = !targetItems.every((it) => Boolean(it.clip.muted));
        pushUndoState();
        for (const it of targetItems) {
          it.clip.muted = nextMuted;
          if (it.clip.muted) silenceClipAudio(it.clip.id);
        }
        renderTimelineAndInspector();
        syncAudioPool();
        scheduleAutoSave();
      };
    }
    if (el.ctxDeleteAudioBtn) {
      el.ctxDeleteAudioBtn.onclick = () => {
        const clipId = state.audioContextClipId;
        const tk = state.audioContextTrackKey;
        if (tk === 'track0') {
          closeAudioClipContextMenu();
          if (clipId) deleteA0Clip(clipId);
          return;
        }
        const found = clipId ? findManualAudioClipById(clipId) : null;
        const avGrp = found ? getAvLockGroup(found.clip) : null;
        const targetIds = resolveAudioContextTargetIds();
        closeAudioClipContextMenu();
        if (avGrp) {
          const attached = getAudioClipsAttachedToVideoClip(avGrp.videoClip.id);
          if (attached.length > 0) {
            openDeleteVideoAudioModal([avGrp.videoClip], attached);
          } else {
            executeTrack1ClipDeletion([avGrp.videoClip.id], { removeAttachedAudio: false });
          }
          return;
        }
        if (targetIds.length === 0) return;
        deleteManualAudioClips(targetIds);
      };
    }
    document.addEventListener('mousedown', (e) => {
      if (state.a0MenuOpen && !el.a0MenuPopover.contains(e.target) && !el.trackBtnA0.contains(e.target)) {
        closeA0MenuPopover();
      }
      if (
        state.fxMenuOpen &&
        el.fxMenuPopover &&
        !el.fxMenuPopover.contains(e.target) &&
        !(el.trackBtnFx && el.trackBtnFx.contains(e.target)) &&
        !(e.button === 2 && el.filterLane && el.filterLane.contains(e.target))
      ) {
        closeFxMenuPopover();
      }
      if (state.videoContextClipId && !el.videoClipContextMenu.contains(e.target)) {
        closeVideoClipContextMenu();
      }
      if (state.sourceContextSourceId && el.sourceContextMenu && !el.sourceContextMenu.contains(e.target)) {
        closeSourceContextMenu();
      }
      if (state.audioContextClipId && el.audioClipContextMenu && !el.audioClipContextMenu.contains(e.target)) {
        closeAudioClipContextMenu();
      }
      if (state.fxContextFilterId && el.fxClipContextMenu && !el.fxClipContextMenu.contains(e.target)) {
        closeFxClipContextMenu();
      }
      if (
        state.textMenuOpen &&
        el.textMenuPopover &&
        !el.textMenuPopover.contains(e.target) &&
        !(el.trackBtnText && el.trackBtnText.contains(e.target)) &&
        !(el.trackHeaderTxtBtn && el.trackHeaderTxtBtn.contains(e.target)) &&
        !(e.button === 2 && el.textLane && el.textLane.contains(e.target))
      ) {
        closeTextMenuPopover();
      }
      if (state.activeTextContextId && el.textClipContextMenu && !el.textClipContextMenu.contains(e.target)) {
        closeTextClipContextMenu();
      }
      if (
        state.interpQueueOpen &&
        el.interpQueuePopover &&
        !el.interpQueuePopover.contains(e.target) &&
        !(el.interpStatusBadge && el.interpStatusBadge.contains(e.target))
      ) {
        closeInterpQueuePopover();
      }
      if (
        state.tagPopoverProjectId &&
        el.projectTagAssignPopover &&
        !el.projectTagAssignPopover.contains(e.target) &&
        !(e.target && e.target.closest && e.target.closest('.project-tag-add-btn'))
      ) {
        closeProjectTagPopover();
      }
    });

    // Zoom Controls (Slider + Cmd/Ctrl + Wheel centered on playhead)
    el.zoomSlider.oninput = () => updateZoomFromSlider(el.zoomSlider.value, true);
    el.zoomFitBtn.onclick = fitTimelineToProject;
    el.timelineViewport.addEventListener(
      'wheel',
      (e) => {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 0.87;
          setZoomScale(state.pxPerFrame * factor, true);
        }
      },
      { passive: false }
    );

    // Export & Custom Export Modal & History Modal
    el.exportModalBtn.onclick = triggerQuickExport;
    if (el.customExportBtn) el.customExportBtn.onclick = openCustomExportModal;
    if (el.exportHistoryBtn) el.exportHistoryBtn.onclick = openExportHistoryModal;
    if (el.refreshExportHistoryBtn) el.refreshExportHistoryBtn.onclick = refreshExportHistoryList;
    if (el.cleanExportChunksBtn) {
      el.cleanExportChunksBtn.onclick = () => {
        if (state.exportChunksItems.length === 0) return;
        el.cleanExportChunksConfirmBar?.classList.remove('hidden');
      };
    }
    if (el.cancelCleanChunksBtn) {
      el.cancelCleanChunksBtn.onclick = () => el.cleanExportChunksConfirmBar?.classList.add('hidden');
    }
    if (el.confirmCleanChunksBtn) {
      el.confirmCleanChunksBtn.onclick = async () => {
        if (!state.project) return;
        el.confirmCleanChunksBtn.disabled = true;
        try {
          const res = await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/exports/chunks`, {
            method: 'DELETE',
          });
          el.cleanExportChunksConfirmBar?.classList.add('hidden');
          const dc = Number(res?.deletedCount) || 0;
          const fb = formatBytes(Number(res?.freedBytes) || 0);
          showToast(`Cleaned up ${dc} export chunk${dc === 1 ? '' : 's'} — freed ${fb}`, 'success');
          await refreshExportHistoryList();
        } catch (err) {
          showToast(`Failed to clean export chunks: ${err.message}`, 'error');
        } finally {
          el.confirmCleanChunksBtn.disabled = false;
        }
      };
    }
    if (el.closeExportHistoryBtn) el.closeExportHistoryBtn.onclick = closeExportHistoryModal;
    if (el.exportHistoryFooterCloseBtn) el.exportHistoryFooterCloseBtn.onclick = closeExportHistoryModal;
    if (el.exportHistoryModal) {
      el.exportHistoryModal.addEventListener('mousedown', (e) => {
        if (e.target === el.exportHistoryModal) closeExportHistoryModal();
      });
    }
    el.closeExportModalBtn.onclick = () => {
      if (state.activeExportJob) {
        openCancelExportConfirmModal();
        return;
      }
      closeCancelExportConfirmModal();
      el.exportModal.classList.add('hidden');
    };
    el.cancelExportBtn.onclick = () => {
      if (state.activeExportJob) {
        openCancelExportConfirmModal();
        return;
      }
      closeCancelExportConfirmModal();
      el.exportModal.classList.add('hidden');
    };
    if (el.abortExportBtn) {
      el.abortExportBtn.onclick = openCancelExportConfirmModal;
    }
    if (el.closeCancelExportConfirmBtn) {
      el.closeCancelExportConfirmBtn.onclick = closeCancelExportConfirmModal;
    }
    if (el.keepExportRunningBtn) {
      el.keepExportRunningBtn.onclick = closeCancelExportConfirmModal;
    }
    if (el.confirmCancelExportBtn) {
      el.confirmCancelExportBtn.onclick = confirmCancelActiveExport;
    }
    if (el.cancelExportConfirmModal) {
      el.cancelExportConfirmModal.addEventListener('mousedown', (e) => {
        if (e.target === el.cancelExportConfirmModal) closeCancelExportConfirmModal();
      });
    }
    if (el.exportFilenameInput) {
      el.exportFilenameInput.oninput = () => {
        state.exportFilenameTouched = true;
      };
    }
    const onExportParamChange = () => {
      syncCustomExportModalHints(false);
      if (state.project) saveCustomExportPrefs(state.project.id, collectCustomExportPrefs());
    };
    if (el.exportResolutionSelect) el.exportResolutionSelect.onchange = onExportParamChange;
    if (el.exportAudioOnlyCheckbox) {
      el.exportAudioOnlyCheckbox.onchange = () => {
        state.exportFilenameTouched = false;
        syncCustomExportModalHints(true);
      };
    }
    if (el.exportAudioOnlyVideoSelect) {
      el.exportAudioOnlyVideoSelect.onchange = () => {
        state.exportFilenameTouched = false;
        syncCustomExportModalHints(true);
      };
    }
    if (el.exportCodecSelect) el.exportCodecSelect.onchange = onExportParamChange;
    if (el.exportEncoderModeSelect) el.exportEncoderModeSelect.onchange = onExportParamChange;
    if (el.exportConvert48Btn) {
      el.exportConvert48Btn.onclick = () => convertProjectInUseTo48Fps({ fromExport: true });
    }
    if (el.exportRateControlSelect) el.exportRateControlSelect.onchange = onExportParamChange;
    if (el.exportQualitySelect) el.exportQualitySelect.onchange = onExportParamChange;
    if (el.exportAudioBitrateSelect) el.exportAudioBitrateSelect.onchange = onExportParamChange;

    if (el.exportCrfSlider && el.exportCrfInput) {
      const syncCrf = (raw) => {
        const clamped = Math.max(14, Math.min(32, Math.round(Number(raw) || 18)));
        el.exportCrfSlider.value = String(clamped);
        el.exportCrfInput.value = String(clamped);
        onExportParamChange();
      };
      el.exportCrfSlider.oninput = () => syncCrf(el.exportCrfSlider.value);
      el.exportCrfInput.onchange = () => syncCrf(el.exportCrfInput.value);
    }
    if (el.exportBitrateSlider && el.exportBitrateInput) {
      const syncBr = (raw) => {
        const clamped = Math.max(2, Math.min(80, Math.round(Number(raw) || 15)));
        el.exportBitrateSlider.value = String(clamped);
        el.exportBitrateInput.value = String(clamped);
        onExportParamChange();
      };
      el.exportBitrateSlider.oninput = () => syncBr(el.exportBitrateSlider.value);
      el.exportBitrateInput.onchange = () => syncBr(el.exportBitrateInput.value);
    }
    el.startExportBtn.onclick = startExport;

    // Color Grading Sliders (live preview drag + push Undo only on release)
    // Collapsible Color Panel Group Headers & Per-Group Reset
    document.querySelectorAll('#colorGradingPanel .cg-section-header[data-cg-group]').forEach((hdr) => {
      hdr.addEventListener('click', () => {
        const gk = hdr.dataset.cgGroup;
        const map = loadCgGroupsOpenState();
        map[gk] = !map[gk];
        saveCgGroupsOpenState();
        applyCgGroupsOpenUI();
      });
    });
    document.querySelectorAll('#colorGradingPanel .cg-section-reset-btn[data-cg-group-reset]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const gk = btn.dataset.cgGroupReset;
        const keys = COLOR_GRADE_GROUP_FIELDS[gk];
        if (!keys) return;
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        if (targetClips.every((c) => isClipColorGroupDefault(c, gk))) return;
        state.cgPreDragSnapshot = null;
        pushUndoState();
        for (const c of targetClips) {
          for (const k of keys) {
            if (k === 'lutFile') c.lutFile = null;
            else if (k === 'lutIntensity') c.lutIntensity = 100;
            else c[k] = 0;
          }
        }
        renderColorGradingPanel();
        for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      });
    });

    // Split Tone Range Tabs (Shadows / Midtones / Highlights)
    document.querySelectorAll('#colorGradingPanel .cg-split-tab[data-split-zone]').forEach((tab) => {
      tab.addEventListener('click', () => {
        const z = tab.dataset.splitZone;
        if (z !== 'shad' && z !== 'mid' && z !== 'high') return;
        state.activeSplitZone = z;
        renderColorGradingPanel();
      });
    });

    // Static Color Sliders (Tone, Color & WB, RGB, Sharpen, Vignette, LUT Strength)
    const colorSliderSpecs = [
      ...COLOR_GRADE_FIELDS
        .filter((f) => f.group !== 'split')
        .map((f) => ({
          field: f.key,
          def: f.def,
          slider: document.getElementById(`cg${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}Slider`),
          badge: document.getElementById(`cg${f.key.charAt(0).toUpperCase()}${f.key.slice(1)}Val`),
          clamp: f.clamp,
          fmt: f.fmt,
        })),
      {
        field: 'lutIntensity',
        def: 100,
        slider: el.cgLutIntensitySlider,
        badge: el.cgLutIntensityVal,
        clamp: (v) => clampColorGrade0100(v, 100),
        fmt: formatLutStrength,
      },
    ];
    for (const { field, def, slider, badge, clamp, fmt } of colorSliderSpecs) {
      if (!slider) continue;
      const beginBaseline = () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip || state.cgPreDragSnapshot) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        state.cgPreDragSnapshot = {
          field,
          clipId: target.clip.id,
          snapshot: captureSnapshot(),
          startVals: new Map(targetClips.map((c) => [c.id, clamp(c[field])])),
        };
      };
      const commitChange = () => {
        if (!state.cgPreDragSnapshot || state.cgPreDragSnapshot.field !== field) return;
        const target = getColorGradeTargetClip();
        const baseline = state.cgPreDragSnapshot;
        state.cgPreDragSnapshot = null;
        if (target && target.clip && target.clip.id === baseline.clipId) {
          const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
          const changed = targetClips.some((c) => clamp(c[field]) !== baseline.startVals.get(c.id));
          if (changed) {
            const hist = getProjectHistory();
            hist.undo.push(baseline.snapshot);
            if (hist.undo.length > 80) hist.undo.shift();
            hist.redo = [];
            updateUndoRedoButtons();
            scheduleAutoSave();
          }
        }
        renderColorGradingPanel();
      };

      slider.addEventListener('pointerdown', beginBaseline);
      slider.addEventListener('keydown', () => beginBaseline());
      slider.addEventListener('input', () => {
        if (state.previewSourceId) {
          exitSourcePreview({ restorePreview: true });
        }
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        if (!state.cgPreDragSnapshot) beginBaseline();
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        const nextVal = clamp(slider.value);
        if (badge) badge.textContent = fmt(nextVal);
        for (const c of targetClips) {
          c[field] = nextVal;
          applyLiveColorFilterToActiveSlots(c);
        }
        if (el.cgResetAllBtn) {
          el.cgResetAllBtn.disabled = targetClips.every((c) => isClipColorDefault(c));
        }
      });
      slider.addEventListener('change', commitChange);
      slider.addEventListener('pointerup', commitChange);
      slider.addEventListener('keyup', commitChange);
      slider.addEventListener('dblclick', () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        state.cgPreDragSnapshot = null;
        if (targetClips.every((c) => clamp(c[field]) === def)) return;
        pushUndoState();
        for (const c of targetClips) {
          c[field] = def;
        }
        renderColorGradingPanel();
        for (const c of targetClips) {
          applyLiveColorFilterToActiveSlots(c);
        }
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      });
    }

    // Dynamic Split Tone R/G/B Sliders
    const splitSpecs = [
      { ch: 'R', slider: el.cgSplitRSlider, badge: el.cgSplitRVal },
      { ch: 'G', slider: el.cgSplitGSlider, badge: el.cgSplitGVal },
      { ch: 'B', slider: el.cgSplitBSlider, badge: el.cgSplitBVal },
    ];
    for (const { ch, slider, badge } of splitSpecs) {
      if (!slider) continue;
      const getField = () => getSplitZoneFieldKey(state.activeSplitZone || 'shad', ch);
      const beginBaseline = () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip || state.cgPreDragSnapshot) return;
        const fKey = getField();
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        state.cgPreDragSnapshot = {
          field: fKey,
          clipId: target.clip.id,
          snapshot: captureSnapshot(),
          startVals: new Map(targetClips.map((c) => [c.id, clampColorGrade(c[fKey])])),
        };
      };
      const commitChange = () => {
        const fKey = getField();
        if (!state.cgPreDragSnapshot || state.cgPreDragSnapshot.field !== fKey) return;
        const target = getColorGradeTargetClip();
        const baseline = state.cgPreDragSnapshot;
        state.cgPreDragSnapshot = null;
        if (target && target.clip && target.clip.id === baseline.clipId) {
          const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
          const changed = targetClips.some((c) => clampColorGrade(c[fKey]) !== baseline.startVals.get(c.id));
          if (changed) {
            const hist = getProjectHistory();
            hist.undo.push(baseline.snapshot);
            if (hist.undo.length > 80) hist.undo.shift();
            hist.redo = [];
            updateUndoRedoButtons();
            scheduleAutoSave();
          }
        }
        renderColorGradingPanel();
      };
      slider.addEventListener('pointerdown', beginBaseline);
      slider.addEventListener('keydown', () => beginBaseline());
      slider.addEventListener('input', () => {
        if (state.previewSourceId) exitSourcePreview({ restorePreview: true });
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const fKey = getField();
        if (!state.cgPreDragSnapshot) beginBaseline();
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        const nextVal = clampColorGrade(slider.value);
        if (badge) badge.textContent = formatSignedGrade(nextVal);
        for (const c of targetClips) {
          c[fKey] = nextVal;
          applyLiveColorFilterToActiveSlots(c);
        }
        if (el.cgResetAllBtn) el.cgResetAllBtn.disabled = targetClips.every((c) => isClipColorDefault(c));
      });
      slider.addEventListener('change', commitChange);
      slider.addEventListener('pointerup', commitChange);
      slider.addEventListener('keyup', commitChange);
      slider.addEventListener('dblclick', () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const fKey = getField();
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        state.cgPreDragSnapshot = null;
        if (targetClips.every((c) => clampColorGrade(c[fKey]) === 0)) return;
        pushUndoState();
        for (const c of targetClips) c[fKey] = 0;
        renderColorGradingPanel();
        for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      });
    }

    // +/- Step Buttons for Static & Split Tone Sliders
    const colorSpecMap = new Map(colorSliderSpecs.map((spec) => [spec.field, spec]));
    document.querySelectorAll('#colorGradingPanel .cg-sign-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.previewSourceId) exitSourcePreview({ restorePreview: true });
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        state.cgPreDragSnapshot = null;

        if (btn.classList.contains('cg-split-sign-btn')) {
          const ch = btn.dataset.cgSplitChannel;
          const step = Number(btn.dataset.cgSplitStep);
          if (!ch || !Number.isFinite(step) || step === 0) return;
          const fKey = getSplitZoneFieldKey(state.activeSplitZone || 'shad', ch);
          const nextVal = clampColorGrade(clampColorGrade(target.clip[fKey]) + step);
          if (targetClips.every((c) => clampColorGrade(c[fKey]) === nextVal)) return;
          pushUndoState();
          for (const c of targetClips) c[fKey] = nextVal;
          renderColorGradingPanel();
          for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
          syncPreviewAtCurrentFrame();
          scheduleAutoSave();
          return;
        }

        const field = btn.dataset.cgField;
        const step = Number(btn.dataset.cgStep);
        const spec = colorSpecMap.get(field);
        if (!spec || !Number.isFinite(step) || step === 0) return;
        const curPrimaryVal = spec.clamp(target.clip[field]);
        const nextVal = spec.clamp(curPrimaryVal + step);
        if (targetClips.every((c) => spec.clamp(c[field]) === nextVal)) return;
        pushUndoState();
        for (const c of targetClips) c[field] = nextVal;
        renderColorGradingPanel();
        for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      });
    });

    // .cube LUT Select, Upload & Cursor-Anchored Delete
    if (el.cgLutSelect) {
      el.cgLutSelect.addEventListener('change', () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        const nextLut = normalizeLutFile(el.cgLutSelect.value);
        if (targetClips.every((c) => normalizeLutFile(c.lutFile) === nextLut)) return;
        pushUndoState();
        for (const c of targetClips) {
          c.lutFile = nextLut;
          if (nextLut && clampColorGrade0100(c.lutIntensity, 100) === 0) c.lutIntensity = 100;
        }
        if (nextLut) ensureLutLoaded(nextLut);
        renderColorGradingPanel();
        for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      });
    }
    if (el.cgLutUploadBtn && el.cgLutFileInput) {
      el.cgLutUploadBtn.addEventListener('click', () => el.cgLutFileInput.click());
      el.cgLutFileInput.addEventListener('change', async () => {
        const file = el.cgLutFileInput.files?.[0];
        el.cgLutFileInput.value = '';
        if (!file) return;
        if (!/\.cube$/i.test(file.name)) {
          showToast('Please select a .cube LUT file.', 'error');
          return;
        }
        if (file.size > 16 * 1024 * 1024) {
          showToast('LUT file exceeds 16 MB limit.', 'error');
          return;
        }
        try {
          const contentText = await file.text();
          const res = await apiJson('/api/luts/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: file.name, contentText }),
          });
          await loadCustomLuts();
          const uploaded = res?.lut;
          if (uploaded?.filename) {
            state.parsedLutCache.delete(uploaded.filename);
            ensureLutLoaded(uploaded.filename);
            const target = getColorGradeTargetClip();
            if (target && target.clip) {
              const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
              pushUndoState();
              for (const c of targetClips) {
                c.lutFile = uploaded.filename;
                c.lutIntensity = 100;
              }
              renderColorGradingPanel();
              for (const c of targetClips) applyLiveColorFilterToActiveSlots(c);
              syncPreviewAtCurrentFrame();
              scheduleAutoSave();
            }
            showToast(`Uploaded LUT: ${uploaded.label || uploaded.filename}`, 'success');
          }
        } catch (err) {
          showToast(`LUT upload failed: ${err.message}`, 'error');
        }
      });
    }
    if (el.cgLutDeleteBtn) {
      el.cgLutDeleteBtn.addEventListener('click', (e) => {
        const target = getColorGradeTargetClip();
        const activeLut = target && target.clip ? normalizeLutFile(target.clip.lutFile) : null;
        if (!activeLut) return;
        const match = (state.customLuts || []).find((it) => it.filename === activeLut);
        if (!match) return;
        openLutDeleteConfirmPopover(match, el.cgLutDeleteBtn, e);
      });
    }
    if (el.lutDeleteCancelBtn) {
      el.lutDeleteCancelBtn.addEventListener('click', closeLutDeleteConfirmPopover);
    }
    if (el.lutDeleteConfirmBtn) {
      el.lutDeleteConfirmBtn.addEventListener('click', async () => {
        const pending = state.pendingLutDelete;
        closeLutDeleteConfirmPopover();
        if (!pending) return;
        try {
          await apiJson(`/api/luts/${encodeURIComponent(pending.filename)}`, { method: 'DELETE' });
          state.parsedLutCache.delete(pending.filename);
          const t1 = state.project?.tracks?.track1 || [];
          const affected = t1.filter((c) => normalizeLutFile(c.lutFile) === pending.filename);
          if (affected.length > 0) {
            pushUndoState();
            for (const c of affected) {
              c.lutFile = null;
              applyLiveColorFilterToActiveSlots(c);
            }
            scheduleAutoSave();
          }
          await loadCustomLuts();
          renderColorGradingPanel();
          syncPreviewAtCurrentFrame();
          showToast(`Deleted LUT: ${pending.label}`, 'info');
        } catch (err) {
          showToast(`Could not delete LUT: ${err.message}`, 'error');
        }
      });
    }

    // Copy / Paste Color Grade
    if (el.cgCopyBtn) {
      el.cgCopyBtn.addEventListener('click', () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        state.copiedColorGrade = extractClipColorGrade(target.clip);
        renderColorGradingPanel();
        showToast('Copied color grade', 'success');
      });
    }
    if (el.cgPasteBtn) {
      el.cgPasteBtn.addEventListener('click', () => {
        if (!state.copiedColorGrade) return;
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        pushUndoState();
        for (const c of targetClips) {
          applyClipColorGrade(c, state.copiedColorGrade);
          applyLiveColorFilterToActiveSlots(c);
        }
        renderColorGradingPanel();
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
        showToast(`Pasted color grade to ${targetClips.length > 1 ? `${targetClips.length} clips` : 'clip'}`, 'success');
      });
    }

    // Auto Color Match to Adjacent Neighbor Clip
    const sampleClipFrameStats = async (clip, whichBoundary, applyGrade = false) => {
      const url = buildVideoClipStreamUrl(clip);
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.src = url;
      const inSec = (Number(clip.inFrame) || 0) / FPS;
      const outSec = Math.max(inSec + 1 / FPS, ((Number(clip.outFrame) || (Number(clip.inFrame) || 0) + 1) - 1) / FPS);
      let seekSec = inSec;
      if (whichBoundary === 'end') seekSec = clip.reversed ? inSec : outSec;
      else if (whichBoundary === 'start') seekSec = clip.reversed ? outSec : inSec;
      else seekSec = Math.max(inSec, Math.min(outSec, (inSec + outSec) * 0.5));
      seekSec = mapOrigSecToStreamSec(clip, seekSec);
      try {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Frame load timed out')), 7000);
          vid.onloadedmetadata = () => {
            const clamped = Math.max(0, Math.min(Math.max(0, (vid.duration || seekSec) - 0.02), seekSec));
            vid.onseeked = () => { clearTimeout(timer); resolve(); };
            vid.onerror = () => { clearTimeout(timer); reject(new Error('Video decode failed')); };
            if (Math.abs(vid.currentTime - clamped) < 0.005) {
              if (vid.readyState >= 2) {
                clearTimeout(timer);
                resolve();
              } else {
                vid.onloadeddata = () => { clearTimeout(timer); resolve(); };
              }
            } else {
              vid.currentTime = clamped;
            }
          };
          vid.onerror = () => { clearTimeout(timer); reject(new Error('Video load failed')); };
        });
        const w = 160;
        const h = 90;
        const cvs = document.createElement('canvas');
        cvs.width = w;
        cvs.height = h;
        const ctx = cvs.getContext('2d');
        ctx.drawImage(vid, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h).data;
        const g = applyGrade ? normalizeClipColorFields(clip) : COLOR_GRADE_DEFAULTS;
        const expGain = Math.max(0.05, 1 + g.exposure / 100);
        const conGain = Math.max(0, 1 + g.contrast / 100);
        const satGain = Math.max(0, 1 + g.saturation / 100);
        const temp = g.temperature / 100;
        const tn = g.tint / 100;
        const wbR = Math.max(0.2, Math.min(2.0, 1 + temp * 0.25 + tn * 0.12));
        const wbG = Math.max(0.2, Math.min(2.0, 1 - tn * 0.22));
        const wbB = Math.max(0.2, Math.min(2.0, 1 - temp * 0.25 + tn * 0.12));
        const rGain = Math.max(0, (1 + g.red / 100) * wbR);
        const gGain = Math.max(0, (1 + g.green / 100) * wbG);
        const bGain = Math.max(0, (1 + g.blue / 100) * wbB);
        const x0 = Math.floor(w * 0.08);
        const x1 = Math.ceil(w * 0.92);
        const y0 = Math.floor(h * 0.08);
        const y1 = Math.ceil(h * 0.92);
        let sumR = 0; let sumG = 0; let sumB = 0;
        let sumY = 0; let sumY2 = 0; let sumSat = 0; let count = 0;
        for (let y = y0; y < y1; y += 1) {
          for (let x = x0; x < x1; x += 1) {
            const p = (y * w + x) * 4;
            let r = img[p] / 255;
            let gr = img[p + 1] / 255;
            let b = img[p + 2] / 255;
            if (applyGrade) {
              r = Math.max(0, Math.min(1, ((r * expGain - 0.5) * conGain + 0.5) * rGain));
              gr = Math.max(0, Math.min(1, ((gr * expGain - 0.5) * conGain + 0.5) * gGain));
              b = Math.max(0, Math.min(1, ((b * expGain - 0.5) * conGain + 0.5) * bGain));
              const lm0 = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
              r = Math.max(0, Math.min(1, lm0 + (r - lm0) * satGain));
              gr = Math.max(0, Math.min(1, lm0 + (gr - lm0) * satGain));
              b = Math.max(0, Math.min(1, lm0 + (b - lm0) * satGain));
            }
            const luma = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
            if (luma <= 0.015) continue;
            const mx = Math.max(r, gr, b);
            const mn = Math.min(r, gr, b);
            const sat = mx > 0.001 ? (mx - mn) / mx : 0;
            sumR += r; sumG += gr; sumB += b;
            sumY += luma; sumY2 += luma * luma; sumSat += sat;
            count += 1;
          }
        }
        if (count === 0) return { meanR: 0.5, meanG: 0.5, meanB: 0.5, meanY: 0.5, stdY: 0.2, meanSat: 0 };
        const meanY = sumY / count;
        return {
          meanR: sumR / count,
          meanG: sumG / count,
          meanB: sumB / count,
          meanY,
          stdY: Math.sqrt(Math.max(0.0001, sumY2 / count - meanY * meanY)),
          meanSat: sumSat / count,
        };
      } finally {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      }
    };

    if (el.cgAutoMatchBtn) {
      el.cgAutoMatchBtn.addEventListener('click', async () => {
        if (state.autoMatchBusy || !state.project) return;
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const t1 = state.project.tracks?.track1 || [];
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        const targetIds = new Set(targetClips.map((c) => c.id));
        const firstIdx = t1.findIndex((c) => targetIds.has(c.id));
        const lastIdx = (() => {
          let idx = firstIdx;
          for (let i = firstIdx; i < t1.length; i += 1) if (targetIds.has(t1[i].id)) idx = i;
          return idx;
        })();
        let refClip = null;
        let refLabel = 'previous clip';
        let refBoundary = 'end';
        let curBoundary = 'start';
        if (firstIdx > 0) {
          refClip = t1[firstIdx - 1];
          refLabel = 'previous clip';
          refBoundary = 'end';
          curBoundary = 'start';
        } else if (lastIdx >= 0 && lastIdx < t1.length - 1) {
          refClip = t1[lastIdx + 1];
          refLabel = 'next clip';
          refBoundary = 'start';
          curBoundary = 'end';
        }
        if (!refClip) {
          showToast('Add at least 2 video clips to auto-match color.', 'warn');
          return;
        }
        state.autoMatchBusy = true;
        renderColorGradingPanel();
        try {
          const [refStats, curStats] = await Promise.all([
            sampleClipFrameStats(refClip, refBoundary, true),
            sampleClipFrameStats(target.clip, curBoundary, false),
          ]);
          const expRaw = ((refStats.meanY / Math.max(0.05, curStats.meanY)) - 1) * 100;
          const nextExp = Math.max(-55, Math.min(55, Math.round(expRaw)));
          const conRaw = ((refStats.stdY / Math.max(0.04, curStats.stdY)) - 1) * 70;
          const nextCon = Math.max(-45, Math.min(45, Math.round(conRaw)));
          const satRaw = curStats.meanSat > 0.03
            ? ((refStats.meanSat / curStats.meanSat) - 1) * 65
            : 0;
          const nextSat = Math.max(-45, Math.min(45, Math.round(satRaw)));
          const refR = refStats.meanR / Math.max(0.04, refStats.meanY);
          const refG = refStats.meanG / Math.max(0.04, refStats.meanY);
          const refB = refStats.meanB / Math.max(0.04, refStats.meanY);
          const curR = curStats.meanR / Math.max(0.04, curStats.meanY);
          const curG = curStats.meanG / Math.max(0.04, curStats.meanY);
          const curB = curStats.meanB / Math.max(0.04, curStats.meanY);
          const rRatio = Math.max(0.5, Math.min(2.0, refR / Math.max(0.08, curR)));
          const gRatio = Math.max(0.5, Math.min(2.0, refG / Math.max(0.08, curG)));
          const bRatio = Math.max(0.5, Math.min(2.0, refB / Math.max(0.08, curB)));
          const nextTemp = Math.max(-65, Math.min(65, Math.round(((rRatio - bRatio) / 0.5) * 100)));
          const nextTint = Math.max(-55, Math.min(55, Math.round(((1 - gRatio) / 0.22) * 100)));

          pushUndoState();
          for (const c of targetClips) {
            c.exposure = nextExp;
            c.brightness = 0;
            c.contrast = nextCon;
            c.saturation = nextSat;
            c.temperature = nextTemp;
            c.tint = nextTint;
            c.red = 0;
            c.green = 0;
            c.blue = 0;
            applyLiveColorFilterToActiveSlots(c);
          }
          renderColorGradingPanel();
          syncPreviewAtCurrentFrame();
          scheduleAutoSave();
          const refSrc = getSourceById(refClip.sourceId);
          showToast(`Auto-matched color to ${refLabel}${refSrc ? ` (${refSrc.name})` : ''}`, 'success');
        } catch (err) {
          showToast(`Auto-match failed: ${err.message}`, 'error');
        } finally {
          state.autoMatchBusy = false;
          renderColorGradingPanel();
        }
      });
    }

    if (el.cgResetAllBtn) {
      el.cgResetAllBtn.onclick = () => {
        const target = getColorGradeTargetClip();
        if (!target || !target.clip) return;
        const targetClips = Array.isArray(target.clips) && target.clips.length > 0 ? target.clips : [target.clip];
        if (targetClips.every((c) => isClipColorDefault(c))) {
          return;
        }
        state.cgPreDragSnapshot = null;
        pushUndoState();
        for (const c of targetClips) {
          applyClipColorGrade(c, COLOR_GRADE_DEFAULTS);
        }
        renderColorGradingPanel();
        for (const c of targetClips) {
          applyLiveColorFilterToActiveSlots(c);
        }
        syncPreviewAtCurrentFrame();
        scheduleAutoSave();
      };
    }

    // GitHub Self-Update & Version Changelog
    if (el.updateAppBtn) {
      el.updateAppBtn.onclick = triggerAppUpdate;
    }
    if (el.appVersionBtn) {
      el.appVersionBtn.onclick = openChangelogModal;
    }
    if (el.closeChangelogModalBtn) {
      el.closeChangelogModalBtn.onclick = closeChangelogModal;
    }
    if (el.changelogFooterCloseBtn) {
      el.changelogFooterCloseBtn.onclick = closeChangelogModal;
    }
    if (el.changelogUpdateNowBtn) {
      el.changelogUpdateNowBtn.onclick = () => {
        closeChangelogModal();
        triggerAppUpdate();
      };
    }
    if (el.changelogModal) {
      el.changelogModal.addEventListener('click', (e) => {
        if (e.target === el.changelogModal) closeChangelogModal();
      });
    }

    // Sources Filename Filter
    if (el.sourcesSearchInput) {
      el.sourcesSearchInput.addEventListener('input', () => {
        state.sourcesFilterText = el.sourcesSearchInput.value || '';
        renderSourcesList();
      });
      el.sourcesSearchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && el.sourcesSearchInput.value) {
          e.preventDefault();
          e.stopPropagation();
          state.sourcesFilterText = '';
          el.sourcesSearchInput.value = '';
          renderSourcesList();
        }
      });
    }
    if (el.sourcesSearchClearBtn) {
      el.sourcesSearchClearBtn.onclick = () => {
        state.sourcesFilterText = '';
        if (el.sourcesSearchInput) {
          el.sourcesSearchInput.value = '';
          el.sourcesSearchInput.focus();
        }
        renderSourcesList();
      };
    }

    // Sources 3-Position Usage & Media Type Filters
    if (el.sourcesUsageFilterGroup) {
      el.sourcesUsageFilterGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-usage-filter]');
        if (!btn) return;
        const nextUsage = btn.dataset.usageFilter || 'all';
        state.sourcesUsageFilter = VALID_SOURCES_USAGE_FILTERS.has(nextUsage) ? nextUsage : 'all';
        saveSourcesFilters(state.sourcesUsageFilter, state.sourcesTypeFilter);
        syncSourcesFilterButtons();
        renderSourcesList();
      });
    }
    if (el.sourcesTypeFilterGroup) {
      el.sourcesTypeFilterGroup.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-type-filter]');
        if (!btn) return;
        const nextType = btn.dataset.typeFilter || 'all';
        state.sourcesTypeFilter = VALID_SOURCES_TYPE_FILTERS.has(nextType) ? nextType : 'all';
        saveSourcesFilters(state.sourcesUsageFilter, state.sourcesTypeFilter);
        syncSourcesFilterButtons();
        renderSourcesList();
      });
    }

    // Add to Project (Merge Target Picker Modal)
    if (el.closeMergeProjectModalBtn) {
      el.closeMergeProjectModalBtn.onclick = closeMergeProjectModal;
    }
    if (el.cancelMergeProjectBtn) {
      el.cancelMergeProjectBtn.onclick = closeMergeProjectModal;
    }
    if (el.mergeProjectModal) {
      el.mergeProjectModal.addEventListener('mousedown', (e) => {
        if (e.target === el.mergeProjectModal) closeMergeProjectModal();
      });
    }

    // Audio Track Mute Toggles (A1 / A2 / A3)
    if (el.trackBtnA1) {
      el.trackBtnA1.onclick = () => toggleTrackMute('track2');
    }
    if (el.trackBtnA2) {
      el.trackBtnA2.onclick = () => toggleTrackMute('track3');
    }
    if (el.trackBtnA3) {
      el.trackBtnA3.onclick = () => toggleTrackMute('track4');
    }

    // 4K PNG -> 1920x1080 PNG Converter Modal
    if (el.pngConvertBtn) {
      el.pngConvertBtn.onclick = openPngConvertModal;
    }
    if (el.closePngConvertBtn) {
      el.closePngConvertBtn.onclick = closePngConvertModal;
    }
    if (el.pngCloseFooterBtn) {
      el.pngCloseFooterBtn.onclick = closePngConvertModal;
    }
    if (el.pngConvertModal) {
      el.pngConvertModal.addEventListener('mousedown', (e) => {
        if (e.target === el.pngConvertModal) closePngConvertModal();
      });
    }
    if (el.pngDropZone && el.pngFileInput) {
      el.pngDropZone.onclick = () => el.pngFileInput.click();
      el.pngFileInput.onchange = async (e) => {
        try {
          await convertUploadedPngFiles(e.target.files);
        } finally {
          el.pngFileInput.value = '';
        }
      };
      el.pngDropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.pngDropZone.classList.add('drag-over');
      });
      el.pngDropZone.addEventListener('dragleave', () => {
        el.pngDropZone.classList.remove('drag-over');
      });
      el.pngDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        el.pngDropZone.classList.remove('drag-over');
        if (e.dataTransfer?.files?.length) {
          convertUploadedPngFiles(e.dataTransfer.files);
        }
      });
    }
    if (el.pngBrowseDiskBtn) {
      el.pngBrowseDiskBtn.onclick = () => openFsBrowser('png');
    }
    if (el.pngClearResultsBtn) {
      el.pngClearResultsBtn.onclick = () => {
        state.pngResults = [];
        renderPngResultsList();
      };
    }

    // gCrop Embedded 4K Aspect Ratio Studio Modal
    if (el.gCropBtn) {
      el.gCropBtn.onclick = openGCropModal;
    }
    if (el.closeGCropModalBtn) {
      el.closeGCropModalBtn.onclick = closeGCropModal;
    }
    if (el.gCropModal) {
      el.gCropModal.addEventListener('mousedown', (e) => {
        if (e.target === el.gCropModal) closeGCropModal();
      });
    }
    if (el.gCropFrame) {
      el.gCropFrame.addEventListener('load', () => {
        syncGCropTheme(document.documentElement.dataset.theme);
      });
    }
    window.addEventListener('message', (e) => {
      if (e.origin === window.location.origin && e.data?.type === 'gcrop-close') {
        closeGCropModal();
      }
    });

    // Mastering Tools Setup Modal & Banner Trigger
    if (el.toolsSetupBtn) el.toolsSetupBtn.onclick = openToolsSetupModal;
    if (el.bannerOpenToolsBtn) el.bannerOpenToolsBtn.onclick = openToolsSetupModal;
    if (el.closeToolsSetupBtn) el.closeToolsSetupBtn.onclick = closeToolsSetupModal;
    if (el.toolsSetupDoneBtn) el.toolsSetupDoneBtn.onclick = closeToolsSetupModal;
    if (el.reverifyAllToolsBtn) el.reverifyAllToolsBtn.onclick = () => verifyToolsOnBackend('');
    if (el.toolsSetupModal) {
      el.toolsSetupModal.addEventListener('mousedown', (e) => {
        if (e.target === el.toolsSetupModal) closeToolsSetupModal();
      });
    }
    if (el.toolsFallbackSlotSelect) {
      el.toolsFallbackSlotSelect.onchange = () => {
        const f = el.toolsFallbackFileInput?.files?.[0];
        showToolFallbackCommand(el.toolsFallbackSlotSelect.value, f ? f.name : '');
      };
    }
    if (el.toolsFallbackFileInput) {
      el.toolsFallbackFileInput.onchange = () => {
        const f = el.toolsFallbackFileInput.files?.[0];
        if (f) showToolFallbackCommand(el.toolsFallbackSlotSelect?.value || 'ffmpeg', f.name);
      };
    }
    if (el.copyFallbackCmdBtn) {
      el.copyFallbackCmdBtn.onclick = async () => {
        const txt = el.toolsFallbackCmd?.textContent || '';
        if (!txt) return;
        try {
          await navigator.clipboard.writeText(txt);
          showToast('Terminal command copied to clipboard.', 'success');
        } catch {
          showToast('Select the command box and press Cmd+C to copy.', 'info');
        }
      };
    }
    if (el.reverifyFallbackBtn) {
      el.reverifyFallbackBtn.onclick = () => verifyToolsOnBackend(el.toolsFallbackSlotSelect?.value || '');
    }

    if (el.toolsScriptModeSelect) {
      el.toolsScriptModeSelect.onchange = () => {
        state.toolsScriptModeTouched = true;
        renderToolsAutoScript();
      };
    }
    [
      el.toolsScriptChkFfmpeg,
      el.toolsScriptChkDemucs,
      el.toolsScriptChkMatchering,
      el.toolsScriptChkRife,
      el.toolsScriptChkPlugins,
      el.toolsScriptChkRealesrgan,
      el.toolsScriptChkRealcugan,
      el.toolsScriptChkWaifu2x,
      el.toolsScriptChkMpv,
    ].forEach((chk) => {
      if (chk) chk.onchange = renderToolsAutoScript;
    });
    if (el.ctxSourceJumpTimelineBtn) {
      el.ctxSourceJumpTimelineBtn.onclick = () => {
        const sid = state.sourceContextSourceId;
        closeSourceContextMenu();
        jumpTimelineToSource(sid);
      };
    }
    if (el.ctxSourceUpscale2kBtn) {
      el.ctxSourceUpscale2kBtn.onclick = () => {
        const sid = state.sourceContextSourceId;
        closeSourceContextMenu();
        const src = getSourceById(sid);
        if (src) openUpscale2kModal(src);
      };
    }
    if (el.ctxSourceDownscale2kBtn) {
      el.ctxSourceDownscale2kBtn.onclick = () => {
        const sid = state.sourceContextSourceId;
        closeSourceContextMenu();
        if (sid) startSourceScale2k(sid, 'downscale', 'ffmpeg');
      };
    }
    if (el.closeUpscale2kModalBtn) el.closeUpscale2kModalBtn.onclick = closeUpscale2kModal;
    if (el.cancelUpscale2kBtn) el.cancelUpscale2kBtn.onclick = closeUpscale2kModal;
    if (el.upscale2kOpenToolsBtn) {
      el.upscale2kOpenToolsBtn.onclick = () => openToolsSetupModal();
    }
    if (el.confirmUpscale2kBtn) {
      el.confirmUpscale2kBtn.onclick = () => {
        const sid = state.upscale2kSourceId;
        const eng = state.selectedUpscale2kEngine || loadRememberedUpscale2kEngine();
        closeUpscale2kModal();
        if (sid) startSourceScale2k(sid, 'upscale', eng);
      };
    }
    if (el.upscale2kModal) {
      el.upscale2kModal.addEventListener('mousedown', (e) => {
        if (e.target === el.upscale2kModal) closeUpscale2kModal();
      });
    }
    if (el.scale2kStatusBadge) {
      el.scale2kStatusBadge.onclick = async () => {
        const active = Array.from(state.activeScale2kJobs.values()).find((j) => j && (j.status === 'queued' || j.status === 'running'));
        if (!active || !state.project) return;
        try {
          await apiJson(`/api/projects/${encodeURIComponent(state.project.id)}/scale-2k/${encodeURIComponent(active.id)}/cancel`, { method: 'POST' });
        } catch {}
      };
    }
    if (el.copyAutoScriptBtn) {
      el.copyAutoScriptBtn.onclick = async () => {
        const txt = el.toolsAutoScriptPre?.textContent || '';
        if (!txt) return;
        try {
          await navigator.clipboard.writeText(txt);
          showToast('Bash installer script copied to clipboard.', 'success');
        } catch {
          showToast('Select the script box and press Cmd+C to copy.', 'info');
        }
      };
    }
    if (el.downloadAutoScriptBtn) {
      el.downloadAutoScriptBtn.onclick = () => {
        const txt = (el.toolsAutoScriptPre?.textContent || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        if (!txt) return;
        const blob = new Blob([txt + '\n'], { type: 'text/x-shellscript' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'install_gcut_tools.command';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Downloaded install_gcut_tools.command (run: chmod +x install_gcut_tools.command && ./install_gcut_tools.command).', 'success');
      };
    }
    if (el.reverifyAfterAutoScriptBtn) {
      el.reverifyAfterAutoScriptBtn.onclick = () => verifyToolsOnBackend('');
    }

    // Master Audio Studio Modal & A/B Bypass Transport
    if (el.masterAudioBtn) el.masterAudioBtn.onclick = () => openMasterAudioModal();
    if (el.masterOpenToolsLinkBtn) {
      el.masterOpenToolsLinkBtn.onclick = () => openToolsSetupModal();
    }
    if (el.closeMasterAudioModalBtn) el.closeMasterAudioModalBtn.onclick = closeMasterAudioModal;
    if (el.masterCloseFooterBtn) el.masterCloseFooterBtn.onclick = closeMasterAudioModal;
    if (el.masterAudioModal) {
      el.masterAudioModal.addEventListener('mousedown', (e) => {
        if (e.target === el.masterAudioModal) closeMasterAudioModal();
      });
    }
    if (el.masterSourceSelect) {
      el.masterSourceSelect.onchange = () => {
        if (el.masterSourceSelect.value) {
          state.mastering.uploadId = null;
          const src = (state.project?.sources || []).find((s) => s.id === el.masterSourceSelect.value);
          if (src && el.masterFormatSelect) {
            const ext = String(src.name || '').split('.').pop().toLowerCase();
            if (['m4a', 'mp3', 'wav'].includes(ext)) el.masterFormatSelect.value = ext;
          }
          if (src?.mediaType === 'video' && el.masterMuxVideoSelect) {
            el.masterMuxVideoSelect.value = src.id;
          }
        }
      };
    }
    if (el.masterDropZone && el.masterFileInput) {
      el.masterDropZone.onclick = () => el.masterFileInput.click();
      el.masterFileInput.onchange = () => {
        if (el.masterFileInput.files?.[0]) {
          uploadMasterSongFile(el.masterFileInput.files[0]);
          el.masterFileInput.value = '';
        }
      };
      el.masterDropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.masterDropZone.classList.add('drag-over');
      });
      el.masterDropZone.addEventListener('dragleave', () => el.masterDropZone.classList.remove('drag-over'));
      el.masterDropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        el.masterDropZone.classList.remove('drag-over');
        const f = e.dataTransfer?.files?.[0];
        if (f) uploadMasterSongFile(f);
      });
    }
    if (el.masterPresetSelect) {
      el.masterPresetSelect.onchange = () => applyMasterPresetToControls(el.masterPresetSelect.value);
    }
    [
      el.masterTargetLufsRange, el.masterTruePeakRange, el.masterHpHzRange, el.masterLowMidRange,
      el.masterPresenceRange, el.masterAirRange, el.masterWidthRange, el.masterCompThreshRange,
      el.masterCompRatioRange, el.masterCompAttackRange, el.masterCompReleaseRange, el.masterWarmthRange,
    ].forEach((inp) => {
      if (!inp) return;
      inp.addEventListener('input', () => {
        if (el.masterPresetSelect && el.masterPresetSelect.value !== 'custom') {
          el.masterPresetSelect.value = 'custom';
        }
        syncMasterSliderLabels();
      });
    });
    if (el.masterMonoBassCheck) {
      el.masterMonoBassCheck.onchange = () => {
        if (el.masterPresetSelect && el.masterPresetSelect.value !== 'custom') {
          el.masterPresetSelect.value = 'custom';
        }
      };
    }
    [
      el.masterStemVocalsRange, el.masterStemDrumsRange, el.masterStemBassRange, el.masterStemOtherRange,
    ].forEach((inp) => inp && inp.addEventListener('input', syncMasterSliderLabels));
    if (el.masterUseStemsCheck) el.masterUseStemsCheck.onchange = syncMasterToolAvailabilityUI;
    if (el.masterUseMatcheringCheck) el.masterUseMatcheringCheck.onchange = syncMasterToolAvailabilityUI;
    if (el.runMasterBtn) el.runMasterBtn.onclick = runMasterPipelineJob;

    if (el.masterPlayPauseBtn) {
      el.masterPlayPauseBtn.onclick = async () => {
        const m = state.mastering;
        if (!m.audioOrig || !m.audioMast) return;
        if (m.audioCtx?.state === 'suspended') await m.audioCtx.resume();
        if (m.isPlaying) {
          stopMasterAbPlayback(false);
          drawMasterWaveform();
          return;
        }
        m.audioOrig.currentTime = m.audioMast.currentTime;
        applyMasterAbGains();
        m.isPlaying = true;
        if (el.masterPlayPauseIcon) el.masterPlayPauseIcon.textContent = 'pause';
        try { await Promise.all([m.audioOrig.play(), m.audioMast.play()]); } catch {}
        const tick = () => {
          if (!state.mastering.isPlaying) return;
          const aO = state.mastering.audioOrig;
          const aM = state.mastering.audioMast;
          if (aO && aM && Math.abs(aO.currentTime - aM.currentTime) > 0.04) {
            aO.currentTime = aM.currentTime;
          }
          drawMasterWaveform();
          state.mastering.rafId = requestAnimationFrame(tick);
        };
        state.mastering.rafId = requestAnimationFrame(tick);
      };
    }
    if (el.masterAbOrigBtn) {
      el.masterAbOrigBtn.onclick = () => {
        state.mastering.activeVariant = 'original';
        applyMasterAbGains();
        drawMasterWaveform();
      };
    }
    if (el.masterAbMastBtn) {
      el.masterAbMastBtn.onclick = () => {
        state.mastering.activeVariant = 'mastered';
        applyMasterAbGains();
        drawMasterWaveform();
      };
    }
    if (el.masterLevelMatchCheck) {
      el.masterLevelMatchCheck.onchange = () => {
        state.mastering.levelMatch = Boolean(el.masterLevelMatchCheck.checked);
        applyMasterAbGains();
      };
    }
    if (el.masterWaveformCanvas) {
      el.masterWaveformCanvas.onclick = (e) => {
        const m = state.mastering;
        if (!m.audioOrig || !m.audioMast || !Number.isFinite(m.audioMast.duration) || m.audioMast.duration <= 0) return;
        const rect = el.masterWaveformCanvas.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const t = frac * m.audioMast.duration;
        m.audioOrig.currentTime = t;
        m.audioMast.currentTime = t;
        drawMasterWaveform();
      };
    }
    if (el.masterDownloadBtn) {
      el.masterDownloadBtn.onclick = () => {
        const job = state.mastering.job;
        if (!state.project || !job || job.status !== 'completed') return;
        const fmt = el.masterFormatSelect?.value || 'm4a';
        const url = `/api/projects/${encodeURIComponent(state.project.id)}/master/${encodeURIComponent(job.id)}/download?format=${encodeURIComponent(fmt)}`;
        const a = document.createElement('a');
        a.href = url;
        a.download = '';
        document.body.appendChild(a);
        a.click();
        a.remove();
      };
    }
    if (el.masterApplySourceBtn) el.masterApplySourceBtn.onclick = () => applyMasterResultToProject('add_source');
    if (el.masterApplyTimelineBtn) el.masterApplyTimelineBtn.onclick = () => applyMasterResultToProject('replace_timeline_audio');
    if (el.masterApplyMuxBtn) el.masterApplyMuxBtn.onclick = () => applyMasterResultToProject('mux_video');
    if (el.masterMuxVideoSelect) {
      el.masterMuxVideoSelect.onchange = () => {
        const done = state.mastering.job?.status === 'completed';
        if (el.masterApplyMuxBtn) el.masterApplyMuxBtn.disabled = !done || !el.masterMuxVideoSelect.value;
      };
    }

    // 16:9 Full-Screen Preview & Floating HUD
    if (el.fullscreenBtn) {
      el.fullscreenBtn.onclick = () => {
        if (isPreviewFullscreen()) exitPreviewFullscreen();
        else enterPreviewFullscreen();
      };
    }
    if (el.fsPlayPauseBtn) {
      el.fsPlayPauseBtn.onclick = (e) => {
        e.stopPropagation();
        togglePlayback();
        showFullscreenHudTemporarily();
      };
    }
    if (el.fsExitBtn) {
      el.fsExitBtn.onclick = (e) => {
        e.stopPropagation();
        exitPreviewFullscreen();
      };
    }
    if (el.previewFullscreenContainer) {
      const wakeHud = () => {
        if (state.fullscreenActive) showFullscreenHudTemporarily();
      };
      el.previewFullscreenContainer.addEventListener('mousemove', wakeHud);
      el.previewFullscreenContainer.addEventListener('mousedown', wakeHud);
      el.previewFullscreenContainer.addEventListener('touchstart', wakeHud, { passive: true });
    }
    document.addEventListener('fullscreenchange', syncFullscreenUI);
    document.addEventListener('webkitfullscreenchange', syncFullscreenUI);

    // Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      if (isPreviewFullscreen() || state.fullscreenActive) {
        if (e.key === 'Escape') {
          exitPreviewFullscreen();
          return;
        }
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
          return;
        }
        if (e.code === 'Space') {
          e.preventDefault();
          togglePlayback();
          showFullscreenHudTemporarily();
        }
        return; // Ignore timeline editing hotkeys while in full screen
      }

      if (e.key === 'Escape' && el.deleteProjectModal && !el.deleteProjectModal.classList.contains('hidden')) {
        closeDeleteProjectModal();
        return;
      }
      if (e.key === 'Escape' && el.cleanProjectModal && !el.cleanProjectModal.classList.contains('hidden')) {
        closeCleanProjectModal();
        return;
      }
      if (e.key === 'Escape' && el.aiMorphSetupModal && !el.aiMorphSetupModal.classList.contains('hidden')) {
        closeAiMorphSetupModal();
        return;
      }
      if (e.key === 'Escape' && state.pendingSourceDelete) {
        closeSourceDeleteConfirmPopover();
        return;
      }
      if (e.key === 'Escape' && state.pendingLutDelete) {
        closeLutDeleteConfirmPopover();
        return;
      }
      if (e.key === 'Escape' && (state.a0MenuOpen || state.fxMenuOpen || state.textMenuOpen || state.interpQueueOpen || state.tagPopoverProjectId || state.videoContextClipId || state.sourceContextSourceId || state.audioContextClipId || state.fxContextFilterId || state.activeTextContextId)) {
        closeA0MenuPopover();
        closeFxMenuPopover();
        closeTextMenuPopover();
        closeInterpQueuePopover();
        closeProjectTagPopover();
        closeVideoClipContextMenu();
        closeSourceContextMenu();
        closeAudioClipContextMenu();
        closeFxClipContextMenu();
        closeTextClipContextMenu();
        return;
      }
      if (e.key === 'Escape' && el.upscale2kModal && !el.upscale2kModal.classList.contains('hidden')) {
        closeUpscale2kModal();
        return;
      }
      if (e.key === 'Escape' && el.cancelExportConfirmModal && !el.cancelExportConfirmModal.classList.contains('hidden')) {
        closeCancelExportConfirmModal();
        return;
      }
      if (e.key === 'Escape' && el.masterAudioModal && !el.masterAudioModal.classList.contains('hidden')) {
        closeMasterAudioModal();
        return;
      }
      if (e.key === 'Escape' && el.toolsSetupModal && !el.toolsSetupModal.classList.contains('hidden')) {
        closeToolsSetupModal();
        return;
      }
      if (e.key === 'Escape' && el.mergeProjectModal && !el.mergeProjectModal.classList.contains('hidden')) {
        closeMergeProjectModal();
        return;
      }

      if (e.key === 'Escape' && el.projectSettingsModal && !el.projectSettingsModal.classList.contains('hidden')) {
        closeProjectSettingsModal();
        return;
      }
      if (e.key === 'Escape' && el.changelogModal && !el.changelogModal.classList.contains('hidden')) {
        closeChangelogModal();
        return;
      }

      if (e.key === 'Escape' && el.exportHistoryModal && !el.exportHistoryModal.classList.contains('hidden')) {
        closeExportHistoryModal();
        return;
      }
      if (e.key === 'Escape' && state.pendingVideoDelete) {
        closeDeleteVideoAudioModal();
        return;
      }
      if (e.key === 'Escape' && state.pendingAudioExtract) {
        closeExtractAudioModal();
        return;
      }
      if (e.key === 'Escape' && el.fsBrowserModal && !el.fsBrowserModal.classList.contains('hidden')) {
        closeFsBrowser();
        return;
      }
      if (e.key === 'Escape' && el.gCropModal && !el.gCropModal.classList.contains('hidden')) {
        closeGCropModal();
        return;
      }
      if (e.key === 'Escape' && el.pngConvertModal && !el.pngConvertModal.classList.contains('hidden')) {
        closePngConvertModal();
        return;
      }
      if (e.key === 'Escape' && state.pendingDropAction) {
        closeDropActionModal();
        return;
      }
      if (e.key === 'Escape' && state.transitionPopover) {
        closeTransitionPopover();
        return;
      }
      if (e.key === 'Escape' && state.expandedPreviewActive) {
        exitExpandedPreviewMode();
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;

      const isMod = e.metaKey || e.ctrlKey;
      if (isMod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayback();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrames(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrames(1);
      } else if (e.key.toLowerCase() === 's' && !isMod) {
        e.preventDefault();
        splitAtPlayhead();
      } else if (e.key === '[' && !isMod) {
        e.preventDefault();
        trimLeftAtPlayhead();
      } else if (e.key === ']' && !isMod) {
        e.preventDefault();
        trimRightAtPlayhead();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.selectedClip || state.selectedFilterId || state.selectedTextId || getSelectedTrack1ClipIds().length > 0 || getSelectedAudioClipIds().length > 0) {
          e.preventDefault();
          deleteSelectedClip();
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  async function init() {
    applyTheme(localStorage.getItem('montage_theme') || 'dark');
    syncSourcesFilterButtons();
    prepareMagSnapIcon();
    drawVuMeter(true);
    if (typeof ResizeObserver !== 'undefined' && el.vuMeterCanvas && el.vuMeterCanvas.parentElement) {
      try {
        const vuObserver = new ResizeObserver(() => {
          drawVuMeter(!state.playing);
        });
        vuObserver.observe(el.vuMeterCanvas.parentElement);
      } catch {}
    }
    wireEvents();
    applyCgGroupsOpenUI();
    loadCustomFonts();
    loadCustomLuts();

    try {
      state.systemStatus = await apiJson('/api/system/status');
      if (state.systemStatus && state.systemStatus.csrfToken) {
        state.csrfToken = state.systemStatus.csrfToken;
      }
      if (state.systemStatus && state.systemStatus.version) {
        state.appVersion = String(state.systemStatus.version);
      }
      if (state.systemStatus && Array.isArray(state.systemStatus.changelog)) {
        state.changelog = state.systemStatus.changelog;
      }
      if (!state.systemStatus.ffmpegFound || !state.systemStatus.ffprobeFound) {
        el.ffmpegBanner.classList.remove('hidden');
      }
      syncToolStatusIndicators();
    } catch {
      // Non-fatal
    }

    if (!state.changelog || !state.changelog.length) {
      try {
        const verInfo = await apiJson('/api/system/version');
        if (verInfo && verInfo.version) state.appVersion = String(verInfo.version);
        if (verInfo && Array.isArray(verInfo.changelog)) state.changelog = verInfo.changelog;
      } catch {
        // Non-fatal
      }
    }
    renderVersionUI();
    syncCreateProjectOptionsUI();

    checkForAppUpdate();
    if (state.updateCheckTimer) clearInterval(state.updateCheckTimer);
    state.updateCheckTimer = setInterval(() => checkForAppUpdate(), UPDATE_CHECK_INTERVAL_MS);

    try {
      const data = await apiJson('/api/projects');
      state.projectsList = data.projects || [];
      state.availableTags = Array.isArray(data.availableTags) ? data.availableTags : [];
      state.projectsStorageStats = data.storageStats || null;
      renderProjectsDiskSummary();
      const targetProj = state.projectsList[0] || null;

      if (targetProj) {
        // Automatically open the most recently modified project without showing Projects Hub
        await loadProject(targetProj.id);
      } else {
        openProjectsModal();
      }
    } catch (err) {
      showToast(`Startup error: ${err.message}`, 'error');
    } finally {
      if (el.appStartupSplash) {
        el.appStartupSplash.classList.add('fade-out');
        setTimeout(() => {
          el.appStartupSplash?.classList.add('hidden');
        }, 260);
      }
    }
  }

  init();
})();
