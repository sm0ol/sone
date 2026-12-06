import type { AtmosphereKey, MentalMode, TimerMode } from '../types/audio';

export type SeoRouteSlug =
  | '/brown-noise'
  | '/40hz-gamma'
  | '/adhd-focus'
  | '/rain'
  | '/binaural-beats'
  | '/pomodoro'
  | '/sleep';

export interface SeoRoutePreset {
  mode: MentalMode;
  timerMode?: TimerMode;
  durationMin?: number;
  sleepFade?: boolean;
  atmospheres?: Partial<Record<AtmosphereKey, number>>;
}

export interface SeoRouteDef {
  slug: SeoRouteSlug;
  shortLabel: string;
  pageTitle: string;
  metaDescription: string;
  heading: string;
  paragraphs: readonly string[];
  ogSky: 'dawn' | 'day' | 'golden' | 'moonlit';
  ogMode: 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';
  preset: SeoRoutePreset;
}

export interface FaqEntry {
  question: string;
  answer: string;
  codeSnippet?: string;
}

export const SEO_ROUTES: readonly SeoRouteDef[] = [
  {
    slug: '/brown-noise',
    shortLabel: 'Brown noise',
    pageTitle: 'Free brown noise generator without loops or ads: Sone',
    metaDescription:
      'Listen to free brown noise synthesized live in your browser. Continuous 6 dB per octave low-end sound with no audio loops, ads, or login.',
    heading: 'Brown noise for steady, low-end masking',
    paragraphs: [
      'Brown noise drops in power by 6 dB per octave, putting most of its energy into low frequencies while rolling off the sharp hiss you hear in white noise. That darker balance masks street traffic and room chatter comfortably, even at low headphone or speaker volume. People who find white noise fatiguing often settle into brown noise for reading, writing, and long stretches of desk work.',
      'Sone synthesizes brown noise live on your device, using macro-granular drift and a gentle comfort filter so long sessions stay easy on the ears. Real-time synthesis means there is no recorded clip to loop back to the start and no ad break to interrupt your work. You can shape warmth and motion right in the player, or blend brown noise with rain and pink noise.',
    ],
    ogSky: 'day',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: {
        brown: 0.72,
        rain: 0,
        pink: 0,
        white: 0,
        vinyl: 0,
        fire: 0,
        wind: 0,
        waves: 0,
        thunder: 0,
        bowl: 0,
      },
    },
  },
  {
    slug: '/40hz-gamma',
    shortLabel: '40 Hz gamma',
    pageTitle: '40 Hz gamma binaural beats for focus: Sone',
    metaDescription:
      'Try 40 Hz gamma binaural beats and upper-harmonic amplitude modulation in Sone Lucid mode. Free, browser-synthesized audio with speaker support.',
    heading: '40 Hz gamma for alert work',
    paragraphs: [
      'Lucid mode pairs a 40 Hz gamma binaural beat with upper-harmonic amplitude modulation layered over generative ambient and lo-fi music. On headphones, Sone sends two slightly offset sine tones to your left and right ears so your auditory system perceives the 40 Hz pulse, while Harmonic Carrier Lock keeps the tones tuned to the current musical key.',
      'When you listen through laptop or phone speakers, Sone switches automatically from stereo binaural tones to soft isochronic pulses so the rhythmic cue still comes through in open air. You can leave the session running at its default mix for demanding analytical work, or open the Lab panel to adjust modulation depth, switch between Velvet Warm and Pure Sine, and inspect the live stereo waveform.',
    ],
    ogSky: 'day',
    ogMode: 'adhd-gamma',
    preset: {
      mode: 'adhd-gamma',
    },
  },
  {
    slug: '/adhd-focus',
    shortLabel: 'ADHD focus',
    pageTitle: 'ADHD focus audio with beta beats and brown noise: Sone',
    metaDescription:
      'Free ADHD focus audio in your browser. Pulse mode pairs 18 Hz beta entrainment with rhythmic lo-fi, brown noise, and offline playback.',
    heading: 'ADHD focus audio without accounts or fees',
    paragraphs: [
      'Pulse mode pairs 18 Hz beta entrainment with a steady lo-fi groove, a warm brown noise floor, and light vinyl texture. That rhythmic base gives an unfocused mind something steady to hold onto when starting a difficult task, with no lyrics or sudden transitions to pull your attention away.',
      'Sone opens straight to the player with no account screen and no subscription wall, so you can press play the second you sit down. Everything synthesizes locally on your device and keeps running if your connection drops. From the main controls you can raise the brown noise floor, step up to 40 Hz Lucid mode, or switch to Pure atmosphere whenever you want quiet texture.',
    ],
    ogSky: 'golden',
    ogMode: 'adhd-beta',
    preset: {
      mode: 'adhd-beta',
    },
  },
  {
    slug: '/rain',
    shortLabel: 'Rain',
    pageTitle: 'Free continuous rain sound generator: Sone',
    metaDescription:
      'Stream-free rain sound synthesized live in your browser. Blend macro-granular rain with warm brown noise for study or rest, with no loop seams.',
    heading: 'Continuous rain without loop seams',
    paragraphs: [
      'Recorded rain tracks usually give themselves away after a few minutes when a distinct drop or wind gust repeats at the loop boundary. Sone generates rain live in your browser with macro-granular synthesis, so the rainfall shifts organically over hours and never repeats a seam. This preset pairs rain with a touch of brown noise to fill out the low end.',
      'The page starts in Pure mode with music and binaural tones muted, keeping the focus on rain and warmth alone. Lower the warmth slider to soften crisp raindrops for late-night reading or sleep, dial motion down for a calmer texture, or layer in distant thunder and hearth fire from the atmosphere shelf.',
    ],
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: {
        rain: 0.74,
        brown: 0.18,
        pink: 0,
        white: 0,
        vinyl: 0,
        fire: 0,
        wind: 0,
        waves: 0,
        thunder: 0,
        bowl: 0,
      },
    },
  },
  {
    slug: '/binaural-beats',
    shortLabel: 'Binaural beats',
    pageTitle: 'Free binaural beats generator with harmonic lock: Sone',
    metaDescription:
      'Listen to free binaural beats synthesized with discrete stereo sine oscillators, Harmonic Carrier Lock, and Velvet Warm comfort shaping.',
    heading: 'Binaural beats tuned to the active key',
    paragraphs: [
      'Sone builds binaural beats from two discrete stereo sine oscillators, sending slightly different frequencies to your left and right ears. Headphones are the best way to hear the effect because each ear needs its own isolated channel for your brain to perceive the beat frequency. With Harmonic Carrier Lock turned on, Sone aligns the carrier frequency to the root note of the generative music so the tones blend in instead of clashing.',
      'Raw sine waves can feel harsh during long sessions, so Sone defaults to Velvet Warm shaping, which adds subtle sub-warmth and slow breathing to the tone. You can switch to Pure Sine or dial in any beat frequency from 1 Hz delta to 45 Hz gamma inside the Lab, and when you unplug headphones Sone falls back to soft isochronic pulses over your speakers.',
    ],
    ogSky: 'dawn',
    ogMode: 'focus',
    preset: {
      mode: 'focus',
    },
  },
  {
    slug: '/pomodoro',
    shortLabel: 'Pomodoro',
    pageTitle: 'Pomodoro timer with generative focus audio: Sone',
    metaDescription:
      'Run a drift-free 25-minute Pomodoro timer paired with Sone Steady focus audio, automatic session arcs, and gentle break transitions.',
    heading: 'Pomodoro timer paired with generative audio',
    paragraphs: [
      "This preset opens a 25-minute Pomodoro block paired with Steady mode, Sone's 14 Hz focus soundscape. The timer stays drift-free even when your browser throttles background tabs, and a three-stage session arc guides the audio from a calm entry into sustained focus and back down to a gentle landing before the singing-bowl chime marks your break.",
      'Keeping the clock and the sound engine in one tab means you do not have to juggle a separate timer app alongside a music stream. When a work block finishes, Sone eases into your break without a jarring alarm and records completed sessions locally in your browser ledger so you can review your streak without creating an account.',
    ],
    ogSky: 'day',
    ogMode: 'focus',
    preset: {
      mode: 'focus',
      timerMode: 'pomodoro',
      durationMin: 25,
    },
  },
  {
    slug: '/sleep',
    shortLabel: 'Sleep',
    pageTitle: 'Sleep soundscape with drift audio and fade timer: Sone',
    metaDescription:
      'Wind down with Sone Drift mode, a 45-minute sleep countdown, automatic volume fade, and dark moonlit cotton paper for nighttime listening.',
    heading: 'Sleep soundscapes with an automatic fade',
    paragraphs: [
      'Drift mode combines calm ambient pads, gentle rain, and an alpha-to-theta soundscape built to quiet a racing mind at the end of the day. This preset starts a 45-minute countdown with sleep fade enabled, easing the beat frequency down toward delta and tapering the master volume to silence so the audio stops on its own after you fall asleep.',
      'At night Sone shifts to its moonlit cotton paper palette, keeping screen glare low on a bedside phone or laptop. Everything runs locally without buffering pauses or sudden ads, and you can adjust the countdown length, mute the music for pure rain and brown noise, or save your favorite bedtime mix right in the app.',
    ],
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'relax',
      timerMode: 'countdown',
      durationMin: 45,
      sleepFade: true,
    },
  },
];

export const ABOUT_FAQ: readonly FaqEntry[] = [
  {
    question: 'Is Sone really free?',
    answer:
      'Yes. Because your device synthesizes the audio locally, Sone has no streaming server bills to pass on to listeners. The app is MIT-licensed and has no paid tier.',
  },
  {
    question: 'Do I need headphones?',
    answer:
      'Headphones are best for stereo binaural beats because each ear needs its own tone. Over laptop or phone speakers, Sone switches to soft isochronic pulses and keeps the atmospheres and music intact.',
  },
  {
    question: 'Is the music generated with AI?',
    answer:
      'No. Sone uses procedural WebAudio synthesis, music-theory voice leading, and open-licensed instrument and field recordings running directly on your device. No AI audio models are used.',
  },
  {
    question: 'Does Sone work offline?',
    answer:
      'Yes. Sone caches its audio engine and micro-samples in your browser as a PWA, and the macOS and iOS apps run completely offline with no network connection required.',
  },
  {
    question: 'Can I embed Sone in Notion?',
    answer:
      'Yes. Paste the embed URL below into a Notion embed block. Add ?sky=moonlit for dark dashboards or ?mode=focus to choose a starting mode.',
    codeSnippet: 'https://sone.audio/embed?mode=focus&sky=day',
  },
];

export function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeadingSlash.replace(/\/+$/, '');
  return (withoutTrailing || '/').toLowerCase();
}

export function findSeoRoute(pathname: string): SeoRouteDef | null {
  const normalized = normalizePathname(pathname);
  return SEO_ROUTES.find((route) => route.slug === normalized) ?? null;
}
