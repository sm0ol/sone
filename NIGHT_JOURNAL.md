# Sone — Overnight Craft Journal

*Started: 2026-12-03 ~22:00 MST*
*Collaborator: Antigravity (Neon) — Autonomous Overnight Build*
*Baseline Commit: `0d7aa3c` (live on https://sm0ol.github.io/sone/)*

---

## Opening Intent & North Star

Before touching a single file tonight, I want to anchor on what Sam actually responded to most strongly today — because that tells us Sone's real soul:

1. **The Paused Wave Line is Sone's Signature Material Metaphor:**
   A crisp `1px` wet forest-ink line when sound is alive, freezing at its exact silhouette when paused and slowly bleeding through capillary cotton-paper layers over 4 seconds — then wicking snappily back taut in 440ms on Play.
   - *Rule for tonight:* **Restraint.** Never plaster capillary blur everywhere until it becomes a gimmick. Use that ink-soak physics in **3–4 deliberate, meaningful touchpoints** where "active = crisp wet ink, resting/completed = soaked into cotton paper" tells a true physical story.

2. **Clinical Labels Break the Spell:**
   `"Focus  ADHD  Gamma  Relax"` felt sterile and clinical on handmade cotton stationery bathed in golden-hour or moonlit window light.
   - Every word on the page should feel **organic, calm, tactile, and self-evident** — honoring neurodivergent / ADHD minds *through how the audio feels* rather than stamping a clinical diagnosis across the top of the page.

3. **Make Sone Feel Like an Heirloom Instrument, Not a 5-Minute Web App:**
   - **Cohesive Brand Identity:** A bespoke Sone wordmark + acoustic wave emblem that breathes with the exact same ink physics as the player lines.
   - **Brainwave Session Arcs:** Real guided frequency journeys (`Entry → Peak Sustain → Gentle Landing`) during timed sessions.
   - **Unique Wave-Etched Completion Ink Stamps & Quiet Ledger:** When you finish a focus block, Sone presses a one-of-a-kind hand-inked seal onto the sheet containing a miniature imprint of *that session's actual wave* — no two stamps ever identical.
   - **Presence Outside the Tab:** Floating Mini-Slip via Document Picture-in-Picture, live `512×512` circadian cotton-paper MediaSession artwork for lock screen / Control Center, and a dynamic live tab favicon.
   - **Pressings Foundation + Subtle Tactile Foley + Smoother Audio Transitions:** Clean zero-backend architecture for curated CC0/ACE-Step pressings routed through Velvet Binaural Beats, plus ultra-quiet physical pen/paper micro-foley and smoother skip crossfades.

4. **Checkpoint Discipline:**
   Every chapter gets its own clean `npm run build` verification, visual screenshot check, journal entry, and local git commit so Sam can inspect, cherry-pick, or revert any piece cleanly in the morning. *(Keeping everything local/sandboxed overnight so zero permission prompts interrupt the run; ready for a single `git push` in the morning!)*

---

## Planned Chapters

- **Chapter 1:** Wordmark, Emblem, Organic Mode Naming (`Steady`, `Pulse`, `Lucid`, `Drift`) & Restraint-First Ink Language
- **Chapter 2:** Brainwave Session Arcs (`Entry → Sustain → Landing`) + 1px Hairline Arc Thread
- **Chapter 3:** Unique Wave-Etched Completion Ink Stamps (Hanko Seal) & Quiet Session Ledger
- **Chapter 4:** Presence Outside the Tab — Floating Mini-Slip (Document PiP), Live `512×512` Artwork & Dynamic Favicon
- **Chapter 5:** Sone Pressings Engine (CC0 Streaming Layer), Optional Tactile Micro-Foley & Smooth Skip Crossfade
- **Chapter 6:** Final Desktop + Mobile (`390×844`) Visual Audit, Build Check & Morning Notes


---

## Chapters 1 & 2 — Brand Identity, Organic Mode System & Brainwave Session Arcs

### Why `"Steady / Pulse / Lucid / Drift"` Replaced `"Focus / ADHD / Gamma / Relax"`
Looking at the old header strip (`Focus  ADHD  Gamma  Relax`) against handmade cotton stationery in moonlit twilight, the clash was obvious:
- `"ADHD"` is a clinical diagnostic label — helpful for marketing SEO, jarring when you're actually trying to exhale and drop into flow.
- `"Gamma"` is neuroscience lab jargon that forces non-technical listeners to wonder what it feels like.
- `"Focus"` and `"Relax"` are fine, just slightly generic.

I tested several quartets before settling on **`Steady · Pulse · Lucid · Drift`**:
- **Rejected:** `Deep / Drive / Bright / Rest` (felt like car driving modes), `Anchor / Kinetic / Prism / Float` (a bit precious/abstract), `Work / Flow / Peak / Calm` (too SaaS productivity).
- **Chosen:**
  - **`Steady`** (`focus`, 14 Hz Beta) — *Deep sustained work*
  - **`Pulse`** (`adhd-beta`, 18 Hz Beta + brown noise floor) — *Rhythmic kinetic drive*
  - **`Lucid`** (`adhd-gamma`, 40 Hz Gamma) — *Crisp high-clarity alertness*
  - **`Drift`** (`relax`, 8 Hz Alpha + ambient rain) — *Unhurried calm & reset*

Each word is 1–2 syllables, feels natural in `EB Garamond`, evokes both the **sound texture** and the **mental state**, and keeps all internal IDs (`focus`, `adhd-beta`, `adhd-gamma`, `relax`) unchanged so IndexedDB history and `#mix=` links remain 100% backward-compatible. Adding a single quiet italic `EB Garamond` cue directly underneath (*Deep sustained work*) ensures first-time visitors immediately understand each mode without cluttering the strip with technical Hz badges.

### Spreading the Paused-Line Capillary Character (With Restraint)
To avoid "one trick plastered everywhere," I limited the ink-bleed physics to **three meaningful echoes** where *active = crisp wet ink, resting = soaked into cotton paper*:
1. **The Sone Mark (`SoneMark.tsx`):** A bespoke `28×20` open damped-sine curve passing through a faint calligraphic parenthesis arc (replacing the plain boxed icon). When paused, the mark's wave softens slightly into the paper tooth (`#ink-bleed`, muted carbon); when playing, it snaps crisp in `#2A4B3A` forest ink. Synced `public/icon.svg` and the PNG PWA icons (`192`, `512`, `apple-touch-icon`) to match.
2. **Active Mode Underline:** Replaced the rigid CSS `border-bottom` with a tapered hand-inked SVG brush stroke that gently softens (`blur(0.6px)`, `0.52` opacity) when paused and pulls taut when playing.
3. **Ink-Pressed Play Seal:** Added a whisper-subtle `#ink-bleed` capillary perimeter ring (`::after`, `mix-blend-mode: multiply`, zero shadow/glow) around the 60px circular Play/Pause seal so it looks stamped with heavy wet ink rather than pasted as a crisp vector disc.

### Brainwave Session Arcs (`src/audio/sessionArc.ts`)
Timed sessions (`25m`, `50m`, `90m`, and Pomodoro work blocks) now automatically run a smooth cosine-eased 3-stage neuro-acoustic frequency journey without mutating your saved preset config:
- **Settling in** (first ~12–14%, capped at 3 min): eases gently from calm `10 Hz Alpha` up into your target frequency (`14 Hz` / `18 Hz` / `40 Hz`, or gently down `10 → 8 Hz` for `Drift`).
- **Deep flow** (middle ~78%): holds target beat cleanly with Harmonic Carrier Lock.
- **Easing out** (final ~8–10%, capped at 2 min): glides gently back toward `10 Hz` (`6.5 Hz` for `Drift`) right before the warm singing-bowl chime.
- Visually represented **only while a timed session is running** as a single `1px` capillary hairline thread directly under the timer with Entry/Landing inflection ticks and whisper-quiet `10px` cadence (`Settling in` / `10.0 → 14.0 Hz`).

*Verification:* `npm run build` clean (0 errors, 40 PWA precache entries), 1440×1040 headless Chrome verified paused + active arc states, 0.00px Play button shift.


---

## Chapters 3 & 4 — Wave-Etched Hanko Ink Stamps, Quiet Ledger, Floating Mini-Slip (PiP) & Live Artwork

### Designing Completion Stamps That Actually Belong on Cotton Paper (`src/components/InkStamp.tsx`)
I researched traditional Japanese *hanko* / *moku-hanga* woodblock colophons — where makers stamp a small vermilion-rust (*shu*) or sumi-ink seal into the margin of cotton stationery to mark completion.

To honor your exact brief (*"modeled off the lines — dynamic, unique, no two stamps the same, but conveying the same goal"*):
- **Every stamp is a fossil of that session's live sine wave:** At the exact instant a timed session completes, `BinauralVisualizer` snapshots 24 normalized samples of the live wave (`waveSignature`) and persists them alongside a fresh 32-bit `stampSeed`, `timerMode`, and ordinal `cycleNumber` in IndexedDB (`OpenBrainDB.sessions`, backward-compatible with existing data & JSON backups).
- **Anatomy of a Sone Seal:**
  - **Pigment encodes session type:** Traditional vermilion-rust (`--rust` `#9E4428`) for **Pomodoro** seals; deep pine (`--accent` `#2A4B3A`) for **Countdown** focus blocks.
  - **Broken Hand-Carved Rim:** A 36-point radial ring perturbed by seeded Fourier harmonics (`a2, a3, a5`) with 1–2 organic dry-ink woodblock breaks so no two perimeters ever match.
  - **Etched Wave Center:** That session's exact frozen wave silhouette + ghost harmonic drawn across the center in `mix-blend-mode: multiply` + `#ink-bleed`.
  - **Goal Encoding:** 1, 2, or 3 tiny upper-arc pips for duration tier (`<=30m`, `<=60m`, `>60m`) + subtle lower-arc ordinal (`01`, `02`, `03`...) so your progress is legible at a glance without gamified badges or confetti.
- **Zero-Clutter Placement (`SanctuaryView.tsx` + `LedgerSheet.tsx`):**
  - The quiet **Colophon Stamp Margin** only appears once you've completed at least one session — up to 7 recent `28px` seals pressed lightly above the footer rule. Clicking it opens the flat paper-sheet **Session Ledger** modal with your Today / 7-Day / Streak strip, a `54px` **Collected Acoustic Seals** gallery, and a vintage hairline ledger table.

### Presence Outside the Tab (`useDocumentPiP.ts`, `MiniSlipPiP.tsx`, `liveArtwork.ts`)
To break Sone out of "forgotten browser tab #37" without shipping Electron:
- **Floating Mini-Slip (Document Picture-in-Picture API):** On Chromium browsers supporting `window.documentPictureInPicture`, a whisper-quiet 1px pop-out glyph appears next to the celestial clock in the header. Clicking it opens an always-on-top `364×116px` cotton-paper strip via React `createPortal` — inheriting live circadian sun/moon CSS variables + cotton paper texture, a live mini 1px sine wave, 38px circular Play/Pause, ink-blot `>>` skip, mode name, and live countdown timer. Hidden cleanly on browsers without Document PiP (Safari/Firefox).
- **Live `512×512` Cotton-Paper MediaSession Artwork (`src/utils/liveArtwork.ts`):** Offscreen canvas generates a fine-press Sone square cover matching the current circadian lighting (`Midday` / `Golden Hour` / `Moonlit`), Sone mark, active mode (`Steady / Pulse / Lucid / Drift`), and sine curve — wired directly into `navigator.mediaSession.metadata.artwork` for macOS Control Center / Lock Screen / Windows media overlay.
- **Dynamic Live Favicon:** Live `64×64` canvas favicon reflecting the current sunlit/golden/moonlit cotton sheet + crisp forest damped-sine mark when playing (softened when paused).

*Verification:* `npm run build` clean (0 errors, 40 PWA precache entries), seeded 3 IndexedDB sessions in headless Chrome verifying 3 unique stamp geometries, flat paper-sheet Ledger modal, PiP header button detection, and live PNG data-URL favicon.
