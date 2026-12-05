#!/usr/bin/env node
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const macosDir = path.resolve(__dirname, '..');
const resourcesDir = path.join(macosDir, 'Resources');
const iconsetDir = path.join(macosDir, '.build', 'Sone.iconset');
const basePng = path.join(macosDir, '.build', 'icon_1024.png');
const icnsOut = path.join(resourcesDir, 'Sone.icns');
const chromeBin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

fs.mkdirSync(resourcesDir, { recursive: true });
fs.mkdirSync(iconsetDir, { recursive: true });

// Museum-grade Acoustic Print macOS App Icon (1024x1024):
// Warm cotton rag paper, soft morning sun bloom, signature forest capillary damped-sine wave,
// subtle vermilion chop ring in bottom-right corner — respects macOS squircle safe margins.
const html = `<!doctype html>
<html>
<head>
  <meta charset="UTF-8" />
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 1024px;
      height: 1024px;
      overflow: hidden;
      background: #F1EDE4;
    }
    canvas {
      display: block;
      width: 1024px;
      height: 1024px;
    }
  </style>
</head>
<body>
  <canvas id="c" width="1024" height="1024"></canvas>
  <script>
    const c = document.getElementById('c');
    const ctx = c.getContext('2d');
    const S = 1024;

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

    // 1. Warm cotton rag base + gentle circadian daylight glow + soft edge vignette
    ctx.fillStyle = '#EFEBE0';
    ctx.fillRect(0, 0, S, S);

    const sun = ctx.createRadialGradient(260, 200, 20, 320, 260, 820);
    sun.addColorStop(0, 'rgba(255, 246, 224, 0.72)');
    sun.addColorStop(0.55, 'rgba(244, 232, 206, 0.24)');
    sun.addColorStop(1, 'rgba(244, 232, 206, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, S, S);

    const shade = ctx.createRadialGradient(840, 880, 40, 760, 820, 760);
    shade.addColorStop(0, 'rgba(72, 64, 54, 0.16)');
    shade.addColorStop(1, 'rgba(72, 64, 54, 0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, S, S);

    // 2. Tactile cotton rag paper tooth & fibers
    const rand = mulberry32(88421);
    for (let i = 0; i < 6500; i++) {
      ctx.fillStyle = i % 3 === 0
        ? 'rgba(250, 247, 238, 0.09)'
        : 'rgba(54, 48, 40, 0.045)';
      ctx.fillRect(rand() * S, rand() * S, 2.2, 2.2);
    }
    ctx.lineCap = 'round';
    for (let i = 0; i < 620; i++) {
      const x0 = rand() * S;
      const y0 = rand() * S;
      const len = 10 + rand() * 24;
      const ang = rand() * Math.PI * 2;
      const curve = (rand() - 0.5) * len * 0.85;
      const x1 = x0 + Math.cos(ang) * len;
      const y1 = y0 + Math.sin(ang) * len;
      const cx = (x0 + x1) * 0.5 - Math.sin(ang) * curve;
      const cy = (y0 + y1) * 0.5 + Math.cos(ang) * curve;
      ctx.strokeStyle = 'rgba(56, 50, 42, ' + (0.045 + rand() * 0.055).toFixed(3) + ')';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    }

    // 3. Subtle circular woodblock alignment ring (echoing the Concentric Play Seal)
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';

    ctx.strokeStyle = 'rgba(38, 36, 32, 0.14)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(512, 512, 344, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(42, 75, 58, 0.22)';
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 13]);
    ctx.beginPath();
    ctx.arc(512, 512, 314, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Signature Sone Damped-Sine Capillary Ink Wave (centered cleanly)
    const pts = [];
    const sec = [];
    const startX = 166;
    const endX = 858;
    const span = endX - startX;
    for (let i = 0; i <= 240; i++) {
      const u = i / 240;
      const x = startX + u * span;
      const env = Math.pow(Math.sin(u * Math.PI), 0.72) * Math.exp(-u * 1.15);
      const y = 512 - Math.sin(u * 2.55 * Math.PI * 2 - 0.18) * env * 270;
      pts.push([x, y]);
      const y2 = 512 - Math.sin(u * 1.35 * Math.PI * 2 + 0.75) * Math.pow(Math.sin(u * Math.PI), 0.9) * 95;
      sec.push([x, y2]);
    }

    const trace = (arr) => {
      ctx.beginPath();
      arr.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Secondary harmonic ghost thread
    ctx.filter = 'blur(4px)';
    ctx.strokeStyle = 'rgba(42, 75, 58, 0.16)';
    ctx.lineWidth = 10;
    trace(sec);
    ctx.stroke();

    ctx.filter = 'none';
    ctx.strokeStyle = 'rgba(42, 75, 58, 0.28)';
    ctx.lineWidth = 4.5;
    trace(sec);
    ctx.stroke();

    // Primary capillary ink soak passes
    const passes = [
      { blur: 22, width: 42, alpha: 0.08 },
      { blur: 10, width: 28, alpha: 0.14 },
      { blur: 3, width: 19, alpha: 0.30 },
      { blur: 0, width: 13.5, alpha: 0.94 },
    ];
    for (const p of passes) {
      ctx.filter = p.blur ? 'blur(' + p.blur + 'px)' : 'none';
      ctx.strokeStyle = 'rgba(34, 66, 50, ' + p.alpha + ')';
      ctx.lineWidth = p.width;
      trace(pts);
      ctx.stroke();
    }
    ctx.filter = 'none';

    // 5. Delicate vermilion-rust chop accent bead at 12 o'clock on the outer ring
    ctx.fillStyle = 'rgba(158, 68, 40, 0.88)';
    ctx.beginPath();
    ctx.arc(512, 168, 12, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  </script>
</body>
</html>`;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

try {
  await execFileAsync(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--window-size=1024,1024',
    '--force-device-scale-factor=1',
    '--virtual-time-budget=1500',
    `--screenshot=${basePng}`,
    `http://127.0.0.1:${port}/`,
  ]);
} finally {
  server.close();
}

const sizes = [
  ['icon_16x16.png', 16],
  ['icon_16x16@2x.png', 32],
  ['icon_32x32.png', 32],
  ['icon_32x32@2x.png', 64],
  ['icon_128x128.png', 128],
  ['icon_128x128@2x.png', 256],
  ['icon_256x256.png', 256],
  ['icon_256x256@2x.png', 512],
  ['icon_512x512.png', 512],
  ['icon_512x512@2x.png', 1024],
];

for (const [name, px] of sizes) {
  execFileSync('sips', ['-z', String(px), String(px), basePng, '--out', path.join(iconsetDir, name)], {
    stdio: 'pipe',
  });
}

execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsOut], { stdio: 'pipe' });
console.log(`Generated ${icnsOut} (${Math.round(fs.statSync(icnsOut).size / 1024)} KB)`);
