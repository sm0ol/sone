/*
 * Sone Video Studio visual engine (runs inside headless Chrome as a classic script).
 *
 * The paper, mark, seal, glyph, and hero-wave painters are ported from
 * scripts/generate-og-cards.mjs (paintCottonCanvas, drawDampedSineMark,
 * drawHankoSeal, drawSkyGlyph, drawCapillaryHeroWave, SKIES, MODES).
 * The animated wave follows src/components/BinauralVisualizer.tsx: a calm
 * Sanctuary sine (or the Pure ribbon for noise presets) whose amplitude
 * breathes with the smoothed RMS of the real rendered audio.
 *
 * Job kinds (window.__SONE_VISUAL_JOB__.kind):
 *   thumbnail  1280x720 PNG -> POST /png/<id>
 *   frames     exact 1920x1080 RGBA frames -> POST /frame/<id>?i=<n>
 *   cycle      one seamless wave cycle for one sky (no bottom-left row)
 *   strip      bottom-left clock row as small RGBA frames at 1 fps
 */
(() => {
  'use strict';

  const W = 1920;
  const H = 1080;

  // ---------------------------------------------------------------------------
  // Palettes and mode shapes (from scripts/generate-og-cards.mjs)
  // ---------------------------------------------------------------------------
  const SKIES = {
    dawn: {
      base: '#EEDCC3', ink: '#262420', inkMuted: '#5C5449', accent: '#2A4B3A',
      accentRgb: [42, 75, 58], inkRgb: [38, 36, 32], rust: '#9E4428',
      fiberShadow: [56, 46, 36], convexBody: [232, 214, 189],
      glow: 'rgba(244, 190, 128, 0.56)', glow2: 'rgba(236, 178, 122, 0.24)',
      penumbra: 'rgba(92, 82, 74, 0.14)', lightX: 0.14, lightY: 0.04,
      shadowDx: 1.5, shadowDy: 1.2, body: 'dawn', label: 'Dawn',
    },
    day: {
      base: '#F1EDE4', ink: '#262420', inkMuted: '#5E5A52', accent: '#2A4B3A',
      accentRgb: [42, 75, 58], inkRgb: [38, 36, 32], rust: '#9E4428',
      fiberShadow: [52, 48, 42], convexBody: [235, 230, 220],
      glow: 'rgba(252, 245, 228, 0.52)', glow2: 'rgba(245, 236, 214, 0.22)',
      penumbra: 'rgba(96, 90, 80, 0.09)', lightX: 0.48, lightY: -0.1,
      shadowDx: 0.5, shadowDy: 1.1, body: 'sun', label: 'Daylight',
    },
    golden: {
      base: '#EBDAC1', ink: '#262420', inkMuted: '#5B5146', accent: '#2A4B3A',
      accentRgb: [42, 75, 58], inkRgb: [38, 36, 32], rust: '#9E4428',
      fiberShadow: [60, 48, 36], convexBody: [228, 210, 184],
      glow: 'rgba(245, 182, 108, 0.58)', glow2: 'rgba(235, 168, 102, 0.24)',
      penumbra: 'rgba(84, 72, 64, 0.16)', lightX: 0.86, lightY: 0.04,
      shadowDx: -1.5, shadowDy: 1.2, body: 'golden', label: 'Golden',
    },
    moonlit: {
      base: '#8C96A6', ink: '#16181D', inkMuted: '#2E3440', accent: '#183A2C',
      accentRgb: [20, 56, 42], inkRgb: [22, 24, 29], rust: '#8C3820',
      fiberShadow: [22, 28, 38], convexBody: [148, 158, 174],
      glow: 'rgba(214, 228, 248, 0.44)', glow2: 'rgba(182, 200, 228, 0.22)',
      penumbra: 'rgba(18, 24, 38, 0.34)', lightX: 0.22, lightY: 0.02,
      shadowDx: 1.4, shadowDy: 1.1, body: 'moon', label: 'Moonlit',
    },
  };

  const MODES = {
    relax: { cycles: 1.0, beatCycles: 0.9, seed: 101, pips: 2 },
    focus: { cycles: 2.35, beatCycles: 1.85, seed: 202, pips: 3 },
    'adhd-beta': { cycles: 3.15, beatCycles: 2.45, seed: 303, pips: 4 },
    'adhd-gamma': { cycles: 4.5, beatCycles: 3.1, seed: 404, pips: 5 },
  };

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const rgb = (c) => c[0] + ', ' + c[1] + ', ' + c[2];
  const lerpRgb = (a, b, t) => [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];

  // ---------------------------------------------------------------------------
  // Paper and print marks (ported verbatim from scripts/generate-og-cards.mjs)
  // ---------------------------------------------------------------------------
  function paintCottonCanvas(w, h, sky, seed) {
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const ctx = off.getContext('2d');

    ctx.fillStyle = sky.base;
    ctx.fillRect(0, 0, w, h);

    const gx = w * sky.lightX;
    const gy = h * sky.lightY;
    const rad1 = ctx.createRadialGradient(gx, gy, 10, gx, gy, Math.max(w, h) * 0.92);
    rad1.addColorStop(0, sky.glow);
    rad1.addColorStop(0.46, sky.glow2);
    rad1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad1;
    ctx.fillRect(0, 0, w, h);

    const ox = w * (1 - sky.lightX);
    const oy = h * 1.06;
    const rad2 = ctx.createRadialGradient(ox, oy, 10, ox, oy, Math.max(w, h) * 0.8);
    rad2.addColorStop(0, sky.penumbra);
    rad2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad2;
    ctx.fillRect(0, 0, w, h);

    const rand = mulberry32(seed);
    const [sr, sg, sb] = sky.fiberShadow;
    const [br, bg, bb] = sky.convexBody;

    const grainCount = Math.round((w * h) / 270);
    for (let i = 0; i < grainCount; i++) {
      const px = rand() * w;
      const py = rand() * h;
      const alpha = 0.026 + rand() * 0.04;
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(' + br + ',' + bg + ',' + bb + ',' + (alpha * 1.2).toFixed(3) + ')'
          : 'rgba(' + sr + ',' + sg + ',' + sb + ',' + alpha.toFixed(3) + ')';
      ctx.fillRect(px, py, 1.3 + rand() * 1.4, 1.2);
    }

    const fiberCount = Math.round((w * h) / 1400);
    ctx.lineCap = 'round';
    for (let i = 0; i < fiberCount; i++) {
      const fx = rand() * w;
      const fy = rand() * h;
      const len = 7 + rand() * 16;
      const ang = rand() * Math.PI * 2;
      const curve = (rand() - 0.5) * len * 0.95;
      const fx1 = fx + Math.cos(ang) * len;
      const fy1 = fy + Math.sin(ang) * len;
      const cx = (fx + fx1) * 0.5 - Math.sin(ang) * curve;
      const cy = (fy + fy1) * 0.5 + Math.cos(ang) * curve;
      const lw = 0.65 + rand() * 0.65;

      ctx.strokeStyle = 'rgba(' + sr + ',' + sg + ',' + sb + ',' + (0.068 + rand() * 0.072).toFixed(3) + ')';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(fx + sky.shadowDx, fy + sky.shadowDy);
      ctx.quadraticCurveTo(cx + sky.shadowDx, cy + sky.shadowDy, fx1 + sky.shadowDx, fy1 + sky.shadowDy);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(' + br + ',' + bg + ',' + bb + ',0.34)';
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.quadraticCurveTo(cx, cy, fx1, fy1);
      ctx.stroke();
    }
    return off;
  }

  function drawDampedSineMark(ctx, cx, cy, r, ink, accent, rust) {
    const s = r / 14.5;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.translate(cx - 18 * s, cy - 18 * s);
    ctx.scale(s, s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.arc(18, 18, 14.5, 0, Math.PI * 2);
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(18, 18, 12.2, 0, Math.PI * 2);
    ctx.setLineDash([1.15, 2.25]);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.34;
    ctx.lineWidth = 0.68;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(18, 3.5, 1.28, 0, Math.PI * 2);
    ctx.fillStyle = rust || '#9E4428';
    ctx.globalAlpha = 0.9;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(4.4, 18);
    ctx.bezierCurveTo(9.2, 14.0, 13.4, 14.0, 18.0, 18);
    ctx.bezierCurveTo(22.4, 21.6, 26.8, 21.6, 31.6, 18);
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 0.75;
    ctx.stroke();

    const traceWave = () => {
      ctx.beginPath();
      ctx.moveTo(3.6, 18);
      ctx.bezierCurveTo(5.8, 10.2, 8.6, 10.2, 11.2, 18);
      ctx.bezierCurveTo(13.8, 25.4, 16.4, 25.4, 19.0, 18);
      ctx.bezierCurveTo(21.4, 11.8, 23.8, 11.8, 26.2, 18);
      ctx.bezierCurveTo(28.2, 22.2, 30.2, 21.6, 32.4, 18);
    };
    traceWave();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 3.0;
    ctx.stroke();
    traceWave();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.94;
    ctx.lineWidth = 1.45;
    ctx.stroke();
    ctx.restore();
  }

  function sampleModeWave(modeKey, u) {
    const m = MODES[modeKey] || MODES.focus;
    const taper = Math.pow(Math.sin(u * Math.PI), 0.68);
    if (modeKey === 'relax') {
      return Math.sin(u * Math.PI) * 0.86 * taper + Math.sin(u * Math.PI * 2.2) * 0.14 * taper;
    }
    const beatEnv = 0.58 + 0.42 * Math.cos(u * m.beatCycles * Math.PI - 0.55);
    return Math.sin(u * m.cycles * Math.PI * 2 - 0.35) * beatEnv * taper;
  }

  /** Paused-style multi-layer capillary hero wave (generate-og-cards.mjs), width-generic. */
  function drawCapillaryHeroWave(ctx, width, padX, yCenter, accentRgb, inkRgb, modeKey, amp, scale) {
    const k = scale || 1;
    const samples = 360;
    const innerW = width - padX * 2;
    const primary = [];
    const secondary = [];
    for (let i = 0; i < samples; i++) {
      const u = i / (samples - 1);
      const x = padX + u * innerW;
      const taper = Math.pow(Math.sin(u * Math.PI), 0.68);
      const pVal = sampleModeWave(modeKey, u);
      const sVal = Math.sin(u * 1.55 * Math.PI * 2 + 0.9) * 0.38 * taper;
      primary.push({ x, y: yCenter - pVal * amp });
      secondary.push({ x, y: yCenter - sVal * amp });
    }
    const trace = (pts) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
        else ctx.lineTo(pts[i].x, pts[i].y);
      }
    };
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const [aR, aG, aB] = accentRgb;
    const mix = (t) => rgb(lerpRgb(inkRgb, accentRgb, t));
    const layers = [
      { blur: 22, width: 34, alpha: 0.08, t: 0.42, pts: primary },
      { blur: 12, width: 19, alpha: 0.12, t: 0.58, pts: primary },
      { blur: 4.5, width: 7.5, alpha: 0.13, t: 0.8, pts: secondary },
      { blur: 5.0, width: 10.5, alpha: 0.17, t: 0.74, pts: primary },
      { blur: 1.8, width: 3.4, alpha: 0.36, t: 0.92, pts: primary },
    ];
    for (const l of layers) {
      ctx.filter = 'blur(' + l.blur * k + 'px)';
      ctx.strokeStyle = 'rgba(' + mix(l.t) + ', ' + l.alpha + ')';
      ctx.lineWidth = l.width * k;
      trace(l.pts);
      ctx.stroke();
    }
    ctx.filter = 'blur(' + 0.7 * k + 'px)';
    ctx.strokeStyle = 'rgba(' + aR + ', ' + aG + ', ' + aB + ', 0.46)';
    ctx.lineWidth = 1.75 * k;
    trace(primary);
    ctx.stroke();
    ctx.filter = 'none';
    ctx.restore();
  }

  function drawHankoSeal(ctx, cx, cy, r, color, modeKey) {
    const m = MODES[modeKey] || MODES.focus;
    const rand = mulberry32(m.seed * 7919);
    const phase1 = rand() * Math.PI * 2;
    const phase2 = rand() * Math.PI * 2;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.14;
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) {
      const a = -0.35 + (i / 72) * (Math.PI * 1.84);
      const wobble = 1 + 0.032 * Math.sin(a * 5 + phase1) + 0.018 * Math.cos(a * 9 + phase2);
      const x = cx + Math.cos(a) * r * wobble;
      const y = cy + Math.sin(a) * r * wobble;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 2.15;
    ctx.stroke();
    ctx.globalAlpha = 0.86;
    ctx.lineWidth = 1.85;
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      const x = cx - r * 0.64 + u * r * 1.28;
      const y = cy - sampleModeWave(modeKey, u) * (r * 0.44);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 0.7;
    const count = m.pips;
    const spacing = 6;
    const startX = cx - ((count - 1) * spacing) / 2;
    for (let i = 0; i < count; i++) {
      ctx.beginPath();
      ctx.arc(startX + i * spacing, cy + r * 0.5, 1.45, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawSkyGlyph(ctx, cx, cy, bodyKind, color, scale) {
    ctx.save();
    ctx.translate(cx - 8 * scale, cy - 8 * scale);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.05;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.78;
    if (bodyKind === 'moon') {
      ctx.translate(8, 8);
      ctx.rotate((-18 * Math.PI) / 180);
      ctx.translate(-8, -8);
      ctx.stroke(new Path2D('M 8 2.8 A 5.2 5.2 0 0 0 8 13.2 A 2.8 5.2 0 0 1 8 2.8 Z'));
    } else {
      ctx.beginPath();
      ctx.arc(8, 8, 2.8, 0, Math.PI * 2);
      ctx.stroke();
      const isHorizon = bodyKind === 'dawn' || bodyKind === 'golden';
      const angles = isHorizon ? [0, 180, 225, 270, 315] : [0, 45, 90, 135, 180, 225, 270, 315];
      const outer = isHorizon ? 6.05 : 6.65;
      for (const deg of angles) {
        const rad = (deg * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(8 + Math.cos(rad) * 4.8, 8 + Math.sin(rad) * 4.8);
        ctx.lineTo(8 + Math.cos(rad) * outer, 8 + Math.sin(rad) * outer);
        ctx.stroke();
      }
      if (isHorizon) {
        ctx.lineWidth = 1.48;
        ctx.beginPath();
        ctx.moveTo(1.2, 12.1);
        ctx.quadraticCurveTo(8, 9.9, 14.8, 12.1);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Fonts
  // ---------------------------------------------------------------------------
  async function ensureFonts() {
    const faces = ['400 88px "EB Garamond"', '400 22px "EB Garamond"', '400 14px "Courier Prime"', '400 22px "Courier Prime"'];
    await Promise.all(faces.map((f) => document.fonts.load(f)));
    await document.fonts.ready;
    const missing = faces.filter((f) => !document.fonts.check(f));
    if (missing.length) throw new Error('Fonts failed to load (need network for Google Fonts): ' + missing.join(', '));
  }

  // ---------------------------------------------------------------------------
  // Text helpers (tracking-aware, multiply ink)
  // ---------------------------------------------------------------------------
  function drawText(ctx, text, x, y, font, color, alpha, align, tracking) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align || 'left';
    if (tracking) ctx.letterSpacing = tracking + 'px';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function measure(ctx, text, font, tracking) {
    ctx.save();
    ctx.font = font;
    if (tracking) ctx.letterSpacing = tracking + 'px';
    const w = ctx.measureText(text).width;
    ctx.restore();
    return w;
  }

  // ---------------------------------------------------------------------------
  // 1080p video plate: paper + static whisper marginalia baked in once
  // ---------------------------------------------------------------------------
  const SERIF = '"EB Garamond", Georgia, serif';
  const MONO = '"Courier Prime", "Courier New", monospace';

  function buildVideoPlate(skyKey, seed) {
    const sky = SKIES[skyKey];
    const plate = paintCottonCanvas(W, H, sky, seed);
    const ctx = plate.getContext('2d');

    // Top-left: damped-sine mark + Sone wordmark
    drawDampedSineMark(ctx, 64 + 14, 54, 14, sky.ink, sky.accent, sky.rust);
    drawText(ctx, 'Sone', 64 + 28 + 12, 55, '400 22px ' + SERIF, sky.ink, 0.68, 'left');

    // Top-right sky label is drawn per frame (drawSkyLabel) so sky changes never overlap two labels.

    // Bottom-right: sone.audio
    drawText(ctx, 'sone.audio', 1856, 1030, '400 14px ' + MONO, sky.accent, 0.68, 'right', 2);
    return plate;
  }

  /** Top-right: sky label + small sky glyph to its left. ox/oy offset for the label PNGs. */
  const LABEL_BOX = { x: 1600, y: 30, w: 280, h: 50 };
  function drawSkyLabel(ctx, skyKey, alpha, ox, oy) {
    if (alpha <= 0.001) return;
    const sky = SKIES[skyKey];
    const labelFont = '400 14px ' + MONO;
    const labelW = measure(ctx, sky.label, labelFont, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = ox || oy ? 'source-over' : 'multiply';
    ctx.font = labelFont;
    ctx.letterSpacing = '1px';
    ctx.fillStyle = sky.inkMuted;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.globalAlpha = 0.58 * alpha;
    ctx.fillText(sky.label, 1856 - ox, 55 - oy);
    ctx.globalAlpha = 0.74 * alpha;
    drawSkyGlyph(ctx, 1856 - labelW - 22 - ox, 54 - oy, sky.body, sky.inkMuted, 1.15);
    ctx.restore();
  }

  /** During a sky fade the old label fades out before the midpoint, the new one in after it. */
  const labelAlpha = (w) => clamp((w - 0.5) * 4, 0, 1);

  // ---------------------------------------------------------------------------
  // Bottom-left row: mode, Hz, clock (and pomodoro hairline)
  // ---------------------------------------------------------------------------
  function pad2(n) {
    return String(n).padStart(2, '0');
  }
  function fmtHms(sec) {
    const s = Math.max(0, Math.floor(sec));
    return pad2(Math.floor(s / 3600)) + ':' + pad2(Math.floor((s % 3600) / 60)) + ':' + pad2(s % 60);
  }
  function fmtMs(sec) {
    const s = Math.max(0, Math.ceil(sec - 1e-6));
    return pad2(Math.floor(s / 60)) + ':' + pad2(s % 60);
  }

  /** Returns the segments and hairline progress for time t (seconds). */
  function bottomRowState(job, t) {
    const segs = [];
    const hz = job.hzLabel ? [job.hzLabel] : [];
    if (job.pomodoro) {
      const { workSec, breakSec, blocks } = job.pomodoro;
      const period = workSec + breakSec;
      const tt = job.loop ? ((t % job.durationSec) + job.durationSec) % job.durationSec : t;
      const block = Math.min(blocks - 1, Math.floor(tt / period));
      const inPeriod = tt - block * period;
      const isWork = inPeriod < workSec;
      const remain = isWork ? workSec - inPeriod : period - inPeriod;
      const phaseLen = isWork ? workSec : breakSec;
      if (!job.loop) segs.push('Block ' + (block + 1) + ' of ' + blocks);
      segs.push((isWork ? 'Focus ' : 'Break ') + fmtMs(remain));
      return { segs, progress: clamp(1 - remain / phaseLen, 0, 1) };
    }
    for (const h of hz) segs.push(h);
    if (!job.loop) segs.push(fmtHms(t));
    return { segs, progress: null };
  }

  /**
   * Draws the bottom-left row. ox/oy offset lets the 1 fps strip renderer reuse
   * the exact same drawing in a small transparent canvas.
   */
  function drawBottomRow(ctx, job, t, inkRgb, ox, oy) {
    const st = bottomRowState(job, t);
    const x0 = 64 - ox;
    const y = 1030 - oy;
    const ink = 'rgb(' + rgb(inkRgb) + ')';
    const serifFont = '400 20px ' + SERIF;
    const monoFont = '400 14px ' + MONO;
    const gap = 24;

    // Non-multiply here so the strip overlay and in-frame drawing match exactly.
    ctx.save();
    ctx.globalAlpha = 0.64;
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = serifFont;
    ctx.fillText(job.modeName, x0, y);
    let x = x0 + ctx.measureText(job.modeName).width + gap;
    ctx.font = monoFont;
    ctx.letterSpacing = '0.5px';
    for (const s of st.segs) {
      ctx.fillText(s, x, y + 1);
      x += ctx.measureText(s).width + gap;
    }
    ctx.restore();

    if (st.progress !== null) {
      const ruleY = Math.round(y - 22) + 0.5;
      const ruleW = 420;
      ctx.save();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(' + rgb(inkRgb) + ', 0.16)';
      ctx.beginPath();
      ctx.moveTo(x0, ruleY);
      ctx.lineTo(x0 + ruleW, ruleY);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(' + rgb(inkRgb) + ', 0.52)';
      ctx.beginPath();
      ctx.moveTo(x0, ruleY);
      ctx.lineTo(x0 + Math.max(0.5, ruleW * st.progress), ruleY);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------------
  // Animated wave (Sanctuary sine or Pure ribbon), smoothed and calm
  // ---------------------------------------------------------------------------
  const TAU = Math.PI * 2;

  /** Snaps an angular speed so it completes whole cycles over `period` seconds. */
  function makeQuantizer(period) {
    return (omega) => {
      if (!period || !omega) return omega;
      const cycles = Math.max(1, Math.round((Math.abs(omega) * period) / TAU));
      return (Math.sign(omega) * cycles * TAU) / period;
    };
  }

  function makeWaveModel(job, period) {
    const q = makeQuantizer(period);
    if (job.waveMode === 'pure') {
      const warmth = job.noiseTone.warmth;
      const motion = job.noiseTone.motion;
      const breathSpeed = q(0.24 + motion * 0.42);
      const swaySpeed = q(0.14 + motion * 0.48);
      const arch = q((0.24 + motion * 0.42) * 0.7);
      const driftSpeed = q(0.28 + motion * 0.35);
      const rippleSpeed = q(0.55 + motion * 0.55);
      const mistSpeed = q(0.18 + motion * 0.3);
      const lowSwellCycles = 0.75 + warmth * 0.45;
      const rippleCycles = 4.2 + warmth * 2.2;
      return {
        primary(u, t, energy) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.72);
          const breath = 0.76 + 0.24 * Math.sin(t * breathSpeed);
          const lift = 0.72 + energy * 0.56;
          const lowSwell = Math.sin(u * TAU * lowSwellCycles - t * swaySpeed) * (0.68 - warmth * 0.16);
          const gentleArch = 0.34 * Math.sin(u * Math.PI) * Math.cos(t * arch);
          const driftSway = motion * 0.3 * Math.sin(u * TAU * 1.45 + t * driftSpeed);
          const airy = Math.pow(warmth, 1.15) * 0.22 * Math.sin(u * TAU * rippleCycles - t * rippleSpeed);
          return (lowSwell + gentleArch + driftSway + airy) * 0.95 * breath * lift * taper;
        },
        secondary(u, t, energy) {
          const taper = Math.pow(Math.sin(u * Math.PI), 0.88);
          const mist = Math.sin(u * Math.PI * 1.6 + t * mistSpeed + 0.9) * (0.45 + motion * 0.25) * (0.8 + energy * 0.35);
          return (mist - 0.12) * taper;
        },
      };
    }
    const m = MODES[job.waveMode] || MODES.focus;
    const carrier = q(job.carrierOmega);
    const beat = q(0.17);
    const ghost = q(0.23);
    return {
      primary(u, t) {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.68);
        const beatEnv = 0.58 + 0.42 * Math.cos(u * m.beatCycles * Math.PI - 0.55 - t * beat);
        return Math.sin(u * m.cycles * TAU - 0.35 - t * carrier) * beatEnv * taper;
      },
      secondary(u, t) {
        const taper = Math.pow(Math.sin(u * Math.PI), 0.68);
        return Math.sin(u * 1.55 * TAU + 0.9 - t * ghost) * 0.38 * taper;
      },
    };
  }

  const WAVE_PTS = 520;
  const PAD_X = Math.round((W * 0.14) / 2); // wave spans ~86% of frame width
  const WAVE_Y = 548;
  const BASE_AMP = 172;
  const primaryX = new Float32Array(WAVE_PTS);
  const primaryY = new Float32Array(WAVE_PTS);
  const secondaryY = new Float32Array(WAVE_PTS);
  for (let i = 0; i < WAVE_PTS; i++) primaryX[i] = PAD_X + (i / (WAVE_PTS - 1)) * (W - PAD_X * 2);

  const halo = document.createElement('canvas');
  halo.width = W / 2;
  halo.height = H / 2;
  const haloCtx = halo.getContext('2d');

  function traceInto(ctx, ys, s) {
    ctx.beginPath();
    ctx.moveTo(primaryX[0] * s, ys[0] * s);
    for (let i = 1; i < WAVE_PTS - 1; i++) {
      const mx = ((primaryX[i] + primaryX[i + 1]) / 2) * s;
      const my = ((ys[i] + ys[i + 1]) / 2) * s;
      ctx.quadraticCurveTo(primaryX[i] * s, ys[i] * s, mx, my);
    }
    ctx.lineTo(primaryX[WAVE_PTS - 1] * s, ys[WAVE_PTS - 1] * s);
  }

  /**
   * Multi-layer capillary ink-bleed wave at 1080p. The wide soak halos are
   * drawn at half resolution (blur hides the scale), the crisp core at full.
   */
  function drawVideoWave(ctx, model, t, energy, amp, accentRgb, inkRgb) {
    for (let i = 0; i < WAVE_PTS; i++) {
      const u = i / (WAVE_PTS - 1);
      primaryY[i] = WAVE_Y - model.primary(u, t, energy) * amp;
      secondaryY[i] = WAVE_Y - model.secondary(u, t, energy) * amp;
    }
    const mix = (k) => rgb(lerpRgb(inkRgb, accentRgb, k));

    // Half-resolution soak halos
    haloCtx.setTransform(1, 0, 0, 1, 0, 0);
    haloCtx.clearRect(0, 0, halo.width, halo.height);
    haloCtx.lineCap = 'round';
    haloCtx.lineJoin = 'round';
    const haloLayers = [
      { blur: 34, width: 54, alpha: 0.085, k: 0.42, ys: primaryY },
      { blur: 18, width: 30, alpha: 0.12, k: 0.58, ys: primaryY },
      { blur: 7.5, width: 16, alpha: 0.16, k: 0.74, ys: primaryY },
    ];
    for (const l of haloLayers) {
      haloCtx.filter = 'blur(' + l.blur / 2 + 'px)';
      haloCtx.strokeStyle = 'rgba(' + mix(l.k) + ', ' + l.alpha + ')';
      haloCtx.lineWidth = l.width / 2;
      traceInto(haloCtx, l.ys, 0.5);
      haloCtx.stroke();
    }
    haloCtx.filter = 'none';

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(halo, 0, 0, W, H);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const crisp = [
      { blur: 6.5, width: 11, alpha: 0.13, k: 0.8, ys: secondaryY },
      { blur: 2.6, width: 5, alpha: 0.34, k: 0.92, ys: primaryY },
    ];
    for (const l of crisp) {
      ctx.filter = 'blur(' + l.blur + 'px)';
      ctx.strokeStyle = 'rgba(' + mix(l.k) + ', ' + l.alpha + ')';
      ctx.lineWidth = l.width;
      traceInto(ctx, l.ys, 1);
      ctx.stroke();
    }
    ctx.filter = 'blur(0.9px)';
    ctx.strokeStyle = 'rgba(' + rgb(accentRgb) + ', 0.5)';
    ctx.lineWidth = 2.5;
    traceInto(ctx, primaryY, 1);
    ctx.stroke();
    ctx.filter = 'none';
    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Sky schedule (circadian blend weights over time)
  // ---------------------------------------------------------------------------
  /** Returns [{key, w}] for time t. Linear crossfades centred on phase boundaries. */
  function skyWeights(job, t) {
    if (job.skyKeys.length === 1) return [{ key: job.skyKeys[0], w: 1 }];
    const n = job.skyKeys.length;
    const D = job.durationSec;
    const seg = D / n;
    const fade = seg * 0.34;
    const tt = job.loop ? ((t % D) + D) % D : clamp(t, 0, D);
    const idx = Math.min(n - 1, Math.floor(tt / seg));
    const local = tt - idx * seg;
    const nextIdx = job.loop ? (idx + 1) % n : idx + 1;
    const prevIdx = job.loop ? (idx - 1 + n) % n : idx - 1;
    if (local > seg - fade / 2 && nextIdx < n) {
      const w = (local - (seg - fade / 2)) / fade;
      return [{ key: job.skyKeys[idx], w: 1 - w }, { key: job.skyKeys[nextIdx], w }];
    }
    if (local < fade / 2 && prevIdx >= 0) {
      const w = 0.5 + local / fade;
      return [{ key: job.skyKeys[prevIdx], w: 1 - w }, { key: job.skyKeys[idx], w }];
    }
    return [{ key: job.skyKeys[idx], w: 1 }];
  }

  function blendedColors(weights) {
    let accent = [0, 0, 0];
    let ink = [0, 0, 0];
    for (const { key, w } of weights) {
      const s = SKIES[key];
      accent = accent.map((v, i) => v + s.accentRgb[i] * w);
      ink = ink.map((v, i) => v + s.inkRgb[i] * w);
    }
    return { accent: accent.map(Math.round), ink: ink.map(Math.round) };
  }

  // ---------------------------------------------------------------------------
  // Transport
  // ---------------------------------------------------------------------------
  async function post(path, body) {
    const res = await fetch(path, { method: 'POST', body });
    if (!res.ok) throw new Error('POST ' + path + ' -> ' + res.status);
  }

  function energyAt(job, frame) {
    const env = job.energy;
    if (!env || env.length === 0) return 0.45;
    return env[Math.min(env.length - 1, Math.max(0, frame))];
  }

  function ampFor(energy, t, period) {
    const q = makeQuantizer(period);
    const slowBreath = 1 + 0.045 * Math.sin(t * q(TAU / 9.6));
    return BASE_AMP * (0.8 + 0.34 * energy) * slowBreath;
  }

  // ---------------------------------------------------------------------------
  // Job runners
  // ---------------------------------------------------------------------------
  async function runFrames(job, canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const plates = {};
    job.skyKeys.forEach((k, i) => {
      plates[k] = buildVideoPlate(k, job.seed + i * 97);
    });
    const period = job.loop ? job.durationSec : 0;
    const model = makeWaveModel(job, period);
    const total = job.frameCount;
    for (let f = 0; f < total; f++) {
      const t = f / job.fps;
      const weights = skyWeights(job, t);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(plates[weights[0].key], 0, 0);
      for (let i = 1; i < weights.length; i++) {
        ctx.globalAlpha = weights[i].w;
        ctx.drawImage(plates[weights[i].key], 0, 0);
      }
      ctx.globalAlpha = 1;
      const colors = blendedColors(weights);
      const energy = energyAt(job, f);
      drawVideoWave(ctx, model, t, energy, ampFor(energy, t, period), colors.accent, colors.ink);
      for (const { key, w } of weights) drawSkyLabel(ctx, key, labelAlpha(w), 0, 0);
      drawBottomRow(ctx, job, t, colors.ink, 0, 0);
      const img = ctx.getImageData(0, 0, W, H);
      await post('/frame/' + job.jobId + '?i=' + f, img.data);
    }
  }

  /** Long path: one transparent PNG per sky label, overlaid by ffmpeg with timed fades. */
  async function runLabels(job, canvas) {
    canvas.width = LABEL_BOX.w;
    canvas.height = LABEL_BOX.h;
    const ctx = canvas.getContext('2d');
    for (const key of job.skyKeys) {
      ctx.clearRect(0, 0, LABEL_BOX.w, LABEL_BOX.h);
      drawSkyLabel(ctx, key, 1, LABEL_BOX.x, LABEL_BOX.y);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      await post('/png/' + job.jobId + '?k=' + key, blob);
    }
  }

  async function runCycle(job, canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const sky = SKIES[job.skyKeys[0]];
    const plate = buildVideoPlate(job.skyKeys[0], job.seed);
    const period = job.cycleSec;
    const model = makeWaveModel(job, period);
    for (let f = 0; f < job.frameCount; f++) {
      const t = f / job.fps;
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(plate, 0, 0);
      const energy = energyAt(job, f);
      drawVideoWave(ctx, model, t, energy, ampFor(energy, t, period), sky.accentRgb, sky.inkRgb);
      const img = ctx.getImageData(0, 0, W, H);
      await post('/frame/' + job.jobId + '?i=' + f, img.data);
    }
  }

  async function runStrip(job, canvas) {
    const { x, y, w, h } = job.strip;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    for (let s = 0; s < job.frameCount; s++) {
      const t = s; // 1 fps
      ctx.clearRect(0, 0, w, h);
      const colors = blendedColors(stripWeights(job, t));
      drawBottomRow(ctx, job, t, colors.ink, x, y);
      const img = ctx.getImageData(0, 0, w, h);
      await post('/frame/' + job.jobId + '?i=' + s, img.data);
    }
  }

  /** Ink colour for the strip follows the long-path phase plan (xfade windows). */
  function stripWeights(job, t) {
    const plan = job.phasePlan;
    if (!plan || plan.length === 1) return [{ key: job.skyKeys[0], w: 1 }];
    for (let k = plan.length - 1; k >= 0; k--) {
      const p = plan[k];
      if (t < p.start) continue;
      if (k > 0 && t < p.start + p.fadeIn) {
        const w = (t - p.start) / p.fadeIn;
        return [{ key: plan[k - 1].key, w: 1 - w }, { key: p.key, w }];
      }
      return [{ key: p.key, w: 1 }];
    }
    return [{ key: plan[0].key, w: 1 }];
  }

  async function runThumbnail(job, canvas) {
    const TW = 1280;
    const TH = 720;
    canvas.width = TW;
    canvas.height = TH;
    const ctx = canvas.getContext('2d');
    const sky = SKIES[job.thumbSky];
    ctx.drawImage(paintCottonCanvas(TW, TH, sky, job.seed + 31), 0, 0);

    // Top-left: small mark + sone.audio
    drawDampedSineMark(ctx, 58 + 15, 58, 15, sky.ink, sky.accent, sky.rust);
    drawText(ctx, 'sone.audio', 58 + 30 + 14, 59, '400 20px ' + MONO, sky.ink, 0.82, 'left', 1);

    // Top-right: vermilion hanko seal
    drawHankoSeal(ctx, TW - 78, 78, 36, sky.rust, job.sealMode);

    // Title above the wave
    let size = 86;
    const maxW = TW - 260;
    while (size > 64 && measure(ctx, job.thumbTitle, '400 ' + size + 'px ' + SERIF) > maxW) size -= 2;
    drawText(ctx, job.thumbTitle, TW / 2, 246, '400 ' + size + 'px ' + SERIF, sky.ink, 0.96, 'center');

    // Paused-style capillary hero wave across the middle
    drawCapillaryHeroWave(ctx, TW, 92, 452, sky.accentRgb, sky.inkRgb, job.thumbWaveMode, 96, 1.08);

    // Bottom-left tags; bottom-right stays empty for YouTube's duration badge
    const tagFont = '400 22px ' + MONO;
    let x = 58;
    for (const tag of job.thumbTags) {
      drawText(ctx, tag, x, 664, tagFont, sky.inkMuted, 0.9, 'left', 0.5);
      x += measure(ctx, tag, tagFont, 0.5) + 30;
    }

    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await post('/png/' + job.jobId, blob);
  }

  async function main() {
    const job = window.__SONE_VISUAL_JOB__;
    await ensureFonts();
    const canvas = document.getElementById('c');
    canvas.width = W;
    canvas.height = H;
    if (job.kind === 'thumbnail') await runThumbnail(job, canvas);
    else if (job.kind === 'frames') await runFrames(job, canvas);
    else if (job.kind === 'cycle') await runCycle(job, canvas);
    else if (job.kind === 'strip') await runStrip(job, canvas);
    else if (job.kind === 'labels') await runLabels(job, canvas);
    else throw new Error('Unknown visual job kind ' + job.kind);
    await post('/job-done/' + job.jobId, 'ok');
    document.title = 'DONE';
  }

  main().catch(async (err) => {
    document.title = 'ERROR';
    try {
      await post('/job-error/' + window.__SONE_VISUAL_JOB__.jobId, String((err && err.stack) || err));
    } catch (e) {
      // orchestrator timeout reports it
    }
  });
})();
