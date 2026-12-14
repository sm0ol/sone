import { Music2 } from 'lucide-react';
import { getSoundscapeBalance, soundscapePatch, type EnsemblePalette, type MusicConfig } from '../../types/audio';
import { Choice, MoreControls, Fader, Toggle, type Editor } from './Controls';

const instruments: Record<EnsemblePalette, [string, string]> = {
  auto: ['Auto', 'Instruments change with the mode'],
  tide: ['Tide', 'Soft pads, strings and harp'],
  felt: ['Felt', 'Felt piano and cello'],
  hearth: ['Hearth', 'Rhodes, upright bass and drums'],
  lattice: ['Lattice', 'Marimba and kalimba'],
  ember: ['Ember', 'Nylon guitar and brushes'],
  halo: ['Halo', 'Analog synths and arpeggios'],
  nocturne: ['Nocturne', 'Low drone, strings and singing bowl'],
};

export function Music({ mix, original, edit }: Editor) {
  const { music } = mix;
  const palette = music.palette ?? 'auto';
  const update = (patch: Partial<MusicConfig>, continuing?: boolean) =>
    edit({ music: { ...music, ...patch } }, continuing);
  const lofi = music.source !== 'ambient';
  return <>
    <section className="lab-palette" aria-label="Instruments">
      <h3><Music2 />Instruments</h3>
      <div>
        {(Object.keys(instruments) as EnsemblePalette[]).map(key => (
          <button key={key} type="button" aria-pressed={palette === key} title={instruments[key][1]}
            onClick={() => { if (key !== palette) update({ palette: key }); }}>
            {instruments[key][0]}
          </button>
        ))}
      </div>
      <small aria-live="polite">{instruments[palette][1]}</small>
    </section>
    <Fader label="Music volume" value={music.volume} original={original.music.volume}
      onChange={(volume, drag) => update({ volume }, drag)} />
    <Fader label="Soundscape" value={getSoundscapeBalance(mix)} original={getSoundscapeBalance(original)}
      ends={['Ambient', 'Lo-fi']} onChange={(v, drag) => update(soundscapePatch(v), drag)} />
    <div className="lab-switches">
      {lofi && <Toggle label="Drums" checked={music.drumsEnabled} onChange={drumsEnabled => update({ drumsEnabled })} />}
      <Toggle label="Melody" checked={music.melodyEnabled} onChange={melodyEnabled => update({ melodyEnabled })} />
    </div>
    <MoreControls label="More music controls" hint={lofi ? 'Tempo, key, brightness and texture' : 'Brightness, key and texture'}>
      <Fader label="Music brightness" value={music.brightness} original={original.music.brightness}
        ends={['Warm', 'Bright']} onChange={(brightness, drag) => update({ brightness }, drag)} />
      <Choice label="Musical key" value={String(music.keyIndex)}
        options={{ 0: 'C minor', 1: 'D minor', 2: 'F major', 3: 'G minor' }}
        onChange={key => update({ keyIndex: Number(key) })} />
      {lofi && <>
        <Fader label="Tempo" value={music.bpm} original={original.music.bpm}
          min={60} max={96} step={1} unit="BPM" ends={['Slower', 'Faster']}
          onChange={(bpm, drag) => update({ bpm }, drag)} />
        {music.drumsEnabled && <Choice label="Drum pattern" value={music.lofiGroove}
          options={{ auto: 'Auto', 'boom-bap': 'Boom-bap', 'halftime-rim': 'Half-time', 'minimal-pulse': 'Minimal', 'broken-neosoul': 'Neo-soul' }}
          onChange={lofiGroove => update({ lofiGroove })} />}
        <Choice label="Keyboard sound" value={music.lofiTimbre}
          options={{ auto: 'Auto', 'felt-piano': 'Felt piano', 'layered-keys': 'Layered keys', 'dusty-rhodes': 'Rhodes' }}
          onChange={lofiTimbre => update({ lofiTimbre })} />
      </>}
      {music.source !== 'lofi' && <Choice label="Ambient texture" value={music.ambientChapter}
        options={{ auto: 'Auto', 'warm-analog-cloud': 'Warm cloud', 'felt-piano': 'Felt piano', 'fifths-shimmer': 'Fifths', 'deep-sub-ocean': 'Sub ocean', 'crystalline-pulse': 'Crystalline' }}
        onChange={ambientChapter => update({ ambientChapter })} />}
    </MoreControls>
  </>;
}
