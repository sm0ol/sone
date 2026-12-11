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

## Testing

Use Node 24 and pnpm 11. Run `pnpm hooks:install` once per clone to enable the
tracked pre-push hook. This sets the repository's local Git hooks path to
`.githooks`. If you already have custom hooks, integrate `pnpm check` into them instead.

- `pnpm check` typechecks the app and runs the fast persistence, timer and shipped WASM regressions. No browser or audio device is required.
- `pnpm dsp:wasm` rebuilds the shared engine with LLVM and LLD. Include the updated WASM and `scripts/wasm.sha256` with DSP changes.
- `pnpm dsp:verify --quick` builds a native renderer with Clang and compares it with WASM. It also checks channel separation, beat frequency, spectral warming and speaker filtering.
- `pnpm dsp:verify` adds a ten-minute offline render using the bundled recordings. This and the following checks require FFmpeg.
- `pnpm dsp:eval` measures 15 mixes. Add `--random` to vary seeds. Renders stay in the ignored `scripts/audio-eval/out/` directory.
- `pnpm dsp:soak` renders eight hours of audio offline in fixed-size blocks. It checks silence, clipping, DSP faults and peak memory growth without saving a WAV. Use `pnpm dsp:soak 120 42` for a two-minute smoke test with seed 42.

On pull requests to main and pushes to main, GitHub Actions tests both the shipped
and rebuilt WASM and builds the PWA. Audio changes run native benchmarks. Apple
and bridge changes run unsigned Apple builds and widget tests. The weekly Audio
workflow runs randomized benchmarks and the eight-hour render. The same checks
can be started from Actions with the overnight option. Jobs use standard runners,
skip private repositories and upload no artifacts or caches.

Before release, check a timed Pure session on an iPhone with the screen locked.
Try holding the timer, resuming from the headset, reconnecting Bluetooth and
taking a call. Confirm that the same recording returns, the widget and lock
screen agree, and sleep playback ends quietly.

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
