import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { postNativeHaptic, subscribeHostVisibility } from '../../native/macBridge';
import type { AudioMixConfig } from '../../types/audio';

export type Edit = (patch: Partial<AudioMixConfig>, continuing?: boolean) => void;
export interface Editor {
  mix: AudioMixConfig;
  original: AudioMixConfig;
  edit: Edit;
}

interface RangeProps {
  label: string;
  value: number;
  original?: number;
  onChange: (value: number, continuing: boolean) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: 'Hz' | 'BPM' | '%';
  hint?: string;
  ends?: [string, string];
  vertical?: boolean;
}

export function Fader({ label, value, original, onChange, min = 0, max = 1, step = 0.01,
  unit = '%', hint, ends, vertical }: RangeProps) {
  const gesture = useRef<'start' | 'moving' | null>(null);
  const finish = () => { gesture.current = null; };
  const format = (v: number) => unit === '%' ? Math.round(v * 100) + '%' : v + ' ' + unit;
  const fill = (v: number) => (v - min) / (max - min) * 100 + '%';
  const changed = original !== undefined && format(original) !== format(value);
  const readout = <span className="lab-number">
    {ends && changed && <span className="lab-was">{format(original)} → </span>}{format(value)}
  </span>;
  const input = (
    <div className="lab-rail">
      {ends && changed && <i aria-hidden="true" style={{ left: fill(original) }} />}
      <input className="lab-ink-range" type="range" aria-orientation={vertical ? 'vertical' : undefined} aria-label={label} aria-valuetext={format(value)}
        value={value} min={min} max={max} step={step}
        style={{ '--lab-fill': fill(value) } as CSSProperties}
        // Let the native range capture the drag. Explicit capture breaks WebKit's thumb.
        onPointerDown={e => {
          if (!e.isPrimary) return;
          gesture.current = 'start';
        }}
        onPointerUp={finish} onLostPointerCapture={finish} onPointerCancel={finish} onBlur={finish}
        onKeyDown={e => {
          if (!e.repeat) gesture.current = 'start';
        }}
        onKeyUp={finish}
        onChange={e => {
          const continuing = gesture.current === 'moving';
          if (gesture.current) gesture.current = 'moving';
          onChange(e.target.valueAsNumber, continuing);
        }}
      />
    </div>
  );
  if (vertical) return <>{input}{readout}</>;
  return (
    <div className="lab-range">
      <div className="lab-line">{label}{readout}</div>
      {hint && <small>{hint}</small>}
      {input}
      {ends && <div className="lab-ends"><span>{ends[0]}</span><span>{ends[1]}</span></div>}
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange }: {
  label: string; hint?: string; checked: boolean; onChange: (enabled: boolean) => void;
}) {
  return (
    <button type="button" className="lab-row" role="switch" aria-checked={checked}
      onClick={() => { postNativeHaptic('tap'); onChange(!checked); }}>
      <span>{label}{hint && <small>{hint}</small>}</span>
      <span className="lab-switch" aria-hidden="true" />
    </button>
  );
}

export function MoreControls({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <details className="lab-more" onToggle={e => {
    if (e.currentTarget.open) e.currentTarget.scrollIntoView({ block: 'nearest' });
  }}>
    <summary>
      <span className="lab-link">{label}<ChevronDown /></span>
      {hint && <small>{hint}</small>}
    </summary>
    <div className="lab-extra">{children}</div>
  </details>;
}

export function Choice<T extends string>({ label, hint, value, options, onChange }: {
  label: string; hint?: string; value: T; options: Record<T, string>; onChange: (key: T) => void;
}) {
  return (
    <label className="lab-row">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <span className="lab-choice">
        <select aria-label={label} value={value} onChange={e => onChange(e.target.value as T)}>
          {(Object.keys(options) as T[]).map(key => <option key={key} value={key}>{options[key]}</option>)}
        </select>
        <ChevronDown aria-hidden="true" />
      </span>
    </label>
  );
}

export function Compare({ original, onCompare, enabled }: {
  original: AudioMixConfig; onCompare: (mix: AudioMixConfig | null) => void; enabled: boolean;
}) {
  const [held, setHeld] = useState(false);
  const release = () => setHeld(false);
  useLayoutEffect(() => {
    if (!enabled) {
      setHeld(false);
      return;
    }
    if (!held) return;
    onCompare(original);
    window.addEventListener('blur', release);
    const unsubscribe = subscribeHostVisibility(hidden => { if (hidden) release(); });
    return () => {
      onCompare(null);
      window.removeEventListener('blur', release);
      unsubscribe();
    };
  }, [held, enabled, original, onCompare]);

  return (
    <button type="button" className="lab-link lab-compare" aria-pressed={held} disabled={!enabled}
      title="Hold to hear the mix from when you opened the Lab"
      onPointerDown={e => {
        if (!e.isPrimary || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setHeld(true);
      }}
      onPointerCancel={release} onLostPointerCapture={release} onPointerUp={release} onBlur={release}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={e => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          setHeld(true);
        }
      }}
      onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') release(); }}>
      {held ? 'Hearing original' : 'Hold to compare'}
    </button>
  );
}
