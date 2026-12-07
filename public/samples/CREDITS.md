# Sone Heirloom Studio Sample Kit — Audio Credits & Licenses

All audio samples bundled in `public/samples/` are 100% open-licensed (CC0 1.0 Public Domain or CC-BY 3.0) for offline PWA caching and commercial/non-commercial distribution.

---

## Multi-Velocity Melodic Instruments (`piano/`, `rhodes/`, `bass/`, `shimmer/`, `cello/`, `guitar/`)

- **Yamaha C5 Grand / Felt Piano** (`piano/C2_soft.mp3` – `C5_med.mp3`, 26 samples — 13 minor-third anchors × 2 real velocity layers `v3` *pp* & `v8` *mf*):
  - Source: **Salamander Grand Piano** by **Alexander Holm**, curated via [`sfzinstruments/SalamanderGrandPiano`](https://github.com/sfzinstruments/SalamanderGrandPiano)
  - License: **Creative Commons Attribution 3.0 Unported (CC-BY 3.0)**
  - Processing: Silence-trimmed, `28 Hz` HPF, 4.8s natural acoustic decay tail, studio peak-calibrated (`-9.5 dBFS` soft / `-5.5 dBFS` med), encoded to `128 kbps` 44.1 kHz stereo MP3 via FFmpeg (`libmp3lame`).
- **Vintage Wurlitzer EP200 Electric Piano** (`rhodes/A1_soft.mp3` – `Db5_med.mp3`, 16 samples — real `pp` & `mp` velocity layers with exact SFZ concert-pitch `tuneCents` calibration):
  - Source: **Greg Sullivan's Electric Pianos (`Wurlitzer EP200`)** by **Greg Sullivan**, curated via [`sfzinstruments/GregSullivan.E-Pianos`](https://github.com/sfzinstruments/GregSullivan.E-Pianos)
  - License: **Creative Commons Attribution 3.0 Unported (CC-BY 3.0)**
  - Processing: Silence-trimmed, `32 Hz` HPF, 4.2s natural reed decay tail, studio peak-calibrated (`-9.5 dBFS` soft / `-5.5 dBFS` med), encoded to `128 kbps` 44.1 kHz stereo MP3.
- **Acoustic Upright Double Bass (Pizzicato)** (`bass/Eb1_soft.mp3` – `C3_med.mp3`, 14 samples — 7 anchors × 2 real velocity layers `p` & `m`):
  - Source: **Rubner Double Bass Pizzicato** by **D. Smolken / Karoryfer Samples**, curated via [`danigb/samples`](https://github.com/danigb/samples/tree/master/audio/dsmolken/double-bass)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Silence-trimmed, `28 Hz` HPF, 3.1s woody decay bloom, peak-calibrated (`-8.5 dBFS` soft / `-5.0 dBFS` med), encoded to `128 kbps` 44.1 kHz stereo MP3.
- **Soft-Mallet Vibraphone Shimmer** (`shimmer/C3_soft.mp3` – `E5_med.mp3`, 18 samples — 9 anchors × 2 real velocity layers `v1` & `v2`, FFT concert-pitch verified):
  - Source: **Versilian Community Sample Library (`VCSL` — Vibraphone, Soft Mallets)** by **Sam Gossner / Versilian Studios**, via [`sgossner/VCSL`](https://github.com/sgossner/VCSL)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Silence-trimmed, `60 Hz` HPF, 4.5s luminous yarn-mallet tail, peak-calibrated (`-9.5 dBFS` soft / `-6.0 dBFS` med), encoded to `128 kbps` 44.1 kHz stereo MP3.
- **Intimate Bowed Solo Cello** (`cello/C2_soft.mp3` – `C4_med.mp3`, 18 samples — 9 minor-third anchors × 2 real bow dynamics `p` & `mp`, FFT concert-pitch verified):
  - Source: **Karoryfer + Bigcat Cello** by **D. Smolken / Karoryfer Samples & Bigcat Instruments**, curated via [`sfzinstruments/karoryfer-bigcat.cello`](https://github.com/sfzinstruments/karoryfer-bigcat.cello)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Silence-trimmed, `48 Hz` HPF, gentle `3.2 kHz` bow-warmth LPF, 4.8s bowed sustain with smooth tail fade, peak-calibrated (`-9.5 dBFS` soft / `-6.5 dBFS` med), encoded to `96 kbps` 44.1 kHz mono MP3.
- **Warm Fingerpicked Acoustic Guitar** (`guitar/E2_soft.mp3` – `A4_med.mp3`, 22 samples — 11 minor-third anchors × 2 real velocity layers `vl1` & `vl2`, FFT concert-pitch verified):
  - Source: **Karoryfer Shinyguitar (Acoustic Mic)** by **D. Smolken / Karoryfer Samples**, curated via [`sfzinstruments/karoryfer.shinyguitar`](https://github.com/sfzinstruments/karoryfer.shinyguitar)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Silence-trimmed, `62 Hz` HPF, gentle `4.8 kHz` warmth LPF, 3.8s natural wood decay tail, peak-calibrated (`-9.5 dBFS` soft / `-6.0 dBFS` med), encoded to `96 kbps` 44.1 kHz mono MP3.

---

## Round-Robin Acoustic Studio Drums (`drums/`)

- **Warm Studio Kit Kicks, Snares & Primary Hi-Hats** (`drums/kick_1–3.mp3`, `snare_soft_1–2.mp3`, `snare_med_1–2.mp3`, `hat_closed_med_1.mp3`, `hat_open_1.mp3`):
  - Source: **Pearl Master Studio Pack 1** (`kick-01.wav`, `snare-01.wav`, `snare-02.wav`, `snare-03.wav`, `hihat-closed.wav`, `hihat-open.wav`) by **enoe**, curated via [`oramics/sampled`](https://github.com/oramics/sampled/tree/master/DRUMS/pearl-master-studio)
  - License: **Creative Commons Attribution 3.0 (CC-BY 3.0)**
- **Acoustic Cross-Stick Rim, Soft Round-Robin Hi-Hats & Small Shaker** (`drums/rim_1–2.mp3`, `hat_closed_soft_1–2.mp3`, `hat_closed_med_2.mp3`, `hat_open_2.mp3`, `shaker_1–2.mp3`):
  - Source: **Versilian Community Sample Library (`VCSL`)** by **Sam Gossner / Versilian Studios** (`Snare Drum, Modern 2` Cross-Stick, `Hi-Hat Cymbal`, `Shaker, Small`), via [`sgossner/VCSL`](https://github.com/sgossner/VCSL)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
- Processing: Silence-trimmed to tight onset (`-52 dB`), natural room decay tails, velocity-tiered peak normalization, encoded to `160 kbps` 44.1 kHz stereo MP3 for non-repeating round-robin playback.

---

## Atmosphere Field Recordings (`atmosphere/`)

- **Fireplace Hearth** (`atmosphere/fire.mp3`):
  - Source: [**Fireplace**](https://freesound.org/people/inchadney/sounds/132534/) by **inchadney** (Freesound #132534) — **CC0 1.0 Public Domain**
- **Steady Rain** (`atmosphere/rain.mp3`):
  - Source: [**Rain Falling On The Greenhouse**](https://freesound.org/people/WhiteNoiseSleeper/sounds/725603/) by **WhiteNoiseSleeper** (Freesound #725603) — **CC0 1.0 Public Domain**
- **Gentle Ocean Waves** (`atmosphere/waves.mp3`):
  - Source: [**Gentle Waves - Quiet Beach**](https://freesound.org/people/amholma/sounds/376795/) by **amholma** (Freesound #376795) — **CC0 1.0 Public Domain**
- **Vinyl, Pine Wind & Distant Thunder** (`atmosphere/vinyl.mp3`, `wind.mp3`, `thunder.mp3`):
  - Open-licensed **CC0 1.0 Public Domain** field recordings, processed and driven at runtime by Sone's equal-power macro-granular dual-stream crossfade engine + Poisson micro-event scatterer.
