import { useRef, useState, type CSSProperties } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  Plus,
  SlidersHorizontal,
  Sun,
  Trash2,
  Waves,
} from 'lucide-react';
import {
  ATMOSPHERE_CATALOG,
  DEFAULT_NOISE_TONE,
  MAX_MIX_SOUNDS,
  soundLevels,
  type AtmosphereKey,
  type NoiseToneConfig,
} from '../../types/audio';
import { AtmosphereIcon } from './AtmosphereIcon';
import { Fader, Toggle, type Editor } from './Controls';

export const sounds: AtmosphereKey[] = [
  'rain', 'brown', 'pink', 'waves', 'fire', 'wind', 'thunder', 'vinyl', 'bowl', 'white',
];

export function soundName(key: AtmosphereKey) {
  const label = ATMOSPHERE_CATALOG[key].label;
  return key === 'pink' || key === 'brown' || key === 'white' ? label + ' noise' : label;
}

export function SoundPicker({ selected, replacing, choose }: {
  selected: readonly AtmosphereKey[];
  replacing: boolean;
  choose: (key: AtmosphereKey) => void;
}) {
  return sounds.filter(key => !selected.includes(key)).map(key => (
    <button key={key} type="button" className="lab-row lab-sound" onClick={() => choose(key)}>
      <AtmosphereIcon kind={key} active />
      <span>{soundName(key)}<small>{ATMOSPHERE_CATALOG[key].cue}</small></span>
      {replacing ? <ArrowLeftRight /> : <Plus />}
    </button>
  ));
}

function AllSoundsCard({ mix, original, edit }: Editor) {
  const [open, setOpen] = useState(false);
  const settings = mix.noiseTone ?? DEFAULT_NOISE_TONE;
  const initial = original.noiseTone ?? DEFAULT_NOISE_TONE;
  const update = (patch: Partial<NoiseToneConfig>, drag?: boolean) =>
    edit({ noiseTone: { ...settings, ...patch } }, drag);
  const warmthPct = Math.round(settings.warmth * 100);
  const motionPct = Math.round(settings.motion * 100);

  return (
    <section className="lab-global-box" aria-label="Adjust all sounds">
      <button
        type="button"
        className="lab-global-head"
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
      >
        <span className="lab-global-meta">
          <span className="lab-global-title">Adjust All Sounds</span>
          <span className="lab-stat-row">
            <span className="lab-stat-chip"><Sun aria-hidden="true" />Bright {warmthPct}%</span>
            <span className="lab-stat-chip"><Waves aria-hidden="true" />Motion {motionPct}%</span>
          </span>
        </span>
        <span className="lab-global-toggle">
          {open ? 'Hide' : 'Edit'}
          <ChevronDown className={open ? 'lab-rot' : undefined} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <div className="lab-global-drawer">
          <p className="lab-note">Adjust all sounds together. Individual settings stay in place.</p>
          <Fader label="Overall brightness" value={settings.warmth} original={initial.warmth} ends={['Deep', 'Bright']}
            onChange={(warmth, drag) => update({ warmth }, drag)} />
          <Fader label="Overall motion" value={settings.motion} original={initial.motion} ends={['Still', 'Drifting']}
            onChange={(motion, drag) => update({ motion }, drag)} />
          <Toggle label="Let sounds swell and fade" hint="Gently vary their levels over time"
            checked={!!settings.meander} onChange={meander => update({ meander })} />
        </div>
      )}
    </section>
  );
}

function InlineVolumeSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number, continuing: boolean) => void;
}) {
  const gesture = useRef<'start' | 'moving' | null>(null);
  const finish = () => { gesture.current = null; };
  const pct = Math.round(value * 100);
  return (
    <input
      className="lab-ink-range lab-inline-vol"
      type="range"
      aria-label={label}
      aria-valuetext={`${pct}%`}
      min={0}
      max={1}
      step={0.01}
      value={value}
      style={{ '--lab-fill': `${value * 100}%` } as CSSProperties}
      onClick={e => e.stopPropagation()}
      onPointerDown={e => {
        e.stopPropagation();
        if (!e.isPrimary) return;
        gesture.current = 'start';
      }}
      onPointerUp={finish}
      onLostPointerCapture={finish}
      onPointerCancel={finish}
      onBlur={finish}
      onKeyDown={e => {
        e.stopPropagation();
        if (!e.repeat) gesture.current = 'start';
      }}
      onKeyUp={finish}
      onChange={e => {
        const continuing = gesture.current === 'moving';
        if (gesture.current) gesture.current = 'moving';
        onChange(e.target.valueAsNumber, continuing);
      }}
    />
  );
}

export function SoundDetail({ mix, original, edit, sound, remove, swap }: Editor & {
  sound: AtmosphereKey; remove?: () => void; swap?: () => void;
}) {
  const settings = mix.noiseTone ?? DEFAULT_NOISE_TONE;
  const current = settings.perSound[sound];
  const initial = original.noiseTone?.perSound[sound];
  function adjust(key: 'tone' | 'motion', value: number, drag: boolean) {
    const perSound = { ...settings.perSound, [sound]: { ...current, [key]: value } };
    edit({ noiseTone: { ...settings, perSound } }, drag);
  }
  const startingLevel = original.noise[sound] || ATMOSPHERE_CATALOG[sound].defaultLevel;
  function reset() {
    const perSound = { ...settings.perSound };
    delete perSound[sound];
    edit({ noiseTone: { ...settings, perSound }, ...soundLevels(mix, { [sound]: startingLevel }) });
  }
  return (
    <div className="lab-sound-drawer">
      <div className="lab-drawer-head">
        <small>{ATMOSPHERE_CATALOG[sound].cue}</small>
        <div className="lab-drawer-links">
          {swap && (
            <button type="button" className="lab-link" aria-haspopup="dialog" onClick={swap}>
              <ArrowLeftRight />Swap
            </button>
          )}
          <button
            type="button"
            className="lab-link"
            onClick={reset}
            disabled={!current && mix.noise[sound] === startingLevel}
          >
            Reset
          </button>
          {remove && (
            <button type="button" className="lab-link lab-remove" onClick={remove}>
              Remove {soundName(sound)}
            </button>
          )}
        </div>
      </div>
      <Fader
        label="Brightness"
        value={current?.tone ?? 0.5}
        original={initial?.tone ?? 0.5}
        ends={['Deep', 'Bright']}
        onChange={(v, drag) => adjust('tone', v, drag)}
      />
      <Fader
        label="Motion"
        value={current?.motion ?? 0.5}
        original={initial?.motion ?? 0.5}
        ends={['Still', 'Drifting']}
        onChange={(v, drag) => adjust('motion', v, drag)}
      />
    </div>
  );
}

export function Sounds({ selected, current, select, pick, remove, ...editor }: Editor & {
  selected: readonly AtmosphereKey[];
  current: AtmosphereKey | undefined;
  select: (key: AtmosphereKey | undefined) => void;
  pick: (outgoing: AtmosphereKey | null) => void;
  remove: (key: AtmosphereKey) => void;
}) {
  const { mix, edit } = editor;
  const noiseTone = mix.noiseTone ?? DEFAULT_NOISE_TONE;

  return <>
    {selected.length > 0 && <AllSoundsCard {...editor} />}

    {selected.length > 0 ? (
      <div className="lab-stack-label">Active Layers ({selected.length} of {MAX_MIX_SOUNDS})</div>
    ) : (
      <p className="lab-note">Choose up to three sounds. Each gets a slider on the player.</p>
    )}

    {selected.length > 0 && (
      <div className="lab-sound-list" role="group" aria-label="Sound levels">
        {selected.map(key => {
          const isOpen = key === current;
          const level = mix.noise[key];
          const volPct = Math.round(level * 100);
          const per = noiseTone.perSound[key];
          const tonePct = Math.round((per?.tone ?? 0.5) * 100);
          const motionPct = Math.round((per?.motion ?? 0.5) * 100);
          const toggleRow = () => select(isOpen ? undefined : key);

          return (
            <div key={key} className="lab-sound-item" data-open={isOpen}>
              <div
                className="lab-sound-head"
                onClick={toggleRow}
              >
                <span className="lab-sound-icon">
                  <AtmosphereIcon kind={key} active={isOpen} />
                </span>
                <div className="lab-sound-meta">
                  <div className="lab-sound-top">
                    <span className="lab-sound-name">{soundName(key)}</span>
                    <span className="lab-number">{volPct}%</span>
                  </div>
                  <InlineVolumeSlider
                    label={soundName(key) + ' volume'}
                    value={level}
                    onChange={(v, drag) => edit(soundLevels(mix, { [key]: v }), drag)}
                  />
                  <div className="lab-stat-row">
                    <span className="lab-stat-chip"><Sun aria-hidden="true" />Bright {tonePct}%</span>
                    <span className="lab-stat-chip"><Waves aria-hidden="true" />Motion {motionPct}%</span>
                  </div>
                </div>
                <div className="lab-sound-actions" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    className="lab-row-ico"
                    aria-label={'Swap ' + soundName(key)}
                    aria-haspopup="dialog"
                    title={'Swap ' + soundName(key)}
                    onClick={() => pick(key)}
                  >
                    <ArrowLeftRight aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="lab-row-ico"
                    aria-label={soundName(key) + ' settings'}
                    aria-expanded={isOpen}
                    data-active={isOpen}
                    title="Sound settings"
                    onClick={toggleRow}
                  >
                    <SlidersHorizontal aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="lab-row-ico lab-row-del"
                    aria-label={'Remove ' + soundName(key)}
                    title={'Remove ' + soundName(key)}
                    onClick={() => remove(key)}
                  >
                    <Trash2 aria-hidden="true" />
                  </button>
                </div>
              </div>
              {isOpen && <SoundDetail {...editor} sound={key} />}
            </div>
          );
        })}
      </div>
    )}

    {selected.length < MAX_MIX_SOUNDS && (
      <button
        className="lab-add-row"
        type="button"
        aria-haspopup="dialog"
        onClick={() => pick(null)}
      >
        <Plus aria-hidden="true" />Add sound
      </button>
    )}
  </>;
}
