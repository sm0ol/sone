# Sone

![Sone four circadian cotton skies](public/og/four-skies.png)

Free, open-source focus and white noise audio for the web, macOS, and iOS. No accounts, no subscriptions, no ads, and no tracking.

- Web app: [sone.audio](https://sone.audio)
- About and downloads: [sone.audio/about](https://sone.audio/about)
- YouTube sessions: [@hearsone](https://www.youtube.com/@hearsone)
- Community: [r/soneaudio](https://www.reddit.com/r/soneaudio)

## What it does

Your browser or device generates all of Sone's audio locally on a shared C++20 DSP core, compiled to a 328 KB WebAssembly AudioWorklet on the web and native C/Swift FFI on macOS and iOS. No AI audio models are used.

- Five listening modes: `Pure` (0 Hz atmosphere only), `Drift` (8 Hz alpha and theta calm), `Steady` (14 Hz sustained focus), `Pulse` (18 Hz rhythmic ADHD drive), and `Lucid` (40 Hz gamma clarity).
- True stereo binaural beats: Discrete left and right sine oscillators with Velvet Warm comfort shaping, Harmonic Carrier Lock tuned to the active musical key, and automatic speaker-safe isochronic fallback when playing without headphones.
- Multiband neural amplitude modulation: A phase-coherent 3-band Linkwitz-Riley crossover keeps piano fundamentals and sub-bass steady while pulsing upper harmonics between 1.2 and 5.5 kHz.
- Generative ambient and lo-fi engine: 12-key Markov harmony, leitmotif composition, pianist left-hand bass, and organic brushes played through an open-licensed stereo studio sample kit (Salamander Yamaha C5 Grand, Wurlitzer EP200, upright double bass, vibraphone, acoustic guitar, bowed cello, and round-robin drums).
- Ten seamless atmospheres: Spectral IFFT brown, pink, and white noise with speaker-safe output routing, plus rain, vinyl, fire, wind, waves, thunder, and a synthesized singing bowl mastered for 8-hour comfort with no repeating loop seams.
- Living circadian cotton paper: Procedural cotton rag canvas and carbon ink blending (`EB Garamond` and `Courier Prime`) that shift across Dawn, Daylight, Golden, and Moonlit skies to match your local time of day.
- Local-first and offline: IndexedDB persistence (`Dexie`), drift-free Pomodoro and countdown timers with session arcs, PWA offline caching, native Swift macOS desktop app with menu-bar controls and call auto-pause, and native iOS app with Lock Screen Live Activities and Home Screen widgets.

## Instant presets and Notion embed

Direct links open the player pre-tuned to a specific sound or timer:

- [sone.audio/brown-noise](https://sone.audio/brown-noise)
- [sone.audio/40hz-gamma](https://sone.audio/40hz-gamma)
- [sone.audio/adhd-focus](https://sone.audio/adhd-focus)
- [sone.audio/rain](https://sone.audio/rain)
- [sone.audio/binaural-beats](https://sone.audio/binaural-beats)
- [sone.audio/pomodoro](https://sone.audio/pomodoro)
- [sone.audio/sleep](https://sone.audio/sleep)

To embed a compact Sone slip inside a Notion page, paste `https://sone.audio/embed?mode=focus&sky=day` (or `?sky=moonlit` for dark dashboards) into a Notion embed block.

## Run locally

```bash
pnpm install
pnpm dev
```

Build the web app:

```bash
pnpm build
```

## Native Apple builds and video studio

```bash
# macOS desktop app (Swift)
pnpm mac:build
pnpm mac:dmg

# iOS web bundle sync and Xcode project
pnpm ios:sync
pnpm ios:open

# Render multi-hour 1080p YouTube videos and gapless 24/7 radio loops
pnpm video:render -- --preset steady --hours 3 --sky circadian
```

## Audio credits and license

All studio micro-samples and field recordings are open-licensed (CC0, CC-BY 3.0, or MIT) and documented in [public/samples/CREDITS.md](public/samples/CREDITS.md).

Licensed under the [MIT License](LICENSE).
