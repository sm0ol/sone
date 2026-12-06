# Sone — iOS Live Activity & Dynamic Island Ideas

Notes on future, high-utility uses for Sone's iOS Live Activity (`ios/SoneWidgets/SoneLiveActivityWidget.swift` & `ios/Sone/SoneLiveActivityManager.swift`) and Apple Watch Smart Stack mirror.

## Context

Currently, iOS's native Lock Screen Media Player already covers core audio transport (Play/Pause, Skip Variation, AirPlay, artwork, mode title). Running a second Lock Screen card during open-ended playback feels redundant, so **Live Activities are defaulted to OFF** in Settings (`sone:live-activities-enabled`) while keeping all ActivityKit + Dynamic Island + Watch Smart Stack plumbing intact and ready to activate.

The goal for revisiting Live Activities is to surface **context and actions the Apple Media Player cannot show**.

---

## Ideas to Explore

### 1. Single-Line Active Intention + Pomodoro Progress *(Top Candidate)*
- **Concept:** An optional, single-line focus intention (or lightweight linked to-do) above the Play Seal — e.g. `"Draft Q4 memo"` or `"Finish Swift bridge"` — without turning Sone into a bloated task manager.
- **Lock Screen & Dynamic Island Value:**
  - Displays the active focus intention/task right on the Lock Screen.
  - Shows the live Pomodoro countdown, 4-dot block progress (`● ● ○ ○`), and today's completed Seal count.
  - Interactive Lock Screen / Dynamic Island action when a block completes (e.g., **Stamp & Start Break** or **Next Session**).
- **Why it works:** Turns the Lock Screen card into an intentional focus anchor rather than a duplicate audio player.

### 2. Timed / Pomodoro-Only Auto Mode
- **Concept:** Add a trigger mode where Live Activities **only** appear for finite timed sessions (25m / 50m / 90m / Pomodoro), staying completely hidden during open-ended `∞` or `Pure` playback.
- **Lock Screen & Dynamic Island Value:**
  - Keeps a crisp vermilion-rust / forest-pine live countdown visible in the **Dynamic Island** while working in other apps (Safari, Notes, Slack) — where the system Media Player only shows a tiny waveform.
  - Automatically dismisses cleanly when the session ends.

### 3. Brainwave Session Arc & Pure Bedside Sleep Fade
- **Focus Sessions:** Surface live **Session Arc** progression (`Settling in` → `Deep flow` → `Winding down`) alongside current entrainment cadence (Hz) — neuro-acoustic feedback the Media Player cannot display.
- **Bedside Sleep Fade (`Pure` Mode):** If Sone adds a gentle Sleep Fade timer (e.g., fade rain/brown noise to silence over 15m / 30m / 60m), a quiet, dimmed Lock Screen card showing `"Fading out — 18:40"` with a one-tap `+15m` button gives sleepy eyes an effortless glanceable control.
