# Sone — Acoustic Print v2 Design System

## Material Model
Ink soaked into uncoated heavy cotton writing paper — never stark digital vectors pasted on top. Every mark obeys print physics: warm paper substrate, carbon ink blended via `mix-blend-mode: multiply`, restrained ink-bleed displacement on large display titles, hairline tapered rules, and tactile mechanical controls.

## Palette
| Token | Value | Usage |
| --- | --- | --- |
| `--paper` | `#F1EDE4` | Primary cotton writing paper canvas |
| `--paper-deep` | `#E7E2D6` | Recessed tracks, subtle wells, hover washes |
| `--paper-elevated` | `#F7F4EC` | Paper-sheet dialogs, paper-slip toasts |
| `--ink` | `#262420` | Primary carbon ink, active borders, focus outlines |
| `--ink-muted` | `#5E5A52` | Secondary labels, inactive switches, icons |
| `--ink-faint` | `#8C877C` | Hints, footnotes, quiet telemetry |
| `--rule` | `rgba(38, 36, 32, 0.22)` | 1px hairline rules and control frames |
| `--accent` | `#2A4B3A` | Forest green — strictly active, playing, or selected states |
| `--accent-wash` | `rgba(42, 75, 58, 0.08)` | Subtle active tint behind selected surfaces |
| `--rust` | `#9E4428` | Rust — errors, destructive actions, bypassed alerts only |

### Banned Visual Patterns
- Pure `#000` / `#FFF`
- Drop shadows (`box-shadow`, `drop-shadow`) and glowing focus rings
- Gradients and glassmorphism (`backdrop-blur`)
- Middle dots (`·`) and filler marketing subtitles

## Typography
- **Display & Editorial (`EB Garamond`, 400 / 500 / italic 400):** `Sone` wordmark, hero mode selector, panel headings, ledger mode names.
- **Technical & Interface (`Courier Prime`, 400 / 700 / italic 400):** Controls, buttons, switches, tabular timers, Hz readouts, BPM, percentages, and ledger durations (`font-variant-numeric: tabular-nums`).

## Ink Physics & Paper Substrate
- **Cotton Paper Canvas:** Procedural `420×420` tileable canvas texture (`#F1EDE4` base, organic grain, ~680 wrapped cotton/linen strands, ~85 pulp flecks) tiled across `document.body`.
- **SVG Filters:** `#ink-bleed` (`feTurbulence 0.04`, `feDisplacementMap 0.55`) applied exclusively to `.ink-display` headings; `#ink-rule` (`feTurbulence 0.025`, `feDisplacementMap 0.9`) applied to `.svg-chapter-rule` dividers.
- **Multiply Blending:** `.ink-multiply` (`mix-blend-mode: multiply`) on typography, icons, rules, and waveform canvases so ink settles naturally into the cotton grain.
- **Focus Discipline:** Crisp `outline: 1px solid var(--ink); outline-offset: 2px;` with zero glow.

## Two-View Architecture
1. **Sanctuary (Default):** Calm editorial focus workspace — `Sone` header, `EB Garamond` mode strip (`Focus`, `ADHD`, `Gamma`, `Relax`), full-width clickable 1px sine wave canvas, circular 48px transport + tabular timer, 4 quiet controls (`Soundscape`, `Intensity`, `Atmosphere`, `Volume`), and subtle footer with `Open Audio Lab [L]`.
2. **Lab (Opt-In, `L` shortcut):** Complete precision synthesis console — dual-channel L/R ink oscilloscope, Binaural Beat Lab (`Velvet Warm` / `Pure Sine`, Harmonic Carrier Lock, 1–45 Hz fader), Neural Phase-Locking (AM) with A/B Bypass, Generative Music Engine, procedural Noise Floor, and Paper-Sheet Library modal with ledger-style session history.
