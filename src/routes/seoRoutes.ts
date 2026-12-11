import type { AtmosphereKey, MentalMode, TimerMode } from '../types/audio';

export type SeoRouteSlug =
  | '/brown-noise'
  | '/40hz-gamma'
  | '/adhd-focus'
  | '/rain'
  | '/binaural-beats'
  | '/pomodoro'
  | '/sleep'
  | '/white-noise'
  | '/pink-noise'
  | '/ocean-waves'
  | '/fireplace'
  | '/thunderstorm'
  | '/wind'
  | '/vinyl-crackle'
  | '/singing-bowl';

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
  faq: readonly FaqEntry[];
  ogSky: 'dawn' | 'day' | 'golden' | 'moonlit';
  ogMode: 'relax' | 'focus' | 'adhd-beta' | 'adhd-gamma';
  preset: SeoRoutePreset;
}

export interface FaqEntry {
  question: string;
  answer: string;
  codeSnippet?: string;
}

const NO_ATMOSPHERES: Record<AtmosphereKey, number> = {
  brown: 0,
  pink: 0,
  white: 0,
  rain: 0,
  vinyl: 0,
  fire: 0,
  wind: 0,
  waves: 0,
  thunder: 0,
  bowl: 0,
};

function pureMix(levels: Partial<Record<AtmosphereKey, number>>) {
  return { ...NO_ATMOSPHERES, ...levels };
}

export const SEO_ROUTES: readonly SeoRouteDef[] = [
  {
    slug: '/brown-noise',
    shortLabel: 'Brown noise',
    pageTitle: 'Free brown noise generator online, no loops or ads: Sone',
    metaDescription:
      'Free brown noise generator that runs in your browser. Continuous 6 dB per octave low-end sound for study, ADHD focus, and sleep, with no loops, ads, or account.',
    heading: 'Brown noise for steady, low-end masking',
    paragraphs: [
      'Brown noise loses 6 dB of power with every octave, so nearly all of its energy sits in the low frequencies and the hiss of white noise is gone. That deep, even rumble covers traffic, air conditioning, and office talk at a modest volume. Many people use it for reading, studying, ADHD focus, and falling asleep.',
      'Sone generates brown noise on your device and mixes two uncorrelated streams of different lengths, so no loop point ever repeats. Playback has no ads and needs no account, and it keeps running offline after the page loads. The Warmth and Motion controls change the tone, and you can blend in rain or pink noise.',
    ],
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
    ogSky: 'day',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ brown: 0.72 }),
    },
  },
  {
    slug: '/40hz-gamma',
    shortLabel: '40 Hz gamma',
    pageTitle: '40 Hz gamma binaural beats for focus, free online: Sone',
    metaDescription:
      'Free 40 Hz gamma binaural beats with upper-harmonic amplitude modulation over ambient and lo-fi. Use headphones or select Pulse for speakers. No account.',
    heading: '40 Hz gamma for alert work',
    paragraphs: [
      'Lucid mode plays a 40 Hz gamma binaural beat: two sine tones exactly 40 Hz apart, one in each ear, so your auditory system perceives a 40 Hz pulse that neither tone contains. Sone also amplitude-modulates the upper harmonics of the music between 1.2 and 5.5 kHz, while piano fundamentals and sub-bass stay steady. Harmonic Carrier Lock tunes both tones to the current musical key.',
      'Over laptop or phone speakers both ears hear both tones, so the binaural effect disappears. Choose Pulse in the Lab for soft isochronic pulses, which carry a rhythmic cue through open air. The default mix suits demanding analytical work, and the Lab panel lets you adjust modulation depth and choose between Velvet Warm and Pure Sine.',
    ],
    faq: [
      {
        question: 'What is a 40 Hz gamma binaural beat?',
        answer:
          'A 40 Hz gamma binaural beat is the pulse you perceive when each ear hears a sine tone and the two tones differ by 40 Hz. The pulse is created in the brain, so it only works on headphones.',
      },
      {
        question: 'Does 40 Hz audio work on speakers?',
        answer:
          'A true binaural beat does not. On speakers select Pulse in the Lab for isochronic pulses, which are volume pulses at the same rate and work in open air.',
      },
      {
        question: 'Is 40 Hz audio proven to improve focus?',
        answer:
          'Research on 40 Hz sensory stimulation is active but mostly uses light and click trains in lab studies. Sone is a focus tool, not a medical device, and makes no treatment claims.',
      },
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
    pageTitle: 'Free ADHD focus audio with 18 Hz beta beats: Sone',
    metaDescription:
      'Free ADHD focus audio in your browser. 18 Hz beta entrainment under rhythmic lo-fi and brown noise, with no account, no ads, and offline playback.',
    heading: 'ADHD focus audio without accounts or fees',
    paragraphs: [
      'Pulse mode sets an 18 Hz beta binaural beat under a steady lo-fi groove, a brown noise floor, and light vinyl texture. Beta is the band of alert, active thinking. The music has no lyrics and no sudden transitions, so nothing pulls your attention away once you start.',
      'Sone opens straight to the player with no account screen and no subscription wall, so you can press play the moment you sit down. Everything is generated on your device and keeps running if your connection drops. From the main controls you can raise the brown noise floor, step up to 40 Hz Lucid mode, or switch to Pure atmosphere for quiet texture.',
    ],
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
    ogSky: 'golden',
    ogMode: 'adhd-beta',
    preset: {
      mode: 'adhd-beta',
    },
  },
  {
    slug: '/rain',
    shortLabel: 'Rain',
    pageTitle: 'Free rain sounds online, continuous and loop-free: Sone',
    metaDescription:
      'Free continuous rain sound generator in your browser. Rain over a soft brown noise bed with no loop seams, no ads, and no account, for study and sleep.',
    heading: 'Continuous rain without loop seams',
    paragraphs: [
      'Sone plays rain from an open-licensed field recording and jumps to a new random point every 8 to 16 seconds, crossfading with equal power. The rainfall keeps shifting for hours and never reaches a loop boundary where one drop or gust repeats. This preset adds a touch of brown noise to fill out the low end.',
      'The page starts in Pure mode with music and binaural tones muted, so only rain and warmth play. Lower the Warmth slider to soften crisp drops for late-night reading, turn Motion down for a calmer texture, or add distant thunder and fire from the atmosphere shelf.',
    ],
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
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ rain: 0.74, brown: 0.18 }),
    },
  },
  {
    slug: '/binaural-beats',
    shortLabel: 'Binaural beats',
    pageTitle: 'Free binaural beats generator online, 1 to 45 Hz: Sone',
    metaDescription:
      'Free binaural beats generator using stereo sine oscillators and Harmonic Carrier Lock. Choose delta, theta, alpha, beta, or gamma. Best on headphones, with a speaker fallback.',
    heading: 'Binaural beats tuned to the active key',
    paragraphs: [
      'A binaural beat is the difference between two tones. Sone sends one sine oscillator to each ear, so a 200 Hz tone on the left and a 214 Hz tone on the right produce a 14 Hz beat. Headphones are required because each ear needs its own isolated channel. Harmonic Carrier Lock moves the carrier to the root note of the generative music so the tones blend in.',
      'Raw sine waves tire the ear in long sessions, so Sone defaults to Velvet Warm shaping, which adds subtle sub-warmth and slow breathing. In the Lab you can switch to Pure Sine and set any beat from 1 Hz delta to 45 Hz gamma. Auto uses soft isochronic pulses on known speaker outputs. Choose Pulse manually if your browser cannot detect your speakers.',
    ],
    faq: [
      {
        question: 'What is a binaural beat?',
        answer:
          'A binaural beat is a pulse you perceive when each ear hears a pure tone at a slightly different frequency. The pulse rate equals the difference between the two tones, and it forms in the brain, not in the air.',
      },
      {
        question: 'Do binaural beats work on speakers?',
        answer:
          'No. Speakers mix both tones before they reach your ears, which removes the effect. Select Pulse in the Lab for isochronic pulses that work in open air. Auto uses pulses on known speaker outputs.',
      },
      {
        question: 'Which binaural beat frequency should I choose?',
        answer:
          'Sone labels the bands as delta (1 to 4 Hz) for deep rest, theta (4 to 8 Hz) for calm drift, alpha (8 to 12 Hz) for relaxed flow, beta (12 to 30 Hz) for sustained focus, and gamma (30 to 45 Hz) for peak alertness. Evidence for binaural beats is mixed, so pick what feels comfortable.',
      },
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
    pageTitle: 'Free Pomodoro timer with focus music, 25/5: Sone',
    metaDescription:
      'Free 25/5 Pomodoro timer with built-in focus music. Session arcs shape the audio, a singing-bowl chime marks breaks, and the timer stays accurate in background tabs.',
    heading: 'Pomodoro timer paired with generative audio',
    paragraphs: [
      'This preset starts a 25 minute focus block followed by a 5 minute break, with Steady mode playing a 14 Hz focus soundscape throughout. A background worker keeps the clock accurate even when your browser throttles inactive tabs. A three-stage session arc moves the audio from a calm entry into sustained focus and then a gentle landing, and a singing-bowl chime marks the break.',
      'The clock and the sound engine live in one tab, so you do not need a separate timer app beside a music stream. When a work block ends, Sone eases into the break without a jarring alarm. Completed sessions are saved in a ledger in your browser, so you can review your streak without creating an account.',
    ],
    faq: [
      {
        question: 'How long is a Pomodoro with this timer?',
        answer:
          'The preset runs a 25 minute focus block and a 5 minute break. The timer repeats the cycle, and the audio follows a three-stage arc inside each block.',
      },
      {
        question: 'Does the timer stay accurate in a background tab?',
        answer:
          'Yes. The clock runs in a background worker, so it does not drift when the browser throttles inactive tabs. The audio engine keeps playing alongside it.',
      },
      {
        question: 'Do I need an account to keep my sessions?',
        answer:
          'No. Completed sessions are stored in a ledger in your own browser. Nothing is sent to a server.',
      },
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
    pageTitle: 'Free sleep soundscape with automatic fade timer: Sone',
    metaDescription:
      'Free sleep soundscape generator with a 45 minute countdown and automatic volume fade. Drift mode moves from alpha toward theta, on a dark moonlit screen, offline.',
    heading: 'Sleep soundscapes with an automatic fade',
    paragraphs: [
      'This preset plays Drift mode, an 8 Hz alpha-range beat under calm ambient pads and gentle rain, and starts a 45 minute countdown with sleep fade on. As the countdown runs, the beat eases down toward theta and delta and the master volume tapers to silence. The audio stops on its own, with no chime, after you fall asleep.',
      'At night Sone switches to its moonlit cotton paper palette, which keeps screen glare low on a bedside phone or laptop. Playback runs locally, so there are no buffering gaps or ads, and it continues offline. You can change the countdown length, mute the music for pure rain and brown noise, or save a bedtime mix in the app.',
    ],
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
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'relax',
      timerMode: 'countdown',
      durationMin: 45,
      sleepFade: true,
    },
  },
  {
    slug: '/white-noise',
    shortLabel: 'White noise',
    pageTitle: 'Free white noise generator online, no ads or loops: Sone',
    metaDescription:
      'Free white noise generator that runs in your browser. Equal energy at every frequency masks office and traffic noise for focus, baby sleep, and rest, with no ads or loop seams.',
    heading: 'White noise for masking distractions',
    paragraphs: [
      'White noise has equal energy at every frequency, a flat spectrum that tilts 0 dB per octave. Because the high octaves hold so many frequencies, it sounds bright and airy, and it covers speech, keyboards, and traffic better than darker noise. Sone softens the top end with a gentle filter so it stays comfortable for long sessions.',
      'Sone generates white noise live and crossfades two uncorrelated streams, so there are no loop seams and no repeating hiss pattern. There are no ads and no account, and playback continues offline. For a darker sound, compare pink noise, which falls 3 dB per octave, and brown noise, which falls 6 dB per octave.',
    ],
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
    ogSky: 'day',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ white: 0.58 }),
    },
  },
  {
    slug: '/pink-noise',
    shortLabel: 'Pink noise',
    pageTitle: 'Free pink noise generator online, 3 dB per octave: Sone',
    metaDescription:
      'Free pink noise generator in your browser. A 3 dB per octave roll-off is softer than white noise and brighter than brown noise, for sleep, reading, and focus. No ads or loops.',
    heading: 'Pink noise between white and brown',
    paragraphs: [
      'Pink noise rolls off at 3 dB per octave, which gives it equal energy in every octave. That makes it softer than white noise and brighter than brown noise, close to steady rainfall or wind in leaves. It suits sleep, reading, and long focus sessions when white noise feels too sharp and brown noise feels too heavy.',
      'Sone builds pink noise with a seven-pole filter that follows the 3 dB per octave slope, then mixes two uncorrelated streams so nothing loops. There are no ads and no account, and the sound plays offline. Warmth and Motion controls let you darken or brighten the tone while it plays.',
    ],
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
    ogSky: 'dawn',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ pink: 0.68 }),
    },
  },
  {
    slug: '/ocean-waves',
    shortLabel: 'Ocean waves',
    pageTitle: 'Free ocean waves sound generator, no loop seams: Sone',
    metaDescription:
      'Free ocean waves sound generator in your browser. Continuous surf with a light breeze and no loop seams, ads, or account, for sleep, reading, and calm.',
    heading: 'Continuous ocean surf without loop seams',
    paragraphs: [
      'Sone plays surf from an open-licensed shoreline recording and jumps to a new random point every 8 to 16 seconds, crossfading with equal power. This macro-granular approach means the swells never settle into a repeating pattern, even over hours. A light breeze sits underneath, so the sound feels like standing on the shore.',
      'The preset starts in Pure mode with no music, only waves and a little wind. Lower Warmth for a softer, more distant sea, or raise Motion for a more varied tide. For sleep, open the sleep page to add a countdown and automatic volume fade.',
    ],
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
    ogSky: 'golden',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ waves: 0.72, wind: 0.12 }),
    },
  },
  {
    slug: '/fireplace',
    shortLabel: 'Fireplace',
    pageTitle: 'Free crackling fireplace sound generator online: Sone',
    metaDescription:
      'Free crackling fireplace sound generator in your browser. Warm hearth ambience for reading and winter study, with no loop seams, ads, or account.',
    heading: 'A crackling fireplace without loop seams',
    paragraphs: [
      'Sone plays a warm hearth bed from an open-licensed fireplace recording and adds randomly timed cedar ticks and ember pops on top. The recording jumps to a new random point every 8 to 16 seconds, so the crackle never settles into a repeating pattern. A touch of vinyl dust adds a soft analog edge.',
      'The preset starts in Pure mode with no music, which suits reading, writing, and winter study. Lower Warmth to soften sharp pops, or raise it for drier, crisper embers. You can add rain or wind from the atmosphere shelf for a cabin feel.',
    ],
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
    ogSky: 'golden',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ fire: 0.72, vinyl: 0.08 }),
    },
  },
  {
    slug: '/thunderstorm',
    shortLabel: 'Thunderstorm',
    pageTitle: 'Free rain and thunderstorm sounds online, no ads: Sone',
    metaDescription:
      'Free rain and thunderstorm sound generator in your browser. Distant rolling thunder over continuous rain for sleep and focus, with no mid-roll ads or loop seams.',
    heading: 'Rain with distant rolling thunder',
    paragraphs: [
      'The thunder layer is a low-passed rumble in the 32 to 240 Hz range, so it reads as a storm far away and has no sharp cracks. Sone times each swell at random and lays it over continuous rain, so you cannot predict the next roll. The rain recording jumps to a new random point every 8 to 16 seconds, which removes any loop seam.',
      'The preset starts in Pure mode with no music and no mid-roll ads, and it keeps playing offline. Lower the thunder level for a lighter storm, or raise Warmth to soften the rain. For sleep, use the sleep page to add a countdown and automatic fade.',
    ],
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
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ rain: 0.66, thunder: 0.58 }),
    },
  },
  {
    slug: '/wind',
    shortLabel: 'Wind',
    pageTitle: 'Free wind sound generator online, soft and loop-free: Sone',
    metaDescription:
      'Free wind sound generator in your browser. A soft outdoor breeze of slow stereo gusts for writing and rest, with no loop seams, ads, or account.',
    heading: 'Soft outdoor wind without loop seams',
    paragraphs: [
      'Wind in Sone is a stereo bed of slow gusts that sweep across the left and right channels, built from an open-licensed recording. The recording jumps to a new random point every 8 to 16 seconds, so the gusts never repeat in a fixed order. The sound stays low in the spectrum and easy on the ears.',
      'The preset starts in Pure mode with no music, which suits writing, reading, and rest. Turn Motion down for a steady breeze, or raise it for stronger gusts. Playback has no ads and no account, and it continues offline.',
    ],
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
    ogSky: 'dawn',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ wind: 0.7 }),
    },
  },
  {
    slug: '/vinyl-crackle',
    shortLabel: 'Vinyl crackle',
    pageTitle: 'Free vinyl crackle sound generator online, no ads: Sone',
    metaDescription:
      'Free vinyl crackle sound generator in your browser. Warm record surface texture for lo-fi study and reading, with no harsh pops, no loop seams, and no ads.',
    heading: 'Vinyl crackle with warm, soft pops',
    paragraphs: [
      'Sone plays vinyl surface noise from an open-licensed recording and rounds its sharpest peaks with a soft-clipping curve, so the crackle sounds warm instead of piercing. Randomly timed dust specks sit on top, and the recording jumps to a new random point every 8 to 16 seconds. A little brown noise underneath fills the low end.',
      'The preset starts in Pure mode with no music, which makes a quiet lo-fi texture for studying and reading. Lower Warmth to soften the pops further. Playback has no ads, needs no account, and runs offline.',
    ],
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
    ogSky: 'golden',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ vinyl: 0.68, brown: 0.14 }),
    },
  },
  {
    slug: '/singing-bowl',
    shortLabel: 'Singing bowl',
    pageTitle: 'Free Tibetan singing bowl sound generator online: Sone',
    metaDescription:
      'Free Tibetan singing bowl sound generator in your browser. Resonant harmonic overtones for meditation, breathwork, and quiet resets, with continuous offline audio.',
    heading: 'A singing bowl with resonant overtones',
    paragraphs: [
      'Sone synthesizes the bowl from oscillators tuned to a 136.1 Hz fundamental, with overtones at 1, 2.76, 5.40, and 8.93 times that pitch, the inharmonic ratios of a real bronze bowl. Slow acoustic beating of 0.28 to 0.62 Hz gives the sound its shimmer. The hum swells and fades on a cycle of about 14 seconds.',
      'The preset plays in Pure mode with no music, so only the bowl sounds. The cycle suits meditation and breathwork: many people time a slow breath to each swell. Playback has no ads and needs no account, and it continues offline.',
    ],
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
    ogSky: 'moonlit',
    ogMode: 'relax',
    preset: {
      mode: 'pure',
      atmospheres: pureMix({ bowl: 0.64 }),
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
      'Headphones are best for stereo binaural beats because each ear needs its own tone. On laptop or phone speakers, choose Pulse in the Lab for soft isochronic pulses with the same atmospheres and music.',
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
