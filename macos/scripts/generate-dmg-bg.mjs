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
const buildDir = path.join(macosDir, '.build');
const png2x = path.join(buildDir, 'dmg-bg@2x.png');
const png1x = path.join(buildDir, 'dmg-bg@1x.png');
const tiffOut = path.join(resourcesDir, 'dmg-bg.tiff');
const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(resourcesDir, { recursive: true });
fs.mkdirSync(buildDir, { recursive: true });

// 640x400 logical points (@2x = 1280x800 pixels) Acoustic Print Four-Skies DMG Backdrop:
// Smoothly sweeps Dawn (#E9D8BE) -> Daylight (#F1EDE4) -> Golden (#EBDAC1) -> Moonlit (#8C96A6)
// on tactile cotton rag paper with subtle celestial icons, wordmark, faint circular icon seats
// at (175, 215) and (465, 215), and a delicate capillary wave-arrow gliding Sone -> Applications.
const html = `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <style>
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

    // 1. Four Circadian Skies continuous horizontal wash (Dawn -> Daylight -> Golden -> Moonlit)
    const skyGrad = ctx.createLinearGradient(0, 0, W, 0);
    skyGrad.addColorStop(0.00, '#E9D8BE'); // Dawn
    skyGrad.addColorStop(0.24, '#EEDFC6'); // Dawn -> Morning
    skyGrad.addColorStop(0.42, '#F1EDE4'); // Daylight Zenith
    skyGrad.addColorStop(0.60, '#EEDEC4'); // Afternoon -> Golden
    skyGrad.addColorStop(0.74, '#EBDAC1'); // Golden Hour
    skyGrad.addColorStop(0.86, '#B8B7B8'); // Dusk Twilight Crossover
    skyGrad.addColorStop(1.00, '#8C96A6'); // Moonlit Slate
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle sunlit upper-left bloom & cool moonlit upper-right veil
    const sunBloom = ctx.createRadialGradient(340, 120, 20, 340, 160, 620);
    sunBloom.addColorStop(0, 'rgba(255, 246, 224, 0.42)');
    sunBloom.addColorStop(1, 'rgba(255, 246, 224, 0)');
    ctx.fillStyle = sunBloom;
    ctx.fillRect(0, 0, W, H);

    const moonVeil = ctx.createRadialGradient(1120, 130, 10, 1100, 160, 520);
    moonVeil.addColorStop(0, 'rgba(214, 228, 246, 0.22)');
    moonVeil.addColorStop(1, 'rgba(214, 228, 246, 0)');
    ctx.fillStyle = moonVeil;
    ctx.fillRect(0, 0, W, H);

    // Subtle vertical sky division hairlines (very faint editorial columns for the 4 skies)
    const colXs = [W * 0.25, W * 0.5, W * 0.75];
    for (const x of colXs) {
      const ruleGrad = ctx.createLinearGradient(0, 48, 0, H - 48);
      ruleGrad.addColorStop(0, 'rgba(38, 36, 32, 0)');
      ruleGrad.addColorStop(0.18, 'rgba(38, 36, 32, 0.065)');
      ruleGrad.addColorStop(0.82, 'rgba(38, 36, 32, 0.065)');
      ruleGrad.addColorStop(1, 'rgba(38, 36, 32, 0)');
      ctx.strokeStyle = ruleGrad;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x, 48);
      ctx.lineTo(x, H - 48);
      ctx.stroke();
    }

    // 2. Tactile cotton rag mineral grain & deckle fibers
    const rand = mulberry32(42901);
    for (let i = 0; i < 9500; i++) {
      ctx.fillStyle = i % 3 === 0
        ? 'rgba(252, 249, 240, 0.085)'
        : 'rgba(38, 36, 32, 0.042)';
      ctx.fillRect(rand() * W, rand() * H, 2.0, 2.0);
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 820; i++) {
      const x0 = rand() * W;
      const y0 = rand() * H;
      const len = 8 + rand() * 20;
      const ang = rand() * Math.PI * 2;
      const curve = (rand() - 0.5) * len * 0.8;
      const x1 = x0 + Math.cos(ang) * len;
      const y1 = y0 + Math.sin(ang) * len;
      const cx = (x0 + x1) * 0.5 - Math.sin(ang) * curve;
      const cy = (y0 + y1) * 0.5 + Math.cos(ang) * curve;
      ctx.strokeStyle = 'rgba(42, 38, 34, ' + (0.032 + rand() * 0.045).toFixed(3) + ')';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    }

    // 3. Top Editorial Header: "Sone" + tapered hairline rule
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = 'rgba(38, 36, 32, 0.90)';
    ctx.font = '400 62px "Baskerville", Georgia, "Times New Roman", serif';
    ctx.fillText('Sone', W * 0.5, 98);

    ctx.fillStyle = 'rgba(38, 36, 32, 0.54)';
    ctx.font = '400 18px Menlo, Monaco, "Courier New", monospace';
    ctx.fillText('DRAG TO APPLICATIONS TO INSTALL', W * 0.5, 152);

    // Tapered horizontal editorial hairline rule
    const topRule = ctx.createLinearGradient(180, 0, W - 180, 0);
    topRule.addColorStop(0, 'rgba(38, 36, 32, 0)');
    topRule.addColorStop(0.22, 'rgba(38, 36, 32, 0.22)');
    topRule.addColorStop(0.78, 'rgba(38, 36, 32, 0.22)');
    topRule.addColorStop(1, 'rgba(38, 36, 32, 0)');
    ctx.fillStyle = topRule;
    ctx.fillRect(180, 194, W - 360, 1.8);

    // 4. Subtle circular alignment guides centered under Finder icons
    // Logical Finder coords: Sone.app at (175, 222) -> 2x (350, 444), Applications at (465, 222) -> 2x (930, 444)
    const leftSeat = { x: 350, y: 428 };
    const rightSeat = { x: 930, y: 428 };

    for (const seat of [leftSeat, rightSeat]) {
      ctx.strokeStyle = 'rgba(38, 36, 32, 0.14)';
      ctx.lineWidth = 2.0;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(seat.x, seat.y, 134, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(42, 75, 58, 0.20)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 9]);
      ctx.beginPath();
      ctx.arc(seat.x, seat.y, 118, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Vermilion 12-o'clock bead on the left Sone seat
    ctx.fillStyle = 'rgba(158, 68, 40, 0.85)';
    ctx.beginPath();
    ctx.arc(leftSeat.x, leftSeat.y - 134, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // 5. Center capillary wave-arrow gliding Sone.app -> Applications
    const ax0 = 516;
    const ax1 = 758;
    const ay = 428;

    function drawWaveArrow(strokeStyle, lineWidth, amp, phaseOffset) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      const steps = 90;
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

    // Secondary ghost wave + primary pine capillary ink wave
    drawWaveArrow('rgba(42, 75, 58, 0.18)', 2.2, 12, 1.2);
    drawWaveArrow('rgba(42, 75, 58, 0.14)', 7.0, 20, 0);
    drawWaveArrow('rgba(42, 75, 58, 0.86)', 2.8, 20, 0);

    // Delicate hand-inked arrowhead at right end
    ctx.strokeStyle = 'rgba(42, 75, 58, 0.88)';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(ax1 - 18, ay - 13);
    ctx.lineTo(ax1 + 2, ay);
    ctx.lineTo(ax1 - 18, ay + 13);
    ctx.stroke();

    // 6. Quiet Bottom Four-Skies Strip Labels + Delicate Celestial Glyphs
    const botRule = ctx.createLinearGradient(140, 0, W - 140, 0);
    botRule.addColorStop(0, 'rgba(38, 36, 32, 0)');
    botRule.addColorStop(0.18, 'rgba(38, 36, 32, 0.16)');
    botRule.addColorStop(0.82, 'rgba(38, 36, 32, 0.16)');
    botRule.addColorStop(1, 'rgba(38, 36, 32, 0)');
    ctx.fillStyle = botRule;
    ctx.fillRect(140, H - 102, W - 280, 1.5);

    function drawMiniSun(cx, cy, lowHorizon) {
      ctx.save();
      ctx.strokeStyle = 'rgba(38, 36, 32, 0.58)';
      ctx.lineWidth = 1.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        if (lowHorizon && (i === 1 || i === 2 || i === 3)) continue;
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 6.8, cy + Math.sin(a) * 6.8);
        ctx.lineTo(cx + Math.cos(a) * 9.8, cy + Math.sin(a) * 9.8);
        ctx.stroke();
      }
      if (lowHorizon) {
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy + 6.5);
        ctx.quadraticCurveTo(cx, cy + 3.2, cx + 10, cy + 6.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawMiniMoon(cx, cy) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-0.28);
      ctx.strokeStyle = 'rgba(22, 24, 29, 0.68)';
      ctx.lineWidth = 1.65;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const r = 7.6;
      ctx.beginPath();
      ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, true);
      ctx.quadraticCurveTo(-r * 0.56, 0, 0, -r);
      ctx.stroke();
      ctx.restore();
    }

    const skies = [
      { label: 'DAWN', x: W * 0.125, kind: 'horizon' },
      { label: 'DAYLIGHT', x: W * 0.375, kind: 'sun' },
      { label: 'GOLDEN', x: W * 0.625, kind: 'horizon' },
      { label: 'MOONLIT', x: W * 0.875, kind: 'moon' },
    ];

    ctx.font = '400 17px Menlo, Monaco, "Courier New", monospace';
    ctx.textAlign = 'left';
    for (const sky of skies) {
      const textW = ctx.measureText(sky.label).width;
      const totalW = 24 + textW;
      const startX = sky.x - totalW * 0.5;
      const cy = H - 56;
      if (sky.kind === 'moon') {
        drawMiniMoon(startX + 8, cy);
      } else {
        drawMiniSun(startX + 8, cy, sky.kind === 'horizon');
      }
      ctx.fillStyle = sky.kind === 'moon' ? 'rgba(22, 24, 29, 0.70)' : 'rgba(38, 36, 32, 0.58)';
      ctx.fillText(sky.label, startX + 24, cy + 1);
    }

    ctx.restore();
    document.title = 'DONE';
  </script>
</body>
</html>`;

const server = http.createServer((req, res) => {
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
    `--screenshot=${png2x}`,
    `http://127.0.0.1:${port}/`,
  ]);
} finally {
  server.close();
}

// Create 1x (640x400) copy and combine into true HiDPI Retina multi-representation TIFF
await execFileAsync('sips', ['-z', '400', '640', png2x, '--out', png1x]);
await execFileAsync('tiffutil', ['-cathidpicheck', png1x, png2x, '-out', tiffOut]);

console.log(`Generated Retina Four-Skies DMG backdrop: ${tiffOut}`);
