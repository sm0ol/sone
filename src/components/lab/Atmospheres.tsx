import { ArrowLeftRight, Plus } from 'lucide-react';
import {
  ATMOSPHERE_CATALOG, DEFAULT_NOISE_TONE, MAX_MIX_SOUNDS, soundLevels,
  type AtmosphereKey, type NoiseToneConfig,
} from '../../types/audio';
import { VerticalInkFader } from '../VerticalInkFader';
import { AtmosphereIcon } from './AtmosphereIcon';
import { Fader, MoreControls, Toggle, type Editor } from './Controls';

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

function AllSounds({ mix, original, edit }: Editor) {
  const settings = mix.noiseTone ?? DEFAULT_NOISE_TONE;
  const initial = original.noiseTone ?? DEFAULT_NOISE_TONE;
  const update = (patch: Partial<NoiseToneConfig>, drag?: boolean) =>
    edit({ noiseTone: { ...settings, ...patch } }, drag);
  return <>
    <p className="lab-note">Adjust all sounds together. Individual settings stay in place.</p>
    <Fader label="Brightness" value={settings.warmth} original={initial.warmth} ends={['Deep', 'Bright']}
      onChange={(warmth, drag) => update({ warmth }, drag)} />
    <Fader label="Motion" value={settings.motion} original={initial.motion} ends={['Still', 'Drifting']}
      onChange={(motion, drag) => update({ motion }, drag)} />
    <Toggle label="Let sounds swell and fade" hint="Gently vary their levels over time"
      checked={!!settings.meander} onChange={meander => update({ meander })} />
  </>;
}

export function SoundDetail({ mix, original, edit, sound, remove, swap }: Editor & {
  sound: AtmosphereKey; remove: () => void; swap: () => void;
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
  return <>
    <div className="lab-line lab-detail">
      <div><h3>{soundName(sound)}</h3><small>{ATMOSPHERE_CATALOG[sound].cue}</small></div>
      <button type="button" className="lab-link lab-swap" aria-haspopup="dialog" onClick={swap}>
        <ArrowLeftRight />Swap
      </button>
    </div>
    <Fader label="Brightness" value={current?.tone ?? 0.5} original={initial?.tone ?? 0.5}
      ends={['Deep', 'Bright']} onChange={(v, drag) => adjust('tone', v, drag)} />
    <Fader label="Motion" value={current?.motion ?? 0.5} original={initial?.motion ?? 0.5}
      ends={['Still', 'Drifting']} onChange={(v, drag) => adjust('motion', v, drag)} />
    <div className="lab-line lab-actions">
      <button type="button" className="lab-link" onClick={reset}
        disabled={!current && mix.noise[sound] === startingLevel}>Reset</button>
      <button type="button" className="lab-link lab-remove" onClick={remove}>Remove {soundName(sound)}</button>
    </div>
  </>;
}

export function Sounds({ selected, current, select, pick, remove, ...editor }: Editor & {
  selected: readonly AtmosphereKey[];
  current: AtmosphereKey | undefined;
  select: (key: AtmosphereKey) => void;
  pick: (outgoing: AtmosphereKey | null) => void;
  remove: (key: AtmosphereKey) => void;
}) {
  const { mix, edit } = editor;
  return <>
    <p className="lab-note">{current ? 'Tap a sound to edit it. Slide to set its volume.' : 'Choose up to three sounds. Each gets a slider on Home.'}</p>
    <div className="lab-bank" role="group" aria-label="Sound levels">
      {selected.map(key => (
        <div key={key} className="lab-strip" data-current={key === current}>
          <button type="button" aria-pressed={key === current} onClick={() => select(key)}>
            <AtmosphereIcon kind={key} active={key === current} />{soundName(key)}
          </button>
          <VerticalInkFader
            value={mix.noise[key]}
            tone="accent"
            showReadout={false}
            ariaLabel={soundName(key) + ' volume'}
            className="lab-fader"
            onChange={(v, drag) => {
              select(key);
              edit(soundLevels(mix, { [key]: v }), drag);
            }}
          />
          <span className="lab-number">{Math.round(mix.noise[key] * 100)}%</span>
        </div>
      ))}
      {selected.length < MAX_MIX_SOUNDS &&
        <button className="lab-add" type="button" aria-haspopup="dialog" onClick={() => pick(null)}>
          <Plus />Add sound
        </button>}
    </div>
    {current && <>
      <SoundDetail {...editor} sound={current} swap={() => pick(current)} remove={() => remove(current)} />
      <MoreControls label="Adjust all sounds">
        <AllSounds {...editor} />
      </MoreControls>
    </>}
  </>;
}
