import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  Share2,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/react/segmented-control';
import { Separator } from '@ui-sdk/react/separator';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import type { TimerState } from '../hooks/useTimer';
import type { CelestialState } from '../lighting/celestial';
import type { TimerMode } from '../types/audio';
import {
  CelestialControl,
  applyCelestialFlightFrame,
  computeSunAltitude,
  resolveCelestialFlightTargets,
  type CelestialFlightTargets,
} from './CelestialControl';
import { TaperedRule } from './CottonPaperCanvas';
import { LabTriggerIcon } from './LabTriggerIcon';
import { SoneMark } from './SoneMark';

export type SoneViewMode = 'sanctuary' | 'lab';

interface SoneHeaderProps {
  isPlaying: boolean;
  viewMode: SoneViewMode;
  onViewModeChange: (mode: SoneViewMode) => void;
  presetCount: number;
  onOpenVault: () => void;
  onOpenLab?: () => void;
  labOpen?: boolean;
  activeLabCustomCount?: number;
  onShareUrl: () => void;
  shareCopied: boolean;
  showExtendedControls?: boolean;
  celestial: CelestialState;
  liveClock: boolean;
  onLiveClockChange: (live: boolean) => void;
  onMinutesChange: (minutes: number) => void;
  pipSupported?: boolean;
  pipOpen?: boolean;
  onTogglePiP?: () => void;
  onShareMoment?: () => void;
  momentCopied?: boolean;
}

const UNDOCK_SCROLL_Y = 8;
const DOCK_SCROLL_Y = 3;
const LOGO_UNDOCK_MS = 360;
const LOGO_DOCK_MS = 320;
const CEL_UNDOCK_MS = 580;
const CEL_DOCK_MS = 500;
const LAB_UNDOCK_MS = CEL_UNDOCK_MS;
const LAB_DOCK_MS = CEL_DOCK_MS;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function SoneHeader({
  isPlaying,
  viewMode,
  onViewModeChange,
  presetCount,
  onOpenVault,
  onOpenLab,
  labOpen = false,
  activeLabCustomCount = 0,
  onShareUrl,
  shareCopied,
  showExtendedControls = true,
  celestial,
  liveClock,
  onLiveClockChange,
  onMinutesChange,
  pipSupported = false,
  pipOpen = false,
  onTogglePiP,
  onShareMoment,
  momentCopied = false,
}: SoneHeaderProps) {
  const headerInnerRef = useRef<HTMLDivElement | null>(null);
  const logoSlotRef = useRef<HTMLSpanElement | null>(null);
  const labSlotRef = useRef<HTMLSpanElement | null>(null);
  const celestialSlotRef = useRef<HTMLSpanElement | null>(null);
  const safeTopProbeRef = useRef<HTMLDivElement | null>(null);
  const floatingLogoRef = useRef<HTMLDivElement | null>(null);
  const floatingLabRef = useRef<HTMLDivElement | null>(null);
  const floatingCelestialRef = useRef<HTMLDivElement | null>(null);

  const [isFloating, setIsFloating] = useState(false);
  const [logoOverlayActive, setLogoOverlayActive] = useState(false);
  const [labOverlayActive, setLabOverlayActive] = useState(false);
  const [celOverlayActive, setCelOverlayActive] = useState(false);

  const celestialBodyRef = useRef(celestial.body);
  celestialBodyRef.current = celestial.body;
  const sunAltitude = computeSunAltitude(celestial.minutesOfDay);
  const sunAltitudeRef = useRef(sunAltitude);
  sunAltitudeRef.current = sunAltitude;
  const cachedFlightTargetsRef = useRef<CelestialFlightTargets | null>(null);
  const syncBodyGlyphRef = useRef<(() => void) | null>(null);

  const hasLabTrigger = Boolean(onOpenLab);

  useEffect(() => {
    const reducedMotionQuery = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    );

    let target: 0 | 1 = window.scrollY >= UNDOCK_SCROLL_Y ? 1 : 0;
    let logoT: number = target;
    let labT: number = target;
    let celT: number = target;
    let rafId = 0;
    let lastMs = 0;

    let logoActive = target === 1;
    let labActive = target === 1;
    let celActive = target === 1;

    // Clamped launch coordinates (relative to CSS `top: env(safe-area-inset-top, 0px)`)
    const PINNED_LOGO_Y = 14;
    const PINNED_LAB_Y = 15.5; // 15.5+8.5 === 24px optical center matching Logo (14+10) and Celestial (17+7)
    const PINNED_CEL_Y = 17;
    const LAB_CEL_OFFSET_X = 34; // crisp breathing room left of floating Sun/Moon on mobile & desktop
    let launchLogoY = PINNED_LOGO_Y;
    let launchLabX = 0;
    let launchLabY = PINNED_LAB_Y;
    let launchCelX = 0;
    let launchCelY = PINNED_CEL_Y;

    // Cached layout metrics — recomputed ONLY on mount/resize/viewMode/transition (zero getComputedStyle per frame!)
    let cachedMetrics = {
      safeTop: 0,
      pinnedLogoX: 16,
      rightEdgeX: 360,
    };

    const readSafeTop = () =>
      safeTopProbeRef.current?.getBoundingClientRect().height ?? 0;

    const recomputeMetrics = () => {
      const innerEl = headerInnerRef.current;
      if (!innerEl) return;

      const safeTop = readSafeTop();
      const innerRect = innerEl.getBoundingClientRect();
      const computed = window.getComputedStyle(innerEl);
      const padLeft = parseFloat(computed.paddingLeft) || 16;
      const padRight = parseFloat(computed.paddingRight) || 16;

      cachedMetrics = {
        safeTop,
        pinnedLogoX: innerRect.left + padLeft,
        rightEdgeX: innerRect.right - padRight - 14,
      };
    };

    const refreshFlightTargets = () => {
      cachedFlightTargetsRef.current = resolveCelestialFlightTargets(
        floatingCelestialRef.current,
      );
    };

    recomputeMetrics();
    refreshFlightTargets();

    const setLogoOverlayVisibility = (active: boolean) => {
      const logoSlot = logoSlotRef.current;
      const floatingLogo = floatingLogoRef.current;
      if (logoSlot) {
        logoSlot.style.visibility = active ? 'hidden' : 'visible';
      }
      if (floatingLogo) {
        floatingLogo.style.visibility = active ? 'visible' : 'hidden';
      }
      if (active !== logoActive) {
        logoActive = active;
        setLogoOverlayActive(active);
      }
    };

    const setLabOverlayVisibility = (active: boolean) => {
      const labSlot = labSlotRef.current;
      const floatingLab = floatingLabRef.current;
      if (labSlot) {
        labSlot.style.visibility = active ? 'hidden' : 'visible';
      }
      if (floatingLab) {
        floatingLab.style.visibility = active ? 'visible' : 'hidden';
      }
      if (active !== labActive) {
        labActive = active;
        setLabOverlayActive(active);
      }
    };

    const setCelOverlayVisibility = (active: boolean) => {
      const celSlot = celestialSlotRef.current;
      const floatingCel = floatingCelestialRef.current;
      if (celSlot) {
        celSlot.style.visibility = active ? 'hidden' : 'visible';
      }
      if (floatingCel) {
        floatingCel.style.visibility = active ? 'visible' : 'hidden';
      }
      if (active !== celActive) {
        celActive = active;
        setCelOverlayActive(active);
      }
    };

    const renderFrame = () => {
      const logoSlot = logoSlotRef.current;
      const labSlot = labSlotRef.current;
      const celSlot = celestialSlotRef.current;
      const floatingLogo = floatingLogoRef.current;
      const floatingLab = floatingLabRef.current;
      const floatingCel = floatingCelestialRef.current;
      if (!logoSlot || !celSlot || !floatingLogo || !floatingCel) return;

      const reducedMotion = reducedMotionQuery.matches;
      const body = celestialBodyRef.current;
      const alt = sunAltitudeRef.current;
      const { safeTop, pinnedLogoX, rightEdgeX } = cachedMetrics;

      // 1. Left Sone Damped-Sine Mark (y is relative to CSS top: env(safe-area-inset-top, 0px))
      if (logoT <= 0 && target === 0) {
        setLogoOverlayVisibility(false);
      } else {
        setLogoOverlayVisibility(true);
        const logoEase = easeOutCubic(logoT);
        const popScale = reducedMotion
          ? 1
          : 1 + 0.06 * Math.sin(logoT * Math.PI);

        let logoX = pinnedLogoX;
        let logoY: number;
        if (target === 1) {
          logoY = lerp(launchLogoY, PINNED_LOGO_Y, logoEase);
        } else {
          const homeLogoRect = logoSlot.getBoundingClientRect();
          logoX = homeLogoRect.left;
          const homeRelY = homeLogoRect.top - safeTop;
          logoY = lerp(
            Math.max(PINNED_LOGO_Y, homeRelY),
            PINNED_LOGO_Y,
            logoEase,
          );
        }

        floatingLogo.style.transform = `translate3d(${logoX.toFixed(2)}px, ${logoY.toFixed(2)}px, 0) scale(${popScale.toFixed(4)})`;
      }

      // 2. Right Circadian Sun/Moon Glyph (computed BEFORE Lab Flask so non-intersection clamp has live celX!)
      const targets = cachedFlightTargetsRef.current;
      const glyphEl = targets?.glyphEl ?? null;
      let liveCelX = rightEdgeX;

      if (celT <= 0 && target === 0) {
        liveCelX = celSlot.getBoundingClientRect().left;
        setCelOverlayVisibility(false);
        if (glyphEl) {
          glyphEl.style.transform = 'scale(1)';
        }
        applyCelestialFlightFrame(targets, body, 0, reducedMotion, alt);
      } else {
        setCelOverlayVisibility(true);
        const celPosEase = easeInOutCubic(celT);
        const arcLift = reducedMotion ? 0 : -4 * Math.sin(celT * Math.PI);
        const glyphScale =
          1 +
          0.14 * celPosEase +
          (reducedMotion ? 0 : 0.08 * Math.sin(celT * Math.PI));

        let celX: number;
        let celY: number;
        if (target === 1) {
          celX = lerp(launchCelX, rightEdgeX, celPosEase);
          celY = lerp(launchCelY, PINNED_CEL_Y, easeOutCubic(celT)) + arcLift;
        } else {
          const homeCelRect = celSlot.getBoundingClientRect();
          celX = lerp(homeCelRect.left, rightEdgeX, celPosEase);
          const homeRelY = homeCelRect.top - safeTop;
          celY =
            lerp(
              Math.max(PINNED_CEL_Y, homeRelY),
              PINNED_CEL_Y,
              easeOutCubic(celT),
            ) + arcLift;
        }

        liveCelX = celX;
        floatingCel.style.transform = `translate3d(${celX.toFixed(2)}px, ${celY.toFixed(2)}px, 0)`;
        if (glyphEl) {
          glyphEl.style.transform = `scale(${glyphScale.toFixed(4)})`;
        }
        applyCelestialFlightFrame(targets, body, celPosEase, reducedMotion, alt);
      }

      // 3. Right-Adjacent Lab Flask Anchor (synchronized duration + hard non-intersection clamp >= 11px edge clearance)
      if (labSlot && floatingLab) {
        const pinnedLabX = rightEdgeX - LAB_CEL_OFFSET_X;
        if (labT <= 0 && target === 0) {
          setLabOverlayVisibility(false);
        } else {
          setLabOverlayVisibility(true);
          const labPosEase = easeInOutCubic(labT);
          const labArcLift = reducedMotion ? 0 : -4 * Math.sin(labT * Math.PI);
          const labScale = reducedMotion
            ? 1
            : 1 + 0.05 * Math.sin(labT * Math.PI);

          let labX: number;
          let labY: number;
          if (target === 1) {
            labX = lerp(launchLabX, pinnedLabX, labPosEase);
            labY =
              lerp(launchLabY, PINNED_LAB_Y, easeOutCubic(labT)) + labArcLift;
          } else {
            const homeLabRect = labSlot.getBoundingClientRect();
            labX = lerp(homeLabRect.left, pinnedLabX, labPosEase);
            const homeRelY = homeLabRect.top - safeTop;
            labY =
              lerp(
                Math.max(PINNED_LAB_Y, homeRelY),
                PINNED_LAB_Y,
                easeOutCubic(labT),
              ) + labArcLift;
          }

          // Hard mathematical non-intersection clamp (Flask width 17px -> >= 11px edge-to-edge clearance)
          labX = Math.min(labX, liveCelX - 28);

          floatingLab.style.transform = `translate3d(${labX.toFixed(2)}px, ${labY.toFixed(2)}px, 0) scale(${labScale.toFixed(4)})`;
        }
      }
    };

    const tick = (now: number) => {
      const dt = lastMs === 0 ? 16 : Math.min(40, Math.max(1, now - lastMs));
      lastMs = now;

      if (reducedMotionQuery.matches) {
        logoT = target;
        labT = target;
        celT = target;
      } else {
        const logoDur = target === 1 ? LOGO_UNDOCK_MS : LOGO_DOCK_MS;
        const labDur = target === 1 ? LAB_UNDOCK_MS : LAB_DOCK_MS;
        const celDur = target === 1 ? CEL_UNDOCK_MS : CEL_DOCK_MS;
        const dir = target === 1 ? 1 : -1;

        logoT = clamp(logoT + (dir * dt) / logoDur, 0, 1);
        labT = clamp(labT + (dir * dt) / labDur, 0, 1);
        celT = clamp(celT + (dir * dt) / celDur, 0, 1);
      }

      renderFrame();

      if (logoT !== target || labT !== target || celT !== target) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
        lastMs = 0;
      }
    };

    const startFlight = () => {
      if (rafId !== 0) return;
      lastMs = 0;
      rafId = window.requestAnimationFrame(tick);
    };

    const handleScroll = () => {
      const y = window.scrollY;
      let nextTarget: 0 | 1 = target;
      if (target === 0 && y >= UNDOCK_SCROLL_Y) {
        nextTarget = 1;
      } else if (target === 1 && y <= DOCK_SCROLL_Y) {
        nextTarget = 0;
      }

      if (nextTarget === target) return;

      target = nextTarget;
      setIsFloating(target === 1);

      // Refresh live safeTop once on every undock/dock transition (handles late iOS PWA safe-area injection!)
      cachedMetrics.safeTop = readSafeTop();

      if (target === 1) {
        const logoSlot = logoSlotRef.current;
        const labSlot = labSlotRef.current;
        const celSlot = celestialSlotRef.current;
        if (logoSlot && celSlot) {
          const logoRect = logoSlot.getBoundingClientRect();
          const celRect = celSlot.getBoundingClientRect();
          const relLogoY = logoRect.top - cachedMetrics.safeTop;
          const relCelY = celRect.top - cachedMetrics.safeTop;
          // Exact 0.00px live screen Y on normal scroll; only clamp if fast flick already passed safeTop
          launchLogoY = relLogoY >= 0 ? relLogoY : PINNED_LOGO_Y;
          launchCelX = celRect.left;
          launchCelY = relCelY >= 0 ? relCelY : PINNED_CEL_Y;
        }
        if (labSlot) {
          const labRect = labSlot.getBoundingClientRect();
          const relLabY = labRect.top - cachedMetrics.safeTop;
          launchLabX = labRect.left;
          launchLabY = relLabY >= 0 ? relLabY : PINNED_LAB_Y;
          setLabOverlayVisibility(true);
        }
        setLogoOverlayVisibility(true);
        setCelOverlayVisibility(true);
      }

      if (reducedMotionQuery.matches) {
        logoT = target;
        labT = target;
        celT = target;
        renderFrame();
      } else {
        renderFrame();
        startFlight();
      }
    };

    let lastWidth = window.innerWidth;

    const handleResize = () => {
      // Ignore vertical-only visualViewport height changes from iOS Safari address bar animation
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      recomputeMetrics();
      const celSlot = celestialSlotRef.current;
      if (celSlot && target === 1 && celT < 1) {
        launchCelX = celSlot.getBoundingClientRect().left;
      }
      const labSlot = labSlotRef.current;
      if (labSlot && target === 1 && labT < 1) {
        launchLabX = labSlot.getBoundingClientRect().left;
      }
      renderFrame();
    };

    syncBodyGlyphRef.current = () => {
      refreshFlightTargets();
      applyCelestialFlightFrame(
        cachedFlightTargetsRef.current,
        celestialBodyRef.current,
        easeInOutCubic(celT),
        reducedMotionQuery.matches,
        sunAltitudeRef.current,
      );
    };

    // Initial mount sync (handles reloading while already scrolled down)
    if (target === 1) {
      setIsFloating(true);
      launchLogoY = PINNED_LOGO_Y;
      launchLabX = cachedMetrics.rightEdgeX - LAB_CEL_OFFSET_X;
      launchLabY = PINNED_LAB_Y;
      launchCelX = cachedMetrics.rightEdgeX;
      launchCelY = PINNED_CEL_Y;
      setLogoOverlayVisibility(true);
      if (labSlotRef.current && floatingLabRef.current) {
        setLabOverlayVisibility(true);
      }
      setCelOverlayVisibility(true);
    }
    renderFrame();

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });
    window.visualViewport?.addEventListener('resize', handleResize);

    return () => {
      syncBodyGlyphRef.current = null;
      cachedFlightTargetsRef.current = null;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
    };
  }, [viewMode, hasLabTrigger]);

  // Immediately re-cache SVG refs & sync geometry before paint when toggling Sun <-> Moon or scrubbing time
  useLayoutEffect(() => {
    syncBodyGlyphRef.current?.();
  }, [celestial.body, celestial.minutesOfDay]);

  const maxWidthClass =
    viewMode === 'sanctuary' ? 'max-w-[820px]' : 'max-w-[1320px]';

  return (
    <>
      {/* Hidden fixed safe-area + macOS titlebar pixel probe for exact lift-off height */}
      <div
        ref={safeTopProbeRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: 0,
          height:
            'calc(env(safe-area-inset-top, 0px) + var(--mac-titlebar-inset, 0px))',
          pointerEvents: 'none',
          visibility: 'hidden',
        }}
      />

      <header className="sone-app-header w-full relative z-20">
        <div
          ref={headerInnerRef}
          className={`mx-auto w-full px-4 sm:px-8 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 ${maxWidthClass}`}
        >
          <SoneMark
            isPlaying={isPlaying}
            iconSlotRef={logoSlotRef}
            hideIcon={logoOverlayActive}
          />

          <div className="flex items-center gap-2.5 sm:gap-3">
            {showExtendedControls ? (
              <>
                <SegmentedControl<SoneViewMode>
                  value={viewMode}
                  onValueChange={(next) => {
                    if (next) onViewModeChange(next);
                  }}
                  aria-label="Workspace View"
                >
                  <SegmentedControlIndicator />
                  <SegmentedControlItem
                    value="sanctuary"
                    className="h-7 px-3 text-xs"
                  >
                    Sanctuary
                  </SegmentedControlItem>
                  <SegmentedControlItem
                    value="lab"
                    className="h-7 px-3 text-xs"
                  >
                    Lab
                  </SegmentedControlItem>
                </SegmentedControl>

                <Button
                  onClick={onOpenVault}
                  aria-label="Open Library, Saved Mixes and Focus Ledger"
                  className="h-7 px-2.5 text-xs gap-1.5 whitespace-nowrap"
                >
                  <span>Library</span>
                  <span className="font-mono-tech text-[0.6875rem] text-[var(--ink-muted)]">
                    ({presetCount})
                  </span>
                </Button>

                <button
                  type="button"
                  onClick={onShareUrl}
                  aria-label="Copy shareable mix URL"
                  className="inline-flex items-center gap-1.5 h-7 px-2 font-mono-tech text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent border border-transparent hover:border-[var(--rule)] rounded-[2px] cursor-pointer transition-colors whitespace-nowrap"
                >
                  {shareCopied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--accent)]" />
                      <span className="text-[var(--accent)]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Share</span>
                    </>
                  )}
                </button>
              </>
            ) : null}

            {onOpenLab ? (
              <LabTriggerIcon
                isPlaying={isPlaying}
                labOpen={labOpen}
                activeLabCustomCount={activeLabCustomCount}
                onClick={onOpenLab}
                iconSlotRef={labSlotRef}
                hideIcon={labOverlayActive}
                disabled={isFloating}
              />
            ) : null}

            <CelestialControl
              celestial={celestial}
              liveClock={liveClock}
              onLiveClockChange={onLiveClockChange}
              onMinutesChange={onMinutesChange}
              isPlaying={isPlaying}
              iconSlotRef={celestialSlotRef}
              hideIcon={celOverlayActive}
              disabled={isFloating}
              onShareMoment={onShareMoment}
              shareCopied={momentCopied}
            />

            {pipSupported && onTogglePiP ? (
              <button
                type="button"
                onClick={onTogglePiP}
                aria-label="Toggle Floating Mini-Slip"
                aria-pressed={pipOpen}
                title="Floating Mini-Slip"
                className={`appearance-none inline-flex items-center justify-center h-7 w-7 rounded-[2px] border bg-transparent cursor-pointer transition-colors ${
                  pipOpen
                    ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                    : 'border-transparent text-[var(--ink-faint)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
                }`}
              >
                <PictureInPicture2
                  className="h-3.5 w-3.5"
                  strokeWidth={1.35}
                  aria-hidden="true"
                />
              </button>
            ) : null}
          </div>
        </div>

        <div className={`mx-auto w-full px-4 sm:px-8 ${maxWidthClass}`}>
          <TaperedRule />
        </div>
      </header>

      {/* Interruptible time-based flight: Left Sone damped-sine mark (0.00px dock-back) */}
      <div
        ref={floatingLogoRef}
        aria-hidden={!isFloating}
        style={{
          top: 'calc(env(safe-area-inset-top, 0px) + var(--mac-titlebar-inset, 0px))',
          visibility: logoOverlayActive ? 'visible' : 'hidden',
        }}
        className={`fixed left-0 z-30 w-[28px] h-[20px] will-change-transform ${
          isFloating ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="Scroll to top"
          title="Scroll to top"
          tabIndex={isFloating ? 0 : -1}
          disabled={!isFloating}
          className="relative w-[28px] h-[20px] inline-flex items-center justify-center appearance-none bg-transparent border-0 p-0 cursor-pointer before:content-[''] before:absolute before:-inset-2.5"
        >
          <SoneMark isPlaying={isPlaying} compact />
        </button>
      </div>

      {/* Interruptible time-based flight: Right-adjacent Lab Flask anchor */}
      {onOpenLab ? (
        <div
          ref={floatingLabRef}
          aria-hidden={!isFloating}
          style={{
            top: 'calc(env(safe-area-inset-top, 0px) + var(--mac-titlebar-inset, 0px))',
            visibility: labOverlayActive ? 'visible' : 'hidden',
          }}
          className={`fixed left-0 z-30 w-[17px] h-[17px] will-change-transform ${
            isFloating ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <LabTriggerIcon
            compact
            isPlaying={isPlaying}
            labOpen={labOpen}
            activeLabCustomCount={activeLabCustomCount}
            onClick={onOpenLab}
            disabled={!isFloating}
          />
        </div>
      ) : null}

      {/* Interruptible time-based flight: Right Sun/Moon celestial trigger (580ms sky arc + Moon/Sun morph) */}
      <div
        ref={floatingCelestialRef}
        aria-hidden={!isFloating}
        style={{
          top: 'calc(env(safe-area-inset-top, 0px) + var(--mac-titlebar-inset, 0px))',
          visibility: celOverlayActive ? 'visible' : 'hidden',
        }}
        className={`fixed left-0 z-30 w-3.5 h-3.5 will-change-transform ${
          isFloating ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <CelestialControl
          compact
          disabled={!isFloating}
          isPlaying={isPlaying}
          celestial={celestial}
          liveClock={liveClock}
          onLiveClockChange={onLiveClockChange}
          onMinutesChange={onMinutesChange}
          onShareMoment={onShareMoment}
          shareCopied={momentCopied}
        />
      </div>
    </>
  );
}

interface TimerBarProps {
  isPlaying: boolean;
  onTogglePlay: () => void;
  masterVolume: number;
  onMasterVolumeChange: (volume: number) => void;
  timerState: TimerState;
  onTimerModeChange: (mode: TimerMode) => void;
  onDurationChange: (minutes: number) => void;
  onTimerToggle: () => void;
  onTimerReset: () => void;
  onSkipPhase: () => void;
  autoRelaxOnBreak: boolean;
  onToggleAutoRelax: () => void;
}

const DURATION_CHIPS = [15, 25, 45, 60] as const;

export function TimerBar({
  isPlaying,
  onTogglePlay,
  masterVolume,
  onMasterVolumeChange,
  timerState,
  onTimerModeChange,
  onDurationChange,
  onTimerToggle,
  onTimerReset,
  onSkipPhase,
  autoRelaxOnBreak,
  onToggleAutoRelax,
}: TimerBarProps) {
  const progressPct = Math.round(timerState.progress * 100);

  return (
    <section
      aria-label="Lab Transport and Session Timer"
      className="mx-auto w-full max-w-[1320px] px-5 sm:px-8 pt-4"
    >
      <div className="paper-module px-4 py-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-3">
          {/* Left: Circular Transport + Master Volume */}
          <div className="flex items-center gap-3.5 shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              data-playing={isPlaying ? 'true' : 'false'}
              aria-label={isPlaying ? 'Pause audio engine' : 'Start audio engine'}
              className="btn-circle-transport !w-10 !h-10 shrink-0"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current translate-x-[1px]" />
              )}
            </button>

            <div className="flex flex-col leading-tight">
              <span className="font-mono-tech text-xs text-[var(--ink)]">
                {isPlaying ? 'Playing' : 'Paused'}
              </span>
              <span className="font-mono-tech text-[0.65rem] text-[var(--ink-faint)]">
                [Space]
              </span>
            </div>

            <Separator
              decorative
              orientation="vertical"
              className="hidden sm:block h-6 w-px bg-[var(--rule)]"
            />

            {/* Master Volume */}
            <div className="hidden sm:flex items-center gap-2 w-32">
              <button
                type="button"
                onClick={() =>
                  onMasterVolumeChange(masterVolume > 0.01 ? 0 : 0.78)
                }
                aria-label={
                  masterVolume > 0.01
                    ? 'Mute master volume'
                    : 'Unmute master volume'
                }
                className="text-[var(--ink-muted)] hover:text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer shrink-0"
              >
                {masterVolume <= 0.01 ? (
                  <VolumeX className="h-3.5 w-3.5 text-[var(--rust)]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
              <Slider
                value={masterVolume}
                min={0}
                max={1}
                step={0.01}
                onValueChange={(val) => {
                  if (typeof val === 'number' && Number.isFinite(val)) {
                    onMasterVolumeChange(val);
                  }
                }}
                className="flex-1"
              >
                <SliderControl>
                  <SliderTrack>
                    <SliderIndicator />
                    <SliderThumb aria-label="Master Volume" />
                  </SliderTrack>
                </SliderControl>
              </Slider>
              <span className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] w-8 text-right shrink-0">
                {Math.round(masterVolume * 100)}%
              </span>
            </div>
          </div>

          {/* Right: Session Timer Strip */}
          <div className="flex flex-wrap xl:flex-nowrap items-center justify-between xl:justify-end gap-2.5 w-full xl:w-auto">
            <div className="flex items-center gap-2 shrink-0">
              {timerState.mode === 'pomodoro' ? (
                <span
                  className={`rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.65rem] uppercase tracking-[0.08em] border whitespace-nowrap ${
                    timerState.phase === 'work'
                      ? 'bg-[var(--accent-wash)] text-[var(--accent)] border-[var(--accent)]/40'
                      : 'bg-[var(--paper-deep)] text-[var(--ink-muted)] border-[var(--rule)]'
                  }`}
                >
                  {timerState.phase === 'work' ? 'Work' : 'Break'}
                  {timerState.completedCycles > 0
                    ? ` #${timerState.completedCycles + 1}`
                    : ''}
                </span>
              ) : null}

              <span
                className="font-mono-tech text-lg font-bold tracking-tight text-[var(--ink)] min-w-[4rem] text-center"
                aria-live="off"
              >
                {timerState.formattedTime}
              </span>

              <div className="flex items-center gap-1">
                <Button
                  onClick={onTimerToggle}
                  aria-label={
                    timerState.isRunning
                      ? 'Pause session timer'
                      : 'Start session timer'
                  }
                  className={`h-7 px-2.5 text-xs ${
                    timerState.isRunning
                      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                      : ''
                  }`}
                >
                  {timerState.isRunning ? 'Pause' : 'Start'}
                </Button>
                <Button
                  onClick={onTimerReset}
                  aria-label="Reset session timer"
                  className="h-7 w-7 px-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </Button>
                {timerState.mode === 'pomodoro' ? (
                  <Button
                    onClick={onSkipPhase}
                    aria-label="Skip Pomodoro phase"
                    title="Skip to next phase"
                    className="h-7 w-7 px-0"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </Button>
                ) : null}
              </div>
            </div>

            <Separator
              decorative
              orientation="vertical"
              className="hidden sm:block h-5 w-px bg-[var(--rule)] shrink-0"
            />

            <div className="flex flex-wrap xl:flex-nowrap items-center gap-2">
              <SegmentedControl<TimerMode>
                value={timerState.mode}
                onValueChange={(nextMode) => {
                  if (nextMode) onTimerModeChange(nextMode);
                }}
                aria-label="Timer Mode"
              >
                <SegmentedControlIndicator />
                <SegmentedControlItem
                  value="countdown"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Timer
                </SegmentedControlItem>
                <SegmentedControlItem
                  value="pomodoro"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Pomodoro
                </SegmentedControlItem>
                <SegmentedControlItem
                  value="infinite"
                  className="h-6 px-2 text-[0.7rem]"
                >
                  Infinite
                </SegmentedControlItem>
              </SegmentedControl>

              {timerState.mode !== 'infinite' ? (
                <div className="flex items-center gap-1 shrink-0">
                  {DURATION_CHIPS.map((mins) => {
                    const selected = timerState.durationMinutes === mins;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => onDurationChange(mins)}
                        className={`rounded-[2px] px-1.5 py-0.5 font-mono-tech text-[0.6875rem] transition-colors cursor-pointer border ${
                          selected
                            ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)] font-bold'
                            : 'border-[var(--rule)] bg-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--ink)]'
                        }`}
                      >
                        {mins}m
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {timerState.mode === 'pomodoro' ? (
                <button
                  type="button"
                  onClick={onToggleAutoRelax}
                  title="Automatically shift audio to Drift mode during Pomodoro breaks"
                  className={`rounded-[2px] px-2 py-0.5 font-mono-tech text-[0.65rem] border whitespace-nowrap transition-colors cursor-pointer ${
                    autoRelaxOnBreak
                      ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--accent)]'
                      : 'border-[var(--rule)] bg-transparent text-[var(--ink-faint)]'
                  }`}
                >
                  Break→Drift {autoRelaxOnBreak ? 'On' : 'Off'}
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Mobile Volume Row */}
        <div className="flex sm:hidden items-center gap-2.5 pt-1 border-t border-[var(--rule)]">
          <Volume2 className="h-3.5 w-3.5 text-[var(--ink-muted)] shrink-0" />
          <Slider
            value={masterVolume}
            min={0}
            max={1}
            step={0.01}
            onValueChange={(val) => {
              if (typeof val === 'number' && Number.isFinite(val)) {
                onMasterVolumeChange(val);
              }
            }}
            className="flex-1"
          >
            <SliderControl>
              <SliderTrack>
                <SliderIndicator />
                <SliderThumb aria-label="Master Volume" />
              </SliderTrack>
            </SliderControl>
          </Slider>
          <span className="font-mono-tech text-[0.7rem] text-[var(--ink-muted)] w-8 text-right">
            {Math.round(masterVolume * 100)}%
          </span>
        </div>

        {/* Hairline Timer Progress Rail */}
        {timerState.mode !== 'infinite' ? (
          <div className="h-[1px] w-full bg-[var(--rule)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
