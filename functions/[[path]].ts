type SkyBucket = 'dawn' | 'day' | 'golden' | 'moonlit';
type ModeId = 'pure' | 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';

interface CfElement {
  setAttribute(name: string, value: string): CfElement;
}

interface CfElementHandler {
  element(element: CfElement): void;
}

interface CfHTMLRewriter {
  on(selector: string, handler: CfElementHandler): CfHTMLRewriter;
  transform(response: Response): Response;
}

declare const HTMLRewriter: new () => CfHTMLRewriter;

interface PagesContext {
  request: Request;
  next: (input?: Request | string, init?: RequestInit) => Promise<Response>;
}

const MODE_INFO: Record<ModeId, { name: string; cue: string }> = {
  pure: { name: 'Pure', cue: 'Atmosphere & noise only' },
  relax: { name: 'Drift', cue: 'Unhurried calm & reset' },
  focus: { name: 'Steady', cue: 'Deep sustained work' },
  'adhd-beta': { name: 'Pulse', cue: 'Rhythmic kinetic drive' },
  'adhd-gamma': { name: 'Lucid', cue: 'Crisp high-clarity alertness' },
};

const SKY_LABELS: Record<SkyBucket, string> = {
  dawn: 'Dawn',
  day: 'Daylight',
  golden: 'Golden',
  moonlit: 'Moonlit',
};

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

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return context.next();
  }

  const url = new URL(request.url);
  if (!isHtmlPagePath(url.pathname)) {
    return context.next();
  }

  const parsedMinutes = parseMinutesParam(url.searchParams.get('m'));
  const rawSky = url.searchParams.get('sky');
  const explicitSky = isValidSky(rawSky) ? rawSky : null;

  // Bare URLs (no shared moment params) get the static signature Four Skies card untouched
  if (parsedMinutes === null && explicitSky === null) {
    return context.next();
  }

  const response = await context.next();
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) {
    return response;
  }

  const sky: SkyBucket =
    explicitSky ?? minutesToSky(parsedMinutes !== null ? parsedMinutes : 720);
  const rawMode = url.searchParams.get('mode');
  const mode: ModeId = isValidMode(rawMode) ? rawMode : 'focus';
  const modeMeta = MODE_INFO[mode];
  const phaseLabel = SKY_LABELS[sky];

  const ogAssetMode = mode === 'pure' ? 'relax' : mode;
  const ogImage = `${url.origin}/og/${sky}-${ogAssetMode}.jpg`;
  const ogTitle =
    parsedMinutes !== null
      ? `Sone — ${formatMinutesHHMM(parsedMinutes)} ${phaseLabel}, Free Focus Audio & Calm`
      : `Sone — ${phaseLabel}, Free Generative Focus Audio & Calm`;
  const ogDescription =
    'Binaural beats, neural modulation, and generative Ambient & Lo-Fi on living circadian cotton paper. Free, offline.';
  const ogImageAlt = `${ogTitle} — circadian cotton paper and capillary sine wave`;
  const ogUrl = url.toString();

  const setContent = (value: string): CfElementHandler => ({
    element(el: CfElement) {
      el.setAttribute('content', value);
    },
  });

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
