import { execFile } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'og');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

mkdirSync(OUT_DIR, { recursive: true });

const RENDER_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Courier+Prime:wght@400&family=EB+Garamond:ital,wght@0,400;0,500;1,400&display=swap"
      rel="stylesheet"
    />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body { width: 1200px; height: 630px; overflow: hidden; background: #f1ede4; }
      canvas { display: block; width: 1200px; height: 630px; }
    </style>
  </head>
  <body>
    <canvas id="c" width="1200" height="630"></canvas>
    <script>
      const params = new URLSearchParams(location.search);
      const kind = params.get('kind') || 'four-skies';
      const skyId = params.get('sky') || 'dawn';
      const modeId = params.get('mode') || 'focus';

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

      const SKIES = {
        dawn: {
          base: '#E8DFE2',
          ink: '#252226',
          inkMuted: '#504952',
          accent: '#264B3E',
          accentRgb: [38, 75, 62],
          inkRgb: [37, 34, 38],
          rust: '#9E402E',
          fiberShadow: [64, 60, 74],
          convexBody: [236, 224, 226],
          glow: 'rgba(246, 198, 196, 0.52)',
          glow2: 'rgba(234, 196, 206, 0.24)',
          penumbra: 'rgba(84, 82, 108, 0.22)',
          lightX: 0.14,
          lightY: 0.04,
          shadowDx: 1.5,
          shadowDy: 1.2,
          body: 'dawn',
          label: 'Dawn',
        },
        day: {
          base: '#F1EDE4',
          ink: '#262420',
          inkMuted: '#5E5A52',
          accent: '#2A4B3A',
          accentRgb: [42, 75, 58],
          inkRgb: [38, 36, 32],
          rust: '#9E4428',
          fiberShadow: [52, 48, 42],
          convexBody: [235, 230, 220],
          glow: 'rgba(252, 245, 228, 0.52)',
          glow2: 'rgba(245, 236, 214, 0.22)',
          penumbra: 'rgba(96, 90, 80, 0.09)',
          lightX: 0.48,
          lightY: -0.1,
          shadowDx: 0.5,
          shadowDy: 1.1,
          body: 'sun',
          label: 'Daylight',
        },
        golden: {
          base: '#E6CFA8',
          ink: '#28211A',
          inkMuted: '#574736',
          accent: '#284A35',
          accentRgb: [40, 74, 53],
          inkRgb: [40, 33, 26],
          rust: '#8F351A',
          fiberShadow: [72, 50, 30],
          convexBody: [234, 212, 174],
          glow: 'rgba(246, 168, 68, 0.58)',
          glow2: 'rgba(238, 184, 104, 0.24)',
          penumbra: 'rgba(108, 72, 40, 0.24)',
          lightX: 0.86,
          lightY: 0.04,
          shadowDx: -1.5,
          shadowDy: 1.2,
          body: 'golden',
          label: 'Golden',
        },
        moonlit: {
          base: '#8C96A6',
          ink: '#16181D',
          inkMuted: '#2E3440',
          accent: '#183A2C',
          accentRgb: [20, 56, 42],
          inkRgb: [22, 24, 29],
          rust: '#8C3820',
          fiberShadow: [22, 28, 38],
          convexBody: [148, 158, 174],
          glow: 'rgba(214, 228, 248, 0.44)',
          glow2: 'rgba(182, 200, 228, 0.22)',
          penumbra: 'rgba(18, 24, 38, 0.34)',
          lightX: 0.22,
          lightY: 0.02,
          shadowDx: 1.4,
          shadowDy: 1.1,
          body: 'moon',
          label: 'Moonlit',
        },
      };

      const MODES = {
        pure: { name: 'Pure', cue: 'Sound without music', cycles: 0.45, beatCycles: 0.5, seed: 55, pips: 1 },
        relax: { name: 'Drift', cue: 'Slow down', cycles: 1.0, beatCycles: 0.9, seed: 101, pips: 2 },
        focus: { name: 'Steady', cue: 'Settle into focus', cycles: 2.35, beatCycles: 1.85, seed: 202, pips: 3 },
        'adhd-beta': { name: 'Pulse', cue: 'Find your rhythm', cycles: 3.15, beatCycles: 2.45, seed: 303, pips: 4 },
        'adhd-gamma': { name: 'Lucid', cue: 'Stay sharp', cycles: 4.5, beatCycles: 3.1, seed: 404, pips: 5 },
      };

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

      function paintFourSkiesPanels(ctx) {
        const order = [SKIES.dawn, SKIES.day, SKIES.golden, SKIES.moonlit];
        const stripW = 300;
        order.forEach((sky, idx) => {
          const panel = paintCottonCanvas(stripW, 630, sky, 4040 + idx * 97);
          ctx.drawImage(panel, idx * stripW, 0);
        });

        // Subtle atmospheric kiss across panel seams (just like original Four Skies!)
        const blend = ctx.createLinearGradient(0, 0, 1200, 0);
        blend.addColorStop(0.22, 'rgba(238,220,195,0)');
        blend.addColorStop(0.25, 'rgba(240,229,212,0.22)');
        blend.addColorStop(0.28, 'rgba(241,237,228,0)');
        blend.addColorStop(0.47, 'rgba(241,237,228,0)');
        blend.addColorStop(0.5, 'rgba(238,227,208,0.22)');
        blend.addColorStop(0.53, 'rgba(235,218,193,0)');
        blend.addColorStop(0.72, 'rgba(235,218,193,0)');
        blend.addColorStop(0.75, 'rgba(182,184,180,0.26)');
        blend.addColorStop(0.78, 'rgba(140,150,166,0)');
        ctx.fillStyle = blend;
        ctx.fillRect(0, 0, 1200, 630);
      }

      /**
       * Draws a vertical hairline panel divider at x = bx that gracefully fades
       * to zero right where the primary sine wave punches through at yHit, then
       * re-emerges cleanly on the far side.
       */
      function drawPunchThroughDivider(ctx, bx, yHit) {
        const topY = 44;
        const botY = 586;
        const gapHalf = 14;
        const fadeLen = 36;
        const lineColor = 'rgba(38, 36, 32, 0.22)';

        const upperEnd = Math.max(topY + 12, yHit - gapHalf);
        const upperFadeStart = Math.max(topY, upperEnd - fadeLen);
        const lowerStart = Math.min(botY - 12, yHit + gapHalf);
        const lowerFadeEnd = Math.min(botY, lowerStart + fadeLen);

        ctx.save();
        ctx.lineWidth = 1;

        // Upper segment (fades in from top edge -> crisp hairline -> fades away before wave punch-through)
        const gTop = ctx.createLinearGradient(0, topY, 0, upperEnd);
        gTop.addColorStop(0, 'rgba(38, 36, 32, 0)');
        gTop.addColorStop(0.12, lineColor);
        const upperFadeFrac = Math.max(0.15, Math.min(0.95, (upperFadeStart - topY) / Math.max(1, upperEnd - topY)));
        gTop.addColorStop(upperFadeFrac, lineColor);
        gTop.addColorStop(1, 'rgba(38, 36, 32, 0)');
        ctx.strokeStyle = gTop;
        ctx.beginPath();
        ctx.moveTo(bx + 0.5, topY);
        ctx.lineTo(bx + 0.5, upperEnd);
        ctx.stroke();

        // Lower segment (fades back in below wave punch-through -> crisp hairline -> fades out at bottom)
        const gBot = ctx.createLinearGradient(0, lowerStart, 0, botY);
        gBot.addColorStop(0, 'rgba(38, 36, 32, 0)');
        const lowerFadeFrac = Math.max(0.05, Math.min(0.85, (lowerFadeEnd - lowerStart) / Math.max(1, botY - lowerStart)));
        gBot.addColorStop(lowerFadeFrac, lineColor);
        gBot.addColorStop(0.88, lineColor);
        gBot.addColorStop(1, 'rgba(38, 36, 32, 0)');
        ctx.strokeStyle = gBot;
        ctx.beginPath();
        ctx.moveTo(bx + 0.5, lowerStart);
        ctx.lineTo(bx + 0.5, botY);
        ctx.stroke();

        ctx.restore();
      }

      function drawDampedSineMark(ctx, cx, cy, r, ink, accent, rust = '#9E4428') {
        const s = r / 14.5;
        ctx.save();
        ctx.globalCompositeOperation = 'multiply';
        ctx.translate(cx - 18 * s, cy - 18 * s);
        ctx.scale(s, s);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // 1. Outer faint timepiece circle
        ctx.beginPath();
        ctx.arc(18, 18, 14.5, 0, Math.PI * 2);
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 0.8;
        ctx.stroke();

        // 2. Inner dotted alignment ring
        ctx.beginPath();
        ctx.arc(18, 18, 12.2, 0, Math.PI * 2);
        ctx.setLineDash([1.15, 2.25]);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.34;
        ctx.lineWidth = 0.68;
        ctx.stroke();
        ctx.setLineDash([]);

        // 3. Vermilion 12-o'clock origin bead
        ctx.beginPath();
        ctx.arc(18, 3.5, 1.28, 0, Math.PI * 2);
        ctx.fillStyle = rust;
        ctx.globalAlpha = 0.9;
        ctx.fill();

        // 4. Secondary harmonic ghost sine wave
        ctx.beginPath();
        ctx.moveTo(4.4, 18);
        ctx.bezierCurveTo(9.2, 14.0, 13.4, 14.0, 18.0, 18);
        ctx.bezierCurveTo(22.4, 21.6, 26.8, 21.6, 31.6, 18);
        ctx.strokeStyle = accent;
        ctx.globalAlpha = 0.30;
        ctx.lineWidth = 0.75;
        ctx.stroke();

        // 5. Primary damped capillary sine wave (soft capillary soak + crisp ink core)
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
        if (modeKey === 'pure') {
          return (Math.sin(u * Math.PI) * 0.24 + Math.sin(u * Math.PI * 2.0) * 0.08) * taper;
        }
        if (modeKey === 'relax') {
          return Math.sin(u * Math.PI) * 0.86 * taper + Math.sin(u * Math.PI * 2.2) * 0.14 * taper;
        }
        if (modeKey === 'four-skies') {
          // Exact expressive hero wave contour from original Four Skies (hits each boundary at a distinct height!)
          const beatEnv = 0.56 + 0.44 * Math.cos(u * 2.15 * Math.PI - 0.55);
          return Math.sin(u * 3.1 * Math.PI * 2 - 0.35) * beatEnv * taper;
        }
        const beatEnv = 0.58 + 0.42 * Math.cos(u * m.beatCycles * Math.PI - 0.55);
        return Math.sin(u * m.cycles * Math.PI * 2 - 0.35) * beatEnv * taper;
      }

      function drawCapillaryHeroWave(ctx, yCenter, accentRgb, inkRgb, modeKey, amp = 78) {
        const samples = 240;
        const padX = 88;
        const innerW = 1200 - padX * 2;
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
        const [iR, iG, iB] = inkRgb;
        const mix = (t) =>
          Math.round(iR + (aR - iR) * t) + ', ' + Math.round(iG + (aG - iG) * t) + ', ' + Math.round(iB + (aB - iB) * t);

        const layers = [
          { blur: 22, width: 34, alpha: 0.08, t: 0.42, pts: primary },
          { blur: 12, width: 19, alpha: 0.12, t: 0.58, pts: primary },
          { blur: 4.5, width: 7.5, alpha: 0.13, t: 0.8, pts: secondary },
          { blur: 5.0, width: 10.5, alpha: 0.17, t: 0.74, pts: primary },
          { blur: 1.8, width: 3.4, alpha: 0.36, t: 0.92, pts: primary },
        ];

        for (const l of layers) {
          ctx.filter = 'blur(' + l.blur + 'px)';
          ctx.strokeStyle = 'rgba(' + mix(l.t) + ', ' + l.alpha + ')';
          ctx.lineWidth = l.width;
          trace(l.pts);
          ctx.stroke();
        }
        ctx.filter = 'blur(0.7px)';
        ctx.strokeStyle = 'rgba(' + aR + ', ' + aG + ', ' + aB + ', 0.46)';
        ctx.lineWidth = 1.75;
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

        // Soft paper-ink soak behind woodblock rim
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

        // Crisp carved slightly broken outer ring
        ctx.globalAlpha = 0.78;
        ctx.lineWidth = 2.15;
        ctx.stroke();

        // Inner etched wave signature specific to the mode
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

        // Duration pips underneath etched wave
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

      function drawSkyGlyph(ctx, cx, cy, bodyKind, color, scale = 2.35) {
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
          const p = new Path2D('M 8 2.8 A 5.2 5.2 0 0 0 8 13.2 A 2.8 5.2 0 0 1 8 2.8 Z');
          ctx.stroke(p);
        } else if (bodyKind === 'dawn') {
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(1.5, 12.1);
          ctx.lineTo(14.5, 12.1);
          ctx.stroke();

          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(8, 12.1, 3.1, Math.PI, 0, false);
          ctx.stroke();

          const rays = [
            [8, 7.0, 8, 3.9],
            [5.0, 8.1, 3.3, 5.8],
            [11.0, 8.1, 12.7, 5.8],
            [3.3, 10.2, 1.7, 9.4],
            [12.7, 10.2, 14.3, 9.4],
          ];
          for (const [x1, y1, x2, y2] of rays) {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
          }
        } else if (bodyKind === 'golden') {
          ctx.lineWidth = 1.15;
          ctx.stroke(new Path2D('M 4.2 9.4 A 4.0 4.0 0 1 1 11.8 9.4'));

          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(1.5, 9.4);
          ctx.lineTo(14.5, 9.4);
          ctx.stroke();

          ctx.save();
          ctx.globalAlpha = 0.78 * 0.82;
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(3.1, 11.8);
          ctx.lineTo(12.9, 11.8);
          ctx.stroke();

          ctx.globalAlpha = 0.78 * 0.58;
          ctx.lineWidth = 0.98;
          ctx.beginPath();
          ctx.moveTo(5.0, 14.1);
          ctx.lineTo(11.0, 14.1);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(8, 8, 2.8, 0, Math.PI * 2);
          ctx.stroke();

          const angles = [0, 45, 90, 135, 180, 225, 270, 315];
          for (const deg of angles) {
            const rad = (deg * Math.PI) / 180;
            ctx.beginPath();
            ctx.moveTo(8 + Math.cos(rad) * 4.8, 8 + Math.sin(rad) * 4.8);
            ctx.lineTo(8 + Math.cos(rad) * 6.65, 8 + Math.sin(rad) * 6.65);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      async function render() {
        await Promise.all([
          document.fonts.load('400 84px "EB Garamond"'),
          document.fonts.load('italic 400 28px "EB Garamond"'),
          document.fonts.load('400 18px "Courier Prime"'),
          document.fonts.ready,
        ]).catch(() => {});

        const canvas = document.getElementById('c');
        const ctx = canvas.getContext('2d');

        if (kind === 'four-skies') {
          paintFourSkiesPanels(ctx);

          const waveCenterY = 386;
          const waveAmp = 78;
          const padX = 88;
          const innerW = 1200 - padX * 2;

          // Draw vertical hairline dividers that fade out where the darker sine wave punches through!
          for (const bx of [300, 600, 900]) {
            const u = (bx - padX) / innerW;
            const yHit = waveCenterY - sampleModeWave('four-skies', u) * waveAmp;
            drawPunchThroughDivider(ctx, bx, yHit);
          }

          // Larger, clearly visible circadian glyphs across all 4 skies
          const glyphSpecs = [
            { x: 150, body: 'dawn', color: SKIES.dawn.inkMuted },
            { x: 450, body: 'sun', color: SKIES.day.inkMuted },
            { x: 750, body: 'golden', color: SKIES.golden.inkMuted },
            { x: 1050, body: 'moon', color: SKIES.moonlit.ink },
          ];
          for (const g of glyphSpecs) {
            drawSkyGlyph(ctx, g.x, 86, g.body, g.color, 2.35);
          }

          // Shifted Sone circular emblem & wordmark down comfortably below enlarged sky glyphs
          drawDampedSineMark(ctx, 518, 206, 33, '#22211E', '#244535', '#9E4428');
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.fillStyle = '#22211E';
          ctx.font = '400 86px "EB Garamond", Georgia, serif';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText('Sone', 574, 206);
          ctx.restore();

          // Unbroken capillary ink-bleed sine wave punching cleanly across all four skies
          drawCapillaryHeroWave(ctx, waveCenterY, [34, 66, 50], [32, 32, 30], 'four-skies', waveAmp);

          // Quiet editorial colophon at bottom
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.fillStyle = 'rgba(34, 33, 30, 0.76)';
          ctx.font = 'italic 400 28px "EB Garamond", Georgia, serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Generative focus audio & binaural calm', 600, 546);
          ctx.restore();

          // Marginally larger, clearly legible vermilion Hanko chop seal
          drawHankoSeal(ctx, 1110, 536, 36, '#8C3820', 'focus');
        } else {
          // Individual Sky x Mode Moment Card — diagonal flow: sky glyph top-left -> wave center -> stamp bottom-right
          const sky = SKIES[skyId] || SKIES.dawn;
          const mode = MODES[modeId] || MODES.focus;
          const baseCanvas = paintCottonCanvas(1200, 630, sky, 7070 + sky.label.length * 97 + mode.seed);
          ctx.drawImage(baseCanvas, 0, 0);

          // Enlarged circadian sky glyph top-LEFT (diagonal balance with Hanko stamp bottom-right!)
          drawSkyGlyph(ctx, 94, 84, sky.body, sky.inkMuted, 2.5);

          // Centered Sone circular emblem & wordmark
          drawDampedSineMark(ctx, 520, 158, 32, sky.ink, sky.accent, sky.rust);
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.fillStyle = sky.ink;
          ctx.font = '400 84px "EB Garamond", Georgia, serif';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText('Sone', 576, 158);
          ctx.restore();

          // Mode-specific capillary ink-bleed hero sine wave
          drawCapillaryHeroWave(ctx, 362, sky.accentRgb, sky.inkRgb, modeId, 82);

          // Universal tagline (pure print, zero CTA clutter)
          ctx.save();
          ctx.globalCompositeOperation = 'multiply';
          ctx.fillStyle = sky.inkMuted;
          ctx.font = 'italic 400 28px "EB Garamond", Georgia, serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Generative focus audio & binaural calm', 600, 538);
          ctx.restore();

          // Larger Hanko chop seal bottom-RIGHT etched with this mode's wave signature
          drawHankoSeal(ctx, 1104, 534, 40, sky.rust, modeId);
        }
      }

      render();
    </script>
  </body>
</html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(RENDER_HTML);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

async function capture(query, outFilename) {
  const outPath = path.join(OUT_DIR, outFilename);
  const rawPath = outFilename.endsWith('.jpg') ? `${outPath}.png` : outPath;
  await execFileAsync(CHROME, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--window-size=1200,630',
    '--virtual-time-budget=5000',
    `--screenshot=${rawPath}`,
    `http://127.0.0.1:${port}/?${query}`,
  ]);
  if (outFilename.endsWith('.jpg')) {
    await execFileAsync('sips', [
      '-s',
      'format',
      'jpeg',
      '-s',
      'formatOptions',
      '92',
      rawPath,
      '--out',
      outPath,
    ]);
    rmSync(rawPath, { force: true });
  }
  console.log('Generated:', outFilename);
}

try {
  const jobs = [['kind=four-skies', 'four-skies.png']];
  const skies = ['dawn', 'day', 'golden', 'moonlit'];
  const modes = ['pure', 'relax', 'focus', 'adhd-beta', 'adhd-gamma'];
  for (const sky of skies) {
    for (const mode of modes) {
      jobs.push([`kind=moment&sky=${sky}&mode=${mode}`, `${sky}-${mode}.jpg`]);
    }
  }

  // Run 4 captures concurrently (~8s total for all 17 cards)
  const concurrency = 4;
  for (let i = 0; i < jobs.length; i += concurrency) {
    await Promise.all(jobs.slice(i, i + concurrency).map(([q, f]) => capture(q, f)));
  }
} finally {
  server.close();
}
