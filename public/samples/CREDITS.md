# OpenBrain Micro-Sample Kit — Audio Credits & Licenses

All audio samples bundled in `public/samples/` are 100% open-licensed (MIT, CC-BY 3.0, or Public Domain) for offline PWA caching and commercial/non-commercial use.

---

## Melodic Instruments (`rhodes/`, `piano/`, `bass/`, `shimmer/`)

- **Rhodes Electric Piano** (`rhodes/C2.mp3` – `C5.mp3`, 10 samples):
  - Source SoundFont: **FluidR3_GM** (`electric_piano_1`) by Frank Wen — **MIT License**
  - Pre-rendered MP3 distribution: [`gleitz/midi-js-soundfonts`](https://github.com/gleitz/midi-js-soundfonts) (`https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/electric_piano_1-mp3/`) — **CC-BY 3.0**
- **Acoustic Grand / Felt Piano** (`piano/C2.mp3` – `C5.mp3`, 10 samples):
  - Source SoundFont: **FluidR3_GM** (`acoustic_grand_piano`) by Frank Wen — **MIT License**
  - Pre-rendered MP3 distribution: [`gleitz/midi-js-soundfonts`](https://github.com/gleitz/midi-js-soundfonts) (`https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/acoustic_grand_piano-mp3/`) — **CC-BY 3.0**
- **Warm Fingered Bass** (`bass/E1.mp3` – `C3.mp3`, 5 samples):
  - Source SoundFont: **FluidR3_GM** (`electric_bass_finger`) by Frank Wen — **MIT License**
  - Pre-rendered MP3 distribution: [`gleitz/midi-js-soundfonts`](https://github.com/gleitz/midi-js-soundfonts) (`https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/electric_bass_finger-mp3/`) — **CC-BY 3.0**
- **Ambient Shimmer / Kalimba** (`shimmer/C4.mp3` – `Ab5.mp3`, 5 samples):
  - Source SoundFont: **FluidR3_GM** (`kalimba`) by Frank Wen — **MIT License**
  - Pre-rendered MP3 distribution: [`gleitz/midi-js-soundfonts`](https://github.com/gleitz/midi-js-soundfonts) (`https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/kalimba-mp3/`) — **CC-BY 3.0**

---

## Acoustic & Vintage Lo-Fi Drums (`drums/`)

- **Kick, Snare, Closed Hi-Hat, Open Hi-Hat** (`drums/kick.mp3`, `drums/snare.mp3`, `drums/hat_closed.mp3`, `drums/hat_open.mp3`):
  - Source: **Pearl Master Studio Pack 1** by **enoe**, curated via [`oramics/sampled`](https://github.com/oramics/sampled/tree/master/DRUMS/pearl-master-studio) (`kick-01.wav`, `snare-02.wav`, `hihat-closed.wav`, `hihat-open.wav`)
  - License: **Creative Commons Attribution 3.0 (CC-BY 3.0)**
  - Processing: Transcoded from 16-bit 44.1 kHz WAV to 192 kbps MP3 via FFmpeg (`libmp3lame`) for compact offline PWA precaching.
- **Sidestick / Rimshot** (`drums/rim.mp3`):
  - Source: **LinnDrum LM-2** (`stick-m.wav`) from Hyperreal Drum Machines Archive, curated via [`oramics/sampled`](https://github.com/oramics/sampled/tree/master/DM/LM-2)
  - License: **Public Domain**
  - Processing: Transcoded from 16-bit 44.1 kHz WAV to 192 kbps stereo MP3 via FFmpeg (`libmp3lame`).

---

## Atmosphere Field Recordings (`atmosphere/`)

- **Fireplace Hearth** (`atmosphere/fire.mp3`):
  - Source: [**Fireplace**](https://freesound.org/people/inchadney/sounds/132534/) by **inchadney** (Freesound #132534)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Settled late-ember section (`t=175–201s`) gently pitch-slowed to `0.80×` for unhurried hearth warmth, `48 Hz` high-pass, `7 kHz` warm rolloff, loudness normalized (`-19 LUFS` target), transcoded to `112 kbps` 44.1 kHz stereo MP3 via FFmpeg (`libmp3lame`) for universal iOS/desktop Web Audio playback and offline PWA precaching; trimmed and equal-power crossfaded at runtime in `NoiseMixer` for a zero-click seamless loop.
