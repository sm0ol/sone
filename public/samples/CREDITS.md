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
- **Steady Rain** (`atmosphere/rain.mp3`):
  - Source: [**Rain Falling On The Greenhouse**](https://freesound.org/people/WhiteNoiseSleeper/sounds/725603/) by **WhiteNoiseSleeper** (Freesound #725603)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Cleanest uninterrupted steady rainfall window (`t=148–178s`, `30.0s`, RMS std `0.26 dB`, stereo `L-R` within `0.6 dB`), 2-pole `48 Hz` high-pass, `-3.5 dB` low-shelf at `110 Hz`, smooth `9.0 kHz` warm rolloff, two-pass linear loudness normalization (`-19 LUFS` / `-2.0 dBTP` target), transcoded to `112 kbps` 44.1 kHz stereo MP3 (`411 KB`) via FFmpeg (`libmp3lame`); trimmed (`80 ms`) and equal-power crossfaded (`1.2 s`) at runtime in `NoiseMixer` for a zero-click seamless loop.
- **Gentle Ocean Waves** (`atmosphere/waves.mp3`):
  - Source: [**Gentle Waves - Quiet Beach**](https://freesound.org/people/amholma/sounds/376795/) by **amholma** (Freesound #376795)
  - License: **Creative Commons 0 (CC0 1.0 Public Domain)**
  - Processing: Calm trough-to-trough shoreline swell window (`t=22.5–56.0s`, `33.5s`, spanning three unhurried waves), 2-pole `42 Hz` high-pass, `-5.0 dB` low-shelf at `95 Hz` to tame mic sub-rumble, smooth `8.0 kHz` warm rolloff, two-pass linear loudness normalization (`-19 LUFS` / `-2.0 dBTP` target), transcoded to `112 kbps` 44.1 kHz stereo MP3 (`459 KB`) via FFmpeg (`libmp3lame`); trimmed (`80 ms`) and equal-power crossfaded (`1.2 s`) at runtime in `NoiseMixer` for a zero-click seamless loop.
