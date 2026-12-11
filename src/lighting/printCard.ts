import { STROKE_POINTS } from './printCodec';

// Social crawlers need a raster image. Render only the public impression,
// using the same paper, engraved rings and rust bead as native Now Playing.
const papers = {
  dawn: [233, 216, 190], day: [241, 237, 228],
  golden: [235, 218, 193], moonlit: [126, 136, 152],
};
const width = 1200;
const height = 630;
const stride = width + 1; // PNG filter byte at the start of each row

function chunk(type: string, bytes: Uint8Array) {
  const out = new Uint8Array(bytes.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, bytes.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(bytes, 8);
  let crc = -1;
  for (let i = 4; i < out.length - 4; i++) {
    crc ^= out[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  view.setUint32(out.length - 4, ~crc);
  return out;
}

export async function printCard(samples: Uint8Array, sky: keyof typeof papers) {
  const image = new Uint8Array(stride * height);
  const palette = new Uint8Array(256 * 3);
  const ink = sky === 'moonlit' ? [3, 32, 22] : [34, 66, 50];
  for (let i = 0; i <= 254; i++) {
    papers[sky].forEach((paper, c) => {
      palette[i * 3 + c] = Math.round(paper + (ink[c] - paper) * i / 254);
    });
  }
  palette.set([158, 68, 40], 765);

  // All marks are inset, with bounded coordinates even for arbitrary bytes.
  function dab(x: number, y: number, radius: number, tone: number) {
    for (let iy = Math.floor(y - radius); iy <= y + radius + 1; iy++) {
      for (let ix = Math.floor(x - radius); ix <= x + radius + 1; ix++) {
        const distance = Math.sqrt((ix - x) ** 2 + (iy - y) ** 2);
        const opacity = Math.min(1, radius + 0.5 - distance);
        if (opacity <= 0) continue;
        const at = iy * stride + ix + 1;
        image[at] = Math.max(image[at], Math.round(tone * opacity));
      }
    }
  }

  let seed = 1697;
  for (let i = 0; i < 5500; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const at = seed % image.length;
    if (at % stride) image[at] = 5 + (seed >>> 28);
  }
  for (let i = 0; i < 1800; i++) {
    const angle = i / 1800 * 2 * Math.PI;
    const x = Math.cos(angle), y = Math.sin(angle);
    dab(600 + x * 224, 315 + y * 224, 1.45, 86);
    if (i % 18 < 6) dab(600 + x * 201, 315 + y * 201, 1, 72);
  }
  dab(600, 91, 9, 255);

  // Resample each segment by length so even the steepest rain peaks join.
  for (const offset of [STROKE_POINTS, 0]) {
    for (let i = 1; i < STROKE_POINTS; i++) {
      const prev = samples[offset + i - 1] - 128;
      const delta = samples[offset + i] - 128 - prev;
      const steps = Math.max(6, Math.abs(delta));
      for (let j = 0; j <= steps; j++) {
        const u = j / steps;
        const x = 120 + 6 * (i - 1 + u);
        const y = 315 + (prev + delta * u);
        if (offset) dab(x, y, 1.9, 97);
        else {
          dab(x, y, 5.4, 39);
          dab(x, y, 3.2, 247);
        }
      }
    }
  }
  const compressed = new Blob([image]).stream().pipeThrough(new CompressionStream('deflate'));
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 3], 8); // 8-bit indexed color
  return new Blob([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('PLTE', palette),
    chunk('IDAT', new Uint8Array(await new Response(compressed).arrayBuffer())),
    chunk('IEND', new Uint8Array()),
  ], { type: 'image/png' });
}
