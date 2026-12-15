#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const macosDir = path.resolve(__dirname, '..');
const resourcesDir = path.join(macosDir, 'Resources');
const fontsDir = path.join(macosDir, '..', 'public', 'fonts');
const buildDir = path.join(macosDir, '.build');
const png2x = path.join(buildDir, 'dmg-bg@2x.png');
const png1x = path.join(buildDir, 'dmg-bg@1x.png');
const tiffOut = path.join(resourcesDir, 'dmg-bg.tiff');
const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(resourcesDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

// 640x400 logical points (@2x = 1280x800 pixels) Acoustic Print Four-Skies DMG Backdrop:
// Four stark circadian cotton-paper quadrants matching Sone's canonical celestial palette:
//   [0..25%] Dawn (#E8DFE2) | [25..50%] Daylight (#F1EDE4) | [50..75%] Golden (#E6CFA8) | [75..100%] Moonlit (#7E8898)
// Circular woodblock icon seats sit dead-center on the Dawn|Daylight (25%) and Dusk|Moonlit (75%) boundaries.
const html = `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <style>
    @font-face {
      font-family: 'EB Garamond';
      src: url('/fonts/EBGaramond.ttf') format('truetype');
      font-weight: 400 700;
      font-style: normal;
    }
    @font-face {
      font-family: 'Courier Prime';
      src: url('/fonts/CourierPrime-Regular.ttf') format('truetype');
      font-weight: 400;
      font-style: normal;
    }
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 1280px;
      height: 800px;
      overflow: hidden;
      background: #F1EDE4;
    }
    canvas {
      display: block;
      width: 1280px;
      height: 800px;
    }
  </style>
</head>
<body>
  <canvas id="c" width="1280" height="800"></canvas>
  <script>
    const c = document.getElementById('c');
    const ctx = c.getContext('2d');
    const W = 1280;
    const H = 800;
    const Q = W / 4; // 320px per sky panel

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

    function drawRoundedPill(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    async function render() {
      await document.fonts.ready;

      // 1. Four stark circadian sky panels (synced 1:1 with src/lighting/celestial.ts)
      const panels = [
        { base: '#E8DFE2', glow: 'rgba(246, 198, 196, 0.36)', gx: Q * 0.45, gy: 120 }, // Dawn (Rose Mist)
        { base: '#F1EDE4', glow: 'rgba(255, 251, 240, 0.40)', gx: Q * 1.50, gy: 110 }, // Daylight
        { base: '#E6CFA8', glow: 'rgba(246, 168, 68, 0.36)', gx: Q * 2.55, gy: 140 }, // Golden (Burnished Ochre)
        { base: '#7E8898', glow: 'rgba(214, 228, 246, 0.18)', gx: Q * 3.55, gy: 130 }, // Moonlit
      ];

      panels.forEach((p, idx) => {
        const x0 = idx * Q;
        ctx.fillStyle = p.base;
        ctx.fillRect(x0, 0, Q, H);

        ctx.save();
        ctx.beginPath();
        ctx.rect(x0, 0, Q, H);
        ctx.clip();
        const rad = ctx.createRadialGradient(p.gx, p.gy, 10, p.gx, p.gy, 420);
        rad.addColorStop(0, p.glow);
        rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = rad;
        ctx.fillRect(x0, 0, Q, H);
        ctx.restore();
      });

      // Crisp editorial boundary hairlines at 25%, 50%, 75%
      for (const bx of [Q, Q * 2, Q * 3]) {
        ctx.fillStyle = 'rgba(38, 36, 32, 0.14)';
        ctx.fillRect(bx - 0.75, 0, 1.5, H);
      }

      // 2. Unified tactile cotton rag mineral grain & deckle fibers across all 4 panels
      const rand = mulberry32(42901);
      for (let i = 0; i < 10000; i++) {
        ctx.fillStyle = i % 3 === 0
          ? 'rgba(252, 249, 240, 0.085)'
          : 'rgba(38, 36, 32, 0.044)';
        ctx.fillRect(rand() * W, rand() * H, 2.0, 2.0);
      }
      ctx.lineCap = 'round';
      for (let i = 0; i < 860; i++) {
        const x0 = rand() * W;
        const y0 = rand() * H;
        const len = 8 + rand() * 20;
        const ang = rand() * Math.PI * 2;
        const curve = (rand() - 0.5) * len * 0.8;
        const x1 = x0 + Math.cos(ang) * len;
        const y1 = y0 + Math.sin(ang) * len;
        const cx = (x0 + x1) * 0.5 - Math.sin(ang) * curve;
        const cy = (y0 + y1) * 0.5 + Math.cos(ang) * curve;
        ctx.strokeStyle = 'rgba(38, 34, 30, ' + (0.032 + rand() * 0.045).toFixed(3) + ')';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(cx, cy, x1, y1);
        ctx.stroke();
      }

      // 3. Top Editorial Header: "Sone" + subtle cue + tapered hairline rule
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.fillStyle = 'rgba(38, 36, 32, 0.92)';
      ctx.font = '400 68px "EB Garamond", Georgia, serif';
      ctx.fillText('Sone', W * 0.5, 92);

      ctx.fillStyle = 'rgba(38, 36, 32, 0.58)';
      ctx.font = '400 18px "Courier Prime", "Courier New", monospace';
      ctx.fillText('DRAG TO APPLICATIONS TO INSTALL', W * 0.5, 148);

      const topRule = ctx.createLinearGradient(160, 0, W - 160, 0);
      topRule.addColorStop(0, 'rgba(38, 36, 32, 0)');
      topRule.addColorStop(0.20, 'rgba(38, 36, 32, 0.22)');
      topRule.addColorStop(0.80, 'rgba(38, 36, 32, 0.22)');
      topRule.addColorStop(1, 'rgba(38, 36, 32, 0)');
      ctx.fillStyle = topRule;
      ctx.fillRect(160, 190, W - 320, 1.8);

      // 4. Concentric woodblock icon seats centered DEAD-ON the Dawn|Daylight (320) & Dusk|Moonlit (960) boundaries
      const seatY = 424; // 212pt @1x — matches Finder icon center {160, 212} / {480, 212} exactly!
      const leftSeat = { x: Q, y: seatY };       // 320px@2x == 160pt
      const rightSeat = { x: Q * 3, y: seatY };  // 960px@2x == 480pt

      for (const seat of [leftSeat, rightSeat]) {
        ctx.strokeStyle = 'rgba(38, 36, 32, 0.18)';
        ctx.lineWidth = 2.0;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(seat.x, seat.y, 134, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(42, 75, 58, 0.24)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 9]);
        ctx.beginPath();
        ctx.arc(seat.x, seat.y, 118, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Vermilion 12-o'clock bead on the left Sone seat
      ctx.fillStyle = 'rgba(158, 68, 40, 0.88)';
      ctx.beginPath();
      ctx.arc(leftSeat.x, leftSeat.y - 134, 5.5, 0, Math.PI * 2);
      ctx.fill();

      // 5. Center dual-strand capillary wave-arrow gliding across Daylight | Golden midline
      const ax0 = 496;
      const ax1 = 780;
      const ay = seatY;

      function drawWaveArrow(strokeStyle, lineWidth, amp, phaseOffset) {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const steps = 96;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = ax0 + (ax1 - ax0) * u;
          const env = Math.pow(Math.sin(u * Math.PI), 1.3);
          const y = ay + Math.sin(u * Math.PI * 3.0 + phaseOffset) * amp * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      drawWaveArrow('rgba(42, 75, 58, 0.18)', 2.2, 12, 1.2);
      drawWaveArrow('rgba(42, 75, 58, 0.14)', 7.0, 20, 0);
      drawWaveArrow('rgba(42, 75, 58, 0.88)', 2.8, 20, 0);

      // Delicate hand-inked arrowhead
      ctx.strokeStyle = 'rgba(42, 75, 58, 0.90)';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(ax1 - 18, ay - 13);
      ctx.lineTo(ax1 + 2, ay);
      ctx.lineTo(ax1 - 18, ay + 13);
      ctx.stroke();

      // 6. Four Wordless Circadian Celestial Glyphs along bottom (Dawn -> Daylight -> Golden -> Moonlit)
      function drawSunGlyph(cx, cy, style) {
        ctx.save();
        ctx.translate(cx - 16, cy - 16);
        ctx.scale(2.0, 2.0);
        ctx.strokeStyle = 'rgba(38, 36, 32, 0.62)';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (style === 'dawn') {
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
        } else if (style === 'dusk') {
          ctx.lineWidth = 1.15;
          ctx.stroke(new Path2D('M 4.2 9.4 A 4.0 4.0 0 1 1 11.8 9.4'));

          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(1.5, 9.4);
          ctx.lineTo(14.5, 9.4);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(38, 36, 32, 0.51)';
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(3.1, 11.8);
          ctx.lineTo(12.9, 11.8);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(38, 36, 32, 0.36)';
          ctx.lineWidth = 0.98;
          ctx.beginPath();
          ctx.moveTo(5.0, 14.1);
          ctx.lineTo(11.0, 14.1);
          ctx.stroke();
        } else {
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.arc(8, 8, 2.8, 0, Math.PI * 2);
          ctx.stroke();

          for (let i = 0; i < 8; i++) {
            const a = (i * Math.PI) / 4;
            ctx.beginPath();
            ctx.moveTo(8 + Math.cos(a) * 4.8, 8 + Math.sin(a) * 4.8);
            ctx.lineTo(8 + Math.cos(a) * 6.65, 8 + Math.sin(a) * 6.65);
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      function drawMoonGlyph(cx, cy) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-0.30);
        ctx.strokeStyle = 'rgba(17, 19, 24, 0.78)';
        ctx.lineWidth = 2.1;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const r = 10.6;
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, true);
        ctx.quadraticCurveTo(-r * 0.56, 0, 0, -r);
        ctx.stroke();
        ctx.restore();
      }

      const glyphY = H - 64;
      drawSunGlyph(Q * 0.5, glyphY, 'dawn');
      drawSunGlyph(Q * 1.5, glyphY, 'noon');
      drawSunGlyph(Q * 2.5, glyphY, 'dusk');
      drawMoonGlyph(Q * 3.5, glyphY);

      ctx.restore();

      // 7. Subtle neutral cotton label plates below both icon seats so Finder's Sone.app / Applications
      //    labels stay cleanly legible across the split sky seam in both macOS Light & Dark Mode.
      const labelY = seatY + 146;
      const plates = [
        { cx: leftSeat.x, w: 168 },
        { cx: rightSeat.x, w: 204 },
      ];
      for (const plate of plates) {
        ctx.save();
        ctx.fillStyle = 'rgba(241, 237, 228, 0.58)';
        ctx.strokeStyle = 'rgba(38, 36, 32, 0.14)';
        ctx.lineWidth = 1.4;
        drawRoundedPill(plate.cx - plate.w / 2, labelY, plate.w, 40, 10);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      document.title = 'DONE';
    }

    render();
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.url?.startsWith('/fonts/')) {
    const file = path.basename(req.url);
    const full = path.join(fontsDir, file);
    if (fs.existsSync(full)) {
      res.writeHead(200, { 'Content-Type': 'font/ttf' });
      fs.createReadStream(full).pipe(res);
      return;
    }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

try {
  await execFileAsync(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--window-size=1280,800',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=2500',
    `--screenshot=${png2x}`,
    `http://127.0.0.1:${port}/`,
  ]);
} finally {
  server.close();
}

await execFileAsync('sips', ['-z', '400', '640', png2x, '--out', png1x]);
await execFileAsync('tiffutil', ['-cathidpicheck', png1x, png2x, '-out', tiffOut]);

console.log(`Generated Four-Skies DMG backdrop: ${tiffOut}`);
