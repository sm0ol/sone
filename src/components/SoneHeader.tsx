import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PictureInPicture2, Settings } from 'lucide-react';
import type { CelestialState } from '../lighting/celestial';
import {
  CelestialControl,
  applyCelestialFlightFrame,
  computeSunAltitude,
  computeSunProgress,
  resolveCelestialFlightTargets,
  type CelestialFlightTargets,
} from './CelestialControl';
import { TaperedRule } from './CottonPaperCanvas';
import { LabTriggerIcon } from './LabTriggerIcon';
import { SoneMark } from './SoneMark';

export interface SoneHeaderProps {
  isPlaying: boolean;
  onOpenLab?: () => void;
  hideLabTrigger?: boolean;
  labOpen?: boolean;
  activeLabCustomCount?: number;
  onOpenSettings?: () => void;
  hideSettingsTrigger?: boolean;
  settingsOpen?: boolean;
  celestial: CelestialState;
  liveClock: boolean;
  onLiveClockChange: (live: boolean) => void;
  onMinutesChange: (minutes: number) => void;
  pipSupported?: boolean;
  pipOpen?: boolean;
  onTogglePiP?: () => void;
  onShareMoment?: () => void;
  momentCopied?: boolean;
  use24HourClock?: boolean;
}

const UNDOCK_SCROLL_Y = 8;
const DOCK_SCROLL_Y = 3;
const LOGO_UNDOCK_MS = 360;
const LOGO_DOCK_MS = 320;
const CEL_UNDOCK_MS = 680;
const CEL_DOCK_MS = 560;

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

function SoneHeaderView({
  isPlaying,
  onOpenLab,
  hideLabTrigger = false,
  labOpen = false,
  activeLabCustomCount = 0,
  onOpenSettings,
  hideSettingsTrigger = false,
  settingsOpen = false,
  celestial,
  liveClock,
  onLiveClockChange,
  onMinutesChange,
  pipSupported = false,
  pipOpen = false,
  onTogglePiP,
  onShareMoment,
  momentCopied = false,
  use24HourClock = false,
}: SoneHeaderProps) {
  const headerInnerRef = useRef<HTMLDivElement | null>(null);
  const logoSlotRef = useRef<HTMLSpanElement | null>(null);
  const celestialSlotRef = useRef<HTMLSpanElement | null>(null);
  const safeTopProbeRef = useRef<HTMLDivElement | null>(null);
  const floatingLogoRef = useRef<HTMLDivElement | null>(null);
  const floatingCelestialRef = useRef<HTMLDivElement | null>(null);

  const [isFloating, setIsFloating] = useState(false);
  const [logoOverlayActive, setLogoOverlayActive] = useState(false);
  const [celOverlayActive, setCelOverlayActive] = useState(false);

  const celestialBodyRef = useRef(celestial.body);
  celestialBodyRef.current = celestial.body;
  const phaseLabelRef = useRef(celestial.phaseLabel);
  phaseLabelRef.current = celestial.phaseLabel;
  const sunProgress = computeSunProgress(
    celestial.minutesOfDay,
    celestial.sunriseMin,
    celestial.sunsetMin,
  );
  const sunProgressRef = useRef(sunProgress);
  sunProgressRef.current = sunProgress;
  const sunAltitude = computeSunAltitude(
    celestial.minutesOfDay,
    celestial.sunriseMin,
    celestial.sunsetMin,
  );
  const sunAltitudeRef = useRef(sunAltitude);
  sunAltitudeRef.current = sunAltitude;
  const cachedFlightTargetsRef = useRef<CelestialFlightTargets | null>(null);
  const syncBodyGlyphRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const reducedMotionQuery = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    );

    let target: 0 | 1 = window.scrollY >= UNDOCK_SCROLL_Y ? 1 : 0;
    let logoT: number = target;
    let celT: number = target;
    let rafId = 0;
    let lastMs = 0;

    let logoActive = target === 1;
    let celActive = target === 1;

    const PINNED_LOGO_Y = 10;
    const PINNED_CEL_Y = 17;
    let launchLogoY = PINNED_LOGO_Y;
    let launchCelX = 0;
    let launchCelY = PINNED_CEL_Y;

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
      const celSlot = celestialSlotRef.current;
      const floatingLogo = floatingLogoRef.current;
      const floatingCel = floatingCelestialRef.current;
      if (!logoSlot || !celSlot || !floatingLogo || !floatingCel) return;

      const reducedMotion = reducedMotionQuery.matches;
      const body = celestialBodyRef.current;
      const alt = sunAltitudeRef.current;
      const prog = sunProgressRef.current;
      const { safeTop, pinnedLogoX, rightEdgeX } = cachedMetrics;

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

      const targets = cachedFlightTargetsRef.current;
      const glyphEl = targets?.glyphEl ?? null;

      if (celT <= 0 && target === 0) {
        setCelOverlayVisibility(false);
        if (glyphEl) {
          glyphEl.style.transform = 'scale(1)';
        }
        applyCelestialFlightFrame(targets, body, 0, reducedMotion, alt, prog);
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

        floatingCel.style.transform = `translate3d(${celX.toFixed(2)}px, ${celY.toFixed(2)}px, 0)`;
        if (glyphEl) {
          glyphEl.style.transform = `scale(${glyphScale.toFixed(4)})`;
        }
        applyCelestialFlightFrame(
          targets,
          body,
          celPosEase,
          reducedMotion,
          alt,
          prog,
          phaseLabelRef.current,
        );
      }
    };

    const tick = (now: number) => {
      const dt = lastMs === 0 ? 16 : Math.min(40, Math.max(1, now - lastMs));
      lastMs = now;

      if (reducedMotionQuery.matches) {
        logoT = target;
        celT = target;
      } else {
        const logoDur = target === 1 ? LOGO_UNDOCK_MS : LOGO_DOCK_MS;
        const celDur = target === 1 ? CEL_UNDOCK_MS : CEL_DOCK_MS;
        const dir = target === 1 ? 1 : -1;

        logoT = clamp(logoT + (dir * dt) / logoDur, 0, 1);
        celT = clamp(celT + (dir * dt) / celDur, 0, 1);
      }

      renderFrame();

      if (logoT !== target || celT !== target) {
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
      cachedMetrics.safeTop = readSafeTop();

      if (target === 1) {
        const logoSlot = logoSlotRef.current;
        const celSlot = celestialSlotRef.current;
        if (logoSlot && celSlot) {
          const logoRect = logoSlot.getBoundingClientRect();
          const celRect = celSlot.getBoundingClientRect();
          const relLogoY = logoRect.top - cachedMetrics.safeTop;
          const relCelY = celRect.top - cachedMetrics.safeTop;
          launchLogoY = relLogoY >= 0 ? relLogoY : PINNED_LOGO_Y;
          launchCelX = celRect.left;
          launchCelY = relCelY >= 0 ? relCelY : PINNED_CEL_Y;
        }
        setLogoOverlayVisibility(true);
        setCelOverlayVisibility(true);
      }

      if (reducedMotionQuery.matches) {
        logoT = target;
        celT = target;
        renderFrame();
      } else {
        renderFrame();
        startFlight();
      }
    };

    let lastWidth = window.innerWidth;

    const handleResize = () => {
      if (window.innerWidth === lastWidth) return;
      lastWidth = window.innerWidth;
      recomputeMetrics();
      const celSlot = celestialSlotRef.current;
      if (celSlot && target === 1 && celT < 1) {
        launchCelX = celSlot.getBoundingClientRect().left;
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
        sunProgressRef.current,
        phaseLabelRef.current,
      );
    };

    if (target === 1) {
      setIsFloating(true);
      launchLogoY = PINNED_LOGO_Y;
      launchCelX = cachedMetrics.rightEdgeX;
      launchCelY = PINNED_CEL_Y;
      setLogoOverlayVisibility(true);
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
  }, []);

  useLayoutEffect(() => {
    syncBodyGlyphRef.current?.();
  }, [celestial.body, celestial.minutesOfDay]);

  return (
    <>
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
          className="mx-auto w-full max-w-[820px] px-4 sm:px-8 py-3.5 sm:py-4 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3"
        >
          <SoneMark
            isPlaying={isPlaying}
            iconSlotRef={logoSlotRef}
            hideIcon={logoOverlayActive}
          />

          <div className="flex items-center gap-2.5 sm:gap-3">
            {onOpenLab && !hideLabTrigger ? (
              <LabTriggerIcon
                isPlaying={isPlaying}
                labOpen={labOpen}
                activeLabCustomCount={activeLabCustomCount}
                onClick={onOpenLab}
              />
            ) : null}

            {onOpenSettings && !hideSettingsTrigger ? (
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="Open Settings"
                aria-expanded={settingsOpen}
                aria-haspopup="dialog"
                title="Settings (,)"
                className={`sone-tactile appearance-none inline-flex items-center justify-center h-7 w-7 rounded-[2px] border bg-transparent cursor-pointer outline-none focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--ink)] focus-visible:outline-offset-2 transition-colors ${
                  settingsOpen
                    ? 'text-[var(--accent)] border-[var(--accent)]/45 bg-[var(--accent-wash)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
                }`}
              >
                <Settings
                  className="h-[15px] w-[15px] ink-multiply"
                  strokeWidth={1.35}
                  aria-hidden="true"
                />
              </button>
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
              use24HourClock={use24HourClock}
            />

            {pipSupported && onTogglePiP ? (
              <button
                type="button"
                onClick={onTogglePiP}
                aria-label="Toggle Floating Mini-Slip"
                aria-pressed={pipOpen}
                title="Floating Mini-Slip"
                className={`sone-tactile appearance-none inline-flex items-center justify-center h-7 w-7 rounded-[2px] border bg-transparent cursor-pointer transition-colors ${
                  pipOpen
                    ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-wash)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)] hover:border-[var(--rule)]'
                }`}
              >
                <PictureInPicture2
                  className="h-[15px] w-[15px] ink-multiply"
                  strokeWidth={1.35}
                  aria-hidden="true"
                />
              </button>
            ) : null}
          </div>
        </div>

        <div className="mx-auto w-full max-w-[820px] px-4 sm:px-8">
          <TaperedRule />
        </div>
      </header>

      <div
        ref={floatingLogoRef}
        aria-hidden={!isFloating}
        style={{
          top: 'calc(env(safe-area-inset-top, 0px) + var(--mac-titlebar-inset, 0px))',
          visibility: logoOverlayActive ? 'visible' : 'hidden',
        }}
        className={`fixed left-0 z-30 w-[28px] h-[28px] will-change-transform ${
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
          className="relative w-[28px] h-[28px] inline-flex items-center justify-center appearance-none bg-transparent border-0 p-0 cursor-pointer before:content-[''] before:absolute before:-inset-2.5"
        >
          <SoneMark isPlaying={isPlaying} compact />
        </button>
      </div>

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
          use24HourClock={use24HourClock}
        />
      </div>
    </>
  );
}

/** Memoized header: the 1 Hz timer tick in `App` must not re-render it. */
export const SoneHeader = memo(SoneHeaderView);
