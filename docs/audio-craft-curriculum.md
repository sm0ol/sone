# Sone Audio Craft Curriculum & Vocabulary Reference

> **Purpose:** A high-signal map of **what to learn, look up, and master** to speak with complete technical authority about why Sone's audio is best-in-class—grounded in Sone's real architecture (100% browser / `WKWebView` Web Audio API, zero-backend, free, local-first, discrete true-stereo binaural beats, 3-band LR4 neural AM, procedural & sampled atmospheres, generative Ambient + Lo-Fi).

---

## How to Use This Map

This is a **syllabus and vocabulary index**, not a textbook—bring any row into a Socratic tutor session or paste its lookup keywords directly into search. The curriculum flows bottom-up along the signal chain of human attention: **Ear** (psychoacoustics) → **Brain** (neural entrainment) → **DSP** (Web Audio engineering) → **Atmosphere** (non-repeating soundscapes) → **Composition** (generative music) → **Product Moat** (competitor teardowns). Aim to explain every term in one plain-English sentence and tie it directly to an engineering choice inside Sone.

---

## Domain 1: Psychoacoustics & 8-Hour Ear Comfort

*Why most "focus audio" feels harsh after 45 minutes—and the perceptual physics required for effortless all-day listening.*

| Term / Concept | Why It Matters for Sone | Exact Lookup Keywords |
| :--- | :--- | :--- |
| **Ear canal resonance (`2–5 kHz`)** | Human ear canals naturally boost 2–5 kHz by 10–15 dB; unmanaged energy here is the #1 cause of listener fatigue and "brittle" audio, which is why Sone keeps upper-mid AM gentle and rolls off harshness. | `external ear canal resonance 3 kHz`, `pinna HRTF sensitivity peak`, `listening fatigue 2-5 kHz` |
| **Fletcher-Munson equal-loudness contours (ISO 226)** | At low focus volumes (50–65 dB SPL), ears lose bass and treble sensitivity faster than mids; Sone's warm low-end weight and velvet carrier shaping preserve fullness without forcing users to crank volume. | `ISO 226 equal-loudness contours`, `Fletcher-Munson curves low volume mixing` |
| **Spectral tilt / Pink curve (`-3 to -4.5 dB/oct`)** | Equal energy per octave (`-3 dB/oct`) sounds flat to human ears, while `-4 to -4.5 dB/oct` feels warm and non-fatiguing over 8 hours; Sone targets this slope across noise beds and master tonal balance. | `spectral tilt pink noise -3 dB per octave`, `X-curve mixing spectral slope`, `long-term average spectrum LTAS` |
| **Auditory habituation vs. fatigue** | Habituation is the brain safely pushing steady sound into the background (good for focus); fatigue is metabolic and cognitive strain from harsh spectra, static resonances, or erratic dynamics. | `auditory habituation vs listening fatigue`, `auditory scene analysis Bregman`, `cognitive load background audio` |
| **Autocorrelation & subconscious loop detection** | The human auditory cortex runs continuous pattern matching—even a 15–30 second seam or repeating bird chirp triggers micro-attention resets; Sone eliminates loops via procedural synthesis, crossfade wrapping, and generative composition. | `auditory autocorrelation loop detection`, `perceptual repetition detection noise loops`, `non-repeating soundscape` |
| **Crest factor & transient startle** | High peak-to-RMS ratios (sharp drum cracks, sudden clicks) trip the acoustic startle reflex and break flow; Sone softens transients with low-passed drums, gentle attack ramps, and warm bus glue. | `crest factor audio RMS peak ratio`, `acoustic startle reflex transients`, `transient shaping focus audio` |
| **Interaural Cross-Correlation (IACC) & stereo decorrelation** | Mono or phase-identical stereo beds sound claustrophobic "inside the skull"; decorrelated stereo noise (`IACC` near 0) creates wide, enveloping external space without distracting hard-panned gimmicks. | `Interaural Cross-Correlation IACC stereo width`, `stereo decorrelation pink noise`, `binaural spaciousness` |
| **LUFS & Loudness Range (LRA)** | Integrated LUFS keeps volume consistent across presets and modes, while tight LRA keeps focus audio steady without jarring loud swells or disappearing quiet sections. | `ITU-R BS.1770 LUFS`, `EBU R128 loudness range LRA`, `integrated vs short-term LUFS` |

---

## Domain 2: Functional Neuroscience & Brainwave Entrainment

*Separating real neuroacoustics from pseudoscience—and designing entrainment that feels musical instead of clinical.*

| Term / Concept | Why It Matters for Sone | Exact Lookup Keywords |
| :--- | :--- | :--- |
| **Binaural beats vs. Isochronic tones vs. Monaural beats** | Binaural beats are synthesized inside the brainstem (superior olivary complex) from discrete L/R tones and require headphones; isochronic tones pulse a single carrier in amplitude so they work over speakers (`src/audio/binaural.ts` auto-switches by output route); monaural beats sum acoustically before the ear. | `binaural vs monaural vs isochronic beats`, `superior olivary complex binaural beats`, `Gerald Oster auditory beats` |
| **Frequency-Following Response (FFR) & Neural Phase-Locking** | Cortical and brainstem neurons fire in phase with periodic acoustic envelopes up to ~40–50 Hz; Sone leverages subtle envelope modulation to nudge neural oscillations without harsh audible pulsing. | `auditory Frequency-Following Response FFR`, `neural phase-locking amplitude modulation`, `auditory steady-state response ASSR` |
| **AM depth, modulation index & sidebands** | Multiplying a carrier by a modulating sine creates sidebands (`fc ± fm`); excessive modulation depth sounds like nauseating helicopter tremolo, so Sone caps neural AM at `24%` (`MAX_MUSIC_MOD_INDEX = 0.24`) with perceptual scaling (`depth^1.25`) and RMS loudness compensation. | `amplitude modulation index sidebands audio`, `AM modulation depth perception`, `RMS normalization AM tremolo` |
| **Carrier frequency comfort zone (`140–240 Hz`)** | Binaural perception peaks below ~500 Hz and feels warmest around 140–240 Hz (avoiding sub-100 Hz mud and >400 Hz buzz); Sone's **Harmonic Carrier Lock** snaps the carrier to the active musical key so the beat sits invisibly inside the harmony. | `binaural beat optimal carrier frequency`, `binaural pitch sensitivity curve`, `harmonic carrier tuning` |
| **Linkwitz-Riley (LR4) phase-coherent crossovers** | Cascading two 2nd-order Butterworth filters (`Q = 1/√2`) yields a 24 dB/oct crossover that sums flat (`0 dB`) in phase; Sone's 3-band rack (`src/audio/neuralDsp.ts`) keeps `< 1.2 kHz` fundamentals and `> 5.5 kHz` air 100% clean while applying subtle quadrature AM only to `1.2–5.5 kHz` (plus a 5.5 kHz allpass on the low band for phase alignment). | `Linkwitz-Riley 4th order crossover LR4`, `3-band LR4 allpass phase matching`, `multiband amplitude modulation phase coherence` |
| **EEG frequency bands (Delta / Theta / Alpha / SMR / Beta / Gamma)** | Maps target beat/AM rates to mental states: Delta (`1–4 Hz`, deep sleep), Theta (`4–8 Hz`, drift/meditation), Alpha (`8–12 Hz`, calm alert), SMR (`12–15 Hz`, calm ADHD focus without anxiety), Beta (`15–30 Hz`, active cognition), Gamma (`30–45 Hz`, high-intensity salience). | `EEG frequency bands SMR 12-15 Hz`, `sensorimotor rhythm ADHD neurofeedback`, `beta vs alpha entrainment focus` |
| **Brainwave Session Arcs** | Abrupt frequency jumps feel jarring; Sone's `sessionArc.ts` uses cosine easing to glide from calm Alpha (`10 Hz`) into target Sustain and gently land back at Alpha/Theta (or ramp continuously down to `2.5 Hz` Delta for Bedside Sleep Descent). | `entrainment ramp session arc`, `cosine easing frequency ramp`, `sleep onset delta descent` |
| **Pink-masked carriers** | Bare sine waves expose ear resonances and feel sterile; layering Velvet sub-octave warmth (`-18 dB`) and soft pink/brown atmospheric beds masks carrier edges so entrainment disappears into organic texture. | `auditory masking pink noise pure tone`, `critical band masking psychoacoustics`, `masked binaural beats` |

---

## Domain 3: Real-Time DSP & Web Audio Engineering

*How Sone delivers studio-grade, glitch-free sound inside a browser tab and iOS/macOS `WKWebView` with zero servers.*

| Term / Concept | Why It Matters for Sone | Exact Lookup Keywords |
| :--- | :--- | :--- |
| **`AudioContext` vs. `OfflineAudioContext`** | `AudioContext` renders live 128-sample blocks in real time; `OfflineAudioContext` renders faster-than-real-time buffers (ideal for pre-baking heavy impulse responses, noise beds, or seamless stems without CPU spikes). | `Web Audio AudioContext vs OfflineAudioContext`, `Web Audio 128 sample render quantum` |
| **`AudioWorklet` vs. standard graph & `SecureContext` / `WKWebView` tradeoffs** | `AudioWorklet` unlocks custom per-sample DSP off the main thread, but requires a Secure Context (HTTPS/localhost) and carries `WKWebView` bundling, CORS, and Safari lifecycle quirks; native C++ graph nodes (`BiquadFilterNode`, `OscillatorNode`, `GainNode`, `ChannelMergerNode`) run natively at near-zero JS overhead everywhere. | `AudioWorklet SecureContext WKWebView`, `Web Audio native nodes vs AudioWorklet performance`, `iOS WKWebView AudioWorklet quirks` |
| **Biquad filters (LP / HP / Shelf / Bell / Allpass / Q factor)** | The workhorse 2nd-order IIR filter behind Sone's tonal shaping, LR4 crossovers (`Q = 0.7071`), velvet carrier roll-off, and phase-matching allpass networks—understanding `Q` prevents resonant ringing and ear fatigue. | `Audio EQ Cookbook Robert Bristow-Johnson`, `Web Audio BiquadFilterNode Q factor`, `allpass filter phase response` |
| **Static `ConvolverNode` IR vs. Modulated FDN / Dattorro reverb** | `ConvolverNode` uses partitioned FFT convolution of a fixed impulse response (fast and lush in Web Audio, as used in Sone's synth reverb); modulated Feedback Delay Networks (FDN) and Dattorro tanks add subtle time-varying chorus to eliminate metallic static ringing over long holds. | `Web Audio ConvolverNode partitioned convolution`, `Feedback Delay Network FDN reverb`, `Jon Dattorro Effect Design reverb` |
| **Pre-delay & reverb send high-passing** | Adding 15–40 ms pre-delay preserves dry note clarity before the wash enters, while high-passing reverb sends (`150–300 Hz`, the "Abbey Road trick") prevents low-end mud from swallowing bass and Rhodes fundamentals. | `reverb pre-delay clarity`, `Abbey Road reverb trick high-pass send` |
| **Soft-clipping `WaveShaperNode` saturation** | Gentle `tanh`-style transfer curves add warm even/odd low-order harmonics and smoothly round off peaks without harsh digital clipping (`createWarmSaturationCurve` in Sone's Lo-Fi engine). | `Web Audio WaveShaperNode tanh soft clipping`, `oversampling WaveShaperNode aliasing` |
| **`DynamicsCompressorNode` (glue vs. brickwall)** | Low ratio (`1.5:1–2.5:1`) with slow attack/release provides gentle mix "glue" that keeps multiple layers cohesive; high ratio (`12:1–20:1`) + fast attack acts as a safety ceiling against unexpected summed peaks. | `Web Audio DynamicsCompressorNode glue vs limiter`, `master bus compression attack release` |
| **Exponential parameter smoothing (`setTargetAtTime`)** | Abrupt `.value = x` assignments create audible clicks ("zipper noise"); `setTargetAtTime(target, now, tau)` applies a 1-pole exponential decay (`~99%` settled in `5 * tau`), powering Sone's `smoothParam` helper for click-free slider and bypass transitions. | `Web Audio setTargetAtTime timeConstant`, `zipper noise audio parameter smoothing`, `de-zippering AudioParam` |
| **Node pooling & GC jitter prevention** | Allocating thousands of short-lived nodes or large Float32Arrays triggers JavaScript garbage-collection pauses that cause scheduling jitter; Sone pairs a dedicated Web Worker lookahead clock (`clockWorker.ts`) with persistent voice buses and pre-allocated buffers. | `A Tale of Two Clocks Chris Wilson Web Audio`, `Web Audio garbage collection jitter`, `Web Worker lookahead audio scheduler` |

---

## Domain 4: Infinite, Non-Repeating Atmospheres

*How to make 0 KB procedural textures and compact micro-samples feel alive for 8 straight hours without a single recognizable loop.*

| Term / Concept | Why It Matters for Sone | Exact Lookup Keywords |
| :--- | :--- | :--- |
| **White / Pink (Paul Kellet) / Brown (Brownian) / Velvet noise** | White (`0 dB/oct`) sounds hissy; Pink (`-3 dB/oct`, approximated efficiently via Paul Kellet's 7-pole IIR filter) sounds balanced; Brown (`-6 dB/oct`, integrated white noise) provides deep womb-like rumble; Velvet noise (sparse random `±1` impulses) yields silky, metallic-free diffusion for reverb IRs and fine rain texture. | `Paul Kellet pink noise filter`, `Brownian noise leaky integrator`, `velvet noise sparse impulse reverb` |
| **`1/f` fractional Brownian drift (Voss-McCartney) vs. periodic sine LFOs** | Periodic sine LFOs sound mechanical and hypnotic in a bad way once the ear locks onto their cycle; `1/f` pink-spectrum drift (Voss-McCartney algorithm) evolves organically across seconds and minutes like real wind and ocean swells. | `Voss-McCartney algorithm 1/f noise`, `fractional Brownian motion modulation`, `pink noise LFO organic modulation` |
| **Mutually-prime / incommensurable loop lengths & LCM** | Layering independent streams of co-prime or irrational lengths (e.g., `17.3 s`, `23.7 s`, `31.1 s`) pushes the combined repeat period (their Least Common Multiple) to hours or years, defeating loop detection cheaply. | `incommensurable loop lengths ambient`, `polyrhythmic LCM non-repeating loops` |
| **Stationary Bed + Poisson Event Scatterer architecture** | Real environments aren't flat noise—they are a continuous spectral bed (distant wind/surf/rain sheet) plus stochastically timed foreground micro-events (raindrops, hearth crackles, thunder rumbles) governed by a Poisson process (exponential inter-arrival times). | `Poisson process audio event scatterer`, `exponential distribution inter-arrival time sound design`, `procedural rain fire synthesis` |
| **Granular synthesis & Hann windowing** | Slicing a compact real recording into overlapping 30–150 ms grains multiplied by a smooth Hann (`raised-cosine`) envelope lets Sone stretch and re-order sampled atmospheres endlessly with zero clicks or seam memory. | `granular synthesis Hann window overlap-add`, `Curtis Roads Microsound granular`, `asynchronous granular texture` |
| **Minnaert bubble acoustics (rain)** | A raindrop's signature "plip" isn't impact noise—it's a trapped air bubble oscillating at the Minnaert resonance frequency and gliding upward in pitch as it rises; modeling short pitch-swept damped sines makes procedural rain sound uncanny and organic. | `Minnaert resonance bubble acoustics`, `procedural rain drop synthesis pitch glide`, `Andy Farnell Designing Sound rain` |

---

## Domain 5: Generative Composition & Expressive Sampling

*Why Sone's Ambient and Lo-Fi engines feel like a living musician in the room instead of a looped playlist or robotic MIDI demo.*

| Term / Concept | Why It Matters for Sone | Exact Lookup Keywords |
| :--- | :--- | :--- |
| **Brian Eno's *Music for Airports* polyphonic tape-loop principle** | Independent voice loops of unequal lengths drift in and out of harmonic alignment, generating infinite fresh phrasing from minimal material—the direct philosophical ancestor of Sone's breathing Ambient chapters (`ambientSynth.ts`). | `Brian Eno Music for Airports tape loop lengths`, `generative music phase shifting` |
| **Markov chains for functional harmony** | Weighted transition matrices let chords move with real musical tension and release (e.g., `ii → V → I`, deceptive detours to `vi`) while preventing stale 4-bar loops or random atonal wandering. | `Markov chain chord progression generative music`, `harmonic transition matrix algorithmic composition` |
| **Minimal-motion voice leading** | Moving each chord voice by the smallest possible semitone/whole-tone step (keeping common tones held) eliminates distracting melodic jumps so harmony melts smoothly underneath deep work. | `parsimonious voice leading neo-Riemannian`, `minimal voice movement jazz comping` |
| **Modal color palettes (Dorian, Lydian, Natural Minor, Quartal / Suspended)** | Avoiding strong classical dominant-tonic (`V7 → I`) cadences prevents the brain from expecting an "ending"; Lydian (`#4`), Dorian (`♮6`), and quartal/sus2 voicings float effortlessly in timeless focus states. | `modal harmony ambient music Lydian Dorian`, `quartal harmony suspended voicings`, `non-functional ambient harmony` |
| **Antecedent-consequent phrasing & chord-tone gravity** | Expressive lead motifs breathe in question-and-answer arcs with space between phrases and land predominantly on stable chord tones (`1, 3, 5, 7, 9`), keeping melodies musical without hijacking verbal working memory. | `antecedent consequent musical phrasing`, `chord-tone targeting melody generation`, `negative space ambient phrasing` |
| **Micro-timing / J Dilla swing** | Pushing hats, snares, or chord roll offsets by 5–30 ms off the rigid grid (unquantized pocket) creates warm human groove and eliminates the robotic "grid tension" of cheap beat loops (`swingRatio` and rolled strums in `lofiSynth.ts`). | `J Dilla micro-timing unquantized swing`, `expressive microtiming groove psychology`, `swing ratio 16th note pocket` |
| **Velocity-to-timbre mapping & round-robin sampling** | Real instruments get brighter as they are struck harder and never sound identical twice; coupling velocity to filter cutoff + tiny pitch/attack variations and cycling sample layers kills the robotic **"machine-gun effect"** even within Sone's ultra-compact 395 KB offline kit. | `machine-gun effect round-robin sampling`, `velocity to filter cutoff timbre mapping`, `expressive micro-sampling` |

---

## Domain 6: Competitor Teardown Talking Points

*Know what every competitor actually does well, where their architecture breaks down over an 8-hour workday, and how Sone's design wins cleanly.*

| Product | What They Get Right | Where Fatigue / Friction Creeps In | How Sone Beats Them |
| :--- | :--- | :--- | :--- |
| **Brain.fm** | Pioneered mainstream research-backed neural AM ("neural phase locking") with high-production composed tracks and clear mode framing. | **Pre-rendered cloud stems** require subscription (`~$10–15/mo`) and streaming; strong broadband AM can feel warbly/fatiguing on pianos & vocals; track catalogs eventually become recognizable. | **3-band LR4 phase-coherent AM** keeps `<1.2 kHz` fundamentals and `>5.5 kHz` air 100% clean (zero piano wobble), runs **100% live & offline** in-browser/WKWebView, and is **free with zero backend**. |
| **Endel** | Best-in-class aesthetic polish, circadian/biometric narrative, and genuinely pleasant minimal generative stems. | Heavy paywall + subscription lock-in; stem-based loops can feel thin or repetitive across long sessions; **no true discrete stereo binaural engine** or user-tunable carrier/beat control. | Combines Endel-caliber breathing **Ambient chapters + expressive Lo-Fi** with **first-class true-stereo binaural beats** (Harmonic Carrier Lock + Velvet Warm mode) and transparent local-first control. |
| **myNoise** | Brilliant psychoacoustic craft by Stéphane Pigeon—10-band spectral sliders, audiometric calibration, and deep masking soundscapes. | Dated UI/UX; relies on downloading pre-recorded audio banks; **no generative music engine** (Ambient/Lo-Fi) and no multiband neural AM over musical harmony. | Pairs procedural + sampled non-repeating atmospheres with **real-time generative music, LR4 neural AM, and binaural/isochronic entrainment** in a calm, modern Acoustic Print interface. |
| **Dark Noise** | Fast, native Apple-ecosystem UX, great widget/Shortcut polish, and clean mixable ambient presets. | **Short sampled loops** become subtly detectable to sensitive listeners over multi-hour sessions; purely passive noise mixer with **zero music synthesis or neuroacoustic entrainment**. | Delivers **infinite non-repeating procedural beds + seamlessly crossfaded samples**, plus full generative Ambient/Lo-Fi and **Session Arc brainwave entrainment**—including iOS/macOS native shell support. |
| **A Soft Murmur** | Zero-friction web simplicity; iconic multi-slider ambient mixer anyone understands in 3 seconds. | Audible sample loops after minutes of focused listening; flat static mixing with no tonal fatigue control, no generative music, and no neural entrainment. | Keeps the same **instant zero-login web simplicity** while upgrading every layer under the hood: true-stereo binaural synthesis, LR4 neural AM, generative harmony, and offline PWA persistence. |

### Crisp Elevator Talking Points (Sone's Architectural Moat)
- **Zero-Wobble Entrainment:** Most apps either slap audible tremolo across the whole mix (making piano/bass wobble) or hide behind opaque marketing. Sone splits music with a **phase-coherent 3-band Linkwitz-Riley (LR4) crossover**, leaving bass/chords (`<1.2 kHz`) and air (`>5.5 kHz`) untouched while applying silky, RMS-normalized quadrature AM (`≤24%`) strictly to upper harmonics (`1.2–5.5 kHz`).
- **True-Stereo, Key-Locked Binaural Beats:** Instead of blurry panned oscillators, Sone isolates L/R carriers and Velvet `-18 dB` sub-octaves through a discrete `ChannelMergerNode`, locks the carrier harmonically to the active musical key, and automatically switches to speaker-safe isochronic pulsing when headphones aren't connected.
- **Infinite, Local-First, Zero-Backend:** Everything—generative Ambient chapters, voice-led Lo-Fi grooves over a 395 KB offline micro-sample kit, and 0 KB procedural atmospheres—synthesizes live on-device via Web Audio API / `WKWebView`. No streaming bills, no paywalls, no recognizable MP3 loops, and instant offline launch.

---

## Curated Lookup List (Foundational Books, Papers, Talks & Search Queries)

*Canonical, battle-tested primary sources—zero fluff.*

### Foundational Books & Textbooks
1. **Floyd E. Toole — *Sound Reproduction: The Acoustics and Psychoacoustics of Loudspeakers and Rooms*** (Routledge) — The bible on spectral balance, ear sensitivity, room reflections, and why audio sounds fatiguing vs. effortless.
2. **Brian C. J. Moore — *An Introduction to the Psychology of Hearing*** (Brill) — Definitive textbook on critical bands, auditory masking, equal-loudness contours, and binaural perception.
3. **Julius O. Smith III — CCRMA Online DSP Books** (*Introduction to Digital Filters*, *Physical Audio Signal Processing*, *Spectral Audio Signal Processing*, free at Stanford CCRMA) — Rigorous, readable DSP foundations for biquads, allpass networks, and delay-based reverbs.
4. **Curtis Roads — *Microsound*** (MIT Press, 2001) — Canonical reference on granular synthesis, windowing (Hann/Gaussian), and stochastic event clouds.
5. **Will Pirkle — *Designing Audio Effect Plugins in C++*** (Routledge) — Clear, practical math for Linkwitz-Riley crossovers, soft-clipping waveshapers, dynamics compressors, and modulated delay lines.
6. **Andy Farnell — *Designing Sound*** (MIT Press, 2010) — The practical handbook on procedural physical modeling of natural soundscapes (rain, wind, fire, water) from first principles.

### Seminal Papers, Talks & Specifications
7. **Brian Eno — *"Generative Music"*** (1996 Imagination Conference lecture / *In Motion Magazine*) — The foundational manifesto on designing musical systems as seeds rather than fixed recordings.
8. **Gerald Oster — *"Auditory Beats in the Brain"*** (*Scientific American*, Vol. 229, No. 4, 1973) — Classic foundational study on binaural beat perception, carrier frequency range, and brainstem processing.
9. **Jon Dattorro — *"Effect Design, Part 1: Reverberator and Other Filters"*** (*Journal of the Audio Engineering Society*, Vol. 45, No. 9, 1997) — The landmark architecture for lush, modulated algorithmic reverberation.
10. **Robert Bristow-Johnson — *"Audio EQ Cookbook"*** (MusicDSP / W3C) — The exact biquad filter equations implemented inside Web Audio's `BiquadFilterNode`.
11. **Paul Kellet — *"Instrumentation-grade Pink Noise Filter"*** (MusicDSP archive, 1999) — The canonical lightweight IIR filter for generating accurate `-3 dB/oct` pink noise in real time.
12. **Martin Gardner — *"White and brown music, fractal curves and one-over-f fluctuations"*** (*Scientific American*, April 1978) — Introduces Richard Voss's `1/f` music research and the Voss-McCartney algorithm.
13. **Marcel Minnaert — *"On Musical Air-Bubbles and the Sounds of Running Water"*** (*Philosophical Magazine*, 1933) — The physics behind raindrop and stream bubble resonance.
14. **W3C Web Audio API Specification** + **Chris Wilson — *"A Tale of Two Clocks"*** (`web.dev`) — Authoritative references for `AudioContext`, `setTargetAtTime`, `AudioWorklet`, and drift-free Web Worker lookahead scheduling.
15. **ITU-R BS.1770 / EBU R128** + **Stéphane Pigeon's *myNoise* Calibration Notes** (`mynoise.net`) — Industry loudness standards (LUFS/LRA) and real-world acoustic engineering notes on masking and ear comfort.

### High-Yield Search Queries for Deep Dives
- `"Linkwitz-Riley" 3-band crossover "allpass" phase alignment`
- `"auditory steady-state response" amplitude modulation depth focus EEG`
- `"Voss-McCartney" 1/f pink noise modulation ambient synthesis`
- `"Chris Wilson" "A Tale of Two Clocks" Web Audio scheduling`
- `"Minnaert" bubble frequency procedural rain Web Audio`
- `"equal-power crossfade" seamless audio buffer loop`
