import { decodePrint } from '../src/lighting/printCodec';
import { printCard } from '../src/lighting/printCard';

type SkyBucket = 'dawn' | 'day' | 'golden' | 'moonlit';
type ModeId = 'pure' | 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';
type OgModeId = 'pure' | 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';

interface CfContentOptions {
  html?: boolean;
}

interface CfElement {
  setAttribute(name: string, value: string): CfElement;
  setInnerContent(content: string, options?: CfContentOptions): CfElement;
  append(content: string, options?: CfContentOptions): CfElement;
}

interface CfElementHandler {
  element(element: CfElement): void;
}

interface CfHTMLRewriter {
  on(selector: string, handler: CfElementHandler): CfHTMLRewriter;
  transform(response: Response): Response;
}

declare const HTMLRewriter: new () => CfHTMLRewriter;

interface AnalyticsEngineDataset {
  writeDataPoint(point: {
    blobs?: string[];
    doubles?: number[];
    indexes?: string[];
  }): void;
}

interface CfRequest extends Request {
  cf?: {
    country?: string;
  };
}

interface PagesEnv {
  SONE_HITS?: AnalyticsEngineDataset;
}

interface PagesContext {
  request: CfRequest;
  env?: PagesEnv;
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>;
}

const BOT_UA_RE =
  /(bot|crawler|spider|slurp|facebookexternalhit|twitterbot|discordbot|whatsapp|telegrambot|linkedinbot|pinterest|lighthouse|headless|curl|wget|python-requests|go-http-client|uptime|pingdom|ahrefs|semrush|mj12bot|bytespider|gptbot|claudebot)/i;

const SELF_HOSTS = new Set(['sone.audio', 'www.sone.audio', 'hearsone.com', 'www.hearsone.com', 'sone.srob.dev']);

function extractReferrerHost(rawReferer: string | null): string {
  if (!rawReferer) return 'direct';
  try {
    const host = new URL(rawReferer).hostname.toLowerCase();
    if (!host) return 'direct';
    if (SELF_HOSTS.has(host)) return 'internal';
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return 'direct';
  }
}

function recordAnonymousTurnstileHit(
  context: PagesContext,
  normalizedPath: string,
): void {
  const dataset = context.env?.SONE_HITS;
  if (!dataset || context.request.method !== 'GET') return;

  const ua = context.request.headers.get('user-agent') ?? '';
  if (!ua || BOT_UA_RE.test(ua)) return;

  // Ignore non-document prefetches/asset fetches
  const secFetchDest = context.request.headers.get('sec-fetch-dest');
  if (secFetchDest && secFetchDest !== 'document' && secFetchDest !== 'iframe') {
    return;
  }

  const refHost = extractReferrerHost(context.request.headers.get('referer'));
  const country = context.request.cf?.country ?? 'XX';

  try {
    dataset.writeDataPoint({
      blobs: [normalizedPath, refHost, country],
      doubles: [1],
      indexes: [normalizedPath],
    });
  } catch {
    // Never block or break page delivery on telemetry write errors
  }
}

interface SeoFaqEntry {
  question: string;
  answer: string;
}

interface SeoRouteMeta {
  slug: string;
  pageTitle: string;
  metaDescription: string;
  ogSky: SkyBucket;
  ogMode: OgModeId;
  faq: readonly SeoFaqEntry[];
}

const SKY_LABELS: Record<SkyBucket, string> = {
  dawn: 'Dawn',
  day: 'Daylight',
  golden: 'Golden',
  moonlit: 'Moonlit',
};

const ABOUT_TITLE = 'Sone: Free, open-source focus and white noise audio';
const ABOUT_DESCRIPTION =
  'Sone is a free, open-source focus audio and white noise player with binaural beats, generative Ambient and Lo-Fi, and offline browser playback.';

const ABOUT_FAQ_LD = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: 'Is Sone really free?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Yes. Because your device synthesizes the audio locally, Sone has no streaming server bills to pass on to listeners. The app is MIT-licensed and has no paid tier.',
      },
    },
    {
      '@type': 'Question',
      name: 'Do I need headphones?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Headphones are best for stereo binaural beats because each ear needs its own tone. Over laptop or phone speakers, Sone switches to soft isochronic pulses and keeps the atmospheres and music intact.',
      },
    },
    {
      '@type': 'Question',
      name: 'Is the music generated with AI?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'No. Sone uses procedural WebAudio synthesis, music-theory voice leading, and open-licensed instrument and field recordings running directly on your device. No AI audio models are used.',
      },
    },
    {
      '@type': 'Question',
      name: 'Does Sone work offline?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Yes. Sone caches its audio engine and micro-samples in your browser as a PWA, and the macOS and iOS apps run completely offline with no network connection required.',
      },
    },
    {
      '@type': 'Question',
      name: 'Can I embed Sone in Notion?',
      acceptedAnswer: {
        '@type': 'Answer',
        text: 'Yes. Paste https://sone.audio/embed?mode=steady&sky=day into a Notion embed block. Add ?sky=moonlit for dark dashboards or ?mode=steady to choose a starting mode.',
      },
    },
  ],
};

const SEO_ROUTE_META: Record<string, SeoRouteMeta> = {
  '/brown-noise': {
    slug: '/brown-noise',
    pageTitle: 'Free brown noise generator online, no loops or ads: Sone',
    metaDescription:
      'Free brown noise generator that runs in your browser. Continuous 6 dB per octave low-end sound for study, ADHD focus, and sleep, with no loops, ads, or account.',
    ogSky: 'day',
    ogMode: 'pure',
    faq: [
      {
        question: 'What is brown noise?',
        answer:
          'Brown noise, also called red noise, is random noise whose power falls 6 dB per octave. It is deeper than pink noise, which falls 3 dB per octave, and far deeper than white noise, which is flat.',
      },
      {
        question: 'Is brown noise good for ADHD, studying, or sleep?',
        answer:
          'Many listeners find a steady low rumble masks distractions and makes it easier to start work or fall asleep. Research on noise and attention is small and mixed. Sone is not a medical device and makes no treatment claims.',
      },
      {
        question: 'Does this brown noise loop or play ads?',
        answer:
          'No. Sone synthesizes the noise live from two uncorrelated streams that crossfade slowly, so there is no loop seam. The player shows no ads, needs no account, and works offline once loaded.',
      },
    ],
  },
  '/40hz-gamma': {
    slug: '/40hz-gamma',
    pageTitle: '40 Hz gamma binaural beats for focus, free online: Sone',
    metaDescription:
      'Free 40 Hz gamma binaural beats with upper-harmonic amplitude modulation over ambient and lo-fi. Use headphones, or speakers for the isochronic fallback. No account.',
    ogSky: 'day',
    ogMode: 'adhd-gamma',
    faq: [
      {
        question: 'What is a 40 Hz gamma binaural beat?',
        answer:
          'A 40 Hz gamma binaural beat is the pulse you perceive when each ear hears a sine tone and the two tones differ by 40 Hz. The pulse is created in the brain, so it only works on headphones.',
      },
      {
        question: 'Does 40 Hz audio work on speakers?',
        answer:
          'A true binaural beat does not. Over speakers Sone switches to isochronic pulses, which are volume pulses at the same rate and work in open air.',
      },
      {
        question: 'Is 40 Hz audio proven to improve focus?',
        answer:
          'Research on 40 Hz sensory stimulation is active but mostly uses light and click trains in lab studies. Sone is a focus tool, not a medical device, and makes no treatment claims.',
      },
    ],
  },
  '/adhd-focus': {
    slug: '/adhd-focus',
    pageTitle: 'Free ADHD focus audio with 18 Hz beta beats: Sone',
    metaDescription:
      'Free ADHD focus audio in your browser. 18 Hz beta entrainment under rhythmic lo-fi and brown noise, with no account, no ads, and offline playback.',
    ogSky: 'golden',
    ogMode: 'adhd-beta',
    faq: [
      {
        question: 'Is this ADHD focus audio free?',
        answer:
          'Yes. Sone is free and MIT-licensed, with no account, no subscription, and no ads. It runs in your browser and works offline after the first load.',
      },
      {
        question: 'What does 18 Hz beta entrainment mean?',
        answer:
          'Pulse mode plays two sine tones 18 Hz apart, one per ear, which you perceive as an 18 Hz beat in the beta range. Many people use it as a steady cue for starting hard tasks. Sone does not claim to treat ADHD.',
      },
      {
        question: 'What else is in the Pulse mix?',
        answer:
          'Rhythmic lo-fi music, a warm brown noise floor, and light vinyl texture. All of it is generated or played from open-licensed samples on your device. No AI audio models are used.',
      },
    ],
  },
  '/rain': {
    slug: '/rain',
    pageTitle: 'Free rain sounds online, continuous and loop-free: Sone',
    metaDescription:
      'Free continuous rain sound generator in your browser. Rain over a soft brown noise bed with no loop seams, no ads, and no account, for study and sleep.',
    ogSky: 'moonlit',
    ogMode: 'pure',
    faq: [
      {
        question: 'Does this rain sound loop?',
        answer:
          'No. Sone crossfades to a fresh random offset in the recording every 8 to 16 seconds and adds unrepeatable droplet sounds on top, so no seam repeats during a long session.',
      },
      {
        question: 'Is rain good for studying and sleep?',
        answer:
          'Steady rain masks speech and street noise without a melody to follow, which many people find easy to work or sleep to. For sleep, use the sleep page, which adds a countdown and an automatic volume fade.',
      },
      {
        question: 'Is the rain free and offline?',
        answer:
          'Yes. There are no ads and no account. After the first load Sone caches its audio engine and samples in your browser, so rain keeps playing without a connection.',
      },
    ],
  },
  '/binaural-beats': {
    slug: '/binaural-beats',
    pageTitle: 'Free binaural beats generator online, 1 to 45 Hz: Sone',
    metaDescription:
      'Free binaural beats generator using stereo sine oscillators and Harmonic Carrier Lock. Choose delta, theta, alpha, beta, or gamma. Best on headphones, with a speaker fallback.',
    ogSky: 'dawn',
    ogMode: 'focus',
    faq: [
      {
        question: 'What is a binaural beat?',
        answer:
          'A binaural beat is a pulse you perceive when each ear hears a pure tone at a slightly different frequency. The pulse rate equals the difference between the two tones, and it forms in the brain, not in the air.',
      },
      {
        question: 'Do binaural beats work on speakers?',
        answer:
          'No. Speakers mix both tones before they reach your ears, which removes the effect. Sone detects speaker output and plays isochronic pulses, which are volume pulses that work in open air.',
      },
      {
        question: 'Which binaural beat frequency should I choose?',
        answer:
          'Sone labels the bands as delta (1 to 4 Hz) for deep rest, theta (4 to 8 Hz) for calm drift, alpha (8 to 12 Hz) for relaxed flow, beta (12 to 30 Hz) for sustained focus, and gamma (30 to 45 Hz) for peak alertness. Evidence for binaural beats is mixed, so pick what feels comfortable.',
      },
    ],
  },
  '/pomodoro': {
    slug: '/pomodoro',
    pageTitle: 'Free Pomodoro timer with focus music, 25/5: Sone',
    metaDescription:
      'Free 25/5 Pomodoro timer with built-in focus music. Session arcs shape the audio, a singing-bowl chime marks breaks, and the timer stays accurate in background tabs.',
    ogSky: 'day',
    ogMode: 'focus',
    faq: [
      {
        question: 'How long is a Pomodoro with this timer?',
        answer:
          'Each focus block lasts 25 minutes. Breaks last 5 minutes, or 15 minutes after every fourth completed block.',
      },
      {
        question: 'Does the timer stay accurate in a background tab?',
        answer:
          'Sone measures elapsed time even when the browser slows screen updates. If the browser suspends the tab, the chime and phase change may wait until it wakes up.',
      },
      {
        question: 'Do I need an account to keep my sessions?',
        answer:
          'No. Completed sessions are stored in a ledger in your own browser. Nothing is sent to a server.',
      },
    ],
  },
  '/sleep': {
    slug: '/sleep',
    pageTitle: 'Free sleep soundscape with automatic fade timer: Sone',
    metaDescription:
      'Free sleep soundscape generator with a 45 minute countdown and automatic volume fade. Drift mode moves from alpha toward theta, on a dark moonlit screen, offline.',
    ogSky: 'moonlit',
    ogMode: 'relax',
    faq: [
      {
        question: 'How does the sleep timer fade work?',
        answer:
          'The preset starts a 45 minute countdown with sleep fade on. The beat frequency eases down and the master volume tapers to silence, then playback stops without a chime.',
      },
      {
        question: 'Can I play it all night without ads or interruptions?',
        answer:
          'Yes. Sone generates audio on your device, so there are no ads, no buffering, and no mid-roll breaks. You can also skip the fade by turning off sleep fade and the countdown.',
      },
      {
        question: 'Does the sleep soundscape work offline?',
        answer:
          'Yes. After the first load Sone caches its audio engine in your browser, and the macOS and iOS apps need no connection at all.',
      },
    ],
  },
  '/white-noise': {
    slug: '/white-noise',
    pageTitle: 'Free white noise generator online, no ads or loops: Sone',
    metaDescription:
      'Free white noise generator that runs in your browser. Equal energy at every frequency masks office and traffic noise for focus, baby sleep, and rest, with no ads or loop seams.',
    ogSky: 'day',
    ogMode: 'pure',
    faq: [
      {
        question: 'What is the difference between white, pink, and brown noise?',
        answer:
          'White noise is flat, with equal energy per Hz. Pink noise falls 3 dB per octave and sounds softer. Brown noise falls 6 dB per octave and sounds deepest. Each step shifts energy toward the low frequencies.',
      },
      {
        question: 'Does white noise mask office and traffic noise?',
        answer:
          'Yes. Its broad, bright spectrum overlaps speech and street sound, so it makes sudden sounds less noticeable. Keep the volume just above the room noise and no louder.',
      },
      {
        question: 'Is white noise safe for babies and sleep?',
        answer:
          'Many families use it for sleep. Keep the volume low and the speaker well away from the crib, because pediatric guidance warns about loud sound machines near infants. Ask your pediatrician about your own setup.',
      },
    ],
  },
  '/pink-noise': {
    slug: '/pink-noise',
    pageTitle: 'Free pink noise generator online, 3 dB per octave: Sone',
    metaDescription:
      'Free pink noise generator in your browser. A 3 dB per octave roll-off is softer than white noise and brighter than brown noise, for sleep, reading, and focus. No ads or loops.',
    ogSky: 'dawn',
    ogMode: 'pure',
    faq: [
      {
        question: 'What is pink noise?',
        answer:
          'Pink noise is random noise whose power falls 3 dB per octave, so each octave carries equal energy. It sits between flat white noise and the deeper 6 dB per octave of brown noise.',
      },
      {
        question: 'Is pink noise better than white noise for sleep?',
        answer:
          'Neither is proven better. Pink noise has less high-frequency hiss, so many people find it gentler at night. If it still sounds sharp, try brown noise, and if you need more masking, try white noise.',
      },
      {
        question: 'Does this pink noise loop or need an account?',
        answer:
          'No. Sone generates it live from two crossfading streams, shows no ads, needs no account, and keeps playing offline once the page has loaded.',
      },
    ],
  },
  '/ocean-waves': {
    slug: '/ocean-waves',
    pageTitle: 'Free ocean waves sound generator, no loop seams: Sone',
    metaDescription:
      'Free ocean waves sound generator in your browser. Continuous surf with a light breeze and no loop seams, ads, or account, for sleep, reading, and calm.',
    ogSky: 'golden',
    ogMode: 'pure',
    faq: [
      {
        question: 'Does this ocean sound loop?',
        answer:
          'No. Sone crossfades to a fresh random point in the recording every 8 to 16 seconds, so there is no loop seam to hear. The surf keeps changing for as long as you play it.',
      },
      {
        question: 'Is ocean wave sound good for sleep and reading?',
        answer:
          'The slow rise and fall of surf gives the ear a gentle rhythm without a melody. Many people use it for sleep, reading, and calming down. Turn Motion down for a steadier sound.',
      },
      {
        question: 'Is it free and does it work offline?',
        answer:
          'Yes. There are no ads and no account, and after the first load the waves play with no connection.',
      },
    ],
  },
  '/fireplace': {
    slug: '/fireplace',
    pageTitle: 'Free crackling fireplace sound generator online: Sone',
    metaDescription:
      'Free crackling fireplace sound generator in your browser. Warm hearth ambience for reading and winter study, with no loop seams, ads, or account.',
    ogSky: 'golden',
    ogMode: 'pure',
    faq: [
      {
        question: 'Does the fireplace sound loop?',
        answer:
          'No. Sone moves to a new random point in the recording every 8 to 16 seconds and scatters unrepeatable ember ticks over it, so you do not hear a loop seam.',
      },
      {
        question: 'Is a fireplace sound good for reading or studying?',
        answer:
          'A steady crackle has no melody or lyrics, so it is easy to read or write over. Many people pair it with a warm room for a cozy atmosphere. Lower the level if sharp pops distract you.',
      },
      {
        question: 'Is the fireplace sound free?',
        answer:
          'Yes. Sone is free and MIT-licensed, with no ads, no account, and offline playback after the first load.',
      },
    ],
  },
  '/thunderstorm': {
    slug: '/thunderstorm',
    pageTitle: 'Free rain and thunderstorm sounds online, no ads: Sone',
    metaDescription:
      'Free rain and thunderstorm sound generator in your browser. Distant rolling thunder over continuous rain for sleep and focus, with no mid-roll ads or loop seams.',
    ogSky: 'moonlit',
    ogMode: 'pure',
    faq: [
      {
        question: 'Will the thunder wake me up?',
        answer:
          'The thunder is a distant, low-passed rumble between 32 and 240 Hz with no sharp cracks. You can lower its fader at any time, and the sleep page adds an automatic volume fade.',
      },
      {
        question: 'Does the thunderstorm sound loop?',
        answer:
          'No. Thunder swells arrive at random times, and the rain recording crossfades to a new random point every 8 to 16 seconds, so the storm never repeats on a schedule.',
      },
      {
        question: 'Are there ads in the thunderstorm audio?',
        answer:
          'No. Sone plays no ads of any kind, needs no account, and works offline after the first load.',
      },
    ],
  },
  '/wind': {
    slug: '/wind',
    pageTitle: 'Free wind sound generator online, soft and loop-free: Sone',
    metaDescription:
      'Free wind sound generator in your browser. A soft outdoor breeze of slow stereo gusts for writing and rest, with no loop seams, ads, or account.',
    ogSky: 'dawn',
    ogMode: 'pure',
    faq: [
      {
        question: 'Does the wind sound loop?',
        answer:
          'No. Sone crossfades to a new random point in the recording every 8 to 16 seconds and varies the stereo sweep, so no gust pattern repeats.',
      },
      {
        question: 'Is wind noise good for writing or sleep?',
        answer:
          'Slow gusts add gentle movement without a melody, so many people find them easy to write or rest to. Lower the Motion control for a steadier, quieter breeze.',
      },
      {
        question: 'Is this wind generator free?',
        answer:
          'Yes. It is free, ad-free, and account-free, and it works offline after the page loads.',
      },
    ],
  },
  '/vinyl-crackle': {
    slug: '/vinyl-crackle',
    pageTitle: 'Free vinyl crackle sound generator online, no ads: Sone',
    metaDescription:
      'Free vinyl crackle sound generator in your browser. Warm record surface texture for lo-fi study and reading, with no harsh pops, no loop seams, and no ads.',
    ogSky: 'golden',
    ogMode: 'pure',
    faq: [
      {
        question: 'Will the vinyl crackle have harsh pops?',
        answer:
          'No. Sone runs the recording through a soft-clipping curve that rounds sharp peaks, and a low-pass filter keeps the surface noise warm.',
      },
      {
        question: 'Is vinyl crackle good for studying?',
        answer:
          'It adds a quiet, constant texture with no melody, which many people use for study and reading. For a full lo-fi session with music, use Steady or Pulse mode on the main page.',
      },
      {
        question: 'Does the crackle loop?',
        answer:
          'No. Sone crossfades to a fresh random point every 8 to 16 seconds and scatters unrepeatable dust specks, so no loop seam repeats.',
      },
    ],
  },
  '/singing-bowl': {
    slug: '/singing-bowl',
    pageTitle: 'Free Tibetan singing bowl sound generator online: Sone',
    metaDescription:
      'Free Tibetan singing bowl sound generator in your browser. Resonant harmonic overtones for meditation, breathwork, and quiet resets, with continuous offline audio.',
    ogSky: 'moonlit',
    ogMode: 'pure',
    faq: [
      {
        question: 'Is this a recording of a singing bowl?',
        answer:
          'No. Sone synthesizes it live from oscillators using the overtone ratios of a bronze bowl, so there is no recording to loop. It plays a continuous, slowly swelling hum.',
      },
      {
        question: 'How do I use a singing bowl for meditation or breathwork?',
        answer:
          'Start the sound at a low volume and match a slow breath to each swell, which lasts about 14 seconds. Many people use it for a short quiet reset between tasks.',
      },
      {
        question: 'Is the singing bowl sound free and offline?',
        answer:
          'Yes. Sone is free and MIT-licensed, with no ads and no account. After the first load it plays offline.',
      },
    ],
  },
};

function normalizePathname(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  const withoutTrailing = withLeadingSlash.replace(/\/+$/, '');
  return (withoutTrailing || '/').toLowerCase();
}

function normalizeModeParam(value: string | null): ModeId | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (v === 'pure') return 'pure';
  if (v === 'relax' || v === 'drift') return 'relax';
  if (v === 'focus' || v === 'steady') return 'focus';
  if (v === 'adhd-beta' || v === 'pulse') return 'adhd-beta';
  if (v === 'adhd-gamma' || v === 'lucid') return 'adhd-gamma';
  return null;
}

function isValidSky(value: string | null): value is SkyBucket {
  return (
    value === 'dawn' ||
    value === 'day' ||
    value === 'golden' ||
    value === 'moonlit'
  );
}

function parseMinutesParam(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;

  const numeric = parseInt(trimmed, 10);
  if (
    trimmed.length === 4 &&
    (trimmed.startsWith('0') || numeric >= 1440)
  ) {
    const hh = parseInt(trimmed.slice(0, 2), 10);
    const mm = parseInt(trimmed.slice(2, 4), 10);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return hh * 60 + mm;
    }
    return null;
  }

  if (numeric >= 0 && numeric <= 1439) {
    return numeric;
  }
  return null;
}

function minutesToSky(minutes: number): SkyBucket {
  if (minutes >= 335 && minutes < 495) return 'dawn';
  if (minutes >= 495 && minutes < 975) return 'day';
  if (minutes >= 975 && minutes < 1185) return 'golden';
  return 'moonlit';
}

function formatMinutesHHMM(minutes: number): string {
  const safe = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(safe / 60);
  const mm = safe % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function isHtmlPagePath(pathname: string): boolean {
  if (pathname === '/' || pathname === '/index.html') {
    return true;
  }
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/samples/') ||
    pathname.startsWith('/og/') ||
    pathname === '/sw.js'
  ) {
    return false;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  if (lastSegment.includes('.')) {
    return lastSegment.endsWith('.html');
  }
  return true;
}

const setContent = (value: string): CfElementHandler => ({
  element(el: CfElement) {
    el.setAttribute('content', value);
  },
});

const setHref = (value: string): CfElementHandler => ({
  element(el: CfElement) {
    el.setAttribute('href', value);
  },
});

const setText = (value: string): CfElementHandler => ({
  element(el: CfElement) {
    el.setInnerContent(value);
  },
});

const appendHeadHtml = (html: string): CfElementHandler => ({
  element(el: CfElement) {
    el.append(html, { html: true });
  },
});

function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function buildFaqPageLd(faq: readonly SeoFaqEntry[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((entry) => ({
      '@type': 'Question',
      name: entry.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: entry.answer,
      },
    })),
  };
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return context.next();
  }

  const url = new URL(request.url);
  if (url.pathname === '/mix-print.png') {
    const samples = decodePrint(url.searchParams.get('print'));
    const sky = url.searchParams.get('sky');
    if (!samples || !isValidSky(sky)) return new Response(null, { status: 404 });
    return new Response(request.method === 'HEAD' ? null : await printCard(samples, sky), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800, immutable' },
    });
  }
  if (!isHtmlPagePath(url.pathname)) {
    return context.next();
  }

  const normalizedPath = normalizePathname(url.pathname);
  recordAnonymousTurnstileHit(context, normalizedPath);
  const seoRoute = SEO_ROUTE_META[normalizedPath] ?? null;
  const parsedMinutes = parseMinutesParam(url.searchParams.get('m'));
  const rawSky = url.searchParams.get('sky');
  const explicitSky = isValidSky(rawSky) ? rawSky : null;

  const isEmbedRoute = normalizedPath === '/embed';
  const isAboutRoute = normalizedPath === '/about';
  const print = url.searchParams.get('print');
  const hasPrint = normalizedPath === '/' && decodePrint(print) !== null;
  const hasSharedMomentParams = parsedMinutes !== null || explicitSky !== null || hasPrint;

  // Bare root URLs (no route override and no shared moment params) keep the static Four Skies card untouched
  if (!isEmbedRoute && !isAboutRoute && !seoRoute && !hasSharedMomentParams) {
    return context.next();
  }

  const response = await context.next();
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) {
    return response;
  }

  if (isEmbedRoute) {
    const embedTitle = 'Sone Embed Player';
    return new HTMLRewriter()
      .on('title', setText(embedTitle))
      .on('meta[property="og:title"]', setContent(embedTitle))
      .on('meta[name="twitter:title"]', setContent(embedTitle))
      .on(
        'head',
        appendHeadHtml('<meta name="robots" content="noindex, follow" />')
      )
      .transform(response);
  }

  if (isAboutRoute) {
    const aboutCanonical = 'https://sone.audio/about';
    const faqScript = `<script type="application/ld+json">${serializeJsonLd(ABOUT_FAQ_LD)}</script>`;
    return new HTMLRewriter()
      .on('title', setText(ABOUT_TITLE))
      .on('meta[name="description"]', setContent(ABOUT_DESCRIPTION))
      .on('link[rel="canonical"]', setHref(aboutCanonical))
      .on('meta[property="og:title"]', setContent(ABOUT_TITLE))
      .on('meta[property="og:description"]', setContent(ABOUT_DESCRIPTION))
      .on('meta[property="og:url"]', setContent(aboutCanonical))
      .on('meta[name="twitter:title"]', setContent(ABOUT_TITLE))
      .on('meta[name="twitter:description"]', setContent(ABOUT_DESCRIPTION))
      .on('head', appendHeadHtml(faqScript))
      .transform(response);
  }

  if (seoRoute) {
    const routeUrl = `${url.origin}${seoRoute.slug}`;
    const ogImage = `${url.origin}/og/${seoRoute.ogSky}-${seoRoute.ogMode}.jpg`;
    const ogImageAlt = `${seoRoute.pageTitle}, circadian cotton paper and capillary sine wave`;
    const routeFaqScript =
      seoRoute.faq.length > 0
        ? `<script type="application/ld+json">${serializeJsonLd(buildFaqPageLd(seoRoute.faq))}</script>`
        : '';

    const rewriter = new HTMLRewriter()
      .on('title', setText(seoRoute.pageTitle))
      .on('meta[name="description"]', setContent(seoRoute.metaDescription))
      .on('link[rel="canonical"]', setHref(routeUrl))
      .on('meta[property="og:title"]', setContent(seoRoute.pageTitle))
      .on('meta[property="og:description"]', setContent(seoRoute.metaDescription))
      .on('meta[property="og:url"]', setContent(routeUrl))
      .on('meta[property="og:image"]', setContent(ogImage))
      .on('meta[property="og:image:type"]', setContent('image/jpeg'))
      .on('meta[property="og:image:alt"]', setContent(ogImageAlt))
      .on('meta[name="twitter:title"]', setContent(seoRoute.pageTitle))
      .on(
        'meta[name="twitter:description"]',
        setContent(seoRoute.metaDescription)
      )
      .on('meta[name="twitter:image"]', setContent(ogImage));

    if (routeFaqScript) {
      rewriter.on('head', appendHeadHtml(routeFaqScript));
    }

    return rewriter.transform(response);
  }

  const sky: SkyBucket =
    explicitSky ?? minutesToSky(parsedMinutes !== null ? parsedMinutes : 720);
  const rawMode = url.searchParams.get('mode');
  const mode: ModeId = normalizeModeParam(rawMode) ?? 'focus';
  const phaseLabel = SKY_LABELS[sky];

  const ogAssetMode: OgModeId = mode;
  const ogImage = hasPrint
    ? `${url.origin}/mix-print.png?sky=${sky}&print=${print}`
    : `${url.origin}/og/${sky}-${ogAssetMode}.jpg`;
  const modeName = { pure: 'Pure', relax: 'Drift', focus: 'Steady', 'adhd-beta': 'Pulse', 'adhd-gamma': 'Lucid' }[mode];
  const ogTitle = hasPrint && parsedMinutes === null
    ? `${modeName} mix — Sone`
    : parsedMinutes !== null
      ? `Sone: ${formatMinutesHHMM(parsedMinutes)} ${phaseLabel}, Free Focus Audio & Calm`
      : `Sone: ${phaseLabel}, Free Generative Focus Audio & Calm`;
  const ogDescription = hasPrint && parsedMinutes === null
    ? 'Open this mix in Sone and listen at your own volume.'
    : 'Binaural beats, neural modulation, and generative Ambient & Lo-Fi on living circadian cotton paper. Free, offline.';
  const ogImageAlt = `${ogTitle}, circadian cotton paper and capillary sine wave`;
  const ogUrl = url.toString();

  return new HTMLRewriter()
    .on('meta[property="og:image"]', setContent(ogImage))
    .on('meta[name="twitter:image"]', setContent(ogImage))
    .on('meta[property="og:image:type"]', setContent(hasPrint ? 'image/png' : 'image/jpeg'))
    .on('meta[property="og:image:alt"]', setContent(ogImageAlt))
    .on('meta[property="og:title"]', setContent(ogTitle))
    .on('meta[name="twitter:title"]', setContent(ogTitle))
    .on('meta[property="og:url"]', setContent(ogUrl))
    .on('meta[property="og:description"]', setContent(ogDescription))
    .on('meta[name="twitter:description"]', setContent(ogDescription))
    .transform(response);
}
