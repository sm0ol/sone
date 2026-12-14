# Sone — Acoustic Print v2 Design System

## Material Model
Ink soaked into uncoated heavy cotton writing paper — never stark digital vectors pasted on top. Every mark obeys print physics: warm paper substrate across Dawn, Daylight, Golden, and Moonlit skies, carbon ink blended via `mix-blend-mode: multiply` on sunlit papers (and relaxed to `normal` on Moonlit slate so pine and vermilion stay distinct at night), restrained capillary ink-bleed on large marks and stamps, hairline tapered rules, and tactile mechanical controls.

## Palette (Daylight Reference — Circadian-Interpolated)
| Token | Daylight Value | Usage |
| --- | --- | --- |
| `--paper` | `#F1EDE4` | Primary cotton writing paper canvas |
| `--paper-deep` | `#E7E2D6` | Recessed tracks, subtle wells, hover washes |
| `--paper-elevated` | `#F7F4EC` | Paper-sheet dialogs, paper-slip toasts |
| `--ink` | `#262420` | Primary carbon ink, active borders, focus outlines |
| `--ink-muted` | `#5E5A52` | Secondary labels, inactive switches, icons |
| `--ink-faint` | `#6D685E` | Hints, footnotes, quiet telemetry |
| `--rule` | `rgba(38, 36, 32, 0.22)` | 1px hairline rules and control frames |
| `--accent` | `#2A4B3A` | Forest pine — active, playing, or selected states (consistent day and night) |
| `--accent-wash` | `rgba(42, 75, 58, 0.08)` | Subtle active tint behind selected surfaces |
| `--vermilion` | `#9E4428` | Traditional hanko seal pigment — Pomodoro bezels and Pomodoro completion stamps |
| `--rust` | `#9E4428` | Destructive actions, errors, and bypassed alerts only |

### Banned Visual Patterns
- Pure `#000` / `#FFF`
- Drop shadows (`box-shadow`, `drop-shadow`) and glowing focus rings on Web paper sheets
- Glassmorphism (`backdrop-blur`) on Web dialogs or panels
- Middle dots (`·`) and filler marketing subtitles

## Typography
- **Display & Editorial (`EB Garamond`, 400 / 500 / italic 400):** `Sone` wordmark, hero mode captions, modal headings, ledger mode names. Bundled locally across Web/PWA, macOS, iOS, and Widgets.
- **Technical & Interface (`Courier Prime`, 400 / 700 / italic 400):** Controls, buttons, switches, tabular timers, Hz readouts, BPM, percentages, and ledger durations (`font-variant-numeric: tabular-nums`).

## Ink Physics & Paper Substrate
- **Wave motion.** Each mode has a distinct movement. Drift rolls over a returning current. Steady holds a central crossing as its sides trade height. Pulse groups crests in pairs. Lucid sends ripples outward. Pure blends the contours of its active atmospheres. Pitched notes bend the line where their register falls, while drums push through the middle. The four music bands drive the shape and momentum of a swell. The secondary line carries the fading impression of each strike. Smooth these signals across audio packets.
- **Control feedback.** Keep each dial’s name and endpoints visible while turning it. Faders show a percentage during adjustment and briefly after release. The mode caption fades after selection. During playback, the optional listening view softens secondary controls after ten idle seconds and wakes on the first interaction.
- **Cotton Paper Canvas:** Procedural `420×420` tileable canvas texture with directional grazing fiber micro-shadows composited over live solar and lunar light shafts.
- **SVG Filter:** `#ink-bleed` (`feTurbulence 0.04`, `feDisplacementMap 0.55`) applied with restraint to the Sone mark, skip chevrons, and wave-etched completion hanko seals.
- **Multiply Blending:** `.ink-multiply` (`mix-blend-mode: multiply`) on Dawn/Daylight/Golden skies so ink settles into the cotton grain; automatically relaxed to `normal` on Moonlit skies (`data-sky-dark="true"`) to preserve pine/vermilion chroma and legible contrast.
- **Focus Discipline:** Crisp `outline: 1px solid var(--ink); outline-offset: 2px;` with zero glow.

## Surface Architecture
1. **Sanctuary (Default):** Calm editorial focus instrument — `Sone` header with living celestial sky control, wordless frequency-ordered micro-wave mode strip (`Pure`, `Drift`, `Steady`, `Pulse`, `Lucid`), full-width ink wave canvas, 104px Concentric Play Seal with chrono escapement bezel, two Rotary Ink Dials (`Soundscape`/`Depth`, or `Warmth`/`Motion` in Pure), Vertical Ink Fader bank (up to three atmospheres in one row, plus a fixed Volume slider), and quiet colophon hanko stamp margin.
2. **The Lab (Sheet Dialog on Web/macOS via `[L]`, Tab on iOS):** Music, Sounds and Depth share a single mode heading and fixed Undo, Hold to compare and Save mix actions. Saved mixes lives in the header. Group controls with whitespace and a quiet paper wash. Sounds opens first. Select a fader to edit brightness and motion in place, or swap its sound without changing the Home order, volume or mute state. Each mix has up to three sounds. Zero mutes and keeps the slider. Remove frees its slot. Music presents all eight instrument choices immediately. Depth shows tone, pulse and delivery. Technical controls expand inline. Pure shows Sounds alone. Each drag creates one Undo step. Compare previews the opening mix during playback.
3. **Session Ledger & Settings (Sheets on Web/macOS, Tabs on iOS):** Wave-etched hanko seal specimen gallery + session log, ear warmth tilt, alerts, clock format, and encrypted sync phrase / iCloud sync.
4. **Companion Surfaces:** Floating Document PiP mini-slip, Notion embed slip (`/embed`), macOS menu-bar popover + Control Center, and iOS Liquid Glass mini-player + Live Activities + Widgets + Control Center.
