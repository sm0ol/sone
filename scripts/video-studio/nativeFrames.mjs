/**
 * Native video frames for the Sone Video Studio.
 *
 * Builds (and caches) the C++20 frame compositor `sone_video_frames.cpp`,
 * picks the H.264 encoder (VideoToolbox when it works, libx264 otherwise), and
 * runs the compositor with its stdout connected straight to ffmpeg's stdin.
 * The frames never pass through Node.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '.cache');
const BIN_PATH = path.join(CACHE_DIR, 'sone_video_frames');
const SRC = path.join(__dirname, 'sone_video_frames.cpp');
const FFMPEG = fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg';

export const ENCODERS = ['auto', 'videotoolbox', 'x264'];
const COLOR_OUT = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

/** Compiles the frame compositor when the binary is missing or older than its source. */
export function ensureFrameRenderer(log = console.log) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (fs.existsSync(BIN_PATH) && fs.statSync(BIN_PATH).mtimeMs >= fs.statSync(SRC).mtimeMs) return BIN_PATH;
  log('  Compiling the native frame compositor (clang++ -std=c++20 -O3 -pthread)...');
  const tmp = `${BIN_PATH}.tmp-${process.pid}`;
  execFileSync('clang++', ['-std=c++20', '-O3', '-pthread', '-Wall', SRC, '-o', tmp], { stdio: 'inherit' });
  fs.renameSync(tmp, BIN_PATH);
  return BIN_PATH;
}

// VideoToolbox constant quality. Measured on a static day plate against the
// lossless frames: q 68 keeps only ~21% of the cotton-paper grain (~1 Mbit/s),
// q 80 keeps ~45% and the grain visibly pulses at each keyframe, and q 88 keeps
// ~80% (~3.2 Mbit/s on a static plate, 2.5-7 Mbit/s with sky cross-fades) with
// a ~5% keyframe pulse. Encode speed is about the same for all three.
const VT_QUALITY = 88;

export function encoderArgs(kind, fps) {
  const gop = String(Math.round(fps * 2));
  if (kind === 'videotoolbox') {
    return ['-c:v', 'h264_videotoolbox', '-q:v', String(VT_QUALITY), '-profile:v', 'high', '-g', gop, ...COLOR_OUT];
  }
  return [
    '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '22', '-pix_fmt', 'yuv420p',
    '-g', gop, '-keyint_min', gop, '-sc_threshold', '0',
    ...COLOR_OUT,
  ];
}

/**
 * Resolves `auto` with a one-frame VideoToolbox encode using the real size,
 * pixel format and settings, so the fallback triggers on the same failures.
 */
export function chooseEncoder(requested, { width, height, fps }) {
  if (requested === 'x264') return { kind: 'x264', reason: 'requested' };
  const probe = spawnSync(
    FFMPEG,
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps}`,
      '-frames:v', '1', '-pix_fmt', 'yuv420p',
      ...encoderArgs('videotoolbox', fps),
      '-f', 'null', '-',
    ],
    { encoding: 'utf8', timeout: 15000 },
  );
  if (probe.status === 0) return { kind: 'videotoolbox', reason: requested === 'auto' ? 'probe passed' : 'requested' };
  const why = (probe.stderr || probe.error?.message || `exit ${probe.status}`).trim().split('\n').pop();
  if (requested === 'videotoolbox') throw new Error(`h264_videotoolbox is not available: ${why}`);
  return { kind: 'x264', reason: `VideoToolbox probe failed (${why})` };
}

/** Writes the compositor job file (see the header of sone_video_frames.cpp). */
export function writeFrameJob(jobPath, j) {
  const lines = [
    `size ${j.width} ${j.height}`,
    `fps ${j.fps}`,
    `frames ${j.frameCount}`,
    `rate ${j.sampleRate}`,
    `program_frames ${j.programFrames}`,
    `pcm ${j.pcmPath}`,
    `loop ${j.loop ? 1 : 0}`,
    `wave ${j.pure ? 'pure' : 'sanctuary'}`,
    `noise_tone ${j.noiseTone.warmth} ${j.noiseTone.motion}`,
    ...j.beats.map((b) => `beat ${b.at} ${b.hz}`),
    `label_fade_sec ${j.labelFadeSec}`,
  ];
  j.skies.forEach((s, i) => {
    lines.push(`sky ${i} ${s.platePath} ${s.accentRgb.join(' ')} ${s.inkRgb.join(' ')}`);
    lines.push(`label ${i} ${s.labelPath} ${s.labelBox.x} ${s.labelBox.y} ${s.labelBox.w} ${s.labelBox.h}`);
  });
  lines.push(`sky_order ${j.skyOrder.join(' ')}`);

  const m = j.hud.manifest;
  lines.push(`hud_atlas ${j.hud.atlasPath} ${m.atlasW} ${m.atlasH}`);
  const t = m.title;
  lines.push(`hud_title ${t.sx} ${t.sy} ${t.w} ${t.h} ${t.dx} ${t.dy} ${t.advance}`);
  lines.push(`hud_phases ${m.phases}`);
  for (const g of m.glyphs) lines.push(`hud_glyph ${g.code} ${g.phase} ${g.sx} ${g.sy} ${g.w} ${g.h} ${g.dx} ${g.dy}`);
  for (const [code, adv] of Object.entries(m.advances)) lines.push(`hud_advance ${code} ${adv}`);
  const L = m.layout;
  lines.push(`hud_layout ${L.x0} ${L.ySerif} ${L.yMono} ${L.gap} ${L.alpha}`);
  if (j.hzLabel && !j.pomodoro) lines.push(`hud_hz ${j.hzLabel}`);
  if (j.pomodoro) lines.push(`pomodoro ${j.pomodoro.workSec} ${j.pomodoro.breakSec} ${j.pomodoro.blocks}`);
  const r = m.rule;
  lines.push(`rule ${r.x} ${r.y} ${r.w} ${r.baseAlpha} ${r.fillAlpha}`);
  fs.writeFileSync(jobPath, `${lines.join('\n')}\n`);
}

/**
 * Runs the compositor into ffmpeg and resolves with the compositor stats.
 * `ffmpegArgs` must read raw yuv420p video from pipe:0.
 */
export async function renderVideoFrames({ binPath, jobPath, ffmpegArgs, onProgress }) {
  const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...ffmpegArgs], { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ff.stderr.on('data', (d) => (ffErr += d));
  const ffDone = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg (video encode) exited ${code}\n${ffErr}`))));
  });
  ffDone.catch(() => {});

  // The compositor writes into ffmpeg's stdin directly; then the parent drops
  // its own copy so ffmpeg sees EOF when the compositor exits.
  const gen = spawn(binPath, [jobPath], { stdio: ['ignore', ff.stdin, 'pipe'] });
  ff.stdin.destroy();

  let stats = null;
  let genErr = '';
  let partial = '';
  gen.stderr.on('data', (d) => {
    partial += d.toString();
    const parts = partial.split('\n');
    partial = parts.pop();
    for (const line of parts) {
      const p = /^progress (\d+) (\d+) ([\d.]+)$/.exec(line);
      if (p) onProgress?.(Number(p[1]), Number(p[2]), Number(p[3]));
      else if (line.startsWith('stats ')) stats = JSON.parse(line.slice(6));
      else genErr += `${line}\n`;
    }
  });
  const genDone = new Promise((resolve, reject) => {
    gen.on('error', reject);
    gen.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`sone_video_frames exited ${code}\n${genErr}`))));
  });

  try {
    await Promise.all([genDone, ffDone]);
  } catch (err) {
    gen.kill('SIGKILL');
    ff.kill('SIGKILL');
    // Prefer the encoder's message when the compositor only saw a broken pipe.
    const ffFailure = await ffDone.then(() => null, (e) => e);
    throw ffFailure && /write to the encoder failed/.test(String(err.message)) ? ffFailure : err;
  }
  if (!stats) throw new Error(`sone_video_frames printed no stats\n${genErr}`);
  return stats;
}

