# Sone

Free, open-source functional audio for deep focus and ADHD — built 100% in the browser with true stereo binaural beats, multiband neural amplitude modulation, procedural generative Ambient & Lo-Fi soundscapes, and zero backend cost.

## Features

- **True Stereo Binaural Beats** — Discrete L/R sine oscillators (`ChannelMergerNode`) with **Velvet Warm** comfort shaping and **Harmonic Carrier Lock** synced to the active musical key.
- **Multiband Neural Phase-Locking (AM)** — Phase-coherent 3-band Linkwitz-Riley crossover keeping piano fundamentals and sub-bass velvety smooth while subtly pulsing upper harmonics (`1.2–5.5 kHz`).
- **Hybrid Generative Audio Engine** — Endel-style breathing Ambient chapters, voice-led micro-sampled Lo-Fi grooves (395 KB open-licensed kit cached offline via PWA), and 0 KB procedural Brown, Pink, Rain, and Vinyl atmosphere layers.
- **Acoustic Print v2 Design System** — Uncoated cotton paper grain, carbon ink multiply blending, `EB Garamond` + `Courier Prime`, and a live 1px sine wave that freezes and slowly bleeds into the paper on Pause.
- **Local-First & Offline-Ready** — IndexedDB persistence (`Dexie`), drift-free Pomodoro/Countdown/Infinite timers, and PWA offline caching.

## Run Locally

```bash
pnpm install
pnpm dev
```

## Build

```bash
pnpm run build
```

## Audio Credits

Open-licensed micro-samples (MIT / CC-BY 3.0 / Public Domain) are documented in [public/samples/CREDITS.md](public/samples/CREDITS.md).
