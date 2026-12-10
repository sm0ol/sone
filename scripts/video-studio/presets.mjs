/**
 * Sone Video Studio presets and YouTube metadata.
 *
 * Audio values (beat Hz, BPM, noise tone) come from src/types/audio.ts and
 * src/routes/seoRoutes.ts at run time, and engine configs are packed by the
 * app's own src/audio/wasmConfigPack.ts, so the video always matches the app.
 */
import path from 'node:path';
import { createRequire } from 'node:module';

const requireFromVite = createRequire(import.meta.resolve('vite'));
const esbuild = requireFromVite('esbuild');

export const PRESET_IDS = ['brown-noise', 'steady', 'pulse', 'lucid', 'drift', 'rain'];
export const SKY_IDS = ['circadian', 'dawn', 'day', 'golden', 'moonlit'];
export const SKY_LABELS = { dawn: 'Dawn', day: 'Daylight', golden: 'Golden', moonlit: 'Moonlit' };

/** Bundles the app's preset tables for Node so the studio never hard-codes them. */
export async function loadSoneTables(root) {
  const res = await esbuild.build({
    stdin: {
      contents:
        "export { MODE_PRESETS } from './src/types/audio';\n" +
        "export { SEO_ROUTES } from './src/routes/seoRoutes';\n" +
        "export { packEngineConfig } from './src/audio/wasmConfigPack';\n",
      resolveDir: root,
      loader: 'ts',
      sourcefile: 'sone-tables.ts',
    },
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    logLevel: 'error',
  });
  const code = res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

export function buildPresets({ MODE_PRESETS, SEO_ROUTES }) {
  const route = (slug) => {
    const r = SEO_ROUTES.find((x) => x.slug === slug);
    if (!r) throw new Error(`seoRoutes.ts has no ${slug}`);
    return r;
  };
  const beat = (mode) => MODE_PRESETS[mode].binaural.beatHz;
  const bpmOf = (mode) => (MODE_PRESETS[mode].music.source === 'ambient' ? null : MODE_PRESETS[mode].music.bpm);
  const pureTone = MODE_PRESETS.pure.noiseTone;

  return {
    'brown-noise': {
      id: 'brown-noise',
      modeName: 'Brown noise',
      hzLabel: null,
      tag: 'Pure',
      waveMode: 'pure',
      noiseTone: pureTone,
      bpm: null,
      defaultSky: 'day',
      thumbTitle: 'Brown Noise',
      thumbWaveMode: 'relax',
      slug: route('/brown-noise').slug,
    },
    rain: {
      id: 'rain',
      modeName: 'Rain',
      hzLabel: null,
      tag: 'Pure',
      waveMode: 'pure',
      noiseTone: pureTone,
      bpm: null,
      defaultSky: 'moonlit',
      thumbTitle: 'Rain & Brown Noise',
      thumbWaveMode: 'relax',
      slug: route('/rain').slug,
    },
    steady: {
      id: 'steady',
      modeName: 'Steady',
      hzLabel: `${beat('focus')} Hz`,
      beatHz: beat('focus'),
      tag: `${beat('focus')} Hz`,
      waveMode: 'focus',
      carrierOmega: 0.42,
      bpm: bpmOf('focus'),
      defaultSky: 'circadian',
      thumbTitle: 'Steady Focus',
      thumbWaveMode: 'focus',
      slug: route('/binaural-beats').slug,
      pomodoroSlug: route('/pomodoro').slug,
    },
    pulse: {
      id: 'pulse',
      modeName: 'Pulse',
      hzLabel: `${beat('adhd-beta')} Hz`,
      beatHz: beat('adhd-beta'),
      tag: `${beat('adhd-beta')} Hz`,
      waveMode: 'adhd-beta',
      carrierOmega: 0.52,
      bpm: bpmOf('adhd-beta'),
      defaultSky: 'circadian',
      thumbTitle: 'Pulse ADHD',
      thumbWaveMode: 'adhd-beta',
      slug: route('/adhd-focus').slug,
    },
    lucid: {
      id: 'lucid',
      modeName: 'Lucid',
      hzLabel: `${beat('adhd-gamma')} Hz`,
      beatHz: beat('adhd-gamma'),
      tag: `${beat('adhd-gamma')} Hz`,
      waveMode: 'adhd-gamma',
      carrierOmega: 0.58,
      bpm: bpmOf('adhd-gamma'),
      defaultSky: 'circadian',
      thumbTitle: `${beat('adhd-gamma')} Hz Lucid`,
      thumbWaveMode: 'adhd-gamma',
      slug: route('/40hz-gamma').slug,
    },
    drift: {
      id: 'drift',
      modeName: 'Drift',
      hzLabel: `${beat('relax')} Hz`,
      beatHz: beat('relax'),
      tag: `${beat('relax')} Hz`,
      waveMode: 'relax',
      carrierOmega: 0.3,
      bpm: bpmOf('relax'),
      defaultSky: 'moonlit',
      thumbTitle: 'Drift to Sleep',
      thumbWaveMode: 'relax',
      slug: route('/sleep').slug,
    },
  };
}

// -----------------------------------------------------------------------------
// Metadata (written to /humanizer rules: plain, specific, no dashes, no hype)
// -----------------------------------------------------------------------------

export function formatDurationWords(sec) {
  const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (sec >= 3600 && sec % 1800 === 0) {
    const h = sec / 3600;
    return Number.isInteger(h) ? plural(h, 'hour') : `${h} hours`;
  }
  if (sec >= 60 && sec % 60 === 0) return plural(sec / 60, 'minute');
  if (sec >= 60) return plural(Math.round(sec / 60), 'minute');
  return plural(Math.round(sec), 'second');
}

/** "15-second", "8-hour", "90-minute": the adjective form used before a noun. */
export function formatDurationAdjective(sec) {
  return formatDurationWords(sec).replace(/^(\S+) (\S+?)s?$/, '$1-$2');
}

const titleCase = (s) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());

function fmtChapter(sec) {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function aboutText(p) {
  switch (p.id) {
    case 'brown-noise':
      return 'Brown noise loses 6 dB of power per octave, so most of its energy sits in the low end. It covers traffic and room chatter at low volume, without the hiss that makes white noise tiring.';
    case 'rain':
      return 'This is rain over a thin layer of brown noise that fills out the low end. Sone builds the rainfall from small grains of sound, so the drops keep changing and no gust comes back on a schedule.';
    case 'steady':
      return `Steady is the focus mode in Sone: slow ambient pads and soft lo-fi keys over a ${p.hzLabel} binaural beat, with a light bed of rain and brown noise underneath.`;
    case 'pulse':
      return `Pulse pairs an ${p.hzLabel} beta beat with a steady lo-fi groove, warm brown noise, and a little vinyl texture. The beat gives a restless mind something regular to hold on to while you start a hard task.`;
    case 'lucid':
      return `Lucid runs smooth ${p.hzLabel} gamma modulation under generative ambient and lo-fi music.`;
    case 'drift':
      return `Drift is the wind down mode in Sone: slow ambient pads, gentle rain, and an ${p.hzLabel} alpha beat for the end of the day.`;
    default:
      return '';
  }
}

function headphonesText(p) {
  if (!p.hzLabel) return null;
  if (p.id === 'lucid') return `Lucid uses smooth ${p.hzLabel} modulation so it works cleanly on both headphones and speakers.`;
  if (p.id === 'drift') return `Headphones bring out the ${p.hzLabel} beat. The pads and rain work fine on a speaker.`;
  return `Use headphones for the ${p.hzLabel} beat. Each ear needs its own tone for the beat to come through.`;
}

function buildTitle(preset, opts) {
  const dur = titleCase(formatDurationWords(opts.durationSec));
  if (opts.loop) {
    const names = {
      'brown-noise': 'Brown Noise Radio',
      rain: 'Rain Radio',
      steady: 'Steady Focus Radio with 14 Hz Binaural Beats',
      pulse: 'Pulse ADHD Focus Radio with 18 Hz Beats',
      lucid: '40 Hz Gamma Focus Radio',
      drift: 'Drift Sleep Radio',
    };
    return `${names[preset.id]}, Live 24/7`;
  }
  if (opts.pomodoro) {
    const { workMin, breakMin } = opts.pomodoro;
    const kind = preset.id === 'drift' ? 'Wind Down Audio' : 'Focus Audio';
    return `Pomodoro ${workMin}/${breakMin} for ${dur} with ${titleCase(preset.modeName)} ${preset.hzLabel ?? ''} ${kind}`.replace(/\s+/g, ' ');
  }
  const titles = {
    'brown-noise': `${dur} of Brown Noise for Focus and Sleep, No Mid-Roll Ads`,
    rain: `${dur} of Rain with Soft Brown Noise, No Mid-Roll Ads`,
    steady: `${dur} of Steady Focus Music with 14 Hz Binaural Beats`,
    pulse: `ADHD Focus Music with 18 Hz Beta Beats and Brown Noise, ${dur}`,
    lucid: `40 Hz Gamma Focus Music for Deep Work, ${dur}`,
    drift: `Drift to Sleep with Ambient Pads and Rain, ${dur}`,
  };
  return titles[preset.id];
}

function buildChapters(opts) {
  const lines = [];
  if (opts.pomodoro && !opts.loop) {
    const { workSec, breakSec, blocks } = opts.pomodoro;
    for (let b = 0; b < blocks; b++) {
      const start = b * (workSec + breakSec);
      if (start < opts.durationSec) lines.push(`${fmtChapter(start)} Block ${b + 1} focus`);
      if (start + workSec < opts.durationSec - 10) lines.push(`${fmtChapter(start + workSec)} Block ${b + 1} break`);
    }
  } else if (opts.phasePlan && opts.phasePlan.length >= 3 && !opts.loop) {
    for (const p of opts.phasePlan) lines.push(`${fmtChapter(p.chapterStart)} ${SKY_LABELS[p.key]}`);
  }
  return lines.length >= 3 ? lines : [];
}

export function buildMetadata(preset, opts) {
  const url = `https://sone.audio${opts.pomodoro && preset.pomodoroSlug ? preset.pomodoroSlug : preset.slug}`;
  const title = buildTitle(preset, opts);
  const durAdj = formatDurationAdjective(opts.durationSec);

  const para = [];
  para.push(aboutText(preset));
  // Every render draws the wave from the audio itself, so this line always holds.
  const waveLine = 'The ink wave on screen is the same live wave Sone draws while it plays, traced from this audio frame by frame.';
  if (opts.loop) {
    para.push(
      `This stream repeats one ${durAdj} recording from the Sone audio engine. All audio comes from procedural synthesis and open-licensed instrument recordings, with no AI audio models. On the site, the same engine keeps generating new sound for as long as you listen. ${waveLine}`,
    );
  } else {
    para.push(
      `The audio is ${/^[8]|^11-|^18-/.test(durAdj) ? 'an' : 'a'} ${durAdj} recording taken straight from the Sone audio engine, the same one that plays on the site. It builds the sound from procedural synthesis and open-licensed instrument recordings, with no AI audio models. You will not hear a loop point. ${waveLine}`,
    );
  }
  if (opts.pomodoro) {
    const { workMin, breakMin } = opts.pomodoro;
    para.push(
      `The timer in the corner counts ${workMin}-minute focus blocks with ${breakMin}-minute breaks. The thin line above it fills as each block runs.`,
    );
    para.push(
      opts.breakMix === 'relax'
        ? 'A soft chime marks the start of each break. During the break the music eases into the calm Drift mix, and a second chime brings the focus mix back for the next block.'
        : 'A soft chime marks the start of each break, and a second chime marks the start of the next focus block.',
    );
  }
  const phones = headphonesText(preset);
  if (phones) para.push(phones);
  para.push('There are no mid-roll ads, so nothing cuts in partway through a session.');
  para.push(`Play the same mix free in your browser: ${url}\nSone: https://sone.audio`);

  const chapters = buildChapters(opts);
  if (chapters.length) para.push(chapters.join('\n'));

  const description = para.join('\n\n');
  const pinned = `The same ${preset.id === 'brown-noise' ? 'brown noise' : `${preset.modeName} mix`} plays free in your browser at ${url}. It needs no account and shows no ads. Tell me in the comments if you want a different length or mix.`;

  const text = `TITLE\n${title}\n\nDESCRIPTION\n${description}\n\nPINNED COMMENT\n${pinned}\n`;
  assertHumanized(text);
  return { title, description, pinned, text, url };
}

/** Hard check for the punctuation the brand bans in public copy. */
export function assertHumanized(text) {
  const banned = [
    ['—', 'em dash'],
    ['–', 'en dash'],
    ['·', 'middle dot'],
    ['→', 'arrow'],
    ['\u2018', 'curly quote'],
    ['\u2019', 'curly quote'],
    ['\u201c', 'curly quote'],
    ['\u201d', 'curly quote'],
  ];
  for (const [ch, name] of banned) {
    if (text.includes(ch)) throw new Error(`metadata contains a banned ${name}: ${JSON.stringify(text)}`);
  }
  if (text.includes(' -- ') || / - /.test(text)) throw new Error('metadata contains a spaced hyphen used as a dash');
}

export function resolveRoot(scriptDir) {
  return path.resolve(scriptDir, '../..');
}
