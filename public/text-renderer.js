/* gCut v1.8.0 — Shared Canvas2D Text & Titles Renderer (Preview = Export) */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.gCutTextRenderer = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const BUILTIN_TEXT_FONTS = [
    { id: 'montserrat', label: 'Montserrat', family: 'gCut Montserrat', category: 'Clean Sans', weights: [400, 700] },
    { id: 'cinzel', label: 'Cinzel', family: 'gCut Cinzel', category: 'Epic Cinematic', weights: [700] },
    { id: 'playfair', label: 'Playfair Display', family: 'gCut Playfair Display', category: 'Editorial Serif', weights: [700] },
    { id: 'oswald', label: 'Oswald', family: 'gCut Oswald', category: 'Condensed Impact', weights: [700] },
    { id: 'fredoka', label: 'Fredoka', family: 'gCut Fredoka', category: 'Playful Cartoon', weights: [700] },
    { id: 'jetbrains-mono', label: 'JetBrains Mono', family: 'gCut JetBrains Mono', category: 'Tech / Location', weights: [600] },
  ];

  const ALLOWED_TEXT_TEMPLATES = ['act_center', 'lower_third', 'credits_scroll', 'end_card', 'custom'];

  const ALLOWED_TEXT_ANIMS = [
    'none',
    'fade',
    'slide_left',
    'slide_right',
    'slide_up',
    'slide_down',
    'wipe',
    'blur_fade',
    'zoom_in',
    'zoom_out',
    'pop',
    'credits_scroll',
    'typewriter',
    'tracking_expand',
  ];

  const KINETIC_TEXT_ANIMS = ['typewriter', 'tracking_expand'];
  const ALLOWED_TEXT_LAYERS = ['above_fx', 'under_fx'];
  const ALLOWED_TEXT_ALIGNS = ['left', 'center', 'right'];

  const ANIM_LABELS = {
    none: 'None',
    fade: 'Fade',
    slide_left: 'Slide Left',
    slide_right: 'Slide Right',
    slide_up: 'Slide Up',
    slide_down: 'Slide Down',
    wipe: 'Wipe Reveal',
    blur_fade: 'Blur Fade',
    zoom_in: 'Zoom In',
    zoom_out: 'Zoom Out',
    pop: 'Pop / Bounce',
    credits_scroll: 'Credits Scroll',
    typewriter: 'Typewriter (Kinetic)',
    tracking_expand: 'Tracking Expand (Kinetic)',
  };

  const TEMPLATE_META = {
    act_center: {
      label: 'Act / Chapter Title',
      shortLabel: 'Act',
      description: 'Center two-line title with divider & subtle dim backdrop',
      defaultDuration: 96,
      defaults: {
        template: 'act_center',
        text: 'ACT I',
        subtext: 'THE BEGINNING',
        fontFamily: 'gCut Cinzel',
        fontWeight: 700,
        italic: false,
        uppercase: true,
        fontSize: 84,
        subSize: 30,
        letterSpacing: 10,
        lineHeight: 1.25,
        align: 'center',
        color: '#f8f5ec',
        gradientEnabled: true,
        gradientColor2: '#d9b56c',
        gradientAngle: 90,
        opacity: 1,
        strokeWidth: 0,
        strokeColor: '#000000',
        shadowEnabled: true,
        shadowColor: 'rgba(0,0,0,0.72)',
        shadowBlur: 18,
        shadowOffsetX: 0,
        shadowOffsetY: 4,
        boxEnabled: false,
        boxColor: '#0d1117',
        boxOpacity: 0.65,
        boxPadding: 20,
        boxRadius: 10,
        accentBar: false,
        accentColor: '#e5be6a',
        divider: true,
        dimBackdrop: 0.35,
        x: 0.5,
        y: 0.48,
        layer: 'above_fx',
        animIn: 'fade',
        animOut: 'fade',
        animInFrames: 18,
        animOutFrames: 18,
      },
    },
    lower_third: {
      label: 'Lower Third / Location',
      shortLabel: 'Lower',
      description: 'Bottom location or scene card with accent bar',
      defaultDuration: 96,
      defaults: {
        template: 'lower_third',
        text: 'TOKYO, JAPAN',
        subtext: 'Shibuya Crossing · Night',
        fontFamily: 'gCut Montserrat',
        fontWeight: 700,
        italic: false,
        uppercase: false,
        fontSize: 38,
        subSize: 22,
        letterSpacing: 1.5,
        lineHeight: 1.22,
        align: 'left',
        color: '#ffffff',
        gradientEnabled: false,
        gradientColor2: '#a8d1ff',
        gradientAngle: 90,
        opacity: 1,
        strokeWidth: 0,
        strokeColor: '#000000',
        shadowEnabled: true,
        shadowColor: 'rgba(0,0,0,0.55)',
        shadowBlur: 10,
        shadowOffsetX: 0,
        shadowOffsetY: 2,
        boxEnabled: true,
        boxColor: '#0e1116',
        boxOpacity: 0.72,
        boxPadding: 18,
        boxRadius: 10,
        accentBar: true,
        accentColor: '#f5b942',
        divider: false,
        dimBackdrop: 0,
        x: 0.06,
        y: 0.80,
        layer: 'above_fx',
        animIn: 'slide_right',
        animOut: 'slide_left',
        animInFrames: 14,
        animOutFrames: 12,
      },
    },
    credits_scroll: {
      label: 'Final Credits (Scroll)',
      shortLabel: 'Credits',
      description: 'Rolling credits supporting # Section & Role | Name lines',
      defaultDuration: 240,
      defaults: {
        template: 'credits_scroll',
        text: '# CAST\nLead Voice | Alex Rivera\nSupporting | Maya Chen\nNarrator | Jordan Blake\n\n# PRODUCTION\nDirector | Pavel\nEditor | gCut Studio\nSound Design | Local Mastering\n\n# SPECIAL THANKS\nCreated with gCut\nAll Rights Reserved',
        subtext: '',
        fontFamily: 'gCut Montserrat',
        fontWeight: 400,
        italic: false,
        uppercase: false,
        fontSize: 32,
        subSize: 22,
        letterSpacing: 1,
        lineHeight: 1.55,
        align: 'center',
        color: '#f5f6fa',
        gradientEnabled: false,
        gradientColor2: '#d0d7de',
        gradientAngle: 90,
        opacity: 1,
        strokeWidth: 0,
        strokeColor: '#000000',
        shadowEnabled: true,
        shadowColor: 'rgba(0,0,0,0.6)',
        shadowBlur: 8,
        shadowOffsetX: 0,
        shadowOffsetY: 2,
        boxEnabled: false,
        boxColor: '#000000',
        boxOpacity: 0.65,
        boxPadding: 16,
        boxRadius: 8,
        accentBar: false,
        accentColor: '#f5b942',
        divider: false,
        dimBackdrop: 0.55,
        x: 0.5,
        y: 0.5,
        layer: 'above_fx',
        animIn: 'credits_scroll',
        animOut: 'none',
        animInFrames: 0,
        animOutFrames: 0,
      },
    },
    end_card: {
      label: 'End Card',
      shortLabel: 'End',
      description: 'Centered closing title card over dimmed footage',
      defaultDuration: 120,
      defaults: {
        template: 'end_card',
        text: 'THE END',
        subtext: 'Thank you for watching',
        fontFamily: 'gCut Playfair Display',
        fontWeight: 700,
        italic: false,
        uppercase: false,
        fontSize: 96,
        subSize: 30,
        letterSpacing: 4,
        lineHeight: 1.2,
        align: 'center',
        color: '#ffffff',
        gradientEnabled: false,
        gradientColor2: '#d9d9d9',
        gradientAngle: 90,
        opacity: 1,
        strokeWidth: 0,
        strokeColor: '#000000',
        shadowEnabled: true,
        shadowColor: 'rgba(0,0,0,0.65)',
        shadowBlur: 18,
        shadowOffsetX: 0,
        shadowOffsetY: 4,
        boxEnabled: false,
        boxColor: '#0e1116',
        boxOpacity: 0.7,
        boxPadding: 20,
        boxRadius: 12,
        accentBar: false,
        accentColor: '#e5be6a',
        divider: true,
        dimBackdrop: 0.65,
        x: 0.5,
        y: 0.48,
        layer: 'above_fx',
        animIn: 'zoom_in',
        animOut: 'fade',
        animInFrames: 20,
        animOutFrames: 20,
      },
    },
    custom: {
      label: 'Custom Free Text',
      shortLabel: 'Text',
      description: 'Free text anywhere on frame — drag directly on preview',
      defaultDuration: 72,
      defaults: {
        template: 'custom',
        text: 'Your Title Here',
        subtext: '',
        fontFamily: 'gCut Montserrat',
        fontWeight: 700,
        italic: false,
        uppercase: false,
        fontSize: 60,
        subSize: 28,
        letterSpacing: 0,
        lineHeight: 1.2,
        align: 'center',
        color: '#ffffff',
        gradientEnabled: false,
        gradientColor2: '#7cc4ff',
        gradientAngle: 90,
        opacity: 1,
        strokeWidth: 3,
        strokeColor: '#000000',
        shadowEnabled: true,
        shadowColor: 'rgba(0,0,0,0.65)',
        shadowBlur: 10,
        shadowOffsetX: 0,
        shadowOffsetY: 3,
        boxEnabled: false,
        boxColor: '#0e1116',
        boxOpacity: 0.68,
        boxPadding: 14,
        boxRadius: 10,
        accentBar: false,
        accentColor: '#58a6ff',
        divider: false,
        dimBackdrop: 0,
        x: 0.5,
        y: 0.5,
        layer: 'above_fx',
        animIn: 'pop',
        animOut: 'fade',
        animInFrames: 12,
        animOutFrames: 12,
      },
    },
  };

  function clamp(v, lo, hi) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }

  function sanitizeHexOrColor(val, fallback) {
    if (typeof val !== 'string') return fallback;
    const s = val.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
    if (/^rgba?\([0-9\s.,%]+\)$/.test(s)) return s;
    return fallback;
  }

  function toHex6(val, fallback) {
    const s = typeof val === 'string' ? val.trim() : '';
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
    }
    return fallback || '#000000';
  }

  function hexToRgba(hex, alpha) {
    const h = toHex6(hex, '#0e1116').slice(1);
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;
  }

  function genId() {
    return 'txt_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
  }

  function normalizeTextClip(raw, fallbackStartFrame) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const template = ALLOWED_TEXT_TEMPLATES.includes(src.template) ? src.template : 'custom';
    const d = TEMPLATE_META[template].defaults;
    const startFrame = Math.max(0, Math.round(Number.isFinite(Number(src.startFrame)) ? Number(src.startFrame) : (Number(fallbackStartFrame) || 0)));
    const durationFrames = Math.max(2, Math.round(Number.isFinite(Number(src.durationFrames)) ? Number(src.durationFrames) : TEMPLATE_META[template].defaultDuration));
    const maxAnim = Math.max(0, Math.floor(durationFrames / 2));

    let animIn = ALLOWED_TEXT_ANIMS.includes(src.animIn) ? src.animIn : d.animIn;
    let animOut = ALLOWED_TEXT_ANIMS.includes(src.animOut) ? src.animOut : d.animOut;
    if (template === 'credits_scroll') {
      animIn = 'credits_scroll';
      animOut = 'none';
    } else if (animIn === 'credits_scroll') {
      animIn = 'fade';
    }
    if (animOut === 'credits_scroll') {
      animOut = 'none';
    }

    const animInFrames = template === 'credits_scroll' || animIn === 'none'
      ? 0
      : Math.round(clamp(src.animInFrames !== undefined ? src.animInFrames : d.animInFrames, 0, maxAnim));
    const animOutFrames = template === 'credits_scroll' || animOut === 'none'
      ? 0
      : Math.round(clamp(src.animOutFrames !== undefined ? src.animOutFrames : d.animOutFrames, 0, maxAnim));

    const layer = ALLOWED_TEXT_LAYERS.includes(src.layer) ? src.layer : d.layer;
    const align = ALLOWED_TEXT_ALIGNS.includes(src.align) ? src.align : d.align;

    return {
      id: typeof src.id === 'string' && src.id.trim() ? src.id.trim().slice(0, 80) : genId(),
      template,
      startFrame,
      durationFrames,
      text: typeof src.text === 'string' ? src.text.slice(0, 4000) : d.text,
      subtext: typeof src.subtext === 'string' ? src.subtext.slice(0, 1000) : d.subtext,
      fontFamily: typeof src.fontFamily === 'string' && src.fontFamily.trim() ? src.fontFamily.trim().slice(0, 120) : d.fontFamily,
      fontWeight: Math.round(clamp(src.fontWeight !== undefined ? src.fontWeight : d.fontWeight, 100, 900)),
      italic: Boolean(src.italic !== undefined ? src.italic : d.italic),
      uppercase: Boolean(src.uppercase !== undefined ? src.uppercase : d.uppercase),
      fontSize: Math.round(clamp(src.fontSize !== undefined ? src.fontSize : d.fontSize, 12, 260)),
      subSize: Math.round(clamp(src.subSize !== undefined ? src.subSize : d.subSize, 10, 160)),
      letterSpacing: Math.round(clamp(src.letterSpacing !== undefined ? src.letterSpacing : d.letterSpacing, -10, 60) * 10) / 10,
      lineHeight: Math.round(clamp(src.lineHeight !== undefined ? src.lineHeight : d.lineHeight, 0.8, 3.0) * 100) / 100,
      align,
      color: sanitizeHexOrColor(src.color, d.color),
      gradientEnabled: Boolean(src.gradientEnabled !== undefined ? src.gradientEnabled : d.gradientEnabled),
      gradientColor2: sanitizeHexOrColor(src.gradientColor2, d.gradientColor2),
      gradientAngle: Math.round(clamp(src.gradientAngle !== undefined ? src.gradientAngle : d.gradientAngle, 0, 360)),
      opacity: Math.round(clamp(src.opacity !== undefined ? src.opacity : d.opacity, 0, 1) * 100) / 100,
      strokeWidth: Math.round(clamp(src.strokeWidth !== undefined ? src.strokeWidth : d.strokeWidth, 0, 24) * 10) / 10,
      strokeColor: sanitizeHexOrColor(src.strokeColor, d.strokeColor),
      shadowEnabled: Boolean(src.shadowEnabled !== undefined ? src.shadowEnabled : d.shadowEnabled),
      shadowColor: sanitizeHexOrColor(src.shadowColor, d.shadowColor),
      shadowBlur: Math.round(clamp(src.shadowBlur !== undefined ? src.shadowBlur : d.shadowBlur, 0, 60)),
      shadowOffsetX: Math.round(clamp(src.shadowOffsetX !== undefined ? src.shadowOffsetX : d.shadowOffsetX, -40, 40)),
      shadowOffsetY: Math.round(clamp(src.shadowOffsetY !== undefined ? src.shadowOffsetY : d.shadowOffsetY, -40, 40)),
      boxEnabled: Boolean(src.boxEnabled !== undefined ? src.boxEnabled : d.boxEnabled),
      boxColor: sanitizeHexOrColor(src.boxColor, d.boxColor),
      boxOpacity: Math.round(clamp(src.boxOpacity !== undefined ? src.boxOpacity : d.boxOpacity, 0, 1) * 100) / 100,
      boxPadding: Math.round(clamp(src.boxPadding !== undefined ? src.boxPadding : d.boxPadding, 0, 80)),
      boxRadius: Math.round(clamp(src.boxRadius !== undefined ? src.boxRadius : d.boxRadius, 0, 80)),
      accentBar: Boolean(src.accentBar !== undefined ? src.accentBar : d.accentBar),
      accentColor: sanitizeHexOrColor(src.accentColor, d.accentColor),
      divider: Boolean(src.divider !== undefined ? src.divider : d.divider),
      dimBackdrop: Math.round(clamp(src.dimBackdrop !== undefined ? src.dimBackdrop : d.dimBackdrop, 0, 1) * 100) / 100,
      x: Math.round(clamp(src.x !== undefined ? src.x : d.x, 0, 1) * 10000) / 10000,
      y: Math.round(clamp(src.y !== undefined ? src.y : d.y, 0, 1) * 10000) / 10000,
      layer,
      animIn,
      animOut,
      animInFrames,
      animOutFrames,
    };
  }

  function makeDefaultTextClip(template, startFrame, overrides) {
    const tpl = ALLOWED_TEXT_TEMPLATES.includes(template) ? template : 'custom';
    const base = Object.assign({}, TEMPLATE_META[tpl].defaults, {
      id: genId(),
      startFrame: Math.max(0, Math.round(Number(startFrame) || 0)),
      durationFrames: TEMPLATE_META[tpl].defaultDuration,
    }, overrides || {});
    return normalizeTextClip(base, startFrame);
  }

  function isKineticTextClip(clip) {
    if (!clip || clip.template === 'credits_scroll') return false;
    return KINETIC_TEXT_ANIMS.includes(clip.animIn) || KINETIC_TEXT_ANIMS.includes(clip.animOut);
  }

  function easeOutCubic(t) {
    const p = clamp(t, 0, 1);
    return 1 - Math.pow(1 - p, 3);
  }

  function easeInCubic(t) {
    const p = clamp(t, 0, 1);
    return p * p * p;
  }

  function easeOutBack(t) {
    const p = clamp(t, 0, 1);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  }

  function resolveFontStack(family) {
    const f = String(family || 'gCut Montserrat').replace(/"/g, '').trim();
    if (/cinzel|playfair|georgia|serif/i.test(f)) {
      return `"${f}", Georgia, "Times New Roman", serif`;
    }
    if (/mono|courier/i.test(f)) {
      return `"${f}", ui-monospace, SFMono-Regular, Menlo, monospace`;
    }
    return `"${f}", "Google Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
  }

  function measureTrackedText(ctx, text, spacingPx) {
    const s = String(text || '');
    if (!s.length) return 0;
    if (!spacingPx) {
      return ctx.measureText(s).width;
    }
    let total = 0;
    for (let i = 0; i < s.length; i++) {
      total += ctx.measureText(s[i]).width;
      if (i < s.length - 1) total += spacingPx;
    }
    return total;
  }

  function drawTrackedText(ctx, text, x, y, align, spacingPx, mode) {
    const s = String(text || '');
    if (!s.length) return;
    const prevAlign = ctx.textAlign;
    if (!spacingPx) {
      ctx.textAlign = align || 'center';
      if (mode === 'stroke') ctx.strokeText(s, x, y);
      else ctx.fillText(s, x, y);
      ctx.textAlign = prevAlign;
      return;
    }
    const total = measureTrackedText(ctx, s, spacingPx);
    let cursorX = x;
    if (align === 'center') cursorX = x - total / 2;
    else if (align === 'right') cursorX = x - total;
    ctx.textAlign = 'left';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (mode === 'stroke') ctx.strokeText(ch, cursorX, y);
      else ctx.fillText(ch, cursorX, y);
      cursorX += ctx.measureText(ch).width + spacingPx;
    }
    ctx.textAlign = prevAlign;
  }

  function buildFillStyle(ctx, clip, bx, by, bw, bh) {
    if (!clip.gradientEnabled) return clip.color;
    const rad = ((Number(clip.gradientAngle) || 0) - 90) * Math.PI / 180;
    const cx = bx + bw / 2;
    const cy = by + bh / 2;
    const len = Math.max(10, Math.hypot(bw, bh) / 2);
    const x0 = cx - Math.cos(rad) * len;
    const y0 = cy - Math.sin(rad) * len;
    const x1 = cx + Math.cos(rad) * len;
    const y1 = cy + Math.sin(rad) * len;
    if (typeof ctx.createLinearGradient !== 'function') return clip.color;
    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    grad.addColorStop(0, clip.color);
    grad.addColorStop(1, clip.gradientColor2 || clip.color);
    return grad;
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, w / 2, h / 2));
    if (typeof ctx.beginPath === 'function') ctx.beginPath();
    if (rad <= 0.1 || typeof ctx.arcTo !== 'function') {
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, w, h, rad);
      } else {
        ctx.rect(x, y, w, h);
      }
      return;
    }
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function parseCreditsLines(text) {
    const rawLines = String(text || '').split(/\r?\n/);
    return rawLines.map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return { kind: 'spacer' };
      if (trimmed.startsWith('#')) {
        return { kind: 'header', title: trimmed.replace(/^#+\s*/, '') };
      }
      const pipeIdx = trimmed.indexOf('|');
      if (pipeIdx !== -1) {
        return {
          kind: 'pair',
          role: trimmed.slice(0, pipeIdx).trim(),
          name: trimmed.slice(pipeIdx + 1).trim(),
        };
      }
      return { kind: 'single', value: trimmed };
    });
  }

  function measureCreditsHeight(clip, width) {
    const scale = Math.max(0.1, width / 1920);
    const items = parseCreditsLines(clip.text);
    const mainPx = Math.max(8, clip.fontSize * scale);
    const subPx = Math.max(7, clip.subSize * scale);
    const lh = clamp(clip.lineHeight, 0.8, 3.0);
    const padY = Math.round(48 * scale);
    let y = padY;
    for (const item of items) {
      if (item.kind === 'spacer') {
        y += Math.round(mainPx * 1.15);
      } else if (item.kind === 'header') {
        y += Math.round(subPx * lh * 1.55);
      } else {
        y += Math.round(mainPx * lh);
      }
    }
    return { items, totalHeight: Math.min(16000, Math.max(Math.round(mainPx * 3), y + padY)), scale, mainPx, subPx, lh, padY };
  }

  function drawCreditsItems(ctx, clip, width, offsetY, items, scale, mainPx, subPx, lh, padY) {
    const familyStack = resolveFontStack(clip.fontFamily);
    const stylePrefix = clip.italic ? 'italic ' : '';
    const spacingMain = clip.letterSpacing * scale;
    const spacingHdr = Math.max(2 * scale, spacingMain * 1.5);
    const centerX = width / 2;
    const gutter = Math.round(28 * scale);

    let y = offsetY + padY;
    ctx.textBaseline = 'middle';

    const applyShadow = () => {
      if (clip.shadowEnabled && clip.shadowBlur > 0) {
        ctx.shadowColor = clip.shadowColor || 'rgba(0,0,0,0.6)';
        ctx.shadowBlur = clip.shadowBlur * scale;
        ctx.shadowOffsetX = clip.shadowOffsetX * scale;
        ctx.shadowOffsetY = clip.shadowOffsetY * scale;
      } else {
        ctx.shadowColor = 'transparent';
        ctx.shadowBlur = 0;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
      }
    };

    for (const item of items) {
      if (item.kind === 'spacer') {
        y += Math.round(mainPx * 1.15);
        continue;
      }
      if (item.kind === 'header') {
        const hdrPx = Math.max(8, subPx * 1.1);
        y += Math.round(subPx * lh * 0.8);
        ctx.font = `${stylePrefix}700 ${hdrPx.toFixed(1)}px ${familyStack}`;
        applyShadow();
        ctx.fillStyle = clip.accentColor || '#f5b942';
        drawTrackedText(ctx, item.title.toUpperCase(), centerX, y, 'center', spacingHdr, 'fill');
        y += Math.round(subPx * lh * 0.75);
      } else if (item.kind === 'pair') {
        const rowY = y + Math.round(mainPx * lh * 0.5);
        const rolePx = Math.max(7, subPx * 0.96);
        ctx.font = `${stylePrefix}400 ${rolePx.toFixed(1)}px ${familyStack}`;
        applyShadow();
        ctx.fillStyle = hexToRgba(toHex6(clip.color, '#ffffff'), 0.72);
        drawTrackedText(ctx, clip.uppercase ? item.role.toUpperCase() : item.role, centerX - gutter, rowY, 'right', spacingMain * 0.5, 'fill');

        ctx.font = `${stylePrefix}700 ${mainPx.toFixed(1)}px ${familyStack}`;
        applyShadow();
        ctx.fillStyle = clip.color;
        drawTrackedText(ctx, clip.uppercase ? item.name.toUpperCase() : item.name, centerX + gutter, rowY, 'left', spacingMain * 0.5, 'fill');
        y += Math.round(mainPx * lh);
      } else {
        const rowY = y + Math.round(mainPx * lh * 0.5);
        ctx.font = `${stylePrefix}${clip.fontWeight} ${mainPx.toFixed(1)}px ${familyStack}`;
        applyShadow();
        ctx.fillStyle = clip.color;
        drawTrackedText(ctx, clip.uppercase ? item.value.toUpperCase() : item.value, centerX, rowY, 'center', spacingMain, 'fill');
        y += Math.round(mainPx * lh);
      }
    }
  }

  function sliceTypewriterString(str, progress) {
    const s = String(str || '');
    if (progress >= 0.999) return s;
    if (progress <= 0) return '';
    return s.slice(0, Math.ceil(s.length * progress));
  }

  function drawTextClipFrame(ctx, rawClip, width, height, localSec, durationSec, options) {
    if (!ctx || !rawClip) return null;
    const opts = options || {};
    const clip = normalizeTextClip(rawClip);
    const scale = Math.max(0.1, width / 1920);
    const dur = Math.max(0.05, Number(durationSec) || (clip.durationFrames / 24));
    const t = clamp(Number(localSec) || 0, 0, dur);

    // Credits scroll special mode
    if (clip.template === 'credits_scroll') {
      const m = measureCreditsHeight(clip, width);
      if (opts.creditsCanvasMode) {
        ctx.save();
        ctx.globalAlpha = clip.opacity;
        drawCreditsItems(ctx, clip, width, 0, m.items, m.scale, m.mainPx, m.subPx, m.lh, m.padY);
        ctx.restore();
        return { x: 0, y: 0, w: width, h: m.totalHeight, totalHeight: m.totalHeight };
      }
      ctx.save();
      if (clip.dimBackdrop > 0 && !opts.skipDimBackdrop) {
        ctx.fillStyle = `rgba(0,0,0,${clip.dimBackdrop.toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
      }
      const p = clamp(t / dur, 0, 1);
      const scrollY = height - (height + m.totalHeight) * p;
      ctx.globalAlpha = clip.opacity;
      drawCreditsItems(ctx, clip, width, scrollY, m.items, m.scale, m.mainPx, m.subPx, m.lh, m.padY);
      ctx.restore();
      return { x: width * 0.15, y: 0, w: width * 0.7, h: height, totalHeight: m.totalHeight };
    }

    // Compute animation transform
    const inSec = Math.min(dur / 2, Math.max(0, clip.animInFrames / (Number(opts.fps) || 24)));
    const outSec = Math.min(dur / 2, Math.max(0, clip.animOutFrames / (Number(opts.fps) || 24)));

    let alphaMul = 1;
    let tx = 0;
    let ty = 0;
    let scaleXY = 1;
    let blurPx = 0;
    let wipeProgress = 1;
    let revealProgress = 1;
    let trackingBonus = 0;

    if (!opts.staticMode) {
      if (inSec > 0 && t < inSec && clip.animIn !== 'none') {
        const p = clamp(t / inSec, 0, 1);
        const e = easeOutCubic(p);
        switch (clip.animIn) {
          case 'fade': alphaMul *= p; break;
          case 'slide_left': tx += (1 - e) * width * 0.24; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_right': tx -= (1 - e) * width * 0.24; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_up': ty += (1 - e) * height * 0.18; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_down': ty -= (1 - e) * height * 0.18; alphaMul *= Math.min(1, p * 1.6); break;
          case 'wipe': wipeProgress = Math.min(wipeProgress, e); break;
          case 'blur_fade': blurPx = Math.max(blurPx, (1 - e) * 14 * scale); alphaMul *= p; break;
          case 'zoom_in': scaleXY *= 0.8 + 0.2 * e; alphaMul *= Math.min(1, p * 1.5); break;
          case 'zoom_out': scaleXY *= 1.24 - 0.24 * e; alphaMul *= Math.min(1, p * 1.5); break;
          case 'pop': scaleXY *= Math.max(0.05, easeOutBack(p)); alphaMul *= Math.min(1, p * 2.5); break;
          case 'typewriter': revealProgress = Math.min(revealProgress, p); break;
          case 'tracking_expand': trackingBonus = Math.max(trackingBonus, (1 - e) * 28 * scale); alphaMul *= Math.min(1, p * 1.4); break;
        }
      }
      if (outSec > 0 && t > dur - outSec && clip.animOut !== 'none') {
        const p = clamp((dur - t) / outSec, 0, 1);
        const e = easeOutCubic(p);
        switch (clip.animOut) {
          case 'fade': alphaMul *= p; break;
          case 'slide_left': tx -= (1 - e) * width * 0.24; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_right': tx += (1 - e) * width * 0.24; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_up': ty -= (1 - e) * height * 0.18; alphaMul *= Math.min(1, p * 1.6); break;
          case 'slide_down': ty += (1 - e) * height * 0.18; alphaMul *= Math.min(1, p * 1.6); break;
          case 'wipe': wipeProgress = Math.min(wipeProgress, e); break;
          case 'blur_fade': blurPx = Math.max(blurPx, (1 - e) * 14 * scale); alphaMul *= p; break;
          case 'zoom_in': scaleXY *= 1.2 - 0.2 * e; alphaMul *= Math.min(1, p * 1.5); break;
          case 'zoom_out': scaleXY *= 0.8 + 0.2 * e; alphaMul *= Math.min(1, p * 1.5); break;
          case 'pop': scaleXY *= Math.max(0.05, easeInCubic(p)); alphaMul *= p; break;
          case 'typewriter': revealProgress = Math.min(revealProgress, p); break;
          case 'tracking_expand': trackingBonus = Math.max(trackingBonus, (1 - e) * 28 * scale); alphaMul *= p; break;
        }
      }
    }

    if (opts.overrideRevealProgress !== undefined) {
      revealProgress = clamp(opts.overrideRevealProgress, 0, 1);
    }
    if (opts.overrideTrackingBonus !== undefined) {
      trackingBonus = Number(opts.overrideTrackingBonus) * scale;
    }

    const familyStack = resolveFontStack(clip.fontFamily);
    const stylePrefix = clip.italic ? 'italic ' : '';
    const mainPx = Math.max(8, clip.fontSize * scale);
    const subPx = Math.max(6, clip.subSize * scale);
    const mainSpacing = clip.letterSpacing * scale + trackingBonus;
    const subSpacing = clip.letterSpacing * scale * 0.65 + trackingBonus * 0.5;
    const lh = clamp(clip.lineHeight, 0.8, 3.0);

    const rawMain = clip.uppercase ? String(clip.text || '').toUpperCase() : String(clip.text || '');
    const rawSub = clip.uppercase ? String(clip.subtext || '').toUpperCase() : String(clip.subtext || '');
    const fullMainLines = rawMain.split(/\r?\n/);
    const fullSubLines = rawSub ? rawSub.split(/\r?\n/) : [];

    // Compute measurements on FULL lines so typewriter doesn't jump horizontally
    ctx.font = `${stylePrefix}${clip.fontWeight} ${mainPx.toFixed(1)}px ${familyStack}`;
    let maxW = 0;
    for (const line of fullMainLines) {
      maxW = Math.max(maxW, measureTrackedText(ctx, line, mainSpacing));
    }
    ctx.font = `${stylePrefix}400 ${subPx.toFixed(1)}px ${familyStack}`;
    for (const line of fullSubLines) {
      maxW = Math.max(maxW, measureTrackedText(ctx, line, subSpacing));
    }
    maxW = Math.max(maxW, 40 * scale);

    const mainBlockH = fullMainLines.length * mainPx * lh;
    const dividerGap = (clip.divider && fullSubLines.length) ? Math.round(20 * scale) : 0;
    const subGap = (!clip.divider && fullSubLines.length) ? Math.round(6 * scale) : 0;
    const subBlockH = fullSubLines.length ? fullSubLines.length * subPx * lh : 0;
    const contentH = mainBlockH + dividerGap + subGap + subBlockH;

    const padX = clip.boxEnabled ? clip.boxPadding * scale * 1.4 : 0;
    const padY = clip.boxEnabled ? clip.boxPadding * scale : 0;
    const barW = clip.accentBar ? Math.max(4, Math.round(7 * scale)) : 0;
    const barGap = clip.accentBar ? Math.round(14 * scale) : 0;

    const boxW = maxW + padX * 2 + barW + barGap;
    const boxH = contentH + padY * 2;

    const anchorX = clip.x * width;
    const anchorY = clip.y * height;

    let boxX = anchorX - boxW / 2;
    if (clip.align === 'left') boxX = anchorX;
    else if (clip.align === 'right') boxX = anchorX - boxW;
    const boxY = anchorY - boxH / 2;

    // Split typewriter reveal across main + sub
    let drawMainLines = fullMainLines;
    let drawSubLines = fullSubLines;
    if (revealProgress < 0.999) {
      const totalChars = rawMain.replace(/\r?\n/g, '').length + rawSub.replace(/\r?\n/g, '').length;
      let remaining = Math.ceil(totalChars * revealProgress);
      drawMainLines = fullMainLines.map((line) => {
        if (remaining <= 0) return '';
        const shown = line.slice(0, remaining);
        remaining -= line.length;
        return shown;
      });
      drawSubLines = fullSubLines.map((line) => {
        if (remaining <= 0) return '';
        const shown = line.slice(0, remaining);
        remaining -= line.length;
        return shown;
      });
    }

    ctx.save();

    if (clip.dimBackdrop > 0 && !opts.skipDimBackdrop && !opts.staticMode) {
      ctx.fillStyle = `rgba(0,0,0,${(clip.dimBackdrop * alphaMul).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    } else if (clip.dimBackdrop > 0 && !opts.skipDimBackdrop && opts.staticMode) {
      ctx.fillStyle = `rgba(0,0,0,${clip.dimBackdrop.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.globalAlpha = clamp(clip.opacity * alphaMul, 0, 1);

    if (blurPx > 0.25 && typeof ctx.filter === 'string') {
      ctx.filter = `blur(${blurPx.toFixed(1)}px)`;
    }

    const cx = boxX + boxW / 2;
    const cy = boxY + boxH / 2;
    if (tx || ty || scaleXY !== 1) {
      ctx.translate(cx + tx, cy + ty);
      ctx.scale(scaleXY, scaleXY);
      ctx.translate(-cx, -cy);
    }

    if (wipeProgress < 0.999 && typeof ctx.rect === 'function' && typeof ctx.clip === 'function') {
      ctx.beginPath();
      ctx.rect(boxX - 40 * scale, boxY - 40 * scale, (boxW + 80 * scale) * wipeProgress, boxH + 80 * scale);
      ctx.clip();
    }

    // Box / Pill background
    if (clip.boxEnabled && clip.boxOpacity > 0) {
      ctx.save();
      ctx.fillStyle = hexToRgba(toHex6(clip.boxColor, '#0e1116'), clip.boxOpacity);
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, clip.boxRadius * scale);
      ctx.fill();
      ctx.restore();
    }

    // Accent bar (left side)
    if (clip.accentBar && barW > 0) {
      ctx.save();
      ctx.fillStyle = clip.accentColor || '#f5b942';
      const barY = boxY + (clip.boxEnabled ? padY * 0.55 : 0);
      const barH = boxH - (clip.boxEnabled ? padY * 1.1 : 0);
      drawRoundedRectPath(ctx, boxX + (clip.boxEnabled ? padX * 0.55 : 0), barY, barW, Math.max(4, barH), Math.min(barW / 2, 4 * scale));
      ctx.fill();
      ctx.restore();
    }

    // Shadow setup for text
    if (clip.shadowEnabled && clip.shadowBlur > 0) {
      ctx.shadowColor = clip.shadowColor || 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = clip.shadowBlur * scale;
      ctx.shadowOffsetX = clip.shadowOffsetX * scale;
      ctx.shadowOffsetY = clip.shadowOffsetY * scale;
    }

    const contentLeft = boxX + padX + barW + barGap;
    const textAnchorX = clip.align === 'left'
      ? contentLeft
      : (clip.align === 'right' ? boxX + boxW - padX : contentLeft + maxW / 2);

    ctx.textBaseline = 'middle';
    const fillStyle = buildFillStyle(ctx, clip, contentLeft, boxY + padY, maxW, contentH);

    // Main text
    ctx.font = `${stylePrefix}${clip.fontWeight} ${mainPx.toFixed(1)}px ${familyStack}`;
    let curY = boxY + padY + (mainPx * lh) / 2;
    for (const line of drawMainLines) {
      if (clip.strokeWidth > 0) {
        ctx.save();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = clip.strokeWidth * scale * 2;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = clip.strokeColor || '#000000';
        drawTrackedText(ctx, line, textAnchorX, curY, clip.align, mainSpacing, 'stroke');
        ctx.restore();
      }
      ctx.fillStyle = fillStyle;
      drawTrackedText(ctx, line, textAnchorX, curY, clip.align, mainSpacing, 'fill');
      curY += mainPx * lh;
    }

    // Divider line
    if (clip.divider && fullSubLines.length) {
      const divY = boxY + padY + mainBlockH + dividerGap / 2;
      const divW = Math.min(maxW * 0.65, Math.max(90 * scale, maxW * 0.42));
      const divX = clip.align === 'left'
        ? contentLeft
        : (clip.align === 'right' ? boxX + boxW - padX - divW : contentLeft + (maxW - divW) / 2);
      ctx.save();
      ctx.fillStyle = clip.accentColor || '#e5be6a';
      ctx.fillRect(divX, divY - Math.max(1, 1.5 * scale), divW, Math.max(1.5, 3 * scale));
      ctx.restore();
    }

    // Subtext
    if (drawSubLines.length) {
      ctx.font = `${stylePrefix}400 ${subPx.toFixed(1)}px ${familyStack}`;
      let subY = boxY + padY + mainBlockH + dividerGap + subGap + (subPx * lh) / 2;
      for (const line of drawSubLines) {
        if (clip.strokeWidth > 0) {
          ctx.save();
          ctx.shadowColor = 'transparent';
          ctx.lineWidth = Math.max(1, clip.strokeWidth * scale * 1.3);
          ctx.lineJoin = 'round';
          ctx.strokeStyle = clip.strokeColor || '#000000';
          drawTrackedText(ctx, line, textAnchorX, subY, clip.align, subSpacing, 'stroke');
          ctx.restore();
        }
        ctx.fillStyle = fillStyle;
        drawTrackedText(ctx, line, textAnchorX, subY, clip.align, subSpacing, 'fill');
        subY += subPx * lh;
      }
    }

    ctx.restore();
    return { x: boxX, y: boxY, w: boxW, h: boxH };
  }

  function hashString(str) {
    let h1 = 0xdeadbeef ^ str.length;
    let h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  function computeTextAssetKey(rawClip, width, height, fps) {
    const c = normalizeTextClip(rawClip);
    const kinetic = isKineticTextClip(c);
    const payload = {
      v: 1,
      w: Math.round(Number(width) || 1920),
      h: Math.round(Number(height) || 1080),
      template: c.template,
      text: c.text,
      subtext: c.subtext,
      fontFamily: c.fontFamily,
      fontWeight: c.fontWeight,
      italic: c.italic,
      uppercase: c.uppercase,
      fontSize: c.fontSize,
      subSize: c.subSize,
      letterSpacing: c.letterSpacing,
      lineHeight: c.lineHeight,
      align: c.align,
      color: c.color,
      gradientEnabled: c.gradientEnabled,
      gradientColor2: c.gradientColor2,
      gradientAngle: c.gradientAngle,
      opacity: c.opacity,
      strokeWidth: c.strokeWidth,
      strokeColor: c.strokeColor,
      shadowEnabled: c.shadowEnabled,
      shadowColor: c.shadowColor,
      shadowBlur: c.shadowBlur,
      shadowOffsetX: c.shadowOffsetX,
      shadowOffsetY: c.shadowOffsetY,
      boxEnabled: c.boxEnabled,
      boxColor: c.boxColor,
      boxOpacity: c.boxOpacity,
      boxPadding: c.boxPadding,
      boxRadius: c.boxRadius,
      accentBar: c.accentBar,
      accentColor: c.accentColor,
      divider: c.divider,
      dimBackdrop: c.dimBackdrop,
      x: c.x,
      y: c.y,
    };
    if (kinetic) {
      payload.fps = Math.round(Number(fps) || 24);
      payload.animIn = c.animIn;
      payload.animOut = c.animOut;
      payload.animInFrames = c.animInFrames;
      payload.animOutFrames = c.animOutFrames;
      payload.durationFrames = c.durationFrames;
    }
    return 'txta_' + hashString(JSON.stringify(payload));
  }

  async function ensureFontLoaded(fontFamily, fontWeight, italic) {
    if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.load !== 'function') {
      return;
    }
    try {
      const style = italic ? 'italic ' : '';
      const spec = `${style}${fontWeight || 700} 48px "${String(fontFamily || '').replace(/"/g, '')}"`;
      await Promise.race([
        document.fonts.load(spec),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    } catch (_) {
      // Ignore font load errors and fall back to browser metrics
    }
  }

  function canvasToPngBase64(canvas) {
    const dataUrl = canvas.toDataURL('image/png');
    const idx = dataUrl.indexOf(',');
    return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  }

  async function bakeTextAssetForExport(rawClip, width, height, fps) {
    if (typeof document === 'undefined') {
      throw new Error('bakeTextAssetForExport requires a browser DOM canvas');
    }
    const c = normalizeTextClip(rawClip);
    const outW = Math.round(Number(width) || 1920);
    const outH = Math.round(Number(height) || 1080);
    const outFps = Math.round(Number(fps) || 24) === 48 ? 48 : 24;
    const assetHash = computeTextAssetKey(c, outW, outH, outFps);

    await ensureFontLoaded(c.fontFamily, c.fontWeight, c.italic);
    await ensureFontLoaded(c.fontFamily, 400, c.italic);

    if (c.template === 'credits_scroll') {
      const m = measureCreditsHeight(c, outW);
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = m.totalHeight;
      const ctx = canvas.getContext('2d');
      drawTextClipFrame(ctx, c, outW, m.totalHeight, 0, c.durationFrames / 24, {
        creditsCanvasMode: true,
        skipDimBackdrop: true,
        fps: outFps,
      });
      return {
        mode: 'credits_scroll',
        assetHash,
        width: outW,
        height: m.totalHeight,
        fps: outFps,
        pngBase64: canvasToPngBase64(canvas),
      };
    }

    if (isKineticTextClip(c)) {
      const scaleFps = outFps / 24;
      const totalFrames = Math.max(2, Math.round(c.durationFrames * scaleFps));
      const inFrames = Math.min(Math.floor(totalFrames / 2), Math.max(0, Math.round(c.animInFrames * scaleFps)));
      const outFrames = Math.min(Math.floor(totalFrames / 2), Math.max(0, Math.round(c.animOutFrames * scaleFps)));
      const durSec = totalFrames / outFps;

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');

      const introFrames = [];
      for (let i = 0; i < inFrames; i++) {
        ctx.clearRect(0, 0, outW, outH);
        drawTextClipFrame(ctx, c, outW, outH, (i + 0.5) / outFps, durSec, { fps: outFps });
        introFrames.push(canvasToPngBase64(canvas));
      }

      let midPngBase64 = null;
      if (totalFrames > inFrames + outFrames) {
        ctx.clearRect(0, 0, outW, outH);
        drawTextClipFrame(ctx, c, outW, outH, durSec * 0.5, durSec, { staticMode: true, fps: outFps });
        midPngBase64 = canvasToPngBase64(canvas);
      }

      const outroFrames = [];
      const outStart = totalFrames - outFrames;
      for (let i = 0; i < outFrames; i++) {
        const f = outStart + i;
        ctx.clearRect(0, 0, outW, outH);
        drawTextClipFrame(ctx, c, outW, outH, (f + 0.5) / outFps, durSec, { fps: outFps });
        outroFrames.push(canvasToPngBase64(canvas));
      }

      return {
        mode: 'kinetic',
        assetHash,
        width: outW,
        height: outH,
        fps: outFps,
        totalFrames,
        introCount: inFrames,
        outroCount: outFrames,
        introFrames,
        midPngBase64,
        outroFrames,
      };
    }

    // Standard static full-frame transparent PNG (FFmpeg handles fade/slide/wipe/blur/zoom/pop)
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    drawTextClipFrame(ctx, c, outW, outH, 0, c.durationFrames / 24, {
      staticMode: true,
      skipDimBackdrop: true,
      fps: outFps,
    });
    return {
      mode: 'static',
      assetHash,
      width: outW,
      height: outH,
      fps: outFps,
      pngBase64: canvasToPngBase64(canvas),
    };
  }

  return {
    BUILTIN_TEXT_FONTS,
    ALLOWED_TEXT_TEMPLATES,
    ALLOWED_TEXT_ANIMS,
    KINETIC_TEXT_ANIMS,
    ALLOWED_TEXT_LAYERS,
    ALLOWED_TEXT_ALIGNS,
    ANIM_LABELS,
    TEMPLATE_META,
    makeDefaultTextClip,
    normalizeTextClip,
    isKineticTextClip,
    resolveFontStack,
    measureCreditsHeight,
    drawTextClipFrame,
    computeTextAssetKey,
    bakeTextAssetForExport,
  };
});
