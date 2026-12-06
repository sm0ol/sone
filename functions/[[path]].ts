type SkyBucket = 'dawn' | 'day' | 'golden' | 'moonlit';
type ModeId = 'pure' | 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';
type OgModeId = 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';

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

interface SeoRouteMeta {
  slug: string;
  pageTitle: string;
  metaDescription: string;
  ogSky: SkyBucket;
  ogMode: OgModeId;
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
        text: 'Yes. Paste https://sone.audio/embed?mode=focus&sky=day into a Notion embed block. Add ?sky=moonlit for dark dashboards or ?mode=focus to choose a starting mode.',
      },
    },
  ],
};

const SEO_ROUTE_META: Record<string, SeoRouteMeta> = {
  '/brown-noise': {
    slug: '/brown-noise',
    pageTitle: 'Free brown noise generator without loops or ads: Sone',
    metaDescription:
      'Listen to free brown noise synthesized live in your browser. Continuous 6 dB per octave low-end sound with no audio loops, ads, or login.',
    ogSky: 'day',
    ogMode: 'relax',
  },
  '/40hz-gamma': {
    slug: '/40hz-gamma',
    pageTitle: '40 Hz gamma binaural beats for focus: Sone',
    metaDescription:
      'Try 40 Hz gamma binaural beats and upper-harmonic amplitude modulation in Sone Lucid mode. Free, browser-synthesized audio with speaker support.',
    ogSky: 'day',
    ogMode: 'adhd-gamma',
  },
  '/adhd-focus': {
    slug: '/adhd-focus',
    pageTitle: 'ADHD focus audio with beta beats and brown noise: Sone',
    metaDescription:
      'Free ADHD focus audio in your browser. Pulse mode pairs 18 Hz beta entrainment with rhythmic lo-fi, brown noise, and offline playback.',
    ogSky: 'golden',
    ogMode: 'adhd-beta',
  },
  '/rain': {
    slug: '/rain',
    pageTitle: 'Free continuous rain sound generator: Sone',
    metaDescription:
      'Stream-free rain sound synthesized live in your browser. Blend macro-granular rain with warm brown noise for study or rest, with no loop seams.',
    ogSky: 'moonlit',
    ogMode: 'relax',
  },
  '/binaural-beats': {
    slug: '/binaural-beats',
    pageTitle: 'Free binaural beats generator with harmonic lock: Sone',
    metaDescription:
      'Listen to free binaural beats synthesized with discrete stereo sine oscillators, Harmonic Carrier Lock, and Velvet Warm comfort shaping.',
    ogSky: 'dawn',
    ogMode: 'focus',
  },
  '/pomodoro': {
    slug: '/pomodoro',
    pageTitle: 'Pomodoro timer with generative focus audio: Sone',
    metaDescription:
      'Run a drift-free 25-minute Pomodoro timer paired with Sone Steady focus audio, automatic session arcs, and gentle break transitions.',
    ogSky: 'day',
    ogMode: 'focus',
  },
  '/sleep': {
    slug: '/sleep',
    pageTitle: 'Sleep soundscape with drift audio and fade timer: Sone',
    metaDescription:
      'Wind down with Sone Drift mode, a 45-minute sleep countdown, automatic volume fade, and dark moonlit cotton paper for nighttime listening.',
    ogSky: 'moonlit',
    ogMode: 'relax',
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

function isValidMode(value: string | null): value is ModeId {
  return (
    value === 'pure' ||
    value === 'relax' ||
    value === 'focus' ||
    value === 'adhd-beta' ||
    value === 'adhd-gamma'
  );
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

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return context.next();
  }

  const url = new URL(request.url);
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
  const hasSharedMomentParams = parsedMinutes !== null || explicitSky !== null;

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

    return new HTMLRewriter()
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
      .on('meta[name="twitter:image"]', setContent(ogImage))
      .transform(response);
  }

  const sky: SkyBucket =
    explicitSky ?? minutesToSky(parsedMinutes !== null ? parsedMinutes : 720);
  const rawMode = url.searchParams.get('mode');
  const mode: ModeId = isValidMode(rawMode) ? rawMode : 'focus';
  const phaseLabel = SKY_LABELS[sky];

  const ogAssetMode: OgModeId = mode === 'pure' ? 'relax' : mode;
  const ogImage = `${url.origin}/og/${sky}-${ogAssetMode}.jpg`;
  const ogTitle =
    parsedMinutes !== null
      ? `Sone: ${formatMinutesHHMM(parsedMinutes)} ${phaseLabel}, Free Focus Audio & Calm`
      : `Sone: ${phaseLabel}, Free Generative Focus Audio & Calm`;
  const ogDescription =
    'Binaural beats, neural modulation, and generative Ambient & Lo-Fi on living circadian cotton paper. Free, offline.';
  const ogImageAlt = `${ogTitle}, circadian cotton paper and capillary sine wave`;
  const ogUrl = url.toString();

  return new HTMLRewriter()
    .on('meta[property="og:image"]', setContent(ogImage))
    .on('meta[name="twitter:image"]', setContent(ogImage))
    .on('meta[property="og:image:type"]', setContent('image/jpeg'))
    .on('meta[property="og:image:alt"]', setContent(ogImageAlt))
    .on('meta[property="og:title"]', setContent(ogTitle))
    .on('meta[name="twitter:title"]', setContent(ogTitle))
    .on('meta[property="og:url"]', setContent(ogUrl))
    .on('meta[property="og:description"]', setContent(ogDescription))
    .on('meta[name="twitter:description"]', setContent(ogDescription))
    .transform(response);
}
